'use strict';
/*
 * Cofre: criptografia ponta a ponta com a Web Crypto API (nativa do navegador, nada de biblioteca).
 *
 * Como funciona:
 *   1. No primeiro acesso nasce uma CHAVE DE DADOS aleatória (AES-256-GCM). É ela que tranca os números.
 *   2. Essa chave é guardada no servidor só "embrulhada" (criptografada) de dois jeitos:
 *        - pela SENHA      (PBKDF2-SHA256, 600.000 iterações -> chave que embrulha)
 *        - pela CHAVE DE RECUPERAÇÃO (mostrada uma única vez no cadastro)
 *   3. O servidor nunca recebe a chave de dados nem os números abertos: só blocos embaralhados.
 *
 * Esqueceu a senha? A chave de recuperação desembrulha a chave de dados e ela é re-embrulhada com a senha nova.
 * Perdeu as duas? Os dados não têm como voltar. Essa é a garantia de que ninguém mais consegue ler.
 */
const Vault = (() => {
  const subtle = globalThis.crypto.subtle;
  const te = new TextEncoder();
  const td = new TextDecoder();
  const MIN_PASSWORD = 8;
  const PASSWORD_ITER = 600000; // recomendação OWASP para PBKDF2-SHA256
  const RECOVERY_ITER = 100000; // a chave de recuperação já é aleatória (160 bits), precisa de menos
  const AAD_KEY = 'mcf:chave-de-dados:v1';
  const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // base32 Crockford: sem I, L, O, U (não confunde)

  const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
  const b64 = (bytes) => {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  };
  const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

  async function deriveKek(secret, salt, iterations) {
    const base = await subtle.importKey('raw', te.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function seal(key, bytes, aad) {
    const iv = random(12); // IV novo a cada criptografia: nunca repetir com a mesma chave
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad) }, key, bytes);
    return { iv: b64(iv), ct: b64(new Uint8Array(ct)) };
  }

  async function open(key, box, aad) {
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: te.encode(aad) }, key, unb64(box.ct));
    return new Uint8Array(pt);
  }

  /** chave de dados utilizável; extractable=false impede que até o próprio JavaScript leia os bytes dela */
  const importDataKey = (raw, extractable = false) =>
    subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);

  function newRecoveryCode() {
    const bytes = random(20); // 160 bits -> 32 caracteres base32
    let bits = 0, value = 0, out = '';
    for (const b of bytes) {
      value = (value << 8) | b;
      bits += 8;
      while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
    }
    return out.match(/.{4}/g).join('-');
  }

  /** aceita minúsculas, espaços e as letras que se confundem (O->0, I/L->1) */
  const normalizeRecovery = (code) =>
    String(code).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');

  /** cria o cofre: devolve o registro para o servidor, a chave de recuperação e a chave de dados */
  async function create(password, { iter = PASSWORD_ITER, recoveryIter = RECOVERY_ITER } = {}) {
    const raw = random(32);
    const salt = random(16);
    const recSalt = random(16);
    const recoveryCode = newRecoveryCode();
    const kek = await deriveKek(password, salt, iter);
    const kekRec = await deriveKek(normalizeRecovery(recoveryCode), recSalt, recoveryIter);
    const record = {
      v: 1,
      password: { alg: 'PBKDF2-SHA256', iter, salt: b64(salt), box: await seal(kek, raw, AAD_KEY) },
      recovery: { alg: 'PBKDF2-SHA256', iter: recoveryIter, salt: b64(recSalt), box: await seal(kekRec, raw, AAD_KEY) },
    };
    return { record, recoveryCode, raw, key: await importDataKey(raw) };
  }

  async function unwrap(slot, secret) {
    const kek = await deriveKek(secret, unb64(slot.salt), slot.iter);
    try {
      return await open(kek, slot.box, AAD_KEY);
    } catch {
      return null; // senha/chave errada: o AES-GCM recusa (a autenticação falha)
    }
  }

  /** abre com a senha; null se a senha não for a deste cofre */
  async function unlock(record, password) {
    const raw = await unwrap(record.password, password);
    return raw && { raw, key: await importDataKey(raw) };
  }

  async function unlockWithRecovery(record, code) {
    const raw = await unwrap(record.recovery, normalizeRecovery(code));
    return raw && { raw, key: await importDataKey(raw) };
  }

  /** senha nova: re-embrulha a MESMA chave de dados (os dados não precisam ser recriptografados) */
  async function rewrapPassword(record, raw, newPassword, { iter = PASSWORD_ITER } = {}) {
    const salt = random(16);
    const kek = await deriveKek(newPassword, salt, iter);
    return { ...record, password: { alg: 'PBKDF2-SHA256', iter, salt: b64(salt), box: await seal(kek, raw, AAD_KEY) } };
  }

  /** dados financeiros -> bloco criptografado. O "contexto" (id do usuário) amarra o bloco ao dono */
  async function encrypt(key, obj, context) {
    return seal(key, te.encode(JSON.stringify(obj)), 'mcf:dados:v1:' + context);
  }

  async function decrypt(key, box, context) {
    return JSON.parse(td.decode(await open(key, box, 'mcf:dados:v1:' + context)));
  }

  /** força da senha, de 0 a 4, para a barrinha do cadastro */
  function passwordScore(pw, user = '') {
    if (!pw) return 0;
    const lower = pw.toLowerCase();
    const name = String(user).split('@')[0].toLowerCase();
    if (name.length >= 3 && lower.includes(name)) return 0;
    if (/^(.)\1+$/.test(pw) || /^(123|abc|qwe|senha|password)/i.test(pw)) return 0;
    let score = 0;
    if (pw.length >= MIN_PASSWORD) score++;
    if (pw.length >= 14) score++;
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
    if (kinds >= 2) score++;
    if (kinds >= 3 && pw.length >= 12) score++;
    return Math.min(score, 4);
  }

  return {
    MIN_PASSWORD, PASSWORD_ITER, create, unlock, unlockWithRecovery, rewrapPassword, encrypt, decrypt,
    importDataKey, newRecoveryCode, normalizeRecovery, passwordScore,
  };
})();

if (typeof module !== 'undefined') module.exports = Vault;
