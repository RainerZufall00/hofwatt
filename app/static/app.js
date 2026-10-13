// Hofwatt – Übersicht, Live-Werte, Diagramm. Alle Daten kommen aus /api/*, gerechnet wird im Backend.
const HW = (() => {
  // ---------- Formatierung ----------
  const nf = d => new Intl.NumberFormat('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
  const num = (v, d = 0) => nf(d).format(v);
  function energy(kwh) {
    if (kwh == null) return { v: '–', u: '' };
    const a = Math.abs(kwh);
    if (a >= 1000) return { v: nf(a >= 100000 ? 0 : a >= 10000 ? 1 : 2).format(kwh / 1000), u: 'MWh' };
    return { v: nf(a < 10 ? 1 : 0).format(kwh), u: 'kWh' };
  }
  const energyStr = kwh => { const e = energy(kwh); return e.u ? `${e.v} ${e.u}` : e.v; };
  const power = kw => `${nf(kw < 10 ? 1 : 0).format(kw)} kW`;
  const eur = v => `${nf(0).format(v)} €`;
  const dateStr = ts => new Date(ts * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
  const timeStr = ts => new Date(ts * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

  async function api(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `Fehler ${r.status}`);
    return r.json();
  }

  // ---------- SVG-Helfer ----------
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

  // Gestapelte Balken: Einspeisung (Voll + Überschuss) nach oben, Netzbezug nach unten
  function renderBars(container, buckets, opts = {}) {
    container.innerHTML = '';
    const W = Math.max(280, container.clientWidth), H = opts.height || 260;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'hw-chart', role: 'img', 'aria-label': opts.label || 'Verlauf' }, container);
    let maxUp = Math.max(0.001, ...buckets.map(b => (b.voll || 0) + (b.ueber || 0)));
    let maxDown = Math.max(0.001, ...buckets.map(b => b.bezug || 0));
    const step = niceStep(Math.max(maxUp, maxDown), 3);
    maxUp = Math.max(step, Math.ceil(maxUp / step) * step); maxDown = Math.max(step, Math.ceil(maxDown / step) * step);
    const padL = 46, padR = 8, padT = 24, padB = 26;
    const plotH = H - padT - padB;
    const scale = plotH / (maxUp + maxDown);
    const y0 = padT + maxUp * scale;
    const band = (W - padL - padR) / buckets.length;
    const bw = Math.max(3, Math.min(band * 0.68, 46));
    const unit = energy(step).u, div = unit === 'MWh' ? 1000 : 1;
    const g = el('g', {}, svg);
    for (let v = -maxDown; v <= maxUp + 1e-9; v += step) {
      const y = y0 - v * scale;
      el('line', { x1: padL, x2: W - padR, y1: y, y2: y, class: Math.abs(v) < 1e-9 ? 'hw-zero' : 'hw-gridline' }, g);
      el('text', { x: padL - 6, y: y + 4, 'text-anchor': 'end', class: 'hw-axis' }, g).textContent = Math.abs(v) < 1e-9 ? '0' : nf(step / div < 1 ? 1 : 0).format(Math.abs(v) / div);
    }
    el('text', { x: 4, y: 12, class: 'hw-axis hw-unit' }, g).textContent = unit;
    const r = 4, gap = 2;
    buckets.forEach((b, i) => {
      const x = padL + i * band + (band - bw) / 2;
      const grp = el('g', { class: 'hw-band' + (opts.selected === i ? ' is-selected' : '') + (b.future ? ' is-future' : '') }, svg);
      el('rect', { x: padL + i * band, y: padT, width: band, height: plotH, class: 'hw-hit' }, grp);
      if (!b.future && !b.nodata) {
        const hV = (b.voll || 0) * scale, hU = (b.ueber || 0) * scale, hB = (b.bezug || 0) * scale;
        if (hV > 0.3) el('path', { d: barPath(x, y0 - 1, bw, Math.max(0, hV - 1), hU > 0.3 ? 0 : r, true), class: 'hw-voll' }, grp);
        if (hU > 0.3) el('path', { d: barPath(x, y0 - (hV > 0.3 ? hV + gap : 1), bw, Math.max(0, hU - (hV > 0.3 ? gap : 1)), r, true), class: 'hw-ueber' }, grp);
        if (hB > 0.3) el('path', { d: barPath(x, y0 + 1, bw, Math.max(0, hB - 1), r, false), class: 'hw-bezug' }, grp);
        if (b.estimated) el('text', { x: x + bw / 2, y: y0 - hV - hU - 5, 'text-anchor': 'middle', class: 'hw-gapmark' }, grp).textContent = '≈';
        grp.style.cursor = 'pointer';
        grp.addEventListener('click', () => opts.onSelect && opts.onSelect(i));
      }
      if (b.tick_show) el('text', { x: padL + i * band + band / 2, y: H - 8, 'text-anchor': 'middle', class: 'hw-axis' }, grp).textContent = b.tick;
    });
  }

  return { num, energy, energyStr, power, eur, dateStr, timeStr, api, el, niceStep, renderBars };
})();

