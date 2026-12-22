import { redirect } from "next/navigation";
import { Login } from "@/components/public";
import { currentUser } from "@/server/auth";
import { APP_NAME } from "@/lib/features";

export const metadata = { title: "Entrar" };
export default async function Page() {
  if (await currentUser()) redirect("/inicio");
  return <Login app={APP_NAME} />;
}
