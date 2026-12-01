import { CONFIG } from './config.js';
import { initAuth, getToken, signOut, signedIn } from './auth.js';
import { fetchSheetValues, buildDataset, sampleDataset } from './data.js';
import {
  computeBaseline, simulate, emptyLevers, waterfall, f10Status, weeklyGross, localPctFor, defaultLocalPct,
  addDays, diffDays, nextSundayOnOrAfter, FREQUENCIES, isRecurring,
} from './model.js';
import { cashChart, incomeChart, money, shortDate, longDate, esc } from './charts.js';

const $ = (id) => document.getElementById(id);
const demoMode = !CONFIG.GOOGLE_CLIENT_ID || !CONFIG.SHEET_ID || new URLSearchParams(location.search).has('demo');

const todayStr = () => new Date().toLocaleDateString('en-CA'); // local date, YYYY-MM-DD

const state = {
  ds: null, baseline: null, levers: emptyLevers(), today: todayStr(), asOf: null,
  scenario: '', compare: '', loadedAt: null, timer: null,
};

// ---------- loading ---------------------------------------------------------------

function setBanner(msg, err = false) {
  const b = $('banner');
  b.hidden = !msg;
  b.innerHTML = msg ? `<div class="${err ? 'err' : ''}">${msg}</div>` : '';
}

