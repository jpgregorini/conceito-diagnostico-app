# Roteiro — pôr o sistema no ar

Os arquivos da fase 08 estão prontos e exercitados fora da VPS: o nginx rodou
em contêiner com o `dist` de verdade, o `deploy.sh` publicou, recusou build
quebrado e voltou sozinho, o `provision.sh` montou uma Ubuntu 22.04 inteira
duas vezes seguidas — a mesma versão da sua VPS — e uma restauração de backup
foi feita de ponta a ponta
([`verificacao-fase-08.md`](verificacao-fase-08.md)).

**O que falta não é código.** Falta rodar na máquina — e nela eu não entro.
Provisionar servidor, apontar DNS, emitir certificado e colar segredo são atos
com a sua senha e a sua conta.

Este roteiro é o que se faz com elas. Reserve **uma tarde**, não meia hora.

---

## Onde cada comando roda

Todo bloco de comando começa com uma destas marcas. Rodar no lugar errado é o
erro mais fácil de cometer aqui, e alguns não avisam.

| Marca | Onde | Como |
|---|---|---|
| **`[VPS]`** | dentro da sua VPS | terminal do Termius conectado nela |
| **`[MAC]`** | seu computador | Terminal, na pasta do projeto |
| **`[NAVEGADOR]`** | painel de algum serviço | Hostinger, Supabase, GitHub |

> **Ordem importa.** Cada etapa supõe a anterior pronta. A etapa 3 (HSTS) é a
> única difícil de desfazer — o aviso está lá.

---

## Antes de começar, tenha à mão

| O quê | Onde |
|---|---|
| Terminal aberto na VPS | Termius, conectado como `root` (a máquina é **Ubuntu 22.04**) |
| IP da VPS | painel da Hostinger |
| Acesso ao DNS de `appconceito.com.br` | o painel de onde o domínio foi registrado |
| Senha do banco Supabase | Supabase > Project Settings > Database |
| Um e-mail que alguém lê | para os avisos de expiração do certificado |
| Conta no GitHub | **o repositório ainda não existe** — é criado na etapa 5 |

---

## Etapa 0 — a chave SSH

Hoje o Termius entra na VPS com **senha de root**. O objetivo desta etapa é
trocar isso por chave, que é o que a etapa 1 vai exigir.

A chave tem duas metades. A **pública** vai para a VPS. A **privada** fica no
seu computador (ou dentro do Termius) e **nunca sai** — nem para mim, nem para
o repositório, nem por WhatsApp.

**Caminho A — deixar o Termius gerar** (mais simples se você vive nele):
em *Keychain* > *New Key* > *Generate*, tipo **ED25519**, nome
`diagnostico`. Depois abra a chave e copie o texto da **public key**.

**Caminho B — gerar no seu computador:**

**`[MAC]`**
```bash
ssh-keygen -t ed25519 -C "deploy diagnostico" -f ~/.ssh/diagnostico && cat ~/.ssh/diagnostico.pub
```

Nos dois casos você termina com uma linha só, começando em `ssh-ed25519`.
Instale-a na VPS colando o texto entre as duas marcas — **substitua a linha do
meio** pela sua chave inteira:

**`[VPS]`**
```bash
cat > /root/diagnostico.pub <<'EOF'
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA... deploy diagnostico
EOF
```

Confira que ficou uma linha só, do tamanho certo:

**`[VPS]`**
```bash
wc -l /root/diagnostico.pub && cut -c1-30 /root/diagnostico.pub
```

Esperado: `1` e algo como `ssh-ed25519 AAAAC3NzaC1lZDI1`. Se der `0` linhas ou
o texto vier cortado, refaça — chave torta é o jeito mais rápido de se trancar
para fora da própria máquina.

---

## Etapa 1 — provisionar a VPS

### 1a. Levar a pasta `infra/` para a VPS

O Termius tem painel de **SFTP** (o ícone de pastas, ao lado do terminal).
Arraste a pasta `infra` do projeto para dentro de `/root/` na VPS.

Confira que chegou inteira — são **8 arquivos** mais a pasta `nginx`:

**`[VPS]`**
```bash
ls -l /root/infra/ && ls -l /root/infra/nginx/
```

Se faltar arquivo, a cópia não terminou. Refaça antes de seguir: um
`provision.sh` sem os arquivos do nginx monta metade da máquina.

### 1b. Rodar

**`[VPS]`**
```bash
cd /root/infra && bash provision.sh conceito /root/diagnostico.pub 2>&1 | tee /root/provision.log
```

Leva alguns minutos (instala nginx, ufw, fail2ban, certbot e o cliente
PostgreSQL 17 — a 22.04 traz o 14, que não fala com o servidor 17). Numa VPS
recém-criada ele espera o `cloud-init` terminar antes de mexer no `apt`.

**A única linha que decide é o veredito no fim:**

```
PROVISIONAMENTO COMPLETO — 19 de 19.
```

Se sair `INCOMPLETO — N de 19`, os itens que faltam vêm listados logo abaixo,
pelo nome. Rode de novo (é idempotente) ou me mande a lista.

Duas linhas do meio valem leitura: `brotli: módulo indisponível nesta versão`
é **esperado** na 22.04, e o site segue comprimido com gzip; e
`pg_dump (PostgreSQL) 17.x` confirma que o backup vai conseguir falar com a
Supabase.

### 1c. Se algo travar, pergunte à máquina

A qualquer momento, sem mexer em nada:

**`[VPS]`**
```bash
bash /root/infra/provision.sh conferir conceito
```

Ele responde item por item o que está de pé, e repete no fim o que falta.
**Tudo `FALTA` quer dizer que o provisionamento não rodou** — não que rodou
pela metade.

Para reler o que aconteceu na última execução:

**`[VPS]`**
```bash
grep -n 'FALTA\|^=== \|ERRO\|E:' /root/provision.log | tail -40
```

### 1d. A troca de porta de entrada — leia antes de fazer

Enquanto o veredito não for COMPLETO, **nada mudou**: root com senha continua
entrando, e é por aí que se conserta o que faltar.

Depois do COMPLETO, a VPS **para de aceitar senha e para de aceitar root**. Se
o Termius só tiver o perfil `root` + senha, você perde o acesso. Então, **antes
de fechar a sessão de root**:

1. no Termius, crie um **novo host** (ou duplique o atual) com usuário
   `conceito` e a chave `diagnostico` em vez de senha;
2. conecte por ele e rode:

**`[VPS]`** (já pelo perfil novo, como `conceito`)
```bash
whoami && sudo ufw status verbose
```

Esperado: `conceito`, e o firewall listando **22, 80 e 443**. Mais nada.

Só depois disso feche a janela de root. Se `conceito` não entrar, você ainda
está logado como root na outra janela e consegue desfazer.

E que senha não entra mais (critério 8) — este comando, no seu computador, tem
de **falhar**:

**`[MAC]`**
```bash
ssh -o PreferredAuthentications=password -o PubkeyAuthentication=no conceito@<IP>
```

Resposta esperada: `Permission denied (publickey)`.

---

### 1e. Se o SSH parar de responder: pode ser o fail2ban

Sintoma: `ssh: connect to host <IP> port 22: Connection refused`, enquanto o
site em 80/443 continua no ar.

Isso **não** é chave errada nem serviço parado — o `ssh` nem chega a se
apresentar. E a diferença importa: firewall bloqueando dá **timeout**;
`Connection refused` é uma resposta ativa. O fail2ban recusa assim, e só na 22.

Aconteceu em 06/09/2026: tentativas de conectar sem a chave configurada no
cliente caíram para senha, a senha é recusada desde o provisionamento, e o
fail2ban bloqueou o IP de origem depois de algumas repetições.

**`[VPS]`** (pelo console do painel da hospedagem, que não passa por SSH):
```bash
fail2ban-client status sshd
fail2ban-client set sshd unbanip <SEU_IP>
```

Seu IP de saída é o que `curl -s https://api.ipify.org` devolve **no seu Mac**.
Configure a chave no cliente antes de tentar de novo: três tentativas falhas
bastam para um novo bloqueio.

