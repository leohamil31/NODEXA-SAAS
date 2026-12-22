import { z } from "zod";
import { bad, makeRouter, notFound, type MasterCtx } from "../http";
import { Prisma, prisma } from "../db";
import * as f from "../fields";
import { hashPassword, token } from "../crypto";
import { getSettings } from "../auth";
import { subscriptionAccess } from "../access";
import { cancelSubscription, gatewayReady, nextPrice, recordPayment, syncGatewayPrice } from "../billing";
import { emailReady } from "../messaging";
import { toPdf, toXlsx } from "../export";
import { formatSchema } from "../reports";
import { period } from "../finance";
import { resetLink } from "./auth";
import { DAY, localDay } from "../time";
import { FEATURE_KEYS } from "@/lib/features";

export const master = makeRouter<MasterCtx>();
const { get, post, put, del } = master;
const TZ = "America/Sao_Paulo", PAGE = 50;
const pageOf = (c: MasterCtx) => ({ take: PAGE + 1, skip: Math.max(0, Number(c.q.get("page") || 1) - 1) * PAGE });

async function companies(where: Prisma.TenantWhereInput = {}) {
  const [rows, st] = await Promise.all([prisma.tenant.findMany({ where, orderBy: { createdAt: "desc" }, include: { subscription: { include: { plan: true, coupon: true } }, _count: { select: { users: true, customers: true, sales: true } }, users: { where: { role: "DONO" }, select: { name: true, email: true, lastLoginAt: true }, orderBy: { createdAt: "asc" }, take: 1 } } }), getSettings()]);
  return rows.map(({ waTokenEnc: _t, waPhoneId: _p, subscription: s, users, ...t }) => ({
    ...t, owner: users[0] ?? null, plan: s?.plan.name ?? "", planId: s?.planId ?? "", nextCents: s ? nextPrice(s) : 0, coupon: s?.coupon?.code ?? null,
    recurring: s?.gatewayStatus === "authorized", periodEnd: s?.currentPeriodEnd ?? null, access: s ? subscriptionAccess(s, st.graceDays) : null,
  }));
}

get("painel", {}, async () => {
  const [all, months] = await Promise.all([
    companies(),
    prisma.$queryRaw<{ month: string; total: number }[]>`SELECT to_char(m,'YYYY-MM') AS month, coalesce(sum(p."amountCents"),0)::float8 AS total
      FROM generate_series(date_trunc('month', now() AT TIME ZONE ${TZ}) - interval '11 months', date_trunc('month', now() AT TIME ZONE ${TZ}), interval '1 month') m
      LEFT JOIN "Payment" p ON p.status='PAGO' AND date_trunc('month', p."paidAt" AT TIME ZONE ${TZ})=m GROUP BY m ORDER BY m`,
  ]);
  const paying = all.filter((t) => t.access?.status === "ATIVA" && !t.blocked);
  return {
    total: all.length, barbershops: all.filter((t) => t.type === "BARBEARIA").length, distributors: all.filter((t) => t.type === "DISTRIBUIDORA").length,
    active: paying.length, trial: all.filter((t) => t.access?.status === "TESTE").length, late: all.filter((t) => t.access?.status === "INADIMPLENTE"), blocked: all.filter((t) => t.blocked).length,
    mrr: paying.reduce((a, t) => a + t.nextCents, 0), months, ending: all.filter((t) => t.access?.status === "TESTE" && t.periodEnd!.getTime() - Date.now() < 5 * DAY), gateway: gatewayReady(), email: emailReady(),
  };
});

