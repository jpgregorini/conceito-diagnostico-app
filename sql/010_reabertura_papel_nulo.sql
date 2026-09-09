-- ============================================================
--  010 — A TRAVA DA 009 NÃO PEGAVA QUEM NÃO TEM PAPEL
--
--  ------------------------------------------------------------
--  O DEFEITO, EM UMA LINHA
--  ------------------------------------------------------------
--  `papel_atual()` devolve NULL quando o usuário não tem linha em
--  `profiles` OU está com `ativo = false`:
--
--      select papel from public.profiles where id = auth.uid() and ativo = true
--
--  E em SQL, `NULL <> 'admin'` não é `true` — é NULL. `if NULL then` não
--  executa. Ou seja: a 009 barrava o analista e deixava passar quem não
--  tinha papel nenhum. A 007 tinha o mesmo furo por outro caminho
--  (`NULL not in ('admin','analista')` também é NULL), então isto NÃO é
--  regressão da 009 — é um defeito que a 009 herdou e que só apareceu
--  porque a trava foi reexaminada.
--
--  ------------------------------------------------------------
--  QUEM CAI NESSE CASO NA PRÁTICA
--  ------------------------------------------------------------
--  O usuário DESATIVADO. `src/auth/session.js` recusa o login dele, mas
--  isso é a tela: um access token emitido antes da desativação continua
--  valendo até expirar, e com ele `auth.uid()` responde normalmente. O
--  administrador desativa a conta achando que fechou a porta, e a pessoa
--  ainda consegue reabrir competência até o token vencer.
--
--  ------------------------------------------------------------
--  A CORREÇÃO
--  ------------------------------------------------------------
--  `is distinct from` compara tratando NULL como valor: NULL is distinct
--  from 'admin' é `true`, e a exceção sobe. NÃO é invenção deste arquivo —
--  é o padrão que a fase 03 já usa em `admin_definir_papel`,
--  `admin_definir_ativo` e `profiles_bloqueia_autopromocao`. As funções de
--  fechamento e exclusão é que ficaram fora dele.
--
--  ------------------------------------------------------------
--  O QUE ESTA MIGRATION NÃO FAZ
--  ------------------------------------------------------------
--  Só corrige `reabrir_competencia`. As outras quatro com o mesmo furo —
--  `fechar_competencia`, `excluir_empresa`, `excluir_lancamento` e
--  `restaurar_empresa` — ficam registradas em docs/10-debitos-conhecidos.md
--  (item 2.7) para o contador decidir. São a mesma linha de correção em
--  cada uma, mas mexer nelas sem pedido é mudar o comportamento de
--  operações que ninguém revisou nesta rodada.
--
--  IDEMPOTENTE: `create or replace` do corpo inteiro.
-- ============================================================

create or replace function public.reabrir_competencia(
  p_lancamento_id uuid,
  p_motivo        text,
  p_versao        timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome  text;
  v_agora timestamptz := now();
  v_lanc  public.lancamentos%rowtype;
begin
  -- 010 — `is distinct from`, não `<>`. Com `<>`, papel NULL (usuário sem
  -- perfil ou DESATIVADO) escapava da trava: NULL <> 'admin' é NULL, e
  -- `if NULL` não executa. Mesmo padrão da fase 03.
  if public.papel_atual() is distinct from 'admin' then
    raise exception 'sem permissão para reabrir competência: reabertura é atribuição do administrador'
      using errcode = '42501';
  end if;

  if length(btrim(coalesce(p_motivo,''))) < 5 then
    raise exception 'reabrir exige uma justificativa de pelo menos 5 caracteres'
      using errcode = '23514';
  end if;

  select * into v_lanc from public.lancamentos
   where id = p_lancamento_id and excluido_em is null;
  if not found then
    return jsonb_build_object('ok', false, 'erro', 'nao_encontrado');
  end if;
  if not v_lanc.fechado then
    return jsonb_build_object('ok', false, 'erro', 'ja_aberto');
  end if;

  select nome into v_nome from public.profiles where id = auth.uid();

  perform set_config('app.fechamento', 'on', true);
  update public.lancamentos
     set fechado     = false,
         fechado_em  = null,
         fechado_por = null
   where id = p_lancamento_id
     and excluido_em is null
     and fechado = true
     and (p_versao is null or atualizado_em = p_versao)
  returning * into v_lanc;
  perform set_config('app.fechamento', 'off', true);

  if v_lanc.id is null then
    return jsonb_build_object('ok', false, 'erro', 'conflito');
  end if;

  insert into public.fechamento_log
    (lancamento_id, empresa_id, ano, mes, acao, em, por, por_id, motivo)
  values
    (v_lanc.id, v_lanc.empresa_id, v_lanc.ano, v_lanc.mes,
     'reaberto', v_agora, coalesce(v_nome,'usuário sem nome'), auth.uid(), btrim(p_motivo));

  return jsonb_build_object(
    'ok', true,
    'versao', v_lanc.atualizado_em,
    'snapshot', v_lanc.tributos_snapshot
  );
end;
$$;

revoke all on function public.reabrir_competencia(uuid, text, timestamptz) from public, anon;
grant execute on function public.reabrir_competencia(uuid, text, timestamptz) to authenticated;

comment on function public.reabrir_competencia(uuid, text, timestamptz) is
  'Reabre uma competência. SÓ ADMIN (009), e a checagem é `is distinct from` '
  'para papel NULL — usuário sem perfil ou desativado — não escapar (010). '
  'Exige justificativa (mínimo 5 caracteres), que vai para '
  'fechamento_log.motivo. NÃO apaga o snapshot: ele fica para comparação '
  'até o próximo fechamento. Executável por `authenticated` DE PROPÓSITO: '
  'a autorização é feita por dentro, para o analista receber 42501 com '
  'texto útil em vez de "function does not exist".';
