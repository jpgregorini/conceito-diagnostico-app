/* ============================================================
   FASE 05 · 5.3 — Repository

   ÚNICO lugar do código com `supa.from(...)`. Se amanhã a tabela mudar de
   nome ou o filtro de soft delete precisar de mais uma condição, muda aqui
   e em nenhum outro arquivo.

   Três decisões que valem ser lidas antes do código:

   HIDRATAÇÃO NO BOOT. O app renderiza de forma SÍNCRONA — `render()` monta
   HTML lendo `db.empresas` direto, em 48 pontos. Transformar cada leitura
   em `await` significaria reescrever as 12 telas. Em vez disso, `db` passa
   a ser um CACHE EM MEMÓRIA hidratado do servidor no login, e o que muda
   é a ESCRITA: nada mais é gravado por efeito colateral de render, e cada
   gravação é uma chamada explícita ao repo. A fonte da verdade é o
   servidor; o `localStorage` deixa de guardar dado de negócio.

   ESCRITA POR DELTA. O `save()` antigo reescrevia a base inteira. Aqui
   cada operação grava UMA linha: salvar um lançamento é 1 request, não
   2400. É o critério de saída 9 da fase.

   TRAVA OTIMISTA. Todo UPDATE é condicionado a `atualizado_em` igual ao
   que foi carregado. Zero linhas afetadas significa que outra pessoa
   gravou antes — e aí a resposta é avisar, nunca sobrescrever em silêncio.
   ============================================================ */

/* O PostgREST devolve no máximo 1000 linhas por request. Com 200 empresas
   × 12 meses × alguns anos isso é atingido de verdade — e o corte seria
   SILENCIOSO: o app simplesmente não veria os meses que faltaram. */
const PAGINA = 1000;

/* Cache de alíquotas por sessão (5.7). Invalidado ao salvar. */
let _tributos = null;

/* ---------- helpers ---------- */

function tabela(nome) {
  return supaCliente().from(nome);
}

/* Lê uma tabela inteira em páginas. */
async function lerPaginado(nome, montaConsulta, contexto) {
  const linhas = [];
  for (let inicio = 0; ; inicio += PAGINA) {
    const resposta = await montaConsulta(tabela(nome).select('*')).range(
      inicio,
      inicio + PAGINA - 1,
    );
    const pagina = exigirOk(resposta, contexto);
    if (!pagina || !pagina.length) break;
    linhas.push(...pagina);
    if (pagina.length < PAGINA) break;
  }
  return linhas;
}

/* 5.4 — nenhum id fora do formato chega ao banco. O erro do Postgres para
   `'eab12cd3'` num `uuid` é `invalid input syntax`, que não diz a ninguém o
   que fazer; esta mensagem diz. */
function exigirUUID(id, oQue) {
  if (ehUUID(id)) return id;
  throw new ErroDados(
    'O ' +
      (oQue || 'registro') +
      ' tem um identificador de formato antigo e não pode ser gravado no servidor. ' +
      'Ele precisa passar pela migração antes de ser usado.',
  );
}

/* Identificador novo. `crypto.randomUUID` existe em todo navegador com
   contexto seguro — e HTTPS já é requisito funcional do projeto. */
function novoId() {
  return crypto.randomUUID();
}

/* Zero linhas afetadas num UPDATE com filtro de versão = outra pessoa
   gravou antes. É o A6. */
function exigirUmaLinha(linhas, oQue) {
  if (linhas && linhas.length) return linhas[0];
  throw new ErroConflito(
    'Outro usuário alterou ' + (oQue || 'este registro') + ' enquanto você editava.',
  );
}

/* ---------- Empresas ---------- */

async function listarEmpresas() {
  const linhas = await lerPaginado(
    'empresas',
    (q) => q.is('excluido_em', null).order('codigo', { ascending: true }),
    'listar empresas',
  );
  return linhas.map(rowToEmpresa);
}

async function obterEmpresa(id) {
  exigirUUID(id, 'empresa');
  const resposta = await tabela('empresas')
    .select('*')
    .eq('id', id)
    .is('excluido_em', null)
    .maybeSingle();
  const row = exigirOk(resposta, 'obter empresa');
  return row ? rowToEmpresa(row) : null;
}

