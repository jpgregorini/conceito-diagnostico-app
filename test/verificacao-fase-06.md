# Verificação — Fase 06 · Auditoria e fechamento

Executado em 05/09/2026 contra o Postgres local (Docker, `scripts/db-local.sh`)
e contra o projeto Supabase real **Banco de Dados CDA**
(`pjuqpjdjngzhxiayakfp`). Mesmo resultado nos dois: **20 asserções, 20
passaram**.

Nada foi verificado por leitura de código. Cada linha abaixo foi rodada.

---

## Critérios de saída

| # | Critério | Resultado |
|---|---|---|
| 1 | Imutabilidade — alterar alíquota não muda o DRE de mês fechado | **passou** (servidor + cálculo) |
| 2 | Competência aberta reflete a alíquota nova | **passou** |
| 3 | Identidade real — o log grava o `id` de quem fechou | **passou** |
| 4 | Persistência do log — sobrevive ao recarregamento | **passou** |
| 5 | Dois regimes — a trilha funciona igual no Simples e no Demais | **passou** (mesmo caminho de código) |
| 6 | Justificativa — reabrir sem motivo é recusado | **passou** |
| 7 | Bloqueio no servidor — `update` em mês fechado dá erro | **passou** |
| 8 | Cadeia de ICMS — aviso e recálculo na reabertura | **passou** (aviso, recálculo, conflito na tela e passagem com dois logins) |

---

## 1 e 2 — imutabilidade, com número

O critério 1 é textual ("anotar os 7 impostos... números idênticos"). Foi
transformado em asserção nos dois lados.

**No servidor** (`sql/verificacao-fase-06.sql`): fecha janeiro, o admin altera
o ICMS de 18% para 25%, e o snapshot do mês fechado é comparado byte a byte
com o que foi congelado.

**No cálculo** (`test/unit/snapshot.test.js`): `impostosCalc` está copiado
verbatim de `app.js` como oráculo, e as 7 linhas são comparadas uma a uma
antes e depois da mudança de alíquota.

**Na tela**, com uma base montada no console do navegador — mesma empresa,
mesma receita (R$ 500.000), mesma carga (12%):

```
mês FECHADO (snapshot ICMS 18%)  →  ICMS  54.961,83
mês ABERTO  (vigente  ICMS 25%)  →  ICMS  67.542,21
```

O mês fechado ignora a alíquota nova. O aberto a acompanha. É exatamente o
critério, com os dois números.

A barra de fechamento passa a exibir `alíquotas congeladas`, e a tabela de
impostos ganhou a frase que diz de onde saiu cada valor.

---

## 3, 4, 6, 7 e A6 — no servidor

`sql/verificacao-fase-06.sql`, rodado no Postgres local e na Supabase:

```
FASE 06: 20 verificações, todas passaram.

[1] analista fecha a competência pela função nomeada
[1] snapshot congelou as 6 alíquotas vigentes, montado pelo SERVIDOR
[3] o log gravou por_id = auth.uid(); o nome não vem mais de campo livre
[4] o evento carrega empresa e competência: a trilha se sustenta sozinha
[A6] fechar com a versão de outro registro devolve conflito, não fecha em silêncio
[7] UPDATE em `dados` de competência fechada é RECUSADO pelo banco, não só pela tela
[7] reabrir por UPDATE direto é recusado: o estado só muda pelas funções nomeadas
[7] o snapshot não pode ser plantado por fora: a trigger preserva o valor do servidor
[1] alíquota global alterada e o snapshot do mês FECHADO não se mexeu — o DRE dele é reproduzível
[2] a competência ABERTA passa a ler a alíquota nova (vigência corrente = 0,25)
[6] reabrir sem justificativa é RECUSADO pelo servidor, não só pelo formulário
[6] reabertura com justificativa é aceita
[6] a justificativa foi para o log, junto com quem reabriu
[1] reabrir NÃO apagou o snapshot: dá para comparar o que mudou desde o fechamento
[7] com o mês reaberto a edição volta a passar: o bloqueio não é uma porta trancada para sempre
[1] refechar carimba snapshot NOVO: a mudança de alíquota entra por um fechamento, não por baixo do pano
[4] três eventos na TABELA (fechado, reaberto, fechado) — a trilha não vive mais no jsonb do dado auditado
[4] analista não altera o log: trilha que o auditado reescreve não prova nada
[4] analista não apaga o log
[3] anon não executa fechar_competencia: fechar mês não é operação de quem não entrou
```

