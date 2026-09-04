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
   explicitamente. Os três campos derivados NÃO são persistidos — o mapper
   os remove na gravação (DERIVADOS_LANCAMENTO).

   POR QUE MORA EM `src/data/`. Porque o motivo de ele existir separado é
   de persistência, não de cálculo: é o módulo que tira do dado gravado
   aquilo que nunca deveria ter sido gravado. E porque `app.js` não é
   carregável fora do navegador — a regra ficaria sem teste.

   A REGRA DE NEGÓCIO É PRESERVADA EXATAMENTE (verificada por regressão em
   test/unit/icms.test.js):
     1. o saldo só passa de um mês para o outro quando o mês anterior
        está FECHADO;
     2. projeta apenas UMA competência à frente;
     3. a primeira apuração usa o saldo de implantação do cadastro;
     4. atravessa o ano — janeiro lê dezembro do ano anterior.
   ============================================================ */

/**
 * Apura os 12 meses de UM ano. Função pura: não escreve em nada.
 *
 * @param {object} lancs   lançamentos do ano, indexados pela chave do app
 *                         ('AAAA-MM'). É o mesmo `empresa.lancamentos`.
 * @param {number} ano
 * @param {object} opts
 *   @param {string} [opts.implantComp]   competência de implantação ('AAAA-MM')
 *   @param {number} [opts.implantValor]  saldo credor trazido na implantação
 *   @param {number} [opts.transportarAnterior]  saldo a transportar apurado
 *                         em dezembro do ano anterior
 *   @param {boolean} [opts.fechadoAnterior]     dezembro do ano anterior
 *                         estava fechado? (regra 1 atravessando o ano)
 * @returns {Array<{mes:number, icmsSaldoAnt:number, icmsTransportar:number,
 *                  temApurICMS:boolean}>} 12 posições, mês 0-based.
 */
function apurarICMSAno(lancs, ano, opts) {
  const o = opts || {};
  const fonte = lancs || {};
  const saida = [];

  for (let m = 0; m < 12; m++) {
    const l = fonte[compChave(ano, m)] || {};
    let ant = 0;
    let isImp = false;

    if (o.implantComp && o.implantComp === compChave(ano, m)) {
      /* Regra 3 — implantação: nesta competência o saldo anterior é o
         saldo credor informado no Cadastro. */
      ant = Number(o.implantValor) || 0;
      isImp = true;
    } else if ((Number(l.icmsSaldoInicial) || 0) > 0) {
      /* Campo antigo, anterior à implantação por competência. Mantido por
         compatibilidade com bases existentes. */
      ant = Number(l.icmsSaldoInicial) || 0;
      isImp = true;
    } else if (m > 0) {
      /* Regras 1 e 2 — projeta UMA competência à frente e só se o mês
         anterior estiver FECHADO. O anterior é o que ACABOU de ser apurado
         neste mesmo laço, nunca um valor gravado. */
      const prevL = fonte[compChave(ano, m - 1)];
      const prevFechado = !!(prevL && prevL.fechamento && prevL.fechamento.fechado);
      ant = prevFechado ? Number(saida[m - 1].icmsTransportar) || 0 : 0;
    } else {
      /* Regra 4 — janeiro lê dezembro do ano anterior, e a regra 1 vale
         atravessando o ano: só propaga se aquele dezembro estava fechado. */
      ant = o.fechadoAnterior ? Number(o.transportarAnterior) || 0 : 0;
    }

    const cred =
      (Number(l.creditoICMSmes) || 0) +
      (Number(l.creditoIcmsRemDevol) || 0) +
      (Number(l.outrosCreditosICMS) || 0);
    const deb =
      (Number(l.icmsDebito) || 0) +
      (Number(l.icmsDebitoRemessas) || 0) +
      (Number(l.outrosDebitosICMS) || 0);

    saida.push({
      mes: m,
      icmsSaldoAnt: ant,
      /* Sempre calcula, mesmo sem movimento — é o que permite o carry
         entre meses fechados. */
      icmsTransportar: ant + cred - deb,
      /* Houve apuração no mês? Usado pelo Painel Anual. */
      temApurICMS: isImp || cred > 0 || deb > 0,
    });
  }
  return saida;
}

/* Anos que a empresa tem lançamento, em ordem CRESCENTE.
   A ordem importa: o saldo de janeiro depende de dezembro do ano anterior,
   então apurar fora de ordem produz número errado. O código antigo iterava
   um `Set` na ordem de inserção das chaves e acertava por acidente. */
function anosComLancamento(lancs) {
  const anos = new Set();
  for (const k of Object.keys(lancs || {})) {
    const c = compDeChave(k);
    if (c) anos.add(c.ano);
  }
  return [...anos].sort((a, b) => a - b);
}

/**
 * Apura um ano de UMA empresa, encadeando desde o primeiro ano que ela tem
 * lançamento — é o que faz a regra 4 valer em cadeia.
 *
 * Devolve o mesmo array de `apurarICMSAno`. Não escreve em `e`.
 */
function apurarICMSEmpresa(e, ano) {
  const lancs = (e && e.lancamentos) || {};
  const opts = {
    implantComp: e && e.icmsImplantComp,
    implantValor: e && e.icmsImplantValor,
  };
  const anos = anosComLancamento(lancs).filter((a) => a < ano);
  let transportarAnterior = 0;
  let fechadoAnterior = false;

  /* Só encadeia anos CONSECUTIVOS. Um buraco na base (2023 e depois 2026)
     não deve arrastar saldo por cima de dois anos sem apuração. */
  let anterior = null;
  for (const a of anos) {
    const res = apurarICMSAno(lancs, a, {
      ...opts,
      transportarAnterior: anterior === a - 1 ? transportarAnterior : 0,
      fechadoAnterior: anterior === a - 1 ? fechadoAnterior : false,
    });
    const dez = lancs[compChave(a, 11)];
    transportarAnterior = res[11].icmsTransportar;
    fechadoAnterior = !!(dez && dez.fechamento && dez.fechamento.fechado);
    anterior = a;
  }

  return apurarICMSAno(lancs, ano, {
    ...opts,
    transportarAnterior: anterior === ano - 1 ? transportarAnterior : 0,
    fechadoAnterior: anterior === ano - 1 ? fechadoAnterior : false,
  });
}

/**
 * Ponte para as telas: escreve os derivados nos objetos EM MEMÓRIA para que
 * o render leia como sempre leu.
 *
 * Isto NÃO é persistência. O mapper remove os três campos na gravação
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
    l.temApurICMS = r.temApurICMS;
  }
  return res;
}
