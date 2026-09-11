/**
 * FASE 14 — Lucro Presumido: leitura do "Resumo dos Impostos" do Domínio.
 *
 * As posições reproduzem o PDF real da VIVI KIDS 08/2026 (bordas direitas
 * medidas com pdftotext -bbox), com CNPJ trocado. O PDF não entra no git.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar(['src/data/resumo-impostos.js']);
const plano = (x) => JSON.parse(JSON.stringify(x));

/* item alinhado à direita: `direita` = x + largura, como no pdf.js */
const num = (s, direita, y) => ({ s, x: direita - 5 * s.length, y, w: 5 * s.length });
const txt = (s, x, y) => ({ s, x, y, w: 5 * s.length });
const L = [371.95, 420.25, 474.37, 527.11, 572.41, 617.77, 670.39, 702.37, 755.05];
const C = [339.19, 373.45, 426.13, 472.93, 518.23, 570.85, 617.77, 670.39, 703.09, 755.05];
const linha = (nome, valores, bordas, y) => [txt(nome, 0, y), ...valores.map((v, i) => num(v, bordas[i], y))];

function paginaVivi({ lancados = true, calculados = true } = {}) {
  const p = [txt('CNPJ:', 0, -22), txt('11.222.333/0001-81', 111, -22), txt('Competência:', 0, -40), txt('08/2026', 111, -40), txt('à', 150, -40), txt('08/2026', 170, -40)];
  if (lancados) {
    p.push(txt('RESUMO', 300, -77), txt('DOS', 337, -77), txt('IMPOSTOS', 356, -77), txt('LANÇADOS', 402, -77));
    p.push(txt('Competência:', 0, -108.9), txt('08/2026', 55.7, -108.9), txt('1', 0, -109.9));
    p.push(...linha('ICMS', ['1.463,36', '0,00', '77.776,37', '65.324,96', '0,00', '0,00', '10.988,05', '0,00', '0,00'], L, -132.4));
    p.push(txt('IPI', 0, -144.3), txt('-', 18.9, -144.3), txt('512301', 22.9, -144.3), ...L.map((b) => num('0,00', b, -144.3)));
    p.push(...linha('ISS', L.map(() => '0,00'), L, -156.1));
    p.push(txt('Total', 0, -179.8), txt('competência:', 16.8, -179.8), num('10.988,05', 670.39, -179.7), num('0,00', 703.09, -179.7), num('0,00', 755.77, -179.7));
  }
  if (calculados) {
    p.push(txt('RESUMO', 300, -227.8), txt('DOS', 337, -227.8), txt('IMPOSTOS', 356, -227.8), txt('CALCULADOS', 402, -227.8));
    p.push(txt('Competência:', 0, -286.2), txt('08/2026', 55.7, -286.2));
    p.push(txt('PIS', 0, -309.7), num('3.619,72', 670.39, -309.7), num('0,00', 703.09, -309.7), num('0,00', 755.05, -309.7));
    p.push(txt('COFINS', 0, -321.6), num('16.707,09', 670.39, -321.6), num('0,00', 703.09, -321.6), num('0,00', 755.05, -321.6));
    p.push(...linha('CSLL', ['66.330,79', '9,00', '5.969,77', '0,00', '0,00', '0,00', '0,00', '5.969,77', '0,00', '0,00'], C, -333.4));
    p.push(...linha('IRPJ', ['44.220,52', '15,00', '6.633,08', '0,00', '0,00', '0,00', '0,00', '6.633,08', '0,00', '0,00'], C, -345.2));
    p.push(txt('Total', 0, -368.9), txt('competência:', 16.8, -368.9), num('32.929,66', 670.39, -368.8));
  }
  return [p];
}

