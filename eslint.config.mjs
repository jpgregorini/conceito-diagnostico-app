// ESLint 9 usa flat config. O `.eslintrc.json` do plano virou este arquivo.
//
// FASE 01: o objetivo é PRODUZIR RELATÓRIO, não zerar erro. Correção em massa
// agora misturaria ruído com as mudanças reais das fases 02+.
import globals from 'globals';

// O build concatena src/security/*.js, src/auth/*.js e src/app.js num ÚNICO
// <script> clássico — na entrega isto tudo é um escopo só. O ESLint lê arquivo
// por arquivo e não sabe disso; sem estas listas, centenas de `no-undef` de
// mentira afogariam os erros que importam.
//
// Cada lista é o que UM arquivo exporta para os outros. Um arquivo nunca
// recebe a própria lista — isso produziria `no-redeclare`. A ordem de injeção
// está em scripts/build.mjs.
const ro = (nomes) => Object.fromEntries(nomes.map((n) => [n, 'readonly']));

const G_SECURITY = ro([
  'esc', 'escAttr', 'idValido', 'validarBackup', 'tamanhoAceitavel', 'LIMITE_BACKUP_BYTES',
  'snapshotAntesDeRestaurar', 'desfazerRestauracao', 'temSnapshot', 'descartarSnapshot',
]);
const G_AUTH_SESSION = {
  ...ro([
    'SENHA_MIN', 'INATIVIDADE_MS', 'PAPEIS', 'cliente',
    'traduzErro', 'getSession', 'signIn', 'signOut', 'requestPasswordReset',
    'updatePassword', 'senhaFraca', 'currentUser', 'marcarAtividade',
    'vigiarInatividade', 'pararVigilancia',
  ]),
  AUTH: 'writable',
};
const G_AUTH_GUARD = ro(['can', 'navPermitido', 'exigir']);
// FASE 05 — a camada de dados. Mesma lógica: o build junta tudo num escopo.
const G_DATA_CLIENT = ro([
  'STORAGE_SESSAO', 'configApp', 'configValida', 'supaCliente',
  'ErroDados', 'ErroConflito', 'traduzErroDados', 'exigirOk',
]);
const G_DATA_MAPPER = ro([
  'compChave', 'compDeChave', 'ehUUID', 'empresaToRow', 'rowToEmpresa',
  'formatoDoRegime', 'camposNumericos', 'lancamentoToRow', 'rowToLancamento',
  'rowToLancamentoEntrada',
]);
// FASE 13 — motor genérico de saldo credor (ICMS, ICMS por filial, IPI).
const G_DATA_APURACAO = ro(['anosComLancamento', 'apurarSaldoAno', 'apurarSaldoEmpresa']);
const G_DATA_ICMS = ro([
  'LEITOR_ICMS', 'formatoICMS', 'apurarICMSAno', 'apurarICMSEmpresa', 'aplicarApuracaoICMSEmMemoria',
  'LEITOR_IPI', 'apurarIPIEmpresa',
]);
// FASE 13 — regime da empresa e da aba (Lucro Presumido × Lucro Real).
const G_DATA_REGIMES = ro(['REGIME_NOME', 'REGIME_NAV', 'regimeDaEmpresa', 'navDoRegime', 'regimeDaNavId', 'regimeSeparaFiliais']);
// FASE 13 — filiais do Lucro Real (ICMS por estabelecimento).
const G_DATA_FILIAIS = ro([
  'CAMPOS_ICMS_ESTAB', 'digitosCnpj', 'classificarCnpjDoc', 'garantirFilial', 'somarIcmsDaMatriz',
  'registrarIcmsFilial', 'leitorIcmsFilial', 'apurarICMSFilialEmpresa', 'filialSemMovimento',
  // FASE 14 — "Ver todas" e filial incluída à mão (fase 15: só o ICMS é por filial).
  'TODOS_ESTABS', 'somarDaMatriz', 'registrarFotoFilial', 'valorEstab',
  // FASE 15 — editar e remover filial no Cadastro.
  'filialNoMes', 'mesesFechadosDaFilial', 'filialTemDocumento', 'rotuloMesesFilial', 'editarFilial', 'removerFilial', 'somarApuracoes', 'validarFilialManual', 'separarFilialNosMesesAbertos',
  'filialTemValor',
]);
// FASE 14 — Lucro Presumido: Resumo dos Impostos do Domínio (substituiu a calculadora da fase 13).
const G_DATA_RESUMO = ro([
  'RESUMO_LANCADOS', 'RESUMO_CALCULADOS', 'COLUNAS_LANCADOS', 'COLUNAS_CALCULADOS', 'RESUMO_DINHEIRO', 'RESUMO_IMPOSTO',
  'resumoNumero', 'resumoCentavos', 'resumoLinhas', 'resumoBordas', 'parseResumoImpostos', 'aplicarResumoImpostos',
  'valoresDoResumo',
]);
// FASE 15 — máscaras de digitação e conversões de data/competência.
const G_DATA_MASCARAS = ro([
  'mascaraMoeda', 'moedaDeTextoColado', 'mascaraData', 'mascaraCompetencia', 'competenciaParaChave',
  'chaveParaCompetencia', 'dataParaISO', 'isoParaData',
]);
// Consulta de CNPJ: saiu do app.js, que continua sendo quem chama.
const G_DATA_CNPJ = ro(['buscarCNPJ', 'fmtCnpj14', 'cnpjDvOk', 'limparCacheCNPJ']);
const G_DATA_REPO = ro([
  'importarBackup', 'listarImportacoes',
  'novoId', 'listarEmpresas', 'obterEmpresa', 'salvarEmpresa', 'excluirEmpresa',
  'restaurarEmpresa', 'listarLancamentos', 'listarTodosLancamentos', 'salvarLancamento',
  'excluirLancamento', 'listarTributos', 'invalidarTributos', 'salvarTributos', 'carregarBase',
  // FASE 06 — fechamento e trilha vêm do servidor, por função nomeada.
  'fecharCompetencia', 'reabrirCompetencia', 'listarAuditoria',
]);
const G_DATA_FECHAMENTO = ro([
  'aliquotasDoLancamento', 'fechadoSemSnapshot', 'competenciasDependentes', 'dependentesDeSaldo',
]);
// FASE 07 — migração: a regra pura e a tela.
const G_DATA_IMPORTACAO = ro([
  'normalizarBackup', 'validarParaImportar', 'avisosDaImportacao', 'relatorioOrigem',
  'montarPayloadImportacao', 'compararParidade',
]);
const G_ADMIN_IMPORTAR = ro([
  'viewImportacao', 'initImportacao', 'lerArquivoImportacao', 'ensaiarImportacao',
  'confirmarImportacao', 'limparImportacao',
]);
const G_DATA = {
  ...G_DATA_CLIENT, ...G_DATA_MAPPER, ...G_DATA_APURACAO, ...G_DATA_ICMS, ...G_DATA_REGIMES, ...G_DATA_RESUMO, ...G_DATA_FILIAIS, ...G_DATA_MASCARAS, ...G_DATA_CNPJ, ...G_DATA_FECHAMENTO,
  ...G_DATA_REPO, ...G_DATA_IMPORTACAO, ...G_ADMIN_IMPORTAR,
};
const G_AUTH_UI = ro([
  'authInit', 'bootApp', 'authBadge', 'logout', 'sincronizarCampoUsuario', 'showLogin',
  'showEsqueci', 'showNovaSenha', 'showErroConfig', 'doLogin', 'doEsqueci', 'doNovaSenha',
  'abrirTrocarSenha', 'doTrocarSenha', 'pintarForca', 'viewUsuarios', 'novoUsuario',
  'salvarNovoUsuario', 'mudarPapel', 'mudarAtivo',
]);
// Só o que os arquivos de auth realmente usam do app.js — não o app inteiro.
const G_APP = {
  ...ro([
    'toast', 'render', 'renderTop', 'renderSideNav', 'stamp', 'openPopup', 'closePopup',
    'confirmModal', 'usuarioAtual', 'ACOES_CLIQUE',
    // FASE 05 — o boot passou a hidratar do servidor e o logout a limpar a
    // base em memória.
    'hidratarBase', 'limparDirty',
  ]),
  state: 'writable',
  db: 'writable',
};

