import type { Tx } from "./db";
import { bad, notFound, type AppCtx } from "./http";
import { dateOnly, localDay } from "./time";

export const num = (d: unknown) => Number(d);
export const round3 = (n: number) => Math.round(n * 1000) / 1000;
type Who = Pick<AppCtx, "tid" | "tz" | "me">;
export type BatchUse = { id: string; qty: number };

type MoveInput = { type: "ENTRADA" | "SAIDA" | "VENDA" | "PERDA" | "AJUSTE" | "DEVOLUCAO"; qty: number; unitCost?: number; reason?: string };

/** Altera o saldo e grava a movimentação. Chame com a empresa bloqueada (lockTenant). */
export async function applyMove(tx: Tx, c: Who, productId: string, m: MoveInput) {
  const p = await tx.product.findUnique({ where: { id: productId } });
  if (!p) throw notFound("Produto não encontrado.");
  const balance = round3(num(p.qty) + m.qty);
  if (balance < 0) throw bad(`Estoque insuficiente de ${p.name}: há ${num(p.qty).toLocaleString("pt-BR")} ${p.unit}.`);
  let cost = num(p.cost);
  // Custo médio ponderado: só entradas com custo informado mudam o custo.
  if (m.type === "ENTRADA" && m.unitCost != null && balance > 0) cost = (num(p.qty) * cost + m.qty * m.unitCost) / balance;
  await tx.product.update({ where: { id: productId }, data: { qty: balance, cost } });
  await tx.stockMove.create({ data: { tenantId: c.tid, productId, type: m.type, qty: m.qty, balance, unitCost: m.unitCost ?? num(p.cost), reason: m.reason ?? "", userName: c.me.name } });
  return { product: p, balance };
}

export async function addBatch(tx: Tx, tid: string, productId: string, qty: number, expiresAt: Date, code = "") {
  const same = await tx.batch.findFirst({ where: { productId, expiresAt, code } });
  if (same) await tx.batch.update({ where: { id: same.id }, data: { qty: { increment: qty } } });
  else await tx.batch.create({ data: { tenantId: tid, productId, qty, expiresAt, code } });
}

/**
 * Baixa dos lotes, sempre do que vence primeiro. `sellable` ignora lotes vencidos e
 * recusa a operação se o restante não cobrir a quantidade.
 */
export async function useBatches(tx: Tx, c: Who, productId: string, qty: number, opt: { sellable?: boolean; batchId?: string | null } = {}): Promise<BatchUse[]> {
  const p = await tx.product.findUniqueOrThrow({ where: { id: productId } });
  const today = dateOnly(localDay(new Date(), c.tz));
  const all = await tx.batch.findMany({ where: { productId, qty: { gt: 0 } }, orderBy: { expiresAt: "asc" } });
  const inBatches = all.reduce((a, b) => a + num(b.qty), 0);
  const expired = all.filter((b) => b.expiresAt < today).reduce((a, b) => a + num(b.qty), 0);
  const used: BatchUse[] = [];
  let left = qty;
  const take = async (list: typeof all) => {
    for (const b of list) {
      const n = round3(Math.min(left, num(b.qty)));
      if (n <= 0) continue;
      await tx.batch.update({ where: { id: b.id }, data: { qty: { decrement: n } } });
      used.push({ id: b.id, qty: n });
      left = round3(left - n);
    }
  };
  if (opt.batchId) {
    const b = all.find((x) => x.id === opt.batchId);
    if (!b || num(b.qty) < qty) throw bad(`O lote escolhido tem só ${b ? num(b.qty).toLocaleString("pt-BR") : 0} ${p.unit}.`);
    await take([b]);
    return used;
  }
  if (opt.sellable && round3(num(p.qty) - expired) < qty && num(p.qty) >= qty)
    throw bad(`${p.name} tem ${expired.toLocaleString("pt-BR")} ${p.unit} vencidas. Registre a perda antes de vender essa quantidade.`);
  await take(opt.sellable ? all.filter((b) => b.expiresAt >= today) : all);
  // O que sobra sai do saldo sem lote.
  if (left > 0 && round3(num(p.qty) - inBatches) < left && num(p.qty) >= qty) throw bad(`Confira os lotes de ${p.name}: o saldo não fecha.`);
  return used;
}
export async function returnBatches(tx: Tx, uses: BatchUse[]) {
  for (const u of uses) await tx.batch.updateMany({ where: { id: u.id }, data: { qty: { increment: u.qty } } });
}
