# Infraestrutura

O provisionamento é da **fase 08**. Este arquivo já existe porque o que foi
contratado é decisão tomada, e decisão tomada não pode viver só na memória de
uma conversa.

---

## Contratado em 04/09/2026

| | |
|---|---|
| **VPS** | Hostinger **KVM 1** — 1 vCPU · 4 GB RAM · 50 GB NVMe · 4 TB de tráfego · **Ubuntu 22.04 LTS** |
| **Domínio** | `appconceito.com.br` (trocado em 05/09/2026; o primeiro comprado foi `conceitodiagnostic.com.br`) |
| **Banco / Auth** | Supabase **Banco de Dados CDA** — `pjuqpjdjngzhxiayakfp`, us-east-2, plano pro |

### Por que KVM 1 e não KVM 2

A VPS faz **uma coisa**: servir um arquivo estático por HTTPS. Banco,
autenticação e Edge Function ficam todos na Supabase — não há backend nosso
rodando lá.

O arquivo entregue, medido no build de 04/09/2026:

| | tamanho |
|---|---|
| cru | 2,04 MB |
| gzip -9 | 545 KB |
| brotli -q11 | 437 KB |

15 pessoas × ~10 aberturas por dia ≈ **2 GB/mês**, contra 4 TB do plano. Disco:
50 GB para um arquivo de 2 MB por release e `pg_dump` de um banco que hoje tem
6 linhas. KVM 1 já é folgado; KVM 2 seria pagar o dobro por sobra de sobra.

O que mudaria a conta: self-hospedar a Supabase, subir um Metabase, ou pôr uma
API própria na VPS. Nada disso está nos 11 documentos — e a Hostinger sobe de
plano sem reinstalar, então a decisão é reversível.

---

## O que a versão do sistema define

A VPS roda **Ubuntu 22.04**, e duas coisas dependem disso:

- **nginx 1.18.** A configuração usa `listen 443 ssl http2;`, que é a sintaxe
  desta versão. A diretiva `http2 on;` só existe a partir do nginx 1.25 e aqui
  é `unknown directive` — o nginx **não inicia**. Ao subir a VPS para uma LTS
  mais nova, o `nginx -t` vai chamar o `listen ... http2` de *deprecated*: é o
  momento de trocar, e nada quebra antes disso.
- **Sem brotli.** O módulo `libnginx-mod-brotli` não existe na 22.04. O
  `provision.sh` percebe e deixa o snippet vazio — fica o gzip, 580 KB por
  arquivo entregue em vez dos 465 KB que o brotli daria. A diretiva sem o
  módulo impediria o nginx de iniciar, por isso ela mora num arquivo à parte.

E uma que a 22.04 agrava: o `pg_dump` da distribuição é da versão **14**,
três atrás do servidor Supabase (17.6). Ele se recusa a ler banco mais novo
que ele, então o `provision.sh` acrescenta o repositório PGDG e instala o
cliente 17.

## O que já existe aqui (fase 08, 05/09/2026)

Os arquivos estão escritos e **exercitados em contêiner** — a VPS ainda não foi
provisionada. O relato do que foi rodado e dos três defeitos que apareceram
está em [`test/verificacao-fase-08.md`](../test/verificacao-fase-08.md); o
passo a passo do dia está em
[`test/roteiro-deploy.md`](../test/roteiro-deploy.md).

| Arquivo | O que faz | Onde roda |
|---|---|---|
| `provision.sh` | monta a máquina do zero: usuário, SSH só por chave, ufw, fail2ban, atualizações automáticas, fuso pt-BR, nginx, cliente PostgreSQL 17, cron | na VPS, como root, uma vez (idempotente) |
| `certificado.sh` | confere o DNS, emite o certificado, troca o nginx para HTTPS e desfaz se não responder | na VPS, depois do DNS |
| `deploy.sh` | `publicar` / `rollback` / `listar` — troca de link simbólico com conferência do que o servidor entrega | na VPS, chamado pelo CI |
| `backup-cron.sh` | `pg_dump` semanal para fora da Supabase, 8 semanas de retenção | na VPS, domingo 03:15 |
| `restaurar-teste.sh` | abre um backup num Postgres descartável e conta o que voltou | na sua máquina (usa Docker) |
| `monitorar.sh` | disco, validade do certificado, idade do backup, site de pé | na VPS, todo dia 07:00 |
| `nginx/diagnostico.conf` | produção: HTTPS, cabeçalhos, CSP Report-Only, `gzip_static` | na VPS |
| `nginx/diagnostico-bootstrap.conf` | partida, HTTP puro, só até o primeiro certificado | na VPS |

Da raiz do repositório, `npm run check:deploy` pergunta ao site no ar se os
critérios de cabeçalho, redirect, TLS e compressão estão de pé.

### Segredos: onde eles ficam

Nenhum segredo desta fase entra no repositório.

| Segredo | Onde vive |
|---|---|
| `DATABASE_URL` (senha do Postgres) | `/etc/diagnostico/backup.env` na VPS, modo 600, só root |
| `MONITOR_WEBHOOK` | `/etc/diagnostico/monitor.env` na VPS |
| chave SSH do CI, host, usuário, chaves do Supabase | GitHub Secrets |

O usuário de deploy — o mesmo que a chave do GitHub Actions usa — **não** tem
sudo geral. Tem uma linha só: recarregar o nginx. Dar sudo a uma chave que vive
no CI é dar a máquina ao CI.

## Pendências que a fase 08 encontrou pela frente

**O domínio não está na allowlist de redirect da Supabase.** Conferido em
04/09/2026 e ainda de pé:

```
$ npm run check:auth https://appconceito.com.br
FALHA URL do app na allowlist de redirect — RECUSADO — o link do e-mail cai em http://localhost:3000
```

Enquanto isso não mudar, quem clicar no link de recuperação de senha em
produção cai numa página que não existe. É a etapa 4 do roteiro de deploy, e
vale também para os secrets `APP_URL` e `ORIGEM_PERMITIDA` da Edge Function —
itens 5 e 6 de [`supabase-config-manual.md`](supabase-config-manual.md).

**O backup não salva as contas de acesso.** O `pg_dump` alcança o schema
`public`, não o `auth`. Os cinco anos de base voltam; as 15 pessoas são
recriadas à mão, com o mesmo `uuid` que o próprio dump informa. Está no débito
2.6 de [`docs/10`](../docs/10-debitos-conhecidos.md), e o
`restaurar-teste.sh` já faz essa recriação.

## Riscos a testar antes de anunciar

**O firewall do escritório pode bloquear `*.supabase.co`.** É o mesmo firewall
que bloqueia CDN — foi por causa dele que todas as bibliotecas estão embutidas
no HTML. Se ele bloquear a Supabase, a VPS não resolve nada: o app fala com o
banco direto do navegador do contador, não pela VPS.

Testar **de dentro do escritório**, antes de qualquer anúncio à equipe.

**HTTPS não é só segurança.** O botão "Copiar DRE como imagem" usa
`navigator.clipboard.write`, que exige contexto seguro. Em HTTP puro ele
silenciosamente faz outra coisa — baixa um arquivo. É critério de saída da
fase 08, não detalhe.
