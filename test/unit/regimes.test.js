/**
 * FASE 13 · bloco A — uma regra só decide o regime da empresa.
 *
 * Antes eram três, e o MEI caía na aba Demais mas era calculado como Simples.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar('src/data/regimes.js');

test('Simples, MEI e regime vazio são Simples', () => {
  assert.equal(m.regimeDaEmpresa({ regimeFiscal: 'Simples Nacional' }), 'simples');
  assert.equal(m.regimeDaEmpresa({ regimeFiscal: 'MEI' }), 'simples');
  assert.equal(m.regimeDaEmpresa({ regimeFiscal: '' }), 'simples');
  assert.equal(m.regimeDaEmpresa({}), 'simples');
  assert.equal(m.regimeDaEmpresa(null), 'simples');
});

test('Lucro Presumido e Lucro Real são regimes distintos', () => {
  assert.equal(m.regimeDaEmpresa({ regimeFiscal: 'Lucro Presumido' }), 'presumido');
  assert.equal(m.regimeDaEmpresa({ regimeFiscal: 'Lucro Real' }), 'real');
});

test('texto fora do select segue a leitura do DRE e, sem pista, é Lucro Real', () => {
  assert.equal(m.regimeDaEmpresa({ regimeFiscal: 'lucro presumido ' }), 'presumido');
  assert.equal(m.regimeDaEmpresa({ regimeFiscal: 'LUCRO REAL' }), 'real');
  assert.equal(m.regimeDaEmpresa({ regimeFiscal: 'Imune' }), 'real');
});

test('aba e regime vão e voltam', () => {
  for (const r of ['simples', 'presumido', 'real']) {
    assert.equal(m.regimeDaNavId(m.navDoRegime(r)), r);
  }
  assert.equal(m.navDoRegime('presumido'), 'diag-presumido');
  assert.equal(m.navDoRegime('real'), 'diag-real');
  assert.equal(m.navDoRegime('xpto'), 'diag-simples');
});

test('telas que não são diagnóstico contam como Simples', () => {
  assert.equal(m.regimeDaNavId('cad-empresas'), 'simples');
  assert.equal(m.regimeDaNavId('diag-demais'), 'simples');
  assert.equal(m.regimeDaNavId(undefined), 'simples');
});

test('16 — Real e Presumido separam o ICMS das filiais; Simples e MEI não', () => {
  assert.equal(m.regimeSeparaFiliais({ regimeFiscal: 'Lucro Real' }), true);
  assert.equal(m.regimeSeparaFiliais({ regimeFiscal: 'Lucro Presumido' }), true);
  assert.equal(m.regimeSeparaFiliais({ regimeFiscal: 'Simples Nacional' }), false);
  assert.equal(m.regimeSeparaFiliais({ regimeFiscal: 'MEI' }), false);
  assert.equal(m.regimeSeparaFiliais(null), false);
});
