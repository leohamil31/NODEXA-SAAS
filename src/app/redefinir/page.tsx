import { Reset } from "@/components/public";
import { APP_NAME } from "@/lib/features";

export const metadata = { title: "Nova senha", referrer: "no-referrer" as const };
export default async function Page({ searchParams }: { searchParams: Promise<{ t?: string }> }) { return <Reset app={APP_NAME} token={(await searchParams).t ?? ""} />; }
