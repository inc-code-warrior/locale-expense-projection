// Small hand-rolled SVG chart (no dependencies). Colors come from CSS custom properties.
import { parseDate } from './model.js';

export const money = (n, d = 0) =>
  (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const shortDate = (s) => !s ? '' :
  parseDate(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const longDate = (s) => !s ? '' :
  parseDate(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const monthName = (m, long = false) =>
  parseDate(`${m}-01`).toLocaleDateString('en-US', { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined, timeZone: 'UTC' });
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 1, 2, 2.5, 5 x 10^n: the smallest "nice" step that is at least `raw`. */
const niceStep = (raw) => {
  if (raw <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};

const W = 760, H = 340, M = { l: 62, r: 16, t: 14, b: 32 };
const pw = W - M.l - M.r, ph = H - M.t - M.b;

const roundedTop = (x, y, w, h, r) => {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
};

const legend = (items) =>
  '<div class="legend">' + items.map((i) => `<span><i class="sw ${i.cls}"></i>${esc(i.label)}</span>`).join('') + '</div>';

/**
 * Combo chart, one column pair per month:
 *   green bar = income that month (giving plus district help)
 *   red bar   = bills due that month
 *   line      = locale balance at the end of the month
 *   a red band behind a month means bills are more than income that month
 *
 * months:  [{month, income, bills, net, short, balance, partialFrom}]   (model.monthlySummary)
 * balance: [{label, cls, byMonth: Map(month -> balance)}]              first entry is the current plan
 * marks:   [{month, label}]                                            vertical annotations
 */
export function monthlyChart(el, { months, balance, marks = [], asOf }) {
  const n = months.length;
  const vals = [...months.flatMap((m) => [m.income, m.bills]), ...balance.flatMap((s) => [...s.byMonth.values()]), 0];
  const lo = Math.min(...vals), hi = Math.max(...vals, 1);
  const step = niceStep((hi - Math.min(lo, 0)) / 5);
  const top = Math.ceil(hi / step) * step;
  const bottom = lo < 0 ? Math.floor(lo / step) * step : 0;
  const range = top - bottom;
  const slot = pw / Math.max(n, 1);
  const bw = Math.max(6, Math.min(26, slot / 2 - 3));
  const cx = (i) => M.l + slot * i + slot / 2;
  const yOf = (v) => M.t + ((top - v) / range) * ph;
  const y0 = yOf(0);

  let svg = '';
  // shortfall bands first (behind everything)
  months.forEach((m, i) => {
    if (m.short) svg += `<rect class="short-band" x="${M.l + slot * i + 1}" y="${M.t}" width="${slot - 2}" height="${ph}" rx="4"/>`;
  });
  for (let v = bottom; v <= top + 1e-9; v += step) {
    const y = yOf(v);
    svg += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${y}" y2="${y}"/><text class="axis" x="${M.l - 8}" y="${y + 4}" text-anchor="end">${money(v)}</text>`;
  }
  svg += `<line class="baseline" x1="${M.l}" x2="${W - M.r}" y1="${y0}" y2="${y0}"/>`;

  months.forEach((m, i) => {
    const x = cx(i);
    const label = monthName(m.month) + (m.month.endsWith('-01') || i === 0 ? ` '${m.month.slice(2, 4)}` : '');
    svg += `<text class="axis" x="${x}" y="${H - 10}" text-anchor="middle">${esc(i === 0 || m.month.endsWith('-01') ? label : monthName(m.month))}</text>`;
    const ih = ((m.income - 0) / range) * ph, bh = (m.bills / range) * ph;
    if (ih > 0.5) svg += `<path class="bar income" d="${roundedTop(x - bw - 1, y0 - ih, bw, ih, 4)}"/>`;
    if (bh > 0.5) svg += `<path class="bar expense" d="${roundedTop(x + 1, y0 - bh, bw, bh, 4)}"/>`;
    if (m.short) svg += `<text class="short-flag" x="${x}" y="${M.t + 12}" text-anchor="middle">▼</text>`;
  });

  for (const mk of marks) {
    const i = months.findIndex((m) => m.month >= mk.month);
    if (i < 0) continue;
    const x = cx(i);
    svg += `<line class="mark" x1="${x}" x2="${x}" y1="${M.t}" y2="${M.t + ph}"/><text class="mark-label" x="${Math.min(x + 6, W - 120)}" y="${M.t + 26}">${esc(mk.label)}</text>`;
  }

  for (const s of [...balance].reverse()) {
    const pts = months.map((m, i) => (s.byMonth.has(m.month) ? `${cx(i).toFixed(1)},${yOf(s.byMonth.get(m.month)).toFixed(1)}` : null)).filter(Boolean);
    if (pts.length) svg += `<polyline class="line ${s.cls}" points="${pts.join(' ')}"/>`;
    months.forEach((m, i) => {
      if (s.byMonth.has(m.month) && s === balance[0]) svg += `<circle class="pt ${s.cls}" cx="${cx(i).toFixed(1)}" cy="${yOf(s.byMonth.get(m.month)).toFixed(1)}" r="3.5"/>`;
    });
  }

  svg += `<g class="hover" style="display:none"><line class="cross" y1="${M.t}" y2="${M.t + ph}"/>` +
    balance.map((s) => `<circle class="dot ${s.cls}" r="5"/>`).join('') + '</g>';
  svg += `<rect class="hit" x="${M.l}" y="${M.t}" width="${pw}" height="${ph}" fill="transparent"/>`;

  const anyShort = months.some((m) => m.short);
  el.innerHTML =
    legend([
      { label: 'Income', cls: 'bar-income' },
      { label: 'Bills due', cls: 'bar-expense' },
      ...balance.map((s) => ({ label: s.label, cls: s.cls })),
      ...(anyShort ? [{ label: 'Bills more than income', cls: 'band-short' }] : []),
    ]) +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly income and bills as bars, with the projected locale balance as a line, starting ${esc(asOf)}">${svg}</svg>`;

  attachHover(el, n, cx, (i) => {
    const m = months[i];
    const rows = [
      `<div><span class="sw bar-income"></span>Income: ${money(m.income)}</div>`,
      `<div><span class="sw bar-expense"></span>Bills due: ${money(m.bills)}</div>`,
      `<div class="${m.short ? 'late' : 'ontime'}">${m.short ? '▼ Short by ' + money(-m.net) : '✓ Left over ' + money(m.net)}</div>`,
    ];
    for (const s of balance) if (s.byMonth.has(m.month)) rows.push(`<div><span class="sw ${s.cls}"></span>${esc(s.label)}: ${money(s.byMonth.get(m.month))}</div>`);
    if (m.partialFrom) rows.push(`<div class="muted">Counts from ${esc(shortDate(m.partialFrom))} on</div>`);
    return {
      x: cx(i),
      dots: balance.map((s) => (s.byMonth.has(m.month) ? yOf(s.byMonth.get(m.month)) : -50)),
      html: `<strong>${esc(monthName(m.month, true))}</strong>${rows.join('')}`,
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
