# 13 — Lucro Presumido e Lucro Real

**Pedido em:** 10/09/2026 · **Branch:** `fase-13-regimes` · **Estimativa:** 54–76h

> **Atualizado na fase 14 (11/09/2026).** O escritório pediu ajustes que mudam parte das regras abaixo: PIS, COFINS e IPI passaram a ser por CNPJ no Lucro Real, e a calculadora do Presumido foi trocada pelo Resumo dos Impostos do Domínio. **Onde houver conflito, vale a seção 7.**
>
> **Atualizado na fase 15 (14/09/2026).** O escritório voltou atrás: no Lucro Real **só o ICMS é separado por filial**; PIS, COFINS e IPI ficam na matriz, somados. O DRE voltou a ser um só. **Onde houver conflito com a seção 7, vale a seção 8.**

A aba **Demais Regimes** tratava Lucro Presumido e Lucro Real como uma coisa só. A carga tributária era digitada e repartida pelas alíquotas da tabela global. Não havia IPI nem filial. E um ICMS negativo "a transportar" era arrastado para o mês seguinte.

Esta fase separa as duas abas e dá a cada regime o que ele tem de próprio. **Toda regra abaixo foi confirmada por pergunta com o escritório antes de virar código.**

---

## 1. O que a base tinha quando a fase começou (10/09/2026)

| Regime | Empresas | Lançamentos | Fechados | Observação |
|---|---|---|---|---|
| Lucro Presumido | 1 | 1 | 0 | sem carga digitada; em 08/2026 o ICMS dá **a recolher R$ 10.988,05** (a tela antiga mostrava −10.988,05 a transportar) |
| Lucro Real | 7 | 9 | 7 | todos com carga digitada; **nenhum mês fechado com ICMS negativo**; 1 usa "outros créditos de ICMS" |
| Simples Nacional | 3 | 3 | 3 | — |

Consequências:
- **Nenhum número de mês fechado muda.** O ICMS negativo, única regra nova que mexeria no passado, não aparece em mês fechado.
- **Não há dado para migrar.** Nenhum lançamento mistura CNPJs no Acumulador, nenhuma filial está cadastrada como empresa separada e nenhum mês do Presumido tem carga digitada.

---

## 2. Regras confirmadas

### 2.1 Comuns

1. **Abas.** "Lucro Presumido" e "Lucro Real" substituem "Demais Regimes". Cada aba lista as empresas do seu regime. O MEI aparece no Simples, que é como sempre foi calculado.
2. **ICMS a recolher.** `resultado = saldo anterior + créditos do mês (inclusive rem./devol. e outros créditos) − débito do mês (inclusive outros débitos)`.
   - Positivo: **ICMS a transportar**, que vira o saldo do mês seguinte.
   - Negativo: **ICMS a recolher**, e o mês seguinte começa sem saldo.
   - O Painel Anual ganha as linhas "OUTROS CRÉDITOS DE ICMS" e "ICMS A RECOLHER" ("DO MÊS" no Lucro Real). Na coluna TOTAL, o a recolher soma os 12 meses e o a transportar mostra dezembro.
   - A cadeia continua como antes: só propaga de mês fechado, a implantação semeia o saldo e o saldo atravessa o ano.

### 2.2 Lucro Real

3. **Carga tributária digitada continua igual.**
4. **IPI (só matriz).** *Fase 14: apuração por CNPJ, ver 7.2.*
   - Cadastro: "Implantação — Saldo credor de IPI".
   - Lançamento: débito de IPI ao lado do crédito.
   - Painel Anual: bloco **APURAÇÃO DE IPI** entre LUCRO/PREJUÍZO e o ICMS, com as linhas SALDO IPI · CRÉDITOS · DÉBITO · IPI A RECOLHER · IPI A TRANSPORTAR.
   - Mesma regra do ICMS. O IPI de filial é somado à matriz.
