-- ============================================================
--  VERIFICAÇÃO — Fase 06 (auditoria e fechamento)
--
--  Roda como asserção a parte dos critérios de saída de
--  docs/06-auditoria-e-fechamento.md que é decidida NO SERVIDOR:
--  imutabilidade do snapshot (1 e 2), identidade real de quem fechou (3),
--  persistência da trilha (4), justificativa na reabertura (6) e bloqueio
--  de escrita em competência fechada (7).
--
--  O que NÃO está aqui é o que só o navegador prova: os 7 impostos do DRE
--  saindo iguais na tela e o aviso da cadeia de ICMS (8). Esses ficam em
--  test/verificacao-fase-06.md — simular a tela aqui testaria o simulador.
--
--  ONDE RODAR: SQL Editor do projeto, DEPOIS de 001 a 007. Precisa de
--  service_role (o SQL Editor já é).
--
--  NÃO RODAR EM PRODUÇÃO: cria usuários de teste, empresa e lançamentos, e
--  apaga tudo no fim.
-- ============================================================

drop table if exists verificacao_fase06;
create temp table verificacao_fase06 (
  ordem  serial,
  status text,
  item   text
);

do $$
declare
  id_analista uuid := '00000000-0000-4000-8000-00000000a06a';
  id_admin    uuid := '00000000-0000-4000-8000-00000000ad06';
  id_empresa  uuid := '00000000-0000-4000-8000-00000000e006';
  id_lanc     uuid := '00000000-0000-4000-8000-0000000010c6';
  id_lanc2    uuid := '00000000-0000-4000-8000-0000000010c7';
  versao      timestamptz;
  versao_velha timestamptz;
  snap_fech   jsonb;
  snap_depois jsonb;
  resposta    jsonb;
  n           int;
  txt         text;
  aprovados   int := 0;
  falhas      text[] := '{}';
  -- Acumula em memória e grava só no fim: durante os testes a sessão troca
  -- para `authenticated`, que não tem privilégio na tabela temporária.
  linhas      text[] := '{}';
