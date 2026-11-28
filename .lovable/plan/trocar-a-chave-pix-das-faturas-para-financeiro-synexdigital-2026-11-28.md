# Trocar a chave PIX das faturas para [financeiro@synexdigital.com.br](mailto:financeiro@synexdigital.com.br)

Troca só onde o e-mail aparece como chave PIX / pagamento. Login dos proprietários, blindagem e assinatura das notificações continuam com [synex.presence@gmail.com](mailto:synex.presence@gmail.com) (é conta de acesso, não de fatura).

## O que muda

1. `src/lib/email.server.ts` — `PIX_KEY` (usada nos e-mails de lembrete, "Enviar fatura" e cobrança por cliente).
2. `src/components/synex/ui-bits.tsx` — `PIX_KEY` (exibida na tela Financeiro e no Portal do Cliente).
3. `src/lib/support.functions.ts` — instrução do suporte IA que informa a chave PIX ao cliente.

## O que NÃO muda

- Lista de e-mails proprietários (`server-helpers.server.ts`, migração 0000).
- `push.server.ts` (contato técnico das notificações push).
- Lógica de cobrança, valores, recorrência.

4. `src/lib/billing.test.ts` e `src/lib/billing-client.test.ts` — esperar a nova chave nos e-mails.

## Verificação

- Busca confirmando que não sobra a chave antiga em contexto de pagamento.
  &nbsp;