# Diagnóstico Conceito

Sistema de diagnóstico contábil e fiscal do escritório **Conceito Assessoria e Negócios**.

Este repositório contém o trabalho de transformar o app entregue pelo cliente — um HTML único que roda na máquina dele, sem login e sem servidor — em sistema web para 10-15 pessoas do escritório, com autenticação e dados centralizados.

---

## Comece por aqui

**[`docs/00-VISAO-GERAL.md`](docs/00-VISAO-GERAL.md)** — contexto, achados da auditoria, decisões e índice das fases.

---

## Estrutura

```
docs/           Arquitetura do trabalho, uma fase por arquivo (00 a 10)
referencia/     CONGELADO — entrega original do cliente. Nunca editar.
src/            Código da aplicação — index.html, app.js, security/, auth/ e data/
vendor/         Bibliotecas inline, sem CDN — pdf.js, pdf.worker.js, html2canvas, supabase-js
sql/            Migrations do Supabase (001-007) + verificações + local/ com o stub de teste
supabase/       Edge Functions (admin-create-user)
scripts/        Build, paridade, sintaxe SQL, banco local, vendor, servidor e lint
infra/          Provisionamento, nginx, deploy, backup e monitoração da VPS
test/           Testes, fixtures, desvios de paridade e registros de verificação
dist/           Build gerado — fora do git
```

---

## Como rodar

```bash
npm install
npm run build     # gera dist/index.html
npm run dev       # build + servidor em http://localhost:4173
```

| Comando | O que faz |
|---|---|
| `npm run build` | Monta `dist/index.html` a partir de `src/` e `vendor/`. Saída **byte a byte igual** ao original. |
| `npm run check:parity` | Compara `dist/index.html` com a entrega congelada em `referencia/`. |
| `npm run check:sql` | Valida `sql/**` contra a gramática real do Postgres, sem servidor. |
| `npm run check:auth` | Sonda o projeto Supabase e diz quais itens de painel ainda estão abertos. Precisa de rede. Aceita a URL do ambiente: `npm run check:auth https://appconceito.com.br`. |
| `npm run check:deploy` | Pergunta ao site no ar se os critérios da fase 08 estão de pé: HTTPS, redirect, os cinco cabeçalhos, CSP em Report-Only, compressão, validade do certificado e recusa de TLS 1.0/1.1. |
| `npm run verify` | `build` + `check:parity` + `check:sql`. É o portão de cada fase. |
| `npm run dev` | Build e servidor estático local, sem dependência externa. |
| `npm test` | Testes unitários (`node:test`, sem dependência externa). |
| `npm run lint` | ESLint sobre `src/`. O relatório tem 2 erros conhecidos, herdados da entrega original. |
| `npm run lint:baseline` | Regrava `test/lint-baseline.txt`. |
| `npm run build:min` | Build com minificação. **Não use.** Ver "Por que não minificamos". |
| `npm run vendor:supabase` | Regera `vendor/supabase-js.js` a partir do pacote npm. Só ao atualizar a versão. |

### Configuração por ambiente

O build injeta `SUPABASE_URL` e `SUPABASE_ANON_KEY` — **nunca hardcoded no
fonte**. Precedência: variável de ambiente, depois `.env.local` (fora do git).
Copie o `.env.example`.

Sem config o build **segue** e avisa; o arquivo gerado mostra "Sistema não
configurado" e não deixa ninguém entrar. Não existe fallback para modo local.

A anon key é pública por design — ela vai no HTML. O que a separação por
ambiente protege não é a chave: é impedir que um build de dev aponte para o
banco de produção.

`http://localhost` é *secure context*, então `navigator.clipboard.write` (botão
"Copiar DRE como imagem") funciona no `npm run dev` mesmo sem HTTPS. Em
qualquer outro host, HTTPS é obrigatório — ver [`docs/08-deploy-vps.md`](docs/08-deploy-vps.md).

### Como o build monta o arquivo

`src/index.html` tem três marcadores que o build substitui:

