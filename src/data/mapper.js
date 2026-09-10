/* ============================================================
   FASE 05 · 5.2 — Conversão entre o modelo do app e as linhas do Postgres

   Fica isolado porque é onde mora a maior parte das armadilhas. As três
   que já custaram caro neste projeto:

   1. O CATCH-ALL DE CADASTRO. `empresas.cadastro` é `jsonb` e é tentador
      jogar nele "tudo que não é coluna". Só que `lancamentos` também não é
      coluna — e uma empresa com 5 anos de histórico viraria um único jsonb
      de centenas de KB, reescrito inteiro a cada gravação. Por isso existe
      NUNCA_NO_CADASTRO, e por isso ele é uma lista explícita.

   2. A CONVENÇÃO DE MÊS. O app indexa lançamento por chave `'AAAA-MM'` com
      mês 1-BASED (`keyMes`). A coluna `lancamentos.mes` é 0-BASED
      (`check (mes between 0 and 11)`). Errar isso desloca o ano inteiro em
      um mês e ninguém percebe até dezembro virar janeiro do ano seguinte.
      A conversão existe em UM lugar só: `compChave` / `compDeChave`.

   3. OS DOIS FORMATOS DE LANÇAMENTO. Simples Nacional usa `receitas`,
      `outrasDespesas`, `inssProLabore`. Demais Regimes usa `receita`,
      `outrasDespesas2/3`, `inssPatronal`. Não há discriminador no dado — o
      formato só é inferível pelo `regimeFiscal` da EMPRESA. A gravação
      passa a carimbar `dados.regime`, para que a leitura não precise
      adivinhar pelo conteúdo do jsonb.
   ============================================================ */

/* ---------- Competência ---------- */

/* mês 0-based (0=Janeiro) → chave do app 'AAAA-MM' 1-based. */
function compChave(ano, mes) {
  return ano + '-' + String(mes + 1).padStart(2, '0');
}

/* chave do app 'AAAA-MM' → { ano, mes } com mês 0-based, como a coluna.
   Devolve null para chave malformada em vez de produzir NaN silencioso: um
   NaN aqui viraria `mes: null` no INSERT e estouraria o check constraint
   com uma mensagem que não ajuda ninguém. */
function compDeChave(chave) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(chave || ''));
  if (!m) return null;
  const ano = +m[1];
  const mes = +m[2] - 1;
  if (mes < 0 || mes > 11) return null;
  return { ano, mes };
}

/* ---------- Identificadores (5.4) ---------- */

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/* Os ids legados são `'e'+base36` (C3). Rejeitar ANTES do round-trip é o que
   transforma "todo upsert falha em silêncio" em "esta empresa é de uma base
   antiga e precisa da migração da fase 07". */
function ehUUID(v) {
  return typeof v === 'string' && RE_UUID.test(v);
}

/* ---------- Empresa ---------- */

/* Coluna dedicada ↔ campo do app. O que NÃO está aqui e não está em
   NUNCA_NO_CADASTRO vai para o jsonb `cadastro`. */
const COLUNAS_EMPRESA = [
  ['codigo', 'codigo'],
  ['razaoSocial', 'razao_social'],
  ['cnpj', 'cnpj'],
  ['regimeFiscal', 'regime_fiscal'],
  ['responsavel', 'responsavel_nome'],
  ['ativo', 'ativo'],
  ['metaComprasPct', 'meta_compras_pct'],
];

/* O que jamais entra no jsonb `cadastro`, mesmo sendo "campo do app que não
   é coluna". Cada um por um motivo diferente — por isso a lista é comentada
   e não um `if` esperto. */
const NUNCA_NO_CADASTRO = [
  'id', //         é a chave primária, não conteúdo
  'lancamentos', //  é OUTRA TABELA. Ver armadilha 1 no cabeçalho.
  'atualizado_em', // token de versão (5.6), não dado de cadastro
  'criado_em',
  'excluido_em',
  '_versao', //     idem, no nome que o app usa
];

/* Campos de cadastro que o app conhece. Serve de documentação e de ordem
   estável no jsonb; campos desconhecidos ainda assim são preservados (ver
   `empresaToRow`), porque perder dado em silêncio é pior do que carregar um
   campo a mais. */
const CADASTRO_EMPRESA = [
  'ie',
  'im',
  'cnae',
  'ramo',
  'endereco',
  'dataAbertura',
  'tipoJuridico',
  'capitalSocial',
  'socios',
  'icmsImplantValor',
  'icmsImplantComp',
  // FASE 13 · bloco C — implantação do saldo credor de IPI (Lucro Real)
  'ipiImplantValor',
  'ipiImplantComp',
  // FASE 13 · bloco D — parâmetros do Lucro Presumido
  'presuncaoIrpj',
  'presuncaoCsll',
  'lc224APartirDe',
];

