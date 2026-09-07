# Verificação — Fase 08 · Deploy na VPS

Executado em 05/09/2026. A VPS existe (Hostinger KVM 1, **Ubuntu 22.04**) mas
**ainda não foi provisionada**: o DNS não aponta e não há certificado. O
domínio é `appconceito.com.br`. O que existe é a fase
inteira escrita e **exercitada fora dela** — em contêineres, com o `dist` de
verdade.

> **Por que isso não é "verificado por leitura".** Cada script desta fase rodou:
> o `provision.sh` montou uma Ubuntu 22.04 do zero (duas vezes, para provar
> idempotência), o nginx serviu o arquivo real por HTTPS, o `deploy.sh`
> publicou, recusou um build quebrado e desfez sozinho uma publicação que não
> conferiu, e um backup foi gerado e **restaurado**. Quatro defeitos apareceram
> nesse caminho — estão nomeados abaixo. Nenhum apareceria lendo o código.

O que resta é o que exige a máquina, o domínio e as contas do João:
[`roteiro-deploy.md`](roteiro-deploy.md).

---

## Critérios de saída

| # | Critério | Situação |
|---|---|---|
| 1 | `https://<dominio>` abre com cadeado válido | **PASSOU na VPS** — 06/09/2026, certificado Let's Encrypt com 89 dias |
| 2 | HTTP redireciona para HTTPS | **PASSOU na VPS** — 301 para `https://appconceito.com.br/` |
| 3 | SSL Labs nota A ou superior | **PASSOU — A+** em 06/09/2026, acima do exigido |
| 4 | "Copiar DRE como imagem" copia, não baixa | **PASSOU na VPS** — copiou, e colou no WhatsApp |
| 5 | Headers de segurança na resposta | **PASSOU na VPS** — os cinco + CSP Report-Only, e a bloqueante ausente |
| 6 | `certbot renew --dry-run` passa | **PASSOU na VPS** — 06/09/2026, `all simulated renewals succeeded` |
| 7 | `ufw` mostra só 22, 80 e 443 | **PASSOU na VPS** — `ufw status` em 06/09/2026 lista essas três, v4 e v6, e nada mais |
| 8 | SSH por senha recusado | **PASSOU na VPS** — `sshd -T` responde `passwordauthentication no` e `permitrootlogin no`; a armadilha da ordem dos arquivos foi provada |
| 9 | Deploy por push em `main` publica | **PASSOU** — release real publicado em 06/09/2026; a aprovação virou `workflow_dispatch` (ver nota abaixo) |
| 10 | Rollback executado e cronometrado | **PASSOU na VPS** — 06/09/2026, `ROLLBACK CONCLUÍDO em 0s`, conferido no fio |
| 11 | `pg_dump` semanal e **uma restauração testada** | **PASSOU na VPS** — dump real de 07/09/2026, restaurado e conferido |
| 12 | Alerta de uptime dispara em teste | **PASSOU na VPS** — queda provocada em 07/09/2026, alerta em **4 min 39 s** |

---

## O que foi rodado, e onde

| Ambiente | O que provou |
|---|---|
| `nginx:1.27-alpine` com o `dist` real, certificado autoassinado | headers, redirect, HTTP/2, compressão, `nginx -t` |
| `nginx:1.27` (Debian) + `deploy.sh` | publicar, recusar, conferir, desfazer, rollback |
| `ubuntu:22.04` + `provision.sh` | a máquina inteira, duas vezes — a mesma versão da VPS |
| `ubuntu:22.04` + nginx 1.18 da distribuição | a configuração de produção servindo o `dist` por HTTPS |
| `postgres:17` + `restaurar-teste.sh` | um backup gerado e reaberto |
| Navegador, contra o nginx do contêiner | as violações reais da CSP |

---

## Os quatro defeitos que a execução encontrou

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

### 4. A conferência pós-deploy podia aprovar **outro servidor**

O `deploy.sh` conferia o release pedindo `https://appconceito.com.br/health` da
própria VPS e olhando o código HTTP. Rodando isso na 22.04, a linha saiu
verde — e estava olhando para outro lugar. O domínio, antes de o DNS ser
apontado, responde numa **página estacionada da hospedagem**:

```
$ curl -o /dev/null -w "%{http_code} %{size_download} %{remote_ip}" https://appconceito.com.br/health
200 32079 2.57.91.91
```

