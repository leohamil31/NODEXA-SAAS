"use client";
import { useMemo, useRef, useState } from "react";
import { CustomerPicker, Money, Num, Picker, api, toast, useAction, useApi, useMe, Modal, type Opt } from "../ui";
import { METHODS } from "@/lib/features";
import { addDays, brl, dt, n, today } from "@/lib/format";
import { Minus, Plus, Printer, Trash2 } from "lucide-react";

export type Line = { key: string; productId?: string; unitId?: string | null; serviceId?: string; name: string; unit: string; price: number; qty: number };
const uuid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function useCart(initial: Line[] = []) {
  const [lines, set] = useState<Line[]>(initial);
  return {
    lines, clear: () => set([]),
    add: (l: Omit<Line, "key" | "qty">, qty = 1) => set((o) => { const key = `${l.serviceId ?? l.productId}:${l.unitId ?? ""}`; return o.some((x) => x.key === key) ? o.map((x) => (x.key === key ? { ...x, qty: x.qty + qty } : x)) : [...o, { ...l, key, qty }]; }),
    qty: (key: string, q: number) => set((o) => o.map((x) => (x.key === key ? { ...x, qty: q } : x))),
    remove: (key: string) => set((o) => o.filter((x) => x.key !== key)),
    subtotal: lines.reduce((a, l) => a + Math.round(l.price * l.qty), 0),
  };
}
type Cart = ReturnType<typeof useCart>;

