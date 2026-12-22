import nodemailer, { type Transporter } from "nodemailer";
import type { Campaign, Message, Tenant } from "@/generated/prisma/client";
import { prisma } from "./db";
import { decrypt } from "./crypto";
import type { CustomerStats } from "./customers";
import { APP_NAME } from "@/lib/features";

export const appUrl = () => (process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")).replace(/\/$/, "");
let mailer: Transporter | null = null;
export const emailReady = () => !!(process.env.SMTP_URL && process.env.MAIL_FROM);

export async function sendEmail(to: string, subject: string, text: string, opt: { fromName?: string; unsubscribe?: string } = {}) {
  mailer ??= nodemailer.createTransport(process.env.SMTP_URL!);
  await mailer.sendMail({
    from: { name: opt.fromName || APP_NAME, address: process.env.MAIL_FROM! }, to, subject, text,
    headers: opt.unsubscribe ? { "List-Unsubscribe": `<${opt.unsubscribe}>` } : undefined,
  });
}

/** Número no formato internacional; assume Brasil quando vier sem código do país. */
export function waNumber(raw: string) {
  const d = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) return "55" + d;
  return d.length >= 12 && d.length <= 15 ? d : "";
}

export function renderVars(t: Pick<Tenant, "name">, cu: Pick<CustomerStats, "name" | "favorite" | "unsubToken">, coupon: string) {
  return {
    primeiro_nome: cu.name.split(" ")[0], nome: cu.name, empresa: t.name, cupom: coupon,
    favorito: cu.favorite || "seus produtos favoritos", link_descadastro: `${appUrl()}/descadastrar/${cu.unsubToken}`,
  } as Record<string, string>;
}
export function render(message: string, vars: Record<string, string>) {
  const body = message.replace(/\{(\w+)\}/g, (all, k) => vars[k] ?? all);
  return message.includes("{link_descadastro}") ? body : `${body}\n\nNão quer mais receber? ${vars.link_descadastro}`;
}

async function sendWhatsApp(t: Tenant, to: string, camp: Campaign, body: string, vars: Record<string, string>) {
  const version = process.env.WHATSAPP_API_VERSION || "v23.0";
  const payload = camp.waTemplate
    ? {
        type: "template",
        template: {
          name: camp.waTemplate, language: { code: camp.waLang },
          components: camp.waParams.trim() ? [{ type: "body", parameters: camp.waParams.split(",").map((k) => ({ type: "text", text: vars[k.trim()] || "-" })) }] : [],
        },
      }
    : { type: "text", text: { body, preview_url: false } };
  const r = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(t.waPhoneId)}/messages`, {
    method: "POST", signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${decrypt(t.waTokenEnc)}`, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, ...payload }),
  });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as any)?.error?.message || `WhatsApp respondeu ${r.status}`);
}

/** Sem integração configurada, a mensagem vai para a fila de envio manual (link do WhatsApp). */
export function channelReady(t: Tenant, channel: "WHATSAPP" | "EMAIL") {
  return channel === "EMAIL" ? emailReady() : !!(t.waPhoneId && t.waTokenEnc);
}
export async function deliver(t: Tenant, camp: Campaign, m: Message, vars: Record<string, string>) {
  try {
    if (m.channel === "EMAIL") await sendEmail(m.recipient, render(camp.subject || camp.name, vars).split("\n")[0], m.body, { fromName: t.name, unsubscribe: vars.link_descadastro });
    else await sendWhatsApp(t, m.recipient, camp, m.body, vars);
    await prisma.message.update({ where: { id: m.id }, data: { status: "ENVIADA", sentAt: new Date() } });
    return true;
  } catch (e) {
    await prisma.message.update({ where: { id: m.id }, data: { status: "FALHOU", error: String((e as Error).message).slice(0, 300) } });
    return false;
  }
}
