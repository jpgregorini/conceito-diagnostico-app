# 10 — Débitos Conhecidos

**Estimativa:** 2-3h (redação) · **Depende de:** 01

> **Este documento é um entregável para o cliente.** Lista o que foi encontrado na auditoria e **não** será corrigido neste projeto, com impacto e custo estimado de correção. A decisão de contratar cada item é do contador.

Nada aqui é bloqueador para colocar o sistema no ar. São coisas que já existem hoje, na versão que roda na máquina dele.

---

## 1. Números e regras contábeis

### 1.1 — Painel Anual de Demais Regimes não fecha a conta `[R1]`

**O que acontece.** No Painel Anual de Lucro Real/Presumido, o TOTAL DESPESAS inclui **aluguel** e **distribuição de lucros**, mas essas duas contas **não aparecem como linha** na tela. As linhas visíveis são: receita, compras, os 7 impostos, total de impostos, folha, outras despesas 2 e 3, total despesas, lucro.

Quem somar as linhas exibidas vai encontrar um valor menor que o TOTAL DESPESAS, sem explicação visível.

**Onde.** O cálculo agrupa as quatro contas (`aluguel`, `distribuição`, `outras despesas 2`, `outras despesas 3`) num item único que entra no total, mas o painel só exibe as duas últimas.

**Por que não corrigimos.** Existem duas correções possíveis e elas dão resultados diferentes: exibir as duas linhas que faltam (o total continua igual) ou tirá-las do total (o lucro muda). **É decisão contábil, não técnica.** O próprio documento "Mapa Painel Anual" do escritório define o TOTAL DESPESAS incluindo aluguel e distribuição — o que sugere que a correção certa é exibir as linhas, mas isso precisa ser confirmado por quem responde pelo número.

**Impacto.** Alto na confiança. É o tipo de diferença que o cliente final do escritório encontra.

**Custo estimado.** 2-3h, uma vez definida a regra.

---

### 1.2 — Conversão de valores colados de planilha `[R3]`

**O que acontece.** A função que converte texto em número remove **todos** os pontos, porque no formato brasileiro o ponto é separador de milhar. Isso está correto para `1.234,56`.

Mas quando alguém cola um valor no formato americano — `1234.56`, comum ao copiar de planilha ou sistema estrangeiro — o resultado vira **123456**. Erro de cem vezes, sem nenhum aviso.

**Por que não corrigimos.** Corrigir o caso americano sem quebrar o brasileiro exige testar a mudança contra os PDFs reais do escritório, porque essa mesma função converte **todos os valores extraídos de todos os relatórios**. Sem esse teste, o risco de introduzir erro silencioso é maior que o benefício.

**Impacto.** Médio. Depende de o time colar valores de fontes externas.

**Custo estimado.** 3-4h, incluindo a regressão com os PDFs do escritório.

---

### 1.3 — Campos sem regra documentada

Aparecem no formulário do Simples e no Histórico, mas o "Mapa Painel Anual" não diz de onde vêm nem como se relacionam com a receita:

`receitas de cartão`, `receitas de notas de saída`, `receita com Pix`, `compras fora do estado`, `DIFAL pago`, `plataforma de venda`, `valor declarado`, `RBT12 proporcional`.

Há ainda uma regra invisível: ao importar um documento, o **valor declarado é preenchido automaticamente com a receita**. Isso não está em lugar nenhum da documentação.

**Recomendação.** Documentar no Mapa. Custo: 1-2h com o contador.

---

### 1.4 — RBT12 e alíquota nominal são guardados mas não conferem nada

O Mapa diz que servem "para conferir o DAS". O sistema apenas armazena os valores; nenhuma validação cruza RBT12, alíquota nominal e o DAS lançado.

O alerta de alíquota efetiva acima de ~33% é apenas visual: não impede fechar a competência nem fica registrado.

**Custo estimado.** 4-6h para transformar em validação de verdade.

---

### 1.5 — Matriz e filial `[RESOLVIDO para o Lucro Real na fase 13]`