/** Carrinho e pagamento, usados na venda da distribuidora e na comanda da barbearia. */
export function Checkout({ cart, customer, setCustomer, fixedCustomer, professionalId, appointmentId, onDone, needPro }: { cart: Cart; customer: Opt | null; setCustomer: (o: Opt | null) => void; fixedCustomer?: boolean; professionalId?: string; appointmentId?: string; onDone: (id: string) => void; needPro?: boolean }) {
  const me = useMe(), a = useAction(), key = useRef(uuid());
  const [method, setMethod] = useState<string>("PIX"), [discount, setDiscount] = useState(0), [due, setDue] = useState(addDays(today(), 30)), [received, setReceived] = useState<number | null>(null);
  const [code, setCode] = useState(""), [coupon, setCoupon] = useState<any>(null), [loyalty, setLoyalty] = useState(false);
  const points = customer?.raw?.loyaltyPoints ?? 0, canLoyalty = !!me.loyalty && !!customer && points >= me.loyalty.goal;
  const off = useMemo(() => Math.min(cart.subtotal, discount + (coupon ? (coupon.percentOff ? Math.round((cart.subtotal * coupon.percentOff) / 100) : coupon.amountOffCents) : 0) + (loyalty && canLoyalty ? Math.round((Math.max(0, ...cart.lines.map((l) => l.price)) * me.loyalty!.pct) / 100) : 0)), [cart, discount, coupon, loyalty, canLoyalty, me.loyalty]);
  const total = cart.subtotal - off;
  const finish = () => a.run(async () => {
    if (needPro && !professionalId && cart.lines.some((l) => l.serviceId)) throw new Error("Escolha o barbeiro que fez o atendimento.");
    const r = await api("app/vendas", "POST", { requestKey: key.current, items: cart.lines.map(({ productId, unitId, serviceId, qty }) => ({ productId, unitId, serviceId, qty })), customerId: customer?.id, professionalId, appointmentId, discountCents: discount, couponCode: coupon?.code ?? "", useLoyalty: loyalty && canLoyalty, method, dueDate: method === "A_PRAZO" ? due : "" });
    key.current = uuid(); setDiscount(0); setCoupon(null); setCode(""); setLoyalty(false); setReceived(null); cart.clear();
    toast.ok(`Venda nº ${r.number} registrada.`); onDone(r.id);
  });
  return <div className="space-y-4">
    {cart.lines.length === 0 ? <p className="rounded-md bg-soft px-4 py-8 text-center text-mute">Nenhum item ainda.</p> : <ul className="divide-y divide-line">{cart.lines.map((l) => <li key={l.key} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2.5">
      <span className="font-medium">{l.name}</span><span className="num text-right font-semibold">{brl(Math.round(l.price * l.qty))}</span>
      <span className="num text-sm text-mute">{brl(l.price)} por {l.unit}</span>
      <span className="flex items-center gap-1"><button className="btn btn-sec btn-sm px-2!" aria-label={`Diminuir ${l.name}`} disabled={l.qty <= 1} onClick={() => cart.qty(l.key, l.qty - 1)}><Minus className="size-4" /></button><Num aria-label={`Quantidade de ${l.name}`} className="min-h-9! w-16! text-center" value={l.qty} onChange={(q) => cart.qty(l.key, q ?? 0)} /><button className="btn btn-sec btn-sm px-2!" aria-label={`Aumentar ${l.name}`} onClick={() => cart.qty(l.key, l.qty + 1)}><Plus className="size-4" /></button><button className="btn btn-sm px-2! text-bad hover:bg-soft" aria-label={`Remover ${l.name}`} onClick={() => cart.remove(l.key)}><Trash2 className="size-4" /></button></span>
    </li>)}</ul>}
    <div className="grid gap-3 sm:grid-cols-2">
      {!fixedCustomer && <div className="sm:col-span-2"><label htmlFor="ck-c" className="mb-1 block font-medium">Cliente {method === "A_PRAZO" ? "" : "(opcional)"}</label><CustomerPicker id="ck-c" value={customer} onPick={(o) => { setCustomer(o); setLoyalty(false); setCoupon(null); }} /></div>}
      {me.loyalty && customer && <p className="sm:col-span-2">{canLoyalty ? <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-(--pri)" checked={loyalty} onChange={(e) => setLoyalty(e.target.checked)} />Cartão fidelidade completo: dar {me.loyalty.pct}% no item de maior valor</label> : <span className="text-sm text-mute">Cartão fidelidade: {points} de {me.loyalty.goal}</span>}</p>}
      <div><label htmlFor="ck-d" className="mb-1 block font-medium">Desconto</label><Money id="ck-d" value={discount} onChange={(v) => setDiscount(v ?? 0)} /></div>
      {me.has("MARKETING") && <div><label htmlFor="ck-k" className="mb-1 block font-medium">Cupom</label><div className="flex gap-2">{coupon ? <span className="input flex items-center justify-between">{coupon.code}<button className="text-sm text-pri underline" onClick={() => { setCoupon(null); setCode(""); }}>Tirar</button></span> : <><input id="ck-k" className="input uppercase" value={code} onChange={(e) => setCode(e.target.value)} /><button className="btn btn-sec" disabled={!code.trim()} onClick={async () => { try { setCoupon(await api(`app/cupons/validar?code=${encodeURIComponent(code.trim())}&customerId=${customer?.id ?? ""}`)); } catch (e) { toast.err(e); } }}>Usar</button></>}</div></div>}
    </div>
    <fieldset><legend className="mb-1 font-medium">Forma de pagamento</legend><div className="flex flex-wrap gap-2">{Object.entries(METHODS).map(([k, l]) => <label key={k} className={`flex min-h-11 cursor-pointer items-center rounded-md border px-3 has-focus-visible:outline-2 ${method === k ? "border-pri bg-pri font-medium text-pri-ink" : "border-line hover:bg-soft"}`}><input type="radio" name="method" className="sr-only" checked={method === k} onChange={() => setMethod(k)} />{l}</label>)}</div></fieldset>
    {method === "A_PRAZO" && <div><label htmlFor="ck-v" className="mb-1 block font-medium">Vencimento</label><input id="ck-v" type="date" className="input" value={due} min={today()} onChange={(e) => setDue(e.target.value)} /></div>}
    {method === "DINHEIRO" && <div className="grid grid-cols-2 items-end gap-3"><div><label htmlFor="ck-r" className="mb-1 block font-medium">Valor recebido</label><Money id="ck-r" allowNull value={received} onChange={setReceived} /></div><p className="num pb-2.5">Troco: <strong>{received != null && received >= total ? brl(received - total) : "–"}</strong></p></div>}
    <div className="num border-t border-line pt-3">{off > 0 && <><p className="flex justify-between text-mute"><span>Subtotal</span>{brl(cart.subtotal)}</p><p className="flex justify-between text-mute"><span>Descontos</span>-{brl(off)}</p></>}<p className="flex items-baseline justify-between text-lg font-semibold"><span>Total</span><span className="text-3xl">{brl(total)}</span></p></div>
    <button className="btn btn-pri min-h-13! w-full text-lg" disabled={a.busy || !cart.lines.length || cart.lines.some((l) => !l.qty)} onClick={finish}>{a.busy ? "Registrando…" : "Finalizar venda"}</button>
  </div>;
}

export function ProductAdd({ cart }: { cart: Cart }) {
  return <Picker path="app/produtos" value={null} placeholder="Adicionar produto" onPick={(o) => o && cart.add({ productId: o.id, name: o.name, unit: o.raw.unit, price: o.raw.priceCents })} map={(p) => ({ id: p.id, name: p.name, note: `${brl(p.priceCents)}, ${n(p.qty)} ${p.unit}`, raw: p })} />;
}

/** Comanda da barbearia: a partir de um agendamento ou de um cliente sem hora marcada. */
export function Comanda({ appt, onClose, onDone }: { appt?: any; onClose: () => void; onDone: (id: string) => void }) {
  const cart = useCart(appt ? [{ key: appt.service.id + ":", serviceId: appt.service.id, name: appt.service.name, unit: "serviço", price: appt.priceCents, qty: 1 }] : []);
  const [customer, setCustomer] = useState<Opt | null>(appt ? { id: appt.customer.id, name: appt.customer.name, raw: appt.customer } : null), [pro, setPro] = useState<string>(appt?.professional.id ?? "");
  const sv = useApi<any[]>("app/servicos?active=1"), pros = useApi<any[]>("app/barbeiros?active=1"), me = useMe();
  return <Modal wide title={appt ? `Concluir atendimento de ${appt.customer.name}` : "Nova comanda"} onClose={onClose}>
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label htmlFor="cm-p" className="mb-1 block font-medium">Barbeiro</label><select id="cm-p" className="input" value={pro} onChange={(e) => setPro(e.target.value)}><option value="">Escolha</option>{pros.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div><label htmlFor="cm-s" className="mb-1 block font-medium">Adicionar serviço</label><select id="cm-s" className="input" value="" onChange={(e) => { const s = sv.data?.find((x) => x.id === e.target.value); if (s) cart.add({ serviceId: s.id, name: s.name, unit: "serviço", price: s.priceCents }); }}><option value="">Escolha</option>{sv.data?.map((s) => <option key={s.id} value={s.id}>{s.name}, {brl(s.priceCents)}</option>)}</select></div>
        {me.has("ESTOQUE") && <div className="sm:col-span-2"><ProductAdd cart={cart} /></div>}
      </div>
      <Checkout cart={cart} customer={customer} setCustomer={setCustomer} fixedCustomer={!!appt} professionalId={pro} appointmentId={appt?.id} needPro onDone={onDone} />
    </div>
  </Modal>;
}

export function Receipt({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: s } = useApi<any>(`app/vendas/${id}`), me = useMe();
  return <Modal title="Comprovante" onClose={onClose}>{!s ? <p>Carregando…</p> : <>
    <div className="receipt num rounded-md border border-dashed border-line p-4">
      <p className="text-center font-semibold">{me.tenant}</p><p className="text-center text-sm">Venda nº {s.number}, {dt(s.createdAt)}</p>
      {s.status === "CANCELADA" && <p className="mt-1 text-center font-semibold text-bad">Cancelada: {s.cancelReason}</p>}
      <hr className="my-3 border-dashed border-line" />
      {s.items.map((i: any) => <div key={i.id} className="mb-1.5"><p>{i.description}</p><p className="flex justify-between text-sm"><span>{n(i.qty)} × {brl(i.priceCents)}</span><span>{brl(i.totalCents)}</span></p></div>)}
      <hr className="my-3 border-dashed border-line" />
      {s.discountCents > 0 && <p className="flex justify-between"><span>Descontos{s.coupon ? ` (cupom ${s.coupon.code})` : ""}</span><span>-{brl(s.discountCents)}</span></p>}
      <p className="flex justify-between text-lg font-semibold"><span>Total</span><span>{brl(s.totalCents)}</span></p>
      <p className="mt-2 text-sm">Pagamento: {METHODS[s.method as keyof typeof METHODS]}</p>
      {s.customer && <p className="text-sm">Cliente: {s.customer.name}</p>}
      <p className="text-sm">{s.professional ? `Barbeiro: ${s.professional.name}` : `Vendedor: ${s.sellerName}`}</p>
      <p className="mt-3 text-center text-xs">Este comprovante não é documento fiscal.</p>
    </div>
    <div className="mt-4 flex justify-end gap-2"><button className="btn btn-sec" onClick={() => window.print()}><Printer className="size-5" />Imprimir</button><button className="btn btn-pri" onClick={onClose}>Pronto</button></div>
  </>}</Modal>;
}
