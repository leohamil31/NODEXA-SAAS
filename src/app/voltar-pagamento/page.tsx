import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { homeOf } from "@/components/system-layout";

export default async function Page() {
  const s = await currentUser();
  redirect(s ? `${homeOf(s)}/assinatura` : "/entrar");
}
