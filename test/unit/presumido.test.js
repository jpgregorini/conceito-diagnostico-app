/**
 * FASE 13 · bloco D — calculadora do Lucro Presumido.
 *
 * Os números esperados foram calculados à mão e estão no plano da fase.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar(['src/data/mapper.js', 'src/data/apuracao.js', 'src/data/presumido.js']);
const perto = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, (msg || '') + ' esperado ' + b + ', veio ' + a);
const plano = (x) => JSON.parse(JSON.stringify(x));
const p8 = { presuncaoIrpj: 0.08, presuncaoCsll: 0.12, lc224APartirDe: null };
const doze = (f) => [...Array(12)].map((_, i) => f(i));

test('PIS/COFINS (Tema 69): sai o ICMS das vendas líquido das devoluções', () => {
  const l = { receita: 100000, icmsDebito: 18000, icmsDevolVenda: 1000 };
  const r = m.calcularAnoPresumido([l], [p8], 2026)[0];
  perto(r.basePisCofins, 83000);
  perto(r.pis, 539.5, 'PIS');
  perto(r.cofins, 2490, 'COFINS');
});

test('receita bruta desconta IPI e ICMS-ST destacados nas vendas', () => {
  const l = { receita: 100000, ipiVendas: 5000, icmsStVendas: 2000, icmsDebito: 18000, icmsDevolVenda: 1000 };
  const r = m.calcularAnoPresumido([l], [p8], 2026)[0];
  perto(r.receitaBruta, 93000);
  perto(r.basePisCofins, 76000);
  perto(r.pis, 494);
});

test('ICMS de devolução maior que o das vendas não aumenta a base', () => {
  perto(m.basePisCofins({ receita: 1000, icmsDebito: 10, icmsDevolVenda: 50 }), 1000);
});

test('IRPJ/CSLL: estimativa em JAN e FEV, trimestre com adicional em MAR', () => {
  const rec = [300000, 400000, 500000];
  const r = m.calcularAnoPresumido(doze((i) => ({ receita: rec[i] || 0 })), doze(() => p8), 2026);
  perto(r[0].irpj, 3600, 'IRPJ JAN');
  perto(r[1].irpj, 4800, 'IRPJ FEV');
  perto(r[2].irpj, 9600, 'IRPJ MAR');
  perto(r[2].adicional, 3600, 'adicional');
  perto(r[2].baseIrpj, 96000, 'base do trimestre');
  perto(r[0].irpj + r[1].irpj + r[2].irpj, 18000, 'soma = guia');
  perto(r[0].csll, 3240);
  perto(r[1].csll, 4320);
  perto(r[2].csll, 5400);
  assert.equal(r[3].irpj, 0);
});

test('fim do trimestre desconta o IRPJ/CSLL digitado nos meses anteriores', () => {
  const rec = [300000, 400000, 500000];
  const lancs = doze((i) => ({ receita: rec[i] || 0 }));
  lancs[0].irpj = 4000; //  JAN digitado no lugar da estimativa de 3.600
  lancs[1].csll = 5000; //  FEV digitado no lugar de 4.320
  const r = m.calcularAnoPresumido(lancs, doze(() => p8), 2026);
  perto(r[2].irpj, 18000 - 4000 - 4800, 'IRPJ MAR');
  perto(4000 + r[1].irpj + r[2].irpj, 18000, 'soma exibida = guia');
  perto(r[2].csll, 12960 - 3240 - 5000, 'CSLL MAR');
  perto(r[0].irpj, 3600, 'o mês digitado segue com a estimativa calculada; quem mostra o digitado é a tela');
});

test('LC 224 (2027): acréscimo de 10% na presunção só sobre o excesso', () => {
  const pLC = { presuncaoIrpj: 0.08, presuncaoCsll: 0.12, lc224APartirDe: 2027 };
  const r = m.calcularAnoPresumido(doze((i) => ({ receita: i < 3 ? 500000 : 0 })), doze(() => pLC), 2027);
  perto(r[2].excessoLc224, 250000);
  perto(r[2].baseIrpj, 122000);
  perto(r[2].adicional, 6200);
  perto(r[2].irpj, 12500, 'IRPJ MAR = 24.500 − 6.000 − 6.000');
  perto(r[2].baseCsll, 183000);
  perto(r[2].csll, 5670, 'CSLL MAR = 16.470 − 5.400 − 5.400');
});

test('excessos da LC 224 pelo acumulado do ano (§ 4º e § 5º, I-a, II-a e III)', () => {
  const mi = 1000000;
  const x = (arr) => plano(m.excessosLC224(arr.map((v) => v * mi)).map((v) => Math.round(v)));
  assert.deepEqual(x([1.5, 1.5, 1.5, 1.5]), [250000, 250000, 250000, 250000], 'III');
  assert.deepEqual(x([2.0, 1.0, 1.0, 0.5]), [750000, 0, 0, 0], 'I-a: ano abaixo de 5 mi');
  assert.deepEqual(x([2.0, 2.0, 0.5, 0.8]), [750000, 750000, 0, 0], 'II-a');
  assert.deepEqual(x([1.0, 1.4, 1.0, 1.0]), [0, 0, 0, 0], '§ 4º: sobra do 1º tri passa adiante');
  assert.deepEqual(x([1.0, 1.6, 1.5, 1.0]), [0, 100000, 250000, 0], '§ 4º + III');
});

test('LC 224 nunca antes de 2027, e "não aplicar" desliga', () => {
  assert.equal(m.lc224AnoInicial({ lc224APartirDe: 2026 }), 2027);
  assert.equal(m.lc224AnoInicial({ lc224APartirDe: '2028' }), 2028);
  assert.equal(m.lc224AnoInicial({ lc224APartirDe: 'nao' }), null);
  assert.equal(m.lc224Ativa({ lc224APartirDe: 2027 }, 2026), false);
  assert.equal(m.lc224Ativa({ lc224APartirDe: 2027 }, 2027), true);
  assert.equal(m.lc224Ativa({ lc224APartirDe: null }, 2030), false);
});

test('LC 224 padrão: ano seguinte ao primeiro lançamento gravado', () => {
  const e = {
    lancamentos: {
      '2025-02': {}, //  mês materializado em memória, sem _id: não conta
      '2026-08': { _id: 'a', receita: 1 },
      '2027-01': { _id: 'b', receita: 1 },
    },
  };
  assert.equal(m.lc224AnoInicial(e), 2027);
  e.lancamentos['2028-03'] = { _id: 'c' };
  delete e.lancamentos['2026-08'];
  delete e.lancamentos['2027-01'];
  assert.equal(m.lc224AnoInicial(e), 2029);
});

test('trava de fechamento: fim de trimestre depende dos anteriores', () => {
  assert.deepEqual(plano(m.mesesQueTravamFechamento(2, false)), [0, 1]);
  assert.deepEqual(plano(m.mesesQueTravamFechamento(5, false)), [3, 4]);
  assert.deepEqual(plano(m.mesesQueTravamFechamento(5, true)), [0, 1, 2, 3, 4]);
  assert.deepEqual(plano(m.mesesQueTravamFechamento(4, true)), []);
});

test('reabertura: quais fins de trimestre dependem do mês reaberto', () => {
  assert.deepEqual(plano(m.mesesQueDependemDe(0, false)), [2]);
  assert.deepEqual(plano(m.mesesQueDependemDe(2, false)), []);
  assert.deepEqual(plano(m.mesesQueDependemDe(0, true)), [2, 5, 8, 11]);
  assert.deepEqual(plano(m.mesesQueDependemDe(6, true)), [8, 11]);
});

test('mês fechado usa os parâmetros congelados, não os do Cadastro', () => {
  const e = { presuncaoIrpj: 0.32, presuncaoCsll: 0.32, lc224APartirDe: 'nao' };
  const congelado = { presuncaoIrpj: 0.08, presuncaoCsll: 0.12, lc224APartirDe: null };
  const fechado = { fechamento: { fechado: true }, presumidoParams: congelado };
  assert.equal(m.paramsDoLancamento(fechado, e).presuncaoIrpj, 0.08);
  assert.equal(m.paramsDoLancamento({ presumidoParams: congelado }, e).presuncaoIrpj, 0.32, 'aberto usa o Cadastro');
});
