"use client";
import { useState } from "react";
import { MessageCircle } from "lucide-react";
import { Badge, Confirm, Form, Load, Modal, Num, Page, Pager, SearchBox, Table, api, qs, toast, useApi, useDebounced, useMe, type Field } from "../ui";
import { SEGMENTS } from "@/lib/segment";
import { APPT_STATUS } from "@/lib/features";
import { ago, brl, dmy, dt, n, waLink } from "@/lib/format";

const FIELDS: Field[] = [
  { k: "name", label: "Nome" }, { k: "whatsapp", label: "WhatsApp", type: "tel", half: true, placeholder: "(11) 90000-0000" }, { k: "phone", label: "Outro telefone", type: "tel", half: true },
  { k: "email", label: "E-mail", type: "email", half: true }, { k: "birthDate", label: "Data de nascimento", type: "date", half: true }, { k: "document", label: "CPF ou CNPJ (opcional)", half: true }, { k: "address", label: "Endereço", half: true },
  { k: "preferences", label: "Preferências", type: "area" }, { k: "notes", label: "Observações", type: "area" },
  { k: "consent", label: "O cliente autorizou receber promoções e mensagens", type: "check", hint: "A LGPD exige essa autorização. Sem ela, o cliente não entra em nenhuma campanha." },
];
const blank = { name: "", whatsapp: "", phone: "", email: "", birthDate: "", document: "", address: "", preferences: "", notes: "", consent: false };

