#!/usr/bin/env bash
# Fase 08 — cópia semanal do banco para FORA da Supabase.
#
#   sudo bash backup-cron.sh            # roda uma vez
#   (o provision instala em /etc/cron.d/diagnostico-backup, domingo 03:15)
#
# POR QUE EXISTE, se o plano Pro já tem PITR: o PITR protege contra erro
# nosso dentro da Supabase. Não protege contra perder a conta, contra o cartão
# recusar, contra o projeto ser pausado. Backup que mora no mesmo lugar que o
# dado é cópia, não backup.
#
# O QUE ELE NÃO SALVA: o schema `auth`. As contas e senhas são da Supabase e
# não saem por pg_dump de usuário comum. Este arquivo restaura os DADOS do
# escritório — empresas, lançamentos, auditoria, fechamento. Se a conta
# Supabase sumir, as pessoas são recriadas à mão; os cinco anos de base, não.
set -euo pipefail

ENV_FILE="${ENV_FILE:-/etc/diagnostico/backup.env}"
DESTINO="${DESTINO:-/var/backups/diagnostico}"
SEMANAS=8
DIAS=$((SEMANAS * 7))

# A senha do banco NÃO vive no repo. Vive num arquivo 600 do root nesta VPS.
# Ver infra/README.md.
[[ -r "$ENV_FILE" ]] || { echo "ERRO: sem $ENV_FILE (DATABASE_URL)" >&2; exit 2; }
# shellcheck disable=SC1090
. "$ENV_FILE"
[[ -n "${DATABASE_URL:-}" ]] || { echo "ERRO: DATABASE_URL vazio em $ENV_FILE" >&2; exit 2; }

mkdir -p "$DESTINO"
chmod 700 "$DESTINO"
ARQ="$DESTINO/diagnostico-$(date +%Y-%m-%d).dump"

# pg_dump recusa servidor mais novo que ele. A Supabase está em PostgreSQL 17
# e a Ubuntu LTS entrega o cliente 16 — daí o repositório PGDG no provision.
# Conferir aqui também: a versão pode voltar atrás num apt mal resolvido, e o
# erro só apareceria no domingo de madrugada.
VER_CLIENTE="$(pg_dump --version | grep -oE '[0-9]+' | head -1)"
if [[ "$VER_CLIENTE" -lt 17 ]]; then
  echo "ERRO: pg_dump é da versão $VER_CLIENTE; o servidor é 17. Instale postgresql-client-17." >&2
  exit 1
fi

echo "[$(date '+%d/%m/%Y %H:%M')] iniciando backup em $ARQ"
# --format=custom para poder restaurar tabela a tabela; já vem comprimido.
# Só o schema public: é o que é nosso e o que pg_dump alcança.
pg_dump "$DATABASE_URL" \
  --format=custom --compress=9 \
  --schema=public --no-owner --no-privileges \
  --file="$ARQ.parcial"

# O modo clássico de descobrir que o backup não presta é na hora de precisar
# dele. Estas duas checagens custam um segundo por semana.
TAM="$(stat -c%s "$ARQ.parcial")"
[[ "$TAM" -gt 4096 ]] || { echo "ERRO: dump com $TAM bytes — não é backup" >&2; rm -f "$ARQ.parcial"; exit 1; }
ITENS="$(pg_restore --list "$ARQ.parcial" | grep -c '^[0-9]' || true)"
[[ "$ITENS" -gt 0 ]] || { echo "ERRO: pg_restore não lê o arquivo" >&2; rm -f "$ARQ.parcial"; exit 1; }

# Só vira backup depois de conferido: nome definitivo por último, para nunca
# existir um .dump pela metade que alguém restaure achando que está inteiro.
mv -f "$ARQ.parcial" "$ARQ"
chmod 600 "$ARQ"

echo "  ok — $TAM bytes, $ITENS objetos"
echo "$(date -Iseconds) ok $ARQ $TAM" > /var/lib/diagnostico-backup.estado

echo "  apagando o que passou de $SEMANAS semanas:"
find "$DESTINO" -name 'diagnostico-*.dump' -mtime "+$DIAS" -print -delete || true
ls -lh "$DESTINO" | tail -n +2 | awk '{printf "    %s  %s\n", $9, $5}'

echo "LEMBRETE: backup que nunca foi restaurado não é backup."
echo "  infra/restaurar-teste.sh <arquivo.dump> restaura num Postgres descartável e confere."
