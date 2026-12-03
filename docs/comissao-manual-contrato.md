# Comissão manual: contrato do servidor

Pedido da BDS (20/11/2026). Dono do servidor: Frink. Tela: Bart.
Migração: `supabase/migrations/20261120120000_manual_commission.sql`.

Não há rotas novas. Tudo passa pelo que a tela já usa: o catálogo em
`organizations.servicos_products_config` e a venda em `sales.servicos_details`.
O banco valida, recalcula e guarda o histórico. A tela nunca decide o valor final.

## 1. Catálogo: campos novos no serviço

Cada item de `servicos_products_config` (array JSON) pode ter:

| Campo | Tipo | Padrão | Significado |
|---|---|---|---|
| `manual_commission` | boolean | `false` | O vendedor monta a conta da comissão na venda. As regras normais (splits, faixas, cartões extra) são ignoradas para este serviço. |
| `commission_payout` | `"monthly"` \| `"weekly"` | `"monthly"` | `weekly`: a comissão é paga na sexta que fecha a semana da venda. |
| `manual_commission_template` | array de tokens ou `null` | `null` | Modelo de conta. Se existir, a venda tem de seguir este modelo. O vendedor só preenche as caixas. |

## 2. Tokens da conta

A conta é uma lista de tokens, sempre `número, operador, número, operador, …, número`
(começa e acaba em número, de 1 a 25 números).

| Token | Formato | Onde |
|---|---|---|
| Número | `{"t":"num","v":10.5}` | venda e modelo |
| Operador | `{"t":"op","v":"+"}`, com `v` em `+ - * /` | venda e modelo |
| Caixa a preencher | `{"t":"slot","label":"Valor"}` | só no modelo |

- Na venda, a caixa preenchida vira número com a mesma etiqueta: `{"t":"num","v":120,"label":"Valor"}`.
- Ordem de cálculo normal da matemática: `×` e `÷` antes de `+` e `−`. Não há parênteses.
- Números: até 4 casas decimais, entre −1 000 000 000 e 1 000 000 000.
- Resultado arredondado a 2 casas. É a comissão do vendedor, em €.

Exemplo de modelo `valor × 0,15`:
`[{"t":"slot","label":"Valor"},{"t":"op","v":"*"},{"t":"num","v":0.15}]`

Venda feita com esse modelo:
`[{"t":"num","v":200,"label":"Valor"},{"t":"op","v":"*"},{"t":"num","v":0.15}]` → 30,00 €

## 3. Venda: linha de um serviço manual

Em `sales.servicos_details["<nome do serviço>"]`:

| Campo | Quem escreve | Notas |
|---|---|---|
| `manual_commission_formula` | tela | Lista de tokens só com números e operadores. Pode faltar ou ser `null`: a venda grava com comissão 0 e a conta é lançada depois. |
| `comissao` | **banco** | O banco reescreve com o resultado da conta (0 sem conta). O valor que a tela mandar é ignorado. |

Na venda, o banco também:
- grava em `sale_commission_splits` uma linha do vendedor (`basis = 'fixed'`, `rate = amount = resultado`);
- soma o resultado em `sales.comissao`;
- **parte da BDS (`org_commission`): a linha manual conta 0.** É uma decisão em aberto do Thiago ("a parte da BDS depois vemos"). Não há suposição gravada.

## 4. Erros (venda recusada, nada é gravado)

Todos com `ERRCODE 22023` e `HINT = 'manual_commission'`. A mensagem já vem em português de Portugal para mostrar ao utilizador.

| Caso | Mensagem |
|---|---|
| Conta mal formada (ordem, token desconhecido, lista vazia, mais de 25 números) | `A conta da comissão de "<serviço>" está incompleta ou mal formada.` |
| Número inválido ou fora dos limites | `A conta da comissão de "<serviço>" tem um número inválido.` |
| Divisão por zero | `A conta da comissão de "<serviço>" divide por zero.` |
| Resultado negativo | `A comissão de "<serviço>" não pode ser negativa.` |
| Resultado acima de 1 000 000 000 € | `A comissão de "<serviço>" é demasiado alta.` |
| Conta não segue o modelo do serviço | `A conta da comissão de "<serviço>" tem de seguir o modelo do serviço; só os campos a preencher podem mudar.` |
| Serviço semanal junto com serviço mensal na mesma venda | `Um serviço com comissão semanal tem de ficar numa venda à parte.` |

## 5. Pagamento semanal

