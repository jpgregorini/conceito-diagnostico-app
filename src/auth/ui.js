/* ============================================================
   FASE 04 · 4.3 / 4.7 — Telas de autenticação e gestão de usuários

   Portado da variante de referência: showLogin, authBadge, bootApp,
   logout, doLogin. Reescrito: tudo que era modo local (showSetup,
   doSetup, sha256, localUsers, diag_sessao) — não existe mais modo
   local para existir.

   Novo: esqueci a senha, definir nova senha, trocar minha senha,
   medidor de força e a tela de usuários de verdade.
   ============================================================ */

/* Marca que a URL de abertura era um link de recuperação de senha. Precisa
   ser lido ANTES de o cliente Supabase existir: `detectSessionInUrl` consome
   o fragmento e limpa a URL. */
let veioDeRecuperacao = false;

/* Trava de reentrância do logout. `signOut()` dispara SIGNED_OUT, e o
   ouvinte de onAuthStateChange chama logout() de novo — que engolia a
   mensagem do primeiro (o aviso de inatividade sumia da tela). O ouvinte
   existe para o logout que vem DE FORA: token revogado, outra aba, sessão
   expirada. */
let saindo = false;

function overlay() {
  return document.getElementById('authOverlay');
}
function pintarAuth(html) {
  const ov = overlay();
  if (!ov) return;
  ov.classList.add('show');
  ov.querySelector('#authBox').innerHTML = html;
}
function fecharAuth() {
  const ov = overlay();
  if (ov) ov.classList.remove('show');
}
function msgAuth(id, texto, tipo) {
  const el = document.getElementById(id);
  if (!el) return;
  const cor = tipo === 'err' ? '#dc2626' : tipo === 'ok' ? '#059669' : '#64748b';
  el.innerHTML = '<span style="color:' + cor + '">' + esc(texto) + '</span>';
}
/* FASE 05 — a hidratação leva um instante perceptível com a base do
   escritório. Sem aviso, a tela fica parada e a pessoa clica de novo. */
function mostrarCarregando(texto) {
  pintarAuth(
    logoAuth() +
      '<div class="authttl">DIAGNÓSTICO CONCEITO</div>' +
      '<div class="authsub">' +
      esc(texto || 'Carregando...') +
      '</div>',
  );
}
function logoAuth() {
  return '<svg viewBox="0 0 156 116" style="width:96px;height:auto;margin:0 auto 6px;display:block"><use href="#conceitoLogo"/></svg>';
}

/* ------------------------------------------------------------
   Entrada do app (4.5 — substitui o bootstrap direto)
   ------------------------------------------------------------ */
