import { NextRequest, NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import { prisma, tenantDb, Prisma, type Db } from "./db";
import { currentUser, type Session } from "./auth";
import type { Feature, RoleKey } from "@/lib/features";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = "") { super(message); }
}
export const bad = (m: string) => new ApiError(400, m);
export const notFound = (m = "Registro não encontrado.") => new ApiError(404, m);

export function json(data: unknown, status = 200) {
  const text = JSON.stringify(data ?? { ok: true }, function (k, v) {
    const raw = (this as any)[k];
    return Prisma.Decimal.isDecimal(raw) ? Number(raw) : typeof v === "bigint" ? Number(v) : v;
  });
  return new NextResponse(text, { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

export function clientIp(req: NextRequest) {
  return req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}
export async function rateLimit(key: string, max: number, minutes: number) {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" (key, count, "resetAt") VALUES (${key}, 1, now() + ${minutes} * interval '1 minute')
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN "RateLimit"."resetAt" < now() THEN 1 ELSE "RateLimit".count + 1 END,
      "resetAt" = CASE WHEN "RateLimit"."resetAt" < now() THEN excluded."resetAt" ELSE "RateLimit"."resetAt" END
    RETURNING count`;
  if (rows[0].count > max) throw new ApiError(429, "Muitas tentativas. Aguarde alguns minutos e tente de novo.");
}

export type Ctx = {
  req: NextRequest;
  params: Record<string, string>;
  q: URLSearchParams;
  body: <T>(schema: ZodType<T, any>) => Promise<T>;
};
/** Contexto das rotas de uma empresa: `db` já vem restrito a ela. */
export type AppCtx = Ctx & { me: Session["user"]; tenant: NonNullable<Session["tenant"]>; tid: string; tz: string; sub: NonNullable<Session["sub"]>; features: string[]; db: Db };
export type MasterCtx = Ctx & { me: Session["user"] };

type Opts = {
  log?: string; // descrição gravada no histórico de atividades
  roles?: RoleKey[];
  feature?: Feature;
  type?: "BARBEARIA" | "DISTRIBUIDORA";
  open?: boolean; // liberada mesmo com assinatura vencida
};
type Route<C> = Opts & { method: string; path: string[]; handler: (c: C) => Promise<unknown> };

export const ADM: RoleKey[] = ["DONO", "GERENTE"];
export const OWNER: RoleKey[] = ["DONO"];

export function makeRouter<C extends Ctx>() {
  const routes: Route<C>[] = [];
  const add = (method: string) => (path: string, opts: Opts, handler: (c: C) => Promise<unknown>) => {
    routes.push({ method, path: path.split("/"), handler, ...opts });
  };
  const match = (method: string, path: string[]) => {
    for (const r of routes) {
      if (r.method !== method || r.path.length !== path.length) continue;
      const params: Record<string, string> = {};
      if (r.path.every((p, i) => (p[0] === ":" ? ((params[p.slice(1)] = path[i]), true) : p === path[i]))) return { route: r, params };
    }
  };
  return { get: add("GET"), post: add("POST"), put: add("PUT"), del: add("DELETE"), match };
}

function translate(e: any): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof ZodError) {
    const i = e.issues[0];
    return new ApiError(400, i.message, i.path.join("."));
  }
  const text = `${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})} ${JSON.stringify(e?.cause ?? {})}`;
  if (text.includes("Appointment_sem_conflito")) return new ApiError(409, "Esse barbeiro já tem um atendimento nesse horário.");
  if (text.includes("CashSession_um_aberto")) return new ApiError(409, "Já existe um caixa aberto.");
  if (e?.code === "P2002") {
    const what = /barcode/.test(text) ? "este código de barras" : /email/.test(text) ? "este e-mail" : /code/.test(text.replace("P2002", "")) ? "este código" : "estes dados";
    return new ApiError(409, `Já existe um cadastro com ${what}.`);
  }
  if (e?.code === "P2003") return new ApiError(409, "O registro está ligado a outros dados ou aponta para algo que não existe.", "FK");
  if (e?.code === "P2025") return notFound();
  if (e instanceof SyntaxError) return bad("Dados inválidos.");
  console.error(e);
  return new ApiError(500, "Algo deu errado do nosso lado. Tente de novo em instantes.");
}

function baseCtx(req: NextRequest, params: Record<string, string>): Ctx {
  return {
    req, params, q: req.nextUrl.searchParams,
    body: async (schema) => schema.parse(await req.json().catch(() => { throw bad("Dados inválidos."); })),
  };
}
/** Bloqueia envio de formulário a partir de outro site (CSRF). */
function checkOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (req.method === "GET" || !origin) return;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (new URL(origin).host !== host) throw new ApiError(403, "Origem não permitida.");
}

export async function audit(a: { tenantId?: string | null; tenantName?: string; userId?: string; userName?: string; action: string; detail?: string }) {
  await prisma.auditLog.create({ data: { ...a, detail: (a.detail ?? "").slice(0, 300) } });
}

type Handler = (req: NextRequest, p: { params: Promise<{ path: string[] }> }) => Promise<Response>;
const wrap = (fn: (req: NextRequest, path: string[]) => Promise<Response>): Handler => async (req, { params }) => {
  try {
    checkOrigin(req);
    return await fn(req, (await params).path);
  } catch (e) {
    const err = translate(e);
    return json({ error: err.message, code: err.code }, err.status);
  }
};
const describe = (r: unknown) => (r && typeof r === "object" ? String((r as any)._log ?? (r as any).name ?? (r as any).description ?? (r as any).code ?? "") : "");
function reply(r: unknown) {
  if (r instanceof Response) return r;
  if (r && typeof r === "object" && "_log" in r) { const { _log, ...rest } = r as any; return json(rest); }
  return json(r);
}

export function serveApp(router: ReturnType<typeof makeRouter<AppCtx>>) {
  return wrap(async (req, path) => {
    const s = await currentUser();
    if (!s) throw new ApiError(401, "Entre na sua conta para continuar.", "LOGIN");
    if (!s.tenant) throw new ApiError(403, "Área exclusiva das empresas.");
    if (s.tenant.blocked) throw new ApiError(403, "O acesso desta empresa está bloqueado.", "BLOQUEADA");
    const m = router.match(req.method, path);
    if (!m) throw notFound("Endereço não encontrado.");
    const { route } = m;
    if (route.type && route.type !== s.tenant.type) throw new ApiError(403, "Recurso indisponível para este tipo de empresa.");
    if (!route.open && !s.access!.ok) throw new ApiError(402, s.access!.warning, "ASSINATURA");
    if (route.roles && !route.roles.includes(s.user.role)) throw new ApiError(403, "Seu usuário não tem permissão para isso.");
    if (route.feature && !s.features.includes(route.feature)) throw new ApiError(403, "Seu plano não inclui este recurso.", "PLANO");
    const c: AppCtx = { ...baseCtx(req, m.params), me: s.user, tenant: s.tenant, tid: s.tenant.id, tz: s.tenant.timezone, sub: s.sub!, features: s.features, db: tenantDb(s.tenant.id) };
    const r = await route.handler(c);
    if (route.log) await audit({ tenantId: c.tid, tenantName: c.tenant.name, userId: c.me.id, userName: c.me.name, action: route.log, detail: describe(r) });
    return reply(r);
  });
}
export function serveMaster(router: ReturnType<typeof makeRouter<MasterCtx>>) {
  return wrap(async (req, path) => {
    const s = await currentUser();
    if (!s) throw new ApiError(401, "Entre na sua conta para continuar.", "LOGIN");
    if (s.user.role !== "MASTER") throw new ApiError(403, "Área exclusiva do administrador da plataforma.");
    const m = router.match(req.method, path);
    if (!m) throw notFound("Endereço não encontrado.");
    const r = await m.route.handler({ ...baseCtx(req, m.params), me: s.user });
    if (m.route.log) await audit({ userId: s.user.id, userName: s.user.name, action: m.route.log, detail: describe(r) });
    return reply(r);
  });
}
export function servePublic(router: ReturnType<typeof makeRouter<Ctx>>) {
  return wrap(async (req, path) => {
    const m = router.match(req.method, path);
    if (!m) throw notFound("Endereço não encontrado.");
    return reply(await m.route.handler(baseCtx(req, m.params)));
  });
}
