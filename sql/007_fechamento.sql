-- ============================================================
--  007 — Fechamento com valor probatório
--  Fase 06, tarefas 6.1, 6.2, 6.3 e 6.5.
--
--  O plano chamava este arquivo de `005_fechamento_log.sql`. Os números 005
--  e 006 já tinham sido gastos (`005_lint_endpoints`, `006_exclusao`), e
--  renumerar migration aplicada é pior do que a numeração ficar fora do
--  texto do plano. O nome mudou; o conteúdo é o que a fase 06 pediu.
--
--  IDEMPOTENTE: pode rodar duas vezes seguidas sem erro.
--
--  TRANSAÇÃO: este arquivo NÃO abre `begin`/`commit`. Quem aplica é que
--  garante a atomicidade — `supabase db push`, o MCP `apply_migration` e o
--  SQL Editor rodam o lote inteiro numa transação só.
-- ============================================================


-- ------------------------------------------------------------
--  O PROBLEMA (fase 06, os três defeitos que se reforçam)
--
--  1. A tabela `fechamento_log` existe desde a 001 e NADA escreve nela. A
--     trilha real vivia num array dentro do jsonb do próprio lançamento —
--     quer dizer, dentro do dado que ela deveria auditar.
--
--  2. O passado é reescrevível. Os 7 impostos de Demais Regimes não são
--     persistidos: `drCalc` os recalcula na hora a partir da carga
--     tributária e da tabela GLOBAL de alíquotas. Mudar uma alíquota hoje
--     muda o DRE de todo mês já fechado, sem trilha e sem aviso.
--
--  3. Competência fechada era somente-leitura só na TELA. Com a fonte da
--     verdade no servidor, `fieldset disabled` não é bloqueio: é sugestão.
--
--  Para um escritório de contabilidade, os três juntos significam que o
--  fechamento não prova nada.
-- ------------------------------------------------------------


-- ------------------------------------------------------------
--  6.1 — Snapshot de alíquotas
--
--  Congela, no instante do fechamento, a tabela de alíquotas vigente. O DRE
--  de uma competência fechada passa a ser reproduzível: recalcula pelo
--  snapshot, não pelo que estiver valendo hoje.
--
--  Formato: `[{"nome":"PIS","aliquota":0.0165}, ...]` — o MESMO formato de
--  `db.config.impostos`, que é o que `impostosCalc()` recebe. Guardar no
--  formato de consumo evita uma conversão no meio do cálculo fiscal.
--
--  Quem monta o snapshot é o SERVIDOR, dentro de `fechar_competencia()`.
--  Aceitar o snapshot do cliente seria deixar quem fecha escolher por quais
--  alíquotas o mês dele será auditado.
-- ------------------------------------------------------------
alter table public.lancamentos
  add column if not exists tributos_snapshot jsonb;

comment on column public.lancamentos.tributos_snapshot is
  'Alíquotas vigentes no instante do fechamento, no formato de db.config.impostos. '
  'Escrito só por fechar_competencia(). Reabrir NÃO apaga: o snapshot antigo '
  'continua disponível para comparação até o próximo fechamento sobrescrevê-lo. '
  'NULL = competência fechada antes da fase 06 (a tela marca "sem snapshot").';


-- ------------------------------------------------------------
--  6.2 / 6.3 — O log ganha motivo e passa a se sustentar sozinho
--
--  `empresa_id`, `ano` e `mes` são DENORMALIZADOS de propósito. A tela de
--  auditoria filtra por empresa e por período; buscar isso por join com
--  `lancamentos` faria a trilha herdar a RLS da outra tabela — e um evento
--  de uma empresa excluída (`excluido_em`) sumiria do relatório. Trilha que
--  desaparece quando o auditado apaga o registro não é trilha.
--
--  Pelo mesmo motivo o FK deixa de ser `on delete cascade`: apagar de
--  verdade um lançamento não pode apagar a história de quem o fechou.
-- ------------------------------------------------------------
alter table public.fechamento_log
  add column if not exists motivo     text,
  add column if not exists empresa_id uuid references public.empresas(id) on delete set null,
  add column if not exists ano        int,
  add column if not exists mes        int;

alter table public.fechamento_log
  drop constraint if exists fechamento_log_lancamento_id_fkey;
alter table public.fechamento_log
  add  constraint fechamento_log_lancamento_id_fkey
       foreign key (lancamento_id) references public.lancamentos(id) on delete set null;

-- 6.3 — reabrir exige justificativa. A checagem também vive na função, com
-- mensagem em português; esta constraint é a garantia de que nenhum caminho
-- futuro grave uma reabertura sem motivo.
alter table public.fechamento_log
  drop constraint if exists fechamento_log_motivo_na_reabertura;
