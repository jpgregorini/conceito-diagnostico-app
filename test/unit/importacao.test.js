/**
 * FASE 07 · 7.1 a 7.5 — o lado do cliente da migração.
 *
 * Esta fase move o histórico do escritório de uma vez só. O que ela tem de
 * diferente das outras: um erro aqui não aparece na tela — aparece meses
 * depois, num relatório anual que não fecha, quando o backup de origem já
 * foi guardado e ninguém lembra o que foi importado.
 *
 * Por isso os números do relatório de ORIGEM são testados com valores que
 * quebram em ponto flutuante, e a paridade é testada com uma divergência de
 * UM CENTAVO — que é exatamente o tamanho de erro que passa despercebido.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { carregar } from '../helpers/carregar.mjs';

const f = carregar(['src/security/backup.js', 'src/data/mapper.js', 'src/data/importacao.js']);

/* Realm do node:vm: o protótipo dos objetos que voltam é outro. */
const puro = (v) => JSON.parse(JSON.stringify(v));

const baseExemplo = () => ({
  empresas: [
    {
      id: 'e1',
      razaoSocial: 'PADARIA',
      cnpj: '11111111000191',
      regimeFiscal: 'Simples Nacional',
      lancamentos: {
        '2026-01': { receitas: 100000.5, compras: 10 },
        '2026-02': { receitas: 50000.25 },
      },
    },
    {
      id: 'e2',
      razaoSocial: 'INDUSTRIA',
      cnpj: '22222222000191',
      regimeFiscal: 'Lucro Real',
      lancamentos: {
        '2026-01': {
          receita: 200000.1,
          cargaTributaria: 0.12,
          fechamento: { fechado: true, em: '2026-02-10T13:00:00Z', por: 'Maria' },
        },
        '2025-12': { receita: 10000 },
      },
    },
  ],
});

/* ---------------- 7.1 · normalização ---------------- */

test('normalizar aplica os mesmos defaults do migrarDB do app', () => {
  const d = f.normalizarBackup({ empresas: [{ id: 'e1', razaoSocial: 'X' }] });
  const e = d.empresas[0];
  assert.equal(e.codigo, '');
  assert.equal(e.responsavel, '');
  assert.equal(e.ativo, true);
  assert.deepEqual(puro(e.lancamentos), {});
});

test('creditoICMS antigo vira creditoICMSmes descontando remessas e devoluções', () => {
  const d = f.normalizarBackup({
    empresas: [
      {
        id: 'e1',
        regimeFiscal: 'Lucro Real',
        lancamentos: { '2026-01': { creditoICMS: 1000, creditoIcmsRemDevol: 300 } },
      },
    ],
  });
  const l = d.empresas[0].lancamentos['2026-01'];
  assert.equal(l.creditoICMSmes, 700);
  assert.equal(l.creditoICMS, undefined, 'o campo antigo tem de sair, senão a base fica com duas verdades');
});

test('a conversão de ICMS nunca produz crédito negativo', () => {
  const d = f.normalizarBackup({
    empresas: [
      { id: 'e1', lancamentos: { '2026-01': { creditoICMS: 100, creditoIcmsRemDevol: 500 } } },
    ],
  });
  assert.equal(d.empresas[0].lancamentos['2026-01'].creditoICMSmes, 0);
});

test('normalizar NÃO altera o arquivo do contador', () => {
  const original = { empresas: [{ id: 'e1' }] };
  f.normalizarBackup(original);
  assert.equal(original.empresas[0].ativo, undefined, 'o arquivo de origem é prova; não se mexe nele');
});

test('normalizar não semeia alíquota nenhuma (5.7/A1)', () => {
  const d = f.normalizarBackup({ empresas: [] });
  assert.deepEqual(puro(d.config.impostos), [], 'plantar alíquota na migração é inventar número fiscal');
});

/* ---------------- 7.1 · validação ---------------- */

