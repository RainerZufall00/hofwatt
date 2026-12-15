// Hofwatt – „Lohnt sich ein Akku?“: Simulation im Browser auf den gemessenen 5-Minuten-Werten von Zähler 1.
window.HWAkku = (() => {
  let data = null, loadedAt = 0, mounted = false;
  const p = { cap: 30, power: 15, eff: 0.9, price: 28, feedin: 7.5, costPerKwh: 450 };
  const sliders = [
    { k: 'cap', label: 'Akkugröße', min: 5, max: 200, step: 5, fmt: v => `${HW.num(v)} kWh` },
    { k: 'power', label: 'Lade-/Entladeleistung', min: 5, max: 100, step: 5, fmt: v => `${HW.num(v)} kW` },
    { k: 'eff', label: 'Wirkungsgrad', min: 0.8, max: 0.97, step: 0.01, fmt: v => `${HW.num(v * 100)} %` },
    { k: 'price', label: 'Strompreis (Bezug)', min: 15, max: 45, step: 0.5, fmt: v => `${HW.num(v, 1)} ct/kWh` },
    { k: 'feedin', label: 'Einspeisevergütung (Überschuss)', min: 0, max: 15, step: 0.1, fmt: v => `${HW.num(v, 1)} ct/kWh` },
    { k: 'costPerKwh', label: 'Akkupreis inkl. Einbau', min: 200, max: 1000, step: 25, fmt: v => `${HW.num(v)} €/kWh` },
  ];
  const CURVE = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);

  // Akku hinter Zähler 1: lädt nur aus Überschuss, entlädt nur gegen Netzbezug, kein Netzladen.
  function simulate(cap, power, eff) {
    const { bezug, ueber } = data, se = Math.sqrt(eff), pStep = power * data.step / 3600;
    let soc = 0, charged = 0, discharged = 0;
    for (let i = 0; i < bezug.length; i++) {
      const out = ueber[i];
      if (out > 0) {
        const c = Math.min(out, pStep, (cap - soc) / se);
        if (c > 0) { soc += c * se; charged += c; }
      }
      const need = bezug[i];
      if (need > 0 && soc > 0) {
        const d = Math.min(need, pStep, soc * se);
        soc -= d / se; discharged += d;
      }
    }
    const eurSaved = (discharged * p.price - charged * p.feedin) / 100;
    const invest = cap * p.costPerKwh;
    const perYear = data.full ? eurSaved * 365 / data.days : null;
    return { cap, charged, discharged, cycles: cap ? discharged / cap : 0, eurSaved, invest, payback: perYear > 0 ? invest / perYear : null };
  }

  function mount(root) {
    root.innerHTML = `
      <div class="ak-head">
        <h2 class="ak-title">Lohnt sich ein Akku?</h2>
        <p class="ak-intro">Wir spielen durch, was ein Akku mit den <b>echten Messwerten</b> vom Hof gebracht hätte: Er lädt mit dem Überschuss vom Mittag und liefert den Strom, wenn der Hof sonst aus dem Netz kaufen müsste.</p>
        <p class="ak-basis" data-r="basis"></p>
      </div>
      <p class="ak-sentence"></p>
      <div class="ak-results">
        <div class="ak-res"><span class="ak-res-label">Ersparnis</span><span class="ak-res-value" data-r="eur"></span><span class="ak-res-sub" data-r="eursub"></span></div>
        <div class="ak-res" data-r="paybackbox"><span class="ak-res-label">Amortisation</span><span class="ak-res-value" data-r="payback"></span><span class="ak-res-sub" data-r="paybacksub"></span></div>
        <div class="ak-res"><span class="ak-res-label">Aus dem Akku statt aus dem Netz</span><span class="ak-res-value" data-r="kwh"></span><span class="ak-res-sub" data-r="kwhsub"></span></div>
        <div class="ak-res"><span class="ak-res-label">Vollzyklen</span><span class="ak-res-value" data-r="cycles"></span><span class="ak-res-sub" data-r="cyclessub"></span></div>
      </div>
      <div class="ak-compare">
        <div class="ak-cmp-row"><span class="ak-cmp-label">Netzbezug (Zähler 1)</span><div class="ak-cmp-bars"><div class="ak-cmp-bar ak-bezug" data-b="b0"></div><div class="ak-cmp-bar ak-bezug ak-with" data-b="b1"></div></div><span class="ak-cmp-val" data-r="bezug"></span></div>
        <div class="ak-cmp-row"><span class="ak-cmp-label">Überschuss eingespeist</span><div class="ak-cmp-bars"><div class="ak-cmp-bar ak-ueber" data-b="u0"></div><div class="ak-cmp-bar ak-ueber ak-with" data-b="u1"></div></div><span class="ak-cmp-val" data-r="ueber"></span></div>
        <p class="ak-cmp-legend"><span class="ak-key ak-key-without"></span> ohne Akku &nbsp; <span class="ak-key"></span> mit Akku</p>
      </div>
      <div class="ak-controls">
        ${sliders.map(s => `
          <label class="ak-slider">
            <span class="ak-slider-top"><span>${s.label}</span><output data-o="${s.k}"></output></span>
            <input type="range" min="${s.min}" max="${s.max}" step="${s.step}" value="${p[s.k]}" data-k="${s.k}">
          </label>`).join('')}
      </div>
      <div class="ak-curve-card">
        <h3 class="ak-h3">Was bringt welche Größe?</h3>
        <p class="ak-curve-sub" data-r="curvesub"></p>
        <div class="ak-curve"></div>
        <p class="ak-curve-note">Gestrichelt: die eingestellte Größe. Über die Kurve fahren oder tippen für Details.</p>
      </div>
      <details class="ak-assume">
        <summary>Wie wird gerechnet?</summary>
        <ul>
          <li>Grundlage sind die gemessenen Werte von Zähler 1 im 5-Minuten-Raster (Überschuss und Netzbezug), höchstens die letzten 12 Monate.</li>
          <li>Der Akku lädt nur aus Überschuss und entlädt nur, wenn sonst Strom aus dem Netz kommen würde. Kein Laden aus dem Netz.</li>
          <li>Ersparnis = vermiedener Strombezug × Strompreis − entgangene Einspeisevergütung.</li>
          <li>Nicht berücksichtigt: Alterung des Akkus (meist 1–2 % weniger Kapazität pro Jahr), Zinsen, Wartung, Förderung, Leistungspreise. Übliche Lebensdauer: ca. 15 Jahre.</li>
          <li>Der Netzbezug von Zähler 2 (Standby der Volleinspeisung) kann ein Akku hinter Zähler 1 nicht abdecken.</li>
        </ul>
      </details>`;
    mounted = true;
    if (root.dataset.listening) return;
    root.dataset.listening = '1';
    root.addEventListener('input', e => {
      const k = e.target.dataset.k; if (!k) return;
      p[k] = parseFloat(e.target.value);
      if (k === 'cap' && p.power > p.cap) { p.power = p.cap; root.querySelector('[data-k=power]').value = p.power; }
      requestAnimationFrame(() => update(root));
    });
    let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => data && root.offsetParent && update(root), 100); });
  }

  function update(root) {
    const $ = s => root.querySelector(s);
    const set = (k, v) => { $(`[data-r="${k}"]`).innerHTML = v; };
    for (const s of sliders) $(`[data-o="${s.k}"]`).textContent = s.fmt(p[s.k]);
    const startTs = data.start, endTs = data.start + data.bezug.length * data.step;
    const periodTxt = data.full ? 'in den letzten 12 Monaten' : `in den ${HW.num(data.days)} Tagen seit ${HW.dateStr(startTs)}`;
    set('basis', `Datenbasis: ${HW.dateStr(startTs)} bis ${HW.dateStr(endTs)}${data.full ? '' : ' – für eine Jahresaussage braucht es 12 Monate Messdaten.'}`);
    const s = simulate(p.cap, p.power, p.eff);
    set('eur', HW.eur(s.eurSaved));
    set('eursub', periodTxt);
    const pb = $('[data-r="paybackbox"]');
    if (data.full && s.payback) {
      set('payback', `${HW.num(s.payback, 1)} Jahre`);
      set('paybacksub', (s.payback > 15 ? 'länger als die übliche Lebensdauer (≈ 15 Jahre) · ' : '') + `${HW.eur(s.invest)} Anschaffung`);
      pb.classList.toggle('is-bad', s.payback > 15); pb.classList.remove('is-muted');
    } else {
      set('payback', data.full ? 'nie' : 'noch offen');
      set('paybacksub', data.full ? 'der Akku spart weniger als er kostet' : 'braucht 12 Monate Messdaten – im Winter gibt es kaum Überschuss, im Sommer viel');
      pb.classList.add('is-muted'); pb.classList.remove('is-bad');
    }
    const b0 = data.bezug.reduce((a, v) => a + v, 0), u0 = data.ueber.reduce((a, v) => a + v, 0);
    set('kwh', HW.energyStr(s.discharged));
    set('kwhsub', `${HW.num(b0 ? s.discharged / b0 * 100 : 0)} % weniger Netzbezug`);
    set('cycles', HW.num(s.cycles));
    set('cyclessub', periodTxt);
    const b1 = b0 - s.discharged, u1 = u0 - s.charged, mx = Math.max(b0, u0, 1);
    $('[data-b="b0"]').style.width = `${b0 / mx * 100}%`; $('[data-b="b1"]').style.width = `${b1 / mx * 100}%`;
    $('[data-b="u0"]').style.width = `${u0 / mx * 100}%`; $('[data-b="u1"]').style.width = `${u1 / mx * 100}%`;
    set('bezug', `${HW.energyStr(b0)} → ${HW.energyStr(b1)}`);
    set('ueber', `${HW.energyStr(u0)} → ${HW.energyStr(u1)}`);
    const verdict = !data.full ? '' : s.payback == null ? ' Er hätte sich nicht bezahlt gemacht.'
      : s.payback <= 10 ? ` Bei ${HW.eur(s.invest)} Anschaffung wäre er nach etwa ${HW.num(s.payback)} Jahren bezahlt – das spricht für einen Akku (ohne Alterung und Zinsen gerechnet).`
      : s.payback <= 15 ? ` Bei ${HW.eur(s.invest)} Anschaffung wäre er nach etwa ${HW.num(s.payback)} Jahren bezahlt – knapp innerhalb der Lebensdauer, mit Alterung und Zinsen eher nicht.`
      : ` Bei ${HW.eur(s.invest)} Anschaffung bräuchte er etwa ${HW.num(s.payback)} Jahre – länger, als ein Akku hält.`;
    $('.ak-sentence').innerHTML = `Ein Akku mit <b>${HW.num(p.cap)} kWh</b> hätte ${periodTxt} <b>${HW.energyStr(s.discharged)}</b> Strom vom Mittag in den Abend verschoben und <b>${HW.eur(s.eurSaved)}</b> gespart.${verdict}`;
    set('curvesub', `Ersparnis ${periodTxt} nach Akkugröße – ab wann bringt mehr Kapazität kaum noch etwas?`);
    const ratio = p.power / p.cap;
    renderCurve($('.ak-curve'), CURVE.map(cap => simulate(cap, cap * ratio, p.eff)), s, periodTxt);
  }

  function renderCurve(container, curve, sel, periodTxt) {
    container.innerHTML = '';
    container.style.position = 'relative';
    const W = Math.max(280, container.clientWidth), H = 230, el = HW.el;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'hw-curve', role: 'img', 'aria-label': 'Ersparnis nach Akkugröße' }, container);
    const maxY = Math.max(1, ...curve.map(c => c.eurSaved));
    const step = HW.niceStep(maxY, 4), top = Math.ceil(maxY / step) * step;
    const padL = 52, padR = 12, padT = 24, padB = 30;
    const sx = x => padL + (x - 10) / 190 * (W - padL - padR);
    const sy = y => padT + (1 - Math.max(0, y) / top) * (H - padT - padB);
    for (let v = 0; v <= top + 1e-9; v += step) {
      el('line', { x1: padL, x2: W - padR, y1: sy(v), y2: sy(v), class: v === 0 ? 'hw-zero' : 'hw-gridline' }, svg);
      el('text', { x: padL - 6, y: sy(v) + 4, 'text-anchor': 'end', class: 'hw-axis' }, svg).textContent = HW.num(v);
    }
    el('text', { x: 4, y: 12, class: 'hw-axis hw-unit' }, svg).textContent = '€';
    (W < 420 ? [10, 50, 100, 200] : [10, 50, 100, 150, 200]).forEach(c => { el('text', { x: sx(c), y: H - 8, 'text-anchor': c === 200 ? 'end' : 'middle', class: 'hw-axis' }, svg).textContent = c + (c === 200 ? ' kWh' : ''); });
    el('path', { d: curve.map((c, i) => `${i ? 'L' : 'M'}${sx(c.cap)},${sy(c.eurSaved)}`).join(' '), class: 'hw-curveline' }, svg);
    const selX = sx(Math.min(200, Math.max(10, sel.cap)));
    el('line', { x1: selX, x2: selX, y1: padT, y2: H - padB, class: 'hw-selline' }, svg);
    el('circle', { cx: selX, cy: sy(sel.eurSaved), r: 6, class: 'hw-seldot' }, svg);
    const tip = document.createElement('div'); tip.className = 'hw-tip'; tip.hidden = true; container.appendChild(tip);
    const hit = el('rect', { x: padL, y: padT, width: W - padL - padR, height: H - padT - padB, fill: 'transparent' }, svg);
    const cross = el('line', { y1: padT, y2: H - padB, class: 'hw-cross', visibility: 'hidden' }, svg);
    const move = ev => {
      const rect = svg.getBoundingClientRect();
      const cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      const cap = Math.min(200, Math.max(10, Math.round(((cx - padL) / (W - padL - padR) * 190 + 10) / 10) * 10));
      const c = curve.find(q => q.cap === cap);
      if (!c) return;
      cross.setAttribute('x1', sx(c.cap)); cross.setAttribute('x2', sx(c.cap)); cross.setAttribute('visibility', 'visible');
      tip.hidden = false;
      tip.innerHTML = `<b>${c.cap} kWh</b><br>${HW.eur(c.eurSaved)} gespart<br>${HW.energyStr(c.discharged)} aus dem Akku` + (c.payback ? `<br>Amortisation ${HW.num(c.payback, 1)} Jahre` : '');
      tip.style.left = `${Math.min(W - 175, Math.max(0, sx(c.cap) + 10))}px`; tip.style.top = '8px';
    };
    hit.addEventListener('mousemove', move);
    hit.addEventListener('touchstart', move, { passive: true });
    hit.addEventListener('touchmove', move, { passive: true });
    hit.addEventListener('mouseleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  }

  async function show(root) {
    if (data && Date.now() - loadedAt < 10 * 60 * 1000) { update(root); return; }
    if (!mounted) root.innerHTML = '<p class="ak-intro">Lade Messdaten und rechne …</p>';
    try {
      const d = await HW.api('/api/akku');
      if (!d.available || !d.bezug.length) { root.innerHTML = '<div class="ak-head"><h2 class="ak-title">Lohnt sich ein Akku?</h2><p class="ak-intro">Es liegen noch keine Messdaten vor. Sobald die Zähler senden, rechnet diese Seite mit.</p></div>'; return; }
      const firstLoad = !data;
      data = d; loadedAt = Date.now();
      if (firstLoad) {
        p.price = d.defaults.price_ct; p.feedin = d.defaults.feedin_ct; p.costPerKwh = d.defaults.battery_eur_kwh;
      }
      if (!mounted) mount(root);
      for (const s of sliders) root.querySelector(`[data-k="${s.k}"]`).value = p[s.k];
      update(root);
    } catch (e) {
      root.innerHTML = `<p class="ak-intro">Die Messdaten konnten nicht geladen werden: ${e.message}</p>`;
      mounted = false;
    }
  }

  return { show };
})();
