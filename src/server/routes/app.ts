import { z } from "zod";
import { ADM, ApiError, OWNER, audit, bad, makeRouter, notFound, rateLimit, type AppCtx } from "../http";
import { Prisma, lockTenant, prisma } from "../db";
import * as f from "../fields";
import { addBatch, applyMove, num, round3, useBatches } from "../stock";
import { cancelSale, createSale, findCoupon, saleSchema } from "../sales";
import { apptSchema, freeSlots, occupancy, saveAppointment, scheduleSchema } from "../agenda";
import { cashSummary, dailySales, payCommissions, payEntry, pending, period, range, result, topItems } from "../finance";
import { customerStats } from "../customers";
import { audience, runCampaign } from "../marketing";
import { channelReady, render, renderVars } from "../messaging";
import { refreshNotifications } from "../notifications";
import { formatSchema, listReports, professionalStats, restock, runReport } from "../reports";
import { toPdf, toXlsx } from "../export";
import { cancelSubscription, gatewayReady, nextPrice, reconcile, startCheckout, syncGatewayPrice, takePlatformCoupon } from "../billing";
import { encrypt, hashPassword } from "../crypto";
import { getSettings } from "../auth";
import { addDays, addMonths, dateOnly, localDay, zoned } from "../time";
import { idsLike } from "../search";
import { SEGMENTS, segmentSchema } from "@/lib/segment";

export const app = makeRouter<AppCtx>();
const { get, post, put, del } = app;

async function limit(c: AppCtx, max: number, count: () => Promise<number>, what: string) {
  if (max > 0 && (await count()) >= max) throw new ApiError(403, `Seu plano permite até ${max} ${what}. Mude de plano para cadastrar mais.`, "PLANO");
}
/** Exclui; se o registro já tem histórico, apenas inativa para não quebrar relatórios. */
async function removeOrDisable<T extends { name?: string; code?: string }>(remove: () => Promise<T>, disable: () => Promise<T>) {
  try { const r = await remove(); return { result: "excluido", _log: r.name ?? r.code }; }
  catch (e: any) { if (e?.code !== "P2003") throw e; const r = await disable(); return { result: "inativado", _log: `${r.name ?? r.code} (inativado)` }; }
}
const PAGE = 50;
const paging = (c: AppCtx) => ({ take: PAGE, skip: Math.max(0, Number(c.q.get("page") || 1) - 1) * PAGE });
const search = (c: AppCtx) => (c.q.get("search") ?? "").trim().slice(0, 80);
const contains = (s: string) => ({ contains: s, mode: "insensitive" as const });

// ── Painel ──────────────────────────────────────────────────────────────────

get("painel", {}, async (c) => {
  const now = new Date(), today = localDay(now, c.tz), barber = c.tenant.type === "BARBEARIA";
  const upcoming = barber ? await c.db.appointment.findMany({ where: { status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gte: new Date(now.getTime() - 30 * 60_000), lt: zoned(addDays(today, 2), 0, c.tz) } }, orderBy: { startsAt: "asc" }, take: 8, include: { customer: { select: { name: true } }, professional: { select: { name: true } }, service: { select: { name: true } } } }) : [];
  const low = await restock(c);
  if (c.me.role === "FUNCIONARIO") return { limited: true, upcoming, low: low.slice(0, 8).map(({ cost: _, ...p }) => p) };
  const month = range(today.slice(0, 8) + "01", today, c.tz), p30 = range(addDays(today, -29), today, c.tz);
  const wd = new Date(today).getUTCDay();
  const [d, w, m, days, products, services, pros, pend, customers, activeCustomers] = await Promise.all([
    result(c, range(today, today, c.tz)), result(c, range(addDays(today, -((wd + 6) % 7)), today, c.tz)), result(c, month), dailySales(c, p30),
    topItems(c, p30, "productId"), barber ? topItems(c, p30, "serviceId") : [], barber ? professionalStats(c, month) : [], pending(c),
    c.db.customer.count({ where: { active: true } }),
    c.db.$queryRaw<{ n: number }[]>`SELECT count(DISTINCT "customerId")::int n FROM "Sale" WHERE "tenantId"=${c.tid} AND status='CONCLUIDA' AND "createdAt">=${p30.from}`.then((r) => r[0].n),
  ]);
  return { day: d, week: w, month: m, days, products, services, professionals: pros.filter((x: any) => x.total > 0).slice(0, 5), pending: pend, customers, activeCustomers, upcoming, low: low.slice(0, 6) };
});

// ── Clientes ────────────────────────────────────────────────────────────────

const customer = z.object({
  name: f.name(), phone: f.text(20), whatsapp: f.text(20), email: f.optEmail, document: f.document, address: f.text(300), birthDate: f.optDate,
  notes: f.text(1000), preferences: f.text(1000), consent: z.boolean().default(false),
}).refine((d) => !d.birthDate || d.birthDate <= new Date(), { message: "A data de nascimento está no futuro.", path: ["birthDate"] });

