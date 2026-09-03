# Diagnóstico Conceito — App com controle de acesso

Pasta pronta para compartilhar com a equipe. Contém:

| Arquivo | O que é |
|---|---|
| **Diagnostico Conceito.html** | O aplicativo (abre no navegador). Já tem **login e papéis**. |
| **supabase-schema.sql** | Script do banco de dados (rodar no Supabase). |
| **README.md** | Este guia. |

---

## 1. Usar agora (modo local — sem Supabase)

1. Dê **duplo clique** em `Diagnostico Conceito.html`.
2. No **primeiro acesso**, a tela pede para **criar o usuário administrador** (nome, e-mail e senha).
3. Depois é só **entrar** com e-mail e senha.

No modo local, os dados e os usuários ficam **neste computador** (no navegador). Use **Backup** (barra lateral) para gerar um arquivo `.json` e guardar numa pasta compartilhada (OneDrive/Drive); em outra máquina use **Restaurar**.

> Segurança: o modo local é adequado para um computador do escritório. Para acesso de **vários usuários com dados centralizados e login de verdade**, conecte o Supabase (passo 3).

---

## 2. Papéis (autorização)

| Papel | O que pode fazer |
|---|---|
| **Administrador** | Tudo + **gerenciar usuários** (menu Administração › Usuários). |
| **Analista** | **Acesso liberado a tudo** — Cadastros, Diagnósticos, Gestão de Fechamento, lançar e fechar o mês. (Não gerencia usuários.) |

> Regras de restrição mais finas (ex.: analista ver só as empresas onde é responsável) podem ser adicionadas depois — é só pedir.

---

## 3. Conectar o Supabase (quando quiser dados centralizados)

### 3.1 Criar o projeto e rodar o SQL
1. Crie uma conta em **https://supabase.com** e um projeto novo.
2. No menu **SQL Editor**, cole todo o conteúdo de **`supabase-schema.sql`** e clique em **Run**.
   - Isso cria as tabelas `profiles`, `empresas`, `lancamentos`, `fechamento_log`, as regras de segurança (RLS) por papel e o gatilho que cria o perfil no cadastro.

### 3.2 Pegar as chaves
Em **Project Settings › API**, copie:
- **Project URL** (ex.: `https://xxxxxxxx.supabase.co`)
- **anon public key** (uma chave longa)

### 3.3 Ligar no app
Abra o `Diagnostico Conceito.html` num editor de texto e, no início do script, preencha:

```js
const SUPABASE_CONFIG = {
  url: 'https://xxxxxxxx.supabase.co',
  anonKey: 'COLE_AQUI_A_ANON_KEY'
};
```

Salve e recarregue. O app passa a usar o Supabase (login e dados na nuvem).

### 3.4 Criar o primeiro administrador
1. No Supabase, **Authentication › Users › Add user** (e-mail + senha).
2. Ainda no SQL Editor, promova esse usuário a admin:
   ```sql
   update public.profiles set papel = 'admin'
   where email = 'seu-email@dominio.com';
   ```
3. Os demais usuários você cria em **Authentication › Users**; o papel padrão é `analista`. Para tornar alguém admin, ajuste a coluna `papel` em **Table Editor › profiles** (`admin` ou `analista`).

> Importante: para o Supabase funcionar, a rede do escritório precisa liberar o acesso a `*.supabase.co`. O leitor de PDF continua **100% local** (não depende de internet).

---

## Observações técnicas
- O app é **um único arquivo HTML** autossuficiente (pdf.js e supabase-js embutidos) — funciona offline no modo local; só precisa de internet para a **consulta de CNPJ (BrasilAPI)** e para o **Supabase**, quando conectado.
- A segurança real (quem vê o quê) é garantida pelo **RLS do Supabase** no servidor. No modo local o controle é na interface (adequado para uso em um computador do escritório).
- Ao conectar o Supabase, os dados existentes no modo local **não migram sozinhos**. Se precisar migrar, me avise que eu preparo um importador.
