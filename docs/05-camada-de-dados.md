# 05 — Camada de Dados

**Estimativa:** 16-20h · **Depende de:** 04 · **Destrava:** 06, 07, 10

> **Gargalo do projeto.** Maior fase, maior risco. Se passar de 24h, parar e reavaliar a estratégia antes de continuar.

> **Concluída em 04/09/2026.** Os 9 critérios de saída fecharam — os quatro
> que dependiam do navegador foram executados em 05/09 e a passagem com duas
> pessoas gravando ao mesmo tempo foi executada pelo cliente no mesmo dia
> ([`test/roteiro-dois-usuarios.md`](../test/roteiro-dois-usuarios.md)). O
> registro está em
> [`test/verificacao-fase-05.md`](../test/verificacao-fase-05.md).
>
> Duas coisas mudaram em relação ao plano, e estão registradas abaixo em
> **Decisões tomadas na execução**: a exclusão precisou de uma migration nova
> (furo da fase 03) e a restauração de backup pela tela foi desativada.

---

## Objetivo

Trocar o `localStorage` pelo Supabase como fonte da verdade, com identificadores válidos, exclusão que funciona e detecção de edição concorrente.

---

## Por que não dá para consertar o sync existente

O scaffold da variante (`supaLoadAll`, `supaSyncAll`, `_cadastroExtra`) tem quatro defeitos que se somam:

| Defeito | Efeito |
|---|---|
| `uid()` gera `'e'+base36`, `empresas.id` é `uuid` | **Todo upsert falha.** O erro morre num `catch{console.error}` e o usuário lê "Salvo local". Nunca funcionou uma vez. |
| Upsert-only, sem DELETE | Empresa excluída ressuscita no próximo carregamento |
| `db.config` não é sincronizado | A tabela de alíquotas — que é entrada de cálculo — fica só no navegador |
| Loop serial de upserts a cada `save()` debounced | Com 200 empresas × 12 meses, ~2400 round-trips por gravação |

Some-se que `supaLoadAll` reconstrói o histórico de fechamento com `log:[]`, **destruindo a trilha a cada carga**.

---

## Superfície medida

| Item | Quantidade |
|---|---|
| Acessos diretos a `db.*` em `app.js` | 48 (25 `db.config`, 23 `db.empresas`) |
| Chamadas a `save()` | 19 |
| Escritas diretas em `db.empresas` | 8 (`push`, `filter`) |

---

## Tarefas

### 5.1 — `src/data/client.js`

- [x] Cliente Supabase único, configurado pelo build
- [x] Wrapper de erro que traduz falha de rede e de RLS em mensagem de domínio

### 5.2 — `src/data/mapper.js`

Conversão entre o modelo do app e as linhas do Postgres. Fica isolado porque é onde mora a maior parte das armadilhas.

- [x] `empresaToRow` / `rowToEmpresa` — cuidado com o catch-all de cadastro em `jsonb`
- [x] `lancamentoToRow` / `rowToLancamento`
- [x] **Atenção à convenção de mês:** o app usa chave `"AAAA-MM"` com mês **1-based**; o schema usa coluna `mes` **0-based**. A conversão precisa estar em um único lugar e ser testada nas bordas (janeiro e dezembro).
- [x] **Dois formatos de lançamento no mesmo jsonb.** Simples usa `receitas`, `outrasDespesas`, `inssProLabore`. Demais Regimes usa `receita`, `outrasDespesas2/3`, `inssPatronal`. Não há discriminador no lançamento — o formato só é inferível pelo `regimeFiscal` da empresa. Registrar isso no mapper de forma explícita.

### 5.3 — `src/data/repo.js` — Repository

Único lugar do código com `supa.from(...)`.

- [x] `listarEmpresas`, `obterEmpresa`, `salvarEmpresa`, `excluirEmpresa`
- [x] `listarLancamentos(empresaId, ano)`, `salvarLancamento`, `excluirLancamento`
- [x] `listarTributos`, `salvarTributos`
- [x] Todo SELECT filtra `.is('excluido_em', null)`
- [x] Escrita por **delta**, não varredura completa

### 5.4 — C3: identificadores válidos

- [x] `uid()` passa a usar `crypto.randomUUID()`
- [x] IDs legados são convertidos na migração (fase 07), não em runtime
- [x] Validador de UUID no `repo` que rejeita id fora do formato antes de chegar ao banco

### 5.5 — A5: exclusão que funciona

