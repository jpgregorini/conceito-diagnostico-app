-- ============================================================
--  006 — Exclusão que o analista consegue executar
--  Fase 05, tarefa 5.5 (achado A5). Corrige um furo da fase 03.
--
--  IDEMPOTENTE: pode rodar duas vezes seguidas sem erro.
--
--  TRANSAÇÃO: este arquivo NÃO abre `begin`/`commit`. Quem aplica é que
--  garante a atomicidade — `supabase db push`, o MCP `apply_migration` e o
--  SQL Editor rodam o lote inteiro numa transação só.
-- ============================================================


-- ------------------------------------------------------------
--  O PROBLEMA
--
--  A fase 03 criou o soft delete assim:
--
--    empresas_select  ... using ( papel in ('admin','analista')
--                                 and excluido_em is null )
--    empresas_update  ... using  ( papel in ('admin','analista') )
--                        with check ( papel in ('admin','analista') )
--
--  A intenção declarada era: "analista e admin alteram QUALQUER linha,
--  excluída ou não — é isto que permite desfazer uma exclusão".
--
--  Só que o Postgres, num UPDATE, não verifica apenas o WITH CHECK das
--  policies de UPDATE: a linha NOVA também precisa continuar visível pelas
--  policies de SELECT do mesmo usuário. Marcar `excluido_em` torna a linha
--  invisível para o analista — e o UPDATE inteiro é recusado com
--
--    42501: new row violates row-level security policy for table "empresas"
--
--  O admin não sofre disso porque tem `empresas_select_adm`, que enxerga
--  linha excluída. Ou seja: do jeito que estava, SÓ ADMIN conseguia excluir,
--  e o analista recebia um erro que não explica nada.
--
--  Isso nunca apareceu até agora porque nada no sistema escrevia soft
--  delete: a fase 03 criou a coluna, e é a fase 05 que passou a usá-la.
--
--  Verificado com um caso mínimo isolado, fora das tabelas do app: tabela
--  com policy de SELECT que esconde uma flag e policy de UPDATE liberada —
--  atualizar a flag falha com a mesma mensagem.
--
--  O QUE NÃO FOI FEITO, E POR QUÊ
--
--  Dava para "resolver" deixando o analista enxergar as linhas excluídas.
--  Seria afrouxar a RLS para fazer uma escrita passar: o servidor deixaria
--  de esconder o excluído e a garantia passaria a depender de todo SELECT
--  do cliente lembrar de filtrar. Defesa em profundidade não se troca por
--  conveniência de implementação.
--
--  A SOLUÇÃO
--
--  Exclusão deixa de ser um UPDATE genérico e vira operação NOMEADA, em
--  função `security definer` com a checagem de papel dentro. Ganhos além de
--  destravar o analista:
--
--    - a empresa e os lançamentos dela caem na MESMA transação; pelo
--      caminho antigo eram dois requests, e falhar no segundo deixava
--      lançamento órfão visível;
--    - a trava otimista da fase 05 (A6) é aplicada no servidor, não por
--      composição de filtros no cliente;
--    - a fase 06 tem onde pendurar a trilha de auditoria, sem procurar
--      todos os lugares que marcam `excluido_em`.
-- ------------------------------------------------------------


