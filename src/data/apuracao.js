/* ============================================================
   FASE 13 · bloco B — Motor de saldo credor (ICMS, ICMS por filial, IPI)

   A apuração de ICMS da fase 05 (src/data/icms.js) vira um caso deste
   motor. O IPI do Lucro Real e o ICMS de cada filial seguem a MESMA regra de
   cadeia — só muda de quais campos saem o crédito, o débito e o saldo
   inicial. Quem diz isso é o `leitor`.

   AS REGRAS DA CADEIA SÃO AS DA FASE 05, número por número:
     1. o saldo só passa de um mês para o outro quando o anterior está FECHADO;
     2. projeta apenas UMA competência à frente;
     3. a implantação semeia a competência informada;
     4. atravessa o ano — janeiro lê dezembro do ano anterior, só se fechado.

   E A REGRA NOVA (confirmada com o escritório em 10/09/2026):
     5. resultado = saldo anterior + créditos − débitos.
        Positivo → A TRANSPORTAR (e é isso que passa ao mês seguinte).
        Negativo → A RECOLHER, e o mês seguinte começa sem saldo.
        Antes, o negativo virava "a transportar" negativo e era arrastado,
        o que descontava do mês seguinte um imposto que já foi pago.

   Puro: não escreve em nada, não lê `db`, `state` nem DOM.
   ============================================================ */

/* Anos que têm lançamento, em ordem CRESCENTE — a ordem importa, porque
   janeiro depende de dezembro do ano anterior. */
function anosComLancamento(lancs) {
  const anos = new Set();
  for (const k of Object.keys(lancs || {})) {
    const c = compDeChave(k);
    if (c) anos.add(c.ano);
  }
  return [...anos].sort((a, b) => a - b);
}

/**
 * Apura os 12 meses de UM ano.
 *
 * @param {object} lancs   lançamentos indexados por 'AAAA-MM'
 * @param {number} ano
 * @param {object} opts    { implantComp, implantValor, transportarAnterior, fechadoAnterior }
 * @param {object} leitor  { credito(l), debito(l), saldoInicial(l) } — números
 * @returns {Array<{mes, saldoAnt, credito, debito, recolher, transportar, temApur}>}
 */
function apurarSaldoAno(lancs, ano, opts, leitor) {
  const o = opts || {};
  const fonte = lancs || {};
  const saida = [];

  for (let m = 0; m < 12; m++) {
    const l = fonte[compChave(ano, m)] || {};
    const inicial = Number(leitor.saldoInicial ? leitor.saldoInicial(l) : 0) || 0;
    let ant = 0;
    let isImp = false;

    if (o.implantComp && o.implantComp === compChave(ano, m)) {
      ant = Number(o.implantValor) || 0; //  regra 3
      isImp = true;
    } else if (inicial > 0) {
      ant = inicial; //  saldo inicial informado NO lançamento (legado do ICMS; filial)
      isImp = true;
    } else if (m > 0) {
      const prevL = fonte[compChave(ano, m - 1)];
      const prevFechado = !!(prevL && prevL.fechamento && prevL.fechamento.fechado);
      ant = prevFechado ? saida[m - 1].transportar : 0; //  regras 1 e 2
    } else {
      ant = o.fechadoAnterior ? Number(o.transportarAnterior) || 0 : 0; //  regra 4
    }

    const cred = Number(leitor.credito(l)) || 0;
    const deb = Number(leitor.debito(l)) || 0;
    const r = ant + cred - deb;

    saida.push({
      mes: m,
      saldoAnt: ant,
      credito: cred,
      debito: deb,
      transportar: r > 0 ? r : 0, //  regra 5
      recolher: r < 0 ? -r : 0,
      temApur: isImp || cred > 0 || deb > 0,
    });
  }
  return saida;
}

/**
 * Apura um ano encadeando desde o primeiro ano com lançamento. Só encadeia
 * anos CONSECUTIVOS: um buraco na base não arrasta saldo por cima de anos
 * sem apuração.
 */
function apurarSaldoEmpresa(lancs, ano, opts, leitor) {
  const fonte = lancs || {};
  const base = opts || {};
  let transportarAnterior = 0;
  let fechadoAnterior = false;
  let anterior = null;

  for (const a of anosComLancamento(fonte).filter((x) => x < ano)) {
    const res = apurarSaldoAno(
      fonte,
      a,
      {
        ...base,
        transportarAnterior: anterior === a - 1 ? transportarAnterior : 0,
        fechadoAnterior: anterior === a - 1 ? fechadoAnterior : false,
      },
      leitor,
    );
    const dez = fonte[compChave(a, 11)];
    transportarAnterior = res[11].transportar;
    fechadoAnterior = !!(dez && dez.fechamento && dez.fechamento.fechado);
    anterior = a;
  }

  return apurarSaldoAno(
    fonte,
    ano,
    {
      ...base,
      transportarAnterior: anterior === ano - 1 ? transportarAnterior : 0,
      fechadoAnterior: anterior === ano - 1 ? fechadoAnterior : false,
    },
    leitor,
  );
}
