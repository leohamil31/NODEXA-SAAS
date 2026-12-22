import { Legal } from "@/components/legal";

export const metadata = { title: "Termos de uso" };
export default function Page() {
  return <Legal title="Termos de uso" blocks={[
    ["O serviço", "A plataforma oferece sistemas on-line de gestão para barbearias e distribuidoras, conforme os recursos e limites do plano contratado."],
    ["Pagamento", "A assinatura é mensal. Depois do vencimento há um prazo de tolerância, informado no sistema. Passado esse prazo, o acesso é suspenso até o pagamento."],
    ["Cancelamento", "Você pode cancelar quando quiser, na tela de assinatura. O acesso continua até o fim do período já pago."],
    ["Uso correto", "O assinante responde pelos dados que cadastra e pelas mensagens que envia, e deve ter a autorização dos clientes para mandar promoções."],
    ["Documentos fiscais", "Os comprovantes emitidos pelo sistema não são documentos fiscais e não substituem a nota fiscal."],
    ["Limites", "Os relatórios de lucro são estimativas baseadas nos dados cadastrados e não substituem a contabilidade da empresa."],
  ]} />;
}
