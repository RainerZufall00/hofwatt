// Gemeinsame Steuerung der Übersicht: Zeitraum, Blättern, Balkenauswahl, Ansichten, „aktualisiert vor“.
// Bedienelemente werden per data-Attribut gefunden: [data-unit], [data-nav="prev|next"], [data-view], [data-pane].
function createOverview(render) {
  const st = { unit: 'day', anchor: HW.todayAnchor(), selected: null, view: location.hash === '#akku' ? 'akku' : 'uebersicht' };
  let akku = null;

  function go() {
    document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('is-active', b.dataset.view === st.view));
    document.querySelectorAll('[data-pane]').forEach(p => (p.hidden = p.dataset.pane !== st.view));
    if (st.view === 'akku') {
      if (!akku) akku = mountAkku(document.querySelector('[data-akku]'), render.akkuOpts || {});
      akku.update();
      return;
    }
    const p = HW.period(st.unit, st.anchor);
    const s = HW.summary(p);
    document.querySelectorAll('[data-unit]').forEach(b => { const on = b.dataset.unit === st.unit; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', on); });
    document.querySelectorAll('[data-nav="next"]').forEach(b => (b.disabled = !HW.canNext(st.unit, st.anchor)));
    document.querySelectorAll('[data-nav="prev"]').forEach(b => (b.disabled = !HW.canPrev(st.unit, st.anchor)));
    document.querySelectorAll('[data-period-label]').forEach(e => (e.textContent = p.label));
    render(st, p, s, i => { st.selected = st.selected === i ? null : i; go(); });
  }

  document.addEventListener('click', e => {
    const u = e.target.closest('[data-unit]');
    if (u) {
      st.unit = u.dataset.unit; st.selected = null;
      if (HW.period(st.unit, st.anchor).end <= HW.START) { const l = HW.local(HW.START); st.anchor = { y: l.y, m: l.m, d: l.d }; }
      go(); return;
    }
    const n = e.target.closest('[data-nav]');
    if (n && !n.disabled) { st.anchor = HW.shift(st.unit, st.anchor, n.dataset.nav === 'next' ? 1 : -1); st.selected = null; go(); return; }
    const v = e.target.closest('[data-view]');
    if (v) { st.view = v.dataset.view; history.replaceState(null, '', st.view === 'akku' ? '#akku' : '#'); window.scrollTo(0, 0); go(); }
  });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => st.view === 'uebersicht' && go(), 80); });

  // Live-Werte und „aktualisiert vor X s“ (TelePeriod 10 s)
  let ago = 3;
  const tick = () => {
    ago = ago >= 10 ? 1 : ago + 1;
    document.querySelectorAll('[data-ago]').forEach(e => (e.textContent = `Zuletzt aktualisiert vor ${ago} s`));
  };
  tick(); setInterval(tick, 1000);
  const live = HW.live();
  document.querySelectorAll('[data-live="einspeisung"]').forEach(e => (e.textContent = HW.power(live.einspeisung)));
  document.querySelectorAll('[data-live="bezug"]').forEach(e => (e.textContent = HW.power(live.bezug)));

  go();
  return { st, go };
}

// Detailzeilen für einen ausgewählten Balken
function detailRows(b) {
  const t = b.totals;
  return [
    { cls: 'voll', label: 'Volleinspeisung', v: HW.energyStr(t.voll) },
    { cls: 'ueber', label: 'Überschuss eingespeist', v: HW.energyStr(t.ueber) },
    { cls: 'bezug', label: 'Aus dem Netz bezogen', v: HW.energyStr(t.bezug), sub: t.bezugZ2 > 0.05 ? `davon ${HW.energyStr(t.bezugZ2)} Standby Volleinspeisung` : '' },
  ];
}

function metersRows() {
  const m = HW.meters();
  const raw = v => `${HW.num(v, 1)} kWh`;
  return {
    factor: m.factor,
    rows: [
      { z: 'Zähler 1', what: 'Bezug aus dem Netz', v: HW.energyStr(m.z1.bezug), exact: `${HW.num(m.z1.bezug, 1)} kWh`, raw: raw(m.z1.bezugRoh) },
      { z: 'Zähler 1', what: 'Überschuss eingespeist', v: HW.energyStr(m.z1.einspeisung), exact: `${HW.num(m.z1.einspeisung, 1)} kWh`, raw: raw(m.z1.einspeisungRoh) },
      { z: 'Zähler 2', what: 'Volleinspeisung', v: HW.energyStr(m.z2.einspeisung), exact: `${HW.num(m.z2.einspeisung, 1)} kWh`, raw: raw(m.z2.einspeisungRoh) },
      { z: 'Zähler 2', what: 'Bezug (Standby)', v: HW.energyStr(m.z2.bezug), exact: `${HW.num(m.z2.bezug, 1)} kWh`, raw: raw(m.z2.bezugRoh) },
    ],
  };
}

const UNIT_PREV = { day: 'gestern', week: 'Vorwoche', month: 'Vormonat', year: 'Vorjahr' };
function compareText(p, s, key = 'pctEinspeisung') {
  const pct = s[key];
  if (pct == null) return 'kein Vergleich möglich (keine Daten im Vorzeitraum)';
  const l = HW.local(HW.NOW);
  const when = p.running ? (p.unit === 'day' ? ` bis ${String(l.h).padStart(2, '0')}:${String(l.mi).padStart(2, '0')} Uhr` : ' zum gleichen Zeitpunkt') : '';
  return `${HW.pctStr(pct)} ggü. ${UNIT_PREV[p.unit]}${when}`;
}
