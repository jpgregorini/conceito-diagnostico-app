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
function somarIcmsDaMatriz(grupoAcumulador, cnpjsFiliais) {
  const filiais = new Set((cnpjsFiliais || []).map(digitosCnpj));
  const soma = {};
  for (const k of CAMPOS_ICMS_ESTAB) soma[k] = 0;
  for (const [chave, foto] of Object.entries(grupoAcumulador || {})) {
    if (filiais.has(chave)) continue;
    for (const k of CAMPOS_ICMS_ESTAB) soma[k] += Number(foto && foto[k]) || 0;
  }
  return soma;
}

/* Grava a foto de ICMS da filial no lançamento. Reimportar substitui só os
   4 campos importados; ajustes manuais e saldo inicial digitados ficam. */
function registrarIcmsFilial(lanc, cnpjDoc, foto) {
  const cnpj = digitosCnpj(cnpjDoc);
  const atual = (lanc.icmsFiliais && lanc.icmsFiliais[cnpj]) || {};
  const novo = Object.assign({}, atual);
  for (const k of CAMPOS_ICMS_ESTAB) novo[k] = Number(foto && foto[k]) || 0;
  lanc.icmsFiliais = Object.assign({}, lanc.icmsFiliais, { [cnpj]: novo });
  return lanc;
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

/* Sem crédito, débito e saldo em nenhum mês do ano. */
function filialSemMovimento(apuracaoAno) {
  return !(apuracaoAno || []).some(
    (r) => r.temApur || Number(r.saldoAnt) || Number(r.transportar) || Number(r.recolher),
  );
}
