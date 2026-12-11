// Pure projection logic. No DOM, no network: runs in the browser and in Node tests.
// Dates are 'YYYY-MM-DD' strings (UTC math only, so time zones never shift a day).

export const DAY = 86400000;
export const F10_LEAD_DAYS = 14;

export const parseDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
export const fmt = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => fmt(new Date(parseDate(s).getTime() + n * DAY));
export const diffDays = (a, b) => Math.round((parseDate(a) - parseDate(b)) / DAY);
export const dayOfWeek = (s) => parseDate(s).getUTCDay(); // 0 = Sunday

export function addMonths(s, n, anchorDay) {
  const d = parseDate(s);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const day = anchorDay ?? d.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return fmt(new Date(Date.UTC(y, m, Math.min(day, last))));
}

export function nextSundayOnOrAfter(s) {
  const dow = dayOfWeek(s);
  return dow === 0 ? s : addDays(s, 7 - dow);
}

// ---- Local vs district giving -------------------------------------------

/** Default rule: the 2nd and 5th Sundays of the month go to district. */
export function defaultLocalPct(dateStr) {
  const d = parseDate(dateStr);
  if (d.getUTCDay() !== 0) return 100;
  const nth = Math.floor((d.getUTCDate() - 1) / 7) + 1;
  return nth === 2 || nth === 5 ? 0 : 100;
}

/** exceptions: [{date, localPct}] override the default for known split weeks. */
export function localPctFor(dateStr, exceptions = []) {
  const ex = exceptions.find((e) => e.date === dateStr);
  return ex ? ex.localPct : defaultLocalPct(dateStr);
}

// ---- Baseline from participation history ---------------------------------

/**
 * Baseline = last N weeks that had any local share, each weighted by its Local %,
 * so a 50/50 week counts as half a week. members = most recent count.
 * Returns {members, participationPct (0-100), avgPerGiver, weeklyGross, weeksUsed}.
 */
export function computeBaseline(rows, windowWeeks = 13) {
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? -1 : 1));
  const withLocal = sorted
    .map((r) => ({ ...r, localPct: r.localPct ?? defaultLocalPct(r.date) }))
    .filter((r) => r.localPct > 0);
  const used = withLocal.slice(-windowWeeks);
  let wSum = 0, wGivers = 0, wMembers = 0, wTotal = 0;
  for (const r of used) {
    const w = r.localPct / 100;
    wSum += w;
    wGivers += w * r.givers;
    wMembers += w * r.members;
    wTotal += w * r.total;
  }
  const members = sorted.length ? sorted[sorted.length - 1].members : 0;
  if (!wSum || !wGivers || !wMembers) {
    return { members, participationPct: 0, avgPerGiver: 0, weeklyGross: 0, weeksUsed: 0 };
  }
  const participationPct = (wGivers / wMembers) * 100;
  const avgPerGiver = wTotal / wGivers;
  return {
    members,
    participationPct,
    avgPerGiver,
    weeklyGross: members * (participationPct / 100) * avgPerGiver,
    weeksUsed: used.length,
  };
}

// ---- Expenses -------------------------------------------------------------

const FREQ = {
  weekly: { days: 7, perYear: 52 },
  biweekly: { days: 14, perYear: 26 },
  monthly: { months: 1, perYear: 12 },
  quarterly: { months: 3, perYear: 4 },
  semiannual: { months: 6, perYear: 2 },
  annual: { months: 12, perYear: 1 },
  'one-time': { once: true, perYear: 0 },
};
export const FREQUENCIES = Object.keys(FREQ);

export function normFreq(f) {
  const k = String(f || 'one-time').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (k === 'once' || k === 'onetime') return 'one-time';
  if (k === 'yearly') return 'annual';
  if (k === 'semi-annual') return 'semiannual';
  if (k === 'bi-weekly') return 'biweekly';
  return FREQ[k] ? k : 'one-time';
}

