/* ============================================================
   FASE 13 · bloco E — Filiais no Lucro Real

   Regra confirmada com o escritório em 10/09/2026: todos os impostos são
   juntados na matriz, MENOS o ICMS, que é estadual e apurado por
   estabelecimento. Então:

   · o PDF da matriz e o da filial continuam somando faturamento, compras,
     PIS/COFINS e IPI no lançamento da empresa (como sempre foi);
   · os 4 campos de ICMS importados do Acumulador passam a ser só da matriz;
     o ICMS de cada filial fica em `lancamento.icmsFiliais[cnpj14]` e tem
     cadeia própria, pelo mesmo motor (src/data/apuracao.js);
   · filial nova é cadastrada automaticamente em `empresa.filiais` quando
     chega um PDF de CNPJ da mesma raiz.

   Puro: não lê `db`, `state` nem DOM.
   ============================================================ */

const CAMPOS_ICMS_ESTAB = ['creditoICMSmes', 'creditoIcmsRemDevol', 'icmsDebito', 'icmsDebitoRemessas'];

/* FASE 14 — PIS, COFINS e IPI também passaram a ser por estabelecimento
   (a apuração de IPI por CNPJ, igual ao ICMS). A matriz continua nos campos
   do topo do lançamento; a filial guarda os seus em `icmsFiliais[cnpj]`.
   O nome é histórico (13.E) e ficou para não mexer em backup nem em dado. */
const CAMPOS_PISCOFINS_ESTAB = ['creditoPIS', 'creditoCOFINS'];
const TODOS_ESTABS = '*';

function digitosCnpj(s) {
  return String(s || '').replace(/\D/g, '');
}

/* 'matriz' | 'filial' | 'raiz-diferente' | 'sem-cnpj-empresa' | 'sem-cnpj-doc' */
function classificarCnpjDoc(cnpjEmpresa, cnpjDoc) {
  const d = digitosCnpj(cnpjDoc);
  const e = digitosCnpj(cnpjEmpresa);
  if (!d) return 'sem-cnpj-doc';
  if (!e) return 'sem-cnpj-empresa';
  if (e.slice(0, 8) !== d.slice(0, 8)) return 'raiz-diferente';
  return e === d ? 'matriz' : 'filial';
}

/* Devolve a lista com a filial garantida — sem mutar a original. */
function garantirFilial(filiais, cnpjDoc) {
  const lista = Array.isArray(filiais) ? filiais.slice() : [];
  const cnpj = digitosCnpj(cnpjDoc);
  if (!cnpj || lista.some((f) => f && f.cnpj === cnpj)) return { filiais: lista, criada: false };
  lista.push({ cnpj, apelido: '' });
  lista.sort((a, b) => String(a.cnpj).localeCompare(String(b.cnpj)));
  return { filiais: lista, criada: true };
}

/* ICMS da matriz = soma das fotos do Acumulador que NÃO são de filial.
   A chave 'unico' (PDF sem CNPJ) conta como matriz, como sempre contou. */
function somarDaMatriz(grupo, cnpjsFiliais, campos) {
  const filiais = new Set((cnpjsFiliais || []).map(digitosCnpj));
  const soma = {};
  for (const k of campos) soma[k] = 0;
  for (const [chave, foto] of Object.entries(grupo || {})) {
    if (filiais.has(chave)) continue;
    for (const k of campos) soma[k] += Number(foto && foto[k]) || 0;
  }
  return soma;
}
function somarIcmsDaMatriz(grupoAcumulador, cnpjsFiliais) {
  return somarDaMatriz(grupoAcumulador, cnpjsFiliais, CAMPOS_ICMS_ESTAB);
}

/* Grava a foto importada da filial no lançamento. Reimportar substitui só os
   campos importados; ajustes manuais e saldos iniciais digitados ficam. */
function registrarFotoFilial(lanc, cnpjDoc, foto, campos) {
  const cnpj = digitosCnpj(cnpjDoc);
  const atual = (lanc.icmsFiliais && lanc.icmsFiliais[cnpj]) || {};
  const novo = Object.assign({}, atual);
  for (const k of campos) novo[k] = Number(foto && foto[k]) || 0;
  lanc.icmsFiliais = Object.assign({}, lanc.icmsFiliais, { [cnpj]: novo });
  return lanc;
}
function registrarIcmsFilial(lanc, cnpjDoc, foto) {
  return registrarFotoFilial(lanc, cnpjDoc, foto, CAMPOS_ICMS_ESTAB);
}

function leitorIcmsFilial(cnpj) {
  const f = (l) => (l.icmsFiliais && l.icmsFiliais[cnpj]) || {};
  return {
    credito: (l) =>
      (Number(f(l).creditoICMSmes) || 0) + (Number(f(l).creditoIcmsRemDevol) || 0) + (Number(f(l).outrosCreditosICMS) || 0),
    debito: (l) =>
      (Number(f(l).icmsDebito) || 0) + (Number(f(l).icmsDebitoRemessas) || 0) + (Number(f(l).outrosDebitosICMS) || 0),
    saldoInicial: (l) => f(l).icmsSaldoInicial,
  };
}

