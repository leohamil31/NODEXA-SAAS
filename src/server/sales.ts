import { z } from "zod";
import { lockTenant, type Tx } from "./db";
import { bad, notFound, type AppCtx } from "./http";
import { method, optDate, optId, positiveQty, cents } from "./fields";
import { applyMove, num, returnBatches, round3, useBatches, type BatchUse } from "./stock";
import { dateOnly, localDay } from "./time";

export const saleSchema = z.object({
  requestKey: z.string().min(8).max(60),
  items: z.array(z.object({ productId: optId, unitId: optId, serviceId: optId, qty: positiveQty })).min(1, "Adicione pelo menos um item.").max(200),
  customerId: optId,
  professionalId: optId,
  appointmentId: optId,
  discountCents: cents.default(0),
  couponCode: z.string().trim().toUpperCase().max(30).default(""),
  useLoyalty: z.boolean().default(false),
  method,
  dueDate: optDate,
});

export async function findCoupon(tx: Tx, code: string, customerId: string | null, today: string) {
  const cp = await tx.coupon.findFirst({ where: { code } });
  if (!cp || !cp.active) throw bad("Cupom não encontrado ou desativado.");
  if (cp.expiresAt && cp.expiresAt < dateOnly(today)) throw bad("Este cupom venceu.");
  if (cp.maxUses && cp.used >= cp.maxUses) throw bad("Este cupom já atingiu o limite de usos.");
  if (cp.customerId && cp.customerId !== customerId) throw bad("Este cupom é de outro cliente.");
  return cp;
}

