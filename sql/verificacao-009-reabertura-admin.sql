-- ============================================================
--  VERIFICAÇÃO — 009 (reabrir competência é ato de administrador)
--
--  Prova, como asserção no servidor, a regra pedida pelo escritório:
--    [1] analista AINDA fecha         — a rotina dele não mudou
--    [2] analista NÃO reabre          — 42501
--    [3] admin reabre                 — e a trilha grava quem e por quê
--    [4] a justificativa continua exigida, inclusive para o admin
--    [5] anon não reabre              — quem não entrou não desfaz nada
--    [6] fechar_competencia() não foi tocada — analista fecha de novo
--
--  ONDE RODAR: SQL Editor do projeto, DEPOIS de 001 a 009. Precisa de
--  service_role (o SQL Editor já é).
--
--  NÃO RODAR EM PRODUÇÃO: cria usuários de teste, empresa e lançamento, e
--  apaga tudo no fim.
-- ============================================================

drop table if exists verificacao_009;
create temp table verificacao_009 (
  ordem  serial,
  status text,
  item   text
);

do $$
declare
  id_analista uuid := '00000000-0000-4000-8000-0000000009aa';
  id_admin    uuid := '00000000-0000-4000-8000-0000000009ad';
  id_empresa  uuid := '00000000-0000-4000-8000-0000000009e0';
  id_lanc     uuid := '00000000-0000-4000-8000-0000000009c1';
  versao      timestamptz;
  resposta    jsonb;
  n           int;
  txt         text;
  aprovados   int := 0;
  falhas      text[] := '{}';
  linhas      text[] := '{}';
