/* ============================================================
   FASE 04 · 4.2 — Sessão

   Fachada sobre o supabase-js. NENHUMA outra parte do app chama
   `supa.auth` direto: se um dia a autenticação trocar de provedor, o
   estrago fica contido neste arquivo.

   Também é aqui que os erros do Supabase — todos em inglês — viram
   português antes de chegar perto da tela.
   ============================================================ */

/* Espelha a política do servidor (auth.password_min_length). Os dois lados
   precisam ser mudados juntos; ver test/verificacao-fase-04.md. */
const SENHA_MIN = 10;

/* 4.8 — logout automático por inatividade. Valor de partida do plano; a
   confirmação com o cliente é item de handoff da fase 09. */
const INATIVIDADE_MS = 60 * 60 * 1000;

/* Chave própria de storage. O padrão do supabase-js é derivado da URL do
   projeto; fixar aqui torna explícito o que precisa sumir no logout. */
const STORAGE_SESSAO = 'diag_auth_v1';

const PAPEIS = { admin: 'Administrador', analista: 'Analista' };

/* Identidade do usuário logado. Único ponto de verdade sobre quem está no
   sistema — `db.config.usuario` deixou de ser (4.6). */
let AUTH = { id: null, nome: null, email: null, papel: null };

let supa = null;
let inatividadeT = null;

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
function cliente() {
  if (!supa) {
    const c = configApp();
    supa = window.supabase.createClient(c.supabaseUrl, c.supabaseKey, {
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
  return supa;
}

/* ---------- Tradução de erro ---------- */
/* O supabase-js devolve mensagem em inglês e, em alguns casos, só um código.
   Traduzir na fachada garante que nenhuma tela precise saber disso. */
const ERROS_AUTH = [
  [/invalid login credentials|invalid_credentials/i, 'E-mail ou senha inválidos.'],
  [/email not confirmed/i, 'E-mail ainda não confirmado. Procure o link que enviamos.'],
  [/user not found|user_not_found/i, 'E-mail ou senha inválidos.'],
  [
    /password should be at least|weak.?password/i,
    'A senha deve ter no mínimo ' + SENHA_MIN + ' caracteres.',
  ],
  [
    /same.*(as|to).*(old|previous).*password|should be different/i,
    'A nova senha precisa ser diferente da atual.',
  ],
  [
    /rate limit|too many requests|for security purposes|over_email_send_rate/i,
    'Muitas tentativas seguidas. Espere um minuto e tente de novo.',
  ],
  [
    /expired|invalid.*token|token.*invalid|otp_expired/i,
    'O link expirou ou já foi usado. Peça uma nova recuperação de senha.',
  ],
  [/banned|user_banned/i, 'Acesso desativado. Fale com o administrador.'],
  [
    /signups? not allowed|signup_disabled/i,
    'Cadastro público está desativado. Peça a um administrador para criar seu acesso.',
  ],
  [
    /failed to fetch|networkerror|network request failed|load failed/i,
    'Sem conexão com o servidor. Verifique a internet e tente de novo.',
  ],
];
function traduzErro(e) {
  if (!e) return '';
  const bruto = (e.message || e.error_description || e.error || String(e)) + ' ' + (e.code || '');
  for (const [re, texto] of ERROS_AUTH) if (re.test(bruto)) return texto;
  /* Sem tradução conhecida: mostra o original em vez de engolir. Uma
     mensagem feia é melhor do que uma tela que não explica nada. */
  console.error('[auth] erro sem tradução:', e);
  return e.message || 'Não foi possível concluir. Tente de novo.';
}

/* ---------- API ---------- */
async function getSession() {
  if (!configValida()) return null;
  try {
    const { data } = await cliente().auth.getSession();
    return (data && data.session) || null;
  } catch (e) {
    console.error('[auth] getSession', e);
    return null;
  }
}

async function signIn(email, senha) {
  const { data, error } = await cliente().auth.signInWithPassword({
    email: String(email || '')
      .trim()
      .toLowerCase(),
    password: senha || '',
  });
  if (error) return { ok: false, erro: traduzErro(error) };
  return { ok: true, user: data.user };
}

async function signOut() {
  try {
    await cliente().auth.signOut();
  } catch (e) {
    /* Rede caída não pode prender ninguém dentro do sistema: o estado local
       é limpo de qualquer jeito por quem chamou. */
    console.error('[auth] signOut', e);
  }
  try {
    localStorage.removeItem(STORAGE_SESSAO);
  } catch (e) {
    console.error('[auth] limpar storage', e);
  }
}

async function requestPasswordReset(email) {
  const { error } = await cliente().auth.resetPasswordForEmail(
    String(email || '')
      .trim()
      .toLowerCase(),
    /* Volta para a mesma página. É a mesma URL de produção porque o app é um
       arquivo só — não existe rota separada de "definir senha". */
    { redirectTo: location.origin + location.pathname },
  );
  if (error) return { ok: false, erro: traduzErro(error) };
  return { ok: true };
}

async function updatePassword(nova) {
  const problema = senhaFraca(nova);
  if (problema) return { ok: false, erro: problema };
  const { error } = await cliente().auth.updateUser({ password: nova });
  if (error) return { ok: false, erro: traduzErro(error) };
  return { ok: true };
}

/* Espelho da política do servidor. O servidor é quem manda — isto aqui é
   cortesia para o usuário não descobrir o problema só depois do round-trip
   (critério 4 exige os DOIS lados). */
function senhaFraca(s) {
  const v = String(s == null ? '' : s);
  if (v.length < SENHA_MIN) return 'A senha deve ter no mínimo ' + SENHA_MIN + ' caracteres.';
  return '';
}

/* Devolve { id, nome, email, papel } a partir de `profiles`, ou um erro.
   `ativo:false` é tratado como ausência de acesso: é isto que faz o 3.3
   (desativar usuário) ter efeito imediato na próxima entrada. */
async function currentUser(sessionUser) {
  const u = sessionUser;
  if (!u) return { ok: false, erro: 'Sessão inválida.' };
  const { data, error } = await cliente()
    .from('profiles')
    .select('id,nome,email,papel,ativo')
    .eq('id', u.id)
    .maybeSingle();
  if (error) {
    console.error('[auth] currentUser', error);
    return { ok: false, erro: 'Não foi possível carregar seu perfil. Tente de novo.' };
  }
  if (!data)
    return { ok: false, erro: 'Seu acesso ainda não foi liberado. Fale com o administrador.' };
  if (data.ativo === false)
    return { ok: false, erro: 'Seu acesso foi desativado. Fale com o administrador.' };
  return {
    ok: true,
    user: {
      id: data.id,
      nome: data.nome || u.email,
      email: data.email || u.email,
      papel: data.papel,
    },
  };
}

/* ---------- Inatividade (4.8) ---------- */
function marcarAtividade() {
  if (!AUTH.id) return;
  clearTimeout(inatividadeT);
  inatividadeT = setTimeout(() => {
    if (!AUTH.id) return;
    logout('Sessão encerrada por inatividade.');
  }, INATIVIDADE_MS);
}
function vigiarInatividade() {
  ['click', 'keydown', 'mousemove', 'touchstart', 'visibilitychange'].forEach((ev) =>
    document.addEventListener(ev, marcarAtividade, { passive: true }),
  );
}
function pararVigilancia() {
  clearTimeout(inatividadeT);
}
