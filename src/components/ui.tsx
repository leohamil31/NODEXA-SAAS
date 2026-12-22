"use client";
import useSWR, { mutate as swrMutate } from "swr";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { brl, dmy, n } from "@/lib/format";

// ── Sistema atual ───────────────────────────────────────────────────────────
export type Sys = "barbearia" | "distribuidora" | "master";
export type Me = { sys: Sys; name: string; role: string; tenant: string; features: string[]; loyalty: { goal: number; pct: number } | null };
export const MeCtx = createContext<Me>({ sys: "master", name: "", role: "", tenant: "", features: [], loyalty: null });
export const useMe = () => { const m = useContext(MeCtx); return { ...m, adm: m.role === "DONO" || m.role === "GERENTE", has: (f: string) => m.features.includes(f), href: (p: string) => `/${m.sys}${p ? "/" + p : ""}` }; };

// ── API ─────────────────────────────────────────────────────────────────────
export class ApiErr extends Error { constructor(m: string, public code: string, public status: number) { super(m); } }
export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new ApiErr("Sem conexão com a internet. Confira a rede e tente de novo.", "REDE", 0); }
  const d = await r.json().catch(() => null);
  if (!r.ok) {
    if (d?.code === "LOGIN") location.href = "/entrar";
    if (d?.code === "BLOQUEADA") location.href = "/bloqueado";
    if (d?.code === "ASSINATURA" && !location.pathname.endsWith("/assinatura")) location.reload();
    throw new ApiErr(d?.error ?? "Não foi possível concluir. Tente de novo.", d?.code ?? "", r.status);
  }
  return d as T;
}
export const useApi = <T = any,>(path: string | null) => useSWR<T, ApiErr>(path, (p: string) => api<T>(p), { keepPreviousData: true, shouldRetryOnError: false });
/** Recarrega tudo que está na tela depois de uma alteração. */
export const refresh = () => swrMutate(() => true);
export const qs = (o: Record<string, string | number | null | undefined>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== "" && v != null) p.set(k, String(v)); const s = p.toString(); return s ? "?" + s : ""; };

// ── Avisos ──────────────────────────────────────────────────────────────────
let push: (t: { text: string; bad?: boolean }) => void = () => {};
export const toast = { ok: (text: string) => push({ text }), err: (e: unknown) => push({ text: e instanceof Error ? e.message : String(e), bad: true }) };
export function Toaster() {
  const [list, set] = useState<{ id: number; text: string; bad?: boolean }[]>([]);
  useEffect(() => { push = (t) => { const id = Date.now() + Math.random(); set((l) => [...l.slice(-2), { id, ...t }]); setTimeout(() => set((l) => l.filter((x) => x.id !== id)), t.bad ? 6500 : 3500); }; }, []);
  return <div popover="manual" ref={(el) => { if (el && list.length) { try { el.hidePopover(); } catch {} el.showPopover(); } }} role="status" aria-live="polite" className="fixed inset-auto bottom-20 left-1/2 m-0 w-max max-w-[92vw] -translate-x-1/2 space-y-2 bg-transparent p-0 md:bottom-6">
    {list.map((t) => <div key={t.id} className={`toast rounded-md px-4 py-3 text-[15px] shadow-lg ${t.bad ? "bg-[#8f1d17] text-white" : "bg-[#17202c] text-white dark:bg-[#e9edf3] dark:text-[#17202c]"}`}>{t.text}</div>)}
  </div>;
}
export function useAction() {
  const [busy, set] = useState(false);
  const lock = useRef(false);
  return { busy, run: async (fn: () => Promise<unknown>, ok?: string) => {
    if (lock.current) return false;
    lock.current = true; set(true);
    try { await fn(); if (ok) toast.ok(ok); await refresh(); return true; } catch (e) { toast.err(e); return false; } finally { lock.current = false; set(false); }
  } };
}