get("clientes", { feature: "CLIENTES" }, async (c) => {
  const seg = c.q.get("segment") ? segmentSchema.parse({ base: c.q.get("segment"), days: Number(c.q.get("days") || 30), min: Number(c.q.get("min") || 0), term: c.q.get("term") ?? "" }) : undefined;
  if (seg && SEGMENTS[seg.base].advanced && !c.features.includes("SEGMENTACAO")) throw new ApiError(403, "Seu plano não inclui este filtro.", "PLANO");
  const rows = await customerStats(c, { search: search(c), segment: seg, limit: PAGE + 1, offset: paging(c).skip });
  return { rows: rows.slice(0, PAGE).map(({ unsubToken: _, ...r }) => (c.me.role === "FUNCIONARIO" ? { ...r, spent: null } : r)), more: rows.length > PAGE };
});
get("clientes/:id", { feature: "CLIENTES" }, async (c) => {
  const [[s], sales, appointments] = await Promise.all([
    customerStats(c, { id: c.params.id }),
    c.db.sale.findMany({ where: { customerId: c.params.id }, orderBy: { createdAt: "desc" }, take: 30, include: { items: { select: { description: true, qty: true } }, professional: { select: { name: true } } } }),
    c.db.appointment.findMany({ where: { customerId: c.params.id }, orderBy: { startsAt: "desc" }, take: 30, include: { service: { select: { name: true } }, professional: { select: { name: true } } } }),
  ]);
  if (!s) throw notFound("Cliente não encontrado.");
  const items = await c.db.$queryRaw<any[]>`SELECT coalesce(p.name,v.name) AS name, sum(i.qty)::float8 qty, sum(i."netCents")::float8 total FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId" LEFT JOIN "Product" p ON p.id=i."productId" LEFT JOIN "Service" v ON v.id=i."serviceId" WHERE i."tenantId"=${c.tid} AND s."customerId"=${c.params.id} AND s.status='CONCLUIDA' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`;
  const { unsubToken: _, ...info } = s;
  return { ...info, sales, appointments, items };
});
post("clientes", { feature: "CLIENTES", log: "Cliente cadastrado" }, async (c) => {
  const { consent, ...d } = await c.body(customer);
  await limit(c, c.sub.plan.maxCustomers, () => c.db.customer.count({ where: { active: true } }), "clientes");
  return c.db.customer.create({ data: { ...d, tenantId: c.tid, consentAt: consent ? new Date() : null } });
});
put("clientes/:id", { feature: "CLIENTES", log: "Cliente alterado" }, async (c) => {
  const { consent, ...d } = await c.body(customer);
  const old = await c.db.customer.findUnique({ where: { id: c.params.id } });
  if (!old) throw notFound("Cliente não encontrado.");
  const had = !!old.consentAt && !old.optOutAt;
  return c.db.customer.update({ where: { id: old.id }, data: { ...d, active: true, ...(consent === had ? {} : consent ? { consentAt: new Date(), optOutAt: null } : { optOutAt: new Date() }) } });
});
del("clientes/:id", { feature: "CLIENTES", roles: ADM, log: "Cliente excluído" }, async (c) => {
  // LGPD: sem histórico, apaga; com histórico, remove os dados pessoais e mantém as vendas.
  const id = c.params.id;
  await c.db.$transaction(async (tx) => {
    if (!(await tx.customer.findUnique({ where: { id } }))) throw notFound("Cliente não encontrado.");
    if (await tx.appointment.count({ where: { customerId: id, status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gt: new Date() } } })) throw bad("Cancele os agendamentos futuros deste cliente antes de excluir.");
    await tx.message.deleteMany({ where: { customerId: id } });
    const used = (await tx.sale.count({ where: { customerId: id } })) + (await tx.appointment.count({ where: { customerId: id } })) + (await tx.entry.count({ where: { customerId: id } })) + (await tx.coupon.count({ where: { customerId: id } }));
    if (!used) { await tx.customer.delete({ where: { id } }); return; }
    await tx.appointment.updateMany({ where: { customerId: id }, data: { notes: "" } });
    await tx.customer.update({ where: { id }, data: { name: "Cliente removido", phone: "", whatsapp: "", email: "", document: "", address: "", birthDate: null, notes: "", preferences: "", consentAt: null, optOutAt: new Date(), active: false } });
  });
  return { ok: true };
});

// ── Serviços e barbeiros ────────────────────────────────────────────────────

const service = z.object({ name: f.name(), durationMin: z.number({ error: "Informe a duração." }).int().min(5, "A duração mínima é 5 minutos.").max(600), priceCents: f.cents, commissionPct: f.pct.nullish().transform((v) => v ?? null), active: z.boolean().default(true) });
get("servicos", { type: "BARBEARIA" }, (c) => c.db.service.findMany({ where: c.q.get("active") ? { active: true } : {}, orderBy: { name: "asc" } }));
post("servicos", { type: "BARBEARIA", roles: ADM, log: "Serviço cadastrado" }, async (c) => c.db.service.create({ data: { ...(await c.body(service)), tenantId: c.tid } }));
put("servicos/:id", { type: "BARBEARIA", roles: ADM, log: "Serviço alterado" }, async (c) => c.db.service.update({ where: { id: c.params.id }, data: await c.body(service) }));
del("servicos/:id", { type: "BARBEARIA", roles: ADM, log: "Serviço excluído" }, (c) => removeOrDisable(() => c.db.service.delete({ where: { id: c.params.id } }), () => c.db.service.update({ where: { id: c.params.id }, data: { active: false } })));

const professional = z.object({ name: f.name(), phone: f.text(20), commissionPct: f.pct, schedule: scheduleSchema, active: z.boolean().default(true) });
get("barbeiros", { type: "BARBEARIA" }, async (c) => (await c.db.professional.findMany({ where: c.q.get("active") ? { active: true } : {}, orderBy: { name: "asc" } })).map(({ commissionPct, ...p }) => (c.me.role === "FUNCIONARIO" ? p : { ...p, commissionPct })));
post("barbeiros", { type: "BARBEARIA", roles: ADM, log: "Barbeiro cadastrado" }, async (c) => c.db.professional.create({ data: { ...(await c.body(professional)), tenantId: c.tid } }));
put("barbeiros/:id", { type: "BARBEARIA", roles: ADM, log: "Barbeiro alterado" }, async (c) => c.db.professional.update({ where: { id: c.params.id }, data: await c.body(professional) }));
del("barbeiros/:id", { type: "BARBEARIA", roles: ADM, log: "Barbeiro excluído" }, (c) => removeOrDisable(() => c.db.professional.delete({ where: { id: c.params.id } }), () => c.db.professional.update({ where: { id: c.params.id }, data: { active: false } })));
get("comissoes", { type: "BARBEARIA", roles: ADM, feature: "EQUIPE" }, (c) => professionalStats(c, period(c)));
get("comissoes/:id", { type: "BARBEARIA", roles: ADM, feature: "EQUIPE" }, (c) => c.db.commission.findMany({ where: { professionalId: c.params.id }, orderBy: { createdAt: "desc" }, take: 100, include: { sale: { select: { number: true } } } }));
post("comissoes/:id/pagar", { type: "BARBEARIA", roles: ADM, feature: "EQUIPE", log: "Comissão paga" }, async (c) => payCommissions(c, c.params.id, (await c.body(z.object({ method: f.paidMethod }))).method));

// ── Agenda ──────────────────────────────────────────────────────────────────

