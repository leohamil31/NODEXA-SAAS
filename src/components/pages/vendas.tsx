"use client";
import { useState } from "react";
import { Badge, Confirm, Load, Page, Pager, PeriodPicker, SearchBox, Table, api, qs, toast, useApi, useDebounced, useMe } from "../ui";
import { Comanda, Receipt } from "./checkout";
import { METHODS } from "@/lib/features";
import { addDays, brl, dt, today } from "@/lib/format";

export default function Vendas() {
  const me = useMe(), barber = me.sys === "barbearia";
  const [per, setPer] = useState([addDays(today(), -29), today()]), [text, set] = useState(""), [page, setPage] = useState(1), [open, setOpen] = useState<string | null>(null), [cancel, setCancel] = useState<any>(null), [reason, setReason] = useState(""), [nova, setNova] = useState(false);
  const q = useApi<any>(`app/vendas${qs({ from: per[0], to: per[1], search: useDebounced(text), page })}`);
  return <Page title="Vendas" actions={barber && <button className="btn btn-pri" onClick={() => setNova(true)}>Nova comanda</button>}>
    <div className="flex flex-wrap gap-2"><SearchBox value={text} onChange={(v) => { set(v); setPage(1); }} placeholder="Número, cliente ou vendedor" /><PeriodPicker from={per[0]} to={per[1]} onChange={(a, b) => { setPer([a, b]); setPage(1); }} /></div>
    <Load q={q}>{(d) => <><Table rows={d.rows} onRow={(r: any) => setOpen(r.id)} empty="Nenhuma venda neste período." cols={[
      { h: "Venda", cell: (r: any) => `Nº ${r.number}` }, { h: "Data", cell: (r: any) => dt(r.createdAt) }, { h: "Cliente", cell: (r: any) => r.customer?.name ?? "Não informado" },
      { h: barber ? "Barbeiro" : "Vendedor", cell: (r: any) => r.professional?.name ?? r.sellerName }, { h: "Pagamento", cell: (r: any) => (r.method === "A_PRAZO" ? <Badge tone={r.entries[0]?.paidAt ? "good" : "warn"}>{r.entries[0]?.paidAt ? "A prazo, recebida" : "A prazo, em aberto"}</Badge> : METHODS[r.method as keyof typeof METHODS]) },
      { h: "Total", right: true, cell: (r: any) => (r.status === "CANCELADA" ? <Badge tone="bad">Cancelada</Badge> : brl(r.totalCents)) },
    ]} actions={(r: any) => <><button className="btn btn-sec btn-sm" onClick={() => setOpen(r.id)}>Comprovante</button>{me.adm && r.status === "CONCLUIDA" && <button className="btn btn-bad btn-sm" onClick={() => { setReason(""); setCancel(r); }}>Cancelar</button>}</>} /><Pager page={page} more={d.more} onChange={setPage} /></>}</Load>
    {open && <Receipt id={open} onClose={() => setOpen(null)} />}
    {nova && <Comanda onClose={() => setNova(false)} onDone={(id) => { setNova(false); setOpen(id); }} />}
    {cancel && <Confirm bad title={`Cancelar a venda nº ${cancel.number}?`} label="Cancelar venda" onClose={() => setCancel(null)} onYes={async () => { await api(`app/vendas/${cancel.id}/cancelar`, "POST", { reason }); toast.ok("Venda cancelada."); }}><p>Os produtos voltam ao estoque e {brl(cancel.totalCents)} sai do faturamento. A venda continua no histórico como cancelada.</p><label htmlFor="mot" className="mt-4 mb-1 block font-medium">Motivo</label><input id="mot" className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Confirm>}
  </Page>;
}
