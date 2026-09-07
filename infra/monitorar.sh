#!/usr/bin/env bash
# Fase 08 — as quatro perguntas que ninguém lembra de fazer sozinho.
#
#   bash monitorar.sh            # imprime e sai 1 se algo estiver ruim
#   (o provision instala em /etc/cron.d/diagnostico-monitor, todo dia 07:00)
#
# Não substitui o monitor externo de uptime: uma VPS caída não roda o cron que
# avisaria que ela caiu. O de fora vigia se a máquina está viva; este vigia o
# que só se vê de dentro — disco, validade do certificado e idade do backup.
#
# Alerta: se MONITOR_WEBHOOK estiver definido em /etc/diagnostico/monitor.env,
# manda o texto para lá (healthchecks.io, Discord, Slack, o que o escritório
# usar).
#
# SEM webhook o alerta não sai da máquina: o cron redireciona a saída para
# /var/log/diagnostico-monitor.log e para por aí. Um alerta que espera alguém
# entrar na VPS e ler um log chega sempre depois do dano — o certificado já
# venceu, o backup já falta há semanas. Ver infra/README.md.
set -uo pipefail

DOMINIO="${DOMINIO:-appconceito.com.br}"
ENV_FILE="${ENV_FILE:-/etc/diagnostico/monitor.env}"
# shellcheck disable=SC1090
[[ -r "$ENV_FILE" ]] && . "$ENV_FILE"

DISCO_MAX=80
CERT_MIN_DIAS=20
BACKUP_MAX_DIAS=8

problemas=()
ok()     { printf '  ok      %s\n' "$1"; }
alerta() { printf '  ALERTA  %s\n' "$1"; problemas+=("$1"); }

echo "Diagnóstico Conceito — $(date '+%d/%m/%Y %H:%M')"

# 1. o site responde
COD="$(curl -o /dev/null -sw '%{http_code}' "https://$DOMINIO/health" --max-time 20 || true)"
[[ "$COD" == "200" ]] && ok "site responde (200)" || alerta "site respondeu '$COD' em https://$DOMINIO/health"

# 2. certificado
FIM="$(echo | openssl s_client -servername "$DOMINIO" -connect "$DOMINIO:443" 2>/dev/null \
        | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)"
if [[ -n "$FIM" ]]; then
  DIAS=$(( ( $(date -d "$FIM" +%s) - $(date +%s) ) / 86400 ))
  # A renovação é automática e roda com 30 dias de folga. Alertar em 20 quer
  # dizer: a automação já teve dez dias para agir e não agiu.
  [[ "$DIAS" -ge "$CERT_MIN_DIAS" ]] && ok "certificado vence em $DIAS dias" \
    || alerta "certificado vence em $DIAS dias — a renovação automática não está funcionando"
else
  alerta "não consegui ler o certificado de $DOMINIO"
fi

# 3. disco
USO="$(df --output=pcent / | tail -1 | tr -dc '0-9')"
[[ "$USO" -lt "$DISCO_MAX" ]] && ok "disco em ${USO}%" || alerta "disco em ${USO}% (limite $DISCO_MAX%)"

# 4. backup
EST=/var/lib/diagnostico-backup.estado
if [[ -f "$EST" ]]; then
  IDADE=$(( ( $(date +%s) - $(stat -c%Y "$EST") ) / 86400 ))
  [[ "$IDADE" -le "$BACKUP_MAX_DIAS" ]] && ok "último backup há $IDADE dia(s)" \
    || alerta "último backup há $IDADE dias — o cron semanal parou"
else
  alerta "nunca houve backup ($EST não existe)"
fi

if [[ ${#problemas[@]} -eq 0 ]]; then
  echo "tudo certo."
  exit 0
fi

TEXTO="Diagnóstico Conceito — ${#problemas[@]} alerta(s): $(printf '%s; ' "${problemas[@]}")"
if [[ -n "${MONITOR_WEBHOOK:-}" ]]; then
  # "text" e "content" no mesmo corpo de propósito: o Slack lê text, o Discord
  # lê content, e o healthchecks.io ignora os dois e usa só o corpo. Assim o
  # escritório escolhe o canal sem precisar mexer neste script.
  CORPO="$(TEXTO="$TEXTO" python3 -c 'import json,os; t=os.environ["TEXTO"]; print(json.dumps({"text":t,"content":t}))')"
  if curl -fsS -m 20 -X POST -H 'content-type: application/json' --data "$CORPO" "$MONITOR_WEBHOOK" >/dev/null; then
    echo "(alerta enviado)"
  else
    echo "(FALHOU enviar o alerta — o canal de aviso também precisa ser vigiado)"
  fi
fi
echo "$TEXTO" >&2
exit 1
