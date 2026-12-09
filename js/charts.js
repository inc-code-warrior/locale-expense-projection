// Small hand-rolled SVG chart (no dependencies). Colors come from CSS custom properties.
import { parseDate } from './model.js';

export const money = (n, d = 0) =>
  (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
export const shortDate = (s) =>
  parseDate(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const longDate = (s) =>
  parseDate(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 1, 2, 2.5, 5 x 10^n: the smallest "nice" step that is at least `raw`. */
const niceStep = (raw) => {
  if (raw <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};

const W = 760, H = 340, M = { l: 60, r: 16, t: 14, b: 30 };
const pw = W - M.l - M.r, ph = H - M.t - M.b;

const roundedTop = (x, y, w, h, r) => {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
};
const roundedBottom = (x, y, w, h, r) => {
  r = Math.min(r, h, w / 2);
  return `M${x},${y} V${y + h - r} Q${x},${y + h} ${x + r},${y + h} H${x + w - r} Q${x + w},${y + h} ${x + w},${y + h - r} V${y} Z`;
};

const legend = (items) =>
  '<div class="legend">' + items.map((i) => `<span><i class="sw ${i.cls}"></i>${esc(i.label)}</span>`).join('') + '</div>';

/**
 * One chart, one dollar axis, one column per week:
 *   bars above zero  = income that week (giving, plus district help when it lands)
 *   bars below zero  = bills paid that week
 *   line             = locale balance left at the end of the week, after income and bills
 *
 * hist:    [{date, income}]                            past Sundays (actual giving; payments are not tracked)
 * proj:    [{date, income, local, help, paid}]         future weeks from the simulation
 * balance: [{key, label, cls, byDate: Map(date -> balance)}]   first entry is the current plan
 * marks:   [{date, label}]                             vertical annotations
 */
export function balanceChart(el, { hist, proj, balance, marks = [], asOf }) {
  const all = [...hist.map((h) => ({ ...h, kind: 'actual' })), ...proj.map((p) => ({ ...p, kind: 'projected' }))];
  const n = all.length;
  const maxUp = Math.max(...all.map((a) => a.income), ...balance.flatMap((s) => [...s.byDate.values()]), 1);
  const maxDown = Math.max(...all.map((a) => a.paid || 0), 0);
  const step = niceStep((maxUp + maxDown) / 5);
  const top = Math.ceil(maxUp / step) * step;
  const bottom = -Math.ceil(maxDown / step) * step;
  const range = top - bottom;
  const slot = pw / Math.max(n, 1);
  const bw = Math.max(2, Math.min(14, slot - 2));
  const xOf = (i) => M.l + slot * i + slot / 2;
  const yOf = (v) => M.t + ((top - v) / range) * ph;
  const y0 = yOf(0);

  let svg = '';
  for (let v = bottom; v <= top + 1e-9; v += step) {
    const y = yOf(v);
    svg += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${y}" y2="${y}"/><text class="axis" x="${M.l - 8}" y="${y + 4}" text-anchor="end">${money(v)}</text>`;
  }
  svg += `<line class="baseline" x1="${M.l}" x2="${W - M.r}" y1="${y0}" y2="${y0}"/>`;

  let lastMonth = '';
  all.forEach((a, i) => {
    const key = a.date.slice(0, 7);
    if (key !== lastMonth) {
      lastMonth = key;
      if (i > 0) svg += `<text class="axis" x="${xOf(i)}" y="${H - 8}" text-anchor="middle">${parseDate(a.date).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</text>`;
    }
  });

  // bars first so the balance line sits on top
  all.forEach((a, i) => {
    const up = (a.income / range) * ph;
    if (up > 0.5) svg += `<path class="bar ${a.kind === 'actual' ? 'income-actual' : 'income-proj'}" d="${roundedTop(xOf(i) - bw / 2, y0 - up, bw, up, Math.min(4, bw / 2))}"/>`;
    const down = ((a.paid || 0) / range) * ph;
    if (down > 0.5) svg += `<path class="bar expense" d="${roundedBottom(xOf(i) - bw / 2, y0, bw, down, Math.min(4, bw / 2))}"/>`;
  });

  if (hist.length && proj.length) {
    const x = M.l + slot * hist.length;
    svg += `<line class="mark" x1="${x}" x2="${x}" y1="${M.t}" y2="${M.t + ph}"/><text class="mark-label" x="${x + 6}" y="${M.t + 12}">Today</text>`;
  }

  for (const s of [...balance].reverse()) {
    const pts = all.map((a, i) => (s.byDate.has(a.date) ? `${xOf(i).toFixed(1)},${yOf(s.byDate.get(a.date)).toFixed(1)}` : null)).filter(Boolean);
    if (pts.length) svg += `<polyline class="line ${s.cls}" points="${pts.join(' ')}"/>`;
  }

  for (const m of marks) {
    const i = all.findIndex((a) => a.kind === 'projected' && a.date >= m.date);
    if (i < 0) continue;
    const x = xOf(i);
    svg += `<line class="mark" x1="${x}" x2="${x}" y1="${M.t}" y2="${M.t + ph}"/><text class="mark-label" x="${Math.min(x + 6, W - 110)}" y="${M.t + 26}">${esc(m.label)}</text>`;
  }

  svg += `<g class="hover" style="display:none"><line class="cross" y1="${M.t}" y2="${M.t + ph}"/>` +
    balance.map((s) => `<circle class="dot ${s.cls}" r="4"/>`).join('') + '</g>';
  svg += `<rect class="hit" x="${M.l}" y="${M.t}" width="${pw}" height="${ph}" fill="transparent"/>`;

  el.innerHTML =
    legend([
      { label: 'Income (actual)', cls: 'bar-actual' },
      { label: 'Income (projected)', cls: 'bar-projected' },
      { label: 'Bills paid (projected)', cls: 'bar-expense' },
      ...balance.map((s) => ({ label: s.label, cls: s.cls })),
    ]) +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly income above zero, bills paid below zero, and projected locale balance as a line, starting ${esc(asOf)}">${svg}</svg>`;

  attachHover(el, n, xOf, (i) => {
    const a = all[i];
    const rows = [];
    if (a.kind === 'actual') {
      rows.push(`<div>Actual giving to the local church: ${money(a.income)}</div>`);
    } else {
      rows.push(`<div>Income: ${money(a.income)}${a.help > 0 ? ` <span class="muted">(${money(a.local)} giving + ${money(a.help)} district help)</span>` : ''}</div>`);
      rows.push(`<div>Bills paid: ${money(a.paid)}</div>`);
      rows.push(`<div>Net for the week: ${a.income - a.paid >= 0 ? '+' : ''}${money(a.income - a.paid)}</div>`);
    }
    if (a.note) rows.push(`<div class="muted">${esc(a.note)}</div>`);
    for (const s of balance) if (s.byDate.has(a.date)) rows.push(`<div><span class="sw ${s.cls}"></span>${esc(s.label)}: ${money(s.byDate.get(a.date))}</div>`);
    return {
      x: xOf(i),
      dots: balance.map((s) => (s.byDate.has(a.date) ? yOf(s.byDate.get(a.date)) : -50)),
      html: `<strong>Week ending ${esc(longDate(a.date))}</strong>${rows.join('')}`,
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
