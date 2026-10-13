// Gemeinsame Akku-Seite für alle Mockup-Varianten. Aufbau gleich, Aussehen per CSS der Variante.
function mountAkku(root, opts = {}) {
  const p = { ...HW.DEFAULTS, shortData: false };
  const sliders = [
    { k: 'cap', label: 'Akkugröße', min: 10, max: 200, step: 5, fmt: v => `${HW.num(v)} kWh` },
    { k: 'power', label: 'Lade-/Entladeleistung', min: 5, max: 100, step: 5, fmt: v => `${HW.num(v)} kW` },
    { k: 'eff', label: 'Wirkungsgrad', min: 0.8, max: 0.97, step: 0.01, fmt: v => `${HW.num(v * 100)} %` },
    { k: 'price', label: 'Strompreis (Bezug)', min: 15, max: 45, step: 0.5, fmt: v => `${HW.num(v, 1)} ct/kWh` },
    { k: 'feedin', label: 'Einspeisevergütung (Überschuss)', min: 0, max: 15, step: 0.1, fmt: v => `${HW.num(v, 1)} ct/kWh` },
    { k: 'costPerKwh', label: 'Akkupreis inkl. Einbau', min: 200, max: 1000, step: 25, fmt: v => `${HW.num(v)} €/kWh` },
  ];
  root.innerHTML = `
    <div class="ak-head">
      <h2 class="ak-title">Lohnt sich ein Akku?</h2>
      <p class="ak-intro">Wir spielen durch, was ein Akku mit den <b>echten Messwerten</b> vom Hof gebracht hätte: Er lädt mit dem Überschuss vom Mittag und liefert den Strom, wenn der Hof sonst aus dem Netz kaufen müsste.</p>
    </div>
    <p class="ak-sentence"></p>
    <div class="ak-results">
      <div class="ak-res ak-res-main"><span class="ak-res-label">Ersparnis</span><span class="ak-res-value" data-r="eur"></span><span class="ak-res-sub" data-r="eursub"></span></div>
      <div class="ak-res"><span class="ak-res-label">Amortisation</span><span class="ak-res-value" data-r="payback"></span><span class="ak-res-sub" data-r="paybacksub"></span></div>
      <div class="ak-res"><span class="ak-res-label">Aus dem Akku statt aus dem Netz</span><span class="ak-res-value" data-r="kwh"></span><span class="ak-res-sub" data-r="kwhsub"></span></div>
      <div class="ak-res"><span class="ak-res-label">Vollzyklen</span><span class="ak-res-value" data-r="cycles"></span><span class="ak-res-sub" data-r="cyclessub"></span></div>
    </div>
    <div class="ak-compare">
      <div class="ak-cmp-row"><span class="ak-cmp-label">Netzbezug</span><div class="ak-cmp-bars"><div class="ak-cmp-bar ak-bezug" data-b="b0"></div><div class="ak-cmp-bar ak-bezug ak-with" data-b="b1"></div></div><span class="ak-cmp-val" data-r="bezug"></span></div>
      <div class="ak-cmp-row"><span class="ak-cmp-label">Überschuss eingespeist</span><div class="ak-cmp-bars"><div class="ak-cmp-bar ak-ueber" data-b="u0"></div><div class="ak-cmp-bar ak-ueber ak-with" data-b="u1"></div></div><span class="ak-cmp-val" data-r="ueber"></span></div>
      <p class="ak-cmp-legend"><span class="ak-key ak-key-without"></span> ohne Akku &nbsp; <span class="ak-key ak-key-with"></span> mit Akku</p>
    </div>
    <div class="ak-controls">
      ${sliders.map(s => `
        <label class="ak-slider">
          <span class="ak-slider-top"><span class="ak-slider-label">${s.label}</span><output data-o="${s.k}"></output></span>
          <input type="range" min="${s.min}" max="${s.max}" step="${s.step}" value="${p[s.k]}" data-k="${s.k}">
        </label>`).join('')}
      <label class="ak-demo"><input type="checkbox" data-k="shortData"> Vorschau: so sieht es aus, wenn erst 47 Tage Daten vorliegen</label>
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
        <li>Grundlage sind die gemessenen Werte von Zähler 1 im 5-Minuten-Raster (Überschuss und Netzbezug).</li>
        <li>Der Akku lädt nur aus Überschuss und entlädt nur, wenn sonst Strom aus dem Netz kommen würde. Kein Laden aus dem Netz.</li>
        <li>Ersparnis = vermiedener Strombezug × Strompreis − entgangene Einspeisevergütung.</li>
        <li>Nicht berücksichtigt: Alterung des Akkus, Wartung, Förderung, Leistungspreise. Übliche Lebensdauer: ca. 15 Jahre.</li>
        <li>Der Netzbezug von Zähler 2 (Standby der Volleinspeisung) kann ein Akku hinter Zähler 1 nicht abdecken.</li>
      </ul>
    </details>`;

  const $ = s => root.querySelector(s);
  const set = (k, v) => { const e = root.querySelector(`[data-r="${k}"]`); if (e) e.innerHTML = v; };
  let timer;
  function update() {
    for (const s of sliders) root.querySelector(`[data-o="${s.k}"]`).textContent = s.fmt(p[s.k]);
    const r = HW.akku(p);
    const s = r.sel;
    const period = r.full ? 'in den letzten 12 Monaten' : `in den ${HW.num(r.days)} Tagen seit ${HW.dateStr(r.from)}`;
    set('eur', HW.eur(s.eurSaved));
    set('eursub', r.full ? 'pro Jahr' : period);
    if (r.full && s.payback) {
      set('payback', `${HW.num(s.payback, 1)} Jahre`);
      set('paybacksub', s.payback > 15 ? `länger als die übliche Lebensdauer (≈ 15 Jahre) · ${HW.eur(s.invest)} Anschaffung` : `${HW.eur(s.invest)} Anschaffung`);
      root.querySelector('[data-r="payback"]').parentElement.classList.toggle('is-bad', s.payback > 15);
      root.querySelector('[data-r="payback"]').parentElement.classList.remove('is-muted');
    } else {
      set('payback', 'noch offen');
      set('paybacksub', 'braucht 12 Monate Messdaten – im Winter gibt es kaum Überschuss, im Sommer viel');
      root.querySelector('[data-r="payback"]').parentElement.classList.add('is-muted');
      root.querySelector('[data-r="payback"]').parentElement.classList.remove('is-bad');
    }
    set('kwh', HW.energyStr(s.discharged));
    set('kwhsub', `${HW.num(r.base.bezug ? s.discharged / r.base.bezug * 100 : 0)} % weniger Netzbezug`);
    set('cycles', HW.num(s.cycles));
    set('cyclessub', r.full ? 'pro Jahr' : period);
    const b0 = r.base.bezugZ1, b1 = b0 - s.discharged, u0 = r.base.ueber, u1 = u0 - s.charged;
    const mx = Math.max(b0, u0, 1);
    root.querySelector('[data-b="b0"]').style.width = (b0 / mx * 100) + '%';
    root.querySelector('[data-b="b1"]').style.width = (b1 / mx * 100) + '%';
    root.querySelector('[data-b="u0"]').style.width = (u0 / mx * 100) + '%';
    root.querySelector('[data-b="u1"]').style.width = (u1 / mx * 100) + '%';
    set('bezug', `${HW.energyStr(b0)} → ${HW.energyStr(b1)}`);
    set('ueber', `${HW.energyStr(u0)} → ${HW.energyStr(u1)}`);
    const verdict = !r.full ? '' : s.payback == null ? ' Er hätte sich nicht bezahlt gemacht.' : s.payback <= 10 ? ` Bei ${HW.eur(s.invest)} Anschaffung wäre er nach etwa ${HW.num(s.payback)} Jahren bezahlt – das lohnt sich.` : s.payback <= 15 ? ` Bei ${HW.eur(s.invest)} Anschaffung wäre er nach etwa ${HW.num(s.payback)} Jahren bezahlt – knapp innerhalb der Lebensdauer.` : ` Bei ${HW.eur(s.invest)} Anschaffung bräuchte er etwa ${HW.num(s.payback)} Jahre – länger, als ein Akku hält.`;
    $('.ak-sentence').innerHTML = `Ein Akku mit <b>${HW.num(p.cap)} kWh</b> hätte ${period} <b>${HW.energyStr(s.discharged)}</b> Strom vom Mittag in den Abend verschoben und <b>${HW.eur(s.eurSaved)}</b> gespart.${verdict}`;
    set('curvesub', r.full ? 'Ersparnis pro Jahr nach Akkugröße – ab wann bringt mehr Kapazität kaum noch etwas?' : `Ersparnis ${period} nach Akkugröße`);
    HW.renderCurve($('.ak-curve'), r, p.cap, { height: opts.curveHeight || 220 });
  }
  root.addEventListener('input', e => {
    const k = e.target.dataset.k; if (!k) return;
    p[k] = e.target.type === 'checkbox' ? e.target.checked : parseFloat(e.target.value);
    if (k === 'cap' && p.power > p.cap) { p.power = p.cap; root.querySelector('[data-k="power"]').value = p.power; }
    cancelAnimationFrame(timer); timer = requestAnimationFrame(update);
  });
  window.addEventListener('resize', () => { if (root.offsetParent) update(); });
  return { update };
}
