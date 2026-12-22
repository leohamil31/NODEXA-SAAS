import { hmac, safeEqual } from "./crypto";
import { lockTenant, prisma } from "./db";
import { ApiError, audit, bad } from "./http";
import { addMonths } from "./time";
import { appUrl } from "./messaging";
import { brl, notifyOwner } from "./billing-notices";
import { APP_NAME } from "@/lib/features";
import type { Plan, PlatformCoupon, Subscription } from "@/generated/prisma/client";

const MP = "https://api.mercadopago.com";
export const gatewayReady = () => !!(process.env.MERCADOPAGO_ACCESS_TOKEN && process.env.MERCADOPAGO_WEBHOOK_SECRET);

async function mp<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(MP + path, {
    method, signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await r.json().catch(() => ({}))) as any;
  if (!r.ok) {
    console.error("Mercado Pago", method, path, r.status, data?.message);
    throw new ApiError(502, "O Mercado Pago recusou a operação. Tente de novo ou fale com o suporte.");
  }
  return data;
}

type Priced = Pick<Subscription, "couponMonthsLeft"> & { plan: Pick<Plan, "priceCents">; coupon: Pick<PlatformCoupon, "percentOff" | "amountOffCents"> | null };
/** Valor da próxima mensalidade, já com o cupom enquanto ele valer. */
export function nextPrice(s: Priced) {
  const p = s.plan.priceCents;
  if (!s.coupon || s.couponMonthsLeft === 0) return p;
  return Math.max(0, p - (s.coupon.percentOff ? Math.round((p * s.coupon.percentOff) / 100) : s.coupon.amountOffCents));
}

/** Cupom da plataforma: valida e reserva um uso de forma atômica. */
export async function takePlatformCoupon(tx: Pick<typeof prisma, "platformCoupon" | "$executeRaw">, code: string) {
  const n = await tx.$executeRaw`UPDATE "PlatformCoupon" SET used=used+1 WHERE code=${code.toUpperCase()} AND active AND ("maxUses"=0 OR used<"maxUses") AND ("expiresAt" IS NULL OR "expiresAt">=(now() AT TIME ZONE 'America/Sao_Paulo')::date)`;
  if (!n) throw bad("Cupom inválido, vencido ou esgotado.");
  const c = await tx.platformCoupon.findUniqueOrThrow({ where: { code: code.toUpperCase() } });
  return { couponId: c.id, couponMonthsLeft: c.months === 0 ? -1 : c.months };
}

/** Registra uma mensalidade paga e estende o acesso por um mês. Repetir o mesmo gatewayId não duplica. */
export async function recordPayment(tenantId: string, p: { amountCents: number; method: string; gatewayId?: string; note?: string }) {
  const out = await prisma.$transaction(async (tx) => {
    await lockTenant(tx as any, tenantId);
    const prior = p.gatewayId ? await tx.payment.findUnique({ where: { gatewayId: p.gatewayId } }) : null;
    if (prior?.status === "PAGO") return null;
    const sub = await tx.subscription.findUniqueOrThrow({ where: { tenantId }, include: { tenant: true, plan: true, coupon: true } });
    const now = new Date();
    const periodEnd = addMonths(sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now, 1);
    const data = { tenantId, tenantName: sub.tenant.name, amountCents: p.amountCents, status: "PAGO" as const, method: p.method, gatewayId: p.gatewayId ?? null, note: p.note ?? "", paidAt: now, periodEnd };
    const payment = prior ? await tx.payment.update({ where: { id: prior.id }, data }) : await tx.payment.create({ data });
    const updated = await tx.subscription.update({
      where: { id: sub.id }, include: { plan: true, coupon: true },
      data: { status: "ATIVA", currentPeriodEnd: periodEnd, ...(p.gatewayId ? {} : { cancelAtPeriodEnd: false, canceledAt: null }), ...(sub.couponMonthsLeft > 0 ? { couponMonthsLeft: { decrement: 1 } } : {}) },
    });
    return { payment, sub: updated };
  });
  if (out) {
    // Uma falha aqui não desfaz o pagamento já registrado; a rotina diária tenta de novo.
    await syncGatewayPrice(out.sub).catch((e) => console.error("Valor no Mercado Pago", e));
    const until = out.sub.currentPeriodEnd.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
    await notifyOwner(tenantId, `pago:${out.payment.id}`, "Pagamento recebido", `Recebemos ${brl(p.amountCents)}. Seu acesso está liberado até ${until}. Este aviso não é nota fiscal.`);
  }
  return out?.payment ?? null;
}

