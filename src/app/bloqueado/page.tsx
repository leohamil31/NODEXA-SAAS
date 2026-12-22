import { redirect } from "next/navigation";
import { AuthBox, LogoutButton } from "@/components/public";
import { currentUser, getSettings } from "@/server/auth";
import { APP_NAME } from "@/lib/features";

export const metadata = { title: "Acesso bloqueado" };
export default async function Page() {
  const s = await currentUser();
  if (!s?.tenant?.blocked) redirect("/inicio");
  const { supportContact } = await getSettings();
  return <AuthBox app={APP_NAME} title="Acesso bloqueado"><div className="space-y-4"><p>O acesso de {s.tenant.name} está bloqueado{s.tenant.blockedReason ? `: ${s.tenant.blockedReason}` : "."}</p><p>{supportContact ? `Para resolver, fale com o suporte: ${supportContact}` : "Para resolver, fale com o suporte da plataforma."}</p><LogoutButton /></div></AuthBox>;
}