alter table public.fechamento_log
  add  constraint fechamento_log_motivo_na_reabertura
       check ( acao <> 'reaberto' or length(btrim(coalesce(motivo,''))) >= 5 );

create index if not exists idx_log_lancamento on public.fechamento_log(lancamento_id);
create index if not exists idx_log_empresa_em on public.fechamento_log(empresa_id, em desc);
create index if not exists idx_log_em         on public.fechamento_log(em desc);

comment on table public.fechamento_log is
  'Trilha de fechamento e reabertura. Só é ESCRITA por fechar_competencia() e '
  'reabrir_competencia() — `authenticated` tem apenas SELECT. Um log que o '
  'auditado pode reescrever não prova nada.';


-- ------------------------------------------------------------
--  A trilha vira somente-leitura para quem usa o sistema
--
--  A policy `log_all` da 001 era `for all`: qualquer analista podia dar
--  UPDATE ou DELETE na própria trilha pelo PostgREST. Substituída por
--  SELECT. A escrita passa a ser exclusividade das duas funções abaixo, que
--  são `security definer` e por isso não esbarram na RLS.
-- ------------------------------------------------------------
drop policy if exists log_all    on public.fechamento_log;
drop policy if exists log_select on public.fechamento_log;
create policy log_select on public.fechamento_log
  for select using ( public.papel_atual() in ('admin','analista') );

revoke insert, update, delete on public.fechamento_log from authenticated, anon;
grant  select                 on public.fechamento_log to   authenticated;


-- ------------------------------------------------------------
--  6.5 — Bloqueio de escrita em competência fechada, NO BANCO
--
--  A trigger recusa, para qualquer caminho que não seja as funções desta
--  migration:
--    - alterar `dados` de um lançamento fechado;
--    - mexer em `fechado` / `fechado_em` / `fechado_por` na mão;
--    - sobrescrever ou apagar o snapshot.
--
--  COMO A EXCEÇÃO DA REABERTURA É FEITA. As funções marcam a transação com
--  `set_config('app.fechamento','on',true)` — `true` = LOCAL, morre junto
--  com a transação. A trigger só libera quando esse sinal está ligado.
--  Alternativa descartada: reconhecer a transição pelo formato do UPDATE
--  (`old.fechado and not new.fechado`). Seria uma porta aberta: bastaria o
--  cliente mandar `fechado=false` junto com o `dados` novo para editar um
--  mês fechado em uma tacada.
--
--  `excluido_em` continua livre: a exclusão (006) marca lançamento fechado
--  sem tocar em `dados`, e impedir isso quebraria a exclusão de empresa.
-- ------------------------------------------------------------
create or replace function public.lanc_protege_fechado()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(current_setting('app.fechamento', true), '') = 'on' then
    return new;   -- estamos dentro de fechar_competencia/reabrir_competencia
  end if;

  if new.fechado    is distinct from old.fechado
     or new.fechado_em  is distinct from old.fechado_em
     or new.fechado_por is distinct from old.fechado_por then
    raise exception 'o estado de fechamento só muda por fechar_competencia() ou reabrir_competencia()'
      using errcode = '42501';
  end if;

  if old.fechado and (new.dados is distinct from old.dados) then
    raise exception 'competência FECHADA: reabra antes de alterar os valores'
      using errcode = '42501';
  end if;

  -- Preservado em silêncio, não recusado: o UPDATE normal do app nem cita a
  -- coluna, e recusar transformaria um cliente malicioso em erro para todo
  -- mundo. O que importa é que o snapshot NÃO possa ser trocado por fora.
  new.tributos_snapshot := old.tributos_snapshot;
  return new;
end;
$$;

drop trigger if exists trg_lanc_protege_fechado on public.lancamentos;
create trigger trg_lanc_protege_fechado
  before update on public.lancamentos
  for each row execute function public.lanc_protege_fechado();


