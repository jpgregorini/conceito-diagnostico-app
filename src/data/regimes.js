/* ============================================================
   FASE 13 · bloco A — "Demais Regimes" vira Lucro Presumido e Lucro Real

   O QUE ERA. Três regras diferentes decidiam se uma empresa era "Demais":
   `isDemais` e `migrarDB` excluíam Simples e MEI; a lista do diagnóstico e
   `irParaDiag` excluíam só o Simples — então um MEI aparecia na aba Demais
   e era calculado como Simples. Presumido e Real só se distinguiam no texto.

   O QUE É AGORA. Uma regra só, aqui, com teste. Ela decide em qual aba a
   empresa aparece; o cálculo continua lendo o regime da EMPRESA, nunca a aba
   — Gestão e DRE abrem empresas sem passar por aba nenhuma.

   `formatoDoRegime` (mapper) continua devolvendo 'demais' para LP e LR: é o
   formato do jsonb, e o SQL de importação depende dele.
   ============================================================ */

const REGIME_NOME = {
  simples: 'Simples Nacional',
  presumido: 'Lucro Presumido',
  real: 'Lucro Real',
};

const REGIME_NAV = {
  simples: 'diag-simples',
  presumido: 'diag-presumido',
  real: 'diag-real',
};

/**
 * 'simples' | 'presumido' | 'real'.
 *
 * O select do cadastro só oferece os quatro valores conhecidos. Texto fora
 * deles (backup antigo, digitação livre) segue a mesma leitura que o DRE já
 * fazia (`/real/i`, `/presumid/i`) e, sem pista, cai em Lucro Real — que é o
 * padrão que o DRE sempre usou para "não é Simples".
 */
function regimeDaEmpresa(e) {
  const r = String((e && e.regimeFiscal) || '').trim();
  if (!r || r === 'Simples Nacional' || r === 'MEI') return 'simples';
  if (/presumid/i.test(r)) return 'presumido';
  return 'real';
}

/* Item da barra lateral que lista empresas deste regime. */
function navDoRegime(regime) {
  return REGIME_NAV[regime] || REGIME_NAV.simples;
}

/* O inverso: regime da aba de diagnóstico aberta. Qualquer outra tela é
   tratada como Simples, que é o que `regimeDaNav` sempre devolveu. */
function regimeDaNavId(nav) {
  if (nav === REGIME_NAV.presumido) return 'presumido';
  if (nav === REGIME_NAV.real) return 'real';
  return 'simples';
}

/* FASE 16 — Real e Presumido têm filial: ICMS e saldo credor por
   estabelecimento, Painel anual e DRE com a matriz e cada filial. Até a fase 15
   só o Real tinha. O IPI continua só no Real. */
function regimeSeparaFiliais(e) {
  const r = regimeDaEmpresa(e);
  return r === 'real' || r === 'presumido';
}
