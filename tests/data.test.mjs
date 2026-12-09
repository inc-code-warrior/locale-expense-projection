import test from 'node:test';
import assert from 'node:assert/strict';
import { toDate, toNum, parseExpenses, parseSettings, normHeader, buildDataset } from '../js/data.js';
import { churchDataset } from '../scripts/church-data.mjs';
import { computeBaseline, simulate, emptyLevers } from '../js/model.js';

test('cell coercion handles Google serials, m/d/yyyy, ISO and $ strings', () => {
  assert.equal(toDate(46362), '2026-12-06'); // serial days since 1899-12-30
  assert.equal(toDate('12/6/2026'), '2026-12-06');
  assert.equal(toDate('2026-12-06'), '2026-12-06');
  assert.equal(toDate(''), null);
  assert.equal(toNum('$1,250.50'), 1250.5);
  assert.equal(toNum('', 7), 7);
  assert.equal(normHeader('F-10 approved date'), 'f10_approved_date');
});

test('expenses parse by header name, in any column order', () => {
  const rows = parseExpenses([
    ['Name', 'Priority rank', 'Estimated amount', 'Frequency', 'Next due date', 'F-10 paid by', 'Late fee repeats monthly'],
    ['Rent', 1, '$2,000', 'Monthly', '12/1/2026', 'Pat', 'yes'],
    ['', '', '', '', '', '', ''],
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(
    [rows[0].name, rows[0].rank, rows[0].estimatedAmount, rows[0].frequency, rows[0].nextDue, rows[0].f10PaidBy, rows[0].lateRepeats],
    ['Rent', 1, 2000, 'monthly', '2026-12-01', 'Pat', true],
  );
});

test('Paid from CFO keeps an expense out of the projection list but still parses its F-10 columns', () => {
  const head = ['Priority rank', 'Name', 'Estimated amount', 'Frequency', 'Next due date', 'Paid from', 'F-10 submitted'];
  const ds = buildDataset({
    Expenses: [head, [1, 'Rent', 1000, 'monthly', 46388, 'locale', ''], [2, 'Retreat', 900, 'one-time', 46400, 'CFO', 46380], [3, 'Copier', 100, 'monthly', 46390, '', '']],
    Participation: [], Settings: [], Exceptions: [], DistrictHelp: [], Scenarios: [],
  });
  assert.deepEqual(ds.expenses.map((e) => e.name), ['Rent', 'Copier']); // blank means locale
  assert.equal(ds.cfoExpenses.length, 1);
  assert.equal(ds.cfoExpenses[0].name, 'Retreat');
  assert.equal(ds.cfoExpenses[0].f10Submitted, '2026-12-24');
  assert.equal('category' in ds.expenses[0], false);
});

test('F-10 paid by also works: CFO is tracked only, Locale or blank is the locale fund, a person is owed back', () => {
  const head = ['Priority rank', 'Name', 'Estimated amount', 'Frequency', 'Next due date', 'F-10 paid by'];
  const ds = buildDataset({
    Expenses: [head, [1, 'Rent', 1000, 'monthly', 46388, 'Locale'], [2, 'Retreat', 900, 'one-time', 46400, 'CFO'], [3, 'Sound', 300, 'one-time', 46388, 'Maynard'], [4, 'Copier', 100, 'monthly', 46390, '']],
    Participation: [], Settings: [], Exceptions: [], DistrictHelp: [], Scenarios: [],
  });
  assert.deepEqual(ds.expenses.map((e) => e.name), ['Rent', 'Sound', 'Copier']);
  assert.deepEqual(ds.cfoExpenses.map((e) => e.name), ['Retreat']);
  assert.deepEqual(ds.expenses.map((e) => e.f10PaidBy), ['', 'Maynard', '']);
});

test('settings parse locale balance, as-of date and baseline window (new and old names)', () => {
  const next = parseSettings([['Setting', 'Value'], ['Locale balance', '$6,500'], ['Balance as-of date', '2026-11-30'], ['Baseline window weeks', 13]]);
  assert.deepEqual(next, { localeBalance: 6500, asOf: '2026-11-30', baselineWeeks: 13 });
  // Sheets created before the rename used "Cash on hand" / "Cash as-of date"
  const old = parseSettings([['Setting', 'Value'], ['Cash on hand', 4200], ['Cash as-of date', 46362]]);
  assert.deepEqual(old, { localeBalance: 4200, asOf: '2026-12-06', baselineWeeks: 13 });
});

test('church data matches the church: 10 monthly bills, $1,000 a local week, district rent help', () => {
  const today = '2026-12-08';
  const ds = churchDataset(today);
  assert.equal(ds.expenses.length, 10);
  assert.deepEqual(ds.expenses.map((e) => e.name), [
    'Rent - resident worker', 'Rent - resident minister', 'Chapel insurance', 'Pastoral insurance', 'PG&E',
    'Water - indoor', 'Water - outdoor', 'Garbage', 'Internet', 'Copier',
  ]);
  assert.ok(ds.expenses.every((e) => e.frequency === 'monthly' && e.f10Approved));
  const monthly = ds.expenses.reduce((s, e) => s + e.estimatedAmount, 0);
  assert.ok(Math.abs(monthly - 3669.02) < 1e-6, `monthly total ${monthly}`);

  const baseline = computeBaseline(ds.participation, ds.settings.baselineWeeks);
  assert.equal(baseline.weeksUsed, 13);
  assert.ok(Math.abs(baseline.weeklyGross - 1000) < 1e-6, `weekly gross ${baseline.weeklyGross}`);

  assert.deepEqual(ds.districtHelp.map((h) => [h.amount, h.type]), [[550, 'monthly'], [500, 'monthly']]);
  assert.ok(ds.districtHelp.every((h) => h.start > today && !h.end));

  const input = { expenses: ds.expenses, baseline, localeBalance: ds.settings.localeBalance, asOf: today, today, exceptions: ds.exceptions };
  const withHelp = simulate({ ...input, districtHelp: ds.districtHelp }, emptyLevers());
  const noHelp = simulate({ ...input, districtHelp: [] }, emptyLevers());
  assert.ok(Math.abs(withHelp.metrics.annualExpenses - monthly * 12) < 1, 'twelve months of bills');
  assert.ok(withHelp.metrics.gap > 0, 'district rent help puts the sample church slightly ahead');
  assert.ok(noHelp.metrics.gap < 0, 'without district help it is short');
});