-- ------------------------------------------------------------
--  fechar_competencia
--
--  Faz as três coisas na MESMA transação: muda o estado, congela as
--  alíquotas e grava a trilha. É o "se o log falhar, o fechamento falha" da
--  tarefa 6.2 — não uma sequência de requests que pode parar no meio.
--
--  `p_versao` é o `atualizado_em` que o cliente carregou (A6). Zero linhas
--  afetadas = outra pessoa gravou antes, e a resposta é `ok:false`, nunca
--  sobrescrever.
--
--  Devolve jsonb porque o app precisa do carimbo NOVO de volta: sem ele, a
--  gravação seguinte acusaria conflito da tela consigo mesma.
-- ------------------------------------------------------------
create or replace function public.fechar_competencia(
  p_lancamento_id uuid,
  p_versao        timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_snapshot jsonb;
  v_nome     text;
  v_agora    timestamptz := now();
  v_lanc     public.lancamentos%rowtype;
begin
  -- `security definer` roda com os privilégios do dono: a autorização precisa
  -- ser explícita aqui dentro, senão a função vira a escalada que a fase 03
  -- fechou.
  if public.papel_atual() not in ('admin','analista') then
    raise exception 'sem permissão para fechar competência' using errcode = '42501';
  end if;

  select * into v_lanc from public.lancamentos
   where id = p_lancamento_id and excluido_em is null;
  if not found then
    return jsonb_build_object('ok', false, 'erro', 'nao_encontrado');
  end if;
  if v_lanc.fechado then
    return jsonb_build_object('ok', false, 'erro', 'ja_fechado');
  end if;

  -- 6.1 — o snapshot é montado AQUI, das vigências abertas. `order by nome`
  -- para o jsonb sair estável: snapshot que muda de ordem sozinho é ruído
  -- em qualquer comparação futura.
  select coalesce(jsonb_agg(jsonb_build_object('nome', nome, 'aliquota', aliquota)
                            order by nome), '[]'::jsonb)
    into v_snapshot
    from public.config_tributos
   where vigencia_fim is null;

  -- O nome é resolvido AGORA e gravado junto. Se o usuário for desativado ou
  -- renomeado depois, o log continua legível — `por_id` é quem mantém o
  -- vínculo com a identidade real.
  select nome into v_nome from public.profiles where id = auth.uid();

  perform set_config('app.fechamento', 'on', true);
  update public.lancamentos
     set fechado           = true,
         fechado_em        = v_agora,
         fechado_por       = coalesce(v_nome, 'usuário sem nome'),
         tributos_snapshot = v_snapshot
   where id = p_lancamento_id
     and excluido_em is null
     and fechado = false
     and (p_versao is null or atualizado_em = p_versao)
  returning * into v_lanc;
  perform set_config('app.fechamento', 'off', true);

  if v_lanc.id is null then
    return jsonb_build_object('ok', false, 'erro', 'conflito');
  end if;

  insert into public.fechamento_log
    (lancamento_id, empresa_id, ano, mes, acao, em, por, por_id)
  values
    (v_lanc.id, v_lanc.empresa_id, v_lanc.ano, v_lanc.mes,
     'fechado', v_agora, coalesce(v_nome,'usuário sem nome'), auth.uid());

  return jsonb_build_object(
    'ok', true,
    'versao', v_lanc.atualizado_em,
    'em', v_lanc.fechado_em,
    'por', v_lanc.fechado_por,
    'snapshot', v_lanc.tributos_snapshot
  );
end;
$$;


-- ------------------------------------------------------------
--  reabrir_competencia
--
--  Exige justificativa (6.3). O snapshot NÃO é apagado: fica guardado para
--  comparação, e só é substituído no próximo fechamento — que é quando
--  novas alíquotas passam a valer para aquele mês.
-- ------------------------------------------------------------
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
  if public.papel_atual() not in ('admin','analista') then
    raise exception 'sem permissão para reabrir competência' using errcode = '42501';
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
--  `anon` fica de fora: fechar competência não é operação de quem não fez
--  login. `public` também — o default do Postgres concederia a todo mundo.
-- ------------------------------------------------------------
revoke all on function public.fechar_competencia(uuid, timestamptz)         from public, anon;
revoke all on function public.reabrir_competencia(uuid, text, timestamptz)  from public, anon;

grant execute on function public.fechar_competencia(uuid, timestamptz)        to authenticated;
grant execute on function public.reabrir_competencia(uuid, text, timestamptz) to authenticated;

-- As duas aparecem no advisor da Supabase como "Signed-In Users Can Execute
-- SECURITY DEFINER Function". É INTENCIONAL, mesmo caso de `excluir_empresa`
-- (006) e `admin_definir_papel` (003): a função É a API, e a autorização é
-- feita dentro dela.
comment on function public.fechar_competencia(uuid, timestamptz) is
  'Fecha uma competência: muda o estado, congela as alíquotas vigentes em '
  'tributos_snapshot e grava a trilha — tudo na mesma transação. Devolve '
  'ok:false com erro=conflito quando a versão informada não confere (A6). '
  'Executável por `authenticated` DE PROPÓSITO: exige papel_atual() em '
  '(admin, analista) por dentro.';
comment on function public.reabrir_competencia(uuid, text, timestamptz) is
  'Reabre uma competência. Exige justificativa (mínimo 5 caracteres), que vai '
  'para fechamento_log.motivo. NÃO apaga o snapshot: ele fica para comparação '
  'até o próximo fechamento.';
