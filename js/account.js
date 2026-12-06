'use strict';
/*
 * Liga tudo: decide entre modo local e conta online, cuida das telas de entrada
 * e da sincronização criptografada com o Firebase.
 *
 * Regra de ouro: os dados financeiros só existem ABERTOS na memória deste aparelho.
 * No servidor e no cache local eles ficam sempre criptografados (vault.js).
 */
(() => {
  const $ = (s) => document.querySelector(s);
  const MODE_KEY = 'mcf-modo';
  const CACHE_PREFIX = 'mcf-cache-';
  const auth = $('#auth');
  const appEl = $('#app');

  let app = null;      // controle da tela (startApp)
  let pending = null;  // { password, remember, doc } entre uma tela e outra do login
  let setup = null;    // cofre recém-criado esperando a pessoa guardar a chave

  // estado da sincronização
  const S = { mode: 'local', uid: null, email: null, key: null, record: null, updateTime: null,
    latest: null, version: 0, savedVersion: 0, pushing: false, again: false, timer: null, status: 'saved' };

  // ---------- chave guardada no aparelho (IndexedDB, não extraível) ----------
  const KeyStore = (() => {
    const open = () => new Promise((res, rej) => {
      const r = indexedDB.open('meu-controle-financeiro', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('keys');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((res, rej) => {
        const t = db.transaction('keys', mode);
        const req = fn(t.objectStore('keys'));
        t.oncomplete = () => res(req.result);
        t.onerror = () => rej(t.error);
      });
    };
    return {
      get: (uid) => tx('readonly', (st) => st.get(uid)).catch(() => null),
      set: (uid, key) => tx('readwrite', (st) => st.put(key, uid)).catch(() => null),
      del: (uid) => tx('readwrite', (st) => st.delete(uid)).catch(() => null),
    };
  })();

  // ---------- telas ----------
  function show(name, fills = {}) {
    auth.hidden = false;
    appEl.hidden = true;
    for (const sc of auth.querySelectorAll('[data-screen]')) sc.hidden = sc.dataset.screen !== name;
    for (const [k, v] of Object.entries(fills)) for (const el of auth.querySelectorAll(`[data-fill="${k}"]`)) el.textContent = v;
    for (const el of auth.querySelectorAll('.form-error, .form-ok')) el.textContent = '';
    const screen = auth.querySelector(`[data-screen="${name}"]`);
    const first = screen.querySelector('input:not([type=checkbox])');
    if (first) setTimeout(() => first.focus(), 50);
  }
  const screenEl = (name) => auth.querySelector(`[data-screen="${name}"]`);
  const fail = (name, err) => { screenEl(name).querySelector('.form-error').textContent = err.message || String(err); };

  async function busy(name, fn) {
    const btns = screenEl(name).querySelectorAll('button');
    btns.forEach((b) => { b.disabled = true; });
    screenEl(name).classList.add('is-busy');
    try {
      await fn();
    } catch (e) {
      if (!screenEl(name).hidden) fail(name, e);
      else { show(name); fail(name, e); }
    } finally {
      btns.forEach((b) => { b.disabled = false; });
      screenEl(name).classList.remove('is-busy');
      if (name === 'recovery-show') $('#recoveryDone').disabled = !$('#recoverySaved').checked;
    }
  }

  function enterApp(data, save) {
    auth.hidden = true;
    appEl.hidden = false;
    app = window.startApp({ data, save, mode: S.mode });
    renderAvatar();
  }

  // ---------- início ----------
  async function boot() {
    if (!Cloud.enabled() || localStorage.getItem(MODE_KEY) === 'local') return startLocal();
    const sess = Cloud.session;
    if (!sess) return show('welcome');
    const key = await KeyStore.get(sess.uid);
    if (key) return openCloud(key, null).catch((e) => { show('unlock', { email: sess.email }); fail('unlock', e); });
    show('unlock', { email: sess.email });
  }

  function startLocal() {
    S.mode = 'local';
    enterApp(Storage.load(), (d) => Storage.save(d));
  }

  // ---------- cache criptografado (abrir offline e não perder o que não subiu) ----------
  const cacheKey = () => CACHE_PREFIX + S.uid;
  const readCache = () => { try { return JSON.parse(localStorage.getItem(cacheKey())); } catch { return null; } };
  function writeCache(box, dirty) {
    try {
      localStorage.setItem(cacheKey(), JSON.stringify({ box, base: S.updateTime, dirty, vault: S.record }));
    } catch { /* cheio: a nuvem continua sendo a fonte */ }
  }

  /** abre os dados com a chave já desembrulhada; doc = documento já baixado (evita baixar de novo) */
  async function openCloud(key, doc) {
    show('loading', { loading: 'Abrindo seus dados…' });
    S.mode = 'cloud';
    S.uid = Cloud.session.uid;
    S.email = Cloud.session.email;
    S.key = key;
    const cache = readCache();
    let remote = doc;
    if (!remote) {
      try {
        remote = await Cloud.getDoc();
      } catch (e) {
        if (!e.offline) throw e;
        remote = undefined; // sem internet: tenta o cache
      }
    }
    let data, dirty = false;
    if (remote === undefined) {
      if (!cache) throw new Error('Sem internet e sem cópia neste aparelho. Conecte-se e tente de novo.');
      data = await Vault.decrypt(key, cache.box, S.uid);
      S.updateTime = cache.base;
      S.record = cache.vault;
      dirty = cache.dirty;
      setSync('offline');
    } else if (!remote || !remote.vault) {
      throw new Error('Conta sem cofre. Entre de novo com sua senha.');
    } else {
      S.record = remote.vault;
      S.updateTime = remote.updateTime;
      if (cache && cache.dirty && cache.box) {
        const local = await Vault.decrypt(key, cache.box, S.uid);
        if (cache.base === remote.updateTime) {
          data = local; // mudanças deste aparelho que ainda não tinham subido
          dirty = true;
        } else {
          const keepLocal = !confirm('Este aparelho tem mudanças que não foram enviadas, e a nuvem também mudou em outro aparelho.\n\n' +
            'OK = usar a versão da nuvem (recomendado)\nCancelar = manter a deste aparelho e substituir a da nuvem');
          data = keepLocal ? local : await Vault.decrypt(key, remote.data, S.uid);
          dirty = keepLocal;
        }
      } else {
        data = await Vault.decrypt(key, remote.data, S.uid);
      }
    }
    S.latest = Engine.normalize(data);
    enterApp(S.latest, save);
    if (dirty) { S.version++; schedulePush(0); } else if (remote !== undefined) { setSync('saved'); writeCache(remote.data, false); }
  }

  // ---------- sincronização ----------
  function save(data) {
    S.latest = data;
    S.version++;
    setSync('saving');
    // cache criptografado na hora (se fechar o app agora, nada se perde) e envio agrupado logo depois
    const v = S.version;
    Vault.encrypt(S.key, data, S.uid).then((box) => { if (v === S.version) writeCache(box, true); });
    schedulePush(800);
    return true;
  }

  function schedulePush(ms) {
    clearTimeout(S.timer);
    S.timer = setTimeout(push, ms);
  }

  async function push() {
    if (S.pushing) { S.again = true; return; }
    S.pushing = true;
    const v = S.version;
    setSync('saving');
    try {
      const box = await Vault.encrypt(S.key, S.latest, S.uid);
      S.updateTime = await Cloud.putDoc({ vault: S.record, data: box }, S.updateTime);
      S.savedVersion = v;
      if (v === S.version) { writeCache(box, false); setSync('saved'); }
    } catch (e) {
      if (e.code === 'CONFLITO') await onConflict();
      else if (e.offline) { setSync('offline'); schedulePush(20000); }
      else if (e.session) setSync('error', 'Sessão expirou: entre de novo para enviar suas mudanças.');
      else { setSync('error', e.message); schedulePush(30000); }
    } finally {
      S.pushing = false;
      if (S.again) { S.again = false; push(); }
    }
  }

  async function onConflict() {
    const remote = await Cloud.getDoc();
    S.updateTime = remote.updateTime;
    S.record = remote.vault; // a senha pode ter mudado no outro aparelho
    const useRemote = confirm('Seus dados foram alterados em outro aparelho enquanto você usava este.\n\n' +
      'OK = carregar a versão da nuvem (a mais recente)\nCancelar = manter o que está nesta tela e substituir a da nuvem');
    if (useRemote) {
      S.latest = Engine.normalize(await Vault.decrypt(S.key, remote.data, S.uid));
      S.savedVersion = ++S.version;
      writeCache(remote.data, false);
      app.replaceData(S.latest);
      setSync('saved');
    } else {
      S.again = true;
    }
  }

  window.addEventListener('online', () => { if (S.mode === 'cloud' && S.savedVersion < S.version) push(); });
  window.addEventListener('beforeunload', (e) => {
    if (S.mode === 'cloud' && S.savedVersion < S.version) { e.preventDefault(); e.returnValue = ''; }
  });

  const SYNC_TEXT = {
    saved: 'Tudo salvo na nuvem, criptografado.',
    saving: 'Salvando…',
    offline: 'Sem internet. Salvo neste aparelho; envia quando voltar a conexão.',
    error: 'Erro ao salvar.',
    local: 'Modo local: dados só neste navegador.',
  };
  function setSync(status, detail) {
    S.status = status;
    S.detail = detail || SYNC_TEXT[status];
    const dot = $('#syncDot');
    if (dot) { dot.className = `sync-dot is-${status}`; dot.title = S.detail; }
    const line = $('#accSync');
    if (line) line.textContent = S.detail;
  }

  function renderAvatar() {
    const av = $('#avatar');
    if (S.mode === 'cloud') { av.textContent = (S.email || '?')[0].toUpperCase(); setSync(S.status, S.detail); }
    else { av.textContent = '💾'; setSync('local'); }
  }

  // ---------- fluxo de login ----------
  /** depois que o Firebase aceitou e-mail/senha e o e-mail está confirmado */
  async function afterAuth(password, remember) {
    show('loading', { loading: 'Abrindo seus dados…' });
    const doc = await Cloud.getDoc();
    if (!doc || !doc.vault) return firstSetup(password, remember);
    const opened = await Vault.unlock(doc.vault, password);
    if (!opened) {
      // a senha do login mudou (ex.: "esqueci a senha") e o cofre ainda está com a antiga
      pending = { password, remember, doc };
      return show('recover');
    }
    if (remember) await KeyStore.set(Cloud.session.uid, opened.key);
    await openCloud(opened.key, doc);
  }

  async function firstSetup(password, remember) {
    show('loading', { loading: 'Criando seu cofre…' });
    const v = await Vault.create(password);
    setup = { v, remember };
    $('#recoveryCode').textContent = v.recoveryCode;
    $('#recoverySaved').checked = false;
    $('#recoveryDone').disabled = true;
    show('recovery-show');
  }

  const formData = (name) => Object.fromEntries(new FormData(screenEl(name)));
  const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

  // navegação entre telas
  auth.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { e.preventDefault(); show(go.dataset.go); }
    if (e.target.closest('[data-action="signout"]')) { e.preventDefault(); signOut(); }
  });

  $('#useLocal').addEventListener('click', () => {
    localStorage.setItem(MODE_KEY, 'local');
    startLocal();
  });

  screenEl('login').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData('login');
    const remember = Boolean(f.remember);
    if (!validEmail(f.email)) return fail('login', 'Digite um e-mail válido.');
    if (!f.password) return fail('login', 'Digite a senha.');
    busy('login', async () => {
      await Cloud.signIn(f.email.trim(), f.password, remember);
      if (!(await Cloud.isVerified())) {
        pending = { password: f.password, remember };
        return show('verify', { email: f.email.trim() });
      }
      await afterAuth(f.password, remember);
    });
  });

  // força da senha no cadastro
  screenEl('signup').addEventListener('input', () => {
    const f = formData('signup');
    const score = Vault.passwordScore(f.password, f.email);
    const box = screenEl('signup').querySelector('.strength');
    box.dataset.score = f.password ? score : '';
    box.querySelector('.strength-text').textContent = f.password
      ? ['Muito fraca', 'Fraca', 'Razoável', 'Boa', 'Forte'][score] + (f.password.length < 10 ? ' · mínimo 10 caracteres' : '')
      : '';
  });

  screenEl('signup').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData('signup');
    const email = (f.email || '').trim();
    if (!validEmail(email)) return fail('signup', 'Digite um e-mail válido.');
    if ((f.password || '').length < 10) return fail('signup', 'A senha precisa de pelo menos 10 caracteres.');
    if (Vault.passwordScore(f.password, email) < 2) return fail('signup', 'Senha fraca. Misture letras, números e símbolos, ou use uma frase longa.');
    if (f.password !== f.password2) return fail('signup', 'As senhas não são iguais.');
    if (!f.terms) return fail('signup', 'Aceite a política de privacidade para continuar.');
    busy('signup', async () => {
      await Cloud.signUp(email, f.password, true);
      pending = { password: f.password, remember: true };
      show('verify', { email });
    });
  });

  $('#verifiedBtn').addEventListener('click', () => busy('verify', async () => {
    if (!(await Cloud.isVerified())) throw new Error('Ainda não aparece como confirmado. Clique no link do e-mail e tente de novo.');
    if (pending?.password) await afterAuth(pending.password, pending.remember);
    else show('login');
  }));
  $('#resendBtn').addEventListener('click', () => busy('verify', async () => {
    await Cloud.sendVerification();
    fail('verify', 'E-mail reenviado. Confira também a caixa de spam.');
  }));

  // chave de recuperação
  $('#recoverySaved').addEventListener('change', (e) => { $('#recoveryDone').disabled = !e.target.checked; });
  $('#copyRecovery').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(setup.v.recoveryCode); $('#copyRecovery').textContent = 'Copiado ✓'; }
    catch { fail('recovery-show', 'Não deu para copiar. Selecione o texto e copie manualmente.'); }
  });
  $('#downloadRecovery').addEventListener('click', () => {
    const text = `Meu Controle Financeiro - chave de recuperação\nConta: ${Cloud.session?.email}\n\n${setup.v.recoveryCode}\n\n` +
      'Guarde em lugar seguro, fora do celular. Sem ela e sem a senha, os dados não podem ser recuperados.\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = 'chave-de-recuperacao-meu-controle-financeiro.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#recoveryDone').addEventListener('click', () => busy('recovery-show', async () => {
    const { v, remember } = setup;
    const uid = Cloud.session.uid;
    let data = Engine.emptyData();
    const local = Storage.peekLocal();
    const moved = local && confirm(`Encontramos dados neste aparelho (${local.entries.length} lançamentos, ${local.rules.length} contas).\n\nLevar para a sua conta?`);
    if (moved) data = local;
    show('loading', { loading: 'Criando seu cofre…' });
    const box = await Vault.encrypt(v.key, data, uid);
    const updateTime = await Cloud.putDoc({ vault: v.record, data: box }, null);
    if (moved) Storage.clearLocal(); // a cópia aberta sai do aparelho; agora só existe criptografada
    if (remember) await KeyStore.set(uid, v.key);
    localStorage.removeItem(MODE_KEY);
    setup = null;
    await openCloud(v.key, { vault: v.record, data: box, updateTime });
  }));

  // desbloquear (sessão aberta, chave não guardada)
  screenEl('unlock').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = formData('unlock');
    const remember = Boolean(f.remember);
    busy('unlock', async () => {
      let doc;
      try {
        doc = await Cloud.getDoc();
      } catch (err) {
        if (!err.offline) throw err;
        const c = (() => { try { return JSON.parse(localStorage.getItem(CACHE_PREFIX + Cloud.session.uid)); } catch { return null; } })();
        if (!c) throw err;
        const opened = await Vault.unlock(c.vault, f.password);
        if (!opened) throw new Error('Senha incorreta.');
        if (remember) await KeyStore.set(Cloud.session.uid, opened.key);
        return openCloud(opened.key, null);
      }
      if (!doc || !doc.vault) return firstSetup(f.password, remember);
      const opened = await Vault.unlock(doc.vault, f.password);
      if (opened) {
        if (remember) await KeyStore.set(Cloud.session.uid, opened.key);
        return openCloud(opened.key, doc);
      }
      // não abriu: senha errada ou senha trocada por "esqueci a senha"? o Firebase diz qual
      await Cloud.signIn(Cloud.session.email, f.password, remember); // lança "E-mail ou senha incorretos" se errada
      pending = { password: f.password, remember, doc };
      show('recover');
    });
  });

  screenEl('recover').addEventListener('submit', (e) => {
    e.preventDefault();
    const { code } = formData('recover');
    busy('recover', async () => {
      if (!pending?.doc) throw new Error('Entre de novo com seu e-mail e senha.');
      const opened = await Vault.unlockWithRecovery(pending.doc.vault, code);
      if (!opened) throw new Error('Chave de recuperação incorreta. Confira letra por letra.');
      const record = await Vault.rewrapPassword(pending.doc.vault, opened.raw, pending.password);
      const updateTime = await Cloud.putDoc({ vault: record, data: pending.doc.data }, pending.doc.updateTime);
      if (pending.remember) await KeyStore.set(Cloud.session.uid, opened.key);
      const doc = { ...pending.doc, vault: record, updateTime };
      pending = null;
      await openCloud(opened.key, doc);
    });
  });

  screenEl('forgot').addEventListener('submit', (e) => {
    e.preventDefault();
    const { email } = formData('forgot');
    if (!validEmail((email || '').trim())) return fail('forgot', 'Digite um e-mail válido.');
    busy('forgot', async () => {
      try { await Cloud.sendPasswordReset(email.trim()); } catch (err) { if (err.offline) throw err; }
      // mesma resposta exista ou não a conta: não revela quem tem cadastro
      screenEl('forgot').querySelector('.form-ok').textContent = 'Se existir uma conta com esse e-mail, enviamos o link. Confira também o spam.';
    });
  });

  async function signOut() {
    if (S.mode === 'cloud' && S.savedVersion < S.version &&
      !confirm('Há mudanças que ainda não foram enviadas para a nuvem e serão perdidas. Sair mesmo assim?')) return;
    const uid = Cloud.session?.uid;
    if (uid) {
      await KeyStore.del(uid);
      localStorage.removeItem(CACHE_PREFIX + uid);
    }
    Cloud.signOut();
    localStorage.removeItem(MODE_KEY);
    location.replace(location.pathname);
  }

  // ---------- minha conta ----------
  const accDlg = $('#accountDialog');
  const btn = (text, cls, onclick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn ${cls}`;
    b.textContent = text;
    b.addEventListener('click', onclick);
    return b;
  };

  $('#accountBtn').addEventListener('click', () => {
    const actions = [];
    if (S.mode === 'cloud') {
      $('#accAvatar').textContent = (S.email || '?')[0].toUpperCase();
      $('#accTitle').textContent = S.email;
      $('#accSub').textContent = 'Conta com criptografia ponta a ponta';
      if (S.status === 'error' && /Sessão/.test(S.detail)) {
        actions.push(btn('Entrar de novo', 'btn-primary', () => { Cloud.signOut(); accDlg.close(); show('login'); }));
      }
      actions.push(btn('Trocar senha', 'btn-ghost', () => { accDlg.close(); openSecure('change'); }));
      actions.push(btn('Sair', 'btn-ghost', signOut));
      actions.push(btn('Excluir conta e dados', 'btn-danger-ghost', () => { accDlg.close(); openSecure('delete'); }));
    } else {
      $('#accAvatar').textContent = '💾';
      $('#accTitle').textContent = 'Modo local';
      $('#accSub').textContent = 'Sem conta: os dados ficam só neste navegador.';
      if (Cloud.enabled()) {
        actions.push(btn('Criar conta ou entrar (leva seus dados)', 'btn-primary', () => {
          localStorage.removeItem(MODE_KEY);
          location.replace(location.pathname);
        }));
      } else {
        const p = document.createElement('p');
        p.className = 'muted small';
        p.textContent = 'Login online ainda não configurado neste site (veja SETUP-FIREBASE.md).';
        actions.push(p);
      }
    }
    $('#accActions').replaceChildren(...actions);
    setSync(S.status, S.detail);
    accDlg.showModal();
  });

  // ---------- trocar senha / excluir conta ----------
  const secDlg = $('#secureDialog');
  let secMode = null;
  function openSecure(mode) {
    secMode = mode;
    $('#secureForm').reset();
    $('#secError').textContent = '';
    const change = mode === 'change';
    $('#secTitle').textContent = change ? 'Trocar senha' : 'Excluir conta';
    $('#secInfo').textContent = change
      ? 'Seus dados continuam os mesmos; só a senha muda. A chave de recuperação continua valendo.'
      : 'Apaga sua conta e todos os seus dados do servidor, para sempre. Se quiser guardar, exporte um backup antes.';
    $('#secNewField').hidden = !change;
    $('#secNew2Field').hidden = !change;
    $('#secTypeField').hidden = change;
    $('#secSubmit').textContent = change ? 'Trocar senha' : 'Excluir para sempre';
    $('#secSubmit').className = `btn ${change ? 'btn-primary' : 'btn-danger'}`;
    secDlg.showModal();
  }

  $('#secureForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = (m) => { $('#secError').textContent = m; };
    const current = $('#secCurrent').value;
    if (!current) return err('Digite sua senha atual.');
    const submit = $('#secSubmit');
    submit.disabled = true;
    try {
      if (secMode === 'change') {
        const next = $('#secNew').value;
        if (next.length < 10) return err('A senha nova precisa de pelo menos 10 caracteres.');
        if (Vault.passwordScore(next, S.email) < 2) return err('Senha nova fraca.');
        if (next !== $('#secNew2').value) return err('As senhas novas não são iguais.');
        const opened = await Vault.unlock(S.record, current);
        if (!opened) return err('Senha atual incorreta.');
        await Cloud.signIn(S.email, current); // login recente: o Firebase exige para trocar senha
        const record = await Vault.rewrapPassword(S.record, opened.raw, next);
        // primeiro o cofre (com a senha nova), depois o login; se o 2º falhar, a chave de recuperação resolve
        const box = await Vault.encrypt(S.key, S.latest, S.uid);
        S.updateTime = await Cloud.putDoc({ vault: record, data: box }, S.updateTime);
        S.record = record;
        S.savedVersion = S.version;
        writeCache(box, false);
        await Cloud.changePassword(next);
        secDlg.close();
        setSync('saved');
        alert('Senha trocada.');
      } else {
        if ($('#secType').value.trim().toUpperCase() !== 'EXCLUIR') return err('Digite EXCLUIR para confirmar.');
        const opened = await Vault.unlock(S.record, current);
        if (!opened) return err('Senha incorreta.');
        await Cloud.signIn(S.email, current);
        await Cloud.deleteDoc();
        await Cloud.deleteAccount();
        await KeyStore.del(S.uid);
        localStorage.removeItem(CACHE_PREFIX + S.uid);
        S.savedVersion = S.version;
        alert('Conta e dados excluídos.');
        location.replace(location.pathname);
      }
    } catch (ex) {
      err(ex.code === 'CONFLITO' ? 'Os dados mudaram em outro aparelho. Feche, aguarde sincronizar e tente de novo.' : ex.message);
    } finally {
      submit.disabled = false;
    }
  });

  boot().catch((e) => { show('welcome'); fail('welcome', e); });
})();