> **Fase 13 (10/09/2026).** No Lucro Real a filial passou a existir: é cadastrada automaticamente pelo PDF, e o ICMS dela tem apuração própria. O que segue somado na matriz (faturamento, compras, PIS/COFINS, IPI) é regra confirmada pelo escritório. Continuam como descrito abaixo: o **Lucro Presumido**, que ainda soma o ICMS da filial na matriz, e a Folha/Comparativo de filial (item 1.8). Texto original:

O sistema **soma** matriz e filiais da mesma raiz de CNPJ ao importar, e bloqueia importar CNPJ de raiz diferente. Mas não existe modelagem de grupo: nenhum vínculo matriz-filial, nenhuma raiz de CNPJ armazenada. A soma é efeito colateral de importar tudo na mesma empresa.

Funciona hoje. Vira problema no dia em que o escritório precisar de relatório separado por filial.

**Custo estimado.** 8-12h.

---

### 1.6 — Campos mortos

`quantFuncionarios` é criado em todo lançamento e nunca lido. Os parsers gravam `vendasReceita` e `devolucao`, que nenhum cálculo usa. Sobra também código sem uso (`showRawCad`, `irParaEditar`, e uma função que ignora o próprio argumento).

**Impacto.** Nenhum no resultado. Confunde quem for mexer depois.

**Custo estimado.** 1-2h.

---

### 1.7 — Meses fechados antes do registro de alíquotas `[decisão pendente da fase 06]`

**O que mudou.** A partir da fase 06, fechar uma competência de Lucro Real/Presumido **congela** a tabela de alíquotas daquele momento. Alterar uma alíquota depois não mexe mais no DRE de nenhum mês já fechado — ele continua reproduzível, e a tela diz de onde veio cada número.

**O que ficou pendente.** Os meses que já estavam fechados **antes** dessa mudança não têm essa foto: ninguém registrou quais alíquotas valiam quando eles foram fechados. Hoje o sistema recalcula esses meses pela tabela vigente e **marca "sem snapshot" na tela**, junto do aviso de que os valores podem não ser os do fechamento original.

**A decisão é do contador**, porque muda número histórico:

| Caminho | O que acontece | Custo |
|---|---|---|
| **Deixar como está** (atual) | O mês antigo mostra o número recalculado, sinalizado como sem foto. Nada é inventado. | 0 |
| **Semear a foto na migração** (fase 07) | Assume-se que as alíquotas de hoje eram as de então e grava-se isso como se fosse fato. | 2-3h |
| **Semear com a tabela de uma data informada** | O contador informa quais alíquotas valiam em cada período, e a migração usa isso. | 4-6h + o levantamento |

Escolhemos o primeiro por ser o único que não inventa história. Os outros dois só fazem sentido se o escritório souber, com documento, quais alíquotas valiam — e nesse caso o terceiro é o certo, não o segundo.

**Impacto.** Baixo se o escritório está começando a usar o sistema agora (nenhum mês fechado antes). Cresce com o volume de fechamentos anteriores à migração.

---

### 1.8 — Folha e Comparativo de filial sobrescrevem a matriz `[achado na fase 13]`

**O que acontece.** O Resumo por Acumulador e o EFD de uma filial são somados à matriz (no Lucro Real, desde a fase 15, só o ICMS da filial fica na filial; faturamento, compras, PIS/COFINS e IPI seguem somados). A **Folha** e o **Comparativo** de uma filial **substituem** o valor da matriz naquele mês: importar a folha da filial depois da folha da matriz apaga a folha da matriz.

**Por que não corrigimos.** Não fazia parte do pedido da fase 13, e mudar a regra muda número (a folha e as compras do mês).

**Custo estimado.** 2-3h.

### 1.9 — Lucro Presumido: pontos da LC 224/2025 que o app não trata `[DEIXOU DE EXISTIR na fase 14]`

> **Fase 14 (11/09/2026).** O app não calcula mais o Presumido: os impostos vêm do Resumo dos Impostos do Domínio, que já aplica a LC 224. Texto original:

