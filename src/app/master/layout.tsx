import { SystemLayout } from "@/components/system-layout";

export const metadata = { title: "Administração" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <SystemLayout sys="master">{children}</SystemLayout>;
}