/** Ajusta o valor da cobrança recorrente quando o cupom acaba ou o plano muda. */
export async function syncGatewayPrice(s: Subscription & Priced) {
  const price = nextPrice(s);
  if (!s.gatewayId || s.gatewayStatus === "cancelled" || s.gatewayCents === price || price === 0 || !gatewayReady()) return;
  await mp("PUT", `/preapproval/${s.gatewayId}`, { auto_recurring: { transaction_amount: price / 100, currency_id: "BRL" } });
  await prisma.subscription.update({ where: { id: s.id }, data: { gatewayCents: price } });
}

export async function startCheckout(tenantId: string, payerEmail: string) {
  if (!gatewayReady()) throw new ApiError(503, "O pagamento on-line ainda não foi configurado nesta plataforma.", "GATEWAY");
  const s = await prisma.subscription.findUniqueOrThrow({ where: { tenantId }, include: { plan: true, coupon: true } });
  const price = nextPrice(s);
  if (price <= 0) throw bad("Este plano não tem valor a cobrar agora. Fale com o suporte.");
  // Nunca deixa duas cobranças recorrentes ativas para a mesma empresa.
  if (s.gatewayId && s.gatewayStatus !== "cancelled") await mp("PUT", `/preapproval/${s.gatewayId}`, { status: "cancelled" });
  const future = s.currentPeriodEnd.getTime() > Date.now() + 60 * 60_000;
  const r = await mp<{ id: string; status: string; init_point: string }>("POST", "/preapproval", {
    reason: `${APP_NAME}: plano ${s.plan.name}`, external_reference: tenantId, payer_email: payerEmail, back_url: `${appUrl()}/voltar-pagamento`, status: "pending",
    auto_recurring: { frequency: 1, frequency_type: "months", transaction_amount: price / 100, currency_id: "BRL", ...(future ? { start_date: s.currentPeriodEnd.toISOString() } : {}) },
  });
  await prisma.subscription.update({ where: { id: s.id }, data: { gatewayId: r.id, gatewayStatus: r.status, gatewayCents: price } });
  return { url: r.init_point };
}

export async function cancelSubscription(tenantId: string) {
  const s = await prisma.subscription.findUniqueOrThrow({ where: { tenantId } });
  if (s.gatewayId && s.gatewayStatus !== "cancelled") {
    if (!gatewayReady()) throw new ApiError(503, "Não foi possível falar com o Mercado Pago. Tente mais tarde.");
    await mp("PUT", `/preapproval/${s.gatewayId}`, { status: "cancelled" });
  }
  return prisma.subscription.update({ where: { id: s.id }, data: { cancelAtPeriodEnd: true, canceledAt: new Date(), gatewayStatus: s.gatewayId ? "cancelled" : "" } });
}

/** Confere a assinatura do webhook (cabeçalho x-signature do Mercado Pago). */
export function validWebhook(h: Headers, dataId: string) {
  const parts = Object.fromEntries((h.get("x-signature") ?? "").split(",").map((p) => p.trim().split("=") as [string, string]));
  if (!parts.ts || !parts.v1 || !process.env.MERCADOPAGO_WEBHOOK_SECRET) return false;
  const manifest = `id:${dataId.toLowerCase()};request-id:${h.get("x-request-id") ?? ""};ts:${parts.ts};`;
  return safeEqual(hmac(process.env.MERCADOPAGO_WEBHOOK_SECRET, manifest), parts.v1);
}

/** O aviso só diz o que mudou; o estado que vale é sempre o consultado na API. */
export async function handleWebhook(type: string, dataId: string) {
  const id = encodeURIComponent(dataId);
  if (type === "subscription_preapproval") {
    const r = await mp<{ id: string; status: string }>("GET", `/preapproval/${id}`);
    const s = await prisma.subscription.findUnique({ where: { gatewayId: String(r.id) } });
    if (!s) return;
    await prisma.subscription.update({
      where: { id: s.id },
      data: { gatewayStatus: r.status, ...(r.status === "authorized" ? { cancelAtPeriodEnd: false, canceledAt: null, ...(s.status === "CANCELADA" ? { status: "INADIMPLENTE" as const } : {}) } : r.status === "cancelled" ? { cancelAtPeriodEnd: true, canceledAt: new Date() } : {}) },
    });
  }
  if (type === "subscription_authorized_payment") {
    await applyCharge(await mp<Charge>("GET", `/authorized_payments/${id}`));
  }
}