export default [
  { ignores: ['dist/**', 'vendor/**', 'referencia/**', 'node_modules/**'] },
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      // `app.js` é script clássico, não módulo: as ~179 funções precisam ficar
      // no escopo global porque o markup as chama por `onclick` inline.
      sourceType: 'script',
      globals: {
        ...globals.browser,
        pdfjsLib: 'readonly',
        html2canvas: 'readonly',
        pdfjsWorker: 'writable',
      },
    },
    rules: {
      // A regra que motivou o lint nesta fase: pega o `const db` dentro de
      // `recalcSaldoICMS` que sombreia o `db` global (original linha 640).
      'no-shadow': 'error',
      'no-undef': 'error',
      'no-unused-vars': ['warn', { args: 'none' }],
      'no-redeclare': 'error',
      'no-empty': ['warn', { allowEmptyCatch: true }],
      eqeqeq: 'off',
    },
  },
  {
    files: ['src/app.js'],
    languageOptions: {
      globals: { ...G_SECURITY, ...G_AUTH_SESSION, ...G_AUTH_GUARD, ...G_AUTH_UI, ...G_DATA },
    },
  },
  {
    files: ['src/auth/session.js'],
    // Chama `logout` no fim do relógio de inatividade — quem desmonta a tela é a UI.
    languageOptions: { globals: { supabase: 'readonly', ...G_DATA_CLIENT, ...ro(['logout']) } },
  },
  {
    files: ['src/auth/guard.js'],
    languageOptions: { globals: { ...G_AUTH_SESSION, ...ro(['toast']) } },
  },
  {
    files: ['src/auth/ui.js'],
    languageOptions: {
      globals: { ...G_SECURITY, ...G_AUTH_SESSION, ...G_AUTH_GUARD, ...G_APP, ...G_DATA },
    },
  },
  {
    files: ['src/data/client.js'],
    languageOptions: { globals: { supabase: 'readonly' } },
  },
  {
    files: ['src/data/icms.js'],
    languageOptions: { globals: { ...G_DATA_MAPPER, ...G_DATA_APURACAO } },
  },
  {
    // FASE 13 — o motor só conhece a chave 'AAAA-MM' do mapper.
    files: ['src/data/apuracao.js'],
    languageOptions: { globals: { ...G_DATA_MAPPER } },
  },
  {
    // FASE 13 — filiais: só o motor de saldo.
    files: ['src/data/filiais.js'],
    languageOptions: { globals: { ...G_DATA_APURACAO, ...G_DATA_CNPJ } },   // 14 — cnpjDvOk na filial à mão
  },
  {
    // FASE 06 — usa compDeChave para ler a chave 'AAAA-MM'; nada além disso.
    files: ['src/data/fechamento.js'],
    languageOptions: { globals: { ...G_DATA_MAPPER } },
  },
  {
    // FASE 07 — regra pura: valida com o validador da fase 02 e converte com
    // o mapper. Não conhece rede nem DOM.
    files: ['src/data/importacao.js'],
    languageOptions: { globals: { ...G_DATA_MAPPER, ...ro(['validarBackup']) } },
  },
  {
    // FASE 07 — a tela da migração. DOM mais o que o app.js já expõe.
    files: ['src/admin/importar.js'],
    languageOptions: {
      globals: {
        ...G_SECURITY, ...G_APP, ...G_DATA_IMPORTACAO, ...G_DATA_REPO, ...G_DATA_CLIENT,
        ...ro(['camposNumericosDoLancamento', 'recarregarDoServidor']),
      },
    },
  },
  {
    files: ['src/data/repo.js'],
    languageOptions: {
      globals: { ...G_DATA_CLIENT, ...G_DATA_MAPPER, ...G_DATA_ICMS, ...G_AUTH_SESSION },
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: globals.node },
    rules: { 'no-shadow': 'error', 'no-undef': 'error' },
  },
];
