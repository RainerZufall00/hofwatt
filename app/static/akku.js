// Hofwatt – „Lohnt sich ein Akku?“: Simulation im Browser auf den gemessenen 5-Minuten-Werten von Zähler 1,
// hochgerechnet über die Lebensdauer mit Alterung, Eigenverbrauch des Speichers, laufenden Kosten und dem Ende der
// EEG-Vergütung je PV-Anlage (Einstellungen).
window.HWAkku = (() => {
  let data = null, loadedAt = 0, mounted = false, defaultsKey = '', plants = [];
  const cache = new Map();
  const p = { cap: 30, power: 15, eff: 0.88, price: 28, feedin: 7.5, post: 4, costPerKwh: 450, fixCost: 4000, ageing: 2, life: 15, opex: 0.5 };
  const hasPlants = () => plants.length > 0;
  const SLIDERS = [
    { k: 'cap', label: 'Akkugröße (nutzbar)', min: 5, max: 200, step: 5, fmt: v => `${HW.num(v)} kWh` },
    { k: 'power', label: 'Lade-/Entladeleistung', min: 5, max: 100, step: 5, fmt: v => `${HW.num(v)} kW` },
    { k: 'price', label: 'Strompreis (Bezug, netto)', min: 15, max: 45, step: 0.5, fmt: v => `${HW.num(v, 1)} ct/kWh` },
    { k: 'feedin', label: 'Einspeisevergütung (Überschuss)', min: 0, max: 15, step: 0.1, fmt: v => `${HW.num(v, 1)} ct/kWh`, when: () => !hasPlants() },
    { k: 'costPerKwh', label: 'Akkupreis je kWh (netto, inkl. Einbau)', min: 200, max: 1000, step: 25, fmt: v => `${HW.num(v)} €/kWh` },
  ];
  const MORE = [
    { k: 'post', label: 'Vergütung nach Ende der EEG-Vergütung', min: 0, max: 10, step: 0.1, fmt: v => `${HW.num(v, 1)} ct/kWh`, when: hasPlants },
    { k: 'fixCost', label: 'Fixkosten (Elektroinstallation, Steuerung, Anmeldung)', min: 0, max: 20000, step: 500, fmt: v => HW.eur(v) },
    { k: 'eff', label: 'Wirkungsgrad (Laden + Entladen)', min: 0.8, max: 0.95, step: 0.005, fmt: v => `${HW.num(v * 100, v * 200 % 2 ? 1 : 0)} %` },
    { k: 'ageing', label: 'Alterung (Kapazitätsverlust pro Jahr)', min: 0, max: 4, step: 0.5, fmt: v => `${HW.num(v, 1)} %` },
    { k: 'life', label: 'Lebensdauer', min: 8, max: 20, step: 1, fmt: v => `${HW.num(v)} Jahre` },
    { k: 'opex', label: 'Versicherung und Reparaturen nach der Garantie (von der Anschaffung)', min: 0, max: 3, step: 0.25, fmt: v => `${HW.num(v, 2)} %/Jahr` },
  ];
  const ALL = [...SLIDERS, ...MORE];
  const shown = list => list.filter(s => !s.when || s.when());
  const CURVE = Array.from({ length: 20 }, (_, i) => (i + 1) * 10);
  // Eigenverbrauch des Speichers (Steuerung, Batteriemanagement, Klimatisierung) – Annahme, wächst mit der Größe
  const STANDBY_W_BASE = 20, STANDBY_W_PER_KWH = 1;
  const standbyKw = cap => (STANDBY_W_BASE + STANDBY_W_PER_KWH * cap) / 1000;

  // Ein Durchlauf über die Messwerte: Akku hinter Zähler 1, lädt nur aus Überschuss, entlädt nur gegen Netzbezug.
  // Der Eigenverbrauch kommt aus dem Akku; ist er leer, aus dem Netz.
  function simulate(cap, power, eff, standby) {
    const key = `${cap.toFixed(2)}|${power}|${eff}|${standby}`;
    if (cache.has(key)) return cache.get(key);
    const { bezug, ueber, step } = data, se = Math.sqrt(eff), pStep = power * step / 3600, sbStep = standby * step / 3600;
    let soc = 0, charged = 0, discharged = 0, standbyGrid = 0;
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
      if (soc >= sbStep) soc -= sbStep; else { standbyGrid += sbStep - soc; soc = 0; }
    }
    const r = { charged, discharged, standbyGrid };
    cache.set(key, r);
    return r;
  }

  // Vergütung, die dem eingespeicherten Überschuss entgeht, im Zeitraum t0–t1 (Sekunden). Mehrere Anlagen hinter einem
  // Zähler: Der Überschuss wird nach installierter Leistung aufgeteilt (§ 24 Abs. 3 EEG); nach dem Ende der
  // EEG-Vergütung einer Anlage gilt für ihren Anteil die Vergütung danach.
  const YEAR = 365.25 * 86400;
  function feedinBetween(t0, t1) {
    if (!hasPlants()) return p.feedin;
    const kwp = plants.reduce((a, q) => a + q.kwp, 0);
    return plants.reduce((a, q) => {
      const f = Math.min(1, Math.max(0, (q.endTs - t0) / (t1 - t0)));
      return a + q.kwp / kwp * (f * q.ct + (1 - f) * p.post);
    }, 0);
  }
  const dataEnd = () => data.start + data.bezug.length * data.step;
  const feedinNow = () => feedinBetween(dataEnd() - 1, dataEnd());
  const feedinYear = k => feedinBetween(dataEnd() + (k - 1) * YEAR, dataEnd() + k * YEAR);  // k. Jahr ab Einbau (heute)

  // Ersparnis in € für eine Energiebilanz, ohne laufende Kosten
  const value = (e, feedin) => (e.discharged * p.price - e.charged * feedin - e.standbyGrid * p.price) / 100;

  // Ergebnis für eine Akkugröße. Mit 12 Monaten Daten zusätzlich über die Lebensdauer: Die Kapazität sinkt jedes Jahr
  // um `ageing` % der Anfangskapazität; jedes Jahr verläuft wie das gemessene. Drei Stützstellen (Beginn, Mitte, Ende)
  // reichen, weil Ersparnis und Kapazität glatt zusammenhängen – dazwischen quadratisch interpoliert.
  function evaluate(cap, power) {
    const sb = standbyKw(cap);
    const e = simulate(cap, power, p.eff, sb);
    const invest = p.fixCost + cap * p.costPerKwh;
    const res = { cap, ...e, eurPeriod: value(e, feedinNow()), invest, cycles: cap ? e.discharged / cap : 0 };
    if (!data.full) return res;
    const N = p.life, scale = 365 / data.days, opex = invest * p.opex / 100;
    const capAt = y => cap * Math.max(0.05, 1 - p.ageing / 100 * y);
    const eMid = simulate(capAt(N / 2), power, p.eff, sb), eEnd = simulate(capAt(N), power, p.eff, sb);
    const quad = (a, b, c) => y => { const t = y / N; return a * (1 - t) * (1 - 2 * t) + 4 * b * t * (1 - t) + c * t * (2 * t - 1); };
    // Energiemengen getrennt interpolieren – die Vergütung ändert sich von Jahr zu Jahr (Ende der EEG-Vergütung)
    const at = k => Object.fromEntries(['charged', 'discharged', 'standbyGrid'].map(x => [x, quad(e[x], eMid[x], eEnd[x])(k)]));
    let cum = 0, payback = null, kwhTotal = 0;
    const years = [];
    for (let k = 1; k <= N; k++) {
      const ek = at(k - 0.5);
      const v = value(ek, feedinYear(k)) * scale - opex;
      kwhTotal += ek.discharged * scale;
      if (payback == null && v > 0 && cum + v >= invest) payback = k - 1 + (invest - cum) / v;
      cum += v;
      years.push(v);
    }
    return { ...res, perYear: years[0], opex, total: cum, net: cum - invest, payback, kwhTotal,
      ctPerKwh: kwhTotal ? (invest + opex * N) / kwhTotal * 100 : null, capEnd: capAt(N) };
  }

  const slider = s => `
    <label class="ak-slider">
      <span class="ak-slider-top"><span>${s.label}</span><output data-o="${s.k}"></output></span>
      <input type="range" min="${Math.min(s.min, p[s.k])}" max="${Math.max(s.max, p[s.k])}" step="${s.step}" value="${p[s.k]}" data-k="${s.k}">
    </label>`;

  function mount(root) {
    root.innerHTML = `
      <div class="ak-head">
        <h2 class="ak-title">Lohnt sich ein Akku?</h2>
        <p class="ak-intro">Wir spielen durch, was ein Akku mit den <b>echten Messwerten</b> vom Hof gebracht hätte: Er lädt mit dem Überschuss vom Mittag und liefert den Strom, wenn der Hof sonst aus dem Netz kaufen müsste. Gerechnet wird ehrlich – mit Verlusten, Eigenverbrauch, Alterung und laufenden Kosten.</p>
        <p class="ak-basis" data-r="basis"></p>
      </div>
      <p class="ak-sentence"></p>
      <div class="ak-results">
        <div class="ak-res" data-r="yearbox"><span class="ak-res-label" data-r="yearlabel"></span><span class="ak-res-value" data-r="eur"></span><span class="ak-res-sub" data-r="eursub"></span></div>
        <div class="ak-res" data-r="paybackbox"><span class="ak-res-label">Amortisation</span><span class="ak-res-value" data-r="payback"></span><span class="ak-res-sub" data-r="paybacksub"></span></div>
        <div class="ak-res" data-r="netbox"><span class="ak-res-label" data-r="netlabel"></span><span class="ak-res-value" data-r="net"></span><span class="ak-res-sub" data-r="netsub"></span></div>
        <div class="ak-res" data-r="ctbox"><span class="ak-res-label">Kosten je kWh aus dem Akku</span><span class="ak-res-value" data-r="ct"></span><span class="ak-res-sub" data-r="ctsub"></span></div>
      </div>
      <div class="ak-compare">
        <div class="ak-cmp-row"><span class="ak-cmp-label">Netzbezug (Zähler 1)</span><div class="ak-cmp-bars"><div class="ak-cmp-bar ak-bezug" data-b="b0"></div><div class="ak-cmp-bar ak-bezug ak-with" data-b="b1"></div></div><span class="ak-cmp-val" data-r="bezug"></span></div>
        <div class="ak-cmp-row"><span class="ak-cmp-label">Überschuss eingespeist</span><div class="ak-cmp-bars"><div class="ak-cmp-bar ak-ueber" data-b="u0"></div><div class="ak-cmp-bar ak-ueber ak-with" data-b="u1"></div></div><span class="ak-cmp-val" data-r="ueber"></span></div>
        <p class="ak-cmp-legend"><span class="ak-key ak-key-without"></span> ohne Akku &nbsp; <span class="ak-key"></span> mit Akku · <span data-r="cmpnote"></span></p>
      </div>
      <div class="ak-controls">
        ${shown(SLIDERS).map(slider).join('')}
        ${hasPlants() ? '<div class="ak-slider ak-info" data-r="feedininfo"></div>' : ''}
        <details class="ak-more">
          <summary>Weitere Annahmen</summary>
          <div class="ak-controls ak-more-grid">${shown(MORE).map(slider).join('')}</div>
          <p class="ak-more-note" data-r="morenote"></p>
        </details>
      </div>
      <div class="ak-curve-card">
        <h3 class="ak-h3">Welche Größe lohnt sich?</h3>
        <p class="ak-curve-sub" data-r="curvesub"></p>
        <div class="ak-curve"></div>
        <p class="ak-curve-note">Gestrichelt: die eingestellte Größe. Über die Kurve fahren oder tippen für Details.</p>
      </div>
      <details class="ak-assume">
        <summary>Wie wird gerechnet?</summary>
        <ul>
          <li><b>Grundlage</b> sind die gemessenen Werte von Zähler 1 im 5-Minuten-Raster (Überschuss und Netzbezug), höchstens die letzten 12 Monate. Für die Jahre danach wird angenommen, dass jedes Jahr so verläuft wie das gemessene.</li>
          <li><b>Betrieb:</b> Der Akku lädt nur aus Überschuss und entlädt nur, wenn sonst Strom aus dem Netz kommen würde – begrenzt durch seine Leistung. Kein Laden aus dem Netz, keine Wettervorhersage.</li>
          <li><b>Wirkungsgrad</b> = Verluste beim Laden und Entladen zusammen, inklusive Wechselrichter (von Wechselstrom zu Wechselstrom). Gewerbespeicher mit Lithium-Eisenphosphat (LFP) erreichen typisch 85–90 %.</li>
          <li><b>Eigenverbrauch des Speichers</b> (Steuerung, Batteriemanagement, Klimatisierung): angenommen ${STANDBY_W_BASE} W + ${STANDBY_W_PER_KWH} W je kWh Kapazität, z. B. 50 W bei 30 kWh ≈ 440 kWh im Jahr. Er kommt aus dem Akku, ist dieser leer, aus dem Netz – im Winter also meist aus dem Netz.</li>
          <li><b>Alterung:</b> Die Kapazität sinkt jedes Jahr um den eingestellten Anteil der Anfangskapazität. Bei 2 % sind nach 15 Jahren noch 70 % übrig. Übliche Herstellergarantien: 70–80 % nach 10 Jahren bzw. 6.000 Vollzyklen.</li>
          <li><b>Anschaffung</b> = Fixkosten + Preis je kWh nutzbarer Kapazität, netto inklusive Einbau. Übliche Angebote 2026 für 30–100 kWh: etwa 400–750 €/kWh. Kleine Speicher sind je kWh teurer – das bilden die Fixkosten ab.</li>
          <li><b>Ersparnis</b> pro Jahr = vermiedener Netzbezug × Strompreis − entgangene Einspeisevergütung für den eingespeicherten Strom − Netzstrom für den Eigenverbrauch − laufende Kosten.</li>
          <li><b>Einspeisevergütung:</b> ${hasPlants() ? 'aus den PV-Anlagen in den Einstellungen. Hängen mehrere Anlagen an einem Zähler, wird der Überschuss nach installierter Leistung (kWp) auf sie verteilt, wie es auch der Netzbetreiber macht (§ 24 Abs. 3 EEG). Endet die EEG-Vergütung einer Anlage (20 Jahre, bis zum 31.12.), gilt für ihren Anteil ab dann die Vergütung danach: für kleine Anlagen bis 100 kW der Jahresmarktwert Solar abzüglich einer Vermarktungspauschale, zuletzt etwa 3–5 ct, vorerst bis Ende 2032 gesetzlich geregelt. Im Jahr des Endes wird anteilig gerechnet.' : 'ein fester Wert. Tragen Sie die PV-Anlagen in den <a href="#einstellungen" data-view="einstellungen">Einstellungen</a> ein, rechnet die Seite auch mit dem Ende der EEG-Vergütung.'}</li>
          <li><b>Laufende Kosten:</b> Wartung braucht ein LFP-Speicher kaum, Defekte in den ersten Jahren deckt die Garantie (meist 10 Jahre). Es bleiben die Versicherung (etwa 80–250 € im Jahr) und eine Rücklage für Reparaturen nach Ende der Garantie, etwa am Wechselrichter. Vorgabe: 0,5 % der Anschaffung pro Jahr. Mit Wartungsvertrag (üblich 150–400 € im Jahr) entsprechend mehr einstellen.</li>
          <li><b>Amortisation</b> = nach wie vielen Jahren die Ersparnis die Anschaffung eingespielt hat. <b>Ergebnis</b> = Ersparnis über die ganze Lebensdauer minus Anschaffung.</li>
          <li><b>Kosten je kWh aus dem Akku</b> = (Anschaffung + laufende Kosten über die Lebensdauer) ÷ alle kWh, die der Akku in dieser Zeit liefert. Ein Akku lohnt sich, wenn diese Kosten plus die entgangene Vergütung unter dem Strompreis liegen.</li>
          <li><b>Nicht berücksichtigt:</b> steigende oder fallende Strompreise (Preise bleiben gleich), Zinsen, Förderung, Steuern, Restwert, Notstrom, dynamische Stromtarife${hasPlants() ? '' : ', Ende der EEG-Vergütung'}.</li>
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

  const signed = v => `${v >= 0 ? '+' : '−'}${HW.eur(Math.abs(v))}`;
  const years = (v, dative = false) => `${HW.num(v, v < 10 ? 1 : 0)} ${dative ? 'Jahren' : 'Jahre'}`;

  function update(root) {
    const $ = s => root.querySelector(s);
    const set = (k, v) => { $(`[data-r="${k}"]`).innerHTML = v; };
    const box = (k, cls) => { const b = $(`[data-r="${k}"]`); b.classList.remove('is-muted', 'is-bad', 'is-good'); cls && b.classList.add(cls); };
    for (const s of shown(ALL)) $(`[data-o="${s.k}"]`).textContent = s.fmt(p[s.k]);
    const startTs = data.start, endTs = data.start + data.bezug.length * data.step;
    const periodTxt = data.full ? 'in den letzten 12 Monaten' : `in den ${HW.num(data.days)} Tagen seit ${HW.dateStr(startTs)}`;
    set('basis', `Datenbasis: ${HW.dateStr(startTs)} bis ${HW.dateStr(endTs)}${data.full ? '' : ' – für eine Aussage über die Lebensdauer braucht es 12 Monate Messdaten.'}`);
    const s = evaluate(p.cap, p.power);
    const N = p.life, lossPct = HW.num(p.ageing * N);
    const ending = plants.filter(q => q.endTs > dataEnd() && q.endTs < dataEnd() + N * YEAR).sort((a, b) => a.endTs - b.endTs);
    if (hasPlants()) {
      const kwp = plants.reduce((a, q) => a + q.kwp, 0);
      const years = [...new Set(plants.map(q => q.end.slice(0, 4)))].sort();
      set('feedininfo', `<span class="ak-slider-top"><span>Einspeisevergütung (Überschuss)</span><output>heute Ø ${HW.num(feedinNow(), 1)} ct/kWh</output></span>` +
        `<small>${plants.length} ${plants.length > 1 ? 'Anlagen' : 'Anlage'} mit ${HW.num(kwp)} kWp aus den <a href="#einstellungen" data-view="einstellungen">Einstellungen</a> · ` +
        `EEG-Vergütung bis ${years.join(', ')}, danach ${HW.num(p.post, 1)} ct (unter „Weitere Annahmen“)</small>`);
    }

    if (data.full) {
      set('yearlabel', 'Ersparnis im 1. Jahr');
      set('eur', HW.eur(s.perYear));
      set('eursub', `nach laufenden Kosten (${HW.eur(s.opex)}) und Eigenverbrauch des Akkus`);
      box('yearbox', s.perYear <= 0 ? 'is-bad' : '');
      set('payback', s.payback ? years(s.payback) : 'nie');
      set('paybacksub', `${HW.eur(s.invest)} Anschaffung` + (s.payback ? '' : ` · nicht innerhalb von ${N} Jahren`));
      box('paybackbox', s.payback ? '' : 'is-bad');
      set('netlabel', `Ergebnis nach ${N} Jahren`);
      set('net', signed(s.net));
      set('netsub', `${HW.eur(s.total)} Ersparnis − ${HW.eur(s.invest)} Anschaffung`);
      box('netbox', s.net >= 0 ? 'is-good' : 'is-bad');
      let avgFeedin = 0;
      for (let k = 1; k <= N; k++) avgFeedin += feedinYear(k) / N;
      const lost = avgFeedin / p.eff;
      set('ct', s.ctPerKwh != null ? `${HW.num(s.ctPerKwh, 1)} ct` : '–');
      set('ctsub', `+ ${HW.num(lost, 1)} ct entgangene Vergütung${ending.length ? ' (Ø)' : ''} · Netzstrom: ${HW.num(p.price, 1)} ct`);
      box('ctbox', s.ctPerKwh != null && s.ctPerKwh + lost < p.price ? 'is-good' : 'is-bad');
    } else {
      set('yearlabel', 'Stromkosten-Ersparnis');
      set('eur', HW.eur(s.eurPeriod));
      set('eursub', `${periodTxt}, ohne laufende Kosten`);
      box('yearbox', '');
      for (const [k, b] of [['payback', 'paybackbox'], ['net', 'netbox'], ['ct', 'ctbox']]) { set(k, 'noch offen'); box(b, 'is-muted'); }
      set('netlabel', `Ergebnis nach ${N} Jahren`);
      set('paybacksub', 'braucht 12 Monate Messdaten – im Winter gibt es kaum Überschuss, im Sommer viel');
      set('netsub', 'braucht 12 Monate Messdaten');
      set('ctsub', 'braucht 12 Monate Messdaten');
    }

    const b0 = data.bezug.reduce((a, v) => a + v, 0), u0 = data.ueber.reduce((a, v) => a + v, 0);
    const b1 = b0 - s.discharged + s.standbyGrid, u1 = u0 - s.charged, mx = Math.max(b0, u0, 1);
    $('[data-b="b0"]').style.width = `${b0 / mx * 100}%`; $('[data-b="b1"]').style.width = `${b1 / mx * 100}%`;
    $('[data-b="u0"]').style.width = `${u0 / mx * 100}%`; $('[data-b="u1"]').style.width = `${u1 / mx * 100}%`;
    set('bezug', `${HW.energyStr(b0)} → ${HW.energyStr(b1)} (${HW.num(b0 ? (b0 - b1) / b0 * 100 : 0)} % weniger)`);
    set('ueber', `${HW.energyStr(u0)} → ${HW.energyStr(u1)}`);
    set('cmpnote', `${periodTxt}, mit Eigenverbrauch des Akkus · ${HW.num(s.cycles)} Vollzyklen`);
    set('morenote', `Anschaffung bei ${HW.num(p.cap)} kWh: ${HW.eur(s.invest)} (${HW.num(s.invest / p.cap)} €/kWh). Eigenverbrauch des Akkus: ${HW.num(standbyKw(p.cap) * 1000)} W.` +
      (data.full ? ` Kapazität nach ${N} Jahren: ${HW.num(s.capEnd)} kWh (−${lossPct} %).` : ''));

    let sentence = `Ein Akku mit <b>${HW.num(p.cap)} kWh</b> hätte ${periodTxt} <b>${HW.energyStr(s.discharged)}</b> Strom vom Mittag in den Abend verschoben`;
    if (data.full) {
      sentence += ` – nach Verlusten, Eigenverbrauch und laufenden Kosten eine Ersparnis von <b>${HW.eur(s.perYear)}</b> im ersten Jahr.`;
      sentence += ` Über ${N} Jahre, mit nachlassender Kapazität, kämen <b>${HW.eur(s.total)}</b> zusammen – bei ${HW.eur(s.invest)} Anschaffung bleiben <b>${signed(s.net)}</b>.`;
      sentence += s.net < 0 ? ' <b>Er macht sich nicht bezahlt.</b>'
        : s.payback <= N * 0.6 ? ` Nach etwa ${years(s.payback, true)} wäre er bezahlt – <b>das lohnt sich voraussichtlich.</b>`
        : ` Nach etwa ${years(s.payback, true)} wäre er bezahlt – <b>knapp:</b> etwas andere Preise oder ein schlechteres Jahr können das Ergebnis drehen.`;
      if (ending.length) {
        const names = ending.map(q => `${HW.esc(q.name)} ${q.end.slice(0, 4)}`);
        const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}` : names[0];
        sentence += ` Eingerechnet ist, dass die EEG-Vergütung endet (${list}): Danach bringt der Überschuss nur noch ${HW.num(p.post, 1)} ct, gespeicherter Strom wird wertvoller.`;
      }
    } else {
      sentence += ` – nach Verlusten und Eigenverbrauch eine Ersparnis von <b>${HW.eur(s.eurPeriod)}</b> (ohne laufende Kosten).`;
    }
    $('.ak-sentence').innerHTML = sentence;

    const ratio = p.power / p.cap;
    const curve = CURVE.map(cap => evaluate(cap, cap * ratio));
    const y = c => (data.full ? c.net : c.eurPeriod);
    if (data.full) {
      const best = curve.reduce((a, c) => (c.net > a.net ? c : a));
      set('curvesub', `Ergebnis nach ${N} Jahren (Ersparnis minus Anschaffung) je Akkugröße. ` +
        (best.net > 0 ? `Am besten schneidet ein Akku mit etwa <b>${best.cap} kWh</b> ab (${signed(best.net)}).` : '<b>Bei diesen Annahmen lohnt sich keine Größe.</b>'));
    } else {
      set('curvesub', `Stromkosten-Ersparnis ${periodTxt} je Akkugröße – ab wann bringt mehr Kapazität kaum noch etwas?`);
    }
    renderCurve($('.ak-curve'), curve, s, y, N);
  }

  function renderCurve(container, curve, sel, y, N) {
    container.innerHTML = '';
    container.style.position = 'relative';
    const W = Math.max(280, container.clientWidth), H = 240, el = HW.el;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'hw-curve', role: 'img', 'aria-label': 'Ergebnis nach Akkugröße' }, container);
    const vals = [...curve.map(y), y(sel)];
    const hi0 = Math.max(1, ...vals);
    // Große Verluste sehr großer Akkus würden den interessanten Bereich plattdrücken: unten abschneiden (Werte im Tooltip)
    const floor = -Math.max(4 * hi0, 0.75 * sel.invest, -y(sel) * 1.2);
    const lo0 = Math.max(floor, Math.min(0, ...vals)), clipped = Math.min(...vals) < lo0;
    const step = HW.niceStep(hi0 - lo0, 4), lo = Math.floor(lo0 / step) * step, hi = Math.ceil(hi0 / step) * step;
    const padL = 64, padR = 12, padT = 24, padB = 30;
    const sx = x => padL + (x - 10) / 190 * (W - padL - padR);
    const sy = v => padT + (hi - v) / (hi - lo) * (H - padT - padB);
    for (let v = lo; v <= hi + 1e-9; v += step) {
      el('line', { x1: padL, x2: W - padR, y1: sy(v), y2: sy(v), class: Math.abs(v) < 1e-9 ? 'hw-zero' : 'hw-gridline' }, svg);
      el('text', { x: padL - 6, y: sy(v) + 4, 'text-anchor': 'end', class: 'hw-axis' }, svg).textContent = (v < 0 ? '−' : '') + HW.num(Math.abs(v));
    }
    el('text', { x: 4, y: 12, class: 'hw-axis hw-unit' }, svg).textContent = '€';
    (W < 420 ? [10, 50, 100, 200] : [10, 50, 100, 150, 200]).forEach(c => { el('text', { x: sx(c), y: H - 8, 'text-anchor': c === 200 ? 'end' : 'middle', class: 'hw-axis' }, svg).textContent = c + (c === 200 ? ' kWh' : ''); });
    const pts = [];  // Kurve endet dort, wo sie den unteren Rand erreicht
    for (const [i, c] of curve.entries()) {
      if (y(c) >= lo) { pts.push([c.cap, y(c)]); continue; }
      if (i) { const [x0, y0] = pts[pts.length - 1] || [curve[i - 1].cap, y(curve[i - 1])]; pts.push([x0 + (c.cap - x0) * (y0 - lo) / (y0 - y(c)), lo]); }
      break;
    }
    el('path', { d: pts.map(([x, v], i) => `${i ? 'L' : 'M'}${sx(x)},${sy(v)}`).join(' '), class: 'hw-curveline' }, svg);
    if (clipped) el('text', { x: W - padR, y: H - padB - 6, 'text-anchor': 'end', class: 'hw-axis' }, svg).textContent = '▼ unten abgeschnitten, Werte beim Darüberfahren';
    const selX = sx(Math.min(200, Math.max(10, sel.cap)));
    el('line', { x1: selX, x2: selX, y1: padT, y2: H - padB, class: 'hw-selline' }, svg);
    el('circle', { cx: selX, cy: sy(y(sel)), r: 6, class: 'hw-seldot' }, svg);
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
      tip.innerHTML = `<b>${c.cap} kWh</b> · ${HW.eur(c.invest)}<br>` + (c.net != null
        ? `Ergebnis nach ${N} J.: ${signed(c.net)}<br>Amortisation: ${c.payback ? years(c.payback) : 'nie'}`
        : `${HW.eur(c.eurPeriod)} gespart<br>${HW.energyStr(c.discharged)} aus dem Akku`);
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
      data = d; loadedAt = Date.now(); cache.clear();
      // Vorgaben aus den Einstellungen nur übernehmen, wenn sie neu sind – sonst bleiben die eigenen Reglerstellungen
      const key = JSON.stringify(d.defaults);
      if (key !== defaultsKey) {
        defaultsKey = key;
        const def = d.defaults;
        Object.assign(p, { price: def.price_ct, feedin: def.feedin_ct, post: def.after_eeg_ct, costPerKwh: def.battery_eur_kwh,
          fixCost: def.battery_fix_eur, eff: def.eff_pct / 100, ageing: def.ageing_pct, life: def.life_years, opex: def.opex_pct });
        plants = def.plants.map(q => { const [y, m, dd] = q.end.split('-').map(Number); return { ...q, endTs: Date.UTC(y, m - 1, dd + 1) / 1000 }; });
        mounted = false;
      }
      if (!mounted) mount(root);
      for (const s of shown(ALL)) root.querySelector(`[data-k="${s.k}"]`).value = p[s.k];
      update(root);
    } catch (e) {
      root.innerHTML = `<p class="ak-intro">Die Messdaten konnten nicht geladen werden: ${e.message}</p>`;
      mounted = false;
    }
  }

  // nach dem Speichern der Einstellungen: beim nächsten Öffnen neu laden
  const invalidate = () => { loadedAt = 0; };
  return { show, invalidate };
})();
