"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Form, Loading, Toaster, api, toast, useApi, type Field } from "./ui";
import { PlanLimits } from "./pages/assinatura";
import { brl } from "@/lib/format";

export function AuthBox({ title, children, foot, app }: { title: string; children: ReactNode; foot?: ReactNode; app: string }) {
  return <div className="min-h-dvh bg-bg"><Toaster /><div className="mx-auto w-full max-w-md px-4 py-10"><Link href="/" className="text-lg font-bold" style={{ fontVariationSettings: '"wdth" 118' }}>{app}</Link><main className="panel mt-6 p-6"><h1 className="mb-5 text-2xl">{title}</h1>{children}</main>{foot && <div className="mt-4 text-mute">{foot}</div>}</div></div>;
}
const A = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="font-medium text-pri underline underline-offset-4">{children}</Link>;

export function Login({ app }: { app: string }) {
  const fields: Field[] = [{ k: "email", label: "E-mail", type: "email" }, { k: "password", label: "Senha", type: "password" }];
  return <AuthBox app={app} title="Entrar" foot={<p>Ainda não tem conta? <A href="/cadastro">Cadastre sua empresa</A></p>}><Form fields={fields} initial={{ email: "", password: "" }} label="Entrar" submit={(v) => api("auth/entrar", "POST", v)} onDone={() => { location.href = "/inicio"; }} extra={<A href="/recuperar">Esqueci minha senha</A>} /></AuthBox>;
}
export function Forgot({ app }: { app: string }) {
  const [sent, set] = useState<null | { email: boolean }>(null);
  return <AuthBox app={app} title="Recuperar senha" foot={<A href="/entrar">Voltar para entrar</A>}>{sent ? <p>{sent.email ? "Se houver uma conta com esse e-mail, enviamos um link para criar uma nova senha. Ele vale por 1 hora." : "O envio de e-mails ainda não está ativo nesta plataforma. Peça ao suporte um link para criar uma nova senha."}</p> : <Form fields={[{ k: "email", label: "E-mail da conta", type: "email" }]} initial={{ email: "" }} label="Enviar link" submit={async (v) => set(await api("auth/recuperar", "POST", v))} />}</AuthBox>;
}
export function Reset({ app, token }: { app: string; token: string }) {
  return <AuthBox app={app} title="Criar nova senha" foot={<A href="/recuperar">Pedir um novo link</A>}><Form fields={[{ k: "password", label: "Nova senha", type: "password", hint: "Pelo menos 8 caracteres." }]} initial={{ password: "" }} label="Salvar senha" submit={(v) => api("auth/redefinir", "POST", { ...v, token })} onDone={() => { toast.ok("Senha criada. Agora é só entrar."); setTimeout(() => { location.href = "/entrar"; }, 1200); }} /></AuthBox>;
}
export function Unsubscribe({ app, token }: { app: string; token: string }) {
  const [done, set] = useState(false);
  return <AuthBox app={app} title={done ? "Pronto" : "Sair da lista"}>{done ? <p>Você não vai mais receber mensagens promocionais desta empresa.</p> : <><p className="mb-5">Confirme para não receber mais promoções desta empresa.</p><button className="btn btn-pri w-full" onClick={() => api("auth/descadastrar", "POST", { token }).then(() => set(true), toast.err)}>Não quero mais receber</button></>}</AuthBox>;
}
export function Signup({ app, type, plan }: { app: string; type?: string; plan?: string }) {
  const q = useApi<any>("auth/planos");
  if (!q.data) return <AuthBox app={app} title="Cadastre sua empresa">{q.error ? <p>{q.error.message}</p> : <Loading />}</AuthBox>;
  const d = q.data, plans = d.plans as any[];
  const fields: Field[] = [
    { k: "type", label: "", type: "custom", render: (v, set) => <fieldset><legend className="mb-1 font-medium">Sua empresa é uma</legend><div className="grid grid-cols-2 gap-2">{[["BARBEARIA", "Barbearia"], ["DISTRIBUIDORA", "Distribuidora"]].map(([k, l]) => <label key={k} className={`flex min-h-12 cursor-pointer items-center justify-center rounded-md border font-medium has-focus-visible:outline-2 ${v.type === k ? "border-pri bg-pri text-pri-ink" : "border-line"}`}><input type="radio" name="t" className="sr-only" checked={v.type === k} onChange={() => set({ type: k })} />{l}</label>)}</div></fieldset> },
    { k: "company", label: "Nome da empresa" }, { k: "name", label: "Seu nome" }, { k: "email", label: "E-mail", type: "email" }, { k: "phone", label: "Telefone", type: "tel" }, { k: "password", label: "Crie uma senha", type: "password", hint: "Pelo menos 8 caracteres." },
    { k: "planId", label: "Plano", type: "select", options: [["", "Escolha"], ...(plans.map((p) => [p.id, `${p.name}, ${brl(p.priceCents)} por mês`]) as [string, string][])] }, { k: "coupon", label: "Cupom (opcional)" },
    { k: "terms", label: "", type: "custom", render: (v, set) => <label className="flex items-start gap-3"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-(--pri)" checked={v.terms} onChange={(e) => set({ terms: e.target.checked })} /><span>Li e aceito os <A href="/termos">termos de uso</A> e a <A href="/privacidade">política de privacidade</A></span></label> },
  ];
  return <AuthBox app={app} title={d.trialDays ? `Teste por ${d.trialDays} dias, sem cartão` : "Cadastre sua empresa"} foot={<p>Já tem conta? <A href="/entrar">Entrar</A></p>}>{plans.length ? <Form fields={fields} initial={{ type: type ?? "", company: "", name: "", email: "", phone: "", password: "", planId: plan ?? "", coupon: "", terms: false }} label="Criar conta" submit={(v) => api("auth/cadastro", "POST", v)} onDone={() => { location.href = "/inicio"; }} /> : <p>As contratações ainda não estão abertas.</p>}</AuthBox>;
}
export function Plans() {
  const q = useApi<any>("auth/planos");
  if (!q.data) return <p className="text-mute">{q.error?.message ?? "Carregando planos…"}</p>;
  if (!q.data.plans.length) return <p className="text-mute">Os planos serão publicados em breve.</p>;
  return <div className="grid gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-3">{q.data.plans.map((p: any) => <div key={p.id} className="flex flex-col bg-card p-6"><h3 className="text-xl">{p.name}</h3><p className="num mt-2 text-3xl font-semibold">{brl(p.priceCents)}<span className="text-base font-normal text-mute"> por mês</span></p><p className="mt-2 mb-4 text-mute">{p.description}</p><PlanLimits p={p} /><div className="mt-auto pt-6"><Link href={`/cadastro?plano=${p.id}`} className="btn btn-pri w-full">Escolher {p.name}</Link></div></div>)}</div>;
}
export function LogoutButton() { return <button className="btn btn-sec" onClick={() => api("auth/sair", "POST").then(() => { location.href = "/entrar"; }, toast.err)}>Sair</button>; }
