/* ============================ ESCAPE ============================ */
/*
 * Extraído do app.js na fase 02 (tarefa 2.3).
 *
 * O esc() original escapava só `& < > "`. Deixava passar a aspa simples e a
 * crase. Hoje isso NÃO é explorável — a varredura confirmou que não existe
 * atributo delimitado por aspas simples com interpolação. É defesa em
 * profundidade: no instante em que alguém escrever attr='${...}', vira XSS.
 *
 * Escapar NÃO é a correção do C4. Tirar o dado de dentro de string de código é
 * — ver a delegação de eventos em app.js. Isto aqui é a segunda camada.
 */

const ESCAPES_HTML = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

/** Escapa texto para interpolação em HTML. Cobre os seis caracteres. */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"'`]/g, (c) => ESCAPES_HTML[c]);
}

/**
 * Igual a esc(), com nome que diz o contexto. Existe para que
 * `title="${escAttr(v)}"` e `title='${escAttr(v)}'` sejam ambos seguros sem
 * quem escreve ter de lembrar qual delimitador foi usado.
 */
function escAttr(s) {
  return esc(s);
}
