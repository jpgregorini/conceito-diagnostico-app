# 06 — Auditoria e Fechamento

**Estimativa:** 7-9h · **Depende de:** 05 · **Destrava:** 07

> **Concluída em 05/09/2026.** Os 8 critérios de saída passaram, incluindo a
> passagem manual do critério 8 com dois logins reais, executada pelo cliente
> no mesmo dia ([`test/roteiro-dois-usuarios.md`](../test/roteiro-dois-usuarios.md)).
> O registro completo, com números, está em
> [`test/verificacao-fase-06.md`](../test/verificacao-fase-06.md).
>
> Quatro coisas mudaram em relação ao plano, e estão em **Decisões tomadas na
> execução**: o arquivo SQL virou `007`, a trilha ficou somente-leitura para
> quem usa o sistema, o log foi denormalizado, e "persistir a cadeia de ICMS"
> deixou de fazer sentido depois da 5.8.

---

## Objetivo

Dar valor probatório ao fechamento de competência: quem fechou é identidade real, o histórico é gravado no servidor, e o que foi fechado não muda depois.

Escopo de **integridade e auditoria**, não de correção de cálculo. As divergências de regra contábil ficam na fase 10.

---

## Pré-requisitos

- Fase 04 concluída (identidade do usuário disponível)
- Fase 05 concluída (Repository funcionando)
- `sql/005_fechamento_log.sql` a ser criado aqui

---

## O problema

Três defeitos que se reforçam:

1. **Quem fechou é texto livre.** Vem de `db.config.usuario`, um `<input>` na barra lateral. Qualquer um digita qualquer nome e "fecha" a competência em nome de outro. O log registra isso como fato.
2. **A tabela de log existe e nunca é usada.** `fechamento_log` está no schema desde o começo. Nada escreve nela. Pior: `supaLoadAll` reconstrói `fechamento` com `log:[]` — **destrói o histórico local a cada carregamento**.
3. **O passado é reescrevível.** Os 7 impostos de Demais Regimes não são persistidos: `drCalc` os recalcula na hora a partir da carga tributária e da tabela global de alíquotas. Alterar uma alíquota hoje **muda o DRE de todos os meses já fechados**, sem snapshot e sem trilha.

Para um escritório de contabilidade, os três juntos significam que o fechamento não prova nada.

---

## Tarefas

### 6.1 — Snapshot de alíquotas no fechamento

- [ ] Coluna `tributos_snapshot jsonb` em `lancamentos`
- [ ] Ao fechar: gravar a tabela de alíquotas vigente naquele instante
- [ ] `drCalc` passa a receber a origem das alíquotas como parâmetro: competência fechada usa o snapshot, aberta usa a tabela vigente
- [ ] Reabrir **não** apaga o snapshot — guardar para comparação
- [ ] Lançamentos fechados antes desta fase não têm snapshot. Definir o comportamento: recalcular pela tabela vigente e marcar como "sem snapshot" na tela, ou semear o snapshot na migração da fase 07. **Confirmar com o contador.**

### 6.2 — Escrita real no `fechamento_log`

- [ ] Toda transição grava: `lancamento_id`, `acao` (`fechado` / `reaberto`), `em`, `por_id = auth.uid()`, `por` (nome resolvido no momento, para o log continuar legível se o usuário for desativado)
- [ ] Escrita no mesmo fluxo da mudança de estado — se o log falhar, o fechamento falha
- [ ] Cobrir **os dois caminhos**: `toggleFechamento` (Simples) e `toggleFechamentoComp` (Demais Regimes)
- [ ] `rowToLancamento` para de zerar o log. O histórico passa a vir da tabela.

### 6.3 — Justificativa na reabertura

- [ ] Reabrir competência exige texto de justificativa
- [ ] Coluna `motivo text` em `fechamento_log`
- [ ] Fechar não pede justificativa; reabrir sim

