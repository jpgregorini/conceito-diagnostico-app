/**
 * FASE 13 · bloco E — filiais do Lucro Real: só o ICMS é por estabelecimento.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar(['src/data/mapper.js', 'src/data/apuracao.js', 'src/data/cnpj.js', 'src/data/filiais.js']);
const plano = (x) => JSON.parse(JSON.stringify(x));
const fechado = () => ({ fechado: true, em: '2026-08-31T00:00:00Z', por: 'Teste' });
const MATRIZ = '11222333000181';
const FILIAL = '11222333000262';

test('classifica o CNPJ do PDF contra o da empresa', () => {
  assert.equal(m.classificarCnpjDoc('11.222.333/0001-81', '11.222.333/0001-81'), 'matriz');
  assert.equal(m.classificarCnpjDoc('11.222.333/0001-81', '11.222.333/0002-62'), 'filial');
  assert.equal(m.classificarCnpjDoc('11.222.333/0001-81', '99.888.777/0001-00'), 'raiz-diferente');
  assert.equal(m.classificarCnpjDoc('', '11.222.333/0002-62'), 'sem-cnpj-empresa');
  assert.equal(m.classificarCnpjDoc('11.222.333/0001-81', undefined), 'sem-cnpj-doc');
});

test('garantirFilial cadastra uma vez só e não muta a lista original', () => {
  const orig = [];
  const a = m.garantirFilial(orig, '11.222.333/0002-62');
  assert.equal(a.criada, true);
  assert.deepEqual(plano(a.filiais), [{ cnpj: FILIAL, apelido: '' }]);
  assert.equal(orig.length, 0);
  const b = m.garantirFilial(a.filiais, FILIAL);
  assert.equal(b.criada, false);
  assert.equal(b.filiais.length, 1);
});

test('ICMS da matriz não soma a filial; o faturamento segue somado pelo grupo', () => {
  const grupo = {
    [MATRIZ]: { receita: 1000, icmsDebito: 100, creditoICMSmes: 30 },
    [FILIAL]: { receita: 400, icmsDebito: 40, creditoICMSmes: 5 },
  };
  const s = m.somarIcmsDaMatriz(grupo, [FILIAL]);
  assert.deepEqual(plano(s), { creditoICMSmes: 30, creditoIcmsRemDevol: 0, icmsDebito: 100, icmsDebitoRemessas: 0 });
  assert.equal(m.somarIcmsDaMatriz({ unico: { icmsDebito: 7 } }, [FILIAL]).icmsDebito, 7, 'PDF sem CNPJ é matriz');
});

test('reimportar a filial substitui só o importado e preserva o digitado', () => {
  const l = { icmsFiliais: { [FILIAL]: { icmsDebito: 1, outrosCreditosICMS: 9, icmsSaldoInicial: 500 } } };
  const antes = l.icmsFiliais;
  m.registrarIcmsFilial(l, '11.222.333/0002-62', { icmsDebito: 40, creditoICMSmes: 5, receita: 999 });
  assert.deepEqual(plano(l.icmsFiliais[FILIAL]), {
    icmsDebito: 40,
    outrosCreditosICMS: 9,
    icmsSaldoInicial: 500,
    creditoICMSmes: 5,
    creditoIcmsRemDevol: 0,
    icmsDebitoRemessas: 0,
  });
  assert.notEqual(l.icmsFiliais, antes, 'objeto novo: o rascunho não contamina o gravado');
});

test('saldo credor inicial da filial vira saldo anterior daquele mês; o seguinte calcula sozinho', () => {
  const e = {
    lancamentos: {
      '2026-08': { icmsFiliais: { [FILIAL]: { icmsSaldoInicial: 500, creditoICMSmes: 100, icmsDebito: 200 } }, fechamento: fechado() },
      '2026-09': { icmsFiliais: { [FILIAL]: { creditoICMSmes: 50 } }, icmsDebito: 99999 },
    },
  };
  const r = m.apurarICMSFilialEmpresa(e, 2026, FILIAL);
  assert.deepEqual(plano([r[7].saldoAnt, r[7].transportar, r[7].recolher]), [500, 400, 0]);
  assert.deepEqual(plano([r[8].saldoAnt, r[8].transportar]), [400, 450], 'o débito da matriz não entra na filial');
});

test('filial a recolher: mesma regra da matriz', () => {
  const e = { lancamentos: { '2026-08': { icmsFiliais: { [FILIAL]: { creditoICMSmes: 10, icmsDebito: 70 } } } } };
  assert.equal(m.apurarICMSFilialEmpresa(e, 2026, FILIAL)[7].recolher, 60);
});

test('sem movimento: nenhum crédito, débito ou saldo no ano', () => {
  const vazia = { lancamentos: { '2026-08': { icmsFiliais: {} } } };
  assert.equal(m.filialSemMovimento(m.apurarICMSFilialEmpresa(vazia, 2026, FILIAL)), true);
  const saldoParado = { lancamentos: { '2026-03': { icmsFiliais: { [FILIAL]: { icmsSaldoInicial: 10 } } } } };
  assert.equal(m.filialSemMovimento(m.apurarICMSFilialEmpresa(saldoParado, 2026, FILIAL)), false);
});

test('filiais e icmsFiliais vão e voltam pelo mapper', () => {
  const row = m.empresaToRow({ id: 'x', razaoSocial: 'A', filiais: [{ cnpj: FILIAL, apelido: 'Loja 2' }] });
  assert.deepEqual(plano(m.rowToEmpresa(row).filiais), [{ cnpj: FILIAL, apelido: 'Loja 2' }]);
  const lr = m.lancamentoToRow(
    { icmsFiliais: { [FILIAL]: { icmsDebito: 40 } } },
    { empresaId: 'x', ano: 2026, mes: 7, regimeFiscal: 'Lucro Real' },
  );
  assert.deepEqual(plano(m.rowToLancamento({ ...lr, id: 'l', atualizado_em: 't' }).icmsFiliais), {
    [FILIAL]: { icmsDebito: 40 },
  });
});

/* ---------- FASE 14 — PIS, COFINS e IPI por estabelecimento ---------- */

