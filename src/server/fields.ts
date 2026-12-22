import { z } from "zod";
import { dateOnly } from "./time";

export const text = (max = 200) => z.string().trim().max(max, `Use no máximo ${max} caracteres.`).default("");
export const name = (label = "Informe o nome.") => z.string({ error: label }).trim().min(2, label).max(120, "Nome muito longo.");
export const cents = z.number({ error: "Informe um valor." }).int("Valor inválido.").min(0, "O valor não pode ser negativo.").max(1_000_000_000, "Valor muito alto.");
export const positiveCents = cents.min(1, "Informe um valor maior que zero.");
export const qty = z.number({ error: "Informe a quantidade." }).min(0, "A quantidade não pode ser negativa.").max(10_000_000, "Quantidade muito alta.").transform((n) => Math.round(n * 1000) / 1000);
export const positiveQty = qty.refine((n) => n > 0, "Informe uma quantidade maior que zero.");
export const day = z.string({ error: "Informe a data." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data.").refine((d) => !Number.isNaN(Date.parse(d)), "Data inválida.");
export const date = day.transform(dateOnly);
export const optDate = z.union([z.literal(""), z.null(), day]).optional().transform((d) => (d ? dateOnly(d) : null));
export const optId = z.union([z.literal(""), z.null(), z.string().max(40)]).optional().transform((v) => v || null);
export const email = z.string({ error: "Informe o e-mail." }).trim().toLowerCase().pipe(z.email("E-mail inválido."));
export const optEmail = z.union([z.literal(""), email]).default("");
export const password = z.string({ error: "Informe a senha." }).min(8, "A senha precisa ter pelo menos 8 caracteres.").max(200);
export const pct = z.number().int("Use um número inteiro.").min(0, "Use de 0 a 100.").max(100, "Use de 0 a 100.");
export const method = z.enum(["DINHEIRO", "PIX", "DEBITO", "CREDITO", "BOLETO", "A_PRAZO", "OUTRO"], { error: "Escolha a forma de pagamento." });
export const paidMethod = z.enum(["DINHEIRO", "PIX", "DEBITO", "CREDITO", "BOLETO", "OUTRO"], { error: "Escolha a forma de pagamento." });

/** CPF ou CNPJ (inclusive o CNPJ alfanumérico). */
export function validDocument(raw: string) {
  const s = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const digit = (vals: number[], w: number[]) => { const r = vals.reduce((a, v, i) => a + v * w[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const v = [...s].map((c) => c.charCodeAt(0) - 48);
  if (new Set(s).size === 1) return false;
  if (/^\d{11}$/.test(s)) {
    return digit(v.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]) === v[9] && digit(v.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) === v[10];
  }
  if (/^[0-9A-Z]{12}\d{2}$/.test(s)) {
    const w = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    return digit(v.slice(0, 12), w) === v[12] && digit(v.slice(0, 13), [6, ...w]) === v[13];
  }
  return false;
}
export const document = z.string().trim().max(20).default("").refine((s) => !s || validDocument(s), "CPF ou CNPJ inválido.");
