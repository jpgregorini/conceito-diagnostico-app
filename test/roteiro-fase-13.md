# Roteiro — Fase 13 (Lucro Presumido e Lucro Real), com login

Os cálculos foram testados por `npm test` e as telas foram abertas no navegador com empresas fictícias em memória. O que falta exige **sessão real**: gravar, fechar, reabrir e importar PDF. Por isso os passos ficam com o João.

**Antes de começar:** `npm run dev`, entrar com uma conta de **administrador** e ter à mão:
- uma empresa do **Lucro Presumido** com lançamento em 08/2026;
- uma do **Lucro Real** com CNPJ cadastrado.

Nada aqui altera mês fechado.

Para cada passo, anote **passou / falhou** e, se falhou, o que apareceu na tela.

---

## Parte 1 — Abas

1. **Barra lateral › Diagnósticos.**
   - Esperado: "Simples Nacional", "Lucro Presumido" e "Lucro Real". "Demais Regimes" não existe mais.
2. **Abra Lucro Presumido, depois Lucro Real.**
   - Esperado: cada aba lista só as empresas do seu regime.

## Parte 2 — Lucro Presumido

3. **Cadastro da empresa LP.**
   - Esperado: bloco "Lucro Presumido — parâmetros do cálculo".
   - Preencha presunção IRPJ **8** e CSLL **12** e deixe LC 224 em "Padrão". Salve.
4. **Lançamento › AGOSTO/2026.**
   - Esperado: não há mais campo para digitar a carga. "% CARGA TRIBUTÁRIA (calculada)" aparece preenchido.
   - A tabela mostra PIS, COFINS, IRPJ (estimativa do mês), CSLL, ICMS (a recolher da apuração), ISS e IPI.
5. **No mesmo Lançamento, confira a apuração de ICMS.**
   - Esperado: **ICMS A RECOLHER = 10.988,05** e ICMS A TRANSPORTAR = 0,00.
   - É o número real da empresa; a tela antiga mostrava −10.988,05 a transportar.
6. **Digite qualquer valor em "ISS" no ajuste manual.**
   - Esperado: o total e a carga mudam na hora. Não salve.
7. **Painel anual.**
   - Esperado: no bloco APURAÇÃO DE ICMS aparecem as linhas "OUTROS CRÉDITOS DE ICMS" e "ICMS A RECOLHER". Não há bloco de IPI.
8. **Trava do trimestre** (só se houver lançamento em JUL/2026 aberto). Tente fechar **SETEMBRO** com JULHO aberto.
   - Esperado: aviso "Feche antes JUL/2026…" e o mês continua aberto.

## Parte 3 — Lucro Real

9. **Cadastro da empresa LR.**
   - Esperado: blocos "Implantação — Saldo credor de IPI" e "Filiais" ("Nenhuma filial importada ainda").
10. **Painel anual de um mês JÁ FECHADO.** Tire um print antes e compare com o de antes da atualização.
    - Esperado: impostos, ICMS a transportar e lucro **iguais**.
    - Novidades visíveis:
      - bloco APURAÇÃO DE IPI entre LUCRO/PREJUÍZO e o ICMS;
      - título "APURAÇÃO DE ICMS - MATRIZ - CNPJ";
      - linhas OUTROS CRÉDITOS e ICMS A RECOLHER DO MÊS.
11. **Lançamento de um mês ABERTO.**
    - Esperado: campo "DÉBITO DE IPI" e o grupo "Apuração de IPI".
    - Digite crédito de IPI 200 e débito 1.500: **IPI A RECOLHER = 1.300,00**. Não salve.
12. **Importar PDF da filial** (só se houver um Resumo por Acumulador de CNPJ da mesma raiz, final 0002 ou outro).
    - Esperado:
      - aviso "Filial XXXX: o ICMS vai para a apuração própria da filial…" e "A filial será cadastrada automaticamente";
      - depois de aplicar, o Cadastro lista a filial;
      - o Painel anual mostra "APURAÇÃO DE ICMS - FILIAL - CNPJ";
      - o seletor "Estabelecimento (ICMS)" aparece no Lançamento.
    - Repita pelo **Cadastro**, arrastando 2 PDFs de uma vez (o 2º da filial), e **recarregue a página**. Esperado: a filial continua listada no Cadastro.
13. **Empresa LR sem CNPJ.** Crie uma empresa de teste do Lucro Real sem CNPJ e tente importar um PDF.
    - Esperado: "Cadastre o CNPJ da empresa antes de importar". Exclua a empresa de teste depois.

---

**O que me mandar de volta:** a lista de passos com passou/falhou, o print do passo 10 (antes e depois) e, em qualquer falha, o texto da mensagem que apareceu.