test('ano implausível NÃO reprova o arquivo — vira aviso nominal e fica de fora', () => {
  /* Reprovar aqui devolveria cinco anos de base para quem não pode
     consertá-la no meio da janela de corte. É o risco declarado da fase. */
  const base = f.normalizarBackup({
    empresas: [
      { id: 'e1', razaoSocial: 'X', lancamentos: { '1899-01': { receitas: 1 }, '2026-01': { receitas: 2 } } },
    ],
  });
  assert.equal(f.validarParaImportar(base).ok, true);
  assert.equal(base.empresas[0].lancamentos['1899-01'], undefined, 'não pode virar linha: mês/ano quebram a coluna');
  const aviso = f.avisosDaImportacao(base).find((a) => a.tipo === 'competencia_invalida');
  assert.match(aviso.detalhe, /1899-01/);
  assert.match(aviso.detalhe, /ano fora da faixa/);
  assert.equal(f.relatorioOrigem(base).competenciasIgnoradas, 1);
});

test('o que sobra do lançamento ilegível não é perdido em silêncio: fica nomeado', () => {
  const base = f.normalizarBackup({
    empresas: [{ id: 'e1', razaoSocial: 'PADARIA', lancamentos: { '2026-13': { receitas: 1234 } } }],
  });
  assert.deepEqual(puro(base._ilegiveis), [
    { empresa: 'PADARIA', chave: '2026-13', motivo: 'a competência não é AAAA-MM com mês de 01 a 12' },
  ]);
});

test('a validação da fase 02 continua valendo — id com caractere perigoso reprova', () => {
  const r = f.validarParaImportar({ empresas: [{ id: 'e1"><script>', razaoSocial: 'X' }] });
  assert.equal(r.ok, false);
  assert.match(r.campo, /id/);
});

test('backup legítimo passa', () => {
  assert.equal(f.validarParaImportar(f.normalizarBackup(baseExemplo())).ok, true);
});

test('o que ainda REPROVA é o que não dá para reportar e seguir', () => {
  //  Campo numérico com texto no lugar: o DRE somaria uma string.
  const r = f.validarParaImportar(
    f.normalizarBackup({
      empresas: [{ id: 'e1', razaoSocial: 'X', lancamentos: { '2026-01': { receitas: '1.234,56' } } }],
    }),
    { camposNumericos: ['receitas'] },
  );
  assert.equal(r.ok, false);
  assert.match(r.campo, /receitas/);
});

/* ---------------- 7.3 · avisos ---------------- */

test('CNPJ repetido vira aviso nomeando as duas empresas — não recusa', () => {
  const d = baseExemplo();
  d.empresas[1].cnpj = '11.111.111/0001-91'; //  mesma raiz, com máscara
  const avisos = f.avisosDaImportacao(d);
  const cnpj = avisos.filter((a) => a.tipo === 'cnpj_duplicado');
  assert.equal(cnpj.length, 1);
  assert.match(cnpj[0].empresa, /PADARIA/);
  assert.match(cnpj[0].empresa, /INDUSTRIA/);
});

test('empresa sem razão social é avisada, não reprovada', () => {
  const avisos = f.avisosDaImportacao({ empresas: [{ id: 'e1', razaoSocial: '   ', codigo: '007' }] });
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].tipo, 'empresa_sem_razao_social');
  assert.equal(avisos[0].empresa, '007', 'sem nome, o aviso precisa identificar a empresa de outro jeito');
});

test('competência ilegível é avisada e some do payload — não vira linha torta', () => {
  const d = f.normalizarBackup({
    empresas: [{ id: 'e1', razaoSocial: 'X', lancamentos: { '2026-13': { receitas: 5 } } }],
  });
  assert.equal(f.avisosDaImportacao(d)[0].tipo, 'competencia_invalida');
  assert.equal(f.montarPayloadImportacao(d).empresas[0].lancamentos.length, 0);
  assert.equal(f.relatorioOrigem(d).competenciasIgnoradas, 1);
});

/* ---------------- 7.3 · relatório de origem ---------------- */

test('o relatório conta o que o contador confere', () => {
  const r = f.relatorioOrigem(baseExemplo());
  assert.equal(r.empresas, 2);
  assert.equal(r.lancamentos, 4);
  assert.equal(r.competenciasFechadas, 1);
  assert.deepEqual(puro(r.lancamentosPorAno), { 2025: 1, 2026: 3 });
  assert.deepEqual(puro(r.empresasPorRegime), { 'Simples Nacional': 1, 'Lucro Real': 1 });
});

