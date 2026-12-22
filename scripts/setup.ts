// Prepara a plataforma: cria os três planos e o administrador master.
// Uso: npm run setup -- "Seu Nome" seu@email.com
import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { prisma } from "../src/server/db";
import { hashPassword } from "../src/server/crypto";
import { FEATURE_KEYS } from "../src/lib/features";

const basic = ["CLIENTES", "ESTOQUE", "FINANCEIRO", "RELATORIOS"];
const PLANS = [
  { name: "Básico", description: "O essencial para organizar o dia a dia.", priceCents: 5990, maxUsers: 2, maxCustomers: 500, maxProducts: 300, features: basic, sort: 1 },
  { name: "Profissional", description: "Para quem quer trazer o cliente de volta e controlar a equipe.", priceCents: 9990, maxUsers: 6, maxCustomers: 5000, maxProducts: 3000, features: [...basic, "MARKETING", "AUTOMACOES", "RELATORIOS_AVANCADOS", "EQUIPE"], sort: 2 },
  { name: "Premium", description: "Tudo liberado, com campanhas por perfil de cliente.", priceCents: 14990, maxUsers: 0, maxCustomers: 0, maxProducts: 0, features: FEATURE_KEYS as string[], sort: 3 },
];

async function main() {
  await prisma.platformSetting.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
  if (!(await prisma.plan.count())) {
    await prisma.plan.createMany({ data: PLANS });
    console.log("Planos criados com preços sugeridos. Ajuste os valores no painel master.");
  }
  const [name, rawEmail] = process.argv.slice(2);
  if (!name || !rawEmail) return console.log('Para criar o administrador: npm run setup -- "Seu Nome" seu@email.com');
  const email = rawEmail.trim().toLowerCase();
  let password = process.env.MASTER_PASSWORD;
  if (!password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    password = await rl.question("Senha do administrador (mínimo de 12 caracteres): ");
    rl.close();
  }
  if (password.length < 12) throw new Error("A senha precisa ter pelo menos 12 caracteres.");
  const old = await prisma.user.findUnique({ where: { email } });
  if (old && old.role !== "MASTER") throw new Error("Este e-mail já é de um usuário de empresa.");
  await prisma.user.upsert({ where: { email }, create: { email, name, role: "MASTER", passwordHash: await hashPassword(password) }, update: { name, passwordHash: await hashPassword(password) } });
  console.log(`Administrador pronto: ${email}`);
}
main().then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