---

## Etapa 2 — o DNS

**`[NAVEGADOR]`** No painel onde `appconceito.com.br` está registrado, na zona
de DNS:

| Tipo | Nome | Valor |
|---|---|---|
| A | `@` | IP da VPS |
| A | `www` | IP da VPS |

Espere propagar e confira — o IP tem de ser o da VPS:

**`[VPS]`**
```bash
getent hosts appconceito.com.br; curl -s https://api.ipify.org; echo
```

As duas linhas têm de mostrar o **mesmo** IP: o primeiro é para onde o domínio
aponta, o segundo é o IP desta máquina.

**Hoje o domínio já responde — e não é a sua VPS.** Em 05/09/2026 ele apontava
para `2.57.91.91`, uma página estacionada da hospedagem que devolve 200 para
qualquer endereço, `/health` inclusive. Por isso a conferência acima importa:
"o site abre" não prova nada enquanto o A record não for o IP da sua máquina.

Não siga adiante com o IP errado: cada tentativa falha de certificado consome
o limite da Let's Encrypt (5 por hora), e o limite estourado custa uma hora
parado.

---

## Etapa 3 — o certificado

**`[VPS]`**
```bash
cd /root/infra && sudo bash certificado.sh voce@conceito.com.br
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

Sem eles, quem clicar em "esqueci a senha" cai numa página que não existe.

**`[NAVEGADOR]`**

1. **Supabase > Authentication > URL Configuration**
   - Site URL: `https://appconceito.com.br`
   - Redirect URLs: acrescente `https://appconceito.com.br/**`
2. **Edge Functions > secrets**: `APP_URL` e `ORIGEM_PERMITIDA` com o mesmo
   domínio (item 6 de [`infra/supabase-config-manual.md`](../infra/supabase-config-manual.md)).

**`[MAC]`**
```bash
npm run check:auth https://appconceito.com.br
```

Tem de passar. Enquanto reprovar, o link do e-mail continua indo para
`localhost`.

---

## Etapa 5 — o deploy automático

> **O repositório ainda não existe.** O projeto está só no seu computador —
> não há `git remote`. Sem repositório no GitHub não há GitHub Actions, e o
> deploy continua sendo o da etapa 5b, na mão. Isso é uma escolha legítima
> para agora; a automação pode vir depois sem refazer nada.

### 5a. Se for criar o repositório

**`[NAVEGADOR]`** Crie um repositório **privado** no GitHub. O código carrega
dados e regras do escritório; não deve ser público.

**`[MAC]`**
```bash
git remote add origin git@github.com:<voce>/<repo>.git && git push -u origin main
```

**`[NAVEGADOR]`** Em **Settings > Secrets and variables > Actions**:

| Secret | Conteúdo |
|---|---|
| `SUPABASE_URL` | `https://pjuqpjdjngzhxiayakfp.supabase.co` |
| `SUPABASE_ANON_KEY` | a chave publicável (é pública por design) |
| `DEPLOY_HOST` | IP da VPS |
| `DEPLOY_USER` | `conceito` |
| `DEPLOY_SSH_KEY` | a chave **privada** de uma chave só do CI |
| `DEPLOY_KNOWN_HOSTS` | a identidade da VPS, tirada de dentro dela (abaixo) |

O `DEPLOY_KNOWN_HOSTS` sai da própria máquina, não de um `ssh-keyscan` feito
de fora — escaneando de fora você confiaria em quem respondesse naquele
momento, que é exatamente o que o known_hosts existe para impedir:

**`[VPS]`**
```bash
IP=$(curl -s https://api.ipify.org); echo "appconceito.com.br,$IP $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
```

Cole a linha inteira como valor do secret. Ela cobre o domínio e o IP, então
serve seja qual for o valor de `DEPLOY_HOST`.

Gere a chave do CI **separada** da sua — elas têm vidas diferentes: a sua você
revoga se trocar de notebook, a do CI se o repositório for comprometido.

**`[MAC]`**
```bash
ssh-keygen -t ed25519 -C "github actions" -f ~/.ssh/diagnostico-ci && cat ~/.ssh/diagnostico-ci.pub
```

