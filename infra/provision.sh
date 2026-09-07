#!/usr/bin/env bash
# Fase 08 — provisionamento da VPS, do zero, em uma passada.
#
#   sudo bash provision.sh <usuario> <arquivo-com-a-chave-publica>
#   sudo bash provision.sh conceito /root/id_ed25519.pub
#
# Roda como root numa Ubuntu LTS recém-criada. É IDEMPOTENTE: rodar de novo
# não duplica nada e não derruba o que já está no ar. Serve tanto para montar
# a máquina quanto para conferir, meses depois, se alguém mexeu à mão.
#
# O que ele NÃO faz, de propósito: emitir certificado (é o certificado.sh,
# depois que o DNS apontar) e publicar o app (é o deploy.sh).
set -euo pipefail

# Modo só-conferência: não mexe em nada, só diz o que está de pé.
#   bash provision.sh conferir conceito
CONFERIR_APENAS=0
if [[ "${1:-}" == "conferir" ]]; then CONFERIR_APENAS=1; shift; fi

USUARIO="${1:-}"
CHAVE_PUB="${2:-}"
DOMINIO="${DOMINIO:-appconceito.com.br}"
RAIZ_APP="/var/www/diagnostico"
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ -z "$USUARIO" || ( -z "$CHAVE_PUB" && $CONFERIR_APENAS -eq 0 ) ]]; then
  echo "uso: sudo bash provision.sh <usuario> <arquivo-com-a-chave-publica>" >&2
  echo "     sudo bash provision.sh conferir <usuario>" >&2
  exit 2
fi
if [[ $EUID -ne 0 ]]; then echo "precisa ser root" >&2; exit 2; fi
if [[ $CONFERIR_APENAS -eq 0 && ! -s "$CHAVE_PUB" ]]; then
  echo "ERRO: '$CHAVE_PUB' não existe ou está vazio." >&2
  echo "Sem chave pública instalada, desligar a senha do SSH tranca a máquina." >&2
  exit 2
fi

passo() { echo; echo "=== $*"; }

# ---------------------------------------------------------------------------
# A conferência. Existe porque "o comando rodou" não é o mesmo que "a máquina
# ficou pronta": com `set -e`, uma falha lá no passo 1 encerra o script, a
# saída some no rolar da tela, e o que fica é um servidor pela metade com
# aparência de servidor pronto. Aqui cada linha PERGUNTA ao sistema.
# ---------------------------------------------------------------------------
FALTAM=0
TOTAL=0
NOMES_FALTA=()
checa() { # checa "<descrição>" <comando...>
  local desc="$1"; shift
  TOTAL=$((TOTAL + 1))
  if "$@" >/dev/null 2>&1; then printf '  ok     %s\n' "$desc"
  else
    printf '  FALTA  %s\n' "$desc"
    FALTAM=$((FALTAM + 1)); NOMES_FALTA+=("$desc")
  fi
}
sshd_diz() { sshd -T 2>/dev/null | grep -qx "$1"; }
ufw_ativo() { ufw status 2>/dev/null | head -1 | grep -qiE 'active|ativo'; }
ufw_tem()   { ufw status 2>/dev/null | grep -q "^$1"; }
pgdump_17() { local v; v="$(pg_dump --version 2>/dev/null | grep -oE '[0-9]+' | head -1)"; [[ -n "$v" && "$v" -ge 17 ]]; }

