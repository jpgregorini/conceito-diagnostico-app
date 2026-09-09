/* ============================================================
   FASE 04 · 4.4 — Autorização

   Regra atual do cliente: admin e analista têm o mesmo acesso a tudo;
   só a tela de usuários é de admin.

   O ponto do arquivo NÃO é a regra — é o formato. A variante antiga
   espalhou autorização em seis monkey patches, e três deles existiam
   para não fazer nada. Aqui a regra inteira cabe em duas tabelas: para
   restringir algo depois, acrescenta-se uma linha em ACOES_ADMIN, não
   se caça override.

   Isto é conveniência de interface, não segurança. Quem decide de
   verdade é a RLS do banco (fase 03): esconder um botão não impede
   ninguém de chamar a API.
   ============================================================ */

/* Ações que só o admin faz. Tudo que não está aqui, analista também faz.
   `tributos` entrou na fase 05 (A1): alterar uma alíquota muda o DRE de
   TODAS as empresas de uma vez — não é operação de rotina de analista. A
   RLS (`config_tributos_write`) é quem decide de verdade; aqui é só para o
   analista não digitar a tabela inteira antes de descobrir.

   `reabrir` entrou por feedback do escritório. Note que `fechar` NÃO está
   aqui: fechar continua sendo rotina de analista. O que saiu da rotina foi
   desfazer — reabrir devolve à edição um mês já auditado e muda o saldo
   credor de ICMS dos meses seguintes (6.6), que podem estar na mão de outra
   pessoa. Quem decide de verdade é `reabrir_competencia()` no banco (009);
   aqui é só para o analista não escrever a justificativa antes de descobrir
   que não pode. */
const ACOES_ADMIN = ['usuarios', 'tributos', 'reabrir'];

/* Navegações restritas. Chave = `state.nav`. */
const NAV_ADMIN = ['usuarios', 'importar'];

function can(acao) {
  /* Sem sessão não há permissão nenhuma — nem a de leitura. É o que impede
     `can('fechar')` de responder `true` numa tela de login. */
  if (!AUTH.id) return false;
  if (ACOES_ADMIN.indexOf(acao) >= 0) return AUTH.papel === 'admin';
  return AUTH.papel === 'admin' || AUTH.papel === 'analista';
}

function navPermitido(n) {
  if (NAV_ADMIN.indexOf(n) >= 0) return AUTH.papel === 'admin';
  return !!AUTH.id;
}

/* Guard com aviso, para os pontos de ação. Devolve `true` quando pode
   seguir — a chamada vira `if(!exigir('fechar')) return;`. */
function exigir(acao, aviso) {
  if (can(acao)) return true;
  toast(aviso || 'Seu perfil não permite esta ação.', 'err');
  return false;
}