export const isRecurring = (e) => normFreq(e.frequency) !== 'one-time';

/** Due dates from nextDue (overdue ones included) through `through`. */
export function occurrences(exp, through) {
  const f = FREQ[normFreq(exp.frequency)];
  const out = [];
  if (!exp.nextDue) return out;
  if (f.once) {
    if (exp.nextDue <= through) out.push(exp.nextDue);
    return out;
  }
  const anchorDay = parseDate(exp.nextDue).getUTCDate();
  for (let k = 0; k < 400; k++) {
    const d = f.days ? addDays(exp.nextDue, f.days * k) : addMonths(exp.nextDue, f.months * k, anchorDay);
    if (d > through) break;
    out.push(d);
  }
  return out;
}

/** Monthly-equivalent cost of a recurring expense (one-time = 0). */
export const monthlyEquivalent = (e) => (e.estimatedAmount * FREQ[normFreq(e.frequency)].perYear) / 12;

// ---- F-10 status ----------------------------------------------------------

/**
 * approved: an approved date is on file (standing approval, reused each period)
 * pending: submitted, projected approval = submitted + 14 days
 * at-risk: nothing submitted and the submit-by date (due - 14) has passed
 * needs-submit: nothing submitted, submit-by still ahead
 */
export function f10Status(exp, today) {
  const owed = !!(exp.f10PaidBy && !exp.f10Reimbursed);
  if (exp.f10Approved) return { key: 'approved', label: 'Approved', owedTo: owed ? exp.f10PaidBy : null };
  if (exp.f10Submitted) {
    return {
      key: 'pending',
      label: 'Pending',
      projectedApproval: addDays(exp.f10Submitted, F10_LEAD_DAYS),
      owedTo: owed ? exp.f10PaidBy : null,
    };
  }
  const submitBy = exp.nextDue ? addDays(exp.nextDue, -F10_LEAD_DAYS) : null;
  const key = submitBy && today > submitBy ? 'at-risk' : 'needs-submit';
  return { key, label: key === 'at-risk' ? 'At risk' : 'Needs F-10', submitBy, owedTo: owed ? exp.f10PaidBy : null };
}

/** Earliest date an expense may be paid, as far as its F-10 is concerned. null = no gate. */
function f10Gate(exp, today) {
  if (exp.f10Approved) return null;
  if (exp.f10Submitted) return addDays(exp.f10Submitted, F10_LEAD_DAYS);
  return addDays(today, F10_LEAD_DAYS); // optimistic: submit today
}

// ---- Late fees ------------------------------------------------------------

export function lateFee(exp, amount, daysLate) {
  const grace = exp.lateGrace || 0;
  if (!exp.lateAmount || daysLate <= grace) return 0;
  const base = String(exp.lateType || 'flat').toLowerCase().startsWith('p') ? (amount * exp.lateAmount) / 100 : exp.lateAmount;
  const times = exp.lateRepeats ? 1 + Math.floor((daysLate - grace) / 30) : 1;
  return base * times;
}

// ---- Levers ---------------------------------------------------------------

export const emptyLevers = () => ({
  participationPct: null, // null = use baseline
  avgPerGiver: null,
  expenseCutPct: 0,
  disabled: [],           // expense names switched off
  districtHelp: [],       // [{amount, type: 'one-time'|'monthly', start, end}]
  delays: {},             // {expenseName: days to hold payment}
  rankOverride: {},       // {expenseName: rank}
  moves: {},              // {`name|due`: date} a dragged bill becomes payable from this date
  extraExpenses: [],      // hypothetical new expenses
});

export function weeklyGross(baseline, levers) {
  const pct = levers.participationPct ?? baseline.participationPct;
  const avg = levers.avgPerGiver ?? baseline.avgPerGiver;
  return baseline.members * (pct / 100) * avg;
}