`/health` não existe naquele servidor; a página estacionada devolve 200 para
qualquer caminho. Um teste de status aprovaria o deploy sem nunca ter tocado no
release.

**Correção, em duas partes.** A conferência que **decide** (e que desfaz a
publicação se falhar) passou a bater no próprio nginx da máquina, resolvendo o
nome para `127.0.0.1` e mantendo SNI e certificado de verdade — e compara o
**sha256** do que é entregue com o do arquivo do release. Separada dela, uma
segunda conferência pergunta se o nome público entrega **este mesmo release**,
e apenas **avisa**: DNS que ainda não propagou não é motivo para desfazer uma
publicação boa.

Com o DNS ainda não apontado, é o que o script diz hoje:

```
    conferido: o servidor entrega exatamente o arquivo do release
    AVISO: https://appconceito.com.br NÃO entrega este release.
           Nesta máquina o site está de pé — o que falha é o caminho até ela.
```

## O que a primeira tentativa de verdade mostrou (06/09/2026)

João rodou a etapa 1 na VPS. O `provision.sh` **não chegou a rodar** — e nada
na saída disse isso. O que ele viu depois: `ssh conceito@` recusado, `ufw
status` respondendo `inativo`, e root com senha entrando normalmente. Três
sintomas que parecem "chave errada" e são, na verdade, "o script não rodou".

O buraco era do roteiro e do script, não dele:

- `ssh root@IP "cd /root/infra && bash provision.sh ..."` **engole a falha**.
  Se a pasta não chegou, o `cd` falha, o `&&` corta, e o comando termina quase
  em silêncio;
- o script cospe centenas de linhas de `apt`. Um erro no passo 1 rola para fora
  da tela e o que fica visível é o fim, que parecia sempre otimista;
- numa VPS recém-criada o `cloud-init` ainda segura o `apt`. Com `set -e`, isso
  mata o script no primeiro passo — exatamente onde ele parece ter rodado.

**Três correções:**

1. **O script se confere.** No fim, e também sozinho por
   `bash provision.sh conferir <usuario>`, ele PERGUNTA ao sistema 19 coisas —
   usuário, chave instalada, o que o sshd entendeu, cada porta do firewall,
   fail2ban, fuso, versão do `pg_dump`, nginx, cron. Termina em
   `PROVISIONAMENTO COMPLETO — 19 de 19` ou `INCOMPLETO — N de 19` com a lista
   do que falta, e sai com código diferente de zero. Numa máquina crua os 19
   dão `FALTA`, que é a assinatura de "não rodou" — distinta de "rodou pela
   metade".
2. **Espera o `apt`.** `cloud-init status --wait` quando existe, e
   `-o DPkg::Lock::Timeout=300` em todo `apt-get`.
3. **O roteiro confere a cópia antes de rodar** e guarda a saída em
   `/root/provision.log`, com o código de saída impresso.

O texto final do script também mudou: dizia "Provisionamento concluído" mesmo
quando não estava. Agora aponta para o veredito.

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

Saída final contra a **imagem provisionada pelo próprio `provision.sh`** —
Ubuntu 22.04, nginx 1.18, a configuração de produção. A única falha é o
certificado de teste, que vale três dias:

```
ok     o site responde em HTTPS               HTTP 200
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
ok     o servidor comprime                    580001 bytes no fio, 2147992 depois de abrir
ok     protocolo negociado                    TLSv1.3
ok     TLSv1 recusado                         a conexão foi recusada, como se quer
ok     TLSv1.1 recusado                       a conexão foi recusada, como se quer
FALHA  validade do certificado                2 dias        <- certificado de teste

15 ok · 0 aviso(s) · 1 falha(s)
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
Ubuntu 22.04 entrega o cliente 14, e o `pg_dump` se recusa a ler servidor mais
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

## O que a Ubuntu 22.04 mudou

A VPS veio com 22.04, não 24.04. Os scripts foram refeitos e rodados de novo
num contêiner dessa versão. Uma coisa quebrava de verdade:

**`http2 on;` não existe no nginx 1.18.** A 22.04 entrega o nginx 1.18; a
diretiva separada só apareceu no 1.25. Não é aviso — é erro de configuração, e
o nginx **não inicia**:

```
nginx: [emerg] unknown directive "http2" in /etc/nginx/sites-enabled/diagnostico.conf:43
nginx: configuration file /etc/nginx/nginx.conf test failed
```

Como o `certificado.sh` instala essa configuração e recarrega, o site ficaria
fora do ar no meio da etapa do certificado. Voltou para `listen 443 ssl http2;`,
que é a sintaxe do 1.18 — e que numa LTS mais nova apenas sai como
"deprecated" no `nginx -t`, sem quebrar nada.

Rodado na 22.04, com a configuração de produção e o `dist` real:

```
HTTP/2 200
server: nginx                                  <- server_tokens off
strict-transport-security: max-age=63072000; includeSubDomains
x-content-type-options / x-frame-options / referrer-policy / permissions-policy
content-security-policy-report-only: default-src 'self'; ...
cache-control: no-cache, must-revalidate
content-encoding: gzip   580.001 bytes         <- gzip_static, de 2.147.992
301 -> https://appconceito.com.br/
TLS 1.3 negociado; TLS 1.0 e 1.1 recusados
```

O resto passou sem ajuste, incluindo o que dava para dar errado:

- **`gzip_static` existe** no nginx da distribuição (confirmado servindo o `.gz`);
- **`libnginx-mod-brotli` não existe na 22.04.** O `provision.sh` detectou e
  deixou o snippet vazio: `brotli: módulo indisponível nesta versão — segue só
  com gzip`. É exatamente o caminho que a configuração previa — a diretiva sem
  o módulo impediria o nginx de iniciar. Fica gzip, 580 KB em vez dos 465 KB
  que o brotli daria;
- **o cliente PostgreSQL 17 entra pelo PGDG na 22.04** igual (`pg_dump
  (PostgreSQL) 17.11 (Ubuntu 17.11-1.pgdg22.04+2)`). E aqui a armadilha é
  maior: a 22.04 entrega o cliente **14**, três versões atrás do servidor;
- **a armadilha do `01-` no SSH vale igual.** Simulando o `50-cloud-init.conf`
  da imagem, o próprio sshd confirma: `passwordauthentication no`.

## Desvios do plano

| Plano | O que foi feito | Por quê |
|---|---|---|
| "`index.html` sem cache; assets com hash e cache longo" | só a primeira metade | Não há assets. O build entrega **um** arquivo de 2,05 MB com tudo embutido — não existe nada com hash para cachear. |
| Compressão gzip/brotli no nginx | comprimido **no deploy**, servido com `gzip_static`/`brotli_static` | Comprimir 2 MB a cada requisição em 1 vCPU é pagar todo mês pelo que se paga uma vez por release. Brotli entra só se o módulo existir — a diretiva sem o módulo impede o nginx de iniciar. |
| Sentry no frontend | **não instalado** | O payload de um erro carrega a tela — que aqui tem faturamento e CPF de sócio. Virou o débito 3.7, com duas alternativas orçadas. |
| `certbot --nginx` | `certbot certonly --webroot` | O plugin do nginx reescreve a configuração sozinho, e a nossa é versionada. Renovação que edita arquivo versionado é divergência silenciosa entre o repo e a máquina. |
| HTTP/2 pela diretiva `http2 on;` | `listen ... http2` | A VPS é Ubuntu 22.04, com nginx 1.18. A diretiva nova não existe lá e impede o nginx de iniciar. |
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


## A aprovação do critério 9 mudou de forma (06/09/2026)

O plano previa **Required reviewers** no Environment `producao`: push em
`main` para e espera um humano aprovar. O repositório é privado e a conta é
GitHub Free, e nesse arranjo a regra não existe. Não é opção escondida na
interface — a API recusa criar:

```
Failed to create the environment protection rule. Please ensure the
billing plan supports the required reviewers protection rule.
```

Três saídas foram postas ao cliente: assinar o Pro (US$ 4/mês), tornar o
repositório público (recusada — o código carrega as regras contábeis do
escritório e a estrutura do banco), ou mudar a forma da aprovação. Ele
escolheu a terceira.

Como ficou: `verificar` roda em todo push em `main` — testes, build de
produção, e as conferências de que o arquivo saiu com `"ambiente":"producao"`
e com a URL do Supabase preenchida. `publicar` tem `if: github.event_name ==
'workflow_dispatch'`: em push ele nem é criado. Publicar exige que alguém
clique **Run workflow**. Um segundo passo recusa disparo de qualquer ref que
não seja `refs/heads/main`, porque `workflow_dispatch` aceita ser chamado de
qualquer branch.

O que se ganha e o que se perde, dito sem enfeite: **nenhum push chega em
produção sozinho**, nem por engano — o que é mais restritivo que o desenho
original, onde um reviewer distraído aprova no automático. O que se perde é o
registro de *quem aprovou aquele release*; fica o de quem disparou. Se o
plano virar Pro, marcar Required reviewers e remover o `if:` restaura o
desenho original sem tocar em mais nada.


## A primeira publicação real (06/09/2026)

`npm run check:deploy` contra `https://appconceito.com.br`, com o release
publicado pelo GitHub Actions:

```
16 ok · 0 aviso(s) · 0 falha(s)
  o site responde em HTTPS               HTTP 200
  validade do certificado                89 dias (emissor: Let's Encrypt)
  protocolo negociado                    TLSv1.3
  HTTP redireciona para HTTPS            301 -> https://appconceito.com.br/
  o servidor comprime                    580171 bytes no fio, 2148159 depois de abrir
  TLSv1 e TLSv1.1                        recusados
```

Os 2.148.159 bytes são a prova de que o que está no ar é o app, e não o
`index.html` de espera de 95 bytes que o `provision.sh` deixa como marcador.

No mesmo dia, os dois itens que script nenhum alcança: **SSL Labs A+** (o
critério pedia A), e o botão **"Copiar DRE como imagem" copiou** — a imagem
colou no WhatsApp. Este segundo é a razão de o HTTPS ser requisito funcional
nesta fase, e não só de segurança: `navigator.clipboard.write` não existe
fora de contexto seguro, e sem ele o botão cairia no download de arquivo.

### O caminho até aqui, que o roteiro não previa

Cinco paradas, nenhuma no código do app, todas na fronteira entre máquinas:

1. **`npm test` só achava os testes no Mac.** O padrão vinha entre aspas, então
   quem expandia era o `node --test` — e glob em `--test` só existe do Node 22
   em diante. Local: v26, achava sete arquivos. Runner: v20, recebia o texto
   literal e saía com erro. Foi a primeira vez que o projeto rodou numa máquina
   que não é a do autor.
2. **`hostname contains invalid characters`.** O `DEPLOY_HOST` tinha algo além
   do nome. O `ssh` diz que é inválido, mas não diz qual secret nem o quê — daí
   o passo de conferência de forma, que nomeia o defeito sem imprimir o valor.
3. **`Permission denied (publickey)`.** A chave do CI existia mas nunca fora
   instalada na VPS. Passou a imprimir a impressão digital da parte pública
   (que é pública) para separar "chave errada" de "chave corrompida".
4. **`DEPLOY_SSH_KEY` não era uma chave privada.** O secret tinha o `.pub`.
   Erro fácil e silencioso: as duas metades têm nomes quase iguais e vão para
   lados opostos.
5. **`Connection timed out`, depois de tudo certo.** O fail2ban havia banido o
   runner do GitHub, contando as tentativas anteriores de publickey como
   ataque — que é o trabalho dele. `fail2ban-client unban --all` resolveu. O
   mesmo mecanismo já tinha banido o IP do operador antes, na etapa 1, quando
   o cliente SSH sem chave caía para senha.

A distinção que resolveu duas dessas: **`Connection refused` é resposta ativa;
`Connection timed out` é pacote descartado.** Firewall que descarta dá timeout;
fail2ban com REJECT dá refused. Ler a palavra certa poupou horas de procurar
chave errada onde não havia.


## Os critérios 7 e 8 na máquina real (06/09/2026)

O `01-diagnostico.conf` ganhou de duas concorrentes que a imagem da Hostinger
traz — `50-cloud-init.conf` e `60-cloudimg-settings.conf` — e também do
`PermitRootLogin yes` que está na linha 121 do `sshd_config` principal. O
`Include` está na linha 12, antes dele, e no sshd vale a **primeira**
ocorrência. Um arquivo `99-` teria perdido para as três. Efetivo na máquina:

```
permitrootlogin no
passwordauthentication no
```

E o firewall, na VPS:

```
22/tcp   ALLOW  Anywhere   # ssh
80/tcp   ALLOW  Anywhere   # http (redirect + acme)
443/tcp  ALLOW  Anywhere   # https
```

Mais as três equivalentes em v6. Nada além disso.

## Os critérios 6 e 10 na máquina real (06/09/2026)

