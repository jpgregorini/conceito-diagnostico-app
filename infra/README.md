# Infraestrutura

O provisionamento é da **fase 08**. Este arquivo já existe porque o que foi
contratado é decisão tomada, e decisão tomada não pode viver só na memória de
uma conversa.

---

## Contratado em 04/09/2026

| | |
|---|---|
| **VPS** | Hostinger **KVM 1** — 1 vCPU · 4 GB RAM · 50 GB NVMe · 4 TB de tráfego |
| **Domínio** | `conceitodiagnostic.com.br` |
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

## O que ainda não existe

Nada foi provisionado. A VPS não tem sistema operacional configurado, o DNS não
aponta para lugar nenhum e não há certificado. Tudo isso é a fase 08, e os
arquivos que este diretório vai receber estão listados em
[`docs/08-deploy-vps.md`](../docs/08-deploy-vps.md):

```
provision.sh          nginx/diagnostico.conf     deploy.sh
backup-cron.sh        ../.github/workflows/deploy.yml
```

### Pendências já medidas que a fase 08 vai encontrar

**O domínio não está na allowlist de redirect da Supabase.** Conferido em
04/09/2026:

```
$ npm run check:auth https://conceitodiagnostic.com.br
FALHA URL do app na allowlist de redirect — RECUSADO — o link do e-mail cai em http://localhost:3000
```

Enquanto isso não mudar, quem clicar no link de recuperação de senha em
produção cai numa página que não existe. Ver item 5 de
[`supabase-config-manual.md`](supabase-config-manual.md).

**Secrets da Edge Function.** `APP_URL` e `ORIGEM_PERMITIDA` esperam justamente
este domínio. Item 6 do mesmo documento.

---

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
