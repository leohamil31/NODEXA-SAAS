import { z } from "zod";
import { bad, clientIp, makeRouter, rateLimit, audit, ApiError, type Ctx } from "../http";
import { prisma } from "../db";
import * as f from "../fields";
import { checkPassword, hashPassword, sha256, token } from "../crypto";
import { currentUser, endSession, getSettings, startSession } from "../auth";
import { appUrl, emailReady, sendEmail } from "../messaging";
import { takePlatformCoupon } from "../billing";
import { DAY } from "../time";
import { APP_NAME } from "@/lib/features";

export const auth = makeRouter<Ctx>();
const { get, post } = auth;
let dummy: Promise<string> | null = null;

get("planos", {}, async () => ({ trialDays: (await getSettings()).trialDays, plans: await prisma.plan.findMany({ where: { active: true }, orderBy: { sort: "asc" } }) }));

post("entrar", {}, async (c) => {
  const d = await c.body(z.object({ email: f.email, password: z.string().min(1, "Informe a senha.").max(200) }));
  await rateLimit(`login-ip:${clientIp(c.req)}`, 40, 15);
  await rateLimit(`login:${d.email}`, 8, 15);
  const u = await prisma.user.findUnique({ where: { email: d.email }, include: { tenant: true } });
  // Compara sempre, para o tempo de resposta não revelar se o e-mail existe.
  const ok = await checkPassword(d.password, u?.passwordHash ?? (await (dummy ??= hashPassword("x"))));
  if (!u || !ok || !u.active) throw new ApiError(401, "E-mail ou senha incorretos.");
  await prisma.rateLimit.deleteMany({ where: { key: `login:${d.email}` } });
  await startSession(u.id);
  await audit({ tenantId: u.tenantId, tenantName: u.tenant?.name, userId: u.id, userName: u.name, action: "Entrou no sistema" });
  return { ok: true };
});
post("sair", {}, async () => { await endSession(); });

post("cadastro", {}, async (c) => {
  const d = await c.body(z.object({
    type: z.enum(["BARBEARIA", "DISTRIBUIDORA"], { error: "Escolha o tipo da empresa." }), company: f.name("Informe o nome da empresa."), name: f.name("Informe o seu nome."), email: f.email, phone: f.text(20), password: f.password, planId: z.string({ error: "Escolha um plano." }).min(1, "Escolha um plano."), coupon: f.text(30),
    terms: z.literal(true, { error: "É preciso aceitar os termos para continuar." }),
  }));
  await rateLimit(`cadastro:${clientIp(c.req)}`, 10, 60);
  const st = await getSettings();
  const passwordHash = await hashPassword(d.password);
  const u = await prisma.$transaction(async (tx) => {
    const plan = await tx.plan.findFirst({ where: { id: d.planId, active: true } });
    if (!plan) throw bad("Escolha um plano.");
    if (await tx.user.findUnique({ where: { email: d.email } })) throw new ApiError(409, "Já existe uma conta com este e-mail. Entre ou recupere a senha.");
    const end = new Date(Date.now() + st.trialDays * DAY);
    const t = await tx.tenant.create({ data: { type: d.type, name: d.company, email: d.email, phone: d.phone, subscription: { create: { planId: plan.id, status: "TESTE", trialEndsAt: end, currentPeriodEnd: end, ...(d.coupon ? await takePlatformCoupon(tx as any, d.coupon) : {}) } } } });
    return tx.user.create({ data: { tenantId: t.id, role: "DONO", name: d.name, email: d.email, passwordHash } });
  });
  await startSession(u.id);
  await audit({ tenantId: u.tenantId, tenantName: d.company, userId: u.id, userName: u.name, action: "Empresa cadastrada pelo site", detail: d.type });
  return { ok: true };
});

export async function resetLink(userId: string, hours: number) {
  const t = token();
  await prisma.passwordReset.create({ data: { tokenHash: sha256(t), userId, expiresAt: new Date(Date.now() + hours * 3_600_000) } });
  return `${appUrl()}/redefinir?t=${t}`;
}
post("recuperar", {}, async (c) => {
  const { email } = await c.body(z.object({ email: f.email }));
  await rateLimit(`reset-ip:${clientIp(c.req)}`, 10, 60);
  await rateLimit(`reset:${email}`, 3, 60);
  const u = await prisma.user.findUnique({ where: { email } });
  if (u?.active) {
    const link = await resetLink(u.id, 1);
    if (emailReady()) await sendEmail(email, `Redefinir sua senha no ${APP_NAME}`, `Olá, ${u.name}.\n\nPara criar uma nova senha, abra o link abaixo. Ele vale por 1 hora.\n\n${link}\n\nSe não foi você que pediu, ignore este e-mail.`).catch((e) => console.error("E-mail de recuperação", e));
    else if (process.env.NODE_ENV !== "production") console.log("[desenvolvimento] Link de redefinição:", link);
  }
  return { ok: true, email: emailReady() };
});
post("redefinir", {}, async (c) => {
  const d = await c.body(z.object({ token: z.string().min(20).max(100), password: f.password }));
  await rateLimit(`redefinir:${clientIp(c.req)}`, 20, 60);
  const passwordHash = await hashPassword(d.password);
  await prisma.$transaction(async (tx) => {
    const where = { tokenHash: sha256(d.token), usedAt: null, expiresAt: { gt: new Date() } };
    const { count } = await tx.passwordReset.updateMany({ where, data: { usedAt: new Date() } });
    if (!count) throw bad("Este link já foi usado ou venceu. Peça um novo.");
    const { userId } = await tx.passwordReset.findUniqueOrThrow({ where: { tokenHash: where.tokenHash } });
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { userId } });
  });
});
post("senha", {}, async (c) => {
  const s = await currentUser();
  if (!s) throw new ApiError(401, "Entre na sua conta para continuar.", "LOGIN");
  const d = await c.body(z.object({ current: z.string().min(1, "Informe a senha atual."), password: f.password }));
  await rateLimit(`senha:${s.user.id}`, 8, 15);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: s.user.id } });
  if (!(await checkPassword(d.current, u.passwordHash))) throw bad("A senha atual não confere.");
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(d.password) } });
  await prisma.session.deleteMany({ where: { userId: u.id } });
  await startSession(u.id);
});
post("descadastrar", {}, async (c) => {
  const { token: t } = await c.body(z.object({ token: z.string().min(10).max(60) }));
  await prisma.customer.updateMany({ where: { unsubToken: t }, data: { optOutAt: new Date() } });
});
