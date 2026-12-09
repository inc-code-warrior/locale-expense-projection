// Reads the sheet tabs (Google Sheets API or sample data) into the shapes model.js expects.
import { addDays, fmt, nextSundayOnOrAfter, parseDate, normFreq } from './model.js';

export const TABS = ['Expenses', 'Participation', 'Settings', 'Exceptions', 'DistrictHelp', 'Scenarios'];

// ---- cell coercion ----------------------------------------------------------

export const normHeader = (h) =>
  String(h ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, '').trim().replace(/\s+/g, '_');

const isBlank = (v) => v === undefined || v === null || String(v).trim() === '';

export function toNum(v, dflt = null) {
  if (isBlank(v)) return dflt;
  if (typeof v === 'number') return v;
  const n = Number(String(v).replace(/[$,%\s]/g, ''));
  return Number.isFinite(n) ? n : dflt;
}

/** Accepts ISO strings, m/d/yyyy, or Google serial day numbers. Returns 'YYYY-MM-DD' or null. */
export function toDate(v) {
  if (isBlank(v)) return null;
  if (typeof v === 'number') return fmt(new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000));
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return fmt(new Date(Date.UTC(y, Number(m[1]) - 1, Number(m[2]))));
  }
  return null;
}

export const toBool = (v) => /^(y|yes|true|1|x)$/i.test(String(v ?? '').trim());
const str = (v) => (isBlank(v) ? '' : String(v).trim());

/** [[header...],[row...]] -> [{normalized_header: value}] (rows with no cells are dropped). */
export function rowsToObjects(values) {
  if (!values || values.length < 2) return [];
  const heads = values[0].map(normHeader);
  return values.slice(1)
    .filter((r) => r.some((c) => !isBlank(c)))
    .map((r) => Object.fromEntries(heads.map((h, i) => [h, r[i]])));
}

// ---- tab parsers --------------------------------------------------------------

export function parseExpenses(values) {
  return rowsToObjects(values)
    .filter((r) => !isBlank(r.name))
    .map((r) => ({
      rank: toNum(r.priority_rank),
      name: str(r.name),
      estimatedAmount: toNum(r.estimated_amount, 0),
      frequency: normFreq(r.frequency),
      nextDue: toDate(r.next_due_date),
      category: str(r.category),
      required: /^req/i.test(str(r.required_or_optional)) || /^y/i.test(str(r.required_or_optional)),
      f10Submitted: toDate(r.f10_submitted),
      f10Approved: toDate(r.f10_approved_date),
      f10PaidBy: str(r.f10_paid_by),
      f10Reimbursed: toDate(r.f10_reimbursed_date),
      lateType: str(r.late_fee_type).toLowerCase() || 'flat',
      lateAmount: toNum(r.late_fee_amount, 0),
      lateGrace: toNum(r.late_fee_grace_days, 0),
      lateRepeats: toBool(r.late_fee_repeats_monthly),
      notes: str(r.notes),
    }));
}

export function parseParticipation(values) {
  return rowsToObjects(values)
    .map((r) => ({
      date: toDate(r.sunday_date ?? r.date),
      total: toNum(r.total_given, 0),
      givers: toNum(r.givers, 0),
      members: toNum(r.total_members ?? r.members, 0),
      localPct: toNum(r.local_pct),
    }))
    .filter((r) => r.date);
}

export function parseSettings(values) {
  const kv = {};
  for (const r of rowsToObjects(values)) kv[normHeader(r.setting)] = r.value;
  return {
    cashOnHand: toNum(kv.cash_on_hand, 0),
    // normHeader drops hyphens, so "Cash as-of date" arrives as cash_asof_date; accept both spellings.
    asOf: toDate(kv.cash_asof_date ?? kv.cash_as_of_date) || null,
    baselineWeeks: toNum(kv.baseline_window_weeks, 13),
    averagePerGiver: toNum(kv.average_per_giver), // optional; blank = compute from Participation
  };
}

export const parseExceptions = (values) =>
  rowsToObjects(values).map((r) => ({ date: toDate(r.date), localPct: toNum(r.local_pct, 100) })).filter((r) => r.date);

