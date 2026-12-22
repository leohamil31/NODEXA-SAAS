// Funcionalidades que o administrador master liga ou desliga em cada plano.
export const FEATURES = {
  CLIENTES: "Cadastro de clientes",
  ESTOQUE: "Controle de estoque",
  FINANCEIRO: "Financeiro e caixa",
  RELATORIOS: "Relatórios básicos",
  RELATORIOS_AVANCADOS: "Relatórios avançados",
  EQUIPE: "Comissões e desempenho da equipe",
  MARKETING: "Campanhas, cupons e fidelidade",
  AUTOMACOES: "Campanhas automáticas",
  SEGMENTACAO: "Segmentação por gasto, frequência e produto",
} as const;
export type Feature = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as Feature[];

export const ROLE_LABEL = { MASTER: "Administrador master", DONO: "Proprietário", GERENTE: "Gerente", FUNCIONARIO: "Funcionário" } as const;
export type RoleKey = keyof typeof ROLE_LABEL;

export const METHODS = { DINHEIRO: "Dinheiro", PIX: "PIX", DEBITO: "Cartão de débito", CREDITO: "Cartão de crédito", BOLETO: "Boleto", A_PRAZO: "A prazo (fiado)", OUTRO: "Outro" } as const;
export type Method = keyof typeof METHODS;

export const APPT_STATUS = { AGENDADO: "Agendado", CONFIRMADO: "Confirmado", CONCLUIDO: "Concluído", CANCELADO: "Cancelado", FALTOU: "Faltou" } as const;
export const MOVE_TYPES = { ENTRADA: "Entrada", SAIDA: "Saída", VENDA: "Venda", PERDA: "Perda ou avaria", AJUSTE: "Ajuste de contagem", DEVOLUCAO: "Devolução" } as const;
export const SUB_STATUS = { TESTE: "Em teste", ATIVA: "Ativa", INADIMPLENTE: "Inadimplente", CANCELADA: "Cancelada" } as const;
export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "Nodexa";
/** Nome mostrado dentro de cada sistema. */
export const SYSTEM_NAME = { master: APP_NAME, barbearia: `${APP_NAME} Barber`, distribuidora: `${APP_NAME} Distribui` } as const;