| Marcador | Recebe |
|---|---|
| `<!--@vendor:pdf-->` | `vendor/pdf.js` em `<script>` + `vendor/pdf.worker.js` em `<script id="pdfWorkerCode" type="text/plain">` |
| `<!--@vendor:html2canvas-->` | `vendor/html2canvas.js` em `<script>` |
| `<!--@app-->` | `src/security/*`, `src/data/client.js`, `src/auth/*`, `src/data/{mapper,icms,repo}.js` e `src/app.js`, nessa ordem, num único `<script>` |

A ordem não é alfabética nem glob — está explícita em `FONTES_APP`, em
`scripts/build.mjs`, e cada bloco tem o motivo comentado ao lado. `data/client.js`
vem antes de `auth/session.js` porque é ele que constrói o cliente Supabase que
os dois usam; `mapper.js` vem antes de `icms.js`, que usa a conversão de mês.

O worker do pdf.js **não é um script executável**: fica como `text/plain` e o
`app.js` lê `#pdfWorkerCode`.textContent para montar um Blob. Se ele virar
`<script>` normal, ou for concatenado ao pdf.js principal, a leitura de PDF quebra.

Os arquivos de `src/` entram todos no **mesmo** `<script>`, e é por isso que
`app.js` enxerga `esc()`, `validarBackup()` e `salvarEmpresa()` sem importar
nada.

### Onde os dados moram

Desde a fase 05 a fonte da verdade é a Supabase. O `db` que o `app.js` lê em 48
pontos é um **cache em memória**, hidratado no login por três requisições
(empresas, lançamentos, alíquotas). O `localStorage` não guarda mais dado de
negócio.

| Arquivo | Papel |
|---|---|
| `src/data/client.js` | O cliente Supabase. Único `createClient` do projeto — auth e dados compartilham. Traduz erro de rede e de RLS para português. |
| `src/data/mapper.js` | Conversão app ↔ Postgres. É onde mora a conversão de mês (chave `'AAAA-MM'` 1-based ↔ coluna `mes` 0-based) e a regra de o que pode entrar no `jsonb`. |
| `src/data/icms.js` | Apuração do saldo credor de ICMS, pura. Antes escrevia no dado durante o render. |
| `src/data/fechamento.js` | As duas regras da fase 06 que decidem NÚMERO: de onde vêm as alíquotas de um lançamento (snapshot ou tabela vigente) e quais competências dependem de uma reabertura. Puras. |
| `src/data/importacao.js` | A regra da migração (fase 07): normaliza o backup, separa o que não pode virar linha, monta o payload pelo mapper e calcula a metade "origem" da paridade. Pura. |
| `src/admin/importar.js` | A tela da migração: ensaio antes de escrever, relatório do servidor lado a lado com o do arquivo, e confirmação digitada. |
| `src/data/repo.js` | Único ponto do código com `supa.from(...)`. Todo SELECT filtra `excluido_em`; todo UPDATE é condicionado a `atualizado_em`. |

**Gravar é sempre explícito e de uma linha.** Não existe mais `save()`
reescrevendo a base: salvar um lançamento é uma requisição, salvar um cadastro
é uma requisição. Excluir é `excluir_empresa()` no servidor — ver o cabeçalho
de `sql/006_exclusao.sql` para o porquê de ser função e não `update`.

**Fechar e reabrir competência também são funções do servidor.** Desde a fase
06, `fechar_competencia()` muda o estado, congela as alíquotas vigentes em
`tributos_snapshot` e grava `fechamento_log` na mesma transação — não existe
caminho em que o mês feche e a trilha não registre. Quem fechou vem de
`auth.uid()`, não de um nome mandado pelo cliente. Uma trigger recusa
qualquer `UPDATE` que altere os dados de um mês fechado, e a trilha é
somente-leitura para `authenticated`.

### Por que não minificamos

O markup chama as funções do `app.js` por `onclick` inline — 67 ocorrências.
Isso exige que as ~179 funções fiquem no escopo global do documento. Qualquer
`format` do esbuild que embrulhe o arquivo (iife/esm/cjs) as tira de lá.

