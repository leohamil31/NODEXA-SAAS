"use client";
import { useState } from "react";
import { Page, SearchBox, Load, Empty, api, toast, useApi, useDebounced, type Opt } from "../ui";
import { Checkout, Receipt, useCart } from "./checkout";
import { brl, n } from "@/lib/format";

export default function Vender() {
  const cart = useCart(), [text, set] = useState(""), [customer, setCustomer] = useState<Opt | null>(null), [done, setDone] = useState<string | null>(null);
  const q = useApi<any>(`app/produtos?search=${encodeURIComponent(useDebounced(text, 200))}`);
  const add = (p: any, u?: any) => cart.add({ productId: p.id, unitId: u?.id ?? null, name: u ? `${p.name} (${u.name})` : p.name, unit: u?.name ?? p.unit, price: u?.priceCents ?? p.priceCents });
  // Leitor de código de barras: digita o código e envia Enter.
  const scan = async () => {
    const code = text.trim();
    if (!code) return;
    try {
      const { rows } = await api(`app/produtos?search=${encodeURIComponent(code)}`);
      const exact = rows.find((p: any) => p.barcode === code || p.units.some((u: any) => u.barcode === code));
      const p = exact ?? (rows.length === 1 ? rows[0] : null);
      if (!p) return rows.length ? undefined : toast.err("Nenhum produto com esse código ou nome.");
      add(p, p.units.find((u: any) => u.barcode === code)); set("");
    } catch (e) { toast.err(e); }
  };
  return <Page title="Vender">
    <div className="grid items-start gap-4 lg:grid-cols-[1fr_400px]">
      <div className="space-y-3">
        <div className="flex"><SearchBox autoFocus value={text} onChange={set} onEnter={scan} placeholder="Nome, marca ou código de barras" /></div>
        <Load q={q}>{(d) => d.rows.length ? <ul className="grid gap-2 sm:grid-cols-2">{d.rows.map((p: any) => <li key={p.id} className="panel p-3">
          <div className="flex justify-between gap-3"><span className="font-medium">{p.name}</span><span className={`num shrink-0 text-sm ${p.qty <= 0 ? "text-bad" : p.minQty > 0 && p.qty <= p.minQty ? "text-warn" : "text-mute"}`}>{p.qty <= 0 ? "sem estoque" : `${n(p.qty)} ${p.unit}`}</span></div>
          <div className="mt-2 flex flex-wrap gap-2"><button className="btn btn-sec btn-sm num" disabled={p.qty <= 0} onClick={() => add(p)}>{p.unit} {brl(p.priceCents)}</button>{p.units.map((u: any) => <button key={u.id} className="btn btn-sec btn-sm num" disabled={p.qty < u.factor} onClick={() => add(p, u)} title={`${n(u.factor)} ${p.unit}`}>{u.name} {brl(u.priceCents)}</button>)}</div>
        </li>)}</ul> : <div className="panel"><Empty>{text ? "Nenhum produto encontrado." : "Cadastre produtos no Estoque para começar a vender."}</Empty></div>}</Load>
      </div>
      <section aria-label="Carrinho" id="carrinho" className="panel scroll-mt-16 p-4 lg:sticky lg:top-20"><Checkout cart={cart} customer={customer} setCustomer={setCustomer} onDone={(id) => { setCustomer(null); setDone(id); }} /></section>
    </div>
    {cart.lines.length > 0 && <a href="#carrinho" className="btn btn-pri num fixed inset-x-4 bottom-20 z-10 shadow-lg md:left-68 lg:hidden">Ver carrinho, {brl(cart.subtotal)}</a>}
    {done && <Receipt id={done} onClose={() => setDone(null)} />}
  </Page>;
}
