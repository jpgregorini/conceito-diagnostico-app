# Verificação — Fase 04 · Autenticação

> **Este documento teve três passagens.** A primeira fechou 8 de 10: os
> critérios 3 e 8 dependiam de SMTP e o 4 de configuração de senha. A segunda,
> depois de o cliente configurar SMTP e templates, fechou 3 e 8. A terceira,
> depois de o cliente desligar o cadastro público e pôr o mínimo em 10, fechou
> o 4.
>
> **10 de 10.** Cada item de painel está em `infra/supabase-config-manual.md`,
> e `npm run check:auth` pergunta ao servidor em vez de acreditar na lista.

Executado em 04/09/2026, contra o projeto Supabase real
**Banco de Dados CDA** (`pjuqpjdjngzhxiayakfp`) e o build servido em
`http://localhost:4173` — origem segura, como a produção será.

Nada foi verificado por leitura de código. Cada linha abaixo foi rodada.

---

## Critérios de saída

| # | Critério | Resultado |
|---|---|---|
| 1 | Sem sessão → tela de login; nenhum caminho para usar sem autenticar | **passou** |
| 2 | Login válido entra; inválido dá mensagem em português | **passou** |
| 3 | Esqueci a senha → e-mail → nova senha funciona | **passou**, menos a caixa de entrada |
| 4 | Senha < 10 recusada no cliente **e** no servidor | **passou** |
| 5 | Analista não vê Usuários; forçar pelo console não renderiza | **passou** |
| 6 | Gating de fechamento vale nos dois regimes | **passou** |
| 7 | Campo "Seu nome" mostra o usuário logado, `readOnly` | **passou** |
| 8 | Admin cria usuário; o novo nasce analista | **passou** |
| 9 | Admin desativa usuário; o desativado perde acesso | **passou** |
| 10 | Sem config, erro claro e nenhum modo local | **passou** |

**10 de 10.**

Sobra um passo que não é critério e não é código: ninguém abriu a caixa de
entrada para ver o e-mail chegar e conferir o texto do template em português.
Está provado que o servidor de e-mail aceitou a mensagem, não que ela chegou.
É item do roteiro de handoff da fase 09.

---

## Detalhe do que foi medido

### 1 · 10 — não existe porta dos fundos

Abrir o app sem sessão mostra o overlay e mais nada: `#content` e `#navmenu`
vazios, `AUTH.id === null`, `can('fechar') === false`.

O build sem `SUPABASE_URL`/`SUPABASE_ANON_KEY` foi gerado de verdade (movendo
o `.env.local`) e servido numa porta separada. Resultado: **"Sistema não
configurado"**, e o build avisa em stderr. Não há fallback para modo local — o
app antigo funcionava sozinho no navegador, e esse caminho foi fechado de
propósito.

### 2 — mensagens

Senha errada devolve **"E-mail ou senha inválidos."**, não
`Invalid login credentials`. A tradução foi exercitada por unit test em oito
famílias de erro do GoTrue (`test/unit/auth.test.js`), e o erro sem tradução
conhecida mostra o original em vez de sumir.

### 4 — cliente e servidor param no mesmo lugar

Na primeira passagem o servidor exigia 6, e a senha de 9 caracteres passava
por baixo do cliente — quem chamasse `auth.updateUser()` com a anon key não
passa pela tela. Depois de *Minimum password length* = 10, medido com uma
sessão real:

| Senha | Cliente | Servidor |
|---|---|---|
| 8 caracteres | recusa | recusa — `Password should be at least 10 characters` |
| 9 caracteres | recusa | recusa — mesma mensagem |
| 10 caracteres | aceita | aceita |

A fronteira é exatamente 10 dos dois lados. `SENHA_MIN` em
`src/auth/session.js` não precisou mudar: a fase foi escrita esperando este
valor, e o que faltava era o servidor concordar.

### 3 e 8 — o SMTP mudou tudo

**Primeira passagem, com o SMTP embutido:** a segunda criação de usuário na
mesma hora voltou `over_email_send_rate_limit`. O plano já previa SMTP
próprio; a medição deu o número.

**Segunda passagem, com SMTP próprio.** O log do GoTrue registra a troca no
instante da configuração:

```
env GOTRUE_RATE_LIMIT_EMAIL_SENT changed, updating Email limiter from 2/1h to 30
```

Com isso:

- **Criar usuário pela tela funciona.** "Bruno Convidado" foi criado pela
  interface, em 7 s. No banco: `papel = analista`, `invited_at` e
  `confirmation_sent_at` gravados, `email_confirmed_at` ainda nulo — o convite
  saiu e espera a pessoa definir a senha. Critério 8 fechado.
