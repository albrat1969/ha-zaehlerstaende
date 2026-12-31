// Oberfläche, Speicherung, Fotos, Sicherung. Rechenlogik: logic.js
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const { fmt, dt, dn, MON } = L;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const ICON = {
  bolt: 'M13 2L5 14h6l-1 8 8-12h-6z', flame: 'M12 22a6.500 6.500 0 0 0 6.500-6.500C18.500 10 13 8.500 13.500 2 9 4.500 5.500 10 5.500 15.500A6.500 6.500 0 0 0 12 22zM12 22a3 3 0 0 1-3-3c0-2 2-3 3-5 1 2 3 3 3 5a3 3 0 0 1-3 3z',
  drop: 'M12 3s6.500 7 6.500 11.500a6.500 6.500 0 0 1-13 0C5.500 10 12 3 12 3z', heat: 'M7 3c-2 3 2 5 0 8s2 5 0 8M12 3c-2 3 2 5 0 8s2 5 0 8M17 3c-2 3 2 5 0 8s2 5 0 8',
  tank: 'M5 6c0-1.700 3.100-3 7-3s7 1.300 7 3v12c0 1.700-3.100 3-7 3s-7-1.300-7-3zM5 6c0 1.700 3.100 3 7 3s7-1.300 7-3M5 14c0 1.700 3.100 3 7 3s7-1.300 7-3', wood: 'M7 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM7 8h11a4 4 0 0 1 0 8H7M7 12h.01',
  sun: 'M12 16.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.400 1.400M17.600 17.600L19 19M5 19l1.400-1.400M17.600 6.400L19 5', out: 'M4 20h16M12 16V4M7 9l5-5 5 5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', gauge: 'M4 5h16v14H4zM8 9v6M12 9v6M16 9v6',
  home: 'M4 5h16v14H4zM8 9v6M12 9v6M16 9v6', log: 'M8 6h13M8 12h13M8 18h13M3.500 6h.01M3.500 12h.01M3.500 18h.01', stat: 'M4 21V11M10 21V4M16 21v-8M21 21H2',
  doc: 'M6 2h8l5 5v15H6zM14 2v5h5M9 13h7M9 17h7', more: 'M5 12h.01M12 12h.01M19 12h.01', house: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6', price: 'M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h3',
  clip: 'M20 11l-8.500 8.500a5 5 0 0 1-7-7L13 4a3.500 3.500 0 0 1 5 5l-8.500 8.500a1.800 1.800 0 0 1-2.500-2.500L14.500 7.500', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18',
};
const icon = (n, c) => `<svg viewBox="0 0 24 24" aria-hidden="true"${c ? ` class="t" style="--c:${esc(c)}"` : ''}><path d="${ICON[n]}"/></svg>`;
const micon = m => icon(m.virt ? 'stat' : L.typ(m)[5], L.color(m));
const VIEWS = { uebersicht: ['Übersicht', 'home'], verlauf: ['Verlauf', 'log'], statistik: ['Statistik', 'stat'], dokumente: ['Dokumente', 'doc'], mehr: ['Mehr', 'more'] };

// ---------- Zustand und Speicherung ----------
const S = { units: {}, meters: {}, readings: {}, tariffs: {}, docs: {}, settings: {} };
const TABLES = Object.keys(S);
const host = window.frameElement?.host;
const pref = { get: k => { try { return localStorage.getItem('zs-' + k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('zs-' + k, v); } catch { } } };
let ready = false, driveOn = false, role = { admin: false, adminOnly: true }, people = [];
let failure = '', view = 'uebersicht', arg = '', query = '', limit = 60, form = null, undo = null, allRows = false, trend = 10, csv = null;
let curU = pref.get('unit') || '';
const st = { pgran: 'monat', tab: 'zaehler', m: '', gran: 'monat', art: 'use', kind: 'bar', span: '24', vgl: false, temp: false, kgran: 'jahr' };
const rep = { a: '', b: '' };

const ws = msg => host.hass.callWS(msg);
const clean = o => Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'id').map(([k, v]) => [k, v === undefined ? null : v]));
async function putMany(table, map) {
  if (!ready) throw new Error('Die Daten sind noch nicht geladen. Bitte kurz warten.');
  const ids = Object.keys(map);
  for (let i = 0; i < ids.length; i += 500) await ws({ type: 'zaehlerstaende/write', table, items: Object.fromEntries(ids.slice(i, i + 500).map(k => [k, map[k] && clean(map[k])])) });
}
const put = (table, id, rec) => putMany(table, { [id]: rec });

// Fotos und Dokumente: Home Assistant braucht für Bilder und Downloads signierte Adressen
const API = '/api/zaehlerstaende/';
const sign = async path => (await ws({ type: 'auth/sign_path', path, expires: 3600 })).path;
const fileUrl = (f, mode) => sign(`${API}files/${f.id}/${mode}/${encodeURIComponent((f.name || 'Datei').replace(/[\\/]/g, '_'))}`);
const call = async (path, init) => { const r = await host.hass.fetchWithAuth(API + path, init); if (!r.ok) throw new Error((await r.json().catch(() => null))?.message || (r.status === 404 ? 'Datei nicht gefunden.' : `Fehler ${r.status}`)); return r; };
const upload = async (blob, type) => (await call('files', { method: 'POST', body: blob, headers: { 'Content-Type': type || blob.type } })).json();
const images = root => root.querySelectorAll('[data-f]').forEach(async el => { try { el[el.tagName === 'IMG' ? 'src' : 'href'] = await fileUrl({ id: el.dataset.f, name: el.dataset.n }, 'view'); } catch { } });
const download = path => { const l = document.createElement('a'); l.href = path; l.download = ''; document.body.append(l); l.click(); l.remove(); };

// Rechner je Zähler, bis sich etwas ändert
let calcs = new Map(), byMeter = null;
const fresh = () => { calcs = new Map(); byMeter = null; };
function rowsOf(table, id) {
  if (!byMeter) { byMeter = { readings: {}, tariffs: {}, docs: {} }; for (const t of Object.keys(byMeter)) for (const r of Object.values(S[t])) (byMeter[t][r.m] ||= []).push(r); }
  return byMeter[table][id] || [];
}
const C = id => { if (!calcs.has(id)) calcs.set(id, L.build(id, S.meters, i => rowsOf('readings', i), i => rowsOf('tariffs', i), C)); return calcs.get(id); };
const unitOf = m => S.units[m.u];
const place = m => { const u = unitOf(m); return u ? [u.objekt, u.name].filter(Boolean).join(' › ') : 'Ohne Zuordnung'; };
const order = (a, b) => { const x = unitOf(a), y = unitOf(b); return (x ? 0 : 1) - (y ? 0 : 1) || (x?.sort || 0) - (y?.sort || 0) || place(a).localeCompare(place(b)) || (a.sort || 0) - (b.sort || 0) || (a.name || '').localeCompare(b.name || ''); };
const meters = (all = false) => Object.values(S.meters).filter(m => (all || m.aktiv !== false) && (!curU || m.u === curU)).sort(order);
const units = () => Object.values(S.units).sort((a, b) => (a.sort || 0) - (b.sort || 0) || (a.objekt || '').localeCompare(b.objekt || '') || (a.name || '').localeCompare(b.name || ''));
const dg = m => m.dec ?? 1;
const cur = () => { const c = host?.hass?.config?.currency || 'EUR'; return { EUR: '€', CHF: 'CHF' }[c] || c; };
const eur = n => n == null ? '–' : `${fmt(n, 2)} ${cur()}`;
const amount = (v, m, d = dg(m)) => `${fmt(v, d)} ${esc(L.unit(m))}`;
const priceUnit = m => (m.faktor || 1) !== 1 ? 'kWh' : L.unit(m);
const sum = r => r.s + (r.s2 || 0);

async function connect() {
  const take = (t, items) => { for (const [id, r] of Object.entries(items)) if (r) S[t][id] = { ...r, id }; else delete S[t][id]; };
  await host.hass.connection.subscribeMessage(m => {
    if (m.role) role = m.role;
    if (m.full) { for (const t of TABLES) { S[t] = {}; take(t, m.full[t] || {}); } ready = true; } else take(m.table, m.items);
    fresh(); paint();
  }, { type: 'zaehlerstaende/subscribe' });
  if (role.admin) people = (await ws({ type: 'config/auth/list' }).catch(() => [])).filter(u => u.is_active && !u.system_generated).map(u => ({ id: u.id, name: u.name || u.username || 'Ohne Namen', admin: u.is_owner || u.group_ids.includes('system-admin') }));
}
let raf = 0;
const paint = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };

// Aktueller Wert eines Sensors in der Einheit des Zählers
const raw_ = (m, field = 'entity') => { const s = m[field] && host.hass.states[m[field]], v = s ? parseFloat(s.state) : NaN; return isFinite(v) && isFinite(s.state) ? L.convert(v, s.attributes.unit_of_measurement, L.unit(m)) : null; };
// samt Korrekturfaktor und Abgleich, weil der Sensor oft etwas anders und von einem anderen Startwert zählt als der Zähler
const live = (m, field = 'entity') => { const v = raw_(m, field); return v == null || m.typ === 'sensor' ? v : field === 'entity' ? v * (m.fak || 1) + (m.off || 0) : v * (m.fak2 || 1) + (m.off2 || 0); };

// ---------- Hinweise und Rückfragen ----------
let toastT;
function toast(msg, back) {
  const t = $('#toast'); undo = back || null;
  t.firstElementChild.textContent = msg; t.lastElementChild.hidden = !back; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; undo = null; }, back ? 8000 : 5000);
}
function ask(title, text, yes, danger) {
  const d = $('#ask');
  d.innerHTML = `<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="btns"><button class="btn ${danger ? 'bad' : ''}" value="1">${esc(yes)}</button><button class="btn alt" value="">Abbrechen</button></div>`;
  return new Promise(r => { d.onclick = e => { if (e.target.tagName === 'BUTTON') d.close(e.target.value); }; d.oncancel = () => { d.returnValue = ''; }; d.onclose = () => { d.onclick = d.onclose = d.oncancel = null; r(d.returnValue === '1'); }; d.returnValue = ''; d.showModal(); });
}
const say = e => {
  if (e?.code === 'unauthorized') return 'Dafür fehlt deinem Benutzer die Berechtigung.';
  if (typeof e === 'number' || e?.code === 3) return 'Keine Verbindung zu Home Assistant.';
  return e?.message || 'Das hat nicht geklappt.';
};