function helpEvents(list, startDay, endDay) {
  const ev = new Map();
  const add = (d, amt) => {
    if (d >= startDay && d <= endDay) ev.set(d, (ev.get(d) || 0) + amt);
  };
  for (const h of list) {
    if (!h.amount || !h.start) continue;
    if (String(h.type).toLowerCase().startsWith('m')) {
      const anchor = parseDate(h.start).getUTCDate();
      const stop = h.end && h.end < endDay ? h.end : endDay;
      for (let k = 0; k < 120; k++) {
        const d = addMonths(h.start, k, anchor);
        if (d > stop) break;
        add(d, h.amount);
      }
    } else add(h.start, h.amount);
  }
  return ev;
}

/** A bill paid this many days after its due date (or with a fee, or never) counts as late in the chart and tiles. */
export const LATE_NOTICE_DAYS = 7;
/** An optional bill is paid only if every required bill due within this many days can still be paid on time. */
const LOOKAHEAD_DAYS = 30;

// ---- Simulation -----------------------------------------------------------

/**
 * Day-by-day cash simulation. Income lands on Sundays (spendable = gross x Local %).
 * Each day, unpaid bills that are due (and F-10 cleared) are tried in rank order and
 * paid whenever cash covers them in full; one that doesn't fit is skipped and the next
 * is tried (skip-ahead). Late fees are added at payment time.
 *
 * input: {expenses, baseline, localeBalance, asOf, today, exceptions, districtHelp}
 */
