/**
 * FASE 06 · 6.1 e 6.6 — o snapshot de alíquotas e a cadeia da reabertura.
 *
 * O critério de saída 1 da fase é textual: "fechar um mês de Demais Regimes,
 * anotar os 7 impostos, alterar uma alíquota global, reabrir o DRE do mês
 * fechado: números idênticos". Quem decide isso é `aliquotasDoLancamento` —
 * uma função de quatro linhas que, se errar, muda número fiscal de um mês
 * já entregue ao cliente sem nada na tela indicando o porquê.
 *
 * `impostosCalc` mora em app.js e não carrega fora do navegador. Está
 * copiado abaixo, verbatim, como oráculo do cálculo — igual ao que a fase 05
 * fez com a apuração de ICMS. Não é código de produção: é o que permite
 * afirmar "os 7 impostos saem idênticos" com um número, e não com uma
 * suposição.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const f = carregar(['src/data/mapper.js', 'src/data/fechamento.js']);

/* Realm do node:vm: objetos que voltam têm outro Object.prototype, e
   assert.deepEqual compara protótipo. Artefato do harness, não do código. */
const puro = (v) => JSON.parse(JSON.stringify(v));

/* ---------- oráculo: impostosCalc, verbatim de src/app.js ---------- */
function impostosCalc(receita, cargaPct, impostos) {
  impostos = impostos || [];
  const somaAliq = impostos.reduce((a, b) => a + (Number(b.aliquota) || 0), 0);
  const totalCarga = (Number(receita) || 0) * (Number(cargaPct) || 0);
  const base = somaAliq > 0 ? totalCarga / somaAliq : 0;
  const linhas = impostos.map((imp) => ({
    nome: imp.nome,
    aliquota: Number(imp.aliquota) || 0,
    valor: base * (Number(imp.aliquota) || 0),
  }));
  return { totalCarga, base, somaAliq, linhas, total: linhas.reduce((a, b) => a + b.valor, 0) };
}

const TABELA_ANTIGA = [
  { nome: 'COFINS', aliquota: 0.076 },
  { nome: 'CSLL', aliquota: 0.09 },
  { nome: 'ICMS', aliquota: 0.18 },
  { nome: 'IPI', aliquota: 0 },
  { nome: 'IRPJ', aliquota: 0.15 },
  { nome: 'PIS', aliquota: 0.0165 },
];
const TABELA_NOVA = TABELA_ANTIGA.map((t) => (t.nome === 'ICMS' ? { ...t, aliquota: 0.25 } : t));

const fechadoCom = (snapshot) => ({
  receita: 500000,
  cargaTributaria: 0.12,
  fechamento: { fechado: true, em: '2026-02-01T12:00:00Z', por: 'Maria' },
  _snapshot: snapshot,
});

/* ---------------- critério 1: imutabilidade ---------------- */

test('critério 1 — alíquota global muda e os 7 impostos do mês FECHADO não mudam', () => {
  const l = fechadoCom(TABELA_ANTIGA);

  const antes = impostosCalc(l.receita, l.cargaTributaria, f.aliquotasDoLancamento(l, TABELA_ANTIGA));
  // O escritório altera o ICMS de 18% para 25%. Nada mais muda.
  const depois = impostosCalc(l.receita, l.cargaTributaria, f.aliquotasDoLancamento(l, TABELA_NOVA));

  assert.deepEqual(puro(depois.linhas), puro(antes.linhas), 'os 7 impostos saíram diferentes');
  assert.equal(depois.total, antes.total);
  assert.equal(depois.base, antes.base);
});

test('critério 2 — a competência ABERTA reflete a alíquota nova', () => {
  const aberto = { receita: 500000, cargaTributaria: 0.12 };
  const antes = impostosCalc(500000, 0.12, f.aliquotasDoLancamento(aberto, TABELA_ANTIGA));
  const depois = impostosCalc(500000, 0.12, f.aliquotasDoLancamento(aberto, TABELA_NOVA));
  assert.notEqual(depois.base, antes.base, 'mês aberto tem de acompanhar a tabela vigente');
  const icms = depois.linhas.find((x) => x.nome === 'ICMS');
  assert.equal(icms.aliquota, 0.25);
});

