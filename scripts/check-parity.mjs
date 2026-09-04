#!/usr/bin/env node
/**
 * Verificação de paridade.
 *
 * Compara `dist/index.html` com a entrega original congelada em `referencia/`.
 *
 * Duas camadas:
 *   1. Byte a byte. Foi o portão da fase 01 e continua sendo reportado.
 *   2. Estrutural. Nomes de função globais, contagem de handlers `onclick` e o
 *      valor das constantes de domínio.
 *
 * Da fase 02 em diante o código muda DE PROPÓSITO e a igualdade byte a byte
 * acaba. O que protege o projeto passa a ser: **só mudou o que está declarado
 * em `test/paridade-desvios.json`**. Função a mais, função a menos ou handler
 * `onclick` fora da conta declarada reprova o build. Desvio declarado que não
 * aconteceu também reprova — o registro não pode mentir sobre o código.
 */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash as hash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ORIGINAL = join(ROOT, 'referencia/entrega-projeto/Diagnostico Simples Nacional.html');
const BUILT = join(ROOT, 'dist/index.html');
const DESVIOS = join(ROOT, 'test/paridade-desvios.json');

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

/** Soma os desvios declarados de todas as fases já executadas. */
function desviosDeclarados() {
  let bruto;
  try {
    bruto = JSON.parse(readFileSync(DESVIOS, 'utf8'));
  } catch {
    return { adicionadas: new Map(), removidas: new Map(), onclickDelta: 0, fases: [] };
  }
  const adicionadas = new Map();
  const removidas = new Map();
  let onclickDelta = 0;
  const fases = [];
  /* A ordem das fases importa: uma fase pode revogar a adição de outra. */
  const ordenadas = Object.entries(bruto.fases || {}).sort(([a], [b]) => a.localeCompare(b));
  for (const [num, fase] of ordenadas) {
    fases.push(`${num} ${fase.titulo || ''}`.trim());
    for (const f of fase.funcoesAdicionadas || []) adicionadas.set(f.nome, f.motivo);
    for (const f of fase.funcoesRemovidas || []) removidas.set(f.nome, f.motivo);
    /* Função que uma fase anterior ACRESCENTOU e esta fase tirou. Não é
       `funcoesRemovidas` — aquilo é para função da entrega ORIGINAL. Sem esta
       terceira categoria, o registro teria de mentir sobre uma das duas. */
    for (const f of fase.funcoesAdicionadasRevogadas || []) adicionadas.delete(f.nome);
    onclickDelta += fase.onclickDelta || 0;
  }
  return { adicionadas, removidas, onclickDelta, fases };
}

/**
 * Bloco de script da aplicação.
 *
 * O marcador era a chave do localStorage (`diagnosticoSimplesDB_v1`). Ela
 * saiu do app na fase 05, quando o servidor virou a fonte da verdade — o
 * detector passou a achar o bloco por acidente, pela chave do snapshot de
 * backup. Marcador agora é `impostosCalc`, que é regra de cálculo: existe no
 * original, existe no build, e não some sem que alguém perceba.
 */
function extrairApp(html) {
  const blocos = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const app = blocos.find((b) => /function\s+impostosCalc\s*\(/.test(b));
  if (!app) throw new Error('bloco da aplicação não encontrado (impostosCalc ausente)');
  return app;
}

/** Nomes declarados como `function NOME(`. São a API que o markup chama. */
function nomesDeFuncao(js) {
  return new Set([...js.matchAll(/(?:^|[^.\w$])function\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]));
}

/** Lê o literal de `NOME=` contando colchetes/chaves, e canoniza o valor. */
function valorConstante(js, nome) {
  const re = new RegExp(`(?:^|[^.\\w$])${nome}\\s*=\\s*`, 'g');
  const m = re.exec(js);
  if (!m) return null;
  const i = m.index + m[0].length;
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
  // não-ASCII ('MARÇO' vira "MAR\xC7O"). Os literais são dados puros, então
  // avaliá-los num contexto vazio e canonizar em JSON dá o veredito certo.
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

const desvios = desviosDeclarados();
const a = perfil(ORIGINAL);
const b = perfil(BUILT);

if (desvios.fases.length)
  console.log(`  desvios declarados: fase(s) ${desvios.fases.join(' · ')}\n`);

// 1. Byte a byte
if (a.sha256 === b.sha256) {
  ok.push(`byte a byte idêntico ao original (${a.bytes} bytes, sha256 ${a.sha256.slice(0, 12)}…)`);
} else {
  avisos.push(
    `saída NÃO é byte a byte idêntica (original ${a.bytes} B / build ${b.bytes} B). ` +
      (desvios.fases.length
        ? 'Esperado: há desvio declarado a partir da fase 02.'
        : 'Esperado se o build rodou com --minify; caso contrário, investigar.'),
  );
}

// 2. Funções globais, descontando o que foi declarado
const faltando = [...a.funcoes].filter((f) => !b.funcoes.has(f));
const sobrando = [...b.funcoes].filter((f) => !a.funcoes.has(f));

const removidasNaoDeclaradas = faltando.filter((f) => !desvios.removidas.has(f));
const adicionadasNaoDeclaradas = sobrando.filter((f) => !desvios.adicionadas.has(f));
const removidasNaoOcorridas = [...desvios.removidas.keys()].filter((f) => !faltando.includes(f));
const adicionadasNaoOcorridas = [...desvios.adicionadas.keys()].filter(
  (f) => !sobrando.includes(f),
);

if (removidasNaoDeclaradas.length)
  falhas.push(`funções sumiram sem declaração: ${removidasNaoDeclaradas.join(', ')}`);
if (adicionadasNaoDeclaradas.length)
  falhas.push(`funções novas sem declaração: ${adicionadasNaoDeclaradas.join(', ')}`);
if (removidasNaoOcorridas.length)
  falhas.push(`declaradas como removidas mas ainda presentes: ${removidasNaoOcorridas.join(', ')}`);
if (adicionadasNaoOcorridas.length)
  falhas.push(`declaradas como adicionadas mas ausentes: ${adicionadasNaoOcorridas.join(', ')}`);

if (
  !removidasNaoDeclaradas.length &&
  !adicionadasNaoDeclaradas.length &&
  !removidasNaoOcorridas.length &&
  !adicionadasNaoOcorridas.length
) {
  const herdadas = [...a.funcoes].filter((f) => b.funcoes.has(f)).length;
  ok.push(
    `${herdadas} funções do original intactas` +
      (desvios.adicionadas.size ? `, +${desvios.adicionadas.size} declarada(s)` : '') +
      (desvios.removidas.size ? `, -${desvios.removidas.size} declarada(s)` : ''),
  );
}

// 3. Handlers onclick, com o delta declarado
const onclickEsperado = a.onclick + desvios.onclickDelta;
if (b.onclick !== onclickEsperado)
  falhas.push(
    `handlers onclick: original ${a.onclick}, delta declarado ${desvios.onclickDelta}, ` +
      `esperado ${onclickEsperado}, build ${b.onclick}`,
  );
else if (desvios.onclickDelta)
  ok.push(`onclick ${a.onclick} → ${b.onclick} (delta ${desvios.onclickDelta}, declarado)`);
else ok.push(`${a.onclick} ocorrências de onclick conferem`);

// 4. Constantes de domínio — nunca podem mudar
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
