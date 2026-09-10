/* ============================================================
   FASE 05 · 5.8 (R2) — Apuração de ICMS deixa de mutar durante o render

   O QUE ERA. `recalcSaldoICMS(e, ano)` escrevia `icmsSaldoAnt`,
   `icmsTransportar` e `temApurICMS` DENTRO do objeto persistido, e era
   chamada de `drCalcComp`, `viewDemaisHistorico` e `viewDemaisLancamento`
   — ou seja, durante a RENDERIZAÇÃO. Somado a `drRecalc`, que gravava cada
   tecla digitada direto no `db` antes de o usuário clicar em Salvar, o
   botão Salvar era decorativo: o que estava na tela divergia do que estava
   gravado até que qualquer outra ação disparasse um `save()`.

   Com fonte da verdade no servidor isso é insustentável — renderizar não
   pode escrever no banco.

   O QUE É AGORA. Função pura: recebe os lançamentos do ano, devolve os
   valores calculados. Quem quiser exibir, exibe; quem quiser gravar, grava
   explicitamente. Os campos derivados NÃO são persistidos — o mapper os
   remove na gravação (DERIVADOS_LANCAMENTO).

   POR QUE MORA EM `src/data/`. Porque o motivo de ele existir separado é
   de persistência, não de cálculo: é o módulo que tira do dado gravado
   aquilo que nunca deveria ter sido gravado. E porque `app.js` não é
   carregável fora do navegador — a regra ficaria sem teste.

   FASE 13 · bloco B. A regra de cadeia passou para o motor genérico em
   src/data/apuracao.js, que também apura o IPI e o ICMS de cada filial.
   Aqui fica só o que é do ICMS da matriz: de quais campos saem crédito,
   débito e saldo inicial, e o formato de saída que as telas já leem.
   A regra 5 do motor é nova — resultado negativo vira ICMS A RECOLHER e
   não é mais arrastado como saldo negativo (`icmsRecolher`).
   ============================================================ */

const LEITOR_ICMS = {
  credito: (l) =>
    (Number(l.creditoICMSmes) || 0) +
    (Number(l.creditoIcmsRemDevol) || 0) +
    (Number(l.outrosCreditosICMS) || 0),
  debito: (l) =>
    (Number(l.icmsDebito) || 0) +
    (Number(l.icmsDebitoRemessas) || 0) +
    (Number(l.outrosDebitosICMS) || 0),
  /* Campo antigo, anterior à implantação por competência. Mantido por
     compatibilidade com bases existentes. */
  saldoInicial: (l) => l.icmsSaldoInicial,
};

/* Saída do motor → nomes que as telas do ICMS sempre leram. */
function formatoICMS(res) {
  return res.map((r) => ({
    mes: r.mes,
    icmsSaldoAnt: r.saldoAnt,
    icmsTransportar: r.transportar,
    icmsRecolher: r.recolher,
    temApurICMS: r.temApur,
  }));
}

/**
 * Apura os 12 meses de UM ano. Função pura: não escreve em nada.
 *
 * @param {object} lancs   lançamentos do ano, indexados pela chave do app
 *                         ('AAAA-MM'). É o mesmo `empresa.lancamentos`.
 * @param {number} ano
 * @param {object} opts    { implantComp, implantValor, transportarAnterior, fechadoAnterior }
 * @returns {Array<{mes, icmsSaldoAnt, icmsTransportar, icmsRecolher, temApurICMS}>}
 */
function apurarICMSAno(lancs, ano, opts) {
  return formatoICMS(apurarSaldoAno(lancs, ano, opts, LEITOR_ICMS));
}

/**
 * Apura um ano de UMA empresa, encadeando desde o primeiro ano que ela tem
 * lançamento. Não escreve em `e`.
 */
function apurarICMSEmpresa(e, ano) {
  const opts = {
    implantComp: e && e.icmsImplantComp,
    implantValor: e && e.icmsImplantValor,
  };
  return formatoICMS(apurarSaldoEmpresa((e && e.lancamentos) || {}, ano, opts, LEITOR_ICMS));
}

/**
 * Ponte para as telas: escreve os derivados nos objetos EM MEMÓRIA para que
 * o render leia como sempre leu.
 *
 * Isto NÃO é persistência. O mapper remove os campos na gravação
 * (DERIVADOS_LANCAMENTO), então nada disso chega ao banco. A função existe
 * para que a troca de `recalcSaldoICMS` não exija reescrever as seis telas
 * que leem `l.icmsSaldoAnt` — e o nome diz o que ela faz, que era o
 * problema do nome antigo.
 */
function aplicarApuracaoICMSEmMemoria(e, ano) {
  if (!e || !e.lancamentos) return [];
  const res = apurarICMSEmpresa(e, ano);
  for (const r of res) {
    const chave = compChave(ano, r.mes);
    /* Materializa o mês vazio, como `drGetLanc` fazia. Não é capricho: com
       janeiro fechado e fevereiro sem lançamento, o app SEMPRE mostrou o
       saldo a transportar de janeiro como saldo anterior de fevereiro. Não
       materializar mudaria esse número na tela.
       O risco antigo — mês vazio virar linha no banco — morre no repo, que
       não grava lançamento sem conteúdo (`lancamentoVazio`). */
    if (!e.lancamentos[chave]) e.lancamentos[chave] = {};
    const l = e.lancamentos[chave];
    l.icmsSaldoAnt = r.icmsSaldoAnt;
    l.icmsTransportar = r.icmsTransportar;
    l.icmsRecolher = r.icmsRecolher;
    l.temApurICMS = r.temApurICMS;
  }
  return res;
}

/* ============================================================
   FASE 13 · bloco C — IPI do Lucro Real

   Mesma cadeia do ICMS (motor de src/data/apuracao.js): implantação no
   Cadastro, só propaga de mês fechado, negativo vira IPI a recolher. O IPI
   é apurado só na matriz — o de filial chega somado pelo PDF.

   Diferente do ICMS, NÃO há ponte de memória: a tela chama isto e usa o
   retorno. Nenhum derivado de IPI encosta no lançamento, então não há o que
   o mapper precise descartar.
   ============================================================ */

const LEITOR_IPI = {
  credito: (l) => Number(l.creditoIPI) || 0,
  debito: (l) => Number(l.debitoIPI) || 0,
  saldoInicial: () => 0,
};

/** @returns saída do motor: [{mes, saldoAnt, credito, debito, recolher, transportar, temApur}] */
function apurarIPIEmpresa(e, ano) {
  const opts = {
    implantComp: e && e.ipiImplantComp,
    implantValor: e && e.ipiImplantValor,
  };
  return apurarSaldoEmpresa((e && e.lancamentos) || {}, ano, opts, LEITOR_IPI);
}