5. **Filiais.**
   - **CNPJ do PDF:** igual ao da empresa é matriz; mesma raiz com outro número é filial; outra raiz é bloqueada. Filial nova é **cadastrada automaticamente**, e o Cadastro mostra a lista com apelido editável.
   - **Só o ICMS é por filial.** Faturamento, compras, PIS/COFINS e IPI continuam somados na matriz. *Fase 14: PIS, COFINS e IPI também são por CNPJ; faturamento e compras seguem somados (7.2).*
   - **Painel Anual:** "APURAÇÃO DE ICMS - MATRIZ - CNPJ" e, logo abaixo, uma "APURAÇÃO DE ICMS - FILIAL - CNPJ" para cada filial. Filial sem crédito, débito e saldo no ano mostra só a linha azul e "Empresa sem movimento".
   - **Lançamento:** seletor de estabelecimento que troca a seção de ICMS inteira. Mostra os importados, os ajustes e o **saldo credor inicial da filial**, que vale como saldo anterior daquele mês.
   - **Empresa do Lucro Real sem CNPJ:** a importação do **Resumo por Acumulador** é bloqueada até o CNPJ ser cadastrado. Folha, EFD e os demais documentos importam normalmente.

### 2.3 Lucro Presumido

> **Removido na fase 14.** Os itens 7 a 9 (calculadora, LC 224, trava e congelamento) saíram do app: os impostos vêm do Resumo dos Impostos do Domínio (7.3). O texto fica como registro do que existiu.

6. **Carga tributária calculada:** total de impostos ÷ faturamento × 100, com 2 casas decimais. Não é mais digitada.
7. **Calculadora** (`src/data/presumido.js`):

   | Item | Regra |
   |---|---|
   | Receita bruta (base) | faturamento − IPI − ICMS-ST destacados nas vendas |
   | PIS / COFINS | 0,65% / 3% × (receita bruta − (ICMS das vendas − ICMS das devoluções de venda)), pelo Tema 69 do STF |
   | IRPJ / CSLL | 15% / 9% × receita bruta × % de presunção informado no Cadastro. O ICMS fica na base |
   | Adicional do IRPJ | 10% sobre a base presumida **do trimestre** acima de R$ 60.000 |
   | ISS | valor lido do relatório (digitado até existir leitura) |
   | ICMS | ICMS a recolher da apuração |
   | IPI | informado |

   - **Trimestre.** IRPJ e CSLL são trimestrais. JAN e FEV mostram estimativa, sem adicional e sem acréscimo. MAR, JUN, SET e DEZ recebem **total do trimestre − o que os meses anteriores mostraram**, e a soma bate com a guia. Se o IRPJ ou a CSLL de um mês anterior foi digitado no ajuste manual, desconta-se o digitado (decisão de 11/09/2026).
   - **LC 224/2025** (IN RFB 2.305/2025, art. 15, com redação da IN 2.306/2026):
     - Acréscimo de 10% no percentual de presunção sobre a parcela que excede o limite.
     - Excesso do trimestre n = `max(0, receita acumulada no ano − R$ 1.250.000 × n − excessos já tributados)`. Isso cobre o § 4º (sobra de limite passa adiante) e os incisos I-a, II-a e III do § 5º.
     - **Não** faz as deduções opcionais dos incisos I-b e II-b.
     - Por empresa, no Cadastro: "a partir de ano" ou "não aplicar (liminar)". **Nunca antes de 2027**, porque as empresas entraram no app em 08/2026 sem a receita de janeiro a julho. Padrão: ano seguinte ao primeiro lançamento.
   - **Ajuste manual** por imposto continua existindo e sobrescreve o calculado.
8. **Trava de fechamento.**
   - MAR, JUN, SET e DEZ só fecham com os 2 meses anteriores do trimestre fechados. Com a LC 224 ativa, **todos os meses anteriores do ano**.
   - Mês sem lançamento não trava.
   - Reabrir um mês avisa quais fins de trimestre dependem dele.
9. **Integridade.** Presunção e LC 224 são **congelados em cada mês salvo**. Alterar o Cadastro não muda mês fechado.

---

