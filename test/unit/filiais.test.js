/**
 * FASE 13 · bloco E — filiais do Lucro Real: só o ICMS é por estabelecimento.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar(['src/data/mapper.js', 'src/data/apuracao.js', 'src/data/filiais.js']);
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