- **Recuperação de senha responde.** O `POST /auth/v1/recover` levou 1,4 s e
  voltou 200 sem erro no log — handshake de SMTP de verdade, mensagem aceita
  pelo servidor. Um segundo pedido para o mesmo e-mail dentro de 60 s volta
  429: é o limite por endereço do GoTrue, não do SMTP, e é desejado.

O que continua verificado da primeira passagem:

- **Autorização.** Analista chamando `admin-create-user` recebe *"Somente
  administrador pode criar usuários."* — a função pergunta o papel ao banco
  via `papel_atual()`, então um admin desativado também não passa.
- **Papel.** Um usuário criado com `papel: "admin"` no metadado nasce
  `analista`. Quem decide é a trigger, não o chamador.
- **Sem conta órfã.** Quando o envio falha, o GoTrue desfaz a criação.
- **Trocar senha ponta a ponta.** `updatePassword` rodado de verdade: a senha
  nova entra, a antiga passa a devolver `Invalid login credentials`.
- **Link expirado.** Chegar na URL com
  `#error=access_denied&error_code=otp_expired` mostra *"O link expirou ou já
  foi usado. Peça uma nova recuperação de senha."* — e não uma tela de login
  muda.

**O que ninguém verificou ainda:** a caixa de entrada. Está provado que o
servidor de e-mail aceitou a mensagem — não que ela chegou, nem como ficou o
texto do template em português. Um envio para um endereço que alguém do
escritório consiga abrir fecha esse último passo. É o único item do critério 3
que depende de gente, não de código.

### 5 — a tela de usuários some, e a API também

Como analista:

- o grupo "Administração" não aparece na nav;
- `state.nav='usuarios'; render()` volta para Empresas;
- `viewUsuarios()` chamada direto devolve "Sem permissão para esta tela.";
- e — o que de fato importa — o servidor recusa: `admin_definir_papel` e
  `admin_definir_ativo` respondem *"Somente administrador…"*, e a Edge
  Function responde 403.

Esconder botão é conveniência. A recusa está no banco.

### 6 — os dois caminhos de fechamento

Este é o bug que o plano mandou não portar. A variante de referência fazia o
gating com `String.replace` sobre o HTML já montado; o regex não casava mais
com o app de produção, `replace` não avisa quando não casa, e o botão
continuava lá. E só o Simples era interceptado.

Com `can('fechar')` devolvendo `false`:

| | botão no HTML | texto "Somente leitura" |
|---|---|---|
| Simples (`fechamentoBar`) | não | sim |
| Demais Regimes (`drFechamentoBar`) | não | sim |

Chamar `toggleFechamento()` e `toggleFechamentoComp()` pelo console: nenhuma
competência mudou de estado, e o aviso apareceu. Sem regex em lugar nenhum — o
botão é emitido condicionalmente.

### 7 — identidade real

`#usuarioAtual` mostra o nome da sessão e tem `readOnly === true`.
`usuarioAtual()` lê de `AUTH.nome`. `setUsuario()` foi removida — o campo era
um `<input>` livre em que qualquer um digitava qualquer nome antes de fechar o
mês.

### 9 — desativar tem efeito nas duas camadas

Depois de `admin_definir_ativo(alvo, false)`:

- **Cliente:** o login mostra *"Seu acesso foi desativado. Fale com o
  administrador."* e a sessão do GoTrue é derrubada, para não deixar o usuário
  num limbo em que recarregar parece quase funcionar.
- **Servidor**, com um cliente cru e a senha ainda válida: `papel_atual()`
  devolve `null`, `empresas` e `lancamentos` voltam 0 linhas, e o insert é
  recusado com *"new row violates row-level security policy"*. A única linha
  visível é o próprio perfil — que é o que permite ao app explicar o motivo.

E as travas da fase 03 continuam de pé: admin não desativa nem rebaixa a si
mesmo.

---

## Achados durante a fase

### Vazamento que eu mesmo criei na tela de recuperação

Minha primeira versão mostrava o erro de limite de envio quando ele
acontecia. Medido: e-mail **inexistente** volta na hora com a mensagem
genérica; e-mail **cadastrado** tenta enviar, bate no limite e mostra outra
mensagem. A diferença entre as duas respondia "essa pessoa trabalha aqui?".

Corrigido: a tela mostra sempre *"Se este e-mail estiver cadastrado, o link
chega em instantes."* O motivo real vai para o console, para quem der suporte.

### Erro da Edge Function chegava em inglês e sem sentido

