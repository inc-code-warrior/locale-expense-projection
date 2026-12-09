// Writes template/<Tab>.csv (one file per sheet tab) from the church's starting data.
// Then `python3 scripts/make_xlsx.py` bundles them into template/locale-expense-projection.xlsx,
// which you can import into Google Sheets with File > Import > "Replace spreadsheet".
// Usage: node scripts/make-template.mjs [YYYY-MM-DD]
import { writeFileSync, mkdirSync } from 'node:fs';
import { churchValues } from './church-data.mjs';

const today = process.argv[2] || new Date().toLocaleDateString('en-CA');
const esc = (c) => {
  const s = c === undefined || c === null ? '' : String(c);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
mkdirSync(new URL('../template/', import.meta.url), { recursive: true });
for (const [tab, rows] of Object.entries(churchValues(today))) {
  writeFileSync(new URL(`../template/${tab}.csv`, import.meta.url), rows.map((r) => r.map(esc).join(',')).join('\n') + '\n');
  console.log(`template/${tab}.csv (${rows.length - 1} rows)`);
}
