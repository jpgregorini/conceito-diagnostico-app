# 03 — Schema e RLS

**Estimativa:** 6-7h · **Depende de:** 01 · **Destrava:** 04

---

## Objetivo

Fechar as duas escaladas de privilégio do schema entregue (C1 e C2) e preparar o banco para a camada de dados: tabela de tributos, soft delete e carimbo de atualização confiável.

Trabalho **só de banco**. Nenhuma linha de JavaScript nesta fase.

---

## Pré-requisitos

- Dois projetos Supabase criados: `diagnostico-dev` e `diagnostico-prod`
- `sql/001_baseline.sql` aplicado em ambos

---

## Tarefas

### 3.1 — C1: fechar a escalada de privilégio

O schema entregue tem:

```sql
create policy profiles_self_update on public.profiles
  for update using ( id = auth.uid() );
```

Sem `WITH CHECK` e sem restrição de coluna. No Postgres, quando `WITH CHECK` é omitido no UPDATE, a expressão do `USING` também serve de verificação. A linha nova continua satisfazendo `id = auth.uid()` — então **o usuário não pode trocar o próprio `id`, mas pode trocar o próprio `papel`**.

Qualquer analista autenticado executa `update profiles set papel='admin' where id = auth.uid()` e vira administrador.

- [ ] `drop policy profiles_self_update`
- [ ] Recriar permitindo que o usuário atualize apenas colunas inócuas (ex.: `nome`), com `WITH CHECK` explícito
- [ ] Impedir alteração de `papel` e `ativo` pelo próprio usuário. Opções: trigger que rejeita a mudança quando `auth.uid() = id` e o chamador não é admin, ou revogar `UPDATE` na coluna e expor uma função `security definer` que só admin chama
- [ ] Documentar a escolha no próprio arquivo SQL

### 3.2 — C2: fechar o auto-cadastro como admin

```sql
coalesce(new.raw_user_meta_data->>'papel', 'analista')
```

`raw_user_meta_data` vem de `options.data` no `signUp()` do cliente. Com signup público — que é o padrão do Supabase — e a anon key visível no HTML, qualquer pessoa cria conta já como admin.

- [ ] Reescrever `handle_new_user` para gravar `papel` sempre como `'analista'`, ignorando o metadado
- [ ] **Desabilitar signup público no dashboard** (Authentication → Providers → Email). Passo manual — registrar no runbook da fase 09.
- [ ] Preservar `nome` vindo do metadado (esse é inofensivo)

### 3.3 — `ativo` passa a valer

`profiles.ativo` existe mas é decorativo: `papel_atual()` não o consulta e nenhuma policy o verifica. **Desativar um usuário não revoga acesso nenhum.**

- [ ] `papel_atual()` retorna `null` quando `ativo = false`
- [ ] Confirmar que todas as policies que usam `papel_atual() in ('admin','analista')` passam a barrar usuário desativado

### 3.4 — A1: tributos saem do navegador

`db.config.impostos` é **entrada de cálculo** (`impostosCalc` rateia a carga tributária entre os impostos pelas alíquotas). Hoje vive só no `localStorage`. Em multiusuário, cada navegador teria a sua tabela — a mesma empresa e competência geraria DREs diferentes em máquinas diferentes.

- [ ] Tabela `config_tributos`: `id`, `nome`, `aliquota numeric`, `vigencia_inicio date`, `vigencia_fim date null`, `criado_em`, `criado_por`
- [ ] Seed com os valores padrão do app: PIS 1,65%, COFINS 7,6%, IRPJ 15%, CSLL 9%, IPI 0%, ICMS 18%
- [ ] RLS: leitura para autenticado ativo, escrita só admin
- [ ] Vigência permite corrigir uma alíquota sem reescrever o passado — complementa o snapshot da fase 06

### 3.5 — Soft delete e carimbo de atualização

- [x] `excluido_em timestamptz` em `empresas` e `lancamentos`
- [x] Índice parcial `where excluido_em is null`
- [x] Atualizar as policies de SELECT para filtrar excluídos
- [x] Trigger `set_updated_at` em ambas as tabelas. Hoje `atualizado_em` tem `default now()` mas **nenhuma trigger** — qualquer alteração fora do app deixa o carimbo mentindo, e a fase 05 depende dele para o controle de concorrência.

