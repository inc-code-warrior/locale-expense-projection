import test from 'node:test';
import assert from 'node:assert/strict';
import { toDate, toNum, parseExpenses, parseSettings, sampleDataset, normHeader } from '../js/data.js';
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

test('settings parse cash, as-of date, window and optional average per giver', () => {
  const s = parseSettings([['Setting', 'Value'], ['Cash on hand', '$6,500'], ['Cash as-of date', '2026-11-30'], ['Baseline window weeks', 13], ['Average per giver', 29]]);
  assert.deepEqual(s, { cashOnHand: 6500, asOf: '2026-11-30', baselineWeeks: 13, averagePerGiver: 29 });
  assert.equal(parseSettings([['Setting', 'Value'], ['Cash on hand', 1]]).averagePerGiver, null);
});

test('sample dataset builds a valid, deficit-showing projection', () => {
  const today = '2026-11-30';
  const ds = sampleDataset(today);
  assert.ok(ds.expenses.length >= 10);
  const baseline = computeBaseline(ds.participation, ds.settings.baselineWeeks);
  assert.ok(baseline.weeksUsed >= 10 && baseline.weeklyGross > 1000);
  const r = simulate({
    expenses: ds.expenses, baseline, cashOnHand: ds.settings.cashOnHand, asOf: today,
    today, exceptions: ds.exceptions, districtHelp: ds.districtHelp,
  }, emptyLevers());
  assert.ok(r.metrics.gap < 0, 'sample church should be running a deficit');
  assert.ok(r.metrics.annualExpenses > 50000);
  assert.ok(r.metrics.breakEvenPct > baseline.participationPct);
});
