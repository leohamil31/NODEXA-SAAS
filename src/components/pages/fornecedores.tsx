"use client";
import { useState } from "react";
import { Crud, Load, Modal, Page, useApi } from "../ui";
import { Purchase } from "./estoque";
import { brl, dt, n } from "@/lib/format";

export default function Fornecedores() {
  const [view, setView] = useState<any>(null), [buy, setBuy] = useState<any>(null), q = useApi<any>(view ? `app/fornecedores/${view.id}` : null);
  return <Page title="Fornecedores"><Crud search res="fornecedores" one="fornecedor" onRow={setView} empty="Cadastre os fornecedores para registrar compras e comparar valores negociados." blank={{ name: "", document: "", phone: "", email: "", address: "", notes: "", active: true }}
    extraActions={(r) => <button className="btn btn-sec btn-sm" onClick={() => setBuy({ id: r.id, name: r.name })}>Registrar compra</button>}
    cols={[{ h: "Empresa", cell: (r) => r.name }, { h: "Telefone", cell: (r) => r.phone || "–" }, { h: "Produtos", right: true, cell: (r) => n(r._count.products) }, { h: "Compras", right: true, cell: (r) => n(r._count.purchases) }]}
    fields={[{ k: "name", label: "Nome da empresa" }, { k: "document", label: "CNPJ", half: true }, { k: "phone", label: "Telefone", type: "tel", half: true }, { k: "email", label: "E-mail", type: "email" }, { k: "address", label: "Endereço" }, { k: "notes", label: "Observações", type: "area" }, { k: "active", label: "Ativo", type: "check" }]} />
    {buy && <Purchase supplier={buy} onClose={() => setBuy(null)} />}
    {view && <Modal wide title={view.name} onClose={() => setView(null)}><Load q={q}>{(s) => <div className="space-y-5"><p className="text-mute">{[s.document, s.phone, s.email, s.address].filter(Boolean).join(", ") || "Sem dados de contato."}</p>
      <div><h3 className="mb-2">Produtos fornecidos</h3>{s.products.length ? <ul className="num divide-y divide-line">{s.products.map((p: any) => <li key={p.id} className="flex justify-between py-1.5"><span>{p.name}</span><span className="text-mute">{n(p.qty)} {p.unit} em estoque</span></li>)}</ul> : <p className="text-mute">Nenhum produto ligado a este fornecedor.</p>}</div>
      <div><h3 className="mb-2">Compras e valores negociados</h3>{s.purchases.length ? <ul className="num divide-y divide-line">{s.purchases.map((p: any) => <li key={p.id} className="py-2"><p className="flex justify-between font-medium"><span>{dt(p.createdAt)}{p.invoice && `, nota ${p.invoice}`}</span>{brl(p.totalCents)}</p>{p.items.map((i: any) => <p key={i.id} className="flex justify-between text-sm text-mute"><span>{n(i.qty)} {i.unitName} de {i.product.name}</span><span>{brl(i.costCents)} cada</span></p>)}</li>)}</ul> : <p className="text-mute">Nenhuma compra registrada.</p>}</div></div>}</Load></Modal>}
  </Page>;
}