**Critério 6 — a renovação do certificado.** `sudo certbot renew --dry-run`:

```
Congratulations, all simulated renewals succeeded:
  /etc/letsencrypt/live/appconceito.com.br/fullchain.pem (success)
```

Isso importa mais do que parece: o HSTS está com `max-age=63072000` (dois
anos). Um certificado vencido num domínio com HSTS não mostra tela de aviso
com botão "continuar assim mesmo" — o navegador simplesmente recusa. A
renovação automática é o que impede o cadeado de virar uma porta trancada.

**Critério 10 — o rollback, cronometrado.** `deploy.sh listar` mostrou os dois
releases, e o `<-` apontando para o destino do rollback:

```
-> 20260906-193354-d7c0c12      06/09/2026 16:34
<- 000000-placeholder           06/09/2026 01:17
```

`deploy.sh rollback`:

```
=== rollback: 20260906-193354-d7c0c12 -> 000000-placeholder
conferido: o servidor entrega exatamente o arquivo do release
ROLLBACK CONCLUÍDO em 0s
```

**O número é 0s, e não é erro de medição.** O rollback troca um symlink: uma
operação só, atômica, seguida de um `reload` do nginx. É por isso que o
mecanismo foi desenhado assim — se o deploy copiasse arquivos por cima do que
está servindo, desfazer custaria o mesmo que publicar, e haveria uma janela em
que o navegador receberia meio arquivo.

O que o 0s **não** mede: a propagação para quem já tem a página aberta. Um
navegador que carregou a versão errada continua com ela até recarregar — o
`Cache-Control: no-cache, must-revalidate` garante que o próximo carregamento
pega a nova, não que o atual se desfaça sozinho.

O rollback também se conferiu antes de dizer que terminou: comparou o sha256 do
que o servidor devolve **pela rede** com o do arquivo do release. Não olhou o
disco nem o código HTTP.

Rodado de novo em seguida, o app voltou — o rollback alterna entre os dois
releases.

## A queda de 41 minutos, e o que ela provou (06/09/2026)

O passo do roteiro que manda derrubar o nginx de propósito foi executado às
**21:34:14**. O acesso por SSH falhou logo em seguida, e o site só voltou às
**22:15:53**, pelo console da Hostinger. **41 minutos fora do ar.**

O `journalctl -u nginx` mostra parada limpa, não queda:

```
set 06 21:34:14  Stopping A high performance web server...
set 06 21:34:14  nginx.service: Deactivated successfully.
set 06 22:15:53  Started A high performance web server...
```

`Deactivated successfully` é `systemctl stop`. Um crash apareceria como
`Main process exited, code=killed` ou `status=1`.

**Nenhum aviso chegou a ninguém durante os 41 minutos.** O monitor de dentro só
roda às 07:00; o healthchecks.io percebe silêncio em 1 dia; o monitor externo,
que veria em 5 minutos, ainda não existia. É exatamente o buraco que o critério
12 fecha — e ele se demonstrou sozinho, sem ensaio.

Três defeitos de processo, todos meus, corrigidos em `roteiro-deploy.md`:

1. **O passo mandava derrubar antes de garantir como levantar.** A ordem certa
   está agora escrita: monitor externo já recebendo, console aberto em outra
   aba, comando de voltar digitado e sem Enter. Derrubar é fácil; levantar
   exige um caminho já testado.
2. **Sondar a porta 22 com TCP cru bane quem sonda.** No diagnóstico eu abri
   conexões em 22 com `/dev/tcp` e `nc` sem completar o handshake; o sshd
   registra `Did not receive identification string` e o jail `sshd` conta como
   ataque. O IP do diagnóstico foi banido pelo próprio diagnóstico.
3. **Eu li o sintoma errado.** Concluí "está caindo tudo, de todo mundo, e os
   serviços devem estar rodando". Era o contrário: o nginx estava parado e o
   bloqueio da 22 valia para um IP só. O que salvou foi pedir a evidência
   (`ufw status`, `systemctl is-active`, `fail2ban-client status`) antes de
   agir sobre a hipótese.

**Uma pergunta em aberto.** Com o nginx parado, as portas 80 e 443 deveriam
responder `Connection refused` — o `ufw` as libera, o pacote chega ao kernel,
não há socket, volta um RST. Medido de fora, deram **timeout**. Não reproduzível
sem derrubar o site de novo; a medição está no roteiro para ser feita de graça
na próxima parada planejada.