// ── Blocos ──────────────────────────────────────────────────────────────────
export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <div className="space-y-4"><header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl">{title}</h1><div className="flex flex-wrap gap-2">{actions}</div></header>{children}</div>;
}
export function Section({ title, aside, children, className = "" }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`panel p-4 ${className}`}><div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-base">{title}</h2>{aside}</div>{children}</section>;
}
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">{items.map(([k, l]) => <button key={k} role="tab" aria-selected={k === value} onClick={() => onChange(k)} className={`-mb-px min-h-11 border-b-3 px-3 whitespace-nowrap ${k === value ? "border-pri font-semibold" : "border-transparent text-mute hover:text-ink"}`}>{l}</button>)}</div>;
}
const TONES = { good: "text-good", warn: "text-warn", bad: "text-bad", mute: "text-mute", pri: "text-pri" };
export type Tone = keyof typeof TONES;
export const Badge = ({ tone = "mute", children }: { tone?: Tone; children: ReactNode }) => <span className={`inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap ${TONES[tone]}`}><span aria-hidden className="size-2 rounded-full bg-current" />{children}</span>;
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="flex flex-col items-start gap-3 px-4 py-8 text-mute"><p className="max-w-prose">{children}</p>{action}</div>;
export const Loading = () => <p role="status" className="p-4 text-mute">Carregando…</p>;
export function Load<T>({ q, children }: { q: { data?: T; error?: ApiErr }; children: (d: T) => ReactNode }) {
  if (q.error && !q.data) return <div className="panel"><Empty>{q.error.message}</Empty></div>;
  return q.data === undefined ? <Loading /> : <>{children(q.data)}</>;
}
/** Faixa de números: valores lado a lado numa peça só, como no fechamento do dia. */
export function Strip({ items }: { items: { label: string; value: ReactNode; note?: ReactNode; tone?: Tone }[] }) {
  return <dl className="panel grid grid-cols-2 gap-px overflow-hidden bg-line md:grid-flow-col md:auto-cols-fr md:grid-cols-none">{items.map((i) => <div key={i.label} className="bg-card p-4 max-md:last:odd:col-span-2"><dt className="text-sm text-mute">{i.label}</dt><dd className={`num mt-1 text-xl font-semibold lg:text-2xl ${i.tone ? TONES[i.tone] : ""}`}>{i.value}</dd>{i.note && <dd className="num mt-1 text-sm text-mute">{i.note}</dd>}</div>)}</dl>;
}
export function SearchBox({ value, onChange, placeholder = "Buscar", autoFocus, onEnter }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; onEnter?: () => void }) {
  return <label className="relative block min-w-0 flex-1 basis-60"><span className="sr-only">{placeholder}</span><Search aria-hidden className="absolute top-3 left-3 size-5 text-mute" /><input className="input pl-10" type="search" value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter(); } }} placeholder={placeholder} /></label>;
}
export function useDebounced<T>(v: T, ms = 250) { const [d, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; }
export function Pager({ page, more, onChange }: { page: number; more: boolean; onChange: (p: number) => void }) {
  if (page === 1 && !more) return null;
  return <div className="flex items-center justify-end gap-2 p-3"><button className="btn btn-sec btn-sm" disabled={page === 1} onClick={() => onChange(page - 1)}><ChevronLeft className="size-4" />Anterior</button><span className="num text-sm text-mute">Página {page}</span><button className="btn btn-sec btn-sm" disabled={!more} onClick={() => onChange(page + 1)}>Próxima<ChevronRight className="size-4" /></button></div>;
}

export type Col<T> = { h: string; cell: (r: T) => ReactNode; right?: boolean; hide?: boolean };
/** No celular cada linha vira um bloco com os rótulos; no computador, uma tabela. */
export function Table<T extends { id?: string }>({ rows, cols, onRow, empty, actions }: { rows: T[]; cols: Col<T>[]; onRow?: (r: T) => void; empty: ReactNode; actions?: (r: T) => ReactNode }) {
  if (!rows.length) return <div className="panel"><Empty>{empty}</Empty></div>;
  return <div className="panel overflow-x-auto"><table className="w-full border-collapse max-md:block">
    <thead className="max-md:hidden"><tr className="border-b border-line text-left text-sm text-mute">{cols.map((c) => <th key={c.h} className={`px-4 py-3 font-medium ${c.right ? "text-right" : ""}`}>{c.h}</th>)}{actions && <th><span className="sr-only">Ações</span></th>}</tr></thead>
    <tbody className="max-md:block">{rows.map((r, i) => <tr key={r.id ?? i} className={`border-b border-line last:border-0 max-md:block max-md:p-3 ${onRow ? "hover:bg-soft" : ""}`}>
      {cols.map((c, j) => <td key={c.h} className={`px-4 py-3 align-middle max-md:flex max-md:justify-between max-md:gap-4 max-md:px-1 max-md:py-1 ${c.right ? "md:text-right" : ""} ${c.hide ? "max-md:hidden!" : ""}`}>
        {j > 0 && <span className="text-sm text-mute md:hidden">{c.h}</span>}
        <span className={j === 0 ? "font-medium" : "max-md:text-right"}>{j === 0 && onRow ? <button className="text-left font-medium underline-offset-4 hover:underline" onClick={() => onRow(r)}>{c.cell(r)}</button> : c.cell(r)}</span>
      </td>)}
      {actions && <td className="px-3 py-2 text-right whitespace-nowrap max-md:block max-md:px-1"><span className="inline-flex flex-wrap justify-end gap-2">{actions(r)}</span></td>}
    </tr>)}</tbody></table></div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close(); }, []);
  return <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); onClose(); } }} className={`m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] overflow-y-auto rounded-lg border border-line bg-card p-0 text-ink ${wide ? "max-w-3xl" : "max-w-lg"}`}>
    <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-line bg-card px-5 py-3"><h2 id={id} className="text-lg">{title}</h2><button aria-label="Fechar" className="btn btn-sm hover:bg-soft" onClick={onClose}><X className="size-5" /></button></div>
    <div className="p-5">{children}</div></dialog>;
}
export function Confirm({ title, children, label, onYes, onClose, bad }: { title: string; children: ReactNode; label: string; onYes: () => Promise<unknown>; onClose: () => void; bad?: boolean }) {
  const a = useAction();
  return <Modal title={title} onClose={onClose}><div className="space-y-5"><div className="max-w-prose">{children}</div><div className="flex justify-end gap-2"><button className="btn btn-sec" onClick={onClose}>Voltar</button><button className={`btn ${bad ? "btn-bad" : "btn-pri"}`} disabled={a.busy} onClick={async () => { if (await a.run(onYes)) onClose(); }}>{label}</button></div></div></Modal>;
}

