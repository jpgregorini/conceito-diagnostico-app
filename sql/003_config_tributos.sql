-- ============================================================
--  003 — Tabela de tributos
--  Fase 03, tarefa 3.4 (achado A1).
--
--  IDEMPOTENTE: pode rodar duas vezes seguidas sem erro.
--
--  TRANSAÇÃO: este arquivo NÃO abre `begin`/`commit`. Quem aplica é que
--  garante a atomicidade — `supabase db push`, o MCP `apply_migration` e o
--  SQL Editor rodam o lote inteiro numa transação só. Abrir aqui aninharia
--  transação: o `commit` do arquivo fecharia a do runner no meio.
-- ============================================================


-- ------------------------------------------------------------
-- A1 — a tabela de alíquotas sai do navegador
--
-- `db.config.impostos` NÃO é preferência de usuário: é ENTRADA DE CÁLCULO.
-- `impostosCalc()` rateia a carga tributária informada entre os impostos
-- proporcionalmente às alíquotas. Hoje essa tabela vive só no localStorage.
--
-- Com 10-15 pessoas, cada navegador teria a sua: a MESMA empresa, na MESMA
-- competência, geraria DREs diferentes em máquinas diferentes — sem nada na
-- tela indicando o porquê.
--
-- A vigência permite corrigir uma alíquota sem reescrever o passado, e
-- complementa o snapshot de fechamento da fase 06.
-- ------------------------------------------------------------
create table if not exists public.config_tributos (
  id               uuid primary key default gen_random_uuid(),
  nome             text not null,
  aliquota         numeric not null check (aliquota >= 0 and aliquota <= 1),
  vigencia_inicio  date not null default current_date,
  vigencia_fim     date,
  criado_em        timestamptz not null default now(),
  criado_por       uuid references public.profiles(id) on delete set null,
  constraint config_tributos_vigencia_coerente
    check (vigencia_fim is null or vigencia_fim >= vigencia_inicio)
);

comment on table public.config_tributos is
  'Alíquotas nominais por vigência. É entrada de cálculo do DRE (impostosCalc), '
  'não preferência de usuário — por isso é global e não fica no navegador.';
comment on column public.config_tributos.aliquota is
  'Fração, não percentual: 0.0165 = 1,65%. Mesma unidade usada por impostosCalc().';

-- Uma alíquota por tributo por data de início — é o que torna o seed idempotente.
create unique index if not exists uq_config_tributos_nome_vigencia
  on public.config_tributos(nome, vigencia_inicio);

create index if not exists idx_config_tributos_vigentes
  on public.config_tributos(nome) where vigencia_fim is null;

-- ------------------------------------------------------------
-- Seed com os mesmos valores que o app usa hoje em migrarDB().
-- `on conflict do nothing` faz a segunda execução ser inócua e, mais
-- importante, impede que rodar a migration de novo sobrescreva uma alíquota
-- que o escritório tenha corrigido no banco.
-- ------------------------------------------------------------
insert into public.config_tributos (nome, aliquota, vigencia_inicio)
values
  ('PIS',    0.0165, date '2000-01-01'),
  ('COFINS', 0.076,  date '2000-01-01'),
  ('IRPJ',   0.15,   date '2000-01-01'),
  ('CSLL',   0.09,   date '2000-01-01'),
  ('IPI',    0,      date '2000-01-01'),
  ('ICMS',   0.18,   date '2000-01-01')
on conflict (nome, vigencia_inicio) do nothing;

-- ------------------------------------------------------------
-- RLS: todo usuário ativo lê; só admin escreve.
--
-- Escrita restrita a admin porque alterar uma alíquota muda o DRE de TODAS as
-- empresas de uma vez. Não é operação de rotina de analista.
-- ------------------------------------------------------------
alter table public.config_tributos enable row level security;

drop policy if exists config_tributos_read  on public.config_tributos;
drop policy if exists config_tributos_write on public.config_tributos;

create policy config_tributos_read on public.config_tributos
  for select using ( public.papel_atual() in ('admin','analista') );

create policy config_tributos_write on public.config_tributos
  for all
  using      ( public.papel_atual() = 'admin' )
  with check ( public.papel_atual() = 'admin' );

-- ------------------------------------------------------------
-- Alíquotas em vigor numa data. É o que a camada de dados da fase 05 chama,
-- e o que a fase 06 congela no snapshot de fechamento.
-- ------------------------------------------------------------
create or replace function public.tributos_vigentes(em date default current_date)
returns setof public.config_tributos
language sql
stable
set search_path = public
as $$
  select *
    from public.config_tributos
   where vigencia_inicio <= em
     and (vigencia_fim is null or vigencia_fim >= em)
   order by nome
$$;

grant execute on function public.tributos_vigentes(date) to authenticated;

