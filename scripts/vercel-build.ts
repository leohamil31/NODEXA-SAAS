// Publicação na Vercel. Em produção, atualiza o banco antes de compilar.
import { execSync } from "node:child_process";
import { migrationUrl } from "../src/lib/db-url";

const run = (cmd: string) => execSync(cmd, { stdio: "inherit" });
if (process.env.VERCEL_ENV === "production") {
  if (!migrationUrl()) {
    console.error("Falta a variável DATABASE_URL nas configurações do projeto na Vercel.");
    process.exit(1);
  }
  run("prisma migrate deploy");
  run("tsx scripts/setup.ts"); // cria os planos na primeira vez
}
run("next build");