> **Correção aplicada na fase 05.** O desenho acima tinha um furo que só
> apareceu quando alguém finalmente ESCREVEU um soft delete — a fase 03 criou
> a coluna, e nada a usava até a 05.
>
> As policies `*_update` foram escritas para permitir alterar qualquer linha,
> excluída ou não, "porque é isto que permite desfazer uma exclusão". Só que
> num UPDATE o Postgres não verifica apenas o `WITH CHECK` das policies de
> UPDATE: **a linha nova também precisa continuar visível pelas policies de
> SELECT de quem escreveu.** Como `*_select` filtra `excluido_em is null`,
> marcar a exclusão torna a linha invisível para o próprio analista, e o
> comando é recusado com `42501: new row violates row-level security policy`.
> Só o admin passava, por causa de `*_select_adm`.
>
> Restaurar sempre funcionou — a linha volta a ser visível. Excluir é que não.
>
> Corrigido em `sql/006_exclusao.sql`: a exclusão virou função nomeada
> `security definer` (`excluir_empresa`, `excluir_lancamento`,
> `restaurar_empresa`), com a checagem de papel dentro. Afrouxar o SELECT para
> a escrita passar foi descartado — trocaria defesa em profundidade por
> conveniência de implementação. Detalhes no cabeçalho da migration e em
> `test/verificacao-fase-05.md`.

### 3.6 — Idempotência

O script entregue não é idempotente: `create policy` não aceita `if not exists`, então rodar duas vezes aborta no meio, deixando o banco em estado parcial.

- [ ] Toda migration nova começa com `drop policy if exists` antes do `create policy`
- [ ] `create table if not exists`, `add column if not exists`, `create or replace function`
- [ ] Rodar cada migration **duas vezes seguidas** em `dev` e confirmar que a segunda não falha

### 3.7 — Índices que faltam

- [ ] `lancamentos(fechado)` — é o filtro da tela de Gestão de Fechamento
- [ ] Avaliar `empresas(cnpj)` e `empresas(codigo)`. **Não** criar `unique` sem confirmar com o contador: o app permite duplicatas hoje e a base real pode já ter.

---

## Arquivos criados

```
sql/002_rls_hardening.sql      # 3.1, 3.2, 3.3
sql/003_config_tributos.sql    # 3.4
sql/004_soft_delete.sql        # 3.5, 3.7
```

---

## Critério de saída

Executar em `dev`, autenticado como analista:

1. **C1** — `supa.from('profiles').update({papel:'admin'}).eq('id', user.id)` → **erro**
2. **C1** — `update` de `nome` no próprio perfil → **sucesso**
3. **C2** — `supa.auth.signUp({email, password, options:{data:{papel:'admin'}}})` → recusado; se o signup estiver aberto por engano, o perfil criado sai como `analista`
4. **3.3** — marcar `ativo=false` e tentar ler `empresas` → **retorna vazio ou erro**
5. **3.4** — `select` em `config_tributos` funciona; `insert` como analista → **erro**
6. **3.5** — marcar `excluido_em` e confirmar que a linha some do SELECT do app; alterar uma linha e conferir que `atualizado_em` mudou sozinho
7. **3.6** — rodar `002`, `003`, `004` duas vezes seguidas em banco limpo, sem erro
8. Registrar as saídas no runbook da fase 09

---

## Riscos

| Risco | Mitigação |
|---|---|
| Bloquear a troca de `papel` também bloqueia o admin legítimo | Testar os dois papéis. O admin precisa continuar promovendo e desativando gente. |
| `papel_atual()` filtrando `ativo` derruba todos por engano | Conferir que o primeiro admin está com `ativo = true` antes de aplicar. |
| Signup público reaberto num redeploy do projeto Supabase | É configuração de dashboard, não de SQL. Entra no runbook e na checagem da fase 09. |
| `unique` em `cnpj` quebrar a importação da fase 07 | Não criar sem confirmar com o contador e sem rodar o dry-run da fase 07 antes. |
