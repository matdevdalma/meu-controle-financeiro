'use strict';
/*
 * Conversa com o Firebase pela API REST (sem SDK): login (Identity Toolkit) e banco (Firestore).
 * Só trafega o que já saiu criptografado do vault.js: o servidor guarda blocos que não consegue ler.
 *
 * Banco: um documento por pessoa em users/{uid} com 3 campos:
 *   v     (versão do formato)
 *   vault (chave de dados embrulhada pela senha e pela chave de recuperação)
 *   data  (todos os dados financeiros, criptografados)
 */
window.Cloud = (() => {
  const cfg = () => (window.APP_CONFIG && window.APP_CONFIG.firebase) || {};
  const enabled = () => Boolean(cfg().apiKey && cfg().projectId);
  const SESSION_KEY = 'mcf-sessao';

  const MESSAGES = {
    EMAIL_EXISTS: 'Já existe uma conta com esse e-mail. Tente entrar.',
    INVALID_LOGIN_CREDENTIALS: 'E-mail ou senha incorretos.',
    EMAIL_NOT_FOUND: 'E-mail ou senha incorretos.',
    INVALID_PASSWORD: 'E-mail ou senha incorretos.',
    INVALID_EMAIL: 'E-mail inválido.',
    MISSING_PASSWORD: 'Digite a senha.',
    WEAK_PASSWORD: 'Senha fraca demais.',
    USER_DISABLED: 'Esta conta foi desativada.',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Muitas tentativas. Espere alguns minutos e tente de novo.',
    OPERATION_NOT_ALLOWED: 'Login por e-mail não está ativado no Firebase (veja SETUP-FIREBASE.md).',
    CREDENTIAL_TOO_OLD_LOGIN_AGAIN: 'Por segurança, entre de novo antes de fazer isso.',
    TOKEN_EXPIRED: 'Sua sessão expirou. Entre de novo.',
    INVALID_REFRESH_TOKEN: 'Sua sessão expirou. Entre de novo.',
    INVALID_ID_TOKEN: 'Sua sessão expirou. Entre de novo.',
    USER_NOT_FOUND: 'Conta não encontrada. Entre de novo.',
    PERMISSION_DENIED: 'Acesso negado. Confirme seu e-mail e entre de novo.',
    CONFLITO: 'Seus dados mudaram em outro aparelho.',
    SEM_SESSAO: 'Você não está conectado.',
  };
  const SESSION_CODES = ['TOKEN_EXPIRED', 'INVALID_REFRESH_TOKEN', 'INVALID_ID_TOKEN', 'USER_NOT_FOUND', 'SEM_SESSAO'];

  class CloudError extends Error {
    constructor(code, { offline = false } = {}) {
      super(offline ? 'Sem conexão com a internet.' : MESSAGES[code] || 'Erro no servidor. Tente de novo.');
      this.code = code;
      this.offline = offline;
      this.session = SESSION_CODES.includes(code);
    }
  }

  // ---------- sessão (token de acesso de 1h + token de renovação) ----------
  // "manter conectado": localStorage; senão sessionStorage (some ao fechar o navegador)
  const store = () => (localStorage.getItem(SESSION_KEY) ? localStorage : sessionStorage);
  let session = null;
  try { session = JSON.parse(store().getItem(SESSION_KEY)); } catch { session = null; }

  function setSession(j, remember) {
    const where = remember === undefined ? store() : remember ? localStorage : sessionStorage;
    session = {
      uid: j.localId || j.user_id || session?.uid,
      email: j.email || session?.email,
      idToken: j.idToken || j.id_token,
      refreshToken: j.refreshToken || j.refresh_token,
      exp: Date.now() + (Number(j.expiresIn || j.expires_in || 3600) - 60) * 1000,
    };
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    where.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function clearSession() {
    session = null;
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  }

  async function call(url, init) {
    let res;
    try {
      res = await fetch(url, init);
    } catch {
      throw new CloudError('OFFLINE', { offline: true });
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const raw = body.error?.message || body.error?.status || String(res.status);
      // a API manda "WEAK_PASSWORD : Password should be..." -> pega só o código
      let code = String(raw).split(/[ :]/)[0];
      if (body.error?.status === 'FAILED_PRECONDITION' || res.status === 409) code = 'CONFLITO';
      if (res.status === 403 && !MESSAGES[code]) code = 'PERMISSION_DENIED';
      if (res.status === 404 && init.method === 'GET') return null;
      if (res.status === 401) code = 'TOKEN_EXPIRED';
      throw new CloudError(code);
    }
    return body;
  }

  const idt = (path, payload) => call(
    `https://identitytoolkit.googleapis.com/v1/${path}?key=${encodeURIComponent(cfg().apiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });

  async function refresh() {
    if (!session?.refreshToken) throw new CloudError('SEM_SESSAO');
    const j = await call(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cfg().apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: session.refreshToken }),
    });
    setSession(j);
  }

  async function token() {
    if (!session) throw new CloudError('SEM_SESSAO');
    if (Date.now() >= session.exp) await refresh();
    return session.idToken;
  }

  // ---------- conta ----------
  async function signUp(email, password, remember = true) {
    setSession(await idt('accounts:signUp', { email, password, returnSecureToken: true }), remember);
    await idt('accounts:sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: session.idToken });
  }
  async function signIn(email, password, remember) {
    setSession(await idt('accounts:signInWithPassword', { email, password, returnSecureToken: true }), remember);
  }
  const sendVerification = async () => idt('accounts:sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: await token() });
  const sendPasswordReset = (email) => idt('accounts:sendOobCode', { requestType: 'PASSWORD_RESET', email });
  async function isVerified() {
    await refresh(); // token novo traz o "email_verified" atualizado, que as regras do banco exigem
    const j = await idt('accounts:lookup', { idToken: session.idToken });
    return Boolean(j.users?.[0]?.emailVerified);
  }
  async function changePassword(newPassword) {
    setSession(await idt('accounts:update', { idToken: await token(), password: newPassword, returnSecureToken: true }));
  }
  async function deleteAccount() {
    await idt('accounts:delete', { idToken: await token() });
    clearSession();
  }

  // ---------- banco (Firestore) ----------
  const docUrl = () =>
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg().projectId)}/databases/(default)/documents/users/${encodeURIComponent(session.uid)}`;
  const auth = async () => ({ Authorization: 'Bearer ' + (await token()) });

  async function getDoc() {
    const j = await call(docUrl(), { method: 'GET', headers: await auth() });
    if (!j) return null;
    const f = j.fields || {};
    return {
      vault: f.vault ? JSON.parse(f.vault.stringValue) : null,
      data: f.data ? JSON.parse(f.data.stringValue) : null,
      updateTime: j.updateTime,
    };
  }

  /** grava com trava otimista: só grava se ninguém mudou o documento desde expectUpdateTime */
  async function putDoc({ vault, data }, expectUpdateTime) {
    const pre = expectUpdateTime
      ? `currentDocument.updateTime=${encodeURIComponent(expectUpdateTime)}`
      : 'currentDocument.exists=false';
    const j = await call(`${docUrl()}?${pre}`, {
      method: 'PATCH',
      headers: { ...(await auth()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: {
        v: { integerValue: '1' },
        vault: { stringValue: JSON.stringify(vault) },
        data: { stringValue: JSON.stringify(data) },
      } }),
    });
    return j.updateTime;
  }

  const deleteDoc = async () => call(docUrl(), { method: 'DELETE', headers: await auth() });

  return {
    enabled, CloudError,
    get session() { return session; },
    signUp, signIn, signOut: clearSession, sendVerification, sendPasswordReset, isVerified,
    changePassword, deleteAccount, getDoc, putDoc, deleteDoc,
  };
})();