Medido: com `--minify`, o esbuild renomeia funções (`val`/`cell`/`totCell` viram
`o`/`n`/`r`) e o arquivo fica **maior** — 1.786.882 B contra 1.768.950 B — porque
as bibliotecas já vêm minificadas e o `keepNames` injeta helpers. Custo real,
benefício negativo. `npm run check:parity` reprova o build minificado de propósito.

---

## Fases

| # | Documento | Horas |
|---|---|---|
| 00 | [Visão geral](docs/00-VISAO-GERAL.md) | — |
| 01 | [Fundação](docs/01-fundacao.md) | 6-7 |
| 02 | [Segurança do cliente](docs/02-seguranca-cliente.md) | 7-9 |
| 03 | [Schema e RLS](docs/03-schema-e-rls.md) | 6-7 |
| 04 | [Autenticação](docs/04-autenticacao.md) | 8-10 |
| 05 | [Camada de dados](docs/05-camada-de-dados.md) | 16-20 |
| 06 | [Auditoria e fechamento](docs/06-auditoria-e-fechamento.md) | 7-9 |
| 07 | [Migração](docs/07-migracao.md) | 6-8 |
| 08 | [Deploy na VPS](docs/08-deploy-vps.md) | 6-8 |
| 09 | [Verificação e handoff](docs/09-verificacao-e-handoff.md) | 8-10 |
| 10 | [Débitos conhecidos](docs/10-debitos-conhecidos.md) | 2-3 |

**Total: 72-91h.**

---

## Banco

As migrations vivem em `sql/`, numeradas e **idempotentes** — rodar duas vezes
não dá erro. O script entregue pelo cliente não era: `create policy` não aceita
`if not exists`, então a segunda execução abortava no meio e deixava o banco
pela metade.

| Arquivo | O que faz |
|---|---|
| `001_baseline.sql` | Cópia exata do schema entregue. Não editar. |
| `002_rls_hardening.sql` | Fecha C1 (escalada de privilégio) e C2 (auto-cadastro como admin); faz `ativo` valer. |
| `003_config_tributos.sql` | Tira a tabela de alíquotas do navegador (A1). |
| `004_soft_delete.sql` | `excluido_em`, carimbo `atualizado_em` confiável e índices. |
| `005_lint_endpoints.sql` | Fecha os endpoints RPC apontados pelo advisor da Supabase. |
| `006_exclusao.sql` | Exclusão como função nomeada. A RLS recusa um `update` que torne a linha invisível a quem escreveu — o cabeçalho explica. |
| `007_fechamento.sql` | Snapshot de alíquotas, trilha de fechamento com motivo, e o bloqueio de escrita em competência fechada. |
| `008_importacao.sql` | Importação do backup local: `import_log`, id derivado do id antigo e `importar_backup()` — dry-run e importação numa transação só. |
| `verificacao-fase-03.sql` | Roda os critérios de saída da fase 03 como asserções. |
| `verificacao-fase-05.sql` | Idem, fase 05 (identificador, exclusão, trava, alíquotas). |
| `verificacao-fase-06.sql` | Idem, fase 06 (snapshot, trilha, justificativa, bloqueio). |
| `verificacao-fase-07.sql` | Idem, fase 07 (dry-run, paridade, idempotência, fechamentos preservados). |
| `local/000_supabase_stub.sql` | **Só para Postgres local.** Nunca rodar num projeto Supabase. |

### Infraestrutura (fase 08)

Escrita e exercitada em contêiner; a VPS ainda não foi provisionada. O passo a
passo do dia está em [`test/roteiro-deploy.md`](test/roteiro-deploy.md), o
relato do que rodou em
[`test/verificacao-fase-08.md`](test/verificacao-fase-08.md).

