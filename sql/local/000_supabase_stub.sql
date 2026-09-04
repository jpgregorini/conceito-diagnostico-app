-- ============================================================
--  STUB DA SUPABASE PARA POSTGRES LOCAL
--
--  ⚠ NUNCA RODAR NUM PROJETO SUPABASE. Só existe para reproduzir, num
--  Postgres cru, as peças que a Supabase já fornece pronta — de modo que
--  002/003/004 sejam testados sem depender de um projeto na nuvem.
--
--  Reproduz:
--    · papéis anon / authenticated / service_role
--    · schema auth com auth.users e auth.uid()
--    · os GRANTs padrão da Supabase no schema public — é o que dá sentido
--      ao `revoke update ... from authenticated, anon` da migration 002
--
--  Onde a fidelidade acaba: `auth.users` aqui tem só as colunas que o app e
--  a verificação usam, e não há GoTrue nem JWT de verdade. A lógica testada
--  (policies, triggers, privilégio de coluna, funções security definer) é
--  Postgres puro e se comporta igual; o que NÃO fica coberto é o
--  comportamento do próprio serviço de Auth — signup público, confirmação
--  de e-mail, reset de senha. Isso é dashboard e fica para as fases 04 e 09.
-- ============================================================

create extension if not exists "pgcrypto";

-- ---------- papéis ----------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end $$;

grant anon, authenticated, service_role to current_user;

-- ---------- schema auth ----------
create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  instance_id        uuid,
  id                 uuid primary key,
  aud                text,
  role               text,
  email              text unique,
  encrypted_password text,
  email_confirmed_at timestamptz,
  created_at         timestamptz default now(),
  updated_at         timestamptz default now(),
  raw_app_meta_data  jsonb,
  raw_user_meta_data jsonb
);

-- Cópia fiel da auth.uid() da Supabase: lê o `sub` das claims do JWT, que o
-- PostgREST publica como GUC de sessão. É por isso que a verificação
-- consegue simular usuário com `set_config('request.jwt.claims', ...)`.
create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

create or replace function auth.role()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;

grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;

-- ---------- GRANTs padrão da Supabase no schema public ----------
-- Sem isto, `authenticated` não teria privilégio nenhum e o teste de
-- privilégio de coluna da 002 passaria por acidente, não por acerto.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables    in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant all on all functions in schema public to anon, authenticated, service_role;

alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