## 3. Fontes

- Lei Complementar nº 224/2025 (acréscimo de 10% na presunção; CSLL a partir de 01/04/2026).
- IN RFB nº 2.305/2025 e nº 2.306/2026, art. 15, §§ 1º, 2º, 4º, 5º, 7º, 8º e 9º (lidos no texto literal em 10/09/2026).
- STF, Tema 69 (exclusão do ICMS da base de PIS/COFINS).
- RIPI/2010 (Decreto 7.212): autonomia dos estabelecimentos. **Decisão do escritório:** o IPI fica centralizado na matriz.

---

## 4. Decisões técnicas

- **Nenhuma migration SQL.** Tudo novo fica nos jsonb já existentes:
  - `empresas.cadastro`: `ipiImplantValor`, `ipiImplantComp`, `filiais`, `presuncaoIrpj`, `presuncaoCsll`, `lc224APartirDe`;
  - `lancamentos.dados`: `debitoIPI`, `ipiVendas`, `icmsStVendas`, `icmsDevolVenda`, `icmsFiliais`, `presumidoParams`.
- **Regras em módulos puros com teste:**

  | Módulo | O que decide |
  |---|---|
  | `src/data/regimes.js` | regime da empresa e aba |
  | `src/data/apuracao.js` | motor de saldo credor, usado por ICMS matriz, ICMS filial e IPI |
  | `src/data/presumido.js` | calculadora do Presumido — **removido na fase 14**; no lugar, `src/data/resumo-impostos.js` lê o Resumo dos Impostos |
  | `src/data/filiais.js` | classificação de CNPJ e ICMS por estabelecimento |

- **Derivados nunca são gravados.** `icmsRecolher` entra em `DERIVADOS_LANCAMENTO`. IPI e filiais são calculados na tela, sem escrever no lançamento.
- **`lancamentoVazio`** ignora `presumidoParams` e objeto aninhado vazio, para que um mês vazio não vire linha no banco.
- **Importar EFD PIS/COFINS pelo Cadastro não troca mais o regime** para Simples. Só PGDAS-D e Domínio fazem isso.
- **O ICMS das devoluções de venda** passa a ser gravado pelo parser do Acumulador, com as colunas que ele já lia.

---

## 5. Leitura de PDF (bloco F)

Até existir leitura, IPI (crédito/débito), ICMS-ST, IPI destacado nas vendas e ISS são digitáveis no Lançamento. Os PDFs ficam fora do repositório; os testes vão usar fixtures anonimizadas (razão social e CNPJ trocados).

### 5.1 O que os PDFs de exemplo responderam (11/09/2026)

Recebidos: Resumo por Acumulador de MIANOFIX 06/2026 (Real), VIVI KIDS 08/2026 (Presumido) e BETEL 08/2026 (com IPI); Resumo dos Impostos Lançados e Calculados da VIVI KIDS 08/2026. Lidos com o mesmo pdf.js e o mesmo parser do app.

**Confirmado:**
- O parser atual acerta o ICMS: a soma das linhas lidas bate com a linha "Total" de entradas e saídas nos 3 Acumuladores. MIANOFIX e VIVI KIDS batem também com o que está gravado no banco.
- Toda linha de acumulador vem com 8 valores, na ordem do cabeçalho. O 6º é **Vlr IPI** e o 8º **Vlr ICMS ST**. As somas de IPI da BETEL batem com o Total (entradas 79.530,28; saídas 8.266,81).
- **O Vlr Contábil inclui o IPI** (BETEL, acumulador 1101: base 848,00 + IPI 127,20 = 975,20). ICMS-ST veio zerado nos 3 PDFs, então a inclusão do ST não foi vista.
- O **ICMS a recolher de 10.988,05** da VIVI KIDS bate com o Resumo dos Impostos Lançados do Domínio (saldo anterior 1.463,36; débitos 77.776,37; créditos 65.324,96).

