import { CONFIG } from './config.js';
import { initAuth, getToken, signOut, signedIn, signedInBefore } from './auth.js';
import { fetchSheetValues, buildDataset } from './data.js';
import {
  computeBaseline, simulate, monthlySummary, emptyLevers, fundingLine, fundsThrough, f10Status,
  addMonths, addDays, diffDays, LATE_NOTICE_DAYS,
} from './model.js';
import { monthlyChart, monthName, money, shortDate, longDate, esc } from './charts.js';

const $ = (id) => document.getElementById(id);

const todayStr = () => new Date().toLocaleDateString('en-CA'); // local date, YYYY-MM-DD

const state = {
  ds: null, baseline: null, levers: emptyLevers(), today: todayStr(), asOf: null,
  scenario: '', compare: '', loadedAt: null, timer: null, expired: false,
  horizon: 2, // months of bills shown in the Expenses table
  manualOrder: null, // row keys in the order left by drag and drop (null = due-date order)
  source: null, // optional loader that replaces Google (used by tests)
};

// ---------- loading ---------------------------------------------------------------

function setBanner(msg, err = false) {
  const b = $('banner');
  b.hidden = !msg;
  b.innerHTML = msg ? `<div class="${err ? 'err' : ''}">${msg}</div>` : '';
}

async function loadData() {
  state.today = todayStr();
  if (state.source) return state.source();
  const fetchOnce = async (interactive) => buildDataset(await fetchSheetValues(CONFIG.SHEET_ID, await getToken({ interactive })));
  try {
    return await fetchOnce(false);
  } catch (e) {
    if (e.code === 401) return fetchOnce(true);
    throw e;
  }
}

function applyData(ds) {
  state.ds = ds;
  state.baseline = computeBaseline(ds.participation, ds.settings.baselineWeeks);
  state.asOf = ds.settings.asOf || state.today;
  state.loadedAt = new Date();
  const notes = [];
  const undated = ds.expenses.filter((e) => e.required && !e.nextDue).map((e) => e.name);
  if (undated.length) notes.push(`Left out of the projection because they have no <strong>Next due date</strong>: ${undated.map(esc).join(', ')}. (Optional expenses can leave it blank.)`);
  if (!state.baseline.weeksUsed) notes.push('No local giving history found in the Participation tab, so income is projected as $0.');
  if (diffDays(state.today, state.asOf) > 14) notes.push(`Locale balance is as of <strong>${esc(longDate(state.asOf))}</strong>. Update it in Settings for an accurate projection.`);
  setBanner(notes.join('<br>'));
  $('app').hidden = false;
  buildStaticControls();
  syncControls();
  render();
}

async function refresh(manual = false) {
  try {
    if (manual) $('status').textContent = 'Refreshing…';
    applyData(await loadData());
    updateStatus();
  } catch (e) {
    setBanner(esc(e.message || String(e)), true);
    $('status').textContent = 'Could not load data.';
  }
}

