/**
 * Consulta de CNPJ — os débitos 2.1 e 2.2 de docs/10-debitos-conhecidos.md.
 *
 * O QUE FOI MEDIDO ANTES DE ESCREVER ISTO (09/09/2026, curl):
 *   · brasilapi.com.br  → HTTP 200, `access-control-allow-origin: *`
 *   · receitaws.com.br  → HTTP 200, `x-ratelimit-limit: 3` (por minuto) e
 *     NENHUM header `access-control-allow-origin` para a origem do app.
 *
 * A segunda linha é o achado: o "fallback" para a ReceitaWS nunca rodou no
 * navegador — o CORS derruba a resposta antes do `if (r.ok)`. O `catch {}`
 * vazio engolia isso, e o usuário recebia "sem internet ou rede do escritório
 * bloqueando", que aponta o TI para um problema que não é dele.
 *
 * Aqui o serviço é falsificado de propósito: o que se testa é a REAÇÃO do app
 * a cada resposta (429, 404, 5xx, timeout, payload torto), não a BrasilAPI.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

/* --------------------------------------------------------------
   Ambiente falso: um `fetch` roteirizado e um relógio que anda a mão.
   -------------------------------------------------------------- */

/** Constrói o sandbox com um `fetch` que responde o roteiro, em ordem. */
function comRespostas(roteiro, extras = {}) {
  const chamadas = [];
  const fila = roteiro.slice();
  const fetchFalso = (url, opcoes) => {
    chamadas.push(String(url));
    const proximo = fila.length > 1 ? fila.shift() : fila[0];
    if (typeof proximo === 'function') return proximo(url, opcoes);
    return Promise.resolve(proximo);
  };
  const app = carregar(['src/data/cnpj.js'], {
    fetch: fetchFalso,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    Error,
    TypeError,
    ...extras,
  });
  return { app, chamadas };
}

/** Resposta HTTP de mentira, no formato que o `fetch` real devolve. */
const resposta = (status, corpo) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(corpo),
});

/** Payload mínimo e bem-formado da BrasilAPI. */
const PAYLOAD_OK = {
  cnpj: '19131243000197',
  razao_social: 'OPEN KNOWLEDGE BRASIL',
  cnae_fiscal: 9430800,
  cnae_fiscal_descricao: 'Atividades de associações de defesa de direitos sociais',
  natureza_juridica: '399-9 - Associação Privada',
  data_inicio_atividade: '2013-10-03',
  descricao_tipo_de_logradouro: 'RUA',
  logradouro: 'DR MURTINHO',
  numero: '76',
  bairro: 'BELA VISTA',
  municipio: 'SAO PAULO',
  uf: 'SP',
  cep: '01326000',
  capital_social: 0,
  descricao_situacao_cadastral: 'ATIVA',
  opcao_pelo_simples: false,
  opcao_pelo_mei: false,
  qsa: [{ nome_socio: 'FULANO DE TAL', qualificacao_socio: '10-Diretor' }],
};

/* --------------------------------------------------------------
   1. Validação ANTES de gastar requisição (débito 2.2)
   -------------------------------------------------------------- */

test('CNPJ com dígito verificador errado nem chega a virar requisição', async () => {
  const { app, chamadas } = comRespostas([resposta(200, PAYLOAD_OK)]);
  await assert.rejects(() => app.buscarCNPJ('19131243000198'), /d[íi]gito verificador/i);
  assert.deepEqual(chamadas, [], 'não pode consumir cota de um serviço com limite de 3/min');
});

test('CNPJ com menos de 14 dígitos é recusado no cliente', async () => {
  const { app, chamadas } = comRespostas([resposta(200, PAYLOAD_OK)]);
  await assert.rejects(() => app.buscarCNPJ('1913124'), /14 d[íi]gitos/i);
  assert.deepEqual(chamadas, []);
});

test('máscara, espaço e lixo em volta não atrapalham', async () => {
  const { app, chamadas } = comRespostas([resposta(200, PAYLOAD_OK)]);
  const o = await app.buscarCNPJ('  19.131.243/0001-97  ');
  assert.equal(o.razaoSocial, 'OPEN KNOWLEDGE BRASIL');
  assert.match(chamadas[0], /\/19131243000197$/);
});

/* --------------------------------------------------------------
   2. Cada falha diz a verdade (débito 2.2: a mensagem apontava o TI errado)
   -------------------------------------------------------------- */

