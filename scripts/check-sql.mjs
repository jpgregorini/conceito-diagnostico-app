#!/usr/bin/env node
/**
 * Valida os arquivos de `sql/` contra a gramática REAL do Postgres.
 *
 * `libpg-query` embute o parser do próprio Postgres, então isto pega erro de
 * sintaxe sem precisar de servidor. NÃO valida semântica: tabela inexistente,
 * policy redundante ou permissão errada só aparecem rodando de verdade —
 * para isso existe `sql/verificacao-fase-03.sql`.
 */
import pkg from 'libpg-query';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const { parse, loadModule } = pkg;
const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sql');

await loadModule();

/** Percorre `sql/` inteiro, subpastas incluídas (`sql/local/` é uma delas). */
function arquivosSql(dir, prefixo = '') {
  const saida = [];
  for (const nome of readdirSync(dir).sort()) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) saida.push(...arquivosSql(caminho, `${prefixo}${nome}/`));
    else if (nome.endsWith('.sql')) saida.push([`${prefixo}${nome}`, caminho]);
  }
  return saida;
}

let falhas = 0;
for (const [rotulo, caminho] of arquivosSql(DIR)) {
  try {
    const r = await parse(readFileSync(caminho, 'utf8'));
    console.log(`  ok    ${rotulo} — ${r.stmts.length} statements`);
  } catch (e) {
    falhas++;
    console.log(`  FALHA ${rotulo}: ${(e.message || String(e)).split('\n')[0]}`);
  }
}
console.log(falhas ? `\n${falhas} arquivo(s) com erro de sintaxe.` : '\nSintaxe SQL confirmada.');
process.exit(falhas ? 1 : 0);