function updateStatus() {
  $('status').textContent = `Live from Google Sheets · updated ${state.loadedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

// ---------- levers <-> controls ---------------------------------------------------------

function leversFromScenario(s) {
  return {
    ...emptyLevers(),
    participationPct: s.participationPct, avgPerGiver: s.avgPerGiver,
    expenseCutPct: s.expenseCutPct || 0, districtHelp: s.districtHelp || [],
  };
}

function buildStaticControls() {
  const sc = state.ds.scenarios;
  const opts = (blank) => `<option value="">${blank}</option>` + sc.map((s) => `<option value="${esc(s.name)}">${esc(s.name)}</option>`).join('');
  $('scenario').innerHTML = opts('None (use sheet values)');
  $('compare').innerHTML = opts('Pick a scenario…');
  $('scenario').value = state.scenario;
  $('compare').value = state.compare;
}

function syncControls() {
  const L = state.levers, b = state.baseline;
  $('in-part').value = L.participationPct ?? b.participationPct;
  $('in-cut').value = L.expenseCutPct;
  outputs();
}

function outputs() {
  const b = state.baseline, L = state.levers;
  const p = L.participationPct ?? b.participationPct;
  const dp = p - b.participationPct;
  $('o-part').textContent = `${p.toFixed(1)}%${Math.abs(dp) < 0.05 ? '' : ` (${dp > 0 ? '+' : ''}${dp.toFixed(1)} pts)`}`;
  $('o-cut').textContent = `${L.expenseCutPct}%`;
  const avg = L.avgPerGiver ?? b.avgPerGiver;
  $('avg-note').textContent = `Average gift per giver: ${money(avg, 2)} a week${L.avgPerGiver === null ? ', from your Participation history' : ', from the selected scenario'}.`;
}

function readControls() {
  const L = state.levers, b = state.baseline;
  const p = Number($('in-part').value);
  L.participationPct = Math.abs(p - b.participationPct) < 0.01 ? null : p;
  L.expenseCutPct = Number($('in-cut').value);
  outputs();
}

function wire() {
  for (const id of ['in-part', 'in-cut']) $(id).addEventListener('input', () => { readControls(); render(); });
  $('scenario').addEventListener('change', (e) => {
    state.scenario = e.target.value;
    const s = state.ds.scenarios.find((x) => x.name === state.scenario);
    const keep = state.levers;
    state.levers = { ...(s ? leversFromScenario(s) : emptyLevers()), rankOverride: keep.rankOverride, disabled: keep.disabled };
    syncControls(); render();
  });
  $('compare').addEventListener('change', (e) => { state.compare = e.target.value; render(); });
  $('horizon').addEventListener('change', (e) => { state.horizon = Number(e.target.value); render(); });
  $('btn-reset').addEventListener('click', () => { state.levers = emptyLevers(); state.manualOrder = null; state.scenario = ''; $('scenario').value = ''; syncControls(); render(); });
  $('btn-order-reset').addEventListener('click', () => { state.levers.rankOverride = {}; state.manualOrder = null; render(); });
  $('btn-copy').addEventListener('click', () => {
    const rows = priorityOrder().map((n, i) => `${n}\t${i + 1}`).join('\n');
    navigator.clipboard?.writeText(rows).then(() => { $('btn-copy').textContent = 'Copied'; setTimeout(() => ($('btn-copy').textContent = 'Copy ranks'), 1500); });
  });
  $('btn-refresh').addEventListener('click', () => refresh(true));
  $('btn-signin').addEventListener('click', startSignIn);
  $('btn-signout').addEventListener('click', () => {
    signOut(); clearInterval(state.timer); $('app').hidden = true;
    $('btn-signout').hidden = $('btn-refresh').hidden = true; $('btn-signin').hidden = false;
    $('status').textContent = 'Signed out.'; setBanner('');
  });
}

// ---------- rendering -------------------------------------------------------------------

const simInput = () => ({
  expenses: state.ds.expenses, baseline: state.baseline, localeBalance: state.ds.settings.localeBalance,
  asOf: state.asOf, today: state.today, exceptions: state.ds.exceptions, districtHelp: state.ds.districtHelp,
});

const levelChanged = (L) => L.participationPct !== null || L.avgPerGiver !== null || L.expenseCutPct || L.districtHelp.length ||
  L.disabled.length || Object.keys(L.delays).length || Object.keys(L.rankOverride).length || L.extraExpenses.length;

function render() {
  const input = simInput();
  const sim = simulate(input, state.levers);
  const base = simulate(input, emptyLevers());
  renderKpis(sim);
  renderMain(sim, base);
  renderExpenses(sim);
  renderCfo();
  renderCompare(input);
  $('foot').textContent = `Projection runs 52 weeks from ${longDate(state.asOf)} using the last ${state.baseline.weeksUsed} local weeks of giving. Late fees are estimated from each expense's settings.`;
}

