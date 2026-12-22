import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "@/generated/prisma/client";
import { appDbUrl } from "@/lib/db-url";

const g = globalThis as unknown as { __prisma?: PrismaClient };

function create() {
  const connectionString = appDbUrl();
  if (!connectionString) throw new Error("Defina DATABASE_URL no arquivo .env");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max: Number(process.env.DB_POOL || (process.env.VERCEL ? 4 : 10)) }) });
}
/** Acesso sem filtro de empresa: use só no painel master, login e rotinas da plataforma. */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_, key) {
    g.__prisma ??= create();
    const v = (g.__prisma as any)[key];
    return typeof v === "function" ? v.bind(g.__prisma) : v;
  },
});

const PLATFORM_ONLY = new Set(["Plan", "PlatformSetting", "PlatformCoupon", "Session", "PasswordReset", "RateLimit"]);

/**
 * Cliente restrito a uma empresa: toda leitura e escrita recebe o tenantId aqui,
 * então esquecer o filtro numa consulta não vaza dados de outra empresa.
 * Exceção: $queryRaw não passa por este filtro e precisa citar o tenantId.
 */
export function tenantDb(tenantId: string) {
  return prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (PLATFORM_ONLY.has(model)) throw new Error(`${model} não é acessível pela empresa`);
          const a: any = { ...(args ?? {}) };
          const scope = model === "Tenant" ? { id: tenantId } : { tenantId };
          const many = /^(findFirst|findFirstOrThrow|findMany|count|aggregate|groupBy|updateMany|updateManyAndReturn|deleteMany)$/;
          const one = /^(findUnique|findUniqueOrThrow|update|delete)$/;
          if (many.test(operation)) a.where = a.where ? { AND: [a.where, scope] } : scope;
          else if (one.test(operation)) a.where = { ...a.where, ...scope };
          else if (model !== "Tenant" && operation === "create") a.data = { ...a.data, tenantId };
          else if (model !== "Tenant" && /^createMany/.test(operation)) {
            a.data = (Array.isArray(a.data) ? a.data : [a.data]).map((d: any) => ({ ...d, tenantId }));
          } else throw new Error(`Operação ${operation} em ${model} não é permitida no escopo da empresa`);
          if (/^update/.test(operation) && a.data && "tenantId" in a.data) throw new Error("tenantId não pode ser alterado");
          return query(a);
        },
      },
    },
  });
}
export type Db = ReturnType<typeof tenantDb>;
export type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

/** Uma operação de estoque, venda ou caixa por vez em cada empresa. */
export async function lockTenant(tx: Pick<Tx, "$queryRaw">, tenantId: string) {
  await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR NO KEY UPDATE`;
}
export { Prisma };
