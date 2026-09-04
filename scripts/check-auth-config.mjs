#!/usr/bin/env node
/**
 * Confere, contra o projeto Supabase de verdade, a configuração de
 * autenticação que NENHUMA migration alcança.
 *
 * POR QUE EXISTE: `infra/supabase-config-manual.md` é uma lista de itens de
 * painel. Lista não é verificação — alguém lê, acha que fez, e o critério de
 * saída fica aberto sem ninguém notar. Este script pergunta ao servidor.
 *
 *   npm run check:auth
 *   npm run check:auth https://conceitodiagnostic.com.br
 *
 * O comprimento mínimo de senha só é sondável sem sessão enquanto o cadastro
 * público estiver ABERTO. Fechado ele — que é o certo — é preciso uma conta
 * para perguntar. Passe uma pelo ambiente:
 *
 *   CHECK_AUTH_EMAIL=voce@conceito.com.br CHECK_AUTH_SENHA=... npm run check:auth
 *
 * Todas as sondas são inofensivas e não deixam rastro:
 *   - as de senha usam UM caractere, abaixo de qualquer mínimo que a Supabase
 *     aceite configurar. Nunca são aceitas, então nenhuma conta é criada,
 *     nenhum e-mail sai e nenhuma senha é trocada — mas a recusa traz o
 *     número configurado;
 *   - o /verify usa um token inválido, então só revela o destino do redirect.
 *
 * Sai com código 1 se algum item obrigatório estiver aberto — dá para pendurar
 * no CI ou no runbook da fase 09.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/* Mesma precedência do build: ambiente ganha de .env.local. */
function env(chave) {
  if (process.env[chave]) return process.env[chave];
  const arq = join(ROOT, '.env.local');
  if (!existsSync(arq)) return '';
  for (const linha of readFileSync(arq, 'utf8').split('\n')) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && m[1] === chave) return m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return '';
}

const URL_BASE = env('SUPABASE_URL').replace(/\/+$/, '');
const CHAVE = env('SUPABASE_ANON_KEY');
const APP_URL = process.argv[2] || 'http://localhost:4173/';

/* Espelha SENHA_MIN de src/auth/session.js. Se um mudar, o outro tem de mudar. */
const SENHA_MIN_ESPERADO = 10;

if (!URL_BASE || !CHAVE) {
  console.error('Sem SUPABASE_URL / SUPABASE_ANON_KEY. Defina no ambiente ou em .env.local.');
  process.exit(2);
}

const resultados = [];
const registra = (ok, item, detalhe, obrigatorio = true) =>
  resultados.push({ ok, item, detalhe, obrigatorio });

/* Item que a sonda NÃO conseguiu alcançar. Não é aprovação nem reprovação —
   é ausência de medida, e o resumo do fim precisa dizer isso em vez de
   declarar tudo conferido. */
const naoMedido = [];

/* A recusa do GoTrue carrega o mínimo configurado:
   "Password should be at least N characters." */
const minimoNaMensagem = (texto) => Number((String(texto).match(/at least (\d+)/i) || [])[1] || 0);

function avaliaMinimo(minimo, origem) {
  registra(
    minimo >= SENHA_MIN_ESPERADO,
    `Senha mínima = ${SENHA_MIN_ESPERADO}`,
    minimo
      ? `servidor exige ${minimo} (${origem})` +
          (minimo < SENHA_MIN_ESPERADO
            ? ' — o cliente exige 10, e o cliente é conselho, não regra'
            : '')
      : `resposta inesperada de ${origem}`,
  );
}

/* ---------------------------------------------------------------
   Uma requisição responde DUAS perguntas: se o signup público está
   aberto e qual é o comprimento mínimo de senha.

   A senha vai curta de propósito. Se o signup estiver desligado, o
   GoTrue recusa antes de olhar a senha; se estiver ligado, a recusa
   é `weak_password` e a mensagem traz o mínimo configurado.
   --------------------------------------------------------------- */
const sondaSignup = await fetch(`${URL_BASE}/auth/v1/signup`, {
  method: 'POST',
  headers: { apikey: CHAVE, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: `sonda.config.${Date.now()}@example.com`, password: 'a' }),
});
const corpoSignup = await sondaSignup.json().catch(() => ({}));
const codigo = corpoSignup.error_code || corpoSignup.code || '';
const recado = String(corpoSignup.msg || corpoSignup.message || '');

const signupFechado = /signup.*disabled|not allowed/i.test(codigo + ' ' + recado);

registra(
  signupFechado,
  'Cadastro público desligado',
  signupFechado
    ? 'GoTrue recusa /signup'
    : 'ABERTO — qualquer um com a anon key cria conta. Authentication → Sign In / Providers → Email → Enable Sign Ups = off',
);

