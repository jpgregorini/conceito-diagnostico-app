# 08 — Deploy na VPS

**Estimativa:** 6-8h · **Depende de:** 07 · **Destrava:** 09

> **Escrita e exercitada em 05/09/2026 — a VPS ainda não foi provisionada.**
> Todos os scripts rodaram em contêiner na **mesma versão da máquina de
> verdade, Ubuntu 22.04**: o `provision.sh` montou uma do zero duas
> vezes, o nginx serviu o `dist` real por HTTPS, o `deploy.sh` publicou e
> desfez, e um backup foi gerado e **restaurado**. Três defeitos apareceram
> nesse caminho e foram corrigidos —
> [`test/verificacao-fase-08.md`](../test/verificacao-fase-08.md).
>
> O que falta exige a máquina, o domínio e as contas do João:
> [`test/roteiro-deploy.md`](../test/roteiro-deploy.md).

---

## Objetivo

Publicar o app em domínio próprio, com HTTPS, servidor endurecido e deploy repetível.

**Hospedagem:** VPS Hostinger (Ubuntu 22.04) + Supabase. **Domínio:** `appconceito.com.br`.

---

## HTTPS é requisito funcional

Não é só segurança. O botão "Copiar DRE como imagem" usa `navigator.clipboard.write`, que só funciona em **contexto seguro**. Em HTTP puro, a chamada falha e o app cai no fallback de download — o botão silenciosamente faz outra coisa.

Sem HTTPS, uma funcionalidade que o contador usa todo mês deixa de funcionar como ele espera.

---

## Tarefas

### 8.1 — Provisionamento

- [ ] VPS Ubuntu LTS na Hostinger
- [ ] Usuário não-root com sudo; login root desabilitado
- [ ] SSH por chave; autenticação por senha desligada
- [ ] `ufw`: liberar apenas 22, 80 e 443
- [ ] `fail2ban` para SSH
- [ ] `unattended-upgrades` para patches de segurança
- [ ] Fuso horário e locale em pt-BR (datas e valores aparecem em log)
- [ ] `infra/provision.sh` reproduz tudo isso do zero

### 8.2 — Nginx

- [ ] Servir `dist/` como estático
- [ ] `index.html` sem cache; assets com hash e cache longo
- [ ] Compressão (gzip e brotli se disponível)
- [ ] Headers:
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: geolocation=(), microphone=(), camera=()`
- [ ] Logs com rotação

### 8.3 — Domínio e certificado

- [ ] Subdomínio definido com o contador
- [ ] DNS apontando para a VPS
- [ ] Certbot com renovação automática
- [ ] Testar a renovação (`certbot renew --dry-run`), não presumir

### 8.4 — CSP fica como débito

O app tem ~47 handlers `onclick` inline. CSP estrita exigiria reescrever a camada de eventos inteira — trabalho maior que o resto desta fase.

- [ ] Aplicar CSP em modo `Report-Only` para medir
- [ ] Registrar o débito na fase 10 com estimativa de correção
- [ ] **Não** aplicar CSP bloqueante agora: quebraria o app

> A fase 02 já removeu os handlers com dado interpolado, que eram os perigosos. O que resta são handlers com argumento estático — problema de arquitetura, não de segurança imediata.

### 8.5 — Deploy

- [ ] GitHub Actions: build e `rsync` por SSH
- [ ] `main` é produção, com aprovação manual
- [ ] Chave de deploy dedicada, com permissão mínima
- [ ] Secrets (URL e anon key do Supabase por ambiente) em GitHub Secrets, nunca no repo
- [ ] Deploy atômico: publicar em diretório novo e trocar o link simbólico
- [ ] Rollback documentado — apontar o link para a versão anterior

### 8.6 — Backup

- [ ] Confirmar PITR ativo no Supabase Pro
- [ ] Cron semanal de `pg_dump` para fora do Supabase
- [ ] Retenção de 8 semanas
- [ ] **Testar a restauração**, não só a geração. Backup não testado não é backup.

### 8.7 — Monitoramento mínimo

- [ ] Uptime externo com alerta por email
- [ ] Alerta de disco acima de 80%
- [ ] Alerta de falha na renovação do certificado
- [ ] Sentry no frontend (plano gratuito atende) — captura erro de JS que a equipe fecharia sem reportar

---

## Arquivos criados

```
infra/provision.sh
infra/nginx/diagnostico.conf
infra/deploy.sh
infra/backup-cron.sh
infra/README.md
.github/workflows/deploy.yml
```

---

## Critério de saída

1. `https://<dominio>` abre o app com cadeado válido
2. HTTP redireciona para HTTPS
3. **SSL Labs nota A ou superior**
4. **"Copiar DRE como imagem" copia para a área de transferência** — não baixa arquivo. Prova de que o contexto é seguro.
5. Headers de segurança presentes na resposta (`curl -I`)
6. `certbot renew --dry-run` passa
7. `ufw status` mostra apenas 22, 80 e 443
8. SSH por senha recusado
9. Deploy por push em `main` (com aprovação) publica a versão nova
10. Rollback executado e cronometrado ao menos uma vez
11. `pg_dump` semanal rodando; **uma restauração testada**
12. Alerta de uptime dispara em teste

