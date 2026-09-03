# 01 — Fundação

**Estimativa:** 6-7h · **Depende de:** nada · **Destrava:** 02, 03

---

## Objetivo

Sair de um HTML solto para um repositório com build reproduzível, lint e separação entre o que o cliente entregou e o que vamos construir. Ao fim desta fase, o build deve gerar um arquivo funcionalmente idêntico ao original.

Esta fase **não corrige nenhum bug**. Se ela mudar comportamento, ela falhou.

---

## Pré-requisitos

- Node 20+ instalado
- Repositório já iniciado com a tag `v0-entrega` (feito)

---

## Tarefas

### 1.1 — Estrutura de pastas

- [ ] Criar `src/`, `vendor/`, `scripts/`, `sql/`, `infra/`, `test/`
- [ ] `sql/001_baseline.sql` recebe cópia de `referencia/entrega-projeto/backend-supabase/supabase-schema.sql`, sem alteração
- [ ] Confirmar que `dist/` está no `.gitignore`

### 1.2 — Extração strangler

O app de produção tem três blocos no mesmo arquivo. Separar por limite de linha:

| Origem (`Diagnostico Simples Nacional.html`) | Destino |
|---|---|
| linhas 9–32 e 33–56 | `vendor/pdf.js` |
| linhas 342–363 | `vendor/html2canvas.js` |
| linhas 1–8, 57–341, 364 (markup, `<style>`, SVG do logo) | `src/index.html` |
| linhas 365–1726 | `src/app.js` |

- [ ] Extrair sem reformatar. Nesta fase o `app.js` é cópia literal; a modularização vem depois.
- [ ] `src/index.html` recebe marcadores de injeção que o build substitui: `<!--@vendor-->`, `<!--@app-->`
- [ ] **Não criar `src/auth/` e `src/data/` agora.** Nascem nas fases 04 e 05 conforme o código for extraído.

### 1.3 — Build

- [ ] `scripts/build.mjs`: lê `src/index.html`, injeta `vendor/*` e `src/**/*.js` na ordem correta, minifica (esbuild) e escreve `dist/index.html`
- [ ] `npm run build` e `npm run dev` (build + servidor estático local)
- [ ] Sem CDN. Nenhum `<script src>` externo pode aparecer na saída.

### 1.4 — Verificação de paridade

O ponto mais importante da fase.

- [ ] Script `scripts/check-parity.mjs` que compara o `dist/index.html` gerado com o original
- [ ] Como o original não é minificado, comparação byte a byte não serve. Comparar: conjunto de nomes de função declarados, número de handlers `onclick`, e as constantes de domínio (`CUSTOS`, `COMPOSICAO`, `DR_CUSTOS`, `DR_CRED`, `DR_IMPOSTOS7`, `TRIMESTRES`, `MESES`)
- [ ] Abrir `dist/index.html` e navegar as 12 telas com o console aberto

### 1.5 — Lint e formatação

- [ ] ESLint com `no-shadow` ligado — pega o `const db` de `app.js` que sombreia a variável global `db` (arquivo original linha 640, dentro de `recalcSaldoICMS`)
- [ ] Prettier com `printWidth` alto (o código original tem linhas de até 638 caracteres; reformatar tudo agora destruiria o diff das fases seguintes)
- [ ] **Registrar os erros de lint, não corrigir.** Correção em massa nesta fase mistura ruído com as mudanças reais das fases 02+.

### 1.6 — README da raiz

- [ ] Apontar para `docs/00-VISAO-GERAL.md`, explicar a estrutura de pastas e como rodar o build

---

## Arquivos criados

```
src/index.html
src/app.js
vendor/pdf.js
vendor/html2canvas.js
scripts/build.mjs
scripts/check-parity.mjs
sql/001_baseline.sql
package.json
.eslintrc.json
.prettierrc
README.md
```

---

## Critério de saída

1. `npm run build` gera `dist/index.html` sem erro
2. `scripts/check-parity.mjs` reporta zero divergência de funções e constantes
3. `dist/index.html` abre e navega as 12 telas sem erro no console
4. Importar um PDF e gerar um DRE funcionam igual ao original
5. `npx eslint src/` roda e produz relatório (com erros conhecidos, não zerado)
6. Nenhuma referência a CDN na saída: `grep -c 'script src="http' dist/index.html` retorna 0

---

## Riscos

| Risco | Mitigação |
|---|---|
| Ordem de carga das libs quebra o app | pdf.js antes de html2canvas, ambos antes de `app.js`. Igual ao original. |
| Minificação quebra o `document.querySelector('style')` de `imprimirDRE` | Essa função pega o **primeiro** `<style>` do documento. Garantir que o build mantém um único `<style>` e que ele continua sendo o primeiro. |
| Reformatação automática polui o diff das fases seguintes | Prettier com `printWidth` alto; não rodar `--write` no `app.js` nesta fase. |
| Worker do pdf.js parar de funcionar | O original já cai para execução na thread principal via `globalThis.pdfjsWorker`. Confirmar que continua igual — testar com um PDF real. |
