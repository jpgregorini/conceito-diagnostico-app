/* ============================================================
   FASE 14 — Lucro Presumido: "Resumo dos Impostos" do Domínio

   Decisão do escritório em 11/09/2026: a tabela de impostos do Presumido é
   a do relatório, não um cálculo do app. A calculadora da fase 13 (presunção,
   LC 224, trava do trimestre) saiu. O valor que entra no total de impostos é
   o "Imposto a recolher" de cada linha; o ajuste manual continua valendo por
   cima (drCalc).

   O relatório tem duas tabelas, cada uma com um bloco por competência:
   · IMPOSTOS LANÇADOS   — ICMS, IPI, ISS
   · IMPOSTOS CALCULADOS — PIS, COFINS, CSLL, IRPJ

   Leitura POSICIONAL: os números são alinhados à direita e PIS/COFINS trazem
   só as 3 últimas colunas, então a coluna sai da borda direita do número
   (x + largura), não da ordem na linha.

   Puro: não lê `db`, `state` nem DOM.
   ============================================================ */

const RESUMO_LANCADOS = [['icms', 'ICMS'], ['ipi', 'IPI'], ['iss', 'ISS']];
const RESUMO_CALCULADOS = [['pis', 'PIS'], ['cofins', 'COFINS'], ['csll', 'CSLL'], ['irpj', 'IRPJ']];
const COLUNAS_LANCADOS = [
  ['saldoCredorAnterior', 'Saldo credor anterior'],
  ['saldoDiferidoAnterior', 'Saldo diferido anterior'],
  ['debitos', 'Débitos'],
  ['creditos', 'Créditos'],
  ['acrescimos', 'Acréscimos'],
  ['outrasDeducoes', 'Outras deduções'],
  ['impostoRecolher', 'Imposto a recolher'],
  ['impostoDiferido', 'Imposto diferido'],
  ['saldoCredor', 'Saldo credor'],
];
const COLUNAS_CALCULADOS = [
  ['baseCalculo', 'Base de cálculo'],
  ['aliquota', 'Alíquota'],
  ['valorImposto', 'Valor imposto'],
  ['acrescimos', 'Acréscimos'],
  ['outrasDeducoes', 'Outras deduções'],
  ['saldoCredorAnterior', 'Saldo credor anterior'],
  ['saldoDiferidoAnterior', 'Saldo diferido anterior'],
  ['impostoRecolher', 'Imposto a recolher'],
  ['impostoDiferido', 'Imposto diferido'],
  ['saldoCredor', 'Saldo credor'],
];

const RESUMO_DINHEIRO = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$/;
const RESUMO_IMPOSTO = /^(ICMS|IPI|ISS|PIS|COFINS|CSLL|IRPJ)\b/i;

function resumoNumero(s) {
  return Number(String(s).replace(/\./g, '').replace(',', '.')) || 0;
}
function resumoCentavos(v) {
  return Math.round(v * 100) / 100;
}

/* Itens {s,x,y,w} do pdf.js → linhas de cima para baixo, itens da esquerda
   para a direita. Mesma tolerância de altura do Resumo por Acumulador. */
function resumoLinhas(itens) {
  const linhas = [];
  itens
    .slice()
    .sort((a, b) => b.y - a.y)
    .forEach((it) => {
      let l = linhas.find((r) => Math.abs(r.y - it.y) <= 2.5);
      if (!l) {
        l = { y: it.y, itens: [] };
        linhas.push(l);
      }
      l.itens.push(it);
    });
  return linhas.map((l) => l.itens.sort((a, b) => a.x - b.x));
}

/* Bordas direitas distintas dos números de uma seção = as colunas presentes.
   Mais bordas que colunas conhecidas é layout desconhecido: devolve null. */
function resumoBordas(linhasDeNumeros, qtdColunas) {
  const bordas = [];
  for (const nums of linhasDeNumeros)
    for (const n of nums) {
      const d = n.x + n.w;
      if (!bordas.some((b) => Math.abs(b - d) <= 4)) bordas.push(d);
    }
  bordas.sort((a, b) => a - b);
  return bordas.length > qtdColunas ? null : bordas;
}

