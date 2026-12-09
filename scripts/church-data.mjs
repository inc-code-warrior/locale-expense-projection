// The church's starting data, as rows for each sheet tab. Used to build the importable workbook
// (scripts/make-template.mjs) and as the fixture for tests. The app itself has no built-in data.
import { addDays, fmt, parseDate } from '../js/model.js';
import { buildDataset } from '../js/data.js';

export const HEADERS = {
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

/** Rows per tab (first row = headers), with dates relative to `today` (YYYY-MM-DD). */
export function churchValues(today) {
  const d = (n) => addDays(today, n);
  // Next calendar date on or after today that falls on the given day of the month.
  const nextDay = (dom) => {
    const t = parseDate(today);
    const thisMonth = fmt(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), dom)));
    return thisMonth >= today ? thisMonth : fmt(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, dom)));
  };
  const lastSunday = addDays(today, -((parseDate(today).getUTCDay() + 7) % 7 || 7));
  const defaultPct = (s) => {
    const nth = Math.floor((parseDate(s).getUTCDate() - 1) / 7) + 1;
    return nth === 2 || nth === 5 ? 0 : 100;
  };

  // Placeholder history: $1,000 every Sunday from about 60 of 120 members. Replace with real weekly totals.
  const part = [HEADERS.Participation];
  for (let i = 25; i >= 0; i--) {
    const date = addDays(lastSunday, -7 * i);
    const givers = Math.round(60 + 4 * Math.sin(i * 1.7));
    part.push([date, 1000, givers, 120, defaultPct(date)]);
  }

  const OLD = d(-300); // standing F-10 approvals from earlier in the year
  const bill = (rank, name, amount, dom, category, required, note = '') =>
    [rank, name, amount, 'monthly', nextDay(dom), category, required, '', OLD, '', '', '', '', '', '', note];
  const expenses = [HEADERS.Expenses,
    bill(1, 'Rent - resident worker', 1100, 1, 'Housing', 'required', 'District helps with $550'),
    bill(2, 'Rent - resident minister', 1000, 1, 'Housing', 'required', 'District helps with $500'),
    bill(3, 'Chapel insurance', 478.85, 5, 'Insurance', 'required'),
    bill(4, 'Pastoral insurance', 156.35, 5, 'Insurance', 'required'),
    bill(5, 'PG&E', 400, 12, 'Utilities', 'required', 'Varies with season; update estimate'),
    bill(6, 'Water - indoor', 35, 15, 'Utilities', 'required'),
    bill(7, 'Water - outdoor', 240, 15, 'Utilities', 'required'),
    bill(8, 'Garbage', 53, 20, 'Utilities', 'required'),
    bill(9, 'Internet', 105.82, 22, 'Utilities', 'optional'),
    bill(10, 'Copier', 100, 25, 'Office', 'optional'),
  ];

  const settings = [HEADERS.Settings,
    ['Locale balance', 500],
    ['Balance as-of date', today],
    ['Baseline window weeks', 13],
  ];
  const firstOfNext = nextDay(1) > today ? nextDay(1) : addDays(nextDay(1), 31);
  const district = [HEADERS.DistrictHelp,
    [firstOfNext, 550, 'monthly', '', 'Toward rent for resident worker'],
    [firstOfNext, 500, 'monthly', '', 'Toward rent for resident minister'],
  ];
  const scenarios = [HEADERS.Scenarios,
    ['Push participation to 60%', 60, '', 0, '', '', '', '', 'Outreach campaign'],
    ['Trim recurring 10%', '', '', 10, '', '', '', '', 'Renegotiate contracts'],
    ['Extra district help $300/month for 6 months', '', '', 0, 300, 'monthly', d(30), d(210), ''],
  ];
  return { Expenses: expenses, Participation: part, Settings: settings, Exceptions: [HEADERS.Exceptions], DistrictHelp: district, Scenarios: scenarios };
}

export const churchDataset = (today) => buildDataset(churchValues(today));
