type Env = Record<string, string | undefined>;

/** Conexão do sistema. Aceita também os nomes criados pela integração Supabase + Vercel. */
export function appDbUrl(env: Env = process.env) {
  const raw = env.DATABASE_URL || env.POSTGRES_PRISMA_URL || env.POSTGRES_URL || "";
  if (!raw) return "";
  const u = new URL(raw);
  if (/\.supabase\.(com|co)$/.test(u.hostname)) {
    // O driver "pg" trata sslmode=require como verificação completa e recusa o certificado do Supabase.
    u.searchParams.set("sslmode", "require");
    u.searchParams.set("uselibpqcompat", "true");
  }
  return u.toString();
}

/** Conexão das migrações: no pooler do Supabase, a porta 5432 é a de sessão. */
export function migrationUrl(env: Env = process.env) {
  const direct = env.DIRECT_URL || env.POSTGRES_URL_NON_POOLING;
  if (direct) return direct;
  const raw = env.DATABASE_URL || env.POSTGRES_PRISMA_URL || env.POSTGRES_URL || "";
  if (!raw) return "";
  const u = new URL(raw);
  if (u.hostname.endsWith(".pooler.supabase.com") && u.port === "6543") {
    u.port = "5432";
    u.searchParams.delete("pgbouncer");
  }
  return u.toString();
}
