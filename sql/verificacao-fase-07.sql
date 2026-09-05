-- ============================================================
--  VERIFICAÇÃO — Fase 07 (migração)
--
--  Roda como asserção a parte dos critérios de saída de
--  docs/07-migracao.md que é decidida NO SERVIDOR: dry-run sem escrever
--  (1), paridade das contagens e do somatório de receita (2), integridade
--  referencial (3), rastreabilidade pelo `id_legado` (4), idempotência (6)
--  e preservação dos fechamentos (7).
--
--  O que NÃO está aqui: o critério 5, a conferência de 3 empresas campo a
--  campo pelo contador. Esse é humano por definição — o roteiro está em
--  test/roteiro-migracao.md.
--
--  ONDE RODAR: SQL Editor do projeto, DEPOIS de 001 a 008.
--
--  NÃO RODAR EM PRODUÇÃO: cria usuários de teste e importa um backup
--  fictício, e apaga tudo no fim.
-- ============================================================

drop table if exists verificacao_fase07;
create temp table verificacao_fase07 (
  ordem  serial,
  status text,
  item   text
);

do $$
declare
  id_analista uuid := '00000000-0000-4000-8000-00000000a07a';
  id_admin    uuid := '00000000-0000-4000-8000-00000000ad07';
  payload     jsonb;
  resposta    jsonb;
  resposta2   jsonb;
  ids         uuid[];
  id_a        uuid;
  id_b        uuid;
  n           int;
  n_antes     int;
  txt         text;
  aprovados   int := 0;
  falhas      text[] := '{}';
  linhas      text[] := '{}';