/**
 * Grava UMA empresa. Insere quando não tem versão carregada, atualiza com
 * trava otimista quando tem. Devolve a empresa com `_versao` renovada —
 * quem chamou precisa guardar, senão a próxima gravação acusa conflito
 * contra si mesma.
 */
async function salvarEmpresa(e) {
  exigirUUID(e.id, 'empresa');
  const row = empresaToRow(e);

  if (!e._versao) {
    const resposta = await tabela('empresas').insert(row).select();
    const linhas = exigirOk(resposta, 'inserir empresa');
    return rowToEmpresa(linhas[0]);
  }

  /* `atualizado_em` é mantido pela trigger `set_updated_at` (fase 03). Não
     mandamos o campo — mandar deixaria o cliente escolher a própria versão
     e a trava viraria decoração. */
  delete row.id;
  const resposta = await tabela('empresas')
    .update(row)
    .eq('id', e.id)
    .eq('atualizado_em', e._versao)
    .select();
  const linhas = exigirOk(resposta, 'atualizar empresa');
  return rowToEmpresa(exigirUmaLinha(linhas, 'esta empresa'));
}

/**
 * 5.5 (A5) — exclusão que funciona. Marca `excluido_em`; não apaga.
 * Preserva o histórico contábil, permite desfazer, e é o que impede a
 * empresa de ressuscitar no próximo carregamento como acontecia com o
 * sync upsert-only da variante.
 *
 * POR QUE RPC E NÃO UM UPDATE. Um `update({excluido_em})` direto é RECUSADO
 * pela RLS para o analista: a policy de SELECT dele é `excluido_em is null`,
 * e o Postgres não deixa um UPDATE produzir uma linha que o próprio autor
 * não enxergaria — devolve `42501: new row violates row-level security
 * policy`. Só o admin passava, por causa da policy `empresas_select_adm`.
 *
 * A migration 006 transformou a exclusão em função nomeada `security
 * definer`, que também derruba os lançamentos na MESMA transação. O texto
 * completo do problema está no cabeçalho de sql/006_exclusao.sql.
 */
async function excluirEmpresa(id, versao) {
  exigirUUID(id, 'empresa');
  const n = exigirOk(
    await supaCliente().rpc('excluir_empresa', { p_id: id, p_versao: versao || null }),
    'excluir empresa',
  );
  /* A função devolve 0 quando a versão informada não confere — o mesmo
     significado de "zero linhas afetadas" no update versionado. */
  if (!n) throw new ErroConflito('Outro usuário alterou esta empresa enquanto você editava.');
  return true;
}

/* Restaura uma empresa excluída, com os lançamentos. Só admin — quem
   enxerga linha excluída (policy `empresas_select_adm`) é quem tem como
   escolher o que restaurar. */
async function restaurarEmpresa(id) {
  exigirUUID(id, 'empresa');
  const n = exigirOk(
    await supaCliente().rpc('restaurar_empresa', { p_id: id }),
    'restaurar empresa',
  );
  if (!n) throw new ErroDados('Empresa não encontrada para restaurar.');
  return true;
}

/* ---------- Lançamentos ---------- */

async function listarLancamentos(empresaId, ano) {
  exigirUUID(empresaId, 'empresa');
  return lerPaginado(
    'lancamentos',
    (q) => {
      let c = q.eq('empresa_id', empresaId).is('excluido_em', null);
      if (ano != null) c = c.eq('ano', ano);
      return c.order('ano', { ascending: true }).order('mes', { ascending: true });
    },
    'listar lançamentos',
  ).then((linhas) => linhas.map(rowToLancamentoEntrada));
}

/* Todos os lançamentos vivos, de todas as empresas. É a consulta da
   hidratação — uma só, paginada, em vez de uma por empresa. */
async function listarTodosLancamentos() {
  return lerPaginado(
    'lancamentos',
    (q) => q.is('excluido_em', null).order('empresa_id').order('ano').order('mes'),
    'carregar lançamentos',
  );
}

/* Um lançamento sem conteúdo não vira linha. `aplicarApuracaoICMSEmMemoria`
   materializa os 12 meses do ano para a tela mostrar o saldo anterior de um
   mês vazio (comportamento antigo, preservado de propósito) — mas gravar
   isso encheria a base de linhas de nada. */
