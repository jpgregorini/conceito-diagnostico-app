#!/usr/bin/env node
/**
 * Verificação de paridade da Fase 01.
 *
 * Compara `dist/index.html` com a entrega original congelada em
 * `referencia/`. A fase 01 não corrige bug nenhum: se o comportamento mudou,
 * a fase falhou.
 *
 * Duas camadas:
 *   1. Byte a byte. No modo de build padrão (sem minificação) a saída tem de
 *      ser idêntica ao original. É a prova mais forte de paridade que existe.
 *   2. Estrutural. Compara nomes de função globais, contagem de handlers
 *      `onclick` e o valor das constantes de domínio. É a rede de segurança
 *      para quando o build passar a minificar ou a modularizar (fases 04+),
 *      quando a igualdade byte a byte deixa de ser possível.
 */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash as hash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORIGINAL = join(ROOT, 'referencia/entrega-projeto/Diagnostico Simples Nacional.html');
const BUILT = join(ROOT, 'dist/index.html');

const CONSTANTES_DOMINIO = [
  'MESES',
  'MESES_ABR',
  'CUSTOS',
  'COMPOSICAO',
  'TRIMESTRES',
  'DR_CUSTOS',
  'DR_CRED',
  'DR_IMPOSTOS7',
];

/** Bloco de script da aplicação: o único que contém a chave do localStorage. */
function extrairApp(html) {
  const blocos = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const app = blocos.find((b) => b.includes('diagnosticoSimplesDB_v1'));
  if (!app) throw new Error('bloco da aplicação não encontrado (chave DB_KEY ausente)');
  return app;
}

/** Nomes declarados como `function NOME(`. São a API pública usada pelos onclick. */
function nomesDeFuncao(js) {
  return new Set([...js.matchAll(/(?:^|[^.\w$])function\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
}

/** Lê o literal de `NOME=` contando colchetes/chaves, e normaliza. */
function valorConstante(js, nome) {
  const re = new RegExp(`(?:^|[^.\\w$])${nome}\\s*=\\s*`, 'g');
  const m = re.exec(js);
  if (!m) return null;
  let i = m.index + m[0].length;
  const abre = js[i];
  const fecha = { '[': ']', '{': '}' }[abre];
  if (!fecha) return null;
  let nivel = 0;
  let aspas = null;
  let fim = -1;
  for (let k = i; k < js.length; k++) {
    const c = js[k];
    if (aspas) {
      if (c === '\\') k++;
      else if (c === aspas) aspas = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') aspas = c;
    else if (c === abre) nivel++;
    else if (c === fecha && --nivel === 0) {
      fim = k + 1;
      break;
    }
  }
  if (fim === -1) return null;
  // Comparação SEMÂNTICA, não textual: a minificação reescreve aspas e escapa
  // não-ASCII ('MARÇO' vira "MAR\\xC7O"). Os literais são dados puros, então
  // avaliá-los num contexto vazio e canonizar em JSON é o que dá o veredito
  // certo — texto diferente, valor igual, passa.
  const literal = js.slice(i, fim);
  try {
    return JSON.stringify(runInNewContext(`(${literal})`, Object.create(null), { timeout: 1000 }));
  } catch {
    return `NAO_AVALIAVEL:${literal.replace(/\s+/g, '')}`;
  }
}

function perfil(caminho) {
  const html = readFileSync(caminho, 'utf8');
  const app = extrairApp(html);
  const constantes = {};
  for (const nome of CONSTANTES_DOMINIO) constantes[nome] = valorConstante(app, nome);
  return {
    bytes: Buffer.byteLength(html),
    sha256: hash('sha256').update(html).digest('hex'),
    funcoes: nomesDeFuncao(app),
    onclick: (html.match(/onclick=/g) || []).length,
    constantes,
  };
}

const falhas = [];
const avisos = [];
const ok = [];

const a = perfil(ORIGINAL);
const b = perfil(BUILT);

// 1. Byte a byte
if (a.sha256 === b.sha256) {
  ok.push(`byte a byte idêntico ao original (${a.bytes} bytes, sha256 ${a.sha256.slice(0, 12)}…)`);
} else {
  avisos.push(
    `saída NÃO é byte a byte idêntica (original ${a.bytes} B / build ${b.bytes} B). ` +
      `Esperado se o build rodou com --minify; caso contrário, investigar.`,
  );
}

// 2. Funções globais
const faltando = [...a.funcoes].filter((f) => !b.funcoes.has(f));
const sobrando = [...b.funcoes].filter((f) => !a.funcoes.has(f));
if (faltando.length)
  falhas.push(`funções ausentes no build (${faltando.length}): ${faltando.join(', ')}`);
if (sobrando.length)
  falhas.push(`funções a mais no build (${sobrando.length}): ${sobrando.join(', ')}`);
if (!faltando.length && !sobrando.length)
  ok.push(`${a.funcoes.size} nomes de função globais conferem`);

// 3. Handlers onclick
if (a.onclick !== b.onclick)
  falhas.push(`handlers onclick: original ${a.onclick}, build ${b.onclick}`);
else ok.push(`${a.onclick} ocorrências de onclick conferem`);

// 4. Constantes de domínio
for (const nome of CONSTANTES_DOMINIO) {
  if (a.constantes[nome] === null) falhas.push(`constante ${nome} não encontrada no ORIGINAL`);
  else if (a.constantes[nome] !== b.constantes[nome]) falhas.push(`constante ${nome} divergente`);
}
if (!falhas.some((f) => f.includes('constante')))
  ok.push(`${CONSTANTES_DOMINIO.length} constantes de domínio conferem`);

// 5. Sem CDN
const built = readFileSync(BUILT, 'utf8');
const cdn = built.match(/<(?:script|link)[^>]+(?:src|href)=["']https?:/gi);
if (cdn) falhas.push(`referência a CDN na saída: ${cdn.join(', ')}`);
else ok.push('nenhuma referência a CDN na saída');

for (const l of ok) console.log(`  ok    ${l}`);
for (const l of avisos) console.log(`  aviso ${l}`);
for (const l of falhas) console.log(`  FALHA ${l}`);

console.log(
  falhas.length ? `\n${falhas.length} divergência(s).` : '\nParidade confirmada: zero divergência.',
);
process.exit(falhas.length ? 1 : 0);
