/**
 * FASE 05 · 5.2 — o mapper é testado ANTES de existir repo.
 *
 * A tabela de riscos da fase manda testar a conversão de mês nas bordas
 * antes de qualquer outra coisa: errar 0-based/1-based desloca o ano
 * inteiro e o erro só aparece quando dezembro vira janeiro do ano seguinte.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar(['src/data/mapper.js']);

/* `carregar` roda o arquivo num realm de `vm`, então os objetos que ele
   devolve têm OUTRO Object.prototype e `deepEqual` estrito reprova por
   identidade de protótipo, não por conteúdo. `puro` reparenta o valor no
   realm do teste. É artefato do harness, não do código sob teste. */
const puro = (v) => JSON.parse(JSON.stringify(v));

/* ---------------- conversão de mês ---------------- */

test('chave do app é 1-based, coluna é 0-based — janeiro', () => {
  assert.equal(m.compChave(2026, 0), '2026-01');
  assert.deepEqual(puro(m.compDeChave('2026-01')), { ano: 2026, mes: 0 });
});

test('conversão de mês — dezembro', () => {
  assert.equal(m.compChave(2026, 11), '2026-12');
  assert.deepEqual(puro(m.compDeChave('2026-12')), { ano: 2026, mes: 11 });
});

test('ida e volta dos 12 meses de dois anos seguidos', () => {
  for (const ano of [2025, 2026]) {
    for (let mes = 0; mes < 12; mes++) {
      assert.deepEqual(puro(m.compDeChave(m.compChave(ano, mes))), { ano, mes });
    }
  }
});

test('chave malformada devolve null em vez de NaN', () => {
  for (const ruim of ['2026-13', '2026-00', '2026-1', '', null, undefined, '20261', 'abc-de']) {
    assert.equal(m.compDeChave(ruim), null, 'aceitou ' + JSON.stringify(ruim));
  }
});

/* ---------------- identificadores (5.4) ---------------- */

test('id legado do C3 é rejeitado antes de chegar ao banco', () => {
  assert.equal(m.ehUUID('eab12cd3xyz'), false);
  assert.equal(m.ehUUID(''), false);
  assert.equal(m.ehUUID(null), false);
  assert.equal(m.ehUUID('123e4567-e89b-12d3-a456-426614174000'), true);
});

/* ---------------- empresa ---------------- */

const empresaExemplo = () => ({
  id: '123e4567-e89b-42d3-a456-426614174000',
  codigo: '585',
  razaoSocial: 'ACME LTDA',
  cnpj: '00.000.000/0001-00',
  regimeFiscal: 'Lucro Presumido',
  responsavel: 'Maria',
  ativo: true,
  metaComprasPct: 0.5,
  ie: '123',
  socios: [{ nome: 'João', cpf: '000' }],
  icmsImplantValor: 1000,
  icmsImplantComp: '2026-03',
  lancamentos: { '2026-01': { receita: 10 } },
});

test('lancamentos NUNCA entram no jsonb de cadastro', () => {
  const row = m.empresaToRow(empresaExemplo());
  assert.equal(row.cadastro.lancamentos, undefined);
  assert.equal(JSON.stringify(row.cadastro).includes('receita'), false);
});

test('campos de coluna não são duplicados no jsonb', () => {
  const row = m.empresaToRow(empresaExemplo());
  for (const k of ['razaoSocial', 'cnpj', 'codigo', 'regimeFiscal', 'responsavel', 'ativo']) {
    assert.equal(row.cadastro[k], undefined, k + ' vazou para o cadastro');
  }
  assert.equal(row.razao_social, 'ACME LTDA');
  assert.equal(row.responsavel_nome, 'Maria');
  assert.equal(row.meta_compras_pct, 0.5);
});

test('campo desconhecido é preservado no cadastro em vez de sumir', () => {
  const e = empresaExemplo();
  e.campoNovoQueNinguemPreviu = 'x';
  const row = m.empresaToRow(e);
  assert.equal(row.cadastro.campoNovoQueNinguemPreviu, 'x');
});

test('ida e volta da empresa preserva o cadastro', () => {
  const e = empresaExemplo();
  const volta = m.rowToEmpresa({ ...m.empresaToRow(e), atualizado_em: '2026-09-04T10:00:00Z' });
  for (const k of ['codigo', 'razaoSocial', 'cnpj', 'regimeFiscal', 'responsavel', 'ie']) {
    assert.deepEqual(puro(volta[k]), e[k], k);
  }
  assert.deepEqual(puro(volta.socios), e.socios);
  assert.equal(volta.icmsImplantComp, '2026-03');
  assert.deepEqual(puro(volta.lancamentos), {}, 'lançamento vem da outra tabela');
  assert.equal(volta._versao, '2026-09-04T10:00:00Z');
});

