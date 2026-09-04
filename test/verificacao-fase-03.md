# Verificação — Fase 03 (Schema e RLS)

Fase só de banco: nenhuma linha de JavaScript foi tocada.

## Onde isto rodou

**Projeto Supabase `Banco de Dados CDA`** — ref `pjuqpjdjngzhxiayakfp`,
região us-east-2, Postgres 17.6, organização *Conceito Diagnóstico App*
(plano **pro**).

O projeto estava vazio quando comecei — 0 tabelas, 0 policies, 0 usuários, 0
migrations — o que foi conferido antes de aplicar qualquer coisa.

As migrations foram aplicadas na ordem `001` → `002` → `003` → `004`, e depois
`005`/`006` para o que o advisor da própria Supabase apontou. Ficam registradas
no histórico de migrations do projeto.

O Postgres local em Docker (`scripts/db-local.sh` + `sql/local/000_supabase_stub.sql`)
continua servindo como banco de ensaio: toda alteração foi testada nele antes de
ir para a Supabase, e é onde o teste de idempotência roda em banco limpo sem
precisar destruir o projeto real.

```bash
scripts/db-local.sh up
scripts/db-local.sh reset
scripts/db-local.sh sql sql/002_rls_hardening.sql
scripts/db-local.sh down
```

---

## Antes: as duas falhas, reproduzidas

Rodadas **no projeto Supabase real**, contra `001_baseline.sql` puro — o schema
como o cliente entregou, antes de aplicar a `002`.

### C2 — auto-cadastro como admin

Usuário criado com `raw_user_meta_data = {"nome":"...","papel":"admin"}`, que é
exatamente o `options.data` do `signUp()` do cliente:

```
            email            | papel
-----------------------------+-------
 analista.teste@fase03.local | admin
```

O metadado do navegador virou papel no banco.

### C1 — escalada de privilégio

```
 papel_postgres |               auth_uid               | papel_app
----------------+--------------------------------------+-----------
 authenticated  | 00000000-0000-4000-8000-00000000a11a | analista

=== o ataque: update profiles set papel=admin where id=auth.uid() ===
UPDATE 1

            email            | papel
-----------------------------+-------
 analista.teste@fase03.local | admin
```

`UPDATE 1`. Analista autenticado virou administrador com um comando.

---

## Depois: o mesmo ataque, mesmo contexto de sessão

```
 papel_postgres |               auth_uid               | papel_app
----------------+--------------------------------------+-----------
 authenticated  | 00000000-0000-4000-8000-00000000a11a | analista

=== o ataque: update profiles set papel=admin where id=auth.uid() ===
ERROR:  permission denied for table profiles
```

E o C2:

```
            email            |  papel
-----------------------------+----------
 analista.teste@fase03.local | analista
```

---

## As duas camadas do C1, testadas separadamente

O plano oferecia trigger **ou** privilégio de coluna. Implementei as duas,
porque escalada de privilégio erra em silêncio.

**Camada 1 — privilégio de coluna.** `revoke update on profiles from
authenticated, anon` mais `grant update (nome)`. Verificada pelo `permission
denied` acima. É a barreira mais externa: o Postgres checa GRANT antes de
qualquer policy, então não depende de o RLS estar certo.

**Camada 2 — trigger.** Testada simulando o erro que a camada 1 sofreria: um
`grant update on public.profiles to authenticated` distraído.

```sql
grant update on public.profiles to authenticated;   -- reabre a porta
-- ... analista tenta se promover ...
ERROR:  Alteração de papel/ativo não permitida (perfil 0000…a11a).
        Somente administrador, via admin_definir_papel() ou admin_definir_ativo().
```

Com o privilégio reconcedido, a trigger ainda segura.

---

## Critérios de saída

`sql/verificacao-fase-03.sql` roda tudo como asserção e falha o script inteiro
se qualquer uma reprovar. Saída completa:

```
ok  [3]    C2 — metadado papel=admin foi ignorado; perfil criado como analista
ok  [1]    C1 — analista bloqueado ao tentar papel=admin (permission denied for table profiles)
ok  [2]    analista alterou o próprio nome
ok  [1]    C1 — analista bloqueado ao tentar alterar ativo
ok  [5]    analista bloqueado ao inserir em config_tributos
ok  [5]    analista lê config_tributos (6 linhas)
ok  [4]    usuário inativo não enxerga empresas (0 linhas)
ok  [6]    atualizado_em avançou sozinho (…032489+00 -> …097409+00)
ok  [6]    analista não enxerga empresa com excluido_em preenchido
ok  [6]    admin enxerga a excluída e pode restaurar
ok  [3.5]  analista não apaga empresa de verdade (soft delete é o caminho)
ok  [3.5]  empresa restaurada volta a aparecer para o analista
ok  [risco] admin promoveu analista via admin_definir_papel()
ok  [risco] admin bloqueado ao tentar desativar a si mesmo

FASE 03: 14 verificações, todas passaram.
```

As duas últimas cobrem o risco que o plano levantou — *"bloquear a troca de
papel também bloqueia o admin legítimo"*. Não bloqueia: o admin promove por
`admin_definir_papel()`, e as funções recusam rebaixar ou desativar o último
administrador ativo, que trancaria o escritório inteiro para fora.

### Critério 7 — idempotência

Duas provas.

**No Postgres local**, banco recriado do zero, `001` aplicado, depois `002`,
`003` e `004` **duas vezes seguidas**:

```
volta 1  002_rls_hardening      ok
volta 1  003_config_tributos    ok
volta 1  004_soft_delete        ok
volta 2  002_rls_hardening      ok
volta 2  003_config_tributos    ok
volta 2  004_soft_delete        ok
```

