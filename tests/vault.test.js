'use strict';
// Rodar: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const Vault = require('../js/vault.js');

const FAST = { iter: 1000, recoveryIter: 1000 }; // nos testes, poucas iterações para rodar rápido

test('cria o cofre e abre com a senha certa', async () => {
  const { record, recoveryCode, key } = await Vault.create('senha-forte-123', FAST);
  assert.match(recoveryCode, /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  const box = await Vault.encrypt(key, { saldo: 123456 }, 'uid1');
  assert.ok(!JSON.stringify(record).includes('123456'));
  assert.ok(!box.ct.includes('123456'));
  const opened = await Vault.unlock(record, 'senha-forte-123');
  assert.deepEqual(await Vault.decrypt(opened.key, box, 'uid1'), { saldo: 123456 });
});

test('senha errada não abre', async () => {
  const { record } = await Vault.create('senha-certa-123', FAST);
  assert.equal(await Vault.unlock(record, 'senha-errada-123'), null);
});

test('chave de recuperação abre e aceita digitação torta', async () => {
  const { record, recoveryCode, key } = await Vault.create('qualquer-senha-1', FAST);
  const box = await Vault.encrypt(key, [1, 2, 3], 'u');
  const messy = recoveryCode.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l');
  const opened = await Vault.unlockWithRecovery(record, messy);
  assert.deepEqual(await Vault.decrypt(opened.key, box, 'u'), [1, 2, 3]);
  assert.equal(await Vault.unlockWithRecovery(record, Vault.newRecoveryCode()), null);
});

test('trocar a senha mantém os dados e invalida a senha antiga', async () => {
  const { record, raw, key } = await Vault.create('senha-antiga-1', FAST);
  const box = await Vault.encrypt(key, 'dados', 'u');
  const next = await Vault.rewrapPassword(record, raw, 'senha-nova-22', FAST);
  assert.equal(await Vault.unlock(next, 'senha-antiga-1'), null);
  const opened = await Vault.unlock(next, 'senha-nova-22');
  assert.equal(await Vault.decrypt(opened.key, box, 'u'), 'dados');
  assert.deepEqual(next.recovery, record.recovery); // recuperação continua valendo
});

test('bloco de um usuário não abre como se fosse de outro, nem adulterado', async () => {
  const { key } = await Vault.create('x-senha-123', FAST);
  const box = await Vault.encrypt(key, { a: 1 }, 'dono');
  await assert.rejects(Vault.decrypt(key, box, 'outro'));
  const tampered = { ...box, ct: box.ct.slice(0, -4) + (box.ct.endsWith('AAAA') ? 'BBBB' : 'AAAA') };
  await assert.rejects(Vault.decrypt(key, tampered, 'dono'));
});

test('chave de dados não pode ser extraída', async () => {
  const { key } = await Vault.create('y-senha-123', FAST);
  assert.equal(key.extractable, false);
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', key));
});

test('força da senha', () => {
  assert.equal(Vault.passwordScore('123456789012'), 0);
  assert.equal(Vault.passwordScore('fulano2026!', 'fulano@x.com'), 0);
  assert.ok(Vault.passwordScore('Cavalo-Bateria-Grampo-9') >= 3);
  assert.ok(Vault.passwordScore('abc') < 2);
});

test('iterações reais da senha (OWASP)', async () => {
  assert.equal(Vault.PASSWORD_ITER, 600000);
  const t = Date.now();
  const { record } = await Vault.create('medindo-tempo-1');
  assert.equal(record.password.iter, 600000);
  assert.ok(Date.now() - t < 10000, 'criar o cofre deve levar poucos segundos');
});

test('senha mínima de 8 caracteres aceita senha curta mas variada', () => {
  assert.equal(Vault.MIN_PASSWORD, 8);
  assert.ok(Vault.passwordScore('Ab1!xyzw', 'mdalmacio') >= 2);
  assert.equal(Vault.passwordScore('joaosilva1!', 'joaosilva'), 0); // não pode conter o login
});
