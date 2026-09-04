-- ============================================================
--  VERIFICAÇÃO — Fase 03
--
--  Roda os 8 critérios de saída de docs/03-schema-e-rls.md como asserções.
--  Cada um levanta exceção se falhar; no fim imprime o resumo.
--
--  ONDE RODAR: SQL Editor do projeto `diagnostico-dev`, DEPOIS de aplicar
--  001, 002, 003 e 004. Precisa de service_role (o SQL Editor já é).
--
--  NÃO RODAR EM PRODUÇÃO: cria dois usuários de teste e uma empresa, e
--  apaga tudo no fim. Se abortar no meio, o bloco de limpeza final resolve.
--
--  Como simula usuário: `set local role authenticated` mais
--  `request.jwt.claims`, que é de onde `auth.uid()` lê. É a mesma coisa que o
--  PostgREST faz ao receber o JWT — inclusive para privilégio de coluna, que
--  só é verificado quando o papel do Postgres é `authenticated`.
-- ============================================================

-- Resultado vai para uma tabela temporária e é devolvido como SELECT no fim.
-- `raise notice` só aparece no SQL Editor; via API (MCP, supabase-js) some.
-- Assim a verificação serve nos dois caminhos.
drop table if exists verificacao_fase03;
create temp table verificacao_fase03 (
  ordem  serial,
  status text,
  item   text
);

do $$
declare
  id_analista uuid := '00000000-0000-4000-8000-00000000a11a';
  id_admin    uuid := '00000000-0000-4000-8000-00000000ad11';
  id_empresa  uuid;
  txt         text;
  n           int;
  carimbo1    timestamptz;
  carimbo2    timestamptz;
  aprovados   int := 0;
  falhas      text[] := '{}';
  -- Acumula em memória e grava só no fim: durante os testes a sessão troca
  -- para o papel `authenticated`, que não tem privilégio na tabela temporária.
  linhas      text[] := '{}';