> **Alteração posterior — 09/09/2026, por feedback do escritório.**
> Reabrir passou a ser **atribuição exclusiva do administrador**. Fechar
> **não** mudou: continua sendo rotina de analista.
>
> **Por quê.** Fechar é o fim natural do trabalho do mês — anda para frente e
> não desfaz nada. Reabrir é o oposto: devolve à edição um mês já auditado e,
> por causa da cadeia de ICMS (6.6), muda o saldo credor de todos os meses
> seguintes, que podem estar na mão de outra pessoa naquele momento. Com
> 10-15 analistas, quem desfaz precisa ser quem responde pelo estrago.
>
> **Onde a regra vive.** `sql/009_reabertura_admin.sql` — a função
> `reabrir_competencia()` passou de `papel_atual() in ('admin','analista')`
> para `papel_atual() = 'admin'`. É a única trava que conta: `authenticated`
> não tem UPDATE na coluna `fechado`, então a função é a única porta. Ela
> mantém o `execute` para `authenticated` de propósito — negar o privilégio
> devolveria "function does not exist" ao analista, que é a mensagem errada;
> assim ele recebe 42501 com um texto que diz a quem pedir.
>
> Na tela, `can('reabrir')` entrou em `ACOES_ADMIN` (`src/auth/guard.js`) e o
> botão das duas barras de fechamento passou por um ponto único,
> `botaoFechamento()`. Para o analista, num mês fechado, o botão dá lugar à
> frase "🔒 Reabertura é atribuição do administrador" — some sem explicação
> geraria chamado, e desabilitado convidaria o clique frustrado.
>
> **Verificado.** `sql/verificacao-009-reabertura-admin.sql`, 9 asserções,
> todas passaram no Postgres local em 09/09/2026 — incluindo a de que
> `fechar_competencia()` não regrediu e a de que uma tentativa recusada não
> deixa linha na trilha. A migration é idempotente (rodada duas vezes, mesmo
> resultado).

### 6.4 — Tela de auditoria

- [ ] Últimos 100 eventos: empresa, competência, ação, quem, quando, motivo
- [ ] Filtro por empresa e por período
- [ ] Visível para admin e analista (todos têm o mesmo escopo neste cliente)
- [ ] Substitui o `verLogFechamento` atual, que lê de array em memória

### 6.5 — Bloqueio de escrita em competência fechada

O app já bloqueia a gravação do formulário quando o mês está fechado. Com fonte da verdade no servidor, o bloqueio precisa existir **no banco**, não só na tela.

- [ ] Trigger ou policy que rejeita UPDATE em `dados` quando `fechado = true`
- [ ] Exceção explícita para a própria transição de reabertura
- [ ] Mensagem clara na UI quando o servidor recusar

### 6.6 — Efeito sobre a cadeia de ICMS

A regra é: o saldo credor só passa de um mês para o outro quando o mês anterior está **fechado**. Ou seja, `icmsTransportar` de fevereiro depende do flag `fechado` de janeiro.

Reabrir janeiro muda fevereiro. Com múltiplos usuários isso pode acontecer enquanto outra pessoa trabalha em fevereiro.

- [ ] Ao reabrir uma competência, avisar explicitamente que as competências seguintes serão afetadas
- [ ] Recalcular e persistir a cadeia após reabertura, de forma explícita
- [ ] Registrar o recálculo no log

---

## Arquivos tocados

```
sql/005_fechamento_log.sql   # snapshot, motivo, trigger de bloqueio
src/data/repo.js             # fecharCompetencia, reabrirCompetencia, listarAuditoria
src/app.js                   # toggleFechamento, toggleFechamentoComp, drCalc, tela de auditoria
test/unit/snapshot.test.js
```

---

## Critério de saída

