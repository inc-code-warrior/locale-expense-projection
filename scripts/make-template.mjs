// Writes template/<Tab>.csv from the sample data. Import each CSV as a tab in Google Sheets.
// Usage: node scripts/make-template.mjs [YYYY-MM-DD]
import { writeFileSync, mkdirSync } from 'node:fs';
import { sampleValues } from '../js/data.js';

const today = process.argv[2] || new Date().toISOString().slice(0, 10);
const esc = (c) => {
  const s = c === undefined || c === null ? '' : String(c);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
mkdirSync(new URL('../template/', import.meta.url), { recursive: true });
for (const [tab, rows] of Object.entries(sampleValues(today))) {
  writeFileSync(new URL(`../template/${tab}.csv`, import.meta.url), rows.map((r) => r.map(esc).join(',')).join('\n') + '\n');
  console.log(`template/${tab}.csv (${rows.length - 1} rows)`);
}
