// Reine Rechen- und Formatlogik ohne Oberfläche. Entspricht calc.py. Wird von app.js und den Tests genutzt.
const L = {};
{
// Art -> [Bezeichnung, Standard-Einheit, Farbe, Richtung, Ertrag, Symbol]
L.TYPES = {
  strom: ['Strom', 'kWh', '#d98a06', 'auf', false, 'bolt'],
  gas: ['Gas', 'm³', '#dc4a3d', 'auf', false, 'flame'],
  wasser: ['Kaltwasser', 'm³', '#2f7de0', 'auf', false, 'drop'],
  warmwasser: ['Warmwasser', 'm³', '#d6478c', 'auf', false, 'drop'],
  waerme: ['Wärme / Fernwärme', 'kWh', '#e0692a', 'auf', false, 'heat'],
  heizoel: ['Heizöl (Tankinhalt)', 'l', '#82776f', 'ab', false, 'tank'],
  pellets: ['Pellets / Holz (Vorrat)', 'kg', '#a3712b', 'ab', false, 'wood'],
  pv: ['PV-Erzeugung', 'kWh', '#c79a00', 'auf', true, 'sun'],
  einspeisung: ['Einspeisung', 'kWh', '#1f9d55', 'auf', true, 'out'],
  hkv: ['Heizkostenverteiler', 'Einh.', '#9558d6', 'auf', false, 'heat'],
  stunden: ['Betriebsstunden', 'h', '#64748b', 'auf', false, 'clock'],
  km: ['Kilometerstand', 'km', '#0f91c4', 'auf', false, 'gauge'],
  sensor: ['Messwert (nicht fortlaufend)', '', '#12a090', 'auf', false, 'stat'],
  sonstig: ['Sonstiger Zähler', '', '#7d8b9b', 'auf', false, 'gauge'],
};
L.typ = m => L.TYPES[m?.typ] || L.TYPES.sonstig;
L.unit = m => m.unit || L.typ(m)[1];
L.color = m => m.farbe || L.typ(m)[2];
L.isYield = m => L.typ(m)[4];
const MON = L.MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const p2 = n => String(n).padStart(2, '0');
L.stamp = (t = new Date()) => `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}T${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())}`;
L.today = () => L.stamp().slice(0, 10);
// Tagesnummern seit 1970, unabhängig von Zeitzone und Sommerzeit
const utc = (y, m, d) => Date.UTC(y, m - 1, d) / 864e5;
L.day = s => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s ?? ''); return m ? utc(+m[1], +m[2], +m[3]) : null; };
L.iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
const ymd = n => L.iso(n).split('-').map(Number);
L.addYear = (n, y = 1) => { const [a, b, c] = ymd(n); return utc(a + y, b, c); };
L.dt = s => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}` : '';
L.dn = n => L.dt(L.iso(n));
L.fmt = (n, dg = 0, min = dg) => n == null || !isFinite(n) ? '–' : (Math.abs(n) < .5 / 10 ** dg ? 0 : n).toLocaleString('de-DE', { maximumFractionDigits: dg, minimumFractionDigits: min });

// Zahleneingabe. mode auto: 1.234,5 und 1234.5; komma und punkt legen das Dezimalzeichen fest
L.num = (s, mode = 'auto') => {
  s = String(s ?? '').replace(/[\s\u00a0\u202f€'’]/g, '').replace(/(kWh|MWh|m³|m3|cbm|Liter|l|kg|km|h|°C)$/i, '');
  if (!s) return null;
  if (mode === 'komma') s = s.replace(/\./g, '').replace(',', '.');
  else if (mode === 'punkt') s = s.replace(/,/g, '');
  else {
    const c = s.lastIndexOf(','), d = s.lastIndexOf('.');
    if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    else if (c >= 0) s = s.indexOf(',') !== c ? s.replace(/,/g, '') : s.replace(',', '.');
    else if (d >= 0 && s.indexOf('.') !== d) s = s.replace(/\./g, '');
  }
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN;
};
const n0 = v => typeof v === 'number' && isFinite(v) ? v : 0;

// ---------- Rechenkern ----------
const FAR = 1e9;
L.byDate = (a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : (a.at || '') < (b.at || '') ? -1 : (a.at || '') > (b.at || '') ? 1 : 0;
class Calc {
  constructor(meter, readings, tariffs, parts = []) {
    this.meter = meter; this.virtual = !!meter.virt; this.sensor = meter.typ === 'sensor' && !this.virtual;
    this.factor = n0(meter.faktor) > 0 ? meter.faktor : 1;
    this.tariffs = tariffs.filter(t => L.day(t.ab) != null).sort((a, b) => a.ab < b.ab ? -1 : a.ab > b.ab ? 1 : 0);
    this.parts = parts; this.rows = []; this.pts = []; this.from = this.to = null;
    if (this.virtual) {
      if (!parts.length || parts.some(([p]) => p.from == null)) return;
      const f = Math.max(...parts.map(([p]) => p.from)), t = Math.min(...parts.map(([p]) => p.to));
      if (t > f) { this.from = f; this.to = t; }
      return;
    }
    const sign = meter.dir === 'ab' ? -1 : 1; let c1 = 0, c2 = 0, last = null;
    // use/days: Verbrauch und Tage seit der vorigen Ablesung
    for (const r of readings.filter(r => L.day(r.d) != null).sort(L.byDate)) {
      const row = { ...r, day: L.day(r.d), use: null, days: null };
      if (last && !this.sensor) {
        let d1 = n0(r.s) - n0(last.s), d2 = n0(r.s2) - n0(last.s2);
        if (r.w) { d1 = n0(r.a1 ?? last.s) - n0(last.s) + n0(r.s) - n0(r.n1); d2 = n0(r.a2 ?? last.s2) - n0(last.s2) + n0(r.s2) - n0(r.n2); }
        if (!meter.ht) d2 = 0;
        c1 += sign * d1; c2 += sign * d2; row.use = sign * (d1 + d2); row.days = row.day - last.day;
      }
      this.rows.push(row); this.pts.push([row.day, c1, c2]); last = row;
    }
    if (this.pts.length) { this.from = this.pts[0][0]; this.to = this.pts.at(-1)[0]; }
  }
  get last() { return this.rows.at(-1) || null; }
  cum(t, k) {
    const p = this.pts; let lo = 0, hi = p.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (p[m][0] > t) hi = m; else lo = m + 1; }
    if (!lo) return p[0][k];
    if (lo === p.length) return p.at(-1)[k];
    const a = p[lo - 1], b = p[lo];
    return a[k] + (b[k] - a[k]) * (t - a[0]) / (b[0] - a[0]);
  }
  // Verbrauch in [a, b) als [HT, NT, von, bis]; bei Messwerten der Durchschnitt
  cons(a, b) {
    if (this.sensor) { const v = this.rows.filter(r => r.day >= a && r.day < b); return v.length ? [v.reduce((s, r) => s + n0(r.s), 0) / v.length, 0, a, b] : null; }
    if (this.from == null) return null;
    const x = Math.max(a, this.from), y = Math.min(b, this.to);
    if (y <= x) return null;
    if (this.virtual) return [this.parts.reduce((s, [p, f]) => { const r = p.cons(x, y); return r ? s + f * (r[0] + r[1]) : s; }, 0), 0, x, y];
    return [this.cum(y, 1) - this.cum(x, 1), this.cum(y, 2) - this.cum(x, 2), x, y];
  }
  total(a, b) { const r = this.cons(a, b); return r ? r[0] + r[1] : null; }
  rate(days = 365) {
    if (this.sensor || this.from == null) return null;
    const x = Math.max(this.from, this.to - days);
    return this.to - x < 1 ? null : this.total(x, this.to) / (this.to - x);
  }
  tariffAt(t) { return this.tariffs.reduce((f, x) => L.day(x.ab) <= t ? x : f, this.tariffs[0] || null); }
  segments(a, b) {
    return this.tariffs.map((t, i, all) => [t, Math.max(a, i ? L.day(t.ab) : -FAR), Math.min(b, all[i + 1] ? L.day(all[i + 1].ab) : FAR)]).filter(([, x, y]) => y > x);
  }
  // [Arbeitspreis, Grundpreis] für einen Abschnitt
  priced(t, r) { const p1 = n0(t.p); return [(r[0] * p1 + r[1] * (t.p2 == null ? p1 : n0(t.p2))) * this.factor, n0(t.g) * 12 / 365.25 * (r[3] - r[2])]; }
  costs(a, b) {
    if (!this.tariffs.length || this.sensor) return null;
    let sum = 0, any = false;
    for (const [t, x, y] of this.segments(a, b)) { const r = this.cons(x, y); if (!r) continue; any = true; const [w, g] = this.priced(t, r); sum += w + g; }
    return any ? sum : null;
  }
  advance(a, b) { return this.segments(a, b).reduce((s, [t, x, y]) => s + n0(t.abschlag) * 12 / 365.25 * (y - x), 0); }
  // Kosten auf ein Jahr hochgerechnet
  yearly() { const s = this.from == null ? 0 : this.to - Math.max(this.from, this.to - 365), k = s > 0 ? this.costs(this.to - 365, this.to) : null; return k == null ? null : k / s * 365; }
  billing(today) {
    if (!this.tariffs.length || this.from == null || this.sensor) return null;
    const s = L.billingStart(this.meter, today), e = L.addYear(s), used = this.total(s, e) || 0, cost = this.costs(s, e) || 0;
    const rest = Math.max(0, e - s - Math.max(0, Math.min(this.to, e) - Math.max(this.from, s))), rate = this.rate() || 0, t = this.tariffAt(this.to);
    const r = this.cons(this.to - 365, this.to), share = r && r[0] + r[1] > 0 ? r[1] / (r[0] + r[1]) : 0, p1 = n0(t.p), p2 = t.p2 == null ? p1 : n0(t.p2);
    return { s, e, used, cost, usedAll: used + rate * rest, costAll: cost + rate * rest * this.factor * (p1 * (1 - share) + p2 * share) + n0(t.g) * 12 / 365.25 * rest, advNow: this.advance(s, Math.min(today + 1, e)), adv: this.advance(s, e), until: Math.min(this.to, e) };
  }
  temp(a, b) { const v = this.rows.filter(r => r.t != null && r.day >= a && r.day < b); return v.length ? v.reduce((s, r) => s + r.t, 0) / v.length : null; }
}
L.Calc = Calc;
L.billingStart = (m, t) => {
  const mo = Math.max(1, Math.min(12, m.abrM || 1)), d = Math.max(1, Math.min(28, m.abrT || 1)), y = ymd(t)[0], s = utc(y, mo, d);
  return s > t ? utc(y - 1, mo, d) : s;
};
L.build = (id, meters, readingsOf, tariffsOf, get) => {
  const m = meters[id]; if (!m) return null;
  const parts = m.virt ? (m.parts || []).filter(p => meters[p.m] && !meters[p.m].virt).map(p => [get(p.m), n0(p.f)]) : [];
  return new Calc(m, m.virt ? [] : readingsOf(id), tariffsOf(id), parts);
};
// Tag der nächsten Ablesung von Hand, null ohne Erinnerung
// Erinnerungstermine, gleiche Regeln wie in calc.py
L.WD = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const monthDays = { monat1: () => 1, monatL: () => 31, monatT: m => Math.max(1, Math.min(31, m.erinT || 1)), quartal: () => 1, jahr: m => Math.max(1, Math.min(28, m.abrT || 1)) };
L.occurrence = (m, t, after = false) => {
  if (m.erin === 'woche') return t + (after ? 7 : 0) - (((t + 3 - (m.erinW || 0)) % 7) + 7) % 7;
  if (!monthDays[m.erin]) return null;
  const want = monthDays[m.erin](m), [y, mo] = ymd(t), ok = k => m.erin === 'quartal' ? k % 3 === 0 : m.erin === 'jahr' ? k === Math.max(1, Math.min(12, m.abrM || 1)) - 1 : true;
  for (let s = 0; s < 13; s++) {
    const i = y * 12 + mo - 1 + (after ? s : -s), yy = Math.floor(i / 12), k = i % 12; if (!ok(k)) continue;
    const first = utc(yy, k + 1, 1), d = Math.min(first + want, utc(yy, k + 2, 1)) - 1; if (after ? d > t : d <= t) return d;
  }
  return null;
};
// Tag der nächsten Ablesung von Hand, null ohne Erinnerung. Bei automatischen Zählern zählt nur die Kontrolle von Hand
L.due = (m, rows, today = L.today()) => {
  if (m.aktiv === false || m.virt) return null;
  const auto = !!(m.entity && m.auto), last = rows.reduce((b, r) => auto && r.auto || b && b >= r.d ? b : r.d, null);
  if (m.erin == null || m.erin === 'tage') return !(m.intervall > 0) || (m.erin == null && auto) ? null : last ? L.iso(L.day(last) + m.intervall) : today;
  const t = L.day(today), missed = L.occurrence(m, t); if (missed == null) return null;
  return (!m.erinAb || missed >= L.day(m.erinAb)) && (!last || L.day(last) < missed) ? L.iso(missed) : L.iso(L.occurrence(m, t, true));
};
L.erinText = m => ({ woche: `jeden ${L.WD[m.erinW || 0]}`, monat1: 'am Monatsersten', monatL: 'am Monatsletzten', monatT: `am ${m.erinT || 1}. jedes Monats`, quartal: 'am ersten Tag des Quartals', jahr: `jedes Jahr am ${m.abrT || 1}. ${MON[(m.abrM || 1) - 1]}`, tage: `alle ${m.intervall} Tage` }[m.erin ?? 'tage']);

L.periods = (from, to, gran, meter) => {
  const out = []; if (from == null || from >= to) return out;
  if (gran === 'abr') { for (let s = L.billingStart(meter, from); s < to;) { const e = L.addYear(s); out.push({ label: `${L.dn(s)} – ${L.dn(e - 1)}`, short: `ab ${L.iso(s).slice(0, 4)}`, a: s, b: e, y: ymd(s)[0], i: 0 }); s = e; } return out; }
  const step = { jahr: 12, quartal: 3, monat: 1 }[gran]; let [y, m] = ymd(from); m = Math.floor((m - 1) / step) * step;
  for (let a = utc(y, m + 1, 1); a < to; a = utc(y, m + 1, 1)) {
    const b = utc(y, m + 1 + step, 1), i = m / step, yy = String(y).slice(2);
    out.push({ label: gran === 'jahr' ? String(y) : gran === 'quartal' ? `${i + 1}. Quartal ${y}` : `${MON[m]} ${y}`, short: gran === 'jahr' ? String(y) : gran === 'quartal' ? `Q${i + 1}/${yy}` : `${MON[m].slice(0, 3)} ${yy}`, a, b, y, i });
    m += step; if (m > 11) { m -= 12; y++; }
  }
  return out;
};

// Hinweis bei auffälligen Ständen, sonst leer
L.check = (calc, prev, r) => {
  if (r.w || !prev || calc.sensor) return '';
  const days = L.day(r.d) - L.day(prev.d), down = calc.meter.dir === 'ab', diff = down ? n0(prev.s) - r.s : r.s - n0(prev.s), rate = calc.rate();
  if (diff < 0) return down ? 'Der Stand ist höher als zuletzt. War das eine Lieferung? Dann setz das Häkchen bei „Nachfüllung“.' : `Der Stand ist kleiner als der letzte (${L.fmt(prev.s, 4, 0)}). Wurde der Zähler getauscht?`;
  if (calc.meter.ht && r.s2 != null && r.s2 < n0(prev.s2)) return `Der Stand im Niedertarif ist kleiner als der letzte (${L.fmt(prev.s2, 4, 0)}).`;
  const all = diff + (calc.meter.ht ? n0(r.s2) - n0(prev.s2) : 0);
  if (days > 0 && rate > 0 && all / days > rate * 4 && all > rate * 3) return `Ungewöhnlich hoher Verbrauch: ${L.fmt(all / days, 2)} pro Tag statt sonst ${L.fmt(rate, 2)}.`;
  return '';
};

// PV-Auswertung aus Erzeugung, Einspeisung und Netzbezug, nur für Tage, an denen alle drei Daten haben
L.pv = (prod, feed, grid, a, b) => {
  const cs = [prod, feed, grid]; if (cs.some(c => !c || c.from == null)) return null;
  const x = Math.max(a, ...cs.map(c => c.from)), y = Math.min(b, ...cs.map(c => c.to)); if (y <= x) return null;
  const own = (s, e) => Math.max(0, prod.total(s, e) - feed.total(s, e)), made = prod.total(x, y), out = feed.total(x, y), net = grid.total(x, y), self = own(x, y), used = self + net;
  let saved = null;
  // Gespart wird der Arbeitspreis, der Grundpreis fällt trotzdem an
  for (const [t, s, e] of grid.segments(x, y)) { const r = grid.cons(s, e), q = r[0] + r[1], price = q > 0 ? grid.priced(t, r)[0] / q : n0(t.p) * grid.factor; saved = (saved || 0) + own(s, e) * price; }
  return { a: x, b: y, made, out, net, self, used, share: made > 0 ? self / made * 100 : null, auto: used > 0 ? self / used * 100 : null, saved, paid: feed.costs(x, y) };
};

// Umrechnung von Sensorwerten, gleiche Tabelle wie in auto.py
const UNITS = { Wh: ['e', .001], kWh: ['e', 1], MWh: ['e', 1000], MJ: ['e', 1 / 3.6], GJ: ['e', 1000 / 3.6], l: ['v', .001], L: ['v', .001], 'm³': ['v', 1] };
L.convert = (v, from, to) => !from || from === to || !to ? v : UNITS[from] && UNITS[to] && UNITS[from][0] === UNITS[to][0] ? v * UNITS[from][1] / UNITS[to][1] : null;

// ---------- CSV ----------
const cell = v => { v = String(v ?? ''); if (/^[=+@\t\r]|^-(?![\d.,]+$)/.test(v)) v = "'" + v; return /[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
const de = v => v == null ? '' : String(Math.round(v * 1e4) / 1e4).replace('.', ',');
L.csv = rows => '\ufeff' + rows.map(r => r.map(cell).join(';')).join('\r\n') + '\r\n';
L.exportCsv = list => L.csv([['Zähler', 'Datum', 'Stand', 'Stand NT', 'Temperatur', 'Notiz', 'Zählerwechsel', 'Endstand alt', 'Endstand alt NT', 'Startstand neu', 'Startstand neu NT', 'Verbrauch', 'Einheit', 'Zählernummer', 'Typ', 'Objekt', 'Wohneinheit'],
  ...list.flatMap(([c, u]) => c.rows.map(r => [c.meter.name, L.dt(r.d), de(r.s), de(r.s2), de(r.t), r.note || '', r.w ? 'ja' : '', de(r.a1), de(r.a2), de(r.n1), de(r.n2), de(r.use), L.unit(c.meter), c.meter.nummer || '', L.typ(c.meter)[0], u?.objekt || '', u?.name || '']))]);

L.ROLES = { d: 'Datum', zaehler: 'Zähler (Name oder Nummer)', s: 'Zählerstand (HT)', s2: 'Zählerstand NT', t: 'Temperatur', note: 'Notiz', unit: 'Einheit (für neue Zähler)', w: 'Zählerwechsel (ja/nein)', a1: 'Endstand alter Zähler', a2: 'Endstand alt NT', n1: 'Startstand neuer Zähler', n2: 'Startstand neu NT' };
L.pdate = s => {
  s = String(s ?? '').trim(); let y, m, d, x;
  if ((x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[ T,])/.exec(s))) [, y, m, d] = x;
  else if ((x = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?:$|[ T,])/.exec(s))) { [, d, m, y] = x; if (y.length === 2) y = '20' + y; if (+m > 12 && +d <= 12) [d, m] = [m, d]; }
  else return null;
  const n = utc(+y, +m, +d), out = `${y}-${p2(+m)}-${p2(+d)}`; return isFinite(n) && L.iso(n) === out ? out : null;
};
const decode = b => {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
};
const split = (text, sep) => {
  const rows = []; let row = [], v = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { v += c; i++; } else q = false; } else v += c; }
    else if (c === '"' && !v.trim()) { q = true; v = ''; }
    else if (c === sep) { row.push(v.trim()); v = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(v.trim()); rows.push(row); row = []; v = ''; }
    else v += c;
  }
  if (v || row.length) { row.push(v.trim()); rows.push(row); }
  return rows.filter(r => r.some(x => x !== ''));
};
L.readCsv = bytes => {
  const text = decode(bytes).replace(/^\ufeff/, ''); let best = null;
  for (const sep of [';', '\t', ',', '|']) { const rows = split(text, sep), c = rows.slice(0, 30).map(r => r.length).sort((a, b) => a - b), med = c[c.length >> 1] || 0, score = med > 1 ? med * 10 + c.filter(x => x === med).length : 0; if (!best || score > best.score) best = { sep, rows, score }; }
  const { sep, rows } = best, first = rows.findIndex(r => r.some(L.pdate));
  if (first < 0) return { sep, head: rows[0] || null, rows: rows.slice(1), name: '' };
  let name = '';
  for (const r of rows.slice(0, Math.max(0, first - 1))) { const m = /(?:zähler|zaehler|meter|bezeichnung|name)\s*(?:name)?\s*[:;=,\t]\s*"?([^";\t]+)/iu.exec(r.join(';')); if (m) { name = m[1].trim(); break; } }
  return { sep, head: first ? rows[first - 1] : null, rows: rows.slice(first), name };
};
L.guessCsv = ({ head, rows }) => {
  const map = {}, NT = '(?:^|[^a-zäöü])(?:nt|nebentarif|niedertarif|nachttarif|nachtstrom|tarif ?2|t2|zählwerk ?2)(?![a-zäöü0-9])';
  const rules = [['a2', new RegExp(`(alt|end).*${NT}`)], ['n2', new RegExp(`(neu|start|anfang).*${NT}`)], ['a1', /endstand|alter? z|alt(?![a-zäöü])/], ['n1', /startstand|anfangsstand|neuer? z|neu(?![a-zäöü])/], ['w', /wechsel|tausch/], ['s2', new RegExp(NT)], ['t', /temp|°c/], ['note', /notiz|bemerkung|kommentar|note|comment|beschreibung|info/],
    ['s', /stand|wert|value|reading|(?:^|[^a-z])(ht|hochtarif|haupttarif|tarif ?1|t1)(?![a-z0-9])/], ['d', /datum|date|zeit|time|tag(?![a-zäöü])/], ['unit', /^(einheit|unit|maßeinheit)$/], ['zaehler', /zähler|zaehler|meter|name|bezeichnung|nummer|counter/]];
  (head || []).forEach((h, i) => { h = h.toLowerCase().trim(); if (!h || /verbrauch|differenz|kosten|preis|betrag|uhr|^zeit$|^time$/.test(h)) return; for (const [r, rx] of rules) if (map[r] == null && rx.test(h)) { map[r] = i; break; } });
  const sample = rows.slice(0, 25), cols = Math.max(0, ...sample.map(r => r.length)), kind = [];
  for (let i = 0; i < cols; i++) { const k = { d: 0, n: 0, t: 0 }; for (const r of sample) { const v = r[i] || ''; if (!v || /^\d{1,2}:\d{2}(:\d{2})?$/.test(v)) continue; if (L.pdate(v)) k.d++; else if (!Number.isNaN(L.num(v))) k.n++; else k.t++; } kind.push(k); }
  const used = i => Object.values(map).includes(i), find = k => kind.findIndex((c, i) => !used(i) && c[k] > sample.length / 2);
  if (map.d == null) { const i = kind.reduce((b, c, i) => c.d > (kind[b]?.d || 0) ? i : b, -1); if (i >= 0) map.d = i; }
  for (const [r, k] of [['s', 'n'], ['zaehler', 't']]) if (map[r] == null) { const i = find(k); if (i >= 0) map[r] = i; }
  return map;
};
L.csvRow = (row, map, dec, fallback) => {
  const g = r => map[r] == null ? '' : (row[map[r]] || '').trim(), n = (r, m = dec) => { const v = L.num(g(r), m); return Number.isNaN(v) ? null : v; }, w = /^(1|ja|x|true|yes|j|wahr)$/i.test(g('w'));
  const r = { zaehler: g('zaehler') || fallback || '', unit: g('unit'), d: L.pdate(g('d')), s: n('s'), s2: n('s2'), t: n('t', 'auto'), note: g('note') || null, w, a1: w ? n('a1') : null, a2: w ? n('a2') : null, n1: w ? n('n1') ?? 0 : null, n2: w ? n('n2') ?? 0 : null };
  // Schlussablesung eines ausgebauten Zählers: Stand gleich Endstand. Der Wechsel zählt erst beim neuen Zähler, sonst käme der ganze Stand als Verbrauch dazu.
  if (w && r.s > 0 && r.s === r.a1 && r.n1 === 0) { r.w = false; r.a1 = r.a2 = r.n1 = r.n2 = null; }
  return r;
};
L.guessType = s => {
  s = s.toLowerCase();
  return ([['einspeis', 'einspeisung'], ['photovolt', 'pv'], ['solar', 'pv'], ['pv', 'pv'], ['warmwasser', 'warmwasser'], ['wasser', 'wasser'], ['gas', 'gas'], ['heizkosten', 'hkv'], ['wärmepumpe', 'strom'], ['wärme', 'waerme'], ['waerme', 'waerme'], ['heizöl', 'heizoel'], ['heizoel', 'heizoel'], ['pellet', 'pellets'], ['betriebsstunden', 'stunden'], ['strom', 'strom'], ['kwh', 'strom'], ['kilometer', 'km']].find(([k]) => s.includes(k)) || [0, 'sonstig'])[1];
};
}
if (typeof module !== 'undefined') module.exports = L;
