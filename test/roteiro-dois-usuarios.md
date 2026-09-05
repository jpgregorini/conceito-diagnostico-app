# Roteiro — o que só duas pessoas logadas provam

> **Executado em 05/09/2026 por João. Passou nos três passos.** Fica no repo
> como roteiro de regressão: é o que se roda de novo antes de cada corte de
> versão, e depois do deploy na VPS, onde o domínio e o HTTPS mudam.

Tudo o que podia ser verificado por mim já foi: o servidor em
`sql/verificacao-fase-05.sql` (19 asserções) e `sql/verificacao-fase-06.sql`
(20 asserções), rodados no Postgres local e na Supabase; e o comportamento do
cliente no navegador, com a rede real, registrado em
[`verificacao-fase-05.md`](verificacao-fase-05.md) e
[`verificacao-fase-06.md`](verificacao-fase-06.md).

**O que sobra depende de autenticar.** Eu não faço login em nome de ninguém e
não crio conta — então estes três passos são seus. São 10 minutos.

O que eles provam e mais nada: que o sistema se comporta como o esperado com
**dois JWTs reais e duas telas ao mesmo tempo**. O lado do servidor de cada um
deles já está provado; o que falta ver é a tela da segunda pessoa.

---

## Preparo (uma vez)

Os dois usuários já existem no projeto **Banco de Dados CDA**:

| E-mail | Papel |
|---|---|
| `jpgvmoura@outlook.com` | admin |
| `conceitodiagnosticoapp@gmail.com` | analista |

O servidor local já está de pé em `http://localhost:4173`. Se tiver caído:

```bash
cd "/Users/jpgregorini/code/Diagnostico Conceito - App" && npm run dev
```

Abra **duas janelas** de navegador. Não duas abas da mesma janela em modo
normal — use uma janela normal e uma **anônima**, senão as duas compartilham a
mesma sessão e o teste não testa nada.

- Janela A: entre como **admin**
- Janela B (anônima): entre como **analista**

> Se o login travar em "Entrando…", abra o DevTools na aba **Network**, filtre
> por `token?grant_type=password` e me diga o tempo da coluna **Waiting
> (TTFB)**. O servidor responde em 7–166 ms; se do seu lado for minutos, o
> tempo está antes da requisição sair.

---

## Passo 1 — a base carrega e o login custa 3 requisições

**Na janela A**, antes de entrar: abra o DevTools (F12), aba **Network**,
filtro `rest/v1`. Faça o login.

**Esperado:** exatamente **3** requisições — `empresas`, `lancamentos`,
`config_tributos` — todas com status **200**. A tela abre na lista de
empresas.

Se aparecerem 401, a sessão não foi aplicada; me avise.

---

## Passo 2 — fechar e reabrir de verdade

Ainda na **janela A**:

1. Cadastre uma empresa com **Regime Fiscal = Lucro Real** (ou use uma
   existente). Nome e CNPJ podem ser fictícios.
2. Vá em **Diagnósticos › Demais Regimes**, escolha a empresa, aba
   **Lançamento**, competência **JANEIRO**.
3. Preencha **Receita** = `500000` e **% Carga tributária** = `12`. Clique em
   **Salvar**.
4. Anote os 7 impostos que aparecem na tabela (ISS, ICMS, IPI, COFINS, PIS,
   CSLL, IRPJ).
5. Clique em **✓ Fechar**.

**Esperado:** a barra fica verde, mostra `FECHADO` e o selo **alíquotas
congeladas**; embaixo da tabela de impostos aparece a frase "Alíquotas
congeladas no fechamento de …".

6. Vá em **Cadastros → (a tela de impostos)** e mude o **ICMS** de `18` para
   `25`. Salve. *(Só admin consegue — é o esperado.)*
7. Volte ao mês de **janeiro** da empresa.

**Esperado — este é o critério 1 da fase 06:** os 7 impostos estão
**idênticos** aos que você anotou no passo 4. A alíquota nova não entrou.

8. Vá para **FEVEREIRO** da mesma empresa e preencha a mesma receita e carga.

**Esperado — critério 2:** o ICMS de fevereiro é **maior**, porque o mês
aberto acompanha a alíquota vigente.

9. Volte a janeiro e clique em **↺ Reabrir**.

**Esperado:** abre o diálogo pedindo o motivo. Clique em **Reabrir
competência** com o campo vazio → recusa com "Escreva o motivo (pelo menos 5
caracteres)". Escreva `Retificação da GIA` e confirme.

10. Vá em **Gestão › Auditoria de Fechamento**.

**Esperado:** dois eventos da empresa — `fechado` e `reaberto` —, com o
**seu nome**, a data, e o motivo na linha da reabertura.

> Ao terminar, devolva o ICMS para `18` na tela de impostos.

---

## Passo 3 — duas pessoas na mesma competência

Este é o único que precisa das duas janelas ao mesmo tempo. Cobre o critério 4
da fase 05 e o 8 da fase 06.

### 3a — gravação concorrente

1. **Janela A** e **janela B**: abram a **mesma empresa**, **mesma
   competência**, aba **Lançamento**. Deixem as duas abertas, sem recarregar.
2. **Na janela A**: mude a Receita para `111111` e clique em **Salvar**.
   Deve salvar normalmente.
3. **Na janela B** (que carregou antes e não sabe da mudança): mude a Receita
   para `222222` e clique em **Salvar**.

**Esperado na janela B:** modal **"Alterado por outro usuário"**, com a opção
de recarregar, e o carimbo do rodapé em vermelho: `NÃO SALVO — alterado por
outro usuário`.

4. Clique em **Confirmar** para recarregar na janela B.

**Esperado:** a tela passa a mostrar `111111` — o que a janela A gravou. **O
dado da primeira pessoa não foi perdido**, e a segunda foi avisada em vez de
sobrescrever em silêncio.

### 3b — reabertura enquanto o outro trabalha

1. **Janela A**: feche **JANEIRO** e depois **FEVEREIRO** da empresa de Lucro
   Real (as duas com receita e carga preenchidas, e com algum crédito/débito
   de ICMS em janeiro para a cadeia existir).
2. **Janela B**: abra **FEVEREIRO** dessa empresa. Deixe aberta.
3. **Janela A**: reabra **JANEIRO** com justificativa.

**Esperado na janela A:** antes de confirmar, o diálogo lista as competências
afetadas — deve aparecer **FEV/2026** (ou o ano que você usou) sob o aviso
"⚠️ A cadeia de ICMS será afetada".

4. **Janela B**, sem recarregar: tente **↺ Reabrir** fevereiro, ou salvar
   qualquer alteração nele.

**Esperado:** conflito avisado, nada perdido em silêncio. Depois de
recarregar, o saldo anterior de fevereiro reflete janeiro estar aberto.

---

## O que me mandar

Só o que der errado. Para cada passo que não bater com o esperado:

- o passo (ex.: "3a, item 3")
- o que apareceu na tela
- o que estiver em vermelho no console do DevTools (aba **Console**)

Se tudo bater, me diga "passou" que eu fecho o registro nos dois arquivos de
verificação e nas fases 05 e 06.
