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

/* FASE 14 — "Ver todas" do seletor de CNPJ do ICMS. A fase 14 também separou
   PIS, COFINS e IPI por estabelecimento; a fase 15 (14/09/2026) desfez isso
   por decisão do escritório: só o ICMS é por filial, o resto soma na matriz. */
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

/** Cadeia de ICMS de UMA filial. Saída do motor: [{mes, saldoAnt, credito, debito, recolher, transportar, temApur}]
    FASE 15 — a implantação do Cadastro (`filiais[i].icmsImplantValor/Comp`) semeia a competência
    informada; o saldo credor inicial digitado no Lançamento daquele mês vence a implantação. */
function apurarICMSFilialEmpresa(e, ano, cnpj) {
  const d = digitosCnpj(cnpj);
  const lancs = (e && e.lancamentos) || {};
  const f = ((e && e.filiais) || []).find((x) => x && x.cnpj === d) || {};
  const lImp = f.icmsImplantComp && lancs[f.icmsImplantComp];
  const digitado = !!(lImp && Number(((lImp.icmsFiliais || {})[d] || {}).icmsSaldoInicial) > 0);
  const opts = f.icmsImplantComp && !digitado ? { implantComp: f.icmsImplantComp, implantValor: f.icmsImplantValor } : {};
  return apurarSaldoEmpresa(lancs, ano, opts, leitorIcmsFilial(d));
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

/* Filial incluída à mão: nos meses ABERTOS que já têm Acumulador desse CNPJ
   (importado quando ele ainda não era filial, e por isso somado na matriz) o
   ICMS dele é separado. Mês fechado não muda. `cnpjsFiliais` já inclui a
   filial nova. Devolve as chaves 'AAAA-MM' alteradas. */
function separarFilialNosMesesAbertos(lancamentos, cnpj, cnpjsFiliais) {
  const d = digitosCnpj(cnpj);
  const alteradas = [];
  for (const [chave, l] of Object.entries(lancamentos || {})) {
    if (!l || (l.fechamento && l.fechamento.fechado)) continue;
    const acum = l.grupo && l.grupo.acumulador && l.grupo.acumulador[d];
    if (!acum) continue;
    registrarFotoFilial(l, d, acum, CAMPOS_ICMS_ESTAB);
    Object.assign(l, somarDaMatriz(l.grupo.acumulador, cnpjsFiliais, CAMPOS_ICMS_ESTAB));
    alteradas.push(chave);
  }
  return alteradas;
}

/* A filial tem valor neste lançamento — digitado ou importado. */
function filialNoMes(l, d) {
  if (!l) return false;
  const f = l.icmsFiliais && l.icmsFiliais[d];
  if (f && Object.values(f).some((v) => Number(v))) return true;
  return Object.values(l.grupo || {}).some((porCnpj) => porCnpj && porCnpj[d]);
}

/* A filial tem algum valor, digitado ou importado, em qualquer mês. */
function filialTemValor(lancamentos, cnpj) {
  const d = digitosCnpj(cnpj);
  return Object.values(lancamentos || {}).some((l) => filialNoMes(l, d));
}

/* ---------- FASE 15 — editar e remover filial no Cadastro ---------- */

/* Chaves 'AAAA-MM' dos meses FECHADOS em que a filial tem valor. */
function mesesFechadosDaFilial(lancamentos, cnpj) {
  const d = digitosCnpj(cnpj);
  return Object.keys(lancamentos || {})
    .filter((k) => {
      const l = lancamentos[k];
      return l && l.fechamento && l.fechamento.fechado && filialNoMes(l, d);
    })
    .sort();
}

/* Algum PDF foi importado com este CNPJ (há foto dele no grupo de importação). */
function filialTemDocumento(lancamentos, cnpj) {
  const d = digitosCnpj(cnpj);
  return Object.values(lancamentos || {}).some(
    (l) => l && Object.values(l.grupo || {}).some((porCnpj) => porCnpj && porCnpj[d]),
  );
}

function rotuloMesesFilial(chaves) {
  return chaves.map((k) => k.slice(5) + '/' + k.slice(0, 4)).join(', ');
}

/* Editar filial: o nome sempre; o CNPJ só quando nenhum PDF foi importado com
   o número atual (o documento prova o CNPJ) e nenhum mês fechado tem valor
   dela. Os valores digitados nos meses abertos passam para o CNPJ novo.
   Devolve {erro} ou {filiais, alteradas}. */
function editarFilial(cnpjEmpresa, filiais, lancamentos, cnpjAtual, novo) {
  const atual = digitosCnpj(cnpjAtual);
  const lista = Array.isArray(filiais) ? filiais : [];
  const idx = lista.findIndex((f) => f && f.cnpj === atual);
  if (idx < 0) return { erro: 'Filial não encontrada.' };
  const apelido = String((novo && novo.apelido) || '').trim();
  if (apelido.length > 200) return { erro: 'O nome da filial pode ter até 200 caracteres.' };
  const cnpj = digitosCnpj(novo && novo.cnpj);
  const alteradas = [];
  if (cnpj !== atual) {
    const erro = validarFilialManual(cnpjEmpresa, lista.filter((_, i) => i !== idx), cnpj);
    if (erro) return { erro };
    if (filialTemDocumento(lancamentos, atual))
      return { erro: 'Essa filial tem PDF importado com o CNPJ atual, então o CNPJ não pode ser trocado. Se o cadastro está errado, remova a filial.' };
    const fechados = mesesFechadosDaFilial(lancamentos, atual);
    if (fechados.length)
      return { erro: 'A filial tem valores em mês fechado (' + rotuloMesesFilial(fechados) + '). Reabra o mês para trocar o CNPJ.' };
    for (const [chave, l] of Object.entries(lancamentos || {})) {
      if (!l || (l.fechamento && l.fechamento.fechado) || !l.icmsFiliais || !l.icmsFiliais[atual]) continue;
      const mapa = Object.assign({}, l.icmsFiliais);
      mapa[cnpj] = mapa[atual];
      delete mapa[atual];
      l.icmsFiliais = mapa;
      alteradas.push(chave);
    }
  }
  const nova = lista.slice();
  nova[idx] = Object.assign({}, lista[idx], { cnpj, apelido });
  nova.sort((a, b) => String(a.cnpj).localeCompare(String(b.cnpj)));
  return { filiais: nova, alteradas: alteradas.sort() };
}

/* Remover filial: apaga o ICMS dela e as importações dela nos meses ABERTOS e
   refaz as somas da matriz sem ela (faturamento, compras e o que mais o PDF
   dela somava). Mês fechado com valor dela trava. Devolve {erro} ou
   {filiais, alteradas}. */
function removerFilial(filiais, lancamentos, cnpj) {
  const d = digitosCnpj(cnpj);
  const fechados = mesesFechadosDaFilial(lancamentos, d);
  if (fechados.length)
    return { erro: 'A filial tem valores em mês fechado (' + rotuloMesesFilial(fechados) + '). Reabra o mês para remover.' };
  const restantes = (Array.isArray(filiais) ? filiais : []).filter((f) => f && f.cnpj !== d);
  const cnpjsRestantes = restantes.map((f) => f.cnpj);
  const alteradas = [];
  for (const [chave, l] of Object.entries(lancamentos || {})) {
    if (!l || (l.fechamento && l.fechamento.fechado)) continue;
    const temEntrada = !!(l.icmsFiliais && l.icmsFiliais[d]);
    const temFoto = Object.values(l.grupo || {}).some((porCnpj) => porCnpj && porCnpj[d]);
    if (!temEntrada && !temFoto) continue;
    if (temEntrada) {
      const mapa = Object.assign({}, l.icmsFiliais);
      delete mapa[d];
      l.icmsFiliais = mapa;
    }
    if (temFoto) {
      const grupo = Object.assign({}, l.grupo);
      for (const tipo of Object.keys(grupo)) {
        const g = grupo[tipo];
        if (!g || !g[d]) continue;
        const campos = Object.keys(g[d]);
        const resto = Object.assign({}, g);
        delete resto[d];
        grupo[tipo] = resto;
        for (const k of campos) l[k] = Object.values(resto).reduce((s, foto) => s + (Number(foto && foto[k]) || 0), 0);
        if (tipo === 'acumulador') Object.assign(l, somarDaMatriz(resto, cnpjsRestantes, CAMPOS_ICMS_ESTAB));
      }
      l.grupo = grupo;
    }
    alteradas.push(chave);
  }
  return { filiais: restantes, alteradas: alteradas.sort() };
}

/* Sem crédito, débito e saldo em nenhum mês do ano. */
function filialSemMovimento(apuracaoAno) {
  return !(apuracaoAno || []).some(
    (r) => r.temApur || Number(r.saldoAnt) || Number(r.transportar) || Number(r.recolher),
  );
}
