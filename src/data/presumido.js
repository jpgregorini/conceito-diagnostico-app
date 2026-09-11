/* ============================================================
   FASE 13 · bloco D — Calculadora do Lucro Presumido

   Regras confirmadas com o escritório em 10/09/2026 (docs/13-lucro-presumido-e-real.md):

   · Receita bruta (base) = faturamento − IPI − ICMS-ST destacados nas vendas.
   · PIS 0,65% e COFINS 3% sobre a receita bruta menos o ICMS próprio das
     vendas líquido das devoluções (Tema 69 do STF).
   · IRPJ 15% e CSLL 9% sobre receita bruta × % de presunção da empresa.
     O ICMS continua na base do IRPJ/CSLL.
   · IRPJ e CSLL são TRIMESTRAIS. Os dois primeiros meses do trimestre mostram
     uma estimativa (sem adicional, sem acréscimo); o último mês recebe
     "total do trimestre − o que os dois anteriores mostraram", para que a
     soma do trimestre bata com a guia.
   · Adicional de 10% do IRPJ sobre a base presumida do trimestre acima de
     R$ 60 mil.
   · LC 224/2025 + IN RFB 2.305/2.306, art. 15: acréscimo de 10% nos
     percentuais de presunção sobre a parcela da receita que exceder o limite
     acumulado de R$ 1,25 mi por trimestre. O excesso de cada trimestre é
     calculado sobre o ACUMULADO do ano, descontando o que já foi tributado —
     o que cobre o § 4º (sobra de limite passa adiante) e os incisos I-a,
     II-a e III do § 5º. As deduções OPCIONAIS dos incisos I-b e II-b não
     são feitas. Por empresa; nunca antes de 2027.

   ISS, ICMS e IPI não são calculados aqui: ISS e IPI são informados, e o
   ICMS do total é o ICMS a recolher da apuração.

   Puro: não lê `db`, `state` nem DOM.
   ============================================================ */

const PRESUMIDO = {
  pis: 0.0065,
  cofins: 0.03,
  irpj: 0.15,
  csll: 0.09,
  adicionalIrpj: 0.1,
  limiteAdicionalTrimestre: 60000,
  lc224: { acrescimo: 0.1, limiteTrimestre: 1250000, anoMinimo: 2027 },
};

function receitaBrutaPresumido(l) {
  const x = (Number(l && l.receita) || 0) - (Number(l && l.ipiVendas) || 0) - (Number(l && l.icmsStVendas) || 0);
  return x > 0 ? x : 0;
}

/* Tema 69: sai da base o ICMS próprio das vendas, líquido do ICMS das
   devoluções — o faturamento já vem líquido das devoluções. */
function basePisCofins(l) {
  const icms = (Number(l && l.icmsDebito) || 0) - (Number(l && l.icmsDevolVenda) || 0);
  const x = receitaBrutaPresumido(l) - (icms > 0 ? icms : 0);
  return x > 0 ? x : 0;
}

/* Excesso sobre o limite da LC 224 em cada um dos 4 trimestres. */
function excessosLC224(receitasTri) {
  const lim = PRESUMIDO.lc224.limiteTrimestre;
  const out = [];
  let acumulado = 0;
  let jaTributado = 0;
  for (let n = 0; n < 4; n++) {
    acumulado += Number(receitasTri && receitasTri[n]) || 0;
    const e = Math.max(0, acumulado - lim * (n + 1) - jaTributado);
    out.push(e);
    jaTributado += e;
  }
  return out;
}

/* Ano a partir do qual a LC 224 vale para a empresa, ou null.
   · 'nao'  → não aplicar (liminar);
   · número → a partir desse ano, nunca antes de 2027;
   · vazio  → ano seguinte ao primeiro lançamento GRAVADO (com `_id`), nunca
     antes de 2027 — o app só tem o ano inteiro a partir daí. */
function lc224AnoInicial(e) {
  const v = e && e.lc224APartirDe;
  const min = PRESUMIDO.lc224.anoMinimo;
  if (v === 'nao') return null;
  if (v != null && v !== '' && isFinite(Number(v))) return Math.max(min, Number(v));
  const gravados = {};
  for (const [k, l] of Object.entries((e && e.lancamentos) || {})) if (l && l._id) gravados[k] = l;
  const anos = anosComLancamento(gravados);
  return anos.length ? Math.max(min, anos[0] + 1) : min;
}

function lc224Ativa(params, ano) {
  const a = params && params.lc224APartirDe;
  return a != null && ano >= a;
}

