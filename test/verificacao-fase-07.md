# Verificação — Fase 07 · Migração

Executado em 05/09/2026 contra o Postgres local (Docker, `scripts/db-local.sh`)
e contra o projeto Supabase real **Banco de Dados CDA**
(`pjuqpjdjngzhxiayakfp`). Mesmo resultado nos dois: **23 asserções, 23
passaram**.

Nada foi verificado por leitura de código. Cada linha abaixo foi rodada.

> **O que esta fase NÃO fez:** a migração de verdade. Ela precisa do arquivo de
> backup do escritório e da janela de corte combinada com o contador — nenhum
> dos dois existe ainda. O mecanismo está pronto e verificado com backup
> fictício; o roteiro do dia está em
> [`roteiro-migracao.md`](roteiro-migracao.md).

---

## Critérios de saída

| # | Critério | Resultado |
|---|---|---|
| 1 | Dry-run produz relatório completo sem gravar nada | **passou** |
| 2 | Paridade — contagens e somatório de receita anual batem | **passou** (ao centavo) |
| 3 | Referências íntegras — nenhum lançamento órfão | **passou** |
| 4 | Rastreabilidade — cada empresa carrega o `id_legado` | **passou** |
| 5 | Conferência humana — o contador valida 3 empresas | **depende do arquivo real** ([roteiro](roteiro-migracao.md)) |
| 6 | Idempotência — importar duas vezes não duplica | **passou** |
| 7 | Fechamentos preservados — com data e responsável | **passou** |

---

## As 23 asserções

`sql/verificacao-fase-07.sql`, rodado no Postgres local e na Supabase:

```
FASE 07: 23 verificações, todas passaram.

[seg] analista NÃO importa: migrar a base do escritório é ato de admin
[1] dry-run NÃO gravou nenhuma empresa: o relatório vem antes da escrita
[1] o relatório traz 3 empresas, 4 lançamentos e 1 competência fechada
[2] receita bruta por ano em CENTAVOS: 2026 = 350.000,85 e 2025 = 10.000,00
[2] lançamentos por ano separados corretamente (2026=3, 2025=1)
[1] CNPJ repetido no arquivo aparece no relatório — como AVISO, não como recusa (débito 1.5)
[1] o próprio ensaio ficou registrado em import_log, com quem o rodou
[2] importação gravou as 3 empresas e os 4 lançamentos
[2] PARIDADE: contagens e somatório lidos do BANCO batem com o arquivo, ao centavo
[3] nenhum lançamento órfão: as referências foram reescritas pelo id derivado
[4] cada empresa importada carrega o id_legado: dá para voltar ao registro do arquivo
[4] o id novo é DERIVADO do antigo: uuid_do_legado(id_legado) devolve a própria linha
[4] o id derivado tem versão e variante válidas — passa no ehUUID() do cliente
[7] competência fechada chegou FECHADA, com data e responsável originais
[7] o mês importado fechado é protegido pela trigger, igual a um fechado pela tela
[6] segunda rodada não inseriu nada: a idempotência vem da chave primária derivada
[6] o total continua 4 lançamentos depois de importar duas vezes
[6] reimportar NÃO sobrescreve o que foi corrigido pela tela desde a primeira rodada
[trilha] as 4 rodadas (1 ensaio + 3 importações) ficaram registradas em import_log
[trilha] nem o admin altera o import_log: quem importa não reescreve o registro de que importou
[trilha] analista não enxerga o import_log: ele carrega contagens da base inteira
[1] payload malformado é recusado nomeando o problema, não com erro de cast
[seg] anon não executa importar_backup: importar base não é operação de quem não entrou
```

### A verificação foi testada contra si mesma

Uma suíte que passa não prova nada até falhar quando deveria. Com
`uuid_do_legado` trocado por `gen_random_uuid()` — ou seja, id que deixa de
ser derivado do legado — **8 asserções reprovam**, entre elas a paridade, a
idempotência, a rastreabilidade e a preservação do fechamento. Restaurada a
função, as 23 voltam a passar.

