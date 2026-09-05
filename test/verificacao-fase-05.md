# Verificação — Fase 05 · Camada de dados

> **9 de 9 critérios fechados.** Os quatro que dependiam do navegador foram
> executados em 05/09/2026 — ver **Execução no navegador (05/09)** no fim do
> arquivo. A passagem com duas pessoas gravando ao mesmo tempo foi executada
> pelo cliente em 05/09/2026, seguindo
> [`test/roteiro-dois-usuarios.md`](roteiro-dois-usuarios.md), e passou.

Executado em 04/09/2026 contra o Postgres local (Docker, `scripts/db-local.sh`)
e contra o projeto Supabase real **Banco de Dados CDA**
(`pjuqpjdjngzhxiayakfp`).

Nada foi verificado por leitura de código. Cada linha abaixo foi rodada.

---

## Critérios de saída

| # | Critério | Resultado |
|---|---|---|
| 1 | Sem `localStorage` como fonte de dado de negócio | **passou** |
| 2 | C3 — empresa nova grava com `id` UUID, sem erro no console | **passou** (servidor + tela) |
| 3 | A5 — excluir, recarregar, não volta; `excluido_em` preenchido | **passou** |
| 4 | A6 — duas sessões na mesma competência; a segunda recebe conflito | **passou** (servidor + tela + dois navegadores) |
| 5 | A1 — admin altera alíquota, analista não | **passou** |
| 6 | R2 — navegar em Demais Regimes não grava nada no banco | **passou** |
| 7 | Regra do ICMS preservada | **passou** |
| 8 | R4 — editar janeiro, ir para março, fechar a aba | **passou** |
| 9 | Performance — salvar dispara um punhado de requisições | **passou** |

---

## 1 — `localStorage` deixou de ser fonte

```
$ grep -n "localStorage" src/app.js
21: * `load()` lia `localStorage` e `save()` reescrevia a base inteira a cada
25: * O `localStorage` não guarda mais dado de negócio. O que sobrou dele no
```

Só comentário. As duas funções que tocavam a chave `diagnosticoSimplesDB_v1`
— `load()` e `gravar()` — não existem mais, e a própria constante `DB_KEY` foi
removida. Está declarado em `test/paridade-desvios.json`, fase 05.

Os usos que sobraram em `src/` são de interface e de sessão, não de dado de
negócio:

| Arquivo | Uso |
|---|---|
| `src/auth/session.js` | apaga a chave da sessão no logout |
| `src/security/backup.js` | ponto de retorno do backup (fase 02) — agora descartado no boot |

**O verificador de paridade dependia disso sem saber.** `extrairApp()` achava
o bloco de script do app procurando `diagnosticoSimplesDB_v1`. Com a chave
fora, ele passou a encontrar o bloco por acidente, pela chave do snapshot de
backup. O marcador virou `function impostosCalc(` — regra de cálculo, que
existe nos dois lados e não some sem alguém perceber.

---

## 2, 3, 4, 5 e 7 — no servidor

`sql/verificacao-fase-05.sql` roda os critérios decididos no servidor como
asserções, simulando analista e admin com `set local role authenticated` mais
`request.jwt.claims` — a mesma coisa que o PostgREST faz ao receber o JWT.

Rodado **duas vezes**: primeiro no Postgres local, depois na Supabase. Mesmo
resultado nos dois.

```
FASE 05: 19 verificações, todas passaram.

[2] C3 — id legado recusado pela coluna uuid; o repo agora barra antes (exigirUUID)
[2] C3 — empresa com id UUID gravada por analista
[mapper] dezembro grava mes=11; a chave do app '2026-12' é 1-based
[4] A6 — update com a versão carregada afeta 1 linha
[4] A6 — o carimbo AVANÇOU no update (trigger set_updated_at viva)
[4] A6 — update com versão VELHA afeta 0 linhas: é o conflito que o app avisa
[4] A6 — o dado da 1ª gravação sobreviveu; nada se perdeu
[5] A1 — analista bloqueado ao inserir alíquota
[5] A1 — analista não altera alíquota (0 linhas)
[5] A1 — analista LÊ as 6 alíquotas vigentes; a tabela saiu do navegador
[3] A5 — UPDATE direto de excluido_em é recusado para analista (42501). É por isso que a exclusão é função nomeada.
[3] A5 — analista exclui pela função excluir_empresa()
[3] A5 — empresa excluída some do SELECT do analista e NÃO ressuscita
[3] A5 — os lançamentos foram junto, sem virar órfãos
[3] A5 — admin ainda enxerga a linha excluída: o histórico contábil foi PRESERVADO
[3] A5 — admin restaura a empresa (restaurar_empresa)
[3] A5 — os lançamentos voltaram junto: a exclusão é reversível de verdade
[4] A6 — excluir com versão que não confere devolve 0: vira conflito, não exclusão silenciosa
[5] A1 — admin alterou a alíquota SEM reescrever o passado (vigência nova, antiga encerrada)
```