- [x] `excluirEmpresa` marca `excluido_em`, não apaga
- [x] O mesmo para lançamento
- [x] Preserva histórico contábil e permite desfazer

### 5.6 — A6: concorrência

O modelo hoje é last-write-wins silencioso: todo `save()` reescreve tudo.

- [x] Cada entidade carrega `atualizado_em` como token de versão
- [x] Update condicionado: `.eq('id', id).eq('atualizado_em', versaoLocal)`; zero linhas afetadas significa conflito
- [x] `ConflictError` abre modal: "Outro usuário alterou este lançamento. Recarregar?"
- [x] **Sem merge automático.** Com 10-15 pessoas e edição concorrente rara, avisar é suficiente e é honesto.

### 5.7 — A1: tributos saem do navegador

- [x] `db.config.impostos` passa a vir de `config_tributos` (tabela criada na fase 03)
- [x] Cache em memória por sessão; invalidar ao salvar
- [x] Tela de cadastro de impostos escreve no banco, restrita a admin

### 5.8 — R2: `recalcSaldoICMS` deixa de mutar durante o render

Hoje `recalcSaldoICMS` escreve `icmsSaldoAnt`, `icmsTransportar` e `temApurICMS` **no objeto persistido**, e é chamada de dentro de `drCalcComp`, `viewDemaisHistorico` e `viewDemaisLancamento` — ou seja, **durante a renderização**. `drRecalc` grava cada tecla digitada direto no `db` antes de "Salvar". O botão Salvar é decorativo e o que está na tela diverge do que está gravado até que qualquer ação dispare um `save()`.

Isso é incompatível com fonte da verdade no servidor.

- [x] Transformar em função pura: recebe os lançamentos do ano, devolve os valores calculados
- [x] Persistência vira passo explícito
- [x] Fronteira transacional clara: rascunho em memória, gravação no comando do usuário
- [x] **Preservar a regra de negócio exatamente:** o saldo só passa de um mês para o outro quando o mês anterior está fechado, projeta apenas uma competência à frente, e a primeira apuração usa o saldo de implantação do cadastro. Atravessa o ano (janeiro lê dezembro do ano anterior).

### 5.9 — R4: `dirty` e flush

`dirty` é marcado no formulário de lançamento e só é limpo em `saveLanc`. Se o usuário edita janeiro, navega para março e fecha a aba, o `beforeunload` grava **em março** com os campos do DOM atual.

- [x] Limpar `dirty` ao trocar de competência, empresa ou aba
- [x] Flush em `visibilitychange` (mais confiável que `beforeunload`)
- [x] Confirmação de saída quando há alteração não salva

### 5.10 — Substituir os 48 pontos de acesso

- [x] Trocar acesso direto a `db.*` por chamadas ao repo, um grupo de cada vez
- [x] Commit por grupo, não tudo de uma vez
- [x] Depois de cada grupo: build, navegar as telas afetadas, seguir

---

## Arquivos tocados

```
src/data/client.js          # novo — cliente único, erros de domínio
src/data/mapper.js          # novo — app <-> Postgres
src/data/icms.js            # novo (não previsto) — apuração pura
src/data/repo.js            # novo — único ponto com supa.from()
src/app.js                  # 48 pontos de acesso, 19 save(), recalcSaldoICMS, dirty
src/auth/session.js         # passou a delegar o cliente a data/client.js
src/auth/ui.js              # bootApp hidrata do servidor; logout limpa a base
src/auth/guard.js           # ação `tributos` é de admin
src/index.html              # saiu o botão "Desfazer restauração"
sql/006_exclusao.sql        # novo (não previsto) — ver Decisões
sql/verificacao-fase-05.sql # novo — critérios de servidor como asserção
scripts/build.mjs           # FONTES_APP
scripts/check-parity.mjs    # marcador do bloco; adições revogadas
eslint.config.mjs           # globais da camada de dados
test/unit/mapper.test.js
test/unit/icms.test.js      # regra do saldo credor
test/verificacao-fase-05.md
```

**`src/data/icms.js` não estava no plano.** A tarefa 5.8 dizia "transformar em
função pura", e o plano deixava `recalcSaldoICMS` em `app.js`. Só que `app.js`
não é carregável fora do navegador — a regra ficaria sem teste, e o teste de
regressão era justamente o que a tabela de riscos exigia. O arquivo mora em
`src/data/` porque o motivo de ele existir é de persistência: é o que tira do
dado gravado aquilo que nunca deveria ter sido gravado.