/** Registra a venda e, na mesma transação, estoque, financeiro, comissão, cupom e fidelidade. */
export async function createSale(c: AppCtx, input: z.infer<typeof saleSchema>) {
  const today = localDay(new Date(), c.tz);
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const dup = await tx.sale.findFirst({ where: { requestKey: input.requestKey } });
    if (dup) return dup; // clique duplo ou reenvio da mesma venda

    const appt = input.appointmentId ? await tx.appointment.findUnique({ where: { id: input.appointmentId } }) : null;
    if (input.appointmentId) {
      if (!appt) throw notFound("Agendamento não encontrado.");
      if (appt.status !== "AGENDADO" && appt.status !== "CONFIRMADO") throw bad("Este agendamento já foi encerrado.");
    }
    const customerId = appt?.customerId ?? input.customerId;
    const professionalId = input.professionalId ?? appt?.professionalId ?? null;
    if (input.method === "A_PRAZO" && !customerId) throw bad("Escolha o cliente para vender a prazo.");
    if (input.method === "A_PRAZO" && !input.dueDate) throw bad("Informe o vencimento da venda a prazo.");

    // Preços sempre vêm do cadastro, nunca do navegador.
    const lines: any[] = [];
    for (const it of input.items) {
      if (it.serviceId) {
        if (c.tenant.type !== "BARBEARIA") throw bad("Item inválido.");
        const s = await tx.service.findUnique({ where: { id: it.serviceId } });
        if (!s) throw notFound("Serviço não encontrado.");
        if (!professionalId) throw bad("Escolha o barbeiro que fez o atendimento.");
        const price = appt?.serviceId === s.id ? appt.priceCents : s.priceCents;
        lines.push({ serviceId: s.id, description: s.name, unitName: "serviço", factor: 1, qty: it.qty, priceCents: price, costCents: 0, batches: [], pct: s.commissionPct });
      } else if (it.productId) {
        const p = await tx.product.findUnique({ where: { id: it.productId } });
        if (!p || !p.active) throw notFound("Produto não encontrado ou inativo.");
        const u = it.unitId ? await tx.productUnit.findFirst({ where: { id: it.unitId, productId: p.id, active: true } }) : null;
        if (it.unitId && !u) throw notFound("Embalagem não encontrada.");
        const factor = u ? num(u.factor) : 1;
        const base = round3(it.qty * factor);
        if (num(p.qty) < base) throw bad(`Estoque insuficiente de ${p.name}: há ${num(p.qty).toLocaleString("pt-BR")} ${p.unit}.`);
        const used = await useBatches(tx, c, p.id, base, { sellable: true });
        await applyMove(tx, c, p.id, { type: "VENDA", qty: -base });
        lines.push({ productId: p.id, description: u ? `${p.name} (${u.name})` : p.name, unitName: u?.name ?? p.unit, factor, qty: it.qty, priceCents: u?.priceCents ?? p.priceCents, costCents: Math.round(base * num(p.cost)), batches: used });
      } else throw bad("Item inválido.");
    }
    for (const l of lines) l.totalCents = Math.round(l.qty * l.priceCents);
    const subtotal = lines.reduce((a, l) => a + l.totalCents, 0);

    let discount = input.discountCents, couponId: string | null = null, loyaltyDelta = 0;
    if (input.couponCode) {
      const cp = await findCoupon(tx, input.couponCode, customerId, today);
      couponId = cp.id;
      discount += cp.percentOff ? Math.round((subtotal * cp.percentOff) / 100) : cp.amountOffCents;
      await tx.coupon.update({ where: { id: cp.id }, data: { used: { increment: 1 } } });
    }
    if (customerId && c.tenant.loyaltyOn && c.features.includes("MARKETING")) {
      const cust = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });
      if (input.useLoyalty) {
        if (cust.loyaltyPoints < c.tenant.loyaltyGoal) throw bad("O cliente ainda não completou o cartão fidelidade.");
        // A recompensa vale para o item mais caro da venda.
        discount += Math.round((Math.max(...lines.map((l) => l.priceCents)) * c.tenant.loyaltyPct) / 100);
        loyaltyDelta = -c.tenant.loyaltyGoal;
      } else loyaltyDelta = 1;
      await tx.customer.update({ where: { id: customerId }, data: { loyaltyPoints: { increment: loyaltyDelta } } });
    }
    if (input.discountCents > subtotal) throw bad("O desconto é maior que o total da venda.");
    discount = Math.min(discount, subtotal);
    const total = subtotal - discount;

    // Rateia o desconto entre os itens; o último absorve o arredondamento.
    let rest = discount;
    lines.forEach((l, i) => {
      const d = i === lines.length - 1 ? rest : Math.min(rest, subtotal ? Math.round((discount * l.totalCents) / subtotal) : 0);
      rest -= d;
      l.netCents = l.totalCents - d;
    });

    const { saleSeq: number } = await tx.tenant.update({ where: { id: c.tid }, data: { saleSeq: { increment: 1 } } });
    const sale = await tx.sale.create({
      data: {
        tenantId: c.tid, number, requestKey: input.requestKey, customerId, professionalId, sellerId: c.me.id, sellerName: c.me.name,
        subtotalCents: subtotal, discountCents: discount, totalCents: total, costCents: lines.reduce((a, l) => a + l.costCents, 0), method: input.method, couponId, loyaltyDelta,
      },
    });
    await tx.saleItem.createMany({ data: lines.map(({ pct: _, ...l }) => ({ ...l, tenantId: c.tid, saleId: sale.id })) });

    if (total > 0) {
      const later = input.method === "A_PRAZO";
      const cash = later ? null : await tx.cashSession.findFirst({ where: { closedAt: null } });
      await tx.entry.create({
        data: {
          tenantId: c.tid, kind: "ENTRADA", origin: "VENDA", description: `Venda nº ${number}`, category: "Vendas", amountCents: total, saleId: sale.id, customerId,
          dueDate: later ? input.dueDate! : dateOnly(today), paidAt: later ? null : new Date(), method: later ? null : input.method, cashSessionId: cash?.id ?? null,
        },
      });
    }
    if (professionalId) {
      const pro = await tx.professional.findUnique({ where: { id: professionalId } });
      if (!pro) throw notFound("Barbeiro não encontrado.");
      const sv = lines.filter((l) => l.serviceId);
      const amount = sv.reduce((a, l) => a + Math.round((l.netCents * (l.pct ?? pro.commissionPct)) / 100), 0);
      if (amount > 0) await tx.commission.create({ data: { tenantId: c.tid, professionalId, saleId: sale.id, baseCents: sv.reduce((a, l) => a + l.netCents, 0), amountCents: amount } });
    }
    if (appt) await tx.appointment.update({ where: { id: appt.id }, data: { status: "CONCLUIDO", saleId: sale.id } });
    // Um aviso por dia, atualizado a cada venda, para não encher a lista.
    const notice = { title: `Última do dia: nº ${number}, por ${c.me.name}`, createdAt: new Date() };
    const { count } = await tx.notification.updateMany({ where: { key: `vendas:${today}` }, data: notice });
    if (!count) await tx.notification.createMany({ data: [{ ...notice, tenantId: c.tid, key: `vendas:${today}`, kind: "Novas vendas", href: "vendas" }] });
    return sale;
  }, { timeout: 20_000 });
}

