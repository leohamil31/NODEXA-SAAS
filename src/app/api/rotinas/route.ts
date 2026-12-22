import type { NextRequest } from "next/server";
import { safeEqual } from "@/server/crypto";
import { prisma } from "@/server/db";
import { getSettings } from "@/server/auth";
import { expireSubscriptions, reconcileAll } from "@/server/billing";
import { sendBillingNotices } from "@/server/billing-notices";
import { refreshNotifications } from "@/server/notifications";
import { runAutomations } from "@/server/marketing";

export const maxDuration = 60;

/** Rotina de hora em hora: vencimentos, avisos, campanhas e limpeza. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) return new Response("não autorizado", { status: 401 });
  const start = Date.now(), now = new Date();
  const { graceDays } = await getSettings();
  const reconciled = await reconcileAll(start + 15_000);
  await expireSubscriptions();
  const notices = await sendBillingNotices(graceDays, start + 25_000);
  const campaigns = await runAutomations(graceDays, start + 40_000);
  let notified = 0;
  for (const t of await prisma.tenant.findMany({ where: { blocked: false }, orderBy: { notifiedAt: { sort: "asc", nulls: "first" } } })) {
    if (Date.now() - start > 50_000) break;
    await refreshNotifications(t).catch((e) => console.error("Avisos", t.id, e));
    notified++;
  }
  await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.passwordReset.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.rateLimit.deleteMany({ where: { resetAt: { lt: now } } });
  await prisma.notification.deleteMany({ where: { createdAt: { lt: new Date(start - 60 * 86_400_000) } } });
  return Response.json({ reconciled, notices, campaigns, notified, ms: Date.now() - start });
}
