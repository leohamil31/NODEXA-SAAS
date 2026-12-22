import { SystemLayout } from "@/components/system-layout";

export const metadata = { title: "Barbearia" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <SystemLayout sys="barbearia">{children}</SystemLayout>;
}