---

## Critério de saída

1. **Sem `localStorage` como fonte.** `grep -c "localStorage" src/app.js` só encontra usos de conveniência de UI, nenhum de dado de negócio.
2. **C3** — criar empresa, conferir no Supabase que a linha existe com `id` UUID. Sem erro no console.
3. **A5** — excluir empresa, recarregar, confirmar que não voltou; conferir `excluido_em` preenchido no banco.
4. **A6** — dois navegadores autenticados na mesma competência; salvar nos dois. O segundo recebe modal de conflito. **Nenhum dado se perde em silêncio.**
5. **A1** — admin altera uma alíquota; outro usuário recarrega e vê o novo valor. Analista não consegue alterar.
6. **R2** — abrir a tela de Demais Regimes e navegar sem salvar; conferir no banco que nada foi gravado. Salvar explicitamente e conferir que gravou.
7. **Regra do ICMS preservada** — teste unitário: mês anterior fechado propaga o saldo; aberto não propaga; janeiro lê dezembro do ano anterior; implantação semeia a primeira competência.
8. **R4** — editar janeiro, navegar para março, fechar a aba: janeiro não é corrompido e março não recebe dado alheio.
9. **Performance** — salvar uma empresa dispara um punhado de requisições, não centenas.

---

## Decisões tomadas na execução

### O `db` virou cache em memória, não sumiu

O app renderiza de forma **síncrona**: `render()` monta HTML lendo `db.empresas`
direto, em 48 pontos. Transformar cada leitura em `await` significaria
reescrever as 12 telas — big bang no meio da fase, exatamente o que a tabela
de riscos manda evitar.

Em vez disso, `db` passou a ser um cache hidratado do servidor no login (três
requisições: empresas, lançamentos, alíquotas). O que mudou é a **escrita**:
nada mais é gravado por efeito colateral de render, e cada gravação é uma
chamada explícita ao repo, de uma linha. A fonte da verdade é o servidor; o
`localStorage` deixou de guardar dado de negócio.

### A exclusão precisou de uma migration nova (006)

O soft delete escrito como `update ... set excluido_em` falha para o analista
com `42501: new row violates row-level security policy`. Num UPDATE, o
Postgres exige que a linha NOVA continue visível pelas policies de SELECT de
quem escreveu — e `empresas_select` filtra `excluido_em is null`.

É um furo do desenho da fase 03 que nunca apareceu porque nada escrevia soft
delete até agora. Corrigido em `sql/006_exclusao.sql`, com a exclusão virando
função nomeada `security definer`. Registrado também em
[`03-schema-e-rls.md`](03-schema-e-rls.md).

### Restaurar backup pela tela foi desativado

Enquanto a base vivia no navegador de uma pessoa, "substituir os dados atuais"
afetava só ela. Com a base compartilhada por 10-15 pessoas, restaurar um
arquivo de ontem apagaria o trabalho de todos, sem trilha e sem desfazer — o
ponto de retorno em `localStorage` não alcança o servidor.

Importar base completa é a **fase 07**, que tem dry-run, relatório de paridade
e conversão dos ids legados. O botão passou a explicar isso. **Exportar backup
continua** — é o que o escritório usa no dia a dia.

### A tela de alíquotas ficou somente leitura para analista

O plano dizia "tela de cadastro de impostos escreve no banco, restrita a
admin". Esconder a tela deixaria o analista sem saber com que alíquota o DRE
dele foi calculado. Ela abre para todos, editável só para admin — a RLS
(`config_tributos_write`) é quem decide de verdade.

---

## Riscos

| Risco | Mitigação |
|---|---|
| **Estourar a estimativa** | 48 pontos mapeados. Commit por grupo. Passando de 24h, parar e reavaliar — não empurrar. |
| Mapper errar a conversão de mês | Teste unitário nas bordas (janeiro e dezembro) antes de qualquer outra coisa. |
| Tornar `recalcSaldoICMS` pura alterar número | Teste de regressão comparando saída antiga e nova sobre o mesmo conjunto de lançamentos, antes de trocar. |
| Os dois formatos de lançamento se misturarem | Mapper explícito por regime; nunca inferir pelo conteúdo do jsonb. |
| Modal de conflito irritar em uso normal | Só dispara em divergência real de versão. Se aparecer sem concorrência, é bug no carimbo `atualizado_em`. |
| Monolito residual resistir à extração | Extrair mais um módulo pontual. **Não** virar big bang no meio da fase. |
