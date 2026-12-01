// Small hand-rolled SVG charts (no dependencies). Colors come from CSS custom properties.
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

const W = 760, H = 280, M = { l: 56, r: 16, t: 14, b: 30 };
const pw = W - M.l - M.r, ph = H - M.t - M.b;

function frame(yMax, xTicks, ticksY = 4) {
  let g = '';
  for (let i = 0; i <= ticksY; i++) {
    const v = (yMax / ticksY) * i;
    const y = M.t + ph - (v / yMax) * ph;
    g += `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${y}" y2="${y}"/>` +
      `<text class="axis" x="${M.l - 8}" y="${y + 4}" text-anchor="end">${money(v)}</text>`;
  }
  for (const t of xTicks) g += `<text class="axis" x="${t.x}" y="${H - 8}" text-anchor="middle">${esc(t.label)}</text>`;
  return g + `<line class="baseline" x1="${M.l}" x2="${W - M.r}" y1="${M.t + ph}" y2="${M.t + ph}"/>`;
}

function monthTicks(dates, xOf) {
  const out = [];
  let last = '';
  dates.forEach((d, i) => {
    const key = d.slice(0, 7);
    if (key !== last) {
      last = key;
      if (i > 0 || dates.length < 8) out.push({ x: xOf(i), label: parseDate(d).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }) });
    }
  });
  // Thin ticks if crowded
  return out.length > 14 ? out.filter((_, i) => i % 2 === 0) : out;
}

/**
 * Cash-on-hand projection. series: [{key,label,cls,weeks:[{date,cash}]}] (first = current plan).
 * marks: [{date,label}] vertical annotations (first late bill).
 */
export function cashChart(el, { series, marks = [], asOf }) {
  const dates = series[0].weeks.map((w) => w.date);
  const n = dates.length;
  const yMax = niceMax(Math.max(...series.flatMap((s) => s.weeks.map((w) => w.cash)), 1));
  const xOf = (i) => M.l + (n <= 1 ? 0 : (i / (n - 1)) * pw);
  const yOf = (v) => M.t + ph - (Math.max(v, 0) / yMax) * ph;
  let svg = frame(yMax, monthTicks(dates, xOf));
  for (const s of [...series].reverse()) {
    const pts = s.weeks.map((w, i) => `${xOf(i).toFixed(1)},${yOf(w.cash).toFixed(1)}`).join(' ');
    svg += `<polyline class="line ${s.cls}" points="${pts}"/>`;
  }
  for (const m of marks) {
    const i = dates.findIndex((d) => d >= m.date);
    if (i < 0) continue;
    const x = xOf(i);
    svg += `<line class="mark" x1="${x}" x2="${x}" y1="${M.t}" y2="${M.t + ph}"/>` +
      `<text class="mark-label" x="${Math.min(x + 6, W - 120)}" y="${M.t + 12}">${esc(m.label)}</text>`;
  }
  svg += `<text class="axis" x="${M.l}" y="${M.t - 3}" text-anchor="start"></text>`;
  svg += `<g class="hover" style="display:none"><line class="cross" y1="${M.t}" y2="${M.t + ph}"/>` +
    series.map((s) => `<circle class="dot ${s.cls}" r="4"/>`).join('') + '</g>';
  svg += `<rect class="hit" x="${M.l}" y="${M.t}" width="${pw}" height="${ph}" fill="transparent"/>`;
  el.innerHTML =
    legend(series.map((s) => ({ label: s.label, cls: s.cls }))) +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Projected cash on hand by week, starting ${esc(asOf)}">${svg}</svg>`;
  attachHover(el, n, xOf, (i) => ({
    x: xOf(i),
    html: `<strong>Week of ${esc(longDate(dates[i]))}</strong>` +
      series.map((s) => `<div><span class="sw ${s.cls}"></span>${esc(s.label)}: ${money(s.weeks[i].cash)}</div>`).join(''),
    dots: series.map((s) => yOf(s.weeks[i].cash)),
  }));
}

/**
 * Weekly spendable income: actual history (solid) then projection (lighter).
 * hist: [{date, local, district}], proj: [{date, income, districtWeek}]
 */
export function incomeChart(el, { hist, proj }) {
  const all = [...hist.map((h) => ({ ...h, kind: 'actual' })), ...proj.map((p) => ({ ...p, kind: 'projected' }))];
  const n = all.length;
  const yMax = niceMax(Math.max(...all.map((a) => a.value), 1));
  const slot = pw / Math.max(n, 1);
  const bw = Math.max(2, Math.min(14, slot - 2));
  const xOf = (i) => M.l + slot * i + slot / 2;
  let svg = frame(yMax, monthTicks(all.map((a) => a.date), xOf));
  const todayIdx = hist.length;
  all.forEach((a, i) => {
    const h = (a.value / yMax) * ph;
    if (a.districtWeek) {
      svg += `<rect class="district" x="${xOf(i) - bw / 2}" y="${M.t + ph - 4}" width="${bw}" height="4" rx="2"/>`;
    }
    if (h > 0.5) {
      svg += `<path class="bar ${a.kind}" d="${roundedTop(xOf(i) - bw / 2, M.t + ph - h, bw, h, Math.min(4, bw / 2))}"/>`;
    }
  });
  if (hist.length && proj.length) {
    const x = M.l + slot * todayIdx;
    svg += `<line class="mark" x1="${x}" x2="${x}" y1="${M.t}" y2="${M.t + ph}"/><text class="mark-label" x="${x + 6}" y="${M.t + 12}">Today</text>`;
  }
  svg += `<g class="hover" style="display:none"><line class="cross" y1="${M.t}" y2="${M.t + ph}"/></g>`;
  svg += `<rect class="hit" x="${M.l}" y="${M.t}" width="${pw}" height="${ph}" fill="transparent"/>`;
  el.innerHTML =
    legend([{ label: 'Actual (local share)', cls: 'bar-actual' }, { label: 'Projected', cls: 'bar-projected' }, { label: 'District week', cls: 'bar-district' }]) +
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly spendable local income, actual then projected">${svg}</svg>`;
  attachHover(el, n, xOf, (i) => {
    const a = all[i];
    return {
      x: xOf(i), dots: [],
      html: `<strong>${esc(longDate(a.date))}</strong><div>${a.kind === 'actual' ? 'Actual' : 'Projected'} local income: ${money(a.value)}</div>` +
        (a.note ? `<div class="muted">${esc(a.note)}</div>` : ''),
    };
  }, (i) => xOf(i));
}

function roundedTop(x, y, w, h, r) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

function legend(items) {
  return '<div class="legend">' + items.map((i) => `<span><i class="sw ${i.cls}"></i>${esc(i.label)}</span>`).join('') + '</div>';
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
    g.querySelectorAll('.dot').forEach((c, k) => { c.setAttribute('cx', d.x); c.setAttribute('cy', d.dots[k] ?? 0); });
    tip.innerHTML = d.html;
    tip.hidden = false;
    const px = (d.x / W) * r.width;
    tip.style.left = Math.min(Math.max(px + 12, 0), r.width - tip.offsetWidth) + 'px';
    tip.style.top = '40px';
  };
  hit.addEventListener('mousemove', move);
  hit.addEventListener('touchstart', (e) => move(e.touches[0]), { passive: true });
  hit.addEventListener('touchmove', (e) => move(e.touches[0]), { passive: true });
  hit.addEventListener('mouseleave', () => { g.style.display = 'none'; tip.hidden = true; });
}
