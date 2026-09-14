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
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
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
const FONTES_APP = [
  'src/security/escape.js',
  'src/security/backup.js',
  // FASE 05 — data/client.js vem antes de TUDO que fala com a Supabase: é
  // ele que constrói o cliente único, e `auth/session.js` passou a delegar.
  'src/data/client.js',
  // FASE 04 — os três de auth vêm ANTES do app.js: as constantes de topo
  // (AUTH, PAPEIS, SENHA_MIN) precisam estar inicializadas quando a última
  // linha do app.js — `load(); instalarDelegacao(); authInit();` — executa.
  // Declaração de função é içada; `const`/`let` de topo, não.
  'src/auth/session.js',
  'src/auth/guard.js',
  'src/auth/ui.js',
  // FASE 05 — mapper antes de icms (usa compChave/compDeChave) e os dois
  // antes do repo. Tudo antes do app.js, pela mesma razão do bloco acima.
  'src/data/mapper.js',
  // FASE 13 — motor de saldo credor. Usa compChave (mapper); icms.js delega a ele.
  'src/data/apuracao.js',
  'src/data/icms.js',
  // FASE 13 — regime da empresa e da aba. Não depende de nada; o app.js lê.
  'src/data/regimes.js',
  // FASE 14 — Lucro Presumido: leitura do Resumo dos Impostos (substituiu a calculadora da fase 13).
  'src/data/resumo-impostos.js',
  // FASE 13 — filiais do Lucro Real (usa o motor de saldo).
  'src/data/filiais.js',
  // Consulta de CNPJ. Não depende de nada e nada depende dela além do
  // app.js, então a posição só precisa ser antes dele.
  'src/data/cnpj.js',
  // FASE 15 — máscaras de digitação (valor, data, competência). Pura; o app.js lê.
  'src/data/mascaras.js',
  // FASE 06 — depende de compDeChave (mapper) e é lido pelo app.js.
  'src/data/fechamento.js',
  // FASE 07 — regra pura da migração; usa compDeChave e o mapper, e é lida
  // pela tela de importação.
  'src/data/importacao.js',
  'src/data/repo.js',
  // FASE 07 — a tela. Depois do repo (é quem chama `importarBackup`) e antes
  // do app.js, que a roteia. As funções são içadas, então `viewImportacao`
  // existe quando `render()` roda.
  'src/admin/importar.js',
  'src/app.js',
];

/**
 * FASE 04 · 4.1 — configuração por AMBIENTE, nunca no fonte.
 *
 * Precedência: variável de ambiente > `.env.local` (ignorado pelo git, é
 * conveniência de quem desenvolve). Sem valor, o build SEGUE e produz um
 * arquivo com config vazia — que o app detecta e recusa rodar, mostrando
 * "Sistema não configurado". Falhar o build aqui impediria de gerar o
 * artefato de teste; o que não pode existir é um build que finge estar
 * configurado ou que cai em modo local.
 *
 * A anon key é pública por design — ela vai no HTML. O que esta separação
 * protege não é a chave: é o banco. Um build de dev apontando para o Supabase
 * de produção seria o acidente de verdade.
 */
function lerEnvLocal() {
  const arq = p('.env.local');
  if (!existsSync(arq)) return {};
  const out = {};
  for (const linha of readFileSync(arq, 'utf8').split('\n')) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const ENV_LOCAL = lerEnvLocal();
const env = (k) => process.env[k] || ENV_LOCAL[k] || '';

const CONFIG = {
  supabaseUrl: env('SUPABASE_URL'),
  supabaseKey: env('SUPABASE_ANON_KEY'),
  ambiente: env('DIAG_AMBIENTE') || 'dev',
};

/**
 * `</script` dentro de uma string JSON encerraria a tag e o resto do JSON
 * viraria markup. O escape de `<` cobre isso e continua sendo JSON válido.
 */
function jsonSeguro(o) {
  return JSON.stringify(o).replace(/</g, '\\u003c');
}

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
    marker: '<!--@vendor:supabase-->',
    build: (js) => '<script>\n' + js('vendor/supabase-js.js') + '</script>',
  },
  {
    marker: '<!--@config-->',
    build: () => '<script>\nwindow.__DIAG_CONFIG__=' + jsonSeguro(CONFIG) + ';\n</script>',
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
    'vendor/supabase-js.js',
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
if (CONFIG.supabaseUrl && CONFIG.supabaseKey) {
  console.log(`config           ambiente=${CONFIG.ambiente}  ${CONFIG.supabaseUrl}`);
} else {
  console.warn(
    'AVISO: build SEM configuração do Supabase.\n' +
      '       O arquivo gerado mostra "Sistema não configurado" e não entra no app.\n' +
      '       Defina SUPABASE_URL e SUPABASE_ANON_KEY (ou crie .env.local).',
  );
}
