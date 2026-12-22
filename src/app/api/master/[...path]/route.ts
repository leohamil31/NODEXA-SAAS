import { master } from "@/server/routes/master";
import { serveMaster } from "@/server/http";

const h = serveMaster(master);
export { h as GET, h as POST, h as PUT, h as DELETE };
export const maxDuration = 60;