**Em aberto (depende do escritório):**
1. **Presumido não bate com o Domínio** (VIVI KIDS 08/2026, presunção 8%/12%):

   | Imposto | App | Domínio | O que o Domínio sugere |
   |---|---|---|---|
   | PIS | 3.114,29 | 3.619,72 | base ≈ 556.880, sem excluir o ICMS (Tema 69) |
   | COFINS | 14.373,65 | 16.707,09 | base ≈ 556.903, diferente da do PIS |
   | IRPJ | 6.617,29 | 6.633,08 | receita ≈ 552.756,50, ou LC 224 já em 2026 com excesso ≈ 13.153 |
   | CSLL | 5.955,56 | 5.969,77 | mesma receita implícita do IRPJ |

   Falta a memória de cálculo do Domínio (composição da base) para saber qual regra é a certa.

   **Resolvido em 11/09/2026 por decisão do escritório:** o app deixa de calcular e passa a usar os valores do próprio relatório do Domínio (7.3).
2. **Crédito de IPI:** quais entradas creditam (a BETEL tem 78.692,62 de IPI em compra para comercialização). Falta o Resumo dos Impostos Lançados da BETEL.
3. **Filial:** nenhum PDF de filial veio; continua sem confirmação o CNPJ do cabeçalho.
4. **ISS:** o Resumo dos Impostos Lançados tem a linha ISS, mas veio zerada.
5. **Acumulador sem CFOP/código LC** (MIANOFIX "9116 SERVICOS", 9.415,12) é ignorado pelo parser desde antes desta fase; OUTRAS DESPESAS 3 de 06/2026, mês fechado, ficou menor nesse valor.

---

## 6. Verificação

- `npm test`: regimes, motor de saldo, ICMS (inclusive a regressão contra o código antigo em bases sem saldo negativo), IPI, Presumido e filiais.
- `npm run verify` (paridade declarada na fase 13) e `npm run lint` (baseline).
- **Navegador, sem login:** views chamadas com empresas fictícias em memória. Os números conferem com os calculados à mão:
  - LP 3º trimestre: IRPJ 18.000, com SET 9.600;
  - carga 6,65%;
  - ICMS a recolher 10.988,05;
  - IPI a recolher 300,00;
  - ICMS da filial separado do da matriz.
- **Com login:** roteiro em `test/roteiro-fase-13.md`.

---

## 7. Fase 14 — ajustes pedidos em 11/09/2026

**Branch:** `fase-14-ajustes-regimes` · **Estimativa:** 36–50h. Cada decisão abaixo foi confirmada por pergunta em 11/09/2026.

### 7.1 Telas
- **Barra lateral:** Lucro Real, Lucro Presumido, Simples Nacional.
- **Painel anual (Real e Presumido):** depois de LUCRO/PREJUÍZO vêm CRÉDITOS PIS/COFINS (total da empresa), APURAÇÃO DE IPI (matriz e cada filial, só no Real) e APURAÇÃO DE ICMS (matriz e cada filial).
- **Lançamento:** o card de créditos fica dividido. Primeiro os **impostos federais** (PIS, COFINS, IPI com a apuração); depois de uma linha, o **imposto estadual** (ICMS: importados, ajustes e apuração). O Presumido usa o mesmo layout, sem CNPJ e sem apuração de IPI.
- **Bug corrigido:** "Gerar DRE" no Simples usava o mês do seletor do Presumido/Real (junho virava agosto).

### 7.2 Lucro Real — PIS, COFINS e IPI por CNPJ (desfeito na fase 15, ver §8.1)
- **O que é por CNPJ:** crédito de PIS, crédito de COFINS e crédito/débito de IPI. A matriz continua nos campos de sempre; a filial guarda os seus em `icmsFiliais[cnpj]` (nome histórico).
- **Dropdown por imposto:** Matriz, cada filial ou **Ver todas** (soma, só leitura). Só aparece quando a empresa tem filial.
- **Apuração de IPI por CNPJ**, com cadeia própria e saldo credor inicial da filial. Substitui "IPI só na matriz".
- **Total da empresa:** créditos no Painel anual, no Painel do mês e no CBS = matriz + filiais. Faturamento e compras continuam somados.
- **Importação:** EFD PIS/COFINS de filial vai para a filial e a cadastra, se nova. Empresa sem CNPJ: tudo na matriz, como antes.
- **Filial à mão, no Cadastro:** CNPJ válido e da mesma raiz.
  - Os meses **abertos** que já tinham Acumulador ou EFD desse CNPJ somados na matriz são separados na hora. Mês fechado não muda.
  - Filial sem nenhum valor, digitado ou importado, pode ser removida.
