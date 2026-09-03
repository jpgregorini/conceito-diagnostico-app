# 02 — Segurança do Cliente

**Estimativa:** 7-9h · **Depende de:** 01 · **Destrava:** 09

> **Esta fase não depende do Supabase.** Pode ser fechada e publicada antes de qualquer trabalho de backend. É onde estão os achados críticos que existem no app hoje, rodando na máquina do contador.

---

## Objetivo

Eliminar a cadeia de execução de código arbitrário (C4), impedir perda silenciosa de dados (A7) e fechar os pontos onde o app quebra com estado inesperado.

---

## Pré-requisitos

- Fase 01 concluída (build reproduzível e verificação de paridade funcionando)

---

## Tarefas

### 2.1 — C4: eliminar interpolação em handler inline

`e.id` é interpolado **cru, sem passar por `esc()`**, dentro de 8 handlers `onclick`. Linhas no arquivo original:

| Linha | Trecho |
|---|---|
| 587 | `<tr class="clik" onclick="abrirCadastro('${e.id}')">` |
| 592 | `onclick="abrirCadastro('${e.id}')"` e `onclick="irParaDiag('${e.id}')"` (2 ocorrências) |
| 605 | `<tr class="clik" onclick="abrirDiag('${e.id}')">` |
| 702 | `onclick="abrirDRE('${e.id}')"` |
| 863 | `onclick="abrirDRE('${e.id}')"` |
| 901 | `onclick="abrirDRE('${x.e.id}',state.gAno,'m'+state.gMes)"` |
| 909 | `onclick="abrirDRE('${x.e.id}',state.gAno,'m'+state.gMes)"` |
| 1007 | `onclick="irParaDiag('${e.id}',${ano},'${comp}')"` — `${ano}` e `${comp}` também crus |

Como não há escape, o payload sai tanto pela aspa simples (fecha a string JS) quanto pela dupla (fecha o atributo).

- [ ] Trocar os 8 pontos por delegação de eventos: o elemento recebe `data-id` (e `data-ano` / `data-comp` onde aplicável), e um listener único no container despacha
- [ ] Preferir `dataset` a `getAttribute` para leitura
- [ ] Validar o `id` na leitura: se não casar o formato esperado, ignorar o clique
- [ ] **Não** tentar resolver com `esc()`. Escapar não é a correção certa aqui — tirar dado de dentro de string de código é.

### 2.2 — C4: validar `importBackup`

Estado atual (`app.js`, original `:1632`): a única verificação é `if(!d.empresas) throw 0`, e em seguida `db = d` substitui a base inteira.

- [ ] Validar antes de aceitar: `empresas` é array; cada item tem `id` string no formato esperado; `lancamentos` é objeto com chaves `AAAA-MM`; campos numéricos são numéricos; `config.impostos`, se presente, é array de `{nome, aliquota:number}`
- [ ] **Snapshot automático antes de substituir.** Hoje `db = d` é irreversível — restaurar um backup errado destrói tudo sem desfazer.
- [ ] Mensagem de erro que diz **qual** campo reprovou, não "Arquivo inválido"
- [ ] Rejeitar arquivo acima de um limite razoável antes de fazer `JSON.parse`

### 2.3 — Corrigir `esc()`

`esc()` (original `:416`) escapa apenas `& < > "`. Não escapa `'` nem crase.

Hoje isso **não é explorável** — varredura confirmou que não existe atributo delimitado por aspas simples com interpolação. É defesa em profundidade: no instante em que alguém escrever `attr='${...}'`, vira XSS.

- [ ] Adicionar `'` → `&#39;` e `` ` `` → `&#96;`
- [ ] Teste unitário cobrindo os seis caracteres

### 2.4 — A7: `save()` com tratamento de erro

`function save(){ localStorage.setItem(DB_KEY, JSON.stringify(db)); stamp(); }` (original `:399`). Sem `try/catch`. `QuotaExceededError` (limite ~5MB) aborta a operação no meio do fluxo, sem aviso — o usuário acha que salvou.

- [ ] `try/catch` com toast explícito de falha ao gravar
- [ ] Ao estourar quota: instruir a exportar backup e sugerir limpar anos antigos
- [ ] Indicador de "salvo" só muda depois de a gravação ter sucesso

### 2.5 — Guards de `getEmp()`

`getEmp()` (original `:411`) devolve `undefined` quando `state.empId` aponta para empresa inexistente. `render()` testa apenas se `state.empId` é truthy. Quatro telas desreferenciam direto e estouram `TypeError` com a tela em branco: `viewPainel`, `viewAnual`, `viewCadastro`, `exportCSV`.

Alcançável pelos caminhos de deduplicação da consulta de CNPJ, que removem a empresa corrente, e por backup restaurado com `empId` órfão.

- [ ] Guard central em `render()`: se `state.empId` não resolve, limpar o estado e voltar à lista com aviso
- [ ] Guard defensivo nas 4 funções

### 2.6 — Testes

- [ ] Unitários para `esc()` e para o validador de backup
- [ ] Fixtures de backup malicioso e malformado em `test/fixtures/`

---

## Arquivos tocados

```
src/app.js                  # os 5 pontos acima
src/security/escape.js      # esc() extraído + testado
src/security/backup.js      # validador e snapshot
test/unit/escape.test.js
test/unit/backup.test.js
test/fixtures/backup-malicioso.json
test/fixtures/backup-malformado.json
```

---

## Critério de saída

1. **XSS neutralizado.** Backup com `id` = `x');alert(1);//` é rejeitado na validação. Forçando o valor direto no `localStorage`, clicar na linha da empresa não executa nada.
2. **Payload em campos de texto** (razão social, nome de sócio, observações, nome de banco, nome de imposto) continua inerte: `<img src=x onerror=alert(1)>` renderiza como texto.
3. **Backup malformado** exibe mensagem dizendo qual campo reprovou, e a base permanece intacta.
4. **Snapshot** existe e permite desfazer uma restauração.
5. **Quota:** encher o `localStorage` até o limite produz aviso visível, não falha silenciosa.
6. **`empId` órfão** não deixa a tela em branco.
7. `npm test` verde.
8. Paridade da fase 01 continua passando — nenhuma tela quebrou.

---

## Riscos

| Risco | Mitigação |
|---|---|
| Delegação de eventos quebra clique em linha de tabela | As linhas usam `class="clik"` e há um `onclick="event.stopPropagation()"` na célula de ações (original `:909`). Mapear a hierarquia antes de mexer. |
| Validação estrita rejeita o backup real do contador | Testar contra um backup real antes de fechar a fase. Se reprovar, o validador está errado — não o arquivo. |
| Snapshot ocupa espaço e agrava a quota | Guardar um único snapshot, sobrescrevendo o anterior. |