---

## Riscos

| Risco | Mitigação |
|---|---|
| Rede do escritório bloquear `*.supabase.co` | Testar de dentro do escritório **antes** de anunciar. O mesmo firewall que bloqueia CDN pode bloquear o Supabase. |
| Certificado não renovar e derrubar o app | `--dry-run` no fechamento da fase + alerta de expiração |
| Deploy quebrar produção sem rollback rápido | Deploy atômico por link simbólico; rollback ensaiado |
| Manutenção de SO ser esquecida | `unattended-upgrades` + item no contrato de manutenção mensal. Foi a contrapartida de escolher VPS em vez de hospedagem estática gerenciada. |
| Backup nunca testado | Restauração faz parte do critério de saída, não é opcional. |


---

## Decisões tomadas na execução

**Não há "assets com hash".** O item 8.2 previa `index.html` sem cache e assets
com cache longo. O build entrega **um** arquivo de 2,05 MB com tudo dentro —
não existe segundo arquivo. Ficou a regra única, `no-cache`, e a compressão
migrou para o momento do deploy (`gzip_static`/`brotli_static`): comprimir 2 MB
a cada requisição num vCPU é pagar todo mês pelo que se paga uma vez por
release.

**Duas configurações de nginx, não uma.** O nginx não inicia apontando para um
certificado que não existe, e o certbot não emite sem nginx no ar. A de partida
serve o desafio do ACME em HTTP puro; a definitiva entra pelo `certificado.sh`
depois que o certificado existe — e volta atrás sozinha se o HTTPS não
responder. Isso importa porque a definitiva manda HSTS de dois anos, e HSTS
gravado no navegador não tem "prosseguir mesmo assim".

**`certbot certonly --webroot`, não `--nginx`.** O plugin reescreve a
configuração do nginx sozinho. A nossa é versionada; renovação que edita
arquivo versionado é divergência silenciosa entre o repo e a máquina.

**Sem Sentry.** O item 8.7 pedia. O payload de um erro de JavaScript carrega o
estado da tela, e esta tela tem faturamento, CPF de sócio e distribuição de
lucros — mandar isso para terceiro é, para o escritório, exportar dado de
cliente. Somado ao firewall que bloqueia CDN e à CSP que teria de abrir mais um
destino, virou o débito 3.7 com duas alternativas orçadas: coletor próprio
(6-8h) ou botão "copiar detalhes do erro" (1h).

**A CSP foi medida, não estimada.** Report-Only no ar, app aberto no navegador:
22 violações só na tela de login. A conta real (55 `onclick`, 293 atributos
`style`, 6 blocos `<script>`, um Worker de `blob:`) subiu a estimativa do
débito 2.3 de 10-14h para 12-16h — e mostrou que metade do custo está nos
atributos `style`, para os quais não existe saída barata.

**Três scripts a mais que o plano.** `monitorar.sh`, `restaurar-teste.sh` e
`scripts/check-deploy.mjs`. Os critérios 5, 11 e 12 pedem verificação, e lista
marcada à mão não é verificação — foi o `check-deploy.mjs` que apontou o
`Server: nginx/1.27.5` da minha própria configuração.

**O que a fase 08 não fecha sozinha.** Os critérios 1, 4, 6 e 12 dependem de
domínio no ar e de contas em serviços de terceiros. Estão no roteiro, com o que
conferir e o que me mandar de volta.
