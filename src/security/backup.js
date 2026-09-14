/* ============================ BACKUP ============================ */
/*
 * Fase 02, tarefa 2.2.
 *
 * Antes: importBackup() verificava `if(!d.empresas) throw 0` e em seguida
 * fazia `db = d`. Duas consequências:
 *   - o id da empresa vinha do arquivo e era interpolado cru dentro de
 *     onclick (C4), então restaurar um backup executava código;
 *   - `db = d` era irreversível: restaurar o arquivo errado destruía a base
 *     inteira sem desfazer.
 *
 * E o README do cliente manda guardar backups em pasta compartilhada, ou seja,
 * o arquivo não é confiável só por estar no disco.
 *
 * Aqui não há DOM: são funções puras mais o acesso ao localStorage, para que
 * os testes rodem os MESMOS bytes que o build entrega.
 */

/**
 * 8 MB. O localStorage estoura por volta de 5 MB, então um backup legítimo
 * gerado por este app não passa disso. O limite é conferido ANTES do
 * JSON.parse — parsear 200 MB de texto trava a aba antes de qualquer validação.
 */
const LIMITE_BACKUP_BYTES = 8 * 1024 * 1024;

const SNAPSHOT_KEY = 'diagnosticoSimplesDB_v1__snapshot';

/**
 * Formato aceito de id. `uid()` gera 'e' + base36, mas bases antigas podem ter
 * outros formatos, e reprovar o backup real do contador é pior do que aceitar
 * um id esquisito. O que importa é que NADA que possa fechar uma string ou um
 * atributo passe: sem aspas, sem crase, sem < > e sem espaço.
 */
const ID_VALIDO = /^[A-Za-z0-9_-]{1,64}$/;

const COMPETENCIA_VALIDA = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Campos do lançamento que TÊM de ser número. A lista real vem de app.js
 * (CUSTOS + COMPOSICAO), passada em `opcoes.camposNumericos` — derivar ali
 * evita que este arquivo saia de sincronia com as constantes de domínio.
 * O padrão abaixo é o mínimo que vale em qualquer base.
 */
const CAMPOS_NUMERICOS_PADRAO = ['receitas', 'receita'];

const reprova = (campo, motivo) => ({ ok: false, campo, motivo });
const aprova = () => ({ ok: true });

const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Escalar seguro para exibir: string, número finito, booleano ou ausente. */
const ehEscalar = (v) =>
  v === undefined ||
  v === null ||
  typeof v === 'string' ||
  typeof v === 'boolean' ||
  (typeof v === 'number' && Number.isFinite(v));

function tamanhoAceitavel(bytes) {
  return Number(bytes) <= LIMITE_BACKUP_BYTES;
}

function idValido(id) {
  return typeof id === 'string' && ID_VALIDO.test(id);
}

/**
 * Valida a estrutura de um backup já parseado.
 * Devolve `{ok:true}` ou `{ok:false, campo, motivo}` — sempre nomeando o campo,
 * nunca um "arquivo inválido" genérico.
 */