O experimento também achou um defeito no próprio arranjo: `falhas := falhas ||
'texto'` sem `::text` faz o Postgres interpretar o literal como literal de
ARRAY, e o script morria com `malformed array literal` em vez de listar a
falha. Corrigido nas 10 ocorrências — o defeito só apareceria no dia em que
algo desse errado de verdade.

---

## 2 — a receita, ao centavo

O critério é "somatório de receita bruta anual: origem = destino". A armadilha
é o tipo: `numeric` do Postgres é exato e o `Number` do JavaScript não.
`100000.50 + 50000.25 + 200000.10` em ponto flutuante dá `350000.84999999997`.
Comparar float com numeric reprovaria por um centavo que não existe.

Os dois lados somam em **centavos inteiros**. E são dois códigos diferentes:

- **origem** — `relatorioOrigem()`, em JavaScript, lendo o arquivo antes de
  qualquer escrita;
- **destino** — `contagem_das_empresas()`, em SQL, lendo as **linhas gravadas**.

Se os dois saíssem do mesmo lugar, a paridade provaria apenas que o código
concorda consigo mesmo.

Qual campo é a receita depende do **regime da empresa** (`dados.regime`,
carimbado pelo mapper), nunca do conteúdo do lançamento — um lançamento de
Demais Regimes com `receitas` sobrando de uma troca de regime somaria duas
vezes.

---

## 6 — idempotência sem tabela de-para

O id novo é **derivado** do id antigo:

```
uuid_do_legado('e9dv4ktvta') → sempre o mesmo UUID
```

Rodar a importação de novo esbarra na própria chave primária e não insere
nada. Não existe tabela de controle que alguém possa truncar, nem
`gen_random_uuid()` que faça a segunda rodada duplicar a base inteira.

O id derivado tem **versão 5 e variante 8 carimbadas à mão**. Não é cosmético:
um md5 cru passa no `::uuid` do Postgres e é RECUSADO pelo `ehUUID()` do
cliente (5.4) — a empresa existiria no banco e sumiria da tela.

E é `on conflict do nothing`, nunca `do update`: reimportar não pode desfazer o
que alguém corrigiu pela tela depois da primeira rodada. O backup é mais velho
que o trabalho feito desde então.

---

## 7 — o mês fechado chega fechado

`fechado`, `fechado_em` e `fechado_por` entram por esta função e por nenhum
outro lugar do sistema. A trigger `lanc_protege_fechado` (fase 06) é `before
update` — o INSERT da importação passa, e fechar por UPDATE continua
impossível. Verificado nos dois sentidos: o mês importado como fechado carrega
data e responsável originais **e** recusa UPDATE logo depois.

---

## Testes de unidade

`test/unit/importacao.test.js` — **27 testes**, do total de 113.

O que eles cobrem que o SQL não alcança: a normalização (as regras do
`migrarDB()` aplicadas ao arquivo), a separação das competências ilegíveis, os
avisos, o payload, e a paridade com **divergência de um centavo** — que é o
tamanho de erro que passa despercebido.

Dois deles rodam sobre arquivos de verdade: `backup-real.json` (gerado pelos
construtores do próprio app na fase 02) e
`backup-migracao-exemplo.json` (novo, fictício, com as armadilhas da migração:
`creditoICMS` legado, empresa sem razão social, CNPJ repetido e competência
`2026-13`).

---

## No navegador

Contra o `dist/` servido em `http://localhost:4173`.

### O achado que a tela produziu

Na primeira passagem, o arquivo de exemplo foi **recusado inteiro**:

```
Em empresas[2].lancamentos["2026-13"]: a competência precisa estar no formato AAAA-MM
```

O validador da fase 02 reprova o backup inteiro por uma chave torta. Numa
restauração isso está certo. Numa migração é exatamente o risco declarado no
plano — devolver cinco anos de base para quem não pode consertá-la no meio da
janela de corte.

Passou a ser assim: a competência ilegível **sai** do que vai ser importado (o
mês 0-based da coluna sairia errado e o `check (mes between 0 and 11)`
recusaria a transação), vira **aviso nomeado** — empresa, chave e motivo — e
aparece em vermelho no relatório como "competências ilegíveis (não entram)".
Nada é descartado em silêncio e nada é recusado por atacado. O que ainda
reprova é o que não dá para reportar e seguir: id com caractere capaz de fechar
um atributo (C4) e campo numérico com texto onde o DRE vai somar.