// ---------- Bausteine ----------
const kpi = (l, v, s = '', c = '') => `<div><dt>${l}</dt><dd${c ? ` class="${c}"` : ''}>${v}${s ? `<em>${s}</em>` : ''}</dd></div>`;
const opt = (list, v) => list.map(o => { const [k, n] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(k)}"${String(k) === String(v ?? '') ? ' selected' : ''}>${esc(n)}</option>`; }).join('');
const meterOpts = (v, test = () => true, all = true) => {
  const g = {}; for (const m of Object.values(S.meters).sort(order)) if (m.id === v || (test(m) && (all || m.aktiv !== false))) (g[place(m)] ||= []).push([m.id, m.name + (m.aktiv === false ? ' (inaktiv)' : '')]);
  return Object.entries(g).map(([n, l]) => `<optgroup label="${esc(n)}">${opt(l, v)}</optgroup>`).join('');
};
const chips = (list, on, a) => `<div class="chips">${list.map(([k, n]) => `<button data-a="${a}" data-k="${k}" aria-pressed="${String(k) === String(on)}">${n}</button>`).join('')}</div>`;
const ago = d => { const n = L.day(L.today()) - L.day(d); return n === 0 ? 'heute' : n === 1 ? 'gestern' : n > 0 ? `vor ${n} Tagen` : dt(d); };
const digits = (v, d) => { const [a, b] = Math.abs(v).toFixed(d).split('.'); return `<div class="odo z" role="img" aria-label="${fmt(v, d)}">${v < 0 ? '<s>−</s>' : ''}${a.padStart(5, '0').split('').map(c => `<b>${c}</b>`).join('')}${b ? `<s>,</s>${b.split('').map(c => `<b class="d">${c}</b>`).join('')}` : ''}`; };
const isDue = m => { const d = L.due(m, C(m.id).rows); return !!d && d <= L.today(); };
function tags(m, c) {
  const out = [], T = L.day(L.today()), last = c.last, due = L.due(m, c.rows);
  if (m.virt) out.push(['', 'virtuell']);
  else if (!last) out.push(['w', 'noch keine Ablesung']);
  else if (due && due <= L.today()) out.push(['w', m.entity && m.auto ? 'Kontrolle fällig' : 'Ablesung fällig']);
  if (last && c.tariffs.length) { const s = L.billingStart(m, T); if (T - s >= 2 && T - s <= 60 && c.from < s && !c.rows.some(r => Math.abs(r.day - s) <= 7)) out.push(['e', `Stichtag ${dn(s)} fehlt`]); }
  if (m.warned?.laeuft) out.push(['e', 'Wasser läuft durch']);
  if (m.warned?.hoch && T - L.day(m.warned.hoch) < 7) out.push(['w', 'Verbrauch auffällig']);
  if (m.warned?.stumm) out.push(['e', 'Sensor ausgefallen']); else if (sensorBehind(m, c)) out.push(['e', 'Sensor prüfen']);
  return out.map(([k, t]) => `<span class="tag ${k}">${t}</span>`).join('');
}
const sensorBehind = (m, c) => { const v = m.entity && m.auto && m.dir !== 'ab' && !c.sensor && c.last ? live(m) : null; return v != null && v < c.last.s - 1e-3; };
function meterRow(m) {
  const c = C(m.id), last = c.last, rate = c.rate(), y = c.yearly();
  const info = [last ? `${ago(last.d)}${last.auto ? ', automatisch' : ''}` : m.virt && c.to != null ? `Daten bis ${dn(c.to)}` : '', rate != null ? `Ø ${amount(rate, m, 2)}/Tag` : '', y != null ? `${eur(y)} ${L.isYield(m) ? 'Ertrag ' : ''}im Jahr` : ''].filter(Boolean).join(' · ');
  return `<li class="meter"><button class="row" data-a="meter" data-id="${esc(m.id)}">${micon(m)}<span><strong>${esc(m.name)}</strong><small>${info}</small>${tags(m, c)}</span><span class="amt">${last ? `${fmt(last.s, dg(m))}<small>${esc(L.unit(m))}</small>${m.ht && last.s2 != null ? `<small>NT ${fmt(last.s2, dg(m))}</small>` : ''}` : rate != null ? `${fmt(rate * 365, 0)}<small>${esc(L.unit(m))}/Jahr</small>` : ''}</span></button>${m.virt ? '' : `<button class="plus" data-a="read" data-id="${esc(m.id)}" aria-label="${esc(m.name)} ablesen">${icon('plus')}</button>`}</li>`;
}
function readingRow(r, m, name) {
  const extra = [r.w ? (m.dir === 'ab' ? 'Nachfüllung' : 'Zählerwechsel') : '', r.t != null ? `${fmt(r.t, 1)} °C` : '', r.auto ? 'automatisch' : '', r.note ? esc(r.note) : '', r.files?.length ? 'Foto' : ''].filter(Boolean).join(' · ');
  return `<li><button class="row" data-a="edit" data-t="readings" data-id="${esc(r.id)}">${micon(m)}<span><strong>${name ? esc(m.name) : dt(r.d)}</strong><small>${[name ? dt(r.d) : '', r.use != null && !name ? `${amount(r.use, m)} verbraucht${r.days > 0 ? `, ${fmt(r.use / r.days, 2)}/Tag` : ''}` : r.use != null ? `${amount(r.use, m)}` : '', extra].filter(Boolean).join(' · ')}</small></span><span class="amt">${fmt(r.s, dg(m))}<small>${m.ht ? `NT ${fmt(r.s2, dg(m))}` : esc(L.unit(m))}</small></span></button></li>`;
}

// ---------- Ansichten ----------
const PAGES = {
  uebersicht() {
    const ms = meters(), late = ms.filter(isDue);
    let cost = 0, any = false; for (const m of ms) if (!m.virt) { const y = C(m.id).yearly(); if (y != null) { cost += L.isYield(m) ? -y : y; any = true; } }
    let out = '', g = null; for (const m of ms) { const p = place(m); if (p !== g) { out += `${g === null ? '' : '</ul>'}<h2>${esc(p)}</h2><ul class="list">`; g = p; } out += meterRow(m); }
    return `<section class="hero"><div class="in"><dl class="kpis">${kpi('Aktive Zähler', ms.length)}${kpi('Ablesungen fällig', late.length, late.length ? '' : 'alles erledigt')}${kpi('Kosten im Jahr', any ? `${fmt(cost, 0)} ${cur()}` : '–', any ? 'hochgerechnet, abzüglich Erträge' : 'ab dem ersten Tarif')}</dl></div></section>
      <div class="in">${late.length ? `<div class="run"><span><strong>Ableserunde</strong>${late.length === 1 ? esc(late[0].name) : `${late.length} Zähler sind fällig`}</span><button class="btn" data-a="round">Starten</button></div>` : ''}
      ${out ? out.replace('<h2>', '<h2 style="margin-top:0">') + '</ul>' : '<p class="empty">Hier gibt es keine aktiven Zähler.</p>'}
      <div class="btns"><button class="btn alt" data-a="new" data-k="meter">Zähler anlegen</button></div></div>`;
  },
  zaehler() {
    const m = S.meters[arg], c = C(arg), last = c.last, T = L.day(L.today()), rate = c.rate(), u = unitOf(m), yld = L.isYield(m), warn = sensorBehind(m, c);
    const k = [];
    if (rate != null) {
      const span = c.to - Math.max(c.from, c.to - 365), y = c.yearly();
      k.push(kpi('Ø pro Tag', fmt(rate, 2), `${esc(L.unit(m))}, letzte 12 Monate`), kpi('Pro Jahr', fmt(rate * 365, 0), esc(L.unit(m)) + (span < 365 ? ', hochgerechnet' : '')));
      if (y != null) k.push(kpi((yld ? 'Ertrag' : 'Kosten') + ' pro Jahr', fmt(y, 0) + ' ' + cur()));
      if (c.from <= c.to - 730) { const v = c.total(c.to - 730, c.to - 365); if (v > 0) { const d = (rate * 365 / v - 1) * 100; k.push(kpi('Zum Vorjahr', `${d > 0 ? '+' : ''}${fmt(d, 1)} %`)); } }
      if (c.factor !== 1) k.push(kpi('Energie pro Jahr', fmt(rate * 365 * c.factor, 0), 'kWh'));
      if (u?.personen > 0 && !yld) k.push(kpi('Je Person und Jahr', fmt(rate * 365 / u.personen, 0), esc(L.unit(m))));
      if (u?.flaeche > 0 && !yld) k.push(kpi('Je m² und Jahr', fmt(rate * 365 * c.factor / u.flaeche, 1), c.factor !== 1 ? 'kWh' : esc(L.unit(m))));
    }
    const rows = c.rows.slice().reverse(), docs = rowsOf('docs', arg), tar = c.tariffs.slice().reverse(), now = live(m);
    return `<section class="hero"><div class="in"><small>${esc([L.typ(m)[0], m.nummer && 'Nr. ' + m.nummer, place(m)].filter(Boolean).join(' · '))}${m.aktiv === false ? ' · inaktiv' : ''}</small>
      ${last ? `${digits(last.s, dg(m))}<span>${esc(L.unit(m))}</span></div><small>${dt(last.d)}, ${ago(last.d)}${m.ht ? ` · NT ${amount(last.s2, m)}` : ''}</small>` : `<p style="margin:10px 0 0">${m.virt ? 'Wird aus anderen Zählern berechnet.' : 'Noch keine Ablesung.'}</p>`}</div></section>
      <div class="in plain">${warn ? `<p class="warn"><strong>Der Sensor zeigt weniger als der letzte Stand</strong> (${amount(now, m)}). Deshalb wird nicht automatisch abgelesen. Meist reicht es, den Zähler einmal von Hand abzulesen, dann gleicht die App den Unterschied aus. Wurde der Zähler getauscht, setz dabei das Häkchen bei Zählerwechsel.</p>` : ''}
      ${k.length ? `<dl class="kpis n4">${k.join('')}</dl>` : ''}
      <div class="btns">${m.virt ? '' : `<button class="btn" data-a="read" data-id="${esc(arg)}">Ablesen</button>`}<button class="btn alt" data-a="edit" data-t="meters" data-id="${esc(arg)}">Bearbeiten</button><button class="btn alt" data-a="report" data-id="${esc(arg)}">Bericht</button></div>
      ${m.files?.length && m.files[0].type?.startsWith('image/') ? `<button data-a="open" data-t="meters" data-id="${esc(arg)}" data-i="0"><img class="photo" data-f="${esc(m.files[0].id)}" data-n="${esc(m.files[0].name)}" alt="Foto vom Zähler"></button>` : ''}
      ${m.note ? `<p class="note">${esc(m.note)}</p>` : ''}
      ${L.due(m, c.rows) ? `<p class="note">Erinnerung ${L.erinText(m)}, ${isDue(m) ? 'jetzt fällig' : `nächste am ${dt(L.due(m, c.rows))}`}.</p>` : ''}
      ${m.entity ? `<p class="note">Sensor ${esc(host.hass.states[m.entity]?.attributes.friendly_name || m.entity)}: ${now == null ? 'gerade kein Wert' : amount(now, m)}${m.auto ? `, wird ${AUTO[m.auto].toLowerCase()} abgelesen` : ''}. ${sensorNote(m)}</p>${past[arg]?.count ? `<div class="btns"><button class="btn alt" data-a="past" data-id="${esc(arg)}">Frühere Stände ab ${dt(past[arg].first)} übernehmen</button></div>` : ''}` : ''}
      ${m.virt ? `<h2>Berechnung</h2>${c.parts.length ? `<ul class="list">${(m.parts || []).filter(p => S.meters[p.m]).map(p => `<li><button class="row" data-a="meter" data-id="${esc(p.m)}">${micon(S.meters[p.m])}<strong>${esc(S.meters[p.m].name)}</strong><span class="amt">${p.f < 0 ? '−' : '+'} ${fmt(Math.abs(p.f), 3, 0)} ×</span></button></li>`).join('')}</ul>${c.from == null ? '<p class="note">Die Quellzähler haben noch keinen gemeinsamen Zeitraum mit Ablesungen.</p>' : ''}` : '<p class="note">Es sind keine Quellzähler zugeordnet.</p>'}` : ''}
      ${billing(m, c, T)}${detailCharts(m, c)}
      ${m.virt ? '' : `<h2>Ablesungen</h2>${rows.length ? `<ul class="list">${rows.slice(0, allRows ? 5000 : 12).map(r => readingRow(r, m)).join('')}</ul>` : '<p class="note">Sobald zwei Ablesungen da sind, rechnet die App den Verbrauch aus.</p>'}<div class="btns">${rows.length > 12 && !allRows ? `<button class="btn alt" data-a="allrows">Alle ${rows.length} anzeigen</button>` : ''}${rows.length ? `<button class="btn alt" data-a="csv" data-id="${esc(arg)}">Als CSV</button>` : ''}</div>`}
      ${c.sensor ? '' : `<h2>${yld ? 'Vergütung' : 'Tarife und Abschläge'}</h2>${tar.length ? `<ul class="list">${tar.map(t => `<li><button class="row" data-a="edit" data-t="tariffs" data-id="${esc(t.id)}">${icon('price')}<span><strong>ab ${dt(t.ab)}</strong><small>${esc([t.anbieter, t.g ? `Grundpreis ${eur(t.g)}` : '', t.abschlag ? `Abschlag ${eur(t.abschlag)} im Monat` : ''].filter(Boolean).join(' · '))}</small></span><span class="amt">${fmt(t.p, 4, 2)} ${cur()}<small>je ${esc(priceUnit(m))}${t.p2 != null ? `, NT ${fmt(t.p2, 4, 2)}` : ''}</small></span></button></li>`).join('')}</ul>` : `<p class="note">${yld ? 'Trag die Vergütung ein, dann rechnet die App den Ertrag aus.' : 'Mit Arbeitspreis, Grundpreis und Abschlag rechnet die App Kosten und Nachzahlung aus.'}</p>`}<div class="btns"><button class="btn alt" data-a="new" data-k="tariff">${tar.length ? 'Preisänderung eintragen' : yld ? 'Vergütung eintragen' : 'Tarif eintragen'}</button></div>`}
      <h2>Dokumente</h2>${docs.length ? `<ul class="list">${docs.map(docRow).join('')}</ul>` : '<p class="note">Zum Beispiel Jahresabrechnung, Vertrag oder Eichschein.</p>'}<div class="btns"><button class="btn alt" data-a="new" data-k="doc">Dokument hinzufügen</button></div></div>`;
  },
  verlauf() {
    const q = query.toLowerCase(), list = []; for (const m of meters(true)) if (!m.virt) for (const r of C(m.id).rows) if (!q || [m.name, m.nummer, L.typ(m)[0], place(m), r.note, dt(r.d)].join(' ').toLowerCase().includes(q)) list.push([r, m]);
    list.sort((a, b) => L.byDate(b[0], a[0])); let k = '', out = '';
    for (const [r, m] of list.slice(0, limit)) { const n = r.d.slice(0, 7); if (n !== k) { out += `${k ? '</ul>' : ''}<div class="month"><h3>${MON[+n.slice(5) - 1]} ${n.slice(0, 4)}</h3></div><ul class="list">`; k = n; } out += readingRow(r, m, true); }
    return `<div class="in"><h2>Verlauf</h2><input id="q" class="search" type="search" placeholder="Suchen, z. B. Zähler oder Notiz" aria-label="Verlauf durchsuchen" value="${esc(query)}">${out ? out + '</ul>' : `<p class="empty">${q ? 'Dazu gibt es keine Ablesungen.' : 'Noch keine Ablesungen.'}</p>`}${list.length > limit ? '<div class="btns"><button class="btn alt" data-a="morerows">Weitere anzeigen</button></div>' : ''}</div>`;
  },
  statistik() { return `<div class="in plain"><h2>Statistik</h2>${chips([['zaehler', 'Je Zähler'], ['kosten', 'Kosten gesamt'], ['pv', 'PV']], st.tab, 'tab')}${st.tab === 'kosten' ? costStats() : st.tab === 'pv' ? pvStats() : meterStats()}</div>`; },
  dokumente() {
    const ms = meters(true), ids = new Set(ms.map(m => m.id)), docs = Object.values(S.docs).filter(d => ids.has(d.m)).sort((a, b) => (b.d || '') < (a.d || '') ? -1 : 1);
    const pics = ms.flatMap(m => m.virt ? [] : C(m.id).rows.filter(r => r.files?.length).map(r => [r, m])).sort((a, b) => L.byDate(b[0], a[0]));
    return `<div class="in"><h2>Dokumente</h2>${docs.length ? `<ul class="list">${docs.map(d => docRow(d, true)).join('')}</ul>` : '<p class="note">Hier ist Platz für Jahresabrechnungen, Verträge und Eichscheine.</p>'}<div class="btns"><button class="btn" data-a="new" data-k="doc">Dokument hinzufügen</button></div>
      <h2>Fotos von Ablesungen</h2>${pics.length ? `<ul class="list">${pics.slice(0, 200).map(([r, m]) => `<li><button class="row" data-a="open" data-t="readings" data-id="${esc(r.id)}" data-i="0">${icon('clip')}<span><strong>${esc(m.name)}</strong><small>${dt(r.d)}</small></span><span class="amt">${fmt(r.s, dg(m))}<small>${esc(L.unit(m))}</small></span></button></li>`).join('')}</ul>` : '<p class="note">Fotos, die du beim Ablesen machst, erscheinen hier gesammelt.</p>'}</div>`;
  },
  mehr() {
    const set = S.settings.main || {}, phones = Object.values(host.hass.states).filter(s => s.entity_id.startsWith('notify.')), off = Object.values(S.meters).filter(m => m.aktiv === false);
    return `<div class="in"><h2>Objekte und Einheiten</h2><ul class="list">${units().map(u => `<li><button class="row" ${role.admin ? `data-a="edit" data-t="units" data-id="${esc(u.id)}"` : 'disabled'}>${icon('house')}<span><strong>${esc([u.objekt, u.name].filter(Boolean).join(' › '))}</strong><small>${esc([u.adresse, u.personen && `${u.personen} ${u.personen === 1 ? 'Person' : 'Personen'}`, u.flaeche && `${fmt(u.flaeche, 1, 0)} m²`].filter(Boolean).join(' · '))}</small></span><span class="amt"><small>${Object.values(S.meters).filter(m => m.u === u.id).length} Zähler</small></span></button></li>`).join('')}</ul>${role.admin ? '<div class="btns"><button class="btn alt" data-a="new" data-k="unit">Einheit anlegen</button></div>' : ''}
      ${off.length ? `<h2>Inaktive Zähler</h2><ul class="list">${off.map(meterRow).join('')}</ul>` : ''}
      ${!role.admin ? '' : `<h2>Benachrichtigungen</h2>${phones.length ? `<p class="note">Fällige Ablesungen gehen an diese Geräte. Wann erinnert wird, stellst du beim Zähler unter Bearbeiten ein.</p><label>Uhrzeit<select data-set="notifyAt">${opt(Array.from({ length: 16 }, (_, i) => [i + 6, `${i + 6} Uhr`]), set.notifyAt || 9)}</select></label>${phones.map(p => `<label class="chk"><input type="checkbox" data-notify="${esc(p.entity_id)}" ${set.notify?.includes(p.entity_id) ? 'checked' : ''}>${esc(p.attributes.friendly_name || p.entity_id)}</label>`).join('')}${set.notify?.length ? '<div class="btns"><button class="btn alt" data-a="testnotify">Probenachricht senden</button></div>' : ''}` : '<p class="note">Sobald die Home-Assistant-App auf deinem Handy angemeldet ist, kannst du es hier auswählen.</p>'}
      <label class="chk"><input type="checkbox" data-not="noWarn" ${set.noWarn ? '' : 'checked'}>Warnen bei auffälligem Verbrauch und ausgefallenen Sensoren</label><p class="note">Geprüft werden Zähler mit einem Sensor. Eine Meldung kommt, wenn ein Tag deutlich über den letzten vier Wochen liegt, wenn Wasser 24 Stunden ohne Pause läuft oder ein Sensor einen Tag lang keine Werte liefert. Wie empfindlich das ist, stellst du beim Zähler ein.</p>
      <h2>Langzeitstatistik</h2><label class="chk"><input type="checkbox" data-not="noStats" ${set.noStats ? '' : 'checked'}>Alle Ablesungen in die Langzeitstatistik von Home Assistant übertragen</label><p class="note">Damit kannst du auf deinen Dashboards auch die alten Jahre anzeigen, zum Beispiel mit der Karte „Statistikdiagramm“. Die Statistiken heißen wie der Zähler mit dem Zusatz „(Zählerstände)“.</p>
      <h2>Temperatur</h2><label class="chk"><input type="checkbox" data-set="temp" ${set.temp ? 'checked' : ''}>Beim Ablesen die Tageshöchsttemperatur eintragen</label><p class="note">Kommt vom Wetterdienst Open-Meteo. Dafür wird der ungefähre Standort von Home Assistant übermittelt.</p>
      <h2>Sicherung</h2><p class="note">Alle Daten und Fotos sind in jedem Backup von Home Assistant enthalten.${set.lastBackup ? ` Eigene Sicherung zuletzt am ${dt(set.lastBackup)}.` : ''}</p>
      ${driveOn ? `<div class="btns"><button class="btn" data-a="drivesave">Auf Google Drive sichern</button><button class="btn alt" data-a="drivelist">Aus Drive importieren</button></div><label class="chk"><input type="checkbox" data-set="auto" ${set.auto ? 'checked' : ''}>Jede Woche automatisch auf Google Drive sichern</label>` : '<p class="note">Zum Sichern auf Google Drive richte in Home Assistant die Integration Google Drive ein.</p>'}`}
      <h2>Export und Import als Datei</h2><div class="btns"><button class="btn alt" data-a="zip">Alles als ZIP</button><button class="btn alt" data-a="csv">Ablesungen für Excel</button>${importButton('btn')}</div><p class="note">Importieren kannst du eine eigene Sicherung, die Sicherung der bisherigen App (.sqlite) oder CSV-Dateien, zum Beispiel aus der Verbrauchsverwaltung Pro.</p></div>`;
  },
  bericht() {
    const m = S.meters[arg], c = C(arg), T = L.day(L.today()), u = unitOf(m), yld = L.isYield(m);
    if (!rep.a || !rep.b) { let s = L.billingStart(m, T); s = c.to != null && c.to < s ? L.billingStart(m, c.to) : L.addYear(s, -1); rep.a = L.iso(s); rep.b = L.iso(L.addYear(s) - 1); }
    const a = L.day(rep.a), b = L.day(rep.b) + 1, r = c.cons(a, b), un = esc(L.unit(m)), d = dg(m);
    const spans = c.from == null ? [] : [...L.periods(c.from, c.to, 'abr', m).reverse().map(p => [p, `Abrechnung ${p.short}`]), ...L.periods(c.from, c.to, 'jahr', m).reverse().map(p => [p, p.label])];
    let bill = '';
    if (r && c.tariffs.length && !c.sensor) {
      let total = 0; const rows = c.segments(a, b).map(([t, x, y]) => { const q = c.cons(x, y); if (!q) return ''; const [w, g] = c.priced(t, q); total += w + g; return `<tr><td>${dn(q[2])} – ${dn(q[3] - 1)}<small>${esc(t.anbieter || '')}</small></td><td class="r">${fmt((q[0] + q[1]) * c.factor, 1)} ${esc(priceUnit(m))}</td><td class="r">${fmt(t.p, 4, 2)}${t.p2 != null ? `<small>NT ${fmt(t.p2, 4, 2)}</small>` : ''}</td><td class="r">${fmt(w, 2)}</td><td class="r">${fmt(g, 2)}<small>${q[3] - q[2]} Tage</small></td></tr>`; }).join(''), adv = c.advance(a, b);
      bill = `<h2>${yld ? 'Vergütung' : 'Kosten'}</h2><div class="tw"><table><tr><th>Zeitraum</th><th class="r">Menge</th><th class="r">Preis</th><th class="r">Arbeit</th><th class="r">Grundpreis</th></tr>${rows}<tr class="sum"><th colspan="4">Summe</th><td class="r">${eur(total)}</td></tr>${adv > 0 ? `<tr><td colspan="4">Abschläge im Zeitraum</td><td class="r">${eur(adv)}</td></tr><tr class="sum"><th colspan="4">${total > adv ? 'Nachzahlung' : 'Guthaben'}</th><td class="r">${eur(Math.abs(total - adv))}</td></tr>` : ''}</table></div>`;
    }
    const near = c.rows.filter(x => x.day >= a - 45 && x.day <= b + 45);
    return `<div class="in"><div class="np"><div class="ctl"><label>Von<input type="date" data-rep="a" value="${rep.a}"></label><label>Bis<input type="date" data-rep="b" value="${rep.b}"></label></div>${spans.length ? `<div class="chips">${spans.map(([p, n]) => `<button data-a="span" data-x="${L.iso(p.a)}" data-y="${L.iso(p.b - 1)}" aria-pressed="${L.iso(p.a) === rep.a && L.iso(p.b - 1) === rep.b}">${n}</button>`).join('')}</div>` : ''}
      ${/Home Assistant\//.test(navigator.userAgent) ? '<p class="note">Zum Drucken oder Speichern als PDF öffne Home Assistant im Browser.</p>' : '<div class="btns"><button class="btn" data-a="print">Drucken oder als PDF speichern</button></div>'}</div>
      <h2>Bericht ${dt(rep.a)} – ${dt(rep.b)}</h2><div class="tw"><table><tr><td>Zähler</td><td><strong>${esc(m.name)}</strong> (${esc(L.typ(m)[0])})</td></tr>${m.nummer ? `<tr><td>Zählernummer</td><td>${esc(m.nummer)}</td></tr>` : ''}${u ? `<tr><td>Objekt</td><td>${esc(place(m))}${u.adresse ? `<small>${esc(u.adresse)}</small>` : ''}</td></tr>` : ''}
      ${r ? `<tr><td>${c.sensor ? 'Durchschnitt' : yld ? 'Menge' : 'Verbrauch'}</td><td><strong>${fmt(r[0] + r[1], d)} ${un}</strong>${m.ht ? ` (HT ${fmt(r[0], d)}, NT ${fmt(r[1], d)})` : ''}${c.factor !== 1 ? ` = ${fmt((r[0] + r[1]) * c.factor, 0)} kWh` : ''}</td></tr>${c.sensor ? '' : `<tr><td>Ø pro Tag</td><td>${fmt((r[0] + r[1]) / (r[3] - r[2]), 3)} ${un}</td></tr><tr><td>Datenbasis</td><td>${dn(r[2])} – ${dn(r[3] - 1)} (${r[3] - r[2]} Tage)${r[3] - r[2] < b - a ? '<small class="soon">Der Zeitraum ist nicht vollständig durch Ablesungen abgedeckt.</small>' : ''}</td></tr>`}` : '<tr><td>Verbrauch</td><td>In diesem Zeitraum gibt es zu wenige Ablesungen.</td></tr>'}</table></div>
      ${bill}${r && !c.sensor ? `<h2>Monate</h2><div class="tw"><table><tr><th>Monat</th><th class="r">Menge</th><th class="r">Ø pro Tag</th></tr>${L.periods(a, b, 'monat', m).map(p => { const q = c.cons(Math.max(a, p.a), Math.min(b, p.b)); return `<tr><td>${p.label}</td><td class="r">${q ? `${fmt(q[0] + q[1], d)} ${un}` : '–'}</td><td class="r">${q ? fmt((q[0] + q[1]) / (q[3] - q[2]), 2) : '–'}</td></tr>`; }).join('')}</table></div>` : ''}
      ${near.length ? `<h2>Ablesungen</h2><div class="tw"><table><tr><th>Datum</th><th class="r">Stand</th>${m.ht ? '<th class="r">NT</th>' : ''}<th class="r">Verbrauch</th><th>Notiz</th></tr>${near.map(x => `<tr><td>${dt(x.d)}</td><td class="r">${fmt(x.s, d)}</td>${m.ht ? `<td class="r">${fmt(x.s2, d)}</td>` : ''}<td class="r">${x.use == null ? '' : fmt(x.use, d)}</td><td>${x.w ? 'Wechsel oder Nachfüllung. ' : ''}${esc(x.note || '')}</td></tr>`).join('')}</table></div>` : ''}<p class="note">Erstellt am ${dt(L.today())}. Werte zwischen zwei Ablesungen sind gleichmäßig verteilt.</p></div>`;
  },
};
const AUTO = { tag: 'Täglich', woche: 'Wöchentlich', monat: 'Monatlich' };
const docRow = (d, name) => `<li><button class="row" data-a="edit" data-t="docs" data-id="${esc(d.id)}">${icon('doc')}<span><strong>${esc(d.title)}</strong><small>${[name === true ? esc(S.meters[d.m]?.name) : '', dt(d.d)].filter(Boolean).join(' · ')}</small></span><span class="amt"><small>${d.files?.length || 0} ${d.files?.length === 1 ? 'Datei' : 'Dateien'}</small></span></button></li>`;
const importButton = cl => `<label class="${cl} pick">Datei importieren<input id="imp" type="file" accept=".zip,.json,.csv,.txt,.sqlite,.db,application/zip,application/json,text/csv,application/octet-stream"></label>`;
function billing(m, c, T) {
  const b = c.billing(T); if (!b) return '';
  const y = L.isYield(m), bal = b.costAll - b.adv, tr = (l, v, cl = '') => `<tr${cl ? ' class="sum"' : ''}><td>${l}</td><td class="r ${cl === true ? '' : cl}">${v}</td></tr>`;
  const need = bal > 0 && b.e > T ? c.tariffAt(T).abschlag + bal / Math.max(1, (b.e - T) / 30.44) : 0;
  return `<h2>Abrechnung ${dn(b.s)} – ${dn(b.e - 1)}</h2><div class="tw"><table>${tr(`${y ? 'Menge' : 'Verbrauch'} bis ${dn(b.until)}`, amount(b.used, m))}${tr(`${y ? 'Vergütung' : 'Kosten'} bisher`, eur(b.cost))}${tr('Voraussichtlich im ganzen Jahr', amount(b.usedAll, m, 0))}${tr(`${y ? 'Vergütung' : 'Kosten'} voraussichtlich`, eur(b.costAll), true)}
    ${b.adv > 0 ? tr('Abschläge bisher', eur(b.advNow)) + tr('Abschläge im ganzen Jahr', eur(b.adv)) + tr(`Voraussichtlich ${bal > 0 ? 'Nachzahlung' : 'Guthaben'}`, eur(Math.abs(bal)), bal > 0 ? 'late' : 'pos') : ''}</table></div>${need > 0 && b.adv > 0 ? `<p class="note">Ohne Nachzahlung ginge es ab jetzt mit rund ${eur(need)} Abschlag im Monat.</p>` : ''}`;
}
function detailCharts(m, c) {
  if (c.sensor) { const r = c.rows.slice(-90); return r.length > 1 ? `<h2>Verlauf in ${esc(L.unit(m)) || 'Werten'}</h2>${chart({ type: 'line', labels: r.map(x => dt(x.d)), short: r.map(x => dt(x.d).slice(0, 6)), series: [{ name: m.name, color: L.color(m), data: r.map(x => x.s) }], unit: L.unit(m), dg: dg(m), zero: false })}` : ''; }
  if (c.from == null || c.to === c.from) return '';
  const ps = L.periods(Math.max(c.from, c.to - 730), c.to, 'monat', m).slice(-24), prev = ps.map(p => c.total(L.addYear(p.a, -1), L.addYear(p.b, -1)));
  let out = `<h2>${L.isYield(m) ? 'Menge' : 'Verbrauch'} je Monat in ${esc(L.unit(m))}</h2>` + chart({ type: 'bar', labels: ps.map(p => p.label), short: ps.map(p => p.short), unit: L.unit(m), dg: dg(m), series: [{ name: L.isYield(m) ? 'Menge' : 'Verbrauch', color: L.color(m), data: ps.map(p => c.total(p.a, p.b)) }, ...(prev.some(v => v != null) ? [{ name: 'Vorjahr', color: 'var(--mute)', data: prev, line: true }] : [])] });
  const tr = c.rows.filter(r => r.use != null && r.days > 0).slice(-trend);
  if (!c.virtual && tr.length > 1) { const avg = tr.reduce((s, r) => s + r.use, 0) / tr.reduce((s, r) => s + r.days, 0); out += `<h2>Ø pro Tag zwischen den Ablesungen</h2>${chips([5, 10, 20, 30].map(n => [n, `Letzte ${n}`]), trend, 'trend')}` + chart({ type: 'bar', labels: tr.map(r => `bis ${dt(r.d)}`), short: tr.map(r => dt(r.d).slice(0, 6)), unit: L.unit(m) + '/Tag', dg: 2, series: [{ name: 'Pro Tag', color: L.color(m), data: tr.map(r => r.use / r.days) }, { name: 'Durchschnitt', color: 'var(--mute)', data: tr.map(() => avg), line: true }] }); }
  return out;
}

// Was die App über die Abweichung des Sensors weiß
function sensorNote(m) {
  if (m.typ === 'sensor') return '';
  const p = ((m.fak || 1) - 1) * 100, dev = Math.abs(p) < .05 ? 'Er zählt genauso viel wie der Zähler.' : `Er zählt rund ${fmt(Math.abs(p / (1 + p / 100)), 1)} % ${p > 0 ? 'weniger' : 'mehr'} als der Zähler, die App rechnet das heraus.`;
  if (m.fakFix) return `Der Korrekturfaktor ${fmt(m.fak || 1, 4)} ist fest eingestellt.`;
  if (m.cal?.n) return `${dev} Berechnet aus ${m.cal.n} Ablesungen von ${dt(m.cal.a)} bis ${dt(m.cal.b)}.`;
  return m.cal ? 'Für einen Korrekturfaktor ist die Zeit zwischen den Ablesungen von Hand noch zu kurz.' : '';
}
// Frühere Stände, die im Verlauf des Sensors stehen; einmal je Zähler nachfragen
const past = {}, asked = new Set();
function lookPast(id) {
  const m = S.meters[id], key = `${id}|${m?.entity}|${C(id)?.from}`; if (!m?.entity || m.virt || asked.has(key)) return; asked.add(key);
  ws({ type: 'zaehlerstaende/past', meter: id }).then(r => { past[id] = r; if (r.count && view === 'zaehler' && arg === id) paint(); }, () => { delete past[id]; });
}
async function takePast(id) {
  const p = past[id]; if (!p?.count || !await ask('Frühere Stände übernehmen?', `Im Verlauf des Sensors stehen ${p.count} frühere Monatsstände ab ${dt(p.first)}. Sie werden als automatische Ablesungen eingetragen. Vorhandene Ablesungen bleiben unverändert.`, 'Übernehmen')) return;
  const r = await ws({ type: 'zaehlerstaende/past', meter: id, save: true }); delete past[id]; toast(`${r.count} Stände übernommen`); paint();
}

// ---------- Statistik ----------
const PV = [['pv', 'pv', 'Erzeugung'], ['ein', 'einspeisung', 'Einspeisung'], ['netz', 'strom', 'Bezug aus dem Netz']];
function pvStats() {
  const list = meters(true).filter(m => !m.virt), saved = S.settings.main?.pv || {}, ids = {};
  for (const [k, typ] of PV) { const l = list.filter(m => m.typ === typ); ids[k] = (l.find(m => m.id === saved[k]) || l.find(m => m.aktiv !== false) || l[0])?.id || ''; }
  const choose = PV.some(([, typ]) => list.filter(m => m.typ === typ).length > 1) ? `<div class="ctl">${PV.map(([k, typ, n]) => `<label>${n}<select data-pv="${k}" ${role.admin ? '' : 'disabled'}>${opt(list.filter(m => m.typ === typ).map(m => [m.id, m.name]), ids[k])}</select></label>`).join('')}</div>` : '';
  const miss = PV.filter(([k]) => !ids[k]);
  if (miss.length) return `<p class="empty">Für die PV-Auswertung ${miss.length === 1 ? 'fehlt noch der Zähler' : 'fehlen noch die Zähler'} für ${miss.map(x => x[2]).join(', ').replace(/, ([^,]*)$/, ' und $1')}.</p>${miss.some(x => x[0] === 'pv') ? '<p class="note">Wähl beim PV-Zähler den Sensor vom Wechselrichter mit dem Gesamtertrag. Danach kannst du die früheren Stände aus dem Verlauf übernehmen.</p>' : ''}<div class="btns">${miss.map(([, typ, n]) => `<button class="btn alt" data-a="new" data-k="meter" data-typ="${typ}">Zähler für ${n} anlegen</button>`).join('')}</div>`;
  const cs = PV.map(([k]) => C(ids[k])), run = (a, b) => L.pv(...cs, a, b), all = run(-1e9, 1e9);
  if (!all) return choose + `<p class="empty">Die drei Zähler haben noch keinen gemeinsamen Zeitraum mit Ablesungen.</p>${past[ids.pv]?.count || S.meters[ids.pv].entity ? `<div class="btns"><button class="btn alt" data-a="meter" data-id="${esc(ids.pv)}">PV-Zähler öffnen</button></div>` : ''}`;
  const y = run(all.b - 365, all.b), from = st.pgran === 'monat' ? Math.max(all.a, L.day(shiftMonth(L.iso(all.b), -23))) : all.a;
  const ps = L.periods(from, all.b, st.pgran, {}).map(p => { const r = run(p.a, p.b); return { ...p, r, part: r.b - r.a < p.b - p.a }; }), pick = k => ps.map(p => p.r[k]), pc = v => v == null ? '–' : `${fmt(v, 0)} %`, k0 = v => `${fmt(v, 0)}`;
  const base = { type: 'bar', stacked: true, tall: true, labels: ps.map(p => p.label), short: ps.map(p => p.short), unit: 'kWh', dg: 0 };
  const win = r => r.saved == null && r.paid == null ? null : (r.saved || 0) + (r.paid || 0);
  return choose + `<h2>${y.b - y.a >= 365 ? 'Letzte 12 Monate' : `${y.b - y.a} Tage`} bis ${dn(y.b - 1)}</h2><dl class="kpis n4">${kpi('Autarkie', pc(y.auto), 'vom Verbrauch selbst gedeckt')}${kpi('Eigenverbrauch', pc(y.share), 'der Erzeugung selbst genutzt')}${kpi('Erzeugt', k0(y.made), 'kWh')}${kpi('Verbraucht', k0(y.used), 'kWh')}${y.saved != null ? kpi('Gespart', `${fmt(y.saved, 0)} ${cur()}`, 'weniger Strom gekauft') : ''}${y.paid != null ? kpi('Einspeisung', `${fmt(y.paid, 0)} ${cur()}`, 'Vergütung') : ''}</dl>
    ${y.saved == null ? '<p class="note">Mit einem Tarif beim Stromzähler rechnet die App auch die Ersparnis aus.</p>' : ''}${chips([['monat', 'Je Monat'], ['jahr', 'Je Jahr']], st.pgran, 'pgran')}
    <h2>Woher der Strom kommt, in kWh</h2>${chart({ ...base, series: [{ name: 'Eigene PV', color: 'var(--s2)', data: pick('self') }, { name: 'Aus dem Netz', color: 'var(--s0)', data: pick('net') }], total: i => ps[i].r.used })}
    <h2>Wohin der PV-Strom geht, in kWh</h2>${chart({ ...base, series: [{ name: 'Selbst verbraucht', color: 'var(--s2)', data: pick('self') }, { name: 'Eingespeist', color: 'var(--s1)', data: pick('out') }], total: i => ps[i].r.made })}
    <div class="tw"><table><tr><th>Zeitraum</th><th class="r">Erzeugt</th><th class="r">Selbst genutzt</th><th class="r">Eingespeist</th><th class="r">Netzbezug</th><th class="r">Autarkie</th><th class="r">Vorteil</th></tr>${ps.slice().reverse().map(p => `<tr><td>${p.label}${p.part ? ' *' : ''}</td><td class="r">${k0(p.r.made)}</td><td class="r">${k0(p.r.self)}<small>${pc(p.r.share)}</small></td><td class="r">${k0(p.r.out)}</td><td class="r">${k0(p.r.net)}</td><td class="r">${pc(p.r.auto)}</td><td class="r">${eur(win(p.r))}</td></tr>`).join('')}</table></div>
    <p class="note">${ps.some(p => p.part) ? '* Nur teilweise durch Ablesungen abgedeckt. ' : ''}Vorteil ist der gesparte Arbeitspreis plus die Vergütung. Strom aus dem Speicher zählt als selbst genutzt. Zwischen zwei Ablesungen wird gleichmäßig verteilt, deshalb sind die Monate genauer, wenn alle drei Zähler am gleichen Tag abgelesen werden.</p>`;
}
const sel = (k, list, label) => `<label>${label}<select data-st="${k}">${opt(list, st[k])}</select></label>`;
function meterStats() {
  const list = meters(true); if (!S.meters[st.m] || !list.some(m => m.id === st.m)) st.m = list[0]?.id || '';
  const m = S.meters[st.m]; if (!m) return '<p class="empty">Noch keine Zähler.</p>';
  const c = C(m.id), arts = [['use', L.isYield(m) ? 'Menge' : 'Verbrauch'], ['day', 'Ø pro Tag'], ...(c.factor !== 1 ? [['kwh', 'Energie in kWh']] : []), ...(c.tariffs.length ? [['cost', L.isYield(m) ? 'Vergütung' : 'Kosten']] : [])];
  const art = c.sensor || !arts.some(a => a[0] === st.art) ? 'use' : st.art, cmp = st.vgl && ['monat', 'quartal'].includes(st.gran), hasT = c.rows.some(r => r.t != null), temp = st.temp && hasT && !cmp;
  let out = `<div class="ctl"><label>Zähler<select data-st="m">${meterOpts(st.m, x => list.includes(x))}</select></label>${sel('gran', [['monat', 'Monate'], ['quartal', 'Quartale'], ['jahr', 'Jahre'], ['abr', 'Abrechnungsjahre']], 'Zeitabschnitte')}${c.sensor ? '' : `<label>Werte<select data-st="art">${opt(arts, art)}</select></label>`}${sel('kind', [['bar', 'Balken'], ['line', 'Linie'], ['area', 'Fläche']], 'Darstellung')}${cmp ? '' : sel('span', [['12', '12 Monate'], ['24', '24 Monate'], ['36', '36 Monate'], ['all', 'Alle Daten']], 'Zeitraum')}</div>
    ${['monat', 'quartal'].includes(st.gran) ? `<label class="chk"><input type="checkbox" data-st="vgl" ${st.vgl ? 'checked' : ''}>Jahre vergleichen</label>` : ''}${hasT && !cmp ? `<label class="chk"><input type="checkbox" data-st="temp" ${st.temp ? 'checked' : ''}>Temperatur anzeigen</label>` : ''}`;
  let from = c.from; const to = c.sensor ? c.to + 1 : c.to;
  if (from == null || from >= to) return out + '<p class="empty">Für diesen Zähler gibt es noch zu wenige Ablesungen.</p>';
  if (st.span !== 'all' && !cmp) from = Math.max(from, L.day(shiftMonth(L.iso(to), 1 - st.span)));
  const ps = L.periods(from, to, st.gran, m).map(p => { const r = c.cons(p.a, p.b), tot = r && r[0] + r[1], days = r ? r[3] - r[2] : 0; return { ...p, r, tot, days, part: r && !c.sensor && days < p.b - p.a, cost: c.costs(p.a, p.b), v: !r ? null : art === 'day' ? tot / days : art === 'kwh' ? tot * c.factor : art === 'cost' ? c.costs(p.a, p.b) : tot, t: temp ? c.temp(p.a, p.b) : null }; });
  const un = { use: L.unit(m), day: L.unit(m) + '/Tag', kwh: 'kWh', cost: cur() }[art], d = art === 'cost' || art === 'day' ? 2 : art === 'kwh' ? 0 : dg(m), base = { type: st.kind, unit: un, dg: d, zero: !c.sensor, tall: true };
  out += `<h2>${esc(m.name)} in ${esc(un) || 'Werten'}</h2>`;
  if (cmp) {
    const n = st.gran === 'monat' ? 12 : 4, ys = [...new Set(ps.map(p => p.y))].sort((a, b) => b - a).slice(0, 4), names = n === 12 ? MON : ['1. Quartal', '2. Quartal', '3. Quartal', '4. Quartal'];
    out += chart({ ...base, labels: names, short: n === 12 ? MON.map(x => x.slice(0, 3)) : ['Q1', 'Q2', 'Q3', 'Q4'], series: ys.map((y, i) => ({ name: String(y), color: `var(--s${i})`, data: Array.from({ length: n }, (_, k) => ps.find(p => p.y === y && p.i === k)?.v ?? null) })).reverse() });
  } else out += chart({ ...base, labels: ps.map(p => p.label), short: ps.map(p => p.short), series: [{ name: arts.find(a => a[0] === art)[1], color: L.color(m), data: ps.map(p => p.v) }, ...(temp ? [{ name: 'Ø Temperatur', color: 'var(--s0)', data: ps.map(p => p.t), line: true, right: true }] : [])] });
  const money = c.tariffs.length > 0 && !c.sensor;
  return out + `<div class="tw"><table><tr><th>Zeitraum</th><th class="r">${c.sensor ? 'Durchschnitt' : L.isYield(m) ? 'Menge' : 'Verbrauch'}</th>${c.sensor ? '' : '<th class="r">Ø pro Tag</th>'}${money ? `<th class="r">${L.isYield(m) ? 'Vergütung' : 'Kosten'}</th>` : ''}${temp ? '<th class="r">Ø °C</th>' : ''}</tr>${ps.slice().reverse().map(p => `<tr><td>${p.label}${p.part ? ' *' : ''}</td><td class="r">${fmt(p.tot, dg(m))}${m.ht && p.r ? `<small>HT ${fmt(p.r[0], 0)}, NT ${fmt(p.r[1], 0)}</small>` : ''}</td>${c.sensor ? '' : `<td class="r">${p.days ? fmt(p.tot / p.days, 2) : '–'}</td>`}${money ? `<td class="r">${eur(p.cost)}</td>` : ''}${temp ? `<td class="r">${fmt(p.t, 1)}</td>` : ''}</tr>`).join('')}${c.sensor ? '' : `<tr class="sum"><td>Summe</td><td class="r">${fmt(ps.reduce((s, p) => s + (p.tot || 0), 0), dg(m))}</td><td></td>${money ? `<td class="r">${eur(ps.reduce((s, p) => s + (p.cost || 0), 0))}</td>` : ''}${temp ? '<td></td>' : ''}</tr>`}</table></div><p class="note">${ps.some(p => p.part) ? '* Nur teilweise durch Ablesungen abgedeckt. ' : ''}${c.sensor ? '' : 'Zwischen zwei Ablesungen wird der Verbrauch gleichmäßig auf die Tage verteilt.'}</p>`;
}
const shiftMonth = (d, n) => { const t = +d.slice(0, 4) * 12 + +d.slice(5, 7) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}-01`; };
function costStats() {
  const cs = meters(true).filter(m => !m.virt).map(m => C(m.id)).filter(c => c.tariffs.length && c.from != null && c.to > c.from);
  let out = chips([['jahr', 'Je Jahr'], ['monat', 'Je Monat']], st.kgran, 'kgran');
  if (!cs.length) return out + '<p class="empty">Sobald Zähler einen Tarif und zwei Ablesungen haben, siehst du hier alle Kosten zusammen.</p>';
  const to = Math.max(...cs.map(c => c.to)), from = Math.min(...cs.map(c => c.from)), ps = L.periods(st.kgran === 'monat' ? Math.max(from, L.day(shiftMonth(L.iso(to), -23))) : from, to, st.kgran, {});
  const all = cs.map(c => ({ m: c.meter, data: ps.map(p => { const k = c.costs(p.a, p.b); return k == null ? null : L.isYield(c.meter) ? -k : k; }) })), size = x => x.data.reduce((s, v) => s + Math.abs(v || 0), 0);
  const top = all.filter(x => !L.isYield(x.m)).sort((a, b) => size(b) - size(a)), plus = all.filter(x => L.isYield(x.m)), rest = top.length > 3 ? top.slice(2) : [];
  const add = l => ps.map((_, i) => l.reduce((s, x) => s + (x.data[i] || 0), 0)), series = (rest.length ? top.slice(0, 2) : top).map((x, i) => ({ name: x.m.name, color: `var(--s${[0, 1, 3][i]})`, data: x.data }));
  if (rest.length) series.push({ name: `${rest.length} weitere`, color: 'var(--mute)', data: add(rest) });
  if (plus.length) series.push({ name: plus.length === 1 ? plus[0].m.name : 'Erträge', color: 'var(--s2)', data: add(plus) });
  const total = i => all.reduce((s, x) => s + (x.data[i] || 0), 0);
  return out + `<h2>Kosten in ${cur()}</h2>${chart({ type: 'bar', stacked: true, tall: true, labels: ps.map(p => p.label), short: ps.map(p => p.short), series, unit: cur(), dg: 2, total })}<p class="note">Erträge aus PV und Einspeisung zählen negativ.</p><div class="tw"><table><tr><th>Zeitraum</th>${all.map(x => `<th class="r">${esc(x.m.name)}</th>`).join('')}<th class="r">Summe</th></tr>${ps.map((p, i) => `<tr><td>${p.label}</td>${all.map(x => `<td class="r">${fmt(x.data[i], 2)}</td>`).join('')}<td class="r"><strong>${fmt(total(i), 2)}</strong></td></tr>`).reverse().join('')}</table></div>`;
}

function render() {
  const m = $('#main'), sub = view === 'zaehler' || view === 'bericht';
  if (ready && sub && !S.meters[arg]) { location.hash = 'uebersicht'; return; }
  if (curU && ready && !S.units[curU]) curU = '';
  const some = ready && Object.keys(S.meters).length > 0;
  $('#nav').innerHTML = Object.entries(VIEWS).map(([k, [n, i]]) => `<a href="#${k}"${k === view || (sub && k === 'uebersicht') ? ' aria-current="page"' : ''}>${icon(i)}${n}</a>`).join('');
  $('#title').textContent = sub && some ? S.meters[arg].name : 'Zählerstände';
  $('#nav').hidden = !some; $('#fab').hidden = !some || view !== 'verlauf'; $('#back').hidden = !sub;
  $('#menu').hidden = sub || !(host?.narrow || host?.hass?.dockedSidebar === 'always_hidden');
  const u = $('#unit'); u.hidden = sub || Object.keys(S.units).length < 2; u.textContent = curU ? S.units[curU].name : 'Alle Einheiten';
  document.documentElement.dataset.theme = host?.hass?.themes?.darkMode ? 'dark' : 'light';
  if (failure) { m.innerHTML = `<p class="empty err">${esc(failure)}</p>`; return; }
  if (!ready) { m.innerHTML = '<p class="empty">Daten werden geladen …</p>'; return; }
  if (!some) {
    m.innerHTML = !role.admin && role.adminOnly && !Object.keys(S.units).length ? '<p class="empty">Für dich sind noch keine Zähler freigegeben. Ein Administrator kann das hier unter Mehr bei der Einheit einstellen.</p>'
      : `<div class="in"><h2>Ersten Zähler anlegen</h2><p>Leg deinen ersten Zähler an${role.admin ? ' oder übernimm die Daten aus der bisherigen App' : ''}.</p><div class="btns"><button class="btn" data-a="new" data-k="meter">Zähler anlegen</button>${role.admin ? importButton('btn alt') : ''}</div>${role.admin ? '<p class="note">Aus verbrauch.php: Unter Mehr, Export, Import &amp; Sicherung auf „Backup herunterladen“ tippen und die Datei hier auswählen. Damit auch Fotos und Dokumente mitkommen, pack stattdessen den ganzen Ordner verbrauch_data vom Webspace in eine ZIP-Datei. CSV-Dateien aus der Verbrauchsverwaltung Pro gehen ebenfalls.</p>' : ''}</div>`;
    return;
  }
  const y = m.scrollTop, act = document.activeElement, q = act?.id === 'q', pos = q && act.selectionStart, focus = act?.dataset?.st, key = view + arg + curU, same = m.dataset.v === key;
  CH = []; m.innerHTML = PAGES[view](); m.dataset.v = key; m.scrollTop = same ? y : 0;
  if (q && $('#q')) { $('#q').focus(); $('#q').setSelectionRange(pos, pos); } else if (focus) $(`[data-st="${focus}"]`)?.focus();
  images(m); drawCharts(); if (view === 'zaehler') lookPast(arg);
}

// ---------- Diagramme ----------
let CH = [];
const chart = spec => {
  CH.push(spec);
  const leg = spec.series.length > 1 ? `<div class="leg">${spec.series.map(s => `<span><i class="${s.line ? 'ln' : ''}" style="background:${esc(s.color)}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return `${leg}<div class="chart${spec.tall ? ' tall' : ''}" data-c="${CH.length - 1}"></div><p class="tip" aria-live="polite"></p>`;
};
const chartRO = new ResizeObserver(es => es.forEach(e => draw(e.target)));
function drawCharts() { chartRO.disconnect(); document.querySelectorAll('.chart').forEach(c => { draw(c); chartRO.observe(c); }); }
const step = m => { const p = 10 ** Math.floor(Math.log10(m || 1)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k * 4 >= m * .999) || p * 10; };
const scale = (vals, zero) => { let lo = Math.min(...vals), hi = Math.max(...vals); if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); } if (lo === hi) { hi += Math.abs(hi) * .1 || 1; if (!zero) lo -= Math.abs(lo) * .1 || 1; } const s = step(hi - lo); return [Math.floor(lo / s + 1e-9) * s, Math.ceil(hi / s - 1e-9) * s, s]; };
function draw(el) {
  const c = CH[el.dataset.c], W = el.clientWidth, H = el.clientHeight; if (!W || !c) return;
  const n = c.labels.length, main = c.series.filter(s => !s.right), right = c.series.find(s => s.right), bars = c.type === 'bar' ? main.filter(s => !s.line) : [], lines = c.series.filter(s => !bars.includes(s));
  const nums = c.stacked ? c.labels.flatMap((_, i) => [bars.reduce((s, x) => s + Math.max(0, x.data[i] || 0), 0), bars.reduce((s, x) => s + Math.min(0, x.data[i] || 0), 0)]) : main.flatMap(s => s.data.filter(v => v != null));
  if (!nums.length) { el.innerHTML = '<p class="note">Keine Werte in diesem Zeitraum.</p>'; return; }
  const [lo, hi, s0] = scale(nums, c.zero !== false || bars.length > 0), dec = s0 >= 1 ? (s0 % 1 ? 1 : 0) : Math.min(4, Math.ceil(-Math.log10(s0) + (/^25/.test(String(s0).replace(/[0.]/g, '')) ? 1 : 0)));
  const wide = Math.max(fmt(hi, dec).length, fmt(lo, dec).length), l = Math.max(30, wide * 7.6 + 10), r = right ? 34 : 8, t = 10, b = 26, w = W - l - r, h = H - t - b, bw = w / n, X = i => l + bw * (i + .5), Y = v => t + h - (v - lo) / (hi - lo) * h;
  let s = '';
  for (let v = lo; v <= hi + s0 / 1e6; v += s0) s += `<path d="M${l} ${Y(v)}H${W - r}" stroke="var(--line)" stroke-width="1"/><text x="${l - 6}" y="${Y(v) + 4}" text-anchor="end">${fmt(v, dec)}</text>`;
  const B = Math.min(c.stacked || bars.length < 2 ? 34 : 60, bw * .72), one = c.stacked ? B : B / (bars.length || 1);
  // Balken mit abgerundetem Ende weg von der Nulllinie
  const bar = (x, y0, y1, wd, col, round = true) => { const up = y1 <= y0, hh = Math.abs(y1 - y0); if (hh < .3) return ''; const R = round ? Math.min(4, hh, wd / 2) : 0, k = up ? 1 : -1; return `<path fill="${col}" stroke="none" d="M${x} ${y0}V${y1 + k * R}q0 ${-k * R} ${R} ${-k * R}H${x + wd - R}q${R} 0 ${R} ${k * R}V${y0}z"/>`; };
  for (let i = 0; i < n; i++) {
    if (c.stacked) { let up = 0, dn_ = 0; const v = bars.map(x => x.data[i] || 0), lu = v.findLastIndex(x => x > 0), ld = v.findLastIndex(x => x < 0); bars.forEach((x, j) => { const a = v[j]; if (a > 0) { s += bar(X(i) - B / 2, Y(up) - (up ? 2 : 0), Y(up + a), B, x.color, j === lu); up += a; } else if (a < 0) { s += bar(X(i) - B / 2, Y(dn_) + (dn_ ? 2 : 0), Y(dn_ + a), B, x.color, j === ld); dn_ += a; } }); }
    else bars.forEach((x, j) => { if (x.data[i] != null) s += bar(X(i) - B / 2 + one * j, Y(0), Y(x.data[i]), one - (bars.length > 1 ? 1.5 : 0), x.color); });
  }
  const every = Math.ceil(n / Math.max(1, Math.floor(w / 46)));
  c.short.forEach((x, i) => { if ((n - 1 - i) % every === 0) s += `<text x="${Math.min(W - r - 14, X(i))}" y="${H - 6}" text-anchor="middle">${esc(x)}</text>`; });
  if (lo < 0 && hi > 0) s += `<path d="M${l} ${Y(0)}H${W - r}" stroke="var(--mute)" stroke-width="1"/>`;
  for (const x of lines) {
    let y = Y; if (x.right) { const v = x.data.filter(v => v != null); if (!v.length) continue; const [a, z, q] = scale(v, false); y = k => t + h - (k - a) / (z - a) * h; for (let k = a; k <= z + 1e-6; k += q) s += `<text x="${W - r + 5}" y="${y(k) + 4}">${fmt(k, q < 1 ? 1 : 0)}°</text>`; }
    const pts = x.data.map((v, i) => v == null ? null : [X(i), y(v)]).filter(Boolean); if (!pts.length) continue;
    const p = 'M' + pts.map(q => q.map(k => k.toFixed(1)).join(' ')).join('L');
    if (c.type === 'area' && !x.line) s += `<path d="${p}V${Y(Math.max(lo, 0))}H${pts[0][0]}z" fill="${esc(x.color)}" fill-opacity=".22" stroke="none"/>`;
    s += `<path d="${p}" stroke="${esc(x.color)}" stroke-width="2"${x.line && !x.right ? ' stroke-dasharray="5 4"' : ''}/>`;
    if (!x.line && n < 40) s += pts.map(q => `<circle cx="${q[0]}" cy="${q[1]}" r="3.500" fill="${esc(x.color)}" stroke="var(--bg)" stroke-width="1.500"/>`).join('');
  }
  const tip = el.nextElementSibling, text = i => { const v = c.series.filter(x => x.data[i] != null).map(x => (c.series.length > 1 ? x.name + ' ' : '') + (x.right ? `${fmt(x.data[i], 1)} °C` : `${fmt(x.data[i], c.dg)} ${c.unit}`)); return `${c.labels[i]}: ${c.total ? `${fmt(c.total(i), c.dg)} ${c.unit} (${v.join(', ')})` : v.join(', ') || 'keine Werte'}`; };
  el.innerHTML = `<svg role="img" aria-label="${esc(text(n - 1))}">${s}<path class="cur" stroke="var(--ink)" stroke-width="1" stroke-dasharray="3 3"/></svg>`; tip.textContent = text(n - 1);
  el.onpointermove = el.onpointerdown = e => { const i = Math.max(0, Math.min(n - 1, Math.floor((e.clientX - el.getBoundingClientRect().left - l) / bw))); el.querySelector('.cur').setAttribute('d', `M${X(i)} ${t}V${t + h}`); tip.textContent = text(i); };
}

// ---------- Formulare ----------
// Feld: [Name, Beschriftung, Art, Optionen]; when blendet Felder abhängig von den Eingaben ein
const real = v => !v.virt;
const unitOpts = () => [['', 'ohne'], ...units().map(u => [u.id, [u.objekt, u.name].filter(Boolean).join(' › ')])];
const states = () => Object.values(host.hass.states);
function sensors(typ, unit, keep) {
  const want = unit || L.unit({ typ }), out = states().filter(s => {
    if (!s.entity_id.startsWith('sensor.') || host.hass.entities?.[s.entity_id]?.platform === 'zaehlerstaende') return false;
    const u = s.attributes.unit_of_measurement, sc = s.attributes.state_class;
    if (typ === 'sensor') return sc === 'measurement' && (!want || u === want);
    if (L.TYPES[typ]?.[3] === 'ab') return !!u && u !== '%' && L.convert(1, u, want) != null;
    return ['total', 'total_increasing'].includes(sc) && !!u && L.convert(1, u, want) != null;
  }).map(s => [s.entity_id, s.attributes.friendly_name || s.entity_id]).sort((a, b) => a[1].localeCompare(b[1]));
  if (keep && !out.some(o => o[0] === keep)) out.push([keep, host.hass.states[keep]?.attributes.friendly_name || keep]);
  return [['', 'keiner'], ...out];
}
const F = {
  reading: { t: 'readings', title: 'Ablesung', files: 'Foto vom Zähler', fields: r => {
    const m = S.meters[r.m], ab = m.dir === 'ab', un = esc(L.unit(m)), w = v => v.w, hw = v => v.w && m.ht;
    return [['m', 'Zähler', 'meter', { test: x => !x.virt }], ['s', `${m.ht ? 'Stand Hochtarif' : L.typ(m) === L.TYPES.sensor ? 'Messwert' : 'Stand'}${un ? ` in ${un}` : ''}`, 'num', { req: 1, huge: 1, neg: 1, hint: r._live ? 'aus Home Assistant übernommen' : null }], ...(m.ht ? [['s2', `Stand Niedertarif in ${un}`, 'num', { req: 1, huge: 1 }]] : []),
      ['d', 'Datum', 'date', { half: 1, req: 1 }], ['t', 'Temperatur in °C', 'num', { half: 1, neg: 1, opt: 1, btn: ['gettemp', 'Holen'] }], ['note', 'Notiz', 'area'],
      ['w', ab ? 'Nachfüllung oder Lieferung' : 'Zählerwechsel oder Zurücksetzung', 'chk'],
      ['a1', ab ? 'Stand vor der Lieferung' : 'Endstand alter Zähler', 'num', { half: 1, when: w, hint: 'leer = letzter Stand' }], ['n1', ab ? 'Stand nach der Lieferung' : 'Startstand neuer Zähler', 'num', { half: 1, when: w, hint: ab ? 'direkt nach dem Füllen' : 'leer = 0' }],
      ...(m.ht ? [['a2', 'Endstand alt, Niedertarif', 'num', { half: 1, when: hw }], ['n2', 'Startstand neu, Niedertarif', 'num', { half: 1, when: hw }]] : [])];
  } },
  meter: { t: 'meters', title: 'Zähler', files: 'Foto vom Zähler oder Typenschild', fields: r => [['typ', 'Zählerart', 'sel', { half: 1, o: Object.entries(L.TYPES).map(([k, t]) => [k, t[0]]) }], ['name', 'Bezeichnung', 'text', { half: 1, ph: 'z. B. Hauptzähler' }], ['u', 'Objekt › Einheit', 'sel', { half: 1, o: unitOpts() }], ['nummer', 'Zählernummer', 'text', { half: 1 }],
    ['unit', 'Einheit', 'text', { half: 1, ph: L.typ(r)[1] }], ['dec', 'Nachkommastellen', 'sel', { half: 1, o: [0, 1, 2, 3, 4] }],
    ['virt', 'Virtueller Zähler, aus anderen Zählern berechnet', 'chk'], ['parts', '', 'parts', { when: v => v.virt }],
    ['entity', 'Stand aus Home Assistant', 'sel', { when: real, o: sensors(r.typ, r.unit, r.entity), hint: 'Sensor mit dem fortlaufenden Gesamtwert, kein Tages- oder Monatswert' }], ['ht', 'Zweitarifzähler (Hoch- und Niedertarif)', 'chk', { when: real }], ['entity2', 'Niedertarif aus Home Assistant', 'sel', { when: v => real(v) && v.ht && v.entity, o: sensors(r.typ, r.unit, r.entity2) }],
    ['auto', 'Automatisch ablesen', 'sel', { when: v => real(v) && v.entity, o: [['', 'nein, nur vorschlagen'], ['tag', 'täglich um Mitternacht'], ['woche', 'jeden Montag'], ['monat', 'am Monatsersten']] }],
    ['fakFix', 'Korrekturfaktor selbst festlegen', 'chk', { when: v => real(v) && v.entity && v.typ !== 'sensor' }], ['fak', 'Korrekturfaktor', 'num', { when: v => real(v) && v.entity && v.typ !== 'sensor' && v.fakFix, hint: 'Verbrauch laut Zähler geteilt durch Verbrauch laut Sensor, z. B. 1,02' }],
    ['warnF', 'Bei auffälligem Verbrauch warnen', 'sel', { when: v => real(v) && v.entity && !['pv', 'einspeisung', 'sensor', 'km'].includes(v.typ) && v.dir !== 'ab', o: [['1.5', 'ab dem 1,5-Fachen des Üblichen'], ['', 'ab dem Doppelten'], ['3', 'ab dem Dreifachen'], ['nie', 'nie, auch nicht bei ausgefallenem Sensor']] }],
    ['off', 'Abgleich: Zählerstand minus Sensorwert', 'num', { neg: 1, when: v => real(v) && v.entity && v.typ !== 'sensor', hint: 'nach Anwendung des Faktors, wird bei jeder Ablesung von Hand neu berechnet' }], ['off2', 'Abgleich Niedertarif', 'num', { neg: 1, opt: 1, when: v => real(v) && v.ht && v.entity2 && v.typ !== 'sensor' }],
    ['erin', 'Ans Ablesen erinnern', 'sel', { when: real, o: [['', 'nie'], ['monat1', 'am Monatsersten'], ['monatL', 'am Monatsletzten'], ['monatT', 'an einem bestimmten Tag im Monat'], ['woche', 'jede Woche'], ['quartal', 'jedes Quartal am ersten Tag'], ['jahr', 'jedes Jahr zum Abrechnungsbeginn'], ['tage', 'einige Tage nach der letzten Ablesung']], hint: 'geht auch bei automatisch abgelesenen Zählern, zur Kontrolle' }],
    ['erinW', 'Wochentag', 'sel', { when: v => real(v) && v.erin === 'woche', o: L.WD.map((n, i) => [i, n]) }], ['erinT', 'Tag im Monat', 'sel', { when: v => real(v) && v.erin === 'monatT', o: Array.from({ length: 31 }, (_, i) => [i + 1, `${i + 1}.`]), hint: 'in kürzeren Monaten der letzte Tag' }], ['intervall', 'Erinnern nach Tagen', 'int', { when: v => real(v) && v.erin === 'tage', req: 1 }], ['dir', 'Zählrichtung', 'sel', { half: 1, when: real, o: [['auf', 'aufwärts (Zähler)'], ['ab', 'abwärts (Vorrat)']] }],
    ['faktor', 'Umrechnung in kWh', 'num', { when: v => v.typ === 'gas' || (r.faktor || 1) !== 1, hint: 'bei Gas Brennwert × Zustandszahl laut Rechnung, z. B. 10,5' }],
    ['abrT', 'Abrechnung beginnt am', 'sel', { half: 1, o: Array.from({ length: 28 }, (_, i) => [i + 1, `${i + 1}.`]) }], ['abrM', 'Monat', 'sel', { half: 1, o: MON.map((n, i) => [i + 1, n]) }],
    ['farbe', 'Farbe', 'color', { half: 1 }], ['sort', 'Reihenfolge', 'int', { half: 1, hint: 'kleine Zahl zuerst', neg: 1 }], ['note', 'Notiz, z. B. Standort', 'area'], ['aktiv', 'Aktiv', 'chk'], ['noSensors', 'Keine Sensoren in Home Assistant anlegen', 'chk']] },
  tariff: { t: 'tariffs', title: 'Tarif', fields: r => { const m = S.meters[r.m], y = L.isYield(m), pu = esc(priceUnit(m)); return [['ab', 'Gültig ab', 'date', { half: 1, req: 1 }], ['anbieter', 'Anbieter oder Tarif', 'text', { half: 1 }], ['p', `${y ? 'Vergütung' : 'Arbeitspreis'} in ${cur()} je ${pu}`, 'num', { half: 1, req: 1, neg: 1, hint: 'brutto, z. B. 0,249' }], ...(m.ht ? [['p2', `Niedertarif in ${cur()} je ${pu}`, 'num', { half: 1, neg: 1, opt: 1 }]] : []), ['g', `Grundpreis in ${cur()} im Monat`, 'num', { half: 1, neg: 1, opt: 1 }], ['abschlag', `Abschlag in ${cur()} im Monat`, 'num', { half: 1, opt: 1 }], ['note', 'Notiz', 'area']]; } },
  doc: { t: 'docs', title: 'Dokument', files: 'Datei oder Foto', fields: () => [['m', 'Zähler', 'meter', { all: 1 }], ['title', 'Bezeichnung', 'text', { req: 1, ph: 'z. B. Jahresabrechnung 2026' }], ['d', 'Datum', 'date'], ['note', 'Notiz', 'area']] },
  unit: { t: 'units', title: 'Einheit', fields: () => [['objekt', 'Objekt', 'text', { half: 1, req: 1, ph: 'z. B. Zuhause', list: [...new Set(units().map(u => u.objekt).filter(Boolean))] }], ['name', 'Einheit', 'text', { half: 1, req: 1, ph: 'z. B. Haushalt' }], ['adresse', 'Adresse', 'text'], ['personen', 'Personen', 'int', { half: 1 }], ['flaeche', 'Wohnfläche in m²', 'num', { half: 1 }], ['sort', 'Reihenfolge', 'int', { opt: 1, neg: 1 }], ['note', 'Notiz', 'area'], ...(role.admin ? [['users', 'Zugriff', 'users']] : [])] },
};
const kindOf = { readings: 'reading', meters: 'meter', tariffs: 'tariff', docs: 'doc', units: 'unit' };
const show = v => v == null || v === '' ? '' : typeof v === 'number' ? v.toLocaleString('de-DE', { maximumFractionDigits: 6, useGrouping: false }) : v;

// Zähler aus älteren Versionen kennen nur die Erinnerung nach Tagen
const remindOf = m => ({ erin: m.erin ?? (m.intervall > 0 && !(m.entity && m.auto) ? 'tage' : ''), erinW: m.erinW ?? 0, erinT: m.erinT ?? 1 });
function openForm(kind, rec) {
  if (kind === 'meter') rec = { ...rec, farbe: L.color(rec), ...remindOf(rec), intervall: rec.intervall || 30 };
  const f = F[kind], isNew = !rec.id, m = S.meters[rec.m], c = kind === 'reading' && C(rec.m);
  form = { kind, rec, files: (rec.files || []).slice(), parts: (rec.parts || []).map(p => ({ ...p })), touched: [], warned: '' };
  const prev = c && c.rows.filter(r => r.id !== rec.id && r.d <= rec.d).at(-1);
  $('#sheet').innerHTML = `<div class="sh"><h2>${isNew ? (kind === 'reading' ? 'Ablesen' : f.title) : f.title + ' bearbeiten'}</h2><button class="x" data-a="close" aria-label="Schließen">${icon('x')}</button></div><div class="sb"><form id="form" novalidate>
    ${f.fields(rec).map(([n, l, ty, o = {}]) => {
      const v = show(rec[n]), i = `id="f-${n}" name="${n}"`, h = o.hint ?? (o.opt ? 'optional' : null), cl = o.half ? 'half' : '';
      if (ty === 'chk') return `<label class="chk" data-w="${n}"><input type="checkbox" ${i} ${rec[n] ? 'checked' : ''}>${l}</label>`;
      if (ty === 'users') return accessField(rec);
      if (ty === 'parts') return `<fieldset data-w="parts"><legend>Berechnung</legend><p class="note">Summe aus Faktor × Zähler. Hauptzähler mit 1 und Unterzähler mit −1 ergibt zum Beispiel den Rest.</p><div id="parts"></div><button type="button" class="link" data-a="addpart">Zähler hinzufügen</button></fieldset>`;
      const num = ['int', 'num'].includes(ty);
      const x = ty === 'sel' ? `<select ${i}>${opt(o.o, rec[n])}</select>` : ty === 'meter' ? `<select ${i}>${meterOpts(rec[n], o.test, !!o.all || !isNew)}</select>` : ty === 'area' ? `<textarea ${i} rows="2">${esc(v)}</textarea>` : `<input ${i} value="${esc(v)}" ${ty === 'date' ? 'type="date"' : ty === 'color' ? 'type="color"' : num ? `type="text" inputmode="${o.neg ? 'text' : 'decimal'}" autocomplete="off"` : 'type="text"'} ${o.huge ? 'class="huge" inputmode="decimal"' : ''} ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.list ? `list="l-${n}"` : ''}>${o.list ? `<datalist id="l-${n}">${o.list.map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}`;
      return `<label class="${cl}" data-w="${n}">${l}${h != null ? `<small>${esc(h)}</small>` : ''}${o.btn ? `<span class="with">${x}<button type="button" class="btn alt" data-a="${o.btn[0]}">${o.btn[1]}</button></span>` : x}</label>${n === 'm' && prev ? `<p class="note" style="margin:0">Zuletzt <strong>${amount(prev.s, m)}</strong>${m.ht ? `, NT ${amount(prev.s2, m)}` : ''} am ${dt(prev.d)}</p>` : ''}`;
    }).join('')}
    ${f.files ? `<div><span style="font-weight:500;font-size:15px">${f.files}</span><div id="files" class="files"></div><label class="btn alt pick" style="margin-top:8px">${icon('clip')}Foto oder PDF anhängen<input id="up" type="file" accept="image/*,application/pdf" multiple></label></div>` : ''}
    <p id="ferr" class="err" role="alert" hidden></p>
    <div class="save"><button class="btn" type="submit">Speichern</button>${kind === 'reading' && isNew && nextMeter(rec.m, rec.d) ? '<button class="btn alt" type="submit" name="weiter" value="1">Speichern und nächster</button>' : ''}${isNew || (['meter', 'unit'].includes(kind) && !role.admin) ? '' : '<button class="btn bad" type="button" data-a="del">Löschen</button>'}</div></form></div>`;
  drawFiles(); drawParts(); visible();
  if (!$('#sheet').open) $('#sheet').showModal();
  $('#sheet').scrollTop = 0; if (kind === 'reading' && isNew) { const s = $('#f-s'); s.focus(); s.select(); }
}
const accessField = rec => {
  const own = Array.isArray(rec.users), some = people.filter(p => !p.admin), admins = people.filter(p => p.admin);
  return `<fieldset><legend>Zugriff</legend><label>Wer darf diese Zähler sehen und bearbeiten?<select id="f-access" name="access">${opt([['', role.adminOnly ? 'Nur Administratoren' : 'Alle Benutzer'], ['some', 'Ausgewählte Benutzer']], own ? 'some' : '')}</select></label>
    <div id="f-people"${own ? '' : ' hidden'}>${some.length ? some.map(p => `<label class="chk"><input type="checkbox" name="u_${esc(p.id)}" ${own && rec.users.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('') : '<p class="note">Außer Administratoren gibt es noch keine Benutzer. Lege sie in Home Assistant unter Einstellungen, Personen an.</p>'}</div>
    <p class="note">Administratoren haben immer Zugriff${admins.length ? ': ' + esc(admins.map(p => p.name).join(', ')) : ''}. Die Sensoren der Zähler können in Home Assistant alle Benutzer sehen; abschalten lassen sie sich beim Zähler.</p></fieldset>`;
};
const vals = () => Object.fromEntries([...$('#form').elements].filter(e => e.name && e.tagName !== 'BUTTON').map(e => [e.name, e.type === 'checkbox' ? e.checked : e.value]));
function visible() { const v = vals(); for (const [n, , , o = {}] of F[form.kind].fields(form.rec)) if (o.when) { const el = $(`[data-w="${n}"]`); if (el) el.hidden = !o.when(v); } }
function drawParts() {
  const el = $('#parts'); if (!el) return;
  if (!form.parts.length) form.parts = [{ m: '', f: 1 }, { m: '', f: -1 }];
  el.innerHTML = form.parts.map((p, i) => `<div class="part"><select data-part="${i}" data-k="m" aria-label="Zähler"><option value="">auswählen</option>${meterOpts(p.m, x => !x.virt && x.id !== form.rec.id)}</select><input data-part="${i}" data-k="f" aria-label="Faktor" value="${esc(show(p.f))}"><button type="button" class="x" data-a="delpart" data-i="${i}" aria-label="Entfernen">${icon('x')}</button></div>`).join('');
}
// Ohne Abgleich zeigt der Sensor oft weniger als der Zähler, dann nichts vorschlagen
const blankReading = (id, d = L.today()) => { const m = S.meters[id], now = d === L.today() ? live(m) : null, last = C(id).last, v = now != null && last && m.typ !== 'sensor' && m.dir !== 'ab' && now < last.s ? null : now, v2 = v != null && m.ht ? live(m, 'entity2') : null, r = x => x == null ? null : Math.round(x * 1e4) / 1e4; return { m: id, d, s: r(v), s2: r(v2), _live: v != null }; };
const blank = (kind, typ = 'strom') => {
  if (kind === 'meter') return { typ, auto: typ === 'strom' ? null : 'tag', u: curU || units()[0]?.id || '', dec: 1, dir: 'auf', faktor: 1, abrT: 1, abrM: 1, erin: 'monat1', erinW: 0, erinT: 1, intervall: 30, aktiv: true, farbe: L.TYPES[typ][2] };
  if (kind === 'tariff') { const t = C(arg).tariffs.at(-1); return { ...(t && { anbieter: t.anbieter, p: t.p, p2: t.p2, g: t.g, abschlag: t.abschlag }), m: arg, ab: L.today() }; }
  if (kind === 'doc') return { m: view === 'zaehler' ? arg : meters(true)[0]?.id, d: L.today() };
  return { objekt: units()[0]?.objekt || '' };
};
// Nächster Zähler einer Ableserunde: von Hand abzulesen und an diesem Tag noch ohne Ablesung
function nextMeter(id, d) {
  const l = meters().filter(m => !m.virt && (m.id === id || !(m.entity && m.auto) || isDue(m))), p = l.findIndex(m => m.id === id);
  return [...l.slice(p + 1), ...l.slice(0, Math.max(0, p))].find(m => m.id !== id && !rowsOf('readings', m.id).some(r => r.d === d));
}
const showErr = m => { const e = $('#ferr'); if (!e) return toast(m); e.textContent = m; e.hidden = !m; if (m) e.scrollIntoView({ block: 'nearest' }); };
// Auffälliges einmal melden, beim zweiten Speichern gilt es
const doubt = m => { if (!m || form.warned === m) return false; form.warned = m; showErr(m + ' Zum Übernehmen noch einmal speichern.'); return true; };

async function submit(more) {
  // Abgleich und Faktor kann die Integration geändert haben, während das Formular offen war
  if (form.kind === 'meter' && form.rec.id && S.meters[form.rec.id]) form.rec = { ...S.meters[form.rec.id], farbe: form.rec.farbe };
  const { kind, rec } = form, f = F[kind], raw = vals(), out = { ...rec }; showErr('');
  for (const [n, l, ty, o = {}] of f.fields(rec)) {
    if (ty === 'users') { if (people.length) out.users = raw.access ? people.filter(p => raw['u_' + p.id]).map(p => p.id) : null; continue; }
    if (ty === 'parts') continue;
    let v = raw[n]; const on = !o.when || o.when(raw);
    if (['int', 'num'].includes(ty)) { v = on ? L.num(v) : null; if (Number.isNaN(v) || (v < 0 && !o.neg)) return showErr(`Bitte bei „${l}“ eine Zahl eingeben.`); if (ty === 'int' && v != null) v = Math.round(v); }
    else if (typeof v === 'string') v = v.trim() || null;
    if (on && o.req && v == null) return showErr(`Bitte „${l}“ ausfüllen.`);
    out[n] = v;
  }
  if (f.files) out.files = form.files;
  delete out._live; for (const k of ['use', 'days', 'day']) delete out[k];
  if (kind === 'reading') {
    if (out.d > L.today()) return showErr('Das Datum liegt in der Zukunft.');
    if (out.w) { out.n1 ??= 0; if (S.meters[out.m].ht) out.n2 ??= 0; } else out.a1 = out.a2 = out.n1 = out.n2 = null;
    const rows = C(out.m).rows.filter(r => r.id !== rec.id), next = rows.find(r => r.d > out.d && (!r.auto || !S.meters[out.m].entity));
    // Automatische Stände sind geschätzt und werden nach der Ablesung von Hand korrigiert, also nicht dagegen prüfen
    const hand = r => !r.auto || !S.meters[out.m].entity;
    if (doubt(L.check(C(out.m), rows.filter(r => r.d <= out.d && hand(r)).at(-1), out))) return;
    if (next && doubt(L.check({ ...C(out.m), meter: S.meters[out.m], sensor: C(out.m).sensor, rate: () => 0 }, out, next) && `Am ${dt(next.d)} steht schon ${fmt(next.s, dg(S.meters[out.m]))} im Buch, das passt nicht zusammen.`)) return;
    out.at = rec.id && rec.d === out.d ? rec.at : L.stamp(); if (rec.id && out.s !== rec.s) out.auto = out.sug = null;
    // Sensorwert zum selben Zeitpunkt merken, daraus berechnet die Integration Faktor und Abgleich
    if (rec.id && rec.d !== out.d) out.sv = out.sv2 = out.se = null;
    const mm = S.meters[out.m];
    if (!rec.id && out.d === L.today() && mm.entity && mm.typ !== 'sensor') { if (rec._live && !form.touched.includes('s') && !form.touched.includes('s2')) out.sug = true; else { out.sv = raw_(mm); out.sv2 = mm.ht ? raw_(mm, 'entity2') : null; out.se = mm.entity; } }
  }
  if (kind === 'meter') {
    if (!rec.id && out.auto && !form.touched.includes('erin')) out.erin = null;
    // Leer heißt ausdrücklich nie; Termine vor der Umstellung gelten nicht als versäumt
    out.erin ??= ''; out.erinW = +(out.erinW ?? 0); out.erinT = +(out.erinT ?? 1);
    const was = remindOf(S.meters[rec.id] || {}); if (['erin', 'erinW', 'erinT'].some(k => was[k] !== out[k])) { out.erinAb = L.today(); out.notified = null; }
    out.name ||= L.typ(out)[0]; out.dec = +out.dec; out.abrT = +out.abrT; out.abrM = +out.abrM; out.faktor ||= 1; out.unit = out.unit === L.typ(out)[1] ? null : out.unit; if (out.farbe === L.typ(out)[2]) out.farbe = null;
    out.parts = out.virt ? form.parts.filter(p => p.m).map(p => ({ m: p.m, f: typeof p.f === 'number' ? p.f : L.num(p.f) })) : [];
    if (out.virt) { if (!out.parts.length) return showErr('Bitte mindestens einen Zähler für die Berechnung auswählen.'); if (out.parts.some(p => p.f == null || Number.isNaN(p.f))) return showErr('Bitte bei der Berechnung überall einen Faktor eingeben.'); out.entity = out.entity2 = out.auto = null; out.ht = false; }
    // Der Abgleich gilt nur für den Sensor, für den er berechnet wurde
    const other = !out.entity || (rec.id && out.entity !== rec.entity); if (other) out.cal = out.warned = null;
    if (!out.entity) out.fakFix = false; if (out.fakFix) { out.fak ||= 1; if (out.fak < .1 || out.fak > 10) return showErr('Der Korrekturfaktor muss zwischen 0,1 und 10 liegen, zum Beispiel 1,02.'); if (out.ht) out.fak2 = out.fak; } else { out.fak = other ? null : rec.fak ?? null; if (other) out.fak2 = null; }
    if (other && out.off === (rec.off ?? null)) out.off = null;
    if (!out.entity2 || (rec.id && out.entity2 !== rec.entity2 && out.off2 === (rec.off2 ?? null))) out.off2 = null;
    if (!out.entity) out.auto = out.entity2 = null;
    if (!out.ht) out.entity2 = null; else if (out.entity && out.auto && !out.entity2) return showErr('Zum automatischen Ablesen braucht ein Zweitarifzähler auch den Sensor für den Niedertarif.');
    if (rec.id && rec.virt !== undefined && !rec.virt && out.virt && rowsOf('readings', rec.id).length && doubt('Dieser Zähler hat Ablesungen. Als virtueller Zähler werden sie nicht mehr verwendet.')) return;
  }
  if (kind === 'doc' && !out.files.length) return showErr('Bitte eine Datei oder ein Foto anhängen.');
  const btns = document.querySelectorAll('#form [type=submit]'); btns.forEach(b => { b.disabled = true; });
  try {
    if (kind === 'reading' && out.t == null && !rec.id && S.settings.main?.temp) out.t = await ws({ type: 'zaehlerstaende/temperature', date: out.d }).catch(() => null);
    let first = null;
    if (kind === 'meter' && !rec.id && !out.u && !units().length && role.admin) { first = uid(); await put('units', first, { objekt: 'Zuhause', name: 'Haushalt' }); out.u = first; }
    const id = rec.id || uid(); delete out.id; await put(f.t, id, out);
    if (kind === 'meter' && out.entity) await ws({ type: 'zaehlerstaende/read_now' });
    form = null;
    if (kind === 'reading') {
      const next = more && nextMeter(out.m, out.d); if (next) { openForm('reading', blankReading(next.id, out.d)); return toast('Gespeichert'); }
      $('#sheet').close(); return toast(more ? 'Ableserunde abgeschlossen' : 'Gespeichert');
    }
    $('#sheet').close(); if (kind === 'meter' && !rec.id) location.hash = 'zaehler/' + id; toast('Gespeichert');
    // Neuer Zähler mit Sensor: Verlauf gleich anbieten
    if (kind === 'meter' && !rec.id && out.entity) { past[id] = await ws({ type: 'zaehlerstaende/past', meter: id }).catch(() => null); if (past[id]?.count) await takePast(id); }
  } catch (e) { if (!form) return toast(say(e)); btns.forEach(b => { b.disabled = false; }); showErr(say(e)); }
}
const closeForm = () => { form = null; csv = null; $('#sheet').close(); };
async function remove() {
  const { kind, rec } = form;
  if (kind === 'unit') { if (Object.values(S.meters).some(m => m.u === rec.id)) return showErr('Zu dieser Einheit gehören noch Zähler. Ordne sie zuerst einer anderen Einheit zu.'); }
  if (kind === 'meter') {
    if (!await ask('Zähler löschen?', `„${rec.name}“ wird mit allen Ablesungen, Tarifen und Dokumenten gelöscht. Das lässt sich nicht rückgängig machen. Zum Ausblenden reicht es, das Häkchen bei „Aktiv“ zu entfernen.`, 'Alles löschen', true)) return;
    for (const t of ['readings', 'tariffs', 'docs']) await putMany(t, Object.fromEntries(rowsOf(t, rec.id).map(r => [r.id, null])));
    await put('meters', rec.id, null); closeForm(); location.hash = 'uebersicht'; return toast('Zähler gelöscht');
  }
  const t = F[kind].t; await put(t, rec.id, null); closeForm();
  toast('Gelöscht', async () => { try { await put(t, rec.id, S[t][rec.id] || Object.fromEntries(Object.entries(rec).filter(([k]) => !['use', 'days', 'day'].includes(k)))); toast('Wiederhergestellt'); } catch (e) { toast(say(e)); } });
}

// ---------- Fotos und Dokumente ----------
function drawFiles() {
  const el = $('#files'); if (!el) return;
  el.innerHTML = form.files.map((f, i) => `<div class="file">${f.type?.startsWith('image/') ? `<img data-f="${esc(f.id)}" data-n="${esc(f.name)}" alt="">` : '<span class="pdf">PDF</span>'}<button type="button" data-a="openf" data-i="${i}">${esc(f.name)}</button><button type="button" class="x" data-a="unfile" data-i="${i}" aria-label="${esc(f.name)} entfernen">${icon('x')}</button></div>`).join('');
  images(el);
}
async function shrink(file) {
  if (file.type === 'application/pdf' || (/^image\/(jpeg|png|webp|gif)$/.test(file.type) && file.size < 600000)) return file;
  if (!file.type.startsWith('image/')) throw new Error('Dieser Dateityp geht nicht. Möglich sind Fotos und PDF.');
  let b; try { b = await createImageBitmap(file); } catch { throw new Error(`„${file.name}“ kann hier nicht gelesen werden. Bitte als JPG oder PDF anhängen.`); }
  const k = Math.min(1, 2000 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(b, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', .82));
}
async function addFiles(input) {
  const list = [...input.files], my = form; input.value = ''; showErr('');
  const btns = [...document.querySelectorAll('#form [type=submit]')], label = btns[0].textContent; btns.forEach(b => { b.disabled = true; }); btns[0].textContent = 'Wird hochgeladen …';
  for (const f of list) try {
    const b = await shrink(f), a = await upload(b), rec = { id: a.id, name: b === f ? f.name : f.name.replace(/\.\w+$/, '') + '.jpg', type: a.contentType, size: a.sizeBytes };
    if (form === my) { my.files.push(rec); drawFiles(); }
  } catch (e) { if (form === my) showErr(say(e)); }
  if (form === my) { btns.forEach(b => { b.disabled = false; }); btns[0].textContent = label; }
}
let shownFile = null;
function openFile(f) {
  shownFile = f; const d = $('#ask'), img = f.type?.startsWith('image/');
  d.innerHTML = `<h2>${esc(f.name)}</h2><div class="view">${img ? `<img data-f="${esc(f.id)}" data-n="${esc(f.name)}" alt="${esc(f.name)}">` : '<p>PDF-Dokument</p>'}</div><div class="btns">${img ? '' : `<a class="btn" style="text-decoration:none" data-f="${esc(f.id)}" data-n="${esc(f.name)}" target="_blank" rel="noopener">Öffnen</a>`}<button class="btn alt" data-a="savefile">Herunterladen</button><button class="btn alt" data-a="closeask">Schließen</button></div>`;
  images(d); d.showModal();
}

// ---------- Export und Import ----------
const fname = s => String(s).replace(/[^\wäöüÄÖÜß-]+/g, '-');
async function save(filename, text) { const r = await (await call('temp/' + encodeURIComponent(filename), { method: 'POST', body: text })).json(); download(await sign(r.path)); toast('Download gestartet'); }
const setting = o => put('settings', 'main', { ...S.settings.main, ...o });
const mark = () => role.admin && setting({ lastBackup: L.today() });
const DATA = ['units', 'meters', 'readings', 'tariffs', 'docs'];

async function importFile(name, bytes) {
  const files = {}, zip = bytes[0] === 0x50 && bytes[1] === 0x4b, text = b => new TextDecoder().decode(b.slice(0, 16));
  let main = zip ? null : bytes;
  if (zip) for (const [k, v] of Object.entries(fflate.unzipSync(bytes))) {
    const own = /^dateien\/([0-9a-f]{32})_/.exec(k), php = /(?:^|\/)([0-9a-f]{24}\.\w{3,4})$/.exec(k);
    if (own) files[own[1]] = v; else if (php) files[php[1]] = v;
    else if (/(^|\/)backup\.json$/.test(k) || (/(^|\/)verbrauch[^/]*\.sqlite$/.test(k) && !main) || (/\.(csv|txt)$/i.test(k) && !main && !/index|htaccess/.test(k))) { main = v; name = k.split('/').pop(); }
  }
  if (!main) throw new Error('In dieser ZIP-Datei ist keine Sicherung und keine CSV-Datei.');
  if (text(main).startsWith('SQLite format 3')) {
    if (!role.admin) throw new Error('Die Übernahme aus der bisherigen App ist Administratoren vorbehalten.');
    toast('Datenbank wird gelesen …'); return importData(await (await call('convert', { method: 'POST', body: main })).json(), files, false);
  }
  if (/^\ufeff?\s*\{/.test(text(main))) {
    let j; try { j = JSON.parse(new TextDecoder().decode(main)); } catch { throw new Error('Diese Datei ist beschädigt.'); }
    if (j.app !== 'zaehlerstaende') throw new Error('Diese Datei ist keine Sicherung der Zählerstände.');
    const d = {}; for (const t of DATA) d[t] = Object.fromEntries(Object.entries(j[t] || {}).filter(([id, r]) => /^[\w.:~@+-]{1,120}$/.test(id) && r && typeof r === 'object')); return importData(d, files, true);
  }
  openCsv(name, L.readCsv(main));
}
async function importData(data, files, own) {
  if (!own) for (const t of DATA) for (const id of Object.keys(data[t])) if (S[t][id]) delete data[t][id];
  const n = (t, one, many) => { const x = Object.keys(data[t]).length; return x ? `${x} ${x === 1 ? one : many}` : ''; }, parts = [n('units', 'Einheit', 'Einheiten'), n('meters', 'Zähler', 'Zähler'), n('readings', 'Ablesung', 'Ablesungen'), n('tariffs', 'Tarif', 'Tarife'), n('docs', 'Dokument', 'Dokumente')].filter(Boolean);
  if (!parts.length) return toast('Es gibt nichts Neues zu importieren.');
  const rows = ['meters', 'readings', 'docs'].flatMap(t => Object.values(data[t])), refs = rows.flatMap(r => r.files = Array.isArray(r.files) ? r.files : []), have = new Set(refs.length ? await ws({ type: 'zaehlerstaende/files' }) : []);
  const lost = refs.filter(f => !have.has(f.id) && !files[f.id]).length;
  if (!await ask('Importieren?', `${parts.join(', ')}. ${lost ? `${lost} ${lost === 1 ? 'Foto oder Dokument fehlt' : 'Fotos und Dokumente fehlen'} in der Datei${own ? '' : '. Damit sie mitkommen, pack den ganzen Ordner verbrauch_data vom Webspace in eine ZIP-Datei und wähl diese aus'}. ` : ''}${own ? 'Was es schon gibt, bekommt den Stand aus der Sicherung. Alles andere bleibt.' : 'Bereits Importiertes bleibt unverändert.'}`, 'Importieren')) return;
  toast('Import läuft …');
  for (const f of refs) if (!have.has(f.id)) try { if (!files[f.id]) throw 0; f.id = (await upload(new Blob([files[f.id]]), f.type)).id; } catch { f.gone = true; }
  for (const r of rows) r.files = r.files.filter(f => !f.gone);
  // Eine Sicherung darf die heutige Freigabe einer vorhandenen Einheit nicht ändern
  for (const [id, r] of Object.entries(data.units)) if (S.units[id]) r.users = S.units[id].users ?? null;
  for (const t of DATA) if (Object.keys(data[t]).length) await putMany(t, data[t]);
  curU = ''; location.hash = 'uebersicht'; toast('Import fertig');
}

// CSV-Assistent: Spalten zuordnen, Vorschau, übernehmen
function openCsv(name, file) {
  if (!file.rows.length) throw new Error('In dieser Datei stehen keine Ablesungen.');
  const key = 'csv-' + (file.head || []).join('|').toLowerCase().slice(0, 200); let old = null; try { old = JSON.parse(pref.get(key)); } catch { }
  csv = { name, file, key, map: L.guessCsv(file), dec: 'auto', to: '', neu: true, u: curU || units()[0]?.id || '', ...old }; if (csv.to && !S.meters[csv.to]) csv.to = ''; if (!S.units[csv.u]) csv.u = units()[0]?.id || '';
  drawCsv(); if (!$('#sheet').open) $('#sheet').showModal();
}
function csvRows() {
  const find = {}; for (const m of Object.values(S.meters)) if (!m.virt) for (const k of [m.name, m.nummer]) if (k) find[k.trim().toLowerCase()] = m.id;
  const seen = new Set(Object.values(S.readings).map(r => `${r.m}|${r.d}|${(+r.s).toFixed(3)}`));
  return csv.file.rows.map(row => { const r = L.csvRow(row, csv.map, csv.dec, csv.file.name), id = csv.to || find[r.zaehler.toLowerCase()] || '', k = `${id || r.zaehler}|${r.d}|${(r.s ?? 0).toFixed(3)}`; const s = !r.d ? 'Datum fehlt' : r.s == null ? 'Stand fehlt' : !id && !r.zaehler ? 'Zähler fehlt' : !id && !csv.neu ? 'Zähler unbekannt' : seen.has(k) ? 'schon da' : id ? 'ok' : 'neuer Zähler'; if (s === 'ok' || s === 'neuer Zähler') seen.add(k); return { ...r, id, state: s }; });
}
function drawCsv() {
  const { file, map } = csv, cols = Math.max(file.head?.length || 0, ...file.rows.slice(0, 50).map(r => r.length)), col = Array.from({ length: cols }, (_, i) => [i, `${file.head?.[i] || `Spalte ${i + 1}`}${file.rows[0][i] ? ` (z. B. ${file.rows[0][i].slice(0, 20)})` : ''}`]);
  const rows = csvRows(), ok = rows.filter(r => ['ok', 'neuer Zähler'].includes(r.state)), names = [...new Set(ok.filter(r => !r.id).map(r => r.zaehler))], more = Object.keys(L.ROLES).slice(4);
  const pick = k => `<label class="half">${L.ROLES[k]}<select data-csv="${k}">${opt([['', 'nicht verwenden'], ...col], map[k])}</select></label>`, y = $('#sheet').scrollTop, open = $('#csvmore')?.open;
  $('#sheet').innerHTML = `<div class="sh"><h2>CSV importieren</h2><button class="x" data-a="close" aria-label="Schließen">${icon('x')}</button></div><div class="sb"><p class="note">${esc(csv.name)}: ${file.rows.length} Zeilen. Prüf, ob die Spalten richtig zugeordnet sind.</p><form id="csv">
    ${Object.keys(L.ROLES).slice(0, 4).map(pick).join('')}<details id="csvmore" ${open ? 'open' : ''}><summary>Weitere Spalten</summary><div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:10px">${more.map(pick).join('')}</div></details>
    <label class="half">Zahlen<select data-csv="dec">${opt([['auto', 'automatisch erkennen'], ['komma', '1.234,5'], ['punkt', '1,234.5']], csv.dec)}</select></label><label class="half">Eintragen bei<select data-csv="to"><option value="">Zähler aus der Datei</option>${meterOpts(csv.to, m => !m.virt)}</select></label>
    ${csv.to ? '' : `<label class="chk"><input type="checkbox" data-csv="neu" ${csv.neu ? 'checked' : ''}>Unbekannte Zähler anlegen</label>${names.length ? `<p class="note" style="margin:0">Neu: ${esc(names.join(', '))}</p>${units().length ? `<label>Neue Zähler gehören zu<select data-csv="u">${opt(unitOpts().slice(1), csv.u)}</select></label>` : ''}` : ''}`}</form>
    <h2>Vorschau</h2><div class="tw"><table><tr><th>Datum</th><th>Zähler</th><th class="r">Stand</th><th></th></tr>${rows.slice(0, 12).map(r => `<tr><td>${dt(r.d) || '–'}</td><td>${esc(r.id ? S.meters[r.id].name : r.zaehler)}</td><td class="r">${fmt(r.s, 3, 0)}${r.s2 != null ? `<small>NT ${fmt(r.s2, 3, 0)}</small>` : ''}</td><td class="${/fehlt|unbekannt/.test(r.state) ? 'late' : ''}">${r.state}</td></tr>`).join('')}</table></div>
    <p id="ferr" class="err" role="alert" hidden></p><div class="save"><button class="btn" data-a="csvrun" ${ok.length ? '' : 'disabled'}>${ok.length} ${ok.length === 1 ? 'Ablesung' : 'Ablesungen'} importieren</button></div>${ok.length < rows.length ? `<p class="note">Ausgelassen, weil schon da oder unvollständig: ${rows.length - ok.length}</p>` : ''}</div>`;
  $('#sheet').scrollTop = y;
}
async function runCsv() {
  const rows = csvRows().filter(r => ['ok', 'neuer Zähler'].includes(r.state)), neu = {}, ids = {}, out = {}, ht = {};
  let u = csv.u; if (!u && role.admin && rows.some(r => !r.id)) { u = uid(); await put('units', u, { objekt: 'Zuhause', name: 'Haushalt' }); }
  rows.forEach((r, i) => {
    let id = r.id || ids[r.zaehler.toLowerCase()];
    if (!id) { id = ids[r.zaehler.toLowerCase()] = uid() + i; const typ = L.guessType(`${r.zaehler} ${r.unit}`); neu[id] = { ...blank('meter'), farbe: null, u, name: r.zaehler, typ, dir: L.TYPES[typ][3], unit: r.unit && r.unit !== L.TYPES[typ][1] ? r.unit : null }; }
    if (r.s2 != null) { if (neu[id]) neu[id].ht = true; else if (!S.meters[id].ht) ht[id] = { ...S.meters[id], ht: true }; }
    out[uid() + i] = { m: id, d: r.d, at: `${r.d}#${String(i).padStart(7, '0')}`, s: r.s, s2: r.s2, t: r.t, note: r.note, w: r.w, a1: r.a1, a2: r.a2, n1: r.n1, n2: r.n2, files: [] };
  });
  await putMany('meters', { ...neu, ...ht }); await putMany('readings', out);
  pref.set(csv.key, JSON.stringify({ map: csv.map, dec: csv.dec, to: csv.to, neu: csv.neu })); closeForm(); location.hash = 'uebersicht';
  toast(`${rows.length} Ablesungen importiert${Object.keys(neu).length ? '. Prüf bei den neuen Zählern Art und Einheit.' : ''}`);
}

// ---------- Google Drive ----------
async function driveSave() { toast('Sicherung wird hochgeladen …'); await ws({ type: 'zaehlerstaende/drive', action: 'save' }); await mark(); toast('Auf Google Drive gesichert'); }
async function driveList() {
  toast('Suche auf Google Drive …');
  const all = await ws({ type: 'zaehlerstaende/drive', action: 'list' }); $('#toast').hidden = true;
  menu('Aus Google Drive', all.length ? all.map(f => `<li><button class="row" data-a="driveget" data-id="${esc(f.id)}" data-n="${esc(f.name)}">${icon('doc')}<span><strong>${esc(f.name)}</strong><small>${f.modifiedTime ? dt(L.stamp(new Date(f.modifiedTime))) : ''}</small></span></button></li>`).join('') : '<li class="empty">Noch keine Sicherung gefunden.</li>');
}

// ---------- Bedienung ----------
const menu = (title, body) => { $('#sheet').innerHTML = `<div class="sh"><h2>${title}</h2><button class="x" data-a="close" aria-label="Schließen">${icon('x')}</button></div><div class="sb"><ul class="list">${body}</ul></div>`; if (!$('#sheet').open) $('#sheet').showModal(); };
const A = {
  meter: d => { allRows = false; $('#sheet').open && $('#sheet').close(); location.hash = 'zaehler/' + d.id; }, back: () => { location.hash = view === 'bericht' ? 'zaehler/' + arg : 'uebersicht'; }, report: d => { rep.a = rep.b = ''; location.hash = 'bericht/' + d.id; },
  read: d => openForm('reading', blankReading(d.id)),
  add: () => { const l = meters().filter(m => !m.virt); if (l.length === 1) return openForm('reading', blankReading(l[0].id)); menu('Welchen Zähler ablesen?', l.map(m => `<li><button class="row" data-a="read" data-id="${esc(m.id)}">${micon(m)}<span><strong>${esc(m.name)}</strong><small>${esc(place(m))}</small></span></button></li>`).join('')); },
  round: () => { const m = meters().find(isDue); if (m) openForm('reading', blankReading(m.id)); },
  units: () => menu('Einheiten', [['', 'Alle Einheiten'], ...unitOpts().slice(1)].map(([k, n]) => `<li><button class="row" data-a="pick" data-id="${esc(k)}">${icon('house')}<strong>${esc(n)}</strong><span class="amt">${k === curU ? 'aktiv' : ''}</span></button></li>`).join('')),
  pick: d => { curU = d.id; pref.set('unit', curU); $('#sheet').close(); render(); },
  new: d => openForm(d.k, blank(d.k, d.typ)), edit: d => { const r = S[d.t][d.id]; if (r) openForm(kindOf[d.t], r); },
  tab: d => { st.tab = d.k; render(); }, kgran: d => { st.kgran = d.k; render(); }, trend: d => { trend = +d.k; render(); }, allrows: () => { allRows = true; render(); }, morerows: () => { limit += 150; render(); }, span: d => { rep.a = d.x; rep.b = d.y; render(); }, print: () => window.print(),
  addpart: () => { form.parts.push({ m: '', f: 1 }); drawParts(); }, delpart: d => { form.parts.splice(d.i, 1); drawParts(); },
  gettemp: async () => { const v = await ws({ type: 'zaehlerstaende/temperature', date: $('#f-d').value }); if (v == null) return showErr('Für diesen Tag gibt es gerade keine Temperatur.'); $('#f-t').value = show(v); },
  close: closeForm, closeask: () => $('#ask').close(), del: remove, undo: () => { const u = undo; $('#toast').hidden = true; undo = null; return u?.(); },
  open: d => openFile(S[d.t][d.id].files[d.i]), openf: d => openFile(form.files[d.i]), unfile: d => { form.files.splice(d.i, 1); drawFiles(); }, savefile: async () => download(await fileUrl(shownFile, 'save')),
  zip: async () => { download(await sign(`${API}export/Zaehlerstaende-Backup-${L.today()}.zip`)); toast('Download gestartet'); await mark(); },
  past: d => takePast(d.id), pgran: d => { st.pgran = d.k; render(); }, csv: d => save(`Zaehlerstaende-${d.id ? fname(S.meters[d.id].name) + '-' : ''}${L.today()}.csv`, L.exportCsv((d.id ? [S.meters[d.id]] : meters(true)).filter(m => !m.virt).map(m => [C(m.id), unitOf(m)]))), csvrun: runCsv,
  drivesave: driveSave, drivelist: driveList, driveget: async d => { const b = new Uint8Array(await (await call('drive/' + d.id)).arrayBuffer()); $('#sheet').close(); await importFile(d.n, b); },
  menu: () => host.toggleMenu(), testnotify: async () => { await ws({ type: 'zaehlerstaende/test_notify' }); toast('Probenachricht gesendet'); },
};
const SLOW = ['past', 'zip', 'drivesave', 'drivelist', 'driveget', 'savefile', 'testnotify', 'gettemp', 'csvrun', 'csv', 'del'];
const fail = x => { const m = say(x); $('#ferr') && $('#sheet').open ? showErr(m) : toast(m); };
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return; const slow = SLOW.includes(b.dataset.a); if (slow) b.disabled = true;
  try { await A[b.dataset.a]?.(b.dataset); } catch (x) { if ($('#ask').open) $('#ask').close(); fail(x); } finally { if (slow) b.disabled = false; }
});
document.addEventListener('submit', e => { e.preventDefault(); if (e.target.id === 'form') submit(e.submitter?.name === 'weiter'); });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { query = t.value; limit = 60; render(); return; }
  if (t.dataset.part) { form.parts[t.dataset.part][t.dataset.k] = t.value; return; }
  if (!form || !t.name) return;
  form.touched.push(t.name); if (t.name === 'access') $('#f-people').hidden = !t.value;
  if (form.kind === 'meter' && ['typ', 'unit'].includes(t.name)) {
    const v = vals(), ty = L.TYPES[v.typ]; $('#f-unit').placeholder = ty[1];
    for (const n of ['entity', 'entity2']) $('#f-' + n).innerHTML = opt(sensors(v.typ, v.unit, v[n]), v[n]);
    if (t.name === 'typ') { if (!form.rec.id) $('#f-dir').value = ty[3]; if (!form.touched.includes('farbe') && form.rec.farbe === L.typ(form.rec)[2]) $('#f-farbe').value = ty[2]; }
  }
  visible();
});
document.addEventListener('change', async e => {
  const t = e.target, d = t.dataset, v = t.type === 'checkbox' ? t.checked : t.value;
  try {
    if (t.id === 'up') await addFiles(t);
    if (t.id === 'imp' && t.files[0]) { const f = t.files[0], b = new Uint8Array(await f.arrayBuffer()); t.value = ''; await importFile(f.name, b); }
    if (d.notify) { const s = new Set(S.settings.main?.notify); v ? s.add(d.notify) : s.delete(d.notify); await setting({ notify: [...s] }); }
    if (d.set) await setting({ [d.set]: v });
    if (d.not) await setting({ [d.not]: !v });
    if (d.pv) await setting({ pv: { ...S.settings.main?.pv, [d.pv]: v } });
    if (d.st) { st[d.st] = v; render(); }
    if (d.rep && v) { rep[d.rep] = v; render(); }
    if (d.csv) { if (L.ROLES[d.csv]) { if (v === '') delete csv.map[d.csv]; else csv.map[d.csv] = +v; } else csv[d.csv] = v; drawCsv(); }
    if (form?.kind === 'reading' && t.name === 'm' && v !== form.rec.m) { if (form.rec.id) form.rec = { ...form.rec, m: v }; else openForm('reading', blankReading(v, $('#f-d').value || L.today())); }
  } catch (x) { fail(x); }
});
$('#sheet').addEventListener('cancel', () => { form = null; csv = null; });
const route = () => { const [h, a] = decodeURIComponent(location.hash.slice(1)).split('/'); view = VIEWS[h] || (a && PAGES[h]) ? h : 'uebersicht'; arg = a || ''; render(); };
addEventListener('hashchange', route);

// ---------- Start ----------
let dark, narrow;
window.zaehlerstaendeHass = h => { if (h && (h.themes?.darkMode !== dark || host.narrow !== narrow)) { dark = h.themes?.darkMode; narrow = host.narrow; if (ready) paint(); } };
route();
if (host?.hass) {
  connect().catch(e => { failure = say(e); render(); });
  ws({ type: 'zaehlerstaende/drive', action: 'status' }).then(v => { driveOn = v; if (ready) paint(); }, () => { });
} else { failure = 'Bitte die Zählerstände über die Seitenleiste von Home Assistant öffnen.'; render(); }
}
