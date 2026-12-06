'use strict';
// Rodar: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const Money = require('../js/money.js');
const E = require('../js/engine.js');

const fixed = (o) => ({ type: 'fixed', kind: 'out', category: 'Outros', end: '', ...o });
const inst = (o) => ({ type: 'installment', category: 'Compras', ...o });
const entry = (o) => ({ kind: 'out', category: 'Outros', ...o });
const base = (o = {}) => ({ ...E.emptyData(), ...o });

test('Money.parse entende formatos brasileiros', () => {
  assert.equal(Money.parse('1.234,56'), 123456);
  assert.equal(Money.parse('R$ 99,90'), 9990);
  assert.equal(Money.parse('1.500'), 150000); // ponto de milhar
  assert.equal(Money.parse('1.50'), 150);     // ponto decimal
  assert.equal(Money.parse('10'), 1000);
  assert.equal(Money.parse('0,1'), 10);
  assert.equal(Money.parse('0,29'), 29);
  assert.ok(Number.isNaN(Money.parse('1,234')));
  assert.ok(Number.isNaN(Money.parse('abc')));
  assert.ok(Number.isNaN(Money.parse('')));
  assert.ok(Number.isNaN(Money.parse('-50')));
  assert.equal(Money.parse('-50', { allowNegative: true }), -5000);
});

test('dia 31 cai no último dia de fevereiro', () => {
  assert.equal(E.dateIn('2026-02', 31), '2026-02-28');
  assert.equal(E.dateIn('2028-02', 31), '2028-02-29');
  const d = base({ rules: [fixed({ id: 'r1', name: 'X', amount: 100, day: 31, start: '2026-01' })] });
  assert.equal(E.occurrences(d, '2026-02')[0].date, '2026-02-28');
  assert.equal(E.occurrences(d, '2026-04')[0].date, '2026-04-30');
});

test('parcelamento atravessa a virada do ano', () => {
  const d = base({ rules: [inst({ id: 'p', name: 'TV', amount: 25000, day: 10, first: '2026-11', count: 4 })] });
  assert.equal(E.occurrences(d, '2026-10').length, 0);
  const feb = E.occurrences(d, '2027-02')[0];
  assert.equal(feb.part, 4);
  assert.equal(feb.count, 4);
  assert.equal(E.occurrences(d, '2027-03').length, 0);
  const info = E.installmentInfo(d, d.rules[0], '2027-01');
  assert.equal(info.current, 3);
  assert.equal(info.last, '2027-02');
  assert.equal(info.remainingCount, 2);
  assert.equal(info.remainingAmount, 50000);
});

function scenario() {
  return base({
    opening: { date: '2026-03-10', amount: 100000 },
    rules: [fixed({ id: 'r1', name: 'Aluguel', amount: 30000, day: 1, start: '2026-01' })],
    entries: [
      entry({ id: 'a', name: 'Antes', amount: 20000, date: '2026-03-05' }),
      entry({ id: 'b', kind: 'in', name: 'Uber', amount: 50000, date: '2026-03-15' }),
    ],
  });
}

test('saldo inicial ignora tudo antes da data dele', () => {
  const mv = E.monthView(scenario(), '2026-03');
  assert.equal(mv.start, 100000);
  assert.equal(mv.end, 150000);
  assert.equal(mv.days[0].balance, null); // dia 1, antes da âncora
  assert.equal(mv.days[9].balance, 100000);
  assert.equal(mv.totals.in, 50000);
  assert.equal(mv.totals.out, 0);
  assert.equal(E.startBalance(scenario(), '2026-02'), null);
});

test('saldo encadeia de um mês para o outro', () => {
  const d = scenario();
  assert.equal(E.startBalance(d, '2026-04'), 150000);
  assert.equal(E.monthView(d, '2026-04').end, 120000);
  assert.equal(E.monthView(d, '2026-05').end, 90000);
});

