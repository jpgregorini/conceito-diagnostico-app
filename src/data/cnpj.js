/* ============================================================
   CONSULTA DE CNPJ NA BASE DA RECEITA

   Saiu do app.js e virou módulo próprio para caber num teste: a regra
   inteira aqui é sobre o que fazer quando o serviço de fora NÃO responde
   como esperado, e isso não se verifica clicando na tela.

   ------------------------------------------------------------
   O QUE FOI MEDIDO, 09/09/2026, contra os dois serviços reais
   ------------------------------------------------------------
   brasilapi.com.br/api/cnpj/v1/…
       HTTP 200 · access-control-allow-origin: * · 70-120 ms em cache,
       1-2 s quando o cache do Vercel erra.

   receitaws.com.br/v1/cnpj/…
       HTTP 200 · x-ratelimit-limit: 3 (por minuto)
       · NENHUM access-control-allow-origin para a origem do app.

   A última linha é a que muda o desenho: a ReceitaWS estava no código como
   "fallback", mas o navegador nunca chegou a ler a resposta dela — o CORS
   derruba antes. O `catch {}` vazio que existia engolia esse erro em
   silêncio, e o usuário terminava com "sem internet ou rede do escritório
   bloqueando o serviço" — uma frase que manda abrir chamado com o TI para
   um problema que não é de rede.

   O fallback morto saiu. Restou UM provedor, e isso está registrado como
   risco em docs/10-debitos-conhecidos.md (2.2): manter código que não roda
   não era redundância, era a ilusão dela.

   ------------------------------------------------------------
   O que este módulo NÃO resolve
   ------------------------------------------------------------
   O limite por ORIGEM. O escritório sai por um IP só; se 15 pessoas
   consultarem no mesmo minuto, o serviço responde 429 e nenhum cache de
   navegador conserta isso — o cache aqui poupa a REPETIÇÃO de um mesmo
   usuário, não o pico coletivo. A saída para o pico é um cache do lado do
   servidor (a Edge Function já existe), e continua orçada em 2.2.
   ============================================================ */

/* 12 s: acima disso a pessoa já concluiu que travou e clicou de novo. O
   valor é passável por argumento para o teste não precisar esperar. */
const CNPJ_TIMEOUT_MS = 12000;

/* 24 h. O cadastro na Receita muda em dias, não em minutos — reconsultar o
   mesmo CNPJ na mesma sessão é desperdício de uma cota escassa. Some no
   refresh: é memória, não localStorage, porque o dado é de terceiro e o
   débito 2.4 já pesa o que este app grava em texto puro no navegador. */
const CNPJ_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/* Tetos de gravação (débito 2.1). A resposta vinha de fora e entrava no
   cadastro sem ninguém olhar o tamanho. */
const CNPJ_MAX_TEXTO = 200;
const CNPJ_MAX_ENDERECO = 400;
const CNPJ_MAX_SOCIOS = 50;

/* O vocabulário de situação cadastral da Receita. Fora desta lista o app NÃO
   decide se a empresa está ativa — `ativo` controla quem aparece na rotina do
   escritório, e texto livre de terceiro não manda nisso. */
const CNPJ_SITUACOES = {
  ATIVA: true,
  BAIXADA: false,
  SUSPENSA: false,
  INAPTA: false,
  NULA: false,
};

const cnpjCache = new Map();

/** Erro de consulta de CNPJ. Existe para a tela distinguir do resto. */
function ErroCNPJ(mensagem) {
  const e = new Error(mensagem);
  e.nome = 'ErroCNPJ';
  return e;
}

function soDigitos(s) {
  return String(s == null ? '' : s).replace(/\D/g, '');
}

/**
 * Dígito verificador do CNPJ (módulo 11).
 *
 * Vale a pena porque a consulta tem cota: um dígito trocado que hoje vira
 * requisição, 404 e "não encontrado na base da Receita" passa a ser
 * respondido na hora, sem gastar do limite nem sugerir que a empresa não
 * existe. As sequências repetidas (00000000000000, 11111111111111) passam no
 * módulo 11 por acidente aritmético e são barradas à parte.
 */
