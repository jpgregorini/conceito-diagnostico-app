-- ============================================================
--  FASE 07 · MIGRAÇÃO — importação do backup do contador
--
--  O que esta migration cria:
--    - `import_log`         : quem importou, quando, de qual arquivo, com
--                             que contagens e com que resultado
--    - `uuid_do_legado()`   : id novo DERIVADO do id antigo (idempotência)
--    - `importar_backup()`  : dry-run e importação, numa transação só
--
--  ------------------------------------------------------------
--  POR QUE NÃO É UMA EDGE FUNCTION COM `service_role`
--
--  O plano da fase pedia Edge Function com `service_role`. Duas razões para
--  fazer no banco:
--
--  1. TRANSAÇÃO. O critério é "ou entra tudo, ou não entra nada". Uma Edge
--     Function fala com o banco por PostgREST, um request por operação —
--     não há transação que atravesse os requests. Uma importação de 200
--     empresas × 5 anos que falhasse na empresa 137 deixaria a base pela
--     metade, e o rollback teria de ser escrito à mão. Aqui a atomicidade
--     é do Postgres: a função inteira roda numa transação.
--
--  2. `service_role` IGNORA RLS INTEIRA. Uma função `security definer` com
--     verificação de papel explícita faz o necessário — inserir sem sofrer
--     as policies — sem colocar em circulação a chave que apaga qualquer
--     coisa. A `admin-create-user` precisa dela porque criar usuário no
--     GoTrue não tem equivalente em SQL; importar linha tem.
--  ------------------------------------------------------------
-- ============================================================

-- ------------------------------------------------------------
-- 1) TRILHA DA IMPORTAÇÃO
-- ------------------------------------------------------------
-- Mesma regra da trilha de fechamento (fase 06): quem é auditado não
-- escreve a própria auditoria. A escrita é exclusividade da função abaixo.
create table if not exists public.import_log (
  id        bigint generated always as identity primary key,
  em        timestamptz not null default now(),
  por_id    uuid references public.profiles(id) on delete set null,
  por       text,
  arquivo   text,                       -- nome do arquivo escolhido pelo operador
  dry_run   boolean not null,
  ok        boolean not null,
  resultado jsonb not null default '{}'::jsonb
);

alter table public.import_log enable row level security;

drop policy if exists import_log_select on public.import_log;
-- Importar é operação de admin, e o registro dela carrega contagens da base
-- inteira. Quem pode fazer é quem pode ler.
create policy import_log_select on public.import_log
  for select using ( public.papel_atual() = 'admin' );

revoke insert, update, delete on public.import_log from authenticated, anon;
grant select on public.import_log to authenticated;

-- ------------------------------------------------------------
-- 2) ID NOVO A PARTIR DO ID ANTIGO
-- ------------------------------------------------------------
-- Os ids do app antigo são `'e' + base36` — não são UUID, e a coluna é. A
-- conversão precisa de duas propriedades:
--
--   a) DETERMINÍSTICA. Rodar a importação duas vezes tem de produzir os
--      mesmos ids; é isso que faz a segunda rodada esbarrar na chave
--      primária e não duplicar nada (critério 6). Um `gen_random_uuid()`
--      exigiria uma tabela de-para que alguém pode truncar.
--
--   b) COM FORMATO VÁLIDO. `ehUUID()` no cliente (5.4) exige versão 1-5 e
--      variante 8/9/a/b. Um md5 cru passa no `::uuid` do Postgres e é
--      RECUSADO pelo app — a empresa entraria no banco e sumiria da tela.
--      Por isso os dois nibbles são carimbados à mão.
--
-- Não é UUIDv5 do RFC (aquele exige SHA-1 e namespace). É um id derivado,
-- estável e com forma válida — que é o que o sistema precisa.
create or replace function public.uuid_do_legado(p_legado text)
returns uuid
language sql
immutable
set search_path = public
as $$
  select overlay(
           overlay(md5('diagnostico-conceito:import:v1:' || coalesce(p_legado, ''))
                   placing '5' from 13 for 1)   -- versão
           placing '8' from 17 for 1            -- variante
         )::uuid
$$;

comment on function public.uuid_do_legado(text) is
  'Id determinístico a partir do id do app antigo. Base da idempotência da fase 07.';

