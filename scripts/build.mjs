#!/usr/bin/env node
/**
 * Build do Diagnóstico Conceito.
 *
 * Monta `dist/index.html` a partir de `src/index.html`, substituindo os
 * marcadores de injeção pelos blocos de script correspondentes.
 *
 * REGRA DA FASE 01 (paridade): no modo padrão a saída é byte a byte igual a
 * `referencia/entrega-projeto/Diagnostico Simples Nacional.html`.
 *
 * REGRA PERMANENTE: nenhum `<script src="http...">`. O firewall do escritório
 * bloqueia CDN — foi por isso que as bibliotecas foram embutidas inline.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const p = (...s) => join(ROOT, ...s);

const MINIFY = process.argv.includes('--minify');

const read = (rel) => readFileSync(p(rel), 'utf8');

/**
 * Fontes da aplicação, na ordem de injeção. Ordem explícita, não glob: quem lê
 * o build precisa ver a ordem sem adivinhar, e um arquivo novo em `src/` não
 * pode entrar no bundle sem alguém decidir onde.
 *
 * Todos são scripts CLÁSSICOS, não módulos: as funções têm de ficar no escopo
 * global do documento porque o markup ainda as chama por nome.
 */
const FONTES_APP = ['src/security/escape.js', 'src/security/backup.js', 'src/app.js'];

/**
 * Os marcadores em `src/index.html` ocupam uma linha inteira. O bloco injetado
 * NÃO termina em quebra de linha: a quebra da própria linha do marcador é que
 * fecha o bloco. É isso que preserva a contagem de bytes do original.
 */
const INJECTIONS = [
  {
    marker: '<!--@vendor:pdf-->',
    build: (js) =>
      '<script>\n' +
      js('vendor/pdf.js') +
      '</script>\n' +
      '<script id="pdfWorkerCode" type="text/plain">\n' +
      // O worker NÃO é executado por esta tag: `type="text/plain"` o mantém
      // como texto. `app.js` lê `#pdfWorkerCode`.textContent e cria um Blob.
      // Por isso este bloco nunca pode virar `<script>` normal nem ser
      // concatenado ao pdf.js principal.
      js('vendor/pdf.worker.js') +
      '</script>',
  },
  {
    marker: '<!--@vendor:html2canvas-->',
    build: (js) => '<script>\n' + js('vendor/html2canvas.js') + '</script>',
  },
  {
    marker: '<!--@app-->',
    build: (js) => '<script>\n' + FONTES_APP.map((f) => js(f)).join('') + '</script>',
  },
];

async function loadJs() {
  if (!MINIFY)
    return (rel) => {
      const src = read(rel);
      // Sem isso, um arquivo sem quebra final colaria na primeira linha do
      // seguinte — e um `//` no fim comentaria o começo do próximo arquivo.
      return src === '' || src.endsWith('\n') ? src : src + '\n';
    };

  const { transform } = await import('esbuild');
  const cache = new Map();
  for (const rel of [
    'vendor/pdf.js',
    'vendor/pdf.worker.js',
    'vendor/html2canvas.js',
    ...FONTES_APP,
  ]) {
    const src = read(rel);
    const out = await transform(src, {
      minify: true,
      // `format` fica indefinido de propósito: qualquer format que embrulhe o
      // arquivo (iife/esm/cjs) tiraria as funções do escopo global e quebraria
      // os ~47 handlers `onclick` inline do markup.
      keepNames: true,
      target: 'es2020',
      loader: 'js',
    });
    cache.set(rel, out.code.endsWith('\n') ? out.code : out.code + '\n');
  }
  return (rel) => cache.get(rel);
}

const js = await loadJs();

let html = read('src/index.html');
for (const { marker, build } of INJECTIONS) {
  if (!html.includes(marker)) throw new Error(`marcador ausente em src/index.html: ${marker}`);
  html = html.replace(marker, () => build(js));
}

const leftover = html.match(/<!--@[a-z:]+-->/);
if (leftover) throw new Error(`marcador não substituído: ${leftover[0]}`);

const cdn = html.match(/<(?:script|link)[^>]+(?:src|href)=["']https?:/i);
if (cdn) throw new Error(`referência a CDN na saída: ${cdn[0]}`);

mkdirSync(p('dist'), { recursive: true });
writeFileSync(p('dist/index.html'), html, 'utf8');

console.log(
  `dist/index.html  ${Buffer.byteLength(html)} bytes  (minify: ${MINIFY ? 'on' : 'off'})`,
);