get("agenda", { type: "BARBEARIA" }, async (c) => {
  const p = period(c, 1);
  return c.db.appointment.findMany({ where: { startsAt: { gte: p.from, lt: p.to } }, orderBy: { startsAt: "asc" }, take: 2000, include: { customer: { select: { id: true, name: true, whatsapp: true, phone: true, preferences: true, loyaltyPoints: true } }, professional: { select: { id: true, name: true } }, service: { select: { id: true, name: true, durationMin: true } } } });
});
get("agenda/livres", { type: "BARBEARIA" }, (c) => freeSlots(c, c.q.get("professionalId") ?? "", c.q.get("serviceId") ?? "", f.day.parse(c.q.get("day")), c.q.get("ignore") ?? undefined));
get("agenda/ocupacao", { type: "BARBEARIA", roles: ADM }, (c) => occupancy(c));
const apptLog = async (c: AppCtx, a: { id: string }) => { const x = await c.db.appointment.findUniqueOrThrow({ where: { id: a.id }, include: { customer: true } }); return { id: a.id, _log: `${x.customer.name}, ${x.startsAt.toLocaleString("pt-BR", { timeZone: c.tz, dateStyle: "short", timeStyle: "short" })}` }; };
post("agenda", { type: "BARBEARIA", log: "Agendamento criado" }, async (c) => apptLog(c, await saveAppointment(c, await c.body(apptSchema))));
put("agenda/:id", { type: "BARBEARIA", log: "Agendamento alterado" }, async (c) => apptLog(c, await saveAppointment(c, await c.body(apptSchema), c.params.id)));
post("agenda/:id/status", { type: "BARBEARIA", log: "Situação do agendamento" }, async (c) => {
  const { status } = await c.body(z.object({ status: z.enum(["AGENDADO", "CONFIRMADO", "CANCELADO", "FALTOU"]) }));
  const a = await c.db.appointment.findUnique({ where: { id: c.params.id } });
  if (!a) throw notFound("Agendamento não encontrado.");
  if (a.status === "CONCLUIDO") throw bad("Para desfazer um atendimento concluído, cancele a venda ligada a ele.");
  if (status === "FALTOU" && a.startsAt > new Date()) throw bad("Só é possível marcar falta depois do horário.");
  await c.db.appointment.update({ where: { id: a.id }, data: { status } });
  const r = await apptLog(c, a);
  return { ...r, _log: `${r._log}: ${status.toLowerCase()}` };
});

// ── Estoque ─────────────────────────────────────────────────────────────────

const barcode = z.string().trim().max(60).nullish().transform((v) => v || null);
const product = z.object({
  name: f.name(), description: f.text(1000), category: f.text(60), brand: f.text(60), barcode, unit: z.string().trim().min(1).max(12).default("un"),
  priceCents: f.cents, costCents: z.number().min(0).max(1e9).nullish(), minQty: f.qty.default(0), supplierId: f.optId, active: z.boolean().default(true),
  units: z.array(z.object({ id: f.optId, name: f.name("Dê um nome à embalagem."), factor: f.positiveQty, priceCents: f.cents, barcode })).max(10).default([]),
  initialQty: f.qty.nullish(), expiresAt: f.optDate,
});
get("produtos", { feature: "ESTOQUE" }, async (c) => {
  const s = search(c), view = c.q.get("view");
  const where: Prisma.ProductWhereInput = {
    ...(view === "inativos" ? { active: false } : { active: true }),
    ...(s ? { OR: [{ id: { in: await idsLike(c, "Product", s) } }, { barcode: s }, { units: { some: { barcode: s, active: true } } }] } : {}),
  };
  if (view === "baixo") {
    const ids = await c.db.$queryRaw<{ id: string }[]>`SELECT id FROM "Product" WHERE "tenantId"=${c.tid} AND active AND "minQty">0 AND qty<="minQty"`;
    where.id = { in: ids.map((x) => x.id) };
  }
  if (view === "validade") where.batches = { some: { qty: { gt: 0 }, expiresAt: { lte: dateOnly(addDays(localDay(new Date(), c.tz), c.tenant.expiryDays)) } } };
  const rows = await c.db.product.findMany({ where, orderBy: { name: "asc" }, ...paging(c), take: PAGE + 1, include: { units: { where: { active: true }, orderBy: { factor: "asc" } }, batches: { where: { qty: { gt: 0 } }, orderBy: { expiresAt: "asc" } }, supplier: { select: { name: true } } } });
  const out = rows.slice(0, PAGE).map((p) => (c.me.role === "FUNCIONARIO" ? { ...p, cost: null } : p));
  return { rows: out, more: rows.length > PAGE };
});
async function saveUnits(tx: any, c: AppCtx, productId: string, units: z.infer<typeof product>["units"]) {
  await tx.productUnit.updateMany({ where: { productId, id: { notIn: units.flatMap((u) => (u.id ? [u.id] : [])) } }, data: { active: false, barcode: null } });
  for (const { id, ...u } of units) {
    if (id) await tx.productUnit.update({ where: { id, productId }, data: u });
    else await tx.productUnit.create({ data: { ...u, productId, tenantId: c.tid } });
  }
}
post("produtos", { feature: "ESTOQUE", roles: ADM, log: "Produto cadastrado" }, async (c) => {
  const { units, initialQty, costCents, expiresAt, ...d } = await c.body(product);
  await limit(c, c.sub.plan.maxProducts, () => c.db.product.count({ where: { active: true } }), "produtos");
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const p = await tx.product.create({ data: { ...d, cost: costCents ?? 0, tenantId: c.tid } });
    await saveUnits(tx, c, p.id, units);
    if (initialQty) {
      await applyMove(tx, c, p.id, { type: "ENTRADA", qty: initialQty, unitCost: costCents ?? 0, reason: "Estoque inicial" });
      if (expiresAt) await addBatch(tx, c.tid, p.id, initialQty, expiresAt);
    }
    return p;
  });
});
put("produtos/:id", { feature: "ESTOQUE", roles: ADM, log: "Produto alterado" }, async (c) => {
  const { units, initialQty: _i, costCents, expiresAt: _e, ...d } = await c.body(product);
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const p = await tx.product.update({ where: { id: c.params.id }, data: { ...d, ...(costCents != null ? { cost: costCents } : {}) } });
    await saveUnits(tx, c, p.id, units);
    return p;
  });
});
del("produtos/:id", { feature: "ESTOQUE", roles: ADM, log: "Produto excluído" }, (c) => removeOrDisable(() => c.db.product.delete({ where: { id: c.params.id } }), () => c.db.product.update({ where: { id: c.params.id }, data: { active: false } })));