## O critério 12, medido numa queda provocada (07/09/2026)

Dois monitores, de naturezas diferentes, os dois exercitados contra falhas
reais — nenhum dos dois foi dado como pronto por estar configurado.

**De dentro — healthchecks.io.** É *dead-man's-switch*: nunca acessa o site,
espera receber um ping por período e alerta quando o ping não chega. O
`monitorar.sh` reportou uma falha verdadeira (`nunca houve backup`) e a saída
confirmou `(falha reportada ao healthchecks)`. Ele cobre "o cron parou", que o
monitor externo não enxerga — mas detecta por silêncio, em 1 dia + 1 hora.

**De fora — UptimeRobot**, `https://appconceito.com.br/health` a cada 5 minutos.
O nginx foi parado de propósito e o relógio corrido:

```
parado as 00:16:21
alerta recebido 00:21
```

**4 min 39 s.** Dentro do ciclo de 5 minutos, como se espera de um serviço que
não pode detectar mais rápido do que verifica.

A queda controlada durou cerca de 5 minutos. A de ontem, sem preparo, durou 41
— a diferença inteira foi ter o comando de voltar já digitado numa aba do
console antes de parar.

### A pergunta em aberto tem resposta

Com o nginx parado, a medição de fora deu o esperado:

```
* connect to 179.199.144.151 port 443 failed: Connection refused
```

`Connection refused` em 2 ms: o `ufw` libera a porta, o kernel responde na hora
que não há socket. O **timeout** medido em 06/09 não era comportamento da
máquina — era o IP de quem media, banido pelo fail2ban. E o ban descartava
também 80 e 443, mais amplo do que a regra `-p tcp --dports 22 -j f2b-sshd`
sugeria ao ser lida isoladamente.

Fica a lição de medição: **`refused` e `timed out` não são graus do mesmo
problema.** Refused é resposta ativa — chegou e alguém disse não. Timeout é
pacote descartado — nem chegou. Confundir os dois custou, nesta fase, duas
investigações inteiras na direção errada.

## O critério 11 com o banco de verdade (07/09/2026)

O `backup-cron.sh` rodou na VPS contra a Supabase de produção, pela conexão
**direta** (a VPS tem IPv6 de saída, então o pooler não foi necessário) e com
`pg_dump 17.11` vindo do repositório PGDG — o cliente 14 da Ubuntu 22.04
recusaria o servidor 17.

```
[07/09/2026 09:54] iniciando backup em /var/backups/diagnostico/diagnostico-2026-09-07.dump
  ok — 60378 bytes, 106 objetos
```

O arquivo veio pela SFTP e foi **aberto** num Postgres 17 descartável:

```
    erros do pg_restore (fora o ruído esperado): 0

 empresas | lancamentos | pessoas | tributos | fechamentos | importacoes
        6 |           1 |       3 |        6 |           1 |           0

 receita_simples | receita_demais
               0 |      776035.95
```

**59K é pequeno, e está correto:** a base ainda tem só dados de teste — a
migração do arquivo do contador é a fase 07 e ainda não rodou. A partir dela o
número sobe muito, e passa a ser um sinal por si só: um backup que encolhe de
uma semana para a outra é backup quebrado.

Duas armadilhas da string de conexão, resolvidas aqui e que voltam sempre:

1. **A senha precisa de percent-encoding na URI.** A do banco termina em `@@`,
   e um `@` cru faz o parser ler o último como separador de host. Vira `%40%40`.
   A alternativa sem codificação é `export PGPASSWORD='...'` no mesmo arquivo —
   com `export`, senão a variável não alcança o `pg_dump`, que é processo filho.
2. **A senha nunca passou pelo chat nem pelo repositório.** Foi do painel da
   Supabase direto para o `nano`, e mora em `/etc/diagnostico/backup.env`, modo
   600 do root. A conferência foi feita com a senha mascarada por `sed`.

O que este backup **não** salva: o schema `auth`. Contas e senhas são da
Supabase e não saem por `pg_dump` de usuário comum. Se a conta sumir, as
pessoas são recriadas à mão; os anos de lançamentos, não. É essa a perda que
ele evita.

---

## Os 12 critérios estão fechados

Todos verificados na máquina real entre 06 e 07/09/2026. O que resta da fase é
operacional, não de mecanismo: testar de dentro do escritório (etapa 10) e
anunciar (etapa 11).
