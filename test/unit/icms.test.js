/**
 * FASE 05 · 5.8 (R2) — a apuração de ICMS vira função pura SEM mudar número.
 *
 * A tabela de riscos da fase exige um teste de regressão comparando a saída
 * antiga com a nova sobre o mesmo conjunto de lançamentos, ANTES da troca.
 * Por isso a implementação ORIGINAL está copiada aqui, verbatim, a partir de
 * src/app.js no commit c551c84 (`recalcSaldoICMS`). Ela não é código de
 * produção: é o oráculo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const m = carregar(['src/data/mapper.js', 'src/data/apuracao.js', 'src/data/icms.js']);

/* ---------- oráculo: a versão que estava em produção ---------- */

const keyMes = (a, mm) => a + '-' + String(mm + 1).padStart(2, '0');
const drGetLanc = (e, a, mm) => {
  if (!e.lancamentos) e.lancamentos = {};
  const k = keyMes(a, mm);
  if (!e.lancamentos[k]) e.lancamentos[k] = {};
  return e.lancamentos[k];
};

/* FASE 13 · bloco B — o oráculo continua verbatim, com UMA chave a mais:
   `regra13`. Ligada, ela aplica a regra nova do escritório (resultado
   negativo vira ICMS a recolher e não é arrastado). É a única linha que muda,
   e a regressão roda com a chave nas duas posições: sem saldo negativo o
   número é o de sempre; com saldo negativo é o de sempre + a regra nova. */
function recalcSaldoICMS_legado(e, ano, regra13) {
  if (!e || !e.lancamentos) return;
  for (let mm = 0; mm < 12; mm++) {
    const l = drGetLanc(e, ano, mm);
    let ant = 0,
      isImp = false;
    if (e.icmsImplantComp && e.icmsImplantComp === keyMes(ano, mm)) {
      ant = Number(e.icmsImplantValor) || 0;
      isImp = true;
    } else if ((Number(l.icmsSaldoInicial) || 0) > 0) {
      ant = Number(l.icmsSaldoInicial) || 0;
      isImp = true;
    } else {
      const prevL =
        mm > 0 ? e.lancamentos[keyMes(ano, mm - 1)] : e.lancamentos[keyMes(ano - 1, 11)];
      const prevFechado = prevL && prevL.fechamento && prevL.fechamento.fechado;
      ant = prevFechado ? Number(prevL.icmsTransportar) || 0 : 0;
    }
    const cm =
      (Number(l.creditoICMSmes) || 0) +
      (Number(l.creditoIcmsRemDevol) || 0) +
      (Number(l.outrosCreditosICMS) || 0);
    const db =
      (Number(l.icmsDebito) || 0) +
      (Number(l.icmsDebitoRemessas) || 0) +
      (Number(l.outrosDebitosICMS) || 0);
    l.icmsSaldoAnt = ant;
    l.icmsTransportar = regra13 ? Math.max(0, ant + cm - db) : ant + cm - db;
    l.temApurICMS = isImp || cm > 0 || db > 0;
  }
}

/* ---------- gerador de bases ---------- */

const fechado = () => ({ fechado: true, em: '2026-01-31T00:00:00Z', por: 'Teste' });

/* PRNG determinístico: base aleatória que é a MESMA em toda execução. Um
   teste de regressão que muda de entrada a cada rodada não é regressão. */