-- ------------------------------------------------------------
--  excluir_empresa — analista e admin
--
--  `p_versao` é o `atualizado_em` que o cliente carregou. Quando vem null a
--  checagem é dispensada (usado só em caminhos sem edição concorrente
--  possível, como descartar a empresa em branco recém-criada).
--
--  Devolve o número de empresas marcadas: 0 significa CONFLITO — alguém
--  gravou entre a carga e a exclusão — e é assim que o app distingue
--  conflito de erro.
-- ------------------------------------------------------------
create or replace function public.excluir_empresa(
  p_id uuid,
  p_versao timestamptz default null
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
  agora timestamptz := now();
begin
  -- A função roda com os privilégios do dono, então a autorização precisa
  -- ser explícita aqui dentro. Sem esta linha, `security definer` viraria
  -- exatamente o tipo de escalada que a fase 03 fechou.
  if public.papel_atual() not in ('admin','analista') then
    raise exception 'sem permissão para excluir empresa'
      using errcode = '42501';
  end if;

  update public.empresas
     set excluido_em = agora
   where id = p_id
     and excluido_em is null
     and (p_versao is null or atualizado_em = p_versao);
  get diagnostics n = ROW_COUNT;

  if n = 0 then
    return 0;   -- conflito de versão, ou já estava excluída
  end if;

  -- Junto, na mesma transação: lançamento órfão visível é pior do que
  -- nenhuma exclusão.
  update public.lancamentos
     set excluido_em = agora
   where empresa_id = p_id
     and excluido_em is null;

  return n;
end;
$$;


-- ------------------------------------------------------------
--  excluir_lancamento — analista e admin
-- ------------------------------------------------------------
create or replace function public.excluir_lancamento(
  p_id uuid,
  p_versao timestamptz default null
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  if public.papel_atual() not in ('admin','analista') then
    raise exception 'sem permissão para excluir lançamento'
      using errcode = '42501';
  end if;

  update public.lancamentos
     set excluido_em = now()
   where id = p_id
     and excluido_em is null
     and (p_versao is null or atualizado_em = p_versao);
  get diagnostics n = ROW_COUNT;
  return n;
end;
$$;


-- ------------------------------------------------------------
--  restaurar_empresa — SÓ ADMIN
--
--  Restaurar não sofre do problema acima (a linha volta a ser visível), e
--  pelo caminho genérico o analista conseguiria desfazer a exclusão de
--  qualquer um. Como restaurar é operação de correção, e não de rotina,
--  fica com o admin — que é quem enxerga o excluído para escolher.
-- ------------------------------------------------------------
create or replace function public.restaurar_empresa(p_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  if public.papel_atual() <> 'admin' then
    raise exception 'só o administrador restaura empresa excluída'
      using errcode = '42501';
  end if;

  update public.empresas set excluido_em = null where id = p_id;
  get diagnostics n = ROW_COUNT;
  if n = 0 then
    return 0;
  end if;

  update public.lancamentos set excluido_em = null where empresa_id = p_id;
  return n;
end;
$$;


-- ------------------------------------------------------------
--  Privilégios
--
--  `anon` fica de fora: excluir dado do escritório não é operação de quem
--  não fez login. `public` também — o default do Postgres concederia a
--  todo mundo.
-- ------------------------------------------------------------
revoke all on function public.excluir_empresa(uuid, timestamptz)    from public, anon;
revoke all on function public.excluir_lancamento(uuid, timestamptz) from public, anon;
revoke all on function public.restaurar_empresa(uuid)               from public, anon;

grant execute on function public.excluir_empresa(uuid, timestamptz)    to authenticated;
grant execute on function public.excluir_lancamento(uuid, timestamptz) to authenticated;
grant execute on function public.restaurar_empresa(uuid)               to authenticated;

-- Os três aparecem no advisor da Supabase como
-- "Signed-In Users Can Execute SECURITY DEFINER Function". É INTENCIONAL e é
-- o mesmo caso de `admin_definir_papel` na fase 03: a função É a API, e a
-- autorização é feita dentro dela. O comentário fica registrado para quem
-- ler o relatório do advisor não tratar como pendência.
comment on function public.excluir_empresa(uuid, timestamptz) is
  'Soft delete de empresa e dos lançamentos dela, na mesma transação. '
  'Devolve 0 quando a versão informada não confere — é o conflito do A6. '
  'Existe como função porque um UPDATE direto é recusado pela RLS: a linha '
  'nova ficaria invisível ao analista que a excluiu.';

comment on function public.excluir_lancamento(uuid, timestamptz) is
  'Soft delete de uma competência. Devolve 0 quando a versão não confere. '
  'Executável por `authenticated` DE PROPÓSITO: a autorização é feita dentro '
  'da função, que exige papel_atual() em (admin, analista).';
comment on function public.restaurar_empresa(uuid) is
  'Desfaz a exclusão de uma empresa e dos lançamentos dela. Executável por '
  '`authenticated` DE PROPÓSITO: a função exige papel_atual()=admin — só '
  'quem enxerga linha excluída tem como escolher o que restaurar.';
