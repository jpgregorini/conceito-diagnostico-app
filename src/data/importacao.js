/* ============================================================
   FASE 07 · 7.1 a 7.3 — Leitura, normalização e relatório de origem

   Esta é a fase em que o dado do contador sai do `localStorage` dele e vem
   para a Supabase. Não há "tentar de novo depois": se algo se perder aqui,
   perde-se o histórico do escritório.

   O arquivo é PURO de propósito. Ele não fala com o banco, não toca no DOM
   e não faz rede. Quem grava é `importar_backup()`, no servidor, dentro de
   uma transação. O que mora aqui é o que precisa ser conferível fora do
   navegador:

     - a normalização (as mesmas regras do `migrarDB()` do app);
     - o relatório de ORIGEM (contagens e somatórios lidos do arquivo);
     - os avisos que o contador precisa ler antes de autorizar.

   O relatório de DESTINO é calculado pelo servidor, por SQL, sobre as
   linhas realmente gravadas. Os dois são comparados na paridade (7.5). Se
   os dois lados fossem calculados pelo mesmo código, a paridade não provaria
   nada — provaria só que o código concorda consigo mesmo.
   ============================================================ */

/* Anos fora disto são erro de digitação ou lixo de estrutura, não histórico:
   o escritório não tem lançamento de 1899 nem de 2190. Reprovar é melhor do
   que importar uma competência que nunca vai aparecer em relatório nenhum. */
const ANO_MIN = 1990;
const ANO_MAX = 2100;

/* O campo de receita bruta tem nome diferente nos dois formatos. É o número
   que o contador confere na paridade, então a escolha do campo não pode ser
   "o que estiver preenchido" — é o formato da EMPRESA que manda, mesma regra
   do mapper. */