async function loadData() {
  state.today = todayStr();
  if (demoMode) return sampleDataset(state.today);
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
  if (demoMode) notes.push('Showing <strong>sample data</strong>. To use your own sheet, follow the setup steps in README.md.');
  if (!state.baseline.weeksUsed) notes.push('No local giving history found in the Participation tab, so income is projected as $0.');
  if (diffDays(state.today, state.asOf) > 14) notes.push(`Cash on hand is as of <strong>${esc(longDate(state.asOf))}</strong>. Update it in Settings for an accurate projection.`);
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
  $('status').textContent = demoMode
    ? 'Sample data'
    : `Live from Google Sheets · updated ${state.loadedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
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
  $('x-freq').innerHTML = FREQUENCIES.map((f) => `<option>${f}</option>`).join('');
  $('in-avg').max = Math.max(10, Math.ceil((state.baseline.avgPerGiver * 3) / 10) * 10);
}

function syncControls() {
  const L = state.levers, b = state.baseline;
  $('in-part').value = L.participationPct ?? b.participationPct;
  $('in-avg').value = L.avgPerGiver ?? b.avgPerGiver;
  $('in-cut').value = L.expenseCutPct;
  const h = L.districtHelp[0];
  $('in-help-amt').value = h ? h.amount : '';
  $('in-help-type').value = h ? h.type : 'one-time';
  $('in-help-start').value = h?.start || '';
  $('in-help-end').value = h?.end || '';
  renderDelays();
  renderExtras();
  outputs();
}

function outputs() {
  const b = state.baseline, L = state.levers;
  const p = L.participationPct ?? b.participationPct, a = L.avgPerGiver ?? b.avgPerGiver;
  const dp = p - b.participationPct, da = a - b.avgPerGiver;
  const d = (x, f) => (Math.abs(x) < 0.05 ? '' : ` (${x > 0 ? '+' : ''}${f(x)})`);
  $('o-part').textContent = `${p.toFixed(1)}%${d(dp, (x) => x.toFixed(1) + ' pts')}`;
  $('o-avg').textContent = `${money(a, 2)}${d(da, (x) => money(x, 2))}`;
  $('o-cut').textContent = `${L.expenseCutPct}%`;
}

function readControls() {
  const L = state.levers, b = state.baseline;
  const p = Number($('in-part').value), a = Number($('in-avg').value);
  L.participationPct = Math.abs(p - b.participationPct) < 0.01 ? null : p;
  L.avgPerGiver = Math.abs(a - b.avgPerGiver) < 0.01 ? null : a;
  L.expenseCutPct = Number($('in-cut').value);
  const amt = Number($('in-help-amt').value);
  if (amt > 0) {
    if (!$('in-help-start').value) $('in-help-start').value = addDays(state.today, 14);
    L.districtHelp = [{
      amount: amt, type: $('in-help-type').value,
      start: $('in-help-start').value, end: $('in-help-end').value || null,
    }];
  } else L.districtHelp = [];
  $('help-end-wrap').style.opacity = $('in-help-type').value === 'monthly' ? 1 : 0.4;
  outputs();
}

function renderDelays() {
  const names = allExpenses().map((e) => e.name);
  $('delays').innerHTML = Object.entries(state.levers.delays).map(([name, days]) => `
    <div class="delay-row">
      <select aria-label="Expense to delay">${names.map((n) => `<option ${n === name ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <input type="number" min="0" max="120" value="${days}" aria-label="Days to delay"> <span class="muted">days</span>
      <button class="btn small" data-del="1" aria-label="Remove delay">×</button>
    </div>`).join('');
}

function readDelays() {
  const out = {};
  $('delays').querySelectorAll('.delay-row').forEach((r) => {
    const name = r.querySelector('select').value;
    out[name] = Number(r.querySelector('input').value) || 0;
  });
  state.levers.delays = out;
}

function renderExtras() {
  $('extras').innerHTML = state.levers.extraExpenses.map((e, i) =>
    `<li>${esc(e.name)} ${money(e.estimatedAmount)} <button data-i="${i}" aria-label="Remove ${esc(e.name)}">×</button></li>`).join('');
}

const allExpenses = () => [...state.ds.expenses, ...state.levers.extraExpenses];

function wire() {
  for (const id of ['in-part', 'in-avg', 'in-cut', 'in-help-amt', 'in-help-type', 'in-help-start', 'in-help-end'])
    $(id).addEventListener('input', () => { readControls(); render(); });
  $('scenario').addEventListener('change', (e) => {
    state.scenario = e.target.value;
    const s = state.ds.scenarios.find((x) => x.name === state.scenario);
    const keep = state.levers;
    state.levers = s
      ? { ...leversFromScenario(s), delays: keep.delays, rankOverride: keep.rankOverride, extraExpenses: keep.extraExpenses, disabled: keep.disabled }
      : { ...emptyLevers(), delays: keep.delays, rankOverride: keep.rankOverride, extraExpenses: keep.extraExpenses, disabled: keep.disabled };
    syncControls(); render();
  });
  $('compare').addEventListener('change', (e) => { state.compare = e.target.value; render(); });
  $('btn-reset').addEventListener('click', () => { state.levers = emptyLevers(); state.scenario = ''; $('scenario').value = ''; syncControls(); render(); });
  $('btn-add-delay').addEventListener('click', () => {
    const first = allExpenses().find((e) => !(e.name in state.levers.delays));
    if (!first) return;
    state.levers.delays[first.name] = 7; renderDelays(); render();
  });
  $('delays').addEventListener('input', () => { readDelays(); render(); });
  $('delays').addEventListener('click', (e) => {
    const row = e.target.closest('.delay-row');
    if (e.target.dataset.del && row) { row.remove(); readDelays(); render(); }
  });
  $('btn-add-extra').addEventListener('click', () => {
    const name = $('x-name').value.trim(), amt = Number($('x-amt').value);
    if (!name || !(amt > 0)) return;
    const due = $('x-due').value || addDays(state.today, 30);
    state.levers.extraExpenses.push({
      rank: $('x-rank').value === '' ? 1e9 : Number($('x-rank').value), name: `${name} (what-if)`, estimatedAmount: amt,
      frequency: $('x-freq').value, nextDue: due, category: 'What-if', required: false,
      f10Approved: $('x-approved').checked ? state.today : null, f10Submitted: null, f10PaidBy: '', f10Reimbursed: null,
      lateType: 'flat', lateAmount: 0, lateGrace: 0, lateRepeats: false,
    });
    for (const id of ['x-name', 'x-amt', 'x-rank']) $(id).value = '';
    renderExtras(); render();
  });
  $('extras').addEventListener('click', (e) => {
    if (e.target.dataset.i !== undefined) { state.levers.extraExpenses.splice(Number(e.target.dataset.i), 1); renderExtras(); renderDelays(); render(); }
  });
  $('btn-order-reset').addEventListener('click', () => { state.levers.rankOverride = {}; render(); });
  $('btn-copy').addEventListener('click', () => {
    const rows = displayOrder().map((n, i) => `${n}\t${i + 1}`).join('\n');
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
  expenses: state.ds.expenses, baseline: state.baseline, cashOnHand: state.ds.settings.cashOnHand,
  asOf: state.asOf, today: state.today, exceptions: state.ds.exceptions, districtHelp: state.ds.districtHelp,
});

const levelChanged = (L) => L.participationPct !== null || L.avgPerGiver !== null || L.expenseCutPct || L.districtHelp.length ||
  L.disabled.length || Object.keys(L.delays).length || Object.keys(L.rankOverride).length || L.extraExpenses.length;

let last = null;

function render() {
  const input = simInput();
  const sim = simulate(input, state.levers);
  const base = simulate(input, emptyLevers());
  last = { sim, base };
  renderKpis(sim);
  renderCash(sim, base);
  renderIncome();
  renderPriority(sim);
  renderUpcoming(sim);
  renderCompare(input);
  $('foot').textContent = `Projection runs 52 weeks from ${longDate(state.asOf)} using the last ${state.baseline.weeksUsed} local weeks of giving. Late fees are estimated from each expense's settings.`;
}

function renderKpis(sim) {
  const m = sim.metrics, b = state.baseline;
  const inc = m.annualIncome / 12, exp = m.annualExpenses / 12;
  const short = m.monthlyGap < 0;
  const p = state.levers.participationPct ?? b.participationPct;
  const lateItem = sim.items.filter((i) => i.due === m.firstLate && (i.paidOn ? i.paidOn > i.due : true))[0];
  const late = m.firstLate
    ? `<div class="kpi bad"><div class="label">First late bill (due date)</div><div class="value">▲ ${esc(shortDate(m.firstLate))}</div><div class="note">${esc(lateItem?.name || '')} · ${m.lateCount} bills late or unpaid in 12 months</div></div>`
    : `<div class="kpi ok"><div class="label">First late bill</div><div class="value">✓ None</div><div class="note">Every bill is paid on time for 12 months</div></div>`;
  $('kpis').innerHTML = `
    <div class="kpi ${short ? 'bad' : 'ok'}"><div class="label">${short ? 'Monthly shortfall' : 'Monthly surplus'}</div>
      <div class="value">${short ? '▼' : '▲'} ${money(Math.abs(m.monthlyGap))}</div>
      <div class="note">${money(inc)} local income vs ${money(exp)} bills</div></div>
    <div class="kpi"><div class="label">Break-even participation</div>
      <div class="value">${m.breakEvenPct == null ? '–' : m.breakEvenPct.toFixed(0) + '%'}</div>
      <div class="note">Now ${p.toFixed(0)}% at ${money(state.levers.avgPerGiver ?? b.avgPerGiver, 2)} per giver</div></div>
    ${late}
    <div class="kpi ${m.totalFees > 0 ? 'bad' : ''}"><div class="label">Projected late fees</div>
      <div class="value">${money(m.totalFees)}</div>
      <div class="note">${m.unpaidCount ? `${m.unpaidCount} bills (${money(m.unpaidAmount)}) unpaid by year end` : 'All bills paid within 12 months'}</div></div>`;
}

function renderCash(sim, base) {
  const changed = levelChanged(state.levers);
  const series = [{ key: 'plan', label: changed ? 'Your plan' : 'Projected cash', cls: 'line-plan', weeks: sim.weeks }];
  if (changed) series.push({ key: 'base', label: 'Baseline (sheet values)', cls: 'line-base', weeks: base.weeks });
  const marks = sim.metrics.firstLate ? [{ date: sim.metrics.firstLate, label: 'First late bill' }] : [];
  cashChart($('chart-cash'), { series, marks, asOf: state.asOf });
  $('cash-note').textContent = `Starting from ${money(state.ds.settings.cashOnHand)} on ${longDate(state.asOf)}. Money arrives on local Sundays; bills leave on their due dates, in rank order, whenever cash covers them.`;
  $('table-cash').innerHTML = `<div class="scroll"><table class="data"><tr><th>Week of</th><th class="num">Your plan</th>${changed ? '<th class="num">Baseline</th>' : ''}</tr>` +
    sim.weeks.map((w, i) => `<tr><td>${esc(longDate(w.date))}</td><td class="num">${money(w.cash)}</td>${changed ? `<td class="num">${money(base.weeks[i].cash)}</td>` : ''}</tr>`).join('') + '</table></div>';
}

function renderIncome() {
  const hist = [...state.ds.participation].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-13).map((r) => {
    const pct = r.localPct ?? defaultLocalPct(r.date);
    return { date: r.date, value: (r.total * pct) / 100, districtWeek: pct === 0, note: pct === 100 ? '' : pct === 0 ? 'District week: nothing spendable' : `Split week: ${pct}% local` };
  });
  const gross = weeklyGross(state.baseline, state.levers);
  const lastHist = hist.length ? hist[hist.length - 1].date : addDays(state.asOf, -1);
  const proj = [];
  for (let d = nextSundayOnOrAfter(addDays(lastHist, 1)); proj.length < 26; d = addDays(d, 7)) {
    const pct = localPctFor(d, state.ds.exceptions);
    proj.push({ date: d, value: (gross * pct) / 100, districtWeek: pct === 0, note: pct === 100 ? '' : pct === 0 ? 'District week: nothing spendable' : `Split week: ${pct}% local` });
  }
  incomeChart($('chart-income'), { hist, proj });
}

function f10Badge(e) {
  const s = f10Status(e, state.today);
  const icon = { approved: '✓', pending: '◷', 'needs-submit': '○', 'at-risk': '▲' }[s.key];
  let extra = '';
  if (s.key === 'pending') extra = ` · approves ${shortDate(s.projectedApproval)}`;
  if (s.key === 'needs-submit' || s.key === 'at-risk') extra = ` · submit by ${shortDate(s.submitBy)}`;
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

function sortedAll() {
  const L = state.levers;
  const rank = (e) => L.rankOverride[e.name] ?? e.rank ?? 1e9;
  return allExpenses().slice().sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
const displayOrder = () => sortedAll().map((e) => e.name);

function renderPriority(sim) {
  const L = state.levers;
  const monthlyIncome = sim.metrics.annualIncome / 12;
  const wf = waterfall(state.ds.expenses, L, monthlyIncome);
  const byName = new Map(wf.map((r) => [r.exp.name, r]));
  const maxM = Math.max(...wf.map((r) => r.cumulative), monthlyIncome, 1);
  const firstItem = (name) => sim.items.filter((i) => i.name === name).sort((a, b) => (a.due < b.due ? -1 : 1))[0];
  let lineDone = false;
  let rows = '';
  sortedAll().forEach((e, idx) => {
    const r = byName.get(e.name);
    const off = L.disabled.includes(e.name);
    if (r && !r.funded && !lineDone) {
      lineDone = true;
      rows += `<tr class="line-row"><td colspan="11"><span>▼ Funding line: average local income covers about ${money(monthlyIncome)} a month. Bills below are not covered.</span></td></tr>`;
    }
    const it = firstItem(e.name);
    rows += `<tr class="drag ${off ? 'off' : ''}" draggable="true" data-name="${esc(e.name)}">
      <td class="handle" aria-hidden="true">⠿</td>
      <td class="num">${idx + 1}</td>
      <td><input type="checkbox" data-toggle="${esc(e.name)}" ${off ? '' : 'checked'} aria-label="Include ${esc(e.name)}"></td>
      <td>${esc(e.name)}${e.required ? '' : ' <span class="muted">(optional)</span>'}</td>
      <td class="num">${money(e.estimatedAmount)}</td>
      <td>${esc(e.frequency)}</td>
      <td class="num">${r ? (isRecurring(e) ? money(r.monthly) + '/mo' : 'one-time') : ''}</td>
      <td>${r ? `<span class="costbar ${r.funded ? '' : 'unfunded'}" style="width:${Math.max(2, (r.monthly / maxM) * 120)}px" title="${r.funded ? 'Covered by average income' : 'Not covered'}"></span>` : ''}</td>
      <td>${e.nextDue ? esc(shortDate(e.nextDue)) : ''}</td>
      <td>${f10Badge(e)}</td>
      <td>${off ? '' : payText(it)}</td></tr>`;
  });
  $('priority').innerHTML = `<tr><th></th><th class="num">#</th><th>On</th><th>Expense</th><th class="num">Amount</th><th>Frequency</th><th class="num">Monthly</th><th>Cost</th><th>Next due</th><th>F-10</th><th>Projected payment</th></tr>` + rows;
  const reordered = Object.keys(L.rankOverride).length > 0;
  $('btn-copy').hidden = $('btn-order-reset').hidden = !reordered;
}

function renderUpcoming(sim) {
  const end = addDays(state.today, 90);
  const items = sim.items.filter((i) => i.due <= end && (i.due >= state.today || !i.paidOn || i.paidOn >= state.today)).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.rank - b.rank));
  $('upcoming').innerHTML = `<tr><th>Due</th><th>Expense</th><th class="num">Amount</th><th>F-10</th><th>Projected payment</th></tr>` +
    (items.length ? items.map((i) => `<tr><td>${esc(shortDate(i.due))}${i.due < state.today ? ' <span class="late">overdue</span>' : ''}</td><td>${esc(i.name)}</td><td class="num">${money(i.amount)}</td><td>${f10Badge(i.exp)}</td><td>${payText(i)}</td></tr>`).join('')
      : '<tr><td colspan="5" class="muted">Nothing due in the next 90 days.</td></tr>');
}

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
  let dragName = null;
  t.addEventListener('dragstart', (e) => { const tr = e.target.closest('tr[data-name]'); if (!tr) return; dragName = tr.dataset.name; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragName); });
  t.addEventListener('dragover', (e) => { const tr = e.target.closest('tr[data-name]'); if (!tr || !dragName) return; e.preventDefault(); t.querySelectorAll('.over').forEach((x) => x.classList.remove('over')); tr.classList.add('over'); });
  t.addEventListener('dragleave', (e) => e.target.closest('tr')?.classList.remove('over'));
  t.addEventListener('drop', (e) => {
    const tr = e.target.closest('tr[data-name]');
    if (!tr || !dragName || tr.dataset.name === dragName) { dragName = null; return; }
    e.preventDefault();
    const order = displayOrder().filter((n) => n !== dragName);
    order.splice(order.indexOf(tr.dataset.name), 0, dragName);
    state.levers.rankOverride = Object.fromEntries(order.map((n, i) => [n, i + 1]));
    dragName = null;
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

// ---------- startup ----------------------------------------------------------------------------

async function startSignIn() {
  try {
    await getToken({ interactive: true });
    $('btn-signin').hidden = true; $('btn-signout').hidden = $('btn-refresh').hidden = false;
    await refresh();
    clearInterval(state.timer);
    state.timer = setInterval(() => signedIn() && refresh(), CONFIG.REFRESH_SECONDS * 1000);
  } catch (e) {
    setBanner(esc(e.message || 'Sign-in failed'), true);
  }
}

async function main() {
  wire();
  wirePriority();
  if (demoMode) {
    $('btn-refresh').hidden = false;
    await refresh();
    return;
  }
  try {
    await initAuth(CONFIG.GOOGLE_CLIENT_ID);
    $('status').textContent = 'Sign in with a Google account that has access to the sheet.';
    $('btn-signin').hidden = false;
  } catch (e) {
    setBanner(esc(e.message), true);
  }
}

main();