| Arquivo | O que é |
|---|---|
| `infra/provision.sh` | A máquina do zero — SSH só por chave, ufw, fail2ban, atualizações automáticas, cliente PostgreSQL 17, cron. Idempotente. |
| `infra/certificado.sh` | Emite o certificado, troca o nginx para HTTPS e **desfaz sozinho** se o HTTPS não responder. HSTS de dois anos não tem volta fácil. |
| `infra/deploy.sh` | Publicar, voltar e listar. Troca de link simbólico com conferência do que o servidor entrega — não do que está no disco. |
| `infra/backup-cron.sh` | `pg_dump` semanal para fora da Supabase, 8 semanas. |
| `infra/restaurar-teste.sh` | Abre o backup num Postgres descartável e conta o que voltou. Backup não restaurado não é backup. |
| `infra/monitorar.sh` | Disco, validade do certificado, idade do backup, site de pé. |
| `infra/nginx/` | A de produção (HTTPS) e a de partida (HTTP, só até o primeiro certificado). |
| `.github/workflows/deploy.yml` | Build, aprovação manual pelo Environment `producao`, rsync e publicação. |

### Projeto Supabase

**`Banco de Dados CDA`** — ref `pjuqpjdjngzhxiayakfp`, us-east-2, Postgres 17.6,
organização *Conceito Diagnóstico App* (plano pro). É o ambiente de **dev**;
não existe projeto de produção ainda (fase 08).

As migrations `001`–`007` estão aplicadas lá e registradas no histórico de
migrations do projeto.

### Banco de ensaio local

Antes de qualquer coisa ir para a Supabase, ela é testada num Postgres local.
`sql/local/000_supabase_stub.sql` reproduz num Postgres cru o que a Supabase
entrega pronto — papéis `anon`/`authenticated`/`service_role`, `auth.users`,
`auth.uid()` e os GRANTs padrão.

É também onde o teste de idempotência roda em banco limpo, sem precisar
destruir o projeto real:

```bash
scripts/db-local.sh up
scripts/db-local.sh reset
scripts/db-local.sh sql sql/001_baseline.sql
scripts/db-local.sh sql sql/verificacao-fase-03.sql
scripts/db-local.sh down
```

Cobre policy, trigger, privilégio de coluna e função `security definer` — tudo
Postgres puro. **Não** cobre o serviço de Auth: signup, confirmação de e-mail e
reset de senha são GoTrue e dashboard, e ficam para as fases 04 e 09.

O ensaio local não substitui a Supabase: a fase 03 foi validada nos dois, e o
advisor da plataforma achou 5 problemas reais que só apareceram lá.

### Passos manuais que nenhum SQL faz

Painel e API de gerenciamento, fora do alcance de migration, e todos voltam ao
padrão se o projeto for recriado. Lista completa, com o que cada um bloqueia,
em [`infra/supabase-config-manual.md`](infra/supabase-config-manual.md).

**Lista não é verificação.** `npm run check:auth` pergunta ao servidor o que de
fato está valendo e sai com erro enquanto houver item obrigatório aberto. As
sondas não deixam rastro: as de senha usam **um** caractere, abaixo de qualquer
mínimo configurável, então nunca são aceitas.

Com o cadastro público fechado — que é o certo — o mínimo de senha deixa de ser
sondável sem sessão. Para conferi-lo, passe uma conta de teste em
`CHECK_AUTH_EMAIL` e `CHECK_AUTH_SENHA`; sem isso a sonda diz que **não
alcançou** o item, em vez de dar por conferido.

Situação em 04/09/2026 — tudo que a fase 04 exigia está **feito**. Restam dois
itens, os dois da fase 08 e os dois já medidos:

1. Site URL / Redirect URLs com `appconceito.com.br` — hoje **recusado**;
2. secrets da Edge Function `APP_URL` e `ORIGEM_PERMITIDA`.

### Autenticação

Login, recuperação e troca de senha estão em `src/auth/`: `session.js` é a
única parte do código que fala com `supa.auth`, `guard.js` tem a regra de
permissão inteira em duas listas, `ui.js` tem as telas.

Criar usuário é a Edge Function `supabase/functions/admin-create-user`. Ela
existe porque criar conta exige `service_role`, e essa chave **nunca** pode
estar num HTML entregue ao navegador. Quem autoriza é o banco: a função
repassa o JWT do chamador e pergunta `papel_atual()`.