test('reabrir devolve o mês à tabela vigente — o snapshot fica, mas não manda', () => {
  const reaberto = {
    ...fechadoCom(TABELA_ANTIGA),
    fechamento: { fechado: false },
  };
  assert.deepEqual(
    puro(f.aliquotasDoLancamento(reaberto, TABELA_NOVA)),
    puro(TABELA_NOVA),
    'competência aberta usa o que vale hoje, mesmo tendo snapshot guardado',
  );
});

test('snapshot vazio NÃO é snapshot: zerar todo imposto em silêncio é pior', () => {
  const l = fechadoCom([]);
  assert.deepEqual(puro(f.aliquotasDoLancamento(l, TABELA_ANTIGA)), puro(TABELA_ANTIGA));
  assert.equal(f.fechadoSemSnapshot(l), true);
});

test('fechado antes da fase 06 (sem snapshot) é sinalizado, não disfarçado', () => {
  const antigo = { receita: 1, fechamento: { fechado: true, em: '2025-01-10T10:00:00Z' } };
  assert.equal(f.fechadoSemSnapshot(antigo), true);
  assert.deepEqual(puro(f.aliquotasDoLancamento(antigo, TABELA_NOVA)), puro(TABELA_NOVA));
});

test('mês aberto nunca é "sem snapshot" — não há nada para congelar ainda', () => {
  assert.equal(f.fechadoSemSnapshot({ receita: 1 }), false);
  assert.equal(f.fechadoSemSnapshot({ receita: 1, fechamento: { fechado: false } }), false);
});

test('a tabela vigente ausente não vira undefined dentro do cálculo', () => {
  assert.deepEqual(puro(f.aliquotasDoLancamento({ receita: 1 }, null)), []);
  assert.deepEqual(puro(f.aliquotasDoLancamento(null, undefined)), []);
});

/* ---------------- 6.6: quem depende de uma reabertura ---------------- */

const baseICMS = () => ({
  '2026-01': { icmsTransportar: 1000, temApurICMS: true },
  '2026-02': { icmsSaldoAnt: 1000, icmsTransportar: 1500, temApurICMS: true },
  '2026-03': { icmsSaldoAnt: 1500, temApurICMS: true },
  '2026-04': {}, //  mês sem apuração: não entra no aviso
  '2027-01': { icmsSaldoAnt: 1500, temApurICMS: true },
});

test('reabrir janeiro lista fevereiro em diante, em ordem e atravessando o ano', () => {
  const r = f.competenciasDependentes(baseICMS(), 2026, 0);
  assert.deepEqual(puro(r), [
    { ano: 2026, mes: 1 },
    { ano: 2026, mes: 2 },
    { ano: 2027, mes: 0 },
  ]);
});

test('o próprio mês reaberto não entra na lista de afetados', () => {
  const r = f.competenciasDependentes(baseICMS(), 2026, 1);
  assert.equal(
    r.some((c) => c.ano === 2026 && c.mes === 1),
    false,
  );
  assert.deepEqual(puro(r), [
    { ano: 2026, mes: 2 },
    { ano: 2027, mes: 0 },
  ]);
});

test('competência anterior nunca é afetada: o saldo anda para frente', () => {
  assert.deepEqual(puro(f.competenciasDependentes(baseICMS(), 2027, 0)), []);
});

test('mês sem apuração e sem saldo não entra no aviso', () => {
  const r = f.competenciasDependentes(baseICMS(), 2026, 0);
  assert.equal(
    r.some((c) => c.ano === 2026 && c.mes === 3),
    false,
    'abril não tem apuração; listá-lo tornaria o aviso ruído',
  );
});

test('chave malformada é ignorada em vez de virar NaN no aviso', () => {
  const r = f.competenciasDependentes({ lixo: { temApurICMS: true }, '2026-02': { temApurICMS: true } }, 2026, 0);
  assert.deepEqual(puro(r), [{ ano: 2026, mes: 1 }]);
});

test('o limite corta a lista sem desordenar', () => {
  const r = f.competenciasDependentes(baseICMS(), 2026, 0, 2);
  assert.deepEqual(puro(r), [
    { ano: 2026, mes: 1 },
    { ano: 2026, mes: 2 },
  ]);
});