begin
  -- ---------- preparo ----------
  -- Ids DERIVADOS: a limpeza usa a mesma função que a importação, senão
  -- uma rodada anterior deixaria lixo que faria a idempotência passar por
  -- motivo errado.
  id_a := public.uuid_do_legado('e_fase07_a');
  id_b := public.uuid_do_legado('e_fase07_b');
  delete from public.lancamentos where empresa_id in (id_a, id_b, public.uuid_do_legado('e_fase07_c'));
  delete from public.empresas where id in (id_a, id_b, public.uuid_do_legado('e_fase07_c'));
  delete from public.import_log where arquivo like 'fase07-%';
  delete from auth.users where email like '%@fase07.local';

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at,
                          raw_app_meta_data, raw_user_meta_data)
  values
    (id_analista, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'analista.teste@fase07.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb, '{"nome":"Analista 07"}'::jsonb),
    (id_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'admin.teste@fase07.local', crypt('senha-teste-123', gen_salt('bf')),
     now(), now(), now(), '{"provider":"email"}'::jsonb, '{"nome":"Admin 07"}'::jsonb);

  update public.profiles set papel = 'admin' where id = id_admin;

  -- Backup fictício no formato que `montarPayloadImportacao()` produz.
  -- Os números são escolhidos para que o somatório de receita NÃO seja
  -- redondo: 100000.50 + 50000.25 + 200000.10 em ponto flutuante não dá o
  -- mesmo que em centavos inteiros, e é justamente isso que a paridade
  -- precisa enxergar.
  payload := $j${
    "versao": 1,
    "empresas": [
      { "id_legado": "e_fase07_a",
        "empresa": {"codigo":"001","razao_social":"PADARIA TESTE 07","cnpj":"11111111000191",
                    "regime_fiscal":"Simples Nacional","responsavel_nome":"Maria","ativo":true,
                    "meta_compras_pct":0.5,"cadastro":{"ie":"ISENTO"}},
        "lancamentos": [
          {"ano":2026,"mes":0,"dados":{"receitas":100000.50,"compras":10,"regime":"simples"},
           "fechado":false,"fechado_em":null,"fechado_por":null},
          {"ano":2026,"mes":1,"dados":{"receitas":50000.25,"regime":"simples"},
           "fechado":false,"fechado_em":null,"fechado_por":null}
        ]},
      { "id_legado": "e_fase07_b",
        "empresa": {"codigo":"002","razao_social":"INDUSTRIA TESTE 07","cnpj":"22222222000191",
                    "regime_fiscal":"Lucro Real","responsavel_nome":"João","ativo":true,
                    "meta_compras_pct":0.4,"cadastro":{}},
        "lancamentos": [
          {"ano":2026,"mes":0,"dados":{"receita":200000.10,"cargaTributaria":0.12,"regime":"demais"},
           "fechado":true,"fechado_em":"2026-02-10T13:00:00Z","fechado_por":"Maria"},
          {"ano":2025,"mes":11,"dados":{"receita":10000,"regime":"demais"},
           "fechado":false,"fechado_em":null,"fechado_por":null}
        ]},
      { "id_legado": "e_fase07_c",
        "empresa": {"codigo":"003","razao_social":"FILIAL TESTE 07","cnpj":"11111111000191",
                    "regime_fiscal":"Simples Nacional","responsavel_nome":"Maria","ativo":true,
                    "meta_compras_pct":0.5,"cadastro":{}},
        "lancamentos": []}
    ]}$j$::jsonb;

  -- ================= critério: quem pode importar =================
  set local role authenticated;
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);

  begin
    perform public.importar_backup(payload, true, 'fase07-analista');
    falhas := falhas || 'analista conseguiu rodar a importação'::text;
  exception when insufficient_privilege then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[seg] analista NÃO importa: migrar a base do escritório é ato de admin');
  end;

  perform set_config('request.jwt.claims',
    json_build_object('sub', id_admin, 'role','authenticated')::text, true);

  -- ================= 7.3 · dry-run =================
  select count(*) into n_antes from public.empresas;
  resposta := public.importar_backup(payload, true, 'fase07-ensaio');
  select count(*) into n from public.empresas;

  if n = n_antes then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] dry-run NÃO gravou nenhuma empresa: o relatório vem antes da escrita');
  else
    falhas := falhas || format('[1] dry-run gravou %s empresa(s)', n - n_antes);
  end if;

  if (resposta->'previsao'->>'empresas')::int = 3
     and (resposta->'previsao'->>'lancamentos')::int = 4
     and (resposta->'previsao'->>'competenciasFechadas')::int = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] o relatório traz 3 empresas, 4 lançamentos e 1 competência fechada');
  else
    falhas := falhas || ('[1] previsão errada: ' || (resposta->'previsao')::text);
  end if;

  if (resposta->'previsao'->'receitaPorAnoCentavos'->>'2026')::bigint = 35000085
     and (resposta->'previsao'->'receitaPorAnoCentavos'->>'2025')::bigint = 1000000 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2] receita bruta por ano em CENTAVOS: 2026 = 350.000,85 e 2025 = 10.000,00');
  else
    falhas := falhas || ('[2] somatório de receita errado: ' ||
      (resposta->'previsao'->'receitaPorAnoCentavos')::text);
  end if;

  -- O campo de receita depende do REGIME, não do conteúdo. Se o servidor
  -- lesse `receitas` de um lançamento de Demais Regimes, 2026 daria outro
  -- número — e ninguém saberia qual dos dois é o certo.
  if (resposta->'previsao'->'lancamentosPorAno'->>'2026')::int = 3
     and (resposta->'previsao'->'lancamentosPorAno'->>'2025')::int = 1 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2] lançamentos por ano separados corretamente (2026=3, 2025=1)');
  else
    falhas := falhas || ('[2] contagem por ano errada: ' ||
      (resposta->'previsao'->'lancamentosPorAno')::text);
  end if;

  if exists (select 1 from jsonb_array_elements(resposta->'conflitos') c
              where c->>'tipo' = 'cnpj_duplicado_no_arquivo' and (c->>'quantas')::int = 2) then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] CNPJ repetido no arquivo aparece no relatório — como AVISO, não como recusa (débito 1.5)');
  else
    falhas := falhas || ('[1] o dry-run não avisou do CNPJ duplicado: ' || (resposta->'conflitos')::text);
  end if;

  if exists (select 1 from public.import_log
              where arquivo = 'fase07-ensaio' and dry_run and por_id = id_admin) then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] o próprio ensaio ficou registrado em import_log, com quem o rodou');
  else
    falhas := falhas || '[1] dry-run não deixou registro em import_log'::text;
  end if;

  -- ================= 7.4 · importação =================
  resposta := public.importar_backup(payload, false, 'fase07-importacao');

  if (resposta->>'ok')::boolean
     and (resposta->>'empresasInseridas')::int = 3
     and (resposta->>'lancamentosInseridos')::int = 4 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2] importação gravou as 3 empresas e os 4 lançamentos');
  else
    falhas := falhas || ('[2] importação não gravou o esperado: ' || resposta::text);
  end if;

  -- Paridade: o destino é contado nas LINHAS GRAVADAS, não no payload.
  if (resposta->'destino'->>'empresas')::int = 3
     and (resposta->'destino'->>'lancamentos')::int = 4
     and (resposta->'destino'->>'competenciasFechadas')::int = 1
     and (resposta->'destino'->'receitaPorAnoCentavos'->>'2026')::bigint = 35000085
     and (resposta->'destino'->'receitaPorAnoCentavos'->>'2025')::bigint = 1000000 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[2] PARIDADE: contagens e somatório lidos do BANCO batem com o arquivo, ao centavo');
  else
    falhas := falhas || ('[2] paridade reprovou: ' || (resposta->'destino')::text);
  end if;

  -- ================= critério 3 · integridade referencial =================
  select count(*) into n
    from public.lancamentos l
    left join public.empresas e on e.id = l.empresa_id
   where e.id is null;
  if n = 0 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[3] nenhum lançamento órfão: as referências foram reescritas pelo id derivado');
  else
    falhas := falhas || format('[3] %s lançamentos órfãos', n);
  end if;

  -- ================= critério 4 · rastreabilidade =================
  select count(*) into n from public.empresas
   where id in (id_a, id_b) and cadastro->>'id_legado' is not null;
  if n = 2 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] cada empresa importada carrega o id_legado: dá para voltar ao registro do arquivo');
  else
    falhas := falhas || '[4] id_legado ausente em alguma empresa importada'::text;
  end if;

  if (select cadastro->>'id_legado' from public.empresas where id = id_a) = 'e_fase07_a' then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] o id novo é DERIVADO do antigo: uuid_do_legado(id_legado) devolve a própria linha');
  else
    falhas := falhas || '[4] o id derivado não corresponde ao id_legado gravado'::text;
  end if;

  -- O cliente recusa id que não tenha forma de UUID (5.4). Um md5 cru passa
  -- no ::uuid do Postgres e é rejeitado pelo app — a empresa existiria no
  -- banco e sumiria da tela.
  if id_a::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[4] o id derivado tem versão e variante válidas — passa no ehUUID() do cliente');
  else
    falhas := falhas || ('[4] id derivado com forma inválida para o app: ' || id_a::text);
  end if;

  -- ================= critério 7 · fechamentos preservados =================
  if exists (
    select 1 from public.lancamentos
     where empresa_id = id_b and ano = 2026 and mes = 0
       and fechado and fechado_por = 'Maria'
       and fechado_em = '2026-02-10T13:00:00Z'::timestamptz
  ) then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[7] competência fechada chegou FECHADA, com data e responsável originais');
  else
    falhas := falhas || '[7] o fechamento não sobreviveu à importação'::text;
  end if;

  -- E continua protegida: importar não abriu um buraco na trava da fase 06.
  begin
    update public.lancamentos set dados = '{"receita":999}'::jsonb
     where empresa_id = id_b and ano = 2026 and mes = 0;
    falhas := falhas || '[7] mês importado como fechado aceitou UPDATE'::text;
  exception when insufficient_privilege then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[7] o mês importado fechado é protegido pela trigger, igual a um fechado pela tela');
  end;

  -- ================= critério 6 · idempotência =================
  resposta2 := public.importar_backup(payload, false, 'fase07-segunda-rodada');

  if (resposta2->>'empresasInseridas')::int = 0
     and (resposta2->>'lancamentosInseridos')::int = 0
     and (resposta2->>'empresasJaExistentes')::int = 3
     and (resposta2->>'lancamentosJaExistentes')::int = 4 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[6] segunda rodada não inseriu nada: a idempotência vem da chave primária derivada');
  else
    falhas := falhas || ('[6] segunda rodada duplicou: ' || resposta2::text);
  end if;

  select count(*) into n from public.lancamentos where empresa_id in (id_a, id_b);
  if n = 4 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[6] o total continua 4 lançamentos depois de importar duas vezes');
  else
    falhas := falhas || format('[6] a base ficou com %s lançamentos (esperado 4)', n);
  end if;

  -- ================= reimportar não desfaz trabalho =================
  -- O backup é mais velho do que o que foi corrigido depois da primeira
  -- rodada. `on conflict do nothing` é o que garante isso; um `do update`
  -- transformaria "rodar de novo por segurança" em perda de trabalho.
  update public.empresas set razao_social = 'PADARIA TESTE 07 (corrigida)' where id = id_a;
  perform public.importar_backup(payload, false, 'fase07-terceira-rodada');
  if (select razao_social from public.empresas where id = id_a) = 'PADARIA TESTE 07 (corrigida)' then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[6] reimportar NÃO sobrescreve o que foi corrigido pela tela desde a primeira rodada');
  else
    falhas := falhas || '[6] a reimportação sobrescreveu a correção feita depois'::text;
  end if;

  -- ================= trilha =================
  select count(*) into n from public.import_log where arquivo like 'fase07-%';
  if n = 4 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[trilha] as 4 rodadas (1 ensaio + 3 importações) ficaram registradas em import_log');
  else
    falhas := falhas || format('[trilha] import_log tem %s linhas, esperadas 4', n);
  end if;

  begin
    update public.import_log set ok = false where arquivo = 'fase07-importacao';
    falhas := falhas || '[trilha] admin conseguiu reescrever o import_log'::text;
  exception when insufficient_privilege then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[trilha] nem o admin altera o import_log: quem importa não reescreve o registro de que importou');
  end;

  perform set_config('request.jwt.claims',
    json_build_object('sub', id_analista, 'role','authenticated')::text, true);
  select count(*) into n from public.import_log where arquivo like 'fase07-%';
  if n = 0 then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[trilha] analista não enxerga o import_log: ele carrega contagens da base inteira');
  else
    falhas := falhas || format('[trilha] analista leu %s linhas do import_log', n);
  end if;

  -- ================= payload malformado =================
  perform set_config('request.jwt.claims',
    json_build_object('sub', id_admin, 'role','authenticated')::text, true);
  begin
    perform public.importar_backup('{"empresas":"nao é lista"}'::jsonb, true, 'fase07-lixo');
    falhas := falhas || 'payload sem lista de empresas foi aceito'::text;
  exception when invalid_parameter_value then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[1] payload malformado é recusado nomeando o problema, não com erro de cast');
  end;
  reset role;

  -- ================= anon =================
  set local role anon;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    perform public.importar_backup(payload, true, 'fase07-anon');
    falhas := falhas || 'anon executou importar_backup'::text;
  -- `when others` aqui deixaria o teste passar por QUALQUER erro — inclusive
  -- um erro de digitação no payload. O código tem de ser o de privilégio.
  exception when insufficient_privilege then
    aprovados := aprovados + 1;
    linhas := linhas || ('ok' || chr(31) ||
      '[seg] anon não executa importar_backup: importar base não é operação de quem não entrou');
  end;
  reset role;

  -- ---------- resumo ----------
  raise notice '';
  if array_length(falhas,1) is null then
    linhas := linhas || ('RESUMO' || chr(31) || format('FASE 07: %s verificações, todas passaram.', aprovados));
    raise notice 'FASE 07: % verificações, todas passaram.', aprovados;
    foreach txt in array linhas loop
      insert into verificacao_fase07(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
  else
    raise notice 'FASE 07: % passaram, % FALHARAM:', aprovados, array_length(falhas,1);
    foreach txt in array falhas loop
      linhas := linhas || ('FALHA' || chr(31) || txt);
      raise notice '  FALHA %', txt;
    end loop;
    foreach txt in array linhas loop
      insert into verificacao_fase07(status,item)
        values (split_part(txt, chr(31), 1), split_part(txt, chr(31), 2));
    end loop;
    raise exception 'Verificação da fase 07 reprovou. Ver as falhas acima.';
  end if;
end $$;

select status, item from verificacao_fase07 order by ordem;

-- ---------- limpeza ----------
delete from public.lancamentos where empresa_id in (
  public.uuid_do_legado('e_fase07_a'),
  public.uuid_do_legado('e_fase07_b'),
  public.uuid_do_legado('e_fase07_c'));
delete from public.empresas where id in (
  public.uuid_do_legado('e_fase07_a'),
  public.uuid_do_legado('e_fase07_b'),
  public.uuid_do_legado('e_fase07_c'));
delete from public.import_log where arquivo like 'fase07-%';
delete from auth.users where email like '%@fase07.local';