test('lê as duas tabelas da VIVI KIDS 08/2026 coluna por coluna', () => {
  const o = m.parseResumoImpostos(paginaVivi());
  assert.equal(o.tipo, 'resumoimpostos');
  assert.equal(o.cnpj, '11.222.333/0001-81');
  assert.deepEqual([o.ano, o.mes, o.competencias.length], [2026, 7, 1]);
  const c = o.competencias[0];
  assert.deepEqual(plano(c.lancados.icms), {
    saldoCredorAnterior: 1463.36, saldoDiferidoAnterior: 0, debitos: 77776.37, creditos: 65324.96,
    acrescimos: 0, outrasDeducoes: 0, impostoRecolher: 10988.05, impostoDiferido: 0, saldoCredor: 0,
  });
  assert.equal(c.lancados.ipi.impostoRecolher, 0, 'IPI - 512301 é reconhecido pelo nome');
  assert.deepEqual(plano(c.calculados.irpj), {
    baseCalculo: 44220.52, aliquota: 15, valorImposto: 6633.08, acrescimos: 0, outrasDeducoes: 0,
    saldoCredorAnterior: 0, saldoDiferidoAnterior: 0, impostoRecolher: 6633.08, impostoDiferido: 0, saldoCredor: 0,
  });
  assert.deepEqual(plano(c.calculados.pis), { impostoRecolher: 3619.72, impostoDiferido: 0, saldoCredor: 0 }, 'PIS só tem as 3 últimas colunas');
  assert.equal(c.calculados.cofins.impostoRecolher, 16707.09);
});

test('o total de impostos é a soma do "Imposto a recolher" (43.917,71 na VIVI KIDS)', () => {
  const l = {};
  m.aplicarResumoImpostos(l, m.parseResumoImpostos(paginaVivi()).competencias[0]);
  const v = m.valoresDoResumo(l);
  assert.deepEqual(plano(v), { icms: 10988.05, ipi: 0, iss: 0, pis: 3619.72, cofins: 16707.09, csll: 5969.77, irpj: 6633.08 });
  assert.equal(Math.round(Object.values(v).reduce((a, b) => a + b, 0) * 100) / 100, 43917.71);
});

test('relatório só com os Impostos Calculados não apaga os Lançados já importados', () => {
  const l = {};
  m.aplicarResumoImpostos(l, m.parseResumoImpostos(paginaVivi()).competencias[0]);
  const soCalc = m.parseResumoImpostos(paginaVivi({ lancados: false })).competencias[0];
  assert.equal(soCalc.lancados, undefined);
  m.aplicarResumoImpostos(l, soCalc);
  assert.equal(l.resumoImpostos.lancados.icms.impostoRecolher, 10988.05);
});

test('só PIS e COFINS na tabela: as 3 colunas caem nas últimas, não nas primeiras', () => {
  const p = [[txt('RESUMO DOS IMPOSTOS CALCULADOS', 300, -10), txt('Competência:', 0, -20), txt('09/2026', 55, -20),
    txt('PIS', 0, -30), num('100,00', 670.39, -30), num('0,00', 703.09, -30), num('5,00', 755.05, -30)]];
  const c = m.parseResumoImpostos(p).competencias[0];
  assert.deepEqual([c.mes, c.calculados.pis.impostoRecolher, c.calculados.pis.saldoCredor, c.calculados.pis.baseCalculo], [8, 100, 5, undefined]);
});

test('duas competências no mesmo arquivo viram dois meses', () => {
  const p = paginaVivi({ lancados: false })[0];
  p.push(txt('Competência:', 0, -400), txt('09/2026', 55.7, -400), txt('PIS', 0, -410), num('1,00', 670.39, -410));
  const o = m.parseResumoImpostos([p]);
  assert.deepEqual(plano(o.competencias.map((c) => [c.mes, c.calculados.pis.impostoRecolher])), [[7, 3619.72], [8, 1]]);
});

test('sem lançamento importado, todos os impostos são zero', () => {
  assert.deepEqual(plano(m.valoresDoResumo({})), { icms: 0, ipi: 0, iss: 0, pis: 0, cofins: 0, csll: 0, irpj: 0 });
});
