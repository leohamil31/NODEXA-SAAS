# Nodexa: gestão para barbearias e distribuidoras

SaaS com três áreas: painel master (`/master`), sistema de barbearias (`/barbearia`) e sistema de distribuidoras (`/distribuidora`).
Next.js, React, TypeScript, Tailwind CSS, API REST, PostgreSQL e Prisma.

O nome vem de `NEXT_PUBLIC_APP_NAME`. Dentro de cada sistema aparece "Nodexa Barber" ou "Nodexa Distribui".

## Rodar no seu computador

Precisa de Node.js 20.19 ou mais novo e de um banco PostgreSQL 14 ou mais novo.

```bash
npm install
cp .env.example .env          # preencha as variáveis obrigatórias
npm run db:migrate            # cria as tabelas
npm run setup -- "Seu Nome" seu@email.com   # cria os planos e o seu acesso master
npm run dev                   # http://localhost:3000
```

Entre com o e-mail do passo `setup`. As empresas se cadastram em `/cadastro` ou são cadastradas por você em Empresas.

## Publicar (Supabase + Vercel)

1. **Banco.** Crie um projeto no Supabase, na região São Paulo. Em *Connect*, copie a conexão *Transaction pooler* e troque `[YOUR-PASSWORD]` pela senha do banco.
2. **Site.** Importe o repositório na Vercel e cadastre `DATABASE_URL` com essa conexão. A publicação cria as tabelas e os planos sozinha. Depois cadastre `ENCRYPTION_KEY`, `CRON_SECRET` e, se tiver domínio próprio, `APP_URL`.
3. **Acesso master.** Com a mesma `DATABASE_URL` no `.env` do seu computador, rode `npm run setup -- "Seu Nome" seu@email.com`.
4. **Rotina automática.** `vercel.json` chama `/api/rotinas` uma vez por dia, às 10h de Brasília, porque o plano gratuito da Vercel só aceita isso. Assim, campanhas automáticas marcadas para depois das 10h não saem. No plano pago, troque o agendamento para `0 * * * *`. No gratuito, use um cron externo que acesse `GET https://seudominio/api/rotinas` de hora em hora com o cabeçalho `Authorization: Bearer SEU_CRON_SECRET`.
5. **Backup.** Confira no plano do seu provedor se há backup diário e por quantos dias. Teste a restauração antes de ter clientes.

Guarde a `ENCRYPTION_KEY` fora do servidor. Sem ela, os tokens de WhatsApp salvos não podem ser lidos.

## Integrações

### Mercado Pago (mensalidades)
1. Em *Suas integrações*, crie uma aplicação e copie o *Access Token* para `MERCADOPAGO_ACCESS_TOKEN`.
2. Em *Webhooks*, informe `https://seudominio/api/webhooks/mercadopago`, ative *Planos e assinaturas* e copie a assinatura secreta para `MERCADOPAGO_WEBHOOK_SECRET`.
3. Faça uma assinatura completa com contas de teste antes de vender.

Sem essas chaves, o botão de pagamento não aparece. A empresa vê as instruções que você escrever em Configurações (sua chave PIX, por exemplo) e você registra o pagamento em Empresas.

### E-mail
Preencha `SMTP_URL` e `MAIL_FROM`. É usado na recuperação de senha e nas campanhas por e-mail. Sem ele, gere o link de senha em Empresas > Gerenciar.

### WhatsApp Business
Cada empresa informa o ID do número e o token dela em Configurações. A Meta só entrega promoções feitas com um **modelo aprovado**, e o nome dele é informado na campanha. Sem a integração, as mensagens ficam numa fila com um botão que abre cada conversa pronta.

## Como o código está organizado

```
prisma/schema.prisma        modelo de dados
prisma/migrations           SQL do banco, com regras extras no final
src/app                     páginas e entradas da API
src/components              interface (ui.tsx: componentes; pages/: telas)
src/lib                     funcionalidades dos planos, segmentos, formatos
src/server/routes           rotas REST: app.ts (empresas), master.ts, auth.ts
src/server/*.ts             regras: vendas, estoque, agenda, financeiro, marketing, cobrança
tests                       testes de ponta a ponta
```

### Separação entre empresas
- Toda tabela operacional tem `tenantId`. `tenantDb()` coloca esse filtro em toda leitura e escrita.
- As relações usam chave composta `(tenantId, id)`: o PostgreSQL recusa um registro que aponte para dados de outra empresa.
- Uma empresa é barbearia **ou** distribuidora, e o tipo não muda. Cadastros comuns (clientes, produtos, financeiro) usam a mesma estrutura de tabela, mas nunca os mesmos dados. Rotas e telas exclusivas recusam o outro tipo.
- Consultas com `$queryRaw` não passam pelo filtro automático e precisam citar o `tenantId`.

### Como o lucro é calculado
Vendas + outras receitas - custo dos itens vendidos (custo médio) - comissões - perdas de estoque - despesas.
Compra de mercadoria aparece no fluxo de caixa, mas não como despesa, para o custo não contar duas vezes.

### Permissões
| Acesso | Pode |
|---|---|
| Proprietário | Tudo, inclusive usuários, assinatura e dados da empresa |
| Gerente | Operação, financeiro, relatórios e marketing |
| Funcionário | Atender, vender, cadastrar clientes e consultar estoque, sem ver custos e financeiro |

## Testes

Use um banco vazio só para isso, com `test` no nome:

```bash
npm run setup && npm run build && npm start     # num terminal
npm test                                        # em outro
```

## Antes de vender

- Peça a um advogado para revisar `src/app/termos` e `src/app/privacidade` e incluir os dados da sua empresa.
- Ajuste os preços dos planos: os valores iniciais são só sugestão.
- O comprovante de venda **não** é nota fiscal. A emissão de NF-e, NFC-e e NFS-e não está incluída.
- Cada venda aceita uma forma de pagamento. O cartão e o PIX são registrados, não cobrados pelo sistema.

`npm audit` aponta alertas em dependências indiretas do Prisma (ferramenta de linha de comando) e do ExcelJS (leitura de arquivos). O sistema só gera planilhas e não usa essas partes. Atualize os pacotes quando saírem versões corrigidas e não use `npm audit fix --force`, que troca versões principais.