test('14: valor por estabelecimento — matriz, filial e "Ver todas"', () => {
  const l = { creditoPIS: 100, icmsFiliais: { [FILIAL]: { creditoPIS: 40 } } };
  assert.equal(m.valorEstab(l, '', 'creditoPIS', [FILIAL]), 100);
  assert.equal(m.valorEstab(l, FILIAL, 'creditoPIS', [FILIAL]), 40);
  assert.equal(m.valorEstab(l, '*', 'creditoPIS', [FILIAL]), 140);
  assert.equal(m.valorEstab(l, '*', 'creditoPIS', []), 100, 'sem filial cadastrada, todas = matriz');
});

test('14: IPI da filial tem cadeia própria, com saldo credor inicial', () => {
  const e = {
    lancamentos: {
      '2026-08': { creditoIPI: 999, icmsFiliais: { [FILIAL]: { ipiSaldoInicial: 300, creditoIPI: 100, debitoIPI: 150 } }, fechamento: fechado() },
      '2026-09': { icmsFiliais: { [FILIAL]: { debitoIPI: 400 } } },
    },
  };
  const r = m.apurarIPIFilialEmpresa(e, 2026, FILIAL);
  assert.deepEqual(plano([r[7].saldoAnt, r[7].transportar, r[7].recolher]), [300, 250, 0]);
  assert.deepEqual(plano([r[8].saldoAnt, r[8].recolher]), [250, 150], 'o crédito da matriz não entra na filial');
});

test('14: "Ver todas" soma as apurações mês a mês', () => {
  const a = [{ saldoAnt: 1, credito: 2, debito: 3, recolher: 4, transportar: 5, temApur: true }];
  const b = [{ saldoAnt: 10, credito: 20, debito: 30, recolher: 40, transportar: 50, temApur: false }];
  const s = m.somarApuracoes([a, b]);
  assert.deepEqual(plano(s[0]), { mes: 0, temApur: true, saldoAnt: 11, credito: 22, debito: 33, recolher: 44, transportar: 55 });
  assert.equal(s[1].temApur, false);
});

test('14: filial à mão — CNPJ válido, mesma raiz, nem a matriz nem repetida', () => {
  assert.equal(m.validarFilialManual(MATRIZ, [], FILIAL), '');
  assert.match(m.validarFilialManual(MATRIZ, [], '11222333000299'), /inválido/);
  assert.match(m.validarFilialManual(MATRIZ, [], '11444777000161'), /mesma raiz/);
  assert.match(m.validarFilialManual(MATRIZ, [], MATRIZ), /própria empresa/);
  assert.match(m.validarFilialManual(MATRIZ, [{ cnpj: FILIAL }], FILIAL), /já está/);
  assert.match(m.validarFilialManual('', [], FILIAL), /CNPJ da empresa/);
});

test('14: filial à mão separa a parte dela nos meses abertos já importados; fechado não muda', () => {
  const grupo = () => ({
    acumulador: { [MATRIZ]: { icmsDebito: 100, receita: 1000 }, [FILIAL]: { icmsDebito: 40, receita: 400 } },
    efdpiscofins: { [MATRIZ]: { creditoPIS: 10 }, [FILIAL]: { creditoPIS: 4 } },
  });
  const lancs = {
    '2026-07': { grupo: grupo(), icmsDebito: 140, creditoPIS: 14, receita: 1400 },
    '2026-06': { grupo: grupo(), icmsDebito: 140, creditoPIS: 14, fechamento: fechado() },
    '2026-05': { icmsDebito: 5 },
  };
  assert.deepEqual(plano(m.separarFilialNosMesesAbertos(lancs, FILIAL, [FILIAL])), ['2026-07']);
  const l = lancs['2026-07'];
  assert.deepEqual(plano([l.icmsDebito, l.creditoPIS, l.receita]), [100, 10, 1400], 'faturamento segue somado');
  assert.deepEqual(plano([l.icmsFiliais[FILIAL].icmsDebito, l.icmsFiliais[FILIAL].creditoPIS]), [40, 4]);
  assert.equal(lancs['2026-06'].icmsDebito, 140, 'mês fechado não muda');
});

test('14: filial só sai do Cadastro sem nenhum valor, digitado ou importado', () => {
  assert.equal(m.filialTemValor({ '2026-07': { icmsFiliais: { [FILIAL]: { creditoPIS: 0 } } } }, FILIAL), false);
  assert.equal(m.filialTemValor({ '2026-07': { icmsFiliais: { [FILIAL]: { debitoIPI: 1 } } } }, FILIAL), true);
  assert.equal(m.filialTemValor({ '2026-07': { grupo: { acumulador: { [FILIAL]: {} } } } }, FILIAL), true);
});