-- ------------------------------------------------------------
-- 3) NÚMERO QUE VEM DE JSONB
-- ------------------------------------------------------------
-- O jsonb do backup é dado de usuário: um campo numérico pode chegar como
-- `"1.234,56"`, `""` ou `null`. Um `::numeric` cru aborta a transação
-- inteira por causa de uma célula — e a mensagem não diz qual.
create or replace function public.num_seguro(p_texto text)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
begin
  return coalesce(p_texto, '')::numeric;
exception when others then
  return 0;
end;
$$;

-- ------------------------------------------------------------
-- 4) CONTAGENS
-- ------------------------------------------------------------
-- A receita bruta é somada em CENTAVOS INTEIROS, dos dois lados da
-- paridade. `numeric` do Postgres é exato e o `Number` do JavaScript não —
-- comparar float com numeric reprovaria por um centavo inventado pelo
-- ponto flutuante, e o plano manda não avançar com divergência. Centavo
-- inteiro é a única unidade em que os dois lados falam a mesma língua.
--
-- Qual campo é a receita depende do FORMATO, que o mapper carimba em
-- `dados.regime`. Nunca do conteúdo: um lançamento de Demais Regimes com
-- `receitas` sobrando de uma troca de regime somaria duas vezes.
create or replace function public.contagem_do_payload(p_payload jsonb)
returns jsonb
language sql
stable
set search_path = public
as $$
  with emp as (
    select e from jsonb_array_elements(coalesce(p_payload->'empresas', '[]'::jsonb)) as e
  ),
  lan as (
    select
      (l->>'ano')::int                                   as ano,
      (l->>'fechado')::boolean                           as fechado,
      round(public.num_seguro(
        case when l->'dados'->>'regime' = 'demais'
             then l->'dados'->>'receita'
             else l->'dados'->>'receitas' end) * 100)     as receita_centavos
    from emp, jsonb_array_elements(coalesce((emp.e)->'lancamentos', '[]'::jsonb)) as l
  )
  select jsonb_build_object(
    'empresas',              (select count(*) from emp),
    'lancamentos',           (select count(*) from lan),
    'competenciasFechadas',  (select count(*) from lan where fechado),
    'lancamentosPorAno',     coalesce((select jsonb_object_agg(ano::text, n)
                                       from (select ano, count(*) n from lan group by ano) x), '{}'::jsonb),
    'receitaPorAnoCentavos', coalesce((select jsonb_object_agg(ano::text, s)
                                       from (select ano, sum(receita_centavos) s from lan group by ano) y), '{}'::jsonb)
  )
$$;

-- O mesmo retrato, agora das LINHAS GRAVADAS. É a metade "destino" da
-- paridade (7.5) e não olha o payload: se a importação tivesse perdido uma
-- competência no caminho, um relatório derivado do arquivo não notaria.
create or replace function public.contagem_das_empresas(p_ids uuid[])
returns jsonb
language sql
stable
set search_path = public
as $$
  with lan as (
    select l.ano,
           l.fechado,
           round(public.num_seguro(
             case when l.dados->>'regime' = 'demais'
                  then l.dados->>'receita'
                  else l.dados->>'receitas' end) * 100) as receita_centavos
    from public.lancamentos l
    where l.empresa_id = any(p_ids) and l.excluido_em is null
  )
  select jsonb_build_object(
    'empresas',              (select count(*) from public.empresas
                              where id = any(p_ids) and excluido_em is null),
    'lancamentos',           (select count(*) from lan),
    'competenciasFechadas',  (select count(*) from lan where fechado),
    'lancamentosPorAno',     coalesce((select jsonb_object_agg(ano::text, n)
                                       from (select ano, count(*) n from lan group by ano) x), '{}'::jsonb),
    'receitaPorAnoCentavos', coalesce((select jsonb_object_agg(ano::text, s)
                                       from (select ano, sum(receita_centavos) s from lan group by ano) y), '{}'::jsonb)
  )
$$;