function cnpjDvOk(valor) {
  const d = soDigitos(valor);
  if (d.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(d)) return false;
  const dv = (ate) => {
    let peso = ate - 7;
    let soma = 0;
    for (let i = 0; i < ate; i++) {
      soma += Number(d[i]) * peso;
      peso = peso - 1 === 1 ? 9 : peso - 1;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}

function fmtCnpj14(d) {
  d = soDigitos(d).padStart(14, '0');
  return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}
function isoToBr(s) {
  if (!s) return '';
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s);
}
function fmtCep(c) {
  c = soDigitos(c);
  return c.length === 8 ? c.replace(/^(\d{5})(\d{3})$/, '$1-$2') : c;
}
function montaEndereco(p) {
  return [
    [p.tipo, p.logradouro].filter(Boolean).join(' '),
    p.numero ? ', ' + p.numero : '',
    p.complemento ? ' ' + p.complemento : '',
    p.bairro ? ' - ' + p.bairro : '',
    p.municipio || p.uf ? ', ' + [p.municipio, p.uf].filter(Boolean).join('/') : '',
    p.cep ? ' - CEP ' + fmtCep(p.cep) : '',
  ]
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^,\s*/, '');
}

/* Texto de terceiro que vai virar campo de cadastro: vira string, perde
   espaço em volta e é cortado. Não escapa HTML — isso é trabalho do `esc()`
   na hora de renderizar, e fazer aqui gravaria `&amp;` dentro do dado. */
function textoLimitado(v, max) {
  if (v == null) return '';
  const s = String(typeof v === 'object' ? '' : v).trim();
  return s.length > max ? s.slice(0, max).trim() : s;
}

/**
 * BrasilAPI → o formato do cadastro.
 *
 * `regimeFiscal` sai vazio quando não é MEI nem Simples: a Receita informa
 * essas duas opções e nada sobre Lucro Real × Presumido. String vazia é
 * deliberada — `applyCNPJData` só sobrescreve campo com valor, então vazio
 * preserva o que o contador já cadastrou.
 *
 * `ativo` é `null` quando a situação não está no vocabulário conhecido, e
 * `null` significa "não mexa neste campo".
 */
function mapBrasilAPI(j) {
  const situacao = textoLimitado(j.descricao_situacao_cadastral, 40).toUpperCase();
  const socios = Array.isArray(j.qsa) ? j.qsa.slice(0, CNPJ_MAX_SOCIOS) : [];
  return {
    razaoSocial: textoLimitado(j.razao_social, CNPJ_MAX_TEXTO),
    cnpj: fmtCnpj14(j.cnpj),
    cnae:
      (j.cnae_fiscal ? String(j.cnae_fiscal) : '') +
      (j.cnae_fiscal_descricao ? ' - ' + textoLimitado(j.cnae_fiscal_descricao, CNPJ_MAX_TEXTO) : ''),
    ramo: textoLimitado(j.cnae_fiscal_descricao, CNPJ_MAX_TEXTO),
    tipoJuridico: textoLimitado(j.natureza_juridica, CNPJ_MAX_TEXTO),
    dataAbertura: isoToBr(j.data_inicio_atividade),
    endereco: textoLimitado(
      montaEndereco({
        tipo: j.descricao_tipo_de_logradouro,
        logradouro: j.logradouro,
        numero: j.numero,
        complemento: j.complemento,
        bairro: j.bairro,
        municipio: j.municipio,
        uf: j.uf,
        cep: j.cep,
      }),
      CNPJ_MAX_ENDERECO,
    ),
    capitalSocial:
      j.capital_social != null && Number.isFinite(Number(j.capital_social))
        ? 'R$ ' + Number(j.capital_social).toLocaleString('pt-BR', { minimumFractionDigits: 2 })
        : '',
    regimeFiscal: j.opcao_pelo_mei ? 'MEI' : j.opcao_pelo_simples ? 'Simples Nacional' : '',
    situacao,
    ativo: Object.prototype.hasOwnProperty.call(CNPJ_SITUACOES, situacao)
      ? CNPJ_SITUACOES[situacao]
      : null,
    socios: socios.map((s) => ({
      nome: textoLimitado(s && s.nome_socio, CNPJ_MAX_TEXTO),
      cpf: '',
      nascimento: '',
      cotasValor: '',
      cotasPct: '',
      endereco: textoLimitado(s && s.qualificacao_socio, CNPJ_MAX_TEXTO),
    })),
  };
}

/**
 * Débito 2.1 — a resposta é conferida ANTES de encostar no cadastro.
 *
 * Duas checagens, as duas por um estrago concreto:
 *   · sem razão social, o cadastro da empresa ficaria com o nome apagado;
 *   · CNPJ diferente do consultado significa que a resposta é de OUTRA
 *     empresa, e gravá-la reescreveria a ficha errada.
 */
