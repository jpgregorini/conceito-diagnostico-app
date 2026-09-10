/**
 * FASE 13 · bloco C — apuração de IPI do Lucro Real.
 *
 * Mesma cadeia do ICMS (motor de src/data/apuracao.js), com implantação
 * própria no Cadastro. O IPI não escreve nada no lançamento: a reabertura
 * descobre quem depende dele por `dependentesDeSaldo`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar([
  'src/data/mapper.js',
  'src/data/apuracao.js',
  'src/data/icms.js',
  'src/data/fechamento.js',
]);
const fechado = () => ({ fechado: true, em: '2026-08-31T00:00:00Z', por: 'Teste' });
const plano = (x) => JSON.parse(JSON.stringify(x));

test('implantação semeia; débito maior que saldo + crédito vira IPI a recolher', () => {
  const e = {
    ipiImplantComp: '2026-08',
    ipiImplantValor: 1000,
    lancamentos: {
      '2026-08': { creditoIPI: 200, debitoIPI: 1500, fechamento: fechado() },
      '2026-09': { creditoIPI: 700, debitoIPI: 100 },
    },
  };
  const r = m.apurarIPIEmpresa(e, 2026);
  assert.deepEqual(plano([r[7].saldoAnt, r[7].credito, r[7].debito, r[7].recolher, r[7].transportar]), [
    1000, 200, 1500, 300, 0,
  ]);
  assert.equal(r[8].saldoAnt, 0, 'mês a recolher não deixa saldo');
  assert.equal(r[8].transportar, 600);
});

test('saldo de IPI só passa de mês FECHADO', () => {
  const e = {
    ipiImplantComp: '2026-01',
    ipiImplantValor: 500,
    lancamentos: { '2026-01': { creditoIPI: 100 }, '2026-02': { debitoIPI: 50 } },
  };
  const r = m.apurarIPIEmpresa(e, 2026);
  assert.equal(r[0].transportar, 600);
  assert.equal(r[1].saldoAnt, 0, 'janeiro aberto');
});

test('IPI ignora campos e implantação de ICMS', () => {
  const e = {
    icmsImplantComp: '2026-01',
    icmsImplantValor: 9999,
    lancamentos: { '2026-01': { creditoICMSmes: 5000, icmsDebito: 100, icmsSaldoInicial: 70 } },
  };
  const r = m.apurarIPIEmpresa(e, 2026)[0];
  assert.deepEqual(plano([r.saldoAnt, r.credito, r.debito, r.temApur]), [0, 0, 0, false]);
});

test('débito de IPI é dado de entrada: sobrevive ao mapper como número', () => {
  const row = m.lancamentoToRow(
    { creditoIPI: '200', debitoIPI: '150' },
    { empresaId: 'x', ano: 2026, mes: 7, regimeFiscal: 'Lucro Real' },
  );
  assert.equal(row.dados.debitoIPI, 150);
  assert.equal(row.dados.creditoIPI, 200);
});

test('dependentesDeSaldo: só competências POSTERIORES com saldo ou apuração', () => {
  const e = {
    ipiImplantComp: '2026-03',
    ipiImplantValor: 400,
    lancamentos: {
      '2026-03': { creditoIPI: 100, fechamento: fechado() },
      '2026-04': {},
      '2026-06': { debitoIPI: 10 },
    },
  };
  const porAno = { 2026: m.apurarIPIEmpresa(e, 2026) };
  assert.deepEqual(plano(m.dependentesDeSaldo(porAno, 2026, 2)), [
    { ano: 2026, mes: 3 },
    { ano: 2026, mes: 5 },
  ]);
  assert.deepEqual(plano(m.dependentesDeSaldo(porAno, 2026, 11)), []);
});
