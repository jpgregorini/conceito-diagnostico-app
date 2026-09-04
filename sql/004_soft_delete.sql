-- ============================================================
--  004 — Soft delete, carimbo de atualização e índices
--  Fase 03, tarefas 3.5 e 3.7.
--
--  IDEMPOTENTE: pode rodar duas vezes seguidas sem erro.
--
--  TRANSAÇÃO: este arquivo NÃO abre `begin`/`commit`. Quem aplica é que
--  garante a atomicidade — `supabase db push`, o MCP `apply_migration` e o
--  SQL Editor rodam o lote inteiro numa transação só. Abrir aqui aninharia
--  transação: o `commit` do arquivo fecharia a do runner no meio.
-- ============================================================


-- ------------------------------------------------------------
-- 3.5 — soft delete
--
-- Excluir de verdade apaga histórico contábil e não tem desfazer. Marcar
-- preserva o passado e permite reverter. Também resolve o A5 da fase 05: o
-- sync era upsert-only, então empresa excluída ressuscitava no próximo load.
-- Com `excluido_em`, a exclusão é um dado que sincroniza como qualquer outro.
-- ------------------------------------------------------------
alter table public.empresas    add column if not exists excluido_em timestamptz;
alter table public.lancamentos add column if not exists excluido_em timestamptz;

-- Índices parciais: as consultas do app sempre filtram por não-excluído.
create index if not exists idx_empresas_vivas
  on public.empresas(id) where excluido_em is null;
create index if not exists idx_lanc_vivos
  on public.lancamentos(empresa_id, ano, mes) where excluido_em is null;


-- ------------------------------------------------------------
-- 3.5 — carimbo de atualização confiável
--
-- `atualizado_em` tinha `default now()` mas NENHUMA trigger: o valor era
-- gravado uma vez na inserção e nunca mais mexia. Qualquer UPDATE deixava o
-- carimbo mentindo.
--
-- Isso não é cosmético: o controle de concorrência da fase 05 (A6, hoje
-- last-write-wins) depende deste campo para detectar edição simultânea. Sem a
-- trigger, o optimistic locking nasceria quebrado.
-- ------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- clock_timestamp(), não now(). `now()` devolve o horário de INÍCIO DA
  -- TRANSAÇÃO e fica congelado dentro dela: duas alterações na mesma
  -- transação sairiam com o mesmo carimbo, e o campo mentiria sobre a
  -- segunda. `clock_timestamp()` lê o relógio a cada chamada.
  --
  -- Importa para a fase 05: o controle de concorrência (A6, hoje
  -- last-write-wins) compara este carimbo para detectar edição simultânea.
  -- Um carimbo que não avança é um conflito que passa despercebido.
  new.atualizado_em = clock_timestamp();
  return new;
end;
$$;

drop trigger if exists trg_empresas_updated_at on public.empresas;
create trigger trg_empresas_updated_at
  before update on public.empresas
  for each row execute function public.set_updated_at();

drop trigger if exists trg_lancamentos_updated_at on public.lancamentos;
create trigger trg_lancamentos_updated_at
  before update on public.lancamentos
  for each row execute function public.set_updated_at();


-- ------------------------------------------------------------
-- 3.5 — policies passam a filtrar excluídos
--
-- As policies entregues eram `for all`, um comando só para tudo. Não dava
-- para filtrar excluído no SELECT sem bloquear junto o UPDATE que RESTAURA a
-- linha. Por isso cada tabela passa a ter policies separadas por comando:
--
--   *_select     analista e admin veem só o que não foi excluído
--   *_select_adm admin também vê os excluídos, para poder restaurar
--   *_insert     analista e admin inserem
--   *_update     analista e admin alteram QUALQUER linha, excluída ou não —
--                é isto que permite desfazer uma exclusão
--   *_delete     só admin apaga de verdade
--
-- Policies permissivas se somam (OR), então o admin enxerga tudo.
-- ------------------------------------------------------------
drop policy if exists empresas_all           on public.empresas;
drop policy if exists empresas_select        on public.empresas;
drop policy if exists empresas_select_adm    on public.empresas;
drop policy if exists empresas_insert        on public.empresas;
drop policy if exists empresas_update        on public.empresas;
drop policy if exists empresas_delete        on public.empresas;

create policy empresas_select on public.empresas
  for select using ( public.papel_atual() in ('admin','analista') and excluido_em is null );
create policy empresas_select_adm on public.empresas
  for select using ( public.papel_atual() = 'admin' );
create policy empresas_insert on public.empresas
  for insert with check ( public.papel_atual() in ('admin','analista') );
create policy empresas_update on public.empresas
  for update
  using      ( public.papel_atual() in ('admin','analista') )
  with check ( public.papel_atual() in ('admin','analista') );
create policy empresas_delete on public.empresas
  for delete using ( public.papel_atual() = 'admin' );

drop policy if exists lanc_all           on public.lancamentos;
drop policy if exists lanc_select        on public.lancamentos;
drop policy if exists lanc_select_adm    on public.lancamentos;
drop policy if exists lanc_insert        on public.lancamentos;
drop policy if exists lanc_update        on public.lancamentos;
drop policy if exists lanc_delete        on public.lancamentos;

create policy lanc_select on public.lancamentos
  for select using ( public.papel_atual() in ('admin','analista') and excluido_em is null );
create policy lanc_select_adm on public.lancamentos
  for select using ( public.papel_atual() = 'admin' );
create policy lanc_insert on public.lancamentos
  for insert with check ( public.papel_atual() in ('admin','analista') );
create policy lanc_update on public.lancamentos
  for update
  using      ( public.papel_atual() in ('admin','analista') )
  with check ( public.papel_atual() in ('admin','analista') );
create policy lanc_delete on public.lancamentos
  for delete using ( public.papel_atual() = 'admin' );


-- ------------------------------------------------------------
-- 3.7 — índices que faltam
-- ------------------------------------------------------------

-- Filtro da tela Gestão de Fechamento.
create index if not exists idx_lanc_fechado
  on public.lancamentos(fechado) where excluido_em is null;

-- Busca por CNPJ na tela de empresas e na deduplicação da consulta de CNPJ.
--
-- NÃO É UNIQUE, DE PROPÓSITO. O app permite CNPJ duplicado hoje e a base real
-- do escritório pode já ter duplicatas — matriz e filial compartilham raiz de
-- CNPJ, e o débito 1.5 registra que o app não trata isso. Criar `unique` aqui
-- faria a importação da fase 07 falhar no meio.
--
-- Decidir só depois do dry-run da fase 07, com o contador olhando a lista de
-- duplicatas encontradas.
create index if not exists idx_empresas_cnpj
  on public.empresas(cnpj) where excluido_em is null;