get("empresas", {}, async (c) => {
  const s = (c.q.get("search") ?? "").trim(), type = c.q.get("type"), status = c.q.get("status");
  const rows = await companies({ ...(type ? { type: type as any } : {}), ...(s ? { OR: [{ name: { contains: s, mode: "insensitive" } }, { email: { contains: s, mode: "insensitive" } }, { document: { contains: s } }, { users: { some: { email: { contains: s, mode: "insensitive" } } } }] } : {}) });
  return rows.filter((t) => !status || (status === "BLOQUEADA" ? t.blocked : t.access?.status === status && !t.blocked));
});
const company = z.object({ type: z.enum(["BARBEARIA", "DISTRIBUIDORA"], { error: "Escolha o tipo." }), name: f.name(), document: f.document, email: f.optEmail, phone: f.text(20), address: f.text(300), planId: z.string({ error: "Escolha o plano." }).min(1, "Escolha o plano.") });
post("empresas", { log: "Empresa cadastrada" }, async (c) => {
  const { ownerName, ownerEmail, trialDays, planId, ...d } = await c.body(company.extend({ ownerName: f.name("Informe o nome do responsável."), ownerEmail: f.email, trialDays: z.number().int().min(0).max(365).nullish() }));
  const end = new Date(Date.now() + (trialDays ?? (await getSettings()).trialDays) * DAY), passwordHash = await hashPassword(token());
  const u = await prisma.$transaction(async (tx) => {
    const t = await tx.tenant.create({ data: { ...d, email: d.email || ownerEmail, subscription: { create: { planId, status: "TESTE", trialEndsAt: end, currentPeriodEnd: end } } } });
    return tx.user.create({ data: { tenantId: t.id, role: "DONO", name: ownerName, email: ownerEmail, passwordHash } });
  });
  // O responsável cria a própria senha por este link.
  return { link: await resetLink(u.id, 72), _log: d.name };
});
put("empresas/:id", { log: "Empresa alterada" }, async (c) => {
  const { planId, type, ...d } = await c.body(company);
  const t = await prisma.tenant.findUnique({ where: { id: c.params.id } });
  if (!t) throw notFound("Empresa não encontrada.");
  if (t.type !== type) throw bad("O tipo da empresa não pode mudar, porque cada sistema tem dados próprios. Cadastre uma nova empresa.");
  await prisma.tenant.update({ where: { id: t.id }, data: d });
  await syncGatewayPrice(await prisma.subscription.update({ where: { tenantId: t.id }, data: { planId }, include: { plan: true, coupon: true } }));
  return { ok: true, _log: d.name };
});
del("empresas/:id", { log: "Empresa excluída" }, async (c) => {
  const t = await prisma.tenant.findUnique({ where: { id: c.params.id }, include: { subscription: true } });
  if (!t) throw notFound("Empresa não encontrada.");
  if (c.q.get("confirm") !== t.name) throw bad("Digite o nome da empresa exatamente como está para confirmar.");
  if (t.subscription?.gatewayId && t.subscription.gatewayStatus !== "cancelled") await cancelSubscription(t.id);
  await prisma.tenant.delete({ where: { id: t.id } });
  return { ok: true, _log: t.name };
});
post("empresas/:id/bloqueio", { log: "Bloqueio de empresa" }, async (c) => {
  const d = await c.body(z.object({ blocked: z.boolean(), reason: f.text(200) }));
  const t = await prisma.tenant.update({ where: { id: c.params.id }, data: { blocked: d.blocked, blockedReason: d.blocked ? d.reason : "" } });
  return { ok: true, _log: `${t.name}: ${d.blocked ? "bloqueada" : "desbloqueada"}` };
});
post("empresas/:id/pagamento", { log: "Pagamento registrado" }, async (c) => {
  const d = await c.body(z.object({ amountCents: f.positiveCents, method: f.paidMethod, note: f.text(200) }));
  const p = await recordPayment(c.params.id, d);
  return { ok: true, _log: `${p?.tenantName}: R$ ${(d.amountCents / 100).toFixed(2).replace(".", ",")}` };
});
post("empresas/:id/vencimento", { log: "Vencimento alterado" }, async (c) => {
  const { date } = await c.body(z.object({ date: f.date }));
  const s = await prisma.subscription.findUnique({ where: { tenantId: c.params.id }, include: { tenant: true } });
  if (!s) throw notFound("Empresa não encontrada.");
  const end = new Date(date.getTime() + DAY + 3 * 3_600_000 - 1000); // fim do dia em São Paulo
  await prisma.subscription.update({ where: { id: s.id }, data: { currentPeriodEnd: end, cancelAtPeriodEnd: false, ...(s.status === "TESTE" ? { trialEndsAt: end } : end > new Date() ? { status: "ATIVA" } : {}) } });
  return { ok: true, _log: `${s.tenant.name}: ${date.toISOString().slice(0, 10).split("-").reverse().join("/")}` };
});
post("empresas/:id/cancelar", { log: "Assinatura cancelada" }, async (c) => { await cancelSubscription(c.params.id); });
post("empresas/:id/link-senha", { log: "Link de senha gerado" }, async (c) => {
  const u = await prisma.user.findFirst({ where: { tenantId: c.params.id, role: "DONO", active: true }, orderBy: { createdAt: "asc" } });
  if (!u) throw notFound("Esta empresa não tem proprietário ativo.");
  return { link: await resetLink(u.id, 24), _log: u.email };
});

