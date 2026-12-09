// Small hand-rolled SVG chart (no dependencies). Colors come from CSS custom properties.
import { parseDate } from './model.js';

export const money = (n, d = 0) =>
  (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const shortDate = (s) =>
  parseDate(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const longDate = (s) =>
  parseDate(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const niceMax = (v) => {
  if (v <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};

const W = 760, H = 300, M = { l: 56, r: 16, t: 14, b: 30 };
const pw = W - M.l - M.r, ph = H - M.t - M.b;

function roundedTop(x, y, w, h, r) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

const legend = (items) =>
  '<div class="legend">' + items.map((i) => `<span><i class="sw ${i.cls}"></i>${esc(i.label)}</span>`).join('') + '</div>';

/**
 * One chart, one dollar axis: weekly local income as bars (actual history, then projected)
 * and projected cash on hand as a line (plus a faint baseline line when levers are changed).
 *
 * hist:  [{date, value, districtWeek, note}]  past Sundays (actual local share)
 * proj:  [{date, value, districtWeek, note}]  future Sundays (projected local income)
 * cash:  [{key, label, cls, byDate: Map(date -> cash)}]  first entry is the current plan
 * marks: [{date, label}]  vertical annotations
 */
export function combinedChart(el, { hist, proj, cash, marks = [], asOf }) {
  const all = [...hist.map((h) => ({ ...h, kind: 'actual' })), ...proj.map((p) => ({ ...p, kind: 'projected' }))];
  const n = all.length;
  const barMax = Math.max(...all.map((a) => a.value), 0);
  const cashMax = Math.max(...cash.flatMap((s) => [...s.byDate.values()]), 0);
  const yMax = niceMax(Math.max(barMax, cashMax, 1));
  const slot = pw / Math.max(n, 1);
  const bw = Math.max(2, Math.min(14, slot - 2));
  const xOf = (i) => M.l + slot * i + slot / 2;
  const yOf = (v) => M.t + ph - (Math.max(v, 0) / yMax) * ph;

  let svg = '';
  for (let i = 0; i <= 4; i++) {
    const v = (yMax / 4) * i, y = yOf(v);
    svg += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${y}" y2="${y}"/><text class="axis" x="${M.l - 8}" y="${y + 4}" text-anchor="end">${money(v)}</text>`;
  }
  svg += `<line class="baseline" x1="${M.l}" x2="${W - M.r}" y1="${M.t + ph}" y2="${M.t + ph}"/>`;

  // month ticks
  let lastMonth = '';
  all.forEach((a, i) => {
    const key = a.date.slice(0, 7);
    if (key !== lastMonth) {
      lastMonth = key;
      if (i > 0) svg += `<text class="axis" x="${xOf(i)}" y="${H - 8}" text-anchor="middle">${parseDate(a.date).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</text>`;
    }
  });

  // bars (drawn first so the line sits on top)
  all.forEach((a, i) => {
    const h = (a.value / yMax) * ph;
    if (a.districtWeek) svg += `<rect class="district" x="${xOf(i) - bw / 2}" y="${M.t + ph - 4}" width="${bw}" height="4" rx="2"/>`;
    if (h > 0.5) svg += `<path class="bar ${a.kind}" d="${roundedTop(xOf(i) - bw / 2, M.t + ph - h, bw, h, Math.min(4, bw / 2))}"/>`;
  });

  if (hist.length && proj.length) {
    const x = M.l + slot * hist.length;
    svg += `<line class="mark" x1="${x}" x2="${x}" y1="${M.t}" y2="${M.t + ph}"/><text class="mark-label" x="${x + 6}" y="${M.t + 12}">Today</text>`;
  }

  // cash lines (baseline first so the current plan draws over it)
  for (const s of [...cash].reverse()) {
    const pts = all.map((a, i) => (s.byDate.has(a.date) ? `${xOf(i).toFixed(1)},${yOf(s.byDate.get(a.date)).toFixed(1)}` : null)).filter(Boolean);
    if (pts.length) svg += `<polyline class="line ${s.cls}" points="${pts.join(' ')}"/>`;
  }

  for (const m of marks) {
    const i = all.findIndex((a) => a.kind === 'projected' && a.date >= m.date);
    if (i < 0) continue;
    const x = xOf(i);
    svg += `<line class="mark late-mark" x1="${x}" x2="${x}" y1="${M.t}" y2="${M.t + ph}"/><text class="mark-label" x="${Math.min(x + 6, W - 110)}" y="${M.t + 26}">${esc(m.label)}</text>`;
  }

  svg += `<g class="hover" style="display:none"><line class="cross" y1="${M.t}" y2="${M.t + ph}"/>` +
    cash.map((s) => `<circle class="dot ${s.cls}" r="4"/>`).join('') + '</g>';
  svg += `<rect class="hit" x="${M.l}" y="${M.t}" width="${pw}" height="${ph}" fill="transparent"/>`;

  el.innerHTML =
    legend([
      { label: 'Weekly local income (actual)', cls: 'bar-actual' },
      { label: 'Weekly local income (projected)', cls: 'bar-projected' },
      { label: 'District week', cls: 'bar-district' },
      ...cash.map((s) => ({ label: s.label, cls: s.cls })),
    ]) +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly local income as bars and projected cash on hand as a line, starting ${esc(asOf)}">${svg}</svg>`;

  attachHover(el, n, xOf, (i) => {
    const a = all[i];
    const cashRows = cash.filter((s) => s.byDate.has(a.date))
      .map((s) => `<div><span class="sw ${s.cls}"></span>${esc(s.label)}: ${money(s.byDate.get(a.date))}</div>`).join('');
    return {
      x: xOf(i),
      dots: cash.map((s) => (s.byDate.has(a.date) ? yOf(s.byDate.get(a.date)) : -50)),
      html: `<strong>${esc(longDate(a.date))}</strong>` +
        `<div>${a.kind === 'actual' ? 'Actual' : 'Projected'} local income: ${money(a.value)}</div>` +
        (a.note ? `<div class="muted">${esc(a.note)}</div>` : '') + cashRows,
    };
  });
}

function attachHover(el, n, xOf, info) {
  const svg = el.querySelector('svg');
  const hit = svg.querySelector('.hit');
  const g = svg.querySelector('.hover');
  let tip = el.querySelector('.tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; el.appendChild(tip); }
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const sx = ((ev.clientX - r.left) / r.width) * W;
    let best = 0, bd = Infinity;
    for (let i = 0; i < n; i++) { const d = Math.abs(xOf(i) - sx); if (d < bd) { bd = d; best = i; } }
    const d = info(best);
    g.style.display = '';
    const line = g.querySelector('.cross');
    line.setAttribute('x1', d.x); line.setAttribute('x2', d.x);
    g.querySelectorAll('.dot').forEach((c, k) => { c.setAttribute('cx', d.x); c.setAttribute('cy', d.dots[k] ?? -50); });
    tip.innerHTML = d.html;
    tip.hidden = false;
    const px = (d.x / W) * r.width;
    tip.style.left = Math.min(Math.max(px + 12, 0), Math.max(0, r.width - tip.offsetWidth)) + 'px';
    tip.style.top = '60px';
  };
  hit.addEventListener('mousemove', move);
  hit.addEventListener('touchstart', (e) => move(e.touches[0]), { passive: true });
  hit.addEventListener('touchmove', (e) => move(e.touches[0]), { passive: true });
  hit.addEventListener('mouseleave', () => { g.style.display = 'none'; tip.hidden = true; });
}