test('a receita é somada em CENTAVOS INTEIROS — o float não decide o número do contador', () => {
  const r = f.relatorioOrigem(baseExemplo());
  //  100000.50 + 50000.25 + 200000.10, que em float dá 350000.84999999997
  assert.equal(r.receitaPorAnoCentavos[2026], 35000085);
  assert.equal(r.receitaPorAnoCentavos[2025], 1000000);
  assert.notEqual(
    Math.round((100000.5 + 50000.25 + 200000.1) * 100),
    35000086,
    'sanidade: o teste tem de falhar por erro real, não por eu ter errado o número',
  );
});

test('qual campo é receita depende do REGIME, nunca do conteúdo', () => {
  //  Lançamento de Demais Regimes com `receitas` sobrando de uma troca de
  //  regime. Somar os dois inflaria o faturamento do ano.
  const d = {
    empresas: [
      {
        id: 'e1',
        razaoSocial: 'X',
        regimeFiscal: 'Lucro Presumido',
        lancamentos: { '2026-01': { receita: 100, receitas: 999999 } },
      },
    ],
  };
  assert.equal(f.relatorioOrigem(d).receitaPorAnoCentavos[2026], 10000);
});

/* ---------------- 7.2 · payload ---------------- */

test('o id antigo sai da chave e vira id_legado no cadastro', () => {
  const p = f.montarPayloadImportacao(baseExemplo());
  assert.equal(p.empresas[0].empresa.id, undefined, 'o id novo é derivado pelo servidor');
  assert.equal(p.empresas[0].id_legado, 'e1');
  assert.equal(p.empresas[0].empresa.cadastro.id_legado, 'e1', 'critério 4: rastreabilidade');
});

test('a competência vira ano + mês 0-BASED, como a coluna', () => {
  const p = f.montarPayloadImportacao(baseExemplo());
  const jan = p.empresas[0].lancamentos.find((l) => l.mes === 0);
  assert.equal(jan.ano, 2026);
  assert.equal(jan.dados.receitas, 100000.5);
  const dez = p.empresas[1].lancamentos.find((l) => l.ano === 2025);
  assert.equal(dez.mes, 11, 'dezembro é 11; errar aqui desloca o ano inteiro');
});

test('o formato é carimbado a partir do regime da EMPRESA', () => {
  const p = f.montarPayloadImportacao(baseExemplo());
  assert.equal(p.empresas[0].lancamentos[0].dados.regime, 'simples');
  assert.equal(p.empresas[1].lancamentos[0].dados.regime, 'demais');
});

test('o fechamento VIAJA no payload — mês fechado não pode chegar aberto', () => {
  const p = f.montarPayloadImportacao(baseExemplo());
  const fechado = p.empresas[1].lancamentos.find((l) => l.fechado);
  assert.ok(fechado, 'sem isto, qualquer pessoa altera um mês já entregue');
  assert.equal(fechado.fechado_em, '2026-02-10T13:00:00Z');
  assert.equal(fechado.fechado_por, 'Maria');
  const aberto = p.empresas[0].lancamentos[0];
  assert.equal(aberto.fechado, false);
  assert.equal(aberto.fechado_em, null);
});

test('derivado de ICMS não entra no payload (5.8)', () => {
  const d = {
    empresas: [
      {
        id: 'e1',
        razaoSocial: 'X',
        regimeFiscal: 'Lucro Real',
        lancamentos: { '2026-01': { receita: 10, icmsSaldoAnt: 5, temApurICMS: true } },
      },
    ],
  };
  const dados = f.montarPayloadImportacao(d).empresas[0].lancamentos[0].dados;
  assert.equal(dados.icmsSaldoAnt, undefined);
  assert.equal(dados.temApurICMS, undefined);
  assert.equal(dados.receita, 10);
});

test('a conversão de campo é a do MAPPER, não uma segunda cópia dela', () => {
  //  Uma empresa importada tem de ler de volta igual a uma cadastrada pela
  //  tela. O jeito de garantir isso é o payload sair da mesma função.
  const e = baseExemplo().empresas[0];
  const doMapper = f.empresaToRow(e);
  const doPayload = f.montarPayloadImportacao({ empresas: [e] }).empresas[0].empresa;
  delete doMapper.id;
  assert.equal(doPayload.razao_social, doMapper.razao_social);
  assert.equal(doPayload.regime_fiscal, doMapper.regime_fiscal);
  assert.equal(doPayload.meta_compras_pct, doMapper.meta_compras_pct);
  assert.equal(doPayload.cadastro.lancamentos, undefined, 'lançamento é outra tabela, nunca jsonb de cadastro');
});