const plan = z.object({ name: f.name(), description: f.text(300), priceCents: f.cents, maxUsers: z.number().int().min(0), maxCustomers: z.number().int().min(0), maxProducts: z.number().int().min(0), features: z.array(z.enum(FEATURE_KEYS as [string, ...string[]])).min(1, "Marque pelo menos um recurso."), active: z.boolean().default(true), sort: z.number().int().min(0).default(0) });
get("planos", {}, () => prisma.plan.findMany({ orderBy: { sort: "asc" }, include: { _count: { select: { subscriptions: true } } } }));
post("planos", { log: "Plano criado" }, async (c) => prisma.plan.create({ data: await c.body(plan) }));
put("planos/:id", { log: "Plano alterado" }, async (c) => {
  const old = await prisma.plan.findUniqueOrThrow({ where: { id: c.params.id } });
  const p = await prisma.plan.update({ where: { id: old.id }, data: await c.body(plan) });
  let failed = 0;
  if (p.priceCents !== old.priceCents) for (const s of await prisma.subscription.findMany({ where: { planId: p.id, gatewayId: { not: null } }, include: { plan: true, coupon: true } })) await syncGatewayPrice(s).catch(() => failed++);
  return { ...p, failed };
});
del("planos/:id", { log: "Plano excluído" }, async (c) => {
  if (await prisma.subscription.count({ where: { planId: c.params.id } })) throw bad("Há empresas neste plano. Desative-o ou mude essas empresas de plano antes.");
  return prisma.plan.delete({ where: { id: c.params.id } });
});

const coupon = z.object({ code: z.string({ error: "Informe o código." }).trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "Use de 3 a 20 letras e números, sem espaços."), percentOff: f.pct.default(0), amountOffCents: f.cents.default(0), months: z.number().int().min(0).max(36).default(1), maxUses: z.number().int().min(0).default(0), expiresAt: f.optDate, active: z.boolean().default(true) })
  .refine((d) => (d.percentOff > 0) !== (d.amountOffCents > 0), { message: "Informe o desconto em porcentagem ou em reais, só um dos dois.", path: ["percentOff"] });
get("cupons", {}, () => prisma.platformCoupon.findMany({ orderBy: { code: "asc" } }));
post("cupons", { log: "Cupom criado" }, async (c) => prisma.platformCoupon.create({ data: await c.body(coupon) }));
put("cupons/:id", { log: "Cupom alterado" }, async (c) => prisma.platformCoupon.update({ where: { id: c.params.id }, data: await c.body(coupon) }));
del("cupons/:id", { log: "Cupom excluído" }, async (c) => {
  if (await prisma.subscription.count({ where: { couponId: c.params.id } })) throw bad("Este cupom já foi usado. Desative-o em vez de excluir.");
  return prisma.platformCoupon.delete({ where: { id: c.params.id } });
});

get("pagamentos", {}, async (c) => {
  const p = period({ q: c.q, tz: TZ }, 30);
  const where = { createdAt: { gte: p.from, lt: p.to } };
  const [rows, sum] = await Promise.all([prisma.payment.findMany({ where, orderBy: { createdAt: "desc" }, ...pageOf(c) }), prisma.payment.aggregate({ where: { ...where, status: "PAGO" }, _sum: { amountCents: true }, _count: true })]);
  return { rows: rows.slice(0, PAGE), more: rows.length > PAGE, total: sum._sum.amountCents ?? 0, count: sum._count };
});
get("pagamentos/:format", { log: "Relatório exportado" }, async (c) => {
  const fmt = formatSchema.parse(c.params.format), p = period({ q: c.q, tz: TZ }, 30);
  const rows = await prisma.payment.findMany({ where: { status: "PAGO", paidAt: { gte: p.from, lt: p.to } }, orderBy: { paidAt: "asc" } });
  const br = (s: string) => s.split("-").reverse().join("/");
  const r = { title: "Mensalidades recebidas", period: `${br(p.fromDay)} a ${br(p.toDay)}`, columns: [{ key: "day", label: "Data", type: "date" as const }, { key: "tenantName", label: "Empresa", type: "text" as const }, { key: "method", label: "Forma", type: "text" as const }, { key: "amountCents", label: "Valor", type: "money" as const, sum: true }], rows: rows.map((x) => ({ ...x, day: localDay(x.paidAt!, TZ) })) };
  const data = fmt === "xlsx" ? await toXlsx(r, "Plataforma") : await toPdf(r, "Plataforma");
  return new Response(new Uint8Array(data), { headers: { "content-type": fmt === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="mensalidades-${p.fromDay}.${fmt}"` } });
});

get("atividades", {}, async (c) => { const rows = await prisma.auditLog.findMany({ orderBy: { createdAt: "desc" }, ...pageOf(c) }); return { rows: rows.slice(0, PAGE), more: rows.length > PAGE }; });
get("configuracoes", {}, () => getSettings());
put("configuracoes", { log: "Configurações da plataforma" }, async (c) => {
  const d = await c.body(z.object({ trialDays: z.number().int().min(0).max(365), graceDays: z.number().int().min(0).max(60), supportContact: f.text(200), paymentInstructions: f.text(1000) }));
  await prisma.platformSetting.upsert({ where: { id: 1 }, create: { id: 1, ...d }, update: d });
});