// ── Campos ──────────────────────────────────────────────────────────────────
export function Money({ value, onChange, id, allowNull }: { value: number | null; onChange: (v: number | null) => void; id?: string; allowNull?: boolean }) {
  return <input id={id} className="input num" inputMode="numeric" value={value == null ? "" : brl(value)} placeholder="R$ 0,00" onChange={(e) => { const d = e.target.value.replace(/\D/g, "").slice(0, 10); onChange(d ? Number(d) : allowNull ? null : 0); }} />;
}
export function Num({ value, onChange, id, className = "", ...p }: { value: number | null; onChange: (v: number | null) => void; id?: string; className?: string; "aria-label"?: string }) {
  const [t, set] = useState(value == null ? "" : String(value).replace(".", ","));
  const parse = (s: string) => { const v = Number(s.replace(/\./g, "").replace(",", ".")); return s.trim() === "" || Number.isNaN(v) ? null : v; };
  useEffect(() => { if (parse(t) !== value) set(value == null ? "" : String(value).replace(".", ",")); }, [value]); // eslint-disable-line
  return <input id={id} className={`input num ${className}`} inputMode="decimal" value={t} {...p} onChange={(e) => { const s = e.target.value.replace(/[^\d.,]/g, ""); set(s); onChange(parse(s)); }} />;
}
export type Opt = { id: string; name: string; note?: string; raw?: any };
/** Busca com lista: clientes, produtos e outros cadastros. */
export function Picker({ id, path, value, onPick, map, placeholder = "Digite para buscar", onCreate }: { id?: string; path: string; value: Opt | null; onPick: (o: Opt | null) => void; map: (r: any) => Opt; placeholder?: string; onCreate?: (text: string) => Promise<Opt | null> }) {
  const [text, set] = useState(""), [open, setOpen] = useState(false), [hi, setHi] = useState(0), list = useId();
  const s = useDebounced(text);
  // Só mostra resultados do texto atual: uma lista antiga na tela faria escolher a pessoa errada.
  const res = useSWR<any, ApiErr>(open ? `${path}${path.includes("?") ? "&" : "?"}search=${encodeURIComponent(s)}` : null, (p: string) => api(p), { shouldRetryOnError: false });
  const data = s === text ? res.data : undefined;
  const rows: Opt[] = ((data?.rows ?? data ?? []) as any[]).slice(0, 8).map(map);
  const pick = (o: Opt) => { onPick(o); setOpen(false); set(""); };
  if (value) return <div className="input flex items-center justify-between gap-2"><span className="truncate">{value.name}</span><button id={id} type="button" className="text-sm text-pri underline underline-offset-4" onClick={() => onPick(null)}>Trocar</button></div>;
  return <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false); }}>
    <input id={id} role="combobox" aria-expanded={open} aria-controls={list} aria-autocomplete="list" autoComplete="off" className="input" placeholder={placeholder} value={text} onFocus={() => setOpen(true)} onChange={(e) => { set(e.target.value); setOpen(true); setHi(0); }}
      onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, rows.length - 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); } if (e.key === "Enter") { e.preventDefault(); if (rows[hi]) pick(rows[hi]); } if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); } }} />
    {open && <div id={list} role="listbox" className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-line bg-card shadow-lg">
      {rows.map((o, i) => <button type="button" role="option" aria-selected={i === hi} key={o.id} onClick={() => pick(o)} className={`flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-soft ${i === hi ? "bg-soft" : ""}`}><span className="truncate">{o.name}</span><span className="num shrink-0 text-sm text-mute">{o.note}</span></button>)}
      {!data && <p className="px-3 py-3 text-mute">{res.error?.message ?? "Buscando…"}</p>}
      {data && !rows.length && <p className="px-3 py-3 text-mute">Nada encontrado.</p>}
      {onCreate && text.trim().length > 1 && <button type="button" className="min-h-11 w-full border-t border-line px-3 text-left font-medium text-pri hover:bg-soft" onClick={async () => { const o = await onCreate(text.trim()); if (o) pick(o); }}>Cadastrar “{text.trim()}”</button>}
    </div>}</div>;
}
export const customerOpt = (r: any): Opt => ({ id: r.id, name: r.name, note: r.whatsapp || r.phone, raw: r });
export function CustomerPicker({ id, value, onPick }: { id?: string; value: Opt | null; onPick: (o: Opt | null) => void }) {
  return <Picker id={id} path="app/clientes" value={value} onPick={onPick} map={customerOpt} placeholder="Nome ou telefone" onCreate={async (t) => {
    const digits = t.replace(/\D/g, "");
    if (digits.length > 7) { toast.err("Digite o nome para cadastrar. O telefone você completa depois, em Clientes."); return null; }
    try { return customerOpt(await api("app/clientes", "POST", { name: t })); } catch (e) { toast.err(e); return null; }
  }} />;
}