confere_tudo() {
  echo
  echo "=== CONFERÊNCIA — o que a máquina responde agora"
  checa "usuário $USUARIO existe"                  id -u "$USUARIO"
  checa "$USUARIO está no grupo sudo"              bash -c "id -nG '$USUARIO' | grep -qw sudo"
  checa "chave pública instalada"                  test -s "/home/$USUARIO/.ssh/authorized_keys"
  checa "SSH recusa senha"                         sshd_diz "passwordauthentication no"
  checa "SSH recusa root"                          sshd_diz "permitrootlogin no"
  checa "firewall ligado"                          ufw_ativo
  checa "firewall libera 22"                       ufw_tem "22/tcp"
  checa "firewall libera 80"                       ufw_tem "80/tcp"
  checa "firewall libera 443"                      ufw_tem "443/tcp"
  checa "fail2ban de pé"                           systemctl is-active --quiet fail2ban
  checa "atualizações automáticas"                 test -f /etc/apt/apt.conf.d/20auto-upgrades
  checa "fuso America/Sao_Paulo"                   bash -c "timedatectl show -p Timezone --value 2>/dev/null | grep -q Sao_Paulo"
  checa "pg_dump 17 ou mais novo"                  pgdump_17
  checa "nginx com configuração válida"            nginx -t
  checa "nginx de pé"                              systemctl is-active --quiet nginx
  checa "há o que servir (link current)"           test -e "$RAIZ_APP/current/index.html"
  checa "scripts em /opt/diagnostico"              test -x /opt/diagnostico/deploy.sh
  checa "cron do backup"                           test -f /etc/cron.d/diagnostico-backup
  checa "cron do monitor"                          test -f /etc/cron.d/diagnostico-monitor
  echo
  if [[ "$FALTAM" -eq 0 ]]; then
    echo "PROVISIONAMENTO COMPLETO — $TOTAL de $TOTAL."
    return 0
  fi
  echo "INCOMPLETO — $((TOTAL - FALTAM)) de $TOTAL."
  # Repetido aqui embaixo de propósito: a lista de 19 itens fica longe do fim,
  # e quem lê um `tail` do log — que é o que o roteiro manda fazer — enxerga só
  # esta parte. Foi assim que a primeira execução real terminou com duas falhas
  # invisíveis.
  echo "NÃO ESTÃO DE PÉ:"
  for n in "${NOMES_FALTA[@]}"; do echo "  - $n"; done
  echo "Rode de novo: é idempotente, o que já está pronto não é refeito."
  return 1
}

if [[ $CONFERIR_APENAS -eq 1 ]]; then
  confere_tudo
  exit $?
fi

# Numa VPS recém-criada o cloud-init e o unattended-upgrades ainda estão
# instalando coisas, e o apt trava com "Could not get lock". Sem esta espera o
# script morre no primeiro passo — e é exatamente aí que ele parece ter rodado.
if command -v cloud-init >/dev/null 2>&1; then
  echo "esperando o cloud-init terminar (pode levar um par de minutos na primeira vez)..."
  cloud-init status --wait >/dev/null 2>&1 || true
fi
APT=(apt-get -o DPkg::Lock::Timeout=300)

passo "1/11 pacotes"
export DEBIAN_FRONTEND=noninteractive
"${APT[@]}" update -qq
"${APT[@]}" install -y -qq \
  nginx ufw fail2ban unattended-upgrades certbot brotli \
  curl ca-certificates gnupg locales rsync

passo "2/11 fuso e locale em pt-BR"
# Datas e valores aparecem em log e em nome de arquivo de backup. Servidor em
# UTC com app em horário de Brasília faz o backup de segunda de madrugada ter
# a data de domingo — e alguém vai procurar o arquivo errado num dia ruim.
timedatectl set-timezone America/Sao_Paulo
sed -i 's/^# *\(pt_BR.UTF-8\)/\1/' /etc/locale.gen
locale-gen >/dev/null
update-locale LANG=pt_BR.UTF-8

passo "3/11 usuário não-root com sudo"
if ! id -u "$USUARIO" >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" "$USUARIO"
fi
usermod -aG sudo "$USUARIO"
install -d -m 700 -o "$USUARIO" -g "$USUARIO" "/home/$USUARIO/.ssh"
touch "/home/$USUARIO/.ssh/authorized_keys"
# grep -qxF: não duplica a chave se o script rodar de novo.
grep -qxF "$(cat "$CHAVE_PUB")" "/home/$USUARIO/.ssh/authorized_keys" \
  || cat "$CHAVE_PUB" >> "/home/$USUARIO/.ssh/authorized_keys"
chmod 600 "/home/$USUARIO/.ssh/authorized_keys"
chown "$USUARIO:$USUARIO" "/home/$USUARIO/.ssh/authorized_keys"

passo "4/11 SSH: só chave, sem root"
# O NOME DO ARQUIVO IMPORTA. No sshd_config vale a PRIMEIRA ocorrência de cada
# opção, não a última, e o Include de /etc/ssh/sshd_config.d/ é lido em ordem
# alfabética. A imagem da Hostinger traz um 50-cloud-init.conf com
# "PasswordAuthentication yes": um arquivo 99-* seria lido depois e PERDERIA.
# Por isso 01-.
cat > /etc/ssh/sshd_config.d/01-diagnostico.conf <<'CONF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes
X11Forwarding no
MaxAuthTries 3
CONF
sshd -t
systemctl reload ssh 2>/dev/null || systemctl reload sshd