function lancamentoVazio(row, lanc) {
  /* 6.5 — `fechado` saiu da linha de gravação (o estado só muda pelas
     funções nomeadas), então a checagem passa a olhar o objeto em memória.
     Mês fechado nunca é "vazio": ele tem uma trilha atrás. */
  const f = (lanc || {}).fechamento;
  if (f && (f.fechado || f.em)) return false;
  for (const [k, v] of Object.entries(row.dados || {})) {
    if (k === 'regime' || k === 'presumidoParams') continue; //  discriminador e parâmetros congelados (13.D) não são conteúdo
    if (v === null || v === undefined || v === '' || v === 0) continue;
    if (Array.isArray(v) && !v.length) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length) continue; //  13: objeto aninhado vazio
    return false;
  }
  return true;
}

/**
 * Grava UMA competência. `lanc._versao` decide entre inserir e atualizar,
 * e a atualização é condicionada à versão — é aqui que o A6 é detectado.
 * Devolve o lançamento com `_id` e `_versao` renovados, ou null quando não
 * havia nada para gravar.
 */
async function salvarLancamento(empresa, ano, mes, lanc) {
  exigirUUID(empresa.id, 'empresa');
  const l = lanc || (empresa.lancamentos || {})[compChave(ano, mes)] || {};
  const row = lancamentoToRow(l, {
    empresaId: empresa.id,
    ano,
    mes,
    regimeFiscal: empresa.regimeFiscal,
  });

  if (!l._id) {
    if (lancamentoVazio(row, l)) return null;
    try {
      const linhas = exigirOk(
        await tabela('lancamentos').insert(row).select(),
        'inserir lançamento',
      );
      return rowToLancamento(linhas[0]);
    } catch (e) {
      /* `unique (empresa_id, ano, mes)`: outra pessoa criou ESTA competência
         entre a carga desta tela e agora. É conflito de edição, não erro de
         dado — a tela precisa oferecer recarregar, não "tente de novo". */
      if (e && e.causa && String(e.causa.code) === '23505')
        throw new ErroConflito('Outro usuário criou esta competência enquanto você editava.');
      throw e;
    }
  }

  delete row.empresa_id; //  imutável: mudar de empresa é outra operação
  const linhas = exigirOk(
    await tabela('lancamentos').update(row).eq('id', l._id).eq('atualizado_em', l._versao).select(),
    'atualizar lançamento',
  );
  return rowToLancamento(exigirUmaLinha(linhas, 'este lançamento'));
}

/* 5.5 — o mesmo para lançamento, e pelo mesmo motivo: `lanc_select` também
   filtra `excluido_em is null`. */
async function excluirLancamento(lanc) {
  if (!lanc || !lanc._id) return false;
  const n = exigirOk(
    await supaCliente().rpc('excluir_lancamento', {
      p_id: lanc._id,
      p_versao: lanc._versao || null,
    }),
    'excluir lançamento',
  );
  if (!n) throw new ErroConflito('Outro usuário alterou este lançamento enquanto você editava.');
  return true;
}

/* ---------- Fechamento (fase 06) ---------- */

/* Traduz o `erro` que as funções do servidor devolvem. Elas NÃO levantam
   exceção para conflito — devolvem `ok:false`, porque conflito de edição é
   desfecho previsto, não falha. Só o que é falha vira `throw`. */
function exigirFechamentoOk(resposta, oQue) {
  const r = resposta || {};
  if (r.ok) return r;
  if (r.erro === 'conflito')
    throw new ErroConflito('Outro usuário alterou esta competência enquanto você editava.');
  if (r.erro === 'nao_encontrado')
    throw new ErroDados('Esta competência não existe mais no servidor. Recarregue a página.');
  if (r.erro === 'ja_fechado')
    throw new ErroDados('Esta competência já foi fechada por outra pessoa. Recarregue a página.');
  if (r.erro === 'ja_aberto')
    throw new ErroDados('Esta competência já foi reaberta por outra pessoa. Recarregue a página.');
  throw new ErroDados('Não foi possível ' + (oQue || 'concluir') + '. Tente de novo.');
}

