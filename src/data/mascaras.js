/* ============================================================
   FASE 15 — Máscaras de digitação (pedido de 14/09/2026)

   Conforme o usuário digita, o campo ganha ponto, vírgula ou barra:
   · valor em reais: os dígitos entram pela direita, como na maquininha
     (123456 → 1.234,56); o sinal de menos é aceito;
   · data: dd/mm/aaaa;
   · competência: mm/aaaa.

   O que é GRAVADO não muda: `parseNum` já lê "1.234,56"; a competência
   continua 'AAAA-MM' e o filtro da auditoria continua 'AAAA-MM-DD'. As
   conversões ficam aqui para a tela não inventar formato.

   Puro: não lê `db`, `state` nem DOM.
   ============================================================ */

/* Valor em reais digitado: só os dígitos contam, os dois últimos são centavos. */
function mascaraMoeda(texto) {
  const s = String(texto == null ? '' : texto);
  const negativo = s.indexOf('-') >= 0;
  const digitos = s.replace(/\D/g, '').replace(/^0+/, '');
  if (!digitos) return negativo ? '-' : '';
  const cheio = digitos.padStart(3, '0');
  const inteiro = cheio.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (negativo ? '-' : '') + inteiro + ',' + cheio.slice(-2);
}

/* Valor COLADO: respeita a vírgula ou o ponto decimal de quem colou
   ("1234,5" e "1234.5" viram 1.234,50), em vez de ler tudo como centavos. */
function moedaDeTextoColado(texto) {
  let s = String(texto == null ? '' : texto).replace(/[^\d,.-]/g, '');
  const negativo = s.indexOf('-') >= 0;
  s = s.replace(/-/g, '');
  if (!/\d/.test(s)) return '';
  let n;
  if (s.indexOf(',') >= 0) n = Number(s.replace(/\./g, '').replace(',', '.'));
  else if (/\.\d{1,2}$/.test(s)) n = Number(s.replace(/\.(?=.*\.)/g, ''));
  else n = Number(s.replace(/\./g, ''));
  if (!Number.isFinite(n)) return '';
  return mascaraMoeda((negativo ? '-' : '') + String(Math.round(n * 100)));
}

function mascaraData(texto) {
  const d = String(texto == null ? '' : texto).replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return d.slice(0, 2) + '/' + d.slice(2);
  return d.slice(0, 2) + '/' + d.slice(2, 4) + '/' + d.slice(4);
}

function mascaraCompetencia(texto) {
  const d = String(texto == null ? '' : texto).replace(/\D/g, '').slice(0, 6);
  return d.length <= 2 ? d : d.slice(0, 2) + '/' + d.slice(2);
}

/* 'mm/aaaa' → 'AAAA-MM'. Vazio → ''. Incompleto ou mês fora de 01–12 → null. */
function competenciaParaChave(texto) {
  const s = String(texto == null ? '' : texto).trim();
  if (!s) return '';
  const m = s.match(/^(\d{2})\/(\d{4})$/);
  if (!m || +m[1] < 1 || +m[1] > 12) return null;
  return m[2] + '-' + m[1];
}

function chaveParaCompetencia(chave) {
  const m = String(chave == null ? '' : chave).match(/^(\d{4})-(\d{2})$/);
  return m ? m[2] + '/' + m[1] : '';
}

/* 'dd/mm/aaaa' → 'AAAA-MM-DD'. Vazio → ''. Data que não existe → null. */
function dataParaISO(texto) {
  const s = String(texto == null ? '' : texto).trim();
  if (!s) return '';
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const dia = +m[1];
  const mes = +m[2];
  const ano = +m[3];
  const dt = new Date(Date.UTC(ano, mes - 1, dia));
  if (dt.getUTCFullYear() !== ano || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== dia) return null;
  return m[3] + '-' + m[2] + '-' + m[1];
}

function isoParaData(iso) {
  const m = String(iso == null ? '' : iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}
