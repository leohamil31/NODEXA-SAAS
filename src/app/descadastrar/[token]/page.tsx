import { Unsubscribe } from "@/components/public";
import { APP_NAME } from "@/lib/features";

export const metadata = { title: "Sair da lista", robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ token: string }> }) { return <Unsubscribe app={APP_NAME} token={(await params).token} />; }