A fase 13 aplica a LC 224 pelo acumulado do ano, que é a parte obrigatória da IN RFB 2.306/2026. Três pontos ficaram de fora **por decisão do escritório**:

| Ponto | O que acontece hoje | Custo |
|---|---|---|
| Dedução opcional no 4º trimestre (art. 15, § 5º, I-b e II-b) | o app não recalcula os trimestres anteriores nem deduz em dezembro o que foi pago a mais | 6-8h |
| Início ou encerramento de atividade no ano (§ 9º) | o limite anual é sempre R$ 5 mi, não proporcional | 2-3h |
| Ano de 2026 | a LC 224 só é aplicada a partir de 2027, porque as empresas entraram no app em 08/2026 sem a receita de janeiro a julho | 3-4h (campos de receita anterior + limite especial da CSLL em 2026) |

### 1.10 — Trava do trimestre do Presumido só na tela `[DEIXOU DE EXISTIR na fase 14]`

> **Fase 14 (11/09/2026).** A trava saiu junto com a calculadora: sem cálculo trimestral no app, fechar um mês não depende dos anteriores. Texto original:

**O que acontece.** O fim de trimestre só fecha com os meses anteriores fechados, mas a trava está na tela, não no banco. Quem chamasse a função de fechamento pelo console passaria. É o mesmo nível de proteção da cadeia de ICMS, que também é só da tela.

**Custo para levar ao servidor.** 2-3h, com migration testada no banco local.

### 1.11 — Três casos de classificação do Resumo por Acumulador `[achado na fase 15]`

**O que acontece.** Conferido com os PDFs da EMPERIAL de 08/2026:

| Caso | Como o app classifica | Efeito no PDF de exemplo |
|---|---|---|
| CFOP 1653 (combustível para consumo final) | compra, porque a descrição tem "COMPRA" | R$ 200,00 a mais em compras da filial |
| CFOP 1907 (retorno de depósito fechado) e 1949 (outra entrada) | "crédito de ICMS rem./devol." | R$ 5.803,08 de ICMS nessa linha, na filial |
| Documento fiscal cancelado com ICMS | fica de fora | R$ 10,71 de ICMS impresso no total de entradas da filial não entra no crédito |

**Por que não corrigimos.** É regra contábil: quem decide é o escritório, e mudar a classificação muda número de mês já importado.

**Custo estimado.** 2-3h (classificação por CFOP e teste com os PDFs).

---

## 2. Segurança e privacidade

### 2.1 — Consulta de CNPJ contradiz o que a tela diz `[CORRIGIDO em 09/09/2026]`

A tela de importação de PDF informava que "tudo roda no navegador, nada é enviado à internet". Verdade para os PDFs. **Não era verdade para a consulta de CNPJ**: o número consultado é enviado para um serviço de terceiro.

Além disso, a resposta era gravada no cadastro **sem nenhuma validação**, e podia alterar o status "ativo" da empresa no sistema do escritório.

**O que foi feito.**

- O texto da tela passou a distinguir as duas coisas: o PDF é lido no navegador e não sai; a consulta por CNPJ é a exceção, e a tela diz isso onde a consulta acontece.
- A resposta é conferida antes de encostar no cadastro: sem razão social, é recusada; com CNPJ diferente do consultado, é recusada (era o caminho para reescrever a ficha da empresa errada).
- Todo texto vindo de fora é cortado antes de virar campo (200 caracteres, 400 no endereço, 50 sócios).
- **`ativo` deixou de ser decidido por texto livre de terceiro.** Só muda quando a situação cadastral é uma das cinco que a Receita realmente usa (ATIVA, BAIXADA, SUSPENSA, INAPTA, NULA). Qualquer outra coisa não mexe no campo.

Onde: `src/data/cnpj.js`, `test/unit/cnpj.test.js`.

### 2.2 — Consulta de CNPJ com vários usuários `[MEDIDO e CORRIGIDO EM PARTE em 09/09/2026]`