test('coluna vence jsonb com o mesmo nome', () => {
  const volta = m.rowToEmpresa({
    id: 'x',
    razao_social: 'NOME DA COLUNA',
    cadastro: { razaoSocial: 'NOME VELHO DO JSONB', lancamentos: { '2020-01': {} } },
  });
  assert.equal(volta.razaoSocial, 'NOME DA COLUNA');
  assert.deepEqual(puro(volta.lancamentos), {}, 'jsonb envenenado não reintroduz lançamentos');
});

test('meta e ativo saem tipados mesmo com entrada suja', () => {
  const row = m.empresaToRow({ id: 'x', razaoSocial: 'A', metaComprasPct: '', ativo: undefined });
  assert.equal(row.meta_compras_pct, 0.5);
  assert.equal(row.ativo, true);
  assert.equal(row.regime_fiscal, 'Simples Nacional');
});

/* ---------------- lançamento: os dois formatos ---------------- */

test('o formato vem do regime da empresa, não do conteúdo', () => {
  assert.equal(m.formatoDoRegime('Simples Nacional'), 'simples');
  assert.equal(m.formatoDoRegime('MEI'), 'simples');
  assert.equal(m.formatoDoRegime('Lucro Real'), 'demais');
  assert.equal(m.formatoDoRegime('Lucro Presumido'), 'demais');
  assert.equal(m.formatoDoRegime(undefined), 'simples', 'sem regime, o padrão do app');
});

test('lançamento do Simples carimba o discriminador que faltava', () => {
  const row = m.lancamentoToRow(
    { receitas: 1000, outrasDespesas: 10, inssProLabore: 5 },
    { empresaId: 'emp', ano: 2026, mes: 0, regimeFiscal: 'Simples Nacional' },
  );
  assert.equal(row.mes, 0);
  assert.equal(row.ano, 2026);
  assert.equal(row.dados.regime, 'simples');
  assert.equal(row.dados.receitas, 1000);
});

test('lançamento de Demais Regimes usa o outro conjunto de campos', () => {
  const row = m.lancamentoToRow(
    { receita: 1000, outrasDespesas2: 10, inssPatronal: 5 },
    { empresaId: 'emp', ano: 2026, mes: 11, regimeFiscal: 'Lucro Real' },
  );
  assert.equal(row.mes, 11);
  assert.equal(row.dados.regime, 'demais');
  assert.equal(row.dados.receita, 1000);
});

test('campos derivados de ICMS não são persistidos (5.8)', () => {
  const row = m.lancamentoToRow(
    { receita: 100, icmsSaldoAnt: 50, icmsTransportar: 70, temApurICMS: true },
    { empresaId: 'emp', ano: 2026, mes: 5, regimeFiscal: 'Lucro Real' },
  );
  assert.equal(row.dados.icmsSaldoAnt, undefined);
  assert.equal(row.dados.icmsTransportar, undefined);
  assert.equal(row.dados.temApurICMS, undefined);
});

test('id e versão NÃO entram no jsonb — senão cada save carrega a versão anterior', () => {
  const row = m.lancamentoToRow(
    { receita: 100, _id: 'abc', _versao: '2026-09-04T10:00:00Z' },
    { empresaId: 'emp', ano: 2026, mes: 2, regimeFiscal: 'Lucro Real' },
  );
  assert.equal(row.dados._id, undefined);
  assert.equal(row.dados._versao, undefined);
});

test('metadado que já foi gravado num jsonb antigo não volta como dado', () => {
  const volta = m.rowToLancamento({
    id: 'novo',
    atualizado_em: 'v2',
    dados: { receita: 1, _id: 'velho', _versao: 'v1' },
    fechado: false,
  });
  assert.equal(volta._id, 'novo', 'a coluna manda');
  assert.equal(volta._versao, 'v2');
});

test('ida e volta duas vezes não engorda o jsonb', () => {
  const ctx = { empresaId: 'emp', ano: 2026, mes: 0, regimeFiscal: 'Lucro Real' };
  const um = m.rowToLancamento({
    ...m.lancamentoToRow({ receita: 10 }, ctx),
    id: 'l1',
    atualizado_em: 'v1',
  });
  const dois = m.lancamentoToRow(um, ctx);
  assert.deepEqual(puro(dois.dados), { receita: 10, regime: 'demais' });
});

