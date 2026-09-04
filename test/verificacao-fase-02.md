# Verificação — Fase 02 (Segurança do Cliente)

Executada em `dist/index.html` servido por `npm run dev`, com o console aberto.
Cada item abaixo é um critério de saída de [`docs/02-seguranca-cliente.md`](../docs/02-seguranca-cliente.md).

## 1. XSS neutralizado `[C4]`

**1a — o backup malicioso é recusado.** Importado pelo fluxo real (`<input type=file>` → `importBackup`):

```
Backup recusado
O arquivo não foi aceito e os dados atuais continuam intactos.

Campo: empresas[0].id
Motivo: identificador ausente ou com caracteres não permitidos (só letras, números, - e _)
```

**1b — forçando o payload direto no `localStorage`, contornando o validador.** Base gravada
com `id = "x');window.__marcarXSS();//"`, depois `load()` e clique na linha e nos dois botões
de ação:

| Verificação | Resultado |
|---|---|
| Linha tem atributo `onclick` | `false` |
| `data-act` / `data-id` | `abrirCadastro` / o payload, como **dado** |
| `<img>` injetadas em `#content` | `0` |
| `<script>` injetados em `#content` | `0` |
| Sentinela `__EXECUTOU_XSS` após os cliques | **`false`** |
| `state.empId` após os cliques | `null` — o clique foi ignorado |
| Console | `clique ignorado: id inválido` (×3) |

O payload continua no banco como texto; o que sumiu foi o caminho que o
transformava em código.

## 2. Payload em campo de texto continua inerte

`razaoSocial = '<img src=x onerror="...">ISCA LTDA'` renderizou como
`&lt;img src=x onerror="..."&gt;ISCA LTDA`. Zero elementos injetados.

`esc()` agora cobre os seis caracteres:

```
esc(`&<>"'\``)  →  &amp;&lt;&gt;&quot;&#39;&#96;
```

## 3. Backup malformado nomeia o campo, base intacta

Quatro arquivos ruins, quatro mensagens específicas. Em todos, a base continuou
com as 2 empresas originais.

| Arquivo | Mensagem |
|---|---|
| id malicioso | `Campo: empresas[0].id` — caracteres não permitidos |
| competência em português | `Campo: empresas[0].lancamentos["janeiro"]` — precisa estar no formato AAAA-MM |
| alíquota com vírgula | `Campo: config.impostos[0].aliquota` — precisa ser número (use ponto decimal, não vírgula) |
| JSON quebrado | `Arquivo ilegível` + a posição exata do erro de parse |

**O risco inverso também foi testado.** O plano avisava que um validador estrito
demais reprovaria o backup real do contador. `test/fixtures/backup-real.json` é
uma base gerada pelos construtores do próprio app (`novaEmpresaObj`, `getLanc`,
`emptyLanc`, `migrarDB`), com sócios, bancos, fechamento, `config.impostos` e
texto livre contendo aspas, tags e crase. O validador aceita.

## 4. Snapshot permite desfazer

| Momento | Base | Ponto de retorno | Botão Desfazer |
|---|---|---|---|
| Antes | ALFA, BETA | não | escondido |
| Depois de restaurar | GAMA | sim | visível |
| Depois de desfazer | ALFA, BETA | não | escondido |

O `localStorage` acompanhou a base em todos os passos. Se o snapshot não couber
na quota, o app avisa e pede confirmação explícita para seguir sem rede de
segurança — em vez de restaurar em silêncio sem desfazer.

## 5. Quota produz aviso visível `[A7]`

O limite real deste navegador é ~49 MB, não os 5 MB clássicos — mas é
alcançável e lança `QuotaExceededError`. Enchendo até estourar e chamando
`save()`:

| Verificação | Resultado |
|---|---|
| `save()` retornou | `false` |
| Carimbo de salvo | `NÃO SALVO — armazenamento cheio`, em vermelho |
| Modal | "Armazenamento cheio" com instrução de exportar backup e apagar anos antigos |
| Toast | `Falha ao salvar — veja o aviso` |
| Base anterior no `localStorage` | **preservada, byte a byte** |

Antes, o mesmo cenário abortava em silêncio e o usuário continuava lendo
"Salvo local".

## 6. `empId` órfão não deixa tela em branco

Com `state.empId='eNAOEXISTE'`:

- `render()` limpou o estado, voltou à lista e avisou por toast. Tela em branco: `false`.
- `viewPainel`, `viewAnual` e `viewCadastro` chamadas direto devolveram a lista, sem `TypeError`.
- `exportCSV()` avisou "Selecione uma empresa antes de exportar" em vez de estourar.

## 7. Testes

```
npm test  →  27 testes, 27 passando
```

Cobrem `esc()`/`escAttr()` (6 caracteres, contexto de atributo, null/undefined/número),
o validador de backup (aceitação do arquivo real, recusa do payload, de cada
classe de malformação e do arquivo grande demais) e o snapshot (gravar,
sobrescrever, desfazer, e falha de quota reportada em vez de silenciada).

Os testes rodam os **mesmos bytes que o build entrega**: o helper
`test/helpers/carregar.mjs` executa os arquivos de `src/` num contexto isolado
via `node:vm`, sem convertê-los em módulos.

## 8. Paridade e regressão

```
npm run verify
```
```
desvios declarados: fase(s) 02 Segurança do cliente