**Na Supabase**, a `003` foi reaplicada sobre o banco já povoado. Resultado:
`config_tributos` continuou com **6 linhas**. O `on conflict do nothing` também
impede que rodar a migration de novo sobrescreva uma alíquota que o escritório
tenha corrigido.

### Sintaxe

`npm run check:sql` valida todos os arquivos de `sql/` contra a gramática real
do Postgres (`libpg-query` embute o parser do próprio Postgres), sem precisar
de servidor. Entrou no `npm run verify`.

---

## Bug corrigido durante a verificação

A primeira versão de `set_updated_at()` usava `now()`. O critério 6 reprovou:
`now()` devolve o horário de **início da transação** e fica congelado dentro
dela, então duas alterações na mesma transação saíam com carimbo idêntico.

Isso não seria cosmético. O controle de concorrência da fase 05 (A6, hoje
last-write-wins) compara esse carimbo para detectar edição simultânea — um
carimbo que não avança é um conflito que passa despercebido. Trocado por
`clock_timestamp()`, que lê o relógio a cada chamada.

Achado porque o teste rodou de verdade. Revisão de código não pegaria.

---

## Policies depois da fase

| Tabela | Policy | Comando |
|---|---|---|
| `config_tributos` | `config_tributos_read` | SELECT |
| `config_tributos` | `config_tributos_write` | ALL (só admin) |
| `empresas` | `empresas_select` | SELECT (não excluídos) |
| `empresas` | `empresas_select_adm` | SELECT (admin vê excluídos) |
| `empresas` | `empresas_insert` | INSERT |
| `empresas` | `empresas_update` | UPDATE (inclusive excluídos — é o que permite restaurar) |
| `empresas` | `empresas_delete` | DELETE (só admin) |
| `lancamentos` | idem `empresas` | |
| `profiles` | `profiles_self_read` | SELECT |
| `profiles` | `profiles_admin_all` | ALL |
| `profiles` | `profiles_self_update` | UPDATE (agora com `with check`) |
| `fechamento_log` | `log_all` | ALL — intocado, é da fase 06 (A3) |

A policy `for all` de `empresas` e `lancamentos` teve de virar cinco: não dava
para filtrar excluído no SELECT sem bloquear junto o UPDATE que **restaura** a
linha.

---

## Advisor de segurança da Supabase

Auditoria da própria plataforma, rodada depois de aplicar tudo. Achou **10
avisos** que o plano não previa — todos sobre funções `security definer`
expostas como endpoint REST (`/rest/v1/rpc/<funcao>`), porque tudo que vive no
schema `public` vira rota automática do PostgREST.

Tratados em `sql/005_lint_endpoints.sql`:

| Função | Decisão |
|---|---|
| `handle_new_user()` | **Fechada.** É função de trigger, não tem por que ser chamável. |
| `profiles_bloqueia_autopromocao()` | **Fechada.** Idem — e esta é justamente a guarda do C1. |
| `papel_atual()` | **Fechada para `anon`**, mantida para `authenticated`. |
| `admin_definir_papel/ativo()` | **Mantidas.** São a API de administração; a autorização é feita dentro da função. Intencional, e documentado em `comment on function`. |
| `rls_auto_enable()` | **Não é nossa.** Função da plataforma Supabase. Não mexida. |

Revogar `EXECUTE` de função de trigger **não** impede a trigger de disparar — o
Postgres a executa no contexto do disparo, sem checar privilégio de quem fez o
INSERT.

`papel_atual()` fica executável por `authenticated` de propósito: ela é chamada
de dentro de todas as policies, e expressão de policy é verificada contra o
papel que consulta. Revogar faria toda leitura virar erro de permissão em vez de
simplesmente não retornar linha — trocaria RLS funcionando por 500.

### Erro que cometi e o advisor pegou

A primeira versão da `005` fez `revoke execute on function papel_atual() from
anon` e só. Não adiantou nada: no Postgres a função nasce com `EXECUTE`
concedido a **PUBLIC**, e `anon` herda de PUBLIC. O advisor continuou apontando,
com razão. Corrigido revogando de PUBLIC e reconcedendo nominalmente
(`006` no projeto, já consolidado em `sql/005_lint_endpoints.sql` no repositório).

**Saldo: de 10 avisos para 5.** Os 5 restantes são as duas funções de
administração (intencionais), `papel_atual` para `authenticated` (intencional) e
`rls_auto_enable` da plataforma (não é nossa).

Depois dos revokes a verificação foi rodada de novo na Supabase, inteira:
12 asserções, todas passando — inclusive a que confirma que
`papel_atual()` continua funcionando dentro das policies.

---

## Estado final do projeto

| Tabela | Linhas |
|---|---|
| `auth.users` | 0 |
| `profiles` | 0 |
| `empresas` | 0 |
| `lancamentos` | 0 |
| `config_tributos` | 6 (seed) |

Todos os usuários e dados de teste foram apagados.

---

## Pendente — passo manual de dashboard

**Desabilitar o signup público:** Authentication → Providers → Email →
desligar *Enable Sign Ups*.

Não é SQL e este repositório não consegue fazer. Com signup aberto, qualquer
pessoa com a anon key — que fica visível no HTML **por design** — cria conta no
sistema. A 002 garante que essa conta nasce como `analista` e não como admin,
mas continua sendo uma conta.

Volta a ficar aberta se o projeto Supabase for recriado. Entra no runbook da
fase 09 e na checagem de saída.

## Pendente — projeto de produção

`Banco de Dados CDA` é o ambiente onde a fase 03 foi validada e serve como
**dev**. Não existe ainda um projeto separado de **produção**.

A organização está no plano **pro**, então criar o segundo projeto não esbarra
em limite de plano. A decisão de quando criar — e se dev e prod ficam na mesma
organização — é do João, e entra na fase 08 (deploy).
