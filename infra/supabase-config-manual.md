# Configuração da Supabase que não cabe em SQL

Tudo aqui é **painel ou API de gerenciamento** — nenhuma migration alcança
estas opções, e todas voltam ao padrão se o projeto Supabase for recriado.

Projeto: **Banco de Dados CDA** — `pjuqpjdjngzhxiayakfp`

> Lista não é verificação. Rode `npm run check:auth` para perguntar ao
> servidor o que de fato está valendo; ele sai com erro enquanto houver item
> obrigatório aberto. As sondas são inofensivas: as de senha usam **um**
> caractere, abaixo de qualquer mínimo configurável, então nunca são aceitas —
> nada é criado, nenhum e-mail sai, nenhuma senha muda.
>
> Com o cadastro público fechado (item 1, correto), o mínimo de senha deixa de
> ser sondável sem sessão. Para conferi-lo, passe uma conta de teste:
>
> ```
> CHECK_AUTH_EMAIL=... CHECK_AUTH_SENHA=... npm run check:auth
> ```
>
> Sem isso a sonda diz que **não alcançou** o item, em vez de dar por conferido
> — silêncio não é aprovação.

Última conferência: **04/09/2026**

| # | Item | Status |
|---|---|---|
| 1 | Cadastro público desligado | **feito** |
| 2 | Senha mínima = 10 no servidor | **feito** |
| 3 | SMTP próprio | **feito** |
| 4 | Templates em português | **feito** — falta abrir a caixa de entrada |
| 5 | Site URL e Redirect URLs | dev ok · **produção aberta** |
| 6 | Secrets da Edge Function | aguarda o provisionamento |
| 7 | Primeiro administrador | procedimento, não pendência |

**Nenhum item segura critério de saída da fase 04.** Os itens 5 e 6 são da
fase 08 e já estão medidos — ver [`README.md`](README.md).

---

## 1. Desligar o cadastro público — FEITO

**Authentication → Sign In / Providers → Email → *Enable Sign Ups* = off**

Conferido em 04/09/2026: o `POST /auth/v1/signup` com a anon key é recusado
pelo GoTrue antes de qualquer outra validação.

Continua valendo a defesa em profundidade, para o caso de isto voltar ao
padrão numa recriação do projeto: a migration `002` faz a conta nascer
`analista` e nunca `admin` (foi o C2), e `papel_atual()` filtra por `ativo`.

---

## 2. Comprimento mínimo de senha = 10 — FEITO

**Authentication → Sign In / Providers → Email → *Minimum password length* = 10**

Medido em 04/09/2026 com uma sessão real, tentando trocar a senha por
comprimento crescente:

| Senha | Cliente | Servidor |
|---|---|---|
| 8 caracteres | recusa | recusa — `Password should be at least 10 characters` |
| 9 caracteres | recusa | recusa — mesma mensagem |
| 10 caracteres | aceita | aceita |

A fronteira é exatamente 10 nos dois lados. **Critério 4 fechado.**

Se um dia mudar o valor no painel, mude **junto** o `SENHA_MIN` em
`src/auth/session.js`: são a mesma política escrita em dois lugares, e o
`check:auth` compara os dois.

> **Não ative *Password Requirements* nem *Leaked password protection* sem
> avisar.** As duas fazem o servidor recusar com o mesmo `weak_password`, e
> `traduzErro()` traduz esse código para *"A senha deve ter no mínimo 10
> caracteres."* — a mensagem passaria a mentir sobre o motivo. São boas
> opções; só exigem ajustar a tradução junto.

---

## 3. SMTP próprio — FEITO

**Project Settings → Authentication → SMTP Settings**

Confirmado em 04/09/2026 por três evidências independentes:

1. O log do GoTrue registrou a troca no momento da configuração:
   `env GOTRUE_RATE_LIMIT_EMAIL_SENT changed, updating Email limiter from 2/1h to 30`.
   O `2/1h` era o SMTP embutido; ele foi o que barrou a segunda criação de
   usuário na mesma hora, no teste anterior.
2. Um pedido de recuperação levou **1,4 s** e voltou 200, sem erro no log —
   tempo de handshake SMTP de verdade, e a mensagem foi aceita pelo servidor.
3. A criação de usuário pela tela passou a funcionar ponta a ponta: o convite
   saiu, `invited_at` e `confirmation_sent_at` ficaram gravados.

Continua valendo o limite de **60 segundos por e-mail** entre dois pedidos de
recuperação para o mesmo endereço. É proteção do GoTrue, não do SMTP, e é
comportamento desejado.

Achado do teste anterior que continua verdadeiro: quando o envio falha, o
GoTrue **desfaz** a criação do usuário — não sobra conta órfã em `auth.users`.

---

## 4. Templates de e-mail em português — FEITO

**Authentication → Emails → Templates**

Configurado junto com o item 3.

> **Ainda não conferido:** ninguém abriu a caixa de entrada. O que está
> provado é que o servidor de e-mail aceitou a mensagem, não que ela chegou,
> nem como ficou o texto. Um envio real para um endereço que alguém do
> escritório consiga abrir fecha o critério 3 — está no roteiro da fase 09.

---

## 5. Site URL e Redirect URLs

**Authentication → URL Configuration**

O link do e-mail carrega `redirect_to`. Se a URL do app não estiver na
allowlist, o GoTrue ignora e manda a pessoa para o **Site URL**.

Medido em 04/09/2026:

- `http://localhost:4173/` (servidor de dev) é **aceito** — a allowlist padrão
  cobre localhost, então o fluxo de desenvolvimento funciona;
- `https://conceitodiagnostic.com.br` é **RECUSADO**;
- o **Site URL continua `http://localhost:3000`**, que não é lugar nenhum.

O domínio já foi comprado. Precisa entrar nos dois campos na fase 08 — sem
isso, quem clicar no link de recuperação em produção cai numa página que não
existe. Confira com:

```
npm run check:auth https://conceitodiagnostic.com.br
```

---

## 6. Secrets da Edge Function — aguarda o domínio

**Edge Functions → admin-create-user → Secrets**

| Secret | Para quê | Sem ele |
|---|---|---|
| `APP_URL` | destino do link do convite — será `https://conceitodiagnostic.com.br` | cai no Site URL, hoje `localhost:3000` |
| `ORIGEM_PERMITIDA` | origem única no CORS — será `https://conceitodiagnostic.com.br` | responde `*` — funciona, mas aceita chamada de qualquer site |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` são
injetados pela plataforma. **A service_role nunca sai daqui** — é justamente
por causa dela que criar usuário é Edge Function e não chamada do navegador.

Entram no deploy da VPS (fase 08), junto com o item 5. A VPS contratada e o
domínio estão registrados em [`README.md`](README.md).

---

## 7. Primeiro administrador

Não existe tela para isto, e é intencional: com o cadastro público desligado
(item 1), o primeiro admin não teria como se criar.

1. **Authentication → Users → Add user**, com e-mail e senha.
   A trigger `handle_new_user` cria o perfil como `analista`.
2. Promover, **uma única vez**, pelo SQL Editor:

```sql
update public.profiles set papel = 'admin' where email = 'pessoa@conceito.com.br';
```

Daí em diante ninguém mais precisa de SQL: `admin_definir_papel()` faz o
resto, e recusa que um admin rebaixe a si mesmo ou que o último admin ativo
seja desativado.
