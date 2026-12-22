"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { LayoutDashboard, CalendarDays, Receipt, Users, Scissors, UserRound, Package, Truck, Wallet, Megaphone, BarChart3, Settings, ShoppingCart, Building2, Tags, TicketPercent, Banknote, History, Bell, Moon, Sun, Menu, LogOut, X, type LucideIcon } from "lucide-react";
import { MeCtx, Toaster, api, toast, useApi, type Me } from "./ui";
import { ROLE_LABEL } from "@/lib/features";
import { ago } from "@/lib/format";

type Item = [path: string, label: string, icon: LucideIcon, need?: string];
const shared: Item[] = [["estoque", "Estoque", Package, "ESTOQUE"], ["fornecedores", "Fornecedores", Truck, "adm"], ["financeiro", "Financeiro", Wallet, "adm"], ["marketing", "Marketing", Megaphone, "adm"], ["relatorios", "Relatórios", BarChart3, "adm"], ["configuracoes", "Configurações", Settings]];
const NAV: Record<Me["sys"], Item[]> = {
  barbearia: [["", "Painel", LayoutDashboard], ["agenda", "Agenda", CalendarDays], ["vendas", "Vendas", Receipt], ["clientes", "Clientes", Users], ["servicos", "Serviços", Scissors, "adm"], ["barbeiros", "Barbeiros", UserRound, "adm"], ...shared],
  distribuidora: [["", "Painel", LayoutDashboard], ["vender", "Vender", ShoppingCart], ["vendas", "Vendas", Receipt], ["clientes", "Clientes", Users], ...shared],
  master: [["", "Painel", LayoutDashboard], ["empresas", "Empresas", Building2], ["pagamentos", "Pagamentos", Banknote], ["planos", "Planos", Tags], ["cupons", "Cupons", TicketPercent], ["atividades", "Atividades", History], ["configuracoes", "Configurações", Settings]],
};

function ThemeButton() {
  const [dark, set] = useState(false);
  useEffect(() => set(document.documentElement.dataset.theme === "dark"), []);
  return <button className="btn btn-sm hover:bg-soft" aria-label={dark ? "Usar modo claro" : "Usar modo escuro"} onClick={() => { const t = dark ? "light" : "dark"; document.documentElement.dataset.theme = t; try { localStorage.setItem("tema", t); } catch {} set(!dark); }}>{dark ? <Sun className="size-5" /> : <Moon className="size-5" />}</button>;
}
function Notifications({ base }: { base: string }) {
  const [open, set] = useState(false);
  const { data, mutate } = useApi<{ rows: any[]; unread: number }>("app/notificacoes");
  useEffect(() => { const t = setInterval(() => mutate(), 120_000); return () => clearInterval(t); }, [mutate]);
  return <div className="relative">
    <button className="btn btn-sm relative hover:bg-soft" aria-expanded={open} aria-label={`Notificações: ${data?.unread ?? 0} não lidas`} onClick={() => { if (open && data?.unread) api("app/notificacoes/lidas", "POST").then(() => mutate()).catch(toast.err); set(!open); }}><Bell className="size-5" />{!!data?.unread && <span className="num absolute -top-0.5 right-0 min-w-5 rounded-full bg-[#b3261e] px-1 text-xs leading-5 text-white">{data.unread > 99 ? "99+" : data.unread}</span>}</button>
    {open && <><div className="fixed inset-0 z-30" onClick={() => set(false)} /><div className="panel fixed inset-x-3 top-16 z-40 max-h-[70dvh] overflow-y-auto shadow-lg sm:absolute sm:inset-x-auto sm:top-11 sm:right-0 sm:w-96">
      {!data?.rows.length && <p className="p-4 text-mute">Nenhum aviso por enquanto. Estoque baixo, contas vencendo e agendamentos próximos aparecem aqui.</p>}
      {data?.rows.map((x) => <Link key={x.id} href={`${base}/${x.href}`} onClick={() => set(false)} className="block border-b border-line px-4 py-3 last:border-0 hover:bg-soft"><span className="flex justify-between gap-3 text-sm text-mute"><span className={x.readAt ? "" : "font-semibold text-pri"}>{x.kind}</span>{ago(x.createdAt)}</span><span className="mt-0.5 block">{x.title}</span></Link>)}
    </div></>}
  </div>;
}

