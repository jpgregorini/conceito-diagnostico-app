# Roteiro — pôr o sistema no ar

Os arquivos da fase 08 estão prontos e exercitados fora da VPS: o nginx rodou
em contêiner com o `dist` de verdade, o `deploy.sh` publicou, recusou build
quebrado e voltou sozinho, o `provision.sh` montou uma Ubuntu 22.04 inteira
duas vezes seguidas — a mesma versão da sua VPS, e uma restauração de backup foi feita de ponta a ponta
([`verificacao-fase-08.md`](verificacao-fase-08.md)).

**O que falta não é código.** Falta rodar na máquina — e nela eu não entro.
Provisionar servidor, apontar DNS, emitir certificado e colar segredo são atos
com a sua senha e a sua conta.

Este roteiro é o que se faz com elas. Reserve **uma tarde**, não meia hora.

> **Ordem importa.** Cada etapa supõe a anterior pronta. A etapa 3 (HSTS)
> é a única difícil de desfazer — o aviso está lá.

---

## Antes de começar, tenha à mão

| O quê | Onde |
|---|---|
| IP da VPS e senha de root | painel da Hostinger (a máquina é **Ubuntu 22.04**) |
| Acesso ao DNS de `appconceito.com.br` | o painel de onde o domínio foi registrado |
| Senha do banco Supabase | Supabase > Project Settings > Database |
| Permissão de admin no repositório | GitHub |
| Um e-mail que alguém lê | para os avisos de expiração do certificado |

---

## Etapa 0 — a chave SSH (na sua máquina)

Se você ainda não tem uma:

```bash
ssh-keygen -t ed25519 -C "deploy diagnostico" -f ~/.ssh/diagnostico
```

Gera dois arquivos. O `.pub` é público e vai para a VPS. O outro **nunca sai
da sua máquina** — nem para mim, nem para o repositório, nem por WhatsApp.

Crie **uma segunda** chave só para o GitHub Actions:

```bash
ssh-keygen -t ed25519 -C "github actions" -f ~/.ssh/diagnostico-ci
```

Duas chaves porque elas têm vidas diferentes: a sua você revoga se trocar de
notebook; a do CI você revoga se o repositório for comprometido. Uma chave só
obriga a trocar as duas coisas ao mesmo tempo.

---

## Etapa 1 — provisionar a VPS

**Da raiz do repositório** (é de lá que a pasta `infra` existe), com o IP de
verdade no lugar de `<IP>`:

```bash
scp -r infra ~/.ssh/diagnostico.pub root@<IP>:/root/
```

Confirme que chegou, antes de qualquer outra coisa:

```bash
ssh root@<IP> "ls -l /root/provision.sh /root/infra/provision.sh 2>&1 | tail -2"
```

Tem de aparecer `/root/infra/provision.sh`. Se disser "No such file", o `scp`
não copiou — resolva isso antes de seguir.

Agora rode o provisionamento **guardando a saída num arquivo**. São centenas de
linhas de `apt`; sem o arquivo, um erro no começo rola para fora da tela e o
que sobra é a impressão de que funcionou:

```bash
ssh root@<IP> "cd /root/infra && bash provision.sh conceito /root/diagnostico.pub > /root/provision.log 2>&1; echo SAIDA=\$?; tail -32 /root/provision.log"
```

Leva alguns minutos (instala nginx, ufw, fail2ban, certbot e o cliente
PostgreSQL 17 — a 22.04 traz o 14, que não fala com o servidor 17). Numa VPS
recém-criada ele espera o `cloud-init` terminar antes de mexer no `apt`.

**A única linha que decide é o veredito no fim:**

```
PROVISIONAMENTO COMPLETO — 19 de 19.
```

Se sair `INCOMPLETO — N de 19`, a lista logo acima diz exatamente o que não
subiu. Rode de novo (é idempotente) ou me mande a lista e o log.

Duas linhas do meio valem leitura: `brotli: módulo indisponível nesta versão`
é **esperado** na 22.04, e o site segue comprimido com gzip; e
`pg_dump (PostgreSQL) 17.x` confirma que o backup vai conseguir falar com a
Supabase.

### Se algo travar, pergunte à máquina

A qualquer momento, sem mexer em nada:

```bash
ssh root@<IP> "bash /root/infra/provision.sh conferir conceito"
```

Ele responde item por item o que está de pé. **Tudo `FALTA` quer dizer que o
provisionamento não rodou** — não que rodou pela metade. As causas mais comuns,
nessa ordem: a pasta `infra` não chegou na VPS; o `scp` foi rodado de um
diretório onde não existe `infra`; ou o `apt` estava travado pelo `cloud-init`
da primeira inicialização.

### Só então, a troca de chaves