// ---------- Übersicht ----------
(() => {
  const $ = id => document.getElementById(id);
  const st = { unit: 'day', date: null, data: null, selected: null, view: location.hash === '#akku' ? 'akku' : 'uebersicht', live: null, clockSkew: 0 };
  const big = kwh => { const e = HW.energy(kwh); return e.u ? `${e.v}<small>${e.u}</small>` : e.v; };
  let loadSeq = 0;

  async function load() {
    const seq = ++loadSeq;
    document.body.classList.add('loading');
    try {
      const q = new URLSearchParams({ unit: st.unit, ...(st.date ? { date: st.date } : {}) });
      const data = await HW.api(`/api/overview?${q}`);
      if (seq !== loadSeq) return;
      st.data = data; st.date = data.date;
      render();
      hideBanner('overview');
    } catch (e) {
      showBanner('overview', `Daten konnten nicht geladen werden: ${e.message}`);
    } finally {
      if (seq === loadSeq) document.body.classList.remove('loading');
    }
  }

  function render() {
    const d = st.data;
    if (!d) return;
    document.querySelectorAll('[data-unit]').forEach(b => { const on = b.dataset.unit === st.unit; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', on); });
    document.querySelector('[data-nav=prev]').disabled = !d.prev_date;
    document.querySelector('[data-nav=next]').disabled = !d.next_date;
    $('period-label').textContent = d.label;
    const t = d.totals;
    $('t-ein').innerHTML = big(t.einspeisung);
    $('t-voll').innerHTML = big(t.voll);
    $('t-ueber').innerHTML = big(t.ueber);
    $('t-bezug').innerHTML = big(t.bezug);
    $('t-bezugsub').textContent = t.bezug_z2 > 0.05 ? `Zähler 1 + ${HW.energyStr(t.bezug_z2)} Standby Z2` : 'Zähler 1 + 2';
    $('t-base').innerHTML = d.base_load_kw != null ? `${HW.num(d.base_load_kw, 1)}<small>kW</small>` : '–';
    const tot = t.einspeisung || 0;
    $('t-split').innerHTML = tot ? `<div style="flex:${(t.voll || 0) / tot};background:var(--c-voll)"></div><div style="flex:${(t.ueber || 0) / tot};background:var(--c-ueber)"></div>` : '';
    $('t-splitlbl').textContent = tot ? `${HW.num((t.voll || 0) / tot * 100)} % Volleinspeisung · ${HW.num((t.ueber || 0) / tot * 100)} % Überschuss` : 'Keine Daten in diesem Zeitraum';
    const badge = $('t-pct');
    badge.textContent = d.compare.text;
    badge.className = 'badge' + (d.compare.pct == null ? ' none' : d.compare.pct < 0 ? ' down' : '');

    renderChart();
    $('foot').textContent = d.first_data ? `Daten seit ${HW.dateStr(d.first_data)} · Hofwatt` : 'Noch keine Daten vorhanden';
  }

  function renderChart() {
    const d = st.data;
    if (!d || st.view !== 'uebersicht') return;
    HW.renderBars($('chart'), d.buckets, {
      height: window.innerWidth < 600 ? 230 : 280, selected: st.selected, label: `Verlauf ${d.label}`,
      onSelect: i => { st.selected = st.selected === i ? null : i; renderChart(); },
    });
    const b = st.selected != null ? d.buckets[st.selected] : null;
    $('detail').innerHTML = b && !b.nodata
      ? `<h3>${b.label}</h3>` + [
          ['voll', 'Volleinspeisung', b.voll, ''],
          ['ueber', 'Überschuss eingespeist', b.ueber, ''],
          ['bezug', 'Aus dem Netz bezogen', b.bezug, b.bezug_z2 > 0.05 ? `davon ${HW.energyStr(b.bezug_z2)} Standby Volleinspeisung` : ''],
        ].map(([c, l, v, s]) => `<div class="drow"><span class="sw ${c}"></span>${l}${s ? ` <span class="s">(${s})</span>` : ''}<span class="v">${HW.energyStr(v)}</span></div>`).join('')
        + (b.estimated ? '<div class="gapnote">≈ enthält eine Schätzung: Der Lesekopf hatte in diesem Zeitraum keine Verbindung, die Werte sind gleichmäßig verteilt. Die Summe stimmt.</div>' : '')
      : '<span class="hint">Auf einen Balken tippen, um die genauen Werte zu sehen. ≈ markiert Zeiträume mit geschätzten Werten.</span>';
  }

  // ---------- Live ----------
  async function loadLive() {
    try {
      const l = await HW.api('/api/live');
      st.live = l;
      st.clockSkew = Date.now() / 1000 - l.now;
      $('live').hidden = !l.power;
      if (l.power) { $('live-ein').textContent = HW.power(l.power.einspeisung_kw); $('live-bez').textContent = HW.power(l.power.bezug_kw); }
      const factors = [...new Set(l.meters.map(m => m.faktor))];
      $('factor-note').textContent = factors.length === 1 ? `mit Faktor ×${HW.num(factors[0])} umgerechnet` : 'mit Wandlerfaktor umgerechnet';
      const rows = [];
      for (const m of l.meters) {
        const name = m.zaehler === 'z1' ? 'Zähler 1' : 'Zähler 2';
        const parts = m.zaehler === 'z1' ? [['bezug_kwh', 'Bezug aus dem Netz'], ['einspeisung_kwh', 'Überschuss eingespeist']] : [['einspeisung_kwh', 'Volleinspeisung'], ['bezug_kwh', 'Bezug (Standby)']];
        for (const [k, what] of parts) {
          if (m[k] == null) continue;
          rows.push(`<tr><td>${name}<span class="what">${what}</span></td><td class="n">${HW.num(m[k], 1)} kWh<span class="raw">Display: ${HW.num(m[k + '_roh'], 1)} kWh × ${HW.num(m.faktor)}</span></td></tr>`);
        }
      }
      $('meters').innerHTML = rows.join('') || '<tr><td>Noch keine Zählerstände empfangen.</td></tr>';
      if (l.stale.length) {
        const names = l.stale.map(z => (z === 'z1' ? 'Zähler 1' : 'Zähler 2')).join(' und ');
        const since = l.meters.filter(m => l.stale.includes(m.zaehler) && m.last_seen).map(m => m.last_seen);
        showBanner('live', `${names} ${l.stale.length > 1 ? 'senden' : 'sendet'} gerade keine Daten${since.length ? ` (zuletzt ${HW.timeStr(Math.min(...since))} Uhr)` : ''}. Lesekopf und WLAN prüfen.`);
      } else hideBanner('live');
      tickAgo();
    } catch (e) {
      showBanner('live', `Live-Werte nicht erreichbar: ${e.message}`);
    }
  }
  function tickAgo() {
    const l = st.live, a = $('ago');
    if (!l || !l.updated_at) { a.textContent = 'Noch keine Daten'; return; }
    const age = Math.max(0, Math.round(Date.now() / 1000 - st.clockSkew - l.updated_at));
    a.textContent = age < 120 ? `Zuletzt aktualisiert vor ${age} s` : age < 7200 ? `Zuletzt aktualisiert vor ${Math.round(age / 60)} min` : `Letzte Daten: ${HW.dateStr(l.updated_at)}, ${HW.timeStr(l.updated_at)} Uhr`;
    a.classList.toggle('old', age > 300);
  }

  // ---------- Hinweise ----------
  const banners = {};
  function showBanner(k, text) { banners[k] = text; updateBanner(); }
  function hideBanner(k) { delete banners[k]; updateBanner(); }
  function updateBanner() { const t = Object.values(banners); $('banner').hidden = !t.length; $('banner').textContent = t.join(' '); }

  // ---------- Ansichten & Bedienung ----------
  function setView(v) {
    st.view = v;
    document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('is-active', b.dataset.view === v));
    document.querySelectorAll('[data-pane]').forEach(p => (p.hidden = p.dataset.pane !== v));
    history.replaceState(null, '', v === 'akku' ? '#akku' : location.pathname);
    if (v === 'akku') window.HWAkku.show(document.getElementById('akku'));
    else renderChart();
  }
  document.addEventListener('click', e => {
    const u = e.target.closest('[data-unit]');
    if (u) { st.unit = u.dataset.unit; st.selected = null; load(); return; }
    const n = e.target.closest('[data-nav]');
    if (n && !n.disabled && st.data) { st.date = n.dataset.nav === 'next' ? st.data.next_date : st.data.prev_date; st.selected = null; load(); return; }
    const v = e.target.closest('[data-view]');
    if (v) { setView(v.dataset.view); window.scrollTo(0, 0); }
  });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderChart, 100); });

  // erst starten, wenn auch akku.js geladen ist
  document.addEventListener('DOMContentLoaded', () => { setView(st.view); load(); loadLive(); });
  setInterval(loadLive, 10000);
  setInterval(tickAgo, 1000);
  setInterval(() => { if (st.view === 'uebersicht' && st.data && st.data.running && !document.hidden) load(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadLive(); if (st.data && st.data.running) load(); } });
})();