export type Field = {
  k: string; label: string; hint?: string; half?: boolean; options?: [string, string][]; show?: (v: any) => boolean; placeholder?: string; allowNull?: boolean;
  type?: "text" | "money" | "number" | "date" | "time" | "select" | "area" | "check" | "email" | "password" | "tel" | "customer" | "supplier" | "checks" | "custom";
  render?: (v: any, set: (patch: any) => void) => ReactNode;
};
export function Form({ fields, initial, submit, label = "Salvar", onDone, extra }: { fields: Field[]; initial: any; submit: (v: any) => Promise<unknown>; label?: string; onDone?: () => void; extra?: ReactNode }) {
  const [v, setV] = useState<any>(initial), [err, setErr] = useState<{ k: string; m: string } | null>(null), a = useAction(), uid = useId();
  const set = (patch: any) => { setV((o: any) => ({ ...o, ...patch })); setErr(null); };
  const send = async () => {
    setErr(null);
    await a.run(async () => { try { await submit(v); } catch (e: any) { if (e instanceof ApiErr && fields.some((x) => x.k === e.code)) setErr({ k: e.code, m: e.message }); throw e; } onDone?.(); });
  };
  return <form className="grid grid-cols-2 gap-x-4 gap-y-4" noValidate onSubmit={(e) => { e.preventDefault(); send(); }}>
    {fields.filter((x) => !x.show || x.show(v)).map((x) => {
      const id = `${uid}-${x.k}`, val = v[x.k], bad = err?.k === x.k;
      if (x.type === "custom") return <div key={x.k} className="col-span-2">{x.render!(v, set)}</div>;
      if (x.type === "check") return <label key={x.k} className={`flex min-h-11 items-start gap-3 ${x.half ? "col-span-2 sm:col-span-1" : "col-span-2"}`}><input type="checkbox" className="mt-1 size-5 shrink-0 accent-(--pri)" checked={!!val} onChange={(e) => set({ [x.k]: e.target.checked })} /><span>{x.label}{x.hint && <span className="block text-sm text-mute">{x.hint}</span>}</span></label>;
      if (x.type === "checks") return <fieldset key={x.k} className="col-span-2 space-y-1"><legend className="mb-1 font-medium">{x.label}</legend>{x.options!.map(([k, l]) => <label key={k} className="flex min-h-9 items-center gap-3"><input type="checkbox" className="size-5 accent-(--pri)" checked={(val ?? []).includes(k)} onChange={(e) => set({ [x.k]: e.target.checked ? [...(val ?? []), k] : val.filter((y: string) => y !== k) })} />{l}</label>)}</fieldset>;
      const common = { id, "aria-invalid": bad || undefined, "aria-describedby": bad || x.hint ? id + "d" : undefined, className: `input ${bad ? "border-bad!" : ""}`, placeholder: x.placeholder };
      return <div key={x.k} className={x.half ? "col-span-2 sm:col-span-1" : "col-span-2"}>
        <label htmlFor={id} className="mb-1 block font-medium">{x.label}</label>
        {x.type === "money" ? <Money id={id} value={val} allowNull={x.allowNull} onChange={(y) => set({ [x.k]: y })} />
          : x.type === "number" ? <Num id={id} value={val} onChange={(y) => set({ [x.k]: y })} />
          : x.type === "select" ? <select {...common} value={val ?? ""} onChange={(e) => set({ [x.k]: e.target.value })}>{x.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          : x.type === "area" ? <textarea {...common} rows={3} value={val ?? ""} onChange={(e) => set({ [x.k]: e.target.value })} />
          : x.type === "customer" ? <CustomerPicker id={id} value={v[x.k + "_o"] ?? null} onPick={(o) => set({ [x.k]: o?.id ?? null, [x.k + "_o"]: o })} />
          : x.type === "supplier" ? <Picker id={id} path="app/fornecedores?active=1" value={v[x.k + "_o"] ?? null} map={(r) => ({ id: r.id, name: r.name })} onPick={(o) => set({ [x.k]: o?.id ?? null, [x.k + "_o"]: o })} />
          : <input {...common} type={x.type ?? "text"} autoComplete={x.type === "password" ? "new-password" : "off"} value={(x.type === "date" ? String(val ?? "").slice(0, 10) : val) ?? ""} onChange={(e) => set({ [x.k]: e.target.value })} />}
        {bad ? <p id={id + "d"} className="mt-1 text-sm text-bad">{err!.m}</p> : x.hint && <p id={id + "d"} className="mt-1 text-sm text-mute">{x.hint}</p>}
      </div>;
    })}
    {extra && <div className="col-span-2">{extra}</div>}
    <div className="col-span-2 flex justify-end"><button className="btn btn-pri max-sm:w-full" disabled={a.busy}>{a.busy ? "Aguarde…" : label}</button></div>
  </form>;
}

/** Cadastro completo (lista, criar, editar, excluir) a partir de uma definição. */
export function Crud({ base = "app", res, one, cols, fields, blank, search, empty, extraActions, onRow, toForm = (r) => r, wide }: { base?: string; res: string; one: string; cols: Col<any>[]; fields: Field[]; blank: any; search?: boolean; empty: string; extraActions?: (r: any) => ReactNode; onRow?: (r: any) => void; toForm?: (r: any) => any; wide?: boolean }) {
  const [edit, setEdit] = useState<any>(null), [del, setDel] = useState<any>(null), [text, set] = useState("");
  const q = useApi<any>(`${base}/${res}${qs({ search: useDebounced(text) })}`);
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2">{search && <SearchBox value={text} onChange={set} />}<button className="btn btn-pri ml-auto" onClick={() => setEdit(blank)}>Cadastrar {one}</button></div>
    <Load q={q}>{(d) => <Table rows={d.rows ?? d} cols={cols} empty={text ? "Nada encontrado para essa busca." : empty} onRow={onRow ?? ((r) => setEdit(toForm(r)))} actions={(r) => <>{extraActions?.(r)}<button className="btn btn-sec btn-sm" onClick={() => setEdit(toForm(r))}>Editar</button><button className="btn btn-bad btn-sm" onClick={() => setDel(r)}>Excluir</button></>} />}</Load>
    {edit && <Modal wide={wide} title={edit.id ? `Editar ${one}` : `Cadastrar ${one}`} onClose={() => setEdit(null)}><Form fields={fields} initial={edit} submit={(v) => api(`${base}/${res}${edit.id ? "/" + edit.id : ""}`, edit.id ? "PUT" : "POST", v)} onDone={() => { setEdit(null); toast.ok(edit.id ? "Alterações salvas." : "Cadastrado com sucesso."); }} /></Modal>}
    {del && <Confirm title={`Excluir ${del.name ?? del.code}?`} label="Excluir" bad onClose={() => setDel(null)} onYes={async () => { const r = await api(`${base}/${res}/${del.id}`, "DELETE"); toast.ok(r?.result === "inativado" ? "Como já tem histórico, o registro foi desativado em vez de excluído." : "Excluído."); }}>Se já houver movimentações ligadas a este registro, ele será apenas desativado para manter o histórico.</Confirm>}
  </div>;
}

export function PeriodPicker({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  return <div className="flex items-center gap-2"><label className="flex items-center gap-2"><span className="text-sm text-mute">De</span><input type="date" className="input" value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, to)} /></label><label className="flex items-center gap-2"><span className="text-sm text-mute">até</span><input type="date" className="input" value={to} min={from} onChange={(e) => e.target.value && onChange(from, e.target.value)} /></label></div>;
}