**O que a medição mostrou.** Os dois serviços foram consultados direto, em 09/09/2026:

| Serviço | Resposta | CORS para a origem do app | Limite |
|---|---|---|---|
| brasilapi.com.br | HTTP 200, 70-120 ms | `access-control-allow-origin: *` | não publicado no cabeçalho |
| receitaws.com.br | HTTP 200 | **nenhum** | `x-ratelimit-limit: 3` por minuto |

A segunda linha é o achado. A ReceitaWS estava no código como "fallback", mas **o navegador nunca leu uma resposta dela**: sem cabeçalho CORS, a resposta é derrubada antes de o código chegar a olhar. Um `catch {}` vazio escondia esse erro. O resultado prático é que o app tinha **um provedor só**, e qualquer falha dele terminava na frase *"sem internet ou rede do escritório bloqueando o serviço"* — que manda abrir chamado com o TI para um problema que não é de rede.

**O que foi feito.**

- **O fallback morto saiu.** Código que não roda não é redundância; é a ilusão dela, e era ela que produzia a mensagem errada.
- **Cada falha diz a verdade.** HTTP 429 vira "limite de consultas atingido, espere um minuto"; 5xx vira "a base de consulta está fora do ar, não é o seu computador"; falha de rede é o único caso que menciona internet ou firewall.
- **Tempo limite de 12 segundos.** Antes, uma requisição pendurada deixava a tela em "⏳ Consultando..." para sempre — indistinguível de travado.
- **Cache de 24 horas** por CNPJ, e o botão trava durante a consulta. Os dois cortam repetição: quem acha que travou e clica de novo estava gastando cota a cada clique.
- **Dígito verificador conferido antes de sair.** Um dígito trocado deixa de virar requisição, 404 e "não encontrado na base da Receita" — que sugeria que a empresa não existe.

**O que NÃO foi resolvido — e continua orçado.** O limite é por **origem**, e o escritório sai por um IP só. Se 15 pessoas consultarem no mesmo minuto, o serviço responde 429 e nenhum cache de navegador conserta isso: o cache poupa a repetição de um mesmo usuário, não o pico coletivo. A tela agora explica o que aconteceu em vez de culpar a rede, mas a consulta falha.

**Recomendação para o pico coletivo.** Um cache do lado do servidor — a Edge Function já existe — de modo que um CNPJ já consultado por alguém do escritório não gaste cota de novo. **Custo: 4-6h.** Alternativa sem código: contratar plano pago de um dos serviços, que eleva o limite por origem.

### 2.7 — Usuário desativado escapa da checagem de papel em 4 funções `[achado em 09/09/2026]`

**O que acontece.** `papel_atual()` devolve NULL quando o usuário não tem perfil **ou está com `ativo = false`**:

```sql
select papel from public.profiles where id = auth.uid() and ativo = true
```

Quatro funções comparam esse resultado com `<>` ou `not in`. Em SQL, `NULL not in ('admin','analista')` **não é `true` — é NULL**, e `if NULL then` não executa. A checagem passa direto.

| Função | O que um desativado ainda consegue |
|---|---|
| `fechar_competencia` | fechar competência |
| `excluir_empresa` | excluir empresa |
| `excluir_lancamento` | excluir lançamento |
| `restaurar_empresa` | restaurar empresa excluída |

**Por que importa na prática.** O administrador desativa a conta de alguém que saiu do escritório e considera a porta fechada. Mas desativar só impede login **novo**: um token emitido antes continua valendo até expirar, e com ele `auth.uid()` responde normalmente. Nessa janela a pessoa ainda executa as quatro operações acima.

**O que já foi corrigido.** `reabrir_competencia` — porque a trava dela foi reescrita em 09/09/2026 e o defeito apareceu ao reexaminá-la. Ver `sql/010_reabertura_papel_nulo.sql`.

**Não é defeito novo.** Existe desde as fases 06 e 07. E a correção já é padrão da casa: as três funções da fase 03 (`admin_definir_papel`, `admin_definir_ativo`, `profiles_bloqueia_autopromocao`) usam `is distinct from`, que trata NULL como valor. As de fechamento e exclusão ficaram fora do padrão.