test('valor só deste mês e pular mês', () => {
  const d = scenario();
  d.overrides['r1|2026-04'] = 45000;
  assert.equal(E.monthView(d, '2026-04').end, 105000);
  assert.equal(E.monthView(d, '2026-05').end, 75000);
  d.skips['r1|2026-04'] = true;
  assert.equal(E.monthView(d, '2026-04').end, 150000);
});

test('dias no vermelho e menor saldo', () => {
  const d = base({
    opening: { date: '2026-06-01', amount: 10000 },
    entries: [
      entry({ id: 'x', name: 'Conta', amount: 30000, date: '2026-06-05' }),
      entry({ id: 'y', kind: 'in', name: 'Pix', amount: 50000, date: '2026-06-08' }),
    ],
  });
  const mv = E.monthView(d, '2026-06');
  assert.deepEqual(mv.min, { value: -20000, date: '2026-06-05' });
  assert.equal(mv.negativeDays, 3); // dias 5, 6 e 7
});

test('editar "a partir deste mês" preserva o passado', () => {
  const d = scenario();
  d.paid['r1|2026-03'] = true;
  d.paid['r1|2026-05'] = true;
  const nr = E.splitRule(d, d.rules[0], '2026-04', { amount: 35000 }, 'r2');
  assert.equal(d.rules[0].end, '2026-03');
  assert.equal(nr.start, '2026-04');
  assert.equal(E.occurrences(d, '2026-03')[0].amount, 30000);
  assert.equal(E.occurrences(d, '2026-04')[0].amount, 35000);
  assert.ok(d.paid['r1|2026-03']);
  assert.ok(d.paid['r2|2026-05']);
  assert.equal(d.paid['r1|2026-05'], undefined);
});

test('projeção bate com a visão mês a mês', () => {
  const d = scenario();
  d.rules.push(inst({ id: 'p', name: 'Celular', amount: 12000, day: 20, first: '2026-02', count: 5 }));
  const proj = E.projection(d, '2026-02', 8);
  assert.equal(proj[0].end, null); // antes do saldo inicial
  for (const p of proj.slice(1)) assert.equal(p.end, E.monthView(d, p.ym).end);
});

test('liberação de parcelas', () => {
  const d = base({ rules: [
    inst({ id: 'a', name: 'A', amount: 10000, day: 5, first: '2026-01', count: 3 }),
    inst({ id: 'b', name: 'B', amount: 5000, day: 5, first: '2026-02', count: 2 }),
  ] });
  const r = E.releases(d, '2026-02');
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].ym, r[0].amount], ['2026-04', 15000]);
});

test('média dos avulsos usa só meses completos com dados', () => {
  const d = base({ opening: { date: '2026-02-01', amount: 0 }, entries: [
    entry({ id: 'a', kind: 'in', name: 'U', amount: 30000, date: '2026-02-10' }),
    entry({ id: 'b', kind: 'in', name: 'U', amount: 50000, date: '2026-03-10' }),
    entry({ id: 'f', name: 'Gasolina', amount: 10000, date: '2026-03-11' }),
    entry({ id: 'c', kind: 'in', name: 'U', amount: 99999, date: '2026-04-02' }), // mês atual: fora
  ] });
  assert.deepEqual(E.variableAverage(d, '2026-04'), { in: 40000, out: 5000, net: 35000, months: 2 });
  assert.equal(E.variableAverage(base(), '2026-04'), null);
});

test('normalize aceita backup válido e recusa dados ruins', () => {
  const good = { app: 'meu-caixa', exportedAt: 'x', ...scenario() };
  good.paid = { 'r1|2026-03': true, 'e|b': true };
  const n = E.normalize(JSON.parse(JSON.stringify(good)));
  assert.equal(n.app, undefined);
  assert.equal(n.rules.length, 1);

  const bad = (mut) => { const d = JSON.parse(JSON.stringify(scenario())); mut(d); return () => E.normalize(d); };
  assert.throws(bad((d) => { d.version = 2; }));
  assert.throws(bad((d) => { d.rules[0].amount = 0; }));
  assert.throws(bad((d) => { d.rules[0].amount = 10.5; }));
  assert.throws(bad((d) => { d.rules[0].end = '2025-12'; }));
  assert.throws(bad((d) => { d.entries[0].date = '2026-02-30'; }));
  assert.throws(bad((d) => { d.entries[1].id = 'a'; }));
  assert.throws(bad((d) => { d.rules.push(inst({ id: 'z', name: 'Z', amount: 1, day: 1, first: '2026-01', count: 0 })); }));
  assert.throws(bad((d) => { d.overrides['r1|2026-03'] = -5; }));
  assert.throws(() => E.normalize([]));
});

