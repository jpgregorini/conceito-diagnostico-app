# Verificação — Fase 08 · Deploy na VPS

Executado em 05/09/2026. A VPS de produção **ainda não existe**: nada foi
provisionado, o DNS não aponta e não há certificado. O que existe é a fase
inteira escrita e **exercitada fora dela** — em contêineres, com o `dist` de
verdade.

> **Por que isso não é "verificado por leitura".** Cada script desta fase rodou:
> o `provision.sh` montou uma Ubuntu 24.04 do zero (duas vezes, para provar
> idempotência), o nginx serviu o arquivo real por HTTPS, o `deploy.sh`
> publicou, recusou um build quebrado e desfez sozinho uma publicação que não
> conferiu, e um backup foi gerado e **restaurado**. Três defeitos apareceram
> nesse caminho — estão nomeados abaixo. Nenhum apareceria lendo o código.

O que resta é o que exige a máquina, o domínio e as contas do João:
[`roteiro-deploy.md`](roteiro-deploy.md).

---

## Critérios de saída

| # | Critério | Situação |
|---|---|---|
| 1 | `https://<dominio>` abre com cadeado válido | **mecanismo pronto** — falta a VPS |
| 2 | HTTP redireciona para HTTPS | **passou** (301 verificado no contêiner) |
| 3 | SSL Labs nota A ou superior | **preparado** — TLS 1.2/1.3, 1.0 e 1.1 recusados; a nota é do serviço externo |
| 4 | "Copiar DRE como imagem" copia, não baixa | **depende do site no ar** (etapa 6 do roteiro) |
| 5 | Headers de segurança na resposta | **passou** (os cinco + CSP Report-Only, conferidos por script) |
| 6 | `certbot renew --dry-run` passa | **no script** — só roda contra domínio real |
| 7 | `ufw` mostra só 22, 80 e 443 | **passou** (regras aplicadas e listadas no contêiner) |
| 8 | SSH por senha recusado | **passou** — e a armadilha da ordem dos arquivos foi provada |
| 9 | Deploy por push em `main` publica | **workflow escrito**; a aprovação manual é configuração do GitHub |
| 10 | Rollback executado e cronometrado | **passou** no contêiner; o número real sai na VPS |
| 11 | `pg_dump` semanal e **uma restauração testada** | **passou** — restauração completa, ver abaixo |
| 12 | Alerta de uptime dispara em teste | **monitor de dentro pronto**; o de fora é conta de serviço |

---

## O que foi rodado, e onde

| Ambiente | O que provou |
|---|---|
| `nginx:1.27-alpine` com o `dist` real, certificado autoassinado | headers, redirect, HTTP/2, compressão, `nginx -t` |
| `nginx:1.27` (Debian) + `deploy.sh` | publicar, recusar, conferir, desfazer, rollback |
| `ubuntu:24.04` + `provision.sh` | a máquina inteira, duas vezes |
| `postgres:17` + `restaurar-teste.sh` | um backup gerado e reaberto |
| Navegador, contra o nginx do contêiner | as violações reais da CSP |

---

## Os três defeitos que a execução encontrou

### 1. O rollback oferecia voltar para o release **reprovado**

O `deploy.sh` escolhia o destino do rollback como "o diretório mais recente
que não é o atual". Parece certo. Mas uma publicação que falha na conferência
deixa no disco justamente um diretório mais recente — e reprovado.

No teste: publiquei A, publiquei B, tentei publicar C com a conferência
quebrada (o script desfez sozinho, correto), e então pedi `rollback`. Ele
voltou para **C**. O release que acabara de ser recusado.

**Correção:** um link `anterior`, gravado só depois de a publicação ser
conferida no ar. Reteste: `rollback` foi de B para A, como se espera.

### 2. O desfazer automático era código morto

No mesmo script, a conferência pós-troca chamava uma função que abortava o
processo com `exit`. O bloco logo abaixo — o que devolve o link ao release
anterior — nunca era alcançado. Ou seja: o deploy morreria **com o release
quebrado no ar**, exatamente na hora em que a rede de proteção existia para
agir.

**Correção:** a conferência devolve erro em vez de abortar, e quem chama
decide. Reteste com a conferência quebrada de propósito: o link voltou para B,
o site continuou entregando B, e o comando saiu com código 1.

