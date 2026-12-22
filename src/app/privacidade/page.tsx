import { Legal } from "@/components/legal";

export const metadata = { title: "Política de privacidade" };
export default function Page() {
  return <Legal title="Política de privacidade" blocks={[
    ["Quem é responsável pelos dados", "A empresa assinante decide quais dados dos clientes dela são cadastrados e para quê, e é a controladora desses dados. A plataforma os trata em nome dela, como operadora. Dos dados da própria conta do assinante, a plataforma é a controladora."],
    ["O que é guardado", "Dados da conta (nome, e-mail, telefone e empresa), dados que o assinante cadastra (clientes, vendas, agenda, estoque e financeiro) e um histórico de atividades para segurança."],
    ["Mensagens promocionais", "Só recebem mensagens os clientes que autorizaram. Toda mensagem traz um link para sair da lista, e há um intervalo mínimo entre os envios."],
    ["Segurança", "Cada empresa acessa apenas os próprios dados. As senhas são guardadas de forma irreversível, e as chaves de integração, com criptografia."],
    ["Seus direitos", "Você pode pedir acesso, correção, cópia ou exclusão dos seus dados. Se é cliente de uma empresa assinante, faça o pedido a ela, que consegue atender diretamente no sistema."],
    ["Por quanto tempo", "Os dados ficam guardados enquanto a conta existir e pelo prazo exigido em lei. O assinante pode baixar uma cópia completa a qualquer momento."],
  ]} />;
}