export const parseDistrictHelp = (values) =>
  rowsToObjects(values)
    .map((r) => ({
      amount: toNum(r.amount, 0),
      type: /^m/i.test(str(r.type)) ? 'monthly' : 'one-time',
      start: toDate(r.start_date ?? r.date),
      end: toDate(r.end_date),
      note: str(r.note),
    }))
    .filter((r) => r.start && r.amount);

export const parseScenarios = (values) =>
  rowsToObjects(values)
    .filter((r) => !isBlank(r.name))
    .map((r) => ({
      name: str(r.name),
      participationPct: toNum(r.participation_pct),
      avgPerGiver: toNum(r.avg_per_giver),
      expenseCutPct: toNum(r.expense_cut_pct, 0),
      districtHelp: toNum(r.district_help_amount)
        ? [{
            amount: toNum(r.district_help_amount, 0),
            type: /^m/i.test(str(r.district_help_type)) ? 'monthly' : 'one-time',
            start: toDate(r.district_help_start),
            end: toDate(r.district_help_end),
          }]
        : [],
      notes: str(r.notes),
    }));

/** values: {TabName: [[...],[...]]} -> the dataset the app runs on. */
export function buildDataset(values) {
  return {
    expenses: parseExpenses(values.Expenses),
    participation: parseParticipation(values.Participation),
    settings: parseSettings(values.Settings),
    exceptions: parseExceptions(values.Exceptions),
    districtHelp: parseDistrictHelp(values.DistrictHelp),
    scenarios: parseScenarios(values.Scenarios),
  };
}

// ---- Google Sheets (read-only) ----------------------------------------------------