async function authInit() {
  const url = location.hash + location.search;
  veioDeRecuperacao = /(^|[#&?])type=recovery(&|$)/.test(url);
  const erroNaUrl = /[#&?]error(_description|_code)?=/.test(url);

  /* 4.1 — sem config o app NÃO cai em modo local. Ele para e diz por quê. */
  if (!configValida()) {
    showErroConfig();
    return;
  }

  vigiarInatividade();
  cliente().auth.onAuthStateChange((evento) => {
    if (evento === 'PASSWORD_RECOVERY') showNovaSenha();
    if (evento === 'SIGNED_OUT' && AUTH.id && !saindo) logout('Sua sessão foi encerrada.');
  });

  const sessao = await getSession();

  if (veioDeRecuperacao && sessao) {
    showNovaSenha();
    return;
  }
  if (erroNaUrl && !sessao) {
    showLogin('O link expirou ou já foi usado. Peça uma nova recuperação de senha.');
    return;
  }
  if (!sessao) {
    showLogin();
    return;
  }

  const r = await currentUser(sessao.user);
  if (!r.ok) {
    /* Perfil ausente ou desativado: a sessão do GoTrue é válida, o acesso ao
       sistema não é. Derrubar a sessão evita o usuário ficar num limbo em que
       recarregar a página parece "quase" funcionar. */
    await signOut();
    showLogin(r.erro);
    return;
  }
  await bootApp(r.user);
}

async function bootApp(u) {
  AUTH = { id: u.id, nome: u.nome, email: u.email, papel: u.papel };

  /* FASE 05 — os dados vêm do servidor, e só DEPOIS de a sessão ser válida:
     buscar antes disso só produziria 401. Enquanto carrega, a tela de auth
     continua na frente — é melhor do que mostrar um app vazio que se
     preenche sozinho meio segundo depois. */
  mostrarCarregando('Carregando os dados do escritório...');
  try {
    await hidratarBase();
  } catch (e) {
    console.error('[dados] hidratação', e);
    showLogin(
      'Entramos na sua conta, mas não foi possível carregar os dados: ' +
        (e && e.message ? e.message : 'erro desconhecido') +
        ' Tente de novo.',
    );
    AUTH = { id: null, nome: null, email: null, papel: null };
    await signOut();
    return;
  }

  /* O ponto de retorno do backup era da época em que a base vivia neste
     navegador. Ele não desfaz nada no servidor — e deixá-lo lá só ocupa
     espaço e confunde quem for depurar. */
  descartarSnapshot();

  fecharAuth();
  marcarAtividade();
  if (!navPermitido(state.nav)) state.nav = 'cad-empresas';
  renderSideNav();
  stamp();
  sincronizarCampoUsuario();
  renderTop();
  render();
  authBadge();
}

function authBadge() {
  const b = document.getElementById('authBadge');
  if (!b) return;
  if (!AUTH.id) {
    b.innerHTML = '';
    return;
  }
  b.innerHTML =
    '👤 <b>' +
    esc(AUTH.nome || '') +
    '</b> · ' +
    esc(PAPEIS[AUTH.papel] || AUTH.papel || '') +
    '<span style="margin-left:auto;display:flex;gap:6px">' +
    '<button class="btn ghost sm" data-act="trocarSenha" title="Trocar minha senha">🔑</button>' +
    '<button class="btn out sm" data-act="sair">Sair</button></span>';
}

/* 4.6 — o campo "Seu nome" passa a espelhar a identidade autenticada. */
function sincronizarCampoUsuario() {
  const el = document.getElementById('usuarioAtual');
  if (!el) return;
  el.value = usuarioAtual();
  el.readOnly = true;
  el.title = 'Vem do seu login. Não é mais digitável.';
}

async function logout(aviso) {
  if (saindo) return;
  saindo = true;
  pararVigilancia();
  await signOut();
  AUTH = { id: null, nome: null, email: null, papel: null };
  /* FASE 05 — a base em memória é dado do escritório, não do navegador. Sai
     junto com a sessão: quem entrar depois carrega a sua. */
  db = { empresas: [], config: { impostos: [] } };
  invalidarTributos();
  limparDirty();
  /* A variante não conhecia `state.comp` nem `state.view`: sair e entrar como
     outra pessoa deixava a tela na competência de quem saiu. */
  state.empId = null;
  state.nav = 'cad-empresas';
  state.view = 'painel';
  state.comp = 'm' + new Date().getMonth();
  usuariosCache = null;
  authBadge();
  showLogin(aviso);
  saindo = false;
}

/* ------------------------------------------------------------
   Telas
   ------------------------------------------------------------ */
function showErroConfig() {
  pintarAuth(
    logoAuth() +
      '<div class="authttl">Sistema não configurado</div>' +
      '<div class="authsub" style="margin-top:8px;line-height:1.5">Este arquivo foi gerado sem o endereço do servidor. Contate o suporte.</div>' +
      '<div style="margin-top:14px;font-size:11px;color:#94a3b8;text-align:center">Build sem SUPABASE_URL / SUPABASE_ANON_KEY</div>',
  );
}

function showLogin(aviso) {
  pintarAuth(
    logoAuth() +
      '<div class="authttl">DIAGNÓSTICO CONCEITO</div>' +
      '<div class="authsub">Acesse com seu usuário</div>' +
      '<div class="field" style="margin-top:14px"><label>E-mail</label><input id="loginEmail" type="email" autocomplete="username" placeholder="voce@conceito.com" data-enter="doLogin"></div>' +
      '<div class="field" style="margin-top:10px"><label>Senha</label><input id="loginSenha" type="password" autocomplete="current-password" placeholder="••••••••••" data-enter="doLogin"></div>' +
      '<button class="btn block" style="margin-top:16px" data-act="doLogin">Entrar</button>' +
      '<div id="loginMsg" style="margin-top:10px;font-size:12px;color:#64748b;text-align:center"></div>' +
      '<div style="margin-top:12px;text-align:center"><button class="btn out sm" data-act="showEsqueci">Esqueci minha senha</button></div>',
  );
  if (aviso) msgAuth('loginMsg', aviso, 'err');
  focarEm('loginEmail');
}

function showEsqueci() {
  pintarAuth(
    logoAuth() +
      '<div class="authttl">Recuperar senha</div>' +
      '<div class="authsub">Enviamos um link para o seu e-mail</div>' +
      '<div class="field" style="margin-top:14px"><label>E-mail</label><input id="recEmail" type="email" autocomplete="username" placeholder="voce@conceito.com" data-enter="doEsqueci"></div>' +
      '<button class="btn block" style="margin-top:16px" data-act="doEsqueci">Enviar link</button>' +
      '<div id="recMsg" style="margin-top:10px;font-size:12px;color:#64748b;text-align:center"></div>' +
      '<div style="margin-top:12px;text-align:center"><button class="btn out sm" data-act="showLogin">← Voltar</button></div>',
  );
  focarEm('recEmail');
}

function showNovaSenha() {
  pintarAuth(
    logoAuth() +
      '<div class="authttl">Definir nova senha</div>' +
      '<div class="authsub">Mínimo de ' +
      SENHA_MIN +
      ' caracteres</div>' +
      campoSenha('novaSenha', 'Nova senha', 'doNovaSenha') +
      campoSenha('novaSenha2', 'Repita a nova senha', 'doNovaSenha') +
      '<button class="btn block success" style="margin-top:16px" data-act="doNovaSenha">Salvar senha</button>' +
      '<div id="novaMsg" style="margin-top:10px;font-size:12px;color:#64748b;text-align:center"></div>',
  );
  focarEm('novaSenha');
}

function campoSenha(id, rotulo, acaoEnter) {
  return (
    '<div class="field" style="margin-top:10px"><label>' +
    esc(rotulo) +
    '</label><input id="' +
    esc(id) +
    '" type="password" autocomplete="new-password" data-forca="1" data-enter="' +
    esc(acaoEnter) +
    '"></div>' +
    '<div class="forcabar" id="' +
    esc(id) +
    'Forca"><i></i></div>'
  );
}

function focarEm(id) {
  setTimeout(() => {
    const i = document.getElementById(id);
    if (i) i.focus();
  }, 80);
}

/* Medidor de força — espelha a política do servidor (4.3). Comprimento é o
   único critério porque é o único que o servidor aplica: um medidor que
   exigisse mais do que o servidor mentiria para o usuário. */
function pintarForca(input) {
  const barra = document.getElementById(input.id + 'Forca');
  if (!barra) return;
  const n = (input.value || '').length;
  const pct = Math.min(100, Math.round((n / SENHA_MIN) * 100));
  const i = barra.querySelector('i');
  i.style.width = pct + '%';
  i.style.background =
    n >= SENHA_MIN ? 'var(--green)' : n >= SENHA_MIN / 2 ? 'var(--amber)' : 'var(--red)';
}

/* ------------------------------------------------------------
   Ações
   ------------------------------------------------------------ */
async function doLogin() {
  const email = (document.getElementById('loginEmail') || {}).value || '';
  const senha = (document.getElementById('loginSenha') || {}).value || '';
  if (!email.trim() || !senha) {
    msgAuth('loginMsg', 'Preencha e-mail e senha.', 'err');
    return;
  }
  msgAuth('loginMsg', 'Entrando…');
  const r = await signIn(email, senha);
  if (!r.ok) {
    msgAuth('loginMsg', r.erro, 'err');
    return;
  }
  const p = await currentUser(r.user);
  if (!p.ok) {
    await signOut();
    msgAuth('loginMsg', p.erro, 'err');
    return;
  }
  bootApp(p.user);
}

async function doEsqueci() {
  const email = (document.getElementById('recEmail') || {}).value || '';
  if (!email.trim()) {
    msgAuth('recMsg', 'Informe o e-mail.', 'err');
    return;
  }
  msgAuth('recMsg', 'Enviando…');
  const r = await requestPasswordReset(email);
  /* SEMPRE a mesma resposta, dê certo ou não.
     Dizer "não existe" entregaria a lista de quem trabalha no escritório para
     quem perguntar. E mostrar o erro de limite de envio é o mesmo vazamento
     por outra porta: e-mail inexistente volta na hora, sem consumir cota, e o
     cadastrado bate no limite — a diferença entre as duas mensagens responde
     a pergunta. Medido em teste, não deduzido.
     O motivo real fica no console, para quem estiver dando suporte. */
  if (!r.ok) console.error('[auth] recuperação de senha:', r.erro);
  msgAuth('recMsg', 'Se este e-mail estiver cadastrado, o link chega em instantes.', 'ok');
}

async function doNovaSenha() {
  const a = (document.getElementById('novaSenha') || {}).value || '';
  const b = (document.getElementById('novaSenha2') || {}).value || '';
  if (a !== b) {
    msgAuth('novaMsg', 'As duas senhas não conferem.', 'err');
    return;
  }
  const fraca = senhaFraca(a);
  if (fraca) {
    msgAuth('novaMsg', fraca, 'err');
    return;
  }
  msgAuth('novaMsg', 'Salvando…');
  const r = await updatePassword(a);
  if (!r.ok) {
    msgAuth('novaMsg', r.erro, 'err');
    return;
  }
  msgAuth('novaMsg', 'Senha alterada ✓', 'ok');
  const sessao = await getSession();
  if (!sessao) {
    showLogin('Senha alterada. Entre com a nova senha.');
    return;
  }
  const p = await currentUser(sessao.user);
  if (!p.ok) {
    await signOut();
    showLogin(p.erro);
    return;
  }
  bootApp(p.user);
}

function abrirTrocarSenha() {
  openPopup(
    'Trocar minha senha',
    '<div class="hint">Mínimo de ' +
      SENHA_MIN +
      ' caracteres.</div>' +
      campoSenha('trocaSenha', 'Nova senha', 'doTrocarSenha') +
      campoSenha('trocaSenha2', 'Repita a nova senha', 'doTrocarSenha') +
      '<div id="trocaMsg" style="margin-top:10px;font-size:12px;color:#64748b"></div>' +
      '<div style="margin-top:16px;text-align:right"><button class="btn success" data-act="doTrocarSenha">Salvar</button></div>',
  );
}

async function doTrocarSenha() {
  const a = (document.getElementById('trocaSenha') || {}).value || '';
  const b = (document.getElementById('trocaSenha2') || {}).value || '';
  if (a !== b) {
    msgAuth('trocaMsg', 'As duas senhas não conferem.', 'err');
    return;
  }
  const fraca = senhaFraca(a);
  if (fraca) {
    msgAuth('trocaMsg', fraca, 'err');
    return;
  }
  msgAuth('trocaMsg', 'Salvando…');
  const r = await updatePassword(a);
  if (!r.ok) {
    msgAuth('trocaMsg', r.erro, 'err');
    return;
  }
  closePopup();
  toast('Senha alterada ✓', 'ok');
}

/* ------------------------------------------------------------
   4.7 — Tela de usuários (admin)

   Não existe botão de excluir, de propósito: desativar é reversível e
   preserva o histórico de quem fechou cada competência.
   ------------------------------------------------------------ */
let usuariosCache = null;

function viewUsuarios() {
  if (!can('usuarios'))
    return '<div class="card"><div class="body">Sem permissão para esta tela.</div></div>';
  if (usuariosCache === null) {
    carregarUsuarios();
    return '<div class="card"><div class="body">Carregando usuários…</div></div>';
  }
  if (usuariosCache.erro)
    return (
      '<div class="card"><div class="body" style="color:var(--red)">' +
      esc(usuariosCache.erro) +
      '</div></div>'
    );
  const us = usuariosCache.lista || [];
  return (
    '<div class="toolbar"><div class="field grow"><label>Usuários do sistema</label><div style="font-size:12px;color:var(--muted)">Todo usuário novo nasce como Analista. Desativar preserva o histórico — por isso não existe excluir.</div></div>' +
    '<div class="acts"><button class="btn" data-act="novoUsuario">+ Novo usuário</button></div></div>' +
    '<div class="scroll"><table class="tbl"><thead><tr><th style="text-align:left">Nome</th><th style="text-align:left">E-mail</th><th>Papel</th><th>Status</th><th></th></tr></thead><tbody>' +
    (us.length
      ? us
          .map((u) => {
            const eu = u.id === AUTH.id;
            return (
              '<tr><td style="text-align:left">' +
              esc(u.nome || '—') +
              (eu ? ' <span style="color:var(--muted);font-size:11px">(você)</span>' : '') +
              '</td><td style="text-align:left">' +
              esc(u.email || '—') +
              '</td><td>' +
              esc(PAPEIS[u.papel] || u.papel || '—') +
              '</td><td><span class="statusbadge ' +
              (u.ativo !== false ? 'st-fechado' : 'st-vazio') +
              '">' +
              (u.ativo !== false ? 'Ativo' : 'Inativo') +
              '</span></td><td style="text-align:center">' +
              (eu
                ? '<span style="font-size:11px;color:var(--muted)">—</span>'
                : '<button class="btn out sm" data-act="mudarPapel" data-id="' +
                  escAttr(u.id) +
                  '">' +
                  (u.papel === 'admin' ? '↓ Tornar analista' : '↑ Tornar admin') +
                  '</button> <button class="btn ' +
                  (u.ativo !== false ? 'danger' : 'success') +
                  ' sm" data-act="mudarAtivo" data-id="' +
                  escAttr(u.id) +
                  '">' +
                  (u.ativo !== false ? 'Desativar' : 'Reativar') +
                  '</button>') +
              '</td></tr>'
            );
          })
          .join('')
      : '<tr><td colspan="5" style="color:#94a3b8">Nenhum usuário.</td></tr>') +
    '</tbody></table></div>'
  );
}

async function carregarUsuarios() {
  const { data, error } = await cliente()
    .from('profiles')
    .select('id,nome,email,papel,ativo')
    .order('nome', { ascending: true });
  usuariosCache = error
    ? { erro: 'Não foi possível carregar os usuários: ' + traduzErro(error) }
    : { lista: data || [] };
  if (state.nav === 'usuarios') render();
}

function novoUsuario() {
  if (!exigir('usuarios')) return;
  openPopup(
    'Novo usuário',
    '<div class="hint">O usuário recebe um e-mail para definir a própria senha. Ele nasce como <b>Analista</b>; para promover, use o botão na lista.</div>' +
      '<div class="field" style="margin-top:10px"><label>Nome</label><input id="nuNome" placeholder="Nome completo"></div>' +
      '<div class="field" style="margin-top:10px"><label>E-mail</label><input id="nuEmail" type="email" placeholder="pessoa@conceito.com"></div>' +
      '<div id="nuMsg" style="margin-top:10px;font-size:12px;color:#64748b"></div>' +
      '<div style="margin-top:16px;text-align:right"><button class="btn success" data-act="salvarNovoUsuario">Criar e enviar convite</button></div>',
  );
}

async function salvarNovoUsuario() {
  const nome = ((document.getElementById('nuNome') || {}).value || '').trim();
  const email = ((document.getElementById('nuEmail') || {}).value || '').trim().toLowerCase();
  if (!nome || !email) {
    msgAuth('nuMsg', 'Preencha nome e e-mail.', 'err');
    return;
  }
  msgAuth('nuMsg', 'Criando…');
  /* A criação NUNCA acontece no navegador: exige `service_role`, que não pode
     existir no frontend. A Edge Function confere pelo JWT que quem chamou é
     admin antes de usar a chave. */
  const { data, error } = await cliente().functions.invoke('admin-create-user', {
    body: { nome, email },
  });
  if (error || (data && data.erro)) {
    msgAuth('nuMsg', (data && data.erro) || (await erroDaFuncao(error)), 'err');
    return;
  }
  closePopup();
  toast('Usuário criado ✓ — convite enviado para ' + email, 'ok');
  usuariosCache = null;
  render();
}

function mudarPapel(id) {
  if (!exigir('usuarios')) return;
  const u = ((usuariosCache && usuariosCache.lista) || []).find((x) => x.id === id);
  if (!u) return;
  const novo = u.papel === 'admin' ? 'analista' : 'admin';
  confirmModal(
    'Alterar papel',
    'Tornar ' + (u.nome || u.email) + ' ' + (PAPEIS[novo] || novo) + '?',
    () => chamarAdminRPC('admin_definir_papel', { alvo: id, novo_papel: novo }),
  );
}

function mudarAtivo(id) {
  if (!exigir('usuarios')) return;
  const u = ((usuariosCache && usuariosCache.lista) || []).find((x) => x.id === id);
  if (!u) return;
  const novo = u.ativo === false;
  confirmModal(
    novo ? 'Reativar usuário' : 'Desativar usuário',
    novo
      ? 'Devolver o acesso de ' + (u.nome || u.email) + '?'
      : 'Tirar o acesso de ' + (u.nome || u.email) + '? O histórico é preservado.',
    () => chamarAdminRPC('admin_definir_ativo', { alvo: id, novo_ativo: novo }),
  );
}

/* As duas funções de admin do banco (fase 03) recusam auto-rebaixamento,
   auto-desativação e desativar o último admin ativo. A mensagem que chega
   aqui é a `raise exception` delas — já em português. */
/* Em resposta não-2xx o supabase-js devolve `data:null` e um erro genérico
   ("Edge Function returned a non-2xx status code") — o corpo, que é onde está
   a explicação em português, fica escondido em `error.context`. Sem isto, todo
   erro da função vira a mesma frase inútil em inglês. */
async function erroDaFuncao(error) {
  try {
    const corpo = error && error.context && (await error.context.json());
    if (corpo && corpo.erro) return corpo.erro;
  } catch (e) {
    console.error('[auth] corpo do erro da função', e);
  }
  return traduzErro(error);
}

async function chamarAdminRPC(fn, args) {
  const { error } = await cliente().rpc(fn, args);
  if (error) {
    toast(error.message || traduzErro(error), 'err');
    return;
  }
  toast('Usuário atualizado ✓', 'ok');
  usuariosCache = null;
  render();
}