/**
 * 6.1 / 6.2 — fecha uma competência. Uma chamada só: o servidor muda o
 * estado, congela as alíquotas vigentes e grava a trilha na MESMA
 * transação. Não existe caminho em que o mês feche e o log não registre.
 *
 * Quem fecha vem de `auth.uid()` no servidor. O cliente não manda nome
 * nenhum — era isso que permitia fechar em nome de outra pessoa.
 */
async function fecharCompetencia(lanc) {
  if (!lanc || !lanc._id) throw new ErroDados('Grave o lançamento antes de fechar a competência.');
  const r = exigirFechamentoOk(
    exigirOk(
      await supaCliente().rpc('fechar_competencia', {
        p_lancamento_id: lanc._id,
        p_versao: lanc._versao || null,
      }),
      'fechar competência',
    ),
    'fechar a competência',
  );
  return {
    versao: r.versao || null,
    em: r.em || null,
    por: r.por || '',
    snapshot: Array.isArray(r.snapshot) ? r.snapshot : null,
  };
}

/* 6.3 — reabrir exige justificativa. A validação existe nos dois lados: aqui
   para não gastar um round-trip, e no servidor porque é lá que a regra vale. */
async function reabrirCompetencia(lanc, motivo) {
  if (!lanc || !lanc._id) throw new ErroDados('Esta competência ainda não existe no servidor.');
  const texto = String(motivo == null ? '' : motivo).trim();
  if (texto.length < 5)
    throw new ErroDados('Escreva o motivo da reabertura (pelo menos 5 caracteres).');
  const r = exigirFechamentoOk(
    exigirOk(
      await supaCliente().rpc('reabrir_competencia', {
        p_lancamento_id: lanc._id,
        p_motivo: texto,
        p_versao: lanc._versao || null,
      }),
      'reabrir competência',
    ),
    'reabrir a competência',
  );
  return { versao: r.versao || null, snapshot: Array.isArray(r.snapshot) ? r.snapshot : null };
}

/**
 * 6.4 — os últimos eventos da trilha, do mais recente para o mais antigo.
 *
 * Lê `fechamento_log` DIRETO, sem join com `lancamentos`: a competência e a
 * empresa estão denormalizadas na própria linha (007). Um join faria a
 * trilha herdar o filtro de soft delete da outra tabela, e o histórico de
 * uma empresa excluída sumiria do relatório — que é justamente quando
 * alguém vai querer consultá-lo.
 */
async function listarAuditoria(filtro) {
  const f = filtro || {};
  let consulta = tabela('fechamento_log')
    .select('id,lancamento_id,empresa_id,ano,mes,acao,em,por,por_id,motivo')
    .order('em', { ascending: false })
    .limit(Math.min(Number(f.limite) || 100, 500));
  if (f.empresaId) consulta = consulta.eq('empresa_id', exigirUUID(f.empresaId, 'empresa'));
  if (f.de) consulta = consulta.gte('em', f.de);
  if (f.ate) consulta = consulta.lte('em', f.ate);
  return exigirOk(await consulta, 'carregar auditoria') || [];
}

/* ---------- Tributos (5.7 / A1) ---------- */

/* Só as vigências ABERTAS. O histórico existe para o snapshot de
   fechamento da fase 06 — a tela de cadastro mostra o que vale hoje. */
async function listarTributos() {
  if (_tributos) return _tributos.map((t) => ({ ...t }));
  const linhas = exigirOk(
    await tabela('config_tributos')
      .select('nome,aliquota,vigencia_inicio')
      .is('vigencia_fim', null)
      .order('nome'),
    'carregar alíquotas',
  );
  _tributos = (linhas || []).map((r) => ({
    nome: r.nome,
    aliquota: Number(r.aliquota) || 0,
    _inicio: r.vigencia_inicio,
  }));
  return _tributos.map((t) => ({ ...t }));
}

function invalidarTributos() {
  _tributos = null;
}

/**
 * Grava a tabela de alíquotas. Alterar uma alíquota muda o DRE de TODAS as
 * empresas — por isso a RLS restringe a escrita a admin (policy
 * `config_tributos_write`), e por isso a alteração ENCERRA a vigência
 * anterior em vez de sobrescrevê-la: o passado continua explicável.
 */