export async function fetchSheetValues(sheetId, token) {
  const ranges = TABS.map((t) => `ranges=${encodeURIComponent(t)}`).join('&');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw Object.assign(new Error('Sign-in expired'), { code: 401 });
  if (res.status === 403) throw Object.assign(new Error('This Google account does not have access to the sheet'), { code: 403 });
  if (!res.ok) {
    // A missing optional tab (e.g. Scenarios) makes batchGet fail with 400; retry per-tab.
    return fetchPerTab(sheetId, token);
  }
  const json = await res.json();
  const out = {};
  for (const vr of json.valueRanges) out[vr.range.split('!')[0].replace(/'/g, '')] = vr.values || [];
  return out;
}

async function fetchPerTab(sheetId, token) {
  const out = {};
  for (const t of TABS) {
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(t)}?valueRenderOption=UNFORMATTED_VALUE`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401) throw Object.assign(new Error('Sign-in expired'), { code: 401 });
    if (res.status === 403) throw Object.assign(new Error('This Google account does not have access to the sheet'), { code: 403 });
    out[t] = res.ok ? (await res.json()).values || [] : [];
  }
  if (!out.Expenses.length) throw new Error('Could not read the Expenses tab. Check the sheet ID and tab names.');
  return out;
}

// ---- Sample data (relative to today so the demo never goes stale) -----------------

const H = {
  Expenses: ['Priority rank', 'Name', 'Estimated amount', 'Frequency', 'Next due date', 'Category', 'Required or optional',
    'F-10 submitted', 'F-10 approved date', 'F-10 paid by', 'F-10 reimbursed date',
    'Late fee type', 'Late fee amount', 'Late fee grace days', 'Late fee repeats monthly', 'Notes'],
  Participation: ['Sunday date', 'Total given', 'Givers', 'Total members', 'Local %'],
  Settings: ['Setting', 'Value'],
  Exceptions: ['Date', 'Local %', 'Note'],
  DistrictHelp: ['Start date', 'Amount', 'Type', 'End date', 'Note'],
  Scenarios: ['Name', 'Participation pct', 'Avg per giver', 'Expense cut pct', 'District help amount', 'District help type',
    'District help start', 'District help end', 'Notes'],
};

export function sampleValues(today) {
  const d = (n) => addDays(today, n);
  const lastSunday = addDays(today, -((parseDate(today).getUTCDay() + 7) % 7 || 7));
  const defaultPct = (s) => {
    const nth = Math.floor((parseDate(s).getUTCDate() - 1) / 7) + 1;
    return nth === 2 || nth === 5 ? 0 : 100;
  };
  const splitWeek = addDays(lastSunday, -7 * 9);
  const part = [H.Participation];
  for (let i = 25; i >= 0; i--) {
    const date = addDays(lastSunday, -7 * i);
    const givers = Math.round(58 + 4 * Math.sin(i * 1.7) + (i % 5 === 0 ? 3 : 0));
    const avg = 29 + 3 * Math.cos(i * 0.9);
    const local = date === splitWeek ? 50 : defaultPct(date);
    part.push([date, Math.round(givers * avg), givers, 120, local]);
  }
  const exp = [H.Expenses,
    [1, 'Facility lease', 2400, 'monthly', d(2), 'Facility', 'required', '', d(-300), '', '', 'flat', 75, 5, 'yes', ''],
    [2, 'Liability insurance', 1450, 'quarterly', d(19), 'Insurance', 'required', '', d(-300), '', '', 'flat', 100, 10, 'no', 'Premium due quarterly'],
    [3, 'Payroll taxes', 1100, 'monthly', d(11), 'Staff', 'required', '', d(-300), '', '', 'percent', 5, 0, 'yes', ''],
    [4, 'Electric', 380, 'monthly', d(9), 'Utilities', 'required', '', d(-300), '', '', 'flat', 25, 3, 'no', 'Varies with season; update estimate'],
    [5, 'Heating gas', 260, 'monthly', d(15), 'Utilities', 'required', '', d(-300), '', '', 'flat', 20, 3, 'no', ''],
    [6, 'Water and sewer', 95, 'monthly', d(21), 'Utilities', 'required', '', d(-300), '', '', '', '', '', '', ''],
    [7, 'Janitorial service', 400, 'monthly', d(5), 'Facility', 'optional', '', d(-200), '', '', '', '', '', '', ''],
    [8, 'Reimburse youth supplies', 240, 'one-time', d(7), 'Ministry support', 'required', d(-30), d(-14), 'Member A', '', '', '', '', '', 'Receipts on file'],
    [9, 'Internet and phone', 160, 'monthly', d(13), 'Utilities', 'optional', '', d(-300), '', '', '', '', '', '', ''],
    [10, 'Copier lease', 210, 'monthly', d(24), 'Office', 'optional', '', d(-300), '', '', '', '', '', '', ''],
    [11, 'Sound system repair', 1800, 'one-time', d(30), 'Facility', 'optional', d(-5), '', '', '', '', '', '', '', 'F-10 pending'],
    [12, 'Lawn care', 180, 'monthly', d(17), 'Facility', 'optional', '', d(-200), '', '', '', '', '', '', ''],
    [13, 'Software subscriptions', 45, 'monthly', d(27), 'Office', 'optional', '', d(-300), '', '', '', '', '', '', ''],
    [14, 'Fellowship hall carpet cleaning', 650, 'one-time', d(40), 'Facility', 'optional', '', '', '', '', '', '', '', '', 'No F-10 yet'],
  ];
  const settings = [H.Settings,
    ['Cash on hand', 6500],
    ['Cash as-of date', today],
    ['Baseline window weeks', 13],
    ['Average per giver', 29],
  ];
  const exceptions = [H.Exceptions, [d(100), 50, 'Example: district revival week splits the offering']];
  const district = [H.DistrictHelp, [d(60), 1000, 'one-time', '', 'Example: promised district grant (delete this row if not real)']];
  const scen = [H.Scenarios,
    ['Push participation to 60%', 60, '', 0, '', '', '', '', 'Outreach campaign'],
    ['Trim recurring 10%', '', '', 10, '', '', '', '', 'Renegotiate contracts'],
    ['District $400/month for 6 months', '', '', 0, 400, 'monthly', d(30), d(210), ''],
  ];
  return { Expenses: exp, Participation: part, Settings: settings, Exceptions: exceptions, DistrictHelp: district, Scenarios: scen };
}

export const sampleDataset = (today) => buildDataset(sampleValues(today));

export { nextSundayOnOrAfter };
