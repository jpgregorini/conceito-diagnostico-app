-- ============================================================
--  VERIFICAÇÃO — Fase 05 (camada de dados)
--
--  Roda como asserção a parte dos critérios de saída de
--  docs/05-camada-de-dados.md que é decidida NO SERVIDOR: identificador
--  válido (C3), exclusão que funciona (A5), trava de concorrência (A6) e
--  alíquota restrita a admin (A1).
--
--  O que NÃO está aqui é o que só o navegador prova: rascunho que não grava
--  no render (R2), `dirty` que não corrompe o mês errado (R4) e a contagem
--  de requisições. Esses ficam em test/verificacao-fase-05.md, com o roteiro
--  manual — simular aqui testaria o simulador.
--
--  ONDE RODAR: SQL Editor do projeto, DEPOIS de 001 a 004. Precisa de
--  service_role (o SQL Editor já é).
--
--  NÃO RODAR EM PRODUÇÃO: cria dois usuários de teste, empresas e
--  lançamentos, e apaga tudo no fim.
--
--  Como simula usuário: `set local role authenticated` mais
--  `request.jwt.claims`, que é de onde `auth.uid()` lê — a mesma coisa que o
--  PostgREST faz ao receber o JWT.
-- ============================================================

drop table if exists verificacao_fase05;
create temp table verificacao_fase05 (
  ordem  serial,
  status text,
  item   text
);

do $$
declare
  id_analista uuid := '00000000-0000-4000-8000-00000000a05a';
  id_admin    uuid := '00000000-0000-4000-8000-00000000ad05';
  id_empresa  uuid := '00000000-0000-4000-8000-00000000e005';
  id_lanc     uuid;
  versao1     timestamptz;
  versao2     timestamptz;
  n           int;
  txt         text;
  aprovados   int := 0;
  falhas      text[] := '{}';
  -- Acumula em memória e grava só no fim: durante os testes a sessão troca
  -- para `authenticated`, que não tem privilégio na tabela temporária.
  linhas      text[] := '{}';
