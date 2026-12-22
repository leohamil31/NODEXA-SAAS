"use client";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, MessageCircle } from "lucide-react";
import Link from "next/link";
import { Badge, CustomerPicker, Empty, Load, Modal, Page, api, useAction, useApi, useMe, type Opt, type Tone } from "../ui";
import { Comanda, Receipt } from "./checkout";
import { APPT_STATUS } from "@/lib/features";
import { addDays, brl, dt, hm, hmMin, longDay, minHm, today, waLink } from "@/lib/format";

const TONE: Record<string, Tone> = { AGENDADO: "pri", CONFIRMADO: "good", CONCLUIDO: "mute", CANCELADO: "bad", FALTOU: "warn" };
const localDay = (s: string) => new Date(s).toLocaleDateString("en-CA");
const PX = 1.2; // altura de um minuto

export default function Agenda() {
  const me = useMe(), [day, setDay] = useState(today()), [view, setView] = useState<"dia" | "semana">("dia"), [form, setForm] = useState<any>(null), [sel, setSel] = useState<any>(null), [pay, setPay] = useState<any>(null), [receipt, setReceipt] = useState<string | null>(null), [pro, setPro] = useState("");
  const wd = new Date(day + "T00:00:00Z").getUTCDay(), monday = addDays(day, -((wd + 6) % 7));
  const from = view === "dia" ? day : monday, to = view === "dia" ? day : addDays(monday, 6), step = view === "dia" ? 1 : 7;
  const q = useApi<any[]>(`app/agenda?from=${from}&to=${to}`), pros = useApi<any[]>("app/barbeiros?active=1"), svs = useApi<any[]>("app/servicos?active=1");
  const ready = pros.data?.length && svs.data?.length;
  return <Page title="Agenda" actions={<button className="btn btn-pri" disabled={!ready} onClick={() => setForm({ day: day < today() ? today() : day, professionalId: pro })}>Agendar horário</button>}>
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn btn-sec px-3!" aria-label="Anterior" onClick={() => setDay(addDays(day, -step))}><ChevronLeft className="size-5" /></button>
      <button className="btn btn-sec" onClick={() => setDay(today())}>Hoje</button>
      <button className="btn btn-sec px-3!" aria-label="Próximo" onClick={() => setDay(addDays(day, step))}><ChevronRight className="size-5" /></button>
      <input type="date" aria-label="Ir para o dia" className="input w-auto!" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
      <strong className="mr-auto first-letter:uppercase">{view === "dia" ? longDay(day) : `${dt(from + "T12:00:00", { day: "numeric", month: "short" })} a ${dt(to + "T12:00:00", { day: "numeric", month: "short" })}`}</strong>
      {view === "semana" && <select aria-label="Barbeiro" className="input w-auto!" value={pro} onChange={(e) => setPro(e.target.value)}><option value="">Todos os barbeiros</option>{pros.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
      <div className="flex rounded-md border border-line" role="group" aria-label="Visualização">{(["dia", "semana"] as const).map((v) => <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={`min-h-11 px-4 first:rounded-l-md last:rounded-r-md ${view === v ? "bg-pri font-medium text-pri-ink" : "bg-card"}`}>{v === "dia" ? "Dia" : "Semana"}</button>)}</div>
    </div>
    {pros.data && svs.data && !ready && <div className="panel"><Empty action={me.adm && <div className="flex gap-2">{!svs.data.length && <Link className="btn btn-pri" href={me.href("servicos")}>Cadastrar serviços</Link>}{!pros.data.length && <Link className="btn btn-sec" href={me.href("barbeiros")}>Cadastrar barbeiros</Link>}</div>}>Para usar a agenda, cadastre pelo menos um serviço e um barbeiro com os horários de trabalho.</Empty></div>}
    {!!ready && <Load q={q}>{(list) => view === "dia" ? <Day day={day} list={list} pros={pros.data!} onPick={setSel} onFree={(professionalId, time) => setForm({ day, professionalId, time })} /> : <Week from={monday} list={list.filter((a) => !pro || a.professional.id === pro)} onPick={setSel} onDay={(d) => { setDay(d); setView("dia"); }} />}</Load>}
    {form && <ApptForm init={form} pros={pros.data!} svs={svs.data!} onClose={() => setForm(null)} />}
    {sel && <Detail a={sel} onClose={() => setSel(null)} onEdit={() => { setForm({ id: sel.id, day: localDay(sel.startsAt), time: hm(sel.startsAt), professionalId: sel.professional.id, serviceId: sel.service.id, customer: { id: sel.customer.id, name: sel.customer.name }, notes: sel.notes }); setSel(null); }} onPay={() => { setPay(sel); setSel(null); }} />}
    {pay && <Comanda appt={pay} onClose={() => setPay(null)} onDone={(id) => { setPay(null); setReceipt(id); }} />}
    {receipt && <Receipt id={receipt} onClose={() => setReceipt(null)} />}
  </Page>;
}

function Day({ day, list, pros, onPick, onFree }: { day: string; list: any[]; pros: any[]; onPick: (a: any) => void; onFree: (pro: string, time: string) => void }) {
  const wd = new Date(day + "T00:00:00Z").getUTCDay();
  const extra = list.filter((a) => !pros.some((p) => p.id === a.professional.id)).map((a) => ({ ...a.professional, schedule: Array(7).fill(null) }));
  const cols = [...pros, ...extra.filter((p, i) => extra.findIndex((x) => x.id === p.id) === i)];
  const mins = cols.flatMap((p) => (p.schedule[wd] ? [p.schedule[wd].start, p.schedule[wd].end] : [])).concat(list.flatMap((a) => [hmMin(hm(a.startsAt)), hmMin(hm(a.endsAt)) || 1440]));
  const [now, setNow] = useState(0);
  useEffect(() => { const f = () => { const d = new Date(); setNow(d.getHours() * 60 + d.getMinutes()); }; f(); const t = setInterval(f, 60_000); return () => clearInterval(t); }, []);
  if (!mins.length) return <div className="panel"><Empty>Ninguém atende neste dia. Os horários de trabalho ficam no cadastro de cada barbeiro.</Empty></div>;
  const a0 = Math.floor(Math.min(...mins) / 60) * 60, a1 = Math.ceil(Math.max(...mins) / 60) * 60, y = (m: number) => (m - a0) * PX;
  const past = day < today() || (day === today() && now > 0);
  return <div className="panel overflow-x-auto"><div className="grid min-w-max" style={{ gridTemplateColumns: `56px repeat(${cols.length}, minmax(180px, 1fr))` }}>
    <div className="sticky left-0 z-10 border-b border-line bg-card" />{cols.map((p) => <div key={p.id} className="border-b border-l border-line px-3 py-2.5 font-semibold">{p.name}</div>)}
    <div className="num sticky left-0 z-10 bg-card text-right text-sm text-mute" style={{ height: y(a1) }}>{Array.from({ length: (a1 - a0) / 60 }, (_, i) => <span key={i} className="absolute right-2" style={{ top: i * 60 * PX + 2 }}>{minHm(a0 + i * 60)}</span>)}</div>
    {cols.map((p) => { const s = p.schedule[wd]; const mine = list.filter((a) => a.professional.id === p.id); const active = mine.filter((a) => !["CANCELADO", "FALTOU"].includes(a.status));
      const closed = s ? [[a0, s.start], ...(s.breakEnd > s.breakStart ? [[s.breakStart, s.breakEnd]] : []), [s.end, a1]] : [[a0, a1]];
      return <div key={p.id} className="relative border-l border-line" style={{ height: y(a1), backgroundImage: `repeating-linear-gradient(var(--line) 0 1px, transparent 1px ${60 * PX}px)` }}>
        {closed.filter(([x, z]) => z > x).map(([x, z]) => <div key={x} className="absolute inset-x-0 bg-soft" style={{ top: y(x), height: (z - x) * PX }}>{z - x >= 30 && <span className="p-2 text-xs text-mute">{s && x === s.breakStart ? "Intervalo" : "Fechado"}</span>}</div>)}
        {s && Array.from({ length: (a1 - a0) / 30 }, (_, i) => a0 + i * 30).filter((m) => m >= s.start && m + 30 <= s.end && !(s.breakEnd > s.breakStart && m < s.breakEnd && m + 30 > s.breakStart) && !(past && (day < today() || m <= now)) && !active.some((a) => hmMin(hm(a.startsAt)) < m + 30 && (hmMin(hm(a.endsAt)) || 1440) > m)).map((m) => <button key={m} aria-label={`Agendar às ${minHm(m)} com ${p.name}`} onClick={() => onFree(p.id, minHm(m))} className="num absolute inset-x-1 rounded text-left text-sm text-transparent hover:bg-soft hover:text-pri focus-visible:text-pri" style={{ top: y(m) + 1, height: 30 * PX - 2 }}><span className="px-2">+ {minHm(m)}</span></button>)}
        {mine.map((a) => { const off = ["CANCELADO", "FALTOU"].includes(a.status); if (off && active.some((b) => b.startsAt < a.endsAt && b.endsAt > a.startsAt)) return null; const st = hmMin(hm(a.startsAt)), h = Math.max(26, ((Date.parse(a.endsAt) - Date.parse(a.startsAt)) / 6e4) * PX - 2);
          return <button key={a.id} onClick={() => onPick(a)} className={`absolute inset-x-1 overflow-hidden rounded border-l-4 px-2 py-1 text-left leading-tight ${a.status === "CONCLUIDO" ? "border-mute bg-soft text-mute" : off ? "border-line bg-card text-mute line-through" : a.status === "CONFIRMADO" ? "border-good bg-[color-mix(in_srgb,var(--good)_14%,var(--card))]" : "border-pri bg-[color-mix(in_srgb,var(--pri)_14%,var(--card))]"}`} style={{ top: y(st) + 1, height: h }}><span className="block truncate text-sm font-semibold"><span className="num">{hm(a.startsAt)}</span> {a.customer.name}</span>{h > 38 && <span className="block truncate text-sm">{a.service.name}</span>}</button>; })}
        {day === today() && now >= a0 && now <= a1 && <div aria-hidden className="absolute inset-x-0 h-0.5 bg-bad" style={{ top: y(now) }} />}
      </div>; })}
  </div></div>;
}
function Week({ from, list, onPick, onDay }: { from: string; list: any[]; onPick: (a: any) => void; onDay: (d: string) => void }) {
  return <div className="panel grid divide-line max-lg:divide-y lg:grid-cols-7 lg:divide-x">{Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => { const l = list.filter((a) => localDay(a.startsAt) === d); return <section key={d} className="min-w-0 p-2 lg:min-h-80"><button onClick={() => onDay(d)} className={`mb-2 min-h-9 w-full rounded px-2 text-left text-sm font-semibold hover:bg-soft ${d === today() ? "text-pri" : ""}`}>{new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit" })}</button>
    <ul className="space-y-1">{l.map((a) => <li key={a.id}><button onClick={() => onPick(a)} className={`w-full rounded border-l-4 bg-soft px-2 py-1.5 text-left text-sm ${a.status === "CONFIRMADO" ? "border-good" : a.status === "AGENDADO" ? "border-pri" : "border-line text-mute"} ${["CANCELADO", "FALTOU"].includes(a.status) ? "line-through" : ""}`}><span className="num font-semibold">{hm(a.startsAt)}</span> <span className="block truncate">{a.customer.name}</span></button></li>)}{!l.length && <li className="px-2 text-sm text-mute">Livre</li>}</ul></section>; })}</div>;
}
function ApptForm({ init, pros, svs, onClose }: { init: any; pros: any[]; svs: any[]; onClose: () => void }) {
  const [v, setV] = useState<any>({ time: "", notes: "", ...init, professionalId: init.professionalId || (pros.length === 1 ? pros[0].id : ""), serviceId: init.serviceId || (svs.length === 1 ? svs[0].id : "") }), [cust, setCust] = useState<Opt | null>(init.customer ?? null), a = useAction();
  const set = (p: any) => setV((o: any) => ({ ...o, ...p }));
  const free = useApi<string[]>(v.professionalId && v.serviceId && v.day ? `app/agenda/livres?professionalId=${v.professionalId}&serviceId=${v.serviceId}&day=${v.day}${v.id ? `&ignore=${v.id}` : ""}` : null);
  return <Modal title={v.id ? "Remarcar ou editar" : "Agendar horário"} onClose={onClose}><form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await a.run(() => api(`app/agenda${v.id ? "/" + v.id : ""}`, v.id ? "PUT" : "POST", { customerId: cust?.id ?? "", professionalId: v.professionalId, serviceId: v.serviceId, day: v.day, time: v.time, notes: v.notes }), v.id ? "Agendamento atualizado." : "Horário agendado.")) onClose(); }}>
    <div><label htmlFor="ag-c" className="mb-1 block font-medium">Cliente</label><CustomerPicker id="ag-c" value={cust} onPick={setCust} /></div>
    <div className="grid gap-4 sm:grid-cols-2">
      <div><label htmlFor="ag-s" className="mb-1 block font-medium">Serviço</label><select id="ag-s" className="input" value={v.serviceId} onChange={(e) => set({ serviceId: e.target.value })}><option value="">Escolha</option>{svs.map((s) => <option key={s.id} value={s.id}>{s.name}, {s.durationMin} min, {brl(s.priceCents)}</option>)}</select></div>
      <div><label htmlFor="ag-p" className="mb-1 block font-medium">Barbeiro</label><select id="ag-p" className="input" value={v.professionalId} onChange={(e) => set({ professionalId: e.target.value })}><option value="">Escolha</option>{pros.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
    </div>
    <div><label htmlFor="ag-d" className="mb-1 block font-medium">Dia</label><input id="ag-d" type="date" className="input" min={today()} value={v.day} onChange={(e) => set({ day: e.target.value, time: "" })} /></div>
    <fieldset><legend className="mb-1 font-medium">Horário{v.time ? `: ${v.time}` : ""}</legend>{!free.data ? <p className="text-mute">Escolha o serviço, o barbeiro e o dia para ver os horários livres.</p> : free.data.length ? <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">{free.data.map((t) => <button type="button" key={t} aria-pressed={v.time === t} onClick={() => set({ time: t })} className={`num min-h-11 rounded-md border px-3 ${v.time === t ? "border-pri bg-pri text-pri-ink" : "border-line hover:bg-soft"}`}>{t}</button>)}</div> : <p className="text-mute">Sem horários livres neste dia. Tente outro dia ou outro barbeiro.</p>}</fieldset>
    <div><label htmlFor="ag-n" className="mb-1 block font-medium">Observações</label><textarea id="ag-n" rows={2} className="input" value={v.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
    <button className="btn btn-pri w-full" disabled={a.busy}>{v.id ? "Salvar" : "Agendar"}</button>
  </form></Modal>;
}
function Detail({ a, onClose, onEdit, onPay }: { a: any; onClose: () => void; onEdit: () => void; onPay: () => void }) {
  const act = useAction(), open = a.status === "AGENDADO" || a.status === "CONFIRMADO", past = Date.parse(a.startsAt) < Date.now(), me = useMe();
  const to = (status: string, msg: string) => async () => { if (await act.run(() => api(`app/agenda/${a.id}/status`, "POST", { status }), msg)) onClose(); };
  const wa = waLink(a.customer.whatsapp || a.customer.phone, `Olá, ${a.customer.name.split(" ")[0]}! Confirmando seu horário na ${me.tenant}: ${longDay(localDay(a.startsAt))} às ${hm(a.startsAt)}, com ${a.professional.name}. Podemos confirmar?`);
  return <Modal title={a.customer.name} onClose={onClose}><div className="space-y-4">
    <dl className="space-y-1"><div><Badge tone={TONE[a.status]}>{APPT_STATUS[a.status as keyof typeof APPT_STATUS]}</Badge></div><div className="num first-letter:uppercase">{longDay(localDay(a.startsAt))}, {hm(a.startsAt)} às {hm(a.endsAt)}</div><div>{a.service.name} com {a.professional.name}, {brl(a.priceCents)}</div>{a.customer.preferences && <div className="rounded-md bg-soft p-3">Preferências: {a.customer.preferences}</div>}{a.notes && <div className="text-mute">Observações: {a.notes}</div>}{a.rescheduled > 0 && <div className="text-sm text-mute">Remarcado {a.rescheduled} {a.rescheduled === 1 ? "vez" : "vezes"}</div>}</dl>
    {open && <div className="grid gap-2 sm:grid-cols-2">
      <button className="btn btn-pri sm:col-span-2" onClick={onPay}>Concluir e receber</button>
      {a.status === "AGENDADO" && <button className="btn btn-sec" disabled={act.busy} onClick={to("CONFIRMADO", "Horário confirmado.")}>Marcar como confirmado</button>}
      {wa && <a className="btn btn-sec" href={wa} target="_blank" rel="noreferrer"><MessageCircle className="size-5" />Confirmar por WhatsApp</a>}
      <button className="btn btn-sec" onClick={onEdit}>Remarcar ou editar</button>
      {past && <button className="btn btn-sec" disabled={act.busy} onClick={to("FALTOU", "Falta registrada.")}>Cliente faltou</button>}
      <button className="btn btn-bad" disabled={act.busy} onClick={to("CANCELADO", "Agendamento cancelado.")}>Cancelar horário</button>
    </div>}
    {(a.status === "CANCELADO" || a.status === "FALTOU") && <button className="btn btn-sec" disabled={act.busy} onClick={to("AGENDADO", "Agendamento reaberto.")}>Reabrir agendamento</button>}
  </div></Modal>;
}
