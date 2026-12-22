import { z } from "zod";
import type { AppCtx } from "./http";
import { ApiError, notFound } from "./http";
import { METHODS, type Feature } from "@/lib/features";
import { cashFlow, dailySales, range, result, topItems, type Period } from "./finance";
import { customerStats } from "./customers";
import { addDays, localDay } from "./time";

export type ColType = "text" | "money" | "number" | "date" | "pct";
export type Report = { title: string; note?: string; columns: { key: string; label: string; type: ColType; sum?: boolean }[]; rows: Record<string, any>[] };
type Def = { label: string; feature: Feature; type?: "BARBEARIA" | "DISTRIBUIDORA"; period?: boolean; run: (c: AppCtx, p: Period) => Promise<Omit<Report, "title">> };

/** Reposição: média de saída dos últimos 30 dias, para cobrir 15 dias acima do mínimo. */
export async function restock(c: Pick<AppCtx, "db" | "tid" | "tz">) {
  return c.db.$queryRaw<{ id: string; name: string; unit: string; qty: number; min: number; daily: number; days: number | null; suggest: number; cost: number; supplier: string | null }[]>`
    SELECT * FROM (SELECT p.id, p.name, p.unit, p.qty::float8 AS qty, p."minQty"::float8 AS min, round(coalesce(v.out,0)/30,2)::float8 AS daily,
      CASE WHEN coalesce(v.out,0)>0 THEN floor(p.qty/(v.out/30))::int END AS days,
      greatest(0, ceil(p."minQty" + coalesce(v.out,0)/30*15 - p.qty))::float8 AS suggest,
      round(greatest(0, ceil(p."minQty" + coalesce(v.out,0)/30*15 - p.qty))*p.cost)::float8 AS cost, s.name AS supplier
    FROM "Product" p LEFT JOIN "Supplier" s ON s.id=p."supplierId"
    LEFT JOIN (SELECT i."productId", sum(i.qty*i.factor) AS out FROM "SaleItem" i JOIN "Sale" sa ON sa.id=i."saleId"
      WHERE i."tenantId"=${c.tid} AND sa.status='CONCLUIDA' AND sa."createdAt">=now()-interval '30 days' GROUP BY 1) v ON v."productId"=p.id
    WHERE p."tenantId"=${c.tid} AND p.active) x WHERE suggest>0 AND (qty<=min OR coalesce(days,999)<=7) ORDER BY days NULLS LAST, name LIMIT 500`;
}
export async function professionalStats(c: Pick<AppCtx, "db" | "tid">, p: Period) {
  return c.db.$queryRaw<any[]>`
    SELECT f.id, f.name, f.active, f."commissionPct" AS pct, coalesce(s.n,0)::int AS sales, coalesce(s.total,0)::float8 AS total, coalesce(k.amount,0)::float8 AS commission, coalesce(o.amount,0)::float8 AS open, coalesce(a.faltas,0)::int AS missed
    FROM "Professional" f
    LEFT JOIN (SELECT "professionalId", count(*) n, sum("totalCents") total FROM "Sale" WHERE "tenantId"=${c.tid} AND status='CONCLUIDA' AND "createdAt">=${p.from} AND "createdAt"<${p.to} GROUP BY 1) s ON s."professionalId"=f.id
    LEFT JOIN (SELECT "professionalId", sum("amountCents") amount FROM "Commission" WHERE "tenantId"=${c.tid} AND "createdAt">=${p.from} AND "createdAt"<${p.to} GROUP BY 1) k ON k."professionalId"=f.id
    LEFT JOIN (SELECT "professionalId", sum("amountCents") amount FROM "Commission" WHERE "tenantId"=${c.tid} AND "paidAt" IS NULL GROUP BY 1) o ON o."professionalId"=f.id
    LEFT JOIN (SELECT "professionalId", count(*) faltas FROM "Appointment" WHERE "tenantId"=${c.tid} AND status='FALTOU' AND "startsAt">=${p.from} AND "startsAt"<${p.to} GROUP BY 1) a ON a."professionalId"=f.id
    WHERE f."tenantId"=${c.tid} AND (f.active OR s.n>0 OR o.amount<>0) ORDER BY total DESC, f.name`;
}