export function simulate(input, levers = emptyLevers(), horizonWeeks = 52) {
  const { baseline, localeBalance, asOf, exceptions = [] } = input;
  const today = input.today || asOf;
  const endDay = addDays(asOf, horizonWeeks * 7);
  const gross = weeklyGross(baseline, levers);
  const cut = 1 - (levers.expenseCutPct || 0) / 100;
  const disabled = new Set(levers.disabled || []);

  // Build bill items
  const items = [];
  const all = [...input.expenses, ...(levers.extraExpenses || [])];
  for (const e of all) {
    if (disabled.has(e.name)) continue;
    if (!isRecurring(e) && e.f10Reimbursed) continue; // reimbursed one-time: done
    const gate = f10Gate(e, today);
    const delay = levers.delays?.[e.name] || 0;
    const amount = e.estimatedAmount * (isRecurring(e) ? cut : 1);
    const rank = levers.rankOverride?.[e.name] ?? (e.rank ?? 1e9);
    // Optional expenses have flexible timing: their due date is ignored (it can be blank), they are "due"
    // from the start of the projection and then every period, and they are never late.
    const flexible = e.required === false;
    for (const due of occurrences(flexible ? { ...e, nextDue: asOf } : e, endDay)) {
      let notBefore = addDays(due, delay);
      const moved = levers.moves?.[`${e.name}|${due}`];
      if (moved) notBefore = moved; // dragged to a new spot in the Expenses grid
      if (gate && gate > notBefore) notBefore = gate;
      if (notBefore < asOf) notBefore = asOf;
      if (flexible && notBefore < today) notBefore = today; // an optional bill that is still unpaid cannot have been paid in the past
      items.push({
        name: e.name, required: e.required, flexible, rank, due, amount,
        notBefore, exp: e, paidOn: null, fee: 0, daysLate: 0, owedTo: e.f10PaidBy && !e.f10Reimbursed ? e.f10PaidBy : null,
        gated: !!gate && gate > due,
      });
    }
  }
  const order = (a, b) =>
    a.rank - b.rank || (b.exp.lateAmount || 0) - (a.exp.lateAmount || 0) || (a.due < b.due ? -1 : a.due > b.due ? 1 : 0) || a.name.localeCompare(b.name);
  items.sort(order);

  const help = helpEvents([...(input.districtHelp || []), ...(levers.districtHelp || [])], asOf, endDay);

  let cash = localeBalance;
  let minCash = cash;
  let incomeTotal = 0;
  let helpTotal = 0;
  let weekIncome = 0, weekPaid = 0;
  const unpaid = items.slice();
  const weeks = [];
  const cumIncome = new Map(); // day -> all income received through that day
  const monthMap = new Map(); // calendar month -> {month, first, last, income, balance}

  const incomeOn = (d) => (dayOfWeek(d) === 0 ? gross * (localPctFor(d, exceptions) / 100) : 0) + (help.get(d) || 0);
  // Would paying an optional bill of `spend` today still leave enough, counting money that arrives
  // before each date, to pay every required bill due in the next LOOKAHEAD_DAYS on its due date?
  const keepsRequiredOnTime = (spend, day) => {
    const soon = addDays(day, LOOKAHEAD_DAYS);
    const need = unpaid.filter((o) => !o.flexible && o.due <= soon).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    let bal = cash - spend, cursor = day;
    for (const o of need) {
      const when = o.due > day ? o.due : day;
      while (cursor < when) { cursor = addDays(cursor, 1); bal += incomeOn(cursor); }
      bal -= o.amount;
      if (bal < 0) return false;
    }
    return true;
  };

  for (let day = asOf; day <= endDay; day = addDays(day, 1)) {
    let income = 0;
    if (dayOfWeek(day) === 0) income += gross * (localPctFor(day, exceptions) / 100);
    const helpToday = help.get(day) || 0;
    income += helpToday;
    helpTotal += helpToday;
    cash += income;
    incomeTotal += income;
    cumIncome.set(day, incomeTotal);
    const mk = day.slice(0, 7);
    const mo = monthMap.get(mk) || { month: mk, first: day, last: day, income: 0, balance: cash };
    mo.income += income;
    monthMap.set(mk, mo);
    weekIncome += income;

    for (let i = 0; i < unpaid.length; ) {
      const it = unpaid[i];
      if (it.notBefore > day) { i++; continue; }
      const daysLate = it.flexible ? 0 : diffDays(day, it.due);
      const fee = lateFee(it.exp, it.amount, daysLate);
      if (cash >= it.amount + fee && (!it.flexible || keepsRequiredOnTime(it.amount + fee, day))) {
        cash -= it.amount + fee;
        it.balanceAfter = cash; // locale balance right after this bill is paid
        weekPaid += it.amount + fee;
        it.paidOn = day; it.fee = fee; it.daysLate = Math.max(0, daysLate);
        unpaid.splice(i, 1);
      } else i++;
    }
    if (cash < minCash) minCash = cash;
    mo.last = day; mo.balance = cash;
    if (dayOfWeek(day) === 0 || day === endDay) {
      weeks.push({ date: day, balance: cash, income: weekIncome, paid: weekPaid });
      weekIncome = 0; weekPaid = 0;
    }
  }
  // Unpaid at horizon: record how late they already are.
  for (const it of unpaid) it.daysLate = Math.max(0, diffDays(endDay, it.due));

  const billsInHorizon = items.filter((i) => i.due <= endDay);
  const annualExpenses = billsInHorizon.reduce((s, i) => s + i.amount, 0);
  const isLate = (i) => !i.flexible && (i.paidOn ? i.paidOn > i.due : i.due < endDay);
  const lateItems = items.filter((i) => isLate(i) && (!i.paidOn || i.daysLate >= LATE_NOTICE_DAYS || i.fee > 0));
  const minorLate = items.filter((i) => isLate(i) && i.paidOn && i.daysLate < LATE_NOTICE_DAYS && !(i.fee > 0)).length;
  const firstLate = lateItems.map((i) => i.due).sort()[0] || null;
  const totalFees = items.reduce((s, i) => s + i.fee, 0);
  const unpaidItems = items.filter((i) => !i.paidOn);
  const gap = incomeTotal - annualExpenses;
  const breakEvenPct = incomeTotal > 0 ? ((levers.participationPct ?? baseline.participationPct) * annualExpenses) / incomeTotal : null;

  return {
    items, weeks, months: [...monthMap.values()], cumIncome, firstDay: asOf, lastDay: endDay, startBalance: localeBalance, minCash, endCash: cash,
    metrics: {
      annualIncome: incomeTotal, annualDistrictHelp: helpTotal, annualExpenses, gap,
      monthlyGap: gap / ((horizonWeeks * 12) / 52), // 52 weeks = 12 months, so a month is a twelfth
      breakEvenPct, firstLate, totalFees,
      unpaidCount: unpaidItems.length,
      unpaidAmount: unpaidItems.reduce((s, i) => s + i.amount, 0),
      weeklyGross: gross,
      lateCount: lateItems.length,
      minorLate, // paid a few days late, no fee: not worth a warning
    },
  };
}