- **DRE por CNPJ:**
  - **matriz:** vendas e impostos da empresa; créditos e CBS só da matriz;
  - **filial:** créditos dela, ICMS a recolher e CBS; sem vendas nem impostos.

### 7.3 Lucro Presumido — impostos do Resumo dos Impostos (Domínio)
- **Saiu:** a calculadora (presunção, LC 224, trava do trimestre e congelamento de parâmetros). Os campos antigos continuam no banco, sem uso. Saíram também do Lançamento: IPI destacado nas vendas, ICMS-ST nas vendas e ICMS das devoluções de venda.
- **Tabela:** é a do relatório, com as mesmas colunas:
  - **Lançados:** ICMS, IPI e ISS;
  - **Calculados:** PIS, COFINS, CSLL e IRPJ.
- **Importação** pela aba Importar PDF (`src/data/resumo-impostos.js`).
  - Um ou vários meses por arquivo. Relatório com só uma das tabelas mantém a outra.
  - Leitura posicional: a coluna sai da borda direita do número.
  - Bloqueada para empresa que não é do Presumido e para mês fechado.
- **Valor usado:** o **Imposto a recolher** de cada linha. O ajuste manual sobrescreve. Carga = total ÷ faturamento. Sem relatório, os impostos ficam zerados.
- **Divergência de ICMS:** se o do relatório diferir da apuração do app, a tela avisa; vale o do relatório.

### 7.4 Verificação
- **Nenhum mês fechado muda.** Em produção (só leitura, 11/09/2026), nenhuma empresa do Lucro Real tinha filial cadastrada e nenhum mês do Presumido estava fechado.
- **Dado encontrado:** BELLA DONNA 07/2026 (aberto) tem o Acumulador da filial 0003-36 importado antes da fase 13, somado na matriz. Incluir essa filial à mão separa os valores.
- **Leitor conferido com os PDFs reais** (mesmo pdf.js do app, 11/09/2026):
  - VIVI KIDS 08/2026: ICMS 10.988,05, PIS 3.619,72, COFINS 16.707,09, CSLL 5.969,77, IRPJ 6.633,08, total **43.917,71**, todas as colunas no lugar;
  - o arquivo só com os Calculados dá 32.929,66;
  - o Resumo por Acumulador não é confundido com o relatório.
- `npm test`, `npm run verify` e lint no baseline. Roteiro com login: `test/roteiro-fase-14.md`.

---

## 8. Fase 15 — ajustes pedidos em 14/09/2026

**Branch:** `fase-15-filiais-icms` · **Estimativa:** 24–33h. Cada decisão abaixo foi confirmada por pergunta em 14/09/2026.

### 8.1 Só o ICMS é separado por filial
- **Regra do escritório, para esta e as próximas decisões:** no Lucro Real, o único imposto separado entre matriz e filial é o **ICMS**. PIS, COFINS, IPI e ISS aparecem só na matriz, com as filiais somadas.
- **Desfeito da fase 14:**
  - seletor de CNPJ de PIS, COFINS e IPI no Lançamento;
  - apuração de IPI por filial e saldo credor inicial de IPI da filial;
  - EFD PIS/COFINS de filial indo para a filial (volta a somar na matriz).
