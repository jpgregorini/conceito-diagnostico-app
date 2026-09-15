# Roteiro — Fase 16 (Lucro Presumido com filiais), com login

As regras têm teste (`npm test`) e as telas foram conferidas sem login, com dados em memória. Falta o que exige **sessão real**: gravar na Supabase e ver a tela depois de recarregar. Por isso os passos ficam com o João.

**Antes de começar:**
- Rode `npm run dev` e entre com uma conta de **administrador**.
- Use uma empresa do **Lucro Presumido** **de teste** com CNPJ cadastrado. Não use a VIVI KIDS: a filial de teste ficaria gravada nela.
- Tenha à mão um **Resumo por Acumulador de filial** e o **Resumo dos Impostos** consolidado, os dois de um mês **aberto**.

Para cada passo, anote **passou / falhou** e, se falhou, o que apareceu na tela.

---

## Parte 1 — Cadastro

1. **Empresa do Presumido › Cadastro.**
   - Esperado: aparece o card **Filiais**, igual ao do Lucro Real, com "Cadastrar filial por documento" e "Incluir filial à mão".
2. **Incluir filial à mão**, com um CNPJ válido da mesma raiz, e depois **+ Incluir filial**.
   - Esperado: a tela pisca e a filial aparece na lista.
3. **Implantação — Saldo credor de ICMS.**
   - No seletor **Estabelecimento**, escolha a filial.
   - Digite `30000` no saldo e `082026` na competência.
   - Clique em **Salvar cadastro** e **recarregue (F5)**.
   - Esperado: a filial continua com `300,00` em `08/2026`, e a matriz mantém o próprio saldo.

## Parte 2 — Importação

4. **Importar PDF**: envie o **Acumulador da filial**.
   - Esperado: o aviso diz "o ICMS vai para a apuração própria da filial", e **Aplicar** grava.
5. **Importar PDF**: envie um **Resumo dos Impostos da filial**, se houver.
   - Esperado: "⛔ Este Resumo dos Impostos é da filial…" e o botão bloqueado.
6. **Importar PDF**: envie o **Resumo dos Impostos consolidado** (CNPJ da matriz).
   - Esperado: importa normalmente.

## Parte 3 — Lançamento, Painel anual e DRE

7. **Lançamento** do mês.
   - Esperado:
     - o ICMS tem o seletor **Matriz / Filial / Ver todas (soma)**;
     - a linha se chama **ICMS A RECOLHER DO MÊS**;
     - escolhendo a Filial, aparecem os créditos e os débitos dela.
8. **Aviso de divergência:** compare o ICMS do Resumo com a soma do ICMS a recolher da matriz e da filial.
   - Esperado: se os valores forem iguais, nenhum aviso aparece. Se forem diferentes, aparece "… diferente da apuração do app (matriz + filiais)".
9. **Painel anual.**
   - Esperado:
     - **APURAÇÃO DE ICMS - MATRIZ - &lt;CNPJ&gt;** e, logo abaixo, **APURAÇÃO DE ICMS - FILIAL - &lt;CNPJ&gt; (apelido)**;
     - não existe bloco de IPI (o Presumido não tem apuração de IPI).
10. **Painel do mês › Gerar DRE.**
    - Esperado: em CRÉDITOS aparecem **CRÉDITO DE ICMS - MTZ** e **CRÉDITO DE ICMS - &lt;APELIDO&gt;**, e em IMPOSTOS o ICMS continua sendo o do Resumo.

## Parte 4 — Limpeza

11. **Cadastro › ✕ Remover** na filial de teste e confirme.
    - Esperado: "Filial … removida ✓".
12. **Empresa do Simples › Cadastro.**
    - Esperado: **não** aparece o card Filiais.

---

**O que me mandar de volta:** a lista de passos com passou/falhou e, em qualquer falha, o texto da mensagem que apareceu.