**Recomendação.** Trocar `<>` / `not in` por `is distinct from` nas quatro. É uma linha em cada, mesmo formato da 010, com a verificação correspondente. **Custo: 2-3h**, quase toda em teste — a mudança em si são quatro linhas.

**Mitigação de custo zero, enquanto não for feito.** Ao desativar alguém, o administrador também derruba a sessão pelo painel da Supabase (Authentication → Users → o usuário → *Sign out user*), o que invalida o token na hora. Vale colocar isso no procedimento de desligamento.

### 2.3 — Política de segurança de conteúdo (CSP) `[dívida técnica — MEDIDA na fase 08]`

Uma CSP estrita é a proteção padrão contra execução de código injetado. O app tem comandos escritos direto dentro do HTML, e aplicar CSP exigiria reescrever a camada de eventos inteira.

**Contexto.** A fase 02 deste projeto já removeu os pontos onde dado do usuário entrava nesses comandos — que eram os perigosos. O que resta é questão de arquitetura, não brecha aberta.

**O tamanho, agora contado.** A fase 08 subiu a CSP estrita em modo `Report-Only` (relata, não bloqueia) e abriu o app num navegador de verdade. O que uma CSP bloqueante barraria hoje:

| O que | Quantos | O que quebraria |
|---|---|---|
| `onclick=` dentro do HTML | 55 | todo botão do sistema |
| atributos `style=` | 293 | o layout inteiro |
| blocos `<script>` embutidos | 6 | o app não inicia |
| Worker criado a partir de `blob:` (pdf.js) | 1 | a leitura de PDF |

Só a tela de login já gerou 22 relatos de violação — antes de qualquer clique.

**Por que os `style=` pesam tanto.** Para script existe saída barata: mover os 6 blocos para arquivo e usar `nonce`. Para atributo `style` não há: hash não vale para atributo, e `'unsafe-hashes'` reabre boa parte do que a CSP fecharia. São 293 lugares para virar classe de CSS.

**Custo estimado.** 12-16h (era 10-14h; a contagem real subiu). Metade é o `style=`.

### 2.6 — O backup semanal não salva as contas de acesso `[achado na fase 08]`

O `pg_dump` semanal (fase 08) copia o schema `public`: empresas, lançamentos, auditoria, fechamentos, tributos. Ele **não** copia o schema `auth` — as contas e as senhas são da Supabase e não saem por conexão de usuário comum.

**Como isso aparece.** A restauração de teste provou: num banco vazio, `profiles` tem chave estrangeira para `auth.users`, e sem as contas a tabela volta **zerada** — cada empresa fica com responsável apontando para ninguém. O `infra/restaurar-teste.sh` contorna recriando as contas a partir do próprio dump, com o mesmo `uuid`.

**O que significa na prática.** Se a conta Supabase for perdida (cartão recusado, projeto pausado, acesso perdido), os cinco anos de base voltam do backup; as 15 pessoas são recriadas à mão e todo mundo redefine a senha. É um transtorno de uma manhã, não uma perda de dado — e é uma decisão consciente, não um esquecimento.

**Custo para resolver de fato.** 3-4h (exportar também o mapa de contas e escrever o procedimento de recriação em lote).

### 2.4 — Backup exportado é texto puro

O arquivo `.json` do botão Backup contém tudo em claro: CPF de sócios, faturamento, distribuição de lucros, saldos bancários e observações. O README original recomenda guardá-lo em pasta compartilhada do OneDrive ou Drive.

A fase 05 não mudou isso — exportar continua igual. O que mudou é que agora o arquivo carrega a base do escritório inteiro, e não só as empresas de uma pessoa.

**Recomendação.** Ou cifrar o backup com senha, ou orientar formalmente onde ele pode e não pode ser guardado. Custo: 2-3h para cifrar; zero para orientar.

### 2.5 — Impressão do DRE

