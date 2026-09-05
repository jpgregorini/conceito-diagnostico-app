# Roteiro — a migração de verdade

O código da fase 07 está pronto e verificado: 23 asserções no Postgres local e
na Supabase, 27 testes de unidade e a tela exercitada no navegador
([`verificacao-fase-07.md`](verificacao-fase-07.md)).

**O que falta não é código.** Falta o arquivo de backup real do escritório e a
janela combinada com o contador. Duas coisas que não são minhas para decidir.

Este roteiro é o que se faz com elas.

---

## Antes de tudo: o arquivo

Peça a quem usa a versão local hoje:

1. Abrir o sistema atual, clicar em **Backup** na barra lateral.
2. Guardar o `.json` gerado.
3. **A partir daí, anotar tudo que continuar digitando na versão local.** Vai
   ter de ser refeito à mão depois do corte — o backup é um retrato, não uma
   transação.

> O arquivo tem dado de cliente do escritório. Ele **não entra no repositório**
> e não deve ser copiado para fora do necessário. Trabalhe no ambiente do
> cliente sempre que possível e apague as cópias ao fim.

---

## Etapa 1 — ensaio (7.6)

Repetir até rodar **limpo duas vezes seguidas**. Ensaio não grava nada, então
pode repetir à vontade.

1. Entre no sistema como **admin**.
2. **Administração › Importar backup**.
3. Escolha o arquivo.

**O que aparece:** o quadro "O que o arquivo contém" — empresas, lançamentos,
competências fechadas e a **receita bruta de cada ano**.

4. **Mostre esse quadro ao contador antes de seguir.** É o número que ele
   reconhece. Se a receita de um ano não for a que ele espera, o problema está
   no arquivo e importar não resolve.

5. Leia os avisos. Nenhum impede a importação, mas cada um vira um fato na
   base:

| Aviso | O que significa |
|---|---|
| `empresa sem razão social` | entra sem nome, aparece vazia na lista |
| `competência "AAAA-MM" NÃO será importada` | chave ilegível; aquele mês **não vem** |
| `N empresas com o mesmo CNPJ` | entram separadas. Se forem matriz e filial, resolva no arquivo antes — o sistema não junta sozinho (débito 1.5) |

6. Clique em **1 · Rodar ensaio**. O servidor lê o mesmo arquivo e responde com
   os números dele.

**Esperado:** a coluna "Arquivo" e a coluna "Servidor" são idênticas. Se
diferirem, pare — o arquivo não chegou inteiro ao servidor.

---

## Etapa 2 — importar (7.4)

1. Confirme com o contador que ele **parou de usar a versão local**.
2. Digite `IMPORTAR` no campo de confirmação e clique em **Importar agora**.

**Esperado:** o quadro **✓ Importado**, com as três contagens e a receita de
cada ano comparadas com o arquivo, e a frase **"Paridade confirmada"**.

**Se aparecer ⚠ Importado COM DIVERGÊNCIA:** não libere o acesso e me chame.
Divergência é bug, não arredondamento — a tela mostra exatamente qual número
não bateu e de qual lado.

---

## Etapa 3 — conferência humana (critério 5)

O único critério da fase que nenhuma asserção substitui.

Peça ao contador para escolher **3 empresas** — de preferência uma do Simples,
uma de Demais Regimes e uma com mês fechado — e conferir, campo a campo,
contra a versão local:

- cadastro: razão social, CNPJ, código, regime, responsável, sócios
- um mês aberto: receita, compras, folha, e o DRE
- um mês fechado: **os impostos têm de ser os mesmos**, e a barra tem de dizer
  FECHADO com a data e o nome originais

Anote o "confere" dele. É essa assinatura que autoriza a fase 08.

---

## Etapa 4 — corte (7.7)

1. Guarde o backup de origem **fora do repositório**, em local seguro.
2. Libere o acesso web para o escritório.
3. Mantenha a versão local acessível **em modo leitura** por algumas semanas,
   como rede de segurança.
4. Refaça na web o que tiver sido digitado na versão local depois da exportação
   (o que foi anotado no primeiro passo).

---

## Se precisar rodar de novo

Rodar a importação duas vezes **não duplica nada e não sobrescreve nada** —
está verificado. Cada empresa recebe um id derivado do id antigo, e a segunda
rodada esbarra na chave primária. O que alguém tiver corrigido pela tela depois
da primeira rodada **continua corrigido**.

O que a reimportação NÃO faz: ressuscitar uma empresa ou competência que foi
excluída depois. Para isso existe a restauração, que é outro caminho.

---

## O que me mandar

- o quadro de contagens do ensaio (print serve)
- o resultado da importação, com a linha de paridade
- qualquer aviso que o contador não souber resolver

Com a conferência das 3 empresas aprovada, fecho a fase 07 e a 08 (deploy na
VPS) fica destravada.