Critério 7 (regra do ICMS) é testado à parte, sem banco — ver a seção do
teste de regressão abaixo.

### O furo da fase 03 que apareceu aqui

O critério 3 quase reprovou. O soft delete que a fase 05 escreveu era um
`update` marcando `excluido_em`, exatamente como a fase 03 previu. Contra a
Supabase real ele falhou:

```
42501: new row violates row-level security policy for table "empresas"
```

A causa: num UPDATE, o Postgres não verifica só o `WITH CHECK` das policies
de UPDATE — a linha NOVA também precisa continuar visível pelas policies de
SELECT de quem escreveu. `empresas_select` é `... and excluido_em is null`,
então marcar a exclusão torna a linha invisível para o próprio analista, e o
comando inteiro é recusado. O admin passava, por causa de
`empresas_select_adm`.

Confirmado com um caso mínimo isolado, fora das tabelas do app:

```
update coluna comum: ok (1)
update que torna a linha INVISÍVEL ao SELECT FALHOU:
  new row violates row-level security policy for table "_rls_lab"
```

Nunca tinha aparecido porque a fase 03 criou a coluna e **nada escrevia soft
delete** até agora.

Correção em `sql/006_exclusao.sql`: a exclusão virou operação nomeada
(`excluir_empresa`, `excluir_lancamento`, `restaurar_empresa`), `security
definer`, com a checagem de papel dentro. O caminho descartado foi deixar o
analista enxergar linha excluída — seria afrouxar a RLS para fazer uma
escrita passar, e a garantia passaria a depender de todo SELECT do cliente
lembrar de filtrar.

A verificação mantém as duas asserções: a de que o `update` direto **é**
recusado (é o motivo de a 006 existir) e a de que a função funciona.

---

## 7 — a regra do saldo credor de ICMS não mudou

`recalcSaldoICMS` gravava três campos derivados dentro do objeto persistido e
era chamada de dentro do render. Virou função pura em `src/data/icms.js`.

O risco é óbvio: mexer nisso e mudar número fiscal em silêncio. O teste de
regressão executa **a implementação anterior, copiada verbatim** de `app.js`
no commit `c551c84`, e compara com a nova sobre a mesma base:

```
$ node --test test/unit/icms.test.js
✔ regressão: 40 bases geradas, um ano — número idêntico ao legado
✔ regressão: 40 bases geradas, três anos encadeados
✔ regra 1 — mês anterior FECHADO propaga o saldo
✔ regra 1 — mês anterior ABERTO não propaga
✔ regra 2 — projeta só UMA competência à frente
✔ regra 3 — implantação semeia a primeira competência
✔ regra 4 — janeiro lê dezembro do ano anterior
✔ regra 4 + regra 1 — dezembro ABERTO não atravessa o ano
✔ buraco de ano não arrasta saldo por cima de anos sem apuração
✔ apurar NÃO escreve no lançamento — era isso que gravava no render
✔ a ponte de memória escreve, e só ela
✔ o derivado escrito em memória não sobrevive ao mapper
12 pass, 0 fail
```

São 80 bases geradas com PRNG determinístico (mesma entrada em toda
execução — regressão com entrada variável não é regressão), 40 de um ano e
40 de três anos encadeados, cobrindo mês vazio, mês fechado, mês aberto,
ajustes manuais e implantação. Saída idêntica, campo por campo.

---

## Execução no navegador (05/09/2026)

Os quatro critérios que faltavam foram executados contra o `dist/` servido em
`http://localhost:4173`, com o **cliente Supabase real** e a rede real. Como
não há sessão autenticada nesta máquina, as respostas do servidor voltam 401
— e isso não afeta o que cada um destes critérios mede, porque os quatro são
sobre o COMPORTAMENTO DO CLIENTE: quantas requisições ele dispara, quando ele
dispara, e o que ele faz com a resposta. O que o servidor decide já está
provado em `sql/verificacao-fase-05.sql`.

O ponto de observação é duplo: `window.fetch` filtrado por `/rest/v1/` (conta
requisições de verdade) e um espião em cada função de escrita de
`src/data/repo.js` — que é o único arquivo do projeto com `supa.from(...)`,
então nenhuma escrita escapa dele.

### 9 — Performance

| Ação | Esperado | Medido | Rotas |
|---|---|---|---|
| Login (`carregarBase`) | 3 | **3** | `empresas`, `lancamentos`, `config_tributos` |
| Salvar lançamento | 1 | **1** | `lancamentos` |
| Salvar cadastro | 1 | **1** | `empresas` |
| Excluir empresa | 1 | **1** | `rpc/excluir_empresa` |
| Fechar competência | 1 | **1** | `rpc/fechar_competencia` |
| Reabrir competência | 1 | **1** | `rpc/reabrir_competencia` |
| Abrir a auditoria | 1 | **1** | `fechamento_log` |

O ponto de comparação é a variante entregue: um upsert por empresa e por
lançamento a cada `save()` debounced — ~2400 requisições por gravação com 200
empresas × 12 meses.

### 6 — R2: navegar e digitar não grava