A função de impressão monta uma janela nova concatenando o conteúdo da tela. Em janela nova, conteúdo que estava inerte passa a poder executar. Não é porta de entrada — é ampliação de qualquer problema que chegue à tela.

Baixa prioridade depois da fase 02. **Custo estimado.** 2h.

---

## 3. Manutenção

### 3.1 — Monolito residual

Este projeto extrai apenas as camadas de autenticação e dados. O restante — cálculos, telas e parsers de PDF — continua num arquivo único de ~138KB com 175 funções.

Foi decisão consciente: modularizar tudo de uma vez produziria um diff impossível de revisar, sem suíte de testes para proteger.

**Custo estimado de concluir.** 20-30h, e só faz sentido depois de haver testes cobrindo os cálculos.

### 3.2 — Variável sombreada `[RESOLVIDO na fase 05]`

Dentro da função que calcula o saldo de ICMS existia uma variável local chamada `db`, mesmo nome da variável global que guarda o banco inteiro. Funcionava por acaso: a função não usava a global depois desse ponto.

Deixou de existir quando a apuração de ICMS virou função pura em arquivo próprio. Dos três erros de lint herdados da entrega, restam dois.

### 3.3 — Parsers de PDF sem rede de proteção

São a maior fonte de valor do sistema e a mais frágil. Classificam por padrão de CFOP e reconstroem linhas por coordenada, com tolerância fixa. Uma mudança de layout no Domínio ou Contimatic **não gera erro** — gera número errado.

Não há teste automatizado cobrindo nenhum deles.

**Recomendação.** Montar um conjunto de PDFs de referência do escritório e uma suíte que compare os valores extraídos a cada alteração. É o investimento de maior retorno da lista.

**Custo estimado.** 8-12h, exige 8-12 PDFs reais.

### 3.4 — Leitura de PDF trava a interface

A biblioteca de PDF roda na thread principal. Em arquivos grandes, a tela congela até terminar.

**Custo estimado.** 3-4h.

### 3.4b — Restaurar backup pela tela foi desativado `[decisão da fase 05]`

O botão "Restaurar backup" substituía a base inteira pelo conteúdo de um arquivo. Fazia sentido quando os dados viviam no computador de uma pessoa: o estrago era dela.

Com os dados no servidor, compartilhados por 10-15 pessoas, restaurar um arquivo de ontem apagaria o trabalho de todo mundo — sem registro de quem fez e sem como voltar atrás. O botão passou a explicar isso e a pedir contato com o responsável técnico.

**Importar uma base completa continua possível**, pela ferramenta de migração da fase 07, que confere os dados antes de gravar e mostra o que vai mudar. **Exportar backup não mudou** e continua sendo o jeito certo de guardar cópia.

**Se o escritório quiser um "restaurar" na tela**, ele precisa ser diferente do que era: restaurar UMA empresa, não a base toda, com confirmação e registro de quem fez. **Custo estimado.** 6-8h.

### 3.5 — Duplicidade de cadastro

Não há impedimento a cadastrar duas empresas com o mesmo CNPJ ou o mesmo código. Um filtro de tela é compartilhado entre duas telas diferentes, o que faz o filtro "vazar" de uma para a outra.

**Custo estimado.** 2-3h. Antes de impedir duplicidade, é preciso conferir se a base atual já tem casos.

---

### 3.6 — Botão "Abrir no diagnóstico" perde o mês `[achado na fase 02]`

No DRE gerado, o botão **Abrir no diagnóstico** deveria levar para a competência que está sendo exibida. Ele passa adiante o código da competência no formato interno (`m0` para janeiro, `t1` para o primeiro trimestre) para uma função que espera um número de mês. A conversão falha e o mês vira um valor inválido.

Efeito prático: o usuário clica no botão a partir do DRE de janeiro e cai no diagnóstico com o mês em branco, tendo de escolher a competência de novo. Não corrompe dado nenhum — só custa dois cliques toda vez.

