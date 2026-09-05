#!/usr/bin/env bash
# Fase 08 — restaura um backup num Postgres descartável e CONFERE.
#
#   bash infra/restaurar-teste.sh <arquivo.dump>
#   KEEP=1 bash infra/restaurar-teste.sh <arquivo.dump>   # não derruba o banco
#
# Roda na máquina de quem administra, não na VPS: usa Docker, e a VPS não tem
# nem precisa ter Docker. É o critério 11 da fase 08 — "uma restauração
# testada". Gerar backup é fácil; o que quase ninguém faz é abrir o arquivo.
#
# O que ele prova: que o .dump abre, que as seis tabelas voltam, e quantas
# linhas cada uma tem. O que ele NÃO prova: que o número está certo. Isso quem
# diz é o contador olhando o total de empresas.
set -euo pipefail

DUMP="${1:-}"
NOME=dc-restauracao-teste
DB=restauracao_teste
DOCKER="${DOCKER:-docker}"
command -v "$DOCKER" >/dev/null || DOCKER=/Applications/Docker.app/Contents/Resources/bin/docker

[[ -n "$DUMP" && -f "$DUMP" ]] || { echo "uso: restaurar-teste.sh <arquivo.dump>" >&2; exit 2; }

limpa() { [[ "${KEEP:-0}" == "1" ]] || "$DOCKER" rm -f "$NOME" >/dev/null 2>&1 || true; }
trap limpa EXIT

echo "=== 1/4 Postgres 17 descartável"
"$DOCKER" rm -f "$NOME" >/dev/null 2>&1 || true
"$DOCKER" run -d --name "$NOME" -e POSTGRES_PASSWORD=restaura -e POSTGRES_DB="$DB" postgres:17 >/dev/null
until "$DOCKER" exec "$NOME" pg_isready -U postgres -d "$DB" >/dev/null 2>&1; do sleep 1; done

echo "=== 2/4 papéis e schemas que a Supabase tem e um Postgres cru não"
# O dump referencia `authenticated`, `anon`, `service_role` e o schema `auth`.
# Sem eles o pg_restore acusa erro em cada policy — e alguém conclui que o
# backup está corrompido quando o que falta é o ambiente.
"$DOCKER" exec -i "$NOME" psql -U postgres -d "$DB" -q <<'PSQL'
do $$ begin
  create role anon nologin;            exception when duplicate_object then null; end $$;
do $$ begin
  create role authenticated nologin;   exception when duplicate_object then null; end $$;
do $$ begin
  create role service_role nologin;    exception when duplicate_object then null; end $$;
create schema if not exists auth;
-- profiles tem chave estrangeira para auth.users. Sem esta tabela o vínculo
-- não é recriado e o pg_restore acusa "relation auth.users does not exist" —
-- o dado volta, mas a restauração deixa de provar que o vínculo volta junto.
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select null::text $$;
PSQL

echo "=== 3/4 restaurando em três passos"
"$DOCKER" cp "$DUMP" "$NOME:/tmp/backup.dump"
ERROS="$(mktemp)"
# POR QUE TRÊS PASSOS, e não um pg_restore direto:
#
# `profiles.id` referencia `auth.users(id)`, e o schema `auth` NÃO vem no dump
# — pg_dump de usuário comum não alcança as contas da Supabase. Restaurando de
# uma vez, a chave estrangeira é criada no fim, não encontra as contas, e as
# PESSOAS voltam zeradas. As empresas voltam com responsavel_id apontando para
# ninguém, e isso só aparece quando alguém abre o sistema.
#
# Ordem: estrutura -> dados -> recriar as contas a partir dos próprios dados ->
# chaves estrangeiras. O passo do meio é literalmente o procedimento de
# desastre: as contas se recriam com o MESMO uuid, e o dump diz quais são.
#
# O 2> vale para o `docker exec` aqui no host, não para dentro do contêiner.
pass() {
  "$DOCKER" exec "$NOME" pg_restore -U postgres -d "$DB" --no-owner --no-privileges \
    --section="$1" /tmp/backup.dump 2>>"$ERROS" || true
}
pass pre-data
pass data
"$DOCKER" exec -i "$NOME" psql -U postgres -d "$DB" -q <<'PSQL'
insert into auth.users (id, email)
select p.id, p.email from public.profiles p
on conflict (id) do nothing;
PSQL
pass post-data
# "schema public already exists" é ruído garantido: o banco novo já vem com o
# schema. Sai da conta para não treinar ninguém a ignorar a linha inteira.
RUIDO='schema "public" already exists'
N="$(grep '^pg_restore: error' "$ERROS" | grep -vc "$RUIDO" || true)"
echo "    erros do pg_restore (fora o ruído esperado): $N"
grep '^pg_restore: error' "$ERROS" | grep -v "$RUIDO" | head -5 | sed 's/^/    /' || true
rm -f "$ERROS"

echo "=== 4/4 o que voltou"
"$DOCKER" exec -i "$NOME" psql -U postgres -d "$DB" -v ON_ERROR_STOP=1 <<'PSQL'
\pset border 2
select
  (select count(*) from public.empresas)        as empresas,
  (select count(*) from public.lancamentos)     as lancamentos,
  (select count(*) from public.profiles)        as pessoas,
  (select count(*) from public.config_tributos) as tributos,
  (select count(*) from public.fechamento_log)  as fechamentos,
  (select count(*) from public.import_log)      as importacoes;

-- Uma tabela que existe e está vazia parece um backup bom até alguém abrir o
-- sistema. Somar a receita prova que veio DADO, não só estrutura.
select coalesce(sum((dados->>'receitas')::numeric), 0) as receita_simples,
       coalesce(sum((dados->>'receita')::numeric), 0)  as receita_demais
from public.lancamentos;
PSQL

echo
echo "Restauração concluída. Anote os números em test/verificacao-fase-08.md"
echo "e confira o total de empresas com quem usa o sistema."
[[ "${KEEP:-0}" == "1" ]] && echo "(KEEP=1: o container $NOME segue de pé)"
exit 0