passo "5/11 firewall"
ufw --force reset >/dev/null
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp     comment 'ssh'
ufw allow 80/tcp     comment 'http (redirect + acme)'
ufw allow 443/tcp    comment 'https'
ufw --force enable
ufw status verbose

passo "6/11 fail2ban"
cat > /etc/fail2ban/jail.d/diagnostico.conf <<'CONF'
[sshd]
enabled  = true
mode     = aggressive
maxretry = 5
findtime = 10m
bantime  = 1h
CONF
systemctl enable --now fail2ban
systemctl restart fail2ban

passo "7/11 atualizações automáticas de segurança"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF
# Reinício automático às 4h: o app é um arquivo estático, cair 40 segundos de
# madrugada custa menos que ficar com kernel velho por meses. Se um dia houver
# algo com estado aqui, esta linha tem de ser reavaliada.
cat > /etc/apt/apt.conf.d/51diagnostico-reboot <<'CONF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:00";
CONF
systemctl enable --now unattended-upgrades

passo "8/11 diretórios do app e do ACME"
install -d -m 755 -o "$USUARIO" -g "$USUARIO" "$RAIZ_APP" "$RAIZ_APP/releases"
install -d -m 755 -o www-data -g www-data /var/www/certbot
# O deploy troca um link simbólico e recarrega o nginx. Recarregar é a ÚNICA
# coisa que o usuário de deploy pode fazer como root — sudo geral numa chave
# que vive no GitHub seria dar a máquina ao CI.
cat > /etc/sudoers.d/diagnostico-deploy <<CONF
$USUARIO ALL=(root) NOPASSWD: /bin/systemctl reload nginx, /usr/bin/systemctl reload nginx
CONF
chmod 440 /etc/sudoers.d/diagnostico-deploy
visudo -c -f /etc/sudoers.d/diagnostico-deploy

passo "9/11 nginx"
install -d /etc/nginx/snippets
install -m 644 "$AQUI/nginx/snippets/diagnostico-headers.conf" /etc/nginx/snippets/
# Brotli só se o módulo existir; sem ele o nginx nem inicia com a diretiva.
if "${APT[@]}" install -y -qq libnginx-mod-brotli 2>/dev/null; then
  install -m 644 "$AQUI/nginx/snippets/diagnostico-brotli.conf" /etc/nginx/snippets/
  echo "brotli: módulo instalado"
else
  : > /etc/nginx/snippets/diagnostico-brotli.conf
  echo "brotli: módulo indisponível nesta versão — segue só com gzip"
fi
rm -f /etc/nginx/sites-enabled/default
# Ainda em HTTP puro: o certificado não existe. certificado.sh troca depois.
install -m 644 "$AQUI/nginx/diagnostico-bootstrap.conf" /etc/nginx/sites-available/diagnostico.conf
ln -sfn /etc/nginx/sites-available/diagnostico.conf /etc/nginx/sites-enabled/diagnostico.conf
# Placeholder para o nginx ter o que servir antes do primeiro deploy.
if [[ ! -e "$RAIZ_APP/current" ]]; then
  install -d -o "$USUARIO" -g "$USUARIO" "$RAIZ_APP/releases/000000-placeholder"
  echo "<!doctype html><meta charset=utf-8><title>Diagnóstico</title><p>Aguardando o primeiro deploy." \
    > "$RAIZ_APP/releases/000000-placeholder/index.html"
  ln -sfn "$RAIZ_APP/releases/000000-placeholder" "$RAIZ_APP/current"
  chown -h "$USUARIO:$USUARIO" "$RAIZ_APP/current"
fi
nginx -t
systemctl enable --now nginx
systemctl reload nginx

