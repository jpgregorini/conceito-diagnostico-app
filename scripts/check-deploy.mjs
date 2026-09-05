#!/usr/bin/env node
/**
 * Confere, contra o site NO AR, os critérios de saída da fase 08 que dão para
 * perguntar por HTTP e por TLS.
 *
 *   npm run check:deploy                              # produção
 *   npm run check:deploy -- https://outro.dominio
 *   npm run check:deploy -- https://localhost:18443 --inseguro
 *
 * POR QUE EXISTE: "headers de segurança presentes" e "HTTP redireciona" são
 * itens de lista. Lista é lida, marcada e esquecida; um `add_header` que some
 * numa location nova não avisa ninguém. Isto pergunta ao servidor.
 *
 * O que ele NÃO cobre: a nota do SSL Labs (é serviço externo, e depende de
 * coisas que só se veem de fora, como a cadeia intermediária) e o botão de
 * copiar a DRE (é comportamento de navegador — está no roteiro).
 *
 * --inseguro aceita certificado que não valida. Existe para exercitar este
 * script contra o contêiner de teste, com certificado assinado por ninguém.
 * Em produção, usar isso é apagar justamente o critério 1.
 */
import { connect } from 'node:tls';

const args = process.argv.slice(2);
const INSEGURO = args.includes('--inseguro');
const ALVO = (args.find((a) => !a.startsWith('--')) || 'https://conceitodiagnostic.com.br').replace(
  /\/+$/,
  '',
);
const U = new URL(ALVO);
const PORTA = U.port ? Number(U.port) : 443;

if (INSEGURO) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  console.log('!!! --inseguro: o certificado NÃO está sendo validado.\n');
}

const res = [];
const reg = (ok, item, detalhe, obrigatorio = true) => {
  res.push({ ok, item, detalhe, obrigatorio });
  const marca = ok ? 'ok    ' : obrigatorio ? 'FALHA ' : 'aviso ';
  console.log(`${marca} ${item.padEnd(38)} ${detalhe}`);
};

async function cabecalhos() {
  let r;
  try {
    r = await fetch(`${ALVO}/`, { redirect: 'manual' });
  } catch (e) {
    reg(false, 'o site responde em HTTPS', `não respondeu: ${e.message}`);
    return null;
  }
  reg(r.status === 200, 'o site responde em HTTPS', `HTTP ${r.status}`);
  const h = (n) => r.headers.get(n) || '';

  const hsts = h('strict-transport-security');
  const idade = Number((hsts.match(/max-age=(\d+)/) || [])[1] || 0);
  reg(
    idade >= 63072000 && /includeSubDomains/i.test(hsts),
    'Strict-Transport-Security',
    hsts || '(ausente)',
  );
  reg(
    h('x-content-type-options').toLowerCase() === 'nosniff',
    'X-Content-Type-Options',
    h('x-content-type-options') || '(ausente)',
  );
  reg(
    h('x-frame-options').toUpperCase() === 'DENY',
    'X-Frame-Options',
    h('x-frame-options') || '(ausente)',
  );
  reg(
    /strict-origin-when-cross-origin/i.test(h('referrer-policy')),
    'Referrer-Policy',
    h('referrer-policy') || '(ausente)',
  );
  reg(
    /geolocation=\(\)/.test(h('permissions-policy')),
    'Permissions-Policy',
    h('permissions-policy') || '(ausente)',
  );

  // Report-Only é o combinado da fase (item 8.4). Uma CSP BLOQUEANTE aqui não
  // é "melhor ainda": com 55 onclick inline, ela derruba o app.
  const csp = h('content-security-policy-report-only');
  reg(!!csp, 'CSP em Report-Only', csp ? `${csp.slice(0, 46)}…` : '(ausente)');
  reg(
    !h('content-security-policy'),
    'CSP bloqueante NÃO está ligada',
    h('content-security-policy') || 'ausente, como combinado',
  );

  reg(/no-cache/.test(h('cache-control')), 'index sem cache', h('cache-control') || '(ausente)');
  reg(
    !h('server') || !/\d/.test(h('server')),
    'servidor não anuncia versão',
    h('server') || '(ausente)',
    false,
  );
  return r;
}