### 3. A restauração trazia os dados e **perdia as pessoas**

O `pg_dump` de usuário comum não alcança o schema `auth` da Supabase — as
contas não entram no backup. E `profiles` tem chave estrangeira para
`auth.users`.

Restaurando de uma vez, num banco vazio, o pg_restore criava a chave no fim,
não encontrava as contas, e a tabela de pessoas voltava **zerada** — com toda
empresa apontando para um responsável que não existe. O erro aparecia no meio
de outros e passaria por ruído.

**Correção:** a restauração passou a ter três passos — estrutura, dados,
recriação das contas a partir dos próprios dados, e só então as chaves
estrangeiras. O passo do meio é literalmente o procedimento de desastre: as
contas se recriam com o **mesmo uuid**, e o dump diz quais são.

Resultado depois da correção, com um dump de teste gerado do Postgres local:

```
    erros do pg_restore (fora o ruído esperado): 0
+----------+-------------+---------+----------+-------------+-------------+
| empresas | lancamentos | pessoas | tributos | fechamentos | importacoes |
+----------+-------------+---------+----------+-------------+-------------+
|        1 |           2 |       1 |        6 |           0 |           0 |
+----------+-------------+---------+----------+-------------+-------------+
| receita_simples | receita_demais |
|       350000.75 |              0 |
```

`350000.75` é exatamente `100000.50 + 250000.25`. Voltou dado, não só estrutura.

Isso virou o débito 2.6 em [`docs/10`](../docs/10-debitos-conhecidos.md): o
backup restaura os cinco anos de base, mas as 15 pessoas são recriadas à mão.
Decisão consciente, registrada — não esquecimento.

---

## A armadilha do SSH, provada

O endurecimento do SSH mora em `/etc/ssh/sshd_config.d/01-diagnostico.conf`. O
número no nome é a parte que importa, e não é estética: no `sshd_config` vale a
**primeira** ocorrência de cada opção, e os arquivos são lidos em ordem
alfabética. A imagem da Hostinger traz um `50-cloud-init.conf` com
`PasswordAuthentication yes`.

Simulando esse arquivo no contêiner e perguntando ao próprio sshd o que ele
entendeu:

```
  com 01-diagnostico.conf:  passwordauthentication no
  se fosse 99-diagnostico:  passwordauthentication yes
```

O nome "99", que é o que a intuição escolhe para "vale por último", deixaria a
senha ligada — com o arquivo de endurecimento presente, aparentemente aplicado,
e o critério 8 marcado como pronto.

---

## O que o próprio script de conferência achou

O `npm run check:deploy` reprovou uma coisa do meu nginx: `Server: nginx/1.27.5`.
A versão exata entregue a quem varre a internet atrás de uma CVE. Entrou
`server_tokens off;` nas duas configurações.

Também saiu o `ssl_stapling`: a Let's Encrypt encerrou o serviço de OCSP e não
põe mais a URL do respondedor nos certificados. Com a diretiva ligada, o nginx
avisa a cada recarga e não grampeia nada — e aviso permanente em log é o que
faz ninguém mais ler o log.

Saída final contra o contêiner (a única falha é o certificado de teste, que
vale dois dias):

```
ok     Strict-Transport-Security              max-age=63072000; includeSubDomains
ok     X-Content-Type-Options                 nosniff
ok     X-Frame-Options                        DENY
ok     Referrer-Policy                        strict-origin-when-cross-origin
ok     Permissions-Policy                     geolocation=(), microphone=(), camera=()
ok     CSP em Report-Only                     default-src 'self'; script-src 'self'; style-s…
ok     CSP bloqueante NÃO está ligada         ausente, como combinado
ok     index sem cache                        no-cache, must-revalidate
ok     servidor não anuncia versão            nginx
ok     HTTP redireciona para HTTPS            301 -> https://localhost/
ok     o servidor comprime                    580191 bytes no fio, 2147992 depois de abrir
ok     protocolo negociado                    TLSv1.3
ok     TLSv1 recusado                         a conexão foi recusada, como se quer
ok     TLSv1.1 recusado                       a conexão foi recusada, como se quer
FALHA  validade do certificado                1 dias        <- certificado de teste
```

---

## A CSP, medida (item 8.4)

