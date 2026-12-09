'use strict';
/*
 * Guarda os dados no localStorage do navegador (só nesta máquina, neste navegador).
 * Backup = arquivo .json que você baixa e guarda onde quiser.
 */
const Storage = (() => {
  const KEY = 'meu-caixa-v1';
  const BACKUP_KEY = KEY + '-ultimo-backup';

  function load() {
    const raw = localStorage.getItem(KEY);
    if (!raw) return Engine.emptyData();
    try {
      return Engine.normalize(JSON.parse(raw));
    } catch (err) {
      // nunca joga dado fora: guarda uma cópia antes de começar vazio
      const rescue = `${KEY}-recuperar-${Date.now()}`;
      localStorage.setItem(rescue, raw);
      alert(`Os dados salvos estão danificados (${err.message}).\n` +
        `Uma cópia foi guardada em "${rescue}". O app vai abrir vazio; restaure um backup.`);
      return Engine.emptyData();
    }
  }

  function save(data) {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  function exportFile(data) {
    const today = Engine.todayISO();
    const payload = { app: 'meu-controle-financeiro', exportedAt: new Date().toISOString(), ...data };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `meu-controle-financeiro-backup-${today}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    localStorage.setItem(BACKUP_KEY, today);
  }

  async function importFile(file) {
    let raw;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      throw new Error('O arquivo não é um JSON válido.');
    }
    return Engine.normalize(raw);
  }

  const lastBackup = () => localStorage.getItem(BACKUP_KEY);

  /** dados do modo local que valem a pena levar para a conta (null se vazio ou só exemplo) */
  function peekLocal() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return null;
      const d = Engine.normalize(JSON.parse(raw));
      if (d.example || (!d.opening && !d.rules.length && !d.entries.length)) return null;
      return d;
    } catch {
      return null;
    }
  }
  /** apaga a cópia ABERTA do modo local (depois de ir criptografada para a conta) */
  const clearLocal = () => localStorage.removeItem(KEY);

  // simulação fica numa chave separada: é hipótese, não mistura com os dados reais nem vai para o backup
  const SIM_KEY = KEY + '-simulacao';
  function loadSim() {
    try {
      const s = JSON.parse(localStorage.getItem(SIM_KEY));
      if (s) {
        const ok = Number.isSafeInteger(s.monthly) && s.monthly > 0;
        return { monthly: ok ? s.monthly : 0, active: ok && s.active === true, uberOff: s.uberOff === true };
      }
    } catch { /* ignora: começa sem simulação */ }
    return { monthly: 0, active: false, uberOff: false };
  }
  const saveSim = (sim) => localStorage.setItem(SIM_KEY, JSON.stringify(sim));

  // preferências da meta diária: com quanto quer terminar o mês e dias de folga (0 = domingo)
  const PREFS_KEY = KEY + '-preferencias';
  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
      return {
        goalEnd: Number.isSafeInteger(p.goalEnd) && p.goalEnd >= 0 ? p.goalEnd : 0,
        offDays: Array.isArray(p.offDays) ? p.offDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [],
        tab: p.tab === 'uber' ? 'diario' : ['hoje', 'mes', 'diario', 'futuro', 'contas'].includes(p.tab) ? p.tab : 'hoje',
      };
    } catch {
      return { goalEnd: 0, offDays: [], tab: 'hoje' };
    }
  }
  const savePrefs = (prefs) => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

  return { load, save, exportFile, importFile, lastBackup, peekLocal, clearLocal, loadSim, saveSim, loadPrefs, savePrefs };
})();