### O que foi medido

| O que | Resultado |
|---|---|
| Relatório do arquivo de exemplo | 3 empresas, 7 lançamentos, 2 fechadas, 1 ilegível; receita 2025 = 622.000,55 e 2026 = 359.000,85 |
| Avisos | os 3 esperados, cada um nomeando a empresa |
| Botão "Importar agora" **antes** do ensaio | **não existe na tela** |
| Confirmar com o campo vazio | 0 chamadas ao servidor |
| Confirmar digitando "sim" | 0 chamadas ao servidor |
| Confirmar digitando IMPORTAR | 1 chamada |
| Depois do sucesso | recarrega a base (3 requisições) — a memória ficou velha no instante do INSERT |
| Paridade com 1 centavo de diferença | **⚠ Importado COM DIVERGÊNCIA**, "NÃO libere o acesso", com os dois números lado a lado |
| Com divergência | a base **não** é recarregada |

O ensaio contra a Supabase real, antes da migration ser aplicada lá, devolveu
`Could not find the function public.importar_backup` — o que confirma que a
chamada sai com a assinatura certa e chega ao PostgREST. Depois de aplicada, as
23 asserções rodaram no projeto real.

---

## Desvios do plano

**Não é Edge Function com `service_role`.** O plano pedia isso; virou função
`security definer` no banco. Duas razões:

1. **Transação.** O critério é "ou entra tudo, ou não entra nada". Uma Edge
   Function fala com o banco por PostgREST, um request por operação — não há
   transação atravessando requests. Uma importação de 200 empresas × 5 anos que
   falhasse na empresa 137 deixaria a base pela metade.
2. **`service_role` ignora RLS inteira.** Uma função com verificação de papel
   explícita na primeira linha faz o necessário sem colocar em circulação a
   chave que apaga qualquer coisa.

**O arquivo virou `008_importacao.sql`**, não `006_import_log.sql`: 006 e 007 já
estavam gastos. Mesma decisão da fase anterior.

**A tela ficou em `src/admin/importar.js`, como o plano pedia**, e a regra pura
em `src/data/importacao.js`. O plano não previa a segunda; ela existe pelo
mesmo motivo da apuração de ICMS na 05 e do fechamento na 06 — `app.js` não
carrega fora do navegador, e regra que decide número fiscal sem teste é regra
que muda sozinha.

**CNPJ duplicado não bloqueia.** O plano listava como aviso e a fase 04 já
tinha criado o índice de CNPJ **sem `unique`** justamente esperando por isto.
Uma versão intermediária desta fase recusava a importação nesse caso — foi
removida: matriz e filial dividem raiz de CNPJ, a base real pode já ter
duplicatas, e decidir o que fazer com elas é do contador (débito 1.5).

**`import_log` é somente-leitura para quem usa o sistema**, e só admin
enxerga. Mesma regra da trilha de fechamento: quem é auditado não escreve a
própria auditoria.

**O dry-run grava uma linha — em `import_log`.** "Nada é gravado nesta etapa"
vale para dado de negócio. O registro de que o ensaio aconteceu, e de quem o
rodou, é o oposto de gravar dado: é a prova de que alguém olhou o relatório
antes de mandar valer.

---

## Pipeline

```
build      2 147 992 bytes, config injetada por ambiente
paridade   zero divergência — +155 e −3 declaradas em test/paridade-desvios.json
testes     113 passando (27 novos de importação)
lint       2 erros — os mesmos dois herdados da entrega original
sql        14 arquivos, sintaxe conferida
advisor    12 avisos: 11 herdados e 1 novo (importar_backup, security definer)
           — intencional e comentado na própria função
```

Banco ao fim, na Supabase: 6 empresas, 1 lançamento, 1 evento de fechamento e
6 alíquotas — **dados do próprio cliente**, do roteiro de dois usuários que ele
executou hoje. Todo dado de teste desta fase foi apagado, nos dois bancos:
0 linhas em `import_log`, nenhuma empresa `fase07`, nenhum usuário
`@fase07.local`.
