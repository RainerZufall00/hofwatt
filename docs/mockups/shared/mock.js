// Hofwatt-Mockups: gemeinsame Beispieldaten, Zeitraum-Logik, Diagramme und Akku-Simulation.
// Nur für die Design-Entwürfe – die echte App rechnet im Backend auf VictoriaMetrics-Daten.
const HW = (() => {
  const STEP = 5 * 60 * 1000;
  const HOUR = 3600 * 1000;
  const DAY = 24 * HOUR;
  const NOW = Date.parse('2026-10-13T11:42:00+02:00');
  const START = Date.parse('2025-03-01T00:00:00+01:00');
  const N = Math.floor((NOW - START) / STEP);
  const FACTOR = 50;

  // ---------- Zeit (Europe/Berlin) ----------
  const dstCache = {};
  function lastSundayUtc(y, m) {
    const d = new Date(Date.UTC(y, m + 1, 0));
    return Date.UTC(y, m, d.getUTCDate() - d.getUTCDay(), 1);
  }
  function offsetMs(ts) {
    const y = new Date(ts).getUTCFullYear();
    const c = dstCache[y] || (dstCache[y] = [lastSundayUtc(y, 2), lastSundayUtc(y, 9)]);
    return ts >= c[0] && ts < c[1] ? 2 * HOUR : HOUR;
  }
  function local(ts) {
    const d = new Date(ts + offsetMs(ts));
    return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), wd: d.getUTCDay() };
  }
  function utc(y, m, d, h = 0) {
    const guess = Date.UTC(y, m, d, h);
    const t1 = guess - offsetMs(guess - HOUR);
    return guess - offsetMs(t1);
  }

  // ---------- Beispieldaten ----------
  function mulberry32(a) {
    return () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rnd = mulberry32(42);
  const z1in = new Float32Array(N), z1out = new Float32Array(N), z2out = new Float32Array(N), z2in = new Float32Array(N);
  const KWP_EIGEN = 60, KWP_VOLL = 40, LAT = 49.5 * Math.PI / 180;
  let lastDay = -1, dayClear = 0.7, clear = 0.7, doy = 0, lastLoadJitter = 0;
  for (let i = 0; i < N; i++) {
    const ts = START + i * STEP;
    const L = local(ts);
    const dayKey = L.y * 1000 + L.m * 40 + L.d;
    if (dayKey !== lastDay) {
      lastDay = dayKey;
      doy = Math.floor((Date.UTC(L.y, L.m, L.d) - Date.UTC(L.y, 0, 1)) / DAY);
      const summer = 0.5 + 0.5 * Math.sin(2 * Math.PI * (doy - 80) / 365);
      let target = rnd() < 0.25 + 0.35 * summer ? 0.85 + 0.15 * rnd() : 0.1 + 0.6 * rnd();
      if (L.y === 2026 && L.m === 9 && L.d >= 12) target = 0.97; // Demo: sonniger Herbsttag
      dayClear = 0.45 * dayClear + 0.55 * target;
    }
    const utcH = ((ts % DAY) + DAY) % DAY / HOUR;
    const decl = 23.44 * Math.PI / 180 * Math.sin(2 * Math.PI * (284 + doy) / 365);
    const sunAt = shift => {
      const ha = (utcH - 11.3 + shift) * 15 * Math.PI / 180;
      return Math.sin(LAT) * Math.sin(decl) + Math.cos(LAT) * Math.cos(decl) * Math.cos(ha);
    };
    const variability = (1 - dayClear) * 0.9;
    clear = 0.75 * clear + 0.25 * dayClear * (1 - variability * rnd());
    const pvE = KWP_EIGEN * 0.75 * Math.pow(Math.max(0, sunAt(0.8)), 0.65) * clear;
    const pvV = KWP_VOLL * 0.75 * Math.pow(Math.max(0, sunAt(-0.8)), 0.65) * clear;

    const h = L.h + L.mi / 60;
    const workday = L.wd !== 0;
    const summerLoad = L.m >= 4 && L.m <= 8;
    lastLoadJitter = 0.8 * lastLoadJitter + 0.2 * (rnd() - 0.5) * 3;
    let load = 1.5 + lastLoadJitter * 0.4;
    if ((h >= 5 && h < 7) || (h >= 17 && h < 19)) load += 6 + rnd();
    if ((h >= 7 && h < 9) || (h >= 19 && h < 21)) load += 3;
    if (workday && h >= 8 && h < 17) load += 1 + 2 * rnd();
    if (summerLoad && h >= 10 && h < 19) load += 1;
    load = Math.max(0.8, load);

    const net = load - pvE;
    z1in[i] = Math.max(net, 0) / 12;
    z1out[i] = Math.max(-net, 0) / 12;
    z2out[i] = pvV / 12;
    z2in[i] = pvV < 0.05 ? 0.045 / 12 : 0;
  }
  function prefix(arr) {
    const p = new Float64Array(arr.length + 1);
    for (let i = 0; i < arr.length; i++) p[i + 1] = p[i] + arr[i];
    return p;
  }
  const P = { z1in: prefix(z1in), z1out: prefix(z1out), z2out: prefix(z2out), z2in: prefix(z2in) };
  const idx = t => Math.min(N, Math.max(0, Math.floor((t - START) / STEP)));
  const sum = (k, t0, t1) => P[k][idx(t1)] - P[k][idx(t0)];

  // Simulierte Datenlücke (Lesekopf offline), um die Markierung zu zeigen
  const GAPS = [[Date.parse('2026-10-08T01:00:00+02:00'), Date.parse('2026-10-08T06:30:00+02:00')],
                [Date.parse('2026-09-02T22:00:00+02:00'), Date.parse('2026-09-03T07:00:00+02:00')]];
  const hasGap = (t0, t1) => GAPS.some(([a, b]) => a < t1 && b > t0);

  function totals(t0, t1) {
    t1 = Math.min(t1, NOW);
    if (t1 <= t0 || t1 <= START) return null;
    const voll = sum('z2out', t0, t1), ueber = sum('z1out', t0, t1);
    const bezugZ1 = sum('z1in', t0, t1), bezugZ2 = sum('z2in', t0, t1);
    return { voll, ueber, einspeisung: voll + ueber, bezugZ1, bezugZ2, bezug: bezugZ1 + bezugZ2 };
  }

  // Grundlast: mittlere Bezugsleistung 0–4 Uhr (dann ist Verbrauch = Bezug)
  function baseLoad(t0, t1) {
    t1 = Math.min(t1, NOW);
    let e = 0, hours = 0;
    let L = local(Math.max(t0, START));
    for (let day = utc(L.y, L.m, L.d); day < t1; ) {
      const l = local(day + 12 * HOUR);
      const a = utc(l.y, l.m, l.d, 0), b = Math.min(utc(l.y, l.m, l.d, 4), NOW);
      if (b > a && a >= START) { e += sum('z1in', a, b) + sum('z2in', a, b); hours += (b - a) / HOUR; }
      day = utc(l.y, l.m, l.d + 1);
    }
    return hours ? e / hours : null;
  }

  function live() {
    const i = N - 1;
    return { einspeisung: (z1out[i] + z2out[i]) * 12, bezug: (z1in[i] + z2in[i]) * 12, ueber: z1out[i] * 12, voll: z2out[i] * 12 };
  }
  function meters() {
    const base = { z1in: 2310.4, z1out: 1180.2, z2out: 1420.9, z2in: 6.2 }; // Rohwert-Display bei Datenbeginn
    const r = k => base[k] + P[k][N] / FACTOR;
    return {
      z1: { bezug: r('z1in') * FACTOR, einspeisung: r('z1out') * FACTOR, bezugRoh: r('z1in'), einspeisungRoh: r('z1out') },
      z2: { bezug: r('z2in') * FACTOR, einspeisung: r('z2out') * FACTOR, bezugRoh: r('z2in'), einspeisungRoh: r('z2out') },
      factor: FACTOR,
    };
  }

  // ---------- Zeiträume ----------
  const WD = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
  const WD2 = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
  const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const MON3 = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const pad = n => String(n).padStart(2, '0');

  function isoWeek(y, m, d) {
    const t = new Date(Date.UTC(y, m, d));
    const wd = (t.getUTCDay() + 6) % 7;
    t.setUTCDate(t.getUTCDate() - wd + 3);
    const firstThu = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
    return 1 + Math.round(((t - firstThu) / DAY - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
  }
  function norm(y, m, d) { const t = new Date(Date.UTC(y, m, d)); return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), wd: t.getUTCDay() }; }

  function period(unit, a) {
    const buckets = [];
    let start, end, label, sub;
    if (unit === 'day') {
      start = utc(a.y, a.m, a.d); end = utc(a.y, a.m, a.d + 1);
      for (let t = start; t < end; t += HOUR) {
        const l = local(t);
        buckets.push({ start: t, end: t + HOUR, tick: String(l.h), tickShow: l.h % 3 === 0, label: `${pad(l.h)}:00 – ${pad((l.h + 1) % 24)}:00 Uhr` });
      }
      const today = local(NOW), yest = norm(today.y, today.m, today.d - 1);
      const n = norm(a.y, a.m, a.d);
      const prefixTxt = a.y === today.y && a.m === today.m && a.d === today.d ? 'Heute · ' : (a.y === yest.y && a.m === yest.m && a.d === yest.d ? 'Gestern · ' : '');
      label = `${prefixTxt}${WD[n.wd]}, ${a.d}. ${MON[a.m]} ${a.y}`;
      sub = 'Stunden';
    } else if (unit === 'week') {
      const n = norm(a.y, a.m, a.d);
      const mon = norm(a.y, a.m, a.d - ((n.wd + 6) % 7));
      start = utc(mon.y, mon.m, mon.d); end = utc(mon.y, mon.m, mon.d + 7);
      for (let i = 0; i < 7; i++) {
        const dd = norm(mon.y, mon.m, mon.d + i);
        buckets.push({ start: utc(dd.y, dd.m, dd.d), end: utc(dd.y, dd.m, dd.d + 1), tick: WD2[dd.wd], tickShow: true, label: `${WD[dd.wd]}, ${dd.d}. ${MON[dd.m]}` });
      }
      const sun = norm(mon.y, mon.m, mon.d + 6);
      label = `KW ${isoWeek(mon.y, mon.m, mon.d)} · ${pad(mon.d)}.${pad(mon.m + 1)}. – ${pad(sun.d)}.${pad(sun.m + 1)}.${sun.y}`;
      sub = 'Tage';
    } else if (unit === 'month') {
      start = utc(a.y, a.m, 1); end = utc(a.y, a.m + 1, 1);
      const days = new Date(Date.UTC(a.y, a.m + 1, 0)).getUTCDate();
      for (let d = 1; d <= days; d++) {
        const dd = norm(a.y, a.m, d);
        buckets.push({ start: utc(a.y, a.m, d), end: utc(a.y, a.m, d + 1), tick: String(d), tickShow: d === 1 || d % 5 === 0, label: `${WD[dd.wd]}, ${d}. ${MON[a.m]}` });
      }
      label = `${MON[a.m]} ${a.y}`;
      sub = 'Tage';
    } else {
      start = utc(a.y, 0, 1); end = utc(a.y + 1, 0, 1);
      for (let m = 0; m < 12; m++) buckets.push({ start: utc(a.y, m, 1), end: utc(a.y, m + 1, 1), tick: MON3[m], tickShow: true, label: `${MON[m]} ${a.y}` });
      label = `Jahr ${a.y}`;
      sub = 'Monate';
    }
    const running = start <= NOW && NOW < end;
    for (const b of buckets) {
      b.future = b.start >= NOW;
      b.nodata = b.end <= START;
      b.totals = b.future || b.nodata ? null : totals(Math.max(b.start, START), b.end);
      b.gap = !b.future && hasGap(b.start, b.end);
    }
    return { unit, anchor: a, start, end, label, sub, running, buckets };
  }

  function shift(unit, a, dir) {
    if (unit === 'day') return norm(a.y, a.m, a.d + dir);
    if (unit === 'week') return norm(a.y, a.m, a.d + 7 * dir);
    if (unit === 'month') return norm(a.y, a.m + dir, 1);
    return norm(a.y + dir, 0, 1);
  }
  const todayAnchor = () => { const l = local(NOW); return { y: l.y, m: l.m, d: l.d }; };
  const canNext = (unit, a) => period(unit, shift(unit, a, 1)).start <= NOW;
  const canPrev = (unit, a) => period(unit, shift(unit, a, -1)).end > START;

  // Kennzahlen inkl. Vergleich zum Vorzeitraum (bei laufendem Zeitraum gleiche Spanne)
  function summary(p) {
    const cur = totals(Math.max(p.start, START), p.end);
    const prevP = period(p.unit, shift(p.unit, p.anchor, -1));
    let prev = null;
    if (prevP.start >= START) {
      const span = p.running ? Math.min(NOW - p.start, prevP.end - prevP.start) : prevP.end - prevP.start;
      prev = totals(prevP.start, prevP.start + span);
    }
    const pct = (k) => (cur && prev && prev[k] > 0.5 ? (cur[k] / prev[k] - 1) * 100 : null);
    return { cur, prev, pctEinspeisung: pct('einspeisung'), pctBezug: pct('bezug'), baseLoad: baseLoad(Math.max(p.start, START), p.end), prevLabel: prevP.label, firstData: START };
  }

  // ---------- Formatierung ----------
  const nf = (d) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
  function energy(kwh) {
    if (kwh == null) return { v: '–', u: '' };
    const a = Math.abs(kwh);
    if (a >= 1000) return { v: nf(a >= 100000 ? 0 : a >= 10000 ? 1 : 2).format(kwh / 1000), u: 'MWh' };
    return { v: nf(a < 10 ? 1 : 0).format(kwh), u: 'kWh' };
  }
  const energyStr = kwh => { const e = energy(kwh); return `${e.v}\u00a0${e.u}`.trim(); };
  const power = kw => `${nf(kw < 10 ? 1 : 0).format(kw)}\u00a0kW`;
  const pctStr = p => (p == null ? null : `${p >= 0 ? '+' : '−'}${nf(0).format(Math.abs(p))} %`);
  const num = (v, d = 0) => nf(d).format(v);
  const eur = v => `${nf(0).format(v)}\u00a0€`;

  // ---------- Diagramm: gestapelte Balken ----------
  const SVGNS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, parent) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent && parent.appendChild(e); return e; };

  function barPath(x, y0, w, h, r, up) {
    if (h <= 0) return '';
    r = Math.min(r, h, w / 2);
    if (up) { const y = y0 - h; return `M${x},${y0} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y0} Z`; }
    const y = y0 + h; return `M${x},${y0} V${y - r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y - r} V${y0} Z`;
  }
  function niceStep(max, ticks) {
    const raw = max / ticks, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }

  // opts: { height, selected, onSelect(i), barRadius, showGrid }
  function renderBars(container, p, opts = {}) {
    container.innerHTML = '';
    const W = Math.max(280, container.clientWidth), H = opts.height || 260;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'hw-chart', role: 'img', 'aria-label': `Verlauf ${p.label}` }, container);
    const vals = p.buckets.map(b => b.totals || { voll: 0, ueber: 0, bezug: 0 });
    let maxUp = Math.max(...vals.map(v => v.voll + v.ueber), 0.001);
    let maxDown = Math.max(...vals.map(v => v.bezug), 0.001);
    const step = niceStep(Math.max(maxUp, maxDown), 3);
    maxUp = Math.ceil(maxUp / step) * step; maxDown = Math.max(step, Math.ceil(maxDown / step) * step);
    const padL = 46, padR = 8, padT = 24, padB = 26;
    const plotH = H - padT - padB;
    const scale = plotH / (maxUp + maxDown);
    const y0 = padT + maxUp * scale;
    const band = (W - padL - padR) / p.buckets.length;
    const bw = Math.max(3, Math.min(band * 0.68, 46));
    const unit = energy(step).u;
    const div = unit === 'MWh' ? 1000 : 1;
    const g = el('g', { class: 'hw-grid' }, svg);
    for (let v = -maxDown; v <= maxUp + 1e-9; v += step) {
      const y = y0 - v * scale;
      el('line', { x1: padL, x2: W - padR, y1: y, y2: y, class: v === 0 ? 'hw-zero' : 'hw-gridline' }, g);
      const t = el('text', { x: padL - 6, y: y + 4, 'text-anchor': 'end', class: 'hw-axis' }, g);
      t.textContent = v === 0 ? '0' : nf(step / div < 1 ? 1 : 0).format(Math.abs(v) / div);
    }
    const ut = el('text', { x: 4, y: 12, 'text-anchor': 'start', class: 'hw-axis hw-unit' }, g);
    ut.textContent = unit;
    const r = opts.barRadius ?? 4, gap = 2;
    p.buckets.forEach((b, i) => {
      const x = padL + i * band + (band - bw) / 2;
      const grp = el('g', { class: 'hw-band' + (opts.selected === i ? ' is-selected' : '') + (b.future ? ' is-future' : '') }, svg);
      el('rect', { x: padL + i * band, y: padT, width: band, height: plotH, class: 'hw-hit' }, grp);
      if (b.totals) {
        const hV = b.totals.voll * scale, hU = b.totals.ueber * scale, hB = b.totals.bezug * scale;
        if (hV > 0.3) el('path', { d: barPath(x, y0 - 1, bw, Math.max(0, hV - 1), hU > 0.3 ? 0 : r, true), class: 'hw-voll' }, grp);
        if (hU > 0.3) el('path', { d: barPath(x, y0 - (hV > 0.3 ? hV + gap : 1), bw, Math.max(0, hU - (hV > 0.3 ? gap : 1)), r, true), class: 'hw-ueber' }, grp);
        if (hB > 0.3) el('path', { d: barPath(x, y0 + 1, bw, Math.max(0, hB - 1), r, false), class: 'hw-bezug' }, grp);
        if (b.gap) { const c = el('text', { x: x + bw / 2, y: y0 - Math.max(hV + hU, 0) - 5, 'text-anchor': 'middle', class: 'hw-gapmark' }, grp); c.textContent = '≈'; }
      }
      if (b.tickShow) { const t = el('text', { x: padL + i * band + band / 2, y: H - 8, 'text-anchor': 'middle', class: 'hw-axis' }, grp); t.textContent = b.tick; }
      if (!b.future && !b.nodata) {
        grp.style.cursor = 'pointer';
        grp.addEventListener('click', () => opts.onSelect && opts.onSelect(i));
      }
    });
    return svg;
  }

  // ---------- Akku-Simulation ----------
  // Akku hinter Zähler 1: lädt aus Überschuss, deckt Bezug. Rechnet auf 5-Minuten-Werten.
  function simulate({ cap, power, eff, from, to }) {
    const i0 = idx(from), i1 = idx(to);
    const se = Math.sqrt(eff), pStep = power / 12;
    let soc = 0, charged = 0, discharged = 0;
    for (let i = i0; i < i1; i++) {
      const out = z1out[i];
      if (out > 0) {
        const c = Math.min(out, pStep, (cap - soc) / se);
        if (c > 0) { soc += c * se; charged += c; }
      } else {
        const need = z1in[i];
        if (need > 0 && soc > 0) {
          const d = Math.min(need, pStep, soc * se);
          soc -= d / se; discharged += d;
        }
      }
    }
    return { charged, discharged, cycles: cap ? discharged / cap : 0 };
  }

  // params: { cap, power, eff, price (ct), feedin (ct), costPerKwh (€), shortData }
  function akku(params) {
    const days = params.shortData ? 47 : 365;
    const from = Math.max(START, NOW - days * DAY), to = NOW;
    const actualDays = (to - from) / DAY;
    const full = actualDays >= 364.9;
    const base = totals(from, to);
    const econ = (s, cap) => {
      const eurSaved = (s.discharged * params.price - s.charged * params.feedin) / 100;
      const invest = cap * params.costPerKwh;
      const perYear = full ? eurSaved : null;
      return { eurSaved, invest, payback: perYear && perYear > 0 ? invest / perYear : null };
    };
    const sel = simulate({ cap: params.cap, power: params.power, eff: params.eff, from, to });
    const ratio = params.power / params.cap;
    const curve = [];
    for (let cap = 10; cap <= 200; cap += 10) {
      const s = simulate({ cap, power: cap * ratio, eff: params.eff, from, to });
      curve.push({ cap, ...s, ...econ(s, cap) });
    }
    return { from, to, days: actualDays, full, base, sel: { ...sel, ...econ(sel, params.cap) }, curve };
  }

  // ---------- Diagramm: Akku-Kurve (eine Reihe) ----------
  function renderCurve(container, res, selCap, opts = {}) {
    container.innerHTML = '';
    const W = Math.max(280, container.clientWidth), H = opts.height || 220;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'hw-curve', role: 'img', 'aria-label': 'Ersparnis nach Akkugröße' }, container);
    const pts = res.curve.map(c => ({ x: c.cap, y: c.eurSaved }));
    const maxY = Math.max(...pts.map(p => p.y), 1);
    const step = niceStep(maxY, 4), top = Math.ceil(maxY / step) * step;
    const padL = 52, padR = 12, padT = 24, padB = 30;
    const sx = x => padL + (x - 10) / 190 * (W - padL - padR);
    const sy = y => padT + (1 - y / top) * (H - padT - padB);
    for (let v = 0; v <= top + 1e-9; v += step) {
      el('line', { x1: padL, x2: W - padR, y1: sy(v), y2: sy(v), class: v === 0 ? 'hw-zero' : 'hw-gridline' }, svg);
      const t = el('text', { x: padL - 6, y: sy(v) + 4, 'text-anchor': 'end', class: 'hw-axis' }, svg); t.textContent = num(v);
    }
    const u = el('text', { x: 4, y: 12, 'text-anchor': 'start', class: 'hw-axis hw-unit' }, svg); u.textContent = '€';
    [10, 50, 100, 150, 200].forEach(c => { const t = el('text', { x: sx(c), y: H - 8, 'text-anchor': c === 200 ? 'end' : 'middle', class: 'hw-axis' }, svg); t.textContent = c + (c === 200 ? ' kWh' : ''); });
    el('path', { d: pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x)},${sy(p.y)}`).join(' '), class: 'hw-curveline' }, svg);
    // markierte Auswahl
    const selPt = res.curve.reduce((a, c) => (Math.abs(c.cap - selCap) < Math.abs(a.cap - selCap) ? c : a));
    const selY = res.sel.eurSaved;
    el('line', { x1: sx(selCap), x2: sx(selCap), y1: padT, y2: H - padB, class: 'hw-selline' }, svg);
    el('circle', { cx: sx(Math.min(200, Math.max(10, selCap))), cy: sy(Math.max(0, selY)), r: 6, class: 'hw-seldot' }, svg);
    // Hover-Tooltip
    const tip = document.createElement('div'); tip.className = 'hw-tip'; tip.hidden = true; container.style.position = 'relative'; container.appendChild(tip);
    const hit = el('rect', { x: padL, y: padT, width: W - padL - padR, height: H - padT - padB, fill: 'transparent' }, svg);
    const cross = el('line', { y1: padT, y2: H - padB, class: 'hw-cross', visibility: 'hidden' }, svg);
    const move = ev => {
      const rect = svg.getBoundingClientRect();
      const cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      const cap = Math.round(((cx - padL) / (W - padL - padR) * 190 + 10) / 10) * 10;
      const c = res.curve.find(q => q.cap === Math.min(200, Math.max(10, cap)));
      if (!c) return;
      cross.setAttribute('x1', sx(c.cap)); cross.setAttribute('x2', sx(c.cap)); cross.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.innerHTML = `<b>${c.cap} kWh</b><br>${eur(c.eurSaved)} gespart${res.full ? ' / Jahr' : ''}<br>${energyStr(c.discharged)} aus dem Akku` + (c.payback ? `<br>Amortisation ${num(c.payback, 1)} Jahre` : '');
      const left = Math.min(W - 170, Math.max(0, sx(c.cap) + 10));
      tip.style.left = left + 'px'; tip.style.top = '8px';
    };
    hit.addEventListener('mousemove', move); hit.addEventListener('touchstart', move, { passive: true }); hit.addEventListener('touchmove', move, { passive: true });
    hit.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
    return selPt;
  }

  const DEFAULTS = { cap: 50, power: 25, eff: 0.9, price: 28, feedin: 7.5, costPerKwh: 450 };

  function dateStr(ts) { const l = local(ts); return `${pad(l.d)}.${pad(l.m + 1)}.${l.y}`; }

  return { NOW, START, local, period, shift, todayAnchor, canNext, canPrev, summary, live, meters, energy, energyStr, power, pctStr, num, eur, renderBars, renderCurve, akku, DEFAULTS, dateStr };
})();
