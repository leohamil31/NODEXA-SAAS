"use client";
import { useState } from "react";
import { FileSpreadsheet, FileText } from "lucide-react";
import { Empty, Load, Page, PeriodPicker, fmtCell, useApi, useMe } from "../ui";
import { Locked } from "./equipe";
import { addDays, today } from "@/lib/format";

export default function Relatorios() {
  const me = useMe(), list = useApi<any[]>("app/relatorios"), [id, setId] = useState("resultado"), [p, set] = useState([addDays(today(), -29), today()]);
  const cur = list.data?.find((r) => r.id === id), url = `app/relatorios/${id}`, qp = `?from=${p[0]}&to=${p[1]}`, q = useApi<any>(cur && !cur.locked ? url + qp : null);
  if (!me.has("RELATORIOS")) return <Page title="Relatórios"><Locked /></Page>;
  return <Page title="Relatórios" actions={cur && !cur.locked && <><a className="btn btn-sec" href={`/api/${url}/xlsx${qp}`}><FileSpreadsheet className="size-5" />Excel</a><a className="btn btn-sec" href={`/api/${url}/pdf${qp}`}><FileText className="size-5" />PDF</a></>}>
    <div className="flex flex-wrap gap-2"><select aria-label="Relatório" className="input w-auto! min-w-64" value={id} onChange={(e) => setId(e.target.value)}>{list.data?.map((r) => <option key={r.id} value={r.id}>{r.label}{r.locked ? " (outro plano)" : ""}</option>)}</select>{cur?.period && <PeriodPicker from={p[0]} to={p[1]} onChange={(a, b) => set([a, b])} />}</div>
    {cur?.locked ? <Locked /> : <Load q={q}>{(r) => <div className="space-y-2">{r.note && <p className="max-w-prose text-mute">{r.note}</p>}<div className="panel overflow-x-auto">{!r.rows.length ? <Empty>Nenhum registro neste período.</Empty> : <table className="w-full"><caption className="sr-only">{r.title}</caption><thead><tr className="border-b border-line text-left text-sm text-mute">{r.columns.map((c: any) => <th key={c.key} className={`px-4 py-3 font-medium whitespace-nowrap ${["money", "number", "pct"].includes(c.type) ? "text-right" : ""}`}>{c.label}</th>)}</tr></thead>
      <tbody>{r.rows.map((x: any, i: number) => <tr key={i} className={`border-b border-line last:border-0 ${id === "resultado" && /^Lucro/.test(x.item) ? "font-semibold" : ""}`}>{r.columns.map((c: any) => <td key={c.key} className={`px-4 py-2.5 ${["money", "number", "pct"].includes(c.type) ? "text-right whitespace-nowrap" : ""} ${x[c.key] < 0 && c.type === "money" && id !== "resultado" ? "text-bad" : ""}`}>{fmtCell(x[c.key], c.type)}</td>)}</tr>)}</tbody>
      {r.columns.some((c: any) => c.sum) && <tfoot><tr className="border-t border-line font-semibold">{r.columns.map((c: any, i: number) => <td key={c.key} className={`px-4 py-3 ${i ? "text-right whitespace-nowrap" : ""}`}>{i === 0 ? "Total" : c.sum ? fmtCell(r.rows.reduce((a: number, x: any) => a + (Number(x[c.key]) || 0), 0), c.type) : ""}</td>)}</tr></tfoot>}</table>}</div></div>}</Load>}
  </Page>;
}
