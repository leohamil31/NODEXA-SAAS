import { Prisma } from "./db";
import type { AppCtx } from "./http";

/** Busca sem diferenciar acentos nem maiúsculas: "agua" encontra "Água". */
export const norm = (col: Prisma.Sql) => Prisma.sql`translate(lower(${col}), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;
export const likeTerm = (s: string) => `%${s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[%_\\]/g, "\\$&")}%`;

const COLS = { Product: ["name", "brand", "category"], Customer: ["name"], Supplier: ["name"] } as const;
export async function idsLike(c: Pick<AppCtx, "db" | "tid">, table: keyof typeof COLS, s: string) {
  const any = Prisma.join(COLS[table].map((k) => Prisma.sql`${norm(Prisma.raw(`"${k}"`))} LIKE ${likeTerm(s)}`), " OR ");
  const rows = await c.db.$queryRaw<{ id: string }[]>`SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE "tenantId"=${c.tid} AND (${any}) LIMIT 5000`;
  return rows.map((r) => r.id);
}
