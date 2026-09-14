import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carregar, localStorageFake } from '../helpers/carregar.mjs';
import { readFileSync } from 'node:fs';

function novo(limite) {
  return carregar('src/security/backup.js', { localStorage: localStorageFake(limite) });
}

const bom = () => ({
  empresas: [
    {
      id: 'ek4xnnoubgv',
      codigo: '001',
      razaoSocial: 'ALFA COMERCIO LTDA',
      cnpj: '11222333000181',
      responsavel: 'Ana',
      regimeFiscal: 'Simples Nacional',
      ativo: true,
      socios: [{ nome: 'Socio Um', cpf: '12345678901', pct: 100 }],
      lancamentos: { '2025-01': { receitas: 250000, compras: 120000 } },
    },
  ],
  config: {
    impostos: [
      { nome: 'PIS', aliquota: 0.0165 },
      { nome: 'IPI', aliquota: 0 },
    ],
  },
});

/* ---------- aceita o que é legítimo ---------- */

test('aceita um backup bem formado', () => {
  const { validarBackup } = novo();
  assert.equal(validarBackup(bom()).ok, true);
});

test('aceita empresa sem lancamentos, sem socios e sem config', () => {
  const { validarBackup } = novo();
  const r = validarBackup({ empresas: [{ id: 'e123abc', razaoSocial: 'X' }] });
  assert.equal(r.ok, true, r.motivo);
});

test('aceita base vazia — o contador pode restaurar um backup sem empresas', () => {
  const { validarBackup } = novo();
  assert.equal(validarBackup({ empresas: [] }).ok, true);
});

/* ---------- rejeita o ataque ---------- */

test('rejeita o payload de XSS no id — critério de saída 1 da fase', () => {
  const { validarBackup } = novo();
  const d = bom();
  d.empresas[0].id = "x');alert(1);//";
  const r = validarBackup(d);
  assert.equal(r.ok, false);
  assert.match(r.campo, /empresas\[0\]\.id/);
});

test('rejeita id com aspa dupla, sinal de maior e crase', () => {
  const { validarBackup } = novo();
  for (const mau of ['a"b', 'a<b', 'a`b', "a'b", 'a b', 'a/b']) {
    const d = bom();
    d.empresas[0].id = mau;
    assert.equal(validarBackup(d).ok, false, `deixou passar id ${JSON.stringify(mau)}`);
  }
});

/* ---------- rejeita o malformado, dizendo qual campo ---------- */

test('rejeita empresas que não é array', () => {
  const { validarBackup } = novo();
  const r = validarBackup({ empresas: { 0: { id: 'e1' } } });
  assert.equal(r.ok, false);
  assert.equal(r.campo, 'empresas');
});

test('rejeita empresa sem id', () => {
  const { validarBackup } = novo();
  const r = validarBackup({ empresas: [{ razaoSocial: 'X' }] });
  assert.equal(r.ok, false);
  assert.equal(r.campo, 'empresas[0].id');
});

test('rejeita ids duplicados', () => {
  const { validarBackup } = novo();
  const r = validarBackup({ empresas: [{ id: 'e1' }, { id: 'e1' }] });
  assert.equal(r.ok, false);
  assert.match(r.campo, /empresas\[1\]\.id/);
});

test('rejeita chave de competência fora do formato AAAA-MM', () => {
  const { validarBackup } = novo();
  const d = bom();
  d.empresas[0].lancamentos = { janeiro: {} };
  const r = validarBackup(d);
  assert.equal(r.ok, false);
  assert.match(r.campo, /lancamentos/);
  assert.match(r.motivo, /AAAA-MM/);
});

test('rejeita mês 13', () => {
  const { validarBackup } = novo();
  const d = bom();
  d.empresas[0].lancamentos = { '2025-13': {} };
  assert.equal(validarBackup(d).ok, false);
});

test('rejeita imposto com aliquota não numérica', () => {
  const { validarBackup } = novo();
  const d = bom();
  d.config.impostos = [{ nome: 'PIS', aliquota: '0,0165' }];
  const r = validarBackup(d);
  assert.equal(r.ok, false);
  assert.match(r.campo, /config\.impostos\[0\]\.aliquota/);
});