E instale a pública na VPS, colando a linha:

**`[VPS]`**
```bash
cat >> /home/conceito/.ssh/authorized_keys <<'EOF'
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA... github actions
EOF
```

**`[NAVEGADOR]`** Em **Settings > Environments**, crie o environment
`producao` (sem acento — é o nome que o workflow procura). Ele guarda os
secrets e o histórico de deploy.

> **Required reviewers não aparece, e não é você que não achou.** Em
> repositório privado essa regra é de plano pago. No Free a API recusa:
> `Please ensure the billing plan supports the required reviewers protection
> rule.` Por isso a aprovação do critério 9 é feita de outro jeito: push em
> `main` roda `verificar` (testes, build, conferências) e **para aí**;
> `publicar` só roda por **Run workflow** na aba Actions, disparado por uma
> pessoa. Nenhum push chega em produção sozinho. O que se perde é o registro
> de quem *aprovou* — fica o de quem *disparou*. Se um dia o plano virar Pro,
> basta marcar Required reviewers e tirar o `if:` do job.

Depois de configurado, publicar é: `git push` (roda `verificar`), depois
**Actions > deploy > Run workflow** com a branch `main`.

### 5b. Deploy na mão (sem GitHub)

Funciona hoje, e é o mesmo `deploy.sh` que o CI chamaria.

**`[MAC]`**
```bash
npm run verify
```

Suba `dist/index.html` pelo SFTP do Termius para uma pasta nova em
`/var/www/diagnostico/releases/` — o nome com data ajuda, por exemplo
`20260906-manual`.

**`[VPS]`**
```bash
bash /opt/diagnostico/deploy.sh publicar /var/www/diagnostico/releases/20260906-manual
```

Ele comprime, troca o link, confere que o servidor entrega **exatamente** esse
arquivo e desfaz sozinho se não entregar.

> Atenção: o `dist/index.html` do seu computador é um build de
> desenvolvimento. Para produção, gere com as chaves certas:
> **`[MAC]`** `DIAG_AMBIENTE=producao SUPABASE_URL=... SUPABASE_ANON_KEY=... npm run build`

---

## Etapa 6 — conferir o que subiu

**`[MAC]`**
```bash
npm run check:deploy
```

Confere HTTPS, redirect, os cinco cabeçalhos, CSP em Report-Only, compressão,
validade do certificado e recusa de TLS 1.0/1.1 (critérios 1, 2, 5).

Depois, dois que nenhum script faz por você:

**SSL Labs (critério 3).** **`[NAVEGADOR]`** Abra
`https://www.ssllabs.com/ssltest/` e teste o domínio. Tem de sair **A** ou
melhor. Leva uns três minutos.

**O botão da DRE (critério 4).** **`[NAVEGADOR]`** É o motivo de HTTPS ser
requisito funcional, e não só de segurança:

1. entre no sistema, abra uma empresa com lançamento;
2. vá ao DRE e clique em **Copiar DRE como imagem**;
3. abra o WhatsApp Web (ou o Word) e dê **Ctrl+V**.

A imagem tem de colar. **Se em vez disso baixar um arquivo**, o site não está
em contexto seguro e o critério 4 falhou — pare e me avise.

---

## Etapa 7 — ensaiar o rollback (critério 10)

Não espere precisar.

**`[VPS]`**
```bash
bash /opt/diagnostico/deploy.sh listar
```

**`[VPS]`**
```bash
bash /opt/diagnostico/deploy.sh rollback
```

Ele imprime `ROLLBACK CONCLUÍDO em Ns`. **Anote esse número** — é a resposta
para "quanto tempo até voltar ao normal" no dia em que alguém perguntar.

Depois volte para a versão nova com `rollback` de novo (ele alterna).

---

## Etapa 8 — backup, e a restauração (critério 11)

**`[NAVEGADOR]`** Copie a string de conexão **direta** do Postgres em
Supabase > Project Settings > Database > URI.

**`[VPS]`**
```bash
sudo nano /etc/diagnostico/backup.env
```

