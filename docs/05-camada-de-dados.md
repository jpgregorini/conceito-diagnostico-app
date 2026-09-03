# 05 — Camada de Dados

**Estimativa:** 16-20h · **Depende de:** 04 · **Destrava:** 06, 07, 10

> **Gargalo do projeto.** Maior fase, maior risco. Se passar de 24h, parar e reavaliar a estratégia antes de continuar.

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

- [ ] Cliente Supabase único, configurado pelo build
- [ ] Wrapper de erro que traduz falha de rede e de RLS em mensagem de domínio

### 5.2 — `src/data/mapper.js`

Conversão entre o modelo do app e as linhas do Postgres. Fica isolado porque é onde mora a maior parte das armadilhas.

- [ ] `empresaToRow` / `rowToEmpresa` — cuidado com o catch-all de cadastro em `jsonb`
- [ ] `lancamentoToRow` / `rowToLancamento`
- [ ] **Atenção à convenção de mês:** o app usa chave `"AAAA-MM"` com mês **1-based**; o schema usa coluna `mes` **0-based**. A conversão precisa estar em um único lugar e ser testada nas bordas (janeiro e dezembro).
- [ ] **Dois formatos de lançamento no mesmo jsonb.** Simples usa `receitas`, `outrasDespesas`, `inssProLabore`. Demais Regimes usa `receita`, `outrasDespesas2/3`, `inssPatronal`. Não há discriminador no lançamento — o formato só é inferível pelo `regimeFiscal` da empresa. Registrar isso no mapper de forma explícita.

### 5.3 — `src/data/repo.js` — Repository

Único lugar do código com `supa.from(...)`.

- [ ] `listarEmpresas`, `obterEmpresa`, `salvarEmpresa`, `excluirEmpresa`
- [ ] `listarLancamentos(empresaId, ano)`, `salvarLancamento`, `excluirLancamento`
- [ ] `listarTributos`, `salvarTributos`
- [ ] Todo SELECT filtra `.is('excluido_em', null)`
- [ ] Escrita por **delta**, não varredura completa

### 5.4 — C3: identificadores válidos

- [ ] `uid()` passa a usar `crypto.randomUUID()`
- [ ] IDs legados são convertidos na migração (fase 07), não em runtime
- [ ] Validador de UUID no `repo` que rejeita id fora do formato antes de chegar ao banco

### 5.5 — A5: exclusão que funciona

- [ ] `excluirEmpresa` marca `excluido_em`, não apaga
- [ ] O mesmo para lançamento
- [ ] Preserva histórico contábil e permite desfazer

### 5.6 — A6: concorrência

O modelo hoje é last-write-wins silencioso: todo `save()` reescreve tudo.

- [ ] Cada entidade carrega `atualizado_em` como token de versão
- [ ] Update condicionado: `.eq('id', id).eq('atualizado_em', versaoLocal)`; zero linhas afetadas significa conflito
- [ ] `ConflictError` abre modal: "Outro usuário alterou este lançamento. Recarregar?"
- [ ] **Sem merge automático.** Com 10-15 pessoas e edição concorrente rara, avisar é suficiente e é honesto.

### 5.7 — A1: tributos saem do navegador

- [ ] `db.config.impostos` passa a vir de `config_tributos` (tabela criada na fase 03)
- [ ] Cache em memória por sessão; invalidar ao salvar
- [ ] Tela de cadastro de impostos escreve no banco, restrita a admin

### 5.8 — R2: `recalcSaldoICMS` deixa de mutar durante o render

Hoje `recalcSaldoICMS` escreve `icmsSaldoAnt`, `icmsTransportar` e `temApurICMS` **no objeto persistido**, e é chamada de dentro de `drCalcComp`, `viewDemaisHistorico` e `viewDemaisLancamento` — ou seja, **durante a renderização**. `drRecalc` grava cada tecla digitada direto no `db` antes de "Salvar". O botão Salvar é decorativo e o que está na tela diverge do que está gravado até que qualquer ação dispare um `save()`.

Isso é incompatível com fonte da verdade no servidor.

- [ ] Transformar em função pura: recebe os lançamentos do ano, devolve os valores calculados
- [ ] Persistência vira passo explícito
- [ ] Fronteira transacional clara: rascunho em memória, gravação no comando do usuário
- [ ] **Preservar a regra de negócio exatamente:** o saldo só passa de um mês para o outro quando o mês anterior está fechado, projeta apenas uma competência à frente, e a primeira apuração usa o saldo de implantação do cadastro. Atravessa o ano (janeiro lê dezembro do ano anterior).

### 5.9 — R4: `dirty` e flush

`dirty` é marcado no formulário de lançamento e só é limpo em `saveLanc`. Se o usuário edita janeiro, navega para março e fecha a aba, o `beforeunload` grava **em março** com os campos do DOM atual.

- [ ] Limpar `dirty` ao trocar de competência, empresa ou aba
- [ ] Flush em `visibilitychange` (mais confiável que `beforeunload`)
- [ ] Confirmação de saída quando há alteração não salva

### 5.10 — Substituir os 48 pontos de acesso

- [ ] Trocar acesso direto a `db.*` por chamadas ao repo, um grupo de cada vez
- [ ] Commit por grupo, não tudo de uma vez
- [ ] Depois de cada grupo: build, navegar as telas afetadas, seguir

---

## Arquivos tocados

```
src/data/client.js       # novo
src/data/mapper.js       # novo
src/data/repo.js         # novo
src/app.js               # 48 pontos de acesso, 19 save(), recalcSaldoICMS, dirty
test/unit/mapper.test.js
test/unit/icms.test.js   # regra do saldo credor
```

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

## Riscos

| Risco | Mitigação |
|---|---|
| **Estourar a estimativa** | 48 pontos mapeados. Commit por grupo. Passando de 24h, parar e reavaliar — não empurrar. |
| Mapper errar a conversão de mês | Teste unitário nas bordas (janeiro e dezembro) antes de qualquer outra coisa. |
| Tornar `recalcSaldoICMS` pura alterar número | Teste de regressão comparando saída antiga e nova sobre o mesmo conjunto de lançamentos, antes de trocar. |
| Os dois formatos de lançamento se misturarem | Mapper explícito por regime; nunca inferir pelo conteúdo do jsonb. |
| Modal de conflito irritar em uso normal | Só dispara em divergência real de versão. Se aparecer sem concorrência, é bug no carimbo `atualizado_em`. |
| Monolito residual resistir à extração | Extrair mais um módulo pontual. **Não** virar big bang no meio da fase. |