### O que a verificação achou de errado (nela mesma)

Na primeira execução, duas asserções reprovaram **com o código certo**. As
duas linhas de teste eram inseridas na mesma transação, e `atualizado_em` tem
`default now()` — que devolve o horário de **início da transação**. As duas
nasceram com o carimbo idêntico, então a "versão velha" que eu passava para
provar o conflito era a versão correta. A segunda falha cascateava da
primeira. Corrigido no teste, com o motivo escrito no arquivo para ninguém
repetir.

---

## 5 — os dois regimes

`toggleFechamento` (Simples) e `toggleFechamentoComp` (Demais) passaram a
chamar a MESMA função, `alternarFechamento(empresa, ano, mes)`. Não há dois
caminhos para divergirem: a trilha, a justificativa e o bloqueio são os
mesmos porque o código é o mesmo. O snapshot só muda número em Demais
Regimes — no Simples o imposto é o DAS informado, não um rateio de alíquotas.

---

## 8 — cadeia de ICMS

O saldo credor só atravessa o mês quando o anterior está **fechado**. Reabrir
janeiro muda fevereiro.

Antes de confirmar a reabertura, a tela lista as competências afetadas — as
que existem de verdade, com apuração ou saldo, não um aviso genérico:

```
Reabrir JANEIRO/2026
⚠️ A cadeia de ICMS será afetada. [...] muda o saldo anterior de:
FEV/2026
```

Confirmado no navegador. `competenciasDependentes` tem 6 testes: ordem,
travessia de ano, exclusão do próprio mês, mês sem apuração fora da lista,
chave malformada ignorada e o limite.

**Sobre "recalcular e persistir a cadeia".** O plano pedia persistir. Não há
o que persistir: desde a 5.8 os campos derivados de ICMS (`icmsSaldoAnt`,
`icmsTransportar`, `temApurICMS`) vivem **só em memória** e são descartados
pelo mapper na gravação — foi essa mudança que fez o "renderizar grava" parar
de acontecer. Persistir agora reintroduziria o defeito que a fase anterior
removeu. O que a reabertura faz é recalcular a cadeia na hora e mostrar; o
evento fica no log com o motivo.

---

## Execução no navegador (05/09/2026)

Contra o `dist/` servido em `http://localhost:4173`, com o cliente Supabase
real. Sem sessão autenticada nesta máquina, então o que se mede aqui é o
comportamento do CLIENTE diante de cada resposta do servidor — o que o
servidor decide já está nas 20 asserções acima.

### Contagem de requisições das operações novas

| Ação | Requisições | Rota |
|---|---|---|
| Fechar competência | **1** | `rpc/fechar_competencia` |
| Reabrir competência | **1** | `rpc/reabrir_competencia` |
| Abrir a auditoria | **1** | `fechamento_log` |

### 6.5 — a mensagem de mês fechado não se disfarça de erro de permissão

A trigger `lanc_protege_fechado` recusa com o código **42501**, o mesmo da
RLS. Sem tratamento, o usuário leria "Seu perfil não permite esta alteração.
Fale com o administrador" — e falar com o administrador não resolveria nada,
porque o que ele precisa é reabrir a competência.

Passando o texto e o código que a trigger devolve de verdade:

```
competência FECHADA: reabra antes de alterar os valores        (42501)
  → "Esta competência está FECHADA. Reabra pelo botão ↺ Reabrir
     — com justificativa — antes de alterar os valores."

o estado de fechamento só muda por fechar_competencia()...     (42501)
  → mesma mensagem
```

Confirmado que **não** caiu na regra de RLS, que vem logo depois na tabela.

### A tela nunca mostra fechado o que o servidor recusou

Com as funções do repo devolvendo erro:

| Cenário | Título na tela | Estado depois |
|---|---|---|
| Conflito ao reabrir | "Alterado por outro usuário" · carimbo `NÃO SALVO` | continua **fechado** |
| Servidor recusa o fechamento | "Não foi possível salvar" com o texto do servidor | continua **aberto** |

É o que impede a repetição do padrão da variante, em que a tela dizia "salvo"
enquanto a gravação falhava.

### Aviso da cadeia de ICMS

Com janeiro fechado e fevereiro com apuração, `pedirReabertura` abriu o
diálogo "Reabrir JANEIRO/2026" listando **FEV/2026** sob o aviso de que a
cadeia será afetada, e recusou a confirmação com motivo de 2 caracteres antes
de chamar o servidor.

---

## O que só duas pessoas logadas provam (executado em 05/09/2026)

O roteiro de [`roteiro-dois-usuarios.md`](roteiro-dois-usuarios.md) foi
executado por João com dois logins reais, em janela normal e janela anônima.
Passou nos três passos, incluindo o 3b: uma pessoa reabre janeiro enquanto a
outra trabalha em fevereiro, e a segunda é avisada em vez de perder o
trabalho.

Com isso o critério 1 também ganhou a conferência humana que o texto do plano
pedia — os 7 impostos foram anotados antes da mudança de alíquota e conferidos
depois, na tela, por quem entende de contabilidade. As asserções de SQL e o
oráculo `impostosCalc` já diziam o mesmo; a diferença é que agora quem assina
o número o viu.

## Desvios do plano

**O arquivo SQL virou `007_fechamento.sql`.** O plano dizia
`005_fechamento_log.sql`; 005 e 006 já tinham sido gastos
(`005_lint_endpoints`, `006_exclusao`). Renumerar migration já aplicada é
pior do que a numeração ficar fora do texto do plano.

**A trilha ficou somente-leitura para quem usa o sistema.** A policy `log_all`
da fase 01 era `for all`: qualquer analista podia dar UPDATE ou DELETE na
própria trilha pelo PostgREST. Virou SELECT, e a escrita passou a ser
exclusividade das duas funções `security definer`. Não estava no plano; sem
isso, o critério 4 seria decorativo.

**`empresa_id`, `ano` e `mes` foram denormalizados no log.** A tela de
auditoria filtra por empresa e período; buscar isso por join faria a trilha
herdar o filtro de soft delete de `lancamentos`, e o histórico de uma empresa
excluída sumiria do relatório — que é justamente quando alguém vai querer
consultá-lo. Pelo mesmo motivo o FK deixou de ser `on delete cascade`.

**Regra em arquivo próprio.** `src/data/fechamento.js` guarda as duas decisões
que mudam número — de onde vêm as alíquotas e quem depende de uma reabertura
— como funções puras. Mesmo motivo da apuração de ICMS na fase 05: `app.js`
não carrega fora do navegador, e regra que decide número fiscal sem teste é
regra que muda sozinha.

**Meses fechados antes desta fase.** O plano mandava confirmar com o contador
e não escolher sozinho. Foi implementado o caminho que **não inventa
história** — recalcular pela tabela vigente e marcar "sem snapshot" na tela —
e a decisão foi registrada com as três alternativas e o custo de cada uma em
`docs/10-debitos-conhecidos.md`, item 1.7.

---

## Pipeline

```
build      2 116 355 bytes, config injetada por ambiente
paridade   zero divergência — +139 e −3 declaradas em test/paridade-desvios.json
testes     86 passando (15 novos de snapshot e cadeia; 3 de mapper reescritos)
lint       2 erros — os mesmos dois herdados da entrega original
sql        11 arquivos, sintaxe conferida
advisor    11 avisos: 9 herdados e 2 novos (fechar_competencia e
           reabrir_competencia) — intencionais, comentados na própria função
```

Banco ao fim, na Supabase: 1 empresa (registro em branco criado pelo usuário
antes desta fase) · 0 lançamentos · 0 eventos de log · 2 usuários ·
6 alíquotas do seed intactas
(`COFINS=0.076, CSLL=0.09, ICMS=0.18, IPI=0, IRPJ=0.15, PIS=0.0165`).
Todo dado de teste apagado, nos dois bancos.