type Charge = { id: number | string; preapproval_id: string; transaction_amount: number; payment?: { id: number; status: string } };
async function applyCharge(r: Charge) {
  const s = await prisma.subscription.findUnique({ where: { gatewayId: String(r.preapproval_id) }, include: { tenant: true } });
  if (!s || !r.payment) return;
  const gatewayId = `mp:${r.id}`, amountCents = Math.round(r.transaction_amount * 100);
  if (r.payment.status === "approved") {
    if (await recordPayment(s.tenantId, { amountCents, method: "Mercado Pago", gatewayId })) await audit({ tenantId: s.tenantId, tenantName: s.tenant.name, userName: "Mercado Pago", action: "Mensalidade recebida", detail: `R$ ${r.transaction_amount.toFixed(2)}` });
  } else if (r.payment.status === "rejected" || r.payment.status === "refunded" || r.payment.status === "charged_back") {
    const status = r.payment.status === "rejected" ? ("FALHOU" as const) : ("ESTORNADO" as const);
    const prior = await prisma.payment.findUnique({ where: { gatewayId } });
    if (prior) { if (status === "ESTORNADO" || prior.status !== "PAGO") await prisma.payment.update({ where: { id: prior.id }, data: { status } }); }
    else await prisma.payment.create({ data: { tenantId: s.tenantId, tenantName: s.tenant.name, amountCents, status, method: "Mercado Pago", gatewayId } });
    await notifyOwner(s.tenantId, `recusado:${gatewayId}:${status}`, status === "FALHOU" ? "Pagamento recusado" : "Pagamento devolvido", status === "FALHOU" ? "O cartão recusou a mensalidade. Confira o limite ou troque o cartão no Mercado Pago. Ele tenta cobrar de novo automaticamente." : "Um pagamento seu foi devolvido. Fale com o suporte se não reconhece essa devolução.");
  }
}

/** Confere assinatura e cobranças direto no Mercado Pago, para o caso de um aviso se perder. */
export async function reconcile(s: Pick<Subscription, "gatewayId">) {
  if (!s.gatewayId || !gatewayReady()) return;
  await handleWebhook("subscription_preapproval", s.gatewayId);
  const r = await mp<{ results?: Charge[] }>("GET", `/authorized_payments/search?preapproval_id=${encodeURIComponent(s.gatewayId)}`);
  for (const c of r.results ?? []) if (String(c.preapproval_id) === s.gatewayId) await applyCharge(c);
  const now = await prisma.subscription.findUnique({ where: { gatewayId: s.gatewayId }, include: { plan: true, coupon: true } });
  if (now) await syncGatewayPrice(now);
}
export async function reconcileAll(deadline: number) {
  if (!gatewayReady()) return 0;
  let n = 0;
  // Só quem está perto de vencer, vencido ou esperando autorização.
  for (const s of await prisma.subscription.findMany({ where: { gatewayId: { not: null }, gatewayStatus: { not: "cancelled" }, currentPeriodEnd: { lt: new Date(Date.now() + 2 * 86_400_000) } }, orderBy: { currentPeriodEnd: "desc" } })) {
    if (Date.now() > deadline) break;
    await reconcile(s).then(() => n++, (e) => console.error("Conferência", s.gatewayId, e));
  }
  return n;
}

/** Atualiza no banco a situação das assinaturas vencidas. */
export async function expireSubscriptions() {
  const now = new Date();
  await prisma.subscription.updateMany({ where: { currentPeriodEnd: { lt: now }, cancelAtPeriodEnd: true, status: { not: "CANCELADA" } }, data: { status: "CANCELADA" } });
  // Teste encerrado continua marcado como TESTE: o acesso é calculado pela data.
  await prisma.subscription.updateMany({ where: { currentPeriodEnd: { lt: now }, status: "ATIVA" }, data: { status: "INADIMPLENTE" } });
}
