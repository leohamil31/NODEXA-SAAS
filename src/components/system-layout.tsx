import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { currentUser } from "@/server/auth";
import { SYSTEM_NAME } from "@/lib/features";
import { Shell } from "./shell";
import Assinatura from "./pages/assinatura";

export const homeOf = (s: NonNullable<Awaited<ReturnType<typeof currentUser>>>) => (s.user.role === "MASTER" ? "/master" : s.tenant!.type === "BARBEARIA" ? "/barbearia" : "/distribuidora");

/** Porta de entrada de cada sistema: confere sessão, tipo da empresa, bloqueio e assinatura. */
export async function SystemLayout({ sys, children }: { sys: "barbearia" | "distribuidora" | "master"; children: ReactNode }) {
  await headers();
  const s = await currentUser();
  if (!s) redirect("/entrar");
  if (homeOf(s) !== `/${sys}`) redirect(homeOf(s));
  if (s.tenant?.blocked) redirect("/bloqueado");
  const t = s.tenant, locked = !!s.access && !s.access.ok;
  const me = { sys, name: s.user.name, role: s.user.role, tenant: t?.name ?? "Administração", features: s.features, loyalty: t?.loyaltyOn && s.features.includes("MARKETING") ? { goal: t.loyaltyGoal, pct: t.loyaltyPct } : null };
  return <Shell me={me} warning={s.access?.warning} locked={locked} appName={SYSTEM_NAME[sys]}>{locked ? <Assinatura /> : children}</Shell>;
}
