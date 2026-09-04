-- ============================================================
--  005 — Fecha os endpoints RPC que o linter da Supabase apontou
--  Fase 03, achado do próprio advisor do projeto (não estava no plano).
--
--  IDEMPOTENTE: pode rodar duas vezes seguidas sem erro.
--
--  TRANSAÇÃO: este arquivo NÃO abre `begin`/`commit`. Quem aplica é que
--  garante a atomicidade.
-- ============================================================

-- ------------------------------------------------------------
-- Tudo que vive em `public` vira endpoint REST automático no PostgREST:
-- `/rest/v1/rpc/<funcao>`. O advisor apontou quatro funções `security
-- definer` expostas. Análise, uma a uma:
--
--   handle_new_user()                 → FECHAR. É função de TRIGGER. Não tem
--                                       por que ser chamável por ninguém.
--   profiles_bloqueia_autopromocao()  → FECHAR. Idem, e esta é justamente a
--                                       guarda do C1.
--   papel_atual()                     → MANTER. Explicado abaixo.
--   admin_definir_papel/ativo()       → MANTER. São a API de administração;
--                                       existir como RPC é o objetivo.
--   rls_auto_enable()                 → NÃO É NOSSA. Vem da plataforma
--                                       Supabase. Não mexer.
--
-- Revogar EXECUTE de função de trigger NÃO impede a trigger de disparar: o
-- Postgres executa a função no contexto do disparo, sem checar privilégio de
-- quem fez o INSERT/UPDATE.
-- ------------------------------------------------------------
revoke execute on function public.handle_new_user()                from public, anon, authenticated;
revoke execute on function public.profiles_bloqueia_autopromocao() from public, anon, authenticated;

-- ------------------------------------------------------------
-- Por que `papel_atual()` continua executável por `authenticated`
--
-- Ela é chamada de dentro de TODAS as policies. Expressão de policy é
-- verificada contra o papel que faz a consulta, então revogar EXECUTE de
-- `authenticated` faria toda leitura virar erro de permissão em vez de
-- simplesmente não retornar linha. Trocaria RLS funcionando por 500.
--
-- Exposta como RPC ela devolve apenas o papel de QUEM CHAMA — e NULL para
-- `anon`, que não tem `auth.uid()`. Não vaza nada de terceiros.
--
-- `anon` fica de fora: o app exige login para tudo, e anon nunca deveria
-- chegar aqui.
--
-- ATENÇÃO à ordem: no Postgres, função nasce com EXECUTE concedido a PUBLIC, e
-- `anon` herda de PUBLIC. Revogar só de `anon` não adianta nada — o advisor
-- continua (com razão) apontando a função como pública. É preciso revogar de
-- PUBLIC e depois reconceder nominalmente a quem deve ter.
-- ------------------------------------------------------------
revoke execute on function public.papel_atual() from public, anon;
grant  execute on function public.papel_atual() to authenticated, service_role;

comment on function public.admin_definir_papel(uuid, text) is
  'API de administração. Executável por `authenticated` DE PROPÓSITO: a '
  'autorização é feita dentro da função, que exige papel_atual()=admin. '
  'O advisor da Supabase sinaliza como aviso; é intencional.';
comment on function public.admin_definir_ativo(uuid, boolean) is
  'API de administração. Executável por `authenticated` DE PROPÓSITO: a '
  'autorização é feita dentro da função, que exige papel_atual()=admin, e '
  'recusa desativar o último administrador ativo.';