begin
  -- ---------- preparo ----------
  delete from public.fechamento_log where empresa_id = id_empresa;
  delete from public.lancamentos where empresa_id = id_empresa;
  delete from public.empresas   where id = id_empresa;
  delete from auth.users where email like '%@fase009.local';

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  values
    (id_analista, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'analista.teste@fase009.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb, '{"nome":"Analista 009"}'::jsonb),
    (id_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'admin.teste@fase009.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb, '{"nome":"Admin 009"}'::jsonb);

  update public.profiles set papel = 'admin' where id = id_admin;

  set local role authenticated;
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);

  insert into public.empresas (id, razao_social, regime_fiscal)
  values (id_empresa, 'EMPRESA TESTE 009', 'Lucro Real');
  insert into public.lancamentos (id, empresa_id, ano, mes, dados)
  values (id_lanc, id_empresa, 2026, 0, '{"receita":100000,"cargaTributaria":0.12}'::jsonb);

  -- ================= [1] o analista AINDA fecha =================
  -- Se esta falhar, a migration passou do alvo: mexeu na rotina de quem
  -- trabalha, e não só em quem desfaz.
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  resposta := public.fechar_competencia(id_lanc, versao);
  if (resposta->>'ok')::boolean then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] analista fecha competência: a rotina do analista não mudou');
  else
    falhas := falhas || format('[1] analista NÃO conseguiu fechar: %s', resposta->>'erro');
  end if;

  -- ================= [2] o analista NÃO reabre =================
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  begin
    resposta := public.reabrir_competencia(id_lanc, 'retificação da GIA de janeiro', versao);
    falhas := falhas || '[2] analista REABRIU a competência — a trava de 009 não pegou'::text;
  exception when insufficient_privilege then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2] analista recebe 42501 ao reabrir: "' || sqlerrm || '"');
  end;

  -- E não pode ter reaberto de lado nenhum.
  select count(*) into n from public.lancamentos where id = id_lanc and fechado;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2b] a competência continua FECHADA depois da tentativa do analista');
  else
    falhas := falhas || '[2b] a competência abriu apesar do erro — a função não é atômica'::text;
  end if;

  -- Nem gravar trilha de reabertura.
  select count(*) into n from public.fechamento_log
   where lancamento_id = id_lanc and acao = 'reaberto';
  if n = 0 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2c] tentativa recusada não deixa linha "reaberto" na trilha');
  else
    falhas := falhas || '[2c] a trilha registrou uma reabertura que não aconteceu'::text;
  end if;

  -- ================= [3] o admin reabre =================
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_admin, 'role','authenticated')::text, true);

  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  resposta := public.reabrir_competencia(id_lanc, 'retificação da GIA de janeiro', versao);
  if (resposta->>'ok')::boolean then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[3] admin reabre a competência');
  else
    falhas := falhas || format('[3] admin NÃO conseguiu reabrir: %s', resposta->>'erro');
  end if;

  select count(*) into n from public.fechamento_log
   where lancamento_id = id_lanc and acao = 'reaberto'
     and por_id = id_admin and motivo = 'retificação da GIA de janeiro';
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[3b] a trilha grava quem reabriu (por_id do admin) e o motivo');
  else
    falhas := falhas || '[3b] a trilha não registrou o admin e o motivo da reabertura'::text;
  end if;

  -- ================= [4] a justificativa continua obrigatória =================
  -- Ser admin não dispensa dizer por quê: a trilha é o produto do fechamento.
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  resposta := public.fechar_competencia(id_lanc, versao);   -- fecha de novo para testar
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  begin
    resposta := public.reabrir_competencia(id_lanc, 'oi', versao);
    falhas := falhas || '[4] admin reabriu com justificativa de 2 caracteres'::text;
  exception when check_violation then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] admin também precisa justificar: reabrir com "oi" é recusado');
  end;

  -- ================= [6] fechar_competencia() não regrediu =================
  -- A competência está fechada de novo desde [4]; reabre com o admin e
  -- confirma que o analista fecha outra vez.
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  resposta := public.reabrir_competencia(id_lanc, 'devolvendo para o teste [6]', versao);

  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  resposta := public.fechar_competencia(id_lanc, versao);
  if (resposta->>'ok')::boolean then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[6] fechar_competencia() intacta: o analista fecha depois da 009');
  else
    falhas := falhas || format('[6] analista perdeu o fechamento: %s', resposta->>'erro');
  end if;
  reset role;

  -- ================= [7] papel NULL não escapa (010) =================
  -- `papel_atual()` devolve NULL para quem não tem perfil OU está com
  -- `ativo = false`. Com `<>` a comparação virava NULL e o `if` não
  -- executava: o desativado com token ainda válido reabria. `is distinct
  -- from` fecha isso. A asserção usa o próprio analista, DESATIVADO.
  -- Desativa PELO CAMINHO REAL: a trigger `profiles_bloqueia_autopromocao`
  -- recusa UPDATE direto em profiles, e é ela quem manda mesmo com o role
  -- resetado, porque quem ela consulta é `papel_atual()` — ou seja, o
  -- claim, não o role do Postgres.
  set local role authenticated;
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_admin, 'role','authenticated')::text, true);
  perform public.admin_definir_ativo(id_analista, false);

  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);
  begin
    perform public.reabrir_competencia(id_lanc, 'usuário desativado tentando', null);
    falhas := falhas || '[7] usuário DESATIVADO (papel NULL) reabriu — a trava usa <> em vez de is distinct from'::text;
  exception when insufficient_privilege then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[7] usuário desativado (papel_atual() = NULL) é barrado com 42501');
  end;
  -- devolve o analista ao ar, pelo mesmo caminho
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_admin, 'role','authenticated')::text, true);
  perform public.admin_definir_ativo(id_analista, true);
  reset role;

  -- ================= [5] anon não reabre =================
  set local role anon;
  perform set_config('request.jwt.claims', json_build_object('role','anon')::text, true);
  begin
    perform public.reabrir_competencia(id_lanc, 'sem estar logado', null);
    falhas := falhas || '[5] anon executou reabrir_competencia'::text;
  exception when insufficient_privilege then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[5] anon não executa reabrir_competencia: quem não entrou não desfaz nada');
  end;
  reset role;

  -- ---------- resumo ----------
  raise notice '';
  if array_length(falhas,1) is null then
    linhas := linhas || ('RESUMO' || chr(31) || format('009: %s verificações, todas passaram.', aprovados));
    raise notice '009: % verificações, todas passaram.', aprovados;
    foreach txt in array linhas loop
      insert into verificacao_009(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
  else
    raise notice '009: % passaram, % FALHARAM:', aprovados, array_length(falhas,1);
    foreach txt in array falhas loop
      linhas := linhas || ('FALHA' || chr(31) || txt);
      raise notice '  FALHA %', txt;
    end loop;
    foreach txt in array linhas loop
      insert into verificacao_009(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
    raise exception 'Verificação da 009 reprovou. Ver as falhas acima.';
  end if;
end $$;

select status, item from verificacao_009 order by ordem;

-- ---------- limpeza ----------
delete from public.fechamento_log where empresa_id = '00000000-0000-4000-8000-0000000009e0';
delete from public.lancamentos where empresa_id = '00000000-0000-4000-8000-0000000009e0';
delete from public.empresas    where id = '00000000-0000-4000-8000-0000000009e0';
delete from auth.users where email like '%@fase009.local';
