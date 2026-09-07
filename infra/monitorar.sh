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
# Dois protocolos, porque os serviços são de duas naturezas:
#   - healthchecks.io (hc-ping.com) é dead-man's-switch: ele NUNCA acessa o
#     site. Espera receber um ping por período; POST na URL base = "deu certo",
#     POST em <URL>/fail = "deu errado", silêncio = "o monitor morreu". Por
#     isso aqui ele é pingado nos dois casos — mandar só na falha diria a ele
#     "está tudo bem" justamente quando não está.
#   - Slack/Discord são canais de aviso: só recebem quando há problema, senão
#     viram ruído diário que ninguém mais lê.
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

# O healthchecks.io precisa saber também que deu certo — é o silêncio que
# ele interpreta como falha. Os canais de conversa, não: só falam quando há
# o que dizer.
eh_deadman() { [[ "${MONITOR_WEBHOOK:-}" == *hc-ping.com/* ]]; }

# Um monitor que não avisa ninguém e não diz que não avisa é pior que nenhum:
# ele passa a sensação de vigilância. Em 06/09/2026 a URL ficou comentada no
# monitor.env e o script rodou bonito, calado, sem canal nenhum.
if [[ -z "${MONITOR_WEBHOOK:-}" ]]; then
  echo "  AVISO   sem MONITOR_WEBHOOK: nada sai desta máquina."
  echo "          confira $ENV_FILE — a linha do exemplo vem comentada com '#'."
fi

if [[ ${#problemas[@]} -eq 0 ]]; then
  echo "tudo certo."
  if eh_deadman; then
    curl -fsS -m 20 "$MONITOR_WEBHOOK" >/dev/null && echo "(ping de sucesso enviado)" \
      || echo "(FALHOU o ping de sucesso — o healthchecks vai alertar por silêncio)"
  fi
  exit 0
fi

TEXTO="Diagnóstico Conceito — ${#problemas[@]} alerta(s): $(printf '%s; ' "${problemas[@]}")"
if eh_deadman; then
  # O corpo vira a "última saída" mostrada no painel do healthchecks.
  if curl -fsS -m 20 --data-raw "$TEXTO" "${MONITOR_WEBHOOK%/}/fail" >/dev/null; then
    echo "(falha reportada ao healthchecks)"
  else
    echo "(FALHOU reportar a falha — o canal de aviso também precisa ser vigiado)"
  fi
elif [[ -n "${MONITOR_WEBHOOK:-}" ]]; then
  # "text" e "content" no mesmo corpo de propósito: o Slack lê text e o
  # Discord lê content. Assim o escritório escolhe o canal sem mexer aqui.
  CORPO="$(TEXTO="$TEXTO" python3 -c 'import json,os; t=os.environ["TEXTO"]; print(json.dumps({"text":t,"content":t}))')"
  if curl -fsS -m 20 -X POST -H 'content-type: application/json' --data "$CORPO" "$MONITOR_WEBHOOK" >/dev/null; then
    echo "(alerta enviado)"
  else
    echo "(FALHOU enviar o alerta — o canal de aviso também precisa ser vigiado)"
  fi
fi
echo "$TEXTO" >&2
exit 1