async function salvarTributos(lista) {
  const hoje = new Date().toISOString().slice(0, 10);
  const atuais = await listarTributos();
  const novos = (lista || [])
    .filter((t) => t && String(t.nome || '').trim())
    .map((t) => ({ nome: String(t.nome).trim(), aliquota: Number(t.aliquota) || 0 }));

  const porNome = new Map(novos.map((t) => [t.nome, t]));
  const paraEncerrar = [];
  const paraGravar = [];

  for (const atual of atuais) {
    const novo = porNome.get(atual.nome);
    if (!novo) {
      paraEncerrar.push(atual); //  tributo removido da tabela
    } else if (novo.aliquota !== atual.aliquota && atual._inicio !== hoje) {
      paraEncerrar.push(atual); //  alíquota mudou: encerra a vigência de ontem
    }
  }
  for (const novo of novos) {
    const atual = atuais.find((a) => a.nome === novo.nome);
    if (!atual || novo.aliquota !== atual.aliquota) paraGravar.push(novo);
  }

  for (const t of paraEncerrar) {
    exigirOk(
      await tabela('config_tributos')
        .update({ vigencia_fim: hoje })
        .eq('nome', t.nome)
        .is('vigencia_fim', null),
      'encerrar vigência de ' + t.nome,
    );
  }
  if (paraGravar.length) {
    exigirOk(
      await tabela('config_tributos').upsert(
        paraGravar.map((t) => ({
          nome: t.nome,
          aliquota: t.aliquota,
          vigencia_inicio: hoje,
          vigencia_fim: null,
          criado_por: AUTH.id || null,
        })),
        { onConflict: 'nome,vigencia_inicio' },
      ),
      'gravar alíquotas',
    );
  }
  invalidarTributos();
  return listarTributos();
}

/* ---------- Hidratação ---------- */

/**
 * Carrega a base inteira do servidor para a memória. Três requests:
 * empresas, lançamentos e alíquotas — o "punhado de requisições" do
 * critério de saída 9, no lugar de uma por entidade.
 */
async function carregarBase() {
  /* Recarregar tem de trazer dado NOVO — inclusive alíquota alterada por um
     admin desde o login. Sem isto, a recarga após conflito devolveria a
     tabela em cache e o DRE continuaria com o número velho. */
  invalidarTributos();
  const [empresas, linhasLanc, impostos] = await Promise.all([
    listarEmpresas(),
    listarTodosLancamentos(),
    listarTributos(),
  ]);

  const porId = new Map(empresas.map((e) => [e.id, e]));
  for (const row of linhasLanc) {
    const e = porId.get(row.empresa_id);
    if (!e) continue; //  lançamento de empresa excluída: ignorado, não apagado
    const { chave, lancamento } = rowToLancamentoEntrada(row);
    e.lancamentos[chave] = lancamento;
  }
  return { empresas, config: { impostos } };
}

/* ---------- FASE 07 · migração ---------- */

/**
 * 7.3 e 7.4 — ensaio e importação, na mesma função nomeada do servidor.
 *
 * `dryRun` é o padrão de quem chama: a tela só passa `false` depois de o
 * operador ter visto o relatório e digitado a confirmação. O servidor
 * também tem o dry-run como padrão do parâmetro — uma chamada torta, sem
 * argumento, não pode ser a que grava.
 *
 * Uma requisição só, e uma transação só: o payload inteiro vai num corpo.
 * A alternativa — um request por empresa — não teria como voltar atrás no
 * meio, e é justamente o que o critério "ou entra tudo, ou não entra nada"
 * proíbe.
 */
async function importarBackup(payload, dryRun, arquivo) {
  const r = exigirOk(
    await supaCliente().rpc('importar_backup', {
      p_payload: payload,
      p_dry_run: dryRun !== false,
      p_arquivo: arquivo || null,
    }),
    dryRun !== false ? 'simular a importação' : 'importar o backup',
  );
  if (!r || typeof r !== 'object')
    throw new ErroDados('O servidor não devolveu o relatório da importação.');
  return r;
}

/** Histórico de importações. Só admin enxerga — a policy é quem decide. */
async function listarImportacoes(limite) {
  return (
    exigirOk(
      await tabela('import_log')
        .select('id,em,por,arquivo,dry_run,ok,resultado')
        .order('em', { ascending: false })
        .limit(Math.min(Number(limite) || 30, 200)),
      'carregar o histórico de importações',
    ) || []
  );
}