Empresa de Lucro Real com janeiro e fevereiro preenchidos. Percorridas as
telas Painel → Anual → Lançamento, digitado em 4 campos do formulário, e
trocada a competência (com o aviso de saída aparecendo e sendo confirmado).

```
escritas no repo ......... []      (nenhuma)
requisições de rede ...... 0
receita gravada de janeiro 500000  (o que estava antes)
```

`db` em memória MUDOU, e mudou só onde devia. O diff, campo a campo:

```
campo de ENTRADA alterado ......... nenhum
derivados escritos em janeiro ..... icmsSaldoAnt, icmsTransportar, temApurICMS
meses materializados .............. 2026-03 a 2026-12, todos sem nenhum campo
derivados no row que iria ao banco  nenhum
```

Que é exatamente o desenho da 5.8: a apuração escreve os três derivados em
memória para a tela ler, o mapper os descarta na gravação, e os meses
materializados só para exibir saldo não viram linha — `salvarLancamento` de
um deles devolveu `null` com **0 requisições**.

O outro lado, para o teste não ser vácuo: digitar e clicar em **Salvar**
chamou `salvarLancamento` uma vez, com **1 requisição**, e só aí o rascunho
virou dado em memória (receita 777000).

### 8 — R4: `dirty` no mês certo

Empresa do Simples com janeiro e março preenchidos. Alterada a RECEITA de
janeiro sem salvar, ida para março (aviso de saída apareceu, confirmado
sair), e disparado o `flushPendente` que roda ao esconder a aba.

```
contexto mudou ........... true
escritas no flush ........ []
requisições no flush ..... 0
janeiro no banco ......... 100000   (intacto)
março no banco ........... 300000   (intacto)
observação de março ...... "março"  (não recebeu nada de janeiro)
dirty limpo .............. true
```

Antes, o `beforeunload` gravava EM MARÇO os campos que o DOM tinha na hora.

E o flush continua vivo: no MESMO mês, alterar e esconder a aba chamou
`salvarLancamento` uma vez, com 1 requisição.

### 4 — A6: o conflito na tela

Com o repo devolvendo `ErroConflito` — o mesmo objeto que o servidor produz
quando o UPDATE versionado afeta zero linhas, já verificado em SQL:

```
título ......... "Alterado por outro usuário"
texto .......... "Outro usuário alterou este lançamento enquanto você editava.
                  Recarregar os dados do servidor?"
carimbo ........ "NÃO SALVO — alterado por outro usuário"  (em vermelho)
persistir ...... false   → quem chamou não segue o fluxo
```

### Com duas pessoas de verdade (05/09/2026, executado pelo cliente)

O passo 3a de [`roteiro-dois-usuarios.md`](roteiro-dois-usuarios.md) foi
executado por João em duas janelas, com dois logins reais (admin e analista):
a segunda gravação recebeu o aviso de conflito e **o dado da primeira pessoa
sobreviveu**. É a metade do critério 4 que nenhuma asserção minha alcançava —
o que eu podia provar era que o servidor recusa (SQL) e que a tela reage
(acima); o que faltava era ver os dois juntos, com dois JWTs.

## Fora do escopo, por decisão

**Restaurar backup pela tela foi desativado.** Enquanto a base vivia no
navegador de uma pessoa, "substituir os dados atuais" afetava só ela. Agora a
base é do escritório inteiro: restaurar um arquivo de ontem apagaria o
trabalho de todos, sem trilha e sem desfazer — o ponto de retorno em
`localStorage` não alcança o servidor.

Importar uma base completa é a **fase 07**, que tem dry-run, relatório de
paridade e conversão dos ids legados. O botão passou a explicar isso e a
apontar para o responsável técnico. **Exportar backup continua funcionando** —
é o que o escritório usa no dia a dia.

Saíram junto `aplicarBackup`, `desfazerBackup` e o botão "↺ Desfazer
restauração" do rodapé. Registrado em `test/paridade-desvios.json` como
`funcoesAdicionadasRevogadas` — categoria nova, para o registro não ter de
mentir que uma função da entrega original sumiu.

---

## Pipeline

```
build      2 089 791 bytes, config injetada por ambiente
paridade   zero divergência — +119 e −3 declaradas em test/paridade-desvios.json
testes     71 passando (35 novos: 23 de mapper, 12 de ICMS)
lint       2 erros — eram 3; o no-shadow de `db` em recalcSaldoICMS morreu
           com a extração da apuração para src/data/icms.js
sql        9 arquivos, sintaxe conferida
advisor    8 avisos: 5 herdados das fases 03/04 e 3 novos, os das funções de
           exclusão — intencionais, comentados na própria função
```

Banco ao fim: `auth.users` 0 · `profiles` 0 · `empresas` 0 · `lancamentos` 0 ·
`config_tributos` 6, com as alíquotas do seed intactas
(`COFINS=0.076, CSLL=0.09, ICMS=0.18, IPI=0, IRPJ=0.15, PIS=0.0165`). Todo
dado de teste apagado, nos dois bancos.