async function redirecionamento() {
  // --http existe pelo mesmo motivo do --inseguro: no contêiner de teste a
  // porta 80 não é a 80. Em produção o padrão é o certo.
  const flag = args.find((a) => a.startsWith('--http='));
  const alvoHttp = flag ? `${flag.slice(7).replace(/\/+$/, '')}/` : `http://${U.hostname}/`;
  try {
    const r = await fetch(alvoHttp, { redirect: 'manual' });
    const loc = r.headers.get('location') || '';
    reg(
      r.status === 301 && loc.startsWith('https://'),
      'HTTP redireciona para HTTPS',
      `${r.status} -> ${loc || '(sem Location)'}`,
    );
  } catch (e) {
    reg(false, 'HTTP redireciona para HTTPS', `porta 80 não respondeu: ${e.message}`, false);
  }
}

async function compressao() {
  const r = await fetch(`${ALVO}/`, { headers: { 'accept-encoding': 'gzip' } });
  // O fetch do Node descomprime e apaga o content-encoding; o tamanho real
  // vem do content-length que veio no fio.
  const bruto = Number(r.headers.get('content-length') || 0);
  const corpo = (await r.arrayBuffer()).byteLength;
  reg(
    bruto > 0 && bruto < corpo,
    'o servidor comprime',
    bruto ? `${bruto} bytes no fio, ${corpo} depois de abrir` : 'sem content-length',
  );
}

function tls() {
  return new Promise((resolve) => {
    const s = connect(
      { host: U.hostname, port: PORTA, servername: U.hostname, rejectUnauthorized: !INSEGURO },
      () => {
        const cert = s.getPeerCertificate();
        const proto = s.getProtocol();
        reg(proto === 'TLSv1.3' || proto === 'TLSv1.2', 'protocolo negociado', proto || '(nenhum)');
        if (cert && cert.valid_to) {
          const dias = Math.floor((new Date(cert.valid_to) - Date.now()) / 86400000);
          // A renovação roda com 30 dias de folga. Abaixo de 20 alguém precisa
          // olhar: a automação já teve dez dias e não agiu.
          reg(
            dias > 20,
            'validade do certificado',
            `${dias} dias (emissor: ${cert.issuer?.O || '?'})`,
          );
        }
        s.end();
        resolve();
      },
    );
    s.on('error', (e) => {
      reg(false, 'handshake TLS', e.message);
      resolve();
    });
  });
}

async function versoesVelhas() {
  // TLS 1.0 e 1.1 aceitos derrubam a nota do SSL Labs de A para B.
  for (const v of ['TLSv1', 'TLSv1.1']) {
    await new Promise((resolve) => {
      const s = connect(
        {
          host: U.hostname,
          port: PORTA,
          servername: U.hostname,
          rejectUnauthorized: false,
          minVersion: v,
          maxVersion: v,
        },
        () => {
          reg(false, `${v} recusado`, 'ACEITO — derruba a nota e é obsoleto');
          s.end();
          resolve();
        },
      );
      s.on('error', () => {
        reg(true, `${v} recusado`, 'a conexão foi recusada, como se quer');
        resolve();
      });
    });
  }
}

console.log(`Conferindo ${ALVO}\n`);
const r = await cabecalhos();
if (r) {
  await redirecionamento();
  await compressao();
}
await tls();
await versoesVelhas();

const falhas = res.filter((x) => !x.ok && x.obrigatorio);
const avisos = res.filter((x) => !x.ok && !x.obrigatorio);
console.log(
  `\n${res.length - falhas.length - avisos.length} ok · ${avisos.length} aviso(s) · ${falhas.length} falha(s)`,
);
if (falhas.length) {
  console.log('\nFalta fechar:');
  for (const f of falhas) console.log(`  - ${f.item}: ${f.detalhe}`);
}
console.log(
  '\nFora do alcance deste script: a nota do SSL Labs e o botão "Copiar DRE como imagem".',
);
console.log('Ambos estão no roteiro em test/roteiro-deploy.md.');
process.exit(falhas.length ? 1 : 0);
