'use strict';
/*
 * Motor financeiro: só funções puras (recebem dados, devolvem resultado).
 * Nada aqui mexe na tela nem no localStorage, por isso dá para testar no Node.
 *
 * Modelo:
 *   opening  { date:'YYYY-MM-DD', amount }  saldo na manhã daquele dia (âncora)
 *   rules    fixa:      { id, type:'fixed', kind:'in'|'out', name, category, amount, day, start:'YYYY-MM', end:'YYYY-MM'|'' }
 *            parcelada: { id, type:'installment', name, category, amount, day, first:'YYYY-MM', count }
 *   entries  avulso:    { id, kind, name, category, amount, date:'YYYY-MM-DD' }
 *   paid / overrides / skips: mapas por ocorrência, chave "ruleId|YYYY-MM" ou "e|entryId"
 *
 * As regras GERAM as ocorrências de cada mês. Nenhum mês é copiado, então
 * mudar uma conta fixa não deixa 12 cópias desatualizadas para trás.
 */
const Engine = (() => {
  const pad = (n) => String(n).padStart(2, '0');

  // ---------- datas (texto 'YYYY-MM' / 'YYYY-MM-DD', sem fuso horário) ----------
  const monthIndex = (ym) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
  const fromIndex = (i) => { const y = Math.floor(i / 12); return `${y}-${pad(i - y * 12 + 1)}`; };
  const addMonths = (ym, n) => fromIndex(monthIndex(ym) + n);
  const daysInMonth = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const firstWeekday = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1)).getUTCDay();
  /** dia 31 em fevereiro vira 28/29: a conta cai no último dia do mês */
  const dateIn = (ym, day) => `${ym}-${pad(Math.min(day, daysInMonth(ym)))}`;
  const isValidMonth = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
  const isValidDate = (s) => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || !isValidMonth(s.slice(0, 7))) return false;
    const d = Number(s.slice(8));
    return d >= 1 && d <= daysInMonth(s.slice(0, 7));
  };
  const todayISO = (now = new Date()) =>
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const keyMonth = (key) => key.slice(key.lastIndexOf('|') + 1);
  const keyRule = (key) => key.slice(0, key.lastIndexOf('|'));

  const emptyData = () => ({
    version: 1, opening: null, rules: [], entries: [], shifts: [], paid: {}, overrides: {}, skips: {},
    settings: { uberMode: false, goalEnd: 0, offDays: [0], sobra: 100000 }, // semana de 6 dias (folga domingo), guardar R$ 1.000/mês
  });

  // ---------- ocorrências de um mês ----------
  function occurrences(data, ym) {
    const list = [];
    for (const r of data.rules) {
      let extra;
      if (r.type === 'fixed') {
        if (ym < r.start || (r.end && ym > r.end)) continue;
        extra = { source: 'fixed', kind: r.kind };
      } else {
        const k = monthIndex(ym) - monthIndex(r.first);
        if (k < 0 || k >= r.count) continue;
        extra = { source: 'installment', kind: 'out', part: k + 1, count: r.count };
      }
      const id = `${r.id}|${ym}`;
      const ov = data.overrides[id];
      list.push({
        ...extra, id, ruleId: r.id, name: r.name, category: r.category,
        date: dateIn(ym, r.day), amount: ov ?? r.amount, baseAmount: r.amount,
        overridden: ov != null, skipped: !!data.skips[id],
      });
    }
    for (const e of data.entries) {
      if (e.date.slice(0, 7) !== ym) continue;
      list.push({
        source: 'entry', id: 'e|' + e.id, entryId: e.id, kind: e.kind, name: e.name,
        category: e.category, date: e.date, amount: e.amount, baseAmount: e.amount,
        overridden: false, skipped: false,
      });
    }
    // simulação: lucro mensal dividido por dia, de "from" em diante (só existe em memória, nunca é salvo)
    const sim = data.simulation;
    // plano do modo Uber: um valor por dia de trabalho (ganho bruto já tirando o combustível)
    if (sim && sim.perDate) {
      for (const [date, amount] of Object.entries(sim.perDate)) {
        if (date.slice(0, 7) !== ym || !(amount > 0)) continue;
        list.push({
          source: 'sim', id: 'sim|' + date, kind: 'in', name: 'Ganho simulado', category: 'Simulação',
          date, amount, baseAmount: amount, overridden: false, skipped: false, plan: true,
        });
      }
    }
    if (sim && sim.monthly > 0) {
      const n = daysInMonth(ym);
      for (let d = 1; d <= n; d++) {
        const date = `${ym}-${pad(d)}`;
        if (date < sim.from) continue;
        // divisão sem perder centavo: a soma dos dias dá exatamente o valor mensal
        const amount = Math.floor((sim.monthly * d) / n) - Math.floor((sim.monthly * (d - 1)) / n);
        if (amount <= 0) continue;
        list.push({
          source: 'sim', id: 'sim|' + date, kind: 'in', name: 'Lucro simulado', category: 'Simulação',
          date, amount, baseAmount: amount, overridden: false, skipped: false,
        });
      }
    }
    for (const o of list) o.paid = !!data.paid[o.id];
    return list.sort((a, b) =>
      a.date.localeCompare(b.date) ||
      (a.kind === b.kind ? 0 : a.kind === 'in' ? -1 : 1) ||
      a.name.localeCompare(b.name, 'pt-BR'));
  }

  const signed = (o) => (o.kind === 'in' ? o.amount : -o.amount);
  /** entra no saldo? (não pulada e não anterior ao saldo inicial) */
  const counts = (o, opDate) => !o.skipped && (!opDate || o.date >= opDate);

  function monthNet(data, ym) {
    const opDate = data.opening ? data.opening.date : null;
    let net = 0;
    for (const o of occurrences(data, ym)) if (counts(o, opDate)) net += signed(o);
    return net;
  }

  /** saldo no começo do mês (null se não há saldo inicial ou o mês é anterior a ele) */
  function startBalance(data, ym) {
    const op = data.opening;
    if (!op) return null;
    const opYm = op.date.slice(0, 7);
    if (ym < opYm) return null;
    let bal = op.amount;
    for (let i = monthIndex(opYm); i < monthIndex(ym); i++) bal += monthNet(data, fromIndex(i));
    return bal;
  }

  // ---------- visão completa de um mês ----------
  function monthView(data, ym, knownStart) {
    const start = knownStart !== undefined ? knownStart : startBalance(data, ym);
    const opDate = data.opening ? data.opening.date : null;
    const occ = occurrences(data, ym);
    const days = [];
    for (let d = 1; d <= daysInMonth(ym); d++) {
      days.push({ date: `${ym}-${pad(d)}`, day: d, items: [], in: 0, out: 0, sim: 0, net: 0, balance: null });
    }
    const totals = { in: 0, out: 0, sim: 0, pendingIn: 0, pendingOut: 0 };
    for (const o of occ) {
      o.beforeStart = !!opDate && o.date < opDate;
      o.counted = counts(o, opDate);
      const day = days[Number(o.date.slice(8)) - 1];
      day.items.push(o);
      if (!o.counted) continue;
      day.net += signed(o);
      // simulado conta no saldo, mas fica separado das entradas reais
      if (o.source === 'sim') { day.sim += o.amount; totals.sim += o.amount; continue; }
      day[o.kind] += o.amount;
      totals[o.kind] += o.amount;
      if (!o.paid) totals[o.kind === 'in' ? 'pendingIn' : 'pendingOut'] += o.amount;
    }

    let bal = start, min = null, negativeDays = 0;
    if (start !== null) {
      for (const day of days) {
        if (opDate && day.date < opDate) continue; // antes da âncora não existe saldo
        bal += day.net;
        day.balance = bal;
        if (min === null || bal < min.value) min = { value: bal, date: day.date };
        if (bal < 0) negativeDays++;
      }
    }
    return { ym, start, end: start === null ? null : bal, days, totals, min, negativeDays, occurrences: occ };
  }

  /** próximos n meses, encadeando o saldo final de um no inicial do outro */
  function projection(data, fromYm, n) {
    const out = [];
    let s = null;
    for (let i = 0; i < n; i++) {
      const ym = addMonths(fromYm, i);
      const mv = monthView(data, ym, s === null ? startBalance(data, ym) : s);
      out.push({ ym, start: mv.start, end: mv.end, in: mv.totals.in, out: mv.totals.out, min: mv.min, negativeDays: mv.negativeDays });
      s = mv.end;
    }
    return out;
  }

  // ---------- simulação de lucro mensal ----------
  /** cópia dos dados com lucro simulado de `monthly` centavos/mês a partir de `fromDate` */
  const simulate = (data, monthly, fromDate) => ({ ...data, simulation: { monthly, from: fromDate } });

  /**
   * Menor lucro mensal (centavos) para o mês `ym` passar no teste `ok(monthView)`.
   * O lucro vale todo mês, de fromDate até ym. Busca binária: mais lucro nunca piora o saldo.
   * null = impossível (ex.: o saldo já fica negativo antes de a simulação começar).
   */
  function breakEven(data, ym, fromDate, ok) {
    const pass = (m) => ok(monthView(simulate(data, m, fromDate), ym));
    if (pass(0)) return 0;
    let hi = 100000;
    while (!pass(hi)) {
      hi *= 2;
      if (hi > 1e11) return null;
    }
    let lo = 0;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (pass(mid)) hi = mid; else lo = mid;
    }
    return hi;
  }

  /**
   * Plano do modo Uber, "de meta em meta": segue o saldo dia a dia a partir de hoje e, a cada conta que
   * o saldo não cobre, divide o que falta pelos dias de trabalho até ela. A meta mais apertada vem primeiro;
   * depois dela, o ritmo cai para a próxima. A conta "Guardar" no último dia do mês é a última meta.
   * O valor por dia é BRUTO (o combustível sai dele). Dias fechados e folgas não recebem meta.
   * null = sem saldo inicial (não dá para saber o caixa).
   */
  function uberPlan(data, today, { offDays = [0] } = {}, months = 14) {
    if (!data.opening) return null;
    const closed = new Set(data.shifts.map((t) => t.date));
    const perDate = {};
    const segments = [];
    const shortfalls = [];
    const monthsOut = [];
    const ym0 = today.slice(0, 7);
    let start = null;
    // mês a mês: cada mês fecha sozinho (a última meta é o fim dele); o próximo começa com o saldo já simulado
    for (let m = 0; m < months; m++) {
      const ym = addMonths(ym0, m);
      const mv = monthView(data, ym, start === null ? startBalance(data, ym) : start);
      const days = mv.days.filter((d) => d.date >= today).map((d) => ({
        date: d.date, bal: d.balance,
        work: !offDays.includes(weekdayOf(d.date)) && !closed.has(d.date),
        bills: d.items.filter((o) => o.counted && o.kind === 'out' && !o.paid).map((o) => o.name),
      }));
      const req = days.map((d) => (d.bal === null ? 0 : Math.max(0, -d.bal))); // quanto precisa ter entrado até esse dia
      let i = 0, S = 0;
      while (i < days.length) {
        let best = null, cnt = 0;
        for (let k = i; k < days.length; k++) {
          if (days[k].work) cnt++;
          const need = req[k] - S;
          if (need <= 0 || cnt === 0) continue;
          const rate = need / cnt;
          if (!best || rate >= best.rate) best = { k, rate, need, cnt }; // empate: a meta mais longe (menos degraus)
        }
        if (!best) break;
        const perDay = Math.ceil(best.need / best.cnt);
        for (let k = i; k <= best.k; k++) if (days[k].work) { perDate[days[k].date] = perDay; S += perDay; }
        segments.push({ from: days[i].date, until: days[best.k].date, perDay, days: best.cnt, need: best.need, bills: days[best.k].bills });
        i = best.k + 1;
      }
      // o que não dá para cobrir nem rodando (conta antes de qualquer dia de trabalho do mês)
      let cum = 0;
      for (let k = 0; k < days.length; k++) {
        cum += perDate[days[k].date] || 0;
        if (req[k] > cum) { shortfalls.push({ date: days[k].date, amount: req[k] - cum }); break; }
      }
      monthsOut.push({ ym, simTotal: S, open: days.filter((d) => d.work).length });
      start = mv.end === null ? null : mv.end + S;
    }
    return { perDate, segments, shortfalls, months: monthsOut };
  }
  const withPlan = (data, plan) => ({ ...data, simulation: { perDate: plan.perDate } });

  // ---------- dia a dia: meta e alerta ----------
  const addDays = (date, n) => {
    const d = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8) + n));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  };
  const weekdayOf = (date) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8))).getUTCDay();

  /**
   * Meta diária: quanto precisa entrar LÍQUIDO por dia de trabalho, de hoje até o fim do mês,
   * para terminar o mês com pelo menos `goalEnd`.
   * A meta é calculada "pela manhã" (sem os avulsos de hoje), para não mudar enquanto você lança o turno;
   * os avulsos de hoje aparecem como progresso (todayNet).
   */
  function dailyGoal(data, today, { goalEnd = 0, offDays = [] } = {}) {
    const ym = today.slice(0, 7);
    const mv = monthView(data, ym);
    if (mv.end === null) return null;
    let todayNet = 0;
    for (const o of mv.occurrences) if (o.source === 'entry' && o.counted && o.date === today) todayNet += signed(o);
    const endMorning = mv.end - todayNet;
    const gap = goalEnd - endMorning; // > 0: falta dinheiro
    const last = daysInMonth(ym);
    let workdays = 0;
    for (let d = Number(today.slice(8)); d <= last; d++) if (!offDays.includes(weekdayOf(`${ym}-${pad(d)}`))) workdays++;
    const perDay = gap <= 0 ? 0 : workdays ? Math.ceil(gap / workdays) : null;
    return {
      ym, end: mv.end, endMorning, gap, workdays, remainingDays: last - Number(today.slice(8)) + 1,
      perDay, todayNet, todayIsWorkday: !offDays.includes(weekdayOf(today)),
    };
  }

  /** os próximos n dias (pode atravessar o mês): primeiro dia no vermelho, contas a pagar e pendências */
  function upcoming(data, today, n = 7) {
    const cache = {};
    const mvOf = (ym) => (cache[ym] ??= monthView(data, ym));
    const days = [];
    for (let i = 0; i < n; i++) {
      const date = addDays(today, i);
      days.push(mvOf(date.slice(0, 7)).days[Number(date.slice(8)) - 1]);
    }
    let firstNegative = null, min = null;
    for (const d of days) {
      if (d.balance === null) continue;
      if (!min || d.balance < min.value) min = { value: d.balance, date: d.date };
      if (!firstNegative && d.balance < 0) firstNegative = d;
    }
    const real = (o) => o.counted && !o.paid && o.source !== 'sim';
    return {
      days, firstNegative, min,
      needBy: min && min.value < 0 ? -min.value : 0, // quanto precisa entrar para não ficar negativo na janela
      bills: days.flatMap((d) => d.items.filter((o) => real(o) && o.kind === 'out')),
      overdue: mvOf(today.slice(0, 7)).occurrences.filter((o) => real(o) && o.date < today),
    };
  }

  /**
   * Para quem não roda (modo Uber desligado): quanto dá para gastar por dia até o fim do mês
   * sem terminar abaixo de goalEnd. Mesma lógica "da manhã" da meta: o gasto de hoje é progresso.
   */
  function spendAllowance(data, today, { goalEnd = 0 } = {}) {
    const g = dailyGoal(data, today, { goalEnd, offDays: [] });
    if (!g) return null;
    const free = -g.gap; // positivo: sobra; negativo: falta
    return {
      ...g, free,
      perDay: free > 0 ? Math.floor(free / g.remainingDays) : 0,
      spentToday: Math.max(0, -g.todayNet),
    };
  }

  // ---------- modo Uber: turnos ----------
  /** "6:30", "6h30", "6h", "6,5", "90min" -> minutos (NaN se inválido; '' -> 0) */
  function parseDuration(text) {
    const s = String(text ?? '').trim().toLowerCase().replace(/\s/g, '');
    if (!s) return 0;
    let m;
    if ((m = s.match(/^(\d{1,2})[:h](\d{1,2})?(min|m)?$/))) {
      const min = Number(m[2] || 0);
      return min < 60 ? Number(m[1]) * 60 + min : NaN;
    }
    if ((m = s.match(/^(\d{1,4})(min|m)$/))) return Number(m[1]);
    if ((m = s.match(/^(\d{1,2})([.,]\d{1,2})?h?$/))) return Math.round(Number(m[1] + (m[2] || '').replace(',', '.')) * 60);
    return NaN;
  }

  /** métricas dos fechamentos do dia (modo Uber) entre duas datas, inclusive */
  function uberStats(data, from, to) {
    const list = data.shifts.filter((t) => t.date >= from && t.date <= to);
    const sum = (ts, f) => ts.reduce((acc, t) => acc + f(t), 0);
    const netOf = (t) => t.gross - t.spent;
    const gross = sum(list, (t) => t.gross), spent = sum(list, (t) => t.spent);
    const km = sum(list, (t) => t.km), minutes = sum(list, (t) => t.minutes);
    const kmDays = list.filter((t) => t.km > 0), timedDays = list.filter((t) => t.minutes > 0);
    // média de lucro por dia da semana (0 = domingo): mostra quais dias rendem mais
    const byWeekday = Array.from({ length: 7 }, () => ({ count: 0, net: 0 }));
    for (const t of list) { const w = byWeekday[weekdayOf(t.date)]; w.count++; w.net += netOf(t); }
    return {
      days: list.length, gross, spent, net: gross - spent, km, minutes,
      spentPct: gross ? spent / gross : 0,
      // R$/km e R$/hora só com os dias que têm km/horas anotados (senão a média fica errada)
      perKmGross: kmDays.length ? Math.round(sum(kmDays, (t) => t.gross) / sum(kmDays, (t) => t.km)) : null,
      perKmNet: kmDays.length ? Math.round(sum(kmDays, netOf) / sum(kmDays, (t) => t.km)) : null,
      perHourNet: timedDays.length ? Math.round(sum(timedDays, netOf) / (sum(timedDays, (t) => t.minutes) / 60)) : null,
      byWeekday: byWeekday.map((w) => ({ ...w, avg: w.count ? Math.round(w.net / w.count) : 0 })),
      shifts: list.sort((x, y) => y.date.localeCompare(x.date)),
    };
  }

  /** apaga o turno e os lançamentos que ele criou */
  function removeShift(data, id) {
    for (const e of data.entries.filter((x) => x.shiftId === id)) removeEntry(data, e.id);
    data.shifts = data.shifts.filter((t) => t.id !== id);
  }

  // ---------- parcelamentos ----------
  function installmentInfo(data, rule, ym) {
    const k = monthIndex(ym) - monthIndex(rule.first);
    const state = k < 0 ? 'future' : k >= rule.count ? 'done' : 'active';
    let remainingCount = 0, remainingAmount = 0, total = 0, paidCount = 0;
    for (let i = 0; i < rule.count; i++) {
      const key = `${rule.id}|${addMonths(rule.first, i)}`;
      if (data.skips[key]) continue;
      const amt = data.overrides[key] ?? rule.amount;
      total += amt;
      if (data.paid[key]) { paidCount++; continue; }
      if (i >= Math.max(k, 0)) { remainingCount++; remainingAmount += amt; }
    }
    return {
      state, current: Math.min(Math.max(k + 1, 0), rule.count), last: addMonths(rule.first, rule.count - 1),
      remainingCount, remainingAmount, total, paidCount,
    };
  }

  /** "a partir de X, libera R$ Y por mês": parcelas e fixas com fim que acabam */
  function releases(data, ym) {
    const map = new Map();
    for (const r of data.rules) {
      let last;
      if (r.type === 'installment') last = addMonths(r.first, r.count - 1);
      else if (r.kind === 'out' && r.end) last = r.end;
      else continue;
      if (last < ym) continue;
      const free = addMonths(last, 1);
      if (!map.has(free)) map.set(free, { ym: free, amount: 0, names: [] });
      const g = map.get(free);
      g.amount += r.amount;
      g.names.push(r.name);
    }
    return [...map.values()].sort((a, b) => a.ym.localeCompare(b.ym));
  }

  function byCategory(mv, kind) {
    const map = new Map();
    for (const o of mv.occurrences) {
      if (!o.counted || o.kind !== kind) continue;
      map.set(o.category, (map.get(o.category) || 0) + o.amount);
    }
    return [...map].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
  }

  /**
   * Média dos lançamentos AVULSOS dos últimos n meses completos (o mês atual fica fora, está pela metade).
   * in = renda variável (Uber, eventos); out = gastos do dia a dia (combustível, mercado); net = in - out.
   */
  function variableAverage(data, currentYm, n = 3) {
    const months = [];
    let first = data.opening ? data.opening.date.slice(0, 7) : null;
    for (const e of data.entries) if (!first || e.date.slice(0, 7) < first) first = e.date.slice(0, 7);
    if (!first) return null;
    for (let i = 1; i <= n; i++) {
      const ym = addMonths(currentYm, -i);
      if (ym >= first) months.push(ym);
    }
    if (!months.length) return null;
    const sum = { in: 0, out: 0 };
    for (const e of data.entries) if (months.includes(e.date.slice(0, 7))) sum[e.kind] += e.amount;
    const avg = (v) => Math.round(v / months.length);
    return { in: avg(sum.in), out: avg(sum.out), net: avg(sum.in) - avg(sum.out), months: months.length };
  }

  // ---------- mutações seguras ----------
  /** apaga chaves dos mapas paid/overrides/skips que passam no teste */
  function dropKeys(data, test) {
    for (const map of [data.paid, data.overrides, data.skips]) {
      for (const key of Object.keys(map)) if (test(key)) delete map[key];
    }
  }

  /** remove marcações de meses fora do período da regra */
  function pruneRule(data, rule) {
    const from = rule.type === 'fixed' ? rule.start : rule.first;
    const to = rule.type === 'fixed' ? rule.end : addMonths(rule.first, rule.count - 1);
    dropKeys(data, (k) => keyRule(k) === rule.id && (keyMonth(k) < from || (to && keyMonth(k) > to)));
  }

  function removeRule(data, id) {
    data.rules = data.rules.filter((r) => r.id !== id);
    dropKeys(data, (k) => keyRule(k) === id);
  }

  function removeEntry(data, id) {
    data.entries = data.entries.filter((e) => e.id !== id);
    dropKeys(data, (k) => k === 'e|' + id);
  }

  /**
   * Muda uma conta fixa "a partir deste mês": o passado fica intacto.
   * A regra antiga termina no mês anterior e nasce uma nova a partir de fromYm.
   */
  function splitRule(data, rule, fromYm, fields, newId) {
    if (rule.type !== 'fixed') throw new Error('Só contas fixas podem ser divididas.');
    if (fromYm <= rule.start || (rule.end && fromYm > rule.end)) throw new Error('Mês fora do período da conta.');
    const next = { ...rule, ...fields, id: newId, start: fromYm };
    if (next.end && next.end < fromYm) throw new Error('O fim não pode ser antes do início.');
    rule.end = addMonths(fromYm, -1);
    data.rules.push(next);
    for (const map of [data.paid, data.overrides, data.skips]) {
      for (const key of Object.keys(map)) {
        if (keyRule(key) === rule.id && keyMonth(key) >= fromYm) {
          map[`${newId}|${keyMonth(key)}`] = map[key];
          delete map[key];
        }
      }
    }
    pruneRule(data, next);
    return next;
  }

  // ---------- validação de backup ----------
  function normalize(raw) {
    const fail = (msg) => { throw new Error(msg); };
    const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
    if (!isObj(raw)) fail('O arquivo não é um backup do Meu Controle Financeiro.');
    if (raw.version !== 1) fail('Versão de backup não suportada.');
    const amount = (v, where) => (Number.isSafeInteger(v) && v > 0 ? v : fail(`Valor inválido em ${where}.`));
    const text = (v, where) =>
      (typeof v === 'string' && v.trim() && v.length <= 80 ? v.trim() : fail(`Nome inválido em ${where}.`));
    const cat = (v) => (typeof v === 'string' && v.trim() && v.length <= 40 ? v.trim() : 'Outros');
    const kind = (v, where) => (v === 'in' || v === 'out' ? v : fail(`Tipo inválido em ${where}.`));
    const ids = new Set();
    const id = (v, where) => {
      if (typeof v !== 'string' || !/^[\w-]{1,40}$/.test(v)) fail(`Identificador inválido em ${where}.`);
      if (ids.has(v)) fail(`Identificador repetido: ${v}.`);
      ids.add(v);
      return v;
    };
    const day = (v, where) => (Number.isInteger(v) && v >= 1 && v <= 31 ? v : fail(`Dia inválido em ${where}.`));

    const out = emptyData();
    if (raw.opening != null) {
      const o = raw.opening;
      if (!isObj(o) || !isValidDate(o.date) || !Number.isSafeInteger(o.amount)) fail('Saldo inicial inválido.');
      out.opening = { date: o.date, amount: o.amount };
    }
    if (!Array.isArray(raw.rules) || !Array.isArray(raw.entries)) fail('Backup incompleto (faltam contas ou lançamentos).');

    raw.rules.forEach((r, i) => {
      const where = `conta ${i + 1}`;
      if (!isObj(r)) fail(`Formato inválido em ${where}.`);
      const base = { id: id(r.id, where), type: r.type, name: text(r.name, where), category: cat(r.category), amount: amount(r.amount, where), day: day(r.day, where) };
      if (r.type === 'fixed') {
        if (!isValidMonth(r.start)) fail(`Mês de início inválido em ${where}.`);
        const end = r.end ?? '';
        if (end !== '' && (!isValidMonth(end) || end < r.start)) fail(`Mês final inválido em ${where}.`);
        out.rules.push({ ...base, kind: kind(r.kind, where), start: r.start, end });
      } else if (r.type === 'installment') {
        if (!isValidMonth(r.first)) fail(`Primeira parcela inválida em ${where}.`);
        if (!Number.isInteger(r.count) || r.count < 1 || r.count > 360) fail(`Número de parcelas inválido em ${where}.`);
        out.rules.push({ ...base, first: r.first, count: r.count });
      } else fail(`Tipo de conta desconhecido em ${where}.`);
    });

    raw.entries.forEach((e, i) => {
      const where = `lançamento ${i + 1}`;
      if (!isObj(e)) fail(`Formato inválido em ${where}.`);
      if (!isValidDate(e.date)) fail(`Data inválida em ${where}.`);
      const clean = { id: id(e.id, where), kind: kind(e.kind, where), name: text(e.name, where), category: cat(e.category), amount: amount(e.amount, where), date: e.date };
      if (e.shiftId != null) clean.shiftId = typeof e.shiftId === 'string' ? e.shiftId : fail(`Turno inválido em ${where}.`);
      out.entries.push(clean);
    });

    const keyOk = (k) => /^[\w-]{1,40}\|(\d{4}-\d{2}|[\w-]{1,40})$/.test(k);
    for (const [name, check] of [['paid', (v) => v === true], ['skips', (v) => v === true], ['overrides', (v) => Number.isSafeInteger(v) && v > 0]]) {
      const m = raw[name] ?? {};
      if (!isObj(m)) fail(`Mapa ${name} inválido.`);
      for (const [k, v] of Object.entries(m)) {
        if (!keyOk(k) || !check(v)) fail(`Marcação inválida (${name}: ${k}).`);
        out[name][k] = v;
      }
    }
    // turnos do modo Uber (backups antigos não têm: vira lista vazia)
    const shifts = raw.shifts ?? [];
    if (!Array.isArray(shifts)) fail('Lista de turnos inválida.');
    const money0 = (v, where) => (Number.isSafeInteger(v) && v >= 0 ? v : fail(`Valor inválido em ${where}.`));
    shifts.forEach((t, i) => {
      const where = `fechamento ${i + 1}`;
      if (!isObj(t) || !isValidDate(t.date)) fail(`Data inválida em ${where}.`);
      // formato antigo (por app, com combustível e outros separados): tudo vira "saiu"
      const spent = t.spent ?? money0(t.fuel ?? 0, where) + money0(t.other ?? 0, where);
      out.shifts.push({
        id: id(t.id, where), date: t.date, gross: amount(t.gross, where), spent: money0(spent, where),
        km: Number.isInteger(t.km ?? 0) && (t.km ?? 0) >= 0 && (t.km ?? 0) <= 5000 ? t.km ?? 0 : fail(`Km inválido em ${where}.`),
        minutes: Number.isInteger(t.minutes ?? 0) && (t.minutes ?? 0) >= 0 && (t.minutes ?? 0) <= 1440 ? t.minutes ?? 0 : fail(`Tempo inválido em ${where}.`),
      });
    });
    const shiftIds = new Set(out.shifts.map((t) => t.id));
    for (const e of out.entries) if (e.shiftId && !shiftIds.has(e.shiftId)) delete e.shiftId;
    if (isObj(raw.settings)) {
      const st = raw.settings;
      out.settings.uberMode = st.uberMode === true;
      if (Number.isSafeInteger(st.goalEnd) && st.goalEnd >= 0) out.settings.goalEnd = st.goalEnd;
      if (Array.isArray(st.offDays)) out.settings.offDays = [...new Set(st.offDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
      if (Number.isSafeInteger(st.sobra) && st.sobra >= 0) out.settings.sobra = st.sobra;
      // dados de antes do plano Uber: semana de 7 dias vira o padrão de 6 (folga domingo)
      else if (!out.settings.offDays.length) out.settings.offDays = [0];
    }
    if (raw.example === true) out.example = true;
    return out;
  }

  return {
    pad, monthIndex, fromIndex, addMonths, daysInMonth, firstWeekday, dateIn, isValidMonth, isValidDate, todayISO,
    emptyData, occurrences, startBalance, monthView, projection, installmentInfo, releases, byCategory,
    variableAverage, simulate, breakEven, uberPlan, withPlan, spendAllowance, parseDuration, uberStats, removeShift, addDays, weekdayOf, dailyGoal, upcoming, dropKeys, pruneRule, removeRule, removeEntry, splitRule, normalize, keyMonth, keyRule,
  };
})();

if (typeof module !== 'undefined') module.exports = Engine;
