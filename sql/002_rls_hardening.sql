-- ============================================================
--  002 — Endurecimento de RLS
--  Fase 03, tarefas 3.1 (C1), 3.2 (C2) e 3.3.
--
--  IDEMPOTENTE: pode rodar duas vezes seguidas sem erro. O script entregue
--  pelo cliente não era — `create policy` não aceita `if not exists`, então a
--  segunda execução abortava no meio e deixava o banco em estado parcial.
--
--  TRANSAÇÃO: este arquivo NÃO abre `begin`/`commit`. Quem aplica é que
--  garante a atomicidade — `supabase db push`, o MCP `apply_migration` e o
--  SQL Editor rodam o lote inteiro numa transação só. Abrir aqui aninharia
--  transação: o `commit` do arquivo fecharia a do runner no meio.
-- ============================================================


-- ------------------------------------------------------------
-- 3.3 — `ativo` passa a valer alguma coisa
--
-- `profiles.ativo` existia mas era decorativo: `papel_atual()` não o
-- consultava e nenhuma policy o verificava. Desativar um usuário não
-- revogava acesso nenhum — ele continuava lendo e escrevendo tudo.
--
-- Como todas as policies de dados perguntam `papel_atual() in
-- ('admin','analista')`, devolver NULL para usuário desativado barra o
-- acesso em todas de uma vez.
-- ------------------------------------------------------------
create or replace function public.papel_atual()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select papel from public.profiles where id = auth.uid() and ativo = true
$$;

comment on function public.papel_atual() is
  'Papel do usuário autenticado, ou NULL se não existir ou estiver inativo. '
  'O filtro por `ativo` é o que faz a desativação revogar acesso de verdade.';


-- ------------------------------------------------------------
-- 3.1 (C1) — fechar a escalada de privilégio
--
-- Antes:
--   create policy profiles_self_update on public.profiles
--     for update using ( id = auth.uid() );
--
-- Sem WITH CHECK, o Postgres reaproveita a expressão do USING como
-- verificação da linha nova. O usuário não consegue trocar o próprio `id`,
-- mas a linha alterada continua satisfazendo `id = auth.uid()` — então
-- consegue trocar o próprio `papel`. Qualquer analista autenticado rodava
--   update profiles set papel='admin' where id = auth.uid()
-- e virava administrador.
--
-- DECISÃO: as duas defesas do plano, em camadas.
--
--   Camada 1 — privilégio de coluna. O Postgres verifica GRANT antes de
--   qualquer policy, então é a barreira mais externa e não depende de RLS
--   estar certo. `authenticated` só pode escrever em `nome`.
--
--   Camada 2 — trigger. Se alguém no futuro reconceder UPDATE na tabela
--   inteira (um `grant all` distraído), a trigger continua barrando.
--
-- Uma camada só bastaria hoje. Duas porque é escalada de privilégio: o custo
-- de errar é um analista virando admin em silêncio.
-- ------------------------------------------------------------

-- Camada 1: privilégio de coluna.
-- `service_role` fica de fora do revoke de propósito — é ele que roda
-- migration, seed e o bootstrap do primeiro admin pelo SQL Editor.
revoke update on public.profiles from authenticated, anon;
grant  update (nome) on public.profiles to authenticated;

-- Camada 2: trigger.
create or replace function public.profiles_bloqueia_autopromocao()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Sem JWT não há usuário final: é migration, seed ou service_role. Deixa passar.
  if auth.uid() is null then
    return new;
  end if;

  if (new.papel is distinct from old.papel) or (new.ativo is distinct from old.ativo) then
    if public.papel_atual() is distinct from 'admin' then
      raise exception
        'Alteração de papel/ativo não permitida (perfil %). Somente administrador, via admin_definir_papel() ou admin_definir_ativo().',
        old.id
        using errcode = '42501';   -- insufficient_privilege
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_profiles_bloqueia_autopromocao on public.profiles;
create trigger trg_profiles_bloqueia_autopromocao
  before update on public.profiles
  for each row execute function public.profiles_bloqueia_autopromocao();

-- Policy reescrita com WITH CHECK explícito.
-- O WITH CHECK não substitui as camadas acima: RLS enxerga a linha, não a
-- coluna, e por isso sozinho ele nunca conseguiria impedir a troca de `papel`.
drop policy if exists profiles_self_update on public.profiles;
create policy profiles_self_update on public.profiles
  for update
  using      ( id = auth.uid() )
  with check ( id = auth.uid() );


