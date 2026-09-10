/* ============================================================
   FASE 06 · 6.1 e 6.6 — Regras do fechamento que decidem NÚMERO

   Duas decisões moram aqui, e as duas mudam o que o contador lê na tela:

   1. DE ONDE VÊM AS ALÍQUOTAS. Os 7 impostos de Demais Regimes não são
      persistidos — `drCalc` os recalcula da carga tributária e da tabela de
      alíquotas. Enquanto essa tabela era sempre "a que vale hoje", alterar
      uma alíquota mudava o DRE de todo mês já fechado. Competência fechada
      passa a usar o snapshot congelado no fechamento.

   2. QUEM DEPENDE DE UMA REABERTURA. O saldo credor de ICMS só atravessa o
      mês quando o anterior está FECHADO. Reabrir janeiro muda fevereiro — e
      com 10-15 pessoas isso acontece enquanto outra pessoa trabalha lá.

   Estão em `src/data/` e são PURAS pelo mesmo motivo da apuração de ICMS na
   fase 05: `app.js` não carrega fora do navegador, e regra que decide número
   fiscal sem teste é regra que muda sozinha. Nenhuma delas lê `db`, `state`
   ou o DOM — a origem das alíquotas vigentes é PARÂMETRO.
   ============================================================ */

/**
 * Alíquotas que valem para ESTE lançamento.
 *
 * @param {object} lanc      lançamento do app (com `_snapshot` e `fechamento`)
 * @param {Array}  vigentes  tabela vigente hoje (`db.config.impostos`)
 */
function aliquotasDoLancamento(lanc, vigentes) {
  const l = lanc || {};
  const f = l.fechamento;
  /* Snapshot VAZIO não conta como snapshot: um `[]` gravado por engano faria
     todo imposto virar zero em silêncio — pior do que recalcular. */
  if (f && f.fechado && Array.isArray(l._snapshot) && l._snapshot.length) return l._snapshot;
  return Array.isArray(vigentes) ? vigentes : [];
}

/* Fechado ANTES da fase 06: não há o que congelar retroativamente sem
   inventar história. O número é recalculado pela tabela vigente, e a tela
   precisa DIZER isso — é o que separa um número explicável de um chute. */
function fechadoSemSnapshot(lanc) {
  const l = lanc || {};
  const f = l.fechamento;
  return !!(f && f.fechado && !(Array.isArray(l._snapshot) && l._snapshot.length));
}

/**
 * 6.6 — competências posteriores cujo saldo anterior de ICMS depende do
 * fechamento de `{ano, mes}`. Devolve `[{ano, mes}]` em ordem crescente; a
 * formatação fica com quem mostra.
 *
 * Só entram competências que TÊM apuração ou saldo: um aviso que lista todo
 * mês do ano ninguém lê, e o que importa é o que muda de verdade.
 *
 * @param {object} lancamentos  mapa `{'AAAA-MM': lancamento}` da empresa
 */
function competenciasDependentes(lancamentos, ano, mes, limite) {
  const fora = [];
  for (const chave of Object.keys(lancamentos || {})) {
    const c = compDeChave(chave);
    if (!c) continue;
    if (c.ano < ano || (c.ano === ano && c.mes <= mes)) continue;
    const l = lancamentos[chave] || {};
    if (l.temApurICMS || Number(l.icmsSaldoAnt) || Number(l.icmsTransportar))
      fora.push({ ano: c.ano, mes: c.mes });
  }
  fora.sort((a, b) => a.ano - b.ano || a.mes - b.mes);
  return limite ? fora.slice(0, limite) : fora;
}

/**
 * FASE 13 · bloco C — a mesma pergunta, para cadeias apuradas pelo motor de
 * src/data/apuracao.js (IPI, ICMS de filial), que não escrevem nada no
 * lançamento e por isso não podem ser lidas de `lancamentos`.
 *
 * @param {object} porAno  { [ano]: saída de apurarSaldoAno / apurarSaldoEmpresa }
 * @returns {Array<{ano, mes}>} em ordem crescente
 */
function dependentesDeSaldo(porAno, ano, mes) {
  const fora = [];
  for (const a of Object.keys(porAno || {}).map(Number)) {
    for (const r of porAno[a] || []) {
      if (a < ano || (a === ano && r.mes <= mes)) continue;
      if (r.temApur || Number(r.saldoAnt) || Number(r.transportar)) fora.push({ ano: a, mes: r.mes });
    }
  }
  return fora.sort((x, y) => x.ano - y.ano || x.mes - y.mes);
}
