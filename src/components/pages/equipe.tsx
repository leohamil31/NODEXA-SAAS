"use client";
import { useState } from "react";
import { Confirm, Crud, Load, Modal, Page, PeriodPicker, Tabs, Table, Badge, api, toast, useApi, useMe, type Field } from "../ui";
import { METHODS } from "@/lib/features";
import { brl, dt, hmMin, minHm, n, today } from "@/lib/format";

const DAYS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const D = { start: 540, end: 1140, breakStart: 720, breakEnd: 780 };

export function Servicos() {
  return <Page title="Serviços"><Crud res="servicos" one="serviço" empty="Cadastre os serviços com duração e preço para liberar a agenda." blank={{ name: "", durationMin: 30, priceCents: 0, commissionPct: null, active: true }}
    cols={[{ h: "Serviço", cell: (r) => r.name }, { h: "Duração", cell: (r) => `${r.durationMin} min` }, { h: "Comissão", cell: (r) => (r.commissionPct == null ? "a do barbeiro" : `${r.commissionPct}%`) }, { h: "Situação", cell: (r) => <Badge tone={r.active ? "good" : "mute"}>{r.active ? "Ativo" : "Inativo"}</Badge> }, { h: "Preço", right: true, cell: (r) => brl(r.priceCents) }]}
    fields={[{ k: "name", label: "Nome" }, { k: "durationMin", label: "Duração (minutos)", type: "number", half: true }, { k: "priceCents", label: "Preço", type: "money", half: true }, { k: "commissionPct", label: "Comissão deste serviço (%)", type: "number", hint: "Deixe em branco para usar a comissão do barbeiro." }, { k: "active", label: "Disponível para agendamento", type: "check" }]} /></Page>;
}
function Schedule({ v, set }: { v: any[]; set: (s: any[]) => void }) {
  const up = (i: number, p: any) => set(v.map((d, j) => (j === i ? (p === null ? null : { ...(d ?? D), ...p }) : d)));
  const T = ({ i, k, l }: { i: number; k: string; l: string }) => <input type="time" step={900} aria-label={`${DAYS[i]}: ${l}`} className="input num min-w-0 px-1.5!" value={minHm(v[i][k])} onChange={(e) => e.target.value && up(i, { [k]: hmMin(e.target.value) })} />;
  return <fieldset><legend className="mb-2 font-medium">Horários de trabalho</legend><div className="space-y-2">{v.map((d, i) => <div key={i} className="grid grid-cols-[1fr_1fr_1fr] items-center gap-2 border-b border-line pb-2 sm:grid-cols-[120px_repeat(4,1fr)]"><label className="col-span-3 flex min-h-9 items-center gap-2 sm:col-span-1"><input type="checkbox" className="size-5 accent-(--pri)" checked={!!d} onChange={(e) => up(i, e.target.checked ? D : null)} />{DAYS[i]}</label>{d ? <>{T({ i, k: "start", l: "início" })}{T({ i, k: "breakStart", l: "início do intervalo" })}{T({ i, k: "breakEnd", l: "fim do intervalo" })}{T({ i, k: "end", l: "fim" })}</> : <span className="col-span-3 text-mute sm:col-span-4">Não trabalha</span>}</div>)}</div><p className="mt-2 text-sm text-mute">Ordem: início, saída para o intervalo, volta do intervalo e fim. Para um dia sem intervalo, use o mesmo horário nos dois campos do meio.</p></fieldset>;
}
export function Barbeiros() {
  const [tab, setTab] = useState<"equipe" | "comissoes">("equipe"), me = useMe();
  const fields: Field[] = [{ k: "name", label: "Nome" }, { k: "phone", label: "Telefone", type: "tel", half: true }, { k: "commissionPct", label: "Comissão (%)", type: "number", half: true }, { k: "schedule", label: "", type: "custom", render: (v, set) => <Schedule v={v.schedule} set={(schedule) => set({ schedule })} /> }, { k: "active", label: "Atendendo", type: "check" }];
  return <Page title="Barbeiros"><Tabs value={tab} onChange={setTab} items={[["equipe", "Equipe"], ["comissoes", "Comissões e desempenho"]]} />
    {tab === "equipe" ? <Crud wide res="barbeiros" one="barbeiro" empty="Cadastre a equipe com comissão e horários de trabalho." blank={{ name: "", phone: "", commissionPct: 40, active: true, schedule: [null, D, D, D, D, D, { start: 540, end: 1020, breakStart: 720, breakEnd: 780 }] }} fields={fields}
      cols={[{ h: "Nome", cell: (r) => r.name }, { h: "Telefone", cell: (r) => r.phone || "–" }, { h: "Comissão", cell: (r) => `${r.commissionPct}%` }, { h: "Dias", cell: (r) => r.schedule.map((d: any, i: number) => d && DAYS[i].slice(0, 3)).filter(Boolean).join(", ") }, { h: "Situação", cell: (r) => <Badge tone={r.active ? "good" : "mute"}>{r.active ? "Atendendo" : "Inativo"}</Badge> }]} />
      : me.has("EQUIPE") ? <Comissoes /> : <Locked />}</Page>;
}
export const Locked = () => { const me = useMe(); return <div className="panel p-6"><p className="max-w-prose">Este recurso não faz parte do seu plano atual.</p>{me.role === "DONO" && <a className="btn btn-pri mt-4" href={me.href("assinatura")}>Ver planos</a>}</div>; };
function Comissoes() {
  const [p, set] = useState([today().slice(0, 8) + "01", today()]), [pay, setPay] = useState<any>(null), [method, setMethod] = useState("PIX"), [view, setView] = useState<any>(null);
  const q = useApi<any[]>(`app/comissoes?from=${p[0]}&to=${p[1]}`), hist = useApi<any[]>(view ? `app/comissoes/${view.id}` : null);
  return <div className="space-y-3"><PeriodPicker from={p[0]} to={p[1]} onChange={(a, b) => set([a, b])} /><Load q={q}>{(d) => <Table rows={d} onRow={setView} empty="Cadastre barbeiros para acompanhar o desempenho." cols={[{ h: "Barbeiro", cell: (r) => r.name }, { h: "Atendimentos", right: true, cell: (r) => n(r.sales) }, { h: "Faturamento", right: true, cell: (r) => brl(r.total) }, { h: "Comissão no período", right: true, cell: (r) => brl(r.commission) }, { h: "A pagar (total)", right: true, cell: (r) => <strong>{brl(r.open)}</strong> }]} actions={(r) => r.open > 0 && <button className="btn btn-pri btn-sm" onClick={() => setPay(r)}>Pagar comissão</button>} />}</Load>
    {pay && <Confirm title={`Pagar ${pay.name}`} label={`Pagar ${brl(pay.open)}`} onClose={() => setPay(null)} onYes={async () => { await api(`app/comissoes/${pay.id}/pagar`, "POST", { method }); toast.ok("Comissão paga e lançada no financeiro."); }}><p>Quita toda a comissão em aberto e registra a saída no financeiro.</p><label htmlFor="cm" className="mt-4 mb-1 block font-medium">Forma de pagamento</label><MethodSelect id="cm" value={method} onChange={setMethod} /></Confirm>}
    {view && <Modal title={`Comissões de ${view.name}`} onClose={() => setView(null)}><Load q={hist}>{(d) => d.length ? <ul className="num divide-y divide-line">{d.map((k) => <li key={k.id} className="flex justify-between gap-3 py-2"><span>Venda nº {k.sale.number} <span className="text-mute">{dt(k.createdAt)}</span></span><span>{brl(k.amountCents)} <Badge tone={k.paidAt ? "good" : "warn"}>{k.paidAt ? "paga" : "a pagar"}</Badge></span></li>)}</ul> : <p className="text-mute">Nenhuma comissão registrada.</p>}</Load></Modal>}
  </div>;
}
export function MethodSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)}>{Object.entries(METHODS).filter(([k]) => k !== "A_PRAZO").map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
}