if (!signupFechado) {
  avaliaMinimo(minimoNaMensagem(recado), '/signup');
} else if (process.env.CHECK_AUTH_EMAIL && process.env.CHECK_AUTH_SENHA) {
  /* Com o cadastro fechado, só uma sessão alcança a política de senha.
     A sonda tenta trocar a senha para UMA letra: recusa garantida em
     qualquer configuração que a Supabase aceite, e a mensagem traz o
     mínimo. A senha da conta não muda. */
  const login = await fetch(`${URL_BASE}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: CHAVE, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: process.env.CHECK_AUTH_EMAIL,
      password: process.env.CHECK_AUTH_SENHA,
    }),
  });
  const sessao = await login.json().catch(() => ({}));
  if (!sessao.access_token) {
    naoMedido.push(
      `Senha mínima = ${SENHA_MIN_ESPERADO} — CHECK_AUTH_EMAIL/SENHA não autenticaram (${sessao.msg || login.status})`,
    );
  } else {
    const sondaSenha = await fetch(`${URL_BASE}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: CHAVE,
        Authorization: `Bearer ${sessao.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password: 'a' }),
    });
    const corpoSenha = await sondaSenha.json().catch(() => ({}));
    avaliaMinimo(minimoNaMensagem(corpoSenha.msg || corpoSenha.message), 'sessão');
  }
} else {
  naoMedido.push(
    `Senha mínima = ${SENHA_MIN_ESPERADO} — sem sonda anônima com o cadastro fechado. ` +
      'Rode de novo com CHECK_AUTH_EMAIL e CHECK_AUTH_SENHA de uma conta de teste.',
  );
}

/* ---------------------------------------------------------------
   O link do e-mail traz `redirect_to`. Se a URL do app não estiver na
   allowlist, o GoTrue manda a pessoa para o Site URL — que é a tela de
   outra coisa. Token inválido de propósito: só interessa o destino.
   --------------------------------------------------------------- */
const sondaRedirect = await fetch(
  `${URL_BASE}/auth/v1/verify?token=sonda-token-invalido&type=recovery&redirect_to=${encodeURIComponent(APP_URL)}`,
  { redirect: 'manual' },
);
const destino = sondaRedirect.headers.get('location') || '';
const alvo = APP_URL.replace(/\/$/, '');
registra(
  destino.startsWith(alvo),
  'URL do app na allowlist de redirect',
  destino.startsWith(alvo)
    ? `${alvo} aceito`
    : `${alvo} RECUSADO — o link do e-mail cai em ${destino.split('#')[0] || '(sem destino)'}. Authentication → URL Configuration`,
);

/* ---------------------------------------------------------------
   SMTP próprio. O embutido da Supabase limita o envio a 2/hora; ao
   configurar um SMTP de verdade o GoTrue sobe esse limite. Não dá para
   ler a config pela anon key, então a sonda é indireta: pedir
   recuperação para um e-mail que não existe.

   Não existe conta, então nada é enviado — mas se o SMTP estivesse
   quebrado a chamada falharia antes.
   --------------------------------------------------------------- */
const t0 = Date.now();
const sondaSmtp = await fetch(`${URL_BASE}/auth/v1/recover`, {
  method: 'POST',
  headers: { apikey: CHAVE, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: `sonda.inexistente.${Date.now()}@example.com` }),
});
registra(
  sondaSmtp.ok,
  'Endpoint de recuperação responde',
  sondaSmtp.ok ? `HTTP 200 em ${Date.now() - t0} ms` : `HTTP ${sondaSmtp.status}`,
  false,
);

/* --------------------------------------------------------------- */
console.log(`\n  projeto  ${URL_BASE}`);
console.log(`  app      ${APP_URL}\n`);
for (const r of resultados) {
  const marca = r.ok ? 'ok   ' : r.obrigatorio ? 'FALHA' : 'aviso';
  console.log(`  ${marca} ${r.item} — ${r.detalhe}`);
}

for (const item of naoMedido) console.log(`  ?     ${item}`);

const abertos = resultados.filter((r) => !r.ok && r.obrigatorio);
if (abertos.length) {
  console.log(
    `\n${abertos.length} item(ns) de painel em aberto. Ver infra/supabase-config-manual.md\n`,
  );
} else if (naoMedido.length) {
  /* Silêncio não é aprovação: dizer "conferido" aqui esconderia justamente o
     item que ninguém mediu. */
  console.log(
    `\nNada reprovado, mas ${naoMedido.length} item(ns) esta sonda não alcançou. Não é o mesmo que estar certo.\n`,
  );
} else {
  console.log('\nConfiguração de autenticação conferida.\n');
}
process.exit(abertos.length ? 1 : 0);
