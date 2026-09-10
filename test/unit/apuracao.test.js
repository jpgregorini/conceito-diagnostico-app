/**
 * FASE 13 · bloco B — motor genérico de saldo credor.
 *
 * O ICMS da matriz, o ICMS de cada filial e o IPI usam a mesma cadeia; só o
 * leitor muda. Aqui o motor é exercitado com um leitor de mentira, para que
 * a regra não dependa de nome de campo de nenhum imposto.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar(['src/data/mapper.js', 'src/data/apuracao.js']);

const leitor = {
  credito: (l) => l.c || 0,
  debito: (l) => l.d || 0,
  saldoInicial: (l) => l.s,
};
const fechado = () => ({ fechado: true, em: '2026-01-31T00:00:00Z', por: 'Teste' });
const plano = (x) => JSON.parse(JSON.stringify(x));

test('recolher e transportar são exclusivos e nunca negativos', () => {
  const r = plano(
    m.apurarSaldoAno({ '2026-01': { c: 100, d: 300 }, '2026-02': { c: 300, d: 100 } }, 2026, {}, leitor),
  );
  assert.deepEqual([r[0].recolher, r[0].transportar], [200, 0]);
  assert.deepEqual([r[1].recolher, r[1].transportar], [0, 200]);
  for (const x of r) assert.ok(x.recolher >= 0 && x.transportar >= 0);
});

test('mês a recolher, mesmo fechado, passa saldo ZERO adiante', () => {
  const r = m.apurarSaldoAno(
    { '2026-01': { c: 100, d: 300, fechamento: fechado() }, '2026-02': { c: 50 } },
    2026,
    {},
    leitor,
  );
  assert.equal(r[1].saldoAnt, 0);
  assert.equal(r[1].transportar, 50);
});

test('saldo inicial no lançamento semeia o próprio mês', () => {
  const r = m.apurarSaldoAno({ '2026-03': { s: 200, d: 50 } }, 2026, {}, leitor);
  assert.equal(r[2].saldoAnt, 200);
  assert.equal(r[2].transportar, 150);
  assert.equal(r[2].temApur, true);
});

test('implantação vence o saldo inicial do lançamento', () => {
  const r = m.apurarSaldoAno(
    { '2026-03': { s: 200 } },
    2026,
    { implantComp: '2026-03', implantValor: 900 },
    leitor,
  );
  assert.equal(r[2].saldoAnt, 900);
});

test('encadeia anos consecutivos pelo mesmo leitor, e só se dezembro fechou', () => {
  const lancs = {
    '2025-12': { c: 400, fechamento: fechado() },
    '2026-01': { d: 100 },
  };
  assert.equal(m.apurarSaldoEmpresa(lancs, 2026, {}, leitor)[0].saldoAnt, 400);
  delete lancs['2025-12'].fechamento;
  assert.equal(m.apurarSaldoEmpresa(lancs, 2026, {}, leitor)[0].saldoAnt, 0);
});

test('anosComLancamento ordena e ignora chave malformada', () => {
  assert.deepEqual(plano(m.anosComLancamento({ '2026-01': {}, '2024-05': {}, lixo: {}, '2025-13': {} })), [
    2024, 2026,
  ]);
});