Enquanto o veredito não for COMPLETO, **nada mudou** no acesso: root com senha
continua entrando, e é assim que você conserta o que faltar. O usuário
`conceito` e a recusa de senha só existem **depois** que o script termina — se
`ssh conceito@<IP>` responde `Permission denied`, isso é sintoma de
provisionamento incompleto, não de chave errada.

**NÃO FECHE A JANELA em que você está como root.** Abra outro terminal e
confirme:

```bash
ssh -i ~/.ssh/diagnostico conceito@<IP> "echo entrei"
```

Só depois de ver `entrei` a primeira janela pode fechar. A partir daí a VPS não
aceita mais senha — só chave. Se algo der errado antes disso, você ainda está
logado como root e consegue desfazer.

Confirme o firewall (critério 7):

```bash
ssh -i ~/.ssh/diagnostico conceito@<IP> "sudo ufw status verbose"
```

Tem de aparecer 22, 80 e 443. Mais nada. Se disser `inativo`, o passo 5 do
provisionamento não chegou a rodar.

E que senha não entra mais (critério 8) — este comando tem de **falhar**:

```bash
ssh -o PreferredAuthentications=password -o PubkeyAuthentication=no conceito@<IP>
```

Resposta esperada: `Permission denied (publickey)`.

---

## Etapa 2 — o DNS

No painel onde `appconceito.com.br` está registrado, na zona de DNS:

| Tipo | Nome | Valor |
|---|---|---|
| A | `@` | IP da VPS |
| A | `www` | IP da VPS |

Espere propagar. Confira da sua máquina — o IP tem de ser o da VPS:

```bash
dig +short appconceito.com.br
```

**Hoje o domínio já responde — e não é a sua VPS.** Em 05/09/2026 ele apontava
para `2.57.91.91`, uma página estacionada da hospedagem que devolve 200 para
qualquer endereço, `/health` inclusive. Por isso o `dig` acima importa: "o site
abre" não prova nada enquanto o A record não for o IP da sua máquina.

Não siga adiante com o IP errado: cada tentativa falha de certificado consome
o limite da Let's Encrypt (5 por hora), e o limite estourado custa uma hora
parado.

---

## Etapa 3 — o certificado

```bash
ssh -i ~/.ssh/diagnostico conceito@<IP>
cd /root/infra   # ou onde você copiou
sudo bash certificado.sh voce@conceito.com.br
```

O script confere o DNS antes de pedir o certificado, emite, troca o nginx para
HTTPS, confere se respondeu — e, se não responder, **volta sozinho** para HTTP.
No fim ele ensaia a renovação (critério 6).

> **Leia antes de rodar.** A configuração de HTTPS manda HSTS de dois anos.
> Depois que um navegador guarda isso, ele se recusa a abrir o site em HTTP —
> sem tela de "prosseguir mesmo assim". Se o certificado quebrar e não for
> renovado, o site fica inacessível para quem já entrou, e não há clique que
> resolva do lado do usuário. É por isso que o script confere antes e desfaz
> se falhar, e é por isso que o monitor da etapa 9 não é opcional.

---

## Etapa 4 — os dois itens da Supabase que faltam desde a fase 04

Esta é a pendência que já estava medida em `infra/README.md`. Sem ela, quem
clicar em "esqueci a senha" cai numa página que não existe.

1. **Supabase > Authentication > URL Configuration**
   - Site URL: `https://appconceito.com.br`
   - Redirect URLs: acrescente `https://appconceito.com.br/**`
2. **Edge Functions > secrets**: `APP_URL` e `ORIGEM_PERMITIDA` com o mesmo
   domínio (item 6 de [`infra/supabase-config-manual.md`](../infra/supabase-config-manual.md)).

Confira da sua máquina:

```bash
npm run check:auth https://appconceito.com.br
```

Tem de passar. Enquanto reprovar, o link do e-mail continua indo para
`localhost`.

---

## Etapa 5 — o deploy automático

No GitHub, em **Settings > Secrets and variables > Actions**:

| Secret | Conteúdo |
|---|---|
| `SUPABASE_URL` | `https://pjuqpjdjngzhxiayakfp.supabase.co` |
| `SUPABASE_ANON_KEY` | a chave publicável (é pública por design) |
| `DEPLOY_HOST` | IP da VPS |
| `DEPLOY_USER` | `conceito` |
| `DEPLOY_SSH_KEY` | conteúdo de `~/.ssh/diagnostico-ci` (a chave **privada** do CI) |
| `DEPLOY_KNOWN_HOSTS` | saída de `ssh-keyscan <IP>` |

Instale a chave pública do CI na VPS:

```bash
ssh-copy-id -i ~/.ssh/diagnostico-ci.pub conceito@<IP>
```

Em **Settings > Environments**, crie o environment `producao` e marque
**Required reviewers** com o seu usuário. É isso — e só isso — que faz o push
em `main` parar e esperar aprovação (critério 9). O arquivo do workflow pede o
environment, mas quem exige o revisor é o GitHub.

