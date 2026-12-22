"use client";
import useSWR from "swr";
import { useRef, useState } from "react";
import { Badge, Confirm, Load, Page, Section, Table, api, toast, useAction, useMe, type ApiErr, type Tone } from "../ui";
import { FEATURES, SUB_STATUS } from "@/lib/features";
import { brl, dt, n } from "@/lib/format";

export const SUB_TONE: Record<string, Tone> = { TESTE: "pri", ATIVA: "good", INADIMPLENTE: "bad", CANCELADA: "mute" };
const DATE: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" };
const PAY: Record<string, [string, Tone]> = { PAGO: ["Pago", "good"], PENDENTE: ["Pendente", "warn"], FALHOU: ["Recusado", "bad"], ESTORNADO: ["Estornado", "mute"] };
export const PayBadge = ({ s }: { s: string }) => <Badge tone={PAY[s][1]}>{PAY[s][0]}</Badge>;
export function PlanLimits({ p }: { p: any }) {
  const l = (v: number, one: string, many: string) => (v ? `Até ${n(v)} ${v === 1 ? one : many}` : `${many[0].toUpperCase()}${many.slice(1)} sem limite`);
  return <ul className="space-y-1.5 text-[15px]"><li>{l(p.maxUsers, "usuário", "usuários")}</li><li>{l(p.maxCustomers, "cliente", "clientes")}</li><li>{l(p.maxProducts, "produto", "produtos")}</li>{p.features.map((f: string) => <li key={f}>{FEATURES[f as keyof typeof FEATURES]}</li>)}</ul>;
}
export default function Assinatura() {
  const was = useRef<boolean | null>(null);
  const q = useSWR<any, ApiErr>("app/assinatura", (p: string) => api(p), { refreshInterval: (d: any) => (d?.recurring && !d.access.ok ? 20_000 : 0), onSuccess: (d: any) => { if (was.current === false && d.access.ok) location.reload(); was.current = d.access.ok; } }), me = useMe(), a = useAction(), [pick, setPick] = useState<any>(null), [coupon, setCoupon] = useState(""), [cancel, setCancel] = useState(false);
  if (me.role !== "DONO") return <Page title="Assinatura"><div className="panel p-6">Só o proprietário da conta pode ver a assinatura. Peça a ele para regularizar o acesso.</div></Page>;
  return <Page title="Assinatura"><Load q={q}>{(d) => <>
    {d.recurring && !d.access.ok && <p role="status" className="rounded-md bg-soft p-4">Assinatura autorizada. Estamos esperando o Mercado Pago aprovar a primeira cobrança. O acesso é liberado sozinho e esta página se atualiza.</p>}
    <Section title={`Plano ${d.plan.name}`} aside={<Badge tone={SUB_TONE[d.access.status]}>{SUB_STATUS[d.access.status as keyof typeof SUB_STATUS]}</Badge>}>
      <p className="num text-2xl font-semibold">{brl(d.nextCents)} <span className="text-base font-normal text-mute">por mês{d.coupon && `, com o cupom ${d.coupon}`}</span></p>
      <p className="mt-1">{new Date(d.access.until) > new Date() ? "Acesso garantido até" : "Acesso venceu em"} {dt(d.access.until, DATE)}. {d.recurring && !d.cancelAtPeriodEnd && "A renovação é automática."}</p>
      <div className="mt-4 flex flex-wrap gap-2">{d.gateway && !d.recurring && <button className="btn btn-pri" disabled={a.busy} onClick={() => a.run(async () => { location.href = (await api("app/assinatura/pagar", "POST")).url; })}>Assinar com o Mercado Pago</button>}{!d.cancelAtPeriodEnd && d.access.ok && <button className="btn btn-bad" onClick={() => setCancel(true)}>Cancelar assinatura</button>}</div>
      {!d.gateway && <div className="mt-4 max-w-prose rounded-md bg-soft p-4 whitespace-pre-wrap">{d.instructions || "Para pagar a mensalidade, fale com o suporte da plataforma."}</div>}
      {d.support && <p className="mt-3 text-sm text-mute">Suporte: {d.support}</p>}
    </Section>
    <h2 className="text-base">Planos</h2><div className="grid gap-4 md:grid-cols-3">{d.plans.map((p: any) => <div key={p.id} className={`panel flex flex-col p-4 ${p.id === d.plan.id ? "border-pri" : ""}`}><h3 className="text-lg">{p.name}</h3><p className="num mt-1 text-xl font-semibold">{brl(p.priceCents)}<span className="text-sm font-normal text-mute"> por mês</span></p><p className="mt-1 mb-3 text-mute">{p.description}</p><PlanLimits p={p} /><div className="mt-auto pt-4">{p.id === d.plan.id ? <p className="flex min-h-11 items-center font-medium text-pri">Seu plano atual</p> : <button className="btn btn-sec w-full" onClick={() => setPick(p)}>Mudar para {p.name}</button>}</div></div>)}</div>
    <h2 className="text-base">Histórico de pagamentos</h2><Table rows={d.payments} empty="Nenhum pagamento registrado ainda." cols={[{ h: "Data", cell: (r: any) => dt(r.paidAt ?? r.createdAt, DATE) }, { h: "Forma", cell: (r: any) => r.method }, { h: "Acesso até", cell: (r: any) => dt(r.periodEnd, DATE) || "–" }, { h: "Situação", cell: (r: any) => <PayBadge s={r.status} /> }, { h: "Valor", right: true, cell: (r: any) => brl(r.amountCents) }]} />
    {pick && <Confirm title={`Mudar para o plano ${pick.name}?`} label="Mudar de plano" onClose={() => setPick(null)} onYes={async () => { await api("app/assinatura/plano", "POST", { planId: pick.id, coupon }); toast.ok("Plano alterado."); setTimeout(() => location.reload(), 600); }}><p>Os recursos mudam agora e a próxima mensalidade passa a ser {brl(pick.priceCents)}.</p>{!d.coupon && <><label htmlFor="as-c" className="mt-4 mb-1 block font-medium">Cupom (opcional)</label><input id="as-c" className="input uppercase" value={coupon} onChange={(e) => setCoupon(e.target.value)} /></>}</Confirm>}
    {cancel && <Confirm bad title="Cancelar a assinatura?" label="Cancelar assinatura" onClose={() => setCancel(false)} onYes={async () => { await api("app/assinatura/cancelar", "POST"); toast.ok("Assinatura cancelada."); }}>Você continua usando o sistema até {dt(d.access.until, DATE)}. Depois disso o acesso é suspenso, e os dados ficam guardados caso queira voltar.</Confirm>}
  </>}</Load></Page>;
}
