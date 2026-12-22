import { Prisma, prisma, tenantDb } from "./db";
import type { Tenant } from "@/generated/prisma/client";
import { addDays, dateOnly, localDay, localMinutes } from "./time";

const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Gera os avisos da empresa. A chave única evita repetir o mesmo aviso no mesmo dia. */
export async function refreshNotifications(t: Tenant, force = false) {
  // Só um pedido por vez faz a atualização, no máximo a cada 5 minutos.
  const got = await prisma.tenant.updateMany({ where: { id: t.id, OR: force ? undefined : [{ notifiedAt: null }, { notifiedAt: { lt: new Date(Date.now() - 5 * 60_000) } }] }, data: { notifiedAt: new Date() } });
  if (!got.count) return;
  const db = tenantDb(t.id), now = new Date(), today = localDay(now, t.timezone);
  const list: { key: string; kind: string; title: string; href: string }[] = [];

  const low = await db.$queryRaw<{ id: string; name: string; qty: number; unit: string }[]>(Prisma.sql`SELECT id, name, qty::float8 AS qty, unit FROM "Product" WHERE "tenantId"=${t.id} AND active AND "minQty">0 AND qty<="minQty" ORDER BY qty/"minQty" LIMIT 20`);
  for (const p of low) list.push({ key: `baixo:${p.id}:${today}`, kind: "Estoque baixo", title: p.qty <= 0 ? `${p.name} acabou` : `${p.name}: restam ${p.qty.toLocaleString("pt-BR")} ${p.unit}`, href: "estoque" });

  const batches = await db.batch.findMany({ where: { qty: { gt: 0 }, expiresAt: { lte: dateOnly(addDays(today, t.expiryDays)) } }, include: { product: true }, orderBy: { expiresAt: "asc" }, take: 20 });
  for (const b of batches) {
    const d = b.expiresAt.toISOString().slice(0, 10);
    list.push({ key: `validade:${b.id}:${d < today ? "vencido" : d <= addDays(today, 7) ? "7dias" : "perto"}`, kind: "Validade", title: `${b.product.name}: ${Number(b.qty).toLocaleString("pt-BR")} ${b.product.unit} ${d < today ? "venceram" : "vencem"} em ${d.split("-").reverse().join("/")}`, href: "estoque" });
  }

  const soon = await db.appointment.findMany({ where: { status: { in: ["AGENDADO", "CONFIRMADO"] }, startsAt: { gte: now, lte: new Date(now.getTime() + 60 * 60_000) } }, include: { customer: true, professional: true } });
  for (const a of soon) {
    const m = localMinutes(a.startsAt, t.timezone);
    list.push({ key: `agenda:${a.id}:${a.startsAt.getTime()}`, kind: "Agendamento próximo", title: `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")} ${a.customer.name} com ${a.professional.name}`, href: "agenda" });
  }

  const due = await db.entry.findMany({ where: { paidAt: null, canceledAt: null, dueDate: { lte: dateOnly(addDays(today, 3)) } }, orderBy: { dueDate: "asc" }, take: 30 });
  for (const e of due) {
    const d = e.dueDate.toISOString().slice(0, 10), late = d < today;
    list.push({ key: `conta:${e.id}:${late ? "atrasada" : "vencendo"}`, kind: e.kind === "SAIDA" ? "Conta a pagar" : "Pagamento pendente", title: `${e.description} (${brl(e.amountCents)}) ${late ? "venceu" : d === today ? "vence hoje," : "vence"} em ${d.split("-").reverse().join("/")}`.replace("hoje, em", "hoje, "), href: "financeiro" });
  }

  const [{ n }] = await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM (SELECT "customerId" FROM "Sale" WHERE "tenantId"=${t.id} AND status='CONCLUIDA' AND "customerId" IS NOT NULL GROUP BY 1 HAVING max("createdAt") < now() - ${t.inactiveDays} * interval '1 day') x`;
  const week = addDays(today, -new Date(today).getUTCDay());
  if (n) list.push({ key: `inativos:${week}`, kind: "Clientes inativos", title: `${plural(n, "cliente não compra", "clientes não compram")} há mais de ${t.inactiveDays} dias`, href: "clientes" });

  const cash = await db.cashSession.findFirst({ where: { closedAt: null } });
  if (cash && localDay(cash.openedAt, t.timezone) < today) list.push({ key: `caixa:${cash.id}`, kind: "Fechamento de caixa", title: `O caixa aberto em ${localDay(cash.openedAt, t.timezone).split("-").reverse().join("/")} ainda não foi fechado`, href: "financeiro" });

  if (list.length) await db.notification.createMany({ data: list.map((x) => ({ ...x, tenantId: t.id })), skipDuplicates: true });
}