test('simulação divide o lucro por dia sem perder centavo', () => {
  const d = base({ opening: { date: '2026-06-01', amount: 0 } });
  const full = E.monthView(E.simulate(d, 100000, '2026-06-01'), '2026-06');
  assert.equal(full.totals.sim, 100000);
  assert.equal(full.totals.in, 0); // não se mistura com entradas reais
  assert.equal(full.end, 100000);
  const odd = E.monthView(E.simulate(d, 100001, '2026-06-01'), '2026-06');
  assert.equal(odd.totals.sim, 100001);
  const half = E.monthView(E.simulate(d, 300000, '2026-06-16'), '2026-06');
  assert.equal(half.totals.sim, 150000); // 15 de 30 dias
  assert.equal(E.monthView(E.simulate(d, 300000, '2026-06-16'), '2026-07').start, 150000);
  assert.equal(d.simulation, undefined); // dados reais intactos
});

test('lucro mínimo para fechar o mês', () => {
  const d = base({ opening: { date: '2026-06-01', amount: 0 }, entries: [
    entry({ id: 'a', name: 'Conta', amount: 30000, date: '2026-06-05' }),
  ] });
  const fecha = (mv) => mv.end >= 0;
  const semVermelho = (mv) => mv.end >= 0 && mv.negativeDays === 0;
  assert.equal(E.breakEven(d, '2026-06', '2026-06-01', fecha), 30000);
  assert.equal(E.breakEven(d, '2026-06', '2026-06-01', semVermelho), 180000); // 5/30 do mês até o dia 5
  assert.equal(E.breakEven(d, '2026-06', '2026-06-06', semVermelho), null); // já ficou negativo antes
  assert.equal(E.breakEven(d, '2026-07', '2026-06-01', fecha), 15000); // 2 meses de lucro cobrem a conta
});

test('meta diária divide o que falta pelos dias de trabalho', () => {
  const d = base({ opening: { date: '2026-06-01', amount: 0 }, entries: [
    entry({ id: 'a', name: 'Conta', amount: 30000, date: '2026-06-20' }),
  ] });
  // 11/06/2026 é quinta; do dia 11 ao 30 são 20 dias
  let g = E.dailyGoal(d, '2026-06-11');
  assert.equal(g.remainingDays, 20);
  assert.equal(g.gap, 30000);
  assert.equal(g.perDay, 1500);
  // folga no domingo: tira 14, 21 e 28 -> 17 dias; arredonda para cima
  g = E.dailyGoal(d, '2026-06-11', { offDays: [0] });
  assert.equal(g.workdays, 17);
  assert.equal(g.perDay, 1765);
  // turno lançado hoje conta como progresso, a meta da manhã não muda
  d.entries.push(entry({ id: 't', kind: 'in', name: 'Turno', amount: 1000, date: '2026-06-11' }));
  g = E.dailyGoal(d, '2026-06-11');
  assert.equal(g.perDay, 1500);
  assert.equal(g.todayNet, 1000);
  // querer terminar com R$ 100 aumenta a meta
  assert.equal(E.dailyGoal(d, '2026-06-11', { goalEnd: 10000 }).gap, 40000);
  // mês que já fecha: meta zero
  d.entries.push(entry({ id: 'p', kind: 'in', name: 'Pix', amount: 90000, date: '2026-06-02' }));
  assert.equal(E.dailyGoal(d, '2026-06-11').perDay, 0);
  assert.equal(E.dailyGoal(base(), '2026-06-11'), null);
});