function empresaToRow(e) {
  const row = { id: e.id };
  for (const [app, col] of COLUNAS_EMPRESA) row[col] = e[app];

  /* Normalização das colunas tipadas. O Postgres não aceita `''` em
     `numeric` nem `undefined` em `boolean` — e o app produz os dois. */
  row.razao_social = String(row.razao_social == null ? '' : row.razao_social);
  row.ativo = e.ativo !== false;
  /* `Number('')` é 0, não NaN: sem tratar a string vazia, um campo em
     branco viraria meta 0% e o app passaria a acusar desvio de compras em
     toda empresa recém-cadastrada. */
  row.meta_compras_pct =
    e.metaComprasPct === '' || e.metaComprasPct == null ? 0.5 : Number(e.metaComprasPct);
  if (!isFinite(row.meta_compras_pct)) row.meta_compras_pct = 0.5;
  if (!row.regime_fiscal) row.regime_fiscal = 'Simples Nacional';

  /* Catch-all COM lista de exclusão explícita. A ordem é: campos conhecidos
     primeiro, depois os desconhecidos. */
  const colunas = COLUNAS_EMPRESA.map(([app]) => app);
  const cadastro = {};
  for (const k of CADASTRO_EMPRESA) if (e[k] !== undefined) cadastro[k] = e[k];
  for (const k of Object.keys(e)) {
    if (cadastro[k] !== undefined) continue;
    if (colunas.indexOf(k) >= 0) continue;
    if (NUNCA_NO_CADASTRO.indexOf(k) >= 0) continue;
    if (e[k] === undefined) continue;
    cadastro[k] = e[k];
  }
  row.cadastro = cadastro;
  return row;
}

function rowToEmpresa(row) {
  /* O jsonb entra primeiro e as colunas sobrescrevem. Se um `cadastro`
     antigo carregar um `razaoSocial` de quando o campo não era coluna, a
     COLUNA é que vale — senão a base teria duas verdades e a mais velha
     ganharia. */
  const e = {};
  const cadastro = row.cadastro && typeof row.cadastro === 'object' ? row.cadastro : {};
  for (const k of Object.keys(cadastro)) {
    if (NUNCA_NO_CADASTRO.indexOf(k) >= 0) continue; // jsonb envenenado não reintroduz lancamentos
    e[k] = cadastro[k];
  }
  e.id = row.id;
  for (const [app, col] of COLUNAS_EMPRESA) e[app] = row[col];

  /* Defaults que `migrarDB()` garantia no modelo antigo. Mantidos aqui para
     que uma linha vinda do banco chegue à tela no mesmo formato de sempre. */
  if (e.codigo == null) e.codigo = '';
  if (e.responsavel == null) e.responsavel = '';
  e.ativo = row.ativo !== false;
  e.metaComprasPct = row.meta_compras_pct == null ? 0.5 : Number(row.meta_compras_pct);
  if (!Array.isArray(e.socios)) e.socios = [];
  e.lancamentos = {}; //  preenchido pelo repo, nunca pelo jsonb
  e._versao = row.atualizado_em || null; //  token de concorrência (5.6)
  return e;
}

/* ---------- Lançamento ---------- */

/* Campos DERIVADOS da apuração de ICMS. Não são dado de entrada: são saída
   de `apurarICMSAno` (5.8) e são recalculados a cada carga. Persistir isso
   é o que fazia o app gravar durante o render. */
const DERIVADOS_LANCAMENTO = ['icmsSaldoAnt', 'icmsTransportar', 'icmsRecolher', 'temApurICMS'];

/* Metadados que o repo pendura no objeto em memória. São COLUNA, não
   conteúdo: `_id` é a chave primária, `_versao` é o carimbo de
   concorrência e `_snapshot` (6.1) são as alíquotas congeladas no
   fechamento. Sem esta lista eles entrariam no jsonb na segunda gravação
   — e a partir daí cada save carregaria a versão da vez anterior dentro do
   próprio dado. */
const META_LANCAMENTO = ['_id', '_versao', '_snapshot'];

/* Campos numéricos por formato. Existe para o mapper saber o que converter
   sem OLHAR o conteúdo do jsonb — ver armadilha 3 no cabeçalho. */
const CAMPOS_SIMPLES = [
  'receitas',
  'compras',
  'fopag',
  'fgts',
  'proLabore',
  'inssProLabore',
  'irrfProLabore',
  'simples',
  'aluguel',
  'outrasDespesas',
  'distribuicaoLucros',
  'valorDeclarado',
  'receitasCartao',
  'receitasNotasSaida',
  'receitaPix',
  'comprasForaEstado',
  'difalPago',
  'rbt12',
  'rbt12Proporcional',
  'plataformaVenda',
];

const CAMPOS_DEMAIS = [
  'receita',
  'cargaTributaria',
  'iss',
  'icms',
  'ipi',
  'cofins',
  'pis',
  'csll',
  'irpj',
  'compras',
  'fopag',
  'fgts',
  'proLabore',
  'inssPatronal',
  'aluguel',
  'distribuicaoLucros',
  'outrasDespesas2',
  'outrasDespesas3',
  'creditoICMSmes',
  'creditoIcmsRemDevol',
  'icmsDebito',
  'icmsDebitoRemessas',
  'outrosCreditosICMS',
  'outrosDebitosICMS',
  'creditoPIS',
  'creditoCOFINS',
  'creditoIPI',
  'debitoIPI', //  FASE 13 · bloco C — apuração de IPI do Lucro Real
  // FASE 13 · bloco D — base do Lucro Presumido
  'ipiVendas',
  'icmsStVendas',
  'icmsDevolVenda',
];