const REPORTS: Record<string, Def> = {
  resultado: { label: "Resultado do período", feature: "RELATORIOS", period: true, run: async (c, p) => {
    const r = await result(c, p);
    const line = (item: string, valor: number) => ({ item, valor });
    return {
      note: "Compras de mercadoria não aparecem como despesa: o custo entra quando o produto é vendido.",
      columns: [{ key: "item", label: "Item", type: "text" }, { key: "valor", label: "Valor", type: "money" }],
      rows: [line("Vendas", r.revenue), line("Custo dos produtos vendidos", -r.cogs), line("Lucro bruto", r.gross), line("Outras receitas", r.other), ...(c.tenant.type === "BARBEARIA" ? [line("Comissões", -r.commissions)] : []), line("Perdas de estoque", -r.losses), line("Despesas fixas", -r.fixed), line("Despesas variáveis", -r.variable), line("Lucro estimado", r.profit)],
    };
  } },
  vendas: { label: "Vendas por dia", feature: "RELATORIOS", period: true, run: async (c, p) => ({
    columns: [{ key: "day", label: "Dia", type: "date" }, { key: "sales", label: "Vendas", type: "number", sum: true }, { key: "revenue", label: "Faturamento", type: "money", sum: true }, { key: "gross", label: "Lucro bruto", type: "money", sum: true }],
    rows: await dailySales(c, p),
  }) },
  fluxo: { label: "Fluxo de caixa", feature: "RELATORIOS", period: true, run: async (c, p) => {
    let acc = 0;
    return {
      note: "Considera a data em que o dinheiro entrou ou saiu. O acumulado começa em zero no primeiro dia do período.",
      columns: [{ key: "day", label: "Dia", type: "date" }, { key: "in", label: "Entradas", type: "money", sum: true }, { key: "out", label: "Saídas", type: "money", sum: true }, { key: "net", label: "Saldo do dia", type: "money", sum: true }, { key: "acc", label: "Acumulado", type: "money" }],
      rows: (await cashFlow(c, p)).map((d) => ({ ...d, net: d.in - d.out, acc: (acc += d.in - d.out) })),
    };
  } },
  pagamentos: { label: "Formas de pagamento", feature: "RELATORIOS", period: true, run: async (c, p) => ({
    columns: [{ key: "method", label: "Forma", type: "text" }, { key: "n", label: "Vendas", type: "number", sum: true }, { key: "total", label: "Total", type: "money", sum: true }],
    rows: (await c.db.$queryRaw<any[]>`SELECT method::text, count(*)::int n, sum("totalCents")::float8 total FROM "Sale" WHERE "tenantId"=${c.tid} AND status='CONCLUIDA' AND "createdAt">=${p.from} AND "createdAt"<${p.to} GROUP BY 1 ORDER BY 3 DESC`).map((r) => ({ ...r, method: METHODS[r.method as keyof typeof METHODS] })),
  }) },
  servicos: { label: "Serviços mais vendidos", feature: "RELATORIOS", type: "BARBEARIA", period: true, run: async (c, p) => ({
    columns: [{ key: "name", label: "Serviço", type: "text" }, { key: "qty", label: "Quantidade", type: "number", sum: true }, { key: "total", label: "Faturamento", type: "money", sum: true }],
    rows: await topItems(c, p, "serviceId", 500),
  }) },
  barbeiros: { label: "Desempenho dos barbeiros", feature: "EQUIPE", type: "BARBEARIA", period: true, run: async (c, p) => ({
    columns: [{ key: "name", label: "Barbeiro", type: "text" }, { key: "sales", label: "Atendimentos", type: "number", sum: true }, { key: "missed", label: "Faltas de clientes", type: "number", sum: true }, { key: "total", label: "Faturamento", type: "money", sum: true }, { key: "commission", label: "Comissão", type: "money", sum: true }, { key: "open", label: "Comissão a pagar (total)", type: "money", sum: true }],
    rows: await professionalStats(c, p),
  }) },
  produtos: { label: "Produtos: vendas e margem", feature: "RELATORIOS_AVANCADOS", period: true, run: async (c, p) => ({
    columns: [{ key: "name", label: "Produto", type: "text" }, { key: "qty", label: "Quantidade", type: "number" }, { key: "total", label: "Faturamento", type: "money", sum: true }, { key: "cost", label: "Custo", type: "money", sum: true }, { key: "profit", label: "Lucro", type: "money", sum: true }, { key: "margin", label: "Margem", type: "pct" }],
    rows: (await topItems(c, p, "productId", 2000)).map((r) => ({ ...r, profit: r.total - r.cost, margin: r.total ? ((r.total - r.cost) / r.total) * 100 : 0 })),
  }) },
  vendedores: { label: "Vendas por vendedor", feature: "EQUIPE", type: "DISTRIBUIDORA", period: true, run: async (c, p) => ({
    columns: [{ key: "name", label: "Vendedor", type: "text" }, { key: "n", label: "Vendas", type: "number", sum: true }, { key: "total", label: "Faturamento", type: "money", sum: true }, { key: "ticket", label: "Valor médio", type: "money" }],
    rows: await c.db.$queryRaw<any[]>`SELECT max("sellerName") AS name, count(*)::int n, sum("totalCents")::float8 total, round(avg("totalCents"))::float8 ticket FROM "Sale" WHERE "tenantId"=${c.tid} AND status='CONCLUIDA' AND "createdAt">=${p.from} AND "createdAt"<${p.to} GROUP BY "sellerId" ORDER BY 3 DESC`,
  }) },
  despesas: { label: "Despesas por categoria", feature: "RELATORIOS", period: true, run: async (c, p) => ({
    columns: [{ key: "category", label: "Categoria", type: "text" }, { key: "nature", label: "Tipo", type: "text" }, { key: "total", label: "Total", type: "money", sum: true }],
    rows: await c.db.$queryRaw<any[]>`SELECT coalesce(nullif(category,''),'Sem categoria') AS category, CASE nature WHEN 'FIXA' THEN 'Fixa' ELSE 'Variável' END AS nature, sum("amountCents")::float8 total FROM "Entry" WHERE "tenantId"=${c.tid} AND kind='SAIDA' AND origin='MANUAL' AND "canceledAt" IS NULL AND "dueDate">=${p.fromDay}::date AND "dueDate"<=${p.toDay}::date GROUP BY 1,2 ORDER BY 3 DESC`,
  }) },
  clientes: { label: "Clientes: gasto e frequência", feature: "RELATORIOS_AVANCADOS", run: async (c) => ({
    columns: [{ key: "name", label: "Cliente", type: "text" }, { key: "visits", label: "Compras", type: "number", sum: true }, { key: "spent", label: "Total gasto", type: "money", sum: true }, { key: "every", label: "Compra a cada (dias)", type: "number" }, { key: "lastDay", label: "Última compra", type: "date" }, { key: "favorite", label: "Mais comprado", type: "text" }],
    rows: (await customerStats(c)).filter((x) => x.visits).sort((a, b) => b.spent - a.spent).map((x) => ({ name: x.name, visits: x.visits, spent: x.spent, favorite: x.favorite, lastDay: x.last && localDay(x.last, c.tz), every: x.visits > 1 ? Math.round((x.last!.getTime() - x.first!.getTime()) / 86_400_000 / (x.visits - 1)) : null })),
  }) },
  estoque: { label: "Posição do estoque", feature: "RELATORIOS", run: async (c) => ({
    columns: [{ key: "name", label: "Produto", type: "text" }, { key: "category", label: "Categoria", type: "text" }, { key: "qty", label: "Saldo", type: "number" }, { key: "unit", label: "Unidade", type: "text" }, { key: "cost", label: "Custo unitário", type: "money" }, { key: "price", label: "Preço", type: "money" }, { key: "value", label: "Valor em estoque", type: "money", sum: true }],
    rows: await c.db.$queryRaw<any[]>`SELECT name, category, qty::float8, unit, round(cost)::float8 AS cost, "priceCents"::float8 AS price, round(qty*cost)::float8 AS value FROM "Product" WHERE "tenantId"=${c.tid} AND active ORDER BY name`,
  }) },
  reposicao: { label: "Sugestão de compra", feature: "RELATORIOS", run: async (c) => ({
    note: "Calculada pela saída média dos últimos 30 dias, para cobrir 15 dias acima do estoque mínimo.",
    columns: [{ key: "name", label: "Produto", type: "text" }, { key: "qty", label: "Saldo", type: "number" }, { key: "daily", label: "Saída por dia", type: "number" }, { key: "days", label: "Dura (dias)", type: "number" }, { key: "suggest", label: "Comprar", type: "number" }, { key: "cost", label: "Custo estimado", type: "money", sum: true }, { key: "supplier", label: "Fornecedor", type: "text" }],
    rows: await restock(c),
  }) },
  perdas: { label: "Perdas e avarias", feature: "RELATORIOS", period: true, run: async (c, p) => ({
    columns: [{ key: "day", label: "Dia", type: "date" }, { key: "name", label: "Produto", type: "text" }, { key: "qty", label: "Quantidade", type: "number" }, { key: "value", label: "Prejuízo", type: "money", sum: true }, { key: "reason", label: "Motivo", type: "text" }, { key: "user", label: "Registrado por", type: "text" }],
    rows: await c.db.$queryRaw<any[]>`SELECT to_char(m."createdAt" AT TIME ZONE ${c.tz},'YYYY-MM-DD') AS day, p.name, (-m.qty)::float8 AS qty, round(-m.qty*m."unitCost")::float8 AS value, m.reason, m."userName" AS user FROM "StockMove" m JOIN "Product" p ON p.id=m."productId" WHERE m."tenantId"=${c.tid} AND m.type='PERDA' AND m."createdAt">=${p.from} AND m."createdAt"<${p.to} ORDER BY m."createdAt" DESC`,
  }) },
};

export const listReports = (c: AppCtx) => Object.entries(REPORTS).filter(([, d]) => !d.type || d.type === c.tenant.type).map(([id, d]) => ({ id, label: d.label, period: !!d.period, locked: !c.features.includes(d.feature) }));
export async function runReport(c: AppCtx, id: string, p?: Period): Promise<Report & { period?: string }> {
  const d = REPORTS[id];
  if (!d || (d.type && d.type !== c.tenant.type)) throw notFound("Relatório não encontrado.");
  if (!c.features.includes(d.feature)) throw new ApiError(403, "Seu plano não inclui este relatório.", "PLANO");
  const today = localDay(new Date(), c.tz);
  const pp = p ?? range(addDays(today, -29), today, c.tz);
  const br = (s: string) => s.split("-").reverse().join("/");
  return { title: d.label, ...(await d.run(c, pp)), period: d.period ? `${br(pp.fromDay)} a ${br(pp.toDay)}` : `Posição em ${br(today)}` };
}
export const formatSchema = z.enum(["xlsx", "pdf"]);