1. **Imutabilidade** — fechar um mês de Demais Regimes, anotar os 7 impostos, alterar uma alíquota global, reabrir o DRE do mês fechado: **números idênticos**.
2. **Competência aberta** no mesmo cenário reflete a alíquota nova.
3. **Identidade real** — fechar como usuário A; o log grava o `id` de A. Não existe caminho para gravar outro nome.
4. **Persistência do log** — fechar, recarregar a página, conferir que o histórico continua lá (hoje é zerado).
5. **Dois regimes** — a trilha funciona igual no Simples e no Demais Regimes.
6. **Justificativa** — reabrir sem preencher o motivo é recusado.
7. **Bloqueio no servidor** — tentar `update` em `dados` de lançamento fechado pelo console do Supabase → **erro**.
8. **Cadeia de ICMS** — fechar janeiro, conferir o saldo em fevereiro; reabrir janeiro, confirmar o aviso e o recálculo de fevereiro.

---

## Decisões tomadas na execução

### O arquivo virou `sql/007_fechamento.sql`

O plano dizia `005_fechamento_log.sql`. Os números 005 e 006 já tinham sido
gastos (`005_lint_endpoints`, `006_exclusao`), e renumerar migration já
aplicada é pior do que a numeração ficar fora do texto do plano.

### A trilha ficou somente-leitura para quem usa o sistema

A policy `log_all` da fase 01 era `for all`: qualquer analista podia dar
UPDATE ou DELETE na própria trilha pelo PostgREST. Virou SELECT, e a escrita
passou a ser exclusividade das funções `security definer`. Não estava no
plano — sem isso o critério 4 seria decorativo, porque um log que o auditado
reescreve não prova nada.

### `empresa_id`, `ano` e `mes` foram denormalizados no log

A tela de auditoria filtra por empresa e por período. Buscar isso por join com
`lancamentos` faria a trilha herdar o filtro de soft delete da outra tabela, e
o histórico de uma empresa excluída sumiria do relatório — que é justamente
quando alguém vai querer consultá-lo. Pelo mesmo motivo o FK deixou de ser
`on delete cascade`.

### "Recalcular e persistir a cadeia" (6.6) perdeu a segunda metade

Não há o que persistir. Desde a 5.8 os campos derivados de ICMS
(`icmsSaldoAnt`, `icmsTransportar`, `temApurICMS`) vivem só em memória e são
descartados pelo mapper na gravação — foi essa mudança que fez o "renderizar
grava" parar de acontecer. Persistir agora reintroduziria o defeito que a
fase anterior removeu. A reabertura recalcula a cadeia na hora, avisa quais
competências serão afetadas e registra o evento no log.

### Meses fechados antes desta fase: ficou o caminho que não inventa história

O item 6.1 mandava confirmar com o contador e não escolher sozinho. Foi
implementado o comportamento reversível — recalcular pela tabela vigente e
**marcar "sem snapshot" na tela** — e a decisão está registrada, com as três
alternativas e o custo de cada uma, em
[`docs/10-debitos-conhecidos.md`](10-debitos-conhecidos.md), item 1.7.
Semear snapshot retroativo grava como fato uma suposição sobre número fiscal;
isso não se faz sem quem responde pelo número.

### A regra que decide número saiu do `app.js`

`src/data/fechamento.js` guarda, como funções puras, as duas decisões da fase
que mudam valor na tela: de onde vêm as alíquotas de um lançamento e quais
competências dependem de uma reabertura. Mesmo motivo da apuração de ICMS na
fase 05 — `app.js` não carrega fora do navegador, e regra que decide número
fiscal sem teste é regra que muda sozinha.

---

## Riscos

| Risco | Mitigação |
|---|---|
| Lançamentos fechados sem snapshot | Decidir com o contador antes de implementar (item 6.1). Não escolher sozinho — muda número histórico. |
| Trigger de bloqueio impedir a própria reabertura | Testar a transição nos dois sentidos antes de aplicar em produção. |
| Reabertura em cascata na cadeia de ICMS surpreender o usuário | Aviso explícito antes de confirmar, listando as competências afetadas. |
| Log crescer sem limite | Volume real é baixo (15 pessoas, ~200 empresas, 12 meses). Índice por `lancamento_id` e por data resolve. |
