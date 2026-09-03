# Diagnóstico Conceito — Guia de Entrega (Handoff)

> Documento para o desenvolvedor que vai colocar o projeto em produção.
> Escritório: **Conceito Assessoria e Negócios**.

---

## 1. O que o projeto faz

Aplicativo web de **diagnóstico contábil/fiscal** para clientes de um escritório de contabilidade. Lê PDFs fiscais e de folha (PGDAS-D, relatórios Domínio/Contimatic, "Resumo por Acumulador", "Demonstrativo EFD PIS/COFINS"), calcula DRE, apuração de ICMS, créditos de PIS/COFINS/CBS e gera um Painel Anual e um DRE estilizado por empresa/competência. Atende **Simples Nacional** e **Demais Regimes** (Lucro Real/Presumido).

---

## 2. Stack tecnológica

| Item | Detalhe |
|---|---|
| Linguagem | **JavaScript (ES6), HTML5, CSS3** — sem framework (vanilla JS) |
| Tipo | **App single-file, 100% client-side** (roda no navegador; sem back-end obrigatório) |
| Build | **Nenhum** — não há bundler, transpiler ou etapa de compilação |
| Gerenciador de pacotes | **Nenhum** (não há `package.json`, `node_modules`, `requirements.txt` etc.) |
| Bibliotecas | **pdf.js 3.11.174** e **html2canvas 1.4.1** — **embutidas inline** no próprio HTML (não via CDN, ver seção 9) |
| Back-end (opcional) | **Supabase** (Postgres + Auth) — scaffold preparado, **não conectado** (ver seção 7 e pasta `backend-supabase/`) |

> Importante: o arquivo principal é grande (~1,7 MB) porque as bibliotecas estão embutidas dentro dele. Isso é **intencional**.

---

## 3. Estrutura de pastas

```
entrega-projeto/
├── Diagnostico Simples Nacional.html   ← O APP (código-fonte principal, versão de produção)
├── README-ENTREGA.md                   ← este arquivo
├── .env.example                        ← nomes das variáveis (sem valores reais)
├── docs/
│   ├── Mapa Painel Anual - Conceito.html   ← regras de preenchimento de cada campo
│   └── Mapa Painel Anual - Conceito.pdf
└── backend-supabase/                   ← OPCIONAL: login + dados centralizados
    ├── supabase-schema.sql             ← script do banco (rodar no Supabase)
    ├── README-supabase.md              ← passo a passo de conexão
    └── Diagnostico Conceito (variante com login - referencia).html
```

Todo o código do app está em **um único arquivo**: `Diagnostico Simples Nacional.html`. Não há mais nada a instalar para ele funcionar.

---

## 4. Instalar dependências

**Nenhuma.** Não há dependências para instalar — tudo já está embutido no HTML.

```
# (não há npm install / pip install — o projeto não usa gerenciador de pacotes)
```

---

## 5. Rodar localmente

Duas formas (qualquer uma funciona):

**A) Abrir direto** (mais simples): dê duplo clique no arquivo `Diagnostico Simples Nacional.html` — abre no navegador padrão. Foi assim que o app foi usado no desenvolvimento.

**B) Servir como estático** (recomendado para testar em rede / produção):

```bash
# a partir da pasta entrega-projeto
python3 -m http.server 8080
```
Depois abra: **http://localhost:8080/Diagnostico%20Simples%20Nacional.html**

> Em produção, basta hospedar esse HTML em **qualquer servidor de arquivos estáticos** (Nginx, Apache, Vercel, Netlify, S3+CloudFront, GitHub Pages etc.). Pode-se renomear o arquivo para `index.html` para abrir na raiz do domínio.

---

## 6. Porta

- **Não há porta fixa própria.** O app é estático.
- Se usar o servidor de teste do passo 5B, a porta sugerida é **8080** (pode trocar).

---

## 7. Banco de dados

- **Por padrão NÃO usa banco de dados tradicional.** A persistência é feita no **`localStorage` do navegador** (dados ficam no computador/navegador de quem usa). Há **Backup/Restaurar** em JSON na barra lateral para transportar os dados entre máquinas.
- **Opcional — Supabase (PostgreSQL na nuvem)** para login real e dados centralizados entre vários usuários:
  - Script de criação do banco: **`backend-supabase/supabase-schema.sql`** (cria as tabelas `profiles`, `empresas`, `lancamentos`, `fechamento_log`, as políticas de segurança **RLS** por papel e o gatilho que cria o perfil no cadastro).
  - Passo a passo completo de conexão: **`backend-supabase/README-supabase.md`**.
  - Não há migrations/seed automatizados além desse único SQL. Rodar o SQL uma vez no **SQL Editor** do Supabase já cria tudo.

> Atenção (importante para o dev): a variante com login (`backend-supabase/…(variante com login).html`) é uma **versão anterior** do app (contém o scaffold de autenticação Supabase, mas **não** tem as funcionalidades mais recentes). O arquivo de produção é o **`Diagnostico Simples Nacional.html`** da raiz (mais novo e completo, porém **sem** o módulo de login). Se for necessário login em produção, **portar o scaffold de auth** da variante para o app principal.

---

## 8. Serviços externos / APIs

- **BrasilAPI** — consulta de CNPJ (endereço, CNAE, sócios). Gratuita, **sem chave**.
- **ReceitaWS** — fallback da consulta de CNPJ. Gratuita, **sem chave**.
- **Supabase** — somente **se/quando** for conectado (ver seção 7). Aí sim exige URL do projeto e a *anon key* (ver `.env.example`).

> A **leitura de PDF é 100% local** (roda no navegador, nada é enviado para a internet).

---

## 9. Passos especiais de configuração feitos no desenvolvimento

- **pdf.js e html2canvas foram embutidos inline** no HTML (não via CDN). Motivo: o firewall da rede do escritório bloqueava os CDNs, gerando erro de "leitor não carregou". **Não voltar a usar CDN** para essas libs.
- **Consulta de CNPJ**: usa BrasilAPI com fallback ReceitaWS (ambas com CORS liberado para uso client-side). A API oficial da Serpro/gov.br é paga, com OAuth e sem CORS — **não serve** para este app client-side.
- **Sem chaves/segredos no código.** O app não possui nenhuma API key, token ou senha embutida. `SUPABASE_CONFIG` está vazio (modo local). Ver `.env.example` e o arquivo de credenciais (entregue à parte).
- Persistência via `localStorage` com **Backup/Restaurar em JSON**; leitura de "Resumo por Acumulador" usa extração **posicional** (coordenadas do pdf.js), pois o texto linear embaralha as colunas.

---

## 10. Resumo para subir em produção (caminho mais curto)

1. Publicar `Diagnostico Simples Nacional.html` em qualquer host estático (pode renomear para `index.html`).
2. Garantir que a rede/servidor permita acesso a `brasilapi.com.br` e `receitaws.com.br` (consulta de CNPJ).
3. (Opcional) Para login/multiusuário: criar projeto no Supabase, rodar `backend-supabase/supabase-schema.sql`, preencher `SUPABASE_CONFIG` no HTML e portar o módulo de auth (ver seções 7 e 8 e o `README-supabase.md`).
