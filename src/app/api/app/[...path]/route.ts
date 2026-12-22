import { app } from "@/server/routes/app";
import { serveApp } from "@/server/http";

const h = serveApp(app);
export { h as GET, h as POST, h as PUT, h as DELETE };
export const maxDuration = 60;
