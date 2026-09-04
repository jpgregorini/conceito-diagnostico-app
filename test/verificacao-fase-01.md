# Verificação — Fase 01 (Fundação)

Executada em `dist/index.html` servido por `npm run dev` (http://localhost:4173),
com o console aberto. A fase não corrige bug nenhum: tudo abaixo é prova de que
**nada mudou**.

## 1. Paridade do arquivo

`npm run verify`:

```
ok  byte a byte idêntico ao original (1768950 bytes, sha256 cf72a1a4b957…)
ok  179 nomes de função globais conferem
ok  67 ocorrências de onclick conferem
ok  8 constantes de domínio conferem
ok  nenhuma referência a CDN na saída
```

`sha256` do build == `sha256` de `referencia/entrega-projeto/Diagnostico Simples Nacional.html`
== `cf72a1a4b9577c994390cc4b6d2b83d2fd5cce8e1f507873b1cc380b71bcbd88`.

Igualdade byte a byte é a prova mais forte de paridade possível e supera o
critério do plano (comparar nomes de função e constantes). As duas camadas
ficam no `check-parity.mjs`: a estrutural vale para as fases 04+, quando o
código for modularizado e a igualdade byte a byte deixar de existir.

## 2. Carga e ambiente

| Verificação | Resultado |
|---|---|
| `pdfjsLib` | `object` |
| `html2canvas` | `function` |
| `pdfjsLib.GlobalWorkerOptions.workerSrc` | `blob:http://localhost:4173/…` — worker real, não fallback |
| `document.querySelectorAll('style').length` | `1` |
| `document.querySelector('style')` | 20.924 chars — é o `<style>` do app, primeiro do documento |
| `document.querySelector('svg[aria-hidden]')` | presente |
| Erros no console | **nenhum**, do boot ao fim da sessão |

As duas últimas linhas cobrem o risco do plano: `imprimirDRE` depende de
`querySelector('style')` e do SVG do logo. Ambos resolvem.

## 3. As 12 telas

Percorridas pelo roteador real (`render()`), com duas empresas semeadas — uma
Simples Nacional e uma Lucro Presumido, com lançamentos populados.

| Tela | Render | HTML |
|---|---|---|
| `viewEmpresas` | ok | 2.677 |
| `viewCadastro` | ok | 5.110 |
| `viewGestao` | ok | 2.813 |
| `viewDiagHome` | ok | 929 |
| `viewPainel` | ok | 9.062 |
| `viewAnual` | ok | 32.632 |
| `viewLancamento` | ok | 6.422 |
| `viewHistorico` | ok | 11.290 |
| `viewPDF` | ok | 2.331 |
| `viewDemaisPainel` | ok | 4.326 |
| `viewDemaisLancamento` | ok | 8.745 |
| `viewDemaisHistorico` | ok | 8.751 |

12/12 sem exceção e sem tela vazia.

## 4. DRE

`abrirDRE()` pelo caminho real, nos dois regimes:

- `dreSimplesHTML` → 6.605 chars em `#dreCanvas`
- `dreDemaisHTML` → 7.141 chars em `#dreCanvas`

Conferido visualmente: cabeçalho, marca d'água do logo, valores batendo com o
lançamento semeado (RECEITAS R$ 250.000,00, COMPRAS R$ 120.000,00, FOPAG
R$ 30.000,00, FGTS R$ 2.400,00, PRÓ-LABORE R$ 8.000,00, SIMPLES R$ 18.000,00).

## 5. Leitura de PDF

Arquivo: `referencia/entrega-projeto/docs/Mapa Painel Anual - Conceito.pdf`.

| Função | Resultado |
|---|---|
| `pdfText(f)` | 9.670 chars extraídos |
| `pdfPositions(f)` | 6 páginas, 573 itens posicionais na página 1 |
| Tempo | 805 ms |
| Worker | blob real, montado a partir de `#pdfWorkerCode` |

**Escopo do que isto prova:** a cadeia pdf.js completa — worker embutido, blob,
`getDocument`, `getTextContent` e reconstrução posicional — sobrevive à
extração para `vendor/pdf.js` + `vendor/pdf.worker.js`. Este PDF não é um
PGDAS-D nem um relatório Domínio, então **não** exercita os parsers fiscais.
Isso é intencional: os parsers estão fora do escopo do projeto (restrição 5 de
`docs/00-VISAO-GERAL.md`) e o build é byte a byte idêntico, então eles não
podem ter mudado.

## 6. Sem CDN

```
grep -c 'script src="http' dist/index.html  →  0
```

O `build.mjs` também aborta se algum `<script src="http…">` ou
`<link href="http…">` aparecer na saída.
