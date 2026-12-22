import type { Subscription } from "@/generated/prisma/client";
import { DAY } from "./time";

export type Access = { ok: boolean; status: "TESTE" | "ATIVA" | "INADIMPLENTE" | "CANCELADA"; warning: string; until: Date };

/** Situação real da assinatura agora, sem depender de rotina agendada ter rodado. */
export function subscriptionAccess(s: Pick<Subscription, "status" | "currentPeriodEnd" | "cancelAtPeriodEnd">, graceDays: number, now = new Date()): Access {
  const until = s.currentPeriodEnd;
  if (s.status === "CANCELADA") return { ok: false, status: "CANCELADA", warning: "A assinatura foi cancelada. Escolha um plano para voltar a usar o sistema.", until };
  if (now <= until) {
    const days = Math.ceil((until.getTime() - now.getTime()) / DAY);
    const when = days <= 1 ? "termina hoje" : `termina em ${days} dias`;
    if (s.cancelAtPeriodEnd) return { ok: true, status: s.status === "TESTE" ? "TESTE" : "ATIVA", warning: `Assinatura cancelada. O acesso ${when}.`, until };
    if (s.status === "TESTE") return { ok: true, status: "TESTE", warning: `Seu teste grátis ${when}.`, until };
    return { ok: true, status: "ATIVA", warning: "", until };
  }
  if (s.cancelAtPeriodEnd) return { ok: false, status: "CANCELADA", warning: "A assinatura foi cancelada. Escolha um plano para voltar a usar o sistema.", until };
  if (s.status === "TESTE") return { ok: false, status: "INADIMPLENTE", warning: "O teste grátis terminou. Assine um plano para continuar.", until };
  const left = Math.ceil((until.getTime() + graceDays * DAY - now.getTime()) / DAY);
  if (left > 0) return { ok: true, status: "INADIMPLENTE", warning: `Mensalidade vencida. O acesso será suspenso em ${left} dia${left > 1 ? "s" : ""}.`, until };
  return { ok: false, status: "INADIMPLENTE", warning: "Mensalidade vencida. Regularize o pagamento para voltar a usar o sistema.", until };
}
