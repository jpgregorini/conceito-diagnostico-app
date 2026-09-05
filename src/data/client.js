/* ============================================================
   FASE 05 · 5.1 — Cliente Supabase

   UM cliente para o app inteiro. A autenticação (fase 04) e a camada de
   dados usam o MESMO objeto: dois clientes sobre a mesma URL teriam duas
   cópias do token e a segunda ficaria para trás no refresh.

   A construção morava em `src/auth/session.js`. Saiu de lá porque a fase
   05 também precisa dela, e `session.js` é a fachada de AUTENTICAÇÃO —
   não o dono do transporte.

   Aqui também moram os erros de domínio. O supabase-js devolve erro de
   rede e violação de RLS em inglês, e a diferença entre "sem internet" e
   "seu perfil não permite" é a diferença entre esperar e chamar o
   administrador. Traduzir na fronteira garante que nenhuma tela precise
   saber disso.
   ============================================================ */

/* Chave própria de storage da sessão. Ver comentário em auth/session.js. */
const STORAGE_SESSAO = 'diag_auth_v1';

let _supa = null;

/* ---------- Configuração vinda do build ---------- */
/* `window.__DIAG_CONFIG__` é injetado por scripts/build.mjs a partir das
   variáveis de ambiente. NÃO existe valor padrão e NÃO existe fallback para
   modo local: um app sem config é um app que não deve rodar (4.1). */
function configApp() {
  return window.__DIAG_CONFIG__ || {};
}
function configValida() {
  const c = configApp();
  return !!(c.supabaseUrl && c.supabaseKey && window.supabase && window.supabase.createClient);
}

function supaCliente() {
  if (!_supa) {
    const c = configApp();
    _supa = window.supabase.createClient(c.supabaseUrl, c.supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        /* Consome o fragmento do link de recuperação de senha e limpa a URL.
           Quem detecta que ERA uma recuperação é o authInit, que olha o hash
           ANTES de o cliente existir. */
        detectSessionInUrl: true,
        storageKey: STORAGE_SESSAO,
        flowType: 'implicit',
      },
    });
  }
  return _supa;
}

/* ---------- Erros de domínio ---------- */

/* Falha de gravação/leitura já traduzida. Quem captura mostra `.message`
   direto na tela — não precisa saber de PostgREST. */
class ErroDados extends Error {
  constructor(mensagem, causa) {
    super(mensagem);
    this.name = 'ErroDados';
    this.causa = causa || null;
  }
}

/* Edição concorrente (5.6). Separado de ErroDados porque a tela reage
   diferente: não é "deu erro", é "recarregue e refaça". */
class ErroConflito extends Error {
  constructor(mensagem, detalhe) {
    super(mensagem || 'Outro usuário alterou este registro.');
    this.name = 'ErroConflito';
    this.detalhe = detalhe || null;
  }
}

/* A ordem importa: o primeiro padrão que casar vence. Rede vem antes de
   tudo porque uma conexão caída produz mensagens variadas. */
const ERROS_DADOS = [
  [
    /failed to fetch|networkerror|network request failed|load failed|fetch failed/i,
    'Sem conexão com o servidor. Suas alterações NÃO foram gravadas — verifique a internet e tente de novo.',
  ],
  /* 6.5 — vem ANTES da regra de RLS: a trigger `lanc_protege_fechado` também
     usa o código 42501, e "seu perfil não permite" mandaria a pessoa falar
     com o administrador quando o que ela precisa é reabrir a competência. */
  [
    /compet[êe]ncia fechada|estado de fechamento/i,
    'Esta competência está FECHADA. Reabra pelo botão ↺ Reabrir — com justificativa — antes de alterar os valores.',
  ],
  [
    /row-level security|violates row-level security|permission denied|42501|pgrst301|jwt|not authorized/i,
    'Seu perfil não permite esta alteração. Se precisar dela, fale com o administrador.',
  ],
  [
    /duplicate key|23505|already exists/i,
    'Já existe um registro com esses dados. Confira antes de gravar de novo.',
  ],
  [
    /invalid input syntax for type uuid|22p02/i,
    'Identificador inválido. Este registro veio de uma base antiga e precisa ser migrado.',
  ],
  [/violates check constraint|23514/i, 'Valor fora do que o sistema aceita para este campo.'],
  [
    /violates foreign key|23503/i,
    'O registro depende de outro que não existe mais. Recarregue a página.',
  ],
  [/timeout|57014|statement timeout/i, 'O servidor demorou demais para responder. Tente de novo.'],
];

function traduzErroDados(e) {
  if (!e) return 'Não foi possível concluir. Tente de novo.';
  const bruto =
    (e.message || e.error_description || e.details || e.hint || String(e)) + ' ' + (e.code || '');
  for (const [re, texto] of ERROS_DADOS) if (re.test(bruto)) return texto;
  /* Sem tradução conhecida: mostra o original em vez de engolir. Uma
     mensagem feia é melhor do que uma tela que não explica nada — foi
     exatamente o `catch{console.error}` da variante que fez o C3 passar
     despercebido por meses. */
  console.error('[dados] erro sem tradução:', e);
  return e.message || 'Não foi possível concluir. Tente de novo.';
}

/* Envelopa uma resposta `{data,error}` do supabase-js. Todo acesso do repo
   passa por aqui — é o que garante que nenhum erro chegue ao app em inglês
   e que nenhum erro seja engolido. */
function exigirOk(resposta, contexto) {
  if (resposta && resposta.error) {
    console.error('[dados] ' + (contexto || 'operação'), resposta.error);
    throw new ErroDados(traduzErroDados(resposta.error), resposta.error);
  }
  return resposta ? resposta.data : null;
}
