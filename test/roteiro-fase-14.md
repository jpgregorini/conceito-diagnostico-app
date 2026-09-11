# Roteiro — Fase 14 (ajustes dos regimes), com login

Os cálculos têm teste (`npm test`) e o leitor do Resumo dos Impostos foi conferido com o PDF real. O que falta exige **sessão real**: gravar, importar e abrir o DRE. Por isso os passos ficam com o João.

**Antes de começar:** `npm run dev`, entrar com conta de **administrador** e ter à mão:
- a **BELLA DONNA** (Lucro Real, 07/2026 aberto);
- a **VIVI KIDS** (Lucro Presumido, 08/2026) e o PDF `Empresa 587 - VIVI KIDS COMERCIO DE ROUPAS LTDA.pdf`;
- uma empresa do **Simples** com junho/2026 fechado.

Nada aqui altera mês fechado. Para cada passo, anote **passou / falhou** e, se falhou, o que apareceu na tela.

---

## Parte 1 — Barra lateral e Simples

1. **Barra lateral › Diagnósticos.**
   - Esperado: Lucro Real, Lucro Presumido, Simples Nacional, nessa ordem.
2. **Simples › empresa › Painel do mês › JUNHO/2026 › Gerar DRE.**
   - Esperado: o DRE mostra **JUNHO**, não o mês atual.

## Parte 2 — Lucro Real

3. **BELLA DONNA › Cadastro › Filiais.**
   - Digite o CNPJ **32.805.399/0003-36** em "Incluir filial à mão" e clique **+ Incluir filial**.
   - Esperado: aviso "Filial … incluída ✓ — 1 mês(es) aberto(s) separado(s) da matriz", e a filial aparece na lista.
4. **Painel anual 2026.**
   - Esperado: depois de LUCRO/PREJUÍZO, nesta ordem, CRÉDITOS PIS / COFINS, APURAÇÃO DE IPI - MATRIZ, APURAÇÃO DE IPI - FILIAL, APURAÇÃO DE ICMS - MATRIZ, APURAÇÃO DE ICMS - FILIAL.
   - Em julho, o ICMS da matriz ficou menor e o da filial aparece no bloco dela.
5. **Lançamento › JULHO/2026.**
   - Esperado:
     - IMPOSTOS FEDERAIS primeiro (PIS, COFINS, IPI), uma linha horizontal, depois IMPOSTO ESTADUAL — ICMS;
     - ao lado de PIS, COFINS, IPI e ICMS, um dropdown com Matriz, a filial e Ver todas.
   - Escolha a **filial** no PIS e digite 100 no crédito. Em **Ver todas**, o campo mostra a soma e não deixa editar. Não salve.
6. **Gerar DRE** de um mês **fechado** de uma empresa do Lucro Real **sem filial** (tire print antes da atualização, se puder).
   - Esperado: mesmos números de antes; não aparece seletor de CNPJ.
7. **Cadastro da BELLA DONNA.**
   - Esperado: a filial 0003-36 **não** tem o botão ✕ (já tem valores).
   - Se quiser testar a remoção, inclua uma filial inventada da mesma raiz sem valores, remova com ✕ e confira que ela some.

## Parte 3 — Lucro Presumido

8. **VIVI KIDS › Lançamento › AGOSTO/2026.**
   - Esperado: não existem mais as caixas "IPI destacado nas vendas", "ICMS-ST nas vendas" e "ICMS das devoluções de venda"; aparece o aviso "Nenhum Resumo dos Impostos importado".
9. **Importar PDF** com o arquivo da VIVI KIDS.
   - Esperado: "Resumo dos Impostos (Domínio) reconhecido", com ICMS 10.988,05, PIS 3.619,72, COFINS 16.707,09, CSLL 5.969,77, IRPJ 6.633,08 e total geral 43.917,71. Clique em Aplicar.
10. **Lançamento › AGOSTO/2026.**
    - Esperado: as duas tabelas iguais às do relatório, total geral **43.917,71**, e a carga calculada sobre a receita do mês.
11. **Cadastro da VIVI KIDS.**
    - Esperado: o bloco "Lucro Presumido — parâmetros do cálculo" (presunção e LC 224) não existe mais.
12. **Importar o mesmo PDF numa empresa do Lucro Real.**
    - Esperado: "O Resumo dos Impostos só vale para empresas do Lucro Presumido", com o botão bloqueado.

---

**O que me mandar de volta:** a lista de passos com passou/falhou e, em qualquer falha, o texto da mensagem que apareceu.