function validarBackup(d, opcoes) {
  const numericos = new Set((opcoes && opcoes.camposNumericos) || CAMPOS_NUMERICOS_PADRAO);
  if (!ehObjeto(d)) return reprova('(raiz)', 'o arquivo não contém um objeto de backup');
  if (!Array.isArray(d.empresas)) return reprova('empresas', 'precisa ser uma lista de empresas');

  const vistos = new Set();
  for (let i = 0; i < d.empresas.length; i++) {
    const e = d.empresas[i];
    const onde = `empresas[${i}]`;
    if (!ehObjeto(e)) return reprova(onde, 'cada empresa precisa ser um objeto');

    if (!idValido(e.id))
      return reprova(
        `${onde}.id`,
        'identificador ausente ou com caracteres não permitidos (só letras, números, - e _)'
      );
    if (vistos.has(e.id)) return reprova(`${onde}.id`, `identificador repetido: ${e.id}`);
    vistos.add(e.id);

    for (const campo of ['codigo', 'razaoSocial', 'cnpj', 'responsavel', 'regimeFiscal', 'ativo'])
      if (!ehEscalar(e[campo])) return reprova(`${onde}.${campo}`, 'precisa ser texto ou número');

    if (e.socios !== undefined) {
      if (!Array.isArray(e.socios)) return reprova(`${onde}.socios`, 'precisa ser uma lista');
      for (let s = 0; s < e.socios.length; s++)
        if (!ehObjeto(e.socios[s])) return reprova(`${onde}.socios[${s}]`, 'precisa ser um objeto');
    }

    // FASE 13 — filiais do Lucro Real: o CNPJ vira chave de ICMS e o apelido vai para a tela.
    if (e.filiais !== undefined) {
      if (!Array.isArray(e.filiais)) return reprova(`${onde}.filiais`, 'precisa ser uma lista');
      for (let f = 0; f < e.filiais.length; f++) {
        const fil = e.filiais[f];
        if (!ehObjeto(fil) || !/^\d{14}$/.test(String(fil.cnpj)))
          return reprova(`${onde}.filiais[${f}]`, 'cada filial precisa de um CNPJ com 14 dígitos');
        if (fil.apelido !== undefined && !(typeof fil.apelido === 'string' && fil.apelido.length <= 200))
          return reprova(`${onde}.filiais[${f}].apelido`, 'precisa ser texto de até 200 caracteres');
        // FASE 15 — implantação do saldo credor de ICMS da filial, no Cadastro
        if (fil.icmsImplantValor != null && !(typeof fil.icmsImplantValor === 'number' && Number.isFinite(fil.icmsImplantValor)))
          return reprova(`${onde}.filiais[${f}].icmsImplantValor`, 'precisa ser um número');
        if (fil.icmsImplantComp != null && fil.icmsImplantComp !== '' && !COMPETENCIA_VALIDA.test(String(fil.icmsImplantComp)))
          return reprova(`${onde}.filiais[${f}].icmsImplantComp`, 'a competência precisa estar no formato AAAA-MM');
      }
    }

    if (e.lancamentos !== undefined) {
      if (!ehObjeto(e.lancamentos))
        return reprova(`${onde}.lancamentos`, 'precisa ser um objeto de competências');
      for (const chave of Object.keys(e.lancamentos)) {
        if (!COMPETENCIA_VALIDA.test(chave))
          return reprova(
            `${onde}.lancamentos["${chave}"]`,
            'a competência precisa estar no formato AAAA-MM'
          );
        const l = e.lancamentos[chave];
        if (!ehObjeto(l))
          return reprova(`${onde}.lancamentos["${chave}"]`, 'o lançamento precisa ser um objeto');
        for (const k of Object.keys(l)) {
          const v = l[k];
          if (numericos.has(k) && !(typeof v === 'number' && Number.isFinite(v)))
            return reprova(
              `${onde}.lancamentos["${chave}"].${k}`,
              'precisa ser um número — o cálculo do DRE depende disso'
            );
          if (Array.isArray(v) || ehEscalar(v) || ehObjeto(v)) continue;
          return reprova(`${onde}.lancamentos["${chave}"].${k}`, 'valor de tipo não aceito');
        }
        // FASE 13 — ICMS por filial: uma entrada por CNPJ de 14 dígitos.
        if (l.icmsFiliais !== undefined) {
          const ondeFil = `${onde}.lancamentos["${chave}"].icmsFiliais`;
          if (!ehObjeto(l.icmsFiliais)) return reprova(ondeFil, 'precisa ser um objeto por CNPJ');
          for (const [cnpj, v] of Object.entries(l.icmsFiliais))
            if (!/^\d{14}$/.test(cnpj) || !ehObjeto(v))
              return reprova(`${ondeFil}["${cnpj}"]`, 'a chave precisa ser um CNPJ de 14 dígitos com um objeto de valores');
        }
      }
    }
  }

  if (d.config !== undefined) {
    if (!ehObjeto(d.config)) return reprova('config', 'precisa ser um objeto');
    if (d.config.impostos !== undefined) {
      if (!Array.isArray(d.config.impostos))
        return reprova('config.impostos', 'precisa ser uma lista de impostos');
      for (let i = 0; i < d.config.impostos.length; i++) {
        const imp = d.config.impostos[i];
        if (!ehObjeto(imp)) return reprova(`config.impostos[${i}]`, 'precisa ser um objeto');
        if (typeof imp.nome !== 'string')
          return reprova(`config.impostos[${i}].nome`, 'precisa ser texto');
        if (typeof imp.aliquota !== 'number' || !Number.isFinite(imp.aliquota))
          return reprova(
            `config.impostos[${i}].aliquota`,
            'precisa ser número (use ponto decimal, não vírgula)'
          );
      }
    }
  }

  return aprova();
}

/* ---------- snapshot desfazível ---------- */

/**
 * Guarda a base atual antes de substituí-la. Um único snapshot, sobrescrito a
 * cada restauração — dois dobrariam o consumo de um localStorage que já vive
 * perto do limite.
 *
 * Devolve `{ok:false, erro}` quando não consegue gravar, em vez de fingir que
 * deu certo. Quem chama decide se prossegue sem rede de segurança.
 */
function snapshotAntesDeRestaurar(dbAtual) {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(dbAtual));
    return { ok: true };
  } catch (err) {
    try {
      localStorage.removeItem(SNAPSHOT_KEY);
    } catch {
      /* nada a fazer */
    }
    return { ok: false, erro: (err && err.message) || String(err) };
  }
}

function temSnapshot() {
  try {
    return localStorage.getItem(SNAPSHOT_KEY) !== null;
  } catch {
    return false;
  }
}

/** Devolve a base guardada, ou null se não houver snapshot utilizável. */
function desfazerRestauracao() {
  try {
    const bruto = localStorage.getItem(SNAPSHOT_KEY);
    if (bruto === null) return null;
    return JSON.parse(bruto);
  } catch {
    return null;
  }
}

function descartarSnapshot() {
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    /* nada a fazer */
  }
}
