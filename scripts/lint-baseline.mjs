#!/usr/bin/env node
/** Regrava test/lint-baseline.txt. Fase 01: registrar erros de lint, não corrigir. */
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const cabecalho = `Baseline de lint — Fase 01 (Fundação)
Gerado por: npm run lint:baseline
Regra da fase: REGISTRAR, NÃO CORRIGIR. Correção em massa aqui misturaria
ruído com as mudanças reais das fases 02+.

Nota sobre os avisos 'defined but never used': são FALSOS POSITIVOS.
As funções são chamadas por handlers onclick inline no markup, que o
ESLint não enxerga. Somem quando os onclick virarem listeners (fase 02).

`;

let saida;
try {
  saida = execSync('npx eslint src/ -f stylish', { encoding: 'utf8' });
} catch (e) {
  saida = e.stdout || '';
}
writeFileSync('test/lint-baseline.txt', cabecalho + saida, 'utf8');
process.stdout.write(saida);
