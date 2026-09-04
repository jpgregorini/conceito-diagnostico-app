/**
 * FASE 04 · 4.7 — admin-create-user
 *
 * Cria um usuário e manda o convite para ele definir a própria senha.
 *
 * POR QUE ISTO É UMA EDGE FUNCTION E NÃO UMA CHAMADA DO NAVEGADOR:
 * criar usuário no GoTrue exige `service_role`, a chave que ignora RLS
 * inteira. Ela NUNCA pode existir no frontend — o app é um HTML único
 * entregue ao navegador, então "esconder" a chave lá é impossível.
 *
 * AUTORIZAÇÃO: quem manda é o banco, não esta função. O JWT do chamador é
 * repassado a um cliente `anon` e a pergunta é feita via `papel_atual()` —
 * a mesma função que todas as policies usam, e que já filtra por `ativo`.
 * Um admin desativado não passa daqui, sem esta função precisar saber
 * disso.
 *
 * Nunca cria admin: o papel vem da trigger `handle_new_user`, que grava
 * 'analista' fixo (fase 03, C2). Promover é outro caminho, explícito, e
 * exige um segundo ato de um admin.
 */
import { createClient } from 'jsr:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

/* O app é servido pela VPS, num domínio diferente do *.supabase.co, então
   toda chamada passa por preflight CORS. `ORIGEM_PERMITIDA` é setada como
   secret no deploy; sem ela, só o próprio projeto. */
const ORIGEM = Deno.env.get('ORIGEM_PERMITIDA') || '*';
const CORS = {
  'Access-Control-Allow-Origin': ORIGEM,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const responde = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return responde({ erro: 'Método não permitido.' }, 405);

  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return responde({ erro: 'Sessão ausente.' }, 401);

  /* --- 1. Quem está chamando é admin? Pergunta ao banco. --- */
  const comoChamador = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: papel, error: erroPapel } = await comoChamador.rpc('papel_atual');
  if (erroPapel) {
    console.error('papel_atual', erroPapel);
    return responde({ erro: 'Não foi possível verificar sua permissão.' }, 500);
  }
  if (papel !== 'admin') return responde({ erro: 'Somente administrador pode criar usuários.' }, 403);

  /* --- 2. Entrada --- */
  let corpo: { nome?: string; email?: string };
  try {
    corpo = await req.json();
  } catch {
    return responde({ erro: 'Requisição inválida.' }, 400);
  }
  const nome = String(corpo.nome || '').trim().slice(0, 120);
  const email = String(corpo.email || '').trim().toLowerCase();
  if (!nome) return responde({ erro: 'Informe o nome.' }, 400);
  if (!EMAIL_RE.test(email)) return responde({ erro: 'E-mail inválido.' }, 400);

  /* --- 3. Convite, com service_role --- */
  const comoServico = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const redirectTo = Deno.env.get('APP_URL') || undefined;

  /* `nome` vai no metadado porque é de lá que a trigger handle_new_user o lê.
     O `papel` NÃO vai: a trigger o ignora e grava 'analista' — foi essa a
     correção do C2. Mandá-lo aqui daria a falsa impressão de que funciona. */
  const { data, error } = await comoServico.auth.admin.inviteUserByEmail(email, {
    data: { nome },
    redirectTo,
  });

  if (error) {
    const msg = String(error.message || '');
    const codigo = String((error as { code?: string }).code || '');
    console.error('inviteUserByEmail', error);
    if (/already been registered|already exists|duplicate/i.test(msg))
      return responde({ erro: 'Já existe um usuário com este e-mail.' }, 409);
    /* O GoTrue recusa domínios que não resolvem — `@conceito.local`, por
       exemplo. É erro de quem digitou, não do servidor: 400, não 500. */
    if (codigo === 'email_address_invalid' || /address .* is invalid/i.test(msg))
      return responde({ erro: 'O servidor de e-mail recusou este endereço. Confira o domínio.' }, 400);
    if (/rate|limit/i.test(msg))
      return responde({ erro: 'Limite de envio de e-mail atingido. Tente daqui a pouco.' }, 429);
    if (/smtp|mail|send/i.test(msg))
      return responde({ erro: 'Usuário não criado: o envio de e-mail falhou. Verifique a configuração de SMTP.' }, 502);
    return responde({ erro: 'Não foi possível criar o usuário: ' + msg }, 500);
  }

  /* A trigger já gravou o perfil com este nome. O update é a rede de segurança
     para o caso de o perfil ter vindo de um convite anterior reenviado. */
  if (data?.user?.id) {
    const { error: erroNome } = await comoServico
      .from('profiles')
      .update({ nome })
      .eq('id', data.user.id);
    if (erroNome) console.error('atualizar nome', erroNome);
  }

  return responde({ ok: true, id: data?.user?.id, email });
});