test('429 fala em limite de consultas, não em firewall', async () => {
  const { app } = comRespostas([resposta(429, {})]);
  await assert.rejects(() => app.buscarCNPJ('19131243000197'), (e) => {
    assert.match(e.message, /limite de consultas/i);
    /* Citar o escritório como CONTEXTO do limite é útil ("com várias pessoas
       o limite estoura"). O que não pode voltar é o diagnóstico errado da
       mensagem antiga — mandar procurar rede, internet ou bloqueio. */
    assert.doesNotMatch(e.message, /firewall|bloquei|sem internet|sem conex/i,
      'um limite de cota não pode ser apresentado como problema de rede');
    return true;
  });
});

test('404 fala em CNPJ não encontrado', async () => {
  const { app } = comRespostas([resposta(404, {})]);
  await assert.rejects(() => app.buscarCNPJ('19131243000197'), /n[ãa]o encontrado/i);
});

test('5xx fala em serviço fora do ar', async () => {
  const { app } = comRespostas([resposta(503, {})]);
  await assert.rejects(() => app.buscarCNPJ('19131243000197'), /fora do ar|indispon[íi]vel/i);
});

test('falha de rede fala em alcance — é o único caso em que citar o firewall cabe', async () => {
  const { app } = comRespostas([() => Promise.reject(new TypeError('Failed to fetch'))]);
  await assert.rejects(() => app.buscarCNPJ('19131243000197'), /rede|firewall|alcan/i);
});

/* --------------------------------------------------------------
   3. Timeout — a tela não pode ficar em "⏳ Consultando..." para sempre
   -------------------------------------------------------------- */

test('consulta pendurada é abortada e vira mensagem de demora', async () => {
  /* O `fetch` falso nunca resolve sozinho: só o `abort` o encerra. É
     exatamente o que a BrasilAPI pendurada faz com o app hoje. */
  const { app } = comRespostas([
    (_url, opcoes) =>
      new Promise((_res, rej) => {
        opcoes.signal.addEventListener('abort', () => {
          const e = new Error('abortado');
          e.name = 'AbortError';
          rej(e);
        });
      }),
  ]);
  await assert.rejects(() => app.buscarCNPJ('19131243000197', { timeoutMs: 20 }), /demor|tempo/i);
});

/* --------------------------------------------------------------
   4. Cache — não repetir a mesma consulta contra um serviço com cota
   -------------------------------------------------------------- */

test('o mesmo CNPJ duas vezes gera UMA requisição', async () => {
  const { app, chamadas } = comRespostas([resposta(200, PAYLOAD_OK)]);
  const a = await app.buscarCNPJ('19131243000197');
  const b = await app.buscarCNPJ('19.131.243/0001-97');
  assert.equal(chamadas.length, 1, 'a segunda tem de sair do cache');
  assert.deepEqual(a, b);
});

test('o cache não devolve o mesmo OBJETO — quem chama edita o cadastro em cima', async () => {
  const { app } = comRespostas([resposta(200, PAYLOAD_OK)]);
  const a = await app.buscarCNPJ('19131243000197');
  a.razaoSocial = 'EDITADO NA TELA';
  a.socios.push({ nome: 'INTRUSO' });
  const b = await app.buscarCNPJ('19131243000197');
  assert.equal(b.razaoSocial, 'OPEN KNOWLEDGE BRASIL');
  assert.equal(b.socios.length, 1);
});

test('erro não é cacheado — o 429 de agora não condena a consulta de daqui a pouco', async () => {
  const { app, chamadas } = comRespostas([resposta(429, {}), resposta(200, PAYLOAD_OK)]);
  await assert.rejects(() => app.buscarCNPJ('19131243000197'));
  const o = await app.buscarCNPJ('19131243000197');
  assert.equal(o.razaoSocial, 'OPEN KNOWLEDGE BRASIL');
  assert.equal(chamadas.length, 2);
});

/* --------------------------------------------------------------
   5. Validar a resposta ANTES de gravar (débito 2.1)
   -------------------------------------------------------------- */

test('resposta sem razão social é recusada em vez de apagar o cadastro', async () => {
  const { app } = comRespostas([resposta(200, { ...PAYLOAD_OK, razao_social: '' })]);
  await assert.rejects(() => app.buscarCNPJ('19131243000197'), /raz[ãa]o social/i);
});