// ── Gráficos ────────────────────────────────────────────────────────────────
/** Colunas por dia ou mês, com uma ou duas séries e valor ao passar o mouse ou focar. */
export function Bars({ data, series, label }: { data: any[]; series: { k: string; name: string; color: string }[]; label: (d: any) => string }) {
  const [hi, setHi] = useState<number | null>(null);
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => d[s.k])));
  const step = 10 ** Math.floor(Math.log10(max)), top = Math.ceil(max / (step / 2)) * (step / 2);
  if (!data.some((d) => series.some((s) => d[s.k] > 0))) return <p className="py-10 text-mute">Ainda não há movimento neste período.</p>;
  const cur = hi == null ? null : data[hi], every = Math.ceil(data.length / 6);
  return <figure>
    <figcaption className="num mb-2 flex min-h-6 flex-wrap gap-x-4 text-sm">{cur ? <><strong>{label(cur)}</strong>{series.map((s) => <span key={s.k}><i aria-hidden className="mr-1.5 inline-block size-2.5 rounded-sm" style={{ background: s.color }} />{s.name}: {brl(cur[s.k])}</span>)}</> : series.length > 1 ? series.map((s) => <span key={s.k} className="text-mute"><i aria-hidden className="mr-1.5 inline-block size-2.5 rounded-sm" style={{ background: s.color }} />{s.name}</span>) : <span className="text-mute">Toque numa coluna para ver o valor.</span>}</figcaption>
    <div className="relative h-48 pl-16">
      {[0, 0.5, 1].map((g) => <div key={g} aria-hidden className="absolute inset-x-0 border-t border-line" style={{ bottom: `${g * 100}%` }}><span className="num absolute -top-2.5 bg-card pr-2 text-xs text-mute">{((top * g) / 100).toLocaleString("pt-BR", { notation: "compact", maximumFractionDigits: 1 })}</span></div>)}
      <div className="relative flex h-full items-end">{data.map((d, i) => <button type="button" key={i} aria-label={`${label(d)}: ${series.map((s) => `${s.name} ${brl(d[s.k])}`).join(", ")}`} onMouseEnter={() => setHi(i)} onMouseLeave={() => setHi(null)} onFocus={() => setHi(i)} onBlur={() => setHi(null)} className={`flex h-full min-w-0 flex-1 items-end justify-center gap-0.5 ${hi === i ? "bg-soft" : ""}`}>{series.map((s) => <span key={s.k} className="block w-full max-w-5 rounded-t-[4px]" style={{ height: `${(d[s.k] / top) * 100}%`, background: s.color, marginInline: 1 }} />)}</button>)}</div>
    </div>
    <div aria-hidden className="num mt-1 flex pl-16 text-xs text-mute">{data.map((d, i) => <span key={i} className="min-w-0 flex-1 text-center whitespace-nowrap">{i % every === 0 ? <span className="inline-block -translate-x-0">{label(d)}</span> : ""}</span>)}</div>
  </figure>;
}
/** Classificação com barra proporcional. */
export function Rank({ rows, empty, value = (r) => brl(r.total) }: { rows: { name: string; total: number; qty?: number }[]; empty: string; value?: (r: any) => string }) {
  if (!rows.length) return <p className="py-4 text-mute">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.total), 1);
  return <ol className="space-y-3">{rows.map((r) => <li key={r.name}><div className="flex justify-between gap-3"><span className="truncate">{r.name}</span><span className="num shrink-0 font-medium">{value(r)}</span></div><div className="mt-1 h-1.5 rounded-full bg-soft"><div className="h-full rounded-full bg-pri" style={{ width: `${Math.max(1, (r.total / max) * 100)}%` }} /></div></li>)}</ol>;
}
export function fmtCell(v: any, t: string) {
  if (v == null || v === "") return "";
  return t === "money" ? brl(v) : t === "number" ? n(v) : t === "pct" ? n(v, 1) + "%" : t === "date" ? dmy(v) : String(v);
}
