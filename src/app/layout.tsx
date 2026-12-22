import "@fontsource-variable/archivo/wdth.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";
import { APP_NAME } from "@/lib/features";

export const metadata: Metadata = { title: { default: `${APP_NAME}: gestão para barbearias e distribuidoras`, template: `%s | ${APP_NAME}` }, description: "Agenda, vendas, estoque, financeiro e campanhas para barbearias e distribuidoras." };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

const theme = `try{var t=localStorage.getItem("tema");document.documentElement.dataset.theme=t||(matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light")}catch(e){}`;

export default function Root({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: theme }} /></head>
      <body>{children}</body>
    </html>
  );
}
