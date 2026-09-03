# 09 — Verificação e Handoff

**Estimativa:** 8-10h · **Depende de:** 02 e 08

---

## Objetivo

Provar que o sistema funciona sob uso real, deixar o escritório capaz de operá-lo sem depender de mim para tarefas do dia a dia, e encerrar formalmente.

---

## Tarefas

### 9.1 — Testes E2E

Playwright contra o ambiente `dev`.

- [ ] Login válido, inválido, e recuperação de senha
- [ ] Criar empresa, editar, excluir; confirmar que não ressuscita
- [ ] Lançamento no Simples: preencher, salvar, fechar, tentar editar fechado
- [ ] Lançamento em Demais Regimes: mesmo ciclo, pelo caminho `toggleFechamentoComp`
- [ ] Dois usuários na mesma competência: o segundo recebe conflito
- [ ] Importar PDF e aplicar valores
- [ ] Gerar DRE, imprimir e copiar como imagem
- [ ] Analista não acessa a tela de usuários, nem forçando pelo console
- [ ] Backup e restauração

### 9.2 — Verificação de segurança

Roteiro executado e registrado com a saída de cada comando.

- [ ] **C1** — analista: `supa.from('profiles').update({papel:'admin'}).eq('id', user.id)` → erro
- [ ] **C2** — `supa.auth.signUp({..., options:{data:{papel:'admin'}}})` → recusado
- [ ] **C4** — backup com `id` = `x');alert(1);//` → rejeitado; forçado no banco, o clique não executa
- [ ] Usuário desativado perde acesso
- [ ] Payload em razão social, sócio, observações e nome de imposto continua inerte
- [ ] Headers de segurança presentes; SSL Labs A ou superior

### 9.3 — Carga

- [ ] 15 sessões simultâneas por 5 minutos: login, listagem, edição, fechamento
- [ ] Não é teste de performance — é confirmação de que nada quebra no volume real
- [ ] Observar limites do plano Supabase (conexões, requisições)

### 9.4 — `docs/OPERACAO.md`

Escrito para quem não programa.

- [ ] Criar usuário novo
- [ ] Resetar senha de alguém
- [ ] Desativar quem saiu do escritório
- [ ] Alterar alíquota de imposto e o que isso afeta
- [ ] Consultar o log de fechamento
- [ ] Reabrir competência e as consequências na cadeia de ICMS
- [ ] Restaurar backup
- [ ] "O sistema está fora do ar": o que verificar e a quem ligar
- [ ] Contatos e horário de atendimento

### 9.5 — Treinamento

- [ ] Chamada de 45 min com o contador e 2 pessoas-chave
- [ ] Gravar e deixar disponível
- [ ] Roteiro: entrar, o que mudou em relação à versão local, fechamento e auditoria, o que fazer quando der erro
- [ ] Deixar claro que **a versão local não deve mais ser usada** — duas fontes de verdade é o pior cenário

### 9.6 — Transferência de acessos

- [ ] Supabase: contador como owner da organização
- [ ] VPS: credenciais entregues por canal seguro (gerenciador de senhas), **nunca** junto com o código
- [ ] Domínio e DNS
- [ ] Repositório
- [ ] Documentar onde cada credencial vive

> Vale relembrar o que a auditoria constatou: o arquivo `CREDENCIAIS-CONFIDENCIAL.txt` entregue no início **não continha segredo nenhum** — verificado. A partir da produção, passa a conter. O canal muda.

### 9.7 — Encerramento

- [ ] Termo de aceite assinado
- [ ] Entrega da fase 10 (débitos conhecidos) junto com o aceite
- [ ] Definir início do contrato de manutenção ou desligamento formal
- [ ] Combinar o período em que a versão local fica acessível em leitura

---

## Arquivos criados

```
test/e2e/                    # specs Playwright
docs/OPERACAO.md             # manual do escritório
docs/ACEITE.md               # roteiro de verificação com saídas registradas
```

---

## Critério de saída

1. Suíte E2E verde
2. Roteiro de segurança executado, com saída registrada em `ACEITE.md`
3. Teste de carga sem erro
4. `OPERACAO.md` revisado pelo contador, que confirma conseguir seguir sozinho
5. Treinamento realizado e gravação entregue
6. Acessos transferidos e confirmados pelo cliente
7. Termo de aceite assinado
8. Fase 10 entregue

---

## Riscos

| Risco | Mitigação |
|---|---|
| Equipe continuar usando a versão local em paralelo | Deixar explícito no treinamento e no `OPERACAO.md`. Combinar prazo de desligamento. |
| Contador descobrir divergência de número durante o treinamento | A paridade da fase 07 já foi validada por ele. Se aparecer, é achado novo — registrar, não improvisar correção ao vivo. |
| Limite do plano Supabase estourar no teste de carga | Medir antes; se apertar, revisar o plano contratado. |
| Credenciais transmitidas por canal errado na pressa | Gerenciador de senhas definido **antes** da fase começar. |
