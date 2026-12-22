import { APP_NAME } from "@/lib/features";
import { prisma } from "./db";
import { appUrl, emailReady, sendEmail } from "./messaging";
import { subscriptionAccess } from "./access";
import { DAY, localDay } from "./time";

const TZ = "America/Sao_Paulo";
const brDay = (d: Date) => localDay(d, TZ).split("-").reverse().join("/");
export const brl = (c: number) => `R$ ${(c / 100).toFixed(2).replace(".", ",")}`;

/** Avisa o proprietário no sistema e por e-mail. A chave única impede repetir o mesmo aviso. */
export async function notifyOwner(tenantId: string, key: string, title: string, text: string) {
  const { count } = await prisma.notification.createMany({ data: [{ tenantId, key: `assinatura:${key}`, kind: "Assinatura", title, href: "assinatura" }], skipDuplicates: true });
  if (!count) return false;
  if (emailReady()) {
    const owners = await prisma.user.findMany({ where: { tenantId, role: "DONO", active: true }, include: { tenant: true } });
    for (const u of owners) await sendEmail(u.email, `${APP_NAME}: ${title}`, `Olá, ${u.name}.\n\n${text}\n\nVer a assinatura de ${u.tenant?.name}: ${appUrl()}/voltar-pagamento`).catch((e) => console.error("E-mail de cobrança", u.email, e));
  }
  return true;
}

/** Avisos antes do vencimento, no vencimento e na suspensão. */
export async function sendBillingNotices(graceDays: number, deadline: number, now = new Date()) {
  let sent = 0;
  for (const s of await prisma.subscription.findMany({ where: { status: { not: "CANCELADA" }, cancelAtPeriodEnd: false, tenant: { blocked: false }, currentPeriodEnd: { gt: new Date(now.getTime() - 60 * DAY), lt: new Date(now.getTime() + 7 * DAY) } } })) {
    if (Date.now() > deadline) break;
    const a = subscriptionAccess(s, graceDays, now), left = Math.ceil((s.currentPeriodEnd.getTime() - now.getTime()) / DAY), trial = s.status === "TESTE", end = brDay(s.currentPeriodEnd), id = localDay(s.currentPeriodEnd, TZ);
    const auto = s.gatewayStatus === "authorized";
    let n: [string, string, string] | null = null;
    if (!a.ok) n = [`suspenso:${id}`, "Seu acesso foi suspenso", `${trial ? "O teste grátis terminou" : "A mensalidade está vencida"} em ${end}. Seus dados estão guardados. Assim que o pagamento for aprovado, o acesso volta sozinho.`];
    else if (left <= 0) n = [`vencida:${id}`, "Sua mensalidade venceu", `A mensalidade venceu em ${end}. Você ainda tem acesso por ${graceDays} dias a partir dessa data. Regularize para não ser interrompido.`];
    else if (!auto) {
      const step = left <= 1 ? 1 : left <= 3 ? 3 : 7;
      if (trial) n = [`teste:${step}:${id}`, `Seu teste grátis termina em ${end}`, `Para continuar usando depois de ${end}, assine um plano. A cobrança só começa quando o teste terminar.`];
      else if (step <= 3) n = [`vence:${step}:${id}`, `Sua mensalidade vence em ${end}`, `Renove até ${end} para continuar sem interrupção.`];
    }
    if (n && (await notifyOwner(s.tenantId, ...n))) sent++;
  }
  return sent;
}