begin
  -- ---------- preparo ----------
  delete from auth.users where email like '%@fase05.local';
  delete from public.empresas where id = id_empresa;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  values
    (id_analista, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'analista.teste@fase05.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb, '{"nome":"Analista 05"}'::jsonb),
    (id_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'admin.teste@fase05.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb, '{"nome":"Admin 05"}'::jsonb);

  update public.profiles set papel = 'admin' where id = id_admin;

  -- ================= CRITÉRIO 2 (C3): identificador válido =================
  -- O `uid()` da entrega gerava `'e'+base36`. A coluna é `uuid`: todo upsert
  -- falhava, e o erro morria num catch. Aqui isso vira asserção.
  begin
    execute 'insert into public.empresas (id, razao_social) values (''ea1b2c3xyz'', ''LEGADO'')';
    falhas := falhas || '[2] C3 — a coluna aceitou um id no formato legado'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2] C3 — id legado recusado pela coluna uuid; o repo agora barra antes (exigirUUID)');
  end;

  set local role authenticated;
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);

  -- analista cria empresa com UUID, como o app passa a fazer
  insert into public.empresas (id, razao_social, regime_fiscal, cadastro)
  values (id_empresa, 'EMPRESA TESTE FASE 05', 'Lucro Real',
          '{"ie":"123","socios":[{"nome":"Fulano"}]}'::jsonb);

  select count(*) into n from public.empresas where id = id_empresa;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[2] C3 — empresa com id UUID gravada por analista');
  else
    falhas := falhas || '[2] C3 — analista não conseguiu inserir empresa com UUID'::text;
  end if;

  -- lançamento de dezembro: a borda da conversão de mês (coluna 0-based)
  insert into public.lancamentos (empresa_id, ano, mes, dados)
  values (id_empresa, 2026, 11, '{"receita":1000,"regime":"demais"}'::jsonb)
  returning id, atualizado_em into id_lanc, versao1;

  select count(*) into n from public.lancamentos
   where empresa_id = id_empresa and ano = 2026 and mes = 11;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[mapper] dezembro grava mes=11; a chave do app ''2026-12'' é 1-based');
  else
    falhas := falhas || '[mapper] lançamento de dezembro não conferiu'::text;
  end if;

  -- ================= CRITÉRIO 4 (A6): trava otimista =================
  update public.lancamentos set dados = dados || '{"receita":2000}'::jsonb
   where id = id_lanc and atualizado_em = versao1;
  get diagnostics n = ROW_COUNT;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[4] A6 — update com a versão carregada afeta 1 linha');
  else
    falhas := falhas || '[4] A6 — update com a versão CERTA não afetou linha nenhuma'::text;
  end if;

  select atualizado_em into versao2 from public.lancamentos where id = id_lanc;
  if versao2 > versao1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] A6 — o carimbo AVANÇOU no update (trigger set_updated_at viva)');
  else
    falhas := falhas || '[4] A6 — atualizado_em não avançou; a trava nasceria quebrada'::text;
  end if;

  -- a segunda pessoa, com a versão velha na mão, não pode sobrescrever
  update public.lancamentos set dados = dados || '{"receita":9999}'::jsonb
   where id = id_lanc and atualizado_em = versao1;
  get diagnostics n = ROW_COUNT;
  if n = 0 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] A6 — update com versão VELHA afeta 0 linhas: é o conflito que o app avisa');
  else
    falhas := falhas || '[4] A6 — SOBRESCRITA SILENCIOSA: versão velha gravou por cima'::text;
  end if;

  select (dados->>'receita')::numeric into n from public.lancamentos where id = id_lanc;
  if n = 2000 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[4] A6 — o dado da 1ª gravação sobreviveu; nada se perdeu');
  else
    falhas := falhas || format('[4] A6 — valor final %s, esperado 2000', n);
  end if;

  -- ================= CRITÉRIO 5 (A1): alíquota é de admin =================
  begin
    insert into public.config_tributos (nome, aliquota) values ('INVENTADO 05', 0.99);
    falhas := falhas || '[5] A1 — analista conseguiu INSERIR alíquota'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[5] A1 — analista bloqueado ao inserir alíquota');
  end;

  begin
    update public.config_tributos set aliquota = 0.99 where nome = 'ICMS';
    get diagnostics n = ROW_COUNT;
    if n > 0 then
      falhas := falhas || '[5] A1 — analista conseguiu ALTERAR alíquota'::text;
    else
      aprovados := aprovados + 1;
      linhas := linhas || ('ok' || chr(31) || '[5] A1 — analista não altera alíquota (0 linhas)');
    end if;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[5] A1 — analista bloqueado ao alterar alíquota');
  end;

  select count(*) into n from public.config_tributos where vigencia_fim is null;
  if n >= 6 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      format('[5] A1 — analista LÊ as %s alíquotas vigentes; a tabela saiu do navegador', n));
  else
    falhas := falhas || format('[5] A1 — analista viu %s alíquotas vigentes, esperado >= 6', n);
  end if;

  -- ================= CRITÉRIO 3 (A5): exclusão que funciona =================
  -- Primeiro a razão de a migration 006 existir: pelo UPDATE genérico, o
  -- analista NÃO consegue excluir. A linha nova ficaria invisível às policies
  -- de SELECT dele, e o Postgres recusa o comando inteiro.
  begin
    update public.empresas set excluido_em = now() where id = id_empresa;
    falhas := falhas ||
      '[3] A5 — o UPDATE direto passou; a 006 virou desnecessária, reveja-a'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      format('[3] A5 — UPDATE direto de excluido_em é recusado para analista (%s). É por isso que a exclusão é função nomeada.', sqlstate));
  end;

  -- E agora o caminho de verdade.
  select public.excluir_empresa(id_empresa, null) into n;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[3] A5 — analista exclui pela função excluir_empresa()');
  else
    falhas := falhas || format('[3] A5 — excluir_empresa devolveu %s, esperado 1', n);
  end if;

  select count(*) into n from public.empresas where id = id_empresa;
  if n = 0 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[3] A5 — empresa excluída some do SELECT do analista e NÃO ressuscita');
  else
    falhas := falhas || '[3] A5 — empresa excluída continua visível para o analista'::text;
  end if;

  select count(*) into n from public.lancamentos where empresa_id = id_empresa;
  if n = 0 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[3] A5 — os lançamentos foram junto, sem virar órfãos');
  else
    falhas := falhas || '[3] A5 — lançamento de empresa excluída ficou visível'::text;
  end if;

  -- admin enxerga o excluído — é o que torna a exclusão reversível
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_admin, 'role','authenticated')::text, true);

  select count(*) into n from public.empresas where id = id_empresa;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[3] A5 — admin ainda enxerga a linha excluída: o histórico contábil foi PRESERVADO');
  else
    falhas := falhas || '[3] A5 — nem o admin enxerga a empresa excluída; não há como restaurar'::text;
  end if;

  select public.restaurar_empresa(id_empresa) into n;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[3] A5 — admin restaura a empresa (restaurar_empresa)');
  else
    falhas := falhas || '[3] A5 — admin não conseguiu restaurar'::text;
  end if;

  select count(*) into n from public.lancamentos where empresa_id = id_empresa;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[3] A5 — os lançamentos voltaram junto: a exclusão é reversível de verdade');
  else
    falhas := falhas || format('[3] A5 — restaurou a empresa mas %s lançamento(s) voltaram, esperado 1', n);
  end if;

  -- a trava otimista vale também na exclusão
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);
  select public.excluir_empresa(id_empresa, versao1) into n;   -- versão de OUTRA entidade: não confere
  if n = 0 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] A6 — excluir com versão que não confere devolve 0: vira conflito, não exclusão silenciosa');
  else
    falhas := falhas || '[4] A6 — excluir_empresa ignorou a versão informada'::text;
  end if;
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_admin, 'role','authenticated')::text, true);

  -- admin altera alíquota, e a alteração ENCERRA a vigência anterior
  update public.config_tributos set vigencia_fim = current_date
   where nome = 'ICMS' and vigencia_fim is null;
  insert into public.config_tributos (nome, aliquota, vigencia_inicio)
  values ('ICMS', 0.17, current_date)
  on conflict (nome, vigencia_inicio) do update set aliquota = excluded.aliquota,
                                                    vigencia_fim = null;
  select count(*) into n from public.config_tributos where nome = 'ICMS';
  if n >= 2 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[5] A1 — admin alterou a alíquota SEM reescrever o passado (vigência nova, antiga encerrada)');
  else
    falhas := falhas || '[5] A1 — a alteração sobrescreveu a vigência anterior'::text;
  end if;

  reset role;

  -- ---------- resumo ----------
  raise notice '';
  if array_length(falhas,1) is null then
    linhas := linhas || ('RESUMO' || chr(31) || format('FASE 05: %s verificações, todas passaram.', aprovados));
    raise notice 'FASE 05: % verificações, todas passaram.', aprovados;
    foreach txt in array linhas loop
      insert into verificacao_fase05(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
  else
    raise notice 'FASE 05: % passaram, % FALHARAM:', aprovados, array_length(falhas,1);
    foreach txt in array falhas loop
      linhas := linhas || ('FALHA' || chr(31) || txt);
      raise notice '  FALHA %', txt;
    end loop;
    foreach txt in array linhas loop
      insert into verificacao_fase05(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
    raise exception 'Verificação da fase 05 reprovou. Ver as falhas acima.';
  end if;
end $$;

select status, item from verificacao_fase05 order by ordem;

-- ---------- limpeza ----------
delete from public.lancamentos where empresa_id = '00000000-0000-4000-8000-00000000e005';
delete from public.empresas where id = '00000000-0000-4000-8000-00000000e005';
delete from public.config_tributos where nome = 'INVENTADO 05';
-- devolve o ICMS ao estado de seed: apaga a vigência criada pelo teste e
-- reabre a original.
delete from public.config_tributos where nome = 'ICMS' and vigencia_inicio = current_date;
update public.config_tributos set vigencia_fim = null
 where nome = 'ICMS' and vigencia_inicio = date '2000-01-01';
delete from auth.users where email like '%@fase05.local';
