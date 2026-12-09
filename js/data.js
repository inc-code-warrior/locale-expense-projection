// Reads the sheet tabs (Google Sheets API) into the shapes model.js expects.
import { fmt, normFreq } from './model.js';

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
      // CFO-fund F-10s are tracked only. Either column can say so: "Paid from" = CFO, or "F-10 paid by" = CFO.
      paidFrom: [r.paid_from, r.f10_paid_by].some((v) => str(v).toLowerCase() === 'cfo') ? 'cfo' : 'locale',
      required: /^req/i.test(str(r.required_or_optional)) || /^y/i.test(str(r.required_or_optional)),
      f10Submitted: toDate(r.f10_submitted),
      f10Approved: toDate(r.f10_approved_date),
      // "Locale" and "CFO" are funds, not people; any other name is someone owed back until reimbursed
      f10PaidBy: /^(locale|cfo)$/i.test(str(r.f10_paid_by)) ? '' : str(r.f10_paid_by),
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
    // "Cash on hand" / "Cash as-of date" are the older names for these two settings.
    // normHeader drops hyphens, so "Balance as-of date" arrives as balance_asof_date.
    localeBalance: toNum(kv.locale_balance ?? kv.cash_on_hand, 0),
    asOf: toDate(kv.balance_asof_date ?? kv.cash_asof_date) || null,
    baselineWeeks: toNum(kv.baseline_window_weeks, 13),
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
  const all = parseExpenses(values.Expenses);
  return {
    expenses: all.filter((e) => e.paidFrom !== 'cfo'), // the projection only sees the locale fund
    cfoExpenses: all.filter((e) => e.paidFrom === 'cfo'),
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
