'use strict';
/*
 * Interface: lê o estado, desenha a tela e trata cliques.
 * Toda conta de dinheiro é feita no Engine; aqui só se mostra o resultado.
 */
window.startApp = function startApp(ctx) {
  const $ = (s) => document.querySelector(s);

  /** cria elemento: h('div', {class:'x', onclick: fn}, 'texto', filho) — texto entra sempre como texto, nunca HTML */
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  }

  const CATEGORIES = {
    out: ['Moradia', 'Guardar', 'Contas da casa', 'Mercado', 'Alimentação fora', 'Transporte', 'Carro / Uber', 'Saúde',
      'Educação', 'Lazer', 'Compras', 'Assinaturas', 'Dívidas e empréstimos', 'Insumos Chef Dalma', 'Outros'],
    in: ['Corridas', 'Uber', '99', 'Corridas particulares', 'Chef Dalma', 'Salário', 'Reembolso', 'Outros'],
  };
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

  const monthLabel = (ym) => `${MONTHS[+ym.slice(5) - 1]} de ${ym.slice(0, 4)}`;
  const monthShort = (ym) => `${MONTHS[+ym.slice(5) - 1].slice(0, 3)}/${ym.slice(2, 4)}`;
  const dateShort = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
  const weekday = (d) => WEEKDAYS[new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8))).getUTCDay()];
  const dateLong = (d) => `${weekday(d)}, ${+d.slice(8)} de ${MONTHS[+d.slice(5, 7) - 1]}`;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const money = (c) => Money.format(c);
  const signedOcc = (o) => Money.formatSigned(o.kind === 'in' ? o.amount : -o.amount);

  // ---------- estado ----------
  let data = ctx.data;
  const today = Engine.todayISO();
  const thisMonth = today.slice(0, 7);
  let view = thisMonth;
  let selected = today;
  let sim = Storage.loadSim();
  let prefs = Storage.loadPrefs();
  const TABS = ['hoje', 'mes', 'uber', 'futuro', 'contas'];
  const UBER_CATS = ['Corridas', 'Uber', '99', 'Corridas particulares'];
  const uberOn = () => data.settings.uberMode === true;
  // preferências antigas (antes ficavam abertas no navegador) passam para dentro dos dados criptografados
  if (prefs.goalEnd && !data.settings.goalEnd) data.settings.goalEnd = prefs.goalEnd;
  if (prefs.offDays?.length && !data.settings.offDays.length) data.settings.offDays = prefs.offDays;
  delete prefs.goalEnd;
  delete prefs.offDays;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : prefs.tab;
  // modo Uber: o plano (ganho por dia rodado para sobrar R$ X no mês) fica sempre ligado, a não ser que a pessoa desligue
  let planCache;
  const plan = () => (planCache === undefined ? (planCache = Engine.uberPlan(data, today, data.settings)) : planCache);
  const planOn = () => uberOn() && !sim.uberOff && !!plan();
  const simOn = () => (uberOn() ? planOn() : sim.active && sim.monthly > 0);
  const SIM_NOTE = 'valor bruto: o combustível sai daqui';
  /** dados usados nas contas da tela: os reais + a simulação ligada (plano Uber ou lucro mensal) */
  const calcData = () => {
    if (uberOn()) return planOn() ? Engine.withPlan(data, plan()) : data;
    return simOn() ? Engine.simulate(data, sim.monthly, today) : data;
  };

  // "Guardar": conta fixa de verdade no último dia de cada mês (dia 31 cai no último dia dos meses curtos)
  const guardRule = () => data.rules.find((r) => r.type === 'fixed' && r.category === 'Guardar' && (!r.end || r.end >= thisMonth));
  function setGuardar(amount) {
    const r = guardRule();
    if (amount > 0) {
      if (!r) data.rules.push({ id: uid() + 'g', type: 'fixed', kind: 'out', name: 'Guardar', category: 'Guardar', amount, day: 31, start: thisMonth, end: '' });
      else if (r.amount === amount) return;
      else if (r.start >= thisMonth) r.amount = amount;
      else Engine.splitRule(data, r, thisMonth, { amount }, uid() + 'g'); // meses passados ficam como estavam
    } else if (r) {
      if (r.start >= thisMonth) Engine.removeRule(data, r.id);
      else { r.end = Engine.addMonths(thisMonth, -1); Engine.pruneRule(data, r); }
    }
  }
  /** modo Uber ligado e sem "Guardar" ativo: cria com o valor das configurações */
  function ensureGuardar() {
    if (!uberOn() || guardRule() || !(data.settings.sobra > 0)) return false;
    setGuardar(data.settings.sobra);
    return true;
  }

  function commit(msg) {
    if (!ctx.save(data)) toast('Não consegui salvar. Exporte um backup agora.', true);
    else if (msg) toast(msg);
    render();
  }

  let toastTimer;
  function toast(msg, isError = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('is-error', isError);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, isError ? 6000 : 2600);
  }

  function goTo(ym) {
    view = ym;
    selected = ym === thisMonth ? today : `${ym}-01`;
    render();
  }

  // ---------- desenho ----------
  function render() {
    planCache = undefined; // os dados podem ter mudado: recalcula o plano
    if (tab === 'uber' && !uberOn()) tab = 'hoje';
    if ((tab === 'hoje' || tab === 'uber') && view !== thisMonth) view = thisMonth; // sempre o mês atual
    if (selected.slice(0, 7) !== view) selected = view === thisMonth ? today : `${view}-01`;
    const mv = Engine.monthView(calcData(), view);
    renderTabs();
    const label = monthLabel(view);
    $('#monthLabel').textContent = label[0].toUpperCase() + label.slice(1);
    $('#monthLabel').classList.toggle('is-current', view === thisMonth);
    renderBanner();
    renderSimBar(mv);
    renderSummary(mv);
    renderCalendar(mv);
    renderDay(mv);
    renderTimeline(mv);
    renderProjection();
    renderRules();
    renderCategories(mv);
    renderMonthChart(mv);
    renderToday();
    renderUber();
    renderBackupInfo();
  }

  /** como replaceChildren, mas ignora null/false (replaceChildren escreveria "null" na tela) */
  const fill = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));

  // ---------- abas ----------
  function renderTabs() {
    for (const b of document.querySelectorAll('#tabs [data-tab]')) {
      const on = b.dataset.tab === tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on);
    }
    for (const p of document.querySelectorAll('[data-page]')) p.hidden = p.dataset.page !== tab;
    for (const p of document.querySelectorAll('[data-pages]')) p.hidden = !p.dataset.pages.split(' ').includes(tab);
    $('#monthNav').classList.toggle('is-locked', tab === 'hoje' || tab === 'uber');
    $('#uberTab').hidden = !uberOn();
    $('#uberToggle').checked = uberOn();
    document.body.classList.toggle('is-uber', uberOn());
    $('#brandSub').textContent = uberOn() ? 'modo Uber ligado' : 'seu dinheiro, dia a dia';
    // indicador que desliza até a aba ativa
    requestAnimationFrame(() => {
      const active = $('#tabs .is-active');
      const ind = $('#tabs .tab-indicator');
      if (!active || !ind) return;
      ind.style.width = active.offsetWidth + 'px';
      ind.style.transform = `translateX(${active.offsetLeft}px)`;
    });
  }

  /** número de dinheiro que "conta" do valor anterior até o novo */
  const lastShown = new Map();
  function moneyEl(key, cents, cls = '') {
    const el = h('span', { class: `num ${cls}` });
    const from = lastShown.get(key);
    lastShown.set(key, cents);
    if (cents == null) { el.textContent = '—'; return el; }
    if (from == null || from === cents || reduceMotion) { el.textContent = Money.format(cents); return el; }
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / 650);
      el.textContent = Money.format(Math.round(from + (cents - from) * (1 - (1 - p) ** 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    el.textContent = Money.format(from);
    requestAnimationFrame(step);
    return el;
  }

  function setTab(next) {
    if (!TABS.includes(next) || next === tab) return;
    tab = next;
    prefs.tab = tab;
    Storage.savePrefs(prefs);
    history.replaceState(null, '', '#' + tab);
    render();
    window.scrollTo({ top: 0 });
  }

  // ---------- aba HOJE ----------
  function renderToday() {
    renderHero();
    if (uberOn()) renderGoal(); else renderAllowance();
    $('#shiftForm').hidden = !uberOn();
    renderAlert();
    const mvNow = Engine.monthView(calcData(), thisMonth);
    const items = mvNow.days[Number(today.slice(8)) - 1].items.filter((o) => o.source !== 'sim');
    $('#todayItems').replaceChildren(...(items.length ? items.map((o) => itemRow(o))
      : [h('li', { class: 'empty' }, 'Nada lançado hoje ainda.')]));
  }

  function renderGoal() {
    const card = $('#goalCard');
    const st = data.settings;
    const pl = plan();
    const head = h('div', { class: 'panel-head' }, h('h2', null, 'Meta de hoje'));
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Dias que você roda' },
      ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((l, i) => {
        const off = st.offDays.includes(i);
        return h('button', {
          type: 'button', class: `chip ${off ? '' : 'is-on'}`, title: WEEKDAYS[i], 'aria-pressed': !off,
          onclick: () => {
            st.offDays = off ? st.offDays.filter((d) => d !== i) : [...st.offDays, i];
            commit();
          },
        }, l);
      }));
    const guardInput = h('input', {
      class: 'inline-input num', inputmode: 'decimal', value: Money.toInput(guardRule()?.amount ?? 0), 'aria-label': 'Guardar no fim do mês',
      onchange: (e) => {
        const raw = e.target.value.trim();
        const v = raw ? Money.parse(raw) : 0;
        if (Number.isNaN(v) || v < 0) { toast('Valor inválido.', true); render(); return; }
        st.sobra = v;
        setGuardar(v);
        commit(v ? `Guardar ${money(v)} no fim de cada mês.` : 'Sem "Guardar" a partir deste mês.');
      },
    });
    const settings = h('div', { class: 'goal-settings' },
      h('div', null, h('span', { class: 'muted small' }, 'Dias que você roda'), chips),
      h('label', null, h('span', { class: 'muted small' }, 'Guardar no fim do mês'), guardInput));
    if (!pl) { fill(card, head, h('p', { class: 'empty' }, 'Defina o saldo inicial: a meta parte do que você tem em caixa hoje.'), settings); return; }

    const mName = MONTHS[+thisMonth.slice(5) - 1];
    const cash = Engine.monthView(data, thisMonth).days[Number(today.slice(8)) - 1].balance;
    const segs = pl.segments.filter((g) => g.until.slice(0, 7) === thisMonth);
    const short = pl.shortfalls.find((f) => f.date.slice(0, 7) === thisMonth);
    const billText = (g) => (g.bills.length ? g.bills.slice(0, 2).join(', ') + (g.bills.length > 2 ? ` +${g.bills.length - 2}` : '') : 'saldo no positivo');
    let big, sub, cls = '';
    if (!segs.length) {
      big = 'Já fecha ✓';
      cls = 'is-ok';
      sub = `O caixa cobre todas as contas de ${mName}, inclusive o Guardar.`;
    } else {
      const g = segs[0];
      big = moneyEl('goal-day', g.perDay);
      sub = `bruto por dia até ${dateShort(g.until)} · ${g.days} dia(s) para juntar ${money(g.need)} (${billText(g)})`;
    }
    const shiftToday = data.shifts.find((t) => t.date === today);
    const todayWork = !st.offDays.includes(Engine.weekdayOf(today));
    const status = shiftToday
      ? h('div', { class: 'goal-status is-done' }, h('strong', null, 'Hoje fechado ✓'),
        h('span', { class: 'num' }, `entrou ${money(shiftToday.gross)} · saiu ${money(shiftToday.spent)} · lucro ${Money.formatSigned(shiftToday.gross - shiftToday.spent)}`))
      : h('div', { class: 'goal-status' }, h('strong', null, todayWork ? 'Hoje ainda não fechado' : 'Hoje é folga'),
        h('span', null, todayWork ? 'No fim do dia, lance quanto entrou e quanto saiu em "Fechar o dia".' : 'A meta conta só os dias que você roda.'));

    fill(card, head,
      h('div', { class: `goal-big ${cls}` }, h('strong', { class: 'num' }, big), h('span', null, sub)),
      h('div', { class: 'goal-lines' },
        h('div', null, h('span', { class: 'muted' }, 'Em caixa hoje'), h('strong', { class: `num ${cash < 0 ? 'c-out' : ''}` }, cash === null ? '—' : money(cash)))),
      segs.length ? h('ol', { class: 'milestones', 'aria-label': `Metas de ${mName}` }, segs.map((g, i) => h('li', { class: i === 0 ? 'is-current' : '' },
        h('span', { class: 'ms-date' }, `até ${dateShort(g.until)}`),
        h('span', { class: 'ms-what' }, billText(g)),
        h('span', { class: 'ms-rate num' }, `${money(g.perDay)}/dia × ${g.days}`)))) : null,
      short ? h('p', { class: 'c-out small' }, `Em ${dateShort(short.date)} faltam ${money(short.amount)} mesmo rodando: não há dia de trabalho antes dessa conta.`) : null,
      status,
      settings);
  }

  function goalEndInput() {
    return h('input', {
      class: 'inline-input num', inputmode: 'decimal', value: Money.toInput(data.settings.goalEnd), 'aria-label': 'Terminar o mês com pelo menos',
      onchange: (e) => {
        const raw = e.target.value.trim();
        const v = Money.parse(raw);
        if (!raw || v === 0) data.settings.goalEnd = 0;
        else if (v > 0) data.settings.goalEnd = v;
        else { toast('Valor inválido para a sobra do mês.', true); render(); return; }
        commit();
      },
    });
  }

  /** modo pessoal: quanto dá para gastar por dia até o fim do mês */
  function renderAllowance() {
    const card = $('#goalCard');
    const a = Engine.spendAllowance(data, today, data.settings);
    const mName = MONTHS[+thisMonth.slice(5) - 1];
    const head = h('div', { class: 'panel-head' }, h('h2', null, 'Quanto posso gastar hoje'), h('span', { class: 'muted' }, `até o fim de ${mName}`));
    if (!a) { fill(card, head, h('p', { class: 'empty' }, 'Defina o saldo inicial para calcular.')); return; }
    let big, sub, cls = '', progress = null;
    if (a.free > 0) {
      big = moneyEl('allow', a.perDay);
      sub = `por dia, nos ${a.remainingDays} dia(s) que faltam · sobram ${money(a.free)} no mês, já contando as contas lançadas`;
      const ratio = a.perDay ? a.spentToday / a.perDay : 1;
      cls = 'is-ok';
      progress = h('div', { class: 'goal-progress' },
        h('div', { class: 'goal-progress-head' }, h('span', { class: 'muted' }, 'gasto hoje (avulsos)'),
          h('strong', { class: `num ${ratio > 1 ? 'c-out' : ''}` }, `${money(a.spentToday)} de ${money(a.perDay)}`)),
        h('span', { class: `progress progress-lg ${ratio > 1 ? 'is-over' : ''}`, style: `--p:${Math.min(1, ratio) * 100}%` }),
        ratio > 1 ? h('span', { class: 'c-out small' }, `Passou ${money(a.spentToday - a.perDay)} do limite de hoje: amanhã o limite diminui.`) : null);
    } else {
      big = 'Mês no vermelho';
      cls = 'is-bad';
      sub = `faltam ${money(-a.free)} para fechar ${data.settings.goalEnd ? 'com a sobra que você quer' : 'no zero'}: corte ${money(Math.ceil(-a.free / a.remainingDays))} por dia ou busque uma renda extra.`;
    }
    fill(card, head,
      h('div', { class: `goal-big ${cls}` }, h('strong', null, big), h('span', null, sub)),
      progress,
      h('div', { class: 'goal-settings' },
        h('label', null, h('span', { class: 'muted small' }, 'Terminar o mês com pelo menos'), goalEndInput())),
      h('p', { class: 'muted small' }, 'Conta só o que é real. Lance as contas do mês e marque ✓ o que já pagou para o número ficar certo.'));
  }

  /** cartão principal estilo banco: saldo de hoje, fim do mês e minigráfico */
  function renderHero() {
    const el = $('#heroCard');
    const mvReal = Engine.monthView(data, thisMonth);
    const mvC = Engine.monthView(calcData(), thisMonth);
    const bal = mvReal.days[Number(today.slice(8)) - 1].balance;
    const mini = (label, node) => h('div', { class: 'hero-mini' }, h('span', null, label), node);
    const spark = h('div', { class: 'hero-spark' });
    fill(el,
      h('div', { class: 'hero-top' },
        h('span', { class: 'hero-label' }, 'Saldo hoje'),
        h('span', { class: 'hero-chip' }, uberOn() ? '🚗 Modo Uber' : '● Pessoal')),
      h('div', { class: `hero-balance ${bal !== null && bal < 0 ? 'is-neg' : ''}` },
        bal === null ? h('span', { class: 'hero-empty' }, 'R$ —') : moneyEl('hero', bal)),
      h('div', { class: 'hero-row' },
        mini(simOn() ? 'Fim do mês (com simulação)' : 'Fim do mês previsto', moneyEl('hero-end', mvC.end, mvC.end !== null && mvC.end < 0 ? 'c-out' : '')),
        mini('Entradas', moneyEl('hero-in', mvC.totals.in + mvC.totals.sim, 'c-in')),
        mini('Saídas', moneyEl('hero-out', mvC.totals.out, 'c-out')),
        mini('Menor saldo', mvC.min ? moneyEl('hero-min', mvC.min.value, mvC.min.value < 0 ? 'c-out' : '') : h('span', null, '—'))),
      spark);
    Charts.line(spark, mvC.days.map((d) => ({ label: dateShort(d.date), value: d.balance })), { sparkline: true, height: 70 });
  }

  function renderMonthChart(mv) {
    const box = $('#monthChart');
    const mm = view.slice(5);
    const n = mv.days.length;
    Charts.line(box, mv.days.map((d) => ({
      label: `${weekday(d.date).slice(0, 3)}, ${d.day}/${mm}`,
      value: d.balance,
      tip: [d.in || d.sim ? `entrou ${money(d.in + d.sim)}` : null, d.out ? `saiu ${money(d.out)}` : null].filter(Boolean),
    })), {
      height: 240,
      mark: view === thisMonth ? Number(today.slice(8)) - 1 : null,
      xLabels: [0, 6, 13, 20, n - 1],
      empty: data.opening ? 'Mês antes do saldo inicial.' : 'Defina o saldo inicial para ver a evolução.',
      ariaLabel: `Saldo de cada dia de ${monthLabel(view)}`,
      onPick: (i) => { selected = mv.days[i].date; render(); $('#dayPanel').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' }); },
    });
  }

  function renderAlert() {
    const card = $('#alertCard');
    const u = data.opening ? Engine.upcoming(data, today, 7) : null;
    $('#tabAlert').hidden = !(u && u.firstNegative);
    const head = h('div', { class: 'panel-head' }, h('h2', null, 'Próximos 7 dias'),
      h('span', { class: 'muted' }, `${dateShort(today)} a ${dateShort(Engine.addDays(today, 6))}`));
    if (!u) { card.replaceChildren(head, h('p', { class: 'empty' }, 'Defina o saldo inicial para ver os alertas.')); return; }

    let status;
    if (u.firstNegative) {
      const d = u.firstNegative;
      const isToday = d.date === today;
      const culprits = d.items.filter((o) => o.counted && o.kind === 'out').map((o) => o.name).join(', ');
      status = h('div', { class: 'alert is-bad' },
        h('span', { class: 'alert-icon', 'aria-hidden': 'true' }, '!'),
        h('div', null,
          h('strong', null, isToday ? `Hoje o saldo fica em ${money(d.balance)}` : `${dateLong(d.date)}: saldo fica em ${money(d.balance)}`),
          culprits ? h('span', null, `por causa de: ${culprits}`) : null,
          h('span', null, 'Para não ficar no vermelho nesses 7 dias, precisa entrar ', h('strong', { class: 'num' }, money(u.needBy)),
            isToday ? ' hoje.' : ` até ${dateShort(d.date)}.`)));
    } else {
      status = h('div', { class: 'alert is-ok' },
        h('span', { class: 'alert-icon', 'aria-hidden': 'true' }, '✓'),
        h('div', null, h('strong', null, 'Nenhum dia no vermelho na semana'),
          u.min ? h('span', null, `menor saldo: ${money(u.min.value)} em ${dateShort(u.min.date)}`) : null));
    }
    const billRow = (o) => h('li', null,
      h('span', { class: 'num muted' }, dateShort(o.date)),
      h('span', { class: 'bill-name' }, o.name, o.source === 'installment' ? ` ${o.part}/${o.count}` : ''),
      h('strong', { class: `num ${o.kind === 'in' ? 'c-in' : 'c-out'}` }, signedOcc(o)),
      h('label', { class: 'check', title: o.kind === 'in' ? 'Recebido' : 'Pago' },
        h('input', { type: 'checkbox', onchange: (e) => togglePaid(o, e.target.checked) }),
        h('span', { class: 'check-box', 'aria-hidden': 'true' })));
    const billsTotal = u.bills.reduce((s, o) => s + o.amount, 0);
    fill(card, head, status,
      h('h3', { class: 'list-title' }, 'A pagar', u.bills.length ? h('span', { class: 'num c-out' }, money(billsTotal)) : null),
      u.bills.length ? h('ul', { class: 'bills' }, u.bills.map(billRow)) : h('p', { class: 'muted small' }, 'Nenhuma conta pendente nos próximos 7 dias.'),
      u.overdue.length ? h('h3', { class: 'list-title warn' }, 'Ficaram para trás sem ✓') : null,
      u.overdue.length ? h('ul', { class: 'bills' }, u.overdue.map(billRow)) : null,
      u.overdue.length ? h('p', { class: 'muted small' }, 'Já pagou/recebeu? Marque ✓. Se não, o saldo está contando com elas.') : null);
  }

  /** faixa única de ações (todas as abas): o texto muda conforme a situação, os botões ficam sempre aqui */
  function renderBanner() {
    const b = $('#banner');
    const simBtn = uberOn()
      ? h('button', { class: `btn btn-sim ${planOn() ? 'is-on' : ''}`, 'aria-pressed': planOn(), title: 'Ganho simulado por dia rodado nos saldos',
        onclick: () => setSim({ ...sim, uberOff: planOn() }, planOn() ? 'Simulação desligada: só o real.' : 'Simulação ligada: ganho por dia rodado nos saldos.') }, 'Simulação')
      : h('button', { class: `btn btn-sim ${simOn() ? 'is-on' : ''}`, onclick: openSim }, 'Saldo simulado');
    const addBtn = h('button', { class: `btn ${data.opening || data.example ? 'btn-primary' : 'btn-ghost'}`, onclick: () => openNew('entry') }, '+ Lançamento');
    let text, buttons, cls;
    if (ctx.mode === 'demo') {
      cls = 'is-alert';
      text = [h('strong', null, '🧪 Simulador: o app com dados inventados.'),
        h('p', { class: 'muted' }, 'Mexa à vontade: nada é salvo. Crie sua conta para guardar os seus dados de verdade.')];
      buttons = [h('button', { class: 'btn btn-primary', onclick: () => ctx.leaveDemo('signup') }, 'Criar conta'),
        h('button', { class: 'btn btn-ghost', onclick: () => ctx.leaveDemo('login') }, 'Entrar'), simBtn];
    } else if (data.example) {
      cls = 'is-alert';
      text = [h('strong', null, 'Você está vendo dados de exemplo.'),
        h('p', { class: 'muted' }, 'Nada disso é real. Quando quiser começar de verdade, apague o exemplo.')];
      buttons = [h('button', { class: 'btn btn-ghost', onclick: () => {
        if (!confirm('Apagar os dados de exemplo e começar do zero?')) return;
        data = Engine.emptyData();
        data.settings.uberMode = uberOn();
        commit('Pronto, tudo limpo. Comece pelo saldo inicial.');
        openOpening();
      } }, 'Apagar exemplo'), simBtn, addBtn];
    } else if (!data.opening) {
      cls = 'is-alert';
      text = [h('strong', null, 'Comece pelo saldo inicial.'),
        h('p', { class: 'muted' }, 'Quanto tinha na conta num dia (ex.: hoje). Sem ele não dá para saber o saldo de cada dia.',
          !data.rules.length && !data.entries.length ? h('button', { class: 'link-btn inline-link', onclick: loadExample }, 'Ver com dados de exemplo') : null)];
      buttons = [h('button', { class: 'btn btn-primary', onclick: openOpening }, 'Definir saldo inicial'), simBtn, addBtn];
    } else {
      cls = 'is-quiet';
      text = [h('span', { class: 'banner-label' }, 'Saldo inicial'),
        h('button', { class: 'banner-opening num', title: 'Alterar saldo inicial', onclick: openOpening },
          money(data.opening.amount), h('span', { class: 'muted' }, ` em ${dateShort(data.opening.date)}`), h('span', { class: 'banner-edit', 'aria-hidden': 'true' }, '✎'))];
      buttons = [simBtn, addBtn];
    }
    b.className = `banner glass ${cls}`;
    b.replaceChildren(h('div', { class: 'banner-text' }, ...text), h('div', { class: 'banner-actions' }, ...buttons));
  }

  function renderSimBar(mv) {
    const bar = $('#simBar');
    bar.hidden = !simOn();
    if (!simOn()) return;
    if (uberOn()) {
      const pl = plan();
      const m = pl.months.find((x) => x.ym === view);
      const g = view === thisMonth ? pl.segments.find((x) => x.until.slice(0, 7) === thisMonth) : null;
      bar.replaceChildren(
        h('div', { class: 'sim-info' },
          h('span', { class: 'sim-tag' }, 'Simulação Uber'),
          !m ? h('span', null, 'Mês que já passou: só valores reais.')
            : g ? h('span', null, h('strong', { class: 'num c-sim' }, `+${money(g.perDay)}`), ` bruto por dia até ${dateShort(g.until)}`,
              m.simTotal ? h('span', { class: 'muted' }, ` · ${money(m.simTotal)} simulados no mês`) : null)
            : m.simTotal ? h('span', null, h('strong', { class: 'num c-sim' }, `≈ ${money(m.simTotal)}`), ` bruto em ${m.open} dia(s) de trabalho em ${monthShort(view)}`)
            : h('strong', { class: 'c-in' }, `${monthShort(view)} fecha sem precisar simular`),
          h('span', { class: 'badge badge-sim' }, SIM_NOTE)),
        h('div', { class: 'banner-actions' },
          h('button', { class: 'btn btn-small btn-ghost', onclick: () => setSim({ ...sim, uberOff: true }, 'Simulação desligada: só o real.') }, 'Desligar')));
      return;
    }
    const verdict = mv.end === null ? null
      : mv.end >= 0
        ? h('strong', { class: 'c-in' }, `Fecha: sobra ${money(mv.end)} em ${monthShort(view)}`)
        : h('strong', { class: 'c-out' }, `Não fecha: faltam ${money(-mv.end)} em ${monthShort(view)}`);
    bar.replaceChildren(
      h('div', { class: 'sim-info' },
        h('span', { class: 'sim-tag' }, 'Simulação ligada'),
        h('span', null, `+${money(sim.monthly)}/mês de lucro, de hoje em diante`),
        verdict,
        mv.negativeDays ? h('span', { class: 'badge badge-warn' }, `${mv.negativeDays} dia(s) no vermelho`) : null),
      h('div', { class: 'banner-actions' },
        h('button', { class: 'btn btn-small', onclick: openSim }, 'Ajustar'),
        h('button', { class: 'btn btn-small btn-ghost', onclick: () => setSim({ ...sim, active: false }, 'Simulação desligada.') }, 'Desligar')));
  }

  function stat(label, value, sub, cls = '') {
    return h('div', { class: `stat glass ${cls}` },
      h('span', { class: 'stat-label' }, label),
      h('div', { class: 'stat-value num' }, typeof value === 'number' ? moneyEl('stat:' + label, value) : value),
      h('span', { class: 'stat-sub' }, sub || ' '));
  }

  function renderSummary(mv) {
    const t = mv.totals;
    const noBal = mv.start === null;
    const neg = (v) => (v !== null && v < 0 ? 'is-neg' : '');
    $('#summary').replaceChildren(
      stat('Saldo no início', noBal ? '—' : mv.start, noBal ? 'defina o saldo inicial' : `em 1º de ${MONTHS[+view.slice(5) - 1]}`, neg(mv.start)),
      stat('Entradas', t.in, t.pendingIn ? `${money(t.pendingIn)} a receber` : 'tudo recebido', 'stat-in'),
      stat('Saídas', t.out, t.pendingOut ? `${money(t.pendingOut)} a pagar` : 'tudo pago', 'stat-out'),
      stat(t.sim ? 'Saldo final simulado' : 'Saldo final previsto', noBal ? '—' : mv.end,
        t.sim ? (planOn() ? `inclui +${money(t.sim)} de ganho simulado (${SIM_NOTE})` : `inclui +${money(t.sim)} de lucro simulado`)
          : noBal ? `resultado do mês: ${Money.formatSigned(t.in - t.out)}` : `resultado do mês: ${Money.formatSigned(mv.end - mv.start)}`,
        `stat-hero ${neg(mv.end)} ${t.sim ? 'is-sim' : ''}`),
      stat('Menor saldo do mês', mv.min ? mv.min.value : '—',
        mv.min ? (mv.negativeDays ? `${mv.negativeDays} dia(s) no vermelho · ${dateShort(mv.min.date)}` : `nenhum dia no vermelho · ${dateShort(mv.min.date)}`) : '',
        mv.min && mv.min.value < 0 ? 'is-neg' : ''));
  }

  function renderCalendar(mv) {
    const cells = [];
    for (let i = 0; i < Engine.firstWeekday(view); i++) cells.push(h('div', { class: 'cal-blank' }));
    for (const d of mv.days) {
      const counted = d.items.filter((o) => o.counted);
      const cls = ['cal-day',
        d.date === today && 'is-today', d.date === selected && 'is-selected',
        d.balance !== null && d.balance < 0 && 'is-neg', d.date < today && 'is-past', d.sim && 'has-sim',
        counted.length && 'has-items'].filter(Boolean).join(' ');
      cells.push(h('button', {
        class: cls, role: 'gridcell', 'aria-label': `${dateLong(d.date)}${d.balance !== null ? ', saldo ' + money(d.balance) : ''}`,
        onclick: () => { selected = d.date; render(); },
      },
      h('span', { class: 'cal-top' },
        h('span', { class: 'cal-num' }, d.day),
        h('span', { class: 'cal-dots' },
          d.in ? h('i', { class: 'dot dot-in' }) : null,
          d.sim ? h('i', { class: 'dot dot-sim' }) : null,
          d.out ? h('i', { class: 'dot dot-out' }) : null)),
      d.in || d.out || d.sim ? h('span', { class: 'cal-flow num' },
        d.in ? h('span', { class: 'c-in' }, '+' + Money.compact(d.in)) : null,
        d.sim ? h('span', { class: 'c-sim' }, '≈+' + Money.compact(d.sim)) : null,
        d.out ? h('span', { class: 'c-out' }, '−' + Money.compact(d.out)) : null) : null,
      d.balance !== null ? h('span', { class: 'cal-bal num' }, Money.compact(d.balance)) : null));
    }
    $('#calendar').replaceChildren(...cells);
  }

  function badges(o) {
    const list = [];
    if (o.source === 'fixed') list.push(['Fixa', '']);
    if (o.source === 'entry' && entryById(o.entryId)?.shiftId) list.push(['fechamento do dia', 'badge-accent']);
    if (o.source === 'installment') list.push([`${o.part}/${o.count}`, 'badge-accent']);
    if (o.overridden) list.push(['valor deste mês', 'badge-warn']);
    if (o.skipped) list.push(['pulada', 'badge-muted']);
    if (o.beforeStart) list.push(['antes do saldo inicial', 'badge-muted']);
    if (!o.paid && !o.skipped && o.date < today) list.push([o.kind === 'in' ? 'não recebida' : 'atrasada?', 'badge-warn']);
    return list.map(([t, c]) => h('span', { class: `badge ${c}` }, t));
  }

  function itemRow(o, { compact = false } = {}) {
    const isRule = o.source !== 'entry';
    return h('li', { class: `item ${o.kind === 'in' ? 'is-in' : 'is-out'} ${o.counted ? '' : 'is-off'} ${o.paid ? 'is-paid' : ''}` },
      compact ? null : h('label', { class: 'check', title: o.kind === 'in' ? 'Recebido' : 'Pago' },
        h('input', { type: 'checkbox', checked: o.paid, onchange: (e) => togglePaid(o, e.target.checked) }),
        h('span', { class: 'check-box', 'aria-hidden': 'true' })),
      h('div', { class: 'item-main' },
        h('span', { class: 'item-name' }, o.name),
        h('span', { class: 'item-meta' }, h('span', { class: 'muted' }, o.category), ...badges(o))),
      h('span', { class: 'item-amount num' }, signedOcc(o)),
      compact ? null : h('div', { class: 'item-actions' },
        isRule ? h('button', { class: 'link-btn', onclick: () => openOcc(o) }, 'Este mês') : null,
        h('button', { class: 'link-btn', onclick: () => {
          if (isRule) return openEdit(ruleById(o.ruleId));
          const e = entryById(o.entryId);
          return e?.shiftId ? editShift(e.shiftId) : openEdit(e);
        } }, 'Editar')));
  }

  function renderDay(mv) {
    const d = mv.days.find((x) => x.date === selected);
    const panel = $('#dayPanel');
    const startBal = d.balance === null ? null : d.balance - d.net;
    panel.replaceChildren(
      h('div', { class: 'day-head' },
        h('span', { class: 'muted' }, d.date === today ? 'hoje' : dateShort(d.date)),
        h('h2', null, dateLong(d.date))),
      d.balance !== null
        ? h('div', { class: 'day-balance' },
          h('div', null, h('span', { class: 'muted' }, 'começa com'), h('strong', { class: 'num' }, money(startBal))),
          h('span', { class: 'arrow', 'aria-hidden': 'true' }, '→'),
          h('div', null, h('span', { class: 'muted' }, 'termina com'), h('strong', { class: `num ${d.balance < 0 ? 'c-out' : ''}` }, money(d.balance))))
        : h('p', { class: 'muted small' }, data.opening ? 'Dia anterior ao saldo inicial: não entra no saldo.' : 'Defina o saldo inicial para ver o saldo do dia.'),
      d.items.length
        ? h('ul', { class: 'items' }, d.items.map((o) => (o.source === 'sim'
          ? h('li', { class: 'item is-in is-sim' },
            h('span', { class: 'sim-icon', 'aria-hidden': 'true' }, '≈'),
            h('div', { class: 'item-main' }, h('span', { class: 'item-name' }, o.plan ? 'Ganho simulado' : 'Lucro simulado'),
              h('span', { class: 'item-meta muted' }, o.plan ? `${SIM_NOTE} · meta para pagar as contas e o Guardar` : `parte do dia de ${money(sim.monthly)}/mês`)),
            h('span', { class: 'item-amount num' }, signedOcc(o)))
          : itemRow(o))))
        : h('p', { class: 'empty' }, 'Nada neste dia.'),
      h('button', { class: 'btn btn-ghost btn-block', onclick: () => openNew('entry', { date: d.date }) }, '+ Lançamento neste dia'));
  }

  function renderTimeline(mv) {
    // a linha do tempo mostra o real + o ganho simulado do plano Uber (colorido); o lucro mensal simulado
    // cairia em todo dia e poluiria a lista, então dele só aparece o efeito no saldo
    const real = (o) => o.source !== 'sim';
    const shown = (o) => real(o) || o.plan;
    const days = mv.days.filter((d) => d.items.some(shown)).map((d) => ({ ...d, items: d.items.filter(shown) }));
    $('#timelineHint').textContent = `${mv.occurrences.filter(real).length} movimentações em ${MONTHS[+view.slice(5) - 1]}`;
    const list = $('#timeline');
    if (!days.length) {
      list.replaceChildren(h('li', { class: 'empty' }, 'Nenhuma movimentação neste mês.'));
      return;
    }
    const nodes = [];
    let todayMarked = view !== thisMonth;
    for (const d of days) {
      if (!todayMarked && d.date > today) {
        nodes.push(h('li', { class: 'tl-today' }, h('span', null, 'hoje')));
        todayMarked = true;
      }
      const dotCls = d.net > 0 ? 'is-in' : d.net < 0 ? 'is-out' : '';
      nodes.push(h('li', {
        class: `tl-node ${d.date < today ? 'is-past' : ''} ${d.date === selected ? 'is-selected' : ''} ${d.balance !== null && d.balance < 0 ? 'is-neg' : ''}`,
      },
      h('span', { class: `tl-dot ${dotCls}`, 'aria-hidden': 'true' }),
      h('button', { class: 'tl-card', onclick: () => { selected = d.date; render(); } },
        h('div', { class: 'tl-head' },
          h('span', { class: 'tl-date' }, h('strong', null, d.day), ' ', weekday(d.date).slice(0, 3)),
          d.balance !== null ? h('span', { class: 'tl-bal num' }, 'saldo ', money(d.balance)) : null),
        h('ul', { class: 'tl-items' }, d.items.map((o) => h('li', { class: `${o.counted ? '' : 'is-off'} ${o.source === 'sim' ? 'is-sim' : ''}` },
          h('span', null, o.source === 'sim' ? '≈ ' : '', o.name, o.source === 'installment' ? ` ${o.part}/${o.count}` : ''),
          h('span', { class: `num ${o.source === 'sim' ? 'c-sim' : o.kind === 'in' ? 'c-in' : 'c-out'}` }, signedOcc(o))))))));
    }
    list.replaceChildren(...nodes);
  }

  function renderProjection() {
    const box = $('#projection');
    if (!data.opening) {
      box.replaceChildren(h('p', { class: 'empty' }, 'A projeção aparece depois do saldo inicial.'));
      $('#projChart').replaceChildren();
      return;
    }
    const proj = Engine.projection(calcData(), view, 12);
    const iNow = proj.findIndex((p) => p.ym === thisMonth);
    Charts.line($('#projChart'), proj.map((p) => ({
      label: monthLabel(p.ym),
      value: p.end,
      tip: [`entradas ${money(p.in)} · saídas ${money(p.out)}`, p.min ? `menor saldo: ${money(p.min.value)} em ${dateShort(p.min.date)}` : null,
        p.negativeDays ? `${p.negativeDays} dia(s) no vermelho` : null].filter(Boolean),
    })), {
      height: 260, mark: iNow >= 0 ? iNow : null, markLabel: 'este mês',
      xLabels: proj.map((_, i) => i).filter((i) => i % 2 === 0 || i === proj.length - 1),
      ariaLabel: 'Saldo previsto no fim de cada mês', onPick: (i) => { goTo(proj[i].ym); setTab('mes'); },
    });
    // com simulação ligada, a barra da média sairia em dobro: ela some
    const avg = simOn() ? null : Engine.variableAverage(data, thisMonth);
    // cenário "e se os avulsos repetirem a média": soma o líquido médio (renda − gastos do dia a dia)
    // - mês atual: só a fração dos dias que ainda faltam (o que já passou já está lançado)
    // - meses futuros: o mês inteiro, se ainda não tiverem nenhum avulso lançado
    const dim = Engine.daysInMonth(thisMonth);
    const remainingFraction = (dim - Number(today.slice(8))) / dim;
    let extra = 0;
    const rows = proj.map((p) => {
      const hasEntries = data.entries.some((e) => e.date.slice(0, 7) === p.ym && e.date > today);
      if (avg && p.ym === thisMonth) extra += Math.round(avg.net * remainingFraction);
      else if (avg && p.ym > thisMonth && !hasEntries) extra += avg.net;
      return { ...p, ghost: p.end === null ? null : p.end + extra };
    });
    const max = Math.max(1, ...rows.flatMap((r) => [Math.abs(r.end ?? 0), Math.abs(r.ghost ?? 0)]));
    const bar = (v, cls) => h('span', { class: `bar ${cls} ${v < 0 ? 'is-neg' : ''}`, style: `--w:${(Math.abs(v) / max) * 100}%` });

    box.replaceChildren(
      h('ul', { class: 'proj-list' }, rows.map((r) => h('li', { class: `proj-row ${r.ym === view ? 'is-current' : ''}` },
        h('button', { class: 'proj-month', onclick: () => goTo(r.ym) }, monthShort(r.ym)),
        h('div', { class: 'proj-bars' },
          r.end === null ? h('span', { class: 'muted small' }, 'antes do saldo inicial') : bar(r.end, 'bar-main'),
          avg && r.ghost !== r.end && r.ghost !== null ? bar(r.ghost, 'bar-ghost') : null),
        h('div', { class: 'proj-values' },
          h('strong', { class: `num ${r.end !== null && r.end < 0 ? 'c-out' : ''}` }, r.end === null ? '—' : money(r.end)),
          avg && r.ghost !== r.end && r.ghost !== null ? h('span', { class: 'num ghost-text' }, money(r.ghost)) : null,
          r.negativeDays ? h('span', { class: 'badge badge-warn' }, `${r.negativeDays} dia(s) no vermelho`) : null)))),
      planOn()
        ? h('p', { class: 'proj-note' }, h('span', { class: 'legend-ghost' }),
          `Com a simulação Uber: cada dia rodado ganha o necessário para o saldo cobrir cada conta, de meta em meta, até o Guardar do fim do mês (${SIM_NOTE}).`)
        : simOn()
        ? h('p', { class: 'proj-note' }, `Projeção com +${money(sim.monthly)}/mês de lucro simulado.`)
        : avg
        ? h('p', { class: 'proj-note' }, h('span', { class: 'legend-ghost' }),
          `Barra clara: se os avulsos repetirem a média dos últimos ${avg.months} mês(es) — `,
          h('span', { class: 'num c-in' }, money(avg.in)), ' de renda, ',
          h('span', { class: 'num c-out' }, money(avg.out)), ' de gastos, líquido ',
          h('strong', { class: 'num' }, Money.formatSigned(avg.net) + '/mês'), '. É estimativa, não dinheiro garantido.')
        : h('p', { class: 'proj-note muted' }, 'Com pelo menos 1 mês completo de lançamentos avulsos (Uber, combustível, mercado), aparece um cenário com a sua média.'));
  }

  function renderRules() {
    const fixedRules = data.rules.filter((r) => r.type === 'fixed')
      .sort((a, b) => (a.kind === b.kind ? a.day - b.day : a.kind === 'in' ? -1 : 1));
    const fixedBox = $('#fixedList');
    if (!fixedRules.length) fixedBox.replaceChildren(h('p', { class: 'empty' }, 'Aluguel, internet, luz, assinaturas, salário fixo…'));
    else {
      let totalIn = 0, totalOut = 0;
      const rows = fixedRules.map((r) => {
        const active = view >= r.start && (!r.end || view <= r.end);
        if (active) r.kind === 'in' ? (totalIn += r.amount) : (totalOut += r.amount);
        const period = r.end ? `${monthShort(r.start)} até ${monthShort(r.end)}` : `desde ${monthShort(r.start)}`;
        return h('div', { class: `rule ${active ? '' : 'is-off'}` },
          h('div', { class: 'rule-main' },
            h('span', { class: 'rule-name' }, r.name),
            h('span', { class: 'rule-meta muted' }, `dia ${r.day} · ${r.category} · ${period}`)),
          h('span', { class: `num rule-amount ${r.kind === 'in' ? 'c-in' : 'c-out'}` }, Money.formatSigned(r.kind === 'in' ? r.amount : -r.amount)),
          h('div', { class: 'rule-actions' },
            h('button', { class: 'link-btn', onclick: () => openEdit(r) }, 'Editar'),
            view >= r.start && (!r.end || r.end > view) ? h('button', { class: 'link-btn', onclick: () => endRule(r) }, 'Encerrar') : null,
            h('button', { class: 'link-btn danger', onclick: () => deleteRule(r) }, 'Excluir')));
      });
      fixedBox.replaceChildren(...rows,
        h('div', { class: 'rule-total' }, h('span', { class: 'muted' }, `ativas em ${monthShort(view)}`),
          h('span', { class: 'num' }, h('span', { class: 'c-in' }, money(totalIn)), ' · ', h('span', { class: 'c-out' }, money(totalOut)))));
    }

    const inst = data.rules.filter((r) => r.type === 'installment')
      .map((r) => ({ r, info: Engine.installmentInfo(data, r, view) }))
      .sort((a, b) => ({ active: 0, future: 1, done: 2 }[a.info.state] - { active: 0, future: 1, done: 2 }[b.info.state]) || a.info.last.localeCompare(b.info.last));
    const instBox = $('#instList');
    if (!inst.length) instBox.replaceChildren(h('p', { class: 'empty' }, 'Compras no cartão em X vezes, empréstimos, carnês…'));
    else {
      let monthTotal = 0, owed = 0;
      const rows = inst.map(({ r, info }) => {
        if (info.state === 'active') monthTotal += Engine.occurrences(data, view).find((o) => o.ruleId === r.id)?.amount ?? r.amount;
        owed += info.remainingAmount;
        const status = info.state === 'future' ? `começa em ${monthShort(r.first)}`
          : info.state === 'done' ? `quitado em ${monthShort(info.last)}`
          : `parcela ${info.current} de ${r.count} · termina em ${monthShort(info.last)}`;
        return h('div', { class: `rule ${info.state === 'done' ? 'is-off' : ''}` },
          h('div', { class: 'rule-main' },
            h('span', { class: 'rule-name' }, r.name),
            h('span', { class: 'rule-meta muted' }, `${status} · dia ${r.day}`),
            h('span', { class: 'progress', style: `--p:${(info.state === 'done' ? 1 : info.current / r.count) * 100}%` }),
            info.remainingCount ? h('span', { class: 'rule-meta' }, `falta pagar ${money(info.remainingAmount)} (${info.remainingCount}×)`) : null),
          h('span', { class: 'num rule-amount c-out' }, money(r.amount), h('small', null, '/mês')),
          h('div', { class: 'rule-actions' },
            h('button', { class: 'link-btn', onclick: () => openEdit(r) }, 'Editar'),
            h('button', { class: 'link-btn danger', onclick: () => deleteRule(r) }, 'Excluir')));
      });
      instBox.replaceChildren(...rows,
        h('div', { class: 'rule-total' }, h('span', { class: 'muted' }, `em ${monthShort(view)}: ${money(monthTotal)} · ainda a pagar no total`),
          h('span', { class: 'num c-out' }, money(owed))));
    }

    const rel = Engine.releases(data, view);
    $('#releases').replaceChildren(...(rel.length ? [
      h('ul', null, rel.map((g) => h('li', null,
        h('span', null, `a partir de ${monthShort(g.ym)}`),
        h('span', { class: 'muted small' }, g.names.join(', ')),
        h('strong', { class: 'num c-in' }, `+${money(g.amount)}/mês`)))),
    ] : [h('p', { class: 'empty' }, 'Quando um parcelamento acabar, aparece aqui quanto sobra por mês.')]));
  }

  function renderCategories(mv) {
    const cats = Engine.byCategory(mv, 'out');
    const total = cats.reduce((s, c) => s + c.amount, 0);
    $('#categoriesHint').textContent = total ? `${money(total)} em saídas previstas` : '';
    const box = $('#categories');
    if (!cats.length) return box.replaceChildren(h('p', { class: 'empty' }, 'Sem saídas neste mês.'));
    const max = cats[0].amount;
    box.replaceChildren(...cats.map((c) => h('div', { class: 'cat' },
      h('span', { class: 'cat-name' }, c.category),
      h('span', { class: 'cat-bar' }, h('span', { style: `--w:${(c.amount / max) * 100}%` })),
      h('span', { class: 'num cat-value' }, money(c.amount)),
      h('span', { class: 'num muted cat-pct' }, `${Math.round((c.amount / total) * 100)}%`))));
  }

  function renderBackupInfo() {
    const last = Storage.lastBackup();
    const el = $('#backupInfo');
    const hasData = data.rules.length || data.entries.length || data.opening;
    if (ctx.mode === 'demo') {
      el.textContent = 'Simulador: nada é salvo.';
      el.className = 'muted';
      return;
    }
    if (ctx.mode === 'cloud') {
      el.textContent = 'Salvo na nuvem com criptografia ponta a ponta.' + (last ? ` Último backup em arquivo: ${dateShort(last)}.` : '');
      el.className = 'muted';
      return;
    }
    if (!last) {
      el.textContent = hasData ? 'Nenhum backup feito ainda. Os dados só existem neste navegador.' : 'Os dados ficam só neste navegador.';
      el.className = hasData && !data.example ? 'warn' : 'muted';
      return;
    }
    const days = Math.round((Date.parse(today) - Date.parse(last)) / 86400000);
    el.textContent = `Último backup: ${dateShort(last)}/${last.slice(0, 4)}${days > 14 ? ` (há ${days} dias, faça outro)` : ''}`;
    el.className = days > 14 ? 'warn' : 'muted';
  }

  // ---------- ações rápidas ----------
  const ruleById = (id) => data.rules.find((r) => r.id === id);
  const entryById = (id) => data.entries.find((e) => e.id === id);

  function togglePaid(o, on) {
    if (on) data.paid[o.id] = true;
    else delete data.paid[o.id];
    commit();
  }

  function endRule(r) {
    if (!confirm(`Encerrar "${r.name}"? A última cobrança fica em ${monthLabel(view)}.`)) return;
    r.end = view;
    Engine.pruneRule(data, r);
    commit('Conta encerrada.');
  }

  function deleteRule(r) {
    if (!confirm(`Excluir "${r.name}" de TODOS os meses, inclusive os passados?\n\nSe ela só parou agora, use "Encerrar".`)) return;
    Engine.removeRule(data, r.id);
    commit('Conta excluída.');
  }

  // ---------- diálogo de lançamento ----------
  const dlg = $('#entryDialog');
  let form = null; // { type, kind, editing: objeto ou null }

  function setSeg(seg, value) {
    for (const b of seg.querySelectorAll('button')) {
      const on = b.dataset.value === value;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-checked', on);
    }
  }

  function fillCategories(kind, current) {
    const sel = $('#fCategory');
    const opts = CATEGORIES[kind].filter((c) => uberOn() || !UBER_CATS.includes(c));
    if (current && !opts.includes(current)) opts.unshift(current);
    sel.replaceChildren(...opts.map((c) => h('option', { value: c }, c)));
    sel.value = current && opts.includes(current) ? current : opts[0];
  }

  function syncForm() {
    const { type } = form;
    if (type === 'installment') form.kind = 'out';
    setSeg($('#typeSeg'), type);
    setSeg($('#kindSeg'), form.kind);
    $('#kindSeg').hidden = type === 'installment';
    for (const b of $('#typeSeg').querySelectorAll('button')) b.disabled = !!form.editing && b.dataset.value !== type;
    for (const el of dlg.querySelectorAll('[data-show]')) el.hidden = !el.dataset.show.split(' ').includes(type);
    $('#fAmountLabel').textContent = type === 'installment' ? 'Valor da parcela' : 'Valor';
    $('#fStart').disabled = !$('#scopeField').hidden && $('#fScope').value === 'from';
    updatePreview();
  }

  function readForm() {
    const type = form.type;
    const v = {
      type, kind: form.kind, name: $('#fName').value.trim(), category: $('#fCategory').value,
      amount: Money.parse($('#fAmount').value),
    };
    const errors = [];
    if (!v.name) errors.push('Escreva uma descrição.');
    if (!(v.amount > 0)) errors.push('Valor inválido. Use 1.234,56 ou 1234,56.');
    if (type === 'entry') {
      v.date = $('#fDate').value;
      if (!Engine.isValidDate(v.date)) errors.push('Escolha a data.');
    } else {
      v.day = Number($('#fDay').value);
      if (!Number.isInteger(v.day) || v.day < 1 || v.day > 31) errors.push('Dia do vencimento entre 1 e 31.');
    }
    if (type === 'fixed') {
      v.start = $('#fStart').value;
      v.end = $('#fEnd').value || '';
      if (!Engine.isValidMonth(v.start)) errors.push('Escolha o mês de início.');
      else if (v.end && v.end < v.start) errors.push('O mês final não pode ser antes do início.');
    }
    if (type === 'installment') {
      v.count = Number($('#fCount').value);
      const current = Number($('#fCurrent').value);
      const ref = $('#fRef').value;
      if (!Number.isInteger(v.count) || v.count < 1 || v.count > 360) errors.push('Número de parcelas entre 1 e 360.');
      else if (!Number.isInteger(current) || current < 1 || current > v.count) errors.push(`A parcela nº precisa estar entre 1 e ${v.count || '?'}.`);
      else if (!Engine.isValidMonth(ref)) errors.push('Escolha o mês dessa parcela.');
      else v.first = Engine.addMonths(ref, -(current - 1));
    }
    return { v, errors };
  }

  function updatePreview() {
    const { v, errors } = readForm();
    const p = $('#entryPreview');
    if (errors.length && !(v.amount > 0)) { p.textContent = ''; return; }
    const what = v.kind === 'in' ? 'Entrada' : 'Saída';
    let text = '';
    if (v.type === 'entry' && Engine.isValidDate(v.date || '')) {
      text = `${what} de ${money(v.amount)} em ${dateShort(v.date)}/${v.date.slice(0, 4)}.`;
      if (!form.editing && v.date <= today) text += ' Já entra como pago/recebido.';
    } else if (v.type === 'fixed' && v.day && Engine.isValidMonth(v.start || '')) {
      text = `${what} de ${money(v.amount)} todo dia ${v.day}, de ${monthShort(v.start)} ${v.end ? 'até ' + monthShort(v.end) : 'sem data para acabar'}.`;
      if (v.day > 28) text += ` Em meses curtos cai no último dia.`;
      if (v.end) {
        const n = Engine.monthIndex(v.end) - Engine.monthIndex(v.start) + 1;
        text += ` Total: ${n} meses, ${money(v.amount * n)}.`;
      }
    } else if (v.type === 'installment' && v.first) {
      text = `${v.count}× de ${money(v.amount)} = ${money(v.amount * v.count)}. 1ª em ${monthShort(v.first)}, última em ${monthShort(Engine.addMonths(v.first, v.count - 1))}.`;
    }
    p.textContent = text;
  }

  function openNew(type = 'entry', { date } = {}) {
    form = { type, kind: 'out', editing: null };
    $('#entryTitle').textContent = 'Novo lançamento';
    $('#entryForm').reset();
    $('#entryDelete').hidden = true;
    $('#scopeField').hidden = true;
    fillCategories('out');
    $('#fDate').value = date || (selected.slice(0, 7) === view ? selected : `${view}-01`);
    $('#fDay').value = Number((date || selected).slice(8)) || 1;
    $('#fStart').value = view;
    $('#fCount').value = 10;
    $('#fCurrent').value = 1;
    $('#fRef').value = view;
    $('#entryError').textContent = '';
    syncForm();
    dlg.showModal();
    $('#fName').focus();
  }

  function openEdit(obj) {
    if (!obj) return;
    const type = obj.type || 'entry';
    form = { type, kind: type === 'installment' ? 'out' : obj.kind, editing: obj };
    $('#entryForm').reset();
    $('#entryTitle').textContent = { entry: 'Editar lançamento', fixed: 'Editar conta fixa', installment: 'Editar parcelamento' }[type];
    $('#entryDelete').hidden = false;
    $('#fName').value = obj.name;
    $('#fAmount').value = Money.toInput(obj.amount);
    fillCategories(form.kind, obj.category);
    if (type === 'entry') $('#fDate').value = obj.date;
    else $('#fDay').value = obj.day;
    if (type === 'fixed') { $('#fStart').value = obj.start; $('#fEnd').value = obj.end || ''; }
    if (type === 'installment') { $('#fCount').value = obj.count; $('#fCurrent').value = 1; $('#fRef').value = obj.first; }

    // conta fixa que já vinha antes deste mês: pergunta se muda o passado
    const canSplit = type === 'fixed' && obj.start < view && (!obj.end || obj.end >= view);
    $('#scopeField').hidden = !canSplit;
    if (canSplit) {
      $('#fScope').replaceChildren(
        h('option', { value: 'from' }, `a partir de ${monthLabel(view)} (meses anteriores ficam como estão)`),
        h('option', { value: 'all' }, 'em todos os meses, inclusive os passados'));
      $('#fScope').value = 'from';
      $('#fStart').value = view;
    }
    $('#entryError').textContent = '';
    syncForm();
    dlg.showModal();
  }

  function saveForm() {
    const { v, errors } = readForm();
    if (errors.length) { $('#entryError').textContent = errors[0]; return; }
    const ed = form.editing;
    const common = { name: v.name, category: v.category, amount: v.amount };

    if (v.type === 'entry') {
      if (ed) Object.assign(ed, common, { kind: v.kind, date: v.date });
      else {
        const e = { id: uid(), kind: v.kind, ...common, date: v.date };
        data.entries.push(e);
        if (e.date <= today) data.paid['e|' + e.id] = true;
      }
    } else if (v.type === 'fixed') {
      const fields = { ...common, kind: v.kind, day: v.day, end: v.end };
      if (ed && !$('#scopeField').hidden && $('#fScope').value === 'from') {
        const changed = Object.keys(fields).some((k) => fields[k] !== ed[k]);
        if (changed) {
          if (v.end && v.end < view) { $('#entryError').textContent = 'O mês final não pode ser antes deste mês.'; return; }
          Engine.splitRule(data, ed, view, fields, uid());
        }
      } else if (ed) {
        Object.assign(ed, fields, { start: v.start });
        Engine.pruneRule(data, ed);
      } else data.rules.push({ id: uid(), type: 'fixed', ...fields, start: v.start });
    } else {
      const fields = { ...common, day: v.day, first: v.first, count: v.count };
      if (ed) { Object.assign(ed, fields); Engine.pruneRule(data, ed); }
      else data.rules.push({ id: uid(), type: 'installment', ...fields });
    }
    dlg.close();
    commit(ed ? 'Alteração salva.' : 'Lançamento criado.');
  }

  $('#typeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    form.type = b.dataset.value;
    syncForm();
  });
  $('#kindSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    form.kind = b.dataset.value;
    fillCategories(form.kind, $('#fCategory').value);
    syncForm();
  });
  $('#fScope').addEventListener('change', () => {
    // "a partir de": a nova versão começa no mês que está na tela; "todos": volta ao início original
    $('#fStart').value = $('#fScope').value === 'from' ? view : form.editing.start;
    syncForm();
  });
  $('#entryForm').addEventListener('input', updatePreview);
  $('#entryForm').addEventListener('submit', (e) => { e.preventDefault(); saveForm(); });
  $('#entryDelete').addEventListener('click', () => {
    const ed = form.editing;
    if (!ed) return;
    if (form.type === 'entry') {
      if (!confirm(`Excluir "${ed.name}"?`)) return;
      Engine.removeEntry(data, ed.id);
      dlg.close();
      commit('Lançamento excluído.');
    } else {
      dlg.close();
      deleteRule(ed);
    }
  });

  // ---------- diálogo "só este mês" ----------
  const occDlg = $('#occDialog');
  let occ = null;

  function openOcc(o) {
    occ = o;
    $('#occTitle').textContent = o.name;
    $('#occInfo').textContent = `${monthLabel(o.date.slice(0, 7))} · valor padrão ${money(o.baseAmount)}` +
      (o.source === 'installment' ? ` · parcela ${o.part}/${o.count}` : '');
    $('#occAmount').value = Money.toInput(o.amount);
    $('#occSkip').textContent = o.skipped ? 'Voltar a cobrar' : 'Pular este mês';
    $('#occReset').hidden = !o.overridden;
    $('#occError').textContent = '';
    occDlg.showModal();
    $('#occAmount').select();
  }

  $('#occForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const amt = Money.parse($('#occAmount').value);
    if (!(amt > 0)) { $('#occError').textContent = 'Valor inválido. Para não cobrar, use "Pular este mês".'; return; }
    if (amt === occ.baseAmount) delete data.overrides[occ.id];
    else data.overrides[occ.id] = amt;
    occDlg.close();
    commit('Valor deste mês salvo.');
  });
  $('#occSkip').addEventListener('click', () => {
    if (occ.skipped) delete data.skips[occ.id];
    else { data.skips[occ.id] = true; delete data.paid[occ.id]; }
    occDlg.close();
    commit(occ.skipped ? 'Voltou a contar neste mês.' : 'Pulada neste mês.');
  });
  $('#occReset').addEventListener('click', () => {
    delete data.overrides[occ.id];
    occDlg.close();
    commit('Voltou ao valor padrão.');
  });

  // ---------- diálogo saldo inicial ----------
  const opDlg = $('#openingDialog');
  function openOpening() {
    $('#opDate').value = data.opening ? data.opening.date : today;
    $('#opAmount').value = data.opening ? Money.toInput(data.opening.amount) : '';
    $('#opError').textContent = '';
    opDlg.showModal();
    $('#opAmount').focus();
  }
  $('#openingForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const date = $('#opDate').value;
    const amount = Money.parse($('#opAmount').value, { allowNegative: true });
    if (!Engine.isValidDate(date)) { $('#opError').textContent = 'Escolha a data.'; return; }
    if (Number.isNaN(amount)) { $('#opError').textContent = 'Valor inválido. Ex.: 1.250,00 ou -300,00'; return; }
    data.opening = { date, amount };
    delete data.example;
    opDlg.close();
    commit('Saldo inicial salvo.');
  });

  // fechar diálogos: botão Cancelar e clique fora
  for (const d of document.querySelectorAll('dialog')) {
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  }

  // ---------- diálogo saldo simulado ----------
  const simDlg = $('#simDialog');

  function setSim(next, msg) {
    sim = next;
    Storage.saveSim(sim);
    toast(msg);
    render();
  }

  function openSim() {
    $('#simAmount').value = sim.monthly ? Money.toInput(sim.monthly) : '';
    $('#simOff').hidden = !simOn();
    $('#simError').textContent = '';
    renderSimReport();
    simDlg.showModal();
    $('#simAmount').select();
  }

  /** veredito ao vivo enquanto digita: fecha ou não, e quanto de lucro mínimo precisa */
  function renderSimReport() {
    const box = $('#simResult');
    const typed = Money.parse($('#simAmount').value);
    const monthly = typed > 0 ? typed : 0;
    if (!data.opening) {
      box.replaceChildren(h('p', { class: 'muted' }, 'Defina o saldo inicial primeiro: sem ele não dá para saber se a conta fecha.'));
      return;
    }
    if (view < thisMonth) {
      box.replaceChildren(h('p', { class: 'muted' }, `${monthLabel(view)} já passou. A simulação vale de hoje em diante: volte para o mês atual ou um futuro.`));
      return;
    }
    const mv = Engine.monthView(Engine.simulate(data, monthly, today), view);
    const closes = mv.end >= 0;
    const needEnd = Engine.breakEven(data, view, today, (m) => m.end >= 0);
    const needDays = Engine.breakEven(data, view, today, (m) => m.end >= 0 && m.negativeDays === 0);
    const span = view === thisMonth ? 'por mês' : `todo mês, de hoje até ${monthShort(view)}`;
    const need = (v, impossible) => (v === null ? h('span', { class: 'c-out' }, impossible)
      : v === 0 ? h('span', { class: 'c-in' }, 'já está ok sem lucro extra')
      : h('strong', { class: 'num' }, `${money(v)} ${span}`));

    box.replaceChildren(
      h('div', { class: `verdict ${closes ? 'is-ok' : 'is-bad'}` },
        h('span', { class: 'verdict-icon', 'aria-hidden': 'true' }, closes ? '✓' : '✗'),
        h('div', null,
          h('strong', null, closes ? `Fecha ${monthLabel(view)}` : `Não fecha ${monthLabel(view)}`),
          h('span', { class: 'num' }, `saldo final ${money(mv.end)}`,
            closes ? '' : ` · faltam ${money(-mv.end)}`,
            mv.negativeDays ? ` · ${mv.negativeDays} dia(s) no vermelho` : ' · nenhum dia no vermelho'))),
      h('ul', { class: 'sim-needs' },
        h('li', null, h('span', { class: 'muted' }, 'Lucro mínimo para fechar no positivo'),
          need(needEnd, 'não dá: as contas são grandes demais')),
        h('li', null, h('span', { class: 'muted' }, 'Para não ficar nenhum dia no vermelho'),
          need(needDays, 'não dá: o saldo já fica negativo antes de hoje'))));
  }

  $('#simAmount').addEventListener('input', renderSimReport);
  $('#simForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const monthly = Money.parse($('#simAmount').value);
    if (!(monthly > 0)) { $('#simError').textContent = 'Digite o lucro mensal. Ex.: 3.000,00'; return; }
    simDlg.close();
    setSim({ monthly, active: true }, 'Simulação ligada. Os saldos agora incluem o lucro simulado.');
  });
  $('#simOff').addEventListener('click', () => {
    simDlg.close();
    setSim({ ...sim, active: false }, 'Simulação desligada. Voltou ao saldo real.');
  });

  // ---------- backup ----------
  $('#exportBtn').addEventListener('click', () => {
    Storage.exportFile(data);
    renderBackupInfo();
    toast('Backup baixado. Guarde fora do computador também (Drive, e-mail).');
  });
  $('#importBtn').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const next = await Storage.importFile(file);
      const msg = `Substituir TUDO o que está aqui pelo backup?\n\n` +
        `${next.rules.length} conta(s), ${next.entries.length} lançamento(s)` +
        (next.opening ? `, saldo inicial de ${money(next.opening.amount)} em ${dateShort(next.opening.date)}` : '') + '.';
      if (!confirm(msg)) return;
      data = next;
      commit('Backup restaurado.');
    } catch (err) {
      toast(err.message, true);
    }
  });
  $('#resetBtn').addEventListener('click', () => {
    if (!confirm(ctx.mode === 'cloud' ? 'Apagar TODOS os dados da sua conta (em todos os aparelhos)?\n\nDica: exporte um backup antes.' : 'Apagar TODOS os dados deste navegador?\n\nDica: exporte um backup antes.')) return;
    if (!confirm('Tem certeza? Isso não tem volta.')) return;
    const keep = { ...data.settings };
    data = Engine.emptyData();
    data.settings = keep;
    commit('Tudo apagado.');
  });

  // ---------- navegação ----------
  $('#prevMonth').addEventListener('click', () => goTo(Engine.addMonths(view, -1)));
  $('#nextMonth').addEventListener('click', () => goTo(Engine.addMonths(view, 1)));
  $('#monthLabel').addEventListener('click', () => goTo(thisMonth));
  for (const b of document.querySelectorAll('[data-open-sim]')) b.addEventListener('click', openSim);
  $('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
  window.addEventListener('hashchange', () => setTab(location.hash.slice(1)));
  $('#todayAdd').addEventListener('click', () => openNew('entry', { date: today }));
  for (const b of document.querySelectorAll('[data-new]')) b.addEventListener('click', () => openNew(b.dataset.new));
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.target.closest('input, select, textarea')) return;
    if (e.key === 'ArrowLeft' && e.altKey) goTo(Engine.addMonths(view, -1));
    else if (e.key === 'ArrowRight' && e.altKey) goTo(Engine.addMonths(view, 1));
    else if (e.key === 'n' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); openNew('entry'); }
  });

  // ---------- dados de exemplo (inventados, nada real) ----------
  function loadExample() {
    const d = Engine.emptyData();
    const m = (n) => Engine.addMonths(thisMonth, n);
    d.example = true;
    d.opening = { date: `${m(-3)}-01`, amount: 90000 };
    const rule = (o) => d.rules.push({ id: uid() + d.rules.length, end: '', category: 'Outros', ...o });
    rule({ type: 'fixed', kind: 'out', name: 'Aluguel', category: 'Moradia', amount: 120000, day: 5, start: m(-6) });
    rule({ type: 'fixed', kind: 'out', name: 'Internet', category: 'Contas da casa', amount: 9990, day: 10, start: m(-6) });
    rule({ type: 'fixed', kind: 'out', name: 'Luz', category: 'Contas da casa', amount: 18000, day: 15, start: m(-6) });
    rule({ type: 'fixed', kind: 'out', name: 'Plano do celular', category: 'Contas da casa', amount: 4990, day: 20, start: m(-6) });
    rule({ type: 'fixed', kind: 'out', name: 'Streaming', category: 'Assinaturas', amount: 2190, day: 12, start: m(-6), end: m(2) });
    rule({ type: 'installment', name: 'Celular novo', category: 'Compras', amount: 15000, day: 8, first: m(-4), count: 10 });
    rule({ type: 'installment', name: 'Pneus', category: 'Carro / Uber', amount: 22000, day: 18, first: m(-1), count: 4 });
    const luz = d.rules.find((r) => r.name === 'Luz');
    d.overrides[`${luz.id}|${thisMonth}`] = 21437;

    // turnos inventados (gerador com semente fixa: o exemplo sai sempre igual)
    let seed = 7;
    const rnd = (a, b) => { seed = (seed * 1103515245 + 12345) % 2147483648; return a + Math.round((seed / 2147483648) * (b - a)); };
    for (let date = `${m(-3)}-01`; date <= today; date = Engine.addDays(date, 1)) {
      const wd = Engine.weekdayOf(date);
      if (wd === 0) continue; // folga domingo: semana de 6 dias
      addShift(d, { id: uid() + 's' + d.shifts.length, date, gross: rnd(150, 270) * 100 + rnd(0, 99),
        spent: rnd(50, 80) * 100 + (rnd(0, 3) === 0 ? 1500 : 0), km: rnd(130, 240), minutes: rnd(330, 540) });
    }
    d.settings.uberMode = true;
    d.settings.offDays = [0];
    const entry = (o) => {
      const e = { id: uid() + 'x' + d.entries.length, category: 'Outros', ...o };
      d.entries.push(e);
      if (e.date <= today) d.paid['e|' + e.id] = true;
    };
    for (let k = -3; k <= 0; k++) {
      const ym = m(k);
      entry({ kind: 'out', name: 'Mercado', category: 'Mercado', amount: 34000 + k * -900, date: Engine.dateIn(ym, 3) });
      entry({ kind: 'out', name: 'Mercado', category: 'Mercado', amount: 28000, date: Engine.dateIn(ym, 17) });
      entry({ kind: 'out', name: 'Lanche', category: 'Alimentação fora', amount: 4500, date: Engine.dateIn(ym, 11) });
    }
    entry({ kind: 'in', name: 'Evento Chef Dalma', category: 'Chef Dalma', amount: 65000, date: Engine.dateIn(m(-1), 23) });
    entry({ kind: 'out', name: 'Insumos do evento', category: 'Insumos Chef Dalma', amount: 18000, date: Engine.dateIn(m(-1), 22) });
    entry({ kind: 'in', name: 'Evento Chef Dalma', category: 'Chef Dalma', amount: 80000, date: Engine.dateIn(m(0), 27) });
    entry({ kind: 'out', name: 'Insumos do evento', category: 'Insumos Chef Dalma', amount: 22000, date: Engine.dateIn(m(0), 25) });

    data = Engine.normalize(d); // garante que o exemplo também passa na validação
    ensureGuardar();
    if (ctx.mode === 'demo') return; // o simulador abre direto no exemplo, sem aviso
    commit('Exemplo carregado. Nada disso é real.');
  }

  // ---------- fechar o dia (modo Uber): só "entrou" e "saiu" do dia inteiro; km e horas opcionais ----------
  let editingShift = null;
  const optMoney = (sel) => { const v = $(sel).value.trim(); return v ? Money.parse(v) : 0; };
  const fmtMinutes = (m) => `${Math.floor(m / 60)}h${Engine.pad(m % 60)}`;
  const dayWord = (date) => (date === today ? 'hoje' : date === Engine.addDays(today, -1) ? 'ontem' : dateShort(date));

  /** grava o fechamento e cria os 2 lançamentos dele (ganhos e gastos do dia), ligados pelo shiftId */
  function addShift(target, t) {
    target.shifts.push(t);
    const add = (kind, name, category, amount) => {
      if (!amount) return;
      const e = { id: uid() + 'e' + target.entries.length, kind, name, category, amount, date: t.date, shiftId: t.id };
      target.entries.push(e);
      if (t.date <= today) target.paid['e|' + e.id] = true;
    };
    add('in', 'Ganhos do dia', 'Corridas', t.gross);
    add('out', 'Gastos do dia', 'Carro / Uber', t.spent);
  }

  function editShift(id) {
    const t = data.shifts.find((x) => x.id === id);
    if (!t) return;
    editingShift = id;
    $('#sDate').value = t.date;
    $('#sGross').value = Money.toInput(t.gross);
    $('#sSpent').value = Money.toInput(t.spent);
    $('#sKm').value = t.km || '';
    $('#sTime').value = t.minutes ? fmtMinutes(t.minutes) : '';
    $('#shiftMore').open = true;
    $('#shiftTitle').textContent = `Editar o dia ${dateShort(t.date)}`;
    $('#shiftSubmit').textContent = 'Salvar';
    $('#shiftCancel').hidden = false;
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    setTab('hoje');
    updateShift();
    $('#shiftForm').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  }

  function deleteShift(id) {
    const t = data.shifts.find((x) => x.id === id);
    if (!t || !confirm(`Excluir o fechamento de ${dateShort(t.date)} e os lançamentos dele?`)) return;
    Engine.removeShift(data, id);
    if (editingShift === id) resetShift();
    commit('Fechamento excluído.');
  }

  // ---------- aba Uber ----------
  let uberPeriod = 'month';
  function periodRange(p) {
    if (p === 'week') {
      const from = Engine.addDays(today, -((Engine.weekdayOf(today) + 6) % 7));
      return [from, Engine.addDays(from, 6), 'Esta semana'];
    }
    const ym = p === 'last' ? Engine.addMonths(thisMonth, -1) : thisMonth;
    const label = monthLabel(ym);
    return [`${ym}-01`, `${ym}-${Engine.pad(Engine.daysInMonth(ym))}`, label[0].toUpperCase() + label.slice(1)];
  }

  function renderUber() {
    if (!uberOn()) return;
    setSeg($('#uberPeriod'), uberPeriod);
    const [from, to, label] = periodRange(uberPeriod);
    $('#uberRange').textContent = `${label} · ${dateShort(from)} a ${dateShort(to)}`;
    const st = Engine.uberStats(data, from, to);
    const kpi = (lbl, value, sub, cls = '') => h('div', { class: `kpi glass ${cls}` },
      h('span', { class: 'kpi-label' }, lbl), h('div', { class: 'kpi-value num' }, value), h('span', { class: 'kpi-sub' }, sub || '\u00a0'));
    fill($('#uberStats'),
      kpi('Lucro líquido', moneyEl('u-net', st.net, st.net < 0 ? 'c-out' : ''),
        st.days ? `${st.days} dia(s) rodado(s) · média ${money(Math.round(st.net / st.days))}/dia` : 'nenhum dia fechado', 'kpi-hero'),
      kpi('Entrou', moneyEl('u-gross', st.gross), st.days ? `média ${money(Math.round(st.gross / st.days))} por dia` : ''),
      kpi('Saiu', moneyEl('u-spent', st.spent), st.gross ? `combustível: ${Math.round(st.spentPct * 100)}% do que entrou` : '', 'kpi-out'),
      kpi('Lucro por km', st.perKmNet == null ? '—' : money(st.perKmNet), st.perKmNet == null ? 'opcional: anote os km' : `entrou ${money(st.perKmGross)}/km · ${st.km.toLocaleString('pt-BR')} km`),
      kpi('Lucro por hora', st.perHourNet == null ? '—' : money(st.perHourNet), st.perHourNet == null ? 'opcional: anote as horas' : `${fmtMinutes(st.minutes)} rodando`));

    const monday = Engine.addDays(today, -((Engine.weekdayOf(today) + 6) % 7));
    const weeks = [];
    for (let i = 7; i >= 0; i--) {
      const f = Engine.addDays(monday, -7 * i), t = Engine.addDays(f, 6);
      const w = Engine.uberStats(data, f, t);
      weeks.push({ label: dateShort(f), title: `Semana de ${dateShort(f)} a ${dateShort(t)}`, value: w.net,
        tip: [`entrou ${money(w.gross)} · saiu ${money(w.spent)}`, `${w.days} dia(s) rodado(s)`] });
    }
    Charts.bars($('#uberChart'), weeks, { height: 220, highlight: 7, ariaLabel: 'Lucro líquido por semana' });

    // dia da semana: começa na segunda (ordem de quem trabalha), média de lucro de cada um
    const wk = [1, 2, 3, 4, 5, 6, 0].map((i) => ({ i, ...st.byWeekday[i] })).filter((w) => w.count);
    const maxAvg = Math.max(1, ...wk.map((w) => Math.abs(w.avg)));
    const best = wk.reduce((b2, w) => (!b2 || w.avg > b2.avg ? w : b2), null);
    fill($('#uberApps'), wk.length
      ? wk.map((w) => h('div', { class: 'cat' },
        h('span', { class: 'cat-name' }, WEEKDAYS[w.i][0].toUpperCase() + WEEKDAYS[w.i].slice(1), w === best && wk.length > 1 ? ' ★' : ''),
        h('span', { class: 'cat-bar cat-bar-in' }, h('span', { style: `--w:${(Math.abs(w.avg) / maxAvg) * 100}%` })),
        h('span', { class: `num cat-value ${w.avg < 0 ? 'c-out' : ''}` }, money(w.avg)),
        h('span', { class: 'num muted cat-pct' }, `${w.count}×`)))
      : h('p', { class: 'empty' }, 'Nenhum dia fechado no período.'));

    // dia a dia do período: entrada e saída reais nos dias fechados, meta simulada nos dias de trabalho que vêm
    const byDate = new Map(st.shifts.map((t) => [t.date, t]));
    const off = data.settings.offDays;
    const rows = [];
    let simSum = 0;
    for (let date = from; date <= to; date = Engine.addDays(date, 1)) {
      const t = byDate.get(date);
      const isOff = off.includes(Engine.weekdayOf(date));
      const perDay = planOn() ? plan().perDate[date] : 0;
      const isToday = date === today ? 'is-today' : '';
      const dateCell = h('div', { class: 'shift-date' }, h('strong', null, dateShort(date)), h('span', { class: 'muted' }, weekday(date).slice(0, 3)));
      if (t) {
        const net = t.gross - t.spent;
        const extra = [t.km ? `${t.km} km` : null, t.minutes ? fmtMinutes(t.minutes) : null,
          t.km ? `${money(Math.round(net / t.km))}/km` : null, t.minutes ? `${money(Math.round(net / (t.minutes / 60)))}/h` : null].filter(Boolean).join(' · ');
        rows.push(h('div', { class: `shift-row ${isToday}` }, dateCell,
          h('div', { class: 'shift-main' },
            h('div', { class: 'shift-flow num' }, h('span', { class: 'c-in' }, `entrou ${money(t.gross)}`), h('span', { class: 'c-out' }, `saiu ${money(t.spent)}`)),
            extra ? h('span', { class: 'muted small' }, extra) : null),
          h('strong', { class: `num shift-net ${net >= 0 ? 'c-in' : 'c-out'}` }, Money.formatSigned(net)),
          h('div', { class: 'rule-actions' },
            h('button', { class: 'link-btn', onclick: () => editShift(t.id) }, 'Editar'),
            h('button', { class: 'link-btn danger', onclick: () => deleteShift(t.id) }, 'Excluir'))));
      } else if (isOff) {
        rows.push(h('div', { class: `shift-row is-off ${isToday}` }, dateCell, h('span', { class: 'muted' }, 'folga'), h('span'), h('span')));
      } else if (date >= today) {
        simSum += perDay || 0;
        rows.push(h('div', { class: `shift-row is-sim ${isToday}` }, dateCell,
          h('div', { class: 'shift-main' },
            h('span', null, perDay ? 'meta simulada' : date === today ? 'hoje: ainda não fechado' : 'dia de trabalho'),
            perDay ? h('span', { class: 'muted small' }, SIM_NOTE) : null),
          h('strong', { class: 'num shift-net c-sim' }, perDay ? `≈ +${money(perDay)}` : ''),
          h('div', { class: 'rule-actions' }, date === today ? h('button', { class: 'link-btn', onclick: () => closeDay(date) }, 'Fechar o dia') : null)));
      } else {
        rows.push(h('div', { class: 'shift-row is-missing' }, dateCell, h('span', { class: 'muted' }, 'não fechado'), h('span'),
          h('div', { class: 'rule-actions' }, h('button', { class: 'link-btn', onclick: () => closeDay(date) }, 'Fechar'))));
      }
    }
    $('#shiftCount').textContent = `${st.days} fechado(s)${simSum ? ` · ≈ ${money(simSum)} simulado pela frente` : ''}`;
    fill($('#shiftList'), rows);
  }

  /** abre o "Fechar o dia" já com a data escolhida */
  function closeDay(date) {
    resetShift();
    $('#sDate').value = date;
    $('#shiftMore').open = date !== today;
    setTab('hoje');
    updateShift();
    $('#shiftForm').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    $('#sGross').focus({ preventScroll: true });
  }

  $('#uberPeriod').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) { uberPeriod = b.dataset.value; renderUber(); }
  });
  $('#uberToggle').addEventListener('change', (e) => {
    data.settings.uberMode = e.target.checked;
    ensureGuardar();
    commit(e.target.checked ? 'Modo Uber ligado: meta do dia, fechar o dia e aba Uber.' : 'Modo Uber desligado: visão pessoal.');
  });
  $('#shiftCancel').addEventListener('click', () => resetShift());

  function updateShift() {
    const gross = optMoney('#sGross'), spent = optMoney('#sSpent');
    const date = $('#sDate').value || today;
    const out = $('#shiftResult');
    if ([gross, spent].some(Number.isNaN) || !(gross > 0)) { out.textContent = ''; return; }
    const net = gross - spent;
    out.replaceChildren(`Lucro de ${dayWord(date)}: `, h('strong', { class: `num ${net >= 0 ? 'c-in' : 'c-out'}` }, Money.formatSigned(net)),
      spent ? h('span', { class: 'muted' }, ` (${Math.round((net / gross) * 100)}% do que entrou)`) : null);
  }

  function resetShift() {
    editingShift = null;
    $('#shiftTitle').textContent = 'Fechar o dia';
    $('#shiftSubmit').textContent = 'Fechar o dia';
    $('#shiftCancel').hidden = true;
    $('#shiftMore').open = false;
    $('#sDate').value = today;
    for (const id of ['#sGross', '#sSpent', '#sKm', '#sTime']) $(id).value = '';
    $('#shiftError').textContent = '';
    updateShift();
  }

  $('#shiftForm').addEventListener('input', updateShift);
  $('#shiftForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const date = $('#sDate').value || today;
    const gross = optMoney('#sGross'), spent = optMoney('#sSpent');
    const err = (m) => { $('#shiftError').textContent = m; };
    if (!Engine.isValidDate(date)) return err('Data inválida.');
    if (Number.isNaN(gross) || !(gross > 0)) return err('Digite quanto entrou no dia. Ex.: 320,00');
    if (!$('#sSpent').value.trim()) return err('Digite quanto saiu no dia (se não gastou nada, digite 0).');
    if (Number.isNaN(spent) || spent < 0) return err('Valor inválido em "Saiu". Ex.: 85,50');
    const kmText = $('#sKm').value.trim().replace(/\./g, '');
    if (kmText && !/^\d{1,4}$/.test(kmText)) return err('Km inválido. Use só números, ex.: 180');
    const minutes = Engine.parseDuration($('#sTime').value);
    if (Number.isNaN(minutes) || minutes > 1440) return err('Horas inválidas. Ex.: 8h30, 8:30 ou 8,5');
    // um fechamento por dia: se o dia já foi fechado, os valores novos substituem os antigos
    const same = data.shifts.find((t) => t.date === date && t.id !== editingShift);
    if (same && !confirm(`O dia ${dateShort(date)} já foi fechado (entrou ${money(same.gross)}, saiu ${money(same.spent)}).\n\nSubstituir pelos valores novos?`)) return;
    if (same) Engine.removeShift(data, same.id);
    const id = editingShift || uid() + 's';
    if (editingShift) Engine.removeShift(data, editingShift);
    addShift(data, { id, date, gross, spent, km: Number(kmText || 0), minutes });
    const was = editingShift || same;
    resetShift();
    commit(`${was ? 'Dia atualizado' : 'Dia fechado'}: lucro ${Money.formatSigned(gross - spent)}.`);
  });

  // brilho que segue o mouse nos cartões (só visual)
  document.addEventListener('pointermove', (e) => {
    const card = e.target.closest?.('.glass, .hero-card');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - r.left}px`);
    card.style.setProperty('--my', `${e.clientY - r.top}px`);
  });

  // ---------- app no celular (PWA): só funciona servido por http(s), não abrindo o arquivo direto ----------
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* sem offline, o app funciona igual */ });
  }

  if (ctx.mode === 'demo') loadExample(); // simulador já abre com o exemplo
  else if (ensureGuardar()) ctx.save(data); // quem já usava o modo Uber ganha o "Guardar" do fim do mês
  history.replaceState(null, '', '#' + tab);
  resetShift();
  render();
  return { replaceData(next) { data = next; render(); } };
};
