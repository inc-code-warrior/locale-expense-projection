import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultLocalPct, localPctFor, computeBaseline, occurrences, f10Status, lateFee,
  simulate, monthlySummary, emptyLevers, fundingLine, fundsThrough, addDays, addMonths,
} from '../js/model.js';

// 2026-11-01 is a Sunday: 1st, 8th(2nd), 15th, 22nd, 29th (5th).
test('2nd and 5th Sundays default to district', () => {
  assert.equal(defaultLocalPct('2026-11-01'), 100);
  assert.equal(defaultLocalPct('2026-11-08'), 0);
  assert.equal(defaultLocalPct('2026-11-15'), 100);
  assert.equal(defaultLocalPct('2026-11-22'), 100);
  assert.equal(defaultLocalPct('2026-11-29'), 0);
});

test('exceptions override the default for split weeks', () => {
  assert.equal(localPctFor('2026-11-15', [{ date: '2026-11-15', localPct: 50 }]), 50);
  assert.equal(localPctFor('2026-11-15', []), 100);
});

test('baseline weights split weeks and ignores district weeks', () => {
  const rows = [
    { date: '2026-11-01', total: 1000, givers: 50, members: 100, localPct: 100 },
    { date: '2026-11-08', total: 5000, givers: 90, members: 100, localPct: 0 }, // ignored
    { date: '2026-11-15', total: 2000, givers: 50, members: 100, localPct: 50 },
  ];
  const b = computeBaseline(rows, 13);
  assert.equal(b.participationPct, 50);
  assert.ok(Math.abs(b.avgPerGiver - (1000 + 1000) / (50 + 25)) < 1e-9);
  assert.equal(b.weeksUsed, 2);
});