/** @returns {{tipo, tipoNome, cnpj?, ano?, mes?, competencias: [{ano, mes, lancados?, calculados?}]}} */
function parseResumoImpostos(pages) {
  const o = { tipo: 'resumoimpostos', tipoNome: 'Resumo dos Impostos (Domínio)', competencias: [] };
  const linhas = [];
  (pages || []).forEach((p) => resumoLinhas(p || []).forEach((l) => linhas.push(l)));
  const texto = (l) => l.map((i) => i.s).join(' ');
  const cnpj = linhas.map(texto).join(' ').match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/);
  if (cnpj) o.cnpj = cnpj[0];

  const brutas = { lancados: [], calculados: [] };
  let secao = null;
  let comp = null;
  for (const l of linhas) {
    const t = texto(l);
    if (/RESUMO\s+DOS\s+IMPOSTOS\s+LAN[ÇC]ADOS/i.test(t)) { secao = 'lancados'; comp = null; continue; }
    if (/RESUMO\s+DOS\s+IMPOSTOS\s+CALCULADOS/i.test(t)) { secao = 'calculados'; comp = null; continue; }
    if (!secao) continue;
    // "Competência: 08/2026" abre um bloco; "08/2026 à 09/2026" é o cabeçalho da página
    // (a busca não exige o mês logo depois do rótulo: há marcas soltas, como um "1", na mesma altura)
    if (/Compet[êe]ncia:/i.test(t) && !/\d{2}\/\d{4}\s*(?:à|a)\s*\d{2}\/\d{4}/i.test(t)) {
      const mc = t.match(/(\d{2})\/(\d{4})/);
      if (mc) { comp = { ano: +mc[2], mes: +mc[1] - 1 }; continue; }
    }
    if (!comp) continue;
    const nome = l.find((i) => i.x < 80 && RESUMO_IMPOSTO.test(String(i.s).trim()));
    if (!nome) continue;   // cabeçalho, "Total competência", "Total geral"
    const nums = l.filter((i) => i.x > 150 && RESUMO_DINHEIRO.test(String(i.s).trim()));
    brutas[secao].push({ comp, imposto: String(nome.s).trim().match(RESUMO_IMPOSTO)[1].toLowerCase(), nums });
  }

  const colunasDa = { lancados: COLUNAS_LANCADOS, calculados: COLUNAS_CALCULADOS };
  const porComp = new Map();
  for (const secaoAtual of ['lancados', 'calculados']) {
    const cols = colunasDa[secaoAtual];
    const bordas = resumoBordas(brutas[secaoAtual].map((r) => r.nums), cols.length);
    if (!bordas || !bordas.length) continue;
    const deslocamento = cols.length - bordas.length;   // colunas que faltam são as da esquerda
    for (const r of brutas[secaoAtual]) {
      const chave = r.comp.ano * 12 + r.comp.mes;
      if (!porComp.has(chave)) porComp.set(chave, { ano: r.comp.ano, mes: r.comp.mes });
      const c = porComp.get(chave);
      c[secaoAtual] = c[secaoAtual] || {};
      const alvo = (c[secaoAtual][r.imposto] = c[secaoAtual][r.imposto] || {});
      for (const n of r.nums) {
        const d = n.x + n.w;
        let j = 0;
        bordas.forEach((b, i) => { if (Math.abs(b - d) < Math.abs(bordas[j] - d)) j = i; });
        const col = cols[deslocamento + j][0];
        // mais de uma linha do mesmo imposto (ex.: IPI de dois códigos) soma; alíquota não
        alvo[col] = col === 'aliquota' ? resumoNumero(n.s) : resumoCentavos((alvo[col] || 0) + resumoNumero(n.s));
      }
    }
  }
  o.competencias = [...porComp.values()].sort((a, b) => a.ano - b.ano || a.mes - b.mes);
  if (o.competencias.length) {
    o.ano = o.competencias[0].ano;
    o.mes = o.competencias[0].mes;
  }
  return o;
}

/* Grava no lançamento o que o relatório trouxe para a competência. Cada
   tabela presente substitui a anterior inteira; a ausente fica como estava
   (há relatório só com os Impostos Calculados). */
function aplicarResumoImpostos(lanc, competencia) {
  const novo = Object.assign({}, lanc.resumoImpostos);
  if (competencia && competencia.lancados) novo.lancados = competencia.lancados;
  if (competencia && competencia.calculados) novo.calculados = competencia.calculados;
  lanc.resumoImpostos = novo;
  return lanc;
}

/* "Imposto a recolher" de cada imposto — o que entra no total. */
function valoresDoResumo(lanc) {
  const ri = (lanc && lanc.resumoImpostos) || {};
  const v = {};
  for (const [k] of RESUMO_LANCADOS) v[k] = Number(((ri.lancados || {})[k] || {}).impostoRecolher) || 0;
  for (const [k] of RESUMO_CALCULADOS) v[k] = Number(((ri.calculados || {})[k] || {}).impostoRecolher) || 0;
  return v;
}
