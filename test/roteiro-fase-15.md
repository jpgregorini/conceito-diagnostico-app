# Roteiro — Fase 15 (filiais só com ICMS, DRE único, documentos, máscaras), com login

Os cálculos têm teste (`npm test`). Os três PDFs foram lidos pelo mesmo leitor do app, e as telas foram conferidas sem login, com a gravação trocada em memória. O que falta exige **sessão real**: gravar na Supabase e ver a tela depois de recarregar. Por isso os passos ficam com o João.

**Antes de começar:**
- Rode `npm run dev` e entre com uma conta de **administrador**.
- Tenha à mão a **EMPERIAL COMERCIO LTDA** (Lucro Real) e os PDFs de 08/2026, que ficam fora do repositório:
  - `1.pdf`: Resumo por Acumulador da matriz;
  - `2.pdf`: Resumo por Acumulador da filial;
  - `3.pdf`: Demonstrativo PIS/COFINS.
- Confirme que **AGOSTO/2026 está aberto**. Importar substitui os valores importados do mês.

Para cada passo, anote **passou / falhou** e, se falhou, o que apareceu na tela.

---

## Parte 1 — Cadastro

1. **EMPERIAL › Cadastro.**
   - Esperado: os cards vêm na ordem Identificação, Implantação — Saldo credor de **IPI**, Implantação — Saldo credor de **ICMS** e Filiais.
2. **Filiais › 📄 Cadastrar filial por documento**, com o `1.pdf` (matriz).
   - Esperado: "⛔ Este é o Resumo por Acumulador da própria empresa (matriz)…". Nada muda.
3. **Mesmo botão**, agora com o `2.pdf` (filial).
   - Esperado:
     - a tela pisca "Atualizando…";
     - aparece "Filial 42.713.428/0002-02 … ICMS de AGOSTO/2026 importado ✓";
     - a filial está na lista.
4. **✏️ Editar** na filial, digite o nome **Loja 2** e clique em **Salvar filial**.
   - Esperado: "Filial … atualizada ✓", e a lista mostra "Loja 2".
5. **✏️ Editar** de novo e troque o CNPJ para **42.713.428/0003-93**.
   - Esperado: "Essa filial tem PDF importado com o CNPJ atual, então o CNPJ não pode ser trocado…". Clique em **Cancelar**.
6. **Implantação — Saldo credor de ICMS.**
   - No seletor **Estabelecimento**, escolha a filial.
   - Digite `30000` no saldo; o campo deve mostrar `300,00`.
   - Digite `082026` na competência; o campo deve mostrar `08/2026`.
   - Volte para **Matriz** (os campos da matriz aparecem), e depois para a filial (o `300,00` continua lá).
   - Clique em **Salvar cadastro** e **recarregue a página (F5)**.
   - Esperado: o saldo da filial continua `300,00` em `08/2026`.
7. **Competência incompleta:** apague até ficar `08/20` e clique em **Salvar cadastro**.
   - Esperado: "⚠ Competência inválida — use mm/aaaa". Nada é gravado. Corrija para `08/2026`.

## Parte 2 — Documentos da matriz

8. **Cadastro › Preencher a partir de PDF**: solte o `1.pdf` e o `3.pdf` juntos.
   - Esperado:
     - "Resumo por Acumulador (Lucro Real) reconhecido" e "+1 documento(s) importado(s)";
     - o CNPJ da empresa continua **42.713.428/0001-21**.
9. **Lançamento › AGOSTO/2026.**
   - Esperado:
     - **PIS e COFINS:** sem seletor de CNPJ, com crédito de PIS **51.991,86** e de COFINS **239.477,65**, e o aviso "PIS, COFINS e IPI ficam na matriz…";
     - **IPI:** sem seletor de CNPJ e sem "saldo credor inicial de IPI da filial";
     - **ICMS:** continua com o seletor Matriz, Filial e Ver todas.
   - Se o mês só tiver esses documentos, a receita é **566.375,02** (matriz + filial) e, com o ICMS na **Matriz**, o débito é **16.318,96**.
   - No ICMS, escolha a **Filial**: débito **54.368,80**.
10. **Máscara no Lançamento:** clique na receita, apague tudo e digite `123456`.
    - Esperado: o campo mostra `1.234,56`. **Não salve**; saia da tela descartando.

## Parte 3 — Painel anual e DRE

11. **Painel anual 2026.**
    - Esperado:
      - o bloco se chama só **APURAÇÃO DE IPI** (sem "MATRIZ - CNPJ") e não existe mais "APURAÇÃO DE IPI - FILIAL";
      - CRÉDITO DE PIS e CRÉDITO DE COFINS são os da empresa inteira (**51.991,86** e **239.477,65** em agosto);
      - continuam **APURAÇÃO DE ICMS - MATRIZ** e **APURAÇÃO DE ICMS - FILIAL - 42.713.428/0002-02 (Loja 2)**.
12. **Painel do mês › AGOSTO/2026 › Gerar DRE.**
    - Esperado:
      - não aparece o seletor "CNPJ do DRE";
      - em CRÉDITOS vêm, nesta ordem, **CRÉDITO DE ICMS - MTZ**, **CRÉDITO DE ICMS - LOJA 2**, crédito de PIS, crédito de COFINS e crédito de IPI;
      - os dois valores de ICMS são o "ICMS A TRANSPORTAR" de agosto da matriz e da filial no Painel anual.
13. **Gerar DRE de uma empresa do Lucro Real sem filial.**
    - Esperado: a linha continua "CRÉDITO DE ICMS", sem "- MTZ".

## Parte 4 — Remover filial e auditoria

14. **Cadastro › Incluir filial à mão**: CNPJ **42.713.428/0003-93** e **+ Incluir filial**.
    - Esperado: a tela pisca e a filial aparece.
    - Clique em **✕ Remover** nessa filial e confirme.
    - Esperado: "Filial … removida ✓", e ela some.
15. **✕ Remover** na filial **Loja 2** e **Cancelar** no aviso.
    - Esperado: o aviso diz que o ICMS e os PDFs dela nos meses abertos serão apagados. Cancelando, nada muda.
16. **Auditoria**: digite `01092026` em **De**.
    - Esperado: o campo mostra `01/09/2026` e a lista filtra a partir dessa data.

---

**O que me mandar de volta:** a lista de passos com passou/falhou e, em qualquer falha, o texto da mensagem que apareceu.
