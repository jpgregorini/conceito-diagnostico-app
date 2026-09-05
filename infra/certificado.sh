#!/usr/bin/env bash
# Fase 08 — emite o certificado e só então troca o nginx para HTTPS.
#
#   sudo bash certificado.sh [email-para-avisos]
#
# Rodar DEPOIS do provision.sh e DEPOIS de o DNS apontar para esta VPS.
# Idempotente: com certificado já emitido, ele apenas reinstala a conf e
# reconfere a renovação.
set -euo pipefail

DOMINIO="${DOMINIO:-conceitodiagnostic.com.br}"
EMAIL="${1:-${CERTBOT_EMAIL:-}}"
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ $EUID -ne 0 ]]; then echo "precisa ser root" >&2; exit 2; fi
if [[ -z "$EMAIL" ]]; then
  echo "uso: sudo bash certificado.sh <email-para-avisos-de-expiracao>" >&2
  exit 2
fi

echo "=== 1/5 o DNS aponta para cá?"
# A Let's Encrypt tem limite de 5 falhas por hora por domínio. Conferir antes
# custa um segundo; queimar o limite custa uma hora parado no meio da janela.
IP_LOCAL="$(curl -fsS --max-time 10 https://api.ipify.org || true)"
IP_DNS="$(getent hosts "$DOMINIO" | awk '{print $1}' | head -1 || true)"
echo "    IP desta VPS: ${IP_LOCAL:-desconhecido}"
echo "    $DOMINIO   -> ${IP_DNS:-nada}"
if [[ -z "$IP_DNS" ]]; then
  echo "ERRO: $DOMINIO não resolve. Aponte o A record e espere a propagação." >&2
  exit 1
fi
if [[ -n "$IP_LOCAL" && "$IP_DNS" != "$IP_LOCAL" ]]; then
  echo "ERRO: o domínio resolve para outro IP. O desafio do ACME vai bater na" >&2
  echo "      máquina errada. Corrija o DNS antes de continuar." >&2
  exit 1
fi

DOMS=(-d "$DOMINIO")
if getent hosts "www.$DOMINIO" >/dev/null 2>&1; then
  DOMS+=(-d "www.$DOMINIO")
  echo "    www.$DOMINIO também resolve — entra no certificado"
else
  echo "    www.$DOMINIO não resolve — fica de fora (o nginx atende os dois nomes,"
  echo "    mas certificado só cobre o que existe no DNS)"
fi

echo "=== 2/5 emissão"
# --webroot, não --nginx: o plugin do nginx reescreve a conf sozinho, e a conf
# deste projeto está versionada. Renovação que edita arquivo versionado é
# divergência silenciosa entre o repo e a máquina.
certbot certonly --webroot -w /var/www/certbot \
  "${DOMS[@]}" \
  --email "$EMAIL" --agree-tos --no-eff-email \
  --keep-until-expiring --non-interactive

echo "=== 3/5 nginx passa a HTTPS"
install -m 644 "$AQUI/nginx/diagnostico.conf" /etc/nginx/sites-available/diagnostico.conf
nginx -t
systemctl reload nginx

echo "=== 4/5 confere de fora"
sleep 1
COD="$(curl -o /dev/null -sw '%{http_code}' "https://$DOMINIO/health" --max-time 15 || echo 000)"
echo "    https://$DOMINIO/health -> $COD"
if [[ "$COD" != "200" ]]; then
  echo "ERRO: o HTTPS não respondeu. Voltando para a conf de HTTP puro." >&2
  # Voltar é obrigatório: a conf de HTTPS manda HSTS de dois anos. Se ela ficar
  # de pé quebrada, todo navegador que abrir o site guarda a trava e não aceita
  # mais HTTP nem clique de "prosseguir assim mesmo".
  install -m 644 "$AQUI/nginx/diagnostico-bootstrap.conf" /etc/nginx/sites-available/diagnostico.conf
  nginx -t && systemctl reload nginx
  exit 1
fi

echo "=== 5/5 a renovação funciona?"
# Renovação não testada é renovação que falha em 90 dias, num sábado.
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/letsencrypt/renewal-hooks/deploy/nginx-reload.sh <<'HOOK'
#!/bin/sh
systemctl reload nginx
HOOK
chmod +x /etc/letsencrypt/renewal-hooks/deploy/nginx-reload.sh
certbot renew --dry-run
systemctl list-timers 'snap.certbot*' 'certbot*' --all --no-pager | head -5

echo
echo "OK. https://$DOMINIO no ar, renovação ensaiada."
echo "A partir de agora o HSTS de 2 anos está gravado nos navegadores que abrirem o site."