test('próximos 7 dias: primeiro dia no vermelho, contas e virada de mês', () => {
  const d = base({
    opening: { date: '2026-06-01', amount: 10000 },
    rules: [fixed({ id: 'r', name: 'Aluguel', amount: 5000, day: 1, start: '2026-06' })],
    entries: [
      entry({ id: 'a', name: 'Conta', amount: 30000, date: '2026-06-05' }),
      entry({ id: 'b', kind: 'in', name: 'Pix', amount: 50000, date: '2026-06-08' }),
    ],
  });
  const u = E.upcoming(d, '2026-06-03');
  assert.equal(u.days.length, 7);
  assert.equal(u.firstNegative.date, '2026-06-05');
  assert.equal(u.needBy, 25000);
  assert.equal(u.bills.length, 1);
  assert.equal(u.overdue.length, 1); // aluguel do dia 1 sem ✓
  const v = E.upcoming(d, '2026-06-28');
  assert.equal(v.days.at(-1).date, '2026-07-04');
  assert.ok(v.bills.some((o) => o.date === '2026-07-01'));
  assert.equal(E.addDays('2026-12-30', 3), '2027-01-02');
});

test('quanto posso gastar por dia (modo normal)', () => {
  const d = base({ opening: { date: '2026-06-01', amount: 100000 }, entries: [
    entry({ id: 'a', name: 'Conta', amount: 40000, date: '2026-06-20' }),
  ] });
  const a = E.spendAllowance(d, '2026-06-11');
  assert.equal(a.free, 60000);
  assert.equal(a.perDay, 3000); // 60.000 / 20 dias
  d.entries.push(entry({ id: 'h', name: 'Almoço', amount: 2500, date: '2026-06-11' }));
  assert.equal(E.spendAllowance(d, '2026-06-11').spentToday, 2500);
  assert.equal(E.spendAllowance(d, '2026-06-11').perDay, 3000); // a cota da manhã não muda
  assert.equal(E.spendAllowance(d, '2026-06-11', { goalEnd: 70000 }).perDay, 0);
});

test('duração do turno', () => {
  assert.equal(E.parseDuration('6:30'), 390);
  assert.equal(E.parseDuration('6h30'), 390);
  assert.equal(E.parseDuration('6h'), 360);
  assert.equal(E.parseDuration('6,5'), 390);
  assert.equal(E.parseDuration('90min'), 90);
  assert.equal(E.parseDuration(''), 0);
  assert.ok(Number.isNaN(E.parseDuration('6:75')));
  assert.ok(Number.isNaN(E.parseDuration('abc')));
});

test('métricas dos fechamentos do dia', () => {
  const d = base({ shifts: [
    { id: 's1', date: '2026-06-01', gross: 30000, spent: 10000, km: 200, minutes: 480 }, // segunda
    { id: 's2', date: '2026-06-02', gross: 10000, spent: 2000, km: 0, minutes: 0 },     // terça
    { id: 's3', date: '2026-06-08', gross: 20000, spent: 0, km: 0, minutes: 0 },        // segunda
    { id: 's4', date: '2026-07-01', gross: 99999, spent: 0, km: 0, minutes: 0 },
  ] });
  const s = E.uberStats(d, '2026-06-01', '2026-06-30');
  assert.equal(s.days, 3);
  assert.equal(s.net, 48000);
  assert.equal(s.spentPct, 0.2);
  assert.equal(s.perKmGross, 150);  // só o dia com km: 300 / 200
  assert.equal(s.perKmNet, 100);    // 200 / 200
  assert.equal(s.perHourNet, 2500); // R$ 200 / 8h
  assert.deepEqual(s.byWeekday[1], { count: 2, net: 40000, avg: 20000 });
  assert.equal(s.byWeekday[0].count, 0);
});

