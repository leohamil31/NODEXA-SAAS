import { z } from "zod";

// Regras de público das campanhas. As marcadas com "advanced" exigem SEGMENTACAO no plano.
export const SEGMENTS = {
  TODOS: { label: "Todos os clientes", advanced: false },
  INATIVOS: { label: "Clientes sem comprar há um tempo", advanced: false },
  ANIVERSARIO: { label: "Aniversariantes", advanced: false },
  FREQUENTES: { label: "Clientes frequentes", advanced: true },
  MAIOR_GASTO: { label: "Clientes que mais gastam", advanced: true },
  PRODUTO: { label: "Quem compra um produto ou serviço", advanced: true },
} as const;

export const segmentSchema = z.object({
  base: z.enum(["TODOS", "INATIVOS", "ANIVERSARIO", "FREQUENTES", "MAIOR_GASTO", "PRODUTO"]),
  days: z.number().int().min(0).max(3650).default(30),
  min: z.number().int().min(0).default(0), // compras (FREQUENTES) ou centavos (MAIOR_GASTO)
  term: z.string().trim().max(80).default(""), // nome, categoria ou marca (PRODUTO)
});
export type Segment = z.infer<typeof segmentSchema>;

export const MESSAGE_VARS = ["primeiro_nome", "nome", "empresa", "cupom", "favorito", "link_descadastro"] as const;
