import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar } from '../helpers/carregar.mjs';

const { esc, escAttr } = carregar('src/security/escape.js');

test('esc escapa os seis caracteres perigosos', () => {
  assert.equal(esc('&'), '&amp;');
  assert.equal(esc('<'), '&lt;');
  assert.equal(esc('>'), '&gt;');
  assert.equal(esc('"'), '&quot;');
  assert.equal(esc("'"), '&#39;');
  assert.equal(esc('`'), '&#96;');
});

test('esc neutraliza payload de XSS em texto', () => {
  assert.equal(
    esc('<img src=x onerror=alert(1)>'),
    '&lt;img src=x onerror=alert(1)&gt;'
  );
});

test('esc fecha o buraco de atributo com aspas simples', () => {
  // Era esta a lacuna: `attr='${esc(v)}'` escapava tudo menos a aspa simples.
  const v = "x' onmouseover='alert(1)";
  const html = `<div title='${esc(v)}'>`;
  assert.ok(!/title='x'/.test(html), 'a aspa simples não pode fechar o atributo');
  assert.ok(html.includes('&#39;'));
});

test('esc não escapa o & já escapado duas vezes de forma errada', () => {
  // Escape simples: & vira &amp; uma vez. Reaplicar é responsabilidade de quem chama.
  assert.equal(esc('a & b'), 'a &amp; b');
});

test('esc trata null, undefined e números como o original', () => {
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
  assert.equal(esc(0), '0');
  assert.equal(esc(false), 'false');
});

test('escAttr serve para valor dentro de atributo', () => {
  const v = `a"b'c<d>e&f\`g`;
  const out = escAttr(v);
  for (const c of ['"', "'", '<', '>', '`']) {
    assert.ok(!out.includes(c), `escAttr deixou passar ${c}`);
  }
});
