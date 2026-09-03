# 00 — Visão Geral

Índice e contexto do projeto. Leia este arquivo antes de qualquer outro.

**Cliente:** Conceito Assessoria e Negócios (escritório de contabilidade)
**Objetivo:** transformar um app single-file que roda na máquina do contador em sistema web para 10-15 pessoas do escritório, com autenticação e dados centralizados.

---

## 1. O que é o app

Aplicativo de diagnóstico contábil e fiscal. Lê PDFs (PGDAS-D, relatórios Domínio/Contimatic, Resumo por Acumulador, Demonstrativo EFD PIS/COFINS), calcula DRE, apuração de ICMS e créditos de PIS/COFINS/CBS, e gera Painel Anual e DRE estilizado por empresa e competência. Atende Simples Nacional e Demais Regimes (Lucro Real/Presumido).

**Arquivo de produção:** `referencia/entrega-projeto/Diagnostico Simples Nacional.html`

| Métrica | Valor |
|---|---|
| Linhas totais | 1728 |
| Código da aplicação | linhas 365–1726 (~138KB) |
| Linhas 1–364 | libs minificadas (pdf.js 3.11.174, html2canvas 1.4.1) — ignorar |
| Funções | 175 |
| Telas (`view*`) | 12 |
| Acessos diretos a `db.*` | 48 |
| Chamadas a `save()` | 19 |
| Handlers `onclick` inline | ~47 |

Persistência atual: **`localStorage`**, chave `diagnosticoSimplesDB_v1`. Sem servidor, sem banco, sem login.

---

## 2. O ponto de partida que confunde

O material entregue tem **duas versões do app** e é fácil trabalhar na errada.

| Arquivo | O que é |
|---|---|
| `referencia/entrega-projeto/Diagnostico Simples Nacional.html` | **O app de produção.** Mais novo e completo. **Não tem login, não tem Supabase, não tem sequer `SUPABASE_CONFIG`.** |
| `referencia/entrega-projeto/backend-supabase/Diagnostico Conceito (variante com login - referencia).html` | Versão **antiga** com scaffold de autenticação Supabase. Não tem 46 funções que existem na de produção. |
| `referencia/raiz-duplicada/` | Cópias byte a byte da variante antiga que estavam soltas na raiz |

O app de produção ganhou, em relação à variante: módulo Demais Regimes, DRE estilizado com export em imagem, apuração de ICMS com saldo credor que atravessa competências, créditos PIS/COFINS/CBS, tabela de impostos customizável, conceito de trimestre e parsers posicionais de PDF.

**Conclusão:** a versão que roda na máquina do contador nunca teve autenticação, e a que tinha está obsoleta. Não existe caminho de "só preencher `SUPABASE_CONFIG` e ligar".

---

## 3. Achados críticos

Todos verificados diretamente no código.

| # | Achado | Local | Fase |
|---|---|---|---|
| **C1** | **Escalada de privilégio no RLS.** `profiles_self_update` é `for update using (id = auth.uid())` sem `WITH CHECK` e sem restrição de coluna. Qualquer analista roda `update profiles set papel='admin' where id=auth.uid()` e vira administrador — a linha nova continua satisfazendo `id = auth.uid()`. | `supabase-schema.sql:98` | 03 |
| **C2** | **Auto-cadastro como admin.** `handle_new_user` faz `coalesce(new.raw_user_meta_data->>'papel','analista')`. Esse metadado vem do `signUp()` do cliente. Signup público é padrão no Supabase e a anon key fica no HTML por design. | `supabase-schema.sql:132` | 03 |
| **C3** | **O sync nunca funcionou.** `uid()` gera `'e'+base36`; `empresas.id` é `uuid`. Todo upsert falha e o erro morre num `catch{console.error}`. O usuário lê "Salvo local" e acredita estar na nuvem. | app `:401` | 05 |
| **C4** | **XSS armazenado via restauração de backup.** `e.id` é interpolado cru, sem `esc()`, em 8 handlers `onclick`. `importBackup` valida apenas `if(!d.empresas)`. E o README do cliente manda guardar backups em pasta compartilhada. | app `:587,592,605,702,863,901,909,1007` + `:1632` | 02 |

### Achados altos

| # | Achado | Local | Fase |
|---|---|---|---|
| A1 | Tabela global de alíquotas (`db.config.impostos`) é **entrada de cálculo** e não tem lugar no schema. Cada navegador teria a sua → mesma empresa gera DREs diferentes em máquinas diferentes. | app `:387,391,646` | 03, 05 |
| A2 | Competência fechada é reescrevível. Os 7 impostos não são persistidos, são recalculados. Mudar uma alíquota altera retroativamente todo o histórico, sem snapshot e sem trilha. | app `:646` | 06 |
| A3 | `fechamento_log` está morto: a tabela existe, nada escreve nela, e `supaLoadAll` reconstrói o histórico com `log:[]`. | variante `:1280` | 06 |
| A4 | Trilha de auditoria forjável: "quem fechou o mês" vem de um `<input>` de texto livre. | app `:550,854,867` | 06 |
| A5 | Sem DELETE. Sync é upsert-only; empresa excluída ressuscita no próximo load. | variante `:1283` | 05 |
| A6 | Multi-aba é last-write-wins. Todo `save()` reescreve o `db` inteiro, sem versão nem merge. | app `:399` | 05 |
| A7 | `save()` sem `try/catch`. `QuotaExceededError` (~5MB) aborta a operação sem avisar. | app `:399` | 02 |
| A8 | PII em texto plano: CPF de sócios, faturamento, distribuição de lucros, saldos bancários no `localStorage` sem cifra. | app `:370,1631` | 05, 08 |