const move = z.object({ productId: z.string({ error: "Escolha o produto." }).min(1, "Escolha o produto."), type: z.enum(["ENTRADA", "SAIDA", "PERDA", "AJUSTE"]), qty: f.qty, unitId: f.optId, costCents: z.number().min(0).max(1e9).nullish(), expiresAt: f.optDate, batchCode: f.text(40), batchId: f.optId, reason: f.text(200) });
get("movimentacoes", { feature: "ESTOQUE" }, async (c) => {
  const rows = await c.db.stockMove.findMany({ where: { ...(c.q.get("productId") ? { productId: c.q.get("productId")! } : {}), ...(c.q.get("type") ? { type: c.q.get("type") as any } : {}) }, orderBy: { createdAt: "desc" }, ...paging(c), take: PAGE + 1, include: { product: { select: { name: true, unit: true } } } });
  return { rows: rows.slice(0, PAGE), more: rows.length > PAGE };
});
post("movimentacoes", { feature: "ESTOQUE", roles: ADM, log: "Movimentação de estoque" }, async (c) => {
  const d = await c.body(move);
  if (d.type !== "AJUSTE" && d.qty <= 0) throw bad("Informe uma quantidade maior que zero.");
  if ((d.type === "PERDA" || d.type === "SAIDA" || d.type === "AJUSTE") && !d.reason) throw bad("Informe o motivo.");
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const p = await tx.product.findUnique({ where: { id: d.productId } });
    if (!p) throw notFound("Produto não encontrado.");
    const u = d.unitId ? await tx.productUnit.findFirst({ where: { id: d.unitId, productId: p.id } }) : null;
    const factor = u ? num(u.factor) : 1, base = round3(d.qty * factor);
    let delta = base;
    if (d.type === "ENTRADA") {
      await applyMove(tx, c, p.id, { type: "ENTRADA", qty: base, unitCost: d.costCents != null ? d.costCents / factor : undefined, reason: d.reason });
      if (d.expiresAt) await addBatch(tx, c.tid, p.id, base, d.expiresAt, d.batchCode);
    } else {
      delta = d.type === "AJUSTE" ? round3(base - num(p.qty)) : -base;
      if (delta === 0) throw bad("A contagem é igual ao saldo atual.");
      if (delta < 0) {
        if (num(p.qty) + delta < 0) throw bad(`Estoque insuficiente de ${p.name}: há ${num(p.qty).toLocaleString("pt-BR")} ${p.unit}.`);
        await useBatches(tx, c, p.id, -delta, { batchId: d.batchId });
      }
      await applyMove(tx, c, p.id, { type: d.type, qty: delta, reason: d.reason });
    }
    return { ok: true, _log: `${p.name}: ${delta > 0 ? "+" : ""}${delta} ${p.unit} (${d.type.toLowerCase()})` };
  });
});
get("reposicao", { feature: "ESTOQUE", roles: ADM }, (c) => restock(c));

// ── Fornecedores e compras ──────────────────────────────────────────────────

const supplier = z.object({ name: f.name("Informe o nome da empresa."), document: f.document, phone: f.text(20), email: f.optEmail, address: f.text(300), notes: f.text(1000), active: z.boolean().default(true) });
get("fornecedores", { feature: "ESTOQUE", roles: ADM }, async (c) => c.db.supplier.findMany({ where: { ...(c.q.get("active") ? { active: true } : {}), ...(search(c) ? { id: { in: await idsLike(c, "Supplier", search(c)) } } : {}) }, orderBy: { name: "asc" }, include: { _count: { select: { products: true, purchases: true } } } }));
get("fornecedores/:id", { feature: "ESTOQUE", roles: ADM }, async (c) => {
  const s = await c.db.supplier.findUnique({ where: { id: c.params.id }, include: { products: { where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true, qty: true, unit: true } }, purchases: { orderBy: { createdAt: "desc" }, take: 30, include: { items: { include: { product: { select: { name: true } } } } } } } });
  if (!s) throw notFound("Fornecedor não encontrado.");
  return s;
});
post("fornecedores", { feature: "ESTOQUE", roles: ADM, log: "Fornecedor cadastrado" }, async (c) => c.db.supplier.create({ data: { ...(await c.body(supplier)), tenantId: c.tid } }));
put("fornecedores/:id", { feature: "ESTOQUE", roles: ADM, log: "Fornecedor alterado" }, async (c) => c.db.supplier.update({ where: { id: c.params.id }, data: await c.body(supplier) }));
del("fornecedores/:id", { feature: "ESTOQUE", roles: ADM, log: "Fornecedor excluído" }, (c) => removeOrDisable(() => c.db.supplier.delete({ where: { id: c.params.id } }), () => c.db.supplier.update({ where: { id: c.params.id }, data: { active: false } })));

post("compras", { feature: "ESTOQUE", roles: ADM, log: "Compra registrada" }, async (c) => {
  const d = await c.body(z.object({
    supplierId: z.string({ error: "Escolha o fornecedor." }).min(1, "Escolha o fornecedor."), invoice: f.text(60), paid: z.boolean(), method: f.paidMethod.nullish(), dueDate: f.optDate,
    items: z.array(z.object({ productId: z.string().min(1, "Escolha o produto."), unitId: f.optId, qty: f.positiveQty, costCents: f.cents, expiresAt: f.optDate, batchCode: f.text(40) })).min(1, "Adicione pelo menos um produto.").max(200),
  }));
  if (d.paid && !d.method) throw bad("Escolha a forma de pagamento.");
  if (!d.paid && !d.dueDate) throw bad("Informe o vencimento da conta.");
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const sup = await tx.supplier.findUnique({ where: { id: d.supplierId } });
    if (!sup) throw notFound("Fornecedor não encontrado.");
    const total = d.items.reduce((a, i) => a + Math.round(i.qty * i.costCents), 0);
    const pu = await tx.purchase.create({ data: { tenantId: c.tid, supplierId: sup.id, totalCents: total, invoice: d.invoice } });
    for (const i of d.items) {
      const u = i.unitId ? await tx.productUnit.findFirst({ where: { id: i.unitId, productId: i.productId } }) : null;
      if (i.unitId && !u) throw notFound("Embalagem não encontrada.");
      const factor = u ? num(u.factor) : 1, base = round3(i.qty * factor);
      const { product: p } = await applyMove(tx, c, i.productId, { type: "ENTRADA", qty: base, unitCost: i.costCents / factor, reason: `Compra de ${sup.name}${d.invoice ? `, nota ${d.invoice}` : ""}` });
      if (i.expiresAt) await addBatch(tx, c.tid, i.productId, base, i.expiresAt, i.batchCode);
      await tx.purchaseItem.create({ data: { tenantId: c.tid, purchaseId: pu.id, productId: i.productId, unitName: u?.name ?? p.unit, factor, qty: i.qty, costCents: i.costCents } });
      if (!p.supplierId) await tx.product.update({ where: { id: p.id }, data: { supplierId: sup.id } });
    }
    if (total > 0) {
      const cash = d.paid ? await tx.cashSession.findFirst({ where: { closedAt: null } }) : null;
      await tx.entry.create({ data: { tenantId: c.tid, kind: "SAIDA", origin: "COMPRA", description: `Compra de ${sup.name}`, category: "Mercadorias", amountCents: total, supplierId: sup.id, purchaseId: pu.id, dueDate: d.paid ? dateOnly(localDay(new Date(), c.tz)) : d.dueDate!, paidAt: d.paid ? new Date() : null, method: d.paid ? d.method! : null, cashSessionId: cash?.id ?? null } });
    }
    return { id: pu.id, _log: `${sup.name}: R$ ${(total / 100).toFixed(2).replace(".", ",")}` };
  }, { timeout: 20_000 });
});