Achado durante a fase 02, ao converter esse botão para a nova forma de tratar cliques. **Foi preservado como está, de propósito:** a fase 02 corrige segurança, e mexer em navegação ali dentro entraria como mudança de comportamento não pedida.

**Custo estimado.** 30 min, incluindo teste.

### 3.7 — Ninguém fica sabendo do erro de JavaScript `[decisão da fase 08]`

O plano da fase 08 previa Sentry no frontend, para capturar o erro que a equipe fecharia sem reportar. **Não foi instalado**, e a escolha merece ser lida antes de ser revertida:

- o payload de um erro de JavaScript carrega o estado da tela — e a tela deste app tem faturamento, CPF de sócio e distribuição de lucros. Mandar isso para servidor de terceiro é, para o escritório, exportar dado de cliente;
- o firewall do escritório bloqueia CDN, que foi o motivo de todas as bibliotecas estarem embutidas no HTML. Um SDK que fala com `*.sentry.io` tem chance real de ser bloqueado do mesmo jeito;
- a CSP `connect-src` teria de abrir para mais um destino.

**O que existe hoje no lugar:** nada. Erro de JavaScript aparece só no console de quem estava na tela.

**Recomendação.** Se for contratar, a opção honesta é um coletor próprio (a Edge Function já existe) com o payload limpo antes de sair do navegador — nunca a instalação padrão do SDK. Custo: 6-8h. Alternativa de 1h: um botão "copiar detalhes do erro" na tela de falha, para a pessoa colar no chamado.

## Resumo

| Item | Impacto | Custo |
|---|---|---|
| 1.1 Painel Anual não fecha a conta | Alto | 2-3h |
| 3.3 Parsers sem teste de regressão | Alto | 8-12h |
| ~~2.1 Consulta de CNPJ sem validação~~ | — | **corrigido em 09/09/2026** |
| 2.2 Limite de consulta com 15 usuários — pico coletivo (cache no servidor) | Médio | 4-6h |
| 1.2 Conversão de valor de planilha | Médio | 3-4h |
| 1.4 RBT12 não confere o DAS | Médio | 4-6h |
| 2.7 Usuário desativado escapa em 4 funções | Médio | 2-3h |
| 2.4 Backup em texto puro | Médio | 0-3h |
| 2.3 CSP (medida na fase 08) | Médio | 12-16h |
| ~~1.5 Matriz e filial~~ | — | **resolvido para o Lucro Real na fase 13** |
| 1.8 Folha/Comparativo de filial sobrescrevem a matriz | Médio | 2-3h |
| 1.11 Acumulador: combustível como compra, retorno/outras entradas em rem./devol., cancelado com ICMS | Baixo | 2-3h |
| ~~1.9 LC 224: dedução opcional, § 9º e 2026~~ | — | **deixou de existir na fase 14** (impostos do Domínio) |
| ~~1.10 Trava do trimestre do Presumido só na tela~~ | — | **deixou de existir na fase 14** |
| 3.1 Monolito residual | Baixo | 20-30h |
| 1.7 Fechamentos sem foto de alíquota (decisão do contador) | Depende do histórico | 0 a 6h |
| 3.4 Interface trava no PDF | Baixo | 3-4h |
| 1.3 Campos sem documentação | Baixo | 1-2h |
| 3.5 Duplicidade de cadastro | Baixo | 2-3h |
| 1.6 Campos mortos | Baixo | 1-2h |
| 2.5 Impressão do DRE | Baixo | 2h |
| 3.6 Botão do DRE perde o mês | Baixo | 30min |
| 2.6 Backup não salva as contas de acesso | Médio | 3-4h |
| 3.7 Sem captura de erro de JavaScript | Baixo | 1h ou 6-8h |
| 3.4b Restaurar uma empresa pela tela | Baixo | 6-8h |
| ~~3.2 Variável sombreada~~ | — | resolvido na fase 05 |

**Se contratar só três:** 1.1 (o número que não fecha), 3.3 (a rede de proteção dos parsers) e 2.2 (o que vai gerar chamado assim que 15 pessoas usarem ao mesmo tempo).