passo "10/11 cliente PostgreSQL 17 (para o backup)"
# A Supabase deste projeto roda PostgreSQL 17.6; a Ubuntu LTS entrega o cliente
# 16, e pg_dump se RECUSA a falar com servidor mais novo que ele. Sem o
# repositório PGDG, o backup semanal falharia toda semana com "server version
# mismatch" — e falha semanal silenciosa é o mesmo que não ter backup.
if ! (command -v pg_dump >/dev/null && [[ "$(pg_dump --version | grep -oE '[0-9]+' | head -1)" -ge 17 ]]); then
  install -d -m 755 /etc/apt/keyrings
  curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    | gpg --dearmor -o /etc/apt/keyrings/pgdg.gpg
  echo "deb [signed-by=/etc/apt/keyrings/pgdg.gpg] http://apt.postgresql.org/pub/repos/apt $(. /etc/os-release && echo "$VERSION_CODENAME")-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list
  "${APT[@]}" update -qq
  "${APT[@]}" install -y -qq postgresql-client-17
fi
pg_dump --version

passo "11/11 scripts, segredos e cron"
install -d -m 755 /opt/diagnostico
install -m 755 "$AQUI/deploy.sh" "$AQUI/backup-cron.sh" "$AQUI/monitorar.sh" /opt/diagnostico/
install -d -m 700 /etc/diagnostico
# Os segredos ficam FORA do repo e fora do alcance do usuário de deploy: a
# chave que o GitHub Actions usa não pode ler a senha do banco.
if [[ ! -e /etc/diagnostico/backup.env ]]; then
  cat > /etc/diagnostico/backup.env <<'CONF'
# Conexão DIRETA do Postgres da Supabase (não a do PostgREST, não a anon key).
# Painel > Project Settings > Database > Connection string > URI.
# Se esta VPS não tiver IPv6, use a string do POOLER em modo session — o host
# db.<ref>.supabase.co só resolve em IPv6.
DATABASE_URL=
CONF
fi
chmod 600 /etc/diagnostico/backup.env
# O exemplo precisa vir comentado (descomentado, a URL falsa faria o monitor
# reportar para lugar nenhum e achar que reportou). Mas a instrução tem de
# estar na frente de quem edita: colar a URL sobre o exemplo e esquecer o '#'
# deixa o monitor calado, e foi o que aconteceu em 06/09/2026.
[[ -e /etc/diagnostico/monitor.env ]] || cat > /etc/diagnostico/monitor.env <<'CONF'
# Para onde vão os alertas do monitorar.sh. Sem isto, NADA sai desta máquina.
# Cole a URL abaixo E APAGUE O '#' do início da linha:
# MONITOR_WEBHOOK=https://...
CONF
chmod 600 /etc/diagnostico/monitor.env

# Domingo 03:15, antes de qualquer expediente. Segunda de manhã, se algo deu
# errado, ainda há a semana inteira para consertar antes do próximo.
cat > /etc/cron.d/diagnostico-backup <<'CONF'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
15 3 * * 0 root /opt/diagnostico/backup-cron.sh >> /var/log/diagnostico-backup.log 2>&1
CONF
cat > /etc/cron.d/diagnostico-monitor <<'CONF'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 7 * * * root /opt/diagnostico/monitorar.sh >> /var/log/diagnostico-monitor.log 2>&1
CONF
chmod 644 /etc/cron.d/diagnostico-backup /etc/cron.d/diagnostico-monitor
cat > /etc/logrotate.d/diagnostico <<'CONF'
/var/log/diagnostico-*.log {
  weekly
  rotate 12
  compress
  missingok
  notifempty
}
CONF


confere_tudo || true

cat <<FIM

=========================================================================
 Fim do provision.sh para $DOMINIO. O veredito é a linha logo acima:
 só com "PROVISIONAMENTO COMPLETO" a máquina está pronta.

 NÃO FECHE ESTA SESSÃO AINDA. Abra OUTRO terminal e confirme que a chave
 entra:

     ssh $USUARIO@<ip-da-vps>

 Se entrar, esta janela pode fechar. Se não entrar, você ainda está logado
 aqui e consegue desfazer — a partir do momento em que fechar, senha não é
 mais aceita e a única porta é a chave.

 FALTA UM SEGREDO: /etc/diagnostico/backup.env está com DATABASE_URL vazio.
 O backup semanal não roda até alguém colar ali a string de conexão direta do
 Postgres da Supabase.

 Próximo passo: apontar o DNS e rodar  sudo bash certificado.sh
=========================================================================
FIM
