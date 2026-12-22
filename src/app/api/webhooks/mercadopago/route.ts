import type { NextRequest } from "next/server";
import { handleWebhook, validWebhook } from "@/server/billing";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { type?: string; data?: { id?: string } };
  const id = req.nextUrl.searchParams.get("data.id") || String(body.data?.id ?? "");
  const type = req.nextUrl.searchParams.get("type") || body.type || "";
  if (!id || !validWebhook(req.headers, id)) return new Response("assinatura inválida", { status: 401 });
  try {
    await handleWebhook(type, id);
    return new Response("ok");
  } catch (e) {
    console.error("Webhook Mercado Pago", type, id, e);
    return new Response("erro", { status: 500 }); // o Mercado Pago tenta de novo
  }
}