// ── Vendas ──────────────────────────────────────────────────────────────────

const SALE = { customer: { select: { name: true, phone: true, whatsapp: true, document: true } }, professional: { select: { name: true } }, items: true, coupon: { select: { code: true } }, entries: { where: { origin: "VENDA" as const }, select: { dueDate: true, paidAt: true } } };
const hideCost = <T extends { costCents: number; items?: any[] }>(c: AppCtx, s: T) => (c.me.role === "FUNCIONARIO" ? { ...s, costCents: null, items: s.items?.map((i) => ({ ...i, costCents: null })) } : s);
get("vendas", {}, async (c) => {
  const p = period(c, 30), s = search(c);
  const rows = await c.db.sale.findMany({
    where: { createdAt: { gte: p.from, lt: p.to }, ...(c.me.role === "FUNCIONARIO" ? { sellerId: c.me.id } : {}), ...(c.q.get("status") ? { status: c.q.get("status") as any } : {}), ...(s ? { OR: [{ customerId: { in: await idsLike(c, "Customer", s) } }, { sellerName: contains(s) }, ...(/^\d{1,9}$/.test(s) ? [{ number: Number(s) }] : [])] } : {}) },
    orderBy: { createdAt: "desc" }, ...paging(c), take: PAGE + 1, include: SALE,
  });
  return { rows: rows.slice(0, PAGE).map((x) => hideCost(c, x)), more: rows.length > PAGE };
});
get("vendas/:id", {}, async (c) => {
  const s = await c.db.sale.findUnique({ where: { id: c.params.id }, include: SALE });
  if (!s || (c.me.role === "FUNCIONARIO" && s.sellerId !== c.me.id)) throw notFound("Venda não encontrada.");
  return hideCost(c, s);
});
post("vendas", {}, async (c) => {
  const s = await createSale(c, await c.body(saleSchema));
  await audit({ tenantId: c.tid, tenantName: c.tenant.name, userId: c.me.id, userName: c.me.name, action: "Venda registrada", detail: `Nº ${s.number}` });
  return { id: s.id, number: s.number, totalCents: s.totalCents };
});
post("vendas/:id/cancelar", { roles: ADM, log: "Venda cancelada" }, async (c) => cancelSale(c, c.params.id, (await c.body(z.object({ reason: z.string().trim().min(3, "Informe o motivo do cancelamento.").max(200) }))).reason));
get("cupons/validar", { feature: "MARKETING" }, async (c) => {
  const k = await findCoupon(c.db as any, (c.q.get("code") ?? "").toUpperCase(), c.q.get("customerId") || null, localDay(new Date(), c.tz));
  return { code: k.code, percentOff: k.percentOff, amountOffCents: k.amountOffCents };
});

// ── Financeiro ──────────────────────────────────────────────────────────────

get("financeiro/resumo", { roles: ADM, feature: "FINANCEIRO" }, async (c) => { const p = period(c); return { ...(await result(c, p)), pending: await pending(c) }; });
get("lancamentos", { roles: ADM, feature: "FINANCEIRO" }, async (c) => {
  const p = period(c), view = c.q.get("view") ?? "todos", s = search(c);
  const open = { paidAt: null, canceledAt: null };
  const where: Prisma.EntryWhereInput = view === "pagar" ? { kind: "SAIDA", ...open } : view === "receber" ? { kind: "ENTRADA", ...open } : { canceledAt: null, dueDate: { gte: dateOnly(p.fromDay), lte: dateOnly(p.toDay) } };
  const rows = await c.db.entry.findMany({ where: { ...where, ...(s ? { OR: [{ description: contains(s) }, { category: contains(s) }, { customerId: { in: await idsLike(c, "Customer", s) } }] } : {}) }, orderBy: view === "todos" ? [{ dueDate: "desc" }, { createdAt: "desc" }] : { dueDate: "asc" }, ...paging(c), take: PAGE + 1, include: { customer: { select: { name: true } }, supplier: { select: { name: true } } } });
  return { rows: rows.slice(0, PAGE), more: rows.length > PAGE };
});
const entry = z.object({ kind: z.enum(["ENTRADA", "SAIDA"]), description: f.name("Informe a descrição."), category: f.text(60), nature: z.enum(["FIXA", "VARIAVEL"]).default("VARIAVEL"), amountCents: f.positiveCents, dueDate: f.date, paid: z.boolean().default(false), method: f.paidMethod.nullish(), customerId: f.optId, supplierId: f.optId, repeat: z.number().int().min(1).max(60).default(1) });
post("lancamentos", { roles: ADM, feature: "FINANCEIRO", log: "Lançamento criado" }, async (c) => {
  const { paid, repeat, method, ...d } = await c.body(entry);
  if (paid && !method) throw bad("Escolha a forma de pagamento.");
  await c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const cash = paid ? await tx.cashSession.findFirst({ where: { closedAt: null } }) : null;
    await tx.entry.createMany({ data: Array.from({ length: repeat }, (_, i) => ({ ...d, tenantId: c.tid, dueDate: addMonths(d.dueDate, i), description: repeat > 1 ? `${d.description} (${i + 1}/${repeat})` : d.description, ...(paid && i === 0 ? { paidAt: new Date(), method, cashSessionId: cash?.id ?? null } : {}) })) });
  });
  return { ok: true, _log: `${d.description}: R$ ${(d.amountCents / 100).toFixed(2).replace(".", ",")}` };
});
const editable = async (c: AppCtx) => {
  const e = await c.db.entry.findUnique({ where: { id: c.params.id } });
  if (!e || e.canceledAt) throw notFound("Lançamento não encontrado.");
  if (e.origin !== "MANUAL") throw bad("Este lançamento veio de outra operação. Altere por lá.");
  if (e.paidAt) throw bad("Este lançamento já foi quitado. Estorne antes de alterar.");
  return e;
};
put("lancamentos/:id", { roles: ADM, feature: "FINANCEIRO", log: "Lançamento alterado" }, async (c) => {
  await editable(c);
  const { paid: _p, repeat: _r, method: _m, ...d } = await c.body(entry);
  return c.db.entry.update({ where: { id: c.params.id }, data: d });
});
del("lancamentos/:id", { roles: ADM, feature: "FINANCEIRO", log: "Lançamento excluído" }, async (c) => { const e = await editable(c); await c.db.entry.update({ where: { id: e.id }, data: { canceledAt: new Date() } }); return { ok: true, _log: e.description }; });
post("lancamentos/:id/pagar", { roles: ADM, feature: "FINANCEIRO", log: "Lançamento quitado" }, async (c) => payEntry(c, c.params.id, (await c.body(z.object({ method: f.paidMethod }))).method));
post("lancamentos/:id/estornar", { roles: ADM, feature: "FINANCEIRO", log: "Quitação desfeita" }, async (c) => c.db.$transaction(async (tx) => {
  await lockTenant(tx, c.tid);
  const e = await tx.entry.findUnique({ where: { id: c.params.id }, include: { cashSession: true, sale: { select: { status: true } } } });
  if (!e?.paidAt || e.canceledAt) throw notFound("Lançamento quitado não encontrado.");
  if (e.origin === "COMISSAO" || e.origin === "ESTORNO" || (e.origin === "VENDA" && e.sale?.status === "CANCELADA")) throw bad("Este lançamento não pode ser reaberto.");
  if (e.cashSession?.closedAt) throw bad("O caixa deste lançamento já foi fechado.");
  return tx.entry.update({ where: { id: e.id }, data: { paidAt: null, method: null, cashSessionId: null } });
}));