function receitaBrutaDoLancamento(lanc, formato) {
  const l = lanc || {};
  const v = formato === 'demais' ? l.receita : l.receitas;
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

/* ---------- 7.1 · normalização ---------- */

/**
 * As mesmas regras do `migrarDB()` de `app.js`, aplicadas ao arquivo ANTES
 * de ele virar payload. Sem isto, uma base antiga entraria crua na Supabase
 * e o defeito viajaria junto — com a diferença de que lá ele passa a ser
 * compartilhado por 15 pessoas.
 *
 * O que NÃO é feito aqui: recalcular a apuração de ICMS. Desde a 5.8 os
 * derivados (`icmsSaldoAnt`, `icmsTransportar`, `temApurICMS`) vivem só em
 * memória e são recalculados a cada carga. Persistir isso na importação
 * gravaria número derivado no banco — exatamente o que a fase anterior
 * removeu.
 *
 * Também SEPARA as competências ilegíveis. A chave `AAAA-MM` malformada
 * (`2026-13`) e o ano implausível (`1899-01`) não podem virar linha: o mês
 * 0-based da coluna sairia errado e o `check (mes between 0 and 11)`
 * recusaria a transação inteira. Mas também não podem REPROVAR o arquivo —
 * o risco declarado na fase é exatamente esse, um validador estrito demais
 * devolvendo cinco anos de base para quem não pode consertá-los no meio da
 * janela de corte.
 *
 * Elas saem de `lancamentos` e vão para `_ilegiveis`, no topo. Ficam fora
 * do payload, mas aparecem NOMEADAS no relatório, uma a uma: nada é
 * descartado em silêncio, e o contador decide se corrige antes ou se segue
 * sem elas. `_ilegiveis` fica na raiz, e não dentro da empresa, para não
 * ser varrido pelo catch-all de `empresaToRow` e acabar no jsonb.
 *
 * Devolve uma CÓPIA. O arquivo do contador não é alterado.
 */
function normalizarBackup(d) {
  const orig = d && typeof d === 'object' ? d : {};
  const base = JSON.parse(JSON.stringify(orig));
  base.empresas = Array.isArray(base.empresas) ? base.empresas : [];
  base._ilegiveis = [];

  for (const e of base.empresas) {
    if (e.codigo === undefined) e.codigo = '';
    if (e.responsavel === undefined) e.responsavel = '';
    if (e.ativo === undefined) e.ativo = true;
    if (!e.lancamentos || typeof e.lancamentos !== 'object') e.lancamentos = {};

    for (const chave of Object.keys(e.lancamentos)) {
      const c = compDeChave(chave);
      const rotulo = String(e.razaoSocial || '').trim() || e.codigo || e.id || '(sem nome)';
      if (!c) {
        base._ilegiveis.push({
          empresa: String(rotulo),
          chave: String(chave),
          motivo: 'a competência não é AAAA-MM com mês de 01 a 12',
        });
        delete e.lancamentos[chave];
        continue;
      }
      if (c.ano < ANO_MIN || c.ano > ANO_MAX) {
        base._ilegiveis.push({
          empresa: String(rotulo),
          chave: String(chave),
          motivo: `ano fora da faixa aceita (${ANO_MIN} a ${ANO_MAX})`,
        });
        delete e.lancamentos[chave];
        continue;
      }
      const l = e.lancamentos[chave];
      if (!l || typeof l !== 'object') continue;
      /* Migração de ICMS do app: `creditoICMS` era o total das entradas;
         passou a ser `creditoICMSmes`, o operacional (total − remessas e
         devoluções). Converter aqui é o que impede a mesma competência de
         apurar um valor no app antigo e outro no novo. */
      if (l.creditoICMSmes == null && l.creditoICMS != null) {
        l.creditoICMSmes = Math.max(
          0,
          (Number(l.creditoICMS) || 0) - (Number(l.creditoIcmsRemDevol) || 0)
        );
        delete l.creditoICMS;
      }
    }
  }
  if (!base.config || typeof base.config !== 'object') base.config = {};
  /* Sem semente local de alíquota (5.7/A1): a tabela vigente é do servidor.
     Um default aqui faria a importação plantar alíquota que ninguém aprovou. */
  if (!Array.isArray(base.config.impostos)) base.config.impostos = [];
  return base;
}

/* ---------- 7.1 · validação específica de migração ---------- */

/**
 * A validação que REPROVA o arquivo. Recebe o backup já NORMALIZADO — as
 * competências ilegíveis já saíram e viraram aviso, e por isso o validador
 * da fase 02 pode ser aplicado inteiro sem transformar uma chave torta em
 * recusa do histórico do escritório.
 *
 * O que ainda reprova é o que não dá para reportar e seguir: estrutura que
 * não é um backup, id de empresa com caractere capaz de fechar um atributo
 * (C4), campo numérico com texto onde o DRE vai somar. Nesses casos a
 * mensagem nomeia o campo — o contador conserta no app antigo e exporta de
 * novo.
 *
 * Devolve `{ok:true}` ou `{ok:false, campo, motivo}`, no mesmo contrato.
 */
function validarParaImportar(d, opcoes) {
  return validarBackup(d, opcoes);
}

/* ---------- 7.3 · avisos ---------- */

/**
 * O que não impede a importação mas o contador tem de ver antes de
 * autorizar. Aviso não é erro: reprovar o arquivo inteiro porque uma
 * empresa está sem razão social devolveria o problema para quem não pode
 * resolvê-lo no meio da janela de corte.
 *
 * `cnpj_duplicado` merece atenção especial e mesmo assim NÃO bloqueia. O
 * índice de CNPJ da fase 04 foi criado sem `unique` justamente esperando
 * esta fase: a base real pode já ter duplicatas, matriz e filial dividem a
 * raiz, e o débito 1.5 registra que o app não modela grupo. Decidir aqui o
 * que fazer com duas empresas de mesmo CNPJ seria decidir regra de negócio
 * por conta própria. O relatório mostra quais são; quem resolve é o
 * contador.
 */
function avisosDaImportacao(d) {
  const empresas = (d && d.empresas) || [];
  const avisos = [];
  const porCnpj = new Map();

  for (let i = 0; i < empresas.length; i++) {
    const e = empresas[i] || {};
    const nome = String(e.razaoSocial || '').trim();
    const rotulo = nome || e.codigo || e.id || `empresas[${i}]`;

    if (!nome)
      avisos.push({
        tipo: 'empresa_sem_razao_social',
        empresa: String(rotulo),
        detalhe: 'a empresa vai entrar sem nome; ela aparece na lista como vazia',
      });

    const cnpj = String(e.cnpj || '').replace(/\D/g, '');
    if (cnpj) {
      if (!porCnpj.has(cnpj)) porCnpj.set(cnpj, []);
      porCnpj.get(cnpj).push(String(rotulo));
    }

  }

  /* As competências que a normalização separou. Cada uma nomeada: uma
     contagem ("3 competências ignoradas") não diz a ninguém o que
     conferir. */
  for (const x of (d && d._ilegiveis) || [])
    avisos.push({
      tipo: 'competencia_invalida',
      empresa: String(x.empresa),
      detalhe: `a competência "${x.chave}" NÃO será importada — ${x.motivo}`,
    });

  for (const [cnpj, quais] of porCnpj) {
    if (quais.length < 2) continue;
    avisos.push({
      tipo: 'cnpj_duplicado',
      empresa: quais.join(', '),
      detalhe:
        `${quais.length} empresas com o mesmo CNPJ ${cnpj}. Elas entram como empresas SEPARADAS, ` +
        'como já estão hoje na versão local. Se forem matriz e filial da mesma empresa, ' +
        'resolva no arquivo antes de importar — o sistema não junta as duas sozinho.',
    });
  }
  return avisos;
}

/* ---------- 7.3 · relatório de origem ---------- */

/**
 * O retrato do ARQUIVO, calculado sem tocar no banco. É a metade "origem"
 * da paridade da 7.5, e é o que o contador lê para reconhecer a própria
 * base: se o total de empresas ou a receita de um ano não baterem com o que
 * ele espera, o problema está no backup e não adianta importar.
 *
 * `receitaPorAno` é somado em CENTAVOS inteiros. Somar 4 mil floats de
 * receita acumula erro de ponto flutuante, e a paridade compara com um
 * `sum(numeric)` do Postgres, que não tem esse erro — a comparação
 * reprovaria por um centavo que não existe em lugar nenhum.
 */
function relatorioOrigem(d) {
  const empresas = (d && d.empresas) || [];
  const r = {
    empresas: empresas.length,
    lancamentos: 0,
    lancamentosPorAno: {},
    empresasPorRegime: {},
    competenciasFechadas: 0,
    receitaPorAnoCentavos: {},
    /* Quantas ficaram de fora — as mesmas que os avisos nomeiam. Aparece em
       vermelho na tela: importação que deixa dado para trás sem dizer é
       exatamente o que esta fase existe para não fazer. */
    competenciasIgnoradas: ((d && d._ilegiveis) || []).length,
  };

  for (const e of empresas) {
    const regime = e.regimeFiscal || 'Simples Nacional';
    r.empresasPorRegime[regime] = (r.empresasPorRegime[regime] || 0) + 1;
    const formato = formatoDoRegime(regime);

    const lanc = e.lancamentos || {};
    for (const chave of Object.keys(lanc)) {
      const c = compDeChave(chave);
      if (!c) continue; //  já separada pela normalização; contada acima
      const l = lanc[chave] || {};
      r.lancamentos++;
      r.lancamentosPorAno[c.ano] = (r.lancamentosPorAno[c.ano] || 0) + 1;
      if (l.fechamento && l.fechamento.fechado) r.competenciasFechadas++;
      const centavos = Math.round(receitaBrutaDoLancamento(l, formato) * 100);
      r.receitaPorAnoCentavos[c.ano] = (r.receitaPorAnoCentavos[c.ano] || 0) + centavos;
    }
  }
  return r;
}

/* ---------- 7.2 · payload ---------- */

/**
 * Converte o backup normalizado no que a função do servidor espera.
 *
 * A conversão de campo é a do MAPPER, não uma segunda cópia dela. É o que
 * garante que uma empresa importada leia de volta idêntica a uma empresa
 * cadastrada pela tela — se houvesse duas conversões, a diferença entre
 * elas só apareceria meses depois, num campo que ninguém abre.
 *
 * O `id` novo NÃO é gerado aqui. Ele é derivado do `id_legado` pelo
 * servidor, de forma determinística: rodar a importação duas vezes produz
 * os mesmos UUIDs, e a segunda rodada não duplica nada porque esbarra na
 * própria chave primária. Idempotência por construção, e não por uma
 * tabela de controle que alguém pode esquecer de limpar.
 *
 * O estado de fechamento VIAJA (`fechado`, `fechado_em`, `fechado_por`).
 * Na gravação do dia a dia ele é proibido — a trigger `lanc_protege_fechado`
 * recusa. Na importação ele é obrigatório: um mês fechado que chega aberto
 * é um mês que qualquer pessoa pode alterar sem trilha. Quem concilia isso
 * é `importar_backup()`, que roda com o sinal de transação da fase 06.
 */
function montarPayloadImportacao(d) {
  const empresas = (d && d.empresas) || [];
  const saida = [];

  for (const e of empresas) {
    const row = empresaToRow(e);
    /* `id` sai: o legado vira `id_legado` (7.2, critério 4 — rastreabilidade)
       e o novo é do servidor. Guardá-lo no `cadastro` é o que permite
       conferir depois de qual registro do arquivo veio cada empresa. */
    delete row.id;
    row.cadastro = Object.assign({}, row.cadastro, { id_legado: String(e.id) });

    const lancamentos = [];
    const mapa = e.lancamentos || {};
    for (const chave of Object.keys(mapa)) {
      const c = compDeChave(chave);
      if (!c) continue; //  já reportado como aviso; não vira linha
      const l = mapa[chave] || {};
      const linha = lancamentoToRow(l, {
        empresaId: null,
        ano: c.ano,
        mes: c.mes,
        regimeFiscal: e.regimeFiscal,
      });
      delete linha.empresa_id; //  o servidor resolve, pelo id derivado
      const f = l.fechamento || {};
      linha.fechado = !!f.fechado;
      linha.fechado_em = f.fechado ? f.em || null : null;
      linha.fechado_por = f.fechado ? f.por || null : null;
      lancamentos.push(linha);
    }

    saida.push({ id_legado: String(e.id), empresa: row, lancamentos });
  }
  return { versao: 1, empresas: saida };
}

/* ---------- 7.5 · paridade ---------- */

/**
 * Compara o relatório de ORIGEM (deste arquivo, em JavaScript, sobre o
 * backup) com o de DESTINO (do servidor, em SQL, sobre as linhas gravadas).
 *
 * Devolve a lista de divergências, cada uma nomeando o número dos dois
 * lados. Uma lista vazia é a única autorização para seguir — o plano é
 * explícito: "divergência é bug, não arredondamento".
 */
function compararParidade(origem, destino) {
  const o = origem || {};
  const d = destino || {};
  const div = [];
  const cmp = (o_, d_, o_v, d_v) => {
    if (Number(o_v || 0) !== Number(d_v || 0))
      div.push({ campo: o_, chave: d_, origem: Number(o_v || 0), destino: Number(d_v || 0) });
  };

  cmp('empresas', null, o.empresas, d.empresas);
  cmp('lancamentos', null, o.lancamentos, d.lancamentos);
  cmp('competenciasFechadas', null, o.competenciasFechadas, d.competenciasFechadas);

  const anos = new Set([
    ...Object.keys(o.lancamentosPorAno || {}),
    ...Object.keys(d.lancamentosPorAno || {}),
  ]);
  for (const ano of [...anos].sort())
    cmp('lancamentosPorAno', ano, (o.lancamentosPorAno || {})[ano], (d.lancamentosPorAno || {})[ano]);

  const anosR = new Set([
    ...Object.keys(o.receitaPorAnoCentavos || {}),
    ...Object.keys(d.receitaPorAnoCentavos || {}),
  ]);
  for (const ano of [...anosR].sort())
    cmp(
      'receitaPorAnoCentavos',
      ano,
      (o.receitaPorAnoCentavos || {})[ano],
      (d.receitaPorAnoCentavos || {})[ano]
    );

  return div;
}