function rnd(semente) {
  let s = semente >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function baseGerada(semente, anos, semNegativo) {
  const r = rnd(semente);
  const e = { lancamentos: {} };
  for (const ano of anos) {
    for (let mes = 0; mes < 12; mes++) {
      if (r() < 0.15) continue; //  meses sem lançamento existem na base real
      const l = {};
      if (r() < 0.8) l.creditoICMSmes = Math.round(r() * 100000) / 100;
      if (r() < 0.4) l.creditoIcmsRemDevol = Math.round(r() * 10000) / 100;
      if (r() < 0.2) l.outrosCreditosICMS = Math.round(r() * 5000) / 100;
      if (r() < 0.8) l.icmsDebito = Math.round(r() * 120000) / 100;
      if (r() < 0.3) l.icmsDebitoRemessas = Math.round(r() * 8000) / 100;
      if (r() < 0.15) l.outrosDebitosICMS = Math.round(r() * 4000) / 100;
      /* Base "como a de produção em 10/09/2026": nenhum mês com débito maior
         que crédito, logo nenhum saldo negativo em lugar nenhum da cadeia. */
      if (semNegativo) {
        const cred = (l.creditoICMSmes || 0) + (l.creditoIcmsRemDevol || 0) + (l.outrosCreditosICMS || 0);
        const deb = (l.icmsDebito || 0) + (l.icmsDebitoRemessas || 0) + (l.outrosDebitosICMS || 0);
        if (deb > cred) {
          delete l.icmsDebito;
          delete l.icmsDebitoRemessas;
          delete l.outrosDebitosICMS;
        }
      }
      if (r() < 0.5) l.fechamento = fechado();
      e.lancamentos[keyMes(ano, mes)] = l;
    }
  }
  if (r() < 0.5) {
    e.icmsImplantComp = keyMes(anos[0], Math.floor(r() * 12));
    e.icmsImplantValor = Math.round(r() * 50000) / 100;
  }
  return e;
}

/* Roda o legado do jeito que o app rodava: `migrarDB` recalculava ano a ano,
   e o encadeamento entre anos só fecha se for em ordem crescente. */
function saidaLegado(e, anos, anoAlvo, regra13) {
  const copia = JSON.parse(JSON.stringify(e));
  for (const a of anos) recalcSaldoICMS_legado(copia, a, regra13);
  return [...Array(12)].map((_, mes) => {
    const l = copia.lancamentos[keyMes(anoAlvo, mes)] || {};
    return {
      mes,
      icmsSaldoAnt: l.icmsSaldoAnt,
      icmsTransportar: l.icmsTransportar,
      temApurICMS: l.temApurICMS,
    };
  });
}

/* Só as quatro chaves que o legado produz: `icmsRecolher` é novo e é
   conferido nos testes da regra 5, mais abaixo. */
function saidaPura(e, anoAlvo) {
  return JSON.parse(
    JSON.stringify(
      m.apurarICMSEmpresa(e, anoAlvo).map((x) => ({
        mes: x.mes,
        icmsSaldoAnt: x.icmsSaldoAnt,
        icmsTransportar: x.icmsTransportar,
        temApurICMS: x.temApurICMS,
      })),
    ),
  );
}

/* ---------- regressão ---------- */

test('regressão: 40 bases sem saldo negativo, um ano — número idêntico ao legado', () => {
  for (let s = 1; s <= 40; s++) {
    const e = baseGerada(s, [2026], true);
    assert.deepEqual(saidaPura(e, 2026), saidaLegado(e, [2026], 2026), 'semente ' + s);
  }
});

test('regressão: 40 bases sem saldo negativo, três anos encadeados', () => {
  for (let s = 101; s <= 140; s++) {
    const e = baseGerada(s, [2024, 2025, 2026], true);
    for (const alvo of [2024, 2025, 2026]) {
      assert.deepEqual(
        saidaPura(e, alvo),
        saidaLegado(e, [2024, 2025, 2026], alvo),
        'semente ' + s + ' ano ' + alvo,
      );
    }
  }
});

test('regressão 13.B: 40 bases COM saldo negativo, três anos — legado + regra nova', () => {
  for (let s = 201; s <= 240; s++) {
    const e = baseGerada(s, [2024, 2025, 2026]);
    for (const alvo of [2024, 2025, 2026]) {
      assert.deepEqual(
        saidaPura(e, alvo),
        saidaLegado(e, [2024, 2025, 2026], alvo, true),
        'semente ' + s + ' ano ' + alvo,
      );
    }
  }
});

/* ---------- regra 5 (fase 13): negativo vira ICMS a recolher ---------- */

test('13.B — caso real do Presumido 08/2026: recolhe 10.988,05', () => {
  const e = {
    icmsImplantComp: '2026-08',
    icmsImplantValor: 1463.36,
    lancamentos: { '2026-08': { creditoICMSmes: 65324.96, icmsDebito: 77776.37 } },
  };
  const r = m.apurarICMSEmpresa(e, 2026)[7];
  assert.equal(r.icmsSaldoAnt, 1463.36);
  assert.equal(r.icmsTransportar, 0);
  assert.ok(Math.abs(r.icmsRecolher - 10988.05) < 0.005, 'recolher ' + r.icmsRecolher);
});

test('13.B — mês a recolher não deixa saldo negativo para o seguinte', () => {
  const e = {
    icmsImplantComp: '2026-01',
    icmsImplantValor: 1000,
    lancamentos: {
      '2026-01': { creditoICMSmes: 500, icmsDebito: 2000, fechamento: fechado() },
      '2026-02': { creditoICMSmes: 800, icmsDebito: 300 },
    },
  };
  const r = m.apurarICMSEmpresa(e, 2026);
  assert.equal(r[0].icmsRecolher, 500);
  assert.equal(r[0].icmsTransportar, 0);
  assert.equal(r[1].icmsSaldoAnt, 0, 'a regra antiga passaria −500');
  assert.equal(r[1].icmsTransportar, 500);
  assert.equal(r[1].icmsRecolher, 0);
});

test('13.B — outros créditos e outros débitos entram na conta', () => {
  const e = {
    lancamentos: {
      '2026-01': { creditoICMSmes: 100, outrosCreditosICMS: 50, icmsDebito: 400, outrosDebitosICMS: 20 },
    },
  };
  assert.equal(m.apurarICMSEmpresa(e, 2026)[0].icmsRecolher, 270);
});

test('13.B — resultado zero não recolhe nem transporta', () => {
  const e = { lancamentos: { '2026-01': { creditoICMSmes: 300, icmsDebito: 300 } } };
  const r = m.apurarICMSEmpresa(e, 2026)[0];
  assert.equal(r.icmsRecolher, 0);
  assert.equal(r.icmsTransportar, 0);
  assert.equal(r.temApurICMS, true);
});

/* ---------- as quatro regras, uma a uma ---------- */

test('regra 1 — mês anterior FECHADO propaga o saldo', () => {
  const e = {
    lancamentos: {
      '2026-01': { creditoICMSmes: 1000, icmsDebito: 400, fechamento: fechado() },
      '2026-02': { creditoICMSmes: 100, icmsDebito: 0 },
    },
  };
  const r = m.apurarICMSEmpresa(e, 2026);
  assert.equal(r[0].icmsTransportar, 600);
  assert.equal(r[1].icmsSaldoAnt, 600, 'janeiro fechado: o saldo passa');
  assert.equal(r[1].icmsTransportar, 700);
});

test('regra 1 — mês anterior ABERTO não propaga', () => {
  const e = {
    lancamentos: {
      '2026-01': { creditoICMSmes: 1000, icmsDebito: 400 },
      '2026-02': { creditoICMSmes: 100 },
    },
  };
  const r = m.apurarICMSEmpresa(e, 2026);
  assert.equal(r[0].icmsTransportar, 600);
  assert.equal(r[1].icmsSaldoAnt, 0, 'janeiro aberto: saldo NÃO passa');
  assert.equal(r[1].icmsTransportar, 100);
});

test('regra 2 — projeta só UMA competência à frente', () => {
  const e = {
    lancamentos: {
      '2026-01': { creditoICMSmes: 1000, fechamento: fechado() },
      '2026-02': {}, //  aberto
      '2026-03': { creditoICMSmes: 50 },
    },
  };
  const r = m.apurarICMSEmpresa(e, 2026);
  assert.equal(r[1].icmsSaldoAnt, 1000, 'fevereiro recebe de janeiro');
  assert.equal(r[2].icmsSaldoAnt, 0, 'março NÃO recebe: fevereiro está aberto');
});

test('regra 3 — implantação semeia a primeira competência', () => {
  const e = {
    icmsImplantComp: '2026-03',
    icmsImplantValor: 7500,
    lancamentos: {
      '2026-02': { creditoICMSmes: 999, fechamento: fechado() },
      '2026-03': { creditoICMSmes: 100, icmsDebito: 600 },
    },
  };
  const r = m.apurarICMSEmpresa(e, 2026);
  assert.equal(r[2].icmsSaldoAnt, 7500, 'implantação vence o mês anterior fechado');
  assert.equal(r[2].icmsTransportar, 7000);
  assert.equal(r[2].temApurICMS, true);
});

test('regra 4 — janeiro lê dezembro do ano anterior', () => {
  const e = {
    lancamentos: {
      '2025-12': { creditoICMSmes: 3000, icmsDebito: 500, fechamento: fechado() },
      '2026-01': { creditoICMSmes: 200 },
    },
  };
  const r = m.apurarICMSEmpresa(e, 2026);
  assert.equal(r[0].icmsSaldoAnt, 2500, 'atravessa o ano');
  assert.equal(r[0].icmsTransportar, 2700);
});

test('regra 4 + regra 1 — dezembro ABERTO não atravessa o ano', () => {
  const e = {
    lancamentos: {
      '2025-12': { creditoICMSmes: 3000, icmsDebito: 500 },
      '2026-01': { creditoICMSmes: 200 },
    },
  };
  const r = m.apurarICMSEmpresa(e, 2026);
  assert.equal(r[0].icmsSaldoAnt, 0);
});

test('buraco de ano não arrasta saldo por cima de anos sem apuração', () => {
  const e = {
    lancamentos: {
      '2023-12': { creditoICMSmes: 9000, fechamento: fechado() },
      '2026-01': { creditoICMSmes: 100 },
    },
  };
  const r = m.apurarICMSEmpresa(e, 2026);
  assert.equal(r[0].icmsSaldoAnt, 0, '2023 não emenda em 2026');
});

/* ---------- pureza ---------- */

test('apurar NÃO escreve no lançamento — era isso que gravava no render', () => {
  const e = {
    lancamentos: { '2026-01': { creditoICMSmes: 1000, icmsDebito: 100 } },
  };
  const antes = JSON.stringify(e);
  m.apurarICMSEmpresa(e, 2026);
  assert.equal(JSON.stringify(e), antes, 'o objeto persistido continua intacto');
});

test('a ponte de memória escreve, e só ela', () => {
  const e = { lancamentos: { '2026-01': { creditoICMSmes: 1000, icmsDebito: 100 } } };
  m.aplicarApuracaoICMSEmMemoria(e, 2026);
  assert.equal(e.lancamentos['2026-01'].icmsTransportar, 900);
  assert.equal(e.lancamentos['2026-02'].icmsSaldoAnt, 0, 'mês vazio é materializado como antes');
});

test('o derivado escrito em memória não sobrevive ao mapper', () => {
  const e = { lancamentos: { '2026-01': { creditoICMSmes: 1000, icmsDebito: 100 } } };
  m.aplicarApuracaoICMSEmMemoria(e, 2026);
  const row = m.lancamentoToRow(e.lancamentos['2026-01'], {
    empresaId: 'x',
    ano: 2026,
    mes: 0,
    regimeFiscal: 'Lucro Real',
  });
  assert.equal(row.dados.icmsTransportar, undefined);
  assert.equal(row.dados.icmsSaldoAnt, undefined);
  assert.equal(row.dados.temApurICMS, undefined);
  assert.equal(row.dados.icmsRecolher, undefined, '13.B: o a recolher também é derivado');
});