/** Cadeia de ICMS de UMA filial. Saída do motor: [{mes, saldoAnt, credito, debito, recolher, transportar, temApur}] */
function apurarICMSFilialEmpresa(e, ano, cnpj) {
  return apurarSaldoEmpresa((e && e.lancamentos) || {}, ano, {}, leitorIcmsFilial(digitosCnpj(cnpj)));
}

function leitorIpiFilial(cnpj) {
  const f = (l) => (l.icmsFiliais && l.icmsFiliais[cnpj]) || {};
  return {
    credito: (l) => Number(f(l).creditoIPI) || 0,
    debito: (l) => Number(f(l).debitoIPI) || 0,
    saldoInicial: (l) => f(l).ipiSaldoInicial,
  };
}

/** Cadeia de IPI de UMA filial (fase 14). Mesma saída do motor. */
function apurarIPIFilialEmpresa(e, ano, cnpj) {
  return apurarSaldoEmpresa((e && e.lancamentos) || {}, ano, {}, leitorIpiFilial(digitosCnpj(cnpj)));
}

/* Valor de um campo por estabelecimento: '' = matriz (topo do lançamento),
   CNPJ = filial, TODOS_ESTABS = matriz + todas as filiais. */
function valorEstab(lanc, est, campo, cnpjsFiliais) {
  const l = lanc || {};
  const daFilial = (c) => Number(((l.icmsFiliais || {})[digitosCnpj(c)] || {})[campo]) || 0;
  if (!est) return Number(l[campo]) || 0;
  if (est !== TODOS_ESTABS) return daFilial(est);
  return (cnpjsFiliais || []).reduce((s, c) => s + daFilial(c), Number(l[campo]) || 0);
}

/* "Ver todas": soma, mês a mês, as apurações de cada estabelecimento. */
function somarApuracoes(apuracoes) {
  const campos = ['saldoAnt', 'credito', 'debito', 'recolher', 'transportar'];
  return [...Array(12)].map((_, mes) => {
    const r = { mes, temApur: false };
    for (const k of campos) r[k] = 0;
    for (const ap of apuracoes || []) {
      const x = (ap && ap[mes]) || {};
      for (const k of campos) r[k] += Number(x[k]) || 0;
      r.temApur = r.temApur || !!x.temApur;
    }
    return r;
  });
}

/* Filial digitada no Cadastro. Devolve '' se pode incluir, ou o motivo. */
function validarFilialManual(cnpjEmpresa, filiais, cnpjDigitado) {
  const d = digitosCnpj(cnpjDigitado);
  if (d.length !== 14 || !cnpjDvOk(d)) return 'CNPJ inválido.';
  const c = classificarCnpjDoc(cnpjEmpresa, d);
  if (c === 'sem-cnpj-empresa') return 'Cadastre o CNPJ da empresa antes de incluir filial.';
  if (c === 'raiz-diferente') return 'A filial precisa ter a mesma raiz (8 primeiros dígitos) do CNPJ da empresa.';
  if (c === 'matriz') return 'Esse é o CNPJ da própria empresa.';
  if ((filiais || []).some((f) => f && f.cnpj === d)) return 'Essa filial já está cadastrada.';
  return '';
}

/* Filial incluída à mão: nos meses ABERTOS que já têm Acumulador ou EFD
   desse CNPJ (importados quando ele ainda não era filial, e por isso somados
   na matriz) a parte dele é separada. Mês fechado não muda. `cnpjsFiliais`
   já inclui a filial nova. Devolve as chaves 'AAAA-MM' alteradas. */
function separarFilialNosMesesAbertos(lancamentos, cnpj, cnpjsFiliais) {
  const d = digitosCnpj(cnpj);
  const alteradas = [];
  for (const [chave, l] of Object.entries(lancamentos || {})) {
    if (!l || (l.fechamento && l.fechamento.fechado)) continue;
    const g = l.grupo || {};
    const acum = g.acumulador && g.acumulador[d];
    const efd = g.efdpiscofins && g.efdpiscofins[d];
    if (!acum && !efd) continue;
    if (acum) {
      registrarFotoFilial(l, d, acum, CAMPOS_ICMS_ESTAB);
      Object.assign(l, somarDaMatriz(g.acumulador, cnpjsFiliais, CAMPOS_ICMS_ESTAB));
    }
    if (efd) {
      registrarFotoFilial(l, d, efd, CAMPOS_PISCOFINS_ESTAB);
      Object.assign(l, somarDaMatriz(g.efdpiscofins, cnpjsFiliais, CAMPOS_PISCOFINS_ESTAB));
    }
    alteradas.push(chave);
  }
  return alteradas;
}

/* Só dá para remover filial sem nenhum valor — digitado ou importado. */
function filialTemValor(lancamentos, cnpj) {
  const d = digitosCnpj(cnpj);
  return Object.values(lancamentos || {}).some((l) => {
    if (!l) return false;
    const f = l.icmsFiliais && l.icmsFiliais[d];
    if (f && Object.values(f).some((v) => Number(v))) return true;
    return Object.values(l.grupo || {}).some((porCnpj) => porCnpj && porCnpj[d]);
  });
}

/* Sem crédito, débito e saldo em nenhum mês do ano. */
function filialSemMovimento(apuracaoAno) {
  return !(apuracaoAno || []).some(
    (r) => r.temApur || Number(r.saldoAnt) || Number(r.transportar) || Number(r.recolher),
  );
}