ok  179 funções do original intactas, +15 declarada(s)
ok  onclick 67 → 57 (delta -10, declarado)
ok  8 constantes de domínio conferem
ok  nenhuma referência a CDN na saída
```

As 179 funções da entrega original continuam todas lá. As 15 novas e o delta de
`onclick` estão declarados em [`test/paridade-desvios.json`](paridade-desvios.json),
cada uma com motivo — o verificador reprova qualquer mudança que não esteja
declarada, e também reprova declaração que não corresponda ao código.

**As 12 telas**, com duas empresas semeadas: 12/12 renderizam, zero exceção.

| Tela | HTML | | Tela | HTML |
|---|---|---|---|---|
| `viewEmpresas` | 2.658 | | `viewPDF` | 2.331 |
| `viewCadastro` | 5.110 | | `viewDemaisPainel` | 4.334 |
| `viewGestao` | 2.698 | | `viewDemaisLancamento` | 8.753 |
| `viewDiagHome` | 937 | | `viewDemaisHistorico` | 8.751 |
| `viewPainel` | 9.106 | | `viewAnual` | 32.632 |
| `viewLancamento` | 6.354 | | `viewHistorico` | 11.290 |

**DRE:** `dreSimplesHTML` 6.605 chars, `dreDemaisHTML` 7.142 chars — ambos pelo
caminho real `abrirDRE()`.

**Delegação de clique, exercitada de verdade** (não só inspecionada):

| Caminho | Resultado |
|---|---|
| Clique na linha da lista de empresas | abriu o cadastro da empresa certa |
| Clique no botão "Diagnóstico" da mesma linha | abriu o diagnóstico, **não** o cadastro |
| Clique na linha da Gestão | abriu o DRE |
| Clique no botão "Ver DRE" da Gestão | abriu o DRE |
| Botão do popup do DRE | navegou para o diagnóstico |

A segunda linha é a que importa: era o papel dos dois
`event.stopPropagation()` removidos. Agora o `closest('[data-act]')` dá a
precedência ao botão naturalmente.

**Console:** nenhum erro inesperado. As únicas saídas foram as dos próprios
testes — `clique ignorado: id inválido` (a defesa funcionando) e o
`console.error` do teste de quota.

## Auditoria dos handlers inline restantes

O plano listava 8 pontos com dado interpolado. Sobraram 6 handlers inline com
interpolação, e **nenhum carrega dado de usuário**:

| Handler | Fonte do valor |
|---|---|
| `goNav('${it.n}')` | `NAVDEF`, literal em `app.js` |
| `toggleNavGroup('${g.t}')` | `NAVDEF`, literal em `app.js` |
| `setView('${t.v}')` | `TABS`, literal em `app.js` |
| `rmBanco(${i})` / `rmSocio(${i})` / `rmImposto(${i})` | índice de laço, número |

A lista de 8 do plano estava completa.

## Lint

```
60 problemas: 3 erros, 57 avisos
```

Os **3 erros são os mesmos da fase 01** (`no-shadow`: `db` e `inp` ×2), herdados
da entrega original. A fase 02 não acrescentou erro nenhum.

Os 88 `no-undef` que apareceram no meio do caminho eram falsos: o ESLint lê
arquivo por arquivo e não sabe que o build concatena `src/security/*.js` com
`src/app.js` num único `<script>`. Resolvido declarando esses nomes como globais
apenas para `src/app.js`, em `eslint.config.mjs`.

## Achado registrado, não corrigido

O botão "Abrir no diagnóstico" do DRE passa a competência no formato interno
(`m0`, `t1`) para uma função que espera número de mês, e o mês vira valor
inválido. Descoberto ao converter esse botão para `data-act`. **Preservado como
está de propósito** — a fase 02 corrige segurança, e navegação não estava no
escopo. Registrado em [`docs/10-debitos-conhecidos.md`](../docs/10-debitos-conhecidos.md) item 3.6, 30 min.