function validarDadosCNPJ(o, digitosPedidos) {
  if (!o || typeof o !== 'object') throw ErroCNPJ('O serviço devolveu uma resposta vazia.');
  if (!o.razaoSocial)
    throw ErroCNPJ('O serviço respondeu sem a razão social — nada foi alterado no cadastro.');
  const devolvido = soDigitos(o.cnpj);
  if (devolvido && devolvido !== digitosPedidos)
    throw ErroCNPJ(
      'O serviço respondeu com outro CNPJ (' +
        fmtCnpj14(devolvido) +
        ') — não confere com o consultado. Nada foi alterado.',
    );
  return o;
}

/** Cópia rasa o bastante para a tela editar sem contaminar o cache. */
function clonarDados(o) {
  return Object.assign({}, o, { socios: (o.socios || []).map((s) => Object.assign({}, s)) });
}

/** A mensagem certa para cada código — é o coração do débito 2.2. */
function erroDeStatus(status) {
  if (status === 404) return ErroCNPJ('CNPJ não encontrado na base da Receita.');
  if (status === 429)
    return ErroCNPJ(
      'Limite de consultas atingido. O serviço é gratuito e conta por origem — ' +
        'com várias pessoas no escritório o limite estoura em horário de pico. ' +
        'Espere cerca de um minuto e tente de novo, ou preencha pelo PDF.',
    );
  if (status >= 500)
    return ErroCNPJ(
      'A base de consulta (BrasilAPI) está fora do ar no momento (erro ' +
        status +
        '). Não é problema do seu computador nem da rede. Tente mais tarde ou preencha pelo PDF.',
    );
  return ErroCNPJ('O serviço de consulta respondeu com erro ' + status + '. Tente de novo.');
}

/**
 * Consulta um CNPJ e devolve os campos já no formato do cadastro.
 *
 * Lança `ErroCNPJ` com um texto que já serve para mostrar na tela — cada
 * ramo abaixo existe porque a mensagem antiga, única, mandava a pessoa
 * investigar a coisa errada.
 */
async function buscarCNPJ(raw, opcoes) {
  const cfg = opcoes || {};
  const d = soDigitos(raw);
  if (d.length !== 14) throw ErroCNPJ('CNPJ inválido — informe os 14 dígitos.');
  if (!cnpjDvOk(d))
    throw ErroCNPJ('CNPJ inválido — o dígito verificador não confere. Confira o número digitado.');

  const emCache = cnpjCache.get(d);
  if (emCache && Date.now() - emCache.em < CNPJ_CACHE_TTL_MS) return clonarDados(emCache.dados);

  /* Sem isto a tela fica em "⏳ Consultando a Receita Federal..." enquanto a
     requisição estiver pendurada — que, para quem olha, é indistinguível de
     travado. */
  const ctrl = new AbortController();
  const limite = setTimeout(() => ctrl.abort(), cfg.timeoutMs || CNPJ_TIMEOUT_MS);

  let r;
  try {
    r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + d, { signal: ctrl.signal });
  } catch (e) {
    if (e && e.name === 'AbortError')
      throw ErroCNPJ(
        'A consulta demorou demais e foi interrompida. O serviço pode estar lento — ' +
          'tente de novo em instantes ou preencha pelo PDF.',
      );
    /* Aqui — e só aqui — falar em rede faz sentido: `fetch` só rejeita assim
       quando o pacote não foi ou não voltou. */
    throw ErroCNPJ(
      'Não consegui alcançar o serviço de consulta. Pode ser falta de internet ou ' +
        'bloqueio da rede do escritório a brasilapi.com.br. Use o PDF ou preencha manualmente.',
    );
  } finally {
    clearTimeout(limite);
  }

  if (!r.ok) throw erroDeStatus(r.status);

  let json;
  try {
    json = await r.json();
  } catch (e) {
    throw ErroCNPJ('O serviço respondeu num formato que não reconheço. Tente de novo.');
  }

  const dados = validarDadosCNPJ(mapBrasilAPI(json), d);
  /* Só o sucesso entra no cache: guardar um 429 condenaria a consulta
     seguinte, que provavelmente já teria passado. */
  cnpjCache.set(d, { em: Date.now(), dados });
  return clonarDados(dados);
}

/** Para o teste e para um "limpar cache" futuro. */
function limparCacheCNPJ() {
  cnpjCache.clear();
}
