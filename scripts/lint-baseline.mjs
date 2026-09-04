#!/usr/bin/env node
/**
 * Regrava test/lint-baseline.txt.
 *
 * Os erros herdados da entrega original ficam REGISTRADOS, não corrigidos:
 * correção em massa misturaria ruído com as mudanças reais de cada fase. O que
 * o arquivo prova, a cada fase, é que nenhuma fase ACRESCENTOU erro.
 */
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const cabecalho = `Baseline de lint
Gerado por: npm run lint:baseline

Erros esperados — todos vindos da entrega original, mapeados na fase 01:
  2 no-shadow · 'inp' em dois pontos.

Eram 3 até a fase 04. O terceiro era o 'const db' dentro de recalcSaldoICMS —
o erro que motivou ligar o lint na fase 01. Ele sumiu na fase 05: a apuração
de ICMS virou função pura em src/data/icms.js e não tem mais variável local
sombreando a base.

Qualquer erro além desses dois foi introduzido por uma fase e precisa ser
tratado, não registrado.

Os avisos "defined but never used" são FALSOS POSITIVOS: as funções são
chamadas por handlers inline no markup ou pela delegação data-act da fase 02,
e o ESLint não enxerga nenhum dos dois.

`;

let saida;
try {
  saida = execSync('npx eslint src/ -f stylish', { encoding: 'utf8' });
} catch (e) {
  saida = e.stdout || '';
}
writeFileSync('test/lint-baseline.txt', cabecalho + saida, 'utf8');
process.stdout.write(saida);
