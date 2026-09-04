#!/usr/bin/env node
/**
 * Gera `vendor/supabase-js.js` a partir do pacote npm instalado.
 *
 * POR QUE ISTO EXISTE: o firewall do escritório bloqueia CDN, então a
 * biblioteca precisa estar embutida no HTML final. Mas commitar um blob de
 * ~200 KB sem procedência é pior do que não ter — este script é a procedência:
 * diz de qual pacote e de qual versão o arquivo saiu, e reproduz o mesmo
 * resultado quando alguém quiser conferir ou atualizar.
 *
 * Rodar: npm run vendor:supabase
 *
 * O formato é IIFE com globalName `supabase`, exatamente o mesmo que a CDN
 * oficial publica — `window.supabase.createClient(...)`. Nada de ESM: o bundle
 * do app é um <script> clássico único (ver scripts/build.mjs).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const p = (...s) => join(ROOT, ...s);

const PKG = '@supabase/supabase-js';
const versao = JSON.parse(readFileSync(p('node_modules', PKG, 'package.json'), 'utf8')).version;

const out = await build({
  stdin: {
    contents: `export * from ${JSON.stringify(PKG)};`,
    resolveDir: ROOT,
    loader: 'js',
  },
  bundle: true,
  format: 'iife',
  globalName: 'supabase',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  legalComments: 'none',
  write: false,
});

const cabecalho =
  `/*! ${PKG} ${versao} — bundle IIFE gerado por scripts/vendor-supabase.mjs.\n` +
  `    NÃO editar à mão. Para atualizar: npm i -D ${PKG}@<versao> && npm run vendor:supabase */\n`;

writeFileSync(p('vendor/supabase-js.js'), cabecalho + out.outputFiles[0].text, 'utf8');
console.log(`vendor/supabase-js.js  ${PKG}@${versao}  ${out.outputFiles[0].contents.length} bytes`);