get("caixa", { roles: ADM, feature: "FINANCEIRO" }, async (c) => {
  const open = await c.db.cashSession.findFirst({ where: { closedAt: null } });
  const history = await c.db.cashSession.findMany({ where: { closedAt: { not: null } }, orderBy: { openedAt: "desc" }, take: 30 });
  return { open: open ? { ...open, ...(await cashSummary(c.db, c.tid, open.id, open.openingCents)) } : null, history };
});
post("caixa/abrir", { roles: ADM, feature: "FINANCEIRO", log: "Caixa aberto" }, async (c) => c.db.cashSession.create({ data: { tenantId: c.tid, openedBy: c.me.name, openingCents: (await c.body(z.object({ openingCents: f.cents }))).openingCents } }));
post("caixa/fechar", { roles: ADM, feature: "FINANCEIRO", log: "Caixa fechado" }, async (c) => {
  const d = await c.body(z.object({ countedCents: f.cents, note: f.text(300) }));
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const s = await tx.cashSession.findFirst({ where: { closedAt: null } });
    if (!s) throw bad("Não há caixa aberto.");
    const { expectedCents } = await cashSummary(tx, c.tid, s.id, s.openingCents);
    const r = await tx.cashSession.update({ where: { id: s.id }, data: { closedAt: new Date(), closedBy: c.me.name, expectedCents, countedCents: d.countedCents, note: d.note } });
    const diff = d.countedCents - expectedCents;
    await tx.notification.createMany({ data: [{ tenantId: c.tid, key: `fechamento:${s.id}`, kind: "Fechamento de caixa", title: diff === 0 ? "Caixa fechado sem diferença" : `Caixa fechado com ${diff > 0 ? "sobra" : "falta"} de R$ ${(Math.abs(diff) / 100).toFixed(2).replace(".", ",")}`, href: "financeiro" }] });
    return r;
  });
});

// ── Marketing ───────────────────────────────────────────────────────────────

const couponS = z.object({ code: z.string({ error: "Informe o código." }).trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "Use de 3 a 20 letras e números, sem espaços."), percentOff: f.pct.default(0), amountOffCents: f.cents.default(0), expiresAt: f.optDate, maxUses: z.number().int().min(0).default(0), customerId: f.optId, active: z.boolean().default(true) })
  .refine((d) => (d.percentOff > 0) !== (d.amountOffCents > 0), { message: "Informe o desconto em porcentagem ou em reais, só um dos dois.", path: ["percentOff"] });
const M = { feature: "MARKETING" as const, roles: ADM };
get("cupons", M, (c) => c.db.coupon.findMany({ orderBy: { code: "asc" }, include: { customer: { select: { name: true } } } }));
post("cupons", { ...M, log: "Cupom criado" }, async (c) => c.db.coupon.create({ data: { ...(await c.body(couponS)), tenantId: c.tid } }));
put("cupons/:id", { ...M, log: "Cupom alterado" }, async (c) => c.db.coupon.update({ where: { id: c.params.id }, data: await c.body(couponS) }));
del("cupons/:id", { ...M, log: "Cupom excluído" }, (c) => removeOrDisable(() => c.db.coupon.delete({ where: { id: c.params.id } }), () => c.db.coupon.update({ where: { id: c.params.id }, data: { active: false } })));

