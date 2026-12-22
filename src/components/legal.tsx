import Link from "next/link";
import { APP_NAME } from "@/lib/features";

/** Textos-base: revise com um advogado e complete os dados da sua empresa antes de vender. */
export function Legal({ title, blocks }: { title: string; blocks: [string, string][] }) {
  return <main className="mx-auto max-w-2xl px-4 py-10"><Link href="/" className="text-lg font-bold">{APP_NAME}</Link><h1 className="mt-6 mb-2 text-3xl">{title}</h1><div className="space-y-6">{blocks.map(([h, t]) => <section key={h}><h2 className="mb-1 text-lg">{h}</h2><p className="leading-relaxed">{t}</p></section>)}</div></main>;
}