-- ------------------------------------------------------------
-- 3.1 — o caminho legítimo do admin
--
-- Com o UPDATE de coluna revogado, nem o admin altera `papel` direto. Ele
-- passa por estas funções, que verificam o papel do chamador e deixam rastro.
-- ------------------------------------------------------------
create or replace function public.admin_definir_papel(alvo uuid, novo_papel text)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  linha public.profiles;
begin
  if public.papel_atual() is distinct from 'admin' then
    raise exception 'Somente administrador pode alterar papel.' using errcode = '42501';
  end if;
  if novo_papel not in ('admin','analista') then
    raise exception 'Papel inválido: %. Use admin ou analista.', novo_papel using errcode = '22023';
  end if;
  -- Um admin não se rebaixa sozinho: seria fácil o escritório ficar sem nenhum.
  if alvo = auth.uid() and novo_papel <> 'admin' then
    raise exception 'Um administrador não pode rebaixar a si mesmo. Peça a outro administrador.' using errcode = '42501';
  end if;

  update public.profiles set papel = novo_papel where id = alvo returning * into linha;
  if not found then
    raise exception 'Perfil não encontrado: %', alvo using errcode = 'P0002';
  end if;
  return linha;
end;
$$;

create or replace function public.admin_definir_ativo(alvo uuid, novo_ativo boolean)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  linha public.profiles;
  admins_ativos int;
begin
  if public.papel_atual() is distinct from 'admin' then
    raise exception 'Somente administrador pode ativar ou desativar usuários.' using errcode = '42501';
  end if;
  if alvo = auth.uid() and novo_ativo = false then
    raise exception 'Um administrador não pode desativar a si mesmo.' using errcode = '42501';
  end if;

  -- Desativar o último admin ativo tranca todo mundo para fora: `papel_atual()`
  -- passaria a devolver NULL para o escritório inteiro.
  if novo_ativo = false then
    select count(*) into admins_ativos
      from public.profiles where papel = 'admin' and ativo = true and id <> alvo;
    if admins_ativos = 0 then
      raise exception 'Não é possível desativar o último administrador ativo.' using errcode = '42501';
    end if;
  end if;

  update public.profiles set ativo = novo_ativo where id = alvo returning * into linha;
  if not found then
    raise exception 'Perfil não encontrado: %', alvo using errcode = 'P0002';
  end if;
  return linha;
end;
$$;

revoke all on function public.admin_definir_papel(uuid, text) from public, anon;
revoke all on function public.admin_definir_ativo(uuid, boolean) from public, anon;
grant execute on function public.admin_definir_papel(uuid, text) to authenticated;
grant execute on function public.admin_definir_ativo(uuid, boolean) to authenticated;


-- ------------------------------------------------------------
-- 3.2 (C2) — fechar o auto-cadastro como admin
--
-- Antes:
--   coalesce(new.raw_user_meta_data->>'papel', 'analista')
--
-- `raw_user_meta_data` é o `options.data` do `signUp()` do cliente. Com signup
-- público — padrão do Supabase — e a anon key visível no HTML por design,
-- qualquer pessoa criava conta já como admin.
--
-- Agora o papel é sempre 'analista'. Promoção só por admin, via
-- admin_definir_papel(). O `nome` continua vindo do metadado: é inofensivo, e
-- o app escapa na renderização.
--
-- ATENÇÃO — passo MANUAL que este arquivo não consegue fazer:
--   desabilitar o signup público em Authentication → Providers → Email.
--   É configuração de dashboard, não de SQL, e volta a ficar aberta se o
--   projeto for recriado. Está no runbook da fase 09.
-- ------------------------------------------------------------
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
    coalesce(nullif(trim(new.raw_user_meta_data->>'nome'), ''), split_part(new.email,'@',1)),
    new.email,
    'analista'      -- NUNCA vindo do metadado do cliente. Este é o C2.
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- ------------------------------------------------------------
-- Aviso de bootstrap
--
-- Se já existem perfis mas nenhum admin ativo, o filtro por `ativo` da 3.3
-- acabou de trancar todo mundo para fora. Aviso em vez de erro: em banco
-- limpo não há perfil nenhum, e falhar ali seria falso positivo.
-- ------------------------------------------------------------
do $$
declare
  total int;
  admins int;
begin
  select count(*) into total  from public.profiles;
  select count(*) into admins from public.profiles where papel = 'admin' and ativo = true;
  if total > 0 and admins = 0 then
    raise warning
      'ATENÇÃO: % perfil(is) cadastrado(s) e NENHUM admin ativo. Ninguém tem acesso. Promova alguém pelo SQL Editor: update public.profiles set papel=''admin'', ativo=true where email=''...'';',
      total;
  end if;
end $$;