test('occurrences clamp month ends without drifting', () => {
  const e = { frequency: 'monthly', nextDue: '2026-01-31' };
  assert.deepEqual(occurrences(e, '2026-04-30'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual(occurrences({ frequency: 'one-time', nextDue: '2026-05-01' }, '2026-04-30'), []);
  assert.equal(addMonths('2026-01-31', 1, 31), '2026-02-28');
});

test('F-10 status and 2-week lead time', () => {
  const today = '2026-11-30';
  assert.equal(f10Status({ f10Approved: '2026-01-01', nextDue: '2026-12-01' }, today).key, 'approved');
  const p = f10Status({ f10Submitted: '2026-11-20', nextDue: '2026-12-31' }, today);
  assert.equal(p.key, 'pending');
  assert.equal(p.projectedApproval, '2026-12-04');
  assert.equal(f10Status({ nextDue: '2026-12-05' }, today).key, 'at-risk'); // submit-by 11-21 passed
  assert.equal(f10Status({ nextDue: '2027-02-01' }, today).key, 'needs-submit');
  const owed = f10Status({ f10Approved: '2026-11-01', f10PaidBy: 'Pat', nextDue: '2026-12-01' }, today);
  assert.equal(owed.owedTo, 'Pat');
});

test('late fees: flat, percent, grace, monthly repeat', () => {
  assert.equal(lateFee({ lateType: 'flat', lateAmount: 50, lateGrace: 5 }, 1000, 5), 0);
  assert.equal(lateFee({ lateType: 'flat', lateAmount: 50, lateGrace: 5 }, 1000, 6), 50);
  assert.equal(lateFee({ lateType: 'percent', lateAmount: 5, lateGrace: 0 }, 1000, 3), 50);
  assert.equal(lateFee({ lateType: 'flat', lateAmount: 50, lateGrace: 0, lateRepeats: true }, 1000, 65), 150);
  assert.equal(lateFee({ lateType: 'flat', lateAmount: 0 }, 1000, 99), 0);
});

const baseline = { members: 100, participationPct: 50, avgPerGiver: 20, weeklyGross: 1000, weeksUsed: 13 };
const mk = (over = {}) => ({
  rank: 1, name: 'Bill', estimatedAmount: 100, frequency: 'one-time', nextDue: '2026-12-02',
  f10Approved: '2026-01-01', ...over,
});
const base = (expenses, cash = 0) => ({
  expenses, baseline, localeBalance: cash, asOf: '2026-11-29', today: '2026-11-29', exceptions: [],
});

test('income lands only on local Sundays; 11-29 is a district 5th Sunday', () => {
  const r = simulate(base([], 0), emptyLevers(), 3);
  // asOf 11-29 (district, 0), 12-06 (2nd? Dec 6 is 1st Sunday -> local), 12-13 (2nd -> district), 12-20 local
  assert.equal(r.metrics.annualIncome, 2000);
});

test('bill is paid on first local Sunday that covers it, with no fee inside grace', () => {
  const e = mk({ estimatedAmount: 500, lateType: 'flat', lateAmount: 25, lateGrace: 7 });
  const r = simulate(base([e], 0), emptyLevers(), 4);
  const it = r.items[0];
  assert.equal(it.paidOn, '2026-12-06'); // 1000 income on 12-06
  assert.equal(it.fee, 0);
});

test('skip-ahead: a big high-rank bill does not block an affordable low-rank one', () => {
  const big = mk({ name: 'Big', rank: 1, estimatedAmount: 5000 });
  const small = mk({ name: 'Small', rank: 2, estimatedAmount: 300 });
  const r = simulate(base([big, small], 400), emptyLevers(), 2);
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.equal(by.Small.paidOn, '2026-12-02');
  assert.equal(by.Big.paidOn, null);
});

test('rank decides which bill gets scarce cash first', () => {
  const a = mk({ name: 'A', rank: 2, estimatedAmount: 400 });
  const b = mk({ name: 'B', rank: 1, estimatedAmount: 400 });
  const r = simulate(base([a, b], 500), emptyLevers(), 1);
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.equal(by.B.paidOn, '2026-12-02');
  assert.equal(by.A.paidOn, '2026-12-06'); // waits for Sunday income
  const flipped = simulate(base([a, b], 500), { ...emptyLevers(), rankOverride: { A: 0 } }, 1);
  const by2 = Object.fromEntries(flipped.items.map((i) => [i.name, i]));
  assert.equal(by2.A.paidOn, '2026-12-02');
  assert.equal(by2.B.paidOn, '2026-12-06');
});

test('unapproved F-10 blocks payment until submitted + 14 days', () => {
  const e = mk({ f10Approved: null, f10Submitted: '2026-11-25', nextDue: '2026-12-02', estimatedAmount: 100 });
  const r = simulate(base([e], 10000), emptyLevers(), 4);
  assert.equal(r.items[0].paidOn, '2026-12-09');
  assert.equal(r.items[0].daysLate, 7);
});

test('payment-timing lever delays payment and triggers the late fee', () => {
  const e = mk({ estimatedAmount: 100, lateType: 'flat', lateAmount: 40, lateGrace: 3 });
  const lev = { ...emptyLevers(), delays: { Bill: 10 } };
  const r = simulate(base([e], 10000), lev, 4);
  assert.equal(r.items[0].paidOn, '2026-12-12');
  assert.equal(r.items[0].fee, 40);
});

test('reimbursed one-time expense drops out; outstanding one is owed to the payer', () => {
  const done = mk({ name: 'Done', f10PaidBy: 'Pat', f10Reimbursed: '2026-11-20' });
  const owed = mk({ name: 'Owed', f10PaidBy: 'Pat' });
  const r = simulate(base([done, owed], 1000), emptyLevers(), 2);
  assert.deepEqual(r.items.map((i) => i.name), ['Owed']);
  assert.equal(r.items[0].owedTo, 'Pat');
});

test('expense cut applies to recurring only; disabled expenses vanish', () => {
  const rec = mk({ name: 'Rec', frequency: 'monthly', estimatedAmount: 1000 });
  const one = mk({ name: 'One', estimatedAmount: 1000 });
  const r = simulate(base([rec, one], 100000), { ...emptyLevers(), expenseCutPct: 10 }, 1);
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.equal(by.Rec.amount, 900);
  assert.equal(by.One.amount, 1000);
  const r2 = simulate(base([rec, one], 100000), { ...emptyLevers(), disabled: ['One'] }, 1);
  assert.deepEqual(r2.items.map((i) => i.name), ['Rec']);
});

test('district help: one-time and monthly with end date', () => {
  const lev = { ...emptyLevers(), districtHelp: [{ amount: 500, type: 'monthly', start: '2026-12-01', end: '2027-02-15' }] };
  const r = simulate(base([], 0), lev, 20); // through 2027-04-18
  const helpOnly = r.metrics.annualIncome - simulate(base([], 0), emptyLevers(), 20).metrics.annualIncome;
  assert.equal(helpOnly, 1500); // Dec 1, Jan 1, Feb 1
  const one = simulate(base([], 0), { ...emptyLevers(), districtHelp: [{ amount: 700, type: 'one-time', start: '2026-12-01' }] }, 4);
  assert.equal(one.metrics.annualIncome - simulate(base([], 0), emptyLevers(), 4).metrics.annualIncome, 700);
});

test('break-even participation scales with expenses/income', () => {
  const e = mk({ frequency: 'weekly', estimatedAmount: 400, nextDue: '2026-12-01' });
  const r = simulate(base([e], 100000), emptyLevers(), 52);
  const m = r.metrics;
  assert.ok(Math.abs(m.breakEvenPct - (50 * m.annualExpenses) / m.annualIncome) < 1e-9);
});

test('funds are checked by each bill\'s due date, in priority order, with skip-ahead', () => {
  const ex = [
    mk({ name: 'A', rank: 1, frequency: 'monthly', estimatedAmount: 1000 }),
    mk({ name: 'B', rank: 2, frequency: 'monthly', estimatedAmount: 1000 }),
    mk({ name: 'C', rank: 3, frequency: 'one-time', estimatedAmount: 400 }),
  ];
  const sim = simulate(base(ex, 0), emptyLevers(), 16);
  const fundsOn = (d) => (d < '2026-12-31' ? 1500 : 3500); // $1,500 by December's due dates, $3,500 afterwards
  const rows = fundingLine(sim.items, fundsOn, '2027-02-28');
  // A x3 (Dec 2, Jan 2, Feb 2), B x3, C x1 = 7 occurrences, in priority order
  assert.deepEqual(rows.map((r) => `${r.item.name}${r.item.due.slice(5, 7)}`), ['A12', 'A01', 'A02', 'B12', 'B01', 'B02', 'C12']);
  // Dec: A fits ($1,000 of $1,500), B does not ($2,000 > $1,500), C (rank 3) still fits after A.
  // Jan: B01 fits ($3,000 of $3,500). Feb: B02 would be $5,000 of $3,500, so it does not.
  assert.deepEqual(rows.map((r) => r.covered), [true, true, true, false, true, false, true]);
  assert.equal(rows[3].shortBy, 500);
  assert.equal(fundingLine(sim.items, fundsOn, '2026-12-31').length, 3); // only Dec occurrences
});

test('a bill is not covered if the money only arrives after its due date', () => {
  const early = mk({ name: 'Early', rank: 1, estimatedAmount: 800, nextDue: '2026-12-02' }); // before Dec 6 income
  const later = mk({ name: 'Later', rank: 2, estimatedAmount: 800, nextDue: '2026-12-10' }); // after it
  const sim = simulate(base([early, later], 500), emptyLevers(), 3);
  const rows = fundingLine(sim.items, (d) => fundsThrough(sim, 500, d), '2026-12-31');
  assert.deepEqual(rows.map((r) => [r.item.name, r.covered]), [['Early', false], ['Later', true]]);
  assert.equal(rows[0].available, 500);
  assert.equal(rows[1].available, 1500);
});

test('rank decides who gets the money when two bills are due the same day', () => {
  const ex = [mk({ name: 'Low', rank: 2, estimatedAmount: 400, nextDue: '2026-12-10' }), mk({ name: 'High', rank: 1, estimatedAmount: 400, nextDue: '2026-12-10' })];
  const sim = simulate(base(ex, 0), emptyLevers(), 3); // $1,000 arrives Dec 6, so only $1,000 by Dec 10
  const rows = fundingLine(sim.items, (d) => fundsThrough(sim, 600, d), '2026-12-31'); // $1,600 vs $800: both fit
  assert.ok(rows.every((r) => r.covered));
  const tight = fundingLine(sim.items, () => 500, '2026-12-31'); // only $500: the higher rank wins it
  assert.deepEqual(tight.map((r) => [r.item.name, r.covered]), [['High', true], ['Low', false]]);
});

test('fundsThrough adds cash and income that arrives by the date', () => {
  const sim = simulate(base([], 500), emptyLevers(), 4);
  // 11-29 is a district Sunday (0), 12-06 is local (1000), 12-13 is district (0)
  assert.equal(fundsThrough(sim, 500, '2026-12-06'), 1500);
  assert.equal(fundsThrough(sim, 500, '2026-12-13'), 1500);
  assert.equal(fundsThrough(sim, 500, '2026-12-20'), 2500);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('metrics split income into giving and district help, and a month is a twelfth of the year', () => {
  const lev = { ...emptyLevers(), districtHelp: [{ amount: 500, type: 'monthly', start: '2026-12-01', end: null }] };
  const e = mk({ frequency: 'monthly', estimatedAmount: 100, nextDue: '2026-12-02' });
  const r = simulate(base([e], 0), lev, 52);
  const m = r.metrics;
  assert.ok(Math.abs(m.annualDistrictHelp - 500 * 12) < 1e-9, `help ${m.annualDistrictHelp}`);
  assert.ok(m.annualIncome > m.annualDistrictHelp, 'giving is on top of the help');
  assert.ok(Math.abs(m.monthlyGap - (m.annualIncome - m.annualExpenses) / 12) < 1e-9);
});

test('weekly rows report income, bills paid and the balance left after both', () => {
  const e = mk({ estimatedAmount: 300, nextDue: '2026-12-02' }); // one bill, paid on Dec 2
  const r = simulate(base([e], 500), emptyLevers(), 3);
  const w = Object.fromEntries(r.weeks.map((x) => [x.date, x]));
  assert.equal(w['2026-11-29'].income, 0);                 // district Sunday
  assert.equal(w['2026-12-06'].paid, 300);                  // bill paid during the week ending Dec 6
  assert.equal(w['2026-12-06'].income, 1000);
  assert.equal(w['2026-12-06'].balance, 500 + 1000 - 300);  // after income and bills
});

test('monthlySummary groups income and bills by month and ignores the day a bill is paid', () => {
  // $600 due on the 28th; only $500 on hand, so it is paid a few days late (in the next month)
  const e = mk({ frequency: 'monthly', estimatedAmount: 600, nextDue: '2026-12-28' });
  const sim = simulate(base([e], 500), emptyLevers(), 26);
  const ms = monthlySummary(sim);
  assert.ok(ms.length >= 4);
  assert.equal(ms[0].month, '2026-11');
  assert.equal(ms[0].partialFrom, '2026-11-29', 'first month starts mid-month');
  assert.equal(ms[0].bills, 0);
  const dec = ms[1], jan = ms[2];
  assert.equal(dec.bills, 600, 'bill counts in the month it is due');
  assert.equal(jan.bills, 600);
  assert.ok(ms.every((m) => !m.partialFrom || m === ms[0]));
  assert.equal(dec.short, dec.bills > dec.income);
  // each month's income equals what the simulation took in that month
  const total = ms.reduce((t, m) => t + m.income, 0);
  assert.ok(total <= sim.metrics.annualIncome + 1e-9);
});

test('monthly balance is start + income - bills due, so it goes negative when bills outrun income', () => {
  const e = mk({ frequency: 'monthly', estimatedAmount: 4000, nextDue: '2026-12-01' }); // $4,000/mo vs ~$3,000/mo income
  const sim = simulate(base([e], 500), emptyLevers(), 26);
  const ms = monthlySummary(sim);
  let run = 500;
  for (const m of ms) { run += m.income - m.bills; assert.ok(Math.abs(m.balance - run) < 1e-6); }
  assert.ok(ms.at(-1).balance < 0, `last balance ${ms.at(-1).balance}`);
  assert.ok(ms.at(-1).balance < ms[1].balance, 'keeps falling, never recovers');
});

test('monthlySummary drops a trailing partial month', () => {
  const sim = simulate(base([], 0), emptyLevers(), 10); // Nov 29 + 70 days = Feb 7
  const ms = monthlySummary(sim);
  assert.deepEqual(ms.map((m) => m.month), ['2026-11', '2026-12', '2027-01']);
});

test('optional expense with a blank due date still appears, is never late, and recurs', () => {
  const opt = mk({ required: false, frequency: 'monthly', estimatedAmount: 100, nextDue: null, name: 'Copier' });
  const r = simulate(base([opt], 1000), emptyLevers(), 14);
  const items = r.items.filter((i) => i.name === 'Copier');
  assert.ok(items.length >= 3, `occurrences ${items.length}`);
  assert.ok(items.every((i) => i.flexible && i.paidOn && i.daysLate === 0 && i.fee === 0));
  assert.equal(r.metrics.lateCount, 0);
});

test('optional bills are paid as funds allow: never at the cost of a required bill being late', () => {
  const required = mk({ rank: 2, name: 'Rent', estimatedAmount: 400, nextDue: '2026-12-03' });
  const optional = mk({ rank: 1, name: 'Copier', required: false, estimatedAmount: 300, nextDue: null });
  const r = simulate(base([required, optional], 500), emptyLevers(), 3);
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  // $500 would cover the $300 copier now, but then rent ($400, due Dec 3, before any income) would be late
  assert.equal(by.Rent.paidOn, '2026-12-03');
  assert.equal(by.Rent.daysLate, 0);
  assert.equal(by.Copier.paidOn, '2026-12-06'); // after Sunday's income
});

test('optional bills are paid right away when required bills are safe', () => {
  const required = mk({ rank: 2, name: 'Rent', estimatedAmount: 400, nextDue: '2026-12-10' });
  const optional = mk({ rank: 1, name: 'Copier', required: false, estimatedAmount: 300, nextDue: null });
  const r = simulate(base([required, optional], 500), emptyLevers(), 3);
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.equal(by.Copier.paidOn, '2026-11-29'); // Dec 6 income arrives before rent is due
  assert.equal(by.Rent.daysLate, 0);
});

test('a bill paid a few days late with no fee is not a late warning; 7+ days or a fee is', () => {
  const few = simulate(base([mk({ estimatedAmount: 300, nextDue: '2026-12-02' })], 0), emptyLevers(), 3); // paid Dec 6, 4 days late
  assert.equal(few.items[0].daysLate, 4);
  assert.equal(few.metrics.firstLate, null);
  assert.equal(few.metrics.minorLate, 1);
  const week = simulate(base([mk({ estimatedAmount: 300, nextDue: '2026-11-29' })], 0), emptyLevers(), 3); // paid Dec 6, 7 days late
  assert.equal(week.metrics.firstLate, '2026-11-29');
  const fee = simulate(base([mk({ estimatedAmount: 300, nextDue: '2026-12-02', lateType: 'flat', lateAmount: 25, lateGrace: 0 })], 0), emptyLevers(), 3);
  assert.equal(fee.metrics.firstLate, '2026-12-02');
});

test('each paid bill records the locale balance right after it is paid', () => {
  const ex = [mk({ name: 'A', rank: 1, estimatedAmount: 300, nextDue: '2026-12-02' }), mk({ name: 'B', rank: 2, estimatedAmount: 100, nextDue: '2026-12-02' }), mk({ name: 'C', rank: 3, estimatedAmount: 900, nextDue: '2026-12-02' })];
  const sim = simulate(base(ex, 500), emptyLevers(), 2);
  const by = Object.fromEntries(sim.items.map((i) => [i.name, i]));
  assert.equal(by.A.balanceAfter, 200); // 500 - 300
  assert.equal(by.B.balanceAfter, 100); // 200 - 100, same day, next in rank order
  assert.equal(by.C.paidOn, '2026-12-06'); // $900 only fits after Sunday's $1,000
  assert.equal(by.C.balanceAfter, 200); // 100 + 1000 - 900
});

test('a dragged bill (levers.moves) is payable only from its new date and nothing else shifts', () => {
  const a = mk({ name: 'A', rank: 1, estimatedAmount: 100, nextDue: '2026-12-02' });
  const b = mk({ name: 'B', rank: 2, estimatedAmount: 100, nextDue: '2026-12-03' });
  const plain = simulate(base([a, b], 1000), emptyLevers(), 2);
  const moved = simulate(base([a, b], 1000), { ...emptyLevers(), moves: { 'A|2026-12-02': '2026-12-10' } }, 2);
  const p = Object.fromEntries(plain.items.filter((i) => i.due < '2026-12-20').map((i) => [i.name, i]));
  const m = Object.fromEntries(moved.items.filter((i) => i.due < '2026-12-20').map((i) => [i.name, i]));
  assert.equal(p.A.paidOn, '2026-12-02');
  assert.equal(m.A.paidOn, '2026-12-10');
  assert.equal(m.B.paidOn, p.B.paidOn); // untouched row keeps its date
  assert.equal(m.B.balanceAfter, p.B.balanceAfter + 100); // A had not been paid yet when B was paid
});