- **Continua:** o seletor do ICMS (Matriz, cada filial, Ver todas) e o bloco de ICMS de cada filial no Painel anual.
- **Painel anual:** o bloco de IPI se chama só **APURAÇÃO DE IPI** (sem "MATRIZ - CNPJ", pedido de 14/09/2026). Ele e as linhas de PIS, COFINS, CBS e dos impostos pela carga mostram a empresa inteira: a importação de filial soma na matriz, e o IPI digitado no Lançamento é o total. Só o ICMS aparece por estabelecimento.
- **Produção (só leitura, 14/09/2026):** nenhuma filial tinha PIS, COFINS ou IPI gravados; nada a migrar. Só a EMPERIAL tem filial, com 1 mês.

### 8.2 DRE único
- Sai o seletor "CNPJ do DRE" e o DRE de filial.
- **CRÉDITOS:**
  - `CRÉDITO DE ICMS - MTZ`: ICMS a transportar da matriz;
  - `CRÉDITO DE ICMS - <NOME DA FILIAL>`, uma por filial (o CNPJ, se a filial não tiver nome): ICMS a transportar dela no último mês do período;
  - PIS, COFINS e IPI da empresa.
- **Sem filial:** a linha continua "CRÉDITO DE ICMS".
- **ICMS a recolher da filial:** não aparece no DRE.
- **CBS:** PIS + COFINS da empresa.

### 8.3 Cadastro do Lucro Real
- **Ordem:** Identificação, Saldo credor de IPI, Saldo credor de ICMS, Filiais.
- **Implantação do ICMS por estabelecimento:** seletor Matriz / cada filial, com valor e competência (`filiais[i].icmsImplantValor/Comp`). Se o Lançamento da filial tiver saldo credor inicial digitado no mesmo mês, vale o do Lançamento.
- **Editar filial** (grava na hora):
  - o nome, sempre;
  - o CNPJ, só se nenhum PDF foi importado com o número atual e nenhum mês fechado tem valor dela. Os valores digitados nos meses abertos passam para o CNPJ novo.
- **Remover filial** (com confirmação, grava na hora):
  - apaga o ICMS e as importações dela nos meses abertos e refaz faturamento, compras e demais somas da matriz sem ela;
  - mês fechado com valor dela trava a remoção.

### 8.4 Documentos
- **PDFs de exemplo** (EMPERIAL, 08/2026, fora do repositório):
  - Resumo por Acumulador da matriz e da filial;
  - Demonstrativo PIS/COFINS consolidado, no CNPJ da matriz.
- **Aba Importar PDF:** os três já eram lidos. Conferido com os totais impressos:

  | | Matriz 0001-21 | Filial 0002-02 | PIS/COFINS |
  |---|---|---|---|
  | Receita (vendas − devoluções) | 120.568,60 | 445.806,42 | — |
  | Compras | 334.782,73 | 730.958,90 | — |
  | Crédito ICMS do mês | 37.943,71 | 102.147,14 | — |
  | Crédito ICMS rem./devol. | 1.480,62 | 7.195,92 | — |
  | Débito ICMS (vendas) | 16.318,96 | 54.368,80 | — |
  | Crédito PIS / COFINS | — | — | 51.991,86 / 239.477,65 |

- **Defeito corrigido no Cadastro:** "Preencher a partir de PDF" só conhecia os documentos lidos pelo texto. O Acumulador caía no leitor de Cartão CNPJ, e o da filial trocava o CNPJ da empresa pelo dela.
  - Agora o Cadastro usa a mesma leitura posicional da aba Importar PDF (`lerDocumentoPDF`).
  - Aceita Acumulador (matriz ou filial), Demonstrativo PIS/COFINS e Resumo dos Impostos, um ou vários de uma vez.
- **"Cadastrar filial por documento"** (card Filiais) recebe o Resumo por Acumulador da filial:
  - confere a raiz, cadastra a filial e importa o ICMS do mês (faturamento e compras somam na matriz);
  - com o mês fechado, só cadastra;
  - PDF da matriz, de outra raiz ou de outro tipo é recusado com mensagem.

