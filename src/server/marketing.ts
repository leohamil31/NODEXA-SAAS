import type { Tenant } from "@/generated/prisma/client";
import { SEGMENTS, segmentSchema, type Segment } from "@/lib/segment";
import { lockTenant, prisma, tenantDb, type Db } from "./db";
import { subscriptionAccess } from "./access";
import { customerStats, type CustomerStats } from "./customers";
import { channelReady, deliver, render, renderVars, waNumber } from "./messaging";
import { DAY, localDay, localMinutes } from "./time";

type Env = { db: Db; tid: string; tz: string; tenant: Tenant };
export type Skip = { semConsentimento: number; semContato: number; recentes: number };

/**
 * Público de uma campanha já com as regras da LGPD aplicadas: só entra quem autorizou,
 * não se descadastrou, tem contato no canal e não recebeu mensagem há pouco tempo.
 */
export async function audience(e: Env, segment: Segment, channel: "WHATSAPP" | "EMAIL", campaignId?: string, cooldownDays = 0) {
  const all = await customerStats(e, { segment });
  const now = Date.now();
  const recent = await e.db.message.findMany({
    where: { status: { not: "FALHOU" }, OR: [{ createdAt: { gte: new Date(now - e.tenant.msgMinDays * DAY) } }, ...(campaignId ? [{ campaignId, createdAt: { gte: new Date(now - cooldownDays * DAY) } }] : [])] },
    select: { customerId: true },
  });
  const busy = new Set(recent.map((m) => m.customerId));
  const skip: Skip = { semConsentimento: 0, semContato: 0, recentes: 0 };
  const list: (CustomerStats & { recipient: string })[] = [];
  for (const c of all) {
    const recipient = channel === "EMAIL" ? c.email : waNumber(c.whatsapp || c.phone);
    if (!c.consentAt || c.optOutAt) skip.semConsentimento++;
    else if (!recipient) skip.semContato++;
    else if (busy.has(c.id)) skip.recentes++;
    else list.push({ ...c, recipient });
  }
  return { list, skip, total: all.length };
}

/** Dispara uma campanha: grava as mensagens numa transação e depois envia. */
export async function runCampaign(e: Env, id: string, day?: string) {
  const made = await e.db.$transaction(async (tx) => {
    await lockTenant(tx, e.tid);
    const camp = await tx.campaign.findUnique({ where: { id }, include: { coupon: true } });
    if (!camp || !camp.active || (camp.kind === "MANUAL" && camp.doneAt) || (day && camp.lastRunDay === day)) return null;
    const aud = await audience({ ...e, db: tx as unknown as Db }, segmentSchema.parse(camp.segment), camp.channel, camp.id, camp.kind === "AUTOMATICA" ? camp.cooldownDays : 0);
    const status = channelReady(e.tenant, camp.channel) ? ("PENDENTE" as const) : ("MANUAL" as const);
    const messages = await tx.message.createManyAndReturn({
      data: aud.list.map((c) => ({ tenantId: e.tid, campaignId: camp.id, customerId: c.id, channel: camp.channel, recipient: c.recipient, status, body: render(camp.message, renderVars(e.tenant, c, camp.coupon?.code ?? "")) })),
    });
    await tx.campaign.update({ where: { id }, data: { lastRunDay: day ?? localDay(new Date(), e.tz), ...(camp.kind === "MANUAL" ? { doneAt: new Date() } : {}) } });
    if (messages.length) await tx.notification.createMany({ data: [{ tenantId: e.tid, key: `campanha:${id}:${Date.now()}`, kind: "Campanha", title: `${camp.name}: ${messages.length} ${messages.length === 1 ? "mensagem criada" : "mensagens criadas"}`, href: "marketing" }] });
    return { camp, aud, messages, status };
  }, { timeout: 30_000 });
  if (!made) return { criadas: 0, enviadas: 0, manuais: 0, falhas: 0 };
  let sent = 0;
  if (made.status === "PENDENTE") {
    const vars = new Map(made.aud.list.map((c) => [c.id, renderVars(e.tenant, c, made.camp.coupon?.code ?? "")]));
    for (let i = 0; i < made.messages.length; i += 5) {
      const ok = await Promise.all(made.messages.slice(i, i + 5).map((m) => deliver(e.tenant, made.camp, m, vars.get(m.customerId)!)));
      sent += ok.filter(Boolean).length;
    }
  }
  const n = made.messages.length, manual = made.status === "MANUAL";
  return { criadas: n, enviadas: sent, manuais: manual ? n : 0, falhas: manual ? 0 : n - sent };
}

/** Rotina agendada: campanhas automáticas do dia e campanhas com data marcada. */
export async function runAutomations(graceDays: number, deadline: number) {
  const tenants = await prisma.tenant.findMany({ where: { blocked: false, campaigns: { some: { active: true, doneAt: null } } }, include: { subscription: { include: { plan: true } } } });
  let ran = 0;
  for (const { subscription: sub, ...tenant } of tenants) {
    if (!sub || !subscriptionAccess(sub, graceDays).ok || !sub.plan.features.includes("MARKETING")) continue;
    const env: Env = { db: tenantDb(tenant.id), tid: tenant.id, tz: tenant.timezone, tenant };
    const now = new Date(), day = localDay(now, tenant.timezone), hour = localMinutes(now, tenant.timezone) / 60;
    const camps = await env.db.campaign.findMany({ where: { active: true, doneAt: null } });
    for (const k of camps) {
      const seg = segmentSchema.parse(k.segment);
      if (SEGMENTS[seg.base].advanced && !sub.plan.features.includes("SEGMENTACAO")) continue;
      const due = k.kind === "AUTOMATICA" ? sub.plan.features.includes("AUTOMACOES") && k.lastRunDay !== day && hour >= k.sendHour && hour < 21 : !!k.scheduledAt && k.scheduledAt <= now;
      if (!due) continue;
      if (Date.now() > deadline) return ran; // o restante sai na próxima execução
      try { await runCampaign(env, k.id, k.kind === "AUTOMATICA" ? day : undefined); ran++; } catch (e) { console.error("Campanha", k.id, e); }
    }
  }
  return ran;
}
