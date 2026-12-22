import { SystemLayout } from "@/components/system-layout";

export const metadata = { title: "Distribuidora" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <SystemLayout sys="distribuidora">{children}</SystemLayout>;
}