function renderKpis(sim) {
  const m = sim.metrics, b = state.baseline;
  const income = m.annualIncome / 12, help = m.annualDistrictHelp / 12, giving = income - help, bills = m.annualExpenses / 12;
  const gap = m.monthlyGap, short = gap < 0;
  const p = state.levers.participationPct ?? b.participationPct;
  const lateItem = sim.items.find((i) => i.due === m.firstLate && !i.flexible && (!i.paidOn || i.daysLate >= LATE_NOTICE_DAYS || i.fee > 0));
  const minor = m.minorLate ? ` · ${m.minorLate} more paid a few days late` : '';
  const late = m.firstLate
    ? `<div class="kpi bad"><div class="label">First late bill (due date)</div><div class="value">▲ ${esc(shortDate(m.firstLate))}</div><div class="note">${esc(lateItem?.name || '')} · ${m.lateCount} ${m.lateCount === 1 ? 'bill' : 'bills'} ${LATE_NOTICE_DAYS}+ days late, with a fee, or unpaid in 12 months${minor}</div></div>`
    : `<div class="kpi ok"><div class="label">First late bill</div><div class="value">✓ None</div><div class="note">${m.minorLate ? `${m.minorLate} paid a few days late (under ${LATE_NOTICE_DAYS} days, no fee)` : 'Every bill is paid on time for 12 months'}</div></div>`;
  $('kpis').innerHTML = `
    <div class="kpi"><div class="label">Income per month</div>
      <div class="value">${money(income)}</div>
      <div class="note">${help > 0.5 ? `${money(giving)} giving + ${money(help)} district help` : 'Local giving'}</div></div>
    <div class="kpi"><div class="label">Bills per month</div>
      <div class="value">${money(bills)}</div>
      <div class="note">${new Set(sim.items.map((i) => i.name)).size} expenses, averaged over 12 months</div></div>
    <div class="kpi ${short ? 'bad' : 'ok'}"><div class="label">${short ? 'Monthly shortfall' : 'Monthly surplus'}</div>
      <div class="value">${short ? '▼' : '▲'} ${money(Math.abs(gap))}</div>
      <div class="note">Income minus bills</div></div>
    <div class="kpi"><div class="label">Break-even participation</div>
      <div class="value">${m.breakEvenPct == null ? '–' : m.breakEvenPct.toFixed(0) + '%'}</div>
      <div class="note">Now ${p.toFixed(0)}% at ${money(state.levers.avgPerGiver ?? b.avgPerGiver, 2)} per giver</div></div>
    ${late}
    <div class="kpi ${m.totalFees > 0 ? 'bad' : ''}"><div class="label">Projected late fees</div>
      <div class="value">${money(m.totalFees)}</div>
      <div class="note">${m.unpaidCount ? `${m.unpaidCount} bills (${money(m.unpaidAmount)}) unpaid by year end` : 'All bills paid within 12 months'}</div></div>`;
}

