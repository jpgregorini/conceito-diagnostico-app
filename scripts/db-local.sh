#!/usr/bin/env bash
# Postgres local para testar as migrations sem depender de projeto Supabase.
# Uso: scripts/db-local.sh up | reset | psql | sql <arquivo> | down
set -euo pipefail

DOCKER="${DOCKER:-/Applications/Docker.app/Contents/Resources/bin/docker}"
NOME=dc-pg-fase03
DB=diagnostico_dev
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

psql_() { "$DOCKER" exec -i "$NOME" psql -U postgres -d "$DB" -v ON_ERROR_STOP=1 "$@"; }

case "${1:-}" in
  up)
    "$DOCKER" rm -f "$NOME" >/dev/null 2>&1 || true
    "$DOCKER" run -d --name "$NOME" -e POSTGRES_PASSWORD=fase03 -e POSTGRES_DB="$DB" \
      -p 55433:5432 postgres:17 >/dev/null
    until "$DOCKER" exec "$NOME" pg_isready -U postgres -d "$DB" >/dev/null 2>&1; do sleep 1; done
    echo "postgres local de pé em localhost:55433 (db $DB)"
    ;;
  reset)
    # Banco limpo é o que torna honesto o teste de idempotência.
    "$DOCKER" exec "$NOME" psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
      -c "drop database if exists $DB with (force)" -c "create database $DB" >/dev/null
    echo "banco $DB recriado do zero"
    ;;
  sql)
    psql_ -f - < "$RAIZ/$2"
    ;;
  psql)
    shift; psql_ "$@"
    ;;
  down)
    "$DOCKER" rm -f "$NOME" >/dev/null 2>&1 || true
    echo "container removido"
    ;;
  *)
    echo "uso: scripts/db-local.sh up | reset | sql <arquivo> | psql [args] | down" >&2
    exit 1
    ;;
esac
