import { cookies } from "next/headers";
import { cache } from "react";
import { prisma } from "./db";
import { sha256, token } from "./crypto";
import { subscriptionAccess } from "./access";

const COOKIE = "sessao";
const DAYS = 14;

export async function startSession(userId: string) {
  const t = token();
  const expiresAt = new Date(Date.now() + DAYS * 86_400_000);
  await prisma.session.create({ data: { tokenHash: sha256(t), userId, expiresAt } });
  await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
  (await cookies()).set(COOKIE, t, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", expires: expiresAt });
}
export async function endSession() {
  const jar = await cookies();
  const t = jar.get(COOKIE)?.value;
  if (t) await prisma.session.deleteMany({ where: { tokenHash: sha256(t) } });
  jar.delete(COOKIE);
}

export async function getSettings() {
  return (await prisma.platformSetting.findUnique({ where: { id: 1 } })) ?? { id: 1, trialDays: 30, graceDays: 5, supportContact: "", paymentInstructions: "" };
}

/** Usuário da sessão, com empresa, plano e situação de acesso. */
export const currentUser = cache(async () => {
  const t = (await cookies()).get(COOKIE)?.value;
  if (!t) return null;
  const s = await prisma.session.findUnique({
    where: { tokenHash: sha256(t) },
    include: { user: { include: { tenant: { include: { subscription: { include: { plan: true } } } } } } },
  });
  if (!s || s.expiresAt < new Date() || !s.user.active) return null;
  const { tenant, passwordHash: _, ...user } = s.user;
  if (user.role === "MASTER") return { user, tenant: null, sub: null, access: null, features: [] as string[] };
  if (!tenant?.subscription) return null;
  const { subscription: sub, ...t2 } = tenant;
  return { user, tenant: t2, sub, access: subscriptionAccess(sub, (await getSettings()).graceDays), features: sub.plan.features };
});
export type Session = NonNullable<Awaited<ReturnType<typeof currentUser>>>;
