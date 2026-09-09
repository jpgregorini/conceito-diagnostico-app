/**
 * FASE 04 — o que dá para testar sem navegador.
 *
 * `can()` e `traduzErro()` são funções puras: a regra de permissão e a
 * tradução de erro não dependem de DOM nem de rede. O resto da fase (login,
 * RLS, Edge Function) foi verificado contra a Supabase real e está registrado
 * em test/verificacao-fase-04.md — não dá para simular GoTrue aqui, e um mock
 * de auth testaria o mock.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const avisos = [];
const app = carregar(['src/data/client.js', 'src/auth/session.js', 'src/auth/guard.js'], {
  window: {},
  setTimeout,
  clearTimeout,
  document: { addEventListener() {} },
  localStorage: { removeItem() {} },
  toast: (m) => avisos.push(m),
});

const logadoComo = (papel) => {
  app.AUTH.id = papel ? 'id-teste' : null;
  app.AUTH.papel = papel;
};

test('sem sessão, nenhuma permissão — nem a de leitura', () => {
  logadoComo(null);
  assert.equal(app.can('fechar'), false);
  assert.equal(app.can('usuarios'), false);
  assert.equal(app.navPermitido('cad-empresas'), false);
  assert.equal(app.navPermitido('usuarios'), false);
});

test('analista faz tudo, menos a tela de usuários', () => {
  logadoComo('analista');
  assert.equal(app.can('fechar'), true);
  assert.equal(app.can('gestao'), true);
  assert.equal(app.can('usuarios'), false);
  assert.equal(app.navPermitido('gestao'), true);
  assert.equal(app.navPermitido('usuarios'), false);
});

/* Feedback do escritório: fechar é rotina de analista, reabrir não é.
   Reabrir desfaz um mês auditado e mexe na cadeia de ICMS dos meses
   seguintes (6.6) — passa a ser ato de administrador. As duas ações
   deixam de andar juntas, então o teste vigia a separação. */
test('analista fecha, mas não reabre', () => {
  logadoComo('analista');
  assert.equal(app.can('fechar'), true);
  assert.equal(app.can('reabrir'), false);
});

test('admin faz tudo', () => {
  logadoComo('admin');
  assert.equal(app.can('fechar'), true);
  assert.equal(app.can('reabrir'), true);
  assert.equal(app.can('usuarios'), true);
  assert.equal(app.navPermitido('usuarios'), true);
});

test('papel desconhecido não vira acesso liberado', () => {
  // Se um papel novo aparecer no banco sem passar por aqui, o padrão é negar.
  logadoComo('estagiario');
  assert.equal(app.can('fechar'), false);
  assert.equal(app.can('reabrir'), false);
  assert.equal(app.can('usuarios'), false);
});

test('exigir() avisa e devolve false quando não pode', () => {
  logadoComo('analista');
  avisos.length = 0;
  assert.equal(app.exigir('usuarios', 'Sem permissão.'), false);
  assert.deepEqual(avisos, ['Sem permissão.']);

  avisos.length = 0;
  assert.equal(app.exigir('fechar'), true);
  assert.deepEqual(avisos, [], 'não avisa quando a ação é permitida');
});

test('senha abaixo do mínimo é recusada no cliente', () => {
  assert.match(app.senhaFraca('123456789'), /10 caracteres/);
  assert.match(app.senhaFraca(''), /10 caracteres/);
  assert.match(app.senhaFraca(null), /10 caracteres/);
  assert.equal(app.senhaFraca('1234567890'), '');
});

test('erros do GoTrue chegam em português', () => {
  const casos = [
    [{ message: 'Invalid login credentials' }, /E-mail ou senha inválidos/],
    [{ message: 'Password should be at least 6 characters' }, /10 caracteres/],
    [{ code: 'over_email_send_rate_limit', message: 'x' }, /Espere um minuto/],
    [{ message: 'Email link is invalid or has expired' }, /link expirou/],
    [{ message: 'Signups not allowed for this instance' }, /administrador/i],
    [{ message: 'Failed to fetch' }, /Sem conexão/],
  ];
  for (const [erro, esperado] of casos) assert.match(app.traduzErro(erro), esperado);
});

test('erro sem tradução conhecida mostra o original, não some', () => {
  const t = app.traduzErro({ message: 'Something unheard of happened' });
  assert.equal(t, 'Something unheard of happened');
});

test('config vazia é config inválida — não existe fallback local', () => {
  app.window.__DIAG_CONFIG__ = { supabaseUrl: '', supabaseKey: '' };
  assert.equal(app.configValida(), false);
  app.window.__DIAG_CONFIG__ = { supabaseUrl: 'https://x.supabase.co', supabaseKey: 'k' };
  // Sem o supabase-js carregado ainda é inválida: config sem biblioteca não roda.
  assert.equal(app.configValida(), false);
  app.window.supabase = { createClient: () => ({}) };
  assert.equal(app.configValida(), true);
});
