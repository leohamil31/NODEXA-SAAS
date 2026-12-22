// Testes de ponta a ponta pela API. Precisa do servidor rodando num banco de TESTE vazio:
//   TEST_URL=http://localhost:3000 npm test
import "dotenv/config";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { before, test } from "node:test";
import { prisma } from "../src/server/db";
import { hashPassword } from "../src/server/crypto";

const URL_ = process.env.TEST_URL || "http://localhost:3000";
if (!/test/.test(process.env.DATABASE_URL ?? "")) throw new Error("Use um banco cujo nome tenha 'test'. Os testes gravam dados.");

class Client {
  cookie = "";
  async raw(path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) {
    const r = await fetch(`${URL_}/api/${path}`, { method, headers: { cookie: this.cookie, ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const c = r.headers.getSetCookie().find((x) => x.startsWith("sessao="));
    if (c) this.cookie = c.split(";")[0];
    return r;
  }
  async ok(path: string, method = "GET", body?: unknown): Promise<any> {
    const r = await this.raw(path, method, body), d = await r.json();
    assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(d)}`);
    return d;
  }
  async fail(status: number, path: string, method = "GET", body?: unknown): Promise<any> {
    const r = await this.raw(path, method, body), d = await r.json();
    assert.equal(r.status, status, `${method} ${path} deveria falhar com ${status}: ${JSON.stringify(d)}`);
    return d;
  }
}
const run = Date.now().toString(36);
const barber = new Client(), dist = new Client(), master = new Client(), staff = new Client();
const day = (k = 0) => new Date(Date.now() + k * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const key = () => Math.random().toString(36).slice(2) + Date.now();
const ids: Record<string, string> = {};
const ALL_DAY = Array(7).fill({ start: 480, end: 1200, breakStart: 720, breakEnd: 780 });

before(async () => {
  await prisma.rateLimit.deleteMany();
  await prisma.user.create({ data: { role: "MASTER", name: "Master", email: `master-${run}@teste.com`, passwordHash: await hashPassword("senha-master-123") } });
  await master.ok("auth/entrar", "POST", { email: `master-${run}@teste.com`, password: "senha-master-123" });
  const plans = await master.ok("master/planos");
  ids.basic = plans.find((p: any) => p.name === "Básico").id;
  ids.premium = plans.find((p: any) => p.name === "Premium").id;
  const sign = (c: Client, type: string) => c.ok("auth/cadastro", "POST", { type, company: `${type} ${run}`, name: "Dono Teste", email: `${type.toLowerCase()}-${run}@teste.com`, phone: "", password: "senha12345", planId: ids.premium, coupon: "", terms: true });
  await sign(barber, "BARBEARIA");
  await sign(dist, "DISTRIBUIDORA");
});

test("login recusa senha errada e exige sessão", async () => {
  const c = new Client();
  await c.fail(401, "app/painel");
  await c.fail(401, "auth/entrar", "POST", { email: `barbearia-${run}@teste.com`, password: "errada" });
  await c.fail(400, "auth/cadastro", "POST", { type: "BARBEARIA", company: "Empresa", name: "Fulano", email: "a@b.com", password: "123", planId: ids.basic, terms: true });
  assert.equal((await barber.raw("app/servicos", "POST", { name: "x" }, { origin: "https://site-malicioso.com" })).status, 403);
});

test("produto com fardo: compra, custo médio, venda por embalagem e cancelamento", async () => {
  const p = await dist.ok("app/produtos", "POST", { name: "Água 500 ml", category: "Água", unit: "un", barcode: "789" + run, priceCents: 200, costCents: 100, minQty: 10, initialQty: 12, units: [{ name: "Fardo", factor: 12, priceCents: 1800, barcode: "" }] });
  ids.agua = p.id;
  const load = async () => (await dist.ok("app/produtos?search=789" + run)).rows[0];
  let cur = await load();
  ids.fardo = cur.units[0].id;
  const sup = await dist.ok("app/fornecedores", "POST", { name: "Fornecedor A" });
  ids.sup = sup.id;
  // 2 fardos a R$ 24,00 = 24 un a R$ 2,00. Custo médio: (12*1 + 24*2)/36 = 1,6667
  await dist.ok("app/compras", "POST", { supplierId: sup.id, invoice: "1", paid: false, dueDate: day(10), items: [{ productId: p.id, unitId: ids.fardo, qty: 2, costCents: 2400 }] });
  cur = await load();
  assert.equal(cur.qty, 36);
  assert.ok(Math.abs(cur.cost - 166.6667) < 0.001);
  const cust = await dist.ok("app/clientes", "POST", { name: "Maria Souza", whatsapp: "11999990000", consent: true, birthDate: "1990-" + day().slice(5) });
  ids.maria = cust.id;
  const k = key(), sale = { requestKey: k, items: [{ productId: p.id, unitId: ids.fardo, qty: 1 }, { productId: p.id, qty: 3 }], customerId: cust.id, discountCents: 100, method: "PIX" };
  const s = await dist.ok("app/vendas", "POST", sale);
  assert.equal(s.totalCents, 1800 + 600 - 100);
  assert.equal((await dist.ok("app/vendas", "POST", sale)).id, s.id, "reenvio não duplica a venda");
  assert.equal((await load()).qty, 21);
  const [item] = (await dist.ok(`app/vendas/${s.id}`)).items;
  assert.equal(item.costCents, 2000);
  assert.match((await dist.fail(400, "app/vendas", "POST", { requestKey: key(), items: [{ productId: p.id, qty: 22 }], method: "PIX" })).error, /insuficiente/);
  assert.equal((await load()).qty, 21, "venda recusada não mexe no estoque");
  const panel = await dist.ok("app/painel");
  assert.equal(panel.day.revenue, 2300);
  assert.equal(panel.pending.payable, 4800);
  assert.equal(panel.day.profit, 2300 - 2500);
  await dist.fail(400, `app/vendas/${s.id}/cancelar`, "POST", { reason: "" });
  await dist.ok(`app/vendas/${s.id}/cancelar`, "POST", { reason: "Cliente desistiu" });
  await dist.fail(400, `app/vendas/${s.id}/cancelar`, "POST", { reason: "De novo" });
  assert.equal((await load()).qty, 36);
  assert.equal((await dist.ok("app/painel")).day.revenue, 0);
  const r = await dist.ok(`app/financeiro/resumo?from=${day()}&to=${day()}`);
  assert.equal(r.cashIn - r.cashOut, 0, "estorno zera o caixa");
});

test("vendas simultâneas não deixam o estoque negativo nem repetem número", async () => {
  const p = await dist.ok("app/produtos", "POST", { name: "Último item", priceCents: 500, costCents: 100, initialQty: 5 });
  const rs = await Promise.all(Array.from({ length: 12 }, () => dist.raw("app/vendas", "POST", { requestKey: key(), items: [{ productId: p.id, qty: 1 }], method: "DINHEIRO" })));
  const good = await Promise.all(rs.filter((r) => r.status === 200).map((r) => r.json()));
  assert.equal(good.length, 5);
  assert.equal(new Set(good.map((g) => g.number)).size, 5);
  assert.equal((await dist.ok("app/produtos?search=Último item")).rows[0].qty, 0);
});

test("busca ignora acentos", async () => {
  assert.equal((await dist.ok("app/produtos?search=agua")).rows[0].name, "Água 500 ml");
  await dist.ok("app/fornecedores", "POST", { name: "Conceição Bebidas" });
  assert.equal((await dist.ok("app/fornecedores?search=conceicao")).length, 1);
});

test("lotes: vence primeiro sai primeiro, vencido não vende e perda vira prejuízo", async () => {
  const p = await dist.ok("app/produtos", "POST", { name: "Iogurte", priceCents: 400, costCents: 200, initialQty: 5, expiresAt: day(-2) });
  await dist.ok("app/movimentacoes", "POST", { productId: p.id, type: "ENTRADA", qty: 10, costCents: 200, expiresAt: day(60) });
  await dist.ok("app/movimentacoes", "POST", { productId: p.id, type: "ENTRADA", qty: 4, costCents: 200, expiresAt: day(5) });
  assert.match((await dist.fail(400, "app/vendas", "POST", { requestKey: key(), items: [{ productId: p.id, qty: 15 }], method: "PIX" })).error, /vencidas/);
  const s = await dist.ok("app/vendas", "POST", { requestKey: key(), items: [{ productId: p.id, qty: 6 }], method: "PIX" });
  const batches = async () => (await dist.ok("app/produtos?search=Iogurte")).rows[0].batches.map((b: any) => [b.expiresAt.slice(0, 10), b.qty]);
  assert.deepEqual(await batches(), [[day(-2), 5], [day(60), 8]]);
  await dist.ok(`app/vendas/${s.id}/cancelar`, "POST", { reason: "Teste" });
  assert.deepEqual(await batches(), [[day(-2), 5], [day(5), 4], [day(60), 10]]);
  await dist.ok("app/movimentacoes", "POST", { productId: p.id, type: "PERDA", qty: 5, reason: "Vencido" });
  assert.equal((await dist.ok(`app/financeiro/resumo?from=${day()}&to=${day()}`)).losses, 1000);
  assert.equal((await dist.ok(`app/relatorios/perdas?from=${day()}&to=${day()}`)).rows[0].value, 1000);
});

test("venda a prazo, cupom, caixa e fechamento", async () => {
  await dist.fail(400, "app/vendas", "POST", { requestKey: key(), items: [{ productId: ids.agua, qty: 1 }], method: "A_PRAZO", dueDate: day(30) });
  const s = await dist.ok("app/vendas", "POST", { requestKey: key(), items: [{ productId: ids.agua, qty: 5 }], customerId: ids.maria, method: "A_PRAZO", dueDate: day(30) });
  const open = (await dist.ok("app/lancamentos?view=receber")).rows.find((e: any) => e.saleId === s.id);
  assert.equal(open.amountCents, 1000);
  await dist.ok("app/caixa/abrir", "POST", { openingCents: 5000 });
  await dist.fail(409, "app/caixa/abrir", "POST", { openingCents: 0 });
  await dist.ok(`app/lancamentos/${open.id}/pagar`, "POST", { method: "DINHEIRO" });
  await dist.fail(400, `app/lancamentos/${open.id}/pagar`, "POST", { method: "PIX" });
  await dist.ok("app/cupons", "POST", { code: "dez", percentOff: 10, maxUses: 1 });
  await dist.fail(400, "app/cupons", "POST", { code: "RUIM", percentOff: 10, amountOffCents: 100 });
  const c = await dist.ok("app/vendas", "POST", { requestKey: key(), items: [{ productId: ids.agua, qty: 5 }], couponCode: "DEZ", method: "DINHEIRO" });
  assert.equal(c.totalCents, 900);
  assert.match((await dist.fail(400, "app/vendas", "POST", { requestKey: key(), items: [{ productId: ids.agua, qty: 1 }], couponCode: "DEZ", method: "PIX" })).error, /limite/);
  assert.equal((await dist.ok("app/caixa")).open.expectedCents, 5000 + 1000 + 900);
  const f = await dist.ok("app/caixa/fechar", "POST", { countedCents: 6800, note: "" });
  assert.equal(f.expectedCents, 6900);
  await dist.fail(400, `app/lancamentos/${open.id}/estornar`, "POST");
});

test("agenda: horários livres, conflito, remarcação e conclusão com comissão e fidelidade", async () => {
  await barber.ok("app/empresa", "PUT", { ...(await barber.ok("app/empresa")), waToken: "", loyaltyOn: true, loyaltyGoal: 2, loyaltyPct: 100 });
  const sv = await barber.ok("app/servicos", "POST", { name: "Corte", durationMin: 45, priceCents: 5000 });
  const pro = await barber.ok("app/barbeiros", "POST", { name: "João", commissionPct: 40, schedule: ALL_DAY });
  const cu = await barber.ok("app/clientes", "POST", { name: "Carlos Lima", whatsapp: "11988880000", consent: true });
  Object.assign(ids, { corte: sv.id, joao: pro.id, carlos: cu.id });
  const d = day(1), base = { customerId: cu.id, professionalId: pro.id, serviceId: sv.id, day: d };
  const free = await barber.ok(`app/agenda/livres?professionalId=${pro.id}&serviceId=${sv.id}&day=${d}`);
  assert.equal(free[0], "08:00");
  assert.ok(free.includes("11:15") && !free.includes("11:30") && free.includes("13:00") && !free.includes("19:30"));
  const a = await barber.ok("app/agenda", "POST", { ...base, time: "10:00" });
  assert.match((await barber.fail(409, "app/agenda", "POST", { ...base, time: "10:30" })).error, /já tem/);
  await barber.ok("app/agenda", "POST", { ...base, time: "10:45" });
  assert.match((await barber.fail(400, "app/agenda", "POST", { ...base, time: "12:00" })).error, /não atende/);
  await barber.fail(400, "app/agenda", "POST", { ...base, day: day(-1), time: "10:00" });
  const race = await Promise.all(Array.from({ length: 6 }, () => barber.raw("app/agenda", "POST", { ...base, time: "15:00" })));
  assert.equal(race.filter((r) => r.status === 200).length, 1, "só um agendamento vence a disputa pelo horário");
  await barber.ok(`app/agenda/${a.id}`, "PUT", { ...base, time: "09:00" });
  const row = (await barber.ok(`app/agenda?from=${d}&to=${d}`)).find((x: any) => x.id === a.id);
  assert.equal(new Date(row.startsAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }), "09:00");
  assert.equal(row.rescheduled, 1);
  await barber.fail(400, `app/agenda/${a.id}/status`, "POST", { status: "FALTOU" });
  const pom = await barber.ok("app/produtos", "POST", { name: "Pomada", priceCents: 3000, costCents: 1200, initialQty: 3 });
  const s = await barber.ok("app/vendas", "POST", { requestKey: key(), appointmentId: a.id, items: [{ serviceId: sv.id, qty: 1 }, { productId: pom.id, qty: 1 }], discountCents: 800, method: "CREDITO" });
  assert.equal(s.totalCents, 7200);
  await barber.fail(400, "app/vendas", "POST", { requestKey: key(), appointmentId: a.id, items: [{ serviceId: sv.id, qty: 1 }], method: "PIX" });
  let [k] = await barber.ok(`app/comissoes?from=${day()}&to=${day()}`);
  assert.equal(k.open, 1800, "40% do corte com a parte dele do desconto (R$ 45)");
  await barber.ok("app/vendas", "POST", { requestKey: key(), customerId: cu.id, professionalId: pro.id, items: [{ serviceId: sv.id, qty: 1 }], method: "PIX" });
  const free3 = await barber.ok("app/vendas", "POST", { requestKey: key(), customerId: cu.id, professionalId: pro.id, items: [{ serviceId: sv.id, qty: 1 }], method: "PIX", useLoyalty: true });
  assert.equal(free3.totalCents, 0, "cartão fidelidade completo dá o corte");
  assert.equal((await barber.ok(`app/clientes/${cu.id}`)).loyaltyPoints, 0);
  await barber.ok(`app/comissoes/${pro.id}/pagar`, "POST", { method: "PIX" });
  [k] = await barber.ok(`app/comissoes?from=${day()}&to=${day()}`);
  assert.equal(k.open, 0);
  await barber.ok(`app/vendas/${s.id}/cancelar`, "POST", { reason: "Erro no valor" });
  [k] = await barber.ok(`app/comissoes?from=${day()}&to=${day()}`);
  assert.equal(k.open, -1800, "comissão já paga vira desconto na próxima");
});

test("uma empresa não lê nem altera nada de outra", async () => {
  for (const [p, m, b] of [
    [`app/clientes/${ids.maria}`, "GET"], [`app/clientes/${ids.maria}`, "PUT", { name: "Invasor" }], [`app/clientes/${ids.maria}`, "DELETE"],
    [`app/produtos/${ids.agua}`, "PUT", { name: "Invasor", priceCents: 1 }], [`app/produtos/${ids.agua}`, "DELETE"], [`app/fornecedores/${ids.sup}`, "GET"],
  ] as [string, string, unknown?][]) assert.equal((await barber.raw(p, m, b)).status, 404, `${m} ${p}`);
  await barber.fail(404, "app/vendas", "POST", { requestKey: key(), items: [{ productId: ids.agua, qty: 1 }], method: "PIX" });
  // Apontar para um registro alheio é barrado pela chave composta no próprio banco.
  await barber.fail(409, "app/vendas", "POST", { requestKey: key(), professionalId: ids.joao, items: [{ serviceId: ids.corte, qty: 1 }], customerId: ids.maria, method: "PIX" }).catch(async () => barber.fail(404, "app/vendas", "POST", { requestKey: key(), professionalId: ids.joao, items: [{ serviceId: ids.corte, qty: 1 }], customerId: ids.maria, method: "PIX" }));
  await barber.fail(409, "app/produtos", "POST", { name: "Produto X", priceCents: 1, supplierId: ids.sup });
  await barber.fail(409, "app/agenda", "POST", { customerId: ids.maria, professionalId: ids.joao, serviceId: ids.corte, day: day(1), time: "17:00" });
  assert.ok(!(await barber.ok("app/clientes")).rows.some((c: any) => c.id === ids.maria));
  await dist.fail(403, "app/agenda");
  await dist.fail(403, "master/empresas");
  await master.fail(403, "app/clientes");
  assert.equal((await dist.ok("app/clientes/" + ids.maria)).name, "Maria Souza");
});

test("permissões do funcionário", async () => {
  await dist.ok("app/usuarios", "POST", { name: "Vendedor", email: `func-${run}@teste.com`, role: "FUNCIONARIO", password: "senha12345" });
  await staff.ok("auth/entrar", "POST", { email: `func-${run}@teste.com`, password: "senha12345" });
  for (const p of ["app/lancamentos", "app/relatorios", "app/usuarios", "app/assinatura", "app/campanhas", "app/fornecedores"]) await staff.fail(403, p);
  assert.equal((await staff.ok("app/painel")).limited, true);
  assert.equal((await staff.ok("app/produtos")).rows[0].cost, null);
  await staff.ok("app/vendas", "POST", { requestKey: key(), items: [{ productId: ids.agua, qty: 1 }], method: "PIX" });
  assert.equal((await staff.ok("app/vendas")).rows.length, 1, "vê só as próprias vendas");
});

test("campanhas respeitam autorização, descadastro e intervalo", async () => {
  await dist.ok("app/clientes", "POST", { name: "Sem Autorização", whatsapp: "11977770000" });
  const seg = { base: "TODOS", days: 0, min: 0, term: "" };
  const pv = await dist.ok("app/campanhas/previa", "POST", { segment: seg, channel: "WHATSAPP", message: "Oi, {primeiro_nome}! Oferta de {favorito}.", couponId: "" });
  assert.equal(pv.vao, 1);
  assert.equal(pv.skip.semConsentimento, 1);
  assert.match(pv.exemplo.texto, /Oi, Maria! Oferta de Água 500 ml\.[\s\S]*descadastrar/);
  const c = await dist.ok("app/campanhas", "POST", { name: "Aniversário", kind: "AUTOMATICA", channel: "WHATSAPP", segment: { base: "ANIVERSARIO", days: 0 }, message: "Parabéns, {primeiro_nome}!", sendHour: 8, cooldownDays: 300 });
  await dist.fail(400, `app/campanhas/${c.id}/enviar`, "POST");
  const m = await dist.ok("app/campanhas", "POST", { name: "Oferta", kind: "MANUAL", channel: "WHATSAPP", segment: { base: "PRODUTO", days: 30, term: "água" }, message: "Oferta de água hoje!" });
  assert.equal((await dist.ok(`app/campanhas/${m.id}/enviar`, "POST")).manuais, 1);
  await dist.fail(400, `app/campanhas/${m.id}/enviar`, "POST");
  assert.equal((await dist.ok("app/campanhas/previa", "POST", { segment: seg, channel: "WHATSAPP", message: "Outra oferta" })).skip.recentes, 1);
  const [msg] = (await dist.ok("app/mensagens?status=MANUAL")).rows, tk = msg.body.match(/descadastrar\/([\w-]+)/)[1];
  await new Client().ok("auth/descadastrar", "POST", { token: tk });
  assert.ok((await dist.ok("app/clientes/" + ids.maria)).optOutAt);
  await dist.fail(400, `app/mensagens/${msg.id}/enviada`, "POST");
  // Inativos: recua a data das vendas no banco para simular o tempo passando.
  await prisma.sale.updateMany({ where: { customerId: ids.carlos }, data: { createdAt: new Date(Date.now() - 45 * 864e5) } });
  const has = async (d: number) => (await barber.ok(`app/clientes?segment=INATIVOS&days=${d}`)).rows.length;
  assert.equal(await has(60), 0);
});

test("rotina automática exige segredo e dispara campanhas uma vez por dia", async () => {
  const c = new Client();
  assert.equal((await c.raw("rotinas")).status, 401);
  const t = await prisma.appointment.updateMany({ where: { customerId: ids.carlos, status: { in: ["AGENDADO", "CONFIRMADO"] } }, data: { status: "CANCELADO" } });
  assert.ok(t.count > 0);
  const k = await barber.ok("app/campanhas", "POST", { name: "Volta", kind: "AUTOMATICA", channel: "WHATSAPP", segment: { base: "INATIVOS", days: 30 }, message: "Sentimos sua falta, {primeiro_nome}!", sendHour: 8 });
  await prisma.campaign.update({ where: { id: k.id }, data: { sendHour: 0 } }); // independe da hora em que o teste roda
  const h = { authorization: `Bearer ${process.env.CRON_SECRET}` };
  const hour = Number(new Date().toLocaleTimeString("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit" }));
  await c.raw("rotinas", "GET", undefined, h);
  assert.equal((await c.raw("rotinas", "GET", undefined, h)).status, 200);
  const n = await prisma.message.count({ where: { campaignId: k.id } });
  assert.equal(n, hour < 21 ? 1 : 0);
});

test("relatórios batem com as vendas e exportam em Excel e PDF", async () => {
  for (const c of [barber, dist]) for (const r of await c.ok("app/relatorios")) {
    await c.ok(`app/relatorios/${r.id}`);
    const x = Buffer.from(await (await c.raw(`app/relatorios/${r.id}/xlsx`)).arrayBuffer()), p = Buffer.from(await (await c.raw(`app/relatorios/${r.id}/pdf`)).arrayBuffer());
    assert.equal(x.subarray(0, 2).toString(), "PK", r.id);
    assert.equal(p.subarray(0, 4).toString(), "%PDF", r.id);
  }
  const q = `?from=${day(-29)}&to=${day()}`, sum = (rows: any[], k: string) => rows.reduce((a, r) => a + r[k], 0);
  const res = (await dist.ok("app/relatorios/resultado" + q)).rows;
  assert.equal(sum((await dist.ok("app/relatorios/vendas" + q)).rows, "revenue"), res[0].valor);
  assert.equal(sum((await dist.ok("app/relatorios/pagamentos" + q)).rows, "total"), res[0].valor);
  assert.equal(sum((await dist.ok("app/relatorios/produtos" + q)).rows, "total"), res[0].valor);
  assert.equal(sum((await dist.ok("app/relatorios/vendedores" + q)).rows, "total"), res[0].valor);
});

test("LGPD: excluir cliente apaga os dados e mantém o total das vendas", async () => {
  const q = `?from=${day(-29)}&to=${day()}`, before_ = (await dist.ok("app/relatorios/resultado" + q)).rows[0].valor;
  await dist.ok("app/clientes/" + ids.maria, "DELETE");
  const c = await prisma.customer.findUniqueOrThrow({ where: { id: ids.maria } });
  assert.deepEqual([c.name, c.whatsapp, c.birthDate, c.active], ["Cliente removido", "", null, false]);
  assert.equal((await dist.ok("app/relatorios/resultado" + q)).rows[0].valor, before_);
  assert.ok(Array.isArray((await dist.ok("app/exportar-dados")).sale));
});

test("master: limites do plano, bloqueio, vencimento, pagamento, cupom e exclusão", async () => {
  const mail = `nova-${run}@teste.com`;
  const { link } = await master.ok("master/empresas", "POST", { type: "BARBEARIA", name: `Nova ${run}`, planId: ids.basic, ownerName: "Dona Nova", ownerEmail: mail });
  const c = new Client(), token = new URL(link).searchParams.get("t");
  await c.ok("auth/redefinir", "POST", { token, password: "senha12345" });
  await c.fail(400, "auth/redefinir", "POST", { token, password: "senha12345" });
  await c.ok("auth/entrar", "POST", { email: mail, password: "senha12345" });
  assert.equal((await c.fail(403, "app/campanhas")).code, "PLANO");
  await c.ok("app/usuarios", "POST", { name: "Segundo", email: `s2-${run}@teste.com`, role: "GERENTE", password: "senha12345" });
  assert.match((await c.fail(403, "app/usuarios", "POST", { name: "Terceiro", email: `s3-${run}@teste.com`, role: "GERENTE", password: "senha12345" })).error, /até 2 usuários/);
  const find = async () => (await master.ok(`master/empresas?search=${run}`)).find((t: any) => t.name === `Nova ${run}`);
  const t = await find();
  await master.ok(`master/empresas/${t.id}/bloqueio`, "POST", { blocked: true, reason: "Teste" });
  assert.equal((await c.fail(403, "app/painel")).code, "BLOQUEADA");
  await master.ok(`master/empresas/${t.id}/bloqueio`, "POST", { blocked: false });
  await master.ok(`master/empresas/${t.id}/vencimento`, "POST", { date: day(-1) });
  assert.equal((await c.fail(402, "app/painel")).code, "ASSINATURA");
  assert.equal((await c.ok("app/assinatura")).access.ok, false);
  await master.ok("master/cupons", "POST", { code: "C" + run, percentOff: 50, months: 1, maxUses: 1 });
  await c.ok("app/assinatura/plano", "POST", { planId: ids.basic, coupon: "c" + run });
  assert.equal((await c.ok("app/assinatura")).nextCents, 2995);
  await master.ok(`master/empresas/${t.id}/pagamento`, "POST", { amountCents: 2995, method: "PIX" });
  await c.ok("app/painel");
  const sub = await c.ok("app/assinatura");
  assert.equal(sub.access.status, "ATIVA");
  assert.equal(sub.nextCents, 5990, "cupom de um mês acaba depois do primeiro pagamento");
  await barber.fail(400, "app/assinatura/plano", "POST", { planId: ids.premium, coupon: "C" + run });
  await prisma.subscription.update({ where: { tenantId: t.id }, data: { currentPeriodEnd: new Date(Date.now() - 2 * 864e5) } });
  assert.match((await c.ok("app/assinatura")).access.warning, /suspenso em 3 dias/);
  await c.ok("app/painel");
  await master.ok(`master/empresas/${t.id}/pagamento`, "POST", { amountCents: 5990, method: "PIX" });
  await c.ok("app/assinatura/cancelar", "POST");
  await c.ok("app/painel");
  await master.fail(400, `master/empresas/${t.id}?confirm=errado`, "DELETE");
  await master.ok(`master/empresas/${t.id}?confirm=${encodeURIComponent(t.name)}`, "DELETE");
  await c.fail(401, "app/painel");
  assert.ok((await master.ok("master/pagamentos")).rows.some((p: any) => p.tenantName === t.name), "pagamento continua no histórico");
  assert.ok((await master.ok("master/atividades")).rows.some((x: any) => x.action === "Empresa excluída"));
});

test("webhook do Mercado Pago recusa assinatura inválida", async () => {
  const c = new Client(), body = { type: "payment", data: { id: "123" } };
  assert.equal((await c.raw("webhooks/mercadopago", "POST", body)).status, 401);
  assert.equal((await c.raw("webhooks/mercadopago", "POST", body, { "x-signature": "ts=1,v1=abc", "x-request-id": "r" })).status, 401);
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  if (secret) {
    const v1 = createHmac("sha256", secret).update("id:123;request-id:r;ts:1;").digest("hex");
    assert.equal((await c.raw("webhooks/mercadopago", "POST", body, { "x-signature": `ts=1,v1=${v1}`, "x-request-id": "r" })).status, 200);
  }
});
