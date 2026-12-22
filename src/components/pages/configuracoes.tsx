"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Badge, Crud, Form, Load, Page, Pager, Section, Table, Tabs, api, toast, useApi, useMe, type Field } from "../ui";
import { ROLE_LABEL } from "@/lib/features";
import { ago, dt } from "@/lib/format";

const TZ: [string, string][] = [["America/Sao_Paulo", "Brasília"], ["America/Bahia", "Bahia"], ["America/Recife", "Recife"], ["America/Fortaleza", "Fortaleza"], ["America/Belem", "Belém"], ["America/Manaus", "Manaus"], ["America/Cuiaba", "Cuiabá"], ["America/Rio_Branco", "Rio Branco"], ["America/Noronha", "Fernando de Noronha"]];
export function Password() {
  const [k, set] = useState(0);
  return <Section title="Trocar minha senha" className="max-w-lg"><Form key={k} fields={[{ k: "current", label: "Senha atual", type: "password" }, { k: "password", label: "Nova senha", type: "password", hint: "Pelo menos 8 caracteres. Os outros aparelhos conectados serão desconectados." }]} initial={{ current: "", password: "" }} label="Trocar senha" submit={(v) => api("auth/senha", "POST", v)} onDone={() => { set(k + 1); toast.ok("Senha trocada."); }} /></Section>;
}
export function Activities({ path, tenant }: { path: string; tenant?: boolean }) {
  const [page, setPage] = useState(1), q = useApi<any>(`${path}?page=${page}`);
  return <Load q={q}>{(d) => <><Table rows={d.rows} empty="Nenhuma atividade registrada." cols={[{ h: "Ação", cell: (r: any) => r.action }, { h: "Detalhe", cell: (r: any) => r.detail || "–" }, ...(tenant ? [{ h: "Empresa", cell: (r: any) => r.tenantName || "Plataforma" }] : []), { h: "Usuário", cell: (r: any) => r.userName }, { h: "Data", cell: (r: any) => dt(r.createdAt) }]} /><Pager page={page} more={d.more} onChange={setPage} /></>}</Load>;
}
export default function Configuracoes() {
  const me = useMe(), owner = me.role === "DONO", [tab, setTab] = useState<"empresa" | "usuarios" | "atividades" | "senha">(owner ? "empresa" : "senha");
  return <Page title="Configurações" actions={owner && <Link className="btn btn-sec" href={me.href("assinatura")}>Assinatura e plano</Link>}>
    {owner && <Tabs value={tab} onChange={setTab} items={[["empresa", "Empresa"], ["usuarios", "Usuários"], ["atividades", "Atividades"], ["senha", "Minha senha"]]} />}
    {tab === "empresa" && <Empresa />}
    {tab === "usuarios" && <Crud res="usuarios" one="usuário" empty="Nenhum usuário." blank={{ name: "", email: "", role: "FUNCIONARIO", password: "", active: true }} toForm={(r) => ({ ...r, password: "" })}
      cols={[{ h: "Nome", cell: (r) => r.name }, { h: "E-mail", cell: (r) => r.email }, { h: "Acesso", cell: (r) => ROLE_LABEL[r.role as keyof typeof ROLE_LABEL] }, { h: "Último acesso", cell: (r) => ago(r.lastLoginAt) }, { h: "Situação", cell: (r) => <Badge tone={r.active ? "good" : "mute"}>{r.active ? "Ativo" : "Inativo"}</Badge> }]}
      fields={[{ k: "name", label: "Nome" }, { k: "email", label: "E-mail", type: "email" }, { k: "role", label: "Acesso", type: "select", options: [["FUNCIONARIO", "Funcionário: atende, vende e consulta"], ["GERENTE", "Gerente: tudo, menos usuários e assinatura"], ["DONO", "Proprietário: acesso total"]] }, { k: "password", label: "Senha", type: "password", hint: "Ao editar, deixe em branco para manter a atual." }, { k: "active", label: "Pode entrar no sistema", type: "check" }]} />}
    {tab === "atividades" && <Activities path="app/atividades" />}
    {tab === "senha" && <Password />}
  </Page>;
}
function Empresa() {
  const q = useApi<any>("app/empresa"), me = useMe(), router = useRouter(), dist = me.sys === "distribuidora";
  const fields = (t: any): Field[] => [
    { k: "name", label: "Nome da empresa" }, { k: "document", label: "CNPJ ou CPF", half: true }, { k: "phone", label: "Telefone", type: "tel", half: true }, { k: "email", label: "E-mail", type: "email", half: true }, { k: "timezone", label: "Fuso horário", type: "select", options: TZ, half: true }, { k: "address", label: "Endereço" },
    { k: "h1", label: "", type: "custom", render: () => <h3 className="border-t border-line pt-4">Avisos e mensagens</h3> },
    { k: "inactiveDays", label: "Cliente inativo após (dias)", type: "number", half: true }, { k: "expiryDays", label: "Avisar validade com (dias)", type: "number", half: true }, { k: "msgMinDays", label: "Intervalo mínimo entre mensagens para o mesmo cliente (dias)", type: "number", hint: "Evita mensagens em excesso, somando todas as campanhas." },
    ...(me.has("MARKETING") ? [
      { k: "h2", label: "", type: "custom" as const, render: () => <h3 className="border-t border-line pt-4">Cartão fidelidade</h3> },
      { k: "loyaltyOn", label: "Usar cartão fidelidade", type: "check" as const, hint: `Cada ${dist ? "compra" : "atendimento"} soma 1 ponto para o cliente.` }, { k: "loyaltyGoal", label: "Pontos para ganhar", type: "number" as const, half: true, show: (v: any) => v.loyaltyOn }, { k: "loyaltyPct", label: "Desconto no item de maior valor (%)", type: "number" as const, half: true, show: (v: any) => v.loyaltyOn },
      { k: "h3", label: "", type: "custom" as const, render: () => <div className="border-t border-line pt-4"><h3>WhatsApp Business (opcional)</h3><p className="mt-1 text-sm text-mute">Com a conta oficial da Meta conectada, as campanhas saem sozinhas. Sem ela, as mensagens ficam prontas numa fila para você enviar.</p></div> },
      { k: "waPhoneId", label: "ID do número de telefone", half: true }, { k: "waToken", label: "Token de acesso permanente", type: "password" as const, half: true, hint: t.waTokenSet ? "Já há um token salvo. Preencha só para trocar." : "Guardado com criptografia." },
    ] : []),
  ];
  return <Load q={q}>{(t) => <div className="grid items-start gap-4 lg:grid-cols-[2fr_1fr]"><Section title="Dados da empresa"><Form fields={fields(t)} initial={{ ...t, waToken: "" }} submit={(v) => api("app/empresa", "PUT", v)} onDone={() => { toast.ok("Configurações salvas."); router.refresh(); }} /></Section>
    <Section title="Seus dados"><p className="mb-4 text-mute">Baixe uma cópia completa dos dados da empresa quando quiser.</p><a className="btn btn-sec" href="/api/app/exportar-dados">Baixar cópia dos dados</a></Section></div>}</Load>;
}
