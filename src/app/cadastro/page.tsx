import { Signup } from "@/components/public";
import { APP_NAME } from "@/lib/features";

export const metadata = { title: "Cadastre sua empresa" };
export default async function Page({ searchParams }: { searchParams: Promise<{ tipo?: string; plano?: string }> }) {
  const { tipo, plano } = await searchParams;
  return <Signup app={APP_NAME} plan={plano} type={tipo === "barbearia" ? "BARBEARIA" : tipo === "distribuidora" ? "DISTRIBUIDORA" : undefined} />;
}