export function Shell({ me, warning, locked, appName, children }: { me: Me; warning?: string; locked?: boolean; appName: string; children: ReactNode }) {
  const path = usePathname(), base = `/${me.sys}`, [menu, setMenu] = useState(false);
  const adm = me.role === "DONO" || me.role === "GERENTE";
  const items = NAV[me.sys].filter(([, , , need]) => !need || (need === "adm" ? adm : me.features.includes(need)));
  const active = (p: string) => (p ? path.startsWith(`${base}/${p}`) : path === base);
  useEffect(() => { setMenu(false); }, [path]);
  const logout = async () => { try { await api("auth/sair", "POST"); location.href = "/entrar"; } catch (e) { toast.err(e); } };
  const nav = <nav aria-label="Principal" className="flex-1 space-y-0.5 overflow-y-auto px-3 py-2">{!locked && items.map(([p, l, I]) => <Link key={p} href={p ? `${base}/${p}` : base} aria-current={active(p) ? "page" : undefined} className={`flex min-h-11 items-center gap-3 rounded-md px-3 ${active(p) ? "bg-white font-semibold text-[#17202c]" : "text-white/85 hover:bg-white/10"}`}><I aria-hidden className="size-5 shrink-0" />{l}</Link>)}</nav>;
  const side = <><div className="px-6 pt-5 pb-3 text-white"><p className="text-lg font-bold" style={{ fontVariationSettings: '"wdth" 118' }}>{appName}</p><p className="truncate text-sm text-white/75">{me.tenant}</p></div>{nav}<div className="flex items-center justify-between gap-2 border-t border-white/15 px-6 py-3 text-sm text-white/85"><span className="min-w-0"><span className="block truncate font-medium text-white">{me.name}</span>{ROLE_LABEL[me.role as keyof typeof ROLE_LABEL]}</span><button aria-label="Sair" className="btn btn-sm hover:bg-white/10" onClick={logout}><LogOut className="size-5" /></button></div></>;
  return <MeCtx.Provider value={me}><div data-sys={me.sys} className="min-h-dvh bg-bg md:pl-64">
    <aside className="fixed inset-y-0 left-0 z-20 flex w-64 flex-col border-r-0 bg-side max-md:hidden">{side}<span aria-hidden className="absolute inset-y-0 right-0 w-1.5" style={{ background: "var(--edge)" }} /></aside>
    {menu && <div className="fixed inset-0 z-40 md:hidden"><div className="absolute inset-0 bg-black/50" onClick={() => setMenu(false)} /><aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-side"><button aria-label="Fechar menu" className="btn btn-sm absolute top-4 right-3 text-white" onClick={() => setMenu(false)}><X className="size-5" /></button>{side}</aside></div>}
    <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-line bg-card px-4 py-2"><button className="btn btn-sm hover:bg-soft md:invisible" aria-label="Abrir menu" onClick={() => setMenu(true)}><Menu className="size-5" /></button><div className="flex gap-1">{me.sys !== "master" && !locked && <Notifications base={base} />}<ThemeButton /></div></div>
    {warning && <div className="border-b border-line bg-soft px-4 py-2.5 text-warn md:px-6">{warning} {me.role === "DONO" && !path.endsWith("/assinatura") && <Link className="font-semibold underline underline-offset-4" href={`${base}/assinatura`}>Ver assinatura</Link>}</div>}
    <main className="mx-auto max-w-6xl px-4 py-5 pb-28 md:px-6 md:pb-10">{children}</main>
    {!locked && <nav aria-label="Atalhos" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:hidden">{items.slice(0, 4).map(([p, l, I]) => <Link key={p} href={p ? `${base}/${p}` : base} aria-current={active(p) ? "page" : undefined} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs ${active(p) ? "font-semibold text-pri" : "text-mute"}`}><I aria-hidden className="size-5" />{l}</Link>)}</nav>}
    <Toaster />
  </div></MeCtx.Provider>;
}