// ---- Monthly view ---------------------------------------------------------------

/**
 * One row per whole calendar month of the simulation (a trailing partial month is dropped; a partial
 * first month is kept and flagged). Bills are grouped by the month they are DUE, so it does not
 * matter on which day they are paid; late fees count in the month of the bill they belong to.
 * balance = what the locale balance would be at the end of the month if every bill due so far were
 * paid: starting balance + all income so far - all bills due so far. It goes negative when bills
 * outrun income. (The day-by-day simulation never lets cash go below zero; it leaves bills it cannot
 * afford unpaid, which would make the balance look like it is recovering.)
 * returns [{month 'YYYY-MM', income, bills, net, short, balance, partialFrom}]
 */
export function monthlySummary(sim) {
  const rows = [];
  let running = sim.startBalance ?? 0;
  for (const m of sim.months) {
    const [y, mo] = m.month.split('-').map(Number);
    const monthEnd = fmt(new Date(Date.UTC(y, mo, 0)));
    if (m.last < monthEnd) continue; // horizon ends mid-month
    const bills = sim.items.filter((i) => i.due.slice(0, 7) === m.month).reduce((t, i) => t + i.amount + i.fee, 0);
    running += m.income - bills;
    rows.push({
      month: m.month, income: m.income, bills, net: m.income - bills, short: bills > m.income + 0.005,
      balance: running, partialFrom: m.first === `${m.month}-01` ? null : m.first,
    });
  }
  return rows;
}

// ---- Are the funds there by the due date? ----------------------------------------------

/** Locale balance plus all income (local giving and district help) received through `through`. */
export function fundsThrough(sim, localeBalance, through) {
  if (through < sim.firstDay) return localeBalance;
  return localeBalance + (sim.cumIncome.get(through > sim.lastDay ? sim.lastDay : through) ?? 0);
}

/**
 * For every bill occurrence due on or before `through`: is the money there by its due date?
 *
 * Bills are taken in priority order (rank, then name, then date). A bill is "covered" if the money
 * available through its due date (`fundsOn(date)`) still pays for it after the bills that outrank it
 * and are due on or before that same date have taken their share. Bills due later do not count
 * against it (that money has not been needed yet), and a bill that is not covered takes nothing, so a
 * cheaper bill can still fit (skip-ahead). Optional bills have no due date, so they are checked at
 * the end of their month instead.
 * items: simulate().items; returns [{item, covered, available, claimed, shortBy}]
 */
export function fundingLine(items, fundsOn, through) {
  const when = (i) => (i.flexible ? addMonths(i.due, 1) : i.due);
  const ordered = items
    .filter((i) => i.due <= through)
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name) || (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  const coveredSoFar = [];
  return ordered.map((item) => {
    const w = when(item);
    const claimed = coveredSoFar.reduce((sum, c) => (when(c) <= w ? sum + c.amount : sum), 0);
    const available = fundsOn(w);
    const covered = claimed + item.amount <= available + 0.005;
    if (covered) coveredSoFar.push(item);
    return { item, covered, available, claimed, shortBy: covered ? 0 : claimed + item.amount - available };
  });
}