/** Cancela mantendo o registro: devolve estoque, estorna o valor e desfaz comissão, cupom e fidelidade. */
export async function cancelSale(c: AppCtx, id: string, reason: string) {
  return c.db.$transaction(async (tx) => {
    await lockTenant(tx, c.tid);
    const sale = await tx.sale.findUnique({ where: { id }, include: { items: true, entries: true, commissions: true } });
    if (!sale) throw notFound("Venda não encontrada.");
    if (sale.status === "CANCELADA") throw bad("Esta venda já foi cancelada.");
    for (const it of sale.items) {
      if (!it.productId) continue;
      const base = round3(num(it.qty) * num(it.factor));
      await applyMove(tx, c, it.productId, { type: "DEVOLUCAO", qty: base, reason: `Cancelamento da venda nº ${sale.number}` });
      await returnBatches(tx, it.batches as BatchUse[]);
    }
    const cash = await tx.cashSession.findFirst({ where: { closedAt: null } });
    for (const e of sale.entries.filter((e) => e.origin === "VENDA" && !e.canceledAt)) {
      if (!e.paidAt) await tx.entry.update({ where: { id: e.id }, data: { canceledAt: new Date() } });
      else await tx.entry.create({
        data: {
          tenantId: c.tid, kind: "SAIDA", origin: "ESTORNO", description: `Estorno da venda nº ${sale.number}`, category: "Estornos", amountCents: e.amountCents, saleId: sale.id,
          customerId: sale.customerId, dueDate: dateOnly(localDay(new Date(), c.tz)), paidAt: new Date(), method: e.method, cashSessionId: cash?.id ?? null,
        },
      });
    }
    for (const k of sale.commissions) {
      if (!k.paidAt) await tx.commission.delete({ where: { id: k.id } });
      else await tx.commission.create({ data: { tenantId: c.tid, professionalId: k.professionalId, saleId: sale.id, baseCents: -k.baseCents, amountCents: -k.amountCents } });
    }
    if (sale.couponId) await tx.coupon.updateMany({ where: { id: sale.couponId, used: { gt: 0 } }, data: { used: { decrement: 1 } } });
    if (sale.customerId && sale.loyaltyDelta) {
      const cu = await tx.customer.findUniqueOrThrow({ where: { id: sale.customerId } });
      await tx.customer.update({ where: { id: cu.id }, data: { loyaltyPoints: Math.max(0, cu.loyaltyPoints - sale.loyaltyDelta) } });
    }
    await tx.appointment.updateMany({ where: { saleId: sale.id }, data: { status: "CONFIRMADO", saleId: null } });
    await tx.sale.update({ where: { id }, data: { status: "CANCELADA", cancelReason: reason, canceledBy: c.me.name, canceledAt: new Date() } });
    return { _log: `Venda nº ${sale.number}: ${reason}` };
  }, { timeout: 20_000 });
}
