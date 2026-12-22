import { Prisma, lockTenant, type Tx } from "./db";
import { bad, notFound, type AppCtx } from "./http";
import { addDays, dateOnly, localDay, zoned } from "./time";
import type { Method } from "@/lib/features";

export type Period = { from: Date; to: Date; fromDay: string; toDay: string };
export function period(c: { q: URLSearchParams; tz: string }, fallbackDays = 30): Period {
  const today = localDay(new Date(), c.tz);
  const ok = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null);
  const toDay = ok(c.q.get("to")) ?? today, fromDay = ok(c.q.get("from")) ?? addDays(toDay, -fallbackDays + 1);
  if (fromDay > toDay) throw bad("A data inicial precisa ser antes da final.");
  return range(fromDay, toDay, c.tz);
}
export const range = (fromDay: string, toDay: string, tz: string): Period => ({ fromDay, toDay, from: zoned(fromDay, 0, tz), to: zoned(addDays(toDay, 1), 0, tz) });

/**
 * Resultado do período (regime de competência):
 * lucro estimado = vendas + outras receitas - custo dos itens vendidos - comissões - perdas - despesas.
 * Compras de mercadoria não entram como despesa: viram custo quando o item é vendido.
 */
export async function result(c: Pick<AppCtx, "db" | "tid">, p: Period) {
  const [r] = await c.db.$queryRaw<any[]>`
    SELECT
      (SELECT coalesce(sum("totalCents"),0)::float8 FROM "Sale" WHERE "tenantId"=${c.tid} AND status='CONCLUIDA' AND "createdAt">=${p.from} AND "createdAt"<${p.to}) AS revenue,
      (SELECT count(*)::int FROM "Sale" WHERE "tenantId"=${c.tid} AND status='CONCLUIDA' AND "createdAt">=${p.from} AND "createdAt"<${p.to}) AS sales,
      (SELECT coalesce(sum("costCents"),0)::float8 FROM "Sale" WHERE "tenantId"=${c.tid} AND status='CONCLUIDA' AND "createdAt">=${p.from} AND "createdAt"<${p.to}) AS cogs,
      (SELECT coalesce(sum("amountCents"),0)::float8 FROM "Commission" WHERE "tenantId"=${c.tid} AND "createdAt">=${p.from} AND "createdAt"<${p.to}) AS commissions,
      (SELECT coalesce(round(sum(-qty*"unitCost")),0)::float8 FROM "StockMove" WHERE "tenantId"=${c.tid} AND type='PERDA' AND "createdAt">=${p.from} AND "createdAt"<${p.to}) AS losses,
      (SELECT coalesce(sum("amountCents"),0)::float8 FROM "Entry" WHERE "tenantId"=${c.tid} AND kind='SAIDA' AND origin='MANUAL' AND nature='FIXA' AND "canceledAt" IS NULL AND "dueDate">=${p.fromDay}::date AND "dueDate"<=${p.toDay}::date) AS fixed,
      (SELECT coalesce(sum("amountCents"),0)::float8 FROM "Entry" WHERE "tenantId"=${c.tid} AND kind='SAIDA' AND origin='MANUAL' AND nature='VARIAVEL' AND "canceledAt" IS NULL AND "dueDate">=${p.fromDay}::date AND "dueDate"<=${p.toDay}::date) AS variable,
      (SELECT coalesce(sum("amountCents"),0)::float8 FROM "Entry" WHERE "tenantId"=${c.tid} AND kind='ENTRADA' AND origin='MANUAL' AND "canceledAt" IS NULL AND "dueDate">=${p.fromDay}::date AND "dueDate"<=${p.toDay}::date) AS other,
      (SELECT coalesce(sum("amountCents") FILTER (WHERE kind='ENTRADA'),0)::float8 FROM "Entry" WHERE "tenantId"=${c.tid} AND "canceledAt" IS NULL AND "paidAt">=${p.from} AND "paidAt"<${p.to}) AS "cashIn",
      (SELECT coalesce(sum("amountCents") FILTER (WHERE kind='SAIDA'),0)::float8 FROM "Entry" WHERE "tenantId"=${c.tid} AND "canceledAt" IS NULL AND "paidAt">=${p.from} AND "paidAt"<${p.to}) AS "cashOut"`;
  const expenses = r.fixed + r.variable;
  return { ...r, expenses, gross: r.revenue - r.cogs, profit: r.revenue + r.other - r.cogs - r.commissions - r.losses - expenses } as Record<"revenue" | "sales" | "cogs" | "commissions" | "losses" | "fixed" | "variable" | "other" | "cashIn" | "cashOut" | "expenses" | "gross" | "profit", number>;
}

/** Contas em aberto: a receber, a pagar e quanto disso já venceu. */
export async function pending(c: Pick<AppCtx, "db" | "tid" | "tz">) {
  const today = localDay(new Date(), c.tz);
  const [r] = await c.db.$queryRaw<any[]>`
    SELECT coalesce(sum("amountCents") FILTER (WHERE kind='ENTRADA'),0)::float8 AS receivable,
           coalesce(sum("amountCents") FILTER (WHERE kind='SAIDA'),0)::float8 AS payable,
           coalesce(sum("amountCents") FILTER (WHERE kind='ENTRADA' AND "dueDate"<${today}::date),0)::float8 AS "receivableLate",
           coalesce(sum("amountCents") FILTER (WHERE kind='SAIDA' AND "dueDate"<${today}::date),0)::float8 AS "payableLate"
    FROM "Entry" WHERE "tenantId"=${c.tid} AND "paidAt" IS NULL AND "canceledAt" IS NULL`;
  return r as Record<"receivable" | "payable" | "receivableLate" | "payableLate", number>;
}