test('fechamento no formato antigo (por app) vira entrada/saída', () => {
  const n = E.normalize(base({ shifts: [{ id: 's1', date: '2026-06-01', app: 'uber', gross: 30000, fuel: 8000, other: 1500, km: 10, minutes: 0 }] }));
  assert.deepEqual(n.shifts[0], { id: 's1', date: '2026-06-01', gross: 30000, spent: 9500, km: 10, minutes: 0 });
});

test('excluir turno apaga os lançamentos dele; backup antigo continua válido', () => {
  const d = base({
    shifts: [{ id: 's1', date: '2026-06-01', gross: 30000, spent: 8000, km: 0, minutes: 0 }],
    entries: [
      entry({ id: 'g', kind: 'in', name: 'Turno Uber', amount: 30000, date: '2026-06-01', shiftId: 's1' }),
      entry({ id: 'f', name: 'Combustível', amount: 8000, date: '2026-06-01', shiftId: 's1' }),
      entry({ id: 'x', name: 'Outro', amount: 100, date: '2026-06-01' }),
    ],
    paid: { 'e|g': true },
  });
  const n = E.normalize(JSON.parse(JSON.stringify(d)));
  assert.equal(n.shifts.length, 1);
  E.removeShift(n, 's1');
  assert.deepEqual(n.entries.map((e) => e.id), ['x']);
  assert.deepEqual(n.paid, {});
  const old = E.normalize({ version: 1, opening: null, rules: [], entries: [], paid: {}, overrides: {}, skips: {} });
  assert.deepEqual(old.shifts, []);
  assert.equal(old.settings.uberMode, false);
});

test('plano Uber: de meta em meta até o "Guardar" do fim do mês', () => {
  // junho/2026 começa na segunda. Caixa R$ 300 no dia 1; aluguel R$ 1.800 no dia 5; guardar R$ 1.000 no dia 30
  const fixed = (id, name, amount, day) => ({ id, type: 'fixed', kind: 'out', name, category: 'Outros', amount, day, start: '2026-06', end: '2026-06' });
  const d = base({
    opening: { date: '2026-06-01', amount: 30000 },
    rules: [fixed('a', 'Aluguel', 180000, 5), fixed('g', 'Guardar', 100000, 31)],
  });
  const p = E.uberPlan(d, '2026-06-01', { offDays: [0] }, 1);
  // 1ª meta: juntar R$ 1.500 em 5 dias (seg a sex) para o aluguel
  assert.deepEqual([p.segments[0].until, p.segments[0].perDay, p.segments[0].days, p.segments[0].bills], ['2026-06-05', 30000, 5, ['Aluguel']]);
  // 2ª (última): R$ 1.000 do Guardar nos 21 dias de trabalho de 6 a 30
  assert.deepEqual([p.segments[1].until, p.segments[1].perDay, p.segments[1].days], ['2026-06-30', 4762, 21]);
  assert.equal(p.perDate['2026-06-07'], undefined); // domingo
  // com a simulação, o saldo nunca fica negativo e fecha o mês depois de guardar
  const mv = E.monthView(E.withPlan(d, p), '2026-06');
  assert.ok(mv.days.every((x) => x.balance >= 0));
  assert.equal(p.shortfalls.length, 0);
  // dia fechado não recebe meta e o real dele entra na conta
  const d2 = base({ ...d, shifts: [{ id: 's', date: '2026-06-01', gross: 60000, spent: 0, km: 0, minutes: 0 }],
    entries: [entry({ id: 'x', kind: 'in', name: 'Ganhos do dia', amount: 60000, date: '2026-06-01', shiftId: 's' })] });
  const p2 = E.uberPlan(d2, '2026-06-01', { offDays: [0] }, 1);
  assert.equal(p2.perDate['2026-06-01'], undefined);
  assert.equal(p2.segments[0].perDay, 22500); // (1.800 − 300 − 600) / 4
  assert.equal(E.uberPlan(base(), '2026-06-01'), null); // sem saldo inicial
});