A política estrita subiu em `Report-Only` e o app foi aberto num navegador de
verdade. **Só a tela de login, antes de qualquer clique, gerou 22 relatos.** As
categorias e a contagem no arquivo entregue estão no débito 2.3 de
[`docs/10`](../docs/10-debitos-conhecidos.md): 55 `onclick`, 293 atributos
`style`, 6 blocos `<script>` e um Worker criado a partir de `blob:` pelo pdf.js.

Medir mudou a estimativa: de 10-14h para 12-16h, e mostrou que **metade do
custo é o atributo `style`** — para script existe saída barata (`nonce`); para
atributo `style` não existe hash que valha.

Report-Only não bloqueia nada. O app funciona igual com ela ligada — foi o que
o navegador mostrou.

---

## Detalhes que teriam quebrado em produção

**`pg_dump` da Ubuntu não fala com a Supabase.** O banco é PostgreSQL 17.6; a
Ubuntu 24.04 entrega o cliente 16, e o `pg_dump` se recusa a ler servidor mais
novo que ele. O backup semanal falharia **toda semana**, de madrugada, em
silêncio. O `provision.sh` acrescenta o repositório PGDG e instala o cliente 17
(confirmado no contêiner: `pg_dump (PostgreSQL) 17.11`), e o `backup-cron.sh`
confere a versão antes de tentar.

**A conferência do CI reprovaria o build correto.** O passo que garante que o
arquivo publicado tem a configuração de produção estava escrito como
`grep -q ... && { exit 1; }`. O shell do GitHub Actions roda com `-e`: quando o
`grep` **não** acha — que é o caso bom — a lista falha e o passo morre. Virou
`if`. Os dois lados foram testados de verdade: build com os secrets tem
`"ambiente":"producao"`; build sem eles sai com `"supabaseUrl":""` e é
recusado.

**O nginx não sobe apontando para certificado que não existe, e o certbot não
emite sem nginx no ar.** Por isso são duas configurações: uma de partida, em
HTTP puro, que serve o desafio do ACME; e a definitiva, instalada pelo
`certificado.sh` **depois** que o certificado existe — e desinstalada por ele
se o HTTPS não responder, porque a definitiva manda HSTS de dois anos e HSTS
gravado não tem botão de "prosseguir mesmo assim".

---

## Desvios do plano

| Plano | O que foi feito | Por quê |
|---|---|---|
| "`index.html` sem cache; assets com hash e cache longo" | só a primeira metade | Não há assets. O build entrega **um** arquivo de 2,05 MB com tudo embutido — não existe nada com hash para cachear. |
| Compressão gzip/brotli no nginx | comprimido **no deploy**, servido com `gzip_static`/`brotli_static` | Comprimir 2 MB a cada requisição em 1 vCPU é pagar todo mês pelo que se paga uma vez por release. Brotli entra só se o módulo existir — a diretiva sem o módulo impede o nginx de iniciar. |
| Sentry no frontend | **não instalado** | O payload de um erro carrega a tela — que aqui tem faturamento e CPF de sócio. Virou o débito 3.7, com duas alternativas orçadas. |
| `certbot --nginx` | `certbot certonly --webroot` | O plugin do nginx reescreve a configuração sozinho, e a nossa é versionada. Renovação que edita arquivo versionado é divergência silenciosa entre o repo e a máquina. |
| — | acrescentado: `monitorar.sh`, `restaurar-teste.sh`, `check-deploy.mjs` | Os critérios 5, 11 e 12 pedem verificação. Lista marcada à mão não é verificação. |

---

## Arquivos da fase

```
infra/provision.sh              a máquina, do zero, idempotente
infra/certificado.sh            certificado + troca para HTTPS, com desfazer
infra/deploy.sh                 publicar / rollback / listar
infra/backup-cron.sh            pg_dump semanal, 8 semanas
infra/restaurar-teste.sh        abre o backup e conta o que voltou
infra/monitorar.sh              disco, certificado, backup, site
infra/nginx/diagnostico.conf              produção (HTTPS)
infra/nginx/diagnostico-bootstrap.conf    partida (HTTP, só até o certificado)
infra/nginx/snippets/           cabeçalhos + CSP, brotli opcional
scripts/check-deploy.mjs        pergunta ao site se os critérios estão de pé
.github/workflows/deploy.yml    build, aprovação manual, rsync, publicar
```