/* ---------------- 7.5 · paridade ---------------- */

test('paridade sem divergência devolve lista vazia', () => {
  const o = f.relatorioOrigem(baseExemplo());
  const destino = {
    empresas: 2,
    lancamentos: 4,
    competenciasFechadas: 1,
    lancamentosPorAno: { 2025: 1, 2026: 3 },
    receitaPorAnoCentavos: { 2025: 1000000, 2026: 35000085 },
  };
  assert.deepEqual(puro(f.compararParidade(o, destino)), []);
});

test('UM CENTAVO de diferença reprova, nomeando os dois lados', () => {
  const o = f.relatorioOrigem(baseExemplo());
  const destino = {
    empresas: 2,
    lancamentos: 4,
    competenciasFechadas: 1,
    lancamentosPorAno: { 2025: 1, 2026: 3 },
    receitaPorAnoCentavos: { 2025: 1000000, 2026: 35000084 },
  };
  const div = f.compararParidade(o, destino);
  assert.equal(div.length, 1);
  assert.equal(div[0].campo, 'receitaPorAnoCentavos');
  assert.equal(div[0].chave, '2026');
  assert.equal(div[0].origem, 35000085);
  assert.equal(div[0].destino, 35000084);
});

test('ano que existe só de um lado é divergência, não é ignorado', () => {
  const div = f.compararParidade(
    { empresas: 1, lancamentos: 1, competenciasFechadas: 0, lancamentosPorAno: { 2024: 1 } },
    { empresas: 1, lancamentos: 1, competenciasFechadas: 0, lancamentosPorAno: {} },
  );
  assert.equal(div.length, 1);
  assert.equal(div[0].chave, '2024');
  assert.equal(div[0].destino, 0);
});

/* ---------------- os arquivos de verdade ---------------- */

test('o backup gerado pelos construtores do próprio app passa na migração', () => {
  //  `backup-real.json` foi exportado do localStorage com as funções do app
  //  (fase 02). Se o validador da migração reprovasse ELE, reprovaria o do
  //  contador — que é o risco declarado no plano da fase.
  const bruto = JSON.parse(readFileSync(new URL('../fixtures/backup-real.json', import.meta.url), 'utf8'));
  const base = f.normalizarBackup(bruto);
  assert.equal(f.validarParaImportar(base, { camposNumericos: ['receitas', 'receita'] }).ok, true);
  const p = f.montarPayloadImportacao(base);
  assert.equal(p.empresas.length, base.empresas.length);
  for (const e of p.empresas) assert.ok(e.id_legado, 'toda empresa sai com id_legado');
});

test('o exemplo de migração exercita o que costuma quebrar', () => {
  const bruto = JSON.parse(
    readFileSync(new URL('../fixtures/backup-migracao-exemplo.json', import.meta.url), 'utf8'),
  );
  const base = f.normalizarBackup(bruto);
  //  ICMS legado convertido, derivado descartado, competência ilegível fora,
  //  fechamento preservado, e os dois avisos que o contador tem de ler.
  assert.equal(base.empresas[1].lancamentos['2025-12'].creditoICMSmes, 26000);
  const r = f.relatorioOrigem(base);
  assert.equal(r.empresas, 3);
  assert.equal(r.competenciasFechadas, 2);
  assert.equal(r.competenciasIgnoradas, 1, 'a competência 2026-13 não vira linha');
  const tipos = puro(f.avisosDaImportacao(base)).map((a) => a.tipo).sort();
  assert.deepEqual(tipos, ['cnpj_duplicado', 'competencia_invalida', 'empresa_sem_razao_social']);
  const p = f.montarPayloadImportacao(base);
  const jan = p.empresas[1].lancamentos.find((l) => l.ano === 2026 && l.mes === 0);
  assert.equal(jan.fechado, true);
  assert.equal(jan.dados.icmsSaldoAnt, undefined, 'derivado de ICMS não é persistido (5.8)');
});