const campaign = z.object({
  name: f.name(), kind: z.enum(["MANUAL", "AUTOMATICA"]), channel: z.enum(["WHATSAPP", "EMAIL"]), segment: segmentSchema, subject: f.text(150),
  message: z.string({ error: "Escreva a mensagem." }).trim().min(10, "Escreva a mensagem.").max(1000, "Use no máximo 1000 caracteres."),
  waTemplate: z.string().trim().regex(/^[a-z0-9_]*$/, "O nome do modelo usa letras minúsculas, números e _.").max(200).default(""), waLang: z.string().trim().max(10).default("pt_BR"), waParams: f.text(200),
  couponId: f.optId, scheduledDay: f.optDate, scheduledTime: z.union([z.literal(""), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)]).nullish(), sendHour: z.number().int().min(8, "Envie entre 8h e 20h.").max(20, "Envie entre 8h e 20h.").default(10), cooldownDays: z.number().int().min(1).max(365).default(30), active: z.boolean().default(true),
});
async function campaignData(c: AppCtx) {
  const { scheduledDay, scheduledTime, ...d } = await c.body(campaign);
  if (d.kind === "AUTOMATICA" && !c.features.includes("AUTOMACOES")) throw new ApiError(403, "Seu plano não inclui campanhas automáticas.", "PLANO");
  if (SEGMENTS[d.segment.base].advanced && !c.features.includes("SEGMENTACAO")) throw new ApiError(403, "Seu plano não inclui este tipo de público.", "PLANO");
  if (d.segment.base === "PRODUTO" && !d.segment.term) throw bad("Informe o produto, a categoria ou o serviço.");
  if (d.message.includes("{cupom}") && !d.couponId) throw bad("A mensagem usa {cupom}: escolha um cupom.");
  let scheduledAt: Date | null = null;
  if (d.kind === "MANUAL" && scheduledDay) {
    const [h, m] = (scheduledTime || "10:00").split(":").map(Number);
    scheduledAt = zoned(scheduledDay.toISOString().slice(0, 10), h * 60 + m, c.tz);
    if (scheduledAt < new Date()) throw bad("A data de envio já passou.");
  }
  return { ...d, scheduledAt };
}
get("campanhas", M, async (c) => {
  const [rows, counts] = await Promise.all([c.db.campaign.findMany({ orderBy: { createdAt: "desc" }, include: { coupon: { select: { code: true } } } }), c.db.message.groupBy({ by: ["campaignId", "status"], _count: true })]);
  return rows.map((r) => ({ ...r, counts: Object.fromEntries(counts.filter((x) => x.campaignId === r.id).map((x) => [x.status, x._count])) }));
});
post("campanhas", { ...M, log: "Campanha criada" }, async (c) => c.db.campaign.create({ data: { ...(await campaignData(c)), tenantId: c.tid } }));
put("campanhas/:id", { ...M, log: "Campanha alterada" }, async (c) => {
  const k = await c.db.campaign.findUnique({ where: { id: c.params.id } });
  if (!k) throw notFound("Campanha não encontrada.");
  if (k.doneAt) throw bad("Esta campanha já foi enviada. Crie outra.");
  return c.db.campaign.update({ where: { id: k.id }, data: await campaignData(c) });
});
del("campanhas/:id", { ...M, log: "Campanha excluída" }, (c) => c.db.campaign.delete({ where: { id: c.params.id } }));
post("campanhas/previa", M, async (c) => {
  const d = await c.body(z.object({ segment: segmentSchema, channel: z.enum(["WHATSAPP", "EMAIL"]), message: f.text(1000), couponId: f.optId }));
  const [a, k] = await Promise.all([audience(c, d.segment, d.channel), d.couponId ? c.db.coupon.findUnique({ where: { id: d.couponId } }) : null]);
  return { total: a.total, vao: a.list.length, skip: a.skip, exemplo: a.list[0] ? { nome: a.list[0].name, texto: render(d.message, renderVars(c.tenant, a.list[0], k?.code ?? "")) } : null, pronto: channelReady(c.tenant, d.channel) };
});
post("campanhas/:id/enviar", { ...M, log: "Campanha enviada" }, async (c) => {
  const k = await c.db.campaign.findUnique({ where: { id: c.params.id } });
  if (!k) throw notFound("Campanha não encontrada.");
  if (k.kind === "AUTOMATICA") throw bad("Campanhas automáticas saem sozinhas no horário definido.");
  if (k.doneAt) throw bad("Esta campanha já foi enviada.");
  const r = await runCampaign(c, k.id);
  return { ...r, _log: `${k.name}: ${r.criadas} mensagens` };
});
get("mensagens", M, async (c) => {
  const st = c.q.get("status");
  const rows = await c.db.message.findMany({ where: { ...(st ? { status: st as any } : {}), ...(c.q.get("campaignId") ? { campaignId: c.q.get("campaignId")! } : {}) }, orderBy: { createdAt: "desc" }, ...paging(c), take: PAGE + 1, include: { customer: { select: { name: true, optOutAt: true } }, campaign: { select: { name: true } } } });
  return { rows: rows.slice(0, PAGE), more: rows.length > PAGE };
});
post("mensagens/:id/enviada", M, async (c) => {
  const m = await c.db.message.findUnique({ where: { id: c.params.id }, include: { customer: true } });
  if (m?.status !== "MANUAL") throw notFound("Mensagem não encontrada na fila.");
  if (m.customer.optOutAt) { await c.db.message.delete({ where: { id: m.id } }); throw bad("Este cliente se descadastrou. A mensagem saiu da fila."); }
  await c.db.message.update({ where: { id: m.id }, data: { status: "ENVIADA", sentAt: new Date() } });
});
del("mensagens/:id", M, async (c) => { await c.db.message.deleteMany({ where: { id: c.params.id, status: "MANUAL" } }); });

// ── Relatórios ──────────────────────────────────────────────────────────────