begin
  -- ---------- preparo ----------
  delete from auth.users where id in (id_analista, id_admin);

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  values
    (id_analista, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'analista.teste@fase03.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb,
     -- C2: este metadado pede admin. Tem de ser IGNORADO.
     '{"nome":"Analista Teste","papel":"admin"}'::jsonb),
    (id_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'admin.teste@fase03.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb,
     '{"nome":"Admin Teste"}'::jsonb);

  -- ---------- CRITÉRIO 3 (C2): signup não vira admin ----------
  select papel into txt from public.profiles where id = id_analista;
  if txt = 'analista' then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[3] C2 — metadado papel=admin foi ignorado; perfil criado como analista');
  else
    falhas := falhas || format('[3] C2 — perfil criado como %L, esperado analista', txt);
  end if;

  -- promove o admin de teste pelo caminho de bootstrap (service_role)
  update public.profiles set papel = 'admin' where id = id_admin;

  -- ---------- CRITÉRIO 1 (C1): analista não se promove ----------
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims',
      json_build_object('sub', id_analista, 'role','authenticated')::text, true);

    begin
      update public.profiles set papel = 'admin' where id = id_analista;
      falhas := falhas || '[1] C1 — ESCALADA DE PRIVILÉGIO: analista conseguiu se promover a admin'::text;
    exception when others then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || format('[1] C1 — analista bloqueado ao tentar papel=admin (%s)', sqlerrm));
    end;

    -- ---------- CRITÉRIO 2: analista atualiza o próprio nome ----------
    begin
      update public.profiles set nome = 'Nome Novo' where id = id_analista;
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[2] analista alterou o próprio nome');
    exception when others then
      falhas := falhas || format('[2] analista NÃO conseguiu alterar o próprio nome: %s', sqlerrm);
    end;

    -- analista também não desativa ninguém
    begin
      update public.profiles set ativo = false where id = id_analista;
      falhas := falhas || '[1] C1 — analista conseguiu alterar a própria coluna ativo'::text;
    exception when others then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[1] C1 — analista bloqueado ao tentar alterar ativo');
    end;

    -- e não escreve tributos (CRITÉRIO 5, metade)
    begin
      insert into public.config_tributos (nome, aliquota) values ('INVENTADO', 0.99);
      falhas := falhas || '[5] analista conseguiu inserir em config_tributos'::text;
    exception when others then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[5] analista bloqueado ao inserir em config_tributos');
    end;

    -- mas lê (CRITÉRIO 5, outra metade)
    select count(*) into n from public.config_tributos;
    if n >= 6 then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || format('[5] analista lê config_tributos (%s linhas)', n));
    else
      falhas := falhas || format('[5] analista leu apenas %s linhas de config_tributos, esperado >= 6', n);
    end if;

    reset role;
    -- `reset role` NÃO limpa as claims: `request.jwt.claims` foi gravado com
    -- is_local=true e vale até o fim da transação. Sem limpar, `auth.uid()`
    -- continua devolvendo o usuário de teste e a trigger da 002 barra o
    -- próprio script. Na Supabase real cada request é uma transação nova, e
    -- por isso o problema não existe lá.
    perform set_config('request.jwt.claims', '', true);
  end;

  -- ---------- CRITÉRIO 4 (3.3): usuário inativo perde acesso ----------
  insert into public.empresas (razao_social, cnpj) values ('EMPRESA TESTE FASE 03', '11222333000181')
    returning id into id_empresa;

  update public.profiles set ativo = false where id = id_analista;

  begin
    set local role authenticated;
    perform set_config('request.jwt.claims',
      json_build_object('sub', id_analista, 'role','authenticated')::text, true);

    select count(*) into n from public.empresas;
    if n = 0 then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[4] usuário inativo não enxerga empresas (0 linhas)');
    else
      falhas := falhas || format('[4] usuário INATIVO ainda enxerga %s empresa(s)', n);
    end if;
    reset role;
    -- `reset role` NÃO limpa as claims: `request.jwt.claims` foi gravado com
    -- is_local=true e vale até o fim da transação. Sem limpar, `auth.uid()`
    -- continua devolvendo o usuário de teste e a trigger da 002 barra o
    -- próprio script. Na Supabase real cada request é uma transação nova, e
    -- por isso o problema não existe lá.
    perform set_config('request.jwt.claims', '', true);
  end;

  update public.profiles set ativo = true where id = id_analista;

  -- ---------- CRITÉRIO 6 (3.5): soft delete e carimbo ----------
  select atualizado_em into carimbo1 from public.empresas where id = id_empresa;
  perform pg_sleep(0.05);
  update public.empresas set razao_social = 'EMPRESA TESTE FASE 03 (alterada)' where id = id_empresa;
  select atualizado_em into carimbo2 from public.empresas where id = id_empresa;

  if carimbo2 > carimbo1 then
    aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || format('[6] atualizado_em avançou sozinho (%s -> %s)', carimbo1, carimbo2));
  else
    falhas := falhas || '[6] atualizado_em NÃO mudou no UPDATE — trigger set_updated_at não está ativa'::text;
  end if;

  update public.empresas set excluido_em = now() where id = id_empresa;

  begin
    set local role authenticated;
    perform set_config('request.jwt.claims',
      json_build_object('sub', id_analista, 'role','authenticated')::text, true);
    select count(*) into n from public.empresas where id = id_empresa;
    if n = 0 then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[6] analista não enxerga empresa com excluido_em preenchido');
    else
      falhas := falhas || '[6] empresa excluída ainda aparece para o analista'::text;
    end if;
    reset role;
    -- `reset role` NÃO limpa as claims: `request.jwt.claims` foi gravado com
    -- is_local=true e vale até o fim da transação. Sem limpar, `auth.uid()`
    -- continua devolvendo o usuário de teste e a trigger da 002 barra o
    -- próprio script. Na Supabase real cada request é uma transação nova, e
    -- por isso o problema não existe lá.
    perform set_config('request.jwt.claims', '', true);
  end;

  begin
    set local role authenticated;
    perform set_config('request.jwt.claims',
      json_build_object('sub', id_admin, 'role','authenticated')::text, true);
    select count(*) into n from public.empresas where id = id_empresa;
    if n = 1 then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[6] admin enxerga a excluída e pode restaurar');
    else
      falhas := falhas || '[6] admin NÃO enxerga a empresa excluída — restauração impossível'::text;
    end if;
    reset role;
    -- `reset role` NÃO limpa as claims: `request.jwt.claims` foi gravado com
    -- is_local=true e vale até o fim da transação. Sem limpar, `auth.uid()`
    -- continua devolvendo o usuário de teste e a trigger da 002 barra o
    -- próprio script. Na Supabase real cada request é uma transação nova, e
    -- por isso o problema não existe lá.
    perform set_config('request.jwt.claims', '', true);
  end;

  -- ---------- 3.5: DELETE de verdade é só do admin ----------
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims',
      json_build_object('sub', id_analista, 'role','authenticated')::text, true);
    delete from public.empresas where id = id_empresa;
    get diagnostics n = row_count;
    if n = 0 then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[3.5] analista não apaga empresa de verdade (soft delete é o caminho)');
    else
      falhas := falhas || '[3.5] analista conseguiu DELETE físico de empresa'::text;
    end if;
    reset role;
    perform set_config('request.jwt.claims', '', true);
  end;

  -- ---------- 3.5: restauração devolve a linha ----------
  update public.empresas set excluido_em = null where id = id_empresa;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims',
      json_build_object('sub', id_analista, 'role','authenticated')::text, true);
    select count(*) into n from public.empresas where id = id_empresa;
    if n = 1 then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[3.5] empresa restaurada volta a aparecer para o analista');
    else
      falhas := falhas || '[3.5] empresa restaurada NÃO reaparece — exclusão virou definitiva'::text;
    end if;
    reset role;
    perform set_config('request.jwt.claims', '', true);
  end;

  -- ---------- admin promove pelo caminho legítimo ----------
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims',
      json_build_object('sub', id_admin, 'role','authenticated')::text, true);
    begin
      perform public.admin_definir_papel(id_analista, 'admin');
      select papel into txt from public.profiles where id = id_analista;
      if txt = 'admin' then
        aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[risco] admin promoveu analista via admin_definir_papel()');
      else
        falhas := falhas || '[risco] admin_definir_papel() não gravou o papel'::text;
      end if;
    exception when others then
      falhas := falhas || format('[risco] admin NÃO conseguiu promover (bloqueio excessivo): %s', sqlerrm);
    end;

    -- e não consegue desativar o último admin
    begin
      perform public.admin_definir_ativo(id_admin, false);
      falhas := falhas || '[risco] admin conseguiu desativar a si mesmo'::text;
    exception when others then
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[risco] admin bloqueado ao tentar desativar a si mesmo');
    end;
    reset role;
    -- `reset role` NÃO limpa as claims: `request.jwt.claims` foi gravado com
    -- is_local=true e vale até o fim da transação. Sem limpar, `auth.uid()`
    -- continua devolvendo o usuário de teste e a trigger da 002 barra o
    -- próprio script. Na Supabase real cada request é uma transação nova, e
    -- por isso o problema não existe lá.
    perform set_config('request.jwt.claims', '', true);
  end;

  -- ---------- resumo ----------
  raise notice '';
  if array_length(falhas,1) is null then
    linhas := linhas || ('RESUMO' || chr(31) || format('FASE 03: %s verificações, todas passaram.', aprovados));
    raise notice 'FASE 03: % verificações, todas passaram.', aprovados;
    foreach txt in array linhas loop
      insert into verificacao_fase03(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;

  else
    raise notice 'FASE 03: % passaram, % FALHARAM:', aprovados, array_length(falhas,1);
    foreach txt in array falhas loop
      linhas := linhas || ('FALHA' || chr(31) || txt);
      raise notice '  FALHA %', txt;
    end loop;
    foreach txt in array linhas loop
      insert into verificacao_fase03(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
    raise exception 'Verificação da fase 03 reprovou. Ver as falhas acima.';
  end if;
end $$;

select status, item from verificacao_fase03 order by ordem;

-- ---------- limpeza ----------
delete from public.empresas where razao_social like 'EMPRESA TESTE FASE 03%';
delete from public.config_tributos where nome = 'INVENTADO';
delete from auth.users where email like '%@fase03.local';