Quando **todas** as linhas da venda são serviços `weekly`:
- `commission_payment_month_offset = 0`;
- **Regra desde 03/12/2026** (migração `20261203120000_weekly_tuesday_payout.sql`): a semana fecha à **sexta às 13h (Lisboa)** e a comissão é paga na **terça seguinte**. `commission_expected_date` é essa terça.
  - Conta o momento em que a venda passou a instalada/ativa: `sales.installed_at` (novo, preenchido pelo banco quando `telecom_status` passa a `instalado` ou `ativo`, e limpo se sair desses estados).
  - Se a data de ativação foi escrita à mão e é outro dia (ou não há `installed_at`), vale `activation_date`, contada como antes das 13h.
  - Exemplos: instalada sexta 04/12 às 12:59 → terça 08/12; sexta às 13:00, sábado, ou segunda 07/12 → terça 15/12.
  - Venda telecom ainda não instalada/ativa: `commission_expected_date = null` (sem data de pagamento).
  - Transição: o que não estava pago em 03/12 nunca fica antes de **terça 08/12/2026**. O que já estava pago antes de 03/12 mantém a data antiga.
- `commission_month_override` continua a mandar, se alguém o definir.

### 5.1 Chargebacks: dia de desconto

`discount_date` (date, opcional) em `bds_manual_chargebacks` e em `sale_chargebacks`: dia em que o chargeback é descontado ao comercial.
- Quando preenchido, o banco põe `application_month` no dia 1 desse mês (gatilho `set_chargeback_discount_month`). As listas e os totais por mês continuam a funcionar, e o CHECK do dia 1 é respeitado.
- A tela grava `discount_date` no insert e no update normais das duas tabelas, com as mesmas permissões de hoje.
- Estorno manual com data: grava `status = 'reconciled'` com `discount_date`. O `application_month` pode ir junto ou vazio, porque o banco o calcula. Sem data, fica como hoje, `pending`, sem mês.
- "Confirmar desconto" com um dia: update com `status = 'reconciled'` e `discount_date`.

## 6. Histórico de quem mudou a conta

Tabela nova `public.sale_manual_commission_changes` (só leitura para a tela):

| Coluna | Tipo |
|---|---|
| `id` | uuid |
| `organization_id` | uuid |
| `sale_id` | uuid (apaga junto com a venda) |
| `product_name` | text |
| `old_formula` / `new_formula` | jsonb (ou `null`) |
| `old_amount` / `new_amount` | numeric(12,2) (ou `null`) |
| `changed_by` | uuid (`auth.uid()` de quem gravou; `null` se veio do sistema) |
| `reason` | text: o motivo, quando a mudança veio da correção (secção 7); `null` na criação e na edição normal da venda |
| `changed_at` | timestamptz |

- Uma linha por serviço manual sempre que a conta muda, incluindo a primeira vez que é preenchida.
- Leitura: membros da organização e super admin, com a mesma regra de 2 passos das outras tabelas. Ninguém escreve, edita ou apaga pela API.
- Para a tela: `supabase.from('sale_manual_commission_changes').select('*').eq('sale_id', id).order('changed_at', { ascending: false })`. O nome de quem mudou vem de `profiles.full_name` por `changed_by`.

## 7. Corrigir a conta depois: `update_sale_manual_commission`

```ts
const { data: novaComissao, error } = await supabase.rpc('update_sale_manual_commission', {
  p_sale_id: venda.id,
  p_product: 'Nome do serviço',
  p_formula: tokens,          // mesma forma da secção 2, já sem caixas vazias
  p_reason: 'Valor do contrato corrigido',
});
```

- Devolve a comissão nova da linha (numeric, 2 casas). A venda, a divisão e `org_commission` ficam atualizadas na mesma transação.
- **Motivo obrigatório:** de 3 a 500 caracteres depois de tirar os espaços. Fica em `reason` no histórico.
- **Quem pode:** quem já pode editar a venda. A função corre com as permissões de quem chama (RLS de `sales`), sem permissões especiais.
- Duas correções ao mesmo tempo na mesma venda ficam uma depois da outra (bloqueio da linha).
- A edição normal da venda (EditSaleModal) também pode mudar a conta e fica no histórico sem motivo. Para exigir motivo em toda a correção, a tela usa só esta função.

Erros novos (mesmo `HINT = 'manual_commission'`):

| Caso | Código | Mensagem |
|---|---|---|
| Sem sessão | 42501 | `Inicie sessão para corrigir a comissão.` |
| Motivo vazio ou curto | 22023 | `Indique o motivo da correção.` |
| Motivo longo | 22023 | `O motivo da correção pode ter no máximo 500 caracteres.` |
| Conta vazia | 22023 | `A conta da comissão de "<serviço>" está incompleta ou mal formada.` |
| Venda de outra empresa, inexistente ou sem permissão | 42501 | `Venda não encontrada ou sem permissão para a editar.` |
| Serviço não é manual nesta venda | 22023 | `"<serviço>" não tem comissão manual nesta venda.` |

Mais os erros da secção 4 (conta mal formada, divisão por zero, negativo, fora do modelo).

## 8. O que fica de fora

- Prazo de edição pelo vendedor (por exemplo, só até à sexta do fecho) e destaque de correções em vendas já pagas: ideia da Marge, ainda não confirmada pelo Thiago. Hoje vale a regra de edição da venda.

- Parte da BDS nas vendas manuais (decisão do Thiago).
- Ecrã de fecho semanal no Financeiro: as comissões semanais aparecem nas listas atuais, pela data prevista.
