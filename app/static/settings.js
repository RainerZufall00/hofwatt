// Hofwatt – Einstellungen: Strompreise, PV-Anlagen (EEG-Ende), Vorgaben für den Akku-Rechner, Zähler- und Wandlertausch.
// Ansehen kann jeder, Speichern nur mit PIN (HOFWATT_EINSTELLUNGEN_PIN in der Docker-Konfiguration). Geprüft wird im Backend.
window.HWSettings = (() => {
  let cfg = null, draft = null, pin = null, errors = [], note = '', root = null;
  const METER = { z1: 'Zähler 1 (Überschuss)', z2: 'Zähler 2 (Volleinspeisung)' };
  const ART = { zaehler: 'Zählertausch', wandler: 'Wandlertausch', beides: 'Zähler- und Wandlertausch' };

  const { esc } = HW;
  const clone = o => JSON.parse(JSON.stringify(o));
  const get = (o, path) => path.split('.').reduce((x, k) => (x == null ? x : x[k]), o);
  const put = (o, path, v) => { const ks = path.split('.'), last = ks.pop(); ks.reduce((x, k) => x[k], o)[last] = v; };
  const dirty = () => cfg && JSON.stringify(draft) !== JSON.stringify(cfg.editable);
  const de = v => (v == null ? '' : String(v).replace('.', ','));
  const dateDe = iso => (iso ? iso.slice(0, 10).split('-').reverse().join('.') : '');
  const eegEnd = a => a.eeg_ende || (a.inbetriebnahme ? `${Number(a.inbetriebnahme.slice(0, 4)) + 20}-12-31` : null);
  const artOf = t => (t.neu && t.faktor_alt != null ? 'beides' : t.neu ? 'zaehler' : 'wandler');

  async function send(method, path, body) {
    let r;
    try {
      r = await fetch(path, { method, headers: { 'Content-Type': 'application/json', ...(pin != null ? { 'X-Hofwatt-Pin': pin } : {}) }, body: body && JSON.stringify(body) });
    } catch { throw new Error('Keine Verbindung zu Hofwatt – WLAN oder VPN prüfen.'); }
    const data = r.status === 204 ? {} : await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data };
  }

  // ---------- Formularbausteine ----------
  function field(path, label, opt = {}) {
    const v = get(draft, path), type = opt.type || 'num';
    const attrs = `data-path="${path}" data-type="${type}" id="f-${path}"`;
    let input;
    if (type === 'select') input = `<select ${attrs}>${Object.entries(opt.options).map(([k, t]) => `<option value="${k}"${k === v ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
    else if (type === 'date') input = `<input type="date" ${attrs} value="${esc(v ? v.slice(0, 10) : '')}">`;
    else if (type === 'datetime') input = `<input type="datetime-local" ${attrs} value="${esc(v ? v.slice(0, 16) : '')}">`;
    else if (type === 'text') input = `<input type="text" ${attrs} maxlength="60" value="${esc(v)}"${opt.placeholder ? ` placeholder="${esc(opt.placeholder)}"` : ''}>`;
    else input = `<input type="text" inputmode="decimal" autocomplete="off" ${attrs} value="${esc(de(v))}">`;
    return `<label class="st-field${opt.wide ? ' st-wide' : ''}" for="f-${path}"><span class="st-label">${label}</span>` +
      `<span class="st-input">${input}${opt.unit ? `<em>${opt.unit}</em>` : ''}</span>` +
      (opt.hint ? `<small class="st-hint">${opt.hint}</small>` : '') + `<small class="st-err" data-err="${path}"></small></label>`;
  }
  const item = (path, title, body) => `<div class="st-item"><div class="st-item-head"><b>${title}</b>` +
    `<button type="button" class="st-del" data-del="${path}">Entfernen</button></div>${body}<small class="st-err" data-err="${path}"></small></div>`;

  function plantsHtml() {
    const list = draft.anlagen.map((a, i) => {
      const end = eegEnd(a);
      return item(`anlagen.${i}`, esc(a.name) || 'Neue PV-Anlage', `<div class="st-grid">
        ${field(`anlagen.${i}.name`, 'Name', { type: 'text', placeholder: 'z. B. Stalldach Süd' })}
        ${field(`anlagen.${i}.zaehler`, 'Hängt an', { type: 'select', options: METER })}
        ${field(`anlagen.${i}.kwp`, 'Leistung', { unit: 'kWp' })}
        ${field(`anlagen.${i}.verguetung_ct`, 'EEG-Vergütung', { unit: 'ct/kWh', hint: 'netto, laut Bescheid oder Abrechnung' })}
        ${field(`anlagen.${i}.inbetriebnahme`, 'Inbetriebnahme', { type: 'date' })}
        ${field(`anlagen.${i}.eeg_ende`, 'EEG-Vergütung bis', { type: 'date', hint: a.eeg_ende ? 'eingetragen – leeren für die übliche Regel' : end ? `leer = ${dateDe(end)} (20 Jahre, bis Jahresende)` : 'leer = 20 Jahre nach Inbetriebnahme, bis Jahresende' })}
      </div>`);
    }).join('');
    const sum = ['z1', 'z2'].map(z => {
      const l = draft.anlagen.filter(a => a.zaehler === z);
      return l.length ? `${METER[z]}: ${l.length} ${l.length > 1 ? 'Anlagen' : 'Anlage'}, ${HW.num(l.reduce((s, a) => s + (Number(a.kwp) || 0), 0), 1)} kWp` : '';
    }).filter(Boolean).join(' · ');
    return list + `<button type="button" class="st-add" data-add="anlagen">+ PV-Anlage hinzufügen</button>` + (sum ? `<p class="st-hint">${sum}</p>` : '');
  }

  function swapsHtml() {
    const list = draft.zaehlertausch.map((t, i) => {
      const art = artOf(t), f = cfg.fixed.faktor[t.zaehler];
      const title = `${t.zaehler === 'z1' ? 'Zähler 1' : 'Zähler 2'} · ${t.ab ? `${dateDe(t.ab)} ${t.ab.slice(11, 16)} Uhr` : 'Zeitpunkt fehlt'} · ${ART[art]}`;
      return item(`zaehlertausch.${i}`, title, `<div class="st-grid">
        ${field(`zaehlertausch.${i}.zaehler`, 'Zähler', { type: 'select', options: METER })}
        <label class="st-field"><span class="st-label">Was wurde getauscht?</span><span class="st-input"><select data-art="${i}">${Object.entries(ART).map(([k, v]) => `<option value="${k}"${k === art ? ' selected' : ''}>${v}</option>`).join('')}</select></span></label>
        ${field(`zaehlertausch.${i}.ab`, 'Zeitpunkt (laut Protokoll)', { type: 'datetime', hint: 'auf die Stunde genau reicht' })}
      </div>
      <p class="st-sub">Alter Zähler beim Ausbau – Stände vom Display, ohne Faktor</p>
      <div class="st-grid">
        ${field(`zaehlertausch.${i}.alt.bezug_kwh`, 'Bezug (1.8.0)', { unit: 'kWh' })}
        ${field(`zaehlertausch.${i}.alt.einspeisung_kwh`, 'Einspeisung (2.8.0)', { unit: 'kWh' })}
      </div>` + (t.neu ? `
      <p class="st-sub">Neuer Zähler beim Einbau</p>
      <div class="st-grid">
        ${field(`zaehlertausch.${i}.neu.bezug_kwh`, 'Bezug (1.8.0)', { unit: 'kWh' })}
        ${field(`zaehlertausch.${i}.neu.einspeisung_kwh`, 'Einspeisung (2.8.0)', { unit: 'kWh' })}
      </div>` : '') + (t.faktor_alt != null ? `
      <div class="st-grid">
        ${field(`zaehlertausch.${i}.faktor_alt`, 'Wandlerfaktor vor dem Tausch', { unit: '×', hint: `Der neue Faktor gehört in die Docker- bzw. Add-on-Konfiguration (HOFWATT_FAKTOR_${t.zaehler.toUpperCase()}, zurzeit ×${HW.num(f)}), siehe ZAEHLERWECHSEL.md.` })}
      </div>` : ''));
    }).join('');
    return list + `<button type="button" class="st-add" data-add="zaehlertausch">+ Tausch eintragen</button>`;
  }

  function watchHtml() {
    const w = cfg.ueberwachung, active = cfg.editable.aktive_zaehler;
    const status = !w.active ? `<p><b>Startet in ${w.days_left} ${w.days_left === 1 ? 'Tag' : 'Tagen'}</b> – die Prüfungen brauchen vier Wochen Messdaten zum Vergleich.</p>`
      : w.items.length ? `<p><b>Aktuell ${w.items.length === 1 ? 'eine Auffälligkeit' : `${w.items.length} Auffälligkeiten`}:</b> ${w.items.map(a => esc(a.title)).join(' · ')} (Details in der Übersicht, auch ausgeblendete)</p>`
      : '<p><b>Aktiv</b> – zurzeit keine Auffälligkeiten.</p>';
    return `<section class="card st-watch"><h3>Überwachung</h3>${status}
      <p class="st-hint">Verglichen wird mit dem eigenen Verlauf der vier Wochen davor, nur mit gemessenen Stunden. Hinweise erscheinen oben in der Übersicht und lassen sich dort ausblenden. Geprüft wird:</p>
      <ul>${active === 'beide' ? `
        <li>Volleinspeisung liefert nichts, obwohl an Zähler 1 Überschuss eingespeist wird (die Sonne scheint) – mindestens zwei Stunden am Stück</li>
        ` : ''}${active === 'z1' ? '' : `<li>Volleinspeisung hat einen ganzen Tag kaum etwas geliefert (Ausfall oder Schnee)</li>`}
        ${active === 'beide' ? `        <li>Volleinspeisung liefert mittags mindestens 25 % weniger als sonst bei vergleichbarer Sonne (z. B. ein Wechselrichter oder Strang aus)</li>
        <li>Überschuss an Zähler 1 mindestens 40 % kleiner als sonst bei vergleichbarer Sonne (Eigenverbrauchsanlage oder höherer Verbrauch)</li>` : ''}
        <li>Grundlast nachts über eine Woche um mindestens 25 % und 0,4 kW gestiegen, oder eine einzelne Nacht mit ungewöhnlich hohem Verbrauch</li>
      </ul></section>`;
  }

  function lockHtml() {
    if (!cfg.pin_set) return '<p class="st-hint">Ändern ist ausgeschaltet: Es ist keine PIN gesetzt, oder sie steht noch auf „bitte-aendern“ (NAS: <code>HOFWATT_EINSTELLUNGEN_PIN</code> in der Docker-Konfiguration, Home Assistant: Add-on Hofwatt → Konfiguration).</p>';
    if (pin != null) return '<div class="st-lockrow"><span class="st-unlocked">Bearbeiten aktiv</span><button type="button" class="st-btn" data-act="lock">Sperren</button></div>';
    return `<form class="st-lockrow" data-act="unlock"><input type="password" inputmode="numeric" autocomplete="off" placeholder="PIN" aria-label="PIN" class="st-pin">` +
      `<button class="st-btn st-primary">Bearbeiten</button></form><small class="st-err st-pinmsg">${esc(note)}</small>`;
  }

  function render() {
    const f = cfg.fixed, scroll = window.scrollY;
    const saved = cfg.saved_at ? `zuletzt gespeichert am ${HW.dateStr(cfg.saved_at)}, ${HW.timeStr(cfg.saved_at)} Uhr` : 'noch nie gespeichert – es gelten die Vorgaben';
    root.innerHTML = `
      <div class="st-head">
        <h2 class="ak-title">Einstellungen</h2>
        <p class="ak-intro">Zähler, Strompreise, PV-Anlagen, Vorgaben für den Akku-Rechner und Zählertausch. Ansehen kann jeder, ändern nur mit PIN.</p>
        ${lockHtml()}
      </div>
      <div class="st-errors" ${errors.length ? '' : 'hidden'}><b>Nicht gespeichert – bitte prüfen:</b><ul>${errors.map(e => `<li>${esc(e.feld ? `${e.feld}: ${e.text}` : e.text)}</li>`).join('')}</ul></div>
      <fieldset class="st-form" ${pin != null ? '' : 'disabled'}>
        <section class="card"><h3>Zähler</h3><div class="st-grid">
          ${field('aktive_zaehler', 'Zähler in Betrieb', { type: 'select', options: { beide: 'Beide Zähler', z1: `Nur ${METER.z1}`, z2: `Nur ${METER.z2}` }, hint: 'Ein abgeschalteter Zähler wird nicht angezeigt, nicht mitgerechnet und nicht überwacht. Schon gespeicherte Messwerte bleiben erhalten.' })}
        </div></section>
        <section class="card"><h3>Strompreise</h3><p class="st-hint">Netto. Gelten als Vorgabe im Akku-Rechner und bleiben über die Jahre gleich.</p><div class="st-grid">
          ${field('tarife.strompreis_ct', 'Strompreis Netzbezug', { unit: 'ct/kWh', hint: 'Arbeitspreis inkl. Netzentgelte, Umlagen, Stromsteuer' })}
          ${field('tarife.nach_eeg_ct', 'Vergütung nach EEG-Ende', { unit: 'ct/kWh', hint: 'für kleine Anlagen bis 100 kW: Marktwert Solar abzüglich Pauschale, zuletzt etwa 3–5 ct' })}
          ${field('tarife.einspeiseverguetung_ct', 'Einspeisevergütung Überschuss', { unit: 'ct/kWh', hint: 'nur, solange keine PV-Anlage an Zähler 1 eingetragen ist' })}
        </div></section>
        <section class="card"><h3>PV-Anlagen</h3><p class="st-hint">Jede Anlage mit eigener Vergütung und eigenem EEG-Ende. Der Akku-Rechner nutzt die Anlagen an Zähler 1: Ihr Überschuss wird nach kWp aufgeteilt, wie es auch der Netzbetreiber macht.</p>
          ${plantsHtml()}
        </section>
        <section class="card"><h3>Vorgaben für den Akku-Rechner</h3><p class="st-hint">Startwerte der Regler auf der Akku-Seite. Dort lassen sie sich zum Ausprobieren verstellen, ohne etwas zu speichern.</p><div class="st-grid">
          ${field('akku.preis_eur_kwh', 'Akkupreis je kWh', { unit: '€/kWh', hint: 'netto inkl. Einbau; Angebote 2026 für 30–100 kWh: etwa 400–750 €/kWh' })}
          ${field('akku.fixkosten_eur', 'Fixkosten', { unit: '€', hint: 'Elektroinstallation, Steuerung, Anmeldung' })}
          ${field('akku.wirkungsgrad_prozent', 'Wirkungsgrad', { unit: '%', hint: 'Laden + Entladen zusammen, LFP typisch 85–90 %' })}
          ${field('akku.alterung_prozent', 'Alterung', { unit: '%/Jahr', hint: 'Kapazitätsverlust, LFP 1–2 %' })}
          ${field('akku.lebensdauer_jahre', 'Lebensdauer', { unit: 'Jahre' })}
          ${field('akku.laufende_kosten_prozent', 'Laufende Kosten', { unit: '%/Jahr', hint: 'Versicherung und Reparaturen nach der Garantie, von der Anschaffung' })}
        </div></section>
        <section class="card"><h3>Zähler- und Wandlertausch</h3><p class="st-hint">Nach einem Tausch durch den Messstellenbetreiber hier eintragen, mit den Angaben aus dem Wechselprotokoll. Die App rechnet dann alle Daten durchgehend weiter. Anleitung: ZAEHLERWECHSEL.md</p>
          ${swapsHtml()}
        </section>
      </fieldset>
      ${watchHtml()}
      <section class="card"><h3>Technik <small class="st-hint">nur in der Docker- bzw. Add-on-Konfiguration änderbar</small></h3>
        <dl class="st-fixed">
          <dt>Wandlerfaktor Zähler 1</dt><dd>×${HW.num(f.faktor.z1)}</dd>
          <dt>Wandlerfaktor Zähler 2</dt><dd>×${HW.num(f.faktor.z2)}</dd>
          <dt>Leistung umgekehrt</dt><dd>${f.leistung_invertiert.length ? f.leistung_invertiert.join(', ') : 'nein'}</dd>
          <dt>Plausibilitätsgrenze</dt><dd>${HW.num(f.max_kw)} kW</dd>
          <dt>Löschschlüssel der Datenbank</dt><dd>${f.loeschen_offen ? '<b>nicht geändert</b><br><small>Jedes Gerät, das die Datenbank erreicht, kann alle Messwerte löschen. <code>-deleteAuthKey</code> bei victoriametrics und <code>VM_DELETE_KEY</code> bei backup auf dieselbe eigene Zeichenfolge setzen.</small>' : 'eigener Schlüssel'}</dd>
          <dt>Einstellungsdatei</dt><dd>${esc(f.datei)}<br><small>${saved}</small></dd>
        </dl>
        <p class="st-hint">Diese Werte braucht auch Telegraf. Ändern: Container Manager → Projekt „hofwatt“ → YAML bearbeiten und neu erstellen (bzw. .env und ./deploy.sh), in Home Assistant: Add-on Hofwatt → Konfiguration. Ein falsch eingetragener Faktor wirkt nach der Korrektur rückwirkend auf alle Daten.</p>
      </section>
      <div class="st-bar" ${pin != null && (dirty() || note) ? '' : 'hidden'}>
        <span class="st-barmsg">${esc(note)}</span>
        <button type="button" class="st-btn" data-act="reset" ${dirty() ? '' : 'disabled'}>Verwerfen</button>
        <button type="button" class="st-btn st-primary" data-act="save" ${dirty() ? '' : 'disabled'}>Speichern</button>
      </div>`;
    for (const e of errors) {
      const msg = root.querySelector(`[data-err="${e.loc}"]`);
      if (msg) msg.textContent = e.text;
      const input = root.querySelector(`[data-path="${e.loc}"]`);
      if (input) input.classList.add('is-invalid');
    }
    window.scrollTo(0, scroll);
  }

  function updateBar() {
    const d = dirty();
    if (d && note) { note = ''; root.querySelector('.st-barmsg').textContent = ''; }
    root.querySelector('.st-bar').hidden = pin == null || !(d || note);
    root.querySelectorAll('[data-act=save], [data-act=reset]').forEach(b => (b.disabled = !d));
  }

  function parse(el) {
    const t = el.dataset.type, raw = el.value;
    if (t === 'num') { const s = raw.trim().replace(/\s/g, '').replace(',', '.'); return s === '' ? null : Number.isFinite(Number(s)) ? Number(s) : raw; }
    if (t === 'date' || t === 'datetime') return raw || null;
    return raw;
  }

  function onInput(e) {
    const el = e.target;
    if (el.dataset.path) {
      put(draft, el.dataset.path, parse(el));
      el.classList.remove('is-invalid');
      // Datum, Auswahl: abhängige Anzeigen (EEG-Ende, Überschriften) neu zeichnen
      if (e.type === 'change' && el.dataset.type !== 'num' && el.dataset.type !== 'text') render();
      else if (e.type === 'change' && el.dataset.path.endsWith('.name')) render();
      else updateBar();
    } else if (el.dataset.art != null && e.type === 'change') {
      const t = draft.zaehlertausch[Number(el.dataset.art)], art = el.value;
      t.neu = art === 'wandler' ? null : t.neu || { bezug_kwh: 0, einspeisung_kwh: 0 };
      t.faktor_alt = art === 'zaehler' ? null : t.faktor_alt ?? cfg.fixed.faktor[t.zaehler];
      render();
    }
  }

  async function onClick(e) {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.add === 'anlagen') {
      draft.anlagen.push({ name: '', zaehler: 'z1', kwp: null, verguetung_ct: null, inbetriebnahme: null, eeg_ende: null });
      render(); root.querySelector(`[data-path="anlagen.${draft.anlagen.length - 1}.name"]`).focus();
    } else if (b.dataset.add === 'zaehlertausch') {
      const now = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }).format(new Date());
      draft.zaehlertausch.push({ zaehler: 'z1', ab: `${now.slice(0, 10)}T${now.slice(11, 13)}:00`, alt: { bezug_kwh: null, einspeisung_kwh: null }, neu: { bezug_kwh: 0, einspeisung_kwh: 0 }, faktor_alt: null });
      render();
    } else if (b.dataset.del) {
      const [list, i] = b.dataset.del.split('.');
      if (!confirm(`${list === 'anlagen' ? 'Diese PV-Anlage' : 'Diesen Tausch'} entfernen? Wirksam erst nach „Speichern“.`)) return;
      draft[list].splice(Number(i), 1);
      errors = []; render();
    } else if (b.dataset.act === 'lock') {
      if (dirty() && !confirm('Ungespeicherte Änderungen verwerfen?')) return;
      pin = null; draft = clone(cfg.editable); errors = []; note = ''; render();
    } else if (b.dataset.act === 'reset') {
      draft = clone(cfg.editable); errors = []; note = ''; render();
    } else if (b.dataset.act === 'save') {
      b.disabled = true; b.textContent = 'Speichere …';
      try {
        const r = await send('PUT', 'api/settings', draft);
        if (r.ok) { cfg = r.data; draft = clone(cfg.editable); errors = []; note = 'Gespeichert ✓'; window.HWAkku.invalidate(); window.dispatchEvent(new Event('hofwatt-gespeichert')); }
        else if (r.status === 422) { errors = r.data.errors || []; note = ''; window.scrollTo(0, root.offsetTop); }
        else if (r.status === 403 || r.status === 429) { pin = null; note = r.data.detail; errors = []; }
        else { errors = [{ loc: '', feld: '', text: r.data.detail || `Fehler ${r.status}` }]; }
      } catch (err) { errors = [{ loc: '', feld: '', text: err.message }]; }
      render();
    }
  }

  async function onSubmit(e) {
    e.preventDefault();
    const input = e.target.querySelector('.st-pin'), btn = e.target.querySelector('button');
    if (!input.value.trim()) { input.focus(); return; }
    btn.disabled = true; btn.textContent = 'Prüfe …';
    pin = input.value.trim();
    try {
      const r = await send('POST', 'api/settings/pin');
      if (!r.ok) { note = r.data.detail || `Fehler ${r.status}`; pin = null; } else note = '';
    } catch (err) { note = err.message; pin = null; }
    render();
    if (pin == null) root.querySelector('.st-pin').focus();
  }

  async function show(el) {
    root = el;
    if (!root.dataset.listening) {
      root.dataset.listening = '1';
      root.addEventListener('input', onInput);
      root.addEventListener('change', onInput);
      root.addEventListener('click', onClick);
      root.addEventListener('submit', onSubmit);
    }
    if (dirty()) { render(); return; }  // ungespeicherte Änderungen behalten
    if (!cfg) root.innerHTML = '<p class="ak-intro">Lade Einstellungen …</p>';
    try {
      cfg = await HW.api('api/settings');
      draft = clone(cfg.editable); errors = []; note = '';
      render();
    } catch (err) { root.innerHTML = `<p class="ak-intro">Die Einstellungen konnten nicht geladen werden: ${esc(err.message)}</p>`; }
  }

  // Beim Verlassen der Seite mit ungespeicherten Änderungen nachfragen
  const canLeave = () => !dirty() || confirm('Ungespeicherte Änderungen verwerfen?') && ((draft = clone(cfg.editable)), (errors = []), true);
  window.addEventListener('beforeunload', e => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });

  return { show, canLeave };
})();
