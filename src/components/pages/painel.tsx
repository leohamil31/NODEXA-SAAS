"use client";
import Link from "next/link";
import { Bars, Empty, Load, Page, Rank, Section, Strip, useApi, useMe } from "../ui";
import { brl, dmy, dt, hm, n } from "@/lib/format";

export default function Painel() {
  const q = useApi<any>("app/painel"), me = useMe(), barber = me.sys === "barbearia";
  const word = barber ? "atendimentos" : "vendas";
  return <Page title={`Olá, ${me.name.split(" ")[0]}`} actions={<Link className="btn btn-pri" href={me.href(barber ? "agenda" : "vender")}>{barber ? "Abrir agenda" : "Nova venda"}</Link>}>
    <Load q={q}>{(d) => <>
      {!d.limited && <>
        <Strip items={[
          { label: "Faturamento de hoje", value: brl(d.day.revenue), note: `${d.day.sales} ${word}` },
          { label: "Nesta semana", value: brl(d.week.revenue), note: `${d.week.sales} ${word}` },
          { label: "Neste mês", value: brl(d.month.revenue), note: `${d.month.sales} ${word}` },
          { label: "Despesas do mês", value: brl(d.month.expenses) },
          { label: "Lucro estimado do mês", value: brl(d.month.profit), tone: d.month.profit < 0 ? "bad" : "good" },
        ]} />
        <div className="grid gap-4 lg:grid-cols-3">
          <Section title="Faturamento nos últimos 30 dias" className="lg:col-span-2"><Bars data={d.days} series={[{ k: "revenue", name: "Faturamento", color: "var(--pri)" }]} label={(x) => dmy(x.day).slice(0, 5)} /></Section>
          <Section title="Contas em aberto" aside={me.has("FINANCEIRO") && <Link className="text-sm text-pri underline underline-offset-4" href={me.href("financeiro")}>Ver financeiro</Link>}>
            <dl className="num space-y-3">
              {[["A receber", d.pending.receivable, d.pending.receivableLate], ["A pagar", d.pending.payable, d.pending.payableLate]].map(([l, v, late]) => <div key={l}><dt className="text-mute">{l}</dt><dd className="text-xl font-semibold">{brl(v)}</dd>{late > 0 && <dd className="text-sm text-bad">{brl(late)} em atraso</dd>}</div>)}
              <div className="border-t border-line pt-3"><dt className="text-mute">Clientes</dt><dd><strong className="text-xl">{n(d.customers)}</strong> cadastrados, {n(d.activeCustomers)} compraram em 30 dias</dd></div>
            </dl>
          </Section>
        </div>
      </>}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {barber && <Section title="Próximos agendamentos">{d.upcoming.length ? <ul className="divide-y divide-line">{d.upcoming.map((a: any) => <li key={a.id} className="flex gap-3 py-2.5"><span className="num w-14 shrink-0 font-semibold">{hm(a.startsAt)}<span className="block text-xs font-normal text-mute">{dt(a.startsAt, { day: "2-digit", month: "2-digit" })}</span></span><span className="min-w-0"><span className="block truncate font-medium">{a.customer.name}</span><span className="block truncate text-sm text-mute">{a.service.name} com {a.professional.name}</span></span></li>)}</ul> : <p className="py-4 text-mute">Nenhum horário marcado para hoje ou amanhã.</p>}</Section>}
        {!d.limited && barber && <Section title="Serviços mais vendidos"><Rank rows={d.services} empty="Conclua o primeiro atendimento para ver a classificação." /></Section>}
        {!d.limited && barber && <Section title="Barbeiros no mês"><Rank rows={d.professionals} empty="Sem atendimentos concluídos neste mês." /></Section>}
        {!d.limited && !barber && <Section title="Produtos mais vendidos"><Rank rows={d.products} empty="Registre a primeira venda para ver a classificação." /></Section>}
        {me.has("ESTOQUE") && <Section title="Repor em breve" aside={<Link className="text-sm text-pri underline underline-offset-4" href={me.href("estoque")}>Ver estoque</Link>}>{d.low.length ? <ul className="divide-y divide-line">{d.low.map((p: any) => <li key={p.id} className="flex justify-between gap-3 py-2.5"><span className="min-w-0"><span className="block truncate font-medium">{p.name}</span><span className="text-sm text-mute">{p.days != null ? `dura cerca de ${p.days} ${p.days === 1 ? "dia" : "dias"}` : "abaixo do mínimo"}</span></span><span className={`num shrink-0 ${p.qty <= 0 ? "text-bad" : "text-warn"}`}>{n(p.qty)} {p.unit}</span></li>)}</ul> : <Empty>Nenhum produto precisa de reposição.</Empty>}</Section>}
      </div>
    </>}</Load>
  </Page>;
}