Depois: `git push` em `main`, aprove no GitHub, veja publicar.

---

## Etapa 6 — conferir o que subiu

Da sua máquina:

```bash
npm run check:deploy
```

Confere HTTPS, redirect, os cinco cabeçalhos, CSP em Report-Only, compressão,
validade do certificado e recusa de TLS 1.0/1.1 (critérios 1, 2, 5).

Depois, dois que nenhum script faz por você:

**SSL Labs (critério 3).** Abra `https://www.ssllabs.com/ssltest/` e teste o
domínio. Tem de sair **A** ou melhor. Leva uns três minutos.

**O botão da DRE (critério 4).** É o motivo de HTTPS ser requisito funcional, e
não só de segurança:

1. entre no sistema, abra uma empresa com lançamento;
2. vá ao DRE e clique em **Copiar DRE como imagem**;
3. abra o WhatsApp Web (ou o Word) e dê **Ctrl+V**.

A imagem tem de colar. **Se em vez disso baixar um arquivo**, o site não está
em contexto seguro e o critério 4 falhou — pare e me avise.

---

## Etapa 7 — ensaiar o rollback (critério 10)

Não espere precisar. Na VPS:

```bash
bash /opt/diagnostico/deploy.sh listar
bash /opt/diagnostico/deploy.sh rollback
```

Ele imprime `ROLLBACK CONCLUÍDO em Ns`. **Anote esse número** — é a resposta
para "quanto tempo até voltar ao normal" no dia em que alguém perguntar.

Depois volte para a versão nova com `rollback` de novo (ele alterna).

---

## Etapa 8 — backup, e a restauração (critério 11)

Na VPS, cole a string de conexão **direta** do Postgres (Supabase > Project
Settings > Database > URI):

```bash
sudo nano /etc/diagnostico/backup.env      # DATABASE_URL=postgresql://...
sudo bash /opt/diagnostico/backup-cron.sh
```

> Se der erro de rede: `db.<ref>.supabase.co` só existe em IPv6. Se a VPS não
> tiver IPv6, use a string do **pooler** em modo *session*, que tem IPv4.

Traga o arquivo e **abra**:

```bash
scp conceito@<IP>:/var/backups/diagnostico/diagnostico-*.dump .
bash infra/restaurar-teste.sh diagnostico-AAAA-MM-DD.dump
```

Ele restaura num Postgres descartável e imprime quantas empresas, lançamentos
e pessoas voltaram, mais a soma da receita. **Confira o número de empresas com
quem usa o sistema.** Backup que abre com o número errado é pior que backup que
não abre.

---

## Etapa 9 — os avisos

**De dentro** já está instalado (disco, validade do certificado, idade do
backup, todo dia às 07:00). Se o escritório usa Slack, Discord ou
healthchecks.io, cole a URL do webhook em `/etc/diagnostico/monitor.env` como
`MONITOR_WEBHOOK=`. Teste:

```bash
sudo bash /opt/diagnostico/monitorar.sh
```

**De fora** (critério 12) é conta em serviço, e a conta é sua: UptimeRobot,
Better Stack ou similar, monitorando `https://appconceito.com.br/health`
a cada 5 minutos, com alerta para um e-mail que alguém lê. Uma VPS caída não
roda o cron que avisaria que ela caiu — por isso o de fora não é redundância.

Depois de criar, **derrube o site de propósito** e veja o alerta chegar:

```bash
sudo systemctl stop nginx    # espere o alerta
sudo systemctl start nginx
```

---

## Etapa 10 — testar de dentro do escritório

Este é o risco que está escrito desde o começo do projeto: o firewall do
escritório bloqueia CDN — foi por isso que todas as bibliotecas ficaram
embutidas no HTML. Se ele bloquear `*.supabase.co`, a VPS não resolve nada: o
navegador do contador fala com o banco **direto**, sem passar por ela.

Numa máquina de dentro do escritório, na rede do escritório: abra o site, faça
login, abra uma empresa. Se o login travar ou der erro de rede, é o firewall —
e a solução é liberar `*.supabase.co` na regra, não mexer no app.

**Faça isso antes de anunciar para a equipe.**

---

## Etapa 11 — só então, anunciar

E aí, sim, vale a pena rodar a migração de verdade
([`roteiro-migracao.md`](roteiro-migracao.md)): com o site no ar, o corte
deixa de ter passo pendente.

---

## O que me mandar quando terminar

Para eu fechar `verificacao-fase-08.md` com números reais:

1. a saída de `npm run check:deploy`;
2. a nota do SSL Labs;
3. se a imagem da DRE **colou** ou **baixou**;
4. o tempo do rollback;
5. os números da restauração (empresas / lançamentos / pessoas);
6. se o alerta de uptime chegou;
7. se o login funcionou de dentro do escritório.

Se algum falhar, me mande o erro inteiro — não o resumo. O texto do erro
costuma dizer o que fazer.
