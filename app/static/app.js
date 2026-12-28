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
  const eur = v => `${nf(0).format(v)} €`;
  const dateStr = ts => new Date(ts * 1000).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' });
  const timeStr = ts => new Date(ts * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

  async function api(path) {
    let r;
    try { r = await fetch(path); } catch { throw new Error('Keine Verbindung zu Hofwatt – WLAN oder VPN prüfen.'); }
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

  const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  return { num, energy, energyStr, eur, dateStr, timeStr, api, el, niceStep, renderBars, esc };
})();

// ---------- Übersicht ----------
const VIEWS = { '#akku': 'akku', '#einstellungen': 'einstellungen' };
(() => {
  const $ = id => document.getElementById(id);
  const st = { unit: 'day', date: null, data: null, selected: null, view: VIEWS[location.hash] || 'uebersicht', live: null, clockSkew: 0 };
  const METER = { z1: 'Zähler 1', z2: 'Zähler 2' };
  const big = kwh => { const e = HW.energy(kwh); return e.u ? `${e.v}<small>${e.u}</small>` : e.v; };
  let loadSeq = 0;

  async function load(quiet = false) { // quiet: Aktualisierung im Hintergrund, ohne Ausgrauen
    const seq = ++loadSeq;
    if (!quiet) document.body.classList.add('loading');
    try {
      const q = new URLSearchParams({ unit: st.unit, ...(st.date ? { date: st.date } : {}) });
      const data = await HW.api(`api/overview?${q}`);
      if (seq !== loadSeq) return;
      st.data = data;
      // „Heute“ nicht als festes Datum merken, sonst bleibt die Übersicht nach Mitternacht auf gestern stehen
      st.date = data.running && (!st.date || st.unit === 'day') ? null : data.date;
      render();
      hideBanner('overview');
    } catch (e) {
      showBanner('overview', e.message);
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
    document.querySelector('[data-nav=today]').hidden = d.running;
    $('period-label').querySelector('.long').textContent = d.label;
    $('period-label').querySelector('.short').textContent = d.label_short;
    const t = d.totals, single = d.zaehler.length === 1;
    document.body.dataset.zaehler = single ? d.zaehler[0] : 'beide'; // blendet aus, was zum abgeschalteten Zähler gehört
    $('t-ein').innerHTML = big(t.einspeisung);
    $('t-voll').innerHTML = big(t.voll);
    $('t-ueber').innerHTML = big(t.ueber);
    $('t-bezug').innerHTML = big(t.bezug);
    $('t-bezugsub').textContent = single ? METER[d.zaehler[0]] : t.bezug_z2 > 0.05 ? `Zähler 1 + ${HW.energyStr(t.bezug_z2)} Standby Z2` : 'Zähler 1 + 2';
    $('t-base').innerHTML = d.base_load_kw != null ? `${HW.num(d.base_load_kw, 1)}<small>kW</small>` : '–';
    const tot = t.einspeisung || 0;
    $('t-split').innerHTML = tot ? `<div style="flex:${(t.voll || 0) / tot};background:var(--c-voll)"></div><div style="flex:${(t.ueber || 0) / tot};background:var(--c-ueber)"></div>` : '';
    $('t-splitlbl').textContent = tot && single ? '' : tot ? `${HW.num((t.voll || 0) / tot * 100)} % Volleinspeisung · ${HW.num((t.ueber || 0) / tot * 100)} % Überschuss` : 'Keine Daten in diesem Zeitraum';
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
          ['bezug', 'Aus dem Netz bezogen', b.bezug, d.zaehler.length > 1 && b.bezug_z2 > 0.05 ? `davon ${HW.energyStr(b.bezug_z2)} Standby Volleinspeisung` : ''],
        ].filter(([c]) => c === 'bezug' || d.zaehler.includes(c === 'voll' ? 'z2' : 'z1')).map(([c, l, v, s]) => `<div class="drow"><span class="sw ${c}"></span>${l}${s ? ` <span class="s">(${s})</span>` : ''}<span class="v">${HW.energyStr(v)}</span></div>`).join('')
        + (b.estimated ? '<div class="gapnote">≈ enthält eine Schätzung: Der Lesekopf hatte in diesem Zeitraum keine Verbindung, die Werte sind gleichmäßig verteilt. Die Summe stimmt.</div>' : '')
      : '<span class="hint">Auf einen Balken tippen, um die genauen Werte zu sehen. ≈ markiert Zeiträume mit geschätzten Werten.</span>';
  }

  // ---------- Live: Energiefluss je Zähler, Punkte laufen in Stromrichtung und umso schneller, je mehr fließt ----------
  const ICON = {
    z1: '<path d="M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-5.5h4V20"/>',
    z2: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>',
    netz: '<path d="M8 21 11 3h2l3 18M5 8h14M6.5 12.5h11M9.2 14l5.8 4.5M14.8 14 9 18.5"/>',
  };
  const PLACE = { z1: 'Hof', z2: 'Volleinspeisung' };
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const kwStr = kw => HW.num(kw, kw < 10 ? 2 : kw < 100 ? 1 : 0);
  const node = (icon, label, cls) => `<div class="fl-node ${cls}"><span><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[icon]}</svg></span>${label}</div>`;

  function renderFlow(meters) {
    const box = $('flow'), key = meters.map(m => m.zaehler).join();
    if (box.dataset.key !== key) { // nur bei anderer Zählerauswahl neu aufbauen, sonst würde die Animation springen
      if (meters.every(m => m.kw == null)) { box.hidden = true; return; } // Zähler ohne PIN gibt keine Leistung aus
      box.dataset.key = key;
      box.innerHTML = meters.map(({ zaehler: z }) => `<div class="fl-row" data-flow="${z}">${node(z, PLACE[z], 'fl-home')}
        <div class="fl-mid"><div class="fl-val"><b>–</b><small>kW</small></div>
          <svg class="fl-track" aria-hidden="true"><line x1="6" x2="100%" y1="8" y2="8"/><line class="fl-dots" x1="6" x2="100%" y1="8" y2="8"/></svg>
          <div class="fl-what"></div></div>${node('netz', 'Netz', 'fl-grid')}</div>`).join('');
    }
    box.hidden = false;
    for (const m of meters) {
      const row = box.querySelector(`[data-flow=${m.zaehler}]`), kw = Math.abs(m.kw ?? 0);
      const dir = m.kw == null || kw < 0.005 ? 'off' : m.kw > 0 ? 'in' : 'out';
      row.dataset.dir = dir;
      row.querySelector('.fl-what').textContent = m.kw == null ? 'keine aktuellen Werte' : dir === 'off' ? 'gerade fließt kein Strom'
        : dir === 'out' ? 'Einspeisung ins Netz' : m.zaehler === 'z1' ? 'Verbrauch aus dem Netz' : 'Standby aus dem Netz';
      for (const a of row.querySelector('.fl-dots').getAnimations()) a.playbackRate = 0.4 + 1.1 * Math.min(2, Math.log10(1 + kw));
      countTo(row.querySelector('.fl-val b'), m.kw == null ? null : kw);
    }
  }
  function countTo(b, to) { // Zahl zum neuen Wert hochzählen lassen
    const from = b._kw, run = (b._run = (b._run || 0) + 1);
    b._kw = to;
    if (to == null) { b.textContent = '–'; return; }
    if (from == null || from === to || calm.matches || document.hidden) { b.textContent = kwStr(to); return; }
    const t0 = performance.now();
    requestAnimationFrame(function step(t) {
      if (b._run !== run) return;
      const p = Math.min(1, Math.max(0, (t - t0) / 900));
      b.textContent = kwStr(from + (to - from) * (1 - (1 - p) ** 3));
      if (p < 1) requestAnimationFrame(step);
    });
  }

  async function loadLive() {
    try {
      const l = await HW.api('api/live');
      st.live = l;
      st.clockSkew = Date.now() / 1000 - l.now;
      renderFlow(l.meters);
      const factors = [...new Set(l.meters.map(m => m.faktor))];
      $('factor-note').textContent = factors.length === 1 ? `mit Faktor ×${HW.num(factors[0])} umgerechnet` : 'mit Wandlerfaktor umgerechnet';
      const rows = [];
      for (const m of l.meters) {
        const name = METER[m.zaehler];
        const parts = m.zaehler === 'z1' ? [['bezug_kwh', 'Bezug aus dem Netz'], ['einspeisung_kwh', 'Überschuss eingespeist']] : [['einspeisung_kwh', 'Volleinspeisung'], ['bezug_kwh', 'Bezug (Standby)']];
        for (const [k, what] of parts) {
          if (m[k] == null) continue;
          rows.push(`<tr><td>${name}<span class="what">${what}</span></td><td class="n">${HW.num(m[k], 1)} kWh<span class="raw">Display: ${HW.num(m[k + '_roh'], 1)} kWh × ${HW.num(m.faktor)}</span></td></tr>`);
        }
      }
      $('meters').innerHTML = rows.join('') || '<tr><td>Noch keine Zählerstände empfangen.</td></tr>';
      if (l.stale.length) {
        const names = l.stale.map(z => METER[z]).join(' und ');
        const since = l.meters.filter(m => l.stale.includes(m.zaehler) && m.last_seen).map(m => m.last_seen);
        showBanner('live', `${names} ${l.stale.length > 1 ? 'senden' : 'sendet'} gerade keine Daten${since.length ? ` (zuletzt ${HW.timeStr(Math.min(...since))} Uhr)` : ''}. Lesekopf und WLAN prüfen.`);
      } else hideBanner('live');
      renderAlerts(l.alerts);
      if (l.rejected && l.rejected.length) {
        const names = l.rejected.map(z => METER[z]).join(' und ');
        showBanner('rejected', `Die neuen Werte von ${names} passen nicht zum bisherigen Zählerstand und werden nicht mitgezählt. Wurde der Zähler getauscht? Dann den Tausch unter „Einstellungen“ eintragen (Anleitung: ZAEHLERWECHSEL.md).`);
      } else hideBanner('rejected');
      tickAgo();
    } catch (e) {
      if (!banners.overview) showBanner('live', e.message);
    }
  }
  function tickAgo() {
    const l = st.live, a = $('ago');
    if (!l || !l.updated_at) { a.textContent = 'Noch keine Daten'; return; }
    const age = Math.max(0, Math.round(Date.now() / 1000 - st.clockSkew - l.updated_at));
    a.textContent = age < 120 ? `Zuletzt aktualisiert vor ${age} s` : age < 7200 ? `Zuletzt aktualisiert vor ${Math.round(age / 60)} min` : `Letzte Daten: ${HW.dateStr(l.updated_at)}, ${HW.timeStr(l.updated_at)} Uhr`;
    a.classList.toggle('old', age > 300);
  }

  // ---------- Auffälligkeiten (Wechselrichter, Grundlast) – ausblendbar, bis sich etwas ändert ----------
  const HIDDEN = 'hofwatt-hidden-alerts';
  const hidden = () => { try { return JSON.parse(localStorage.getItem(HIDDEN)) || []; } catch { return []; } };
  const alertKey = a => `${a.id}:${a.since}`;
  let lastAlerts = null;
  function renderAlerts(res) {
    lastAlerts = res;
    const items = res && res.active ? res.items.filter(a => !hidden().includes(alertKey(a))) : [];
    $('alerts').hidden = !items.length;
    $('alerts').innerHTML = items.map(a => `<div class="alert"><div><b>${a.title}</b><p>${a.text}</p></div>` +
      `<button class="alert-hide" data-hide="${alertKey(a)}" aria-label="Hinweis ausblenden">Ausblenden</button></div>`).join('');
  }
  $('alerts').addEventListener('click', e => {
    const b = e.target.closest('[data-hide]');
    if (!b) return;
    const keep = lastAlerts && lastAlerts.items ? lastAlerts.items.map(alertKey) : [];
    localStorage.setItem(HIDDEN, JSON.stringify([...hidden().filter(k => keep.includes(k)), b.dataset.hide]));
    renderAlerts(lastAlerts);
  });

  // ---------- Hinweise ----------
  const banners = {};
  function showBanner(k, text) { banners[k] = text; updateBanner(); }
  function hideBanner(k) { delete banners[k]; updateBanner(); }
  function updateBanner() { const t = Object.values(banners); $('banner').hidden = !t.length; $('banner').textContent = t.join(' '); }

  // ---------- Ansichten & Bedienung ----------
  function setView(v) {
    if (st.view === 'einstellungen' && v !== 'einstellungen' && !window.HWSettings.canLeave()) { history.replaceState(null, '', '#einstellungen'); return false; }
    st.view = v;
    document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('is-active', b.dataset.view === v));
    document.querySelectorAll('[data-pane]').forEach(p => (p.hidden = p.dataset.pane !== v));
    history.replaceState(null, '', v === 'uebersicht' ? location.pathname : `#${v}`);
    if (v === 'akku') window.HWAkku.show(document.getElementById('akku'));
    else if (v === 'einstellungen') window.HWSettings.show(document.getElementById('einstellungen'));
    else { renderChart(); if (st.live) renderFlow(st.live.meters); } // ausgeblendet verliert die Animation ihr Tempo
    return true;
  }
  window.addEventListener('hashchange', () => { const v = VIEWS[location.hash] || 'uebersicht'; if (v !== st.view) setView(v); });
  document.addEventListener('click', e => {
    const u = e.target.closest('[data-unit]');
    if (u) { st.unit = u.dataset.unit; st.selected = null; load(); return; }
    const n = e.target.closest('[data-nav]');
    if (n && !n.disabled && st.data) {
      st.date = n.dataset.nav === 'today' ? null : n.dataset.nav === 'next' ? st.data.next_date : st.data.prev_date;
      st.selected = null; load(); return;
    }
    const v = e.target.closest('[data-view]');
    if (v) { e.preventDefault(); if (setView(v.dataset.view)) window.scrollTo(0, 0); }
  });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderChart, 100); });

  // ---------- Kalender: Monatsübersicht, Tipp auf einen Tag öffnet die Tagesansicht ----------
  const cal = $('cal'), calGrid = $('cal-grid'), calSel = $('cal-month'), calCache = new Map();
  const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
  const berlinDate = ts => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(ts * 1000));
  const todayStr = () => berlinDate(Date.now() / 1000 - st.clockSkew);
  const pad = n => String(n).padStart(2, '0');
  let calYM = null;

  function calMonths() {
    const [ty, tm] = todayStr().split('-').map(Number);
    const [fy, fm] = (st.data && st.data.first_data ? berlinDate(st.data.first_data) : todayStr()).split('-').map(Number);
    const out = [];
    for (let y = ty, m = tm; y > fy || (y === fy && m >= fm); m === 1 ? (y--, m = 12) : m--) out.push(`${y}-${pad(m)}`);
    return out; // neuester zuerst
  }
  function openCal() {
    const [y, m] = (st.date || todayStr()).split('-').map(Number);
    const months = calMonths();
    calSel.innerHTML = months.map(k => { const [yy, mm] = k.split('-').map(Number); return `<option value="${k}">${MONTHS[mm - 1]} ${yy}</option>`; }).join('');
    calYM = months.includes(`${y}-${pad(m)}`) ? `${y}-${pad(m)}` : months[0];
    cal.showModal();
    renderCal();
  }
  async function renderCal() {
    const key = calYM, months = calMonths(), i = months.indexOf(key);
    calSel.value = key;
    cal.querySelector('[data-cal=next]').disabled = i <= 0;
    cal.querySelector('[data-cal=prev]').disabled = i >= months.length - 1;
    const [y, m] = key.split('-').map(Number);
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const blank = '<span></span>'.repeat(lead);
    if (!calCache.has(key)) calGrid.innerHTML = blank + Array.from({ length: days }, (_, d) => `<button class="cal-day" disabled><b>${d + 1}</b></button>`).join('');
    let d = calCache.get(key);
    if (!d) {
      try { d = await HW.api(`api/overview?unit=month&date=${key}-01`); } catch (e) { calGrid.innerHTML = `<p class="hint">${e.message}</p>`; return; }
      if (!d.running) calCache.set(key, d);
    }
    if (calYM !== key) return;
    const vals = d.buckets.map(b => (b.voll || 0) + (b.ueber || 0));
    const max = Math.max(1, ...vals), today = todayStr();
    calGrid.innerHTML = blank + d.buckets.map((b, i) => {
      const date = `${key}-${pad(i + 1)}`, off = b.future || b.nodata, v = vals[i];
      const cls = ['cal-day', date === today ? 'is-today' : '', st.unit === 'day' && date === (st.date || today) ? 'is-selected' : ''].join(' ');
      const bg = off ? '' : ` style="background:rgb(var(--heat) / ${(0.06 + 0.5 * v / max).toFixed(3)})"`;
      return `<button class="${cls}" data-date="${date}"${off ? ' disabled' : ''}${bg} aria-label="${b.label}${off ? '' : `: ${HW.energyStr(v)} eingespeist`}"><b>${i + 1}</b>${off ? '' : `<small>${HW.num(v)}</small>`}</button>`;
    }).join('');
  }
  $('period-label').addEventListener('click', openCal);
  calSel.addEventListener('change', () => { calYM = calSel.value; renderCal(); });
  cal.addEventListener('click', e => {
    if (e.target === cal) { // Tipp auf den abgedunkelten Hintergrund (außerhalb des Kalenders) schließt
      const r = cal.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) cal.close();
      return;
    }
    const day = e.target.closest('[data-date]');
    if (day && !day.disabled) { st.unit = 'day'; st.date = day.dataset.date; st.selected = null; cal.close(); load(); return; }
    const b = e.target.closest('[data-cal]');
    if (!b || b.disabled) return;
    const months = calMonths(), i = months.indexOf(calYM);
    if (b.dataset.cal === 'close') cal.close();
    else if (b.dataset.cal === 'today') { st.unit = 'day'; st.date = null; st.selected = null; cal.close(); load(); }
    else { calYM = months[b.dataset.cal === 'prev' ? i + 1 : i - 1]; renderCal(); }
  });

  // Wischen nach links/rechts blättert durch die Zeiträume (Handy/Tablet)
  let touch = null;
  const pane = document.querySelector('[data-pane=uebersicht]');
  pane.addEventListener('touchstart', e => { const t = e.touches[0]; touch = { x: t.clientX, y: t.clientY, at: Date.now() }; }, { passive: true });
  pane.addEventListener('touchend', e => {
    if (!touch || !st.data) return;
    const t = e.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    const quick = Date.now() - touch.at < 600;
    touch = null;
    if (!quick || Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    const target = dx < 0 ? st.data.next_date : st.data.prev_date;
    if (target) { st.date = target; st.selected = null; load(); }
  }, { passive: true });

  // nicht in der Seitenleiste von Home Assistant: dort liegt die App unter einer wechselnden Adresse (deshalb auch api/… ohne / am Anfang)
  if ('serviceWorker' in navigator && window.isSecureContext && location.pathname === '/') navigator.serviceWorker.register('/sw.js').catch(() => {});

  // nach dem Speichern der Einstellungen (Zähler in Betrieb, Tausch …) sofort neu laden
  window.addEventListener('hofwatt-gespeichert', () => { calCache.clear(); st.selected = null; load(true); loadLive(); });

  // erst starten, wenn auch akku.js geladen ist
  document.addEventListener('DOMContentLoaded', () => { setView(st.view); load(); loadLive(); });
  setInterval(loadLive, 10000);
  setInterval(tickAgo, 1000);
  setInterval(() => { if (st.view === 'uebersicht' && st.data && st.data.running && !document.hidden && !cal.open) load(true); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadLive(); if (st.data && st.data.running) load(true); } });
})();
