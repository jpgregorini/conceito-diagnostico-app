/**
 * Carrega um script CLÁSSICO de `src/` dentro de um contexto isolado e devolve
 * os globais que ele definiu.
 *
 * Por que `vm` e não `import`: os arquivos de `src/` não são módulos. Eles
 * declaram funções no escopo global do documento porque o markup as chama por
 * nome. Transformá-los em ESM só para testar criaria duas versões do mesmo
 * código — e a testada não seria a que é entregue. Aqui o teste executa
 * exatamente os bytes que o build injeta no HTML.
 */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function carregar(relativos, extras = {}) {
  const arquivos = Array.isArray(relativos) ? relativos : [relativos];
  const sandbox = {
    console,
    JSON,
    Math,
    Date,
    Number,
    String,
    Object,
    Array,
    Set,
    RegExp,
    ...extras,
  };
  sandbox.globalThis = sandbox;
  const lexicos = {};
  for (const rel of arquivos) {
    const codigo = readFileSync(join(ROOT, rel), 'utf8');
    // `function` no topo de um script vira propriedade do global; `const` e
    // `let` NÃO — viram binding léxico. No navegador tanto faz, porque o build
    // concatena tudo num único <script> e o escopo é compartilhado. No teste,
    // cada arquivo roda isolado, então um epílogo colhe os nomes de topo para
    // que o teste enxergue o mesmo que o app enxerga.
    const nomes = [
      ...codigo.matchAll(/^(?:const|let|var|function|async function)\s+([A-Za-z_$][\w$]*)/gm),
    ].map((m) => m[1]);
    const epilogo = nomes.length ? `\n;({${nomes.join(',')}});` : '';
    const colhido = runInNewContext(codigo + epilogo, sandbox, { filename: rel });
    if (colhido) {
      Object.assign(lexicos, colhido);
      // E devolve ao sandbox, para que o PRÓXIMO arquivo enxergue o que este
      // declarou — é assim que o navegador vê, já que o build concatena tudo
      // num <script> só. Sem isto, src/auth/guard.js não acharia o `AUTH`
      // declarado em src/auth/session.js.
      Object.assign(sandbox, colhido);
    }
  }
  return Object.assign(Object.create(null), sandbox, lexicos);
}

/** localStorage de mentira, com limite de bytes para exercitar a quota. */
export function localStorageFake(limiteBytes = Infinity) {
  const mapa = new Map();
  return {
    get length() {
      return mapa.size;
    },
    getItem: (k) => (mapa.has(k) ? mapa.get(k) : null),
    setItem(k, v) {
      const s = String(v);
      let total = s.length;
      for (const [ck, cv] of mapa) if (ck !== k) total += cv.length;
      if (total > limiteBytes) {
        const err = new Error('quota fake estourada');
        err.name = 'QuotaExceededError';
        throw err;
      }
      mapa.set(k, s);
    },
    removeItem: (k) => void mapa.delete(k),
    clear: () => mapa.clear(),
    _mapa: mapa,
  };
}
