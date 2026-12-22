import { Forgot } from "@/components/public";
import { APP_NAME } from "@/lib/features";

export const metadata = { title: "Recuperar senha" };
export default function Page() { return <Forgot app={APP_NAME} />; }
