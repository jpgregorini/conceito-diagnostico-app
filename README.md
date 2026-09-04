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
src/            Código da aplicação — index.html (markup + style) e app.js
vendor/         Bibliotecas inline, sem CDN — pdf.js, pdf.worker.js, html2canvas
sql/            Migrations do Supabase — 001_baseline.sql é cópia da entrega
scripts/        Build, paridade, servidor local e baseline de lint
infra/          Provisionamento e deploy       (nasce na fase 08)
test/           Testes e registros de verificação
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
| `npm run verify` | `build` + `check:parity`. É o portão da fase 01. |
| `npm run dev` | Build e servidor estático local, sem dependência externa. |
| `npm run lint` | ESLint sobre `src/`. Nesta fase o relatório tem erros conhecidos — ver abaixo. |
| `npm run lint:baseline` | Regrava `test/lint-baseline.txt`. |
| `npm run build:min` | Build com minificação. **Não use.** Ver "Por que não minificamos". |

`http://localhost` é *secure context*, então `navigator.clipboard.write` (botão
"Copiar DRE como imagem") funciona no `npm run dev` mesmo sem HTTPS. Em
qualquer outro host, HTTPS é obrigatório — ver [`docs/08-deploy-vps.md`](docs/08-deploy-vps.md).

### Como o build monta o arquivo

`src/index.html` tem três marcadores que o build substitui:

| Marcador | Recebe |
|---|---|
| `<!--@vendor:pdf-->` | `vendor/pdf.js` em `<script>` + `vendor/pdf.worker.js` em `<script id="pdfWorkerCode" type="text/plain">` |
| `<!--@vendor:html2canvas-->` | `vendor/html2canvas.js` em `<script>` |
| `<!--@app-->` | `src/app.js` em `<script>` |

O worker do pdf.js **não é um script executável**: fica como `text/plain` e o
`app.js` lê `#pdfWorkerCode`.textContent para montar um Blob. Se ele virar
`<script>` normal, ou for concatenado ao pdf.js principal, a leitura de PDF quebra.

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

## Estado do lint

`npm run lint` **não passa** — e é assim de propósito nesta fase. Corrigir em
massa agora misturaria ruído com as mudanças reais das fases 02+. O relatório
está registrado em [`test/lint-baseline.txt`](test/lint-baseline.txt).

**56 problemas: 3 erros, 53 avisos.**

Os 3 erros são `no-shadow`:

| Local (`src/app.js`) | Original | Problema |
|---|---|---|
| `275:11` | linha 640 | `const db` dentro de `recalcSaldoICMS` sombreia o `db` global |
| `857:225` | — | `inp` sombreia o `inp` da linha 755 |
| `895:9` | — | `inp` sombreia o `inp` da linha 755 |

Os 53 avisos são quase todos `'X is defined but never used'` — **falsos
positivos**. As funções são chamadas por `onclick` inline no markup, que o
ESLint não enxerga. Somem quando os handlers virarem listeners na fase 02.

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