export default function Clientes() {
  const me = useMe(), [text, set] = useState(""), [page, setPage] = useState(1), [seg, setSeg] = useState(""), [days, setDays] = useState<number | null>(30), [edit, setEdit] = useState<any>(null), [view, setView] = useState<string | null>(null), [del, setDel] = useState<any>(null);
  const q = useApi<any>(`app/clientes${qs({ search: useDebounced(text), page, segment: seg, days: seg ? days ?? 0 : "", min: seg === "FREQUENTES" ? 3 : seg === "MAIOR_GASTO" ? 20000 : "" })}`);
  return <Page title="Clientes" actions={<button className="btn btn-pri" onClick={() => setEdit(blank)}>Cadastrar cliente</button>}>
    <div className="flex flex-wrap gap-2"><SearchBox value={text} onChange={(v) => { set(v); setPage(1); }} placeholder="Nome, telefone ou CPF" />
      <select aria-label="Filtrar clientes" className="input w-auto!" value={seg} onChange={(e) => { setSeg(e.target.value); setPage(1); setDays(e.target.value === "ANIVERSARIO" ? 7 : 30); }}><option value="">Todos</option><option value="INATIVOS">Sem comprar há</option><option value="ANIVERSARIO">Aniversário nos próximos</option>{me.has("SEGMENTACAO") && <><option value="FREQUENTES">3 compras ou mais em</option><option value="MAIOR_GASTO">Gastaram R$ 200 ou mais em</option></>}</select>
      {seg && <label className="flex items-center gap-2"><Num className="w-20!" aria-label="Dias" value={days} onChange={setDays} />dias</label>}</div>
    <Load q={q}>{(d) => <><Table rows={d.rows} onRow={(r: any) => setView(r.id)} empty={text || seg ? "Nenhum cliente com esse filtro." : "Cadastre o primeiro cliente para acompanhar o histórico e fazer campanhas."} cols={[
      { h: "Nome", cell: (r: any) => r.name }, { h: "Contato", cell: (r: any) => r.whatsapp || r.phone || r.email || "–" }, { h: "Compras", right: true, cell: (r: any) => n(r.visits) }, ...(me.adm ? [{ h: "Total gasto", right: true, cell: (r: any) => brl(r.spent) }] : []),
      { h: "Última compra", cell: (r: any) => ago(r.last) }, { h: "Mensagens", cell: (r: any) => (r.optOutAt ? <Badge>Descadastrado</Badge> : r.consentAt ? <Badge tone="good">Autorizou</Badge> : <Badge tone="warn">Sem autorização</Badge>) },
    ]} actions={(r: any) => <><button className="btn btn-sec btn-sm" onClick={() => setEdit({ ...r, consent: !!r.consentAt && !r.optOutAt })}>Editar</button>{me.adm && <button className="btn btn-bad btn-sm" onClick={() => setDel(r)}>Excluir</button>}</>} /><Pager page={page} more={d.more} onChange={setPage} /></>}</Load>
    {edit && <Modal title={edit.id ? "Editar cliente" : "Cadastrar cliente"} onClose={() => setEdit(null)}><Form fields={FIELDS} initial={edit} submit={(v) => api(`app/clientes${v.id ? "/" + v.id : ""}`, v.id ? "PUT" : "POST", { ...v, birthDate: String(v.birthDate ?? "").slice(0, 10) })} onDone={() => { setEdit(null); toast.ok("Cliente salvo."); }} /></Modal>}
    {view && <Detail id={view} onClose={() => setView(null)} />}
    {del && <Confirm bad title={`Excluir ${del.name}?`} label="Excluir dados" onClose={() => setDel(null)} onYes={async () => { await api(`app/clientes/${del.id}`, "DELETE"); toast.ok("Dados do cliente excluídos."); }}>Nome, contatos e observações são apagados de vez. As vendas dele continuam nos relatórios, sem identificação.</Confirm>}
  </Page>;
}
function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useApi<any>(`app/clientes/${id}`), me = useMe();
  return <Modal wide title={q.data?.name ?? "Cliente"} onClose={onClose}><Load q={q}>{(c) => { const wa = waLink(c.whatsapp || c.phone); return <div className="space-y-5">
    <dl className="num grid grid-cols-2 gap-4 sm:grid-cols-4">{[["Compras", n(c.visits)], ["Total gasto", brl(c.spent)], ["Última compra", ago(c.last)], ["Mais comprado", c.favorite ?? "–"]].map(([l, v]) => <div key={l}><dt className="text-sm text-mute">{l}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
    <div className="space-y-1">{[["WhatsApp", c.whatsapp], ["Telefone", c.phone], ["E-mail", c.email], ["Nascimento", dmy(c.birthDate)], ["CPF ou CNPJ", c.document], ["Endereço", c.address], ["Preferências", c.preferences], ["Observações", c.notes], ...(me.loyalty ? [["Cartão fidelidade", `${c.loyaltyPoints} de ${me.loyalty.goal}`]] : [])].filter(([, v]) => v).map(([l, v]) => <p key={l}><span className="text-mute">{l}:</span> {v}</p>)}{wa && <a href={wa} target="_blank" rel="noreferrer" className="btn btn-sec btn-sm mt-2"><MessageCircle className="size-4" />Abrir no WhatsApp</a>}</div>
    {!!c.items.length && <div><h3 className="mb-2">{me.sys === "barbearia" ? "Serviços e produtos" : "Produtos comprados"}</h3><ul className="num divide-y divide-line">{c.items.map((i: any) => <li key={i.name} className="flex justify-between py-1.5"><span>{i.name}</span><span className="text-mute">{n(i.qty)} vezes, {brl(i.total)}</span></li>)}</ul></div>}
    {!!c.appointments.length && <div><h3 className="mb-2">Agendamentos</h3><ul className="num divide-y divide-line">{c.appointments.map((a: any) => <li key={a.id} className="flex justify-between gap-3 py-1.5"><span>{dt(a.startsAt)}, {a.service.name} com {a.professional.name}</span><span className="text-mute">{APPT_STATUS[a.status as keyof typeof APPT_STATUS]}</span></li>)}</ul></div>}
    <div><h3 className="mb-2">Histórico de compras</h3>{c.sales.length ? <ul className="num divide-y divide-line">{c.sales.map((s: any) => <li key={s.id} className="flex justify-between gap-3 py-1.5"><span><span className="text-mute">{dt(s.createdAt)}</span> {s.items.map((i: any) => i.description).join(", ")}</span><span className="shrink-0">{s.status === "CANCELADA" ? "cancelada" : brl(s.totalCents)}</span></li>)}</ul> : <p className="text-mute">Ainda não comprou.</p>}</div>
  </div>; }}</Load></Modal>;
}