Detalhes e itens fora do escopo estão em [`10-debitos-conhecidos.md`](10-debitos-conhecidos.md).

---

## 4. Decisões

| # | Decisão | Consequência |
|---|---|---|
| D1 | **Supabase como fonte da verdade** | Reescrita da camada de dados. O sync atual não é consertável incrementalmente. |
| D2 | **Strangler para modularizar** | Extrair só `auth/` e `data/`. O resto segue monolítico em `app.js`. Diff revisável, regressão contida. |
| D3 | **Congelar a entrega, construir ao lado** | `referencia/` imutável, `src/` novo. |
| D4 | **Um markdown por fase, executável** | Este conjunto de documentos. |
| D5 | **Congelar competência fechada fica no escopo** | É integridade e auditoria (A2), não correção de cálculo. |
| D6 | **Correção de regra contábil sai do escopo** | R1 e divergências viram documento de reporte. |
| D7 | **Hospedagem: VPS Hostinger + Supabase** | Sem AWS. Manutenção de SO vira obrigação recorrente. |

**Fora do escopo por decisão explícita:** correção do `parseNum` (R3) e da regra do Painel Anual (R1). Ambos documentados na fase 10.

---

## 5. As fases

| # | Documento | Horas |
|---|---|---|
| 01 | [Fundação](01-fundacao.md) — repo, build, extração strangler, lint | 6-7 |
| 02 | [Segurança do cliente](02-seguranca-cliente.md) — C4, A7, guards. **Não depende do backend** | 7-9 |
| 03 | [Schema e RLS](03-schema-e-rls.md) — C1, C2, A1, soft delete, idempotência | 6-7 |
| 04 | [Autenticação](04-autenticacao.md) — módulo reescrito, reset de senha, gating | 8-10 |
| 05 | [Camada de dados](05-camada-de-dados.md) — C3, A5, A6, Repository. **Gargalo** | 16-20 |
| 06 | [Auditoria e fechamento](06-auditoria-e-fechamento.md) — A2, A3, A4 | 7-9 |
| 07 | [Migração](07-migracao.md) — importador com dry-run e paridade | 6-8 |
| 08 | [Deploy VPS](08-deploy-vps.md) — Hostinger, nginx, HTTPS, hardening | 6-8 |
| 09 | [Verificação e handoff](09-verificacao-e-handoff.md) — E2E, runbook, treinamento | 8-10 |
| 10 | [Débitos conhecidos](10-debitos-conhecidos.md) — entregável para o contador | 2-3 |

**Total: 72-91h.** Prazo estimado: 3,5 a 4,5 semanas corridas.

---

## 6. Dependências

```
01 ──┬─→ 02 ──────────────────────────────┐
     │                                     ├─→ 09
     └─→ 03 ─→ 04 ─→ 05 ─┬─→ 06 ─→ 07 ─→ 08
                          └─→ 10
```

- **02 não depende do backend.** Pode ir a produção antes de tudo.
- **05 é o gargalo.** Nada de dados avança antes dele.
- **10 pode ser escrito a qualquer momento** depois de 01. É o que o contador consegue ler.

---

## 7. Restrições que não podem ser violadas

1. **A saída precisa continuar single-file.** O firewall do escritório bloqueia CDNs — foi o motivo de o autor original embutir pdf.js e html2canvas inline. Documentado no `README-ENTREGA.md` seção 9. **Não voltar a usar CDN.**
2. **HTTPS é requisito funcional, não só de segurança.** O botão "Copiar DRE como imagem" usa `navigator.clipboard.write`, que exige contexto seguro. Em HTTP puro ele silenciosamente vira download.
3. **`referencia/` é imutável.** Nunca editar. É a prova do que o cliente entregou.
4. **`CREDENCIAIS-*` nunca entra no git.** Já está no `.gitignore`.
5. **Os parsers de PDF não são tocados nesta fase do projeto.** São heurísticos (regex de CFOP, reconstrução posicional com tolerância de 2,5pt) e quebram em silêncio produzindo número fiscal errado, não exceção.

---

## 8. Glossário para o cliente

| Termo | O que significa aqui |
|---|---|
| RLS (Row Level Security) | Regra no banco que decide quem enxerga e altera cada linha. É a segurança de verdade, aplicada no servidor — não dá para burlar pelo navegador. |
| Anon key | Chave pública do Supabase que fica visível no código do site. É assim por projeto; a proteção real vem do RLS. |
| Soft delete | "Excluir" marcando como excluído em vez de apagar. Preserva histórico contábil e permite desfazer. |
| Optimistic locking | Trava que detecta quando duas pessoas editam a mesma coisa. Em vez de perder o trabalho de uma delas em silêncio, avisa. |
| Competência | O mês (ou trimestre) de referência do lançamento. |
| Snapshot de alíquotas | Foto das alíquotas no momento do fechamento, para que mudar a tabela depois não reescreva o passado. |