Em resposta não-2xx o supabase-js devolve `data: null` e
*"Edge Function returned a non-2xx status code"*; o corpo com a explicação
fica escondido em `error.context`. Sem lê-lo, todo erro da tela de usuários
seria essa mesma frase. `erroDaFuncao()` abre o corpo.

Na mesma linha: o GoTrue recusa domínios que não resolvem (`@conceito.local`),
e a função devolvia 500. É erro de quem digitou — agora é 400, com
*"O servidor de e-mail recusou este endereço. Confira o domínio."*

### Logout comia o próprio aviso

`signOut()` dispara `SIGNED_OUT`, e o ouvinte de `onAuthStateChange` chamava
`logout()` de novo, sem argumento — a segunda chamada repintava a tela de
login por cima e o aviso de inatividade sumia. Uma trava de reentrância
resolve; o ouvinte continua servindo para o logout que vem de fora (token
revogado, outra aba).

### O que era da minha semeadura, não do app

Inserir em `auth.users` por SQL deixando `confirmation_token` e companhia
`NULL` faz o GoTrue responder *"Database error querying schema"* no login —
ele lê essas colunas como texto. São dados de teste; ficou registrado para não
custar a mesma hora de novo.

---

## O que a automação de navegador não conseguiu testar

O `key` sintético da ferramenta chega com `key: ''`, `code: ''` e
`keyCode: 0` — nenhum app consegue reagir a isso. O Enter dos campos de login
foi exercitado disparando um `KeyboardEvent` real (`key: 'Enter'`), que passa
pela mesma delegação `data-enter`. É verificação por evento sintético, não por
tecla de verdade; entra no roteiro de E2E da fase 09.

Logout por inatividade: o valor de 60 min está em `INATIVIDADE_MS` e o caminho
de saída foi exercitado direto. Esperar uma hora não é teste; confirmar o
número com o cliente é item de handoff.

---

## Configuração de painel, conferida contra o servidor

`npm run check:auth` sonda o projeto de verdade em vez de acreditar na lista.
Última execução:

```
  ok    Cadastro público desligado — GoTrue recusa /signup
  ok    Senha mínima = 10 — servidor exige 10 (sessão)
  ok    URL do app na allowlist de redirect — http://localhost:4173 aceito
  ok    Endpoint de recuperação responde — HTTP 200 em 469 ms
```

**A sonda tinha um ponto cego, e ele apareceu na hora errada.** Fechar o
cadastro público — que é o certo — tirou o único caminho anônimo de perguntar
o mínimo de senha. A versão anterior registrava isso como `aviso` e mesmo
assim imprimia *"Configuração de autenticação conferida"*: dava por conferido
justamente o item que ninguém tinha medido.

Corrigido em duas frentes:

- **sonda com sessão**, opcional, por `CHECK_AUTH_EMAIL` / `CHECK_AUTH_SENHA`.
  Ela tenta trocar a senha por **um** caractere — abaixo de qualquer mínimo
  que a Supabase aceite configurar, então a recusa é garantida e a mensagem
  traz o número. Confirmado que não é destrutivo: depois da sonda, o login com
  a senha original continuou funcionando;
- **resumo honesto**: item não alcançado aparece como `?` e o fim diz
  *"Nada reprovado, mas N item(ns) esta sonda não alcançou. Não é o mesmo que
  estar certo."*, com saída 0 — não é falha, mas também não é aprovação.

Também medido nesta passagem, já com o domínio comprado:

```
$ npm run check:auth https://conceitodiagnostic.com.br
FALHA URL do app na allowlist de redirect — RECUSADO — cai em http://localhost:3000
```

Em dev não atrapalha, porque a allowlist padrão cobre localhost. Em produção,
sem o domínio nos campos de URL Configuration, quem clicar no link do e-mail
cai numa página que não existe. É item da fase 08, registrado em
`infra/README.md` e no item 5 do documento de configuração manual.

> **Nota de 05/09/2026:** o domínio mudou para `appconceito.com.br`. A medição
> acima fica como está — é o que foi rodado no dia. A pendência continua a
> mesma, agora com o outro nome.

---

## Pipeline

```
build      2 042 715 bytes, config injetada por ambiente
paridade   zero divergência — +64 funções e −1 declaradas em test/paridade-desvios.json
testes     36 passando (9 novos, de auth)
lint       3 erros — os mesmos três herdados da entrega original
sql        7 arquivos, sintaxe conferida
advisor    5 avisos, os mesmos da fase 03; nenhum novo
```

Banco ao fim: `auth.users` 0 · `profiles` 0 · `empresas` 0 · `lancamentos` 0 ·
`config_tributos` 6. Todo usuário de teste apagado — inclusive as contas
temporárias usadas para medir a política de senha.