/* O regime da EMPRESA decide o formato. Nunca o conteúdo do lançamento. */
function formatoDoRegime(regimeFiscal) {
  const r = regimeFiscal || 'Simples Nacional';
  return r === 'Simples Nacional' || r === 'MEI' ? 'simples' : 'demais';
}

function camposNumericos(formato) {
  return formato === 'demais' ? CAMPOS_DEMAIS : CAMPOS_SIMPLES;
}

/**
 * @param {object} lanc      lançamento no formato do app
 * @param {object} ctx       { empresaId, ano, mes (0-based), regimeFiscal }
 */
function lancamentoToRow(lanc, ctx) {
  const l = lanc || {};
  const formato = formatoDoRegime(ctx.regimeFiscal);

  const dados = {};
  for (const k of Object.keys(l)) {
    if (k === 'fechamento') continue; //  vira coluna + log (fase 06)
    if (DERIVADOS_LANCAMENTO.indexOf(k) >= 0) continue; //  5.8: derivado não se persiste
    if (META_LANCAMENTO.indexOf(k) >= 0) continue; //  id e versão são coluna, não conteúdo
    dados[k] = l[k];
  }
  /* Números chegam do formulário como string com vírgula em alguns
     caminhos; `parseNum` já roda antes, mas backup restaurado e PDF podem
     trazer string. Normalizar aqui evita `"1.234,56"` num campo que o DRE
     vai somar. */
  for (const k of camposNumericos(formato)) {
    if (dados[k] === undefined || dados[k] === '') continue;
    const n = Number(dados[k]);
    if (isFinite(n)) dados[k] = n;
  }
  /* O discriminador que o dado original não tinha. */
  dados.regime = formato;

  const f = l.fechamento || {};
  /* 6.2 — a trilha SAIU do jsonb: quem a guarda agora é `fechamento_log`,
     escrito só pelas funções do servidor. Um log dentro do próprio dado que
     ele deveria auditar nunca teve como provar nada.
     `logLegado` é o que já estava gravado em bases anteriores. É devolvido
     ao jsonb sem ser tocado — nunca cresce, nunca é criado vazio, e some
     apagá-lo seria destruir histórico numa migração de formato. */
  if (Array.isArray(f.logLegado) && f.logLegado.length) dados.fechamentoLog = f.logLegado;
  else delete dados.fechamentoLog;

  /* 6.5 — `fechado`, `fechado_em`, `fechado_por` e `tributos_snapshot` NÃO
     saem daqui. O estado de fechamento passou a mudar só por
     `fechar_competencia()` / `reabrir_competencia()`, e a trigger
     `lanc_protege_fechado` recusa qualquer UPDATE que mexa neles por fora —
     mandá-los faria toda gravação de mês fechado ser recusada. */
  return {
    empresa_id: ctx.empresaId,
    ano: ctx.ano,
    mes: ctx.mes,
    dados,
  };
}

function rowToLancamento(row) {
  const dados = row.dados && typeof row.dados === 'object' ? row.dados : {};
  const l = {};
  for (const k of Object.keys(dados)) {
    if (k === 'fechamentoLog' || k === 'regime') continue;
    /* Defesa contra jsonb de bases gravadas antes desta correção: nem o id
       nem a versão podem vir de dentro do dado. */
    if (META_LANCAMENTO.indexOf(k) >= 0) continue;
    l[k] = dados[k];
  }
  /* Colunas mandam sobre o jsonb, mesma regra da empresa. O `fechamento` é
     remontado no formato que as telas esperam. */
  if (row.fechado || row.fechado_em || row.fechado_por || dados.fechamentoLog) {
    l.fechamento = {
      fechado: !!row.fechado,
      em: row.fechado_em || undefined,
      por: row.fechado_por || undefined,
      /* 6.2 — a trilha VIVA vem de `fechamento_log`, carregada sob demanda
         pela tela de histórico. O que sobrou aqui é o que bases antigas
         gravaram no jsonb, preservado sob outro nome para não se misturar
         com a trilha do servidor nem ser reescrito por engano. */
      logLegado: Array.isArray(dados.fechamentoLog) ? dados.fechamentoLog : undefined,
    };
  }
  l._id = row.id;
  l._versao = row.atualizado_em || null;
  /* 6.1 — alíquotas congeladas no fechamento. `null` significa competência
     fechada ANTES da fase 06: a tela marca "sem snapshot" em vez de fingir
     que o número histórico é reproduzível. */
  l._snapshot = Array.isArray(row.tributos_snapshot) ? row.tributos_snapshot : null;
  return l;
}

/* Devolve `{ chave, lancamento }` já com a chave do app, para quem monta
   `empresa.lancamentos`. Concentra a conversão de mês num lugar só. */
function rowToLancamentoEntrada(row) {
  return { chave: compChave(row.ano, row.mes), lancamento: rowToLancamento(row) };
}
