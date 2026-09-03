# 04 — Autenticação

**Estimativa:** 8-10h · **Depende de:** 03 · **Destrava:** 05

---

## Objetivo

Dar ao app de produção um módulo de autenticação que ele nunca teve: login, recuperação de senha, troca de senha e gating de permissão.

---

## Decisão de partida: reescrever, não portar

A variante antiga tem um módulo de auth (`referencia/entrega-projeto/backend-supabase/…(variante com login - referencia).html`, linhas 1169–1345). **Não portar esse bloco como está.** Motivos medidos:

1. **O gating é monkey patching e dois dos seis overrides já estão quebrados contra o app novo.**

   O override de `fechamentoBar` (variante `:1340`) faz:
   ```js
   html.replace(/<button class="btn (?:out|success) sm" onclick="toggleFechamento\(\)">[^<]*<\/button>/, ...)
   ```
   O regex exige `onclick="toggleFechamento()">` seguido imediatamente de `>`. O app de produção gera um `title="…"` entre o `onclick` e o `>`. **O replace não casa nada e o `String.replace` não lança erro** — o botão de fechar continua visível para quem não deveria ter permissão. Falha silenciosa.

2. **O app de produção tem dois caminhos de fechamento**, e o módulo antigo só conhece um. `toggleFechamento` (Simples) é interceptado; `toggleFechamentoComp` (Demais Regimes) **não é** — todo o fechamento de Lucro Real/Presumido ficaria sem gating.

3. **A camada de autorização antiga é inerte.** `podeVer()` é `return true`; `can()` devolve `true` para tudo exceto a tela de usuários. Três dos overrides existem para não fazer nada.

4. **A parte de sync precisa de reescrita de qualquer forma** (fase 05). Portar o código atual só transporta os bugs.

**O que aproveitar** — cópia quase literal, é auth genuína e independente do app: `showLogin`, `showSetup`, `doLogin`, `logout`, `authBadge`, `bootApp`, `PAPEIS`.

**Atenção:** o app de produção **não tem** o CSS nem o markup que essas funções exigem — `.authoverlay`, `.authttl`, `.authsub`, `#authBadge`, `.btn.block`, e as divs `#authOverlay` / `#authBox` / `#authBadge`. Tudo isso precisa ser portado junto (variante `~:240–250`, `:265`, `:290`).

---

## Tarefas

### 4.1 — Infraestrutura Supabase

- [ ] `SUPABASE_URL` e `SUPABASE_ANON_KEY` injetados pelo build por ambiente, não hardcoded no fonte
- [ ] `vendor/supabase-js.js` embutido inline (sem CDN — restrição do firewall)
- [ ] Sem config válida, o app mostra erro claro: "Sistema não configurado, contate o suporte". **Sem fallback para modo local.**
- [ ] SMTP próprio (Resend ou SES). O SMTP embutido do Supabase limita ~4 emails/hora — inviável para recuperação de senha com 15 pessoas.
- [ ] Templates de email em português com identidade do escritório
- [ ] Política de senha: mínimo 10 caracteres

### 4.2 — `src/auth/session.js`

Fachada sobre o `supabase-js`. Nenhuma outra parte do app chama `supa.auth` diretamente.

- [ ] `getSession()`, `signIn(email, senha)`, `signOut()`
- [ ] `requestPasswordReset(email)`, `updatePassword(nova)`
- [ ] `currentUser()` devolvendo `{ id, nome, email, papel }` a partir de `profiles`
- [ ] Erros do Supabase traduzidos para português antes de chegarem à UI

### 4.3 — `src/auth/ui.js`

- [ ] Overlay de login (portar markup e CSS da variante)
- [ ] Tela "esqueci minha senha"
- [ ] Tela "definir nova senha" (recebe token por query string)
- [ ] Tela "trocar minha senha" no menu do usuário logado
- [ ] Badge do usuário com nome, papel e botão sair
- [ ] Validação de força de senha no cliente, espelhando a política do servidor

### 4.4 — `src/auth/guard.js`

- [ ] `can(acao)` e `navPermitido(nav)`
- [ ] Regra atual: admin e analista têm acesso igual a tudo; só a tela de usuários é restrita a admin. Manter simples — é o que o cliente pediu.
- [ ] Escrever de forma que restringir depois seja mudar uma função, não caçar overrides