get("relatorios", { roles: ADM }, async (c) => listReports(c));
get("relatorios/:id", { roles: ADM }, (c) => runReport(c, c.params.id, period(c)));
get("relatorios/:id/:format", { roles: ADM, log: "Relatório exportado" }, async (c) => {
  const fmt = formatSchema.parse(c.params.format), r = await runReport(c, c.params.id, period(c));
  const data = fmt === "xlsx" ? await toXlsx(r, c.tenant.name) : await toPdf(r, c.tenant.name);
  return new Response(new Uint8Array(data), { headers: { "content-type": fmt === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="${c.params.id}-${localDay(new Date(), c.tz)}.${fmt}"`, "cache-control": "no-store" } });
});

// ── Notificações ────────────────────────────────────────────────────────────

get("notificacoes", {}, async (c) => {
  await refreshNotifications(c.tenant);
  // Funcionário não recebe avisos de contas, caixa e marketing.
  const where = c.me.role === "FUNCIONARIO" ? { kind: { in: ["Estoque baixo", "Validade", "Agendamento próximo"] } } : {};
  const [rows, unread] = await Promise.all([c.db.notification.findMany({ where, orderBy: { createdAt: "desc" }, take: 40 }), c.db.notification.count({ where: { ...where, readAt: null } })]);
  return { rows, unread };
});
post("notificacoes/lidas", {}, async (c) => { await c.db.notification.updateMany({ where: { readAt: null }, data: { readAt: new Date() } }); });

// ── Usuários e configurações ────────────────────────────────────────────────

const userS = z.object({ name: f.name(), email: f.email, role: z.enum(["DONO", "GERENTE", "FUNCIONARIO"]), password: z.union([z.literal(""), f.password]).nullish(), active: z.boolean().default(true) });
const USER = { id: true, name: true, email: true, role: true, active: true, lastLoginAt: true };
get("usuarios", { roles: OWNER }, (c) => c.db.user.findMany({ orderBy: { name: "asc" }, select: USER }));
post("usuarios", { roles: OWNER, log: "Usuário criado" }, async (c) => {
  const { password, ...d } = await c.body(userS);
  if (!password) throw bad("Defina uma senha inicial com pelo menos 8 caracteres.");
  await limit(c, c.sub.plan.maxUsers, () => c.db.user.count({ where: { active: true } }), "usuários");
  return c.db.user.create({ data: { ...d, tenantId: c.tid, passwordHash: await hashPassword(password) }, select: USER });
});
put("usuarios/:id", { roles: OWNER, log: "Usuário alterado" }, async (c) => {
  const { password, ...d } = await c.body(userS);
  const old = await c.db.user.findUnique({ where: { id: c.params.id } });
  if (!old) throw notFound("Usuário não encontrado.");
  if (old.id === c.me.id && (!d.active || d.role !== "DONO")) throw bad("Você não pode remover o seu próprio acesso.");
  if (d.active && !old.active) await limit(c, c.sub.plan.maxUsers, () => c.db.user.count({ where: { active: true } }), "usuários");
  const u = await c.db.user.update({ where: { id: old.id }, data: { ...d, ...(password ? { passwordHash: await hashPassword(password) } : {}) }, select: USER });
  if ((password && old.id !== c.me.id) || !d.active) await prisma.session.deleteMany({ where: { userId: old.id } });
  return u;
});
del("usuarios/:id", { roles: OWNER, log: "Usuário excluído" }, async (c) => {
  if (c.params.id === c.me.id) throw bad("Você não pode excluir o seu próprio usuário.");
  return c.db.user.delete({ where: { id: c.params.id }, select: USER });
});

get("empresa", { roles: ADM }, async (c) => { const { waTokenEnc, notifiedAt: _n, saleSeq: _s, blocked: _b, blockedReason: _r, ...t } = c.tenant; return { ...t, waTokenSet: !!waTokenEnc }; });
put("empresa", { roles: OWNER, log: "Configurações alteradas" }, async (c) => {
  const { waToken, ...d } = await c.body(z.object({
    name: f.name(), document: f.document, email: f.optEmail, phone: f.text(20), address: f.text(300), timezone: z.enum(["America/Sao_Paulo", "America/Manaus", "America/Cuiaba", "America/Rio_Branco", "America/Noronha", "America/Fortaleza", "America/Belem", "America/Bahia", "America/Recife"]),
    msgMinDays: z.number().int().min(1, "O intervalo mínimo é de 1 dia.").max(90), inactiveDays: z.number().int().min(1).max(365), expiryDays: z.number().int().min(1).max(365),
    loyaltyOn: z.boolean(), loyaltyGoal: z.number().int().min(2, "Use pelo menos 2.").max(100), loyaltyPct: f.pct.min(1), waPhoneId: z.string().trim().regex(/^\d*$/, "O ID do número tem só dígitos.").max(30), waToken: f.text(600),
  }));
  const t = await c.db.tenant.update({ where: { id: c.tid }, data: { ...d, ...(waToken ? { waTokenEnc: encrypt(waToken) } : {}), ...(d.waPhoneId ? {} : { waTokenEnc: "" }) } });
  return { ok: true, _log: t.name };
});
get("atividades", { roles: OWNER }, async (c) => { const rows = await c.db.auditLog.findMany({ orderBy: { createdAt: "desc" }, ...paging(c), take: PAGE + 1 }); return { rows: rows.slice(0, PAGE), more: rows.length > PAGE }; });
// LGPD: cópia completa dos dados da empresa.
get("exportar-dados", { roles: OWNER, open: true, log: "Cópia dos dados baixada" }, async (c) => {
  await rateLimit(`export:${c.tid}`, 5, 60);
  const names = ["customer", "supplier", "product", "productUnit", "batch", "stockMove", "purchase", "purchaseItem", "sale", "saleItem", "professional", "service", "appointment", "commission", "entry", "cashSession", "coupon", "campaign", "message"] as const;
  const out: Record<string, unknown> = {};
  for (const n of names) out[n] = await (c.db[n] as any).findMany();
  return new Response(JSON.stringify(out), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="dados-${localDay(new Date(), c.tz)}.json"` } });
});

// ── Assinatura ──────────────────────────────────────────────────────────────

const S = { open: true, roles: OWNER };
get("assinatura", S, async (c) => {
  // Voltando do pagamento, confere na hora em vez de esperar o aviso do Mercado Pago.
  if (c.sub.gatewayId && (c.sub.gatewayStatus === "pending" || c.sub.currentPeriodEnd < new Date()))
    await rateLimit(`conferir:${c.tid}`, 4, 1).then(() => reconcile(c.sub)).catch((e) => { if (!(e instanceof ApiError)) console.error("Conferência", e); });
  const [sub, plans, payments, st] = await Promise.all([
    c.db.subscription.findFirstOrThrow({ include: { plan: true, coupon: true } }), prisma.plan.findMany({ where: { active: true }, orderBy: { sort: "asc" } }),
    c.db.payment.findMany({ orderBy: { createdAt: "desc" }, take: 36, select: { id: true, amountCents: true, status: true, method: true, paidAt: true, createdAt: true, periodEnd: true } }), getSettings(),
  ]);
  return { plan: sub.plan, coupon: sub.coupon && sub.couponMonthsLeft !== 0 ? sub.coupon.code : null, nextCents: nextPrice(sub), recurring: sub.gatewayStatus === "authorized", cancelAtPeriodEnd: sub.cancelAtPeriodEnd, access: (await import("../access")).subscriptionAccess(sub, st.graceDays), plans, payments, gateway: gatewayReady(), instructions: st.paymentInstructions, support: st.supportContact };
});
post("assinatura/plano", { ...S, log: "Plano alterado" }, async (c) => {
  const { planId, coupon } = await c.body(z.object({ planId: z.string(), coupon: f.text(30) }));
  const plan = await prisma.plan.findFirst({ where: { id: planId, active: true } });
  if (!plan) throw notFound("Plano não encontrado.");
  const [u, cu, p] = await Promise.all([c.db.user.count({ where: { active: true } }), c.db.customer.count({ where: { active: true } }), c.db.product.count({ where: { active: true } })]);
  for (const [n, max, what] of [[u, plan.maxUsers, "usuários"], [cu, plan.maxCustomers, "clientes"], [p, plan.maxProducts, "produtos"]] as const) if (max > 0 && n > max) throw bad(`O plano ${plan.name} permite até ${max} ${what} e você tem ${n}.`);
  const s = await prisma.$transaction(async (tx) => {
    const cur = await tx.subscription.findUniqueOrThrow({ where: { tenantId: c.tid } });
    if (coupon && cur.couponId) throw bad("Sua assinatura já usou um cupom.");
    return tx.subscription.update({ where: { tenantId: c.tid }, data: { planId: plan.id, ...(coupon ? await takePlatformCoupon(tx as any, coupon) : {}) }, include: { plan: true, coupon: true } });
  });
  await syncGatewayPrice(s);
  return { ok: true, _log: plan.name };
});
post("assinatura/pagar", { ...S, log: "Pagamento iniciado" }, async (c) => { await rateLimit(`checkout:${c.tid}`, 10, 60); return startCheckout(c.tid, c.me.email); });
post("assinatura/cancelar", { ...S, log: "Assinatura cancelada" }, async (c) => { await cancelSubscription(c.tid); });

get("eu", { open: true }, async (c) => ({ name: c.me.name, role: c.me.role, tenant: c.tenant.name, loyalty: c.tenant.loyaltyOn && c.features.includes("MARKETING") ? { goal: c.tenant.loyaltyGoal, pct: c.tenant.loyaltyPct } : null, features: c.features }));