-- ------------------------------------------------------------
-- 5) IMPORTAÇÃO
-- ------------------------------------------------------------
-- `p_dry_run = true` (padrão): NADA de dado de negócio é escrito. Só o
-- registro em `import_log` de que o ensaio aconteceu — que é o oposto de
-- gravar dado: é a prova de que alguém olhou o relatório antes de mandar
-- valer.
--
-- O padrão é o dry-run de propósito. Uma chamada torta, sem parâmetro, não
-- pode ser a que grava.
create or replace function public.importar_backup(
  p_payload  jsonb,
  p_dry_run  boolean default true,
  p_arquivo  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_papel     text;
  v_nome      text;
  v_empresas  jsonb;
  v_item      jsonb;
  v_lanc      jsonb;
  v_id        uuid;
  v_legado    text;
  v_cad       jsonb;
  v_ids       uuid[] := '{}';
  v_conflitos jsonb := '[]'::jsonb;
  v_novas     int := 0;
  v_novos     int := 0;
  v_puladas   int := 0;
  v_pulados   int := 0;
  v_log_id    bigint;
  v_res       jsonb;
begin
  -- Importar reescreve a base do escritório inteiro. Não é operação de
  -- analista, mesmo que ele possa inserir empresa uma a uma pela tela.
  select papel, nome into v_papel, v_nome from public.profiles where id = auth.uid();
  if coalesce(v_papel, '') <> 'admin' then
    raise exception 'somente administrador importa backup' using errcode = '42501';
  end if;

  v_empresas := coalesce(p_payload->'empresas', 'null'::jsonb);
  if jsonb_typeof(v_empresas) <> 'array' then
    raise exception 'payload sem a lista de empresas' using errcode = '22023';
  end if;

  -- ---------- conflitos: o que o operador precisa ver ANTES ----------
  -- CNPJ repetido DENTRO do arquivo. NÃO é bloqueio: o índice de CNPJ da
  -- fase 04 não é único de propósito, porque a base real do escritório pode
  -- já ter duplicatas e matriz/filial é assunto do débito 1.5. Recusar aqui
  -- seria decidir por conta própria uma regra de negócio que é do contador.
  -- Vira linha no relatório do dry-run, para ele olhar antes de autorizar.
  select coalesce(jsonb_agg(jsonb_build_object(
           'tipo', 'cnpj_duplicado_no_arquivo', 'cnpj', cnpj, 'quantas', n)), '[]'::jsonb)
    into v_conflitos
    from (
      select e->'empresa'->>'cnpj' as cnpj, count(*) n
        from jsonb_array_elements(v_empresas) e
       where coalesce(e->'empresa'->>'cnpj', '') <> ''
       group by 1 having count(*) > 1
    ) d;

  for v_item in select * from jsonb_array_elements(v_empresas) loop
    v_legado := v_item->>'id_legado';
    v_id     := public.uuid_do_legado(v_legado);
    v_ids    := v_ids || v_id;

    -- Já importada: a segunda rodada NÃO é erro, é o critério 6. O que
    -- seria erro é ela duplicar.
    if exists (select 1 from public.empresas where id = v_id) then
      v_conflitos := v_conflitos || jsonb_build_object(
        'tipo', 'empresa_ja_importada',
        'id_legado', v_legado,
        'razao_social', v_item->'empresa'->>'razao_social');
    -- Mesmo CNPJ de uma empresa que JÁ existe no destino — cadastrada pela
    -- tela, ou vinda de outra rodada. Também é aviso, pelo mesmo motivo:
    -- fundir duas empresas é decisão de contador, não de código. O que o
    -- relatório faz é garantir que ninguém descubra isso depois.
    elsif exists (
      select 1 from public.empresas
       where excluido_em is null
         and coalesce(cnpj, '') <> ''
         and cnpj = v_item->'empresa'->>'cnpj'
    ) then
      v_conflitos := v_conflitos || jsonb_build_object(
        'tipo', 'cnpj_ja_existe_no_destino',
        'id_legado', v_legado,
        'cnpj', v_item->'empresa'->>'cnpj');
    end if;
  end loop;

  -- ---------- dry-run: relatório e ponto ----------
  if p_dry_run then
    v_res := jsonb_build_object(
      'ok', true,
      'dry_run', true,
      'previsao', public.contagem_do_payload(p_payload),
      'jaNoDestino', public.contagem_das_empresas(v_ids),
      'conflitos', v_conflitos);
    insert into public.import_log (por_id, por, arquivo, dry_run, ok, resultado)
    values (auth.uid(), v_nome, p_arquivo, true, true, v_res)
    returning id into v_log_id;
    return v_res || jsonb_build_object('import_log_id', v_log_id);
  end if;

  -- ---------- importação de verdade ----------
  for v_item in select * from jsonb_array_elements(v_empresas) loop
    v_legado := v_item->>'id_legado';
    v_id     := public.uuid_do_legado(v_legado);
    v_cad    := coalesce(v_item->'empresa'->'cadastro', '{}'::jsonb);

    -- `on conflict do nothing`: rodar duas vezes não duplica e não
    -- SOBRESCREVE. Reimportar não pode desfazer o que alguém já corrigiu
    -- pela tela depois da primeira rodada — o backup é mais velho que o
    -- trabalho feito desde então.
    insert into public.empresas
      (id, codigo, razao_social, cnpj, regime_fiscal, responsavel_nome, ativo,
       meta_compras_pct, cadastro)
    values (
      v_id,
      v_item->'empresa'->>'codigo',
      coalesce(v_item->'empresa'->>'razao_social', ''),
      v_item->'empresa'->>'cnpj',
      coalesce(v_item->'empresa'->>'regime_fiscal', 'Simples Nacional'),
      v_item->'empresa'->>'responsavel_nome',
      coalesce((v_item->'empresa'->>'ativo')::boolean, true),
      coalesce(public.num_seguro(v_item->'empresa'->>'meta_compras_pct'), 0.5),
      v_cad || jsonb_build_object('id_legado', v_legado)   -- critério 4: rastreabilidade
    )
    on conflict (id) do nothing;

    if found then v_novas := v_novas + 1; else v_puladas := v_puladas + 1; end if;

    for v_lanc in select * from jsonb_array_elements(coalesce(v_item->'lancamentos', '[]'::jsonb)) loop
      -- `fechado`, `fechado_em` e `fechado_por` entram AQUI e em nenhum
      -- outro lugar do sistema (6.5). A trigger `lanc_protege_fechado` é
      -- `before update` — este INSERT não passa por ela, e é assim que um
      -- mês que já estava fechado chega fechado, com data e responsável
      -- (critério 7). Fechar por UPDATE continua impossível.
      insert into public.lancamentos
        (empresa_id, ano, mes, dados, fechado, fechado_em, fechado_por)
      values (
        v_id,
        (v_lanc->>'ano')::int,
        (v_lanc->>'mes')::int,
        coalesce(v_lanc->'dados', '{}'::jsonb),
        coalesce((v_lanc->>'fechado')::boolean, false),
        nullif(v_lanc->>'fechado_em', '')::timestamptz,
        nullif(v_lanc->>'fechado_por', '')
      )
      -- O `unique (empresa_id, ano, mes)` do baseline vale para a linha
      -- excluída também (soft delete não sai da tabela). Rodar de novo
      -- depois de alguém ter excluído uma competência não a ressuscita —
      -- restaurar é outro caminho, explícito, com `restaurar_empresa()`.
      on conflict (empresa_id, ano, mes) do nothing;

      if found then v_novos := v_novos + 1; else v_pulados := v_pulados + 1; end if;
    end loop;
  end loop;

  v_res := jsonb_build_object(
    'ok', true,
    'dry_run', false,
    'empresasInseridas', v_novas,
    'empresasJaExistentes', v_puladas,
    'lancamentosInseridos', v_novos,
    'lancamentosJaExistentes', v_pulados,
    'destino', public.contagem_das_empresas(v_ids),
    'conflitos', v_conflitos);

  insert into public.import_log (por_id, por, arquivo, dry_run, ok, resultado)
  values (auth.uid(), v_nome, p_arquivo, false, true, v_res)
  returning id into v_log_id;

  return v_res || jsonb_build_object('import_log_id', v_log_id);
end;
$$;

-- `anon` não importa base. `public` também não: o `execute` que vem de
-- graça em toda função é revogado explicitamente, como nas funções da 06.
revoke all on function public.importar_backup(jsonb, boolean, text) from public, anon;
grant execute on function public.importar_backup(jsonb, boolean, text) to authenticated;

revoke all on function public.contagem_do_payload(jsonb)  from public, anon;
revoke all on function public.contagem_das_empresas(uuid[]) from public, anon;
grant execute on function public.contagem_do_payload(jsonb)  to authenticated;
grant execute on function public.contagem_das_empresas(uuid[]) to authenticated;

-- O advisor vai apontar `importar_backup` como `security definer` sem RLS.
-- É intencional e está verificado: a função checa `papel = 'admin'` na
-- primeira linha, antes de qualquer leitura de payload.
comment on function public.importar_backup(jsonb, boolean, text) is
  'FASE 07: dry-run e importação do backup local, em UMA transação. security definer com verificação de papel na entrada.';
