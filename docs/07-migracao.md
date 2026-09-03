# 07 — Migração

**Estimativa:** 6-8h · **Depende de:** 06 · **Destrava:** 08

---

## Objetivo

Levar os dados que já existem no `localStorage` do contador para o Supabase, sem perder nada e com prova de que nada se perdeu.

---

## Pré-requisitos

- Fases 05 e 06 concluídas (schema estável, repo funcionando)
- Backup JSON real, exportado pelo contador com o botão "Backup" da barra lateral
- Ambiente `dev` disponível para ensaiar

---

## O que torna isso arriscado

1. **Os IDs não são UUID.** `uid()` gera `'e'+base36`. Toda referência entre empresa e lançamento usa esse valor. A conversão precisa ser consistente ou os lançamentos se desgarram da empresa.
2. **A base pode ter estruturas legadas.** O `migrarDB()` do app trata alguns casos (`codigo`, `responsavel`, `ativo`, `lancamentos` ausentes, conversão de `creditoICMS` para `creditoICMSmes`). Podem existir outros que só aparecem no arquivo real.
3. **Dois formatos de lançamento** no mesmo mapa `lancamentos`, distinguíveis apenas pelo `regimeFiscal` da empresa.
4. **O backup é um retrato**, não uma transação. Se o contador continuar trabalhando depois de exportar, o que ele fizer depois não vem.

---

## Tarefas

### 7.1 — Leitor e validador

- [ ] Reaproveitar o validador da fase 02 (`src/security/backup.js`) — a validação de estrutura já está escrita
- [ ] Estender com as regras específicas de migração: chaves `AAAA-MM` bem formadas, `ano` plausível, `mes` no intervalo, campos numéricos numéricos
- [ ] Aplicar a mesma normalização que o `migrarDB()` do app faz, para não importar dado legado cru

### 7.2 — Conversão de identificadores

- [ ] Gerar um UUID novo para cada empresa
- [ ] Manter um mapa `idAntigo → idNovo` durante toda a importação
- [ ] Guardar o `id` antigo numa coluna ou no `cadastro jsonb` (`id_legado`) — permite conferência posterior
- [ ] Reescrever todas as referências pelo mapa

### 7.3 — Dry-run obrigatório

Nenhuma escrita antes de o relatório ser aceito.

- [ ] Relatório: total de empresas, total de lançamentos por ano, empresas por regime, competências fechadas, conflitos com dados já existentes no destino
- [ ] Lista de avisos: empresas sem razão social, lançamentos com competência inválida, CNPJ duplicado, campos desconhecidos
- [ ] Somatório de receita bruta por ano — o número que o contador reconhece
- [ ] Nada é gravado nesta etapa

### 7.4 — Importação

- [ ] Edge Function com `service_role` (não sofre RLS)
- [ ] Transação: ou entra tudo, ou não entra nada
- [ ] Tabela `import_log` com data, operador, arquivo, contagens e resultado
- [ ] Se a fase 06 decidir semear `tributos_snapshot` para competências já fechadas, é aqui que acontece

### 7.5 — Validação de paridade

O passo que autoriza seguir.

- [ ] Contagem de empresas: origem = destino
- [ ] Contagem de lançamentos por ano e por competência: origem = destino
- [ ] **Somatório de receita bruta anual: origem = destino**
- [ ] Contagem de competências fechadas: origem = destino
- [ ] Amostragem manual: 3 empresas conferidas campo a campo pelo contador
- [ ] **Divergência é bug, não arredondamento.** Não avançar com diferença.

### 7.6 — Ensaio antes do definitivo

- [ ] Rodar a migração completa em `dev` com o backup real
- [ ] Corrigir o que aparecer
- [ ] Repetir até rodar limpo duas vezes seguidas
- [ ] Só então agendar a migração de produção

### 7.7 — Corte

- [ ] Combinar a janela com o contador: ele exporta o backup e **para de usar a versão local**
- [ ] Migrar, validar, liberar o acesso web
- [ ] Guardar o backup de origem fora do repositório, em local seguro
- [ ] Manter a versão local acessível em modo leitura por algumas semanas, como rede de segurança

---

## Arquivos criados

```
supabase/functions/importar-backup/     # dry-run + importação
src/admin/importar.js                   # tela de upload e relatório
sql/006_import_log.sql
test/fixtures/backup-real-anonimizado.json
```

---

## Critério de saída

1. **Dry-run** com o backup real produz relatório completo sem gravar nada
2. **Paridade** — as quatro contagens e o somatório de receita anual batem exatamente
3. **Referências íntegras** — nenhum lançamento órfão; `select count(*) from lancamentos l left join empresas e on e.id = l.empresa_id where e.id is null` retorna 0
4. **Rastreabilidade** — cada empresa importada carrega o `id_legado`
5. **Conferência humana** — o contador valida 3 empresas campo a campo e aprova
6. **Idempotência** — rodar a importação duas vezes não duplica dados
7. **Fechamentos preservados** — competências fechadas continuam fechadas, com data e responsável

---

## Riscos

| Risco | Mitigação |
|---|---|
| Backup com estrutura não prevista | Dry-run revela antes de escrever. Ensaio em `dev` até rodar limpo. |
| Contador trabalhar depois de exportar | Janela de corte combinada. Ele para de usar o local ao exportar. |
| Divergência de somatório | Não avançar. Investigar até zerar. É o número que ele confere. |
| Backup real contém dados de clientes | Trabalhar no ambiente do cliente sempre que possível. Não guardar cópia fora do necessário; apagar ao fim. |
| Migração de produção falhar no meio | Transação. `dev` ensaiado. Backup de origem preservado. |
