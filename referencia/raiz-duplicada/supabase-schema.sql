-- ============================================================
--  DIAGNÓSTICO CONCEITO — Esquema Supabase (login + autorização)
--  Papéis: admin | analista   (Analista = acesso liberado a tudo)
--  Rode este script no Supabase → SQL Editor (uma vez).
-- ============================================================

create extension if not exists "pgcrypto";

-- ------------------------------------------------------------
-- 1) PROFILES — liga cada usuário do Auth a um PAPEL
-- ------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  nome        text,
  email       text,
  papel       text not null default 'analista' check (papel in ('admin','analista')),
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now()
);

-- Função auxiliar: papel do usuário logado (usada nas policies)
create or replace function public.papel_atual()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select papel from public.profiles where id = auth.uid()
$$;

-- ------------------------------------------------------------
-- 2) EMPRESAS
-- ------------------------------------------------------------
create table if not exists public.empresas (
  id                uuid primary key default gen_random_uuid(),
  codigo            text,                       -- código do sistema contábil
  razao_social      text not null,
  cnpj              text,
  regime_fiscal     text default 'Simples Nacional',
  responsavel_id    uuid references public.profiles(id) on delete set null,
  responsavel_nome  text,
  ativo             boolean not null default true,
  meta_compras_pct  numeric not null default 0.5,
  cadastro          jsonb not null default '{}'::jsonb,  -- ie, im, cnae, ramo, endereco, socios, etc.
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now()
);
create index if not exists idx_empresas_responsavel on public.empresas(responsavel_id);
create index if not exists idx_empresas_codigo on public.empresas(codigo);

-- ------------------------------------------------------------
-- 3) LANÇAMENTOS mensais (1 por empresa + competência)
-- ------------------------------------------------------------
create table if not exists public.lancamentos (
  id            uuid primary key default gen_random_uuid(),
  empresa_id    uuid not null references public.empresas(id) on delete cascade,
  ano           int not null,
  mes           int not null check (mes between 0 and 11),   -- 0=Janeiro ... 11=Dezembro
  dados         jsonb not null default '{}'::jsonb,          -- receitas, compras, fopag, fgts, simples, rbt12...
  fechado       boolean not null default false,
  fechado_em    timestamptz,
  fechado_por   text,
  atualizado_em timestamptz not null default now(),
  unique (empresa_id, ano, mes)
);
create index if not exists idx_lanc_empresa on public.lancamentos(empresa_id);
create index if not exists idx_lanc_periodo on public.lancamentos(ano, mes);

-- ------------------------------------------------------------
-- 4) LOG de fechamento (auditoria)
-- ------------------------------------------------------------
create table if not exists public.fechamento_log (
  id             bigint generated always as identity primary key,
  lancamento_id  uuid references public.lancamentos(id) on delete cascade,
  acao           text not null check (acao in ('fechado','reaberto')),
  em             timestamptz not null default now(),
  por            text,
  por_id         uuid references public.profiles(id) on delete set null
);

-- ============================================================
--  ROW LEVEL SECURITY
--  Admin e Analista têm acesso total aos dados.
--  (Regras de restrição mais finas podem ser adicionadas depois.)
-- ============================================================
alter table public.profiles       enable row level security;
alter table public.empresas       enable row level security;
alter table public.lancamentos    enable row level security;
alter table public.fechamento_log enable row level security;

-- PROFILES: cada um lê o próprio; admin gerencia todos.
create policy profiles_self_read on public.profiles
  for select using ( id = auth.uid() or public.papel_atual() = 'admin' );
create policy profiles_admin_all on public.profiles
  for all using ( public.papel_atual() = 'admin' )
  with check ( public.papel_atual() = 'admin' );
create policy profiles_self_update on public.profiles
  for update using ( id = auth.uid() );

-- EMPRESAS: admin e analista — acesso total.
create policy empresas_all on public.empresas
  for all using ( public.papel_atual() in ('admin','analista') )
  with check ( public.papel_atual() in ('admin','analista') );

-- LANÇAMENTOS: admin e analista — acesso total.
create policy lanc_all on public.lancamentos
  for all using ( public.papel_atual() in ('admin','analista') )
  with check ( public.papel_atual() in ('admin','analista') );

-- FECHAMENTO_LOG: admin e analista.
create policy log_all on public.fechamento_log
  for all using ( public.papel_atual() in ('admin','analista') )
  with check ( public.papel_atual() in ('admin','analista') );

-- ============================================================
--  TRIGGER: cria profile automaticamente no cadastro do Auth
--  (papel padrão = analista).
-- ============================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, nome, email, papel)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nome', split_part(new.email,'@',1)),
    new.email,
    coalesce(new.raw_user_meta_data->>'papel', 'analista')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
--  DEPOIS DE RODAR:
--  1) Crie o 1º usuário em Authentication → Users → Add user.
--     (o trigger cria o profile como 'analista')
--  2) Promova-o a admin:
--       update public.profiles set papel = 'admin'
--       where email = 'SEU-EMAIL@dominio.com';
--  3) No app, preencha SUPABASE_CONFIG (url + anon key) e recarregue.
-- ============================================================
