import { auth } from "@/server/routes/auth";
import { servePublic } from "@/server/http";

const h = servePublic(auth);
export { h as GET, h as POST, h as PUT, h as DELETE };
export const maxDuration = 60;