function renderMain(sim, base) {
  const changed = levelChanged(state.levers);
  const months = monthlySummary(sim);
  const balanceOf = (r) => new Map(monthlySummary(r).map((m) => [m.month, m.balance]));
  const balance = [{ label: changed ? 'Locale balance, end of month (your plan)' : 'Locale balance, end of month', cls: 'line-balance', byMonth: balanceOf(sim) }];
  if (changed) balance.push({ label: 'Locale balance (sheet values)', cls: 'line-base', byMonth: balanceOf(base) });

  const marks = sim.metrics.firstLate ? [{ month: sim.metrics.firstLate.slice(0, 7), label: 'First late bill' }] : [];
  monthlyChart($('chart-main'), { months, balance, marks, asOf: state.asOf });

  const shortMonths = months.filter((m) => m.short);
  $('chart-note').textContent = shortMonths.length
    ? `Bills are more than income in ${shortMonths.length} of the next ${months.length} months (${shortMonths.slice(0, 4).map((m) => monthName(m.month)).join(', ')}${shortMonths.length > 4 ? ', …' : ''}), marked ▼ on a red band. `
      + `Bills are grouped by the month they are due. Income is giving that stays local plus district help; offerings that go to district are not counted. The line starts from ${money(state.ds.settings.localeBalance)} on ${longDate(state.asOf)}.`
    : `Income is more than bills in every one of the next ${months.length} months. Bills are grouped by the month they are due. Income is giving that stays local plus district help; offerings that go to district are not counted. The line starts from ${money(state.ds.settings.localeBalance)} on ${longDate(state.asOf)}.`;

  $('table-main').innerHTML = `<div class="scroll"><table class="data"><tr><th>Month</th><th class="num">Income</th><th class="num">Bills due</th><th class="num">Income minus bills</th><th class="num">Locale balance (end)${changed ? ', your plan' : ''}</th>${changed ? '<th class="num">Locale balance, sheet values</th>' : ''}</tr>` +
    months.map((m) =>
      `<tr><td>${esc(monthName(m.month, true))}${m.partialFrom ? ` <span class="muted">from ${esc(shortDate(m.partialFrom))}</span>` : ''}</td><td class="num">${money(m.income)}</td><td class="num">${money(m.bills)}</td><td class="num ${m.short ? 'late' : 'ontime'}">${m.short ? '▼ ' : ''}${money(m.net)}</td><td class="num">${money(m.balance)}</td>${changed ? `<td class="num">${balance[1].byMonth.has(m.month) ? money(balance[1].byMonth.get(m.month)) : ''}</td>` : ''}</tr>`).join('') +
    '</table></div>';
}

function f10Badge(e) {
  const s = f10Status(e, state.today);
  const icon = { approved: '✓', pending: '◷', 'needs-submit': '○', 'at-risk': '▲' }[s.key];
  let extra = '';
  if (s.key === 'pending') extra = ` · approves ${shortDate(s.projectedApproval)}`;
  if ((s.key === 'needs-submit' || s.key === 'at-risk') && s.submitBy) extra = ` · submit by ${shortDate(s.submitBy)}`; // no due date, no submit-by
  let html = `<span class="badge ${s.key}">${icon} ${s.label}${extra}</span>`;
  if (s.owedTo) html += ` <span class="badge owed">↩ owed to ${esc(s.owedTo)}</span>`;
  return html;
}

function payText(it) {
  if (!it) return '<span class="muted">–</span>';
  if (!it.paidOn) return '<span class="late">▲ Not funded in 12 months</span>';
  if (it.daysLate > 0) return `<span class="late">▲ ${esc(shortDate(it.paidOn))} · ${it.daysLate}d late${it.fee ? ` · +${money(it.fee)} fee` : ''}</span>`;
  return `<span class="ontime">✓ ${esc(shortDate(it.paidOn))}</span>`;
}