/** Faturamento e lucro bruto por dia, com zero nos dias sem venda. */
export async function dailySales(c: Pick<AppCtx, "db" | "tid" | "tz">, p: Period) {
  return c.db.$queryRaw<{ day: string; revenue: number; gross: number; sales: number }[]>`
    SELECT to_char(d,'YYYY-MM-DD') AS day, coalesce(s.rev,0)::float8 AS revenue, coalesce(s.rev-s.cost,0)::float8 AS gross, coalesce(s.n,0)::int AS sales
    FROM generate_series(${p.fromDay}::date, ${p.toDay}::date, interval '1 day') d
    LEFT JOIN (SELECT ("createdAt" AT TIME ZONE ${c.tz})::date AS dia, sum("totalCents") rev, sum("costCents") cost, count(*) n
      FROM "Sale" WHERE "tenantId"=${c.tid} AND status='CONCLUIDA' AND "createdAt">=${p.from} AND "createdAt"<${p.to} GROUP BY 1) s ON s.dia=d::date
    ORDER BY d`;
}
/** Dinheiro que entrou e saiu de fato, por dia. */
export async function cashFlow(c: Pick<AppCtx, "db" | "tid" | "tz">, p: Period) {
  return c.db.$queryRaw<{ day: string; in: number; out: number }[]>`
    SELECT to_char(d,'YYYY-MM-DD') AS day, coalesce(e.i,0)::float8 AS "in", coalesce(e.o,0)::float8 AS "out"
    FROM generate_series(${p.fromDay}::date, ${p.toDay}::date, interval '1 day') d
    LEFT JOIN (SELECT ("paidAt" AT TIME ZONE ${c.tz})::date AS dia, sum("amountCents") FILTER (WHERE kind='ENTRADA') i, sum("amountCents") FILTER (WHERE kind='SAIDA') o
      FROM "Entry" WHERE "tenantId"=${c.tid} AND "canceledAt" IS NULL AND "paidAt">=${p.from} AND "paidAt"<${p.to} GROUP BY 1) e ON e.dia=d::date
    ORDER BY d`;
}
export async function topItems(c: Pick<AppCtx, "db" | "tid">, p: Period, kind: "productId" | "serviceId", limit = 5) {
  const col = Prisma.raw(`i."${kind}"`);
  return c.db.$queryRaw<{ name: string; qty: number; total: number; cost: number }[]>`
    SELECT coalesce(pr.name, sv.name) AS name, sum(i.qty*i.factor)::float8 AS qty, sum(i."netCents")::float8 AS total, sum(i."costCents")::float8 AS cost
    FROM "SaleItem" i JOIN "Sale" s ON s.id=i."saleId" LEFT JOIN "Product" pr ON pr.id=i."productId" LEFT JOIN "Service" sv ON sv.id=i."serviceId"
    WHERE i."tenantId"=${c.tid} AND s.status='CONCLUIDA' AND ${col} IS NOT NULL AND s."createdAt">=${p.from} AND s."createdAt"<${p.to}
    GROUP BY ${col}, 1 ORDER BY total DESC LIMIT ${limit}`;
}

export async function payEntry(c: AppCtx, id: string, method: Exclude<Method, "A_PRAZO">) {
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const e = await tx.entry.findUnique({ where: { id } });
    if (!e || e.canceledAt) throw notFound("Lançamento não encontrado.");
    if (e.paidAt) throw bad("Este lançamento já está quitado.");
    const cash = await tx.cashSession.findFirst({ where: { closedAt: null } });
    return tx.entry.update({ where: { id }, data: { paidAt: new Date(), method, cashSessionId: cash?.id ?? null } });
  });
}

export async function cashSummary(db: Tx | AppCtx["db"], tid: string, id: string, openingCents: number) {
  const byMethod = await db.$queryRaw<{ method: Method; in: number; out: number }[]>`
    SELECT method::text AS method, coalesce(sum("amountCents") FILTER (WHERE kind='ENTRADA'),0)::float8 AS "in", coalesce(sum("amountCents") FILTER (WHERE kind='SAIDA'),0)::float8 AS "out"
    FROM "Entry" WHERE "tenantId"=${tid} AND "cashSessionId"=${id} AND "canceledAt" IS NULL GROUP BY method ORDER BY 2 DESC`;
  const cash = byMethod.find((m) => m.method === "DINHEIRO");
  return { byMethod, expectedCents: openingCents + (cash?.in ?? 0) - (cash?.out ?? 0) };
}

export async function payCommissions(c: AppCtx, professionalId: string, method: Exclude<Method, "A_PRAZO">) {
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const pro = await tx.professional.findUnique({ where: { id: professionalId } });
    if (!pro) throw notFound("Barbeiro não encontrado.");
    const open = await tx.commission.findMany({ where: { professionalId, paidAt: null } });
    const total = open.reduce((a, k) => a + k.amountCents, 0);
    if (total <= 0) throw bad("Não há comissão a pagar para este barbeiro.");
    await tx.commission.updateMany({ where: { id: { in: open.map((k) => k.id) } }, data: { paidAt: new Date() } });
    const cash = await tx.cashSession.findFirst({ where: { closedAt: null } });
    await tx.entry.create({ data: { tenantId: c.tid, kind: "SAIDA", origin: "COMISSAO", description: `Comissão de ${pro.name}`, category: "Comissões", amountCents: total, dueDate: dateOnly(localDay(new Date(), c.tz)), paidAt: new Date(), method, cashSessionId: cash?.id ?? null } });
    return { total, _log: `${pro.name}: R$ ${(total / 100).toFixed(2).replace(".", ",")}` };
  });
}