/* Parâmetros vigentes no Cadastro. `presuncao*` são frações (0,08 = 8%). */
function paramsDoCadastro(e) {
  return {
    presuncaoIrpj: Number(e && e.presuncaoIrpj) || 0,
    presuncaoCsll: Number(e && e.presuncaoCsll) || 0,
    lc224APartirDe: lc224AnoInicial(e),
  };
}

/* Mês fechado usa os parâmetros congelados nele; aberto, os do Cadastro. */
function paramsDoLancamento(l, e) {
  const f = l && l.fechamento;
  if (f && f.fechado && l.presumidoParams) return l.presumidoParams;
  return paramsDoCadastro(e);
}

/**
 * @param {Array<object>} lancs   12 lançamentos do ano (mês 0..11; {} se não houver)
 * @param {Array<object>} params  12 parâmetros ({presuncaoIrpj, presuncaoCsll, lc224APartirDe})
 * @param {number} ano
 * @returns 12 × {receitaBruta, basePisCofins, pis, cofins, baseIrpj, baseCsll,
 *                irpj, csll, adicional, excessoLc224, fimTrimestre}
 */
function calcularAnoPresumido(lancs, params, ano) {
  const P = PRESUMIDO;
  const rb = [];
  const out = [];
  for (let m = 0; m < 12; m++) {
    const l = (lancs && lancs[m]) || {};
    const p = (params && params[m]) || {};
    rb.push(receitaBrutaPresumido(l));
    const bpc = basePisCofins(l);
    out.push({
      receitaBruta: rb[m],
      basePisCofins: bpc,
      pis: bpc * P.pis,
      cofins: bpc * P.cofins,
      baseIrpj: rb[m] * (Number(p.presuncaoIrpj) || 0),
      baseCsll: rb[m] * (Number(p.presuncaoCsll) || 0),
      irpj: rb[m] * (Number(p.presuncaoIrpj) || 0) * P.irpj,
      csll: rb[m] * (Number(p.presuncaoCsll) || 0) * P.csll,
      adicional: 0,
      excessoLc224: 0,
      fimTrimestre: m % 3 === 2,
    });
  }

  const rbTri = [0, 1, 2, 3].map((t) => rb[3 * t] + rb[3 * t + 1] + rb[3 * t + 2]);
  const excessos = excessosLC224(rbTri);

  for (let t = 0; t < 4; t++) {
    const fim = 3 * t + 2;
    const p = (params && params[fim]) || {};
    const pi = Number(p.presuncaoIrpj) || 0;
    const pc = Number(p.presuncaoCsll) || 0;
    const exc = lc224Ativa(p, ano) ? excessos[t] : 0;
    const normal = rbTri[t] - exc;
    const fator = 1 + P.lc224.acrescimo;

    const baseIrpj = pi * normal + pi * fator * exc;
    const baseCsll = pc * normal + pc * fator * exc;
    const adicional = Math.max(0, baseIrpj - P.limiteAdicionalTrimestre) * P.adicionalIrpj;
    const irpjTri = baseIrpj * P.irpj + adicional;
    const csllTri = baseCsll * P.csll;

    const o = out[fim];
    o.baseIrpj = baseIrpj;
    o.baseCsll = baseCsll;
    o.adicional = adicional;
    o.excessoLc224 = exc;
    /* "Meses anteriores" = o que eles MOSTRARAM: se o IRPJ/CSLL foi digitado
       no ajuste manual, é o digitado que se desconta, para a soma do
       trimestre bater com a guia (decisão do escritório em 11/09/2026).
       Mesmo critério do `val` de drCalc: valor diferente de zero vale. */
    const exibido = (m, k) => Number(((lancs && lancs[m]) || {})[k]) || out[m][k];
    o.irpj = irpjTri - exibido(fim - 2, 'irpj') - exibido(fim - 1, 'irpj');
    o.csll = csllTri - exibido(fim - 2, 'csll') - exibido(fim - 1, 'csll');
  }
  return out;
}

/* Meses (0-based, mesmo ano) que precisam estar fechados para fechar `mes`.
   Só o fim do trimestre depende de alguém: dos 2 meses anteriores, ou — com
   a LC 224 ativa, que olha o acumulado do ano — de todos os anteriores. */
function mesesQueTravamFechamento(mes, lc224) {
  if (mes % 3 !== 2) return [];
  const out = [];
  for (let m = lc224 ? 0 : mes - 2; m < mes; m++) out.push(m);
  return out;
}

/* O inverso, para o aviso de reabertura: fins de trimestre que dependem de `mes`. */
function mesesQueDependemDe(mes, lc224) {
  const out = [];
  for (let fim = 2; fim < 12; fim += 3) {
    if (fim <= mes) continue;
    if (lc224 || fim - mes <= 2) out.push(fim);
  }
  return out;
}
