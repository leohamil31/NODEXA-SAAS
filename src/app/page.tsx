import Link from "next/link";
import { Plans } from "@/components/public";
import { APP_NAME } from "@/lib/features";

const Side = ({ sys, title, text, items, href, children }: { sys: string; title: string; text: string; items: string[]; href: string; children: React.ReactNode }) => (
  <section data-sys={sys} className="relative flex flex-col bg-side px-6 py-10 text-white md:px-10">
    <span aria-hidden className="absolute inset-x-0 top-0 h-2.5" style={{ background: sys === "barbearia" ? "var(--edge)" : "repeating-linear-gradient(90deg, #e3a21a 0 26px, #0f3a29 26px 29px, #c78910 29px 55px, #0f3a29 55px 58px)" }} />
    <h2 className="text-3xl">{title}</h2>
    <p className="mt-2 max-w-md text-white/85">{text}</p>
    <figure className="my-7 max-w-md rounded-lg bg-white p-4 text-[#17202c]"><figcaption className="mb-2 text-sm text-[#556173]">Exemplo de tela</figcaption>{children}</figure>
    <ul className="mb-8 max-w-md space-y-2">{items.map((i) => <li key={i} className="border-t border-white/20 pt-2">{i}</li>)}</ul>
    <Link href={href} className="btn mt-auto self-start bg-white font-semibold text-[#17202c] hover:bg-white/90">Testar para {title.toLowerCase().replace("para ", "")}</Link>
  </section>
);

export default function Home() {
  const agenda = [["09:00", "Corte", 40, "#1b4a8a"], ["09:45", "Corte e barba", 70, "#1a7340"], ["11:00", "Barba", 32, "#1b4a8a"]] as const;
  return (
    <div className="bg-bg">
      <header className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 md:px-6"><span className="text-xl font-bold" style={{ fontVariationSettings: '"wdth" 118' }}>{APP_NAME}</span><nav className="flex items-center gap-2"><a href="#planos" className="btn max-sm:hidden">Planos</a><Link href="/entrar" className="btn btn-sec">Entrar</Link></nav></header>
      <main>
        <div className="mx-auto max-w-6xl px-4 pt-12 pb-12 md:px-6 md:pt-20"><h1 className="max-w-4xl text-4xl leading-[1.05] font-bold sm:text-6xl" style={{ fontVariationSettings: '"wdth" 120' }}>No fim do dia, o caixa bate e o cliente volta.</h1><p className="mt-6 max-w-2xl text-lg text-mute">Um sistema feito para a cadeira da barbearia. Outro, separado, feito para o balcão da distribuidora. Escolha o seu.</p></div>
        <div className="grid lg:grid-cols-2">
          <Side sys="barbearia" title="Para barbearias" text="Marque o horário em segundos, receba na mesma tela, e a comissão de cada barbeiro já sai calculada." href="/cadastro?tipo=barbearia" items={["Agenda por barbeiro, com horários livres na hora", "Comanda com serviços e produtos", "Comissões, estoque e fechamento de caixa", "Mensagem para quem sumiu e para aniversariantes"]}>
            <ul className="space-y-1.5">{agenda.map(([h, s, w, c]) => <li key={h} className="flex items-center gap-3"><span className="num w-12 shrink-0 text-sm font-semibold">{h}</span><span className="rounded border-l-4 bg-[#eef1f5] px-3 py-1.5 text-sm" style={{ width: `${w}%`, minWidth: "8rem", borderColor: c }}>{s}</span></li>)}</ul>
          </Side>
          <Side sys="distribuidora" title="Para distribuidoras" text="Venda por unidade, fardo ou caixa. O estoque desce na quantidade certa e avisa antes de faltar." href="/cadastro?tipo=distribuidora" items={["Venda rápida com leitor de código de barras", "Estoque com lote, validade e perdas", "Compras, fornecedores e contas a pagar", "Oferta certa para quem já compra o produto"]}>
            <table className="num w-full text-sm"><tbody>{[["2 fardos", "Água 500 ml", "R$ 36,00"], ["1 caixa", "Refrigerante lata", "R$ 42,00"], ["6 un", "Suco 1 litro", "R$ 47,40"]].map((r) => <tr key={r[1]} className="border-b border-dashed border-[#d9dfe7]"><td className="py-1.5 pr-3 whitespace-nowrap text-[#556173]">{r[0]}</td><td>{r[1]}</td><td className="text-right">{r[2]}</td></tr>)}<tr className="text-base font-semibold"><td className="pt-2" colSpan={2}>Total</td><td className="pt-2 text-right">R$ 125,40</td></tr></tbody></table>
          </Side>
        </div>
        <section id="planos" className="mx-auto max-w-6xl px-4 py-16 md:px-6"><h2 className="mb-8 text-3xl">Planos</h2><Plans /></section>
      </main>
      <footer className="border-t border-line"><div className="mx-auto flex max-w-6xl flex-wrap gap-x-6 gap-y-2 px-4 py-6 text-mute md:px-6"><span>{APP_NAME}</span><Link href="/termos" className="underline underline-offset-4">Termos de uso</Link><Link href="/privacidade" className="underline underline-offset-4">Privacidade</Link></div></footer>
    </div>
  );
}
