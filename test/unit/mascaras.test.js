/**
 * FASE 15 — máscaras de digitação: valor em reais, data e competência.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar(['src/data/mascaras.js']);

test('valor em reais entra pela direita, com ponto de milhar e vírgula dos centavos', () => {
  assert.equal(m.mascaraMoeda('1'), '0,01');
  assert.equal(m.mascaraMoeda('123456'), '1.234,56');
  assert.equal(m.mascaraMoeda('1.234,567'), '12.345,67', 'mais um dígito no fim');
  assert.equal(m.mascaraMoeda('1.234,5'), '123,45', 'apagar o último dígito');
  assert.equal(m.mascaraMoeda('0,005'), '0,05', 'campo 0,00 recebendo o primeiro dígito');
  assert.equal(m.mascaraMoeda('123456789012'), '1.234.567.890,12');
  assert.equal(m.mascaraMoeda('-12345'), '-123,45');
  assert.equal(m.mascaraMoeda('-'), '-');
  assert.equal(m.mascaraMoeda(''), '');
  assert.equal(m.mascaraMoeda('R$ 10.000,001'), '100.000,01', 'texto com R$ vira só número');
});

test('valor colado respeita a casa decimal de quem colou', () => {
  assert.equal(m.moedaDeTextoColado('1234,5'), '1.234,50');
  assert.equal(m.moedaDeTextoColado('1234.5'), '1.234,50');
  assert.equal(m.moedaDeTextoColado('1.234.567'), '1.234.567,00');
  assert.equal(m.moedaDeTextoColado('R$ 51.991,86'), '51.991,86');
  assert.equal(m.moedaDeTextoColado('-10,00'), '-10,00');
  assert.equal(m.moedaDeTextoColado('abc'), '');
});

test('data dd/mm/aaaa e competência mm/aaaa ganham barra sozinhas', () => {
  assert.equal(m.mascaraData('1'), '1');
  assert.equal(m.mascaraData('140'), '14/0');
  assert.equal(m.mascaraData('14092026'), '14/09/2026');
  assert.equal(m.mascaraData('14/09/20269'), '14/09/2026', 'no máximo 8 dígitos');
  assert.equal(m.mascaraData('12/'), '12', 'apagar a barra não trava o campo');
  assert.equal(m.mascaraCompetencia('0820'), '08/20');
  assert.equal(m.mascaraCompetencia('082026'), '08/2026');
  assert.equal(m.mascaraCompetencia('08/20267'), '08/2026');
});

test('competência vai e volta como AAAA-MM; incompleta ou mês inválido não passam', () => {
  assert.equal(m.competenciaParaChave('08/2026'), '2026-08');
  assert.equal(m.competenciaParaChave(''), '');
  assert.equal(m.competenciaParaChave('08/20'), null);
  assert.equal(m.competenciaParaChave('13/2026'), null);
  assert.equal(m.chaveParaCompetencia('2026-08'), '08/2026');
  assert.equal(m.chaveParaCompetencia(''), '');
});

test('data vai e volta como AAAA-MM-DD; data que não existe não passa', () => {
  assert.equal(m.dataParaISO('14/09/2026'), '2026-09-14');
  assert.equal(m.dataParaISO(''), '');
  assert.equal(m.dataParaISO('31/02/2026'), null);
  assert.equal(m.dataParaISO('14/09'), null);
  assert.equal(m.isoParaData('2026-09-14'), '14/09/2026');
  assert.equal(m.isoParaData(''), '');
});