test('número que chegou como string vira número na gravação', () => {
  const row = m.lancamentoToRow(
    { receitas: '1500.5', compras: 0 },
    { empresaId: 'emp', ano: 2026, mes: 0, regimeFiscal: 'Simples Nacional' },
  );
  assert.equal(row.dados.receitas, 1500.5);
  assert.equal(row.dados.compras, 0);
});

test('campo de texto do formulário não é convertido para número', () => {
  const row = m.lancamentoToRow(
    { obs: '2000', estadoCompra: 'SP', aliquotaSimplesInf: '6,00' },
    { empresaId: 'emp', ano: 2026, mes: 0, regimeFiscal: 'Simples Nacional' },
  );
  assert.equal(row.dados.obs, '2000');
  assert.equal(row.dados.aliquotaSimplesInf, '6,00');
});

/* ---------------- fechamento e trilha ---------------- */

/* FASE 06 — o estado de fechamento SAIU da linha de gravação. A trigger
   `lanc_protege_fechado` recusa qualquer UPDATE que mexa em `fechado`,
   `fechado_em` ou `fechado_por`; mandá-los faria toda gravação de mês
   fechado ser recusada pelo banco. */
test('a gravação NÃO carrega o estado de fechamento — ele só muda por RPC', () => {
  const row = m.lancamentoToRow(
    { receita: 1, fechamento: { fechado: true, em: '2026-02-01T12:00:00Z', por: 'Maria' } },
    { empresaId: 'emp', ano: 2026, mes: 0, regimeFiscal: 'Lucro Real' },
  );
  assert.equal(row.fechado, undefined);
  assert.equal(row.fechado_em, undefined);
  assert.equal(row.fechado_por, undefined);
  assert.equal(row.tributos_snapshot, undefined, 'o snapshot é do servidor, não do cliente');
  assert.equal(row.dados.fechamento, undefined, 'fechamento não se duplica no jsonb');
});

test('a leitura remonta o fechamento a partir das COLUNAS', () => {
  const volta = m.rowToLancamento({
    id: 'lid',
    atualizado_em: 'v1',
    dados: { receita: 1 },
    fechado: true,
    fechado_em: '2026-02-01T12:00:00Z',
    fechado_por: 'Maria',
  });
  assert.equal(volta.fechamento.fechado, true);
  assert.equal(volta.fechamento.por, 'Maria');
  assert.equal(volta._versao, 'v1');
});

/* A trilha antiga vivia dentro do jsonb do próprio dado auditado. A fase 06
   moveu a trilha VIVA para `fechamento_log`, mas o que já estava gravado não
   pode evaporar numa mudança de formato. */
test('trilha de base antiga é preservada na ida e volta, e nunca criada vazia', () => {
  const log = [{ acao: 'fechado', em: '2026-02-01T12:00:00Z', por: 'Maria' }];
  const volta = m.rowToLancamento({
    id: 'lid',
    atualizado_em: 'v1',
    dados: { receita: 1, fechamentoLog: log },
    fechado: true,
  });
  assert.deepEqual(puro(volta.fechamento.logLegado), log);
  assert.equal(volta.fechamento.log, undefined, 'a trilha viva não vem mais do jsonb');

  const row = m.lancamentoToRow(volta, {
    empresaId: 'emp',
    ano: 2026,
    mes: 0,
    regimeFiscal: 'Lucro Real',
  });
  assert.deepEqual(puro(row.dados.fechamentoLog), log, 'o histórico antigo não foi destruído');

  const semTrilha = m.lancamentoToRow(
    { receita: 1, fechamento: { fechado: true } },
    { empresaId: 'emp', ano: 2026, mes: 0, regimeFiscal: 'Lucro Real' },
  );
  assert.equal(semTrilha.dados.fechamentoLog, undefined, 'não se inventa trilha vazia');
});

test('lançamento aberto não ganha objeto de fechamento do nada', () => {
  const row = m.lancamentoToRow(
    { receitas: 10 },
    { empresaId: 'emp', ano: 2026, mes: 3, regimeFiscal: 'Simples Nacional' },
  );
  const volta = m.rowToLancamento({ ...row, id: 'l', atualizado_em: 'v' });
  assert.equal(volta.fechamento, undefined);
});

test('entrada pronta para montar empresa.lancamentos usa a chave do app', () => {
  const { chave, lancamento } = m.rowToLancamentoEntrada({
    id: 'l',
    ano: 2026,
    mes: 11,
    dados: { receita: 5, regime: 'demais' },
    fechado: false,
  });
  assert.equal(chave, '2026-12');
  assert.equal(lancamento.receita, 5);
  assert.equal(lancamento.regime, undefined, 'discriminador é metadado, não campo de tela');
});