Preencha `DATABASE_URL=postgresql://...`, salve com `Ctrl+O`, saia com
`Ctrl+X`. Depois:

**`[VPS]`**
```bash
sudo bash /opt/diagnostico/backup-cron.sh
```

> Se der erro de rede: `db.<ref>.supabase.co` só existe em IPv6. Se a VPS não
> tiver IPv6, use a string do **pooler** em modo *session*, que tem IPv4.

Traga o arquivo pelo SFTP do Termius — está em
`/var/backups/diagnostico/` — e **abra**:

**`[MAC]`**
```bash
bash infra/restaurar-teste.sh ~/Downloads/diagnostico-AAAA-MM-DD.dump
```

Ele restaura num Postgres descartável e imprime quantas empresas, lançamentos
e pessoas voltaram, mais a soma da receita. **Confira o número de empresas com
quem usa o sistema.** Backup que abre com o número errado é pior que backup que
não abre.

---

## Etapa 9 — os avisos

**De dentro** já está instalado (disco, validade do certificado, idade do
backup, todo dia às 07:00). Se o escritório usa Slack, Discord ou
healthchecks.io, cole a URL do webhook:

**`[VPS]`**
```bash
sudo nano /etc/diagnostico/monitor.env      # MONITOR_WEBHOOK=https://...
```

**`[VPS]`**
```bash
sudo bash /opt/diagnostico/monitorar.sh
```

**De fora** (critério 12) é conta em serviço, e a conta é sua:
**`[NAVEGADOR]`** UptimeRobot, Better Stack ou similar, monitorando
`https://appconceito.com.br/health` a cada 5 minutos, com alerta para um e-mail
que alguém lê. Uma VPS caída não roda o cron que avisaria que ela caiu — por
isso o de fora não é redundância.

### 9c. Derrubar o site de propósito — na ordem certa

Sem este teste o critério 12 não fecha: um monitor configurado e nunca
exercitado é uma suposição, não um aviso.

> **A ordem importa, e custou 41 minutos de site fora do ar em 06/09/2026.**
> Na primeira tentativa o `stop` foi dado antes de o acesso estar garantido;
> o SSH falhou logo depois e o site ficou parado das 21:34 às 22:15, até o
> console da Hostinger levantar de volta. Derrubar é fácil; levantar exige um
> caminho que você já testou.

**Antes de parar qualquer coisa**, cumpra as três:

1. o monitor de fora já está criado e recebendo (não "criado agora mesmo");
2. o console da Hostinger está aberto **numa aba separada** — ele não passa
   por SSH e é o que sobra quando o SSH falha;
3. nessa aba, o comando de voltar já está **digitado e sem Enter**:

```bash
systemctl start nginx
```

Só então, em outra aba:

**`[CONSOLE HOSTINGER]`**
```bash
systemctl stop nginx; date '+parado as %H:%M:%S'
```

Aproveite a janela para uma medição de graça, do seu Mac — com o nginx parado,
o esperado é `Connection refused` (o `ufw` libera a porta, o kernel responde
que não há ninguém escutando). Em 06/09/2026 deu **timeout**, e isso ficou sem
explicação:

**`[MAC]`**
```bash
curl -v --max-time 8 https://appconceito.com.br/health 2>&1 | grep -i 'refused\|timed out\|connected'
```

Quando o alerta chegar, anote a hora e dê Enter na aba que já estava pronta.
O tempo entre o `parado as` e a chegada do alerta é o número do critério 12.

---

## Etapa 10 — testar de dentro do escritório

Este é o risco que está escrito desde o começo do projeto: o firewall do
escritório bloqueia CDN — foi por isso que todas as bibliotecas ficaram
embutidas no HTML. Se ele bloquear `*.supabase.co`, a VPS não resolve nada: o
navegador do contador fala com o banco **direto**, sem passar por ela.

**`[NAVEGADOR]`** Numa máquina de dentro do escritório, na rede do escritório:
abra o site, faça login, abra uma empresa. Se o login travar ou der erro de
rede, é o firewall — e a solução é liberar `*.supabase.co` na regra, não mexer
no app.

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