test('rejeita valor numérico contaminado no lançamento', () => {
  const { validarBackup } = novo();
  const d = bom();
  d.empresas[0].lancamentos['2025-01'].receitas = { toString: 1 };
  const r = validarBackup(d);
  assert.equal(r.ok, false);
  assert.match(r.campo, /receitas/);
});

test('a mensagem sempre nomeia o campo — nunca "arquivo inválido"', () => {
  const { validarBackup } = novo();
  for (const ruim of [null, [], 'texto', 42, {}, { empresas: 'x' }]) {
    const r = validarBackup(ruim);
    assert.equal(r.ok, false);
    assert.ok(r.campo && r.motivo, `sem campo/motivo para ${JSON.stringify(ruim)}`);
  }
});

/* ---------- limite de tamanho, antes do JSON.parse ---------- */

test('rejeita arquivo acima do limite antes de fazer parse', () => {
  const { tamanhoAceitavel, LIMITE_BACKUP_BYTES } = novo();
  assert.equal(tamanhoAceitavel(LIMITE_BACKUP_BYTES), true);
  assert.equal(tamanhoAceitavel(LIMITE_BACKUP_BYTES + 1), false);
});

/* ---------- snapshot desfazível ---------- */

test('snapshot guarda a base atual e permite desfazer', () => {
  const ctx = novo();
  const antes = bom();
  assert.equal(ctx.temSnapshot(), false);
  assert.equal(ctx.snapshotAntesDeRestaurar(antes).ok, true);
  assert.equal(ctx.temSnapshot(), true);
  assert.deepEqual(ctx.desfazerRestauracao(), antes);
});

test('só existe um snapshot — o novo sobrescreve o anterior', () => {
  const ctx = novo();
  ctx.snapshotAntesDeRestaurar({ empresas: [{ id: 'e1' }] });
  ctx.snapshotAntesDeRestaurar({ empresas: [{ id: 'e2' }] });
  assert.equal(ctx.desfazerRestauracao().empresas[0].id, 'e2');
});

test('desfazer sem snapshot devolve null em vez de estourar', () => {
  const ctx = novo();
  assert.equal(ctx.desfazerRestauracao(), null);
});

test('snapshot que não cabe na quota reporta falha em vez de fingir sucesso', () => {
  const ctx = novo(10); // 10 bytes de limite
  const r = ctx.snapshotAntesDeRestaurar(bom());
  assert.equal(r.ok, false);
  assert.ok(r.erro);
  assert.equal(ctx.temSnapshot(), false);
});

/* ---------- fixtures ---------- */

test('a fixture maliciosa é rejeitada', () => {
  const { validarBackup } = novo();
  const d = JSON.parse(readFileSync('test/fixtures/backup-malicioso.json', 'utf8'));
  assert.equal(validarBackup(d).ok, false);
});

test('a fixture malformada é rejeitada', () => {
  const { validarBackup } = novo();
  const d = JSON.parse(readFileSync('test/fixtures/backup-malformado.json', 'utf8'));
  assert.equal(validarBackup(d).ok, false);
});

test('a fixture real do app é aceita', () => {
  const { validarBackup } = novo();
  const d = JSON.parse(readFileSync('test/fixtures/backup-real.json', 'utf8'));
  const r = validarBackup(d);
  assert.equal(r.ok, true, `validador reprovou backup real: ${r.campo} — ${r.motivo}`);
});

test('15: implantação de ICMS da filial — número e competência AAAA-MM', () => {
  const { validarBackup } = novo();
  const b = bom();
  b.empresas[0].filiais = [{ cnpj: '11222333000262', apelido: 'Loja', icmsImplantValor: 300, icmsImplantComp: '2026-08' }];
  assert.equal(validarBackup(b).ok, true);
  b.empresas[0].filiais[0].icmsImplantComp = '08/2026';
  assert.equal(validarBackup(b).ok, false);
  b.empresas[0].filiais[0].icmsImplantComp = '';
  b.empresas[0].filiais[0].icmsImplantValor = '300';
  assert.equal(validarBackup(b).ok, false);
});