function prioritySorted() {
  const L = state.levers;
  const rank = (e) => L.rankOverride[e.name] ?? e.rank ?? 1e9;
  return state.ds.expenses.slice().sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
const priorityOrder = () => prioritySorted().map((e) => e.name);

function renderCfo() {
  const list = (state.ds.cfoExpenses || []).slice().sort((a, b) => (a.nextDue || '9999') < (b.nextDue || '9999') ? -1 : 1);
  $('cfo-table').innerHTML = '<tr><th>Expense</th><th class="num">Amount</th><th>Due</th><th>F-10</th></tr>' + (list.length ? '' : '<tr><td colspan="4" class="muted">No expenses are marked Paid from = CFO.</td></tr>') +
    list.map((e) => `<tr><td>${esc(e.name)}${isRecurringLabel(e)}</td><td class="num">${money(e.estimatedAmount, 2)}</td><td>${e.nextDue ? esc(shortDate(e.nextDue)) : '–'}</td><td>${f10Badge(e)}</td></tr>`).join('');
}

function renderExpenses(sim) {
  const L = state.levers;
  const through = addMonths(state.today, state.horizon);
  const balance = state.ds.settings.localeBalance;
  const position = new Map(prioritySorted().map((e, i) => [e.name, i + 1]));
  const rankOf = (e) => L.rankOverride[e.name] ?? e.rank ?? 1e9;

  // One row per bill occurrence due in the window, plus a struck-through row for each switched-off
  // expense so it can be switched back on.
  const entries = fundingLine(sim.items, (d) => fundsThrough(sim, balance, d), through).map((r) => ({ kind: 'occ', key: `${r.item.name}|${r.item.due}`, name: r.item.name, rank: r.item.rank, due: r.item.due, r }));
  for (const e of state.ds.expenses.filter((x) => L.disabled.includes(x.name))) {
    entries.push({ kind: 'off', key: `${e.name}|off`, name: e.name, rank: rankOf(e), due: e.nextDue || '9999', e });
  }
  const cmpPriority = (a, b) => a.rank - b.rank || a.name.localeCompare(b.name) || (a.due < b.due ? -1 : a.due > b.due ? 1 : 0);
  const dueKey = (x) => (x.kind === 'occ' ? x.r.item : x.e).required === false ? '9998' : x.due; // optional bills have no real due date
  entries.sort((a, b) => (dueKey(a) < dueKey(b) ? -1 : dueKey(a) > dueKey(b) ? 1 : cmpPriority(a, b)));
  if (state.manualOrder) {
    // Keep the order left by drag and drop. A row it has never seen (new month, other window) goes
    // right after the row that precedes it in due-date order, so nothing else is reshuffled.
    const have = new Set(entries.map((x) => x.key));
    const order = state.manualOrder.filter((k) => have.has(k));
    const placed = new Set(order);
    let prev = null;
    for (const x of entries) {
      if (placed.has(x.key)) { prev = x.key; continue; }
      order.splice(prev === null ? 0 : order.indexOf(prev) + 1, 0, x.key);
      placed.add(x.key); prev = x.key;
    }
    const at = new Map(order.map((k, i) => [k, i]));
    entries.sort((a, b) => at.get(a.key) - at.get(b.key));
  }

  if (state.manualOrder) {
    // Replay in the order shown: the top row is paid first, each next row is paid once its due date has
    // come and the money is there after the rows above it. This recalculates balance after paid,
    // projected payment and funds for every row from the drop point down (late fees are not replayed).
    let spent = 0, last = sim.firstDay;
    for (const en of entries) {
      if (en.kind !== 'occ') continue;
      const it = en.r.item;
      const due = it.flexible ? addMonths(it.due, 1) : it.due;
      const dueFunds = fundsThrough(sim, balance, due);
      let day = due > last ? due : last, paid = null;
      for (let guard = 0; guard < 800 && day <= sim.lastDay; guard++, day = addDays(day, 1)) {
        if (fundsThrough(sim, balance, day) - spent >= it.amount - 0.005) { paid = day; break; }
      }
      const covered = dueFunds - spent >= it.amount - 0.005;
      const item = { ...it, paidOn: paid, daysLate: paid && !it.flexible ? Math.max(0, diffDays(paid, it.due)) : 0, fee: 0, balanceAfter: paid ? fundsThrough(sim, balance, paid) - spent - it.amount : null };
      en.r = { item, covered, available: dueFunds, claimed: spent, shortBy: covered ? 0 : spent + it.amount - dueFunds };
      if (paid) { spent += it.amount; last = paid; }
    }
  }

  const occ = entries.filter((x) => x.kind === 'occ');
  const uncovered = occ.filter((x) => !x.r.covered);

  $('priority-hint').textContent =
    `Rows are in due-date order (optional bills have no due date, so they come last), for bills due through ${longDate(through)}. A row you drag stays where you drop it and the rows are then paid top to bottom in the order shown (Balance after paid, Projected payment and Funds are recalculated from that order; late fees are not); Undo puts everything back. ` +
    `"Funds" checks each bill on its own due date: is there enough money by then (locale balance plus giving and district help received through that date), after the bills that outrank it and are due by then? Hover a row's Funds cell for the numbers. ` +
    `Rank decides who gets the money first when it is tight; a cheaper bill can still fit after one that did not. Drag a row onto the top half of another to move it just above that row and rank its expense just above that one, or the bottom half for just below (ranks in the sheet are not changed; use Copy ranks to paste the new order back). ` +
    `Funds also flags a covered bill that is paid after its due date because income arrives one Sunday at a time. Optional bills are checked at the end of their month and paid as funds allow, after required bills due in the next 30 days.`;

  const seen = new Set();
  let rows = '';
  for (const en of entries) {
    const first = !seen.has(en.name);
    seen.add(en.name);
    const off = en.kind === 'off';
    const e = off ? en.e : en.r.item.exp;
    const it = off ? null : en.r.item;
    const overdue = en.due < state.today && en.due !== '9999';
    // Covered = the money is there on the due date. Timing = the day-by-day projection can still pay it late.
    const tip = off ? '' : `${money(en.r.available)} available by ${shortDate(en.r.item.flexible ? addMonths(en.due, 1) : en.due)}; ${money(en.r.claimed)} already needed by higher-ranked bills due by then; this bill is ${money(en.r.item.amount)}.`;
    const coverage = off ? ''
      : !en.r.covered ? `<span class="late" title="${esc(tip)}">▲ Not covered (short ${money(en.r.shortBy)})</span>`
      : !it.paidOn ? `<span class="late" title="${esc(tip)}">◷ Covered, not paid in 12 mo.</span>`
      : it.daysLate > 0 ? `<span class="late" title="${esc(tip)} Paid ${esc(shortDate(it.paidOn))}.">◷ Covered, paid ${it.daysLate}d late</span>`
      : `<span class="ontime" title="${esc(tip)}">✓ Covered</span>`;
    const balanceCell = off ? '' : it.paidOn ? `<span title="After paying on ${esc(shortDate(it.paidOn))}">${money(it.balanceAfter)}</span>` : '<span class="muted">–</span>';
    rows += `<tr class="drag ${off ? 'off' : ''} ${first ? '' : 'repeat'} ${!off && !en.r.covered ? 'below' : ''}" draggable="true" data-name="${esc(en.name)}" data-key="${esc(en.key)}">
      <td class="handle" aria-hidden="true">⠿</td>
      <td class="num">${position.get(en.name)}</td>
      <td>${first ? `<input type="checkbox" data-toggle="${esc(en.name)}" ${off ? '' : 'checked'} aria-label="Include ${esc(en.name)}">` : ''}</td>
      <td>${esc(en.name)}${e.required ? '' : ' <span class="muted">(optional)</span>'}${isRecurringLabel(e)}</td>
      <td class="num">${it ? money(it.amount) : money(e.estimatedAmount)}</td>
      <td class="num">${balanceCell}</td>
      <td>${e.required === false ? '<span class="muted">As funds allow</span>' : `${en.due !== '9999' ? esc(shortDate(en.due)) : ''}${overdue ? ' <span class="late">overdue</span>' : ''}`}</td>
      <td>${off ? '' : payText(it)}</td>
      <td>${coverage}</td>
      <td>${f10Badge(e)}</td><td class="fill"></td></tr>`;
  }
  if (!rows) rows = '<tr><td colspan="11" class="muted">No bills due in this window.</td></tr>';
  else if (occ.length && !uncovered.length) {
    rows += `<tr class="line-row ok"><td colspan="11"><span>▲ All ${occ.length} bills due through ${esc(shortDate(through))} are covered by the money available on their due dates.</span></td></tr>`;
  } else if (occ.length) {
    const names = [...new Set(uncovered.map((x) => x.name))];
    rows += `<tr class="line-row"><td colspan="11"><span>▼ ${uncovered.length} of ${occ.length} bills are not covered on their due dates (tinted red): ${names.slice(0, 4).map(esc).join(', ')}${names.length > 4 ? ', …' : ''}. Higher-ranked bills got the money first; a cheaper one further down can still be covered.</span></td></tr>`;
  }
  $('priority').innerHTML = `<tr><th></th><th class="num">Rank</th><th>On</th><th>Expense</th><th class="num">Amount</th><th class="num">Balance after paid</th><th>Due</th><th>Projected payment</th><th>Funds</th><th>F-10 Status</th><th class="fill"></th></tr>` + rows;
  $('btn-copy').hidden = !Object.keys(L.rankOverride).length;
  $('btn-order-reset').hidden = !Object.keys(L.rankOverride).length && !state.manualOrder;
}

const isRecurringLabel = (e) => (e.frequency && e.frequency !== 'one-time' ? ` <span class="muted">· ${esc(e.frequency)}</span>` : '');

function renderCompare(input) {
  const cols = [{ name: 'Sheet values', levers: emptyLevers() }, { name: 'Your levers', levers: state.levers }];
  const s = state.ds.scenarios.find((x) => x.name === state.compare);
  if (s) cols.push({ name: s.name, levers: leversFromScenario(s) });
  const res = cols.map((c) => ({ ...c, r: simulate(input, c.levers) }));
  const b = state.baseline;
  const row = (label, f) => `<tr><th>${label}</th>${res.map((c) => `<td class="num">${f(c)}</td>`).join('')}</tr>`;
  $('compare-table').innerHTML = `<tr><th></th>${res.map((c) => `<th class="num">${esc(c.name)}</th>`).join('')}</tr>` +
    row('Participation', (c) => (c.levers.participationPct ?? b.participationPct).toFixed(1) + '%') +
    row('Average per giver', (c) => money(c.levers.avgPerGiver ?? b.avgPerGiver, 2)) +
    row('Local income per year', (c) => money(c.r.metrics.annualIncome)) +
    row('Bills per year', (c) => money(c.r.metrics.annualExpenses)) +
    row('Monthly surplus (shortfall)', (c) => `<span class="${c.r.metrics.monthlyGap < 0 ? 'late' : 'ontime'}">${c.r.metrics.monthlyGap < 0 ? '▼' : '▲'} ${money(c.r.metrics.monthlyGap)}</span>`) +
    row('Break-even participation', (c) => (c.r.metrics.breakEvenPct == null ? '–' : c.r.metrics.breakEvenPct.toFixed(0) + '%')) +
    row('First late bill', (c) => (c.r.metrics.firstLate ? shortDate(c.r.metrics.firstLate) : 'None')) +
    row('Late fees', (c) => money(c.r.metrics.totalFees)) +
    row('Unpaid at year end', (c) => `${c.r.metrics.unpaidCount} (${money(c.r.metrics.unpaidAmount)})`);
}

// ---------- drag to reorder ----------------------------------------------------------------

function wirePriority() {
  const t = $('priority');
  let drag = null; // {key, name}
  const clear = () => t.querySelectorAll('.over-top, .over-bottom').forEach((x) => x.classList.remove('over-top', 'over-bottom'));
  const lowerHalf = (e, tr) => { const r = tr.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
  t.addEventListener('dragstart', (e) => {
    const tr = e.target.closest('tr[data-name]');
    if (!tr) return;
    drag = { key: tr.dataset.key, name: tr.dataset.name };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', drag.name);
  });
  t.addEventListener('dragover', (e) => {
    const tr = e.target.closest('tr[data-name]');
    if (!tr || !drag) return;
    e.preventDefault();
    clear();
    tr.classList.add(lowerHalf(e, tr) ? 'over-bottom' : 'over-top');
  });
  t.addEventListener('dragleave', (e) => { if (!t.contains(e.relatedTarget)) clear(); });
  t.addEventListener('dragend', () => { drag = null; clear(); });
  t.addEventListener('drop', (e) => {
    const tr = e.target.closest('tr[data-name]');
    if (!tr || !drag || tr.dataset.key === drag.key) { drag = null; clear(); return; }
    e.preventDefault();
    const after = lowerHalf(e, tr);
    // 1) the dragged row moves to where it was dropped; every other row keeps its place
    const keys = [...t.querySelectorAll('tr[data-key]')].map((r) => r.dataset.key).filter((k) => k !== drag.key);
    keys.splice(keys.indexOf(tr.dataset.key) + (after ? 1 : 0), 0, drag.key);
    state.manualOrder = keys;
    // 2) its expense takes the priority spot next to the expense it was dropped on
    if (tr.dataset.name !== drag.name) {
      const order = priorityOrder().filter((n) => n !== drag.name);
      order.splice(order.indexOf(tr.dataset.name) + (after ? 1 : 0), 0, drag.name);
      state.levers.rankOverride = Object.fromEntries(order.map((n, i) => [n, i + 1]));
    }
    drag = null;
    clear();
    render();
  });
  t.addEventListener('change', (e) => {
    const n = e.target.dataset.toggle;
    if (n === undefined) return;
    const d = state.levers.disabled;
    if (e.target.checked) d.splice(d.indexOf(n), 1); else d.push(n);
    render();
  });
}

// ---------- sign-in, refresh, session expiry ---------------------------------------------------

/**
 * Google access tokens last about an hour. Each tick tries to renew silently; if Google needs
 * the person to act (popup blocked, signed out of Google), keep the data on screen and ask for a click.
 */
async function tick() {
  if (state.expired) return;
  if (!signedIn()) {
    try { await getToken({ interactive: false }); } catch { return sessionExpired(); }
  }
  refresh();
}

function sessionExpired() {
  state.expired = true;
  const at = state.loadedAt ? state.loadedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'earlier';
  $('status').textContent = `Session expired · showing data from ${at}`;
  setBanner('Your Google sign-in expired (they last about an hour). Click <strong>Sign in with Google</strong> to keep the data current.');
  $('btn-signin').hidden = false;
}

/** Show the signed-in controls, load the data and start the periodic refresh. */
async function enterApp() {
  state.expired = false;
  $('btn-signin').hidden = true; $('btn-signout').hidden = $('btn-refresh').hidden = false;
  await refresh();
  clearInterval(state.timer);
  state.timer = setInterval(tick, CONFIG.REFRESH_SECONDS * 1000);
}

async function startSignIn() {
  try {
    await getToken({ interactive: true });
    await enterApp();
  } catch (e) {
    setBanner(esc(e.message || 'Sign-in failed'), true);
  }
}

/**
 * Start the app. Production calls this with no arguments (Google sign-in + your sheet).
 * Tests pass { source } to supply data directly and skip Google entirely.
 */
export async function start({ source = null } = {}) {
  state.source = source;
  wire();
  wirePriority();
  if (source) {
    $('btn-refresh').hidden = false;
    await refresh();
    return;
  }
  if (!CONFIG.GOOGLE_CLIENT_ID || !CONFIG.SHEET_ID) {
    $('status').textContent = 'Not set up yet.';
    setBanner('Add your Google client ID and sheet ID to <code>js/config.js</code>. See README.md for the setup steps.', true);
    return;
  }
  try {
    await initAuth(CONFIG.GOOGLE_CLIENT_ID);
  } catch (e) {
    setBanner(esc(e.message), true);
    return;
  }
  // A refresh should not ask for a login: reuse the saved token, or try one quiet renewal.
  if (signedIn()) return enterApp();
  if (signedInBefore()) {
    $('status').textContent = 'Signing in…';
    try { await getToken({ interactive: false }); return enterApp(); } catch { /* needs a click */ }
  }
  $('status').textContent = 'Sign in with a Google account that has access to the sheet.';
  $('btn-signin').hidden = false;
}