### 8.5 Máscaras e refresh
- **Valor em reais:** os dígitos entram pela direita (`123456` → `1.234,56`), com sinal de menos; valor colado respeita a casa decimal. Vale para todos os campos de valor, capital social e cotas.
- **Data** `dd/mm/aaaa`: abertura, nascimento e o filtro De/Até da auditoria.
- **Competência** `mm/aaaa`: implantação de IPI e de ICMS.
  - O formato gravado não muda: `AAAA-MM` e, na consulta da auditoria, `AAAA-MM-DD`.
  - Competência incompleta barra o Salvar cadastro.
- **Refresh visual:** camada "Atualizando…" de 0,5s com a tela redesenhada.
  - Aparece depois de incluir, editar ou remover filial e depois de gravar documento (Cadastro, filial por documento, Aplicar e lote da aba Importar PDF).
  - A pré-visualização não pisca.

### 8.6 Verificação
- **Testes:** `npm test` (187), `npm run verify` e lint no baseline de 2 erros.
- **App local, sem login**, com a gravação trocada em memória por funções que só anotam o que seria gravado:
  - os 3 PDFs pelos dois caminhos do Cadastro;
  - editar com CNPJ inválido;
  - remover com mês fechado e com mês aberto;
  - seletor da implantação;
  - máscaras digitadas;
  - DRE com MTZ e filial;
  - camada de refresh.
- **Roteiro com login:** `test/roteiro-fase-15.md`.
- **Regras de classificação do Acumulador vistas nos PDFs:** não foram alteradas; ficam em `docs/10-debitos-conhecidos.md`.

---

## 9. Fase 16 — Lucro Presumido com filiais (pedido de 15/09/2026)

**Branch:** `fase-16-presumido-filiais`. **Estimativa:** 6 a 9 horas.

**Pedido dos usuários:** "Lucro presumido tem que ter o mesmo formato do Lucro real, essa questão de separação do ICMS, saldos de ICMS separados no cadastro de empresa e apresentação desses valores no DRE."

### 9.1 Regras confirmadas
- **Mesmo formato do Real.** Tudo o que a fase 15 fez com filial no Lucro Real passa a valer para o Presumido (regra única: `regimeSeparaFiliais` em `src/data/regimes.js`):
  - Cadastro: card Filiais e seletor Matriz/Filial na implantação do saldo credor de ICMS;
  - Lançamento: seletor de estabelecimento no ICMS;
  - Painel anual: blocos de ICMS da matriz e de cada filial;
  - DRE: "CRÉDITO DE ICMS - MTZ" e uma linha por filial;
  - importação do Acumulador de filial, com cadastro automático;
  - aviso de reabertura com a cadeia de cada filial.
- **Títulos iguais aos do Real:** "APURAÇÃO DE ICMS - MATRIZ - &lt;CNPJ&gt;" e "ICMS A RECOLHER DO MÊS" (antes, no Presumido: "APURAÇÃO DE ICMS" e "ICMS A RECOLHER").
- **Só o ICMS separa.** PIS, COFINS, IRPJ, CSLL e ISS continuam da empresa. O Presumido segue sem apuração de IPI.
- **Resumo dos Impostos é consolidado.** O Domínio gera um relatório da empresa toda:
  - o de CNPJ de filial é **recusado** nos quatro caminhos de importação;
  - a linha ICMS em IMPOSTOS do DRE continua sendo a do relatório.
- **Aviso de divergência do ICMS:** o valor do relatório é comparado com o ICMS a recolher da **matriz somado ao de cada filial**. O total continua usando o do relatório.
- **Empresa do Presumido sem CNPJ** não importa Acumulador, como no Real.

### 9.2 Dados
- Produção em 15/09/2026 (só leitura): o Presumido tem 1 empresa (VIVI KIDS), sem filial, com 08/2026 aberto e Acumulador só da matriz. **Nada a migrar.**

### 9.3 Verificação
- `npm test` (188), `npm run verify` e lint no baseline de 2 erros.
- App local, sem login, com dados em memória.
- Roteiro com login: `test/roteiro-fase-16.md`.