O gating de fechamento é condicional na renderização, nos **dois** regimes.
A variante de referência fazia isso com `String.replace` sobre HTML pronto — o
regex não casava mais, `replace` não avisa quando não casa, e o botão
continuava aparecendo para quem não podia usá-lo.

---

## Paridade: como saber que nada quebrou sem querer

A fase 01 exigia que o build fosse **byte a byte igual** à entrega original. Da
fase 02 em diante o código muda de propósito, e essa garantia acaba. O que
protege o projeto passa a ser outra:

> **só mudou o que está declarado em [`test/paridade-desvios.json`](test/paridade-desvios.json).**

`npm run check:parity` compara o build com o original e reprova:

- função da entrega original que sumiu sem declaração;
- função nova que ninguém declarou;
- declaração que **não** corresponde ao código — o registro não pode mentir;
- qualquer mudança nas constantes de domínio (`CUSTOS`, `COMPOSICAO`, `DR_*`, `TRIMESTRES`, `MESES`);
- contagem de handlers `onclick` fora do delta declarado;
- qualquer referência a CDN.

Cada entrada do arquivo tem um **motivo**. Acrescentar uma é um ato deliberado e
revisável, nunca um atalho para calar o verificador.

Estado atual: **179 funções da entrega original intactas**, +15 declaradas na
fase 02, `onclick` de 67 → 57.

---

## Estado do lint

`npm run lint` **não passa**, de propósito. Os erros vêm da entrega original e
corrigi-los em massa misturaria ruído com as mudanças reais de cada fase. O
relatório fica registrado em [`test/lint-baseline.txt`](test/lint-baseline.txt),
e o que ele prova a cada fase é que **nenhuma fase acrescentou erro**.

**60 problemas: 3 erros, 57 avisos.**

Os 3 erros são `no-shadow`:

| Local (`src/app.js`) | Original | Problema |
|---|---|---|
| `357:11` | linha 640 | `const db` dentro de `recalcSaldoICMS` sombreia o `db` global |
| `942:225` | — | `inp` sombreia o `inp` da linha 839 |
| `980:9` | — | `inp` sombreia o `inp` da linha 839 |

Os 57 avisos são quase todos `'X is defined but never used'` — **falsos
positivos**. As funções são chamadas por handlers inline no markup ou pela
delegação `data-act` da fase 02, e o ESLint não enxerga nenhum dos dois.

---

## Regras que não podem ser violadas

1. **A saída precisa continuar single-file.** O firewall do escritório bloqueia CDNs — foi por isso que as bibliotecas foram embutidas inline. Não voltar a usar CDN.
2. **HTTPS é requisito funcional.** O botão "Copiar DRE como imagem" usa `navigator.clipboard.write`, que exige contexto seguro.
3. **`referencia/` é imutável.** É a prova do que o cliente entregou.
4. **`CREDENCIAIS-*` nunca entra no git.** Já está no `.gitignore`.
5. **Os parsers de PDF não são tocados neste projeto.** São heurísticos e quebram em silêncio, produzindo número fiscal errado em vez de erro visível.

---

## Onde está cada coisa na entrega original

| Caminho | O que é |
|---|---|
| `referencia/entrega-projeto/Diagnostico Simples Nacional.html` | **App de produção.** Código nas linhas 365-1726. Sem login, sem Supabase. |
| `referencia/entrega-projeto/backend-supabase/` | Variante antiga com login + schema SQL. **Ambos obsoletos** em relação ao app de produção. |
| `referencia/entrega-projeto/docs/Mapa Painel Anual - Conceito.html` | Regras de negócio escritas pelo escritório. Única fonte documental. |
| `referencia/raiz-duplicada/` | Cópias byte a byte da variante antiga que estavam soltas na raiz |

---

## Histórico

A tag `v0-entrega` marca o estado exato do material recebido, antes de qualquer alteração.

```bash
git show v0-entrega --stat
```
# conceito-diagnostico-app
