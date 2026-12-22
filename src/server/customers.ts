import { Prisma } from "./db";
import type { AppCtx } from "./http";
import { likeTerm, norm } from "./search";
import type { Segment } from "@/lib/segment";
import { addDays, localDay, zoned } from "./time";

export type CustomerStats = {
  id: string; name: string; phone: string; whatsapp: string; email: string; birthDate: Date | null; consentAt: Date | null; optOutAt: Date | null; unsubToken: string; loyaltyPoints: number; active: boolean;
  visits: number; spent: number; last: Date | null; first: Date | null; favorite: string | null;
};
type C = Pick<AppCtx, "db" | "tid" | "tz">;

/** Clientes com histórico calculado das vendas. O segmento filtra o público das campanhas. */
export async function customerStats(c: C, opt: { segment?: Segment; search?: string; id?: string; limit?: number; offset?: number; includeInactive?: boolean } = {}) {
  const w: Prisma.Sql[] = [Prisma.sql`c."tenantId"=${c.tid}`];
  if (!opt.includeInactive && !opt.id) w.push(Prisma.sql`c.active`);
  if (opt.id) w.push(Prisma.sql`c.id=${opt.id}`);
  if (opt.search) {
    const like = likeTerm(opt.search), digits = opt.search.replace(/\D/g, "");
    w.push(digits.length >= 3
      ? Prisma.sql`(${norm(Prisma.sql`c.name`)} LIKE ${like} OR regexp_replace(c.phone||' '||c.whatsapp||' '||c.document,'\D','','g') LIKE ${"%" + digits + "%"})`
      : Prisma.sql`(${norm(Prisma.sql`c.name`)} LIKE ${like} OR c.email LIKE ${like})`);
  }
  const s = opt.segment;
  if (s) {
    const today = localDay(new Date(), c.tz);
    const since = zoned(addDays(today, -s.days), 0, c.tz);
    const recent = Prisma.sql`SELECT s2."customerId" FROM "Sale" s2 WHERE s2."tenantId"=${c.tid} AND s2.status='CONCLUIDA' AND s2."customerId"=c.id AND s2."createdAt">=${since}`;
    if (s.base === "INATIVOS") w.push(Prisma.sql`st.last < ${since} AND NOT EXISTS (SELECT 1 FROM "Appointment" a WHERE a."customerId"=c.id AND a."startsAt">now() AND a.status IN ('AGENDADO','CONFIRMADO'))`);
    if (s.base === "ANIVERSARIO") w.push(Prisma.sql`c."birthDate" IS NOT NULL AND EXISTS (SELECT 1 FROM generate_series(${today}::date, ${today}::date + ${s.days}::int, interval '1 day') d
      WHERE to_char(d,'MM-DD') = to_char(c."birthDate",'MM-DD') OR (to_char(c."birthDate",'MM-DD')='02-29' AND to_char(d,'MM-DD')='02-28' AND extract(day from d + interval '1 day')=1))`);
    if (s.base === "FREQUENTES") w.push(Prisma.sql`(SELECT count(*) FROM (${recent}) x) >= ${Math.max(1, s.min)}`);
    if (s.base === "MAIOR_GASTO") w.push(Prisma.sql`(SELECT coalesce(sum(s2."totalCents"),0) FROM "Sale" s2 WHERE s2."customerId"=c.id AND s2.status='CONCLUIDA' AND s2."createdAt">=${since}) >= ${Math.max(1, s.min)}`);
    if (s.base === "PRODUTO") {
      const like = likeTerm(s.term), hit = Prisma.join(["p.name", "p.category", "p.brand", "v.name"].map((k) => Prisma.sql`${norm(Prisma.raw(k))} LIKE ${like}`), " OR ");
      w.push(Prisma.sql`EXISTS (SELECT 1 FROM "Sale" s2 JOIN "SaleItem" i ON i."saleId"=s2.id LEFT JOIN "Product" p ON p.id=i."productId" LEFT JOIN "Service" v ON v.id=i."serviceId"
        WHERE s2."customerId"=c.id AND s2.status='CONCLUIDA' AND s2."createdAt">=${since} AND (${hit}))`);
    }
  }
  return c.db.$queryRaw<CustomerStats[]>`
    SELECT c.*, coalesce(st.n,0)::int AS visits, coalesce(st.spent,0)::float8 AS spent, st.last, st.first,
      (SELECT coalesce(p.name, v.name) FROM "SaleItem" i JOIN "Sale" s3 ON s3.id=i."saleId" LEFT JOIN "Product" p ON p.id=i."productId" LEFT JOIN "Service" v ON v.id=i."serviceId"
        WHERE s3."customerId"=c.id AND s3.status='CONCLUIDA' GROUP BY 1 ORDER BY count(*) DESC, sum(i."netCents") DESC LIMIT 1) AS favorite
    FROM "Customer" c
    LEFT JOIN LATERAL (SELECT count(*) n, sum("totalCents") spent, max("createdAt") last, min("createdAt") first FROM "Sale" WHERE "customerId"=c.id AND "tenantId"=${c.tid} AND status='CONCLUIDA') st ON true
    WHERE ${Prisma.join(w, " AND ")}
    ORDER BY c.name LIMIT ${opt.limit ?? 5000} OFFSET ${opt.offset ?? 0}`;
}
