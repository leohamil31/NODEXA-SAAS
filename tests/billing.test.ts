// Cobrança recorrente com a API do Mercado Pago simulada (nenhuma chamada sai daqui).
import "dotenv/config";
import assert from "node:assert/strict";
import { test } from "node:test";
process.env.MERCADOPAGO_ACCESS_TOKEN = "teste";
process.env.MERCADOPAGO_WEBHOOK_SECRET = "teste";
if (!/test/.test(process.env.DATABASE_URL ?? "")) throw new Error("Use um banco de teste.");

test("assinar, receber, repetir aviso, acabar o cupom, recusar e cancelar", async () => {
  const { prisma } = await import("../src/server/db");
  const { startCheckout, handleWebhook, cancelSubscription, takePlatformCoupon } = await import("../src/server/billing");
  const { subscriptionAccess } = await import("../src/server/access");
  const run = Date.now().toString(36), calls: { method: string; path: string; body: any }[] = [];
  const pays: Record<string, any> = {};
  const state = { status: "pending" };
  globalThis.fetch = (async (url: string, o: any) => {
    const path = String(url).replace("https://api.mercadopago.com", ""), body = o.body ? JSON.parse(o.body) : null;
    calls.push({ method: o.method, path, body });
    if (o.method === "POST") return Response.json({ id: "pre" + run, status: "pending", init_point: "https://mp.test/pagar" });
    if (body?.status) state.status = body.status;
    if (path.startsWith("/authorized_payments/search")) return Response.json({ results: Object.values(pays) });
    if (path.startsWith("/authorized_payments/")) return Response.json(pays[path.split("/")[2]]);
    return Response.json({ id: "pre" + run, status: state.status });
  }) as any;
  const plan = await prisma.plan.create({ data: { name: "P" + run, priceCents: 10000, features: ["CLIENTES"], active: false } });
  await prisma.platformCoupon.create({ data: { code: "MP" + run.toUpperCase(), percentOff: 30, months: 1 } });
  const t = await prisma.tenant.create({ data: { type: "BARBEARIA", name: "MP " + run, subscription: { create: { planId: plan.id, status: "TESTE", currentPeriodEnd: new Date(Date.now() - 864e5), ...(await takePlatformCoupon(prisma as any, "mp" + run)) } } } });
  const sub = () => prisma.subscription.findUniqueOrThrow({ where: { tenantId: t.id } });

  const access = async (at = new Date()) => subscriptionAccess(await sub(), 5, at).ok;
  assert.equal(await access(), false, "teste encerrado bloqueia sozinho");
  assert.equal((await startCheckout(t.id, "a@b.com")).url, "https://mp.test/pagar");
  assert.equal(calls.at(-1)!.body.auto_recurring.transaction_amount, 70);
  state.status = "authorized";
  await handleWebhook("subscription_preapproval", "pre" + run);
  assert.equal((await sub()).gatewayStatus, "authorized");
  assert.equal((await sub()).status, "TESTE", "autorizar o cartão ainda não é pagamento");

  pays.r1 = { id: "r1" + run, preapproval_id: "pre" + run, transaction_amount: 70, payment: { id: 1, status: "rejected" } };
  await handleWebhook("subscription_authorized_payment", "r1");
  assert.equal((await prisma.payment.findFirstOrThrow({ where: { tenantId: t.id } })).status, "FALHOU");
  pays.r1.payment.status = "approved"; // nova tentativa da mesma cobrança
  await Promise.all([1, 2, 3].map(() => handleWebhook("subscription_authorized_payment", "r1")));
  const s = await sub();
  assert.equal(await prisma.payment.count({ where: { tenantId: t.id } }), 1, "aviso repetido não duplica");
  assert.equal(s.status, "ATIVA");
  assert.equal(await access(), true, "pagamento aprovado libera sozinho");
  assert.equal(await access(new Date(s.currentPeriodEnd.getTime() + 4 * 864e5)), true, "tolerância depois do vencimento");
  assert.equal(await access(new Date(s.currentPeriodEnd.getTime() + 6 * 864e5)), false, "sem renovação, bloqueia de novo");
  const days = (s.currentPeriodEnd.getTime() - Date.now()) / 864e5;
  assert.ok(days > 27 && days < 31.1, `um mês de acesso, não ${days}`);
  assert.equal(calls.filter((c) => c.method === "PUT" && c.body.auto_recurring?.transaction_amount === 100).length, 1, "preço cheio depois do cupom");

  // Segunda mensalidade: o aviso se perdeu, e a conferência encontra o pagamento uma vez só.
  const { reconcile } = await import("../src/server/billing");
  const { sendBillingNotices } = await import("../src/server/billing-notices");
  await prisma.subscription.update({ where: { tenantId: t.id }, data: { currentPeriodEnd: new Date(Date.now() - 8 * 864e5) } });
  const mine = async (k: string) => prisma.notification.count({ where: { tenantId: t.id, key: { contains: k } } });
  await sendBillingNotices(5, Date.now() + 1e4);
  await sendBillingNotices(5, Date.now() + 1e4);
  assert.equal(await mine("suspenso"), 1, "aviso de suspensão sai uma vez");
  assert.equal(await mine("recusado"), 1);
  assert.equal(await mine("pago"), 1);
  pays.r2 = { id: "r2" + run, preapproval_id: "pre" + run, transaction_amount: 100, payment: { id: 2, status: "approved" } };
  assert.equal(await access(), false);
  await reconcile(await sub());
  await reconcile(await sub());
  assert.equal(await access(), true);
  assert.equal(await prisma.payment.count({ where: { tenantId: t.id, status: "PAGO" } }), 2);

  await cancelSubscription(t.id);
  assert.equal(calls.at(-1)!.body.status, "cancelled");
  assert.equal((await sub()).cancelAtPeriodEnd, true);
  await prisma.tenant.delete({ where: { id: t.id } });
  await prisma.plan.delete({ where: { id: plan.id } });
});
