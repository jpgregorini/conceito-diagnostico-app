# Roteiro — reabrir competência é ato de administrador (009)

**Por que é roteiro e não teste automático.** A regra só se prova com duas
sessões reais, cada uma com o seu papel. Simular login aqui testaria o
simulador, não a Supabase.

**Etapa 0 já está feita.** As migrations `009_reabertura_admin` e
`010_reabertura_papel_nulo` foram aplicadas na Supabase de produção
(`pjuqpjdjngzhxiayakfp`) em **09/09/2026**, e conferidas na própria base:

- `reabrir_competencia` está na versão 010 (`is distinct from 'admin'`);
- `fechar_competencia` **não** foi tocada — continua em `('admin','analista')`;
- `authenticated` executa, `anon` não;
- `security definer` e `search_path=public` preservados;
- advisors de segurança sem aviso novo.

A 010 existe porque a 009, sozinha, tinha um furo: `papel_atual()` devolve NULL
para usuário **desativado**, e `NULL <> 'admin'` é NULL, não `true` — a trava
não pegava. Reproduzido no Postgres local como falha de teste e corrigido com
`is distinct from`, que é o padrão que a fase 03 já usava. Ver débito 2.7 em
`docs/10-debitos-conhecidos.md` para as outras quatro funções com o mesmo furo,
essas ainda **abertas**.

Falta só **subir o app novo** (o build está em `dist/`) e rodar as etapas 1 a 3
com contas reais.

---

## Etapa 1 — como ANALISTA: fechar ainda funciona

O que não pode ter mudado é a rotina de quem trabalha.

| Passo | Esperado |
|---|---|
| 1. Entrar com uma conta de papel **Analista** | Entra normal |
| 2. Abrir uma empresa, escolher um mês com valores | Barra de fechamento em **ABERTO**, âmbar |
| 3. Clicar **✓ Fechar** | Vira **FECHADO**, verde, com data e o nome do analista |
| 4. Abrir a aba **Auditoria** | Linha `fechado`, com o nome dele |

Se qualquer passo falhar, **pare**: a migration passou do alvo.

## Etapa 2 — como ANALISTA: reabrir sumiu

Ainda logado como analista, no mês que acabou de fechar:

| Passo | Esperado |
|---|---|
| 5. Olhar a barra de fechamento | **Não há botão.** No lugar: `🔒 Reabertura é atribuição do administrador` |
| 6. Ler o aviso do mês fechado, abaixo da barra | Termina com *"Para editar, peça a reabertura a um **administrador**."* — e **não** com "Use ↺ Reabrir acima" |
| 7. Repetir nos **dois** regimes: uma empresa do Simples e uma de Lucro Real/Presumido | Mesmo comportamento nas duas barras |

**Passo 8 — a trava de verdade.** Esconder botão não protege nada; quem
protege é o banco. Com F12 aberto (Console), ainda como analista, colar:

```js
alternarFechamento(getEmp(), state.ano, state.mes)
```

Esperado: um aviso vermelho *"Reabrir a competência é atribuição do
administrador."* e **nenhum popup de justificativa**.

**Passo 9 — furando também o guard da tela.** Ainda no Console:

```js
pedirReabertura(getEmp(), state.ano, state.mes)
```

O popup abre (esta função não tem guard — é o guard de `alternarFechamento`
que ela normalmente atravessa). Escrever um motivo qualquer com 5+ letras e
clicar **Reabrir competência**.

Esperado: a reabertura **falha**, com a mensagem *"Seu perfil não permite esta
alteração. Se precisar dela, fale com o administrador."* — e o mês continua
**FECHADO** ao fechar o popup.

> Este é o passo que importa. Se ele reabrir o mês, a etapa 0 não foi feita
> ou não pegou: a tela está certa e o servidor está velho.

**Passo 10 — a trilha não mente.** Na aba **Auditoria**, filtrar por essa
empresa. Esperado: **nenhuma** linha `reaberto`. Uma tentativa recusada não
pode aparecer como reabertura acontecida.

## Etapa 3 — como ADMINISTRADOR: reabrir funciona

Sair e entrar com uma conta de papel **Administrador**, na mesma empresa e mês.

| Passo | Esperado |
|---|---|
| 11. Olhar a barra | Botão **↺ Reabrir** está lá |
| 12. Clicar | Popup pede o motivo; se houver meses seguintes com ICMS, o aviso âmbar da cadeia aparece |
| 13. Escrever menos de 5 letras e confirmar | Recusado, com aviso — ser admin não dispensa justificar |
| 14. Escrever um motivo real e confirmar | Mês volta para **ABERTO** |
| 15. Aba **Auditoria** | Linha `reaberto`, com o nome do **admin** e o motivo escrito |

## Etapa 4 (opcional) — o usuário desativado

Só vale a pena se você quiser ver a 010 funcionando. Precisa de uma conta
descartável.

| Passo | Esperado |
|---|---|
| 16. Como admin, criar um usuário de teste com papel **Analista** | Aparece na lista |
| 17. Entrar com ele em outro navegador (ou aba anônima) e deixar a sessão aberta | Entra normal |
| 18. Voltar ao admin e **desativar** essa conta | Some da rotina |
| 19. Na aba do desativado, sem recarregar, tentar reabrir pelo Console (passo 9) | **Recusado.** Antes da 010 isto reabria o mês |

> É a janela do token: desativar impede login novo, não invalida o token que já
> foi emitido. Por isso o débito 2.7 recomenda também derrubar a sessão pelo
> painel (Authentication → Users → Sign out user) ao desligar alguém.

---

## Registro

| Etapa | Data | Quem | Resultado |
|---|---|---|---|
| 0 — migrations 009 + 010 na Supabase | 09/09/2026 | Claude | **feito e conferido** |
| 1 — analista fecha | | | |
| 2 — analista não reabre (passos 5-10) | | | |
| 3 — admin reabre (passos 11-15) | | | |
| 4 — desativado não reabre (opcional) | | | |