### 4.5 — Gating dentro do app, sem monkey patching

Editar `src/app.js` diretamente:

- [ ] `NAVDEF` / `renderSideNav`: acrescentar o grupo "Administração › Usuários", filtrado por `navPermitido`
- [ ] `render()`: primeira linha passa a tratar `state.nav === 'usuarios'`
- [ ] `fechamentoBar` **e** `drFechamentoBar`: renderizar o botão condicionalmente — `${can('fechar') ? '<button…>' : '<span>Somente leitura</span>'}`. **Sem regex.**
- [ ] `toggleFechamento` **e** `toggleFechamentoComp`: guard na primeira linha
- [ ] Init: `load(); authInit();` no lugar do bootstrap direto atual
- [ ] `logout()` reseta também `state.comp` e `state.view` (a variante não conhecia `state.comp`)

### 4.6 — Identidade real substitui o campo de texto

Hoje "quem fechou o mês" vem de `db.config.usuario`, um `<input>` livre na barra lateral. Qualquer um digita qualquer nome.

- [ ] O campo passa a exibir o usuário autenticado, em `readOnly`
- [ ] `usuarioAtual()` lê da sessão, não do `db.config`
- [ ] `setUsuario()` fica órfã — remover

> A gravação da identidade no log de fechamento é da fase 06. Aqui só a origem do nome muda.

### 4.7 — Gestão de usuários

- [ ] Edge Function `admin-create-user` usando `service_role`, verificando pelo JWT que o chamador é admin
- [ ] Tela de admin: listar perfis, criar, desativar, alterar papel
- [ ] **Não expor exclusão.** Desativar é reversível e preserva histórico.
- [ ] `service_role` **nunca** no frontend

### 4.8 — Sessão

- [ ] Persistência fica com o `supabase-js`. Remover qualquer resquício de `localStorage['diag_sessao']`.
- [ ] Logout automático por inatividade — 60 min. Confirmar o valor com o cliente.

---

## Arquivos tocados

```
src/auth/session.js         # novo
src/auth/ui.js              # novo
src/auth/guard.js           # novo
src/index.html              # markup do overlay + CSS
src/app.js                  # gating nos pontos de 4.5 e 4.6
vendor/supabase-js.js       # novo
supabase/functions/admin-create-user/    # novo
scripts/build.mjs           # injeção de env por ambiente
```

---

## Critério de saída

1. Abrir o app sem sessão → tela de login. Não existe caminho para usar sem autenticar.
2. Login válido entra; inválido dá mensagem em português.
3. "Esqueci minha senha" → email chega em segundos → nova senha funciona.
4. Senha com menos de 10 caracteres é recusada no cliente **e** no servidor.
5. Analista não vê "Administração › Usuários"; forçar `state.nav='usuarios'` pelo console não renderiza a tela.
6. **Gating de fechamento vale nos dois regimes.** Com `can('fechar')` retornando `false`, nem o Simples nem o Demais Regimes exibem o botão, e chamar `toggleFechamento()` / `toggleFechamentoComp()` pelo console é bloqueado.
7. Campo "Seu nome" mostra o usuário logado e é `readOnly`.
8. Admin cria usuário pela tela; o novo usuário nasce `analista`.
9. Admin desativa usuário; o desativado perde acesso (efeito do 3.3).
10. Sem config do Supabase, o app mostra erro claro e não cai em modo local.

---

## Riscos

| Risco | Mitigação |
|---|---|
| CSS do overlay conflita com o do app de produção | O app novo não tem nenhuma das classes de auth. Conferir colisão de nomes antes de colar. |
| Injetar a anon key no build vazar chave de produção em ambiente de dev | Chave por ambiente, vindo de secret de CI. A anon key é pública por design, mas apontar dev para o banco de produção não é. |
| Logout por inatividade irritar a equipe | 60 min é ponto de partida; confirmar com o cliente antes de fechar. |
| Esquecer um caminho de fechamento | São exatamente dois: `toggleFechamento` e `toggleFechamentoComp`. Cobertos por E2E na fase 09. |