begin
  -- ---------- preparo ----------
  delete from public.fechamento_log where empresa_id = id_empresa;
  delete from public.lancamentos where empresa_id = id_empresa;
  delete from public.empresas   where id = id_empresa;
  delete from auth.users where email like '%@fase06.local';

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  values
    (id_analista, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'analista.teste@fase06.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb, '{"nome":"Analista 06"}'::jsonb),
    (id_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'admin.teste@fase06.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb, '{"nome":"Admin 06"}'::jsonb);

  update public.profiles set papel = 'admin' where id = id_admin;

  set local role authenticated;
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);

  insert into public.empresas (id, razao_social, regime_fiscal)
  values (id_empresa, 'EMPRESA TESTE FASE 06', 'Lucro Real');

  -- Janeiro e fevereiro. `mes` é 0-based na coluna (a chave do app é 1-based).
  insert into public.lancamentos (id, empresa_id, ano, mes, dados)
  values (id_lanc,  id_empresa, 2026, 0, '{"receita":100000,"cargaTributaria":0.12}'::jsonb),
         (id_lanc2, id_empresa, 2026, 1, '{"receita":120000,"cargaTributaria":0.12}'::jsonb);

  -- ================= 6.1 / critério 1: snapshot no fechamento =================
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  versao_velha := versao;
  resposta := public.fechar_competencia(id_lanc, versao);

  if (resposta->>'ok')::boolean then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[1] analista fecha a competência pela função nomeada');
  else
    falhas := falhas || ('[1] fechar_competencia recusou: ' || coalesce(resposta->>'erro','?'))::text;
  end if;

  select tributos_snapshot into snap_fech from public.lancamentos where id = id_lanc;
  select count(*) into n from jsonb_array_elements(coalesce(snap_fech,'[]'::jsonb));
  if n = (select count(*) from public.config_tributos where vigencia_fim is null) and n > 0 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      format('[1] snapshot congelou as %s alíquotas vigentes, montado pelo SERVIDOR', n));
  else
    falhas := falhas || '[1] o snapshot não bate com as alíquotas vigentes'::text;
  end if;

  -- ================= 6.2 / critério 3: identidade real =================
  select count(*) into n from public.fechamento_log
   where lancamento_id = id_lanc and acao = 'fechado' and por_id = id_analista;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[3] o log gravou por_id = auth.uid(); o nome não vem mais de campo livre');
  else
    falhas := falhas || '[3] o log não registrou o id de quem fechou'::text;
  end if;

  -- A competência e a empresa estão DENORMALIZADAS no log: a tela de
  -- auditoria não depende de join com `lancamentos`, que a RLS filtraria.
  select count(*) into n from public.fechamento_log
   where lancamento_id = id_lanc and empresa_id = id_empresa and ano = 2026 and mes = 0;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] o evento carrega empresa e competência: a trilha se sustenta sozinha');
  else
    falhas := falhas || '[4] o log não denormalizou empresa/ano/mês'::text;
  end if;

  -- ================= A6: fechar com versão velha =================
  -- `versao_velha` NÃO serve como versão errada: as duas linhas foram
  -- inseridas na mesma transação e `atualizado_em` tem `default now()`, que
  -- é o horário de INÍCIO da transação — as duas nascem com o mesmo carimbo.
  -- (Foi assim que esta verificação reprovou na primeira execução, com o
  -- código certo.) A versão errada precisa ser inequivocamente errada.
  versao_velha := versao_velha - interval '1 day';
  resposta := public.fechar_competencia(id_lanc2, versao_velha);
  if not (resposta->>'ok')::boolean and resposta->>'erro' = 'conflito' then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[A6] fechar com a versão de outro registro devolve conflito, não fecha em silêncio');
  else
    falhas := falhas || '[A6] fechar_competencia ignorou a versão informada'::text;
  end if;

  -- ================= 6.5 / critério 7: bloqueio no servidor =================
  begin
    update public.lancamentos
       set dados = '{"receita":999999,"cargaTributaria":0.5}'::jsonb
     where id = id_lanc;
    falhas := falhas || '[7] o banco ACEITOU alterar os dados de uma competência fechada'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[7] UPDATE em `dados` de competência fechada é RECUSADO pelo banco, não só pela tela');
  end;

  begin
    update public.lancamentos set fechado = false, fechado_em = null where id = id_lanc;
    falhas := falhas || '[7] o banco aceitou reabrir por UPDATE direto, sem trilha'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[7] reabrir por UPDATE direto é recusado: o estado só muda pelas funções nomeadas');
  end;

  -- Compara contra o valor que estava lá, e não contra NULL: o que se quer
  -- provar é "não pode ser TROCADO por fora", em linha fechada ou aberta.
  select tributos_snapshot into snap_depois from public.lancamentos where id = id_lanc2;
  update public.lancamentos set tributos_snapshot = '[{"nome":"PLANTADO","aliquota":1}]'::jsonb
   where id = id_lanc2;
  if (select tributos_snapshot from public.lancamentos where id = id_lanc2)
     is not distinct from snap_depois then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[7] o snapshot não pode ser plantado por fora: a trigger preserva o valor do servidor');
  else
    falhas := falhas || '[7] o cliente conseguiu escrever tributos_snapshot direto'::text;
  end if;

  -- ================= critérios 1 e 2: imutabilidade =================
  -- Admin muda a alíquota global, exatamente o cenário do critério de saída.
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_admin, 'role','authenticated')::text, true);
  update public.config_tributos set vigencia_fim = current_date
   where nome = 'ICMS' and vigencia_fim is null;
  insert into public.config_tributos (nome, aliquota, vigencia_inicio)
  values ('ICMS', 0.25, current_date)
  on conflict (nome, vigencia_inicio) do update
    set aliquota = excluded.aliquota, vigencia_fim = null;
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);

  select tributos_snapshot into snap_depois from public.lancamentos where id = id_lanc;
  if snap_depois = snap_fech then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] alíquota global alterada e o snapshot do mês FECHADO não se mexeu — o DRE dele é reproduzível');
  else
    falhas := falhas || '[1] alterar a alíquota global mudou o snapshot do mês fechado'::text;
  end if;

  select count(*) into n from public.config_tributos
   where nome = 'ICMS' and vigencia_fim is null and aliquota = 0.25;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2] a competência ABERTA passa a ler a alíquota nova (vigência corrente = 0,25)');
  else
    falhas := falhas || '[2] a alíquota nova não ficou vigente'::text;
  end if;

  -- ================= 6.3 / critério 6: justificativa =================
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  begin
    resposta := public.reabrir_competencia(id_lanc, '   ', versao);
    falhas := falhas || '[6] reabriu sem justificativa'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[6] reabrir sem justificativa é RECUSADO pelo servidor, não só pelo formulário');
  end;

  resposta := public.reabrir_competencia(id_lanc, 'Retificação da GIA de janeiro', versao);
  if (resposta->>'ok')::boolean then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[6] reabertura com justificativa é aceita');
  else
    falhas := falhas || ('[6] reabrir_competencia recusou: ' || coalesce(resposta->>'erro','?'))::text;
  end if;

  select count(*) into n from public.fechamento_log
   where lancamento_id = id_lanc and acao = 'reaberto'
     and motivo = 'Retificação da GIA de janeiro' and por_id = id_analista;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[6] a justificativa foi para o log, junto com quem reabriu');
  else
    falhas := falhas || '[6] o motivo não chegou ao fechamento_log'::text;
  end if;

  -- Reabrir NÃO apaga o snapshot: ele fica para comparação (6.1).
  select tributos_snapshot into snap_depois from public.lancamentos where id = id_lanc;
  if snap_depois = snap_fech then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] reabrir NÃO apagou o snapshot: dá para comparar o que mudou desde o fechamento');
  else
    falhas := falhas || '[1] a reabertura apagou ou trocou o snapshot'::text;
  end if;

  -- Com o mês reaberto, editar volta a ser permitido.
  update public.lancamentos
     set dados = '{"receita":110000,"cargaTributaria":0.12}'::jsonb
   where id = id_lanc;
  select count(*) into n from public.lancamentos
   where id = id_lanc and (dados->>'receita')::numeric = 110000;
  if n = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[7] com o mês reaberto a edição volta a passar: o bloqueio não é uma porta trancada para sempre');
  else
    falhas := falhas || '[7] o bloqueio continuou valendo depois da reabertura'::text;
  end if;

  -- Refechar carimba um snapshot NOVO — é o momento em que a alíquota nova
  -- passa a valer para aquele mês, e isso fica registrado.
  select atualizado_em into versao from public.lancamentos where id = id_lanc;
  resposta := public.fechar_competencia(id_lanc, versao);
  select tributos_snapshot into snap_depois from public.lancamentos where id = id_lanc;
  if (resposta->>'ok')::boolean and snap_depois <> snap_fech then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] refechar carimba snapshot NOVO: a mudança de alíquota entra por um fechamento, não por baixo do pano');
  else
    falhas := falhas || '[1] refechar não atualizou o snapshot'::text;
  end if;

  -- ================= critério 4: a trilha persiste e é imutável =================
  select count(*) into n from public.fechamento_log where lancamento_id = id_lanc;
  if n = 3 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] três eventos na TABELA (fechado, reaberto, fechado) — a trilha não vive mais no jsonb do dado auditado');
  else
    falhas := falhas || format('[4] esperava 3 eventos no log, achei %s', n)::text;
  end if;

  begin
    update public.fechamento_log set por = 'Outra Pessoa' where lancamento_id = id_lanc;
    falhas := falhas || '[4] o analista conseguiu REESCREVER a própria trilha'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] analista não altera o log: trilha que o auditado reescreve não prova nada');
  end;

  begin
    delete from public.fechamento_log where lancamento_id = id_lanc;
    falhas := falhas || '[4] o analista conseguiu APAGAR a própria trilha'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) || '[4] analista não apaga o log');
  end;

  -- ================= quem não fez login não fecha nada =================
  reset role;
  set local role anon;
  begin
    perform public.fechar_competencia(id_lanc2, null);
    falhas := falhas || '[3] anon executou fechar_competencia'::text;
  exception when others then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[3] anon não executa fechar_competencia: fechar mês não é operação de quem não entrou');
  end;
  reset role;

  -- ---------- resumo ----------
  raise notice '';
  if array_length(falhas,1) is null then
    linhas := linhas || ('RESUMO' || chr(31) || format('FASE 06: %s verificações, todas passaram.', aprovados));
    raise notice 'FASE 06: % verificações, todas passaram.', aprovados;
    foreach txt in array linhas loop
      insert into verificacao_fase06(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
  else
    raise notice 'FASE 06: % passaram, % FALHARAM:', aprovados, array_length(falhas,1);
    foreach txt in array falhas loop
      linhas := linhas || ('FALHA' || chr(31) || txt);
      raise notice '  FALHA %', txt;
    end loop;
    foreach txt in array linhas loop
      insert into verificacao_fase06(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
    raise exception 'Verificação da fase 06 reprovou. Ver as falhas acima.';
  end if;
end $$;

select status, item from verificacao_fase06 order by ordem;

-- ---------- limpeza ----------
delete from public.fechamento_log where empresa_id = '00000000-0000-4000-8000-00000000e006';
delete from public.lancamentos where empresa_id = '00000000-0000-4000-8000-00000000e006';
delete from public.empresas    where id = '00000000-0000-4000-8000-00000000e006';
-- devolve o ICMS ao estado de seed: apaga a vigência criada pelo teste e
-- reabre a original.
delete from public.config_tributos where nome = 'ICMS' and vigencia_inicio = current_date;
update public.config_tributos set vigencia_fim = null
 where nome = 'ICMS' and vigencia_inicio = date '2000-01-01';
delete from auth.users where email like '%@fase06.local';
