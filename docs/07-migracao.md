# 07 — Migração

**Estimativa:** 6-8h · **Depende de:** 06 · **Destrava:** 08

> **Mecanismo concluído em 05/09/2026.** Seis dos sete critérios de saída
> fecharam, verificados com backup fictício no Postgres local e na Supabase —
> 23 asserções, 27 testes de unidade e a tela exercitada no navegador
> ([`test/verificacao-fase-07.md`](../test/verificacao-fase-07.md)).
>
> **A migração de verdade não foi feita, e não podia ser:** ela depende do
> arquivo de backup do escritório e da janela de corte combinada com o
> contador (7.6 e 7.7), e do critério 5 — a conferência de 3 empresas campo a
> campo, que é humana por definição. O roteiro do dia está em
> [`test/roteiro-migracao.md`](../test/roteiro-migracao.md).
>
> Cinco coisas mudaram em relação ao plano, e estão em **Decisões tomadas na
> execução**: não é Edge Function, o arquivo virou `008`, a regra pura saiu
> para arquivo próprio, competência ilegível deixou de reprovar o backup
> inteiro, e CNPJ duplicado não bloqueia.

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

---

## Decisões tomadas na execução

**Função no banco, não Edge Function com `service_role`.** O critério é "ou
entra tudo, ou não entra nada". Uma Edge Function fala com o banco por
PostgREST, um request por operação — não existe transação atravessando
requests, e uma importação que falhasse na empresa 137 deixaria a base pela
metade com rollback escrito à mão. Uma função `security definer` roda numa
transação por construção, e verifica `papel = 'admin'` na primeira linha, sem
colocar em circulação a chave que ignora RLS inteira.

**`008_importacao.sql`, não `006_import_log.sql`.** 006 e 007 já estavam
gastos. Renumerar migration aplicada é pior do que a numeração ficar fora do
texto do plano.

**Regra pura em `src/data/importacao.js`.** O plano previa só
`src/admin/importar.js`. A normalização, o relatório de origem, o payload e a
paridade decidem NÚMERO e por isso saíram do arquivo de tela: `app.js` não
carrega fora do navegador. Mesmo motivo da apuração de ICMS na 05 e do
fechamento na 06.

**Competência ilegível virou aviso, não recusa.** O validador da fase 02
reprova o backup inteiro por uma chave `2026-13`. Numa restauração isso está
certo; numa migração é o risco declarado da fase — devolver cinco anos de base
para quem não pode consertá-la no meio da janela de corte. Agora a competência
ilegível sai do que vai ser importado, é NOMEADA no relatório (empresa, chave e
motivo) e aparece em vermelho como "competências ilegíveis (não entram)". Nada
some em silêncio, nada é recusado por atacado.

**CNPJ duplicado não bloqueia.** A fase 04 criou o índice de CNPJ sem `unique`
justamente esperando esta fase: matriz e filial dividem raiz, a base real pode
já ter duplicatas, e o débito 1.5 registra que o app não modela grupo. Uma
versão intermediária desta fase recusava a importação nesse caso — foi
removida. O relatório mostra quais são; quem decide é o contador.

**Idempotência pela chave primária.** O id novo é derivado do antigo por
`uuid_do_legado()`, com versão e variante carimbadas para passar no `ehUUID()`
do cliente. Não há tabela de-para para alguém truncar, e a segunda rodada
esbarra na própria chave. `on conflict do nothing`, nunca `do update`:
reimportar não desfaz o que já foi corrigido pela tela.
