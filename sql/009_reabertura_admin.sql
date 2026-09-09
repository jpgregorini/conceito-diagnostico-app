-- ============================================================
--  009 — REABRIR COMPETÊNCIA VIRA ATO DE ADMINISTRADOR
--
--  Feedback do escritório depois da fase 08: fechar é rotina de analista,
--  reabrir não é.
--
--  POR QUE AS DUAS AÇÕES SE SEPARAM. Fechar é o fim natural do trabalho do
--  mês: some para frente, não desfaz nada. Reabrir é o oposto — devolve à
--  edição um mês já auditado e, por causa da cadeia de ICMS (6.6), muda o
--  saldo credor de TODOS os meses seguintes, que podem estar na mão de outra
--  pessoa naquele momento. Com 10-15 analistas, quem desfaz precisa ser quem
--  responde pelo estrago.
--
--  `fechar_competencia()` NÃO é tocada aqui: continua aceitando
--  ('admin','analista'). A migration mexe numa função só.
--
--  IDEMPOTENTE. É um `create or replace` do corpo inteiro da função —
--  rodar duas vezes deixa o mesmo resultado. O corpo abaixo é o da 007
--  verbatim, com uma única linha diferente (o `if` de autorização) e o
--  comentário atualizado; foi copiado inteiro porque `create or replace
--  function` não aceita alterar só um trecho.
--
--  O QUE ESTA MIGRATION NÃO FAZ. Não mexe em RLS: `lancamentos` continua
--  gravável por analista, e é a trigger `lanc_protege_fechado` (007) que
--  impede alterar um mês fechado. A trava de reabertura vive DENTRO da
--  função porque a função é a única porta — `authenticated` não tem UPDATE
--  na coluna `fechado`.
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
  -- 009 — ERA ('admin','analista'). Analista fecha; só admin desfaz.
  -- `security definer` roda com os privilégios do dono, então esta linha é
  -- a autorização inteira: sem ela, a função seria a escalada de privilégio.
  if public.papel_atual() <> 'admin' then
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

-- ------------------------------------------------------------
--  Privilégios
--
--  `create or replace` PRESERVA os grants existentes, mas repetir os da 007
--  torna esta migration autossuficiente: quem lê só este arquivo enxerga o
--  estado final sem abrir a 007.
--
--  `authenticated` mantém o EXECUTE. Não é descuido: negar aqui devolveria
--  "function does not exist" ao analista, que é a mensagem errada. Quem
--  recusa é o `if` lá dentro, com 42501 e um texto que diz a quem pedir.
-- ------------------------------------------------------------
revoke all on function public.reabrir_competencia(uuid, text, timestamptz) from public, anon;
grant execute on function public.reabrir_competencia(uuid, text, timestamptz) to authenticated;

comment on function public.reabrir_competencia(uuid, text, timestamptz) is
  'Reabre uma competência. SÓ ADMIN (009): fechar é rotina de analista, '
  'desfazer não é — reabrir muda a cadeia de ICMS dos meses seguintes. '
  'Exige justificativa (mínimo 5 caracteres), que vai para '
  'fechamento_log.motivo. NÃO apaga o snapshot: ele fica para comparação '
  'até o próximo fechamento. Executável por `authenticated` DE PROPÓSITO: '
  'exige papel_atual() = admin por dentro, para o analista receber 42501 '
  'com texto útil em vez de "function does not exist".';