test('resposta de OUTRO CNPJ é recusada', async () => {
  /* Sem isto, um serviço confuso reescreve o cadastro da empresa errada. */
  const { app } = comRespostas([resposta(200, { ...PAYLOAD_OK, cnpj: '33000167000101' })]);
  await assert.rejects(() => app.buscarCNPJ('19131243000197'), /outro CNPJ|n[ãa]o confere/i);
});

test('campo gigante é cortado, não gravado inteiro', async () => {
  const { app } = comRespostas([
    resposta(200, { ...PAYLOAD_OK, razao_social: 'A'.repeat(5000) }),
  ]);
  const o = await app.buscarCNPJ('19131243000197');
  assert.ok(o.razaoSocial.length <= 200, `razão social ficou com ${o.razaoSocial.length} chars`);
});

test('lista de sócios absurda é cortada', async () => {
  const qsa = Array.from({ length: 500 }, (_, i) => ({ nome_socio: 'SOCIO ' + i }));
  const { app } = comRespostas([resposta(200, { ...PAYLOAD_OK, qsa })]);
  const o = await app.buscarCNPJ('19131243000197');
  assert.ok(o.socios.length <= 50, `sócios ficaram em ${o.socios.length}`);
});

test('situação cadastral desconhecida não decide se a empresa está ativa', async () => {
  /* `ativo` controla se a empresa aparece na rotina do escritório. Deixar um
     serviço de terceiro escrever esse campo a partir de texto livre foi o que
     o débito 2.1 apontou. Situação que não é do vocabulário da Receita passa
     a não mexer no campo. */
  const { app } = comRespostas([
    resposta(200, { ...PAYLOAD_OK, descricao_situacao_cadastral: 'ESTADO NOVO INVENTADO' }),
  ]);
  const o = await app.buscarCNPJ('19131243000197');
  assert.equal(o.ativo, null, 'null = não mexer no cadastro');
});

test('BAIXADA marca a empresa como inativa; ATIVA como ativa', async () => {
  const baixada = comRespostas([
    resposta(200, { ...PAYLOAD_OK, descricao_situacao_cadastral: 'BAIXADA' }),
  ]);
  assert.equal((await baixada.app.buscarCNPJ('19131243000197')).ativo, false);

  const ativa = comRespostas([resposta(200, PAYLOAD_OK)]);
  assert.equal((await ativa.app.buscarCNPJ('19131243000197')).ativo, true);
});

test('regime fiscal só é preenchido quando a Receita sabe — Real × Presumido ela não sabe', async () => {
  const semSimples = comRespostas([resposta(200, PAYLOAD_OK)]);
  const o = await semSimples.app.buscarCNPJ('19131243000197');
  assert.equal(o.regimeFiscal, '', 'string vazia não sobrescreve o cadastro em applyCNPJData');

  const mei = comRespostas([resposta(200, { ...PAYLOAD_OK, opcao_pelo_mei: true })]);
  assert.equal((await mei.app.buscarCNPJ('19131243000197')).regimeFiscal, 'MEI');
});

/* --------------------------------------------------------------
   6. Formatação — o que já existia continua igual
   -------------------------------------------------------------- */

test('o endereço é montado na ordem do cadastro', async () => {
  const { app } = comRespostas([resposta(200, PAYLOAD_OK)]);
  const o = await app.buscarCNPJ('19131243000197');
  assert.equal(o.endereco, 'RUA DR MURTINHO, 76 - BELA VISTA, SAO PAULO/SP - CEP 01326-000');
  assert.equal(o.dataAbertura, '03/10/2013');
  assert.equal(o.cnpj, '19.131.243/0001-97');
});

test('CNPJ é formatado com 14 dígitos mesmo vindo curto', () => {
  const { app } = comRespostas([resposta(200, PAYLOAD_OK)]);
  assert.equal(app.fmtCnpj14('19131243000197'), '19.131.243/0001-97');
  assert.equal(app.fmtCnpj14(19131243000197), '19.131.243/0001-97');
});

test('o dígito verificador aceita os CNPJs reais e recusa os capicuas', () => {
  const { app } = comRespostas([resposta(200, PAYLOAD_OK)]);
  assert.equal(app.cnpjDvOk('19131243000197'), true);
  assert.equal(app.cnpjDvOk('33000167000101'), true);
  assert.equal(app.cnpjDvOk('00000000000000'), false, 'tudo zero passa no módulo 11 por acidente');
  assert.equal(app.cnpjDvOk('11111111111111'), false);
});
