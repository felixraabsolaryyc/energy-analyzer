
/* Solar YYC Energy Analyzer — calculation core (pure functions, no DOM).
   Port of the tested Python engine. All tariff values come from TARIFF (verified seed export). */
(function (root) {
"use strict";
const DAY = 864e5, HOUR = 36e5;
let T = null; // tariff data
const C = {};

/* ------------------------------------------------------------ dates & time zone */
const dayOf = (iso) => Math.floor(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY);
const iso = (day) => new Date(day * DAY).toISOString().slice(0, 10);
const ymd = (day) => { const d = new Date(day * DAY); return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()]; };
const wdOf = (day) => (new Date(day * DAY).getUTCDay() + 6) % 7; // Mon=0
C.dayOf = dayOf; C.iso = iso;
function nthWeekday(y, m, wd, n) { // wd Mon=0
  const first = Math.floor(Date.UTC(y, m, 1) / DAY);
  return first + ((wd - wdOf(first) + 7) % 7) + 7 * (n - 1);
}
function dstBounds(y) { // naive local ms of 02:00 on change days
  const s = Math.floor(Date.UTC(y, 2, 1) / DAY);
  const spring = s + ((6 - wdOf(s) + 7) % 7) + 7; // 2nd Sunday March
  const n = Math.floor(Date.UTC(y, 10, 1) / DAY);
  const fall = n + ((6 - wdOf(n) + 7) % 7);       // 1st Sunday Nov
  return [spring * DAY + 2 * HOUR, fall * DAY + 2 * HOUR];
}
function localToUTC(naive, occ) {
  const [s, e] = dstBounds(new Date(naive).getUTCFullYear());
  if (naive >= s && naive < s + HOUR) return null;
  if (naive >= e - HOUR && naive < e) return naive + (occ === 0 ? 6 : 7) * HOUR;
  const dst = naive >= s + HOUR && naive < e - HOUR;
  return naive + (dst ? 6 : 7) * HOUR;
}
function utcToLocal(utc) {
  const [s, e] = dstBounds(new Date(utc).getUTCFullYear());
  const dst = utc >= s + 7 * HOUR && utc < e + 6 * HOUR;
  return utc - (dst ? 6 : 7) * HOUR;
}
C.localToUTC = localToUTC; C.utcToLocal = utcToLocal;

/* ------------------------------------------------------------------ holidays */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
    month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Math.floor(Date.UTC(y, month - 1, day) / DAY);
}
function victoria(y) { let d = Math.floor(Date.UTC(y, 4, 24) / DAY); while (wdOf(d) !== 0) d--; return d; }
function defaultHolidays(y) {
  const D = (m, d) => Math.floor(Date.UTC(y, m, d) / DAY);
  return new Map([[D(0, 1), "New Year's Day"], [nthWeekday(y, 1, 0, 3), "Alberta Family Day"],
    [easter(y) - 2, "Good Friday"], [victoria(y), "Victoria Day"], [D(6, 1), "Canada Day"],
    [nthWeekday(y, 8, 0, 1), "Labour Day"], [nthWeekday(y, 9, 0, 2), "Thanksgiving Day"],
    [D(10, 11), "Remembrance Day"], [D(11, 25), "Christmas Day"]]);
}
function uncertainHolidays(y) {
  const D = (m, d) => Math.floor(Date.UTC(y, m, d) / DAY);
  const out = new Map([[nthWeekday(y, 7, 0, 1), "Heritage Day"], [D(11, 26), "Boxing Day"],
    [easter(y) + 1, "Easter Monday"], [D(8, 30), "National Day for Truth and Reconciliation"]]);
  for (const [d, n] of defaultHolidays(y)) if (wdOf(d) >= 5) out.set(d + (7 - wdOf(d)), n + " (observed)");
  return out;
}
C.defaultHolidays = defaultHolidays; C.easter = easter; C.victoria = victoria; C.nthWeekday = nthWeekday;

/* ---------------------------------------------------------------- tariff store */
C.init = function (tariff) {
  T = tariff;
  T.components.forEach((c) => { c.r = Number(c.rate); c.s = dayOf(c.start); c.e = c.end ? dayOf(c.end) : null; });
  T.rules.forEach((r) => { r.s = dayOf(r.start); r.e = r.end ? dayOf(r.end) : null; });
};
C.tariff = () => T;
const ENMAX = "ENMAX Power";
C.WSPS = ["ENMAX Power", "FortisAlberta", "EPCOR Distribution & Transmission", "ATCO Electric",
  "BC Hydro", "FortisBC (electric)", "City of Penticton Electric Utility", "Other BC utility", "City of Red Deer Electric Light & Power", "Other / Rural Electrification Association"];
/* Province of each utility. Alberta and British Columbia work differently: Alberta splits the bill between a Wire Service
 * Provider and a competitive retailer (HUF files, Solar Club, Micro-Generation Regulation); BC utilities bill one bundled rate. */
C.PROVINCES = { AB: "Alberta", BC: "British Columbia" };
C.REGION = Object.assign(C.REGION || {}, { "Other BC utility": "BC" });
C.regionOf = (wsp) => (C.REGION && C.REGION[wsp]) || (C.PROV[wsp] && C.PROV[wsp].region) || "AB";
C.wspsFor = (prov) => C.WSPS.filter((w) => !prov || C.regionOf(w) === prov);
C.provinceOf = (p) => (p && p.province) || ((p && p.sites || []).some((x) => C.regionOf(x.wsp) === "BC") ? "BC" : "AB");
C.SUPPORTED = ["D100", "D200", "D300", "D310", "D410"];
C.UNAVAILABLE = {
  "FortisAlberta": "FortisAlberta tariff engine not yet verified. Rates, Options and Riders (Rate 41/61/63, riders, municipal franchise fees) must be loaded and approved before bills can be calculated.",
  "EPCOR Distribution & Transmission": "EPCOR tariff engine not yet verified. EPCOR distribution and transmission schedules must be loaded and approved before use.",
  "ATCO Electric": "ATCO Electric tariff engine not yet verified. ATCO distribution tariff schedules must be loaded and approved before use.",
  "City of Red Deer Electric Light & Power": "Rate classes 61, 63, 64, 78, 81, 82 and 83 (Distribution Tariff, Schedule 'A', effective March 1, 2026) are loaded as a reference for review — see the rate class reference below. Bills are not calculated for Red Deer yet.",
  "Other / Rural Electrification Association": "REA / other distribution tariffs are not supported. Usage analysis only.",
  "Other BC utility": "Other BC utilities (Nelson Hydro, New Westminster, Grand Forks, Summerland and others) are not loaded. Usage analysis only.",
};
/* Other Wire Service Providers register a billing engine here (see providers.js). */
C.PROV = {};
C.registerProvider = function (p) { C.PROV[p.wsp] = p; delete C.UNAVAILABLE[p.wsp]; };
const provOf = (siteOrWsp) => C.PROV[typeof siteOrWsp === "string" ? siteOrWsp : siteOrWsp && siteOrWsp.wsp] || null;
C.provOf = provOf;
C.engineAvailable = (wsp) => wsp === ENMAX ? T.components.some((c) => c.p === ENMAX) : !!C.PROV[wsp];
C.ratesFor = (wsp) => wsp === ENMAX ? C.SUPPORTED.slice() : C.PROV[wsp] ? Object.keys(C.PROV[wsp].rates) : [];
C.rateLabel = (wsp, rc) => wsp === ENMAX ? rc : (C.PROV[wsp] && C.PROV[wsp].rates[rc] ? C.PROV[wsp].rates[rc].label : rc);
/** Demand unit used for billing ("kVA", "kW" or null), and whether PF affects charges. */
C.demandUnit = (wsp, rc) => wsp === ENMAX ? (["D300", "D310", "D410"].includes(rc) ? "kVA" : null) : C.PROV[wsp] ? C.PROV[wsp].unit(rc) : null;
C.pfMatters = (wsp, rc) => wsp === ENMAX ? ["D300", "D310", "D410"].includes(rc) : C.PROV[wsp] ? C.PROV[wsp].pfMatters(rc) : false;
C.shortName = (wsp) => wsp === ENMAX ? "ENMAX" : C.PROV[wsp] ? C.PROV[wsp].short : wsp === "City of Red Deer Electric Light & Power" ? "Red Deer" : wsp;
function comps(rc, day, conds) {
  return T.components.filter((c) => c.p === ENMAX && (c.rc === rc || c.rc === "*") && c.s <= day &&
    (c.e === null || day < c.e) && (!c.cond || (conds && conds.has(c.cond))));
}
function changeDates(rc, s, e) {
  const pts = new Set();
  for (const c of T.components) {
    if (c.p !== ENMAX || (c.rc !== rc && c.rc !== "*")) continue;
    for (const d of [c.s, c.e]) if (d !== null && d > s && d < e) pts.add(d);
  }
  return [...pts].sort((a, b) => a - b);
}
function rule(rc, key) {
  const c = T.rules.filter((r) => r.key === key && (r.rc === rc || r.rc === "*"));
  c.sort((a, b) => (a.rc === "*") - (b.rc === "*") || b.s - a.s);
  return c[0] || null;
}
C.rule = rule;
const srcTitle = (k) => (T.sources.find((s) => s.source_key === k) || {}).title || k;
C.srcTitle = srcTitle;

/* ----------------------------------------------------------------- HUF import */
const ALIASES = {
  site_id: [/^site\s*id$/, /^site$/, /^site\s*(no|number|#)$/, /^siteid$/, /^site\s*identifier$/, /^service\s*point/],
  meter_id: [/^meter(\s*(id|no|number|#|serial))?$/, /^meter\s*serial/],
  timestamp: [/^(interval\s*)?(start\s*)?(date\s*\/?\s*time|timestamp|datetime)$/, /^interval\s*start$/,
    /^interval\s*end(ing)?$/, /^(read|reading)\s*(date\s*)?time$/, /^date\s*and\s*time$/],
  date: [/^(read\s*|usage\s*|interval\s*)?date$/, /^day$/],
  time: [/^(interval\s*)?time$/, /^hour(\s*ending)?$/, /^he$/, /^interval$/, /^time\s*ending$/],
  start_date: [/^(read\s*|period\s*|bill(ing)?\s*|service\s*)?(start|from)(\s*date)?$/, /^start\s*read\s*date$/,
    /^from\s*date$/, /^previous\s*read(\s*date)?$/],
  end_date: [/^(read\s*|period\s*|bill(ing)?\s*|service\s*)?(end|to)(\s*date)?$/, /^end\s*read\s*date$/, /^to\s*date$/,
    /^current\s*read(\s*date)?$/, /^read\s*date$/],
  days: [/^(billing\s*)?days$/, /^#\s*days$/, /^number\s*of\s*days$/],
  kwh: [/^(total\s*)?kwh$/, /^(energy|usage|consumption|volume)(\s*\(?kwh\)?)?$/, /^kwh\s*(usage|consumption|delivered|total)$/,
    /^(delivered|import)\s*kwh$/, /^kwh\s*del/, /^(interval\s*)?(energy\s*)?kwh$/, /^value$/],
  wh: [/^wh$/, /^(energy|usage)\s*\(?wh\)?$/],
  mwh: [/^mwh$/],
  kvarh: [/^kvarh$/, /^(reactive\s*energy|kvar\s*h)(\s*\(?kvarh\)?)?$/, /^kvarh\s*del/],
  kw: [/^(peak\s*|max(imum)?\s*|billed\s*|metered\s*)?(demand\s*)?\(?kw\)?(\s*demand)?$/, /^demand\s*kw$/, /^kw\s*(demand|peak)$/],
  kva: [/^(peak\s*|max(imum)?\s*|billed\s*|metered\s*)?(demand\s*)?\(?kva\)?(\s*demand)?$/, /^demand\s*kva$/, /^kva\s*(demand|peak)$/],
  pf: [/^(power\s*factor|pf)(\s*%?)?$/, /^pf\s*\(%\)$/],
  kwh_on: [/^on[\s-]*peak(\s*kwh)?$/, /^kwh\s*on[\s-]*peak$/],
  kwh_off: [/^off[\s-]*peak(\s*kwh)?$/, /^kwh\s*off[\s-]*peak$/],
  read_type: [/^(read\s*)?(type|status|quality|estimate(d)?(\s*flag)?)$/],
};
C.FIELDS = Object.keys(ALIASES).filter((k) => !["wh", "mwh", "days", "read_type"].includes(k));
const norm = (s) => String(s ?? "").trim().toLowerCase().replace(/[_.]+/g, " ").replace(/\s+/g, " ");
function matchField(col) {
  const n = norm(col);
  for (const [f, pats] of Object.entries(ALIASES)) for (const p of pats) if (p.test(n)) return f;
  return null;
}
const TIME_COL = /^(?:he\s*)?(\d{1,2})(?::?(\d{2}))?(?:\s*(?:h|hrs?))?$/i;
function timeColMinutes(col) {
  const m = TIME_COL.exec(norm(col));
  if (!m) return null;
  const h = +m[1], mi = +(m[2] || 0);
  if (h > 24 || mi >= 60 || (h === 24 && mi)) return null;
  return h * 60 + mi;
}
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
/** Parse a date/time string to naive local ms (Date.UTC of the wall-clock components). */
function parseDT(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") { // Excel serial
    if (v > 20000 && v < 80000) return Math.round((v - 25569) * DAY / 60000) * 60000;
    return null;
  }
  let s = String(v).trim();
  if (!s) return null;
  let m, y, mo, d, h = 0, mi = 0, se = 0;
  const tm = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?/i.exec(s);
  if (tm) {
    h = +tm[1]; mi = +tm[2]; se = +(tm[3] || 0);
    if (tm[4]) { const pm = tm[4].toLowerCase() === "pm"; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
    s = s.slice(0, tm.index).replace(/[T,\s]+$/, "").trim();
  }
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) { y = +m[1]; mo = +m[2] - 1; d = +m[3]; }
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s))) {
    let a = +m[1], b = +m[2]; y = +m[3];
    if (a > 12) { d = a; mo = b - 1; } else { mo = a - 1; d = b; }
  } else if ((m = /^(\d{1,2})[-\s]([a-z]{3,})\.?[-\s,]*(\d{4})$/i.exec(s)) && MON[m[2].slice(0, 3).toLowerCase()] !== undefined) {
    d = +m[1]; mo = MON[m[2].slice(0, 3).toLowerCase()]; y = +m[3];
  } else if ((m = /^([a-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s)) && MON[m[1].slice(0, 3).toLowerCase()] !== undefined) {
    mo = MON[m[1].slice(0, 3).toLowerCase()]; d = +m[2]; y = +m[3];
  } else if (/^\d{5}(\.\d+)?$/.test(s)) return parseDT(Number(s));
  else return null;
  if (!(y > 1900 && mo >= 0 && mo < 12 && d >= 1 && d <= 31)) return null;
  return Date.UTC(y, mo, d) + h * HOUR + mi * 60000 + se * 1000;
}
C.parseDT = parseDT;
function num(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  const s = String(v).replace(/[,$\s]/g, "");
  if (s === "" || s === "-" || /^nan$/i.test(s)) return null;
  const n = Number(s);
  return isFinite(n) ? n : null;
}
const issue = (severity, code, message, count = null, examples = []) =>
  ({ severity, code, message, count, examples: examples.slice(0, 5).map(String) });

/** Parse CSV text into rows (handles quotes; sniffs delimiter). */
C.parseCSV = function (text) {
  text = text.replace(/^﻿/, "");
  const sample = text.slice(0, 20000);
  const delims = [",", ";", "\t", "|"];
  const firstLines = sample.split(/\r?\n/).slice(0, 15);
  let sep = ",", best = -1;
  for (const d of delims) {
    const counts = firstLines.map((l) => l.split(d).length - 1).filter((c) => c > 0);
    const score = counts.length ? Math.max(...counts) * counts.length : 0;
    if (score > best) { best = score; sep = d; }
  }
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(f); rows.push(row); row = []; f = "";
    } else f += ch;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
};

function findHeader(rows) {
  let best = 0, bestScore = -1;
  for (let i = 0; i < Math.min(40, rows.length); i++) {
    const vals = rows[i].filter((v) => v !== null && v !== undefined && String(v).trim() !== "");
    let score = vals.filter((v) => matchField(v)).length;
    score += Math.floor(vals.filter((v) => TIME_COL.test(norm(v)) && !/^\d+$/.test(String(v).trim())).length / 12);
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return [best, bestScore];
}

/** rowsList: array of tables (2D arrays). opts: {conv, label, mapping} */
C.importRows = function (tables, opts = {}) {
  for (const t of tables) if (t && isRule010(t)) return parseRule010(t, opts);
  let bestT = null;
  for (const t of tables) {
    if (!t || !t.length) continue;
    const [hr, sc] = findHeader(t);
    if (!bestT || sc > bestT[2]) bestT = [t, hr, sc];
  }
  if (!bestT) throw new Error("The file contains no data.");
  const [raw, hr] = bestT;
  const meta = {};
  for (let i = 0; i < hr; i++) {
    const vals = raw[i].map((v) => String(v ?? "").trim()).filter(Boolean);
    if (!vals.length) continue;
    if (vals.length >= 2 && vals.length <= 4) meta[vals[0].replace(/:$/, "")] = vals.slice(1).join(" ");
    else if (vals.length === 1 && vals[0].includes(":")) { const k = vals[0].split(":"); meta[k[0].trim()] = k.slice(1).join(":").trim(); }
    else meta["line_" + (i + 1)] = vals.join(" | ");
  }
  const header = raw[hr].map((c, j) => (c === null || c === undefined || String(c).trim() === "") ? `col_${j}` : String(c).trim());
  const body = raw.slice(hr + 1).filter((r) => r.some((v) => v !== null && v !== undefined && String(v).trim() !== ""));
  const col = {}; header.forEach((h, j) => { if (!(h in col)) col[h] = j; });
  const mapping = {};
  for (const h of header) { const f = matchField(h); if (f && !(f in mapping)) mapping[f] = h; }
  if (opts.mapping) for (const [k, v] of Object.entries(opts.mapping)) { if (v) mapping[k] = v; else delete mapping[k]; }
  const get = (r, f) => (f in mapping && col[mapping[f]] !== undefined) ? r[col[mapping[f]]] : null;
  const used = new Set(Object.values(mapping));
  const timeCols = header.map((h, j) => [h, j, used.has(h) ? null : timeColMinutes(h)]).filter((x) => x[2] !== null);
  const issues = [];
  let eFactor = 1, eField = "kwh";
  if (!("kwh" in mapping)) {
    if ("wh" in mapping) { eFactor = 0.001; eField = "wh"; issues.push(issue("info", "units_wh", "Energy column is in Wh; converted to kWh (÷1000).")); }
    else if ("mwh" in mapping) { eFactor = 1000; eField = "mwh"; issues.push(issue("info", "units_mwh", "Energy column is in MWh; converted to kWh (×1000).")); }
  }
  const energy = (r) => { const v = num(get(r, eField)); return v === null ? null : v * eFactor; };
  const metaSite = meta["Site ID"] || meta["Site"] || "";
  const siteOf = (r) => "site_id" in mapping ? String(get(r, "site_id") ?? "").trim() : metaSite;
  const meterOf = (r) => "meter_id" in mapping ? String(get(r, "meter_id") ?? "").trim() : "";
  let res;
  if (timeCols.length >= 23 && ("date" in mapping || "timestamp" in mapping)) {
    const dcol = mapping.date ? "date" : "timestamp";
    const mins = timeCols.map((t) => t[2]).sort((a, b) => a - b);
    const step = mins.length > 1 ? mins[1] - mins[0] : 60;
    let label = opts.label || "auto";
    if (label === "auto") label = (Math.max(...mins) === 1440 || mins[0] === step) ? "end" : "start";
    const recs = []; let blanks = 0;
    for (const r of body) {
      const dt = parseDT(get(r, dcol)); if (dt === null) continue;
      const day0 = Math.floor(dt / DAY) * DAY;
      for (const [, j, m] of timeCols) {
        const v = num(r[j]);
        if (v === null) { blanks++; continue; }
        recs.push({ s: siteOf(r), m: meterOf(r), naive: day0 + m * 60000, kwh: v * eFactor, kvarh: null, kw: null, kva: null });
      }
    }
    if (blanks) issues.push(issue("info", "wide_blank_cells", "Blank interval cells (expected on DST spring-forward days or at file edges) were ignored.", blanks));
    res = finishInterval(recs, opts.conv || "auto", label, issues, `wide (${timeCols.length} columns)`);
  } else if ("start_date" in mapping && "end_date" in mapping) {
    res = billingPeriods(body, get, energy, siteOf, meterOf, issues);
  } else if ("timestamp" in mapping || ("date" in mapping && "time" in mapping)) {
    if (!("kwh" in mapping) && eField === "kwh" && !("kw" in mapping)) throw new Error("Interval HUF has no kWh (or kW) column.");
    const recs = []; let bad = 0, hint = "", hourEnding = false;
    const tvals = "time" in mapping ? body.map((r) => num(get(r, "time"))) : [];
    if (tvals.length && tvals.filter((x) => x !== null).length > 0.9 * tvals.length) {
      const mx = Math.max(...tvals.filter((x) => x !== null)), mn = Math.min(...tvals.filter((x) => x !== null));
      hourEnding = mx === 24 && mn >= 1;
    }
    hint = norm("timestamp" in mapping ? mapping.timestamp : mapping.time) + (hourEnding ? " ending" : "");
    body.forEach((r, i) => {
      let naive;
      if ("timestamp" in mapping) naive = parseDT(get(r, "timestamp"));
      else {
        const d = parseDT(get(r, "date"));
        const tv = get(r, "time");
        let mins = null;
        if (tvals.length && tvals[i] !== null && tvals[i] <= 24 && !String(tv).includes(":")) mins = tvals[i] * 60;
        else { const mm = /(\d{1,2}):?(\d{2})?/.exec(String(tv ?? "")); if (mm) mins = +mm[1] * 60 + +(mm[2] || 0); }
        naive = d === null || mins === null ? null : Math.floor(d / DAY) * DAY + mins * 60000;
      }
      if (naive === null) { bad++; return; }
      recs.push({ s: siteOf(r), m: meterOf(r), naive, kwh: energy(r), kvarh: num(get(r, "kvarh")), kw: num(get(r, "kw")),
        kva: num(get(r, "kva")), est: "read_type" in mapping ? String(get(r, "read_type") ?? "") : "" });
    });
    if (bad) issues.push(issue("warning", "unparsed_timestamps", "Rows with unreadable timestamps were skipped.", bad));
    let label = opts.label || "auto";
    if (label === "auto" && (hint.includes("end") || hint === "he")) label = "end";
    res = finishInterval(recs, opts.conv || "auto", label, issues, "long interval");
  } else if (("end_date" in mapping || "date" in mapping) && ("kwh" in mapping || eField !== "kwh")) {
    res = singleDateReads(body, get, energy, siteOf, meterOf, issues, mapping);
  } else {
    throw new Error("Could not recognise the HUF layout. Detected columns: " + header.join(", ") + ". Use the column mapping to assign them.");
  }
  res.mapping = mapping; res.meta = meta; res.header = header;
  res.preview = body.slice(0, 8).map((r) => r.slice(0, 12));
  summarize(res);
  return res;
};

function billingPeriods(body, get, energy, siteOf, meterOf, issues) {
  let rows = [], bad = 0;
  for (const r of body) {
    const s = parseDT(get(r, "start_date")), e = parseDT(get(r, "end_date"));
    if (s === null || e === null) { bad++; continue; }
    rows.push({ s: siteOf(r), m: meterOf(r), start: Math.floor(s / DAY), endRaw: Math.floor(e / DAY), kwh: energy(r),
      kw: num(get(r, "kw")), kva: num(get(r, "kva")), pf: num(get(r, "pf")), on: num(get(r, "kwh_on")), off: num(get(r, "kwh_off")) });
  }
  if (bad) issues.push(issue("warning", "unparsed_dates", "Rows with unreadable dates were skipped.", bad));
  rows.sort((a, b) => (a.s + a.m).localeCompare(b.s + b.m) || a.start - b.start);
  let shared = 0, incl = 0;
  for (let i = 0; i + 1 < rows.length; i++) {
    if (rows[i].s !== rows[i + 1].s || rows[i].m !== rows[i + 1].m) continue;
    if (rows[i + 1].start === rows[i].endRaw) shared++;
    if (rows[i + 1].start === rows[i].endRaw + 1) incl++;
  }
  const inclusive = incl >= shared;
  if (!shared && !incl) issues.push(issue("warning", "end_convention", "Could not determine whether period end dates are inclusive; assumed inclusive."));
  if (rows.some((r) => r.pf !== null && r.pf > 1.5)) {
    rows.forEach((r) => { if (r.pf !== null) r.pf /= 100; });
    issues.push(issue("info", "pf_percent", "Power factor column was in %; converted to a fraction."));
  }
  rows.forEach((r) => { r.end = inclusive ? r.endRaw + 1 : r.endRaw; r.days = r.end - r.start; delete r.endRaw; });
  return { dataType: "billing_period", layout: "billing periods", rows, issues,
    endConvention: inclusive ? "end date inclusive" : "end date exclusive (read date)" };
}

function singleDateReads(body, get, energy, siteOf, meterOf, issues, mapping) {
  const dkey = "end_date" in mapping ? "end_date" : "date";
  let reads = [];
  for (const r of body) {
    const d = parseDT(get(r, dkey)); if (d === null) continue;
    reads.push({ s: siteOf(r), m: meterOf(r), read: Math.floor(d / DAY), kwh: energy(r), kw: num(get(r, "kw")), kva: num(get(r, "kva")),
      pf: num(get(r, "pf")), on: num(get(r, "kwh_on")), off: num(get(r, "kwh_off")), days: num(get(r, "days")) });
  }
  reads.sort((a, b) => a.read - b.read);
  let rows;
  if (reads.length && reads.every((r) => r.days)) rows = reads.map((r) => ({ ...r, start: r.read - r.days, end: r.read }));
  else {
    issues.push(issue("warning", "first_period_dropped", "Only read dates supplied; each period runs from the previous read date. The first row has no start date and was dropped."));
    rows = reads.slice(1).map((r, i) => ({ ...r, start: reads[i].read, end: r.read }));
  }
  rows.forEach((r) => { r.days = r.end - r.start; delete r.read; });
  return { dataType: "billing_period", layout: "cumulative monthly reads", rows, issues, endConvention: "read date (exclusive)" };
}

function finishInterval(recs, conv, label, issues, layout) {
  recs = recs.filter((r) => r.kwh !== null || r.kw !== null);
  const key = (r) => r.s + "|" + r.m;
  const byMeter = new Map();
  for (const r of recs) { if (!byMeter.has(key(r))) byMeter.set(key(r), []); byMeter.get(key(r)).push(r); }
  const stepCount = new Map();
  for (const arr of byMeter.values()) {
    const ts = arr.map((r) => r.naive).sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i++) { const d = (ts[i] - ts[i - 1]) / 60000; if (d > 0) stepCount.set(d, (stepCount.get(d) || 0) + 1); }
  }
  let interval = 60, bestC = -1;
  for (const [d, c] of stepCount) if (c > bestC) { bestC = c; interval = d; }
  if (![5, 15, 30, 60].includes(interval)) issues.push(issue("warning", "odd_interval", `Unusual interval length ${interval} minutes.`));
  if (label === "auto") {
    let minTod = Infinity, z = 0, oneI = 0;
    for (const r of recs) { const t = (r.naive % DAY) / 60000; minTod = Math.min(minTod, t); if (t === 0) z++; if (t === interval) oneI++; }
    label = (minTod === interval && z < oneI) ? "end" : "start";
  }
  for (const r of recs) { r.st = label === "end" ? r.naive - interval * 60000 : r.naive; }
  // occurrence rank per meter+naive start (DST fall-back duplicates)
  const seen = new Map();
  for (const r of recs) { const k = key(r) + "|" + r.st; r.occ = seen.get(k) || 0; seen.set(k, r.occ + 1); }
  if (conv === "auto") {
    let fallDup = false, springGap = false, springPresent = false;
    const years = new Set(recs.map((r) => new Date(r.st).getUTCFullYear()));
    for (const y of years) {
      const [s, e] = dstBounds(y);
      const fallDay = Math.floor(e / DAY) * DAY, springDay = Math.floor(s / DAY) * DAY;
      const onSpring = recs.filter((r) => r.st >= springDay && r.st < springDay + DAY);
      if (recs.some((r) => r.occ > 0 && r.st >= fallDay + HOUR && r.st < fallDay + 2 * HOUR)) fallDup = true;
      if (onSpring.length) {
        if (onSpring.some((r) => r.st >= springDay + 2 * HOUR && r.st < springDay + 3 * HOUR)) springPresent = true;
        else springGap = true;
      }
    }
    conv = (fallDup || springGap) ? "local_prevailing" : (springPresent ? "mst_fixed" : "local_prevailing");
    issues.push(issue("info", "tz_detected", `Timestamp convention detected as '${conv}'.`));
  }
  let nonexist = 0; const ex = [];
  const out = [];
  for (const r of recs) {
    let utc;
    if (conv === "local_prevailing") utc = localToUTC(r.st, r.occ);
    else if (conv === "mst_fixed") utc = r.st + 7 * HOUR;
    else utc = r.st;
    if (utc === null) { nonexist++; if (ex.length < 5) ex.push(new Date(r.st).toISOString().slice(0, 16)); continue; }
    let kwh = r.kwh;
    if (kwh === null && r.kw !== null) kwh = r.kw * interval / 60;
    out.push({ s: r.s, m: r.m, u: utc, l: utcToLocal(utc), kwh, kvarh: r.kvarh, kw: r.kw, kva: r.kva, est: r.est || "" });
  }
  if (nonexist) issues.push(issue("warning", "dst_nonexistent", "Timestamps that do not exist in local time (DST spring-forward hour) were dropped.", nonexist, ex));
  out.sort((a, b) => a.u - b.u);
  return { dataType: "interval", layout, rows: out, issues, interval, conv, label };
}

function summarize(res) {
  const rows = res.rows;
  res.siteIds = [...new Set(rows.map((r) => r.s).filter(Boolean))].sort();
  res.meterIds = [...new Set(rows.map((r) => r.m).filter(Boolean))].sort();
  res.totalKwh = rows.reduce((a, r) => a + (r.kwh || 0), 0);
  if (res.dataType === "interval" && rows.length) {
    const fmt = (l) => new Date(l).toISOString().slice(0, 16).replace("T", " ");
    res.start = fmt(rows[0].l); res.end = fmt(rows[rows.length - 1].l);
  } else if (rows.length) {
    res.start = iso(Math.min(...rows.map((r) => r.start))); res.end = iso(Math.max(...rows.map((r) => r.end)) - 1);
  }
}

/* ------------------------------------------- AUC Rule 010 Historic Usage File
 * Standard Alberta WSP response file: HH header, HU usage periods, HI intervals, HD demand, HT trailer.
 * Field positions per AUC Rule 010 Tables 4–8. HI: kWh, kW, kVA, interval END datetime (local), minutes,
 * hour ending (a trailing "*" marks the repeated hour on the DST fall-back day). HU/HD dates are inclusive. */
const R010 = new Set(["HH", "HU", "HI", "HD", "HT"]);
const DEMAND_CODES = { "4080": "Metered" }; // AUC Rule 004 cites "4080 - Metered"; other codes' definitions not verified
C.DEMAND_CODES = DEMAND_CODES;
function isRule010(t) {
  const rs = t.slice(0, 60).filter((r) => r && r.length > 2 && String(r[0] ?? "").trim() !== "");
  if (!rs.length || String(rs[0][2]).trim().toUpperCase() !== "HH") return false;
  return rs.filter((r) => R010.has(String(r[2]).trim().toUpperCase())).length >= 0.9 * rs.length;
}
function d8(s) { const m = /^(\d{4})(\d{2})(\d{2})/.exec(String(s ?? "").trim()); return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY) : null; }
function dt14(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/.exec(String(s ?? "").trim());
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null;
}
function parseRule010(t, opts) {
  const g = (r, i) => String(r[i] ?? "").trim();
  const recs = t.filter((r) => r && r.length > 2 && R010.has(g(r, 2).toUpperCase()));
  const type = (r) => g(r, 2).toUpperCase();
  const issues = [];
  const hh = recs.find((r) => type(r) === "HH");
  const created = dt14(g(hh, 7));
  const H = { recordId: g(hh, 0), sender: g(hh, 3), recipient: g(hh, 4), rfu: g(hh, 5), consent: g(hh, 6),
    created: created === null ? g(hh, 7) : new Date(created).toISOString().slice(0, 16).replace("T", " "), status: g(hh, 8).toUpperCase(),
    reason: g(hh, 9), site: g(hh, 10), commodity: g(hh, 11).toUpperCase(), rate: g(hh, 12), profile: g(hh, 13),
    start: d8(g(hh, 16)) === null ? "" : iso(d8(g(hh, 16))), end: d8(g(hh, 17)) === null ? "" : iso(d8(g(hh, 17))) };
  if (H.status === "N") throw new Error(`The WSP returned no usage for this site (HUF response status N, reason code ${H.reason || "not given"}).`);
  if (H.commodity && H.commodity !== "EL") throw new Error(`This HUF is for commodity "${H.commodity}", not electricity (EL).`);
  if (recs.filter((r) => type(r) === "HH").length > 1) issues.push(issue("warning", "multi_header", "The file contains more than one HH header; only the first site is read."));
  // 03 HUF format: a file saved in Excel shows decimals in record IDs or dates in scientific notation ("2.02606E+13")
  const sci = /^\d+(\.\d+)?E\+\d+$/i, xl = recs.filter((r) => /^\d+\.\d+$/.test(g(r, 0)) || r.some((c) => sci.test(String(c ?? "").trim()))).length;
  if (xl) issues.push(issue("warning", "excel_saved", `${xl} record(s) look as if the file was saved in Excel (decimals in record IDs or numbers like "2.02606E+13"). Dates in scientific notation cannot be read. Ask the customer or WSP for the original file before relying on it.`, xl));
  const ht = recs.find((r) => type(r) === "HT");
  if (!ht) issues.push(issue("warning", "no_trailer", "No HT trailer record — the file may be truncated."));
  else if (num(g(ht, 3)) !== recs.length) issues.push(issue("warning", "record_count", `Trailer record count is ${g(ht, 3)} but the file contains ${recs.length} records — the file may be incomplete.`));
  else issues.push(issue("info", "record_count_ok", `Trailer record count (${recs.length}) matches the file.`));
  const usage = recs.filter((r) => type(r) === "HU").map((r) => ({ start: d8(g(r, 3)), end: d8(g(r, 4)) === null ? null : d8(g(r, 4)) + 1,
    status: g(r, 5), meterType: g(r, 6).toUpperCase(), meter: g(r, 7), dials: num(g(r, 8)), fromRead: num(g(r, 9)), fromCode: g(r, 10).toUpperCase(),
    toRead: num(g(r, 11)), toCode: g(r, 12).toUpperCase(), mult: num(g(r, 13)), kwh: num(g(r, 14)), uom: g(r, 15).toUpperCase() })).filter((u) => u.start !== null && u.end !== null)
    .sort((x, y) => x.start - y.start);
  if (usage.some((u) => u.uom && u.uom !== "KWH")) issues.push(issue("warning", "usage_uom", "Some HU usage records are not in KWH."));
  const demand = recs.filter((r) => type(r) === "HD").map((r) => ({ start: d8(g(r, 3)), end: d8(g(r, 4)) === null ? null : d8(g(r, 4)) + 1,
    code: g(r, 5), name: DEMAND_CODES[g(r, 5)] || `Code ${g(r, 5)} (definition not verified)`, value: num(g(r, 6)), uom: g(r, 7).toUpperCase(),
    ratchetAt: g(r, 8), ratchetMonths: num(g(r, 9)), pf: num(g(r, 10)) })).filter((d) => d.start !== null && d.end !== null);
  const hi = recs.filter((r) => type(r) === "HI");
  const huf = { header: H, usage: usage.map((u) => ({ ...u, start: iso(u.start), endInclusive: iso(u.end - 1) })),
    demand: demand.map((d) => ({ ...d, start: iso(d.start), endInclusive: iso(d.end - 1) })), checks: [] };
  let res;
  const meta = { "Format": "AUC Rule 010 Historic Usage File", "Distributor (sender) ID": H.sender, "Site ID": H.site, "HUF response status": H.status ? `${H.status}${H.status === "Y" ? " (data provided)" : ""}${H.reason ? `, reason ${H.reason}` : ""}` : "",
    "Tariff rate code in file (most recent)": H.rate, "Profile class": H.profile, "File created": H.created, "Usage period": `${H.start} → ${H.end}` };
  if (!hi.length) {
    if (!usage.length) throw new Error("The HUF contains no usage records.");
    const cum = usage.filter((u) => u.meterType === "C");
    if (cum.length) {
      // Cumulative (dial-read) meter: check each usage amount against its meter reads (Rule 010 Table 5: within 0.5 kWh of
      // (To − From) × Billing Multiplier, with 10^dials rollover) and check the reads chain from one period to the next.
      let readBad = 0, gapBad = 0; const exRead = [], exGap = [];
      cum.forEach((u, i) => {
        if (u.fromRead !== null && u.toRead !== null && u.mult) {
          const diff = u.toRead >= u.fromRead ? u.toRead - u.fromRead : Math.pow(10, u.dials || 0) + u.toRead - u.fromRead;
          u.readKwh = diff * u.mult; u.readOk = u.kwh !== null && Math.abs(u.readKwh - u.kwh) <= 0.5;
          if (!u.readOk) { readBad++; if (exRead.length < 5) exRead.push(`${iso(u.start)}: reads give ${u.readKwh.toFixed(1)} kWh, file says ${u.kwh}`); }
        } else u.readOk = null;
        const pr = cum[i - 1];
        if (pr && pr.meter === u.meter && (pr.end !== u.start || (pr.toRead !== null && u.fromRead !== null && Math.abs(pr.toRead - u.fromRead) > 1e-6))) {
          gapBad++; if (exGap.length < 5) exGap.push(`${iso(pr.end - 1)} → ${iso(u.start)}`);
        }
      });
      const meters = [...new Set(cum.map((u) => u.meter).filter(Boolean))];
      const mults = [...new Set(cum.map((u) => u.mult).filter((x) => x !== null))];
      meta["Meter type"] = "C — cumulative (dial-read) meter: usage by meter read, no interval data";
      meta["Meter number(s)"] = meters.join(", ") || "not given";
      meta["Billing multiplier"] = mults.join(", ") || "not given";
      issues.push(issue("info", "cumulative_meter", "Cumulative (non-interval) meter: the file has meter reads and demand per read period, but no 15-minute data. Load-shape analyses (time of use, peak shaving, battery, solar self-consumption) cannot be calculated from it."));
      issues.push(readBad ? issue("warning", "read_mismatch", `In ${readBad} of ${cum.length} usage records the kWh does not equal (To read − From read) × multiplier within 0.5 kWh (AUC Rule 010).`, readBad, exRead)
        : issue("info", "reads_ok", `Every usage amount equals (To read − From read) × multiplier within 0.5 kWh (${cum.length} records, AUC Rule 010 check).`));
      if (gapBad) issues.push(issue("warning", "read_gap", "Meter reads do not chain from one usage record to the next (a gap, overlap or read change) — check for a meter exchange or missing period.", gapBad, exGap));
      if (meters.length > 1) issues.push(issue("warning", "meter_change", `The usage records name ${meters.length} meter numbers (${meters.join(", ")}) — likely a meter exchange.`, meters.length));
      const codes = {}; cum.forEach((u) => { [u.fromCode, u.toCode].forEach((c) => { if (c) codes[c] = (codes[c] || 0) + 1; }); });
      huf.readCodes = codes;
      huf.usage = usage.map((u) => ({ ...u, start: iso(u.start), endInclusive: iso(u.end - 1) })); // now carries the read checks
      issues.push(issue("info", "read_codes", `Meter read codes in the file: ${Object.entries(codes).map(([k, v]) => `${k} × ${v}`).join(", ")}. The code definitions are in AUC Rule 004 (reading type code) and are not decoded here; reads at calendar month-ends are usually the WSP's estimated split reads — confirm with the WSP if a period's usage looks off.`));
    }
    // Usage records are often split at calendar month-ends while demand is measured per meter-read period. When every usage
    // record falls inside exactly one metered-demand period (code 4080), combine them so each billing period carries kWh and demand.
    const m80 = demand.filter((d) => d.code === "4080");
    const dps = [...new Map(m80.map((d) => [d.start + "|" + d.end, { start: d.start, end: d.end }])).values()].sort((x, y) => x.start - y.start);
    const overlap = dps.some((d, i) => i && d.start < dps[i - 1].end);
    const home = usage.map((u) => dps.filter((d) => d.start <= u.start && u.end <= d.end));
    const nests = dps.length && !overlap && home.every((h) => h.length <= 1) && home.some((h) => h.length === 1) && usage.some((u, i) => home[i].length === 1 && (u.start !== home[i][0].start || u.end !== home[i][0].end));
    const dval = (st, en, uom) => { const d = m80.find((x) => x.start === st && x.end === en && x.uom === uom); return d ? d.value : null; };
    const dpf = (st, en) => (demand.find((d) => d.start === st && d.end === en && d.pf !== null) || {}).pf ?? null;
    let rows;
    if (nests) {
      const grp = new Map();
      usage.forEach((u, i) => { const d = home[i][0]; const k = d ? d.start + "|" + d.end : "u" + u.start; if (!grp.has(k)) grp.set(k, { d, us: [] }); grp.get(k).us.push(u); });
      rows = [...grp.values()].map(({ d, us }) => {
        const st = d ? d.start : us[0].start, en = d ? d.end : us[us.length - 1].end;
        const covered = us.reduce((a, u) => a + (u.end - u.start), 0);
        return { s: H.site, m: us[0].meter || "", start: st, end: en, days: en - st, kwh: us.some((u) => u.kwh === null) ? null : us.reduce((a, u) => a + u.kwh, 0),
          kw: d ? dval(st, en, "KW") : null, kva: d ? dval(st, en, "KVA") : null, pf: d ? dpf(st, en) : null, on: null, off: null,
          parts: us.length, gapDays: (en - st) - covered, endCodes: [us[0].fromCode, us[us.length - 1].toCode].filter(Boolean).join("→") };
      }).sort((x, y) => x.start - y.start);
      const gaps = rows.filter((r) => r.gapDays);
      issues.push(issue("info", "periods_grouped", `The ${usage.length} usage records were combined into ${rows.length} billing periods that match the WSP's metered-demand periods (code 4080), so each period has kWh and demand. Confirm the period dates against an invoice.`, rows.length));
      if (gaps.length) issues.push(issue("warning", "period_gap", "Some demand periods are not fully covered by usage records.", gaps.length, gaps.slice(0, 5).map((r) => iso(r.start))));
      huf.grouped = rows.map((r) => ({ start: iso(r.start), endInclusive: iso(r.end - 1), days: r.days, kwh: r.kwh, kw: r.kw, kva: r.kva, parts: r.parts, endCodes: r.endCodes }));
    } else {
      rows = usage.map((u) => {
        const d = dps.find((x) => x.start === u.start && x.end === u.end);
        return { s: H.site, m: u.meter || "", start: u.start, end: u.end, days: u.end - u.start, kwh: u.kwh, kw: d ? dval(d.start, d.end, "KW") : null, kva: d ? dval(d.start, d.end, "KVA") : null,
          pf: d ? dpf(d.start, d.end) : null, on: null, off: null };
      });
      if (dps.length && rows.some((r) => r.kw === null && r.kva === null))
        issues.push(issue("warning", "demand_unmatched", "Some usage periods have no metered-demand record (code 4080) with the same dates, and the demand periods could not be matched to them — those periods have no demand. Enter billed demand from invoices.", rows.filter((r) => r.kw === null && r.kva === null).length));
    }
    res = { dataType: "billing_period", layout: cum.length ? "AUC Rule 010 HUF — cumulative meter (reads and demand per period)" : "AUC Rule 010 HUF (usage and demand records)",
      rows, issues, endConvention: "end date inclusive (Rule 010)", meterType: cum.length ? "cumulative" : "unknown" };
  } else {
    const ivCount = new Map(); hi.forEach((r) => { const k = num(g(r, 7)); ivCount.set(k, (ivCount.get(k) || 0) + 1); });
    const interval = [...ivCount].sort((a, b) => b[1] - a[1])[0][0] || 15;
    if (ivCount.size > 1) issues.push(issue("warning", "mixed_interval", "Interval records have different interval lengths; the most common one is used.", ivCount.size));
    const stars = hi.filter((r) => g(r, 8).endsWith("*")).length;
    let conv = opts.conv && opts.conv !== "auto" ? opts.conv : "local_prevailing";
    if (!opts.conv || opts.conv === "auto")
      issues.push(issue("info", "tz_detected", stars ? `Timestamps are Alberta local prevailing time (${stars} intervals marked "*" for the repeated DST fall-back hour).` :
        "Timestamps read as Alberta local prevailing time (the Rule 010 convention for DIM data); no DST-marked intervals found to confirm it."));
    const order = hi.map((r, i) => [num(g(r, 0)), i, r]).sort((a, b) => (a[0] ?? a[1]) - (b[0] ?? b[1]) || a[1] - b[1]);
    const out = []; let prev = -Infinity, bad = 0, nonexist = 0, kvaLow = 0; const exNon = [];
    for (const [, , r] of order) {
      const naive = dt14(g(r, 6)); if (naive === null) { bad++; continue; }
      let endU;
      if (conv === "local_prevailing") {
        const c0 = localToUTC(naive, 0), c1 = localToUTC(naive, 1);
        if (c0 === null) { nonexist++; if (exNon.length < 5) exNon.push(g(r, 6)); continue; }
        if (g(r, 8).endsWith("*")) endU = c1;
        else endU = c0 > prev ? c0 : (c1 > prev ? c1 : c0);
      } else if (conv === "mst_fixed") endU = naive + 7 * HOUR;
      else endU = naive;
      prev = Math.max(prev, endU);
      const u = endU - interval * 60000;
      const kwh = num(g(r, 3)), kw = num(g(r, 4)), kva = num(g(r, 5));
      if (kw !== null && kva !== null && kva < kw * 0.999 - 0.01) kvaLow++;
      out.push({ s: H.site, m: "", u, l: utcToLocal(u), kwh, kvarh: null, kw, kva, est: "" });
    }
    if (bad) issues.push(issue("warning", "unparsed_timestamps", "Interval records with unreadable timestamps were skipped.", bad));
    if (nonexist) issues.push(issue("warning", "dst_nonexistent", "Interval end times that do not exist in Alberta local time were dropped.", nonexist, exNon));
    if (kvaLow) issues.push(issue("warning", "kva_below_kw", "Some intervals report kVA below kW — check the data with the WSP.", kvaLow));
    out.sort((a, b) => a.u - b.u);
    res = { dataType: "interval", layout: "AUC Rule 010 HUF (15-min interval)".replace("15", String(interval)), rows: out, issues, interval, conv, label: "end" };
    { const mt = [...new Set(usage.map((x) => x.meterType).filter(Boolean))], mn = [...new Set(usage.map((x) => String(x.meter || "").replace(/^0+/, "")).filter(Boolean))];
      meta["Meter type"] = mt.length ? mt.map((c) => c === "I" ? `I — interval meter (${interval}-minute data)` : c === "C" ? "C — cumulative (dial-read) meter" : `${c} (code not decoded)`).join(", ") : `interval data (${interval}-minute); meter type code not given`;
      meta["Meter number(s)"] = mn.join(", ") || "not given in the file";
      if (out.length) { const exp = Math.round((out[out.length - 1].u - out[0].u) / (interval * 60000)) + 1;
        meta["Interval completeness"] = `${out.length.toLocaleString()} of ${exp.toLocaleString()} expected intervals (${(100 * out.length / exp).toFixed(1)}%)`; } }
    // cross-check HU usage totals and HD metered demand against the intervals
    const days = new Map();
    for (const r of out) { const d = Math.floor(r.l / DAY); const x = days.get(d) || { kwh: 0, kw: 0, kva: 0, n: 0 }; x.kwh += r.kwh || 0; x.kw = Math.max(x.kw, r.kw ?? 0); x.kva = Math.max(x.kva, r.kva ?? 0); x.n++; days.set(d, x); }
    const span = (s, e) => { let kwh = 0, kw = 0, kva = 0, n = 0; for (let d = s; d < e; d++) { const x = days.get(d); if (x) { kwh += x.kwh; kw = Math.max(kw, x.kw); kva = Math.max(kva, x.kva); n += x.n; } } return { kwh, kw, kva, n }; };
    let kwhBad = 0, dBad = 0, dOk = 0;
    for (const u of usage) {
      const a = span(u.start, u.end); const diff = u.kwh === null ? null : a.kwh - u.kwh;
      const ok = diff !== null && Math.abs(diff) <= Math.max(1, 0.005 * Math.abs(u.kwh));
      if (!ok) kwhBad++;
      const met = demand.filter((d) => d.start === u.start && d.end === u.end);
      const m80 = met.find((d) => d.code === "4080");
      let dmatch = null;
      if (m80 && m80.value !== null) {
        const iv = m80.uom === "KVA" ? a.kva : a.kw; dmatch = Math.abs(iv - m80.value) <= Math.max(0.01, 0.001 * m80.value);
        if (dmatch) dOk++; else dBad++;
      }
      huf.checks.push({ start: iso(u.start), endInclusive: iso(u.end - 1), hufKwh: u.kwh, intervalKwh: a.kwh, kwhOk: ok, intervals: a.n,
        metered: m80 ? m80.value : null, meteredUom: m80 ? m80.uom : null, intervalPeak: m80 && m80.uom === "KVA" ? a.kva : a.kw, demandOk: dmatch,
        others: met.filter((d) => d.code !== "4080").map((d) => ({ code: d.code, value: d.value, uom: d.uom })) });
    }
    if (usage.length) issues.push(kwhBad ? issue("warning", "huf_kwh_mismatch", `In ${kwhBad} of ${usage.length} usage periods the interval kWh does not match the WSP's HU usage total (±0.5%).`, kwhBad)
      : issue("info", "huf_kwh_ok", `Interval kWh matches the WSP's HU usage total in all ${usage.length} periods (±0.5%).`));
    if (dOk + dBad) issues.push(dBad ? issue("warning", "huf_demand_mismatch", `In ${dBad} of ${dOk + dBad} periods the highest interval value does not equal the WSP's metered demand (code 4080).`, dBad)
      : issue("info", "huf_demand_ok", `The highest ${interval}-minute interval equals the WSP's metered demand (code 4080) in all ${dOk} periods — the interval demand matches the WSP's demand measurement.`));
  }
  res.huf = huf; res.meta = meta; res.mapping = {};
  res.header = ["Record ID", "Parent ID", "Record type", "Field 4", "Field 5", "Field 6", "Field 7", "Field 8", "Field 9", "Field 10", "Field 11", "Field 12"];
  const pick = []; for (const k of ["HH", "HU", "HI", "HD", "HT"]) pick.push(...recs.filter((r) => type(r) === k).slice(0, k === "HI" ? 3 : k === "HH" || k === "HT" ? 1 : 2));
  res.preview = pick.map((r) => r.slice(0, 12));
  summarize(res);
  return res;
}

/* ----------------------------------------------------------------- validation */
C.validate = function (res) {
  const out = [...res.issues];
  const groups = new Map();
  for (const r of res.rows) { const k = r.s + "|" + r.m; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  if (groups.size > 1) out.push(issue("info", "multiple_meters", `File contains ${groups.size} site/meter combinations; each must be assigned to its own site.`, groups.size, [...groups.keys()]));
  for (const [k, g] of groups) {
    const tag = groups.size > 1 ? `[${k}] ` : "";
    if (res.dataType === "interval") {
      const iv = res.interval * 60000;
      const seen = new Map(); let dup = 0, conflicting = 0;
      for (const r of g) { if (seen.has(r.u)) { dup++; if (seen.get(r.u) !== r.kwh) conflicting++; } else seen.set(r.u, r.kwh); }
      if (dup) out.push(issue("warning", "duplicates", `${tag}${dup} duplicate interval records (same instant); ${conflicting} with conflicting values. First record kept.`, dup));
      const us = [...seen.keys()].sort((a, b) => a - b);
      let missing = 0, gaps = [];
      for (let i = 1; i < us.length; i++) {
        const d = (us[i] - us[i - 1]) / iv - 1;
        if (d > 0) { missing += d; gaps.push([us[i - 1] + iv, d]); }
      }
      if (missing) {
        const expected = (us[us.length - 1] - us[0]) / iv + 1;
        gaps.sort((a, b) => b[1] - a[1]);
        out.push(issue(missing / expected > 0.001 ? "warning" : "info", "gaps",
          `${tag}${missing} missing intervals (${(missing / expected * 100).toFixed(2)}% of expected) in ${gaps.length} gap(s).`, missing,
          gaps.slice(0, 5).map(([u, n]) => new Date(utcToLocal(u)).toISOString().slice(0, 16).replace("T", " ") + ` (${(n * res.interval / 60).toFixed(1)} h)`)));
      }
      const neg = g.filter((r) => r.kwh < 0).length;
      if (neg) out.push(issue("warning", "negative", `${tag}Negative kWh values (export or data error).`, neg));
      let run = 0, best = 0;
      for (const r of g) { run = (r.kwh || 0) === 0 ? run + 1 : 0; best = Math.max(best, run); }
      if (best * res.interval >= 1440) out.push(issue("warning", "zero_streak", `${tag}Longest run of zero consumption is ${(best * res.interval / 60).toFixed(1)} hours (possible outage, meter fault or shutdown).`, best));
      const vals = g.map((r) => r.kwh).filter((v) => v !== null).sort((a, b) => a - b);
      if (vals.length > 100) {
        const med = vals[Math.floor(vals.length / 2)], p999 = vals[Math.floor(vals.length * 0.999)];
        const sp = g.filter((r) => r.kwh > 3 * p999 && r.kwh > 10 * Math.max(med, 1e-9));
        if (sp.length) out.push(issue("warning", "spikes", `${tag}Isolated extreme readings (>3× the 99.9th percentile). Review before relying on peak demand.`, sp.length,
          sp.map((r) => new Date(r.l).toISOString().slice(0, 16))));
        if (med * 60 / res.interval > 20000) out.push(issue("warning", "units_suspect", `${tag}Median interval implies ${(med * 60 / res.interval).toFixed(0)} kW — check the values are kWh, not Wh.`));
      }
      // v7.16 (directive v2.0 Phase 1): further interval checks. Flat runs of the same non-zero reading usually mean the WSP filled a
      // gap with an estimate or the meter stuck; months with missing intervals make that month's bill rebuild incomplete.
      { let fr = 0, fb = 0, fAt = null, prev = null;
        for (const r of g) { if (r.kwh && r.kwh === prev) { fr++; if (fr > fb) { fb = fr; fAt = r.l; } } else fr = 0; prev = r.kwh; }
        if ((fb + 1) * res.interval >= 1440) out.push(issue("warning", "flat_run", `${tag}${((fb + 1) * res.interval / 60).toFixed(1)} hours in a row show exactly the same non-zero reading (ending ${new Date(fAt).toISOString().slice(0, 16).replace("T", " ")}): likely an estimated fill or a stuck meter. Check with the WSP before relying on that period.`, fb + 1)); }
      const kvn = g.filter((r) => r.kvarh !== null && r.kvarh !== undefined && r.kvarh < 0).length;
      if (kvn) out.push(issue("info", "kvarh_negative", `${tag}${kvn} intervals with negative kVARh (leading power factor: over-correction by capacitors, or generation on site). Check before sizing PF correction.`, kvn));
      const kgt = g.filter((r) => r.kw !== null && r.kw !== undefined && r.kva !== null && r.kva !== undefined && r.kva > 0 && r.kw > r.kva * 1.001).length;
      if (kgt) out.push(issue("warning", "kw_gt_kva", `${tag}kW exceeds kVA in ${kgt} intervals, which is physically impossible: check the column mapping.`, kgt));
      const fut = g.filter((r) => r.u > Date.now() + DAY).length;
      if (fut) out.push(issue("warning", "future", `${tag}${fut} intervals are dated in the future: check the date format (day/month order).`, fut));
      { const per = new Map(); for (const u of us) { const k = new Date(utcToLocal(u)).toISOString().slice(0, 7); per.set(k, (per.get(k) || 0) + 1); }
        const ks = [...per.keys()].sort(), low = [];
        for (const k of ks.slice(1, -1)) { const [y, m] = k.split("-").map(Number), days = new Date(Date.UTC(y, m, 0)).getUTCDate(), exp = days * 1440 / res.interval;
          if (per.get(k) < exp * 0.97 - 1440 / res.interval) low.push(`${k} (${(100 * per.get(k) / exp).toFixed(1)}%)`); }
        if (low.length) out.push(issue("warning", "month_coverage", `${tag}${low.length} full month(s) are missing more than 3% of their intervals: those months' demand and bills may be understated.`, low.length, low)); }
      const est = g.filter((r) => /est/i.test(r.est)).length;
      if (est) out.push(issue("info", "estimated_reads", `${tag}${est} intervals flagged as estimated by the WSP.`, est));
      const span = (g[g.length - 1].u - g[0].u) / DAY;
      if (span < 360) out.push(issue("warning", "short_history", `${tag}Only ${Math.round(span)} days of data; annual figures will be annualized estimates.`, Math.round(span)));
      else if (span < 725) out.push(issue("info", "ratchet_lookback", `${tag}${Math.round(span)} days of data. Demand ratchets look back 365 days, so early periods have incomplete ratchet history (request 24 months).`));
    } else {
      g.sort((a, b) => a.start - b.start);
      let ov = 0, gp = 0, odd = [];
      for (let i = 0; i + 1 < g.length; i++) { if (g[i + 1].start < g[i].end) ov++; if (g[i + 1].start > g[i].end) gp++; }
      g.forEach((r) => { if (r.days < 27 || r.days > 35) odd.push(`${iso(r.start)} (${r.days} d)`); });
      if (ov) out.push(issue("warning", "overlap", `${tag}Overlapping billing periods.`, ov));
      if (gp) out.push(issue("warning", "period_gaps", `${tag}Gaps between billing periods.`, gp));
      if (odd.length) out.push(issue("info", "period_length", `${tag}Periods outside 27–35 days (partial or irregular billing periods).`, odd.length, odd));
      if (g.some((r) => r.kwh < 0)) out.push(issue("warning", "negative", `${tag}Negative kWh.`));
      if (g.every((r) => r.kva === null && r.kw === null)) out.push(issue("info", "no_demand", `${tag}No demand (kW/kVA) columns — cumulative meter. Demand-based charges cannot be reconstructed from this file.`));
      else if (g.every((r) => r.kva === null)) out.push(issue("info", "no_kva", `${tag}kW demand present but no kVA. ENMAX demand-class charges are billed on kVA; a power factor assumption or kVA data is required.`));
      if (g.some((r) => r.kw !== null && r.kva !== null && r.kw > r.kva * 1.001)) out.push(issue("warning", "kw_gt_kva", `${tag}kW exceeds kVA in some periods (check columns).`));
      if (g.some((r) => r.on !== null && r.off !== null && Math.abs(r.on + r.off - r.kwh) > 0.01 * Math.abs(r.kwh) + 1)) out.push(issue("warning", "tou_mismatch", `${tag}On + Off Peak kWh ≠ total kWh.`));
      const span = g[g.length - 1].end - g[0].start;
      if (span < 360) out.push(issue("warning", "short_history", `${tag}Only ${span} days of billing history; annual figures will be annualized.`, span));
    }
  }
  return out;
};

C.capabilities = function (res, site) {
  const caps = []; const add = (a, ok, d) => caps.push({ analysis: a, available: ok, detail: d });
  add("Energy consumption (kWh)", true, "From the HUF.");
  if (res.dataType === "interval") {
    const q = res.rows.some((r) => r.kvarh !== null), s = res.rows.some((r) => r.kva !== null);
    add("Load profile, baseload, after-hours, load duration", true, `${res.interval}-minute interval data.`);
    add("Peak demand (kW)", true, "Max interval kW = kWh × 60 / interval minutes.");
    add("Metered demand (kVA)", q || s || !!site.pf, s ? "Interval kVA column." : q ? "Derived per interval from kWh and kVARh (ESTIMATED until the billed demand interval is confirmed)." : site.pf ? `ESTIMATED from kW with assumed PF ${site.pf}.` : "Needs kVA/kVARh data, invoice kVA or a PF assumption.");
    add("Power factor", q || s, q || s ? "True interval PF." : "No reactive data in file.");
    add("On/Off Peak split (D310/D410)", true, "From interval timestamps.");
    add("Battery simulation and solar self-consumption", true, "Interval data available.");
  } else {
    const kva = res.rows.some((r) => r.kva !== null), kw = res.rows.some((r) => r.kw !== null);
    add("Peak demand (kW)", kw, kw ? "Billing-period peak kW." : "No kW column.");
    add("Metered demand (kVA)", kva || (!!site.pf && kw), kva ? "Billing-period kVA." : (site.pf && kw) ? "ESTIMATED from kW and assumed PF." : "Not available.");
    add("Power factor", kva && kw, kva && kw ? "Approximate: period peak kW ÷ peak kVA (may not be coincident)." : "Not available.");
    add("On/Off Peak split (D310/D410)", res.rows.some((r) => r.on !== null), "HUF TOU columns, or needs interval data.");
    add("Load profile / battery / solar self-consumption", false, "Requires interval data.");
  }
  return caps;
};

/* -------------------------------------------------------------- site data/periods */
function filterSite(rows, site) {
  const ids = [...new Set(rows.map((r) => r.s).filter(Boolean))];
  const code = (site.siteCode || "").trim();
  let out = rows;
  if (code && ids.includes(code)) out = out.filter((r) => r.s === code);
  else if (ids.length > 1) throw new Error(`The data contains several Site IDs (${ids.join(", ")}). Enter this site's Site ID in its settings.`);
  const mids = [...new Set(out.map((r) => r.m).filter(Boolean))];
  const mc = (site.meterId || "").trim();
  if (mc && mids.includes(mc)) out = out.filter((r) => r.m === mc);
  else if (mids.length > 1) throw new Error(`This Site ID has several meters (${mids.join(", ")}). Enter the meter ID in the site settings, or create one site per meter.`);
  return out;
}
C.filterSite = filterSite;

/** interval rows -> profile arrays {u,l,P,Q} with kVA basis. */
function preparePQ(rows, interval, site) {
  const f = 60 / interval;
  const confirmed = !!site.demandConfirmed && interval === 15;
  const measured = confirmed ? "derived_interval_confirmed" : (interval >= 60 ? "derived_hourly" : "derived_interval");
  const hasKva = rows.some((r) => r.kva !== null), hasQ = rows.some((r) => r.kvarh !== null);
  let basis = hasKva || hasQ ? measured : (site.pf ? "assumed_pf" : "unknown");
  const tanpf = site.pf ? Math.tan(Math.acos(site.pf)) : null;
  const seen = new Set();
  const prof = { interval, u: [], l: [], P: [], Q: [] };
  for (const r of rows) {
    if (seen.has(r.u)) continue; seen.add(r.u);
    const P = r.kw !== null && r.kw !== undefined ? r.kw : r.kwh * f;
    let Q;
    if (hasKva) Q = r.kva === null ? 0 : Math.sqrt(Math.max(r.kva * r.kva - P * P, 0));
    else if (hasQ) Q = (r.kvarh || 0) * f;
    else if (tanpf !== null) Q = P * tanpf;
    else Q = NaN;
    prof.u.push(r.u); prof.l.push(r.l); prof.P.push(P); prof.Q.push(Q);
  }
  return { prof, basis };
}
C.preparePQ = preparePQ;
const cloneProf = (p) => ({ interval: p.interval, u: p.u, l: p.l, P: p.P.slice(), Q: p.Q.slice(), exp: p.exp ? p.exp.slice() : null });

function calFields(prof) { // cached calendar info per interval
  if (prof._cal) return prof._cal;
  const n = prof.l.length, day = new Int32Array(n), hour = new Int8Array(n), wd = new Int8Array(n), mon = new Int32Array(n);
  const on = new Uint8Array(n), unc = new Uint8Array(n);
  const hol = new Map(), uh = new Map();
  for (let i = 0; i < n; i++) {
    const l = prof.l[i]; const d = Math.floor(l / DAY); day[i] = d; hour[i] = Math.floor((l - d * DAY) / HOUR);
    wd[i] = wdOf(d); const [y, m] = ymd(d); mon[i] = y * 12 + m;
    if (!hol.has(y)) { hol.set(y, defaultHolidays(y)); uh.set(y, uncertainHolidays(y)); }
    const base = wd[i] < 5 && hour[i] >= 8 && hour[i] < 21;
    on[i] = base && !hol.get(y).has(d) ? 1 : 0;
    unc[i] = on[i] && uh.get(y).has(d) ? 1 : 0;
  }
  return (prof._cal = { day, hour, wd, mon, on, unc });
}
C.calFields = calFields;

/* AESO hourly pool prices ($/MWh), keyed by the UTC start of each hour; loaded from an AESO CSV by the UI. */
let POOL = null;
C.setPoolPrices = (m) => { POOL = m && m.size ? m : null; };
C.poolPrices = () => POOL;
function aggregate(prof, idx, start, end, basis, kwBasis, source) {
  const cal = calFields(prof), h = prof.interval / 60;
  let kwh = 0, on = 0, off = 0, unc = 0, kvaMax = -Infinity, kwMax = -Infinity, hasQ = false, qh = 0;
  const daily = new Map();
  for (const i of idx) {
    const e = prof.P[i] * h; kwh += e;
    if (cal.on[i]) on += e; else off += e;
    if (cal.unc[i]) unc += e;
    let dd = daily.get(cal.day[i]);
    if (!dd) { dd = { kwh: 0, on: 0, off: 0, pool: 0, poolKwh: 0, poolMiss: 0, h: new Float64Array(24) }; daily.set(cal.day[i], dd); }
    dd.kwh += e; dd.h[cal.hour[i]] += e; // h: kWh by local hour (tariffs with their own time-of-use windows, e.g. FortisBC RS 22A/23A) if (cal.on[i]) dd.on += e; else dd.off += e;
    if (POOL) { const pr = POOL.get(Math.floor(prof.u[i] / HOUR) * HOUR); if (pr === undefined) dd.poolMiss += e; else { dd.pool += e * pr / 1000; dd.poolKwh += e; } }
    if (prof.P[i] > kwMax) kwMax = prof.P[i];
    const q = prof.Q[i];
    if (!isNaN(q)) { hasQ = true; const s = Math.hypot(prof.P[i], q); if (s > kvaMax) kvaMax = s; if (q > 0) qh += q * h; }
  }
  const t0 = localToUTC(start * DAY, 0), t1 = localToUTC(end * DAY, 0);
  const expected = (t1 - t0) / 60000 / prof.interval;
  const notes = [source === "wsp" ? "Billing period taken from the WSP's usage records in the HUF." : source === "invoice" ? "Billing period taken from invoice read dates."
    : "Billing period = calendar month (interval data); actual invoices follow meter-read dates."];
  if (prof.interval >= 60) notes.push("Demand derived from 60-minute data understates a 15-minute billed peak.");
  // epf: the period's average (energy) power factor, kWh ÷ √(kWh² + lagging kVARh²), for tariffs billed on the period's average PF.
  return { start, end, kwh, on, off, kva: hasQ ? kvaMax : null, kw: idx.length ? kwMax : null, epf: hasQ && kwh > 0 ? kwh / Math.hypot(kwh, qh) : null,
    kvaBasis: hasQ ? basis : "unknown", kwBasis: kwBasis || (basis === "scenario" ? "scenario" : prof.interval >= 60 ? "derived_hourly" : "derived_interval"), onoff: "measured_interval",
    basisP: source === "wsp" ? "wsp_usage_period" : source === "invoice" ? "invoice_period" : "calendar_month_from_interval", daily,
    uncKwh: unc, coverage: Math.min(idx.length / expected, 1), notes };
}
/** Billing periods for interval data: explicit bounds [{start,end,source}] where given (WSP usage records or invoice
 *  read dates), calendar months for any data outside them. */
function intervalToPeriods(prof, basis, kwBasis, bounds) {
  const cal = calFields(prof);
  const n = prof.l.length; const periods = [];
  const bs = (bounds || []).filter((b) => b.end > b.start).sort((a, b) => a.start - b.start).filter((b, k, arr) => k === 0 || b.start >= arr[k - 1].end);
  const segs = [];
  if (n) {
    const d0 = cal.day[0], d1 = cal.day[n - 1] + 1;
    let cur = d0, afterBound = false;
    // Calendar months fill data outside the bounds; a month cut by a bound starts/ends at the bound (its coverage is then complete).
    const pushCal = (s, e, beforeBound) => { let a = s; while (a < e) { const [y, m] = ymd(a); const ms = Math.floor(Date.UTC(y, m, 1) / DAY), me = Math.floor(Date.UTC(y, m + 1, 1) / DAY); const b = Math.min(me, e);
      segs.push({ start: afterBound && a === s ? a : ms, end: beforeBound && b === e ? b : me, clipS: a, clipE: b, source: "calendar" }); a = b; } };
    for (const b of bs) { if (b.end <= d0 || b.start >= d1) continue; if (b.start > cur) pushCal(cur, b.start, true); segs.push({ start: b.start, end: b.end, clipS: b.start, clipE: b.end, source: b.source }); cur = Math.max(cur, b.end); afterBound = true; }
    if (cur < d1) pushCal(cur, d1, false);
  }
  const idxs = segs.map(() => []);
  let k = 0;
  for (let i = 0; i < n; i++) { const d = cal.day[i]; while (k < segs.length && d >= segs[k].clipE) k++; if (k < segs.length && d >= segs[k].clipS) idxs[k].push(i); }
  segs.forEach((sg, x) => { if (idxs[x].length) periods.push(aggregate(prof, idxs[x], sg.start, sg.end, basis, kwBasis, sg.source)); });
  const hist = [];
  const dmax = new Map(), pmax = new Map();
  for (let i = 0; i < n; i++) {
    const d = cal.day[i];
    if (!pmax.has(d) || prof.P[i] > pmax.get(d)) pmax.set(d, prof.P[i]);
    const q = prof.Q[i]; if (isNaN(q)) continue;
    const s = Math.hypot(prof.P[i], q);
    if (!dmax.has(d) || s > dmax.get(d)) dmax.set(d, s);
  }
  const kb = periods.length ? periods[0].kwBasis : kwBasis;
  for (const [d, v] of [...pmax].sort((a, b) => a[0] - b[0])) hist.push({ start: d, end: d + 1, kva: dmax.has(d) ? dmax.get(d) : null, kw: v, basis, kwBasis: kb });
  return { periods, hist };
}
C.intervalToPeriods = intervalToPeriods;
C.customPeriod = function (prof, basis, start, end, kwBasis) {
  const cal = calFields(prof), idx = [];
  for (let i = 0; i < prof.l.length; i++) if (cal.day[i] >= start && cal.day[i] < end) idx.push(i);
  if (!idx.length) return null;
  const p = aggregate(prof, idx, start, end, basis, kwBasis);
  p.basisP = "invoice_dates_from_interval"; p.notes = ["Determinants recomputed from interval data for the invoice dates."];
  return p;
};
function billingToPeriods(rows, site) {
  const ps = [], hist = [];
  for (const r of [...rows].sort((a, b) => a.start - b.start)) {
    let kva = null, basis = "unknown";
    if (r.kva !== null && r.kva !== undefined) { kva = r.kva; basis = "measured"; }
    else if (r.kw !== null && r.pf) { kva = r.kw / r.pf; basis = "derived_pf_column"; }
    else if (r.kw !== null && site.pf) { kva = r.kw / site.pf; basis = "assumed_pf"; }
    const p = { start: r.start, end: r.end, kwh: r.kwh, on: r.on ?? null, off: r.off ?? null, kva, kw: r.kw ?? null, kvaBasis: basis,
      kwBasis: r.kw !== null && r.kw !== undefined ? "measured" : "unknown",
      onoff: r.on !== null && r.on !== undefined && r.off !== null && r.off !== undefined ? "huf_columns" : "unknown",
      basisP: "huf_billing_period", daily: null, uncKwh: 0, coverage: 1, notes: [] };
    ps.push(p);
    if (kva !== null || p.kw !== null) hist.push({ start: p.start, end: p.end, kva, kw: p.kw, basis, kwBasis: p.kwBasis });
  }
  return { periods: ps, hist };
}
C.billingToPeriods = billingToPeriods;
function trailing12(periods) {
  const ps = periods.filter((p) => p.coverage >= 0.9).sort((a, b) => a.start - b.start);
  if (!ps.length) return { ttm: [], info: { days: 0, isFullYear: false } };
  const end = ps[ps.length - 1].end;
  let ch = ps.filter((p) => end - p.start <= 366);
  const days = ch.reduce((a, p) => a + (p.end - p.start), 0);
  return { ttm: ch, info: { days, isFullYear: days >= 360, start: iso(ch[0].start), endInclusive: iso(ch[ch.length - 1].end - 1),
    factor: days >= 360 && days <= 370 ? 1 : 365 / days } };
}
C.trailing12 = trailing12;

/* --------------------------------------------------------------- ENMAX engine */
const RECON_KVA = new Set(["measured", "derived_interval_confirmed", "huf_matched"]);
const KVA_NOTES = {
  derived_interval: "Metered kVA reconstructed from interval data (max interval kVA). The ENMAX demand integration period is not stated in the documents reviewed — confirm against an invoice, or tick 'billed demand confirmed' in site settings.",
  derived_hourly: "Metered kVA derived from 60-minute intervals; billed demand on a shorter interval is likely higher.",
  assumed_pf: "kVA derived from kW with an ASSUMED power factor.",
  derived_pf_column: "kVA derived from billed kW and a HUF power-factor column (may not be coincident).",
  scenario: "kVA modified by a hypothetical scenario.",
};
const R = "reconstructed", E = "estimated", U = "unknown", V = "verified";
C.LINE = { R, E, U, V };
function fmtR(r) { return r.toString(); }
function ratchet(p, hist, prm, rc) {
  const ru = rule(rc, "billing_demand");
  const pct = ru ? ru.value.ratchet_pct : 0.9, lb = ru ? ru.value.ratchet_lookback_days : 365;
  const last = p.end - 1;
  // Window: the tariff text ("the last 365 days ending with the last day of the bill period"), or, when the WSP's own dated
  // ratchet records in the HUF only fit it, the WSP's practice: from the start of the same billing period one year earlier
  // (found on case R1, a real ENMAX D310 file, 2026-12-16: all 13 code-4100 values reproduced only this way).
  const wspMonth = prm.ratchetWindow === "wsp_month";
  const ws = wspMonth ? dayOf(`${+iso(p.start).slice(0, 4) - 1}${iso(p.start).slice(4)}`) : last - (lb - 1);
  const inW = hist.filter((h) => h.end > ws && h.start <= last && h.kva !== null);
  const cands = inW.map((h) => h.kva);
  if (p.kva !== null) cands.push(p.kva);
  let earliest = Math.min(p.start, ...hist.map((h) => h.start));
  let complete = earliest <= ws;
  let src = wspMonth ? "window per WSP records; " : "";
  // Dated peaks from the WSP's own ratchet records (HUF code 4100 with its timestamp): each counts only while inside the window.
  const dated = (prm.hufPeaks || []).filter((x) => x.day >= ws && x.day <= last);
  if (dated.length) { const m = Math.max(...dated.map((x) => x.kva)); cands.push(m); src += `includes WSP-dated peak ${m.toFixed(1)} kVA (${iso(dated.find((x) => x.kva === m).day)}); `; }
  if (!complete && prm.hufPeaksFrom !== undefined && prm.hufPeaksFrom !== null && p.start >= prm.hufPeaksFrom) complete = true;
  if (!complete && prm.priorPeak) { cands.push(prm.priorPeak); src += `includes assumed prior peak ${prm.priorPeak.toFixed(1)} kVA; `; }
  if (!cands.length) return [null, "no kVA history", complete];
  const peak = Math.max(...cands);
  return [pct * peak, src + `${Math.round(pct * 100)}% × ${peak.toFixed(2)} kVA (highest ${iso(ws)} to ${iso(last)})`, complete];
}
function calcPeriod(p, prm, hist) {
  const rc = prm.rate;
  const bill = { p, rc, lines: [], bd: null, ratchet: null, rsrc: "", complete: true, flags: [] };
  const days = p.end - p.start;
  let kvaSt = R;
  if (["D300", "D310", "D410"].includes(rc)) {
    if (p.kva === null) bill.flags.push("Metered kVA not available — demand charges cannot be calculated.");
    else {
      if (!RECON_KVA.has(p.kvaBasis)) { kvaSt = E; bill.flags.push(KVA_NOTES[p.kvaBasis] || `kVA basis '${p.kvaBasis}' is not a billed measurement.`); }
      const hf = hist.filter((h) => !(h.start === p.start && h.end === p.end));
      const [rt, rs, comp] = ratchet(p, hf, prm, rc);
      if (hf.some((h) => h.kva !== null && !RECON_KVA.has(h.basis) && h.end > p.end - 1 - 364 && h.start <= p.end - 1)) kvaSt = E;
      bill.ratchet = rt; bill.rsrc = rs; bill.complete = comp;
      bill.bd = Math.max(p.kva, rt || 0, prm.contract || 0);
      if (!comp) { kvaSt = E; bill.flags.push("Ratchet look-back (365 days) not fully covered by data; ratchet may be understated."); }
    }
  }
  const bounds = prm.rateDate !== null && prm.rateDate !== undefined ? [p.start, p.end] : [p.start, ...changeDates(rc, p.start, p.end), p.end];
  const multi = bounds.length > 2;
  if (multi) bill.flags.push("Tariff changed during this period; charges split by days " + (p.daily ? "using daily interval kWh." : "with kWh prorated by days."));
  for (let k = 0; k + 1 < bounds.length; k++) {
    const s = bounds[k], e = bounds[k + 1], look = prm.rateDate ?? s, sd = e - s;
    const seg = `${iso(s)}→${iso(e - 1)}`;
    const cs = comps(rc, look, prm.conds);
    if (!cs.length) {
      bill.lines.push({ key: "no_tariff", name: "Distribution tariff (no verified schedule for this date)", group: "distribution", basis: "n/a",
        qty: null, unit: "", days: sd, rate: 0, amount: null, status: U, src: "", formula: "", seg, notes: `No verified ENMAX ${rc} components effective on ${iso(look)}.` });
      continue;
    }
    let kwh = p.kwh, on = p.on, off = p.off, eSt = R;
    if (multi) {
      if (p.daily) {
        kwh = 0; on = p.on !== null ? 0 : null; off = p.off !== null ? 0 : null;
        for (const [d, v] of p.daily) if (d >= s && d < e) { kwh += v.kwh; if (on !== null) on += v.on; if (off !== null) off += v.off; }
      } else {
        const f = sd / days; const g = (x) => x === null ? null : x * f;
        kwh = g(p.kwh); on = g(p.on); off = g(p.off); eSt = E;
      }
    }
    for (const c of [...cs].sort((a, b) => (a.group + a.key).localeCompare(b.group + b.key))) {
      const base = { key: c.key, name: c.name, group: c.group, basis: c.basis, days: sd, rate: c.r, src: `${c.src} ${c.page}`, seg, notes: "" };
      let L;
      if (c.basis === "per_day") L = { ...base, qty: sd, unit: "days", amount: c.r * sd, status: R, formula: `$${fmtR(c.rate)}/day × ${sd} days` };
      else if (c.basis === "per_kwh") L = kwh === null || kwh === undefined ? { ...base, qty: null, unit: "kWh", amount: null, status: U, formula: "", notes: "kWh not available" }
        : { ...base, qty: kwh, unit: "kWh", amount: c.r * kwh, status: eSt, formula: `$${c.rate}/kWh × ${kwh.toLocaleString("en-CA", { maximumFractionDigits: 2 })} kWh` };
      else if (c.basis === "per_kwh_on_peak" || c.basis === "per_kwh_off_peak") {
        const isOn = c.basis === "per_kwh_on_peak"; let q = isOn ? on : off, st = eSt, note = "";
        if ((q === null || q === undefined) && kwh !== null && prm.share !== null && prm.share !== undefined) {
          q = kwh * (isOn ? prm.share : 1 - prm.share); st = E; note = `On/Off Peak kWh not measured; ASSUMED on-peak share ${Math.round(prm.share * 100)}%.`;
        }
        L = q === null || q === undefined ? { ...base, qty: null, unit: "kWh", amount: null, status: U, formula: "", notes: "On/Off Peak kWh split not available (needs interval data or HUF TOU columns)." }
          : { ...base, qty: q, unit: "kWh", amount: c.r * q, status: st, formula: `$${c.rate}/kWh × ${q.toLocaleString("en-CA", { maximumFractionDigits: 2 })} kWh`, notes: note };
      } else if (c.basis === "per_kva_billing_day" || c.basis === "per_kva_metered_day") {
        const kva = c.basis === "per_kva_billing_day" ? bill.bd : p.kva;
        const lab = c.basis === "per_kva_billing_day" ? "Billing Demand" : "Metered Demand";
        L = kva === null || kva === undefined ? { ...base, qty: null, unit: "kVA", amount: null, status: U, formula: "", notes: "kVA demand not available" }
          : { ...base, qty: kva, unit: `kVA (${lab})`, amount: c.r * kva * sd, status: kvaSt, formula: `$${c.rate}/kVA/day × ${kva.toFixed(2)} kVA × ${sd} days` };
      } else L = { ...base, qty: null, unit: "", amount: null, status: U, formula: "" };
      bill.lines.push(L);
    }
  }
  for (const r of T.rules.filter((x) => x.key === "unloaded_rider" && (x.rc === "*" || x.rc === rc))) {
    const v = r.value, s = dayOf(v.start), e = dayOf(v.end);
    if (p.start < e && s < p.end && (prm.rateDate === null || prm.rateDate === undefined || (prm.rateDate >= s && prm.rateDate < e)))
      bill.lines.push({ key: "unloaded_rider", name: v.name, group: "rider_other", basis: v.basis, qty: null, unit: "", days: 0, rate: 0, amount: null,
        status: U, src: `${r.src} ${r.page}`, formula: "", seg: "", notes: v.reason });
  }
  if (["D310", "D410"].includes(rc) && p.onoff === "measured_interval" && p.uncKwh) {
    const cs = comps(rc, prm.rateDate ?? p.start, prm.conds);
    const on = cs.find((c) => c.key === "trans_variable_on"), off = cs.find((c) => c.key === "trans_variable_off");
    if (on && off) {
      const diff = (on.r - off.r) * p.uncKwh;
      const msg = `${Math.round(p.uncKwh).toLocaleString()} kWh fell in On-Peak hours on days whose ISO-rules holiday status is unconfirmed; sensitivity $${diff.toFixed(2)}.`;
      bill.flags.push(msg);
      if (Math.abs(diff) >= 1) bill.lines.forEach((l) => { if (l.basis.startsWith("per_kwh_o") && l.status === R) { l.status = E; l.notes = (l.notes + " " + msg).trim(); } });
    }
  }
  if (p.coverage < 0.98) bill.flags.push(`Interval data covers only ${(p.coverage * 100).toFixed(1)}% of this period.`);
  if (p.basisP === "huf_billing_period" && (days < 27 || days > 35)) bill.flags.push(`Billing period of ${days} days is outside the usual 27–35 days (T&C s.4.7).`);
  return bill;
}
function nonWires(bill, site) {
  const p = bill.p, days = p.end - p.start;
  const dft = site._d || {};
  const hasNum = (x) => x !== null && x !== undefined && x !== "" && !isNaN(x);
  // A dated contract price (site.retailTerms) that covers the period start replaces the single retail rate for that bill.
  const tr = (site.retailTerms || []).length ? termFor(site, p.start) : null;
  if (tr) site = { ...site, retailRate: tr.rate, retailAdders: tr.adders !== null ? tr.adders : site.retailAdders, retailSource: "bill", retailAddersNote: (site.retailAddersNote || "") + (tr.label ? ` [${tr.label}]` : "") };
  const PB = provOf(site);
  if (PB && PB.bundled) { // one bundled utility rate (e.g. a BC municipal utility): no retailer, retail admin or line-loss lines
    PB.municipal(bill, site);
    if (site.gst) { const b = total(bill); bill.lines.push({ key: "gst", name: "GST (5%) on known charges", group: "tax", basis: "pct", qty: b, unit: "$", days, rate: 0.05, amount: 0.05 * b, status: E,
      src: "Excise Tax Act (5% GST)", formula: `5% × $${b.toFixed(2)}`, seg: "", notes: "Applied to known components only." }); }
    return bill;
  }
  if (hasNum(site.retailRate) && p.kwh !== null)
    bill.lines.push({ key: "retail_energy", name: "Retail energy supply", group: "retail", basis: "per_kwh", qty: p.kwh, unit: "kWh", days, rate: site.retailRate,
      amount: site.retailRate * p.kwh, status: E, src: site.retailSource === "bill" ? "Customer bill / contract (scanned, reviewed)" : "User-entered retail rate", formula: `$${site.retailRate}/kWh × ${Math.round(p.kwh).toLocaleString()} kWh`, seg: "",
      notes: site.retailSource === "bill" ? "Retail energy price from the customer's bill or contract." : "Retailer price entered by user; verify against invoice." });
  else if (hasNum(dft.retailRate) && p.kwh !== null)
    bill.lines.push({ key: "retail_energy", name: "Retail energy supply (ASSUMED market rate)", group: "retail", basis: "per_kwh", qty: p.kwh, unit: "kWh", days, rate: +dft.retailRate,
      amount: +dft.retailRate * p.kwh, status: E, src: "Team default market rate (Settings)", formula: `$${dft.retailRate}/kWh × ${Math.round(p.kwh).toLocaleString()} kWh`, seg: "",
      notes: "ASSUMED market energy rate — replace with the customer's contract price from a bill.", assumed: true });
  else bill.lines.push({ key: "retail_energy", name: "Retail energy supply", group: "retail", basis: "per_kwh", qty: p.kwh, unit: "kWh", days, rate: 0, amount: null,
    status: U, src: "", formula: "", seg: "", notes: "Retail energy price not provided." });
  // Retailer per-kWh fees and line losses read from the customer's bill (only when entered or scanned for this site).
  const er = hasNum(site.retailRate) ? +site.retailRate : hasNum(dft.retailRate) ? +dft.retailRate : null;
  if (hasNum(site.retailAdders) && p.kwh !== null)
    bill.lines.push({ key: "retail_fees", name: "Retailer per-kWh fees", group: "retail", basis: "per_kwh", qty: p.kwh, unit: "kWh", days, rate: +site.retailAdders,
      amount: +site.retailAdders * p.kwh, status: E, src: site.retailSource === "bill" ? "Customer bill (scanned, reviewed)" : "User-entered", formula: `$${site.retailAdders}/kWh × ${Math.round(p.kwh).toLocaleString()} kWh`, seg: "",
      notes: site.retailAddersNote || "" });
  if (hasNum(site.lineLossPct) && p.kwh !== null && er !== null)
    bill.lines.push({ key: "retail_losses", name: "Line losses (retail)", group: "retail", basis: "per_kwh", qty: p.kwh * site.lineLossPct / 100, unit: "kWh", days, rate: er,
      amount: er * p.kwh * site.lineLossPct / 100, status: E, src: "Loss % from the customer's bill (loss kWh ÷ kWh)", formula: `${site.lineLossPct}% × ${Math.round(p.kwh).toLocaleString()} kWh × $${er}/kWh`, seg: "",
      notes: "AESO loss factors change by month and location; the bill's loss share is used as an estimate.", assumed: !hasNum(site.retailRate) });
  if (hasNum(site.retailAdmin))
    bill.lines.push({ key: "retail_admin", name: "Retail administration charge", group: "retail", basis: "per_day", qty: days, unit: "days", days, rate: site.retailAdmin,
      amount: site.retailAdmin * days, status: E, src: site.retailSource === "bill" ? "Customer bill / contract" : "User-entered", formula: `$${site.retailAdmin}/day × ${days} days`, seg: "", notes: "" });
  else if (hasNum(dft.retailAdmin))
    bill.lines.push({ key: "retail_admin", name: "Retail administration charge (ASSUMED)", group: "retail", basis: "per_day", qty: days, unit: "days", days, rate: +dft.retailAdmin,
      amount: +dft.retailAdmin * days, status: E, src: "Team default (Settings)", formula: `$${dft.retailAdmin}/day × ${days} days`, seg: "", notes: "ASSUMED retail admin fee.", assumed: true });
  const P = provOf(site);
  if (P) P.municipal(bill, site);
  else if (site.inCalgary) {
    const dt = total(bill, (l) => ["distribution", "transmission", "rider_transmission", "rider_other"].includes(l.group));
    const hasP = site.lafPct !== null && site.lafPct !== undefined, hasE = site.lafEnergy !== null && site.lafEnergy !== undefined;
    if (!hasP && !hasE && p.kwh !== null) bill.lines.push({ key: "laf_energy", name: "Local Access Fee (City of Calgary)", group: "laf", basis: "per_kwh", qty: p.kwh, unit: "kWh", days,
      rate: C.CALGARY_LAF.rate, amount: C.CALGARY_LAF.rate * p.kwh, status: "reconstructed", src: C.CALGARY_LAF.src, formula: `$${C.CALGARY_LAF.rate}/kWh × ${Math.round(p.kwh)} kWh`, seg: "", notes: C.CALGARY_LAF.note });
    if (hasP) bill.lines.push({ key: "laf_wires", name: "Local Access Fee — wires component", group: "laf", basis: "pct_of_dt", qty: dt, unit: "$ DT charges", days,
      rate: site.lafPct / 100, amount: dt * site.lafPct / 100, status: E, src: "User-entered", formula: `${site.lafPct}% × $${dt.toFixed(2)}`, seg: "", notes: "" });
    if (hasE && p.kwh !== null) bill.lines.push({ key: "laf_energy", name: "Local Access Fee — energy component", group: "laf", basis: "per_kwh", qty: p.kwh, unit: "kWh", days,
      rate: site.lafEnergy, amount: site.lafEnergy * p.kwh, status: E, src: "User-entered", formula: `$${site.lafEnergy}/kWh × ${Math.round(p.kwh)} kWh`, seg: "", notes: "" });
  }
  if (site.gst) {
    const b = total(bill);
    bill.lines.push({ key: "gst", name: "GST (5%) on known charges", group: "tax", basis: "pct", qty: b, unit: "$", days, rate: 0.05, amount: 0.05 * b, status: E,
      src: "Excise Tax Act (5% GST)", formula: `5% × $${b.toFixed(2)}`, seg: "", notes: "Applied to known components only." });
  }
  return bill;
}
const total = (bill, pred = () => true) => bill.lines.reduce((a, l) => a + (l.amount !== null && pred(l) ? l.amount : 0), 0);
C.total = total;
function billStatus(b) {
  const st = new Set(b.lines.map((l) => l.status));
  return st.has(U) ? U : st.has(E) ? E : (st.size && [...st].every((s) => s === V)) ? V : R;
}
C.billStatus = billStatus;
function runBills(site, periods, hist, prm) {
  const P = provOf(site);
  if (P) {
    if (!P.rates[prm.rate]) throw new Error(`${P.short} rate code ${prm.rate} is not supported (verified: ${Object.keys(P.rates).join(", ")}).`);
    const h = hist && hist.length ? hist : periods.map((p) => ({ start: p.start, end: p.end, kva: p.kva, kw: p.kw, basis: p.kvaBasis, kwBasis: p.kwBasis }));
    return [...periods].sort((a, b) => a.start - b.start).map((p) => nonWires(P.calc(p, prm, h, site), site));
  }
  if (!C.SUPPORTED.includes(prm.rate)) throw new Error(`ENMAX rate code ${prm.rate} is not supported (verified: ${C.SUPPORTED.join(", ")}).`);
  const h = hist && hist.length ? hist : periods.filter((p) => p.kva !== null).map((p) => ({ start: p.start, end: p.end, kva: p.kva, basis: p.kvaBasis }));
  return [...periods].sort((a, b) => a.start - b.start).map((p) => nonWires(calcPeriod(p, prm, h), site));
}
C.calcAny = (site, p, prm, hist) => { const P = provOf(site); return nonWires(P ? P.calc(p, prm, hist, site) : calcPeriod(p, prm, hist), site); };
C.runBills = runBills;
C.calcPeriod = calcPeriod;
C.params = function (site, rate, rateDate, share, contract) {
  const conds = new Set(); if (site.primaryPre2009) conds.add("d300_primary_pre2009");
  return { rate: rate || site.rate, rateDate: rateDate ?? null, share: share ?? site.share ?? null,
    contract: contract === undefined ? site.contract || null : contract, priorPeak: site.priorPeak || null, priorPeakKva: site.priorPeakKva || null,
    priorPeakDate: site.priorPeakDate ? dayOf(site.priorPeakDate) : null, priorPeakKvaDate: site.priorPeakKvaDate ? dayOf(site.priorPeakKvaDate) : null, conds,
    hufPeaks: site.hufPeaks ? site.hufPeaks.map((x) => ({ day: dayOf(x.date), kva: x.kva })) : null, hufPeaksFrom: site.hufPeaksFrom ? dayOf(site.hufPeaksFrom) : null,
    ratchetWindow: site.ratchetWindow || null };
};

/* -------------------------------------------------------------- comparisons */
const worst = (set) => set.has(U) ? U : set.has(E) ? E : set.has(R) ? R : set.size ? V : U;
function compareBills(label, base, prop) {
  const comp = new Map(); const per = []; const unpriced = []; const incomplete = new Set();
  const bst = new Set(), pst = new Set(); let bt = 0, pt = 0;
  for (let i = 0; i < base.length; i++) {
    const b = base[i], p = prop[i];
    const bl = new Map(b.lines.map((l) => [l.key + "|" + l.seg, l])), pl = new Map(p.lines.map((l) => [l.key + "|" + l.seg, l]));
    let bs = 0, ps = 0;
    for (const k of new Set([...bl.keys(), ...pl.keys()])) {
      const lb = bl.get(k), lp = pl.get(k), L = lb || lp;
      const ab = lb ? lb.amount : 0, ap = lp ? lp.amount : 0;
      if (ab === null || ap === null) {
        if (lb && lp && ab === null && ap === null && b.p.kwh === p.p.kwh && lb.qty === lp.qty) continue;
        if (lb && lp && ab === null && ap === null && lb.key === "retail_energy") { unpriced.push(`${label}: retail energy on ${Math.round((b.p.kwh || 0) - (p.p.kwh || 0)).toLocaleString()} kWh change not priced (retail rate not entered).`); continue; }
        if (lb && lp && ab === null && ap === null && lb.key === "laf") { unpriced.push("Local Access Fee change not priced (LAF inputs not entered)."); continue; }
        if (lb && lp && ab === null && ap === null && lb.skipNote) { unpriced.push(lb.skipNote); continue; }
        incomplete.add(L.name); continue;
      }
      if (lb) bst.add(lb.status); if (lp) pst.add(lp.status);
      const key = L.key; const c = comp.get(key) || { key, name: L.name, group: L.group, basis: L.basis || "", base: 0, proposed: 0 };
      c.base += ab; c.proposed += ap; comp.set(key, c); bs += ab; ps += ap;
    }
    bt += bs; pt += ps;
    per.push({ period: `${iso(b.p.start)} → ${iso(b.p.end - 1)}`, start: iso(b.p.start), end: iso(b.p.end - 1), base: bs, proposed: ps, savings: bs - ps,
      baseBd: b.bd, propBd: p.bd, baseKva: b.p.kva, propKva: p.p.kva, baseKwh: b.p.kwh, propKwh: p.p.kwh });
  }
  const byc = [...comp.values()].map((c) => ({ ...c, savings: c.base - c.proposed })).sort((a, b) => Math.abs(b.savings) - Math.abs(a.savings));
  const days = base.reduce((a, b) => a + (b.p.end - b.p.start), 0);
  const factor = days >= 360 && days <= 370 ? 1 : 365 / (days || 365);
  const notes = days && days < 360 ? [`Only ${days} days of complete data: annual values are ANNUALIZED (×${factor.toFixed(3)}).`] : [];
  const r = { label, baseTotal: bt, propTotal: pt, savings: bt - pt, low: null, high: null, days, factor, byComponent: byc, perPeriod: per,
    baseStatus: worst(bst), propStatus: worst(pst), unpriced: [...new Set(unpriced)], incomplete: [...incomplete], notes };
  r.annual = r.savings * factor; r.annualBase = bt * factor; r.annualProp = pt * factor;
  return r;
}
C.compareBills = compareBills;
function compareRuns(label, site, bp, bh, pp, ph, bprm, pprm) {
  const run = (share) => {
    const b = runBills(site, bp, bh, share === null ? bprm : { ...bprm, share });
    const p = runBills(site, pp, ph, share === null ? pprm : { ...pprm, share });
    return compareBills(label, b, p);
  };
  const needs = (ps, prm) => ["D310", "D410"].includes(prm.rate) && (prm.share === null || prm.share === undefined) && ps.some((p) => p.on === null || p.on === undefined);
  if (!needs(bp, bprm) && !needs(pp, pprm)) return run(null);
  const lo = run(0), hi = run(1);
  const r = lo.savings <= hi.savings ? lo : hi;
  r.low = Math.min(lo.annual, hi.annual); r.high = Math.max(lo.annual, hi.annual);
  r.notes.push("On/Off-Peak kWh split not measured: savings shown as a range (all Off-Peak ↔ all On-Peak); headline uses the conservative bound.");
  r.baseStatus = r.propStatus = E;
  return r;
}
C.compareRuns = compareRuns;

/* ------------------------------------------------------------ profile modifiers */
const monthKey = (prof) => calFields(prof).mon;
function groupsBy(arr) { const g = new Map(); for (let i = 0; i < arr.length; i++) { const k = arr[i]; if (!g.has(k)) g.set(k, []); g.get(k).push(i); } return g; }
const M = {};
M.pf = function (prof, target) {
  const o = cloneProf(prof); const t = Math.tan(Math.acos(target)); let maxK = 0, n = 0, sMax = -1, kAtPeak = 0;
  for (let i = 0; i < o.P.length; i++) {
    const S = Math.hypot(prof.P[i], prof.Q[i]); const pf = S > 0 ? prof.P[i] / S : 1;
    if (pf < target && !isNaN(prof.Q[i])) { o.Q[i] = prof.P[i] * t; n++; }
    const k = Math.max(prof.Q[i] - o.Q[i], 0); if (k > maxK) maxK = k; if (S > sMax) { sMax = S; kAtPeak = k; }
  }
  return [o, { targetPf: target, maxKvar: maxK, kvarAtPeak: kAtPeak, intervalsCorrected: n }];
};
const SV = (unit, P, Q) => unit === "kW" ? P : Math.hypot(P, Q || 0);
M.peakCap = function (prof, red, unit) {
  const o = cloneProf(prof); const cal = calFields(prof); const h = prof.interval / 60; let shifted = 0, dropped = 0;
  for (const [, idx] of groupsBy(cal.mon)) {
    let mx = 0; for (const i of idx) mx = Math.max(mx, SV(unit, o.P[i], o.Q[i]));
    const cap = mx - red; if (cap <= 0) continue;
    const byDay = new Map();
    for (const i of idx) {
      const S = SV(unit, o.P[i], o.Q[i]);
      if (S > cap) { const sc = cap / S; byDay.set(cal.day[i], (byDay.get(cal.day[i]) || 0) + o.P[i] * (1 - sc) * h); o.P[i] *= sc; o.Q[i] *= sc; }
    }
    for (const [d, e] of byDay) {
      const night = idx.filter((i) => cal.day[i] === d && cal.hour[i] < 6);
      if (!night.length) { dropped += e; continue; }
      const add = e / (night.length * h);
      if (night.every((i) => SV(unit, o.P[i] + add, o.Q[i]) <= cap)) { night.forEach((i) => (o.P[i] += add)); shifted += e; } else dropped += e;
    }
  }
  return [o, { reductionKva: red, unit: unit || "kVA", shiftedKwh: shifted, droppedKwh: dropped, assumption: "Energy above the cap is shifted to 00:00–06:00 of the same day (kWh unchanged)." }];
};
// Isolated peak events. Per calendar month the "normal" level is the 4th-highest daily peak, so an event can last up to 3 days
// (the earlier test against the 2nd-highest day missed two-day events: case R1, a real ENMAX D310 file, Mar 16-17 2026, 123 kVA on both days).
// A day is an event when its peak is more than `thr` above the normal level and at least `minAbs` (kVA or kW) above it;
// the event days are capped at the highest non-event day. Thresholds are first proposals to tune (2026-12-16).
M.isolated = function (prof, thr = 0.25, unit, minAbs = 5, k = 4) {
  const o = cloneProf(prof); const cal = calFields(prof); const events = [];
  const SVi = (i) => unit === "kW" ? o.P[i] : Math.hypot(o.P[i], o.Q[i] || 0);
  for (const [m, idx] of groupsBy(cal.mon)) {
    const dmax = new Map();
    for (const i of idx) { const S = SVi(i); if (!dmax.has(cal.day[i]) || S > dmax.get(cal.day[i])) dmax.set(cal.day[i], S); }
    const sorted = [...dmax].sort((a, b) => b[1] - a[1]);
    if (sorted.length < k + 2) continue;
    const ref = sorted[k - 1][1], lim = Math.max(ref * (1 + thr), ref + minAbs);
    const evDays = sorted.filter((d) => d[1] > lim);
    if (!evDays.length || evDays.length >= k) continue;
    const cap = sorted[evDays.length][1]; const days = new Set(evDays.map((d) => d[0])); let n = 0;
    for (const i of idx) { if (!days.has(cal.day[i])) continue; const S = SVi(i); if (S > cap) { const sc = cap / S; o.P[i] *= sc; if (!isNaN(o.Q[i])) o.Q[i] *= sc; n++; } }
    events.push({ month: `${Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}`, day: iso(sorted[0][0]), days: evDays.map((d) => iso(d[0])).sort(), peak: sorted[0][1], next: cap, ref, minutes: n * prof.interval });
  }
  return [o, { events, rule: `event = a day more than ${Math.round(thr * 100)}% and ${minAbs} ${unit || "kVA"} above the month's ${k}th-highest daily peak (up to ${k - 1} days); capped at the highest normal day`,
    assumption: "Isolated events are avoidable (operational control); energy in the clipped minutes is treated as eliminated." }];
};
M.reduce = function (prof, kw, sel) {
  const o = cloneProf(prof); const cal = calFields(prof); let saved = 0;
  for (let i = 0; i < o.P.length; i++) {
    const h = cal.hour[i], wd = cal.wd[i];
    const m = sel === "overnight" ? (h < 6 || h >= 22) : sel === "weekend" ? wd >= 5 : (wd >= 5 || h < 7 || h >= 18);
    if (!m) continue;
    const red = Math.min(kw, o.P[i] * 0.95); const r = o.P[i] > 0 ? (o.P[i] - red) / o.P[i] : 1;
    o.P[i] -= red; o.Q[i] *= r; saved += red * prof.interval / 60;
  }
  return [o, { kw, hours: sel, kwhEliminated: saved }];
};
M.chp = function (prof, kw) {
  const o = cloneProf(prof); let saved = 0;
  for (let i = 0; i < o.P.length; i++) { const red = Math.min(kw, Math.max(0, o.P[i]) * 0.95); o.P[i] -= red; saved += red * prof.interval / 60; }
  return [o, { kw, kwhEliminated: saved }];
};
M.battery = function (prof, pkw, ekwh, rte = 0.88, smin = 0.1, smax = 0.95, unit) {
  const o = cloneProf(prof); const cal = calFields(prof); const h = prof.interval / 60; const eff = Math.sqrt(rte);
  const lo0 = ekwh * smin, hi0 = ekwh * smax; let soc = hi0, tdis = 0, tch = 0; const months = [];
  for (const [m, idx] of [...groupsBy(cal.mon)].sort((a, b) => a[0] - b[0])) {
    const P = idx.map((i) => o.P[i]), Q = idx.map((i) => unit === "kW" || isNaN(o.Q[i]) ? 0 : o.Q[i]), S = P.map((p, k) => Math.hypot(p, Q[k]));
    const sim = (target) => {
      let s = soc; const nP = P.slice(); let dis = 0, ch = 0;
      for (let k = 0; k < P.length; k++) {
        if (S[k] > target) {
          if (Q[k] >= target) return null;
          const need = P[k] - Math.sqrt(target * target - Q[k] * Q[k]);
          const b = Math.min(need, pkw, (s - lo0) * eff / h);
          if (b < need - 1e-6) return null;
          s -= b * h / eff; nP[k] = P[k] - b; dis += b * h;
        } else {
          const head = Math.sqrt(Math.max(target * target - Q[k] * Q[k], 0)) - P[k];
          const c = Math.max(0, Math.min(pkw, head * 0.98, (hi0 - s) / (eff * h)));
          s += c * h * eff; nP[k] = P[k] + c; ch += c * h;
        }
      }
      return { nP, s, dis, ch };
    };
    const Smax = Math.max(...S);
    let lo = Math.max(Smax - pkw, Math.max(...Q), 0), hi = Smax, best = null;
    for (let it = 0; it < 22; it++) { const mid = (lo + hi) / 2; const r = sim(mid); if (r) { hi = mid; best = [mid, r]; } else lo = mid; }
    if (!best) best = [Smax, sim(Smax)];
    const [target, r] = best;
    idx.forEach((i, k) => (o.P[i] = r.nP[k])); soc = r.s; tdis += r.dis; tch += r.ch;
    months.push({ month: m, originalPeak: Smax, target, reduction: Smax - target });
  }
  return [o, { powerKw: pkw, energyKwh: ekwh, rte, months, dischargeKwh: tdis, lossesKwh: tch - tdis, cycles: tdis / (ekwh * (smax - smin)),
    assumption: "Perfect-foresight dispatch; real controllers without perfect forecasts achieve less." }];
};
/** Battery with a simple controller that does NOT know the future: each month it targets the previous month's
 *  original peak minus 90% of the battery's power (first month: the month's 90th-percentile demand), discharging above
 *  the target and recharging below it. Real results usually fall between this and the perfect-foresight bound. */
M.batteryCtl = function (prof, pkw, ekwh, rte = 0.88, smin = 0.1, smax = 0.95, unit) {
  const o = cloneProf(prof); const cal = calFields(prof); const h = prof.interval / 60; const eff = Math.sqrt(rte);
  const lo0 = ekwh * smin, hi0 = ekwh * smax; let soc = hi0, tdis = 0, tch = 0, prevPeak = null; const months = [];
  for (const [m, idx] of [...groupsBy(cal.mon)].sort((a, b) => a[0] - b[0])) {
    const Sv = (k) => SV(unit, o.P[k], unit === "kW" ? 0 : o.Q[k]);
    const orig = idx.map(Sv); const omax = Math.max(...orig);
    let target;
    if (prevPeak === null) { const srt = [...orig].sort((a, b) => a - b); target = srt[Math.floor(srt.length * 0.9)]; }
    else target = Math.max(prevPeak - 0.9 * pkw, 0);
    for (const i of idx) {
      const Q = unit === "kW" || isNaN(o.Q[i]) ? 0 : o.Q[i]; const S = Math.hypot(o.P[i], Q);
      if (S > target && Q < target) {
        const need = o.P[i] - Math.sqrt(target * target - Q * Q);
        const b = Math.max(0, Math.min(need, pkw, (soc - lo0) * eff / h)); soc -= b * h / eff; o.P[i] -= b; tdis += b * h;
      } else if (S < target - 0.1 * pkw) {
        const head = Math.sqrt(Math.max(target * target - Q * Q, 0)) - o.P[i] - 0.1 * pkw;
        const c = Math.max(0, Math.min(pkw, head, (hi0 - soc) / (eff * h))); soc += c * h * eff; o.P[i] += c; tch += c * h;
      }
    }
    const nmax = Math.max(...idx.map(Sv));
    months.push({ month: m, originalPeak: omax, target, achievedPeak: nmax, reduction: omax - nmax });
    prevPeak = omax;
  }
  return [o, { powerKw: pkw, energyKwh: ekwh, rte, months, dischargeKwh: tdis, lossesKwh: tch - tdis, controller: "previous-month target",
    assumption: "Simple controller without foresight: monthly target = previous month's original peak − 90% of battery power (first month: 90th-percentile demand). A tuned controller with forecasting may do better; perfect foresight is the upper bound." }];
};
/** PVWatts export (monthly or hourly CSV) → {kwdc, yields[12] kWh/kWp, hourly per-kWp kW (8760, standard time) or null}. */
C.parsePVWatts = function (rows) {
  const txt = (v) => String(v ?? "").trim();
  let kwdc = null; for (const r of rows) { const k = txt(r[0]).toLowerCase(); if (k.startsWith("dc system size")) { kwdc = num(r[1]); break; } }
  const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  const hi = rows.findIndex((r) => r.some((c) => /^month$/i.test(txt(c))) && r.some((c) => /^hour$/i.test(txt(c))));
  if (hi >= 0) {
    const H = rows[hi].map(txt); const cm = H.findIndex((c) => /^month$/i.test(c)), cd = H.findIndex((c) => /^day$/i.test(c)), ch = H.findIndex((c) => /^hour$/i.test(c));
    const ca = H.findIndex((c) => /ac system output/i.test(c)); if (ca < 0) throw new Error("PVWatts hourly file has no 'AC System Output' column.");
    const watts = /\(w\)/i.test(H[ca]); const hourly = new Float64Array(8760); const yields = Array(12).fill(0); let n = 0;
    const cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    for (const r of rows.slice(hi + 1)) {
      const mo = num(r[cm]), d = num(r[cd]), hr = num(r[ch]), v = num(r[ca]); if (!mo || !d || hr === null || v === null) continue;
      const kw = (watts ? v / 1000 : v) / (kwdc || 1); const ix = (cum[mo - 1] + d - 1) * 24 + hr; if (ix < 0 || ix >= 8760) continue;
      hourly[ix] = kw; yields[mo - 1] += kw; n++;
    }
    if (n < 8000) throw new Error(`PVWatts hourly file has only ${n} hourly rows.`);
    if (!kwdc) throw new Error("PVWatts file does not state the DC System Size (kW).");
    return { kwdc, yields, hourly, annual: yields.reduce((a, b) => a + b, 0) * kwdc, kind: "hourly" };
  }
  const yi = rows.findIndex((r) => r.some((c) => /ac system output/i.test(txt(c))));
  if (yi < 0) throw new Error("Not a PVWatts export (no 'AC System Output' column).");
  const ca = rows[yi].findIndex((c) => /ac system output/i.test(txt(c)));
  const yields = Array(12).fill(null);
  for (const r of rows.slice(yi + 1)) { const m = MONTHS.indexOf(txt(r[0]).toLowerCase()); if (m >= 0) yields[m] = num(r[ca]); }
  if (yields.some((y) => y === null)) throw new Error("PVWatts monthly file is missing some months.");
  if (!kwdc) throw new Error("PVWatts file does not state the DC System Size (kW).");
  return { kwdc, yields: yields.map((y) => y / kwdc), hourly: null, annual: yields.reduce((a, b) => a + b, 0), kind: "monthly" };
};
/** Aurora hourly production export (Design mode → Download → Production Data; format per the Drive doc "Solar Sizing &
 *  Analysis Engine — Architecture" s.4): columns row number, Month (Jan…Dec), Day, Hour, "Energy Production [kWh]";
 *  8,760 rows taken in order as hours of the year in Mountain Standard Time, hour-beginning (labels only checked).
 *  Aurora does not state kW DC in this file, so it must be entered. → {kwdc, yields kWh/kWp, hourly per-kWp kW}. */
C.parseAurora = function (rows, kwdc) {
  const txt = (v) => String(v ?? "").trim();
  const hi = rows.findIndex((r) => r.some((c) => /energy production/i.test(txt(c))));
  if (hi < 0) return null;
  if (!(kwdc > 0)) throw new Error("Aurora hourly file: enter the design's kW DC first (the file does not state it).");
  const H = rows[hi].map(txt), ce = H.findIndex((c) => /energy production/i.test(c)), cm = H.findIndex((c) => /^month$/i.test(c));
  const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const vals = [], mons = [];
  for (const r of rows.slice(hi + 1)) { const v = num(r[ce]); if (v === null || isNaN(v)) continue; vals.push(v); mons.push(cm >= 0 ? MON.indexOf(txt(r[cm]).slice(0, 3).toLowerCase()) : -1); }
  if (vals.length < 8760) throw new Error(`Aurora hourly file has ${vals.length} hourly values; 8,760 are needed.`);
  const cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365], hourly = new Float64Array(8760), yields = Array(12).fill(0);
  let labelMiss = 0;
  for (let i = 0; i < 8760; i++) { const m = cum.findIndex((c, k) => i < cum[k + 1] * 24); hourly[i] = vals[i] / kwdc; yields[m] += vals[i] / kwdc; if (mons[i] >= 0 && mons[i] !== m) labelMiss++; }
  const annual = vals.slice(0, 8760).reduce((a, b) => a + b, 0);
  return { kwdc, yields, hourly, annual, kind: "hourly", source: "aurora", labelMiss,
    note: `Aurora hourly export: ${Math.round(annual).toLocaleString()} kWh/yr for ${kwdc} kW DC (${Math.round(annual / kwdc).toLocaleString()} kWh/kWp). Values taken in order as MST hour-beginning; AC or DC output is not stated in the file.` };
};
/** Reference yields for the quick roof estimate: Solar YYC's own Aurora designs, 2026, read from Drive on 2026-10-23
 *  (quote PDFs and "Solar Export.xlsx"). Used only for ROUGH ESTIMATES before a design exists. */
C.SOLAR_REF = {
  retrieved: "2026-10-23",
  jobs: [
    { name: "Solar YYC job J1", kwp: 107.5, kwh: 109266, src: "Quoting.pdf (Apr 24 2026) and Solar Export.xlsx", monthly: [2339, 4090, 7558, 12229, 15601, 16269, 17483, 13653, 9395, 5750, 2975, 1924] },
    { name: "Solar YYC job J2", kwp: 228.8, kwh: 249068, src: "Solar Export.xlsx", monthly: [6034, 10965, 19993, 28737, 31909, 34813, 38312, 30784, 22347, 14363, 7369, 3442] },
    { name: "Solar YYC job J3", kwp: 123.9, kwh: 127867, src: "Solar Export.xlsx", monthly: [3121, 5211, 9797, 13779, 17746, 17440, 18741, 16491, 11970, 7422, 3616, 2533] },
    { name: "Commercial rooftop quote, case Q1", kwp: 78.12, kwh: 83034, src: "Installer quote, May 20 2026 (case Q1)" },
    { name: "Solar YYC job J4 (orientation not ideal)", kwp: 43.4, kwh: 41740, src: "Preliminary quote, job J4 (May 20 2026)" },
    { name: "Solar YYC job J5", kwp: 129.6, kwh: 133311, src: "Quote, job J5 (Apr 7 2026)" },
    { name: "Solar YYC job J6 (ballasted)", kwp: 874, kwh: 876230, src: "Example Proposal.pdf (May 15 2026)" }],
  // ASSUMED layout factors (team to calibrate against Aurora designs with a known roof area)
  moduleWPerM2: 230,       // a 620 W module of about 2.7 m² (JA Solar 620 W, as in the 2026 quotes)
  roofTypes: {
    flat_south: { label: "Flat / low-slope roof, ballasted, south-facing rows", usable: 0.70, cover: 0.55 },
    flat_ew: { label: "Flat / low-slope roof, ballasted, east-west rows", usable: 0.70, cover: 0.85 },
    pitched: { label: "Pitched roof, flush-mounted (area of the faces used)", usable: 0.75, cover: 0.90 },
    ground: { label: "Ground mount or carport (area available)", usable: 0.90, cover: 0.45 } } };
(() => { const R = C.SOLAR_REF, sy = R.jobs.map((j) => j.kwh / j.kwp).sort((a, b) => a - b);
  R.low = sy[0]; R.high = sy[sy.length - 1]; R.median = sy.length % 2 ? sy[(sy.length - 1) / 2] : (sy[sy.length / 2 - 1] + sy[sy.length / 2]) / 2;
  const m = R.jobs.filter((j) => j.monthly); R.shape = Array.from({ length: 12 }, (_, i) => m.reduce((a, j) => a + j.monthly[i] / j.monthly.reduce((x, y) => x + y, 0), 0) / m.length); })();
/* BC solar yield references (updated 2026-10-27). Solar YYC's Aurora designs are all Alberta roofs, so a BC site scales them by the
 * ratio of NRCan's PV potential (south-facing, latitude tilt) for the BC place to Calgary's, both from the same NRCan municipal table.
 * The ratio, not the NRCan absolute, is used: NRCan's latitude-tilt numbers sit well above low-tilt ballasted Aurora designs.
 * Table: NRCan "Photovoltaic potential and solar resource maps of Canada", municipal CSV (open.canada.ca dataset 8b434ac7…), copied from
 * the Source Cooperative mirror and saved to the project Drive folder (Oct 27, 2026). Checked against NRCan's own publication:
 * Victoria 1091 equal, Vancouver 1007 vs 1009 and Calgary 1291 vs 1292 in Pelland et al. 2006 (NRCan Table 1). */
C.SOLAR_REF_BC = {
  retrieved: "2026-10-27", calgary: 1291,
  places: {
    vancouver: { label: "Vancouver", nrcan: 1007, src: "NRCANMUN" }, victoria: { label: "Victoria", nrcan: 1091, src: "NRCANMUN" }, richmond: { label: "Richmond", nrcan: 1028, src: "NRCANMUN" }, surrey: { label: "Surrey", nrcan: 997, src: "NRCANMUN" },
    burnaby: { label: "Burnaby", nrcan: 990, src: "NRCANMUN" }, abbotsford: { label: "Abbotsford", nrcan: 997, src: "NRCANMUN" }, chilliwack: { label: "Chilliwack", nrcan: 989, src: "NRCANMUN" }, nanaimo: { label: "Nanaimo", nrcan: 1063, src: "NRCANMUN" },
    kelowna: { label: "Kelowna", nrcan: 1132, src: "NRCANMUN" }, vernon: { label: "Vernon", nrcan: 1131, src: "NRCANMUN" }, coldstream: { label: "Coldstream", nrcan: 1129, src: "NRCANMUN" }, armstrong: { label: "Armstrong", nrcan: 1128, src: "NRCANMUN" },
    peachland: { label: "Peachland", nrcan: 1134, src: "NRCANMUN" }, summerland: { label: "Summerland", nrcan: 1133, src: "NRCANMUN" }, penticton: { label: "Penticton", nrcan: 1133, src: "NRCANMUN" }, oliver: { label: "Oliver", nrcan: 1134, src: "NRCANMUN" },
    osoyoos: { label: "Osoyoos", nrcan: 1134, src: "NRCANMUN" }, keremeos: { label: "Keremeos", nrcan: 1133, src: "NRCANMUN" }, princeton: { label: "Princeton", nrcan: 1121, src: "NRCANMUN" }, kamloops: { label: "Kamloops", nrcan: 1156, src: "NRCANMUN" },
    merritt: { label: "Merritt", nrcan: 1138, src: "NRCANMUN" }, salmonarm: { label: "Salmon Arm", nrcan: 1123, src: "NRCANMUN" }, revelstoke: { label: "Revelstoke", nrcan: 1093, src: "NRCANMUN" }, golden: { label: "Golden", nrcan: 1176, src: "NRCANMUN" },
    nelson: { label: "Nelson", nrcan: 1116, src: "NRCANMUN" }, castlegar: { label: "Castlegar", nrcan: 1110, src: "NRCANMUN" }, trail: { label: "Trail", nrcan: 1120, src: "NRCANMUN" }, rossland: { label: "Rossland", nrcan: 1087, src: "NRCANMUN" },
    grandforks: { label: "Grand Forks", nrcan: 1117, src: "NRCANMUN" }, creston: { label: "Creston", nrcan: 1165, src: "NRCANMUN" }, cranbrook: { label: "Cranbrook", nrcan: 1217, src: "NRCANMUN" }, kimberley: { label: "Kimberley", nrcan: 1205, src: "NRCANMUN" },
    fernie: { label: "Fernie", nrcan: 1234, src: "NRCANMUN" }, invermere: { label: "Invermere", nrcan: 1216, src: "NRCANMUN" }, princegeorge: { label: "Prince George", nrcan: 1056, src: "NRCANMUN" }, williamslake: { label: "Williams Lake", nrcan: 1123, src: "NRCANMUN" },
    quesnel: { label: "Quesnel", nrcan: 1083, src: "NRCANMUN" }, fortstjohn: { label: "Fort St. John", nrcan: 1165, src: "NRCANMUN" }, dawsoncreek: { label: "Dawson Creek", nrcan: 1170, src: "NRCANMUN" }, smithers: { label: "Smithers", nrcan: 971, src: "NRCANMUN" },
    terrace: { label: "Terrace", nrcan: 880, src: "NRCANMUN" }, princerupert: { label: "Prince Rupert", nrcan: 789, src: "NRCANMUN" } },
  sources: {
    NRCANMUN: { title: "NRCan Photovoltaic potential and solar resource maps of Canada — municipal table (Canada_municipality_photovoltaic-potential.csv, 365 BC municipalities; annual kWh/kWp, south-facing, latitude tilt). File via the Source Cooperative mirror of the open.canada.ca dataset; spot-checked against NRCan's 2006 paper (Victoria 1091 = 1091, Vancouver 1007 vs 1009, Calgary 1291 vs 1292)", url: "https://open.canada.ca/data/en/dataset/8b434ac7-aedb-4698-90df-ba77424a551f", status: "CONFIRMED (NRCan table)" },
    NRCAN06: { title: "Pelland et al., The Development of Photovoltaic Resource Maps for Canada (NRCan CanmetENERGY, SESCI 2006), Table 1: yearly PV potential, latitude tilt, kWh/kW (Calgary 1292, Vancouver 1009, Victoria 1091) — used to check the municipal table", url: "https://natural-resources.canada.ca/sites/nrcan/files/canmetenergy/files/pubs/2006-046_OP-J_411-SOLRES_PV+map.pdf", status: "CONFIRMED" },
    MAP: { title: "NRCan Photovoltaic potential and solar resource maps of Canada (web map and municipal lookup, ~3,500 municipalities)", url: "https://natural-resources.canada.ca/energy-sources/renewable-energy/photovoltaic-potential-solar-resource-maps-canada" } },
  missing: "Towns not in this list (including West Kelowna, which NRCan's table does not list separately) are not loaded." };
/** Yield factor for a place: NRCan PV potential of the place ÷ Calgary's (1 for Alberta / no place). An entered NRCan value overrides. */
C.yieldFactor = function (place, nrcanEntered) {
  const B = C.SOLAR_REF_BC, v = nrcanEntered > 0 ? +nrcanEntered : place && B.places[place] ? B.places[place].nrcan : null;
  if (!v) return { f: 1, note: "" };
  const lab = nrcanEntered > 0 ? `entered NRCan PV potential ${v}` : `${B.places[place].label} NRCan PV potential ${v}`;
  return { f: v / B.calgary, note: `Scaled for BC: ${lab} ÷ Calgary ${B.calgary} kWh/kW (NRCan, latitude tilt) = ×${(v / B.calgary).toFixed(3)} on the Alberta Aurora yields. ESTIMATED until an Aurora design for the BC site exists.` };
};
/** Source checks for solar design values read from a quote or Aurora report (Felix's source-confirmation rule):
 *  modules × W = kW DC, Σ monthly = annual, yield inside the reference range, cost/W against the quote curve. */
C.designChecks = function (d) {
  const out = [], ok = (x) => x !== null && x !== undefined && x !== "" && !isNaN(x);
  if (ok(d.module_count) && ok(d.module_watts) && ok(d.kw_dc)) { const k = d.module_count * d.module_watts / 1000;
    out.push(Math.abs(k - d.kw_dc) <= Math.max(0.05, 0.01 * d.kw_dc) ? ["good", `${d.module_count} modules × ${d.module_watts} W = ${k.toFixed(2)} kW DC, matching the printed ${d.kw_dc} kW.`] : ["warn", `${d.module_count} modules × ${d.module_watts} W = ${k.toFixed(2)} kW DC, but the document says ${d.kw_dc} kW.`]); }
  if (Array.isArray(d.monthly_kwh) && d.monthly_kwh.length === 12 && d.monthly_kwh.every(ok) && ok(d.annual_kwh)) { const s = d.monthly_kwh.reduce((a, b) => a + +b, 0);
    out.push(Math.abs(s - d.annual_kwh) <= Math.max(2, 0.002 * d.annual_kwh) ? ["good", `The 12 monthly values add up to the annual ${Math.round(d.annual_kwh).toLocaleString()} kWh.`] : ["warn", `The 12 monthly values add up to ${Math.round(s).toLocaleString()} kWh, not the printed ${Math.round(d.annual_kwh).toLocaleString()} kWh.`]); }
  if (ok(d.annual_kwh) && ok(d.kw_dc) && d.kw_dc > 0) { const y = d.annual_kwh / d.kw_dc, R = C.SOLAR_REF;
    out.push(y >= R.low * 0.9 && y <= R.high * 1.1 ? ["good", `${Math.round(y)} kWh/kWp is in line with Solar YYC's 2026 Aurora designs (${Math.round(R.low)}–${Math.round(R.high)}).`] : ["warn", `${Math.round(y)} kWh/kWp is outside Solar YYC's 2026 Aurora designs (${Math.round(R.low)}–${Math.round(R.high)}); check the kW and kWh were read correctly.`]); }
  if (ok(d.installed_cost) && ok(d.kw_dc) && d.kw_dc > 0 && C.SOLAR_COST) { const c = (C.solarCurveEstimate || C.solarCostEstimate)(+d.kw_dc), dev = d.installed_cost / c - 1;
    out.push([Math.abs(dev) <= 0.15 ? "good" : "warn", `Installed cost $${(d.installed_cost / d.kw_dc / 1000).toFixed(2)}/W is ${Math.abs(Math.round(dev * 100))}% ${dev >= 0 ? "above" : "below"} the 2026 quote curve ($${(c / d.kw_dc / 1000).toFixed(2)}/W at this size).`]); }
  if (ok(d.kw_ac) && ok(d.kw_dc) && d.kw_ac > 0) { const r = d.kw_dc / d.kw_ac; if (r < 0.9 || r > 1.6) out.push(["warn", `DC/AC ratio ${r.toFixed(2)} is unusual; check the inverter kW AC (it sets the 150 kW micro-generation line).`]); }
  return out;
};
/** Quick roof estimate (ROUGH, before a design): kW DC = area m² × usable share × module coverage × module W/m²;
 *  production = kW DC × the median specific yield of the reference designs, split by their average monthly shape;
 *  low/high from the lowest and highest reference yields. Not a design: shading, structure, setbacks and layout are not checked. */
C.quickSolar = function ({ roofType = "flat_south", area, unit = "ft2", usable, cover, wPerM2, place, nrcan }) {
  const R0 = C.SOLAR_REF, t = R0.roofTypes[roofType]; if (!t) throw new Error("Unknown roof type.");
  const yf = C.yieldFactor(place, nrcan), R = { ...R0, median: R0.median * yf.f, low: R0.low * yf.f, high: R0.high * yf.f };
  if (!(area > 0)) throw new Error("Enter the roof (or ground) area.");
  const m2 = unit === "m2" ? +area : +area * 0.09290304;
  const u = usable > 0 ? +usable : t.usable, c = cover > 0 ? +cover : t.cover, w = wPerM2 > 0 ? +wPerM2 : R.moduleWPerM2;
  const kwp = m2 * u * c * w / 1000;
  return { roofType, label: t.label, m2, usable: u, cover: c, wPerM2: w, kwp, yieldMid: R.median, yieldLow: R.low, yieldHigh: R.high,
    annual: kwp * R.median, low: kwp * R.low, high: kwp * R.high, yields: R.shape.map((f) => f * R.median),
    assumed: { usable: !(usable > 0), cover: !(cover > 0), wPerM2: !(wPerM2 > 0) },
    note: `ROUGH ESTIMATE (not a design): ${Math.round(m2).toLocaleString()} m² × ${Math.round(u * 100)}% usable × ${Math.round(c * 100)}% module coverage × ${w} W/m² = ${kwp.toFixed(1)} kW DC; `
      + `${Math.round(R.median).toLocaleString()} kWh/kWp (median of ${R.jobs.length} Solar YYC Aurora designs, 2026; range ${Math.round(R.low).toLocaleString()}–${Math.round(R.high).toLocaleString()}), monthly split from ${R.jobs.filter((j) => j.monthly).length} of them. Layout factors ASSUMED; shading, structure and fire setbacks not checked.${yf.note ? " " + yf.note : ""}`, place: place || null, yieldFactor: yf.f };
};
/* Solar finance and micro-generation defaults from the team's Drive doc "02 Method and defaults", version 1.1
   (2026-10-20): the case A proposal's method (Sept 2026), also used by the solaryyc-energy-assessment
   skill's solar_value.py. Change these only when that doc changes, and bump `source`. Every one is ASSUMED. */
C.SOLAR_METHOD = {
  source: "02 Method and defaults v1.2 (2026-10-22)",
  esc: 0.025,            // escalation of savings, per year
  years: 25,             // term
  itcRate: 0.30,         // Clean Technology Investment Tax Credit, % of solar cost only; eligibility confirmed by the customer's tax advisor
  ccaFirst: 1.00,        // CCA: 100% of (solar cost − credit) in year 1: Class 43.1 clean energy equipment available for use 2025-2029, Bill C-15 (tabled Dec 2025); 75% 2030-31, 55% 2032-33 ...
  ccaRate: 0.30,         // ... then 30% of the remaining balance each year
  taxRate: 0.23,         // customer's own rate if known
  degr: 0,               // 02 has no module degradation; the case A cash flows have none
  carbonPrice: 30,       // $/t CO2e, 02 v1.2 (before the aggregator's commission)
  gridFactor: { year: 2026, t_per_mwh: 0.4303 },   // Alberta grid displacement factor, 02 v1.2 (declines each year)
  carbonBenchmarkKwh: 100000,
  largeKwAc: 150,        // Micro-Generation Regulation s.7(5): from 150 kW, exports earn pool price per interval
  maxKwAc: 5000,         // nameplate at most 5 MW (or the service rating, whichever is lower)
  autoShare: 0.30,       // ASSUMED starter system when no design is entered: production ≈ 30% of yearly use
  quickDcac: 1.3,        // ASSUMED DC/AC ratio for the quick roof estimate (same as the new-building tool default); replaced by the design's kW AC
  loadMatch: 0.5,        // step 6b (PROPOSAL, to confirm with Felix): on 15-minute data the starter system is the largest size at which at
                         // least this share of each added kWh is used on site; above it most extra production is exported
};
/** Step 6b: starter solar size matched to the site's own load (15-minute data only). Production scales with size, so one
 *  run of the production model gives each size's own-use and export over the trailing year. Sizes are steps of 5% of the
 *  size whose production equals yearly use, up to the 150 kW AC line. The chosen size is the largest whose last step
 *  still has at least SOLAR_METHOD.loadMatch of its added production used on site. Production shape: monthly team yields
 *  spread on a clear-sky day (or an imported hourly file), so the own-use share is ASSUMED. */
C.solarLoadMatch = function (sd, yields, cap, perKwp) {
  if (!sd.prof || !sd.ttm || !sd.ttm.length || !(perKwp > 0)) return null;
  const M0 = C.SOLAR_METHOD, [o] = M.solar(sd.prof, 1, yields, null), cal = calFields(sd.prof), s0 = sd.ttm[0].start, h = sd.prof.interval / 60;
  const ix = []; for (let i = 0; i < o.prod.length; i++) if (cal.day[i] >= s0) ix.push(i);
  const P = sd.prof.P, use = ix.reduce((a, i) => a + P[i] * h, 0), full = use / perKwp; if (!(full > 0)) return null;
  const at = (k) => { let pr = 0, ex = 0; for (const i of ix) { const g = k * o.prod[i]; pr += g * h; ex += Math.max(g - P[i], 0) * h; } return { kwp: k, production: pr, exported: ex, used: pr - ex }; };
  const rows = []; for (let f = 0.05; f <= 1.0001; f += 0.05) { const k = Math.round(Math.min(full * f, cap) * 10) / 10; if (k > 0 && !rows.some((r) => r.kwp === k)) rows.push(at(k)); }
  let pick = rows[0];
  rows.forEach((r, j) => { const pv = j ? rows[j - 1] : { production: 0, used: 0 }; r.marginal = r.production > pv.production ? (r.used - pv.used) / (r.production - pv.production) : 0;
    r.selfShare = r.production ? r.used / r.production : 0; r.pctOfUse = r.production / use; if (j === 0 || (r.marginal >= M0.loadMatch && pick === rows[j - 1])) pick = r; });
  return { rows, pick, useKwh: use, rule: `largest size at which at least ${Math.round(M0.loadMatch * 100)}% of each added kWh is used on site (proposal)`, capped: rows.some((r) => r.kwp >= cap) };
};
/* Combined heat and power (CHP, "cogen") screening defaults — added 2026-10-27, every value ASSUMED until a vendor quote and the
 * site's gas bills replace it. Sources checked Oct 27 2026: AECO futures avg C$1.62/GJ 2026, C$2.31/GJ 2027 (CAPP, Natural Gas Market
 * Fundamentals, Apr 17 2026); Direct Energy regulated gas Oct 2026 $1.458/GJ; ATCO Gas North Mid Use delivery $1.062/GJ + $1.899/day
 * (2025) and Rider T $1.289/GJ (Jan 2026); federal fuel charge removed Apr 1 2025; reciprocating-engine CHP installed US$1,433–2,900/kW
 * and O&M US$0.018/kWh (Maryland Energy Administration CHP Resource Guide 2023); Alberta micro-generation emissions test 418 kg/MWh of
 * electricity and/or useful heat (alberta.ca/micro-generation). */
C.CHP = { gasPerGJ: 4.5, heatRate: 10.9, heatPerMWh: 4.9, boilerEff: 0.85, om: 0.025, costPerKw: 3000, avail: 0.92, minKw: 25, maxKw: 1000, life: 20 };
/** 25-year solar cash flow (02 Method and defaults): utility savings escalate each year (and degrade if a degradation is
 *  entered), less O&M; the tax credit (itcRate × itcBase) arrives in year 1; CCA tax savings = taxRate × CCA, with CCA
 *  ccaFirst of (itcBase − credit) in year 1, then ccaRate of the remaining balance. Capex at year 0.
 *  Simple payback = capex ÷ year-1 net savings (before tax effects); effective payback = the year cumulative cash flow
 *  turns positive, interpolated. With no degradation and no O&M this equals solar_value.py's cash_flows(). */
C.solarFinance = function ({ annual1, capex, om = 0, years = C.SOLAR_METHOD.years, degr = C.SOLAR_METHOD.degr, esc = C.SOLAR_METHOD.esc,
  itcRate = C.SOLAR_METHOD.itcRate, itcBase = capex, ccaFirst = C.SOLAR_METHOD.ccaFirst, ccaRate = C.SOLAR_METHOD.ccaRate, taxRate = C.SOLAR_METHOD.taxRate }) {
  capex = capex || 0; itcBase = itcBase || 0;
  const credit = itcRate * itcBase; let bal = itcBase - credit;
  const flows = [-capex], rows = []; let cum = -capex, effPayback = null;
  for (let y = 1; y <= years; y++) {
    const savings = annual1 * Math.pow(1 - degr, y - 1) * Math.pow(1 + esc, y - 1);
    const cca = (y === 1 ? ccaFirst : ccaRate) * bal; bal -= cca;
    const f = savings - om + (y === 1 ? credit : 0) + cca * taxRate; flows.push(f);
    rows.push({ year: y, savings, om, credit: y === 1 ? credit : 0, cca, ccaTax: cca * taxRate, flow: f });
    const prev = cum; cum += f; if (effPayback === null && cum >= 0) effPayback = y - 1 + (f ? -prev / f : 0);
  }
  const payback = capex && annual1 - om > 0 ? capex / (annual1 - om) : null;
  let irr = null;
  if (capex > 0 && flows.slice(1).reduce((a, b) => a + b, 0) > capex) {
    let lo = -0.99, hi = 1;
    const npv = (r) => flows.reduce((a, f, t) => a + f / Math.pow(1 + r, t), 0);
    for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (npv(mid) > 0) lo = mid; else hi = mid; }
    irr = (lo + hi) / 2;
  }
  const per100k = capex ? (annual1 - om) / capex * 100000 : null;
  return { flows, rows, payback, effPayback, per100k, cumulative: cum, irr, years, degr, esc, itcRate, credit, ccaFirst, ccaRate, taxRate, om, source: C.SOLAR_METHOD.source };
};
/** 02 v1.2 "What Solar Could Return in Year 1": tax credit + year-1 CCA saving as a share of install cost
 *  (ITC + 50% × (1 − ITC) × tax rate), and carbon credits for a 100,000 kWh/yr benchmark. */
C.solarYear1Returns = (fo) => {
  const d = C.SOLAR_METHOD, f = fo || C.solarFinanceOpts({});
  const ccaPct = f.ccaFirst * (1 - f.itcRate) * f.taxRate;
  return { itcPct: f.itcRate, ccaPct, taxPct: f.itcRate + ccaPct, taxRate: f.taxRate,
    carbon: { kwh: d.carbonBenchmarkKwh, tonnes: d.carbonBenchmarkKwh / 1000 * d.gridFactor.t_per_mwh, value: d.carbonBenchmarkKwh / 1000 * d.gridFactor.t_per_mwh * d.carbonPrice, price: d.carbonPrice, factor: d.gridFactor } };
};
/** AESO Annual Market Statistics, latest full year (02 v1.2): pool price averages in $/MWh. On-peak is 7 a.m.–11 p.m. every day. */
C.AESO_POOL = { year: 2025, avg: 43.68, onPeak: 52.15, offPeak: 26.74, source: "AESO Annual Market Statistics (aeso.ca), via 02 Method and defaults v1.2" };
/** Solar Club (UTILITYnet, sold through community energy marketers): one rate on both imports and exports in a billing
 *  period, HI or LO, switchable once per billing cycle. Retrieved 2026-10-23 from two official pages that agree; NOT yet checked
 *  by a reviewer (tick the rows in Tariff database). Retail offers, not tariffs: they change without notice. */
/* SHARED RATES v2026-11-09 — this block is the single source for Solar Club figures used by this tool AND the Solar Payback
 * Builder (its RATES block carries the same version stamp). Change the figures here first, then update the Payback Builder
 * in the same step and bump the version in both. */
/* City of Calgary Local Access Fee on ENMAX bills: a flat amount per kWh delivered since January 1, 2025 (no longer tied to the energy
 * price). calgary.ca/LAF, read 2026-11-24. An invoice's own LAF figures, when entered on the site, replace it. */
C.CALGARY_LAF = { rate: 0.015507, src: "calgary.ca/LAF (read 2026-11-24)", note: "Flat $0.015507/kWh on kWh delivered, in effect since Jan 1, 2025; capped by the AUC at 20% of distribution tariff charges." };
C.SOLAR_CLUB = { version: "2026-11-09", hi: 0.40, lo: 0.0545, cashBack: 0.03, loTerm: "see marketer offer", expires: "not stated on current pages", variable: "market price + 0.67¢/kWh + prudential",
  adminMonth: 8.85, retrieved: "2026-11-09", checked: "2026-12-17", maxKwAc: 150, hiMonths: [2, 3, 4, 5, 6, 7, 8, 9],
  rows: [
    { id: "solarclub_hi", name: "Solar Club HI rate (imports and exports)", rate: "0.4000", unit: "$/kWh", src: "solarclub.ca home page (post dated 2026-10-30: HI 40.00¢); solarclub.ca/energy-marketer/spotpower/ (HI 40.00¢), both retrieved 2026-11-09; re-confirmed on both pages 2026-12-17" },
    { id: "solarclub_lo", name: "Solar Club LO rate (imports and exports)", rate: "0.0545", unit: "$/kWh", src: "solarclub.ca home page (2026-10-30: LO 5.45¢); solarclub.ca/energy-marketer/spotpower/ (LO 5.45¢, pre-solar 5.45¢), both retrieved 2026-11-09" },
    { id: "solarclub_cashback", name: "Cash back on electricity imports, paid annually (HI rate months only per FAQ)", rate: "3%", unit: "of import cost", src: "solarclub.ca home page (2026-10-30); solarclub.ca/faq (updated 2026-10-02)" },
    { id: "solarclub_admin", name: "Retailer admin fee (Park Power example, 2026-10-19; varies by marketer; page unreachable 2026-11-09)", rate: "8.85", unit: "$/site/month", src: "secure.parkpower.ca rates page dated 2026-10-19" },
    { id: "solarclub_rules", name: "Rules: same rate on imports and exports; switch once per billing cycle; small micro-generator under 150 kW on a bidirectional cumulative meter", rate: "—", unit: "", src: "solarclub.ca/faq" }],
  conflicts: ["Previous check (2026-10-23) found HI 35.00¢ / LO 5.90¢ (2-year, expires Dec 2028) on spotpower and parkpower pages. Both solarclub.ca pages now show 40.00¢ / 5.45¢ (2026-10-30 post), so the rates changed in late October 2026; the Park Power page could not be reached to confirm the LO term.",
    "solarclub.ca 'guaranteed best rates' page dated 2024-03-01 (HI 30.00¢, LO 11.45¢, admin $7.23/month): stale, not used."] };
/** Finance inputs for a solar scenario: the user's entries, else the 02 defaults. */
C.solarFinanceOpts = (so) => {
  const d = C.SOLAR_METHOD, v = (x, dflt) => x === null || x === undefined || x === "" || isNaN(x) ? dflt : +x;
  return { years: d.years, esc: v(so.esc, d.esc), degr: v(so.degr, d.degr), itcRate: v(so.itcRate, d.itcRate), taxRate: v(so.taxRate, d.taxRate), ccaFirst: d.ccaFirst, ccaRate: d.ccaRate };
};
M.solar = function (prof, kwp, yields, hourly) {
  const o = cloneProf(prof); const cal = calFields(prof); const iv = prof.interval; const n = o.P.length;
  const shape = new Float64Array(n); const lat = 51.0447 * Math.PI / 180, lon = -114.0719;
  for (let i = 0; i < n; i++) {
    const t = new Date(prof.u[i] + iv * 30000);
    const doy = Math.floor((Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY) + 1;
    const hr = t.getUTCHours() + t.getUTCMinutes() / 60;
    const g = 2 * Math.PI / 365 * (doy - 1 + (hr - 12) / 24);
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const ha = ((hr * 60 + eqt + 4 * lon) / 4 - 180) * Math.PI / 180;
    shape[i] = Math.max(0, Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha));
  }
  const prod = new Float64Array(n);
  if (hourly) {
    const cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    for (let i = 0; i < n; i++) { const t = new Date(prof.u[i] + iv * 30000 - 7 * HOUR); const ix = (cum[t.getUTCMonth()] + Math.min(t.getUTCDate(), t.getUTCMonth() === 1 ? 28 : 31) - 1) * 24 + t.getUTCHours();
      prod[i] = (hourly[ix] || 0) * kwp; }
  } else for (const [m, idx] of groupsBy(cal.mon)) {
    let es = 0; for (const i of idx) es += shape[i] * iv / 60;
    const target = kwp * yields[m % 12];
    if (es > 0) for (const i of idx) prod[i] = shape[i] / es * target;
  }
  const peaks = [];   // each month's highest-demand interval and the modelled solar at that moment
  for (const [m, idx] of groupsBy(cal.mon)) {
    let bi = -1, bs = -1; for (const i of idx) { const s = isNaN(prof.Q[i]) ? prof.P[i] : Math.hypot(prof.P[i], prof.Q[i]); if (s > bs) { bs = s; bi = i; } }
    if (bi >= 0) peaks.push({ mon: m, at: new Date(prof.l[bi]).toISOString().slice(0, 16).replace("T", " "), peak: bs, solarKw: prod[bi] });
  }
  o.exp = new Array(n).fill(0); o.prod = prod; let tot = 0, ex = 0;
  for (let i = 0; i < n; i++) { const net = o.P[i] - prod[i]; o.P[i] = Math.max(net, 0); o.exp[i] = Math.max(-net, 0); tot += prod[i] * iv / 60; ex += o.exp[i] * iv / 60; }
  return [o, { kwp, productionKwh: tot, exportedKwh: ex, selfRatio: tot ? (tot - ex) / tot : 0, peaks,
    assumption: hourly ? "Hourly production from the imported PVWatts file (typical-year weather, standard time), scaled to the system size." : "Monthly production totals are user inputs; the intra-day shape is a clear-sky approximation for Calgary (no cloud variability), so demand effects are optimistic." }];
};
C.M = M;

/* ------------------------------------------------------------- site analysis */
C.buildSiteData = function (site) {
  const sd = { site, files: site.files || [], errors: [], dataType: null, prof: null, basis: "unknown", periods: [], hist: [], ttm: [], info: {} };
  sd.engine = C.engineAvailable(site.wsp);
  const ints = sd.files.filter((f) => f.dataType === "interval"), bills = sd.files.filter((f) => f.dataType === "billing_period");
  if (!sd.files.length) { sd.errors.push("No HUF uploaded for this site."); return sd; }
  sd.huf = sd.files.filter((f) => f.huf).map((f) => ({ file: f.name, ...f.huf }));
  try {
    if (ints.length) {
      const iv = ints[0].interval;
      if (ints.some((f) => f.interval !== iv)) sd.errors.push("Interval files with different interval lengths; only the first file's interval length is used.");
      let rows = []; ints.filter((f) => f.interval === iv).forEach((f) => (rows = rows.concat(f.rows)));
      rows = filterSite(rows, site).sort((a, b) => a.u - b.u);
      let { prof, basis } = preparePQ(rows, iv, site);
      // A Rule 010 HUF whose metered-demand records (code 4080) equal the highest interval in every period confirms the interval demand.
      const chk = sd.huf.flatMap((h) => (h.checks || []).filter((c) => c.demandOk !== null));
      const allOk = (uom) => { const c = chk.filter((x) => x.meteredUom === uom); return c.length > 0 && c.every((x) => x.demandOk); };
      let kwBasis = site.demandConfirmed && iv === 15 ? "derived_interval_confirmed" : iv >= 60 ? "derived_hourly" : "derived_interval";
      if (allOk("KW")) kwBasis = "huf_matched";
      if (allOk("KVA") && basis !== "unknown" && basis !== "assumed_pf") basis = "huf_matched";
      sd.dataType = "interval"; sd.prof = prof; sd.basis = basis; sd.kwBasis = kwBasis;
      // Billing periods: the WSP's own usage periods in the HUF (Rule 010: they match tariff billing), then verified invoice read dates, else calendar months.
      let bounds = [];
      if (site.periodSource !== "calendar") {
        const inv = (site.invoices || []).filter((v) => v.verified && v.start && v.end).map((v) => ({ start: dayOf(v.start), end: dayOf(v.end) + (v.inclusive === false ? 0 : 1), source: "invoice" }));
        const wsp = sd.huf.flatMap((h) => (h.usage || []).map((u) => ({ start: dayOf(u.start), end: dayOf(u.endInclusive) + 1, source: "wsp" })));
        bounds = [...wsp, ...inv.filter((v) => !wsp.some((w) => w.start < v.end && v.start < w.end))];
      }
      sd.bounds = bounds;
      const r = intervalToPeriods(prof, basis, kwBasis, bounds); sd.periods = r.periods; sd.hist = r.hist;
      if (bills.length) sd.errors.push("Both interval and billing-period files exist; the interval data is used.");
    } else {
      let rows = []; bills.forEach((f) => (rows = rows.concat(f.rows)));
      const seen = new Set(); rows = filterSite(rows, site).filter((r) => { const k = r.start + "|" + r.end; if (seen.has(k)) return false; seen.add(k); return true; });
      sd.dataType = "billing_period";
      const r = billingToPeriods(rows, site); sd.periods = r.periods; sd.hist = r.hist;
      sd.basis = sd.periods.length ? sd.periods[sd.periods.length - 1].kvaBasis : "unknown";
    }
  } catch (e) { sd.errors.push(e.message); return sd; }
  const t = trailing12(sd.periods); sd.ttm = t.ttm; sd.info = t.info;
  return sd;
};

function monthly(periods) {
  return periods.map((p) => ({ start: iso(p.start), label: `${iso(p.start)} → ${iso(p.end - 1)}`, days: p.end - p.start, kwh: p.kwh, on: p.on, off: p.off,
    kw: p.kw, kva: p.kva, basis: p.kvaBasis, lf: p.kwh && p.kw ? p.kwh / (p.kw * (p.end - p.start) * 24) : null,
    pf: p.kw && p.kva ? p.kw / p.kva : null, coverage: p.coverage, period: p.basisP }));
}
function consumption(sd) {
  const t = sd.ttm; if (!t.length) return {};
  const kwh = t.reduce((a, p) => a + (p.kwh || 0), 0), days = sd.info.days;
  const kws = t.map((p) => p.kw).filter((x) => x), kvas = t.map((p) => p.kva).filter((x) => x);
  const o = { ttmKwh: kwh, annualKwh: kwh * 365 / days, isFullYear: sd.info.isFullYear, days, start: sd.info.start, end: sd.info.endInclusive,
    peakKw: kws.length ? Math.max(...kws) : null, peakKva: kvas.length ? Math.max(...kvas) : null,
    avgPeakKva: kvas.length ? kvas.reduce((a, b) => a + b, 0) / kvas.length : null,
    lf: kws.length ? kwh / (Math.max(...kws) * days * 24) : null };
  const prior = sd.periods.filter((p) => p.coverage >= 0.9 && p.end <= t[0].start && t[0].start - p.start <= 366);
  const pd = prior.reduce((a, p) => a + (p.end - p.start), 0);
  if (pd >= 330) { o.priorAnnualKwh = prior.reduce((a, p) => a + p.kwh, 0) * 365 / pd; o.yoy = (o.annualKwh - o.priorAnnualKwh) / o.priorAnnualKwh * 100; }
  return o;
}
function profileStats(sd) {
  const prof = sd.prof; if (!prof || !sd.ttm.length) return null;
  const cal = calFields(prof); const s = sd.ttm[0].start, e = sd.ttm[sd.ttm.length - 1].end; const h = prof.interval / 60;
  const idx = []; for (let i = 0; i < prof.l.length; i++) if (cal.day[i] >= s && cal.day[i] < e) idx.push(i);
  if (!idx.length) return null;
  const wk = Array(24).fill(0), wkn = Array(24).fill(0), we = Array(24).fill(0), wen = Array(24).fill(0); const night = [];
  let total = 0, weekend = 0, peak = 0;
  for (const i of idx) {
    const P = prof.P[i]; total += P * h; peak = Math.max(peak, P);
    if (cal.wd[i] < 5) { wk[cal.hour[i]] += P; wkn[cal.hour[i]]++; } else { we[cal.hour[i]] += P; wen[cal.hour[i]]++; weekend += P * h; }
    if (cal.hour[i] < 5) night.push(P);
  }
  const wkA = wk.map((v, i) => wkn[i] ? v / wkn[i] : null), weA = we.map((v, i) => wen[i] ? v / wen[i] : null);
  night.sort((a, b) => a - b); const base = night.length ? night[Math.floor(night.length * 0.1)] : 0;
  const valid = wkA.filter((x) => x !== null); const thr = base + 0.5 * (Math.max(...valid) - base);
  const ops = wkA.map((v, i) => v !== null && v > thr ? i : null).filter((x) => x !== null);
  const os = ops.length ? Math.min(...ops) : 7, oe = ops.length ? Math.max(...ops) + 1 : 18;
  let after = 0; for (const i of idx) if (!(cal.wd[i] < 5 && cal.hour[i] >= os && cal.hour[i] < oe)) after += prof.P[i] * h;
  const hasQ = !isNaN(prof.Q[idx[0]]);
  const vals = idx.map((i) => hasQ ? Math.hypot(prof.P[i], prof.Q[i]) : prof.P[i]).sort((a, b) => b - a);
  const ldc = vals.filter((_, k) => k % Math.max(1, Math.floor(vals.length / 400)) === 0);
  const months = groupsBy(idx.map((i) => cal.mon[i]));
  const conc = [];
  for (const [m, ks] of months) {
    const ii = ks.map((k) => idx[k]); const S = ii.map((i) => hasQ ? Math.hypot(prof.P[i], prof.Q[i]) : prof.P[i]); const mx = Math.max(...S);
    let mins = 0; const days = new Set(); S.forEach((v, k) => { if (v >= 0.9 * mx) { mins += prof.interval; days.add(cal.day[ii[k]]); } });
    conc.push({ month: `${Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}`, minutes: mins, days: days.size });
  }
  return { interval: prof.interval, baseKw: base, peakKw: peak, baseShare: base * idx.length * h / total, ops: `Mon–Fri ${String(os).padStart(2, "0")}:00–${String(oe).padStart(2, "0")}:00`,
    afterShare: after / total, weekendShare: weekend / total, totalKwh: total, wk: wkA, we: weA, ldc, ldcUnit: hasQ ? "kVA" : "kW", conc };
}
function observations(pr) {
  const o = []; if (!pr) return o;
  if (pr.baseKw / pr.peakKw > 0.35) o.push({ sel: "overnight", measured: `Overnight baseload is ${pr.baseKw.toFixed(0)} kW (${Math.round(pr.baseKw / pr.peakKw * 100)}% of peak kW) and accounts for about ${Math.round(pr.baseShare * 100)}% of annual energy.`,
    hypothesis: "Some equipment (HVAC, compressors, lighting, process loads) may run outside operating hours. Requires a customer walk-through to confirm." });
  if (pr.weekendShare > 0.22) o.push({ sel: "weekend", measured: `Weekend consumption is ${Math.round(pr.weekendShare * 100)}% of total energy.`,
    hypothesis: "Weekend operations or equipment left on. Confirm the customer's weekend schedule." });
  if (pr.afterShare > 0.45) o.push({ sel: "after_hours", measured: `${Math.round(pr.afterShare * 100)}% of energy is used outside the inferred operating hours (${pr.ops}).`,
    hypothesis: "Scheduling controls (HVAC setbacks, lighting, process timers) may be absent or overridden. Confirm the hours with the customer." });
  const short = pr.conc.filter((c) => c.minutes && c.minutes <= 60);
  if (short.length) o.push({ sel: "peaks", measured: `In ${short.length} month(s) the monthly peak was within 10% for 60 minutes or less in total (${short.slice(0, 6).map((c) => c.month).join(", ")}).`,
    hypothesis: "Short, infrequent peaks often come from simultaneous equipment start-ups and are the cheapest demand to manage. Confirm the cause on site." });
  return o;
}
function pfStats(sd) {
  const prof = sd.prof;
  if (prof && prof.Q.some((q) => !isNaN(q))) {
    const cal = calFields(prof); let sp = 0, sq = 0; const pfs = [];
    const s = sd.ttm.length ? sd.ttm[0].start : -Infinity;
    const at = new Map();
    for (let i = 0; i < prof.P.length; i++) {
      if (cal.day[i] < s || prof.P[i] <= 0) continue;
      sp += prof.P[i]; sq += prof.Q[i]; const S = Math.hypot(prof.P[i], prof.Q[i]); pfs.push(prof.P[i] / S);
      const m = cal.mon[i]; if (!at.has(m) || S > at.get(m).kva) at.set(m, { kva: S, kw: prof.P[i], pf: prof.P[i] / S, kvar: prof.Q[i], at: new Date(prof.l[i]).toISOString().slice(0, 16).replace("T", " ") });
    }
    pfs.sort((a, b) => a - b);
    // Months whose peak is under 10% of the year's peak (an arena in summer, a closed site) are left out of the quoted PF:
    // a PF of 0.2 on a 1 kVA load is real but costs nothing (case B, 2026-10-23).
    const all = [...at.values()], top = Math.max(...all.map((a) => a.kva)), atPeak = all.filter((a) => a.kva >= 0.1 * top);
    return { method: "interval kW/kVA (compatible measurements)", reliability: "measured", energyPf: sp / Math.hypot(sp, sq), medianPf: pfs[Math.floor(pfs.length / 2)],
      minPfAtPeaks: Math.min(...atPeak.map((a) => a.pf)), maxPfAtPeaks: Math.max(...atPeak.map((a) => a.pf)), lowLoadSkipped: all.length - atPeak.length, p10Pf: pfs[Math.floor(pfs.length * 0.1)],
      kvarAtPeaks: atPeak.map((a) => a.kvar).filter((x) => !isNaN(x)), peaks: all, kvarMedian: (() => { const q = []; for (let i = 0; i < prof.Q.length; i++) if (cal.day[i] >= s && !isNaN(prof.Q[i])) q.push(prof.Q[i]); q.sort((a, b) => a - b); return q.length ? q[Math.floor(q.length / 2)] : null; })() };
  }
  const ok = sd.ttm.filter((p) => p.kw && p.kva && p.kvaBasis === "measured"), top = Math.max(0, ...ok.map((p) => p.kva));
  const sel = ok.filter((p) => p.kva >= 0.1 * top), v = sel.map((p) => p.kw / p.kva);
  if (v.length) return { method: "billing-period peak kW ÷ peak kVA (peaks may not be coincident)", reliability: "approximate", minPfAtPeaks: Math.min(...v),
    medianPf: [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)], lowLoadSkipped: ok.length - sel.length };
  return { method: "not available", reliability: "none", needed: "Interval kVARh or kVA data, or billed kW and kVA per period." };
}
function eligibility(sd) {
  const site = sd.site; const ps = sd.periods.filter((p) => p.coverage >= 0.9).sort((a, b) => a.start - b.start);
  const last12 = ps.slice(-12); const out = { classes: {}, notes: [], basis: last12.length };
  if (!last12.length) return out;
  const end = last12[last12.length - 1].end - 1, ws = end - 364;
  const known = ps.filter((p) => p.kva !== null && p.end > ws);
  const ex = known.filter((p) => p.kva > 150); const ge = last12.filter((p) => (p.kwh || 0) >= 5000);
  const q = new Set(known.map((p) => p.kvaBasis)); const measured = known.length && [...q].every((b) => RECON_KVA.has(b));
  Object.assign(out, { window: `${iso(ws)} to ${iso(end)}`, ge5000: ge.length, gt150: ex.length, exceed: ex.map((p) => `${iso(p.start)} (${p.kva.toFixed(1)} kVA)`), quality: [...q] });
  const volt = site.voltage || "unknown";
  const cav = !known.length ? ["No kVA data: the 150 kVA test cannot be evaluated."] : measured ? [] : ["kVA values are not billing-grade measurements; the 150 kVA test is indicative only."];
  const below = last12.filter((p) => (p.kwh || 0) < 5000).length;
  const r100 = ["D100 is for domestic use in a separately metered dwelling (one extra suite such as a basement suite may share the meter; more units need a meter each or a commercial rate). ENMAX Distribution Tariff 2026, pp.3-4."];
  out.classes.D100 = site.residential ? { status: "meets", reasons: ["Flagged as a residential dwelling (separately metered).", ...r100] } : site.rate === "D100" ? { status: "pending", reasons: ["Billed on D100; confirm the site is a separately metered dwelling.", ...r100] } : { status: "does_not_meet", reasons: ["Not flagged as a residential dwelling.", ...r100] };
  out.classes.D200 = below === last12.length ? { status: "meets", reasons: [`All ${last12.length} periods below 5,000 kWh.`] }
    : ge.length < 6 ? { status: "pending", reasons: [`${below} of ${last12.length} periods below 5,000 kWh; the D300 test (≥5,000 kWh in at least six of the last 12 periods) is NOT met (${ge.length} periods). The tariff text does not say how mixed months are classified — ENMAX must confirm D200 eligibility.`] }
      : { status: "does_not_meet", reasons: [`${ge.length} of the last 12 periods ≥ 5,000 kWh.`] };
  const r300 = [`${ge.length} of last ${last12.length} periods ≥ 5,000 kWh (needs ≥ 6).`, `${ex.length} monthly peak(s) > 150 kVA in the previous 365 days (must not be 2 or more).`, ...cav];
  out.classes.D300 = { status: ge.length >= 6 && known.length && ex.length < 2 ? (measured ? "meets" : "pending") : (!known.length && ge.length >= 6 ? "undetermined" : "does_not_meet"), reasons: r300 };
  const r310 = [`${ex.length} monthly peak(s) > 150 kVA in the previous 365 days (needs 2).`, `Service voltage: ${volt} (needs secondary).`, ...cav];
  out.classes.D310 = { status: !known.length ? "undetermined" : (ex.length >= 2 && volt !== "primary" ? (measured && volt === "secondary" ? "meets" : "pending") : "does_not_meet"), reasons: r310 };
  out.classes.D410 = { status: volt === "primary" ? "meets" : volt === "secondary" ? "does_not_meet" : "undetermined", reasons: [`Service voltage: ${volt} (D410 requires primary voltage service).`] };
  if (last12.length < 12) out.notes.push(`Only ${last12.length} complete periods; ENMAX tests use the last 12 invoice periods.`);
  if (last12.some((p) => p.basisP === "calendar_month_from_interval")) out.notes.push("Tests applied to calendar months reconstructed from interval data; ENMAX applies them to invoice periods.");
  return out;
}
function ratchetPremium(bills) {
  let tot = 0; const rows = [];
  let unit = "kVA";
  for (const b of bills) {
    const met = b.metered !== undefined && b.metered !== null ? b.metered : b.p.kva; if (b.bdUnit) unit = b.bdUnit;
    if (!b.bd || !met) continue; const ex = b.bd - met; if (ex <= 1e-9) continue;
    const amt = b.lines.filter((l) => (l.ratcheted || l.basis === "per_kva_billing_day") && l.amount !== null).reduce((a, l) => a + l.amount, 0);
    const pr = amt * ex / b.bd; tot += pr;
    rows.push({ period: `${iso(b.p.start)} → ${iso(b.p.end - 1)}`, metered: met, billing: b.bd, premium: pr, source: b.rsrc });
  }
  return { total: tot, rows, unit };
}
const GUIDE = {
  service: ["Fixed", "Rate class change only", "Daily charge set by rate class; does not change with usage."],
  service_facilities: ["Fixed", "Rate class change only", "Daily charge set by rate class."],
  facilities: ["Demand (ratcheted)", "Operational / technical / contract", "Billing Demand = highest of metered, 90% ratchet and contract kVA; benefits can lag up to 12 months."],
  nonratcheted_demand: ["Demand (monthly)", "Operational / technical", "This month's metered kVA only; benefits immediately."],
  trans_demand: ["Demand (ratcheted)", "Operational / technical / contract", "Transmission charge on Billing Demand kVA."],
  trans_variable: ["Energy", "Operational / solar", "Per kWh delivered."], trans_variable_on: ["Energy (On Peak)", "Operational / load shifting / solar", "On Peak kWh rate."],
  trans_variable_off: ["Energy (Off Peak)", "Operational / solar", "Off Peak kWh rate."], system_usage: ["Energy", "Operational / solar", "Per kWh delivered."],
  bpa_rider: ["Rider (energy)", "Not controllable", "Per kWh rider set by the AUC."], tac_quarterly_rider: ["Rider (energy)", "Not controllable", "Per kWh; set quarterly."],
  tac_deferral_rider: ["Rider (energy)", "Not controllable", "Per kWh."], retail_energy: ["Energy (retail)", "Contract / usage", "Retailer price × kWh."],
  laf: ["Municipal fee", "Follows wires charges", "City of Calgary Local Access Fee."],
  municipal: ["Municipal fee", "Follows wires charges", "Municipal access/franchise fee as a % of charges."],
  das_customer: ["Fixed", "Rate class change only", "Daily customer charge."], das_energy: ["Energy", "Operational / solar", "Per kWh."],
  das_demand: ["Demand (ratcheted)", "Operational / technical / contract", "Billing demand = highest of metered, 85% ratchet, contract and the rate minimum; benefits can lag up to 12 months."],
  sas_energy: ["Energy", "Operational / solar", "Per kWh."], sas_capacity: ["Demand (ratcheted)", "Operational / technical / contract", "Transmission capacity charge on billing demand."],
  sas_demand: ["Demand (monthly)", "Operational / technical", "This month's peak metered demand only; benefits immediately."],
  sas_oss: ["Demand (ratcheted)", "Operational / technical", "Small per-kW system support charge."], sas_or: ["Energy (pool price)", "Operational / solar / load shifting", "Percentage of kWh × hourly pool price."],
  rider_g: ["Rider (energy)", "Not controllable", "Per kWh rider."], rider_j: ["Rider (energy)", "Not controllable", "Per kWh rider."], rider_k: ["Rider (energy)", "Not controllable", "Per kWh rider; changes quarterly."],
  fa_t_suc: ["Demand (monthly)", "Operational / technical", "Greater of kW and 90% of kVA peak this period."], fa_t_cap: ["Demand (ratcheted)", "Operational / technical / contract", "kW/kVA of Capacity (85–90% ratchet)."],
  fa_t_var: ["Energy", "Operational / solar", "Per kWh."], fa_d_suc: ["Demand (monthly)", "Operational / technical", "Greater of kW and 90% of kVA peak this period."],
  fa_d_lf: ["Demand (ratcheted)", "Operational / technical / contract", "Local facilities charge on kW/kVA of Capacity."], fa_d_svc: ["Fixed", "Rate class change only", "Daily service charge."],
  fa_btar: ["Rider (% of transmission)", "Follows transmission charges", "Annual % adjustment."], fa_qtar: ["Rider (energy)", "Not controllable", "Per kWh; set quarterly."], fa_bpar: ["Rider (energy)", "Not controllable", "Per kWh."],
  at_cust_d: ["Fixed", "Rate class change only", "Daily customer charge."], at_cust_s: ["Fixed", "Rate class change only", "Daily customer charge."],
  at_dem_t: ["Demand (ratcheted)", "Operational / technical / contract", "Billing demand kW."], at_dem_d: ["Demand (ratcheted)", "Operational / technical / contract", "Billing demand kW."],
  at_dem_t1: ["Demand (ratcheted)", "Operational / technical / contract", "First 500 kW of billing demand."], at_dem_d1: ["Demand (ratcheted)", "Operational / technical / contract", "First 500 kW of billing demand."],
  at_dem_t2: ["Demand (ratcheted)", "Operational / technical / contract", "Billing demand over 500 kW."], at_dem_d2: ["Demand (ratcheted)", "Operational / technical / contract", "Billing demand over 500 kW."],
  at_dem_s2: ["Demand (ratcheted)", "Operational / technical / contract", "Billing demand over 500 kW."], at_en_t: ["Energy", "Operational / solar", "Per kWh."],
  at_en_d: ["Energy (demand-linked block)", "Operational / demand", "First 200 kWh per kW of billing demand."], at_pf: ["Power factor", "Technical (PF correction)", "kVA above 111% of kW when PF < 90%."],
  at_rider_b: ["Rider (energy)", "Not controllable", "Per kWh."], at_rider_g: ["Rider (energy)", "Not controllable", "Per kWh."], at_rider_s: ["Rider (energy)", "Not controllable", "Per kWh; set quarterly."],
  at_rider_j: ["Rider (% of distribution)", "Not controllable", "Temporary refund, Sep 2025 – Feb 2026."],
};
function classify(bills) {
  const t = new Map();
  for (const b of bills) for (const l of b.lines) {
    const x = t.get(l.key) || { key: l.key, component: l.name, group: l.group, amount: 0, unknown: 0 };
    if (l.amount === null) x.unknown++; else x.amount += l.amount; t.set(l.key, x);
  }
  return [...t.values()].map((x) => { const g = GUIDE[x.key] || ["Other", "See notes", ""]; return { ...x, type: g[0], lever: g[1], why: g[2] }; }).sort((a, b) => b.amount - a.amount);
}
function billsSummary(bills) {
  const g = (pred) => bills.reduce((a, b) => a + total(b, pred), 0);
  const st = new Set(bills.map(billStatus));
  return { distribution: g((l) => l.group === "distribution"), transmission: g((l) => l.group === "transmission"),
    ridersT: g((l) => l.group === "rider_transmission"), ridersO: g((l) => l.group === "rider_other"),
    demand: g((l) => !!l.demand || l.basis.startsWith("per_kva")), retail: g((l) => l.group === "retail"), laf: g((l) => l.group === "laf"), tax: g((l) => l.group === "tax"),
    total: g(() => true), wires: g((l) => ["distribution", "transmission", "rider_transmission", "rider_other"].includes(l.group)),
    status: st.has(U) ? U : st.has(E) ? E : R, unknown: [...new Set(bills.flatMap((b) => b.lines.filter((l) => l.amount === null).map((l) => l.name)))] };
}
C.billsSummary = billsSummary;

/** A PF scenario also corrects the peak from before the file (an assumed prior peak in kVA), scaled like the file's own highest-kVA period;
 *  otherwise removing that old peak from the ratchet is counted as a PF saving (case B, a multi-site recreation facility, 2026-10-23). */
function scaledPrior(sd, pp, before, after) {
  const mx = (a) => Math.max(0, ...a.filter((x) => x.kva !== null && x.kva !== undefined).map((x) => x.kva));
  const b = mx(before), a = mx(after); if (!(b > 0) || !(a > 0) || a >= b) return pp;
  const f = a / b, out = { ...pp }, kvaUnit = C.demandUnit(sd.site.wsp, sd.site.rate) === "kVA";
  if (out.priorPeakKva) out.priorPeakKva *= f; if (kvaUnit && out.priorPeak) out.priorPeak *= f;
  out.priorScaled = f; return out;
}
function scenario(sd, mod, label, rateDate, altRate, scalePrior, steadyParams) {
  const [mp, info] = mod(sd.prof);
  const { periods, hist } = intervalToPeriods(mp, "scenario", undefined, sd.bounds);
  const starts = new Set(sd.ttm.map((p) => p.start));
  const prop = periods.filter((p) => starts.has(p.start));
  const bp = C.params(sd.site, null, rateDate), pp = C.params(sd.site, altRate, rateDate);
  let ps = scalePrior ? scaledPrior(sd, pp, sd.periods, periods) : pp;
  if (steadyParams) ps = steadyParams(ps, mp, info);
  const steady = compareRuns(label, sd.site, sd.ttm, sd.hist, prop, hist, bp, ps);
  const cut = sd.ttm[0].start;
  const y1h = sd.hist.filter((h) => h.start < cut).concat(hist.filter((h) => h.start >= cut));
  const year1 = compareRuns(label + " (year 1)", sd.site, sd.ttm, sd.hist, prop, y1h, bp, pp);
  if (mp.exp) {
    // Each interval is counted in its own billing period by day, the way the bills are built (intervalToPeriods). WSP usage
    // periods and invoice read dates rarely start on the 1st, so matching calendar months to period starts lost the production
    // and exports of every month that did not start a period (audit 2026-10-24).
    const cal = calFields(mp), pOf = new Map(); let ex = 0, pv = 0, pk = 0; const exBy = {};
    for (const p of sd.ttm) for (let d = p.start; d < p.end; d++) pOf.set(d, p.start);
    for (let i = 0; i < mp.exp.length; i++) { const ps = pOf.get(cal.day[i]); if (ps === undefined) continue;
      const e = mp.exp[i] * mp.interval / 60; ex += e; exBy[ps] = (exBy[ps] || 0) + e;
      if (POOL && e > 0) { const pr = POOL.get(Math.floor(mp.u[i] / HOUR) * HOUR); if (pr !== undefined) { pv += e * pr / 1000; pk += e; } }
    }
    info.ttmExportKwh = ex; info.exportByStart = exBy; if (POOL) { info.ttmExportPoolValue = pv; info.ttmExportPoolKwh = pk; }
    if (mp.prod) { let pr = 0; const by = {}; for (let i = 0; i < mp.prod.length; i++) { const ps = pOf.get(cal.day[i]); if (ps !== undefined) { const e = mp.prod[i] * mp.interval / 60; pr += e; by[ps] = (by[ps] || 0) + e; } } info.ttmProductionKwh = pr; info.prodByStart = by; }
  }
  return { label, info, steady, year1 };
}
/** Scenario on billing-period data: fn modifies `field` ("kva" default, or "kw"); with scaleOther the other demand value is scaled in proportion. */
function periodScenario(sd, fn, label, rateDate, altRate, field = "kva", scaleOther = false, scalePrior = false) {
  const g = field === "kw" ? "kva" : "kw";
  const mod = (x, p) => {
    if (x[field] === null || x[field] === undefined) return x;
    const v = fn(x[field], p); const y = { ...x, [field]: v };
    if (scaleOther && x[g] !== null && x[g] !== undefined && x[field]) y[g] = x[g] * v / x[field];
    return y;
  };
  const ps = sd.periods.map((p) => p[field] !== null && p[field] !== undefined ? { ...mod(p, p), kvaBasis: "scenario", kwBasis: "scenario" } : p);
  const hs = sd.hist.map((h) => ({ ...mod(h, sd.periods.find((p) => p.start === h.start && p.end === h.end) || null), basis: "scenario", kwBasis: "scenario" }));
  const starts = new Set(sd.ttm.map((p) => p.start)); const prop = ps.filter((p) => starts.has(p.start));
  const bp = C.params(sd.site, null, rateDate), pp = C.params(sd.site, altRate, rateDate);
  const steady = compareRuns(label, sd.site, sd.ttm, sd.hist, prop, hs, bp, scalePrior ? scaledPrior(sd, pp, sd.periods, ps) : pp);
  const cut = sd.ttm[0].start;
  const year1 = compareRuns(label + " (year 1)", sd.site, sd.ttm, sd.hist, prop, sd.hist.filter((h) => h.start < cut).concat(hs.filter((h) => h.start >= cut)), bp, pp);
  return { label, info: {}, steady, year1 };
}
C.scenario = scenario; C.periodScenario = periodScenario;

function batteryScreen(sd, unit) {
  const prof = sd.prof, cal = calFields(prof), h = prof.interval / 60, s = sd.ttm[0].start;
  return [10, 25, 50].map((x) => {
    let worstE = 0, worstN = 0;
    for (const [, idx0] of groupsBy(cal.mon)) {
      const idx = idx0.filter((i) => cal.day[i] >= s); if (!idx.length) continue;
      const S = idx.map((i) => SV(unit, prof.P[i], prof.Q[i])); const cap = Math.max(...S) - x;
      const byE = new Map(), byN = new Map();
      idx.forEach((i, k) => { const ex = Math.max(S[k] - cap, 0); if (ex > 0) { byE.set(cal.day[i], (byE.get(cal.day[i]) || 0) + ex * h); byN.set(cal.day[i], (byN.get(cal.day[i]) || 0) + 1); } });
      for (const v of byE.values()) worstE = Math.max(worstE, v); for (const v of byN.values()) worstN = Math.max(worstN, v);
    }
    return { reduction: x, energy: worstE, intervals: worstN };
  });
}

// When the HUF's own billing-demand records show a peak from before the file starts and no prior peak was entered, the
// fitted value is applied automatically and labelled DERIVED (case B, 2026-10-23: the curling rink's summer bills
// carried 85% of a 195 kVA winter peak that the file did not contain). An entered value always wins; site.useHufPriorPeak = false turns it off.
// Dated peaks from the WSP's own ratchet records (ENMAX HUF: a demand code other than 4080 whose record carries the timestamp of
// the peak that set it). Each gives the peak itself (record value / ratchet %), dated, from before the interval data starts.
function hufDatedPeaks(sd) {
  const site = sd.site;
  if (site.wsp !== ENMAX || !["D300", "D310", "D410"].includes(site.rate) || !sd.huf || !sd.huf.length || !sd.periods.length) return null;
  const ru = rule(site.rate, "billing_demand"), pct = ru ? ru.value.ratchet_pct : 0.9;
  const first = Math.min(...sd.periods.map((p) => p.start));
  const byDay = new Map(); let from = null;
  for (const h of sd.huf) for (const d of h.demand || []) {
    if (d.code === "4080" || d.value === null || String(d.uom || "").toUpperCase() !== "KVA") continue;
    const t = /^(\d{4})(\d{2})(\d{2})\d{6}$/.exec(String(d.ratchetAt || "").trim()); if (!t) continue;
    const day = Math.floor(Date.UTC(+t[1], +t[2] - 1, +t[3]) / DAY);
    if (from === null || dayOf(d.start) < from) from = dayOf(d.start);
    if (day >= first) continue; // inside the interval data: already counted from the data
    const kva = Math.round(d.value / pct * 1000) / 1000;
    if (!byDay.has(day) || byDay.get(day).kva < kva) byDay.set(day, { date: iso(day), kva, code: d.code, at: String(d.ratchetAt).trim() });
  }
  return byDay.size ? { peaks: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)), from: iso(from), pct } : null;
}
C.hufDatedPeaks = hufDatedPeaks;
/** Steady-state hook for peak prevention: WSP-dated peaks from before the data that are themselves above the event limit for
 *  the (modified) load are treated as avoided events. Shared by the peaks measure and by C.stackSite, so both value a year
 *  with no events the same way (step 2, 2026-12-16: the stack had been valuing peaks at their year-1 figure). */
C.dropPriorEvents = (unit) => (pp, mp, info) => {
  if (!pp.hufPeaks || !pp.hufPeaks.length) return pp;
  let top = 0; for (let i = 0; i < mp.P.length; i++) top = Math.max(top, unit === "kW" ? mp.P[i] : Math.hypot(mp.P[i], mp.Q[i] || 0));
  const lim = Math.max(top * 1.25, top + 5), ev = pp.hufPeaks.filter((x) => x.kva > lim);
  if (!ev.length) return pp;
  info.priorEvents = ev.map((x) => ({ date: iso(x.day), kva: x.kva })); info.priorLimit = lim;
  return { ...pp, hufPeaks: pp.hufPeaks.filter((x) => x.kva <= lim) };
};
C.analyzeSite = function (sd, opts) {
  const r0 = analyzeSite0(sd, opts);
  const dp = sd.site.useHufPriorPeak === false || opts.noHufFit || sd.site.priorPeakKva || sd.site.hufPeaks ? null : hufDatedPeaks(sd);
  if (dp && r0.hufBd && r0.hufBd.matched < r0.hufBd.total) {
    const fmt = dp.peaks.map((x) => `${x.kva.toFixed(1)} kVA on ${x.date}`).join(", ");
    const sA = { ...sd.site, hufPeaks: dp.peaks, hufPeaksFrom: dp.from };
    const rA = analyzeSite0(C.buildSiteData(sA), opts);
    let best = rA, win = null;
    if (rA.hufBd && rA.hufBd.matched < rA.hufBd.total) {
      const sB = { ...sA, ratchetWindow: "wsp_month" };
      const rB = analyzeSite0(C.buildSiteData(sB), opts);
      if (rB.hufBd && rB.hufBd.matched === rB.hufBd.total) { best = rB; win = { tariff: rA.hufBd, wsp: rB.hufBd }; }
    }
    if (best.hufBd && best.hufBd.matched === best.hufBd.total) {
      best.site = sd.site; best.hufPeaksApplied = { peaks: dp.peaks, from: dp.from, window: win ? "wsp_month" : "tariff", tariffMatched: win ? win.tariff.matched : null, total: best.hufBd.total };
      best.warnings = best.warnings || [];
      if (win) best.warnings.unshift(`DERIVED: the ratchet window follows ${sd.site.wsp}'s own billing-demand records. The tariff text says "the last 365 days ending with the last day of the bill period", but with it the engine matches only ${win.tariff.matched} of ${win.tariff.total} of the WSP's demand records; counting from the start of the same billing period one year earlier matches all ${win.wsp.total}. A peak therefore keeps setting the ratchet through the same billing month a year later. Confirm the rule with ${sd.site.wsp} before relying on the month a peak drops out.`);
      best.warnings.unshift(`DERIVED: peaks from before the interval data start are taken from ${sd.site.wsp}'s own dated ratchet records in the HUF (${fmt}; peak = record value ÷ ${Math.round(dp.pct * 100)}%). With them the engine reproduces the WSP's billing demand in all ${best.hufBd.total} comparisons.`);
      return best;
    }
  }
  return fitPrior(r0, sd, opts);
};
function fitPrior(r, sd, opts) {
  const site = sd.site, fld = r.priorPeakFitField;
  if (!r.priorPeakFit || !fld || site[fld] || site.useHufPriorPeak === false || opts.noHufFit) return r;
  const v = Math.ceil(r.priorPeakFit * 100) / 100, dfld = fld === "priorPeakKva" ? "priorPeakKvaDate" : "priorPeakDate";
  const s2 = { ...site, [fld]: v, [dfld]: site[dfld] || r.priorPeakFitDate || null };
  const r2 = analyzeSite0(C.buildSiteData(s2), opts);
  r2.site = site; r2.priorPeakApplied = { field: fld, value: v, date: s2[dfld], unit: fld === "priorPeakKva" ? "kVA" : (C.demandUnit(site.wsp, site.rate) || "kVA"),
    from: (r.hufBd ? [...new Set(r.hufBd.rows.filter((x) => !x.ok).map((x) => x.code))] : []).join("/") };
  r2.warnings = r2.warnings || [];
  r2.warnings.unshift(`DERIVED: the first 12 months use a prior peak of ${v.toFixed(1)} ${r2.priorPeakApplied.unit}, back-calculated from ${site.wsp}'s own billing-demand records (code ${r2.priorPeakApplied.from}) in the HUF with the published ratchet${s2[dfld] ? `, and dropped from the ratchet window once it is more than 365 days old (taken as occurring ${s2[dfld]}, the latest date the records allow)` : ""}. `
    + `The file does not contain that peak itself. Confirm it on an earlier bill, or enter a different value as "${fld === "priorPeakKva" ? "Assumed prior-year peak kVA" : "Assumed prior-year peak"}" in Setup & data.`);
  return r2;
};
function analyzeSite0(sd, opts0) {
  const site = sd.site; const rd = opts0.rateDate;
  // Battery and solar scenarios can be limited to one site (opts.battery.site / opts.solar.site = site id).
  const forSite = (o) => o && (!o.site || o.site === "all" || o.site === site.id) ? o : null;
  let opts = { ...opts0, battery: forSite(opts0.battery), solar: forSite(opts0.solar) };
  const res = { site, errors: [...sd.errors], dataType: sd.dataType, basis: sd.basis, engine: sd.engine,
    engineReason: sd.engine ? "" : (C.UNAVAILABLE[site.wsp] || "No verified tariff data.") };
  res.huf = sd.huf || [];
  if (!sd.periods.length) { res.opps = []; res.missing = missing(sd, res); return res; }
  res.monthly = monthly(sd.periods); res.cons = consumption(sd); res.info = sd.info;
  // No solar design entered: show what solar could do with an ASSUMED starter system (Felix, 2026-10-27), so every
  // Alberta assessment shows the value of solar. Sized to cover about 30% of the site's yearly use, capped below the
  // 150 kW AC micro-generation line; yield, monthly shape, DC/AC ratio and cost are the team's quick-estimate defaults.
  if (!opts.solar && sd.engine && C.regionOf(site.wsp) !== "BC" && res.cons && res.cons.annualKwh > 0) {
    const R = C.SOLAR_REF, M0 = C.SOLAR_METHOD, cap = Math.floor((M0.largeKwAc - 1) * M0.quickDcac * 10) / 10;
    const yl = R.shape.map((f) => +(f * R.median).toFixed(2)), lm = C.solarLoadMatch(sd, yl, cap, R.median);
    const kwp = lm ? Math.max(10, lm.pick.kwp) : Math.max(10, Math.min(cap, Math.round(res.cons.annualKwh * M0.autoShare / R.median * 10) / 10));
    res.solarSizing = lm;
    opts = { ...opts, solar: { site: site.id, kwp, kwac: +(kwp / M0.quickDcac).toFixed(1), yields: R.shape.map((f) => +(f * R.median).toFixed(2)), hourly: null,
      capex: Math.round(C.solarCostEstimate(kwp)), om: 0, basis: "auto", auto: true,
      basisNote: `ASSUMED starter system: ${kwp} kW DC ${lm ? `matched to the site's own 15-minute load: the ${lm.rule}; about ${Math.round(lm.pick.selfShare * 100)}% of its production used on site and ${Math.round(lm.pick.pctOfUse * 100)}% of yearly use covered${lm.pick.kwp < 10 ? " (raised to the 10 kW minimum)" : ""}` : `sized to produce about ${Math.round(M0.autoShare * 100)}% of the site's yearly use (monthly data: no load shape to match)`}${kwp >= cap ? `, capped at ${cap} kW DC to stay under the 150 kW AC line` : ""}; ${Math.round(R.median).toLocaleString()} kWh/kWp (median of ${R.jobs.length} Solar YYC Aurora designs); DC/AC ${M0.quickDcac}; cost from the ${C.solarCostLabel ? C.solarCostLabel() : "2026 quote curve"}. Roof space, shading and structure not checked.` } };
  }
  res.profile = profileStats(sd); res.obs = observations(res.profile); res.pf = pfStats(sd);
  if (!sd.engine) { res.opps = buildOpps(res, site, opts); res.missing = missing(sd, res); return res; }
  const RATES0 = C.ratesFor(site.wsp), PV = provOf(site);
  const RATES = site.wsp === "ENMAX Power" ? (site.rate === "D100" ? RATES0.filter((r) => r === "D100") : site.residential ? RATES0 : RATES0.filter((r) => r !== "D100")) : RATES0; // D100 is for dwellings only
  if (!RATES.includes(site.rate)) {
    res.errors.push(`Rate code "${site.rate || "(not set)"}" is not set or not supported for ${site.wsp} (supported: ${RATES.join(", ")}). Enter the rate code from an invoice to calculate bills.`);
    res.elig = PV ? PV.eligibility(sd) : eligibility(sd); res.opps = buildOpps(res, site, opts); res.missing = missing(sd, res); return res;
  }
  const unit = C.demandUnit(site.wsp, site.rate); res.unit = unit;
  const hb = runBills(site, sd.ttm, sd.hist, C.params(site)), fb = runBills(site, sd.ttm, sd.hist, C.params(site, null, rd));
  res.baseHist = billsSummary(hb); res.baseFwd = billsSummary(fb);
  res.lines = fb.map((b) => ({ period: `${iso(b.p.start)} → ${iso(b.p.end - 1)}`, lines: b.lines, flags: b.flags, bd: b.bd, ratchet: b.ratchet, rsrc: b.rsrc,
    bdUnit: b.bdUnit || "kVA", metered: b.metered !== undefined && b.metered !== null ? b.metered : b.p.kva }));
  res.flags = hb.filter((b) => b.flags.length).map((b) => ({ period: `${iso(b.p.start)} → ${iso(b.p.end - 1)}`, flags: b.flags }));
  res.classify = classify(fb); res.ratchetPrem = ratchetPremium(hb);
  // Cross-check: billing demand from the published ratchet vs the WSP's own non-metered demand records in the HUF
  if (res.huf.length) {
    const bdBy = new Map(hb.map((b) => [iso(b.p.start), b]));
    const rows = [];
    // FortisAlberta bills in kW but reports codes 4010/4020 in KVA (the kVA of Capacity), so each HUF unit is compared with the
    // engine's figure in that unit (found on case B, 2026-10-23: the KVA records were being skipped). The WSP splits a
    // billing period at month ends; every part inside one engine period is compared with that period.
    const calcIn = (b, uom) => { const u = String(uom || b.bdUnit || "kVA").toUpperCase(), bu = String(b.bdUnit || "kVA").toUpperCase();
      if (u === bu) return { v: b.bd, field: "priorPeak" };
      if (u === "KVA" && b.kvaCap !== undefined && b.kvaCap !== null) return { v: b.kvaCap, field: "priorPeakKva" };
      if (u === "KW" && b.kwCap !== undefined && b.kwCap !== null) return { v: b.kwCap, field: "priorPeak" };
      return null; };
    const seen = new Set();
    // Code roles are not decoded from the rules (only 4080 = Metered is verified). Infer them from the file: when one code B equals
    // max(4080, A) in every period and differs from A somewhere, A is the ratchet demand and B the billing demand, so A is compared
    // with the engine's ratchet, not its billing demand (found on case R1, a real ENMAX D310 file: 4000 = max(4080, 4100) in all 13 periods).
    const ratchetCode = new Set();
    for (const h of res.huf) {
      const per = new Map();
      for (const dr of h.demand) if (dr.value !== null) { const k = dr.start + "|" + (dr.uom || ""); if (!per.has(k)) per.set(k, {}); per.get(k)[dr.code] = dr.value; }
      const codes = [...new Set(h.demand.map((d) => d.code))].filter((c) => c !== "4080");
      const tol = (x, y) => Math.abs(x - y) <= Math.max(0.05, 0.001 * Math.abs(y));
      for (const A of codes) for (const B of codes) {
        if (A === B) continue;
        const ps = [...per.values()].filter((v) => v["4080"] !== undefined && v[A] !== undefined && v[B] !== undefined);
        if (ps.length >= 3 && ps.every((v) => tol(v[B], Math.max(v["4080"], v[A]))) && ps.some((v) => !tol(v[A], v[B]))) ratchetCode.add(A);
      }
    }
    if (ratchetCode.size) res.hufRatchetCodes = [...ratchetCode];
    for (const h of res.huf) for (const dr of h.demand) {
      if (dr.code === "4080" || dr.value === null) continue;
      const s0 = dayOf(dr.start), e0 = dayOf(dr.endInclusive);
      const b = bdBy.get(dr.start) || hb.find((x) => s0 >= x.p.start && e0 < x.p.end);
      if (!b || b.bd === null || e0 >= b.p.end) continue;
      let c = calcIn(b, dr.uom); if (!c || c.v === null) continue;
      if (ratchetCode.has(dr.code) && b.ratchet !== null && b.ratchet !== undefined && String(dr.uom || "").toUpperCase() === String(b.bdUnit || "kVA").toUpperCase()) c = { ...c, v: b.ratchet, role: "ratchet" };
      const k = `${b.p.start}|${dr.code}|${dr.uom}|${dr.value}`; if (seen.has(k)) continue; seen.add(k);
      rows.push({ period: iso(b.p.start).slice(0, 7), start: b.p.start, code: dr.code, uom: dr.uom || b.bdUnit, field: c.field, huf: dr.value, calc: c.v, role: c.role || "billing",
        ok: Math.abs(c.v - dr.value) <= Math.max(0.05, 0.001 * dr.value) });
    }
    if (rows.length) res.hufBd = { rows, matched: rows.filter((r) => r.ok).length, total: rows.length, unit: [...new Set(rows.map((r) => r.uom))].join("/") };
    // Peaks from before the file starts still set the ratchet (found on a FortisAlberta Rate 61 check, 2026-10-21). Where the WSP's own
    // demand record is higher than the engine's billing demand in the file's first 12 months, find the prior peak that
    // reproduces it with the engine's own published ratchet and suggest it for the "Assumed prior-year peak" input.
    const first = Math.min(...sd.periods.map((p) => p.start));
    const early = rows.filter((r) => !r.ok && r.huf > r.calc && r.start < first + 365);
    if (early.length) {
      const fld = early.some((r) => r.field === "priorPeakKva") ? "priorPeakKva" : "priorPeak";
      const u = fld === "priorPeakKva" ? "kVA" : (hb[0].bdUnit || "kVA"), fits = [], label = fld === "priorPeakKva" ? "Assumed prior-year peak kVA" : "Assumed prior-year peak";
      for (const r of early.filter((x) => x.field === fld)) {
        const p = sd.periods.find((x) => x.start === r.start); if (!p) continue;
        const bdAt = (x) => { const b = C.calcAny(site, p, { ...C.params(site), [fld]: x }, sd.hist); return fld === "priorPeakKva" ? b.kvaCap : b.bd; };
        let lo = 0, hi = r.huf * 5; if (bdAt(hi) === null || bdAt(hi) < r.huf - 0.01) continue;
        for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (bdAt(mid) < r.huf) lo = mid; else hi = mid; }
        fits.push({ ...r, prior: hi });
      }
      res.warnings = res.warnings || [];
      const lst = early.filter((x) => x.field === fld).map((r) => `${r.period} (code ${r.code} ${r.huf.toFixed(1)} vs ${r.calc.toFixed(1)} ${u})`).join(", ");
      if (site[fld]) res.warnings.push(`The WSP's demand records are still higher than the engine's billing demand in ${lst}, with an assumed prior peak of ${site[fld]} ${u}. Check the prior peak against an earlier bill.`);
      else res.warnings.push(`The WSP's demand records are higher than the engine's billing demand in ${lst}: peaks from before the file starts (${iso(first)}) are not in it.`
        + (fits.length ? ` A prior peak of about ${Math.max(...fits.map((f) => f.prior)).toFixed(1)} ${u} reproduces the WSP's figure with the published ratchet; enter it as "${label}" in Setup & data (ASSUMED) or ask for a longer HUF.` : " Enter the prior-year peak from an earlier bill in Setup & data, or ask for a longer HUF."));
      res.priorPeakFit = fits.length ? Math.max(...fits.map((f) => f.prior)) : null;
      res.priorPeakFitField = fld;
      // The prior peak counted in the last period that needed it, so it occurred no earlier than 364 days before that period's end.
      const need = early.filter((x) => x.field === fld).map((x) => (hb.find((b) => b.p.start === x.start) || {}).p).filter(Boolean);
      res.priorPeakFitDate = need.length ? iso(Math.max(...need.map((q) => q.end - 1)) - 364) : null;
    }
  }
  res.elig = PV ? PV.eligibility(sd) : eligibility(sd);
  res.warnings = res.warnings || [];
  const curSt = (res.elig.classes[site.rate] || {}).status;
  if (curSt === "does_not_meet") res.warnings.push(`The measured data does not meet the published eligibility test for the current rate ${site.rate}. Confirm the rate code from an invoice.`);
  // D300/D310 boundary history: monthly peaks above 150 kVA from the data plus the WSP-dated peaks from before it (Fix 1), and the last
  // day on which two of them fell within 365 days (the D310 test). Links isolated-peak prevention to the D300 rate review.
  if (!PV && ["D300", "D310"].includes(site.rate)) {
    const ev = sd.periods.filter((p) => p.kva !== null && p.kva > 150).map((p) => ({ date: iso(p.start).slice(0, 7), day: p.start, kva: p.kva, src: "data" }))
      .concat((site.hufPeaks || []).filter((x) => x.kva > 150).map((x) => ({ date: x.date, day: dayOf(x.date), kva: x.kva, src: "WSP record" }))).sort((a, b) => a.day - b.day);
    let lastPair = null; for (let i = 1; i < ev.length; i++) if (ev[i].day - ev[i - 1].day <= 364) lastPair = [ev[i - 1], ev[i]];
    res.elig.over150 = { events: ev, lastPair, d310Until: lastPair ? iso(lastPair[0].day + 364) : null };
  }
  if (site.rate === "D300" && res.elig.gt150 >= 2) res.warnings.push("Two or more monthly peaks above 150 kVA in 365 days: the site may be moved to D310.");
  if (site.rate === "D300" && res.elig.gt150 === 1) res.warnings.push("One monthly peak above 150 kVA in the last 365 days — a second would trigger D310 eligibility.");
  const noContract = (a) => PV ? (C.demandUnit(site.wsp, a) ? undefined : null) : (a === "D200" || a === "D100" ? null : undefined);
  res.rateCmp = RATES.filter((a) => a !== site.rate).map((a) => ({ alt: a, elig: res.elig.classes[a] || { status: "undetermined", reasons: [] },
    fwd: compareRuns(`${site.rate} → ${a}`, site, sd.ttm, sd.hist, sd.ttm, sd.hist, C.params(site, null, rd), C.params(site, a, rd, undefined, noContract(a))),
    hist: compareRuns(`${site.rate} → ${a} (historical rates)`, site, sd.ttm, sd.hist, sd.ttm, sd.hist, C.params(site), C.params(site, a, undefined, undefined, noContract(a))) }));
  const mfield = unit === "kW" ? "kw" : "kva";
  if (site.contract && unit) {
    res.contract = { kva: site.contract, unit, proposed: opts.contractProposed ?? null, binds: sd.ttm.filter((p) => p[mfield] && p[mfield] < site.contract).length,
      cmp: compareRuns("Contract demand", site, sd.ttm, sd.hist, sd.ttm, sd.hist, C.params(site, null, rd), C.params(site, null, rd, undefined, opts.contractProposed ?? null)) };
  }
  // invoices
  res.recon = (site.invoices || []).filter((i) => i.verified).map((inv) => { try { return reconcile(sd, inv); } catch (e) { return { ok: false, error: e.message, rows: [], period: inv.start }; } });
  const S = {};
  if (unit) {
    const hasQ = sd.prof && sd.prof.Q.some((q) => !isNaN(q)), hasD = sd.prof && (unit === "kW" || hasQ);
    const pfm = C.pfMatters(site.wsp, site.rate);
    if (hasD) {
      S.demand = (opts.reductions || [5, 10, 25, 50]).map((x) => scenario(sd, (p) => M.peakCap(p, x, unit), `Hypothetical ${x} ${unit} monthly peak reduction`, rd));
      if (hasQ && pfm) S.pf = [0.9, 0.95, 0.98].map((t) => scenario(sd, (p) => M.pf(p, t), `Power factor correction to ${t.toFixed(2)}`, rd, undefined, true));
      // Steady state = a year with no events. WSP-dated peaks from before the data (Fix 1) that are themselves above the event
      // limit for this site's normal load are treated as events too; year 1 keeps them (they already happened).
      S.isolated = scenario(sd, (p) => M.isolated(p, 0.25, unit), "Avoid isolated peak events", rd, undefined, false, C.dropPriorEvents(unit));
      S.screen = batteryScreen(sd, unit);
    } else if (sd.dataType === "billing_period" && sd.ttm.some((p) => p[mfield])) {
      S.demand = (opts.reductions || [5, 10, 25, 50]).map((x) => periodScenario(sd, (k) => Math.max(k - x, 0), `Hypothetical ${x} ${unit} monthly peak reduction`, rd, null, mfield, !!PV));
      if (res.pf.reliability === "approximate" && pfm) {
        const kw = new Map(sd.periods.map((p) => [p.start, p.kw]));
        S.pf = [0.9, 0.95, 0.98].map((t) => { const r = periodScenario(sd, (k, p) => p && kw.get(p.start) ? Math.min(k, kw.get(p.start) / t) : k, `Power factor correction to ${t.toFixed(2)} (approximate)`, rd, null, "kva", false, true); r.info = { targetPf: t }; return r; });
      }
    }
  }
  if (sd.prof) {
    S.unit = ["overnight", "weekend", "after_hours"].map((sel) => ({ sel, r: scenario(sd, (p) => M.reduce(p, 1, sel), `1 kW less load (${sel.replace("_", " ")})`, rd) }));
    if (opts.battery && (unit === "kW" || sd.prof.Q.some((q) => !isNaN(q)))) {
      S.battery = scenario(sd, (p) => M.batteryCtl(p, opts.battery.kw, opts.battery.kwh, opts.battery.rte, 0.1, 0.95, unit), `Battery ${opts.battery.kw} kW / ${opts.battery.kwh} kWh (realistic controller)`, rd);
      S.batteryPF = scenario(sd, (p) => M.battery(p, opts.battery.kw, opts.battery.kwh, opts.battery.rte, 0.1, 0.95, unit), `Battery ${opts.battery.kw} kW / ${opts.battery.kwh} kWh (perfect-foresight upper bound)`, rd);
    }
    if (opts.solar) S.solar = runSolar(sd, site, opts, opts.solar, rd);
  } else if (opts.solar && sd.dataType === "billing_period" && sd.ttm.length) {
    const ps = runSolar(sd, site, opts, opts.solar, rd);
    if (ps.error) res.errors.push(ps.error); else S.solar = ps;
  }
  if (S.solar && !S.solar.error) S.solarOptions = solarOptions(sd, site, opts, rd, res, S.solar);
  if (S.solar) S.solar.checks = solarChecks(sd, res, opts.solar, S.solar);
  if (S.solar) S.solar.club = C.regionOf(site.wsp) === "BC" || opts.solar.auto ? null : solarClub(sd, S.solar, opts.solar, site); // Solar Club is an Alberta retail product
  if (S.solar && !S.solar.error) {
    S.designs = [designRow(opts.solar.name || "Design A", opts.solar, S.solar, res, S.solar.checks)];
    for (const d of opts.solarDesigns || []) {
      if (!d || !(+d.kwp > 0)) continue;
      const so2 = { ...opts.solar, hourly: null, ...d, site: opts.solar.site }, R2 = runSolar(sd, site, opts, so2, rd); if (R2.error) continue;
      S.designs.push(designRow(d.name || `Design ${String.fromCharCode(65 + S.designs.length)}`, so2, R2, res, solarChecks(sd, res, so2, R2)));
    }
  }
  if (sd.prof && sd.engine && C.regionOf(site.wsp) !== "BC" && res.profile && res.profile.baseKw >= C.CHP.minKw) {
    const H = C.CHP, kw = Math.min(H.maxKw, Math.floor(res.profile.baseKw / 5) * 5);
    if (kw >= H.minKw) { const R = scenario(sd, (p) => M.chp(p, kw * H.avail), `CHP ${kw} kW (around the clock)`, rd); R.chpKw = kw; S.chp = R; }
  }
  res.retailOutlook = retailOutlook(site, res, S);
  res.facility = facilityCheck(site, res);
  if (S.solar && !S.solar.error && opts.placement && (!opts.placement.site || opts.placement.site === "all" || opts.placement.site === site.id)) S.placement = placementCalc(sd, site, opts, res, S);
  res.S = S; res.opps = buildOpps(res, site, opts);
  if (res.baseFwd && res.baseFwd.status === "unknown" && res.baseFwd.total === 0) for (const o of res.opps) { // no prices at all (e.g. FortisBC before bill values): never show $0 savings
    o.annual = null; o.low = null; o.high = null; o.year1 = null; o.conf = INV; o.why = `${C.shortName(site.wsp)} prices are not loaded for this site, so savings cannot be priced. ${o.why || ""}`; }
  res.combined = combined(sd, res, opts); res.missing = missing(sd, res);
  // kept (not enumerable, so never saved or exported) for the v2.0 strategy engine, which re-runs scenarios on the same data
  Object.defineProperty(res, "_sd", { value: sd, enumerable: false }); Object.defineProperty(res, "_opts", { value: opts, enumerable: false });
  return res;
};

/* ------------------------------------------------------------- opportunities */
const VER = "VERIFIED", EST = "ESTIMATED", INV = "INVESTIGATION REQUIRED";
C.CONF = { VER, EST, INV };
function confFrom(c, extra) {
  if (c.incomplete.length) return [INV, "Some affected charges cannot be calculated: " + c.incomplete.join(", ") + "."];
  if (c.low !== null) return [EST, "On/Off-Peak split not measured — savings shown as a range."];
  const st = new Set([c.baseStatus, c.propStatus]);
  if (extra || st.has(E) || st.has(U)) return [EST, "Calculation depends on stated assumptions (see assumptions)."];
  return [VER, "Verified tariff × measured billing determinants; reproducible line by line."];
}
const RANK = { Administrative: 40, Operational: 30, "Demand & power factor": 20, Equipment: 10 };
function finish(o) {
  const s0 = RANK[o.category] || 10; let s = s0 + Math.min(30, 6 * Math.log10(1 + Math.max(o.annual || 0, 0))) + { [VER]: 20, [EST]: 10, [INV]: 0 }[o.conf];
  if (o.equipment) s -= 8; if (o.cost) s -= Math.min(10, 2 * Math.log10(1 + o.cost));
  o.score = Math.round(s * 10) / 10; o.priority = s >= 70 ? "High" : s >= 45 ? "Medium" : "Low";
  o.net = o.annual === null || o.annual === undefined ? null : o.annual - (o.om || 0);
  o.payback = o.cost && o.net > 0 ? o.cost / o.net : null;
  return o;
}
function buildOpps(res, site, opts) {
  const out = []; const S = res.S || {}; const rc = site.rate; const sid = site.id;
  const PV = provOf(site), SN = C.shortName(site.wsp), dunit = res.unit || "kVA";
  let best = null;
  // Rate codes set by physical service (metering voltage, transformer ownership), not usage: no administrative rate change to offer.
  const physical = PV && PV.rateBasis === "physical";
  if (physical && (res.rateCmp || []).some((c) => c.fwd.annual > 0)) (res.warnings = res.warnings || []).push(`${SN} sets the rate code from the metering voltage and transformer ownership, not from usage, so the cheaper codes in the rate comparison are not an administrative option: moving to one means changing the service (e.g. buying the transformer), which needs an engineering and cost review.`);
  for (const c of physical ? [] : res.rateCmp || []) {
    const st = c.elig.status, f = c.fwd; if (st === "does_not_meet" || f.annual <= 0) continue;
    let [conf, why] = confFrom(f); if (st === "undetermined") { conf = INV; why = "Eligibility cannot be evaluated from the data supplied."; }
    const o = { key: `${sid}_rate_${c.alt}`, site: site.name, title: `Rate classification review: ${rc} → ${c.alt}`, category: "Administrative",
      mechanism: `Fixed charges, demand charge rates and energy rates differ between ${SN} rate classes; the same measured usage costs less under the alternative class.`,
      discovery: c.elig.reasons.join(" "), rule: PV ? `${SN} rate schedule availability for ${C.rateLabel(site.wsp, c.alt)}. ${PV.text.tc}` : `ENMAX rate schedule eligibility for ${c.alt}; T&C s.4.5 (most favourable eligible rate) and s.4.6 (rate change requests).`,
      eligStatus: st, annual: f.annual, low: f.low, high: f.high, year1: f.annual, histAnnual: c.hist.annual, cost: 0, om: 0, conf,
      why: why + (st === "pending" ? ` Eligibility is PENDING ${SN} confirmation.` : ` Implementation still requires ${SN} approval.`),
      approvals: PV && PV.bundled ? `${SN} assigns the class; ask ${SN} (no retailer in BC) to review the account's classification against its own annual peak and consumption tests.` : PV ? `${SN} approval of a rate change, requested through the retailer. Frequency limits and retroactivity rules are in the ${SN} Terms and Conditions (not verified in this app).` : "ENMAX approval of a written rate-change request via the retailer or ENMAX (T&C s.4.6). One rate change per 12 months; no refund of past differences.",
      utility: true, equipment: false, partner: false, info: ["Current invoice showing the rate code", "Customer authorization for the rate change request"],
      next: PV && PV.bundled ? `Confirm the current rate code on a ${SN} bill, then ask ${SN} to review the classification.` : `Confirm the current rate code on an invoice, then request ${SN}'s review of the alternative rate through the retailer.`,
      timeline: "1–3 billing cycles after approval", risk: "Low: no equipment. If usage later meets the original class test the site may be moved back.",
      assumptions: [...f.notes, `Annual figure uses the latest verified ${SN} rates applied to the trailing 12 months of billing determinants.`], calc: f, share: true };
    const o150 = res.elig.over150;
    if (!PV && c.alt === "D300" && o150 && o150.events.length) {
      const lst = o150.events.map((e) => `${e.date} ${e.kva.toFixed(0)} kVA${e.src === "WSP record" ? " (WSP record)" : ""}`).join(", ");
      o.dependsOn = `${site.id}_peaks`;
      o.discovery += ` Peaks above 150 kVA: ${lst}.${o150.d310Until ? ` Two fell within 365 days until ${o150.d310Until}, so the D310 test was met until then.` : ""}`;
      o.watch = [...(o.watch || []), `Holds only while the site keeps to at most one monthly peak above 150 kVA in any 365 days: a second one makes D310 apply again. Preventing the isolated peaks is the condition for this saving.`];
      o.risk = "Medium: depends on preventing further peaks above 150 kVA (see Prevent isolated demand peaks). No equipment.";
    }
    // An alternative whose charges cannot all be priced (e.g. EPCOR MC demand in kVA with no kVA data) would show the missing
    // charges as a saving: report it unquantified instead (audit 2026-10-24: a 7 kW shop showed "SC → MC $1,732").
    if (f.incomplete && f.incomplete.length) {
      Object.assign(o, { annual: null, year1: null, low: null, high: null, histAnnual: null, conf: INV, share: false,
        why: `Not quantified: these charges of the ${c.alt} rate cannot be calculated from the data supplied: ${f.incomplete.join(", ")}.${st === "undetermined" ? " Eligibility cannot be evaluated either." : ""}` });
      out.push(o); continue;
    }
    if (!best || f.annual > best.annual) best = o; out.push(o);
  }
  if (best && best.conf !== INV) best.combine = { rate: best.key.split("_rate_")[1] };
  if (res.contract && res.contract.cmp.annual > 0) {
    const f = res.contract.cmp;
    out.push({ key: `${sid}_contract`, site: site.name, title: "Contract (minimum) demand review", category: "Administrative",
      mechanism: "Billing Demand = max(metered, ratchet, contract); a contract level above actual demand sets the ratcheted demand charges.",
      discovery: `Contract ${site.contract} ${dunit} exceeds metered demand in ${res.contract.binds} of the trailing periods.`,
      rule: PV ? `${SN} contract (minimum) demand terms in the Electric Service Agreement; repayment obligations are not verified in this app.` : "ENMAX T&C s.14.9: reducing a Minimum Contract Demand requires repaying part of EPC's investment.", annual: f.annual, year1: f.annual, cost: null, om: 0, conf: INV,
      why: "Gross tariff saving is calculated, but any investment repayment required to reduce the contract demand is unknown.",
      approvals: `${SN} — amendment of the contract / minimum demand agreement.`, utility: true, equipment: false, partner: false,
      info: ["Minimum Demand Agreement (term, years completed, original investment)"], next: "Obtain the Minimum Demand Agreement and ask ENMAX for the repayment amount.",
      timeline: "Depends on ENMAX", risk: "Repayment is not refundable.", assumptions: f.notes, calc: f, share: true });
  }
  if (S.isolated && S.isolated.info.events.length && S.isolated.steady.annual > 1) {
    const st = S.isolated.steady, y1 = S.isolated.year1; const [, why] = confFrom(st, true);
    out.push({ key: `${sid}_peaks`, site: site.name, title: "Prevent isolated demand peaks", category: "Operational",
      mechanism: PV ? `Short peaks set metered demand for the month and the ratchet (${PV.text.ratchet}) for months afterwards.` : "Short peaks set Metered Demand for the month and the 90% ratchet for the next 12 months (Facilities and Transmission Demand charges).",
      discovery: S.isolated.info.events.slice(0, 6).map((e) => `${e.days.length > 1 ? e.days.join(" and ") : e.day}: ${e.peak.toFixed(0)} ${dunit} vs highest normal day ${e.next.toFixed(0)} ${dunit} (${e.minutes} min above)`).join("; ") + ` (${S.isolated.info.rule}).`,
      rule: PV ? `Billing demand includes ${PV.text.ratchet}.` : "Billing Demand = max(Metered, 90% × highest kVA in 365 days, Contract).", annual: st.annual, year1: y1.annual, cost: null, om: 0, conf: EST,
      why: why + " Assumes the events were avoidable (cause not yet confirmed).", approvals: "None (customer operations).", utility: false, equipment: false, partner: false,
      info: ["Customer explanation of each peak event"], next: "Review the event dates with the customer and agree start-up / staggering procedures.",
      timeline: "Immediate for metered demand; ratchet benefit can lag up to 12 months", risk: "Low", assumptions: [...st.notes, S.isolated.info.assumption], calc: st,
      combine: { mod: "isolated" }, share: false });
    const po = out[out.length - 1], pe = S.isolated.info.priorEvents;
    po.notes = po.notes || [];
    if (Math.abs(st.annual - y1.annual) >= 1) po.notes.push(`Steady state (no event for 12 months): $${Math.round(st.annual).toLocaleString("en-CA")}/yr. Year 1: $${Math.round(y1.annual).toLocaleString("en-CA")}, lower because peaks already in the ratchet window keep counting.`);
    if (pe && pe.length) po.discovery += ` Earlier peaks in the WSP's own ratchet records, also treated as avoidable events in the steady state: ${pe.map((x) => `${x.date} ${x.kva.toFixed(0)} kVA`).join(", ")}.`;
    const o150 = res.elig && res.elig.over150;
    if (o150 && o150.events.length && rc === "D310") po.notes.push(`Also the condition for the D310 → D300 rate review: D310 applies while two monthly peaks above 150 kVA fall within 365 days.`);
    if (o150 && o150.events.length && rc === "D300") po.notes.push(`A second monthly peak above 150 kVA within 365 days would move the site to D310.`);
  }
  const pf = res.pf || {};
  if (C.ratesFor(site.wsp).includes(rc) && !C.pfMatters(site.wsp, rc) && ["measured", "approximate"].includes(pf.reliability))
    out.push({ key: `${sid}_pf_none`, site: site.name, title: `Power factor correction — no tariff benefit on ${rc}`, category: "Demand & power factor",
      mechanism: PV ? `${rc} has no kVA-based or power-factor charge.` : `${rc} has no kVA demand charge.`, discovery: `PF method: ${pf.method}.`, rule: PV ? `${SN} ${C.rateLabel(site.wsp, rc)}: demand is billed in kW; no deficient power factor charge in the schedule.` : `ENMAX ${rc} rate schedule (per-day and per-kWh charges only).`,
      annual: 0, year1: 0, cost: null, conf: VER, why: "The tariff has no PF-dependent charge.", approvals: "", utility: false, equipment: false, partner: false, info: [], next: "None for billing purposes.", assumptions: [], share: false });
  const pfs = S.pf || []; const t95 = pfs.find((p) => Math.abs((p.info.targetPf || 0) - 0.95) < 1e-9) || pfs[1];
  if (t95 && t95.steady.annual > 1) {
    const st = t95.steady; const k = t95.info.maxKvar; const cost = k && opts.pfCost ? k * opts.pfCost : null;
    const skip = pf.lowLoadSkipped ? ` (${pf.lowLoadSkipped} low-load month${pf.lowLoadSkipped > 1 ? "s" : ""} under 10% of the year's peak left out)` : "";
    const tc = pf.minPfAtPeaks && pf.minPfAtPeaks < 0.9 ? (PV ? ` Measured PF at monthly peaks as low as ${pf.minPfAtPeaks.toFixed(2)}${skip} — below 90%.` : ` Measured PF at monthly peaks as low as ${pf.minPfAtPeaks.toFixed(2)} — below the 90% requirement in ENMAX T&C s.5.14.`) : "";
    const pfMech = !PV ? "ENMAX demand charges are billed on kVA. Raising PF lowers kVA for the same kW, reducing Facilities, Non-Ratcheted Demand and Transmission Demand charges."
      : site.wsp === "FortisAlberta" ? "FortisAlberta bills the greater of the kW charge and the kVA charge (kVA rates are 90% of kW rates), so the kVA charge applies whenever PF is below 90%. Raising PF removes that excess."
      : site.wsp === "ATCO Electric" ? "ATCO D31 adds a deficient power factor charge on kVA above 111% of kW when PF is below 90%. Raising PF removes it."
      : `${SN} ${rc} demand charges are billed on kVA. Raising PF lowers kVA for the same kW.`;
    out.push({ key: `${sid}_pf`, site: site.name, title: "Power factor correction to 0.95", category: "Demand & power factor",
      mechanism: pfMech,
      discovery: `PF method: ${pf.method}.${tc}`, rule: PV ? `${SN} ${C.rateLabel(site.wsp, rc)} — PF-dependent charges.` : "kVA-based Billing/Metered Demand charges (D300/D310/D410).", annual: st.annual, year1: t95.year1.annual,
      cost, om: 0, conf: EST, why: "Modelled correction (automatic switched capacitor bank assumed); requires engineering measurement and design." + (cost ? "" : " Equipment cost not entered."),
      approvals: `None from ${SN} for savings; electrical permit for installation.`, utility: false, equipment: true, partner: true,
      info: ["Power quality / harmonic survey", "Single-line diagram", "Contractor quote"], next: "Send the interval data and PF findings to the engineering partner for sizing and a quote.",
      timeline: "2–4 months incl. engineering; ratchet benefit can lag up to 12 months", risk: "Harmonic resonance and over-correction must be designed out.",
      assumptions: [...st.notes, ...(site.priorPeakKva || (site.priorPeak && C.demandUnit(site.wsp, rc) === "kVA") ? ["Steady state: the peak from before the file (prior-peak input) is assumed corrected in the same proportion as the file's highest-kVA period, so dropping that old peak is not counted as a PF saving."] : []),
        "Year 1 is lower than steady state: the ratchet keeps billing the uncorrected peaks for up to 12 months after installation.",
        k ? `Indicative correction capacity ≈ ${Math.round(k)} kVAR (max interval requirement) — not an engineering size.` : "Peak-based approximate method."],
      calc: st, combine: { mod: "pf" }, share: false });
  }
  const unit = new Map((S.unit || []).map((u) => [u.sel, u.r.steady.annual]));
  for (const ob of res.obs || []) {
    if (ob.sel === "peaks") continue; const per = unit.get(ob.sel);
    out.push({ key: `${sid}_ops_${ob.sel}`, site: site.name, title: `Investigate ${ob.sel.replace("_", " ")} load`, category: "Operational",
      mechanism: "Lower grid kWh reduces per-kWh distribution, transmission and rider charges (and retail energy at the customer's contract price).",
      discovery: "MEASURED: " + ob.measured + " HYPOTHESIS: " + ob.hypothesis, rule: "Per-kWh components of the selected rate.", annual: null, unitPerKw: per ?? null, cost: null, conf: INV,
      why: "The amount of reducible load is unknown until confirmed on site." + (per !== undefined ? ` Each 1 kW removed in these hours is worth about $${Math.round(per)}/yr ${site.retailRate || (site._d && site._d.retailRate) ? " incl. retail energy" + (site.retailRate ? "" : " at the assumed market rate") : " in wires charges plus retail energy"}.` : ""),
      approvals: "None", utility: false, equipment: false, partner: false, info: ["Customer operating schedule", "Equipment list and controls"],
      next: "Walk-through with the facility manager to identify loads running in these hours.", timeline: "Weeks", risk: "Low", assumptions: [], share: false });
  }
  if (S.battery) {
    const st = S.battery.steady, b = opts.battery;
    out.push({ key: `${sid}_battery`, site: site.name, title: S.battery.label, category: "Equipment", mechanism: `Discharging during monthly peaks lowers metered and (after 12 months) ratcheted ${dunit}.`,
      discovery: "User-configured simulation on interval data.", rule: `${dunit} demand charges; ratchet delays full benefit.`, annual: st.annual, year1: S.battery.year1.annual,
      cost: b.capex || null, om: b.om || 0, conf: EST, why: "Simple no-foresight controller; user cost assumptions." + (S.batteryPF ? ` A perfectly forecast dispatch would save up to $${Math.round(S.batteryPF.steady.annual).toLocaleString()}/yr (upper bound).` : ""),
      approvals: `${SN} interconnection review if export-capable; permits.`,
      utility: true, equipment: true, partner: true, info: ["Vendor quote", "Space and electrical capacity"], next: "Validate with the partner using the vendor's dispatch model.",
      timeline: "6–12 months", risk: "Savings depend on forecast accuracy and degradation.", upper: S.batteryPF ? S.batteryPF.steady.annual : null, assumptions: [...st.notes, S.battery.info.assumption], calc: st,
      combine: { mod: "battery" }, share: false });
  }
  if (S.solar) {
    const st = S.solar.steady, so = opts.solar, xr = S.solar.exportRate || {}, per = S.solar.kind === "period";
    const cr = per ? 0 : S.solar.credit || 0;
    // Demand savings are not counted in the headline (Drive: 02 Method and defaults, the sizing architecture and the
    // case A review all say solar mostly cuts the energy half of the bill); they are shown as a separate ESTIMATED upside.
    const kwhPart = per ? null : st.byComponent.filter(PER_KWH).reduce((a, c) => a + c.savings, 0) * st.factor;
    const demandPart = per ? null : st.annual - kwhPart;
    const pfPart = per ? 0 : st.byComponent.filter((c) => /_pf$/.test(c.key || "")).reduce((a, c) => a + c.savings, 0) * st.factor;
    const annual = per ? (S.solar.cautious !== null ? S.solar.cautious : S.solar.full) : kwhPart + cr;
    const pk = per ? [] : (S.solar.info.peaks || []).slice(-12), sunPk = pk.filter((x) => x.solarKw > 0);
    const ci = site.contractInfo || {};
    const band = ci.volume_band_min_pct ? `Retail contract band ${ci.volume_band_min_pct}% to ${ci.volume_band_max_pct || "?"}% of plan${ci.volume_band_basis ? ` (${ci.volume_band_basis})` : ""}: check that the lowest month stays inside it after solar and state the limit in kWh (02 Method and defaults). The analyzer has no planned volumes, so this is checked by hand.` : null;
    const fo = C.solarFinanceOpts(so);
    const fin = C.solarFinance({ annual1: annual, capex: so.capex || 0, om: so.om || 0, ...fo });
    const pc = (x) => `${+(x * 100).toFixed(2)}%`;
    const finNote = `Cash flow (${C.SOLAR_METHOD.source}${["esc", "itcRate", "taxRate", "degr"].some((k) => Math.abs(fo[k] - C.SOLAR_METHOD[k]) > 1e-9) ? ", with values changed for this analysis" : ""}): savings escalate ${pc(fo.esc)}/yr`
      + (fo.degr ? `, modules degrade ${pc(fo.degr)}/yr` : "") + `, ${fo.years} years; Clean Technology Investment Tax Credit ${pc(fo.itcRate)} of the solar cost in year 1 (eligibility to be confirmed by the customer's tax advisor); `
      + `CCA ${pc(fo.ccaFirst)} of (solar cost − credit) in year 1, then ${pc(fo.ccaRate)} of the remaining balance, at a ${pc(fo.taxRate)} tax rate. All ASSUMED.`;
    const retailSrc = site.retailRate !== null && site.retailRate !== undefined && site.retailRate !== "" ? (site.retailSource === "bill" ? "the customer's bill/contract" : "entered") : (site._d && site._d.retailRate ? "an ASSUMED market rate" : null);
    const xrTxt = xr.pool ? ` Exports credited at ${xr.rate !== null ? `an average $${xr.rate.toFixed(4)}/kWh` : "pool price"} (${xr.source}).` : xr.rate !== null && xr.rate !== undefined ? ` Exports credited at $${xr.rate}/kWh (${xr.source}).` : ` Exports not credited (${xr.source || "no export rate"}).`;
    const mg = xr.klass === "net" ? ` Net metering: ${xr.why}.` : xr.klass ? ` Micro-generation class: ${xr.klass}, because ${xr.why}.` : ` Micro-generation class not determined: ${xr.why}.`;
    const qk = so.basis === "quick" && so.quick ? so.quick : null;
    const basisTxt = so.auto ? `${so.basisNote} ` : so.basis === "quick" ? "Production is a ROUGH quick roof estimate, not a design. " + (so.kwacAuto ? `kW AC ASSUMED at a DC/AC ratio of ${C.SOLAR_METHOD.quickDcac}. ` : "") + (so.capexAuto ? `Installed cost ASSUMED from the ${C.solarCostLabel ? C.solarCostLabel() : "2026 quote curve (ASSUMED)"}, not a quote. ` : "") : so.basis === "aurora" ? "Production from the Aurora design export. " : so.basis === "pvwatts" ? "Production from a PVWatts export. " : so.basis === "typed" ? "Production: monthly yields typed in (source not recorded). " : "";
    out.push({ key: `${sid}_solar`, site: site.name, title: (so.auto ? "Solar potential (assumed starter system): " : qk ? "ROUGH ESTIMATE: " : "") + (per ? `Solar PV ${so.kwp} kWp` : S.solar.label), category: "Equipment",
      mechanism: PV ? `Self-consumed solar reduces delivered kWh and the ${SN} per-kWh charges on it; exports earn the export credit.` : "Self-consumed solar reduces inflow kWh (ENMAX charges apply to inflow only for micro-generators); exports earn the export credit.",
      discovery: per ? `Cumulative meter: ${Math.round(S.solar.info.productionKwh).toLocaleString()} kWh/yr of production laid over each billing period's use; up to ${Math.round(S.solar.info.selfRatio * 100)}% could be used on site.`
        : `Self-consumption ${Math.round(S.solar.info.selfRatio * 100)}% of modelled production. ${sunPk.length} of the last ${pk.length} monthly peaks fall while the modelled solar is producing${sunPk.length ? ` (${sunPk.slice(0, 4).map((x) => x.at).join(", ")}${sunPk.length > 4 ? ", …" : ""})` : ""}.`,
      rule: (PV ? `${SN} per-kWh charges.` : "ENMAX rate schedules: micro-generator rate charges apply to inflow only.") + " Export credit: Micro-Generation Regulation AR 27/2008 s.7(5), per 02 Method and defaults.",
      annual, year1: annual, low: per && S.solar.cautious !== null ? S.solar.cautious : null, high: per && S.solar.cautious !== null ? S.solar.full : null,
      cost: so.capex || null, om: so.om || 0, conf: EST,
      why: basisTxt + (per ? "Cumulative meter: valued two ways (02 Method and defaults). Cautious: every kWh at the export value. Full: each period's production up to that period's use at the on-site value, the rest at the export value. The real figure lies between them; the headline is the cautious value."
        : so.hourly ? "Hourly production from the imported PVWatts file." : "Monthly production totals are user inputs; intra-day shape is clear-sky.")
        + (retailSrc ? ` Retail energy valued at ${retailSrc}.` : " Retail energy savings NOT priced (no retail rate).") + (site.retailProduct === "fixed_block_plus_market" ? " The bill shows a fixed-price block with differences settled at market price, so a kWh saved may be worth the market price rather than the fixed price — confirm with the retail contract." : "") + xrTxt + mg,
      finance: so.capex ? fin : null, options: S.solarOptions || null, checks: S.solar.checks || [], periodRows: per ? S.solar.rows : null, onsitePerKwh: per ? S.solar.onsitePerKwh : null,
      demandUpside: demandPart, peaks: per ? null : pk,
      approvals: `${SN} interconnection; Micro-Generation Regulation eligibility (to be confirmed).`, utility: true, equipment: true, partner: true,
      info: ["Roof / ground area and structure", "Hourly production model", "Interconnection review", ...(so.kwac && !so.kwacAuto && !so.auto ? [] : ["Inverter size (kW AC) for the 150 kW micro-generation line"]), ...(so.capexAuto || so.auto ? ["Installed cost from a quote"] : []), ...(so.auto ? ["Roof area, orientation and structure (site visit)", "Aurora design for the chosen size"] : []), ...(band ? [] : ["Retail contract volume band (lowest and highest % of plan, how it is measured)"])], next: so.auto ? "If the customer wants to explore it: roof review, then an Aurora design to replace the assumed size and production." : "Run a site-specific production model and structural review.",
      timeline: "6–12 months", risk: "Demand charges are rarely reduced reliably by solar.",
      assumptions: [...st.notes, ...(per ? S.solar.info.notes.filter((n) => !st.notes.includes(n)) : []), S.solar.info.assumption,
        ...(per ? [] : [`Headline counts per-kWh charges and exports only. Demand charges ${demandPart - pfPart >= 0 ? "fall" : "rise"} by $${Math.abs(Math.round(demandPart - pfPart)).toLocaleString()}/yr in the model (ESTIMATED, not counted): hourly modelled solar cannot show whether a cloud passed during the 15 minutes that set a peak, and on kVA rates solar lowers kW but not kVAR.${Math.abs(pfPart) >= 0.5 ? ` The power factor surcharge ${pfPart >= 0 ? "falls" : "rises"} by $${Math.abs(Math.round(pfPart)).toLocaleString()}/yr (ESTIMATED, not counted): solar lowers the kWh the utility delivers but not the kVARh, so the billing average PF ${pfPart >= 0 ? "improves" : "drops"}. Confirm with the utility how PF is measured on a self-generation account; PF correction would remove this.` : ""}`]),
        ...(qk ? [qk.note, `Production could be ${Math.round(qk.low).toLocaleString()}–${Math.round(qk.high).toLocaleString()} kWh/yr on the reference range (${Math.round(qk.yieldLow)}–${Math.round(qk.yieldHigh)} kWh/kWp); savings move roughly in proportion. Replace with the Aurora design before customer use.`] : so.basisNote ? [so.basisNote] : []),
        ...(band ? [band] : []), ...(S.solar.checks || []), ...(res.facility ? res.facility.notes : []),
        ...(S.designs && S.designs.length > 1 ? [`${S.designs.length} designs entered for this site: ${S.designs.map((d) => `${d.name} ${d.kwp} kW DC${d.kwac ? ` / ${d.kwac} kW AC` : ""}, ${Math.round(d.kwh).toLocaleString()} kWh/yr`).join("; ")}. The headline uses ${S.designs[0].name}; settle one design before quoting.`] : []),
        ...(res.retailOutlook ? res.retailOutlook.rows.map((r) => `At the dated price from ${r.from}${r.label ? ` (${r.label})` : ""}, ${(r.rate * 100).toFixed(3)}¢/kWh: solar worth about $${Math.round(r.solarAt ? r.solarAt.low : 0).toLocaleString()}${r.solarAt && r.solarAt.high ? `–$${Math.round(r.solarAt.high).toLocaleString()}` : ""}/yr (CALCULATED).`) : []),
        finNote, "Solar is not included in the site's combined total; it is a capital measure shown on its own."],
      designs: S.designs && S.designs.length > 1 ? S.designs : null,
      calc: st, combine: null, share: false });
  } else if (res.cons && res.engine && res.cons.annualKwh) {
    let ds = null; if (res.profile) { const w = res.profile.wk; const tot = w.reduce((a, v) => a + (v || 0), 0); ds = w.slice(8, 18).reduce((a, v) => a + (v || 0), 0) / tot; }
    out.push({ key: `${sid}_solar_screen`, site: site.name, title: "Solar PV — preliminary feasibility screening", category: "Equipment",
      mechanism: "Solar reduces per-kWh charges and retail energy; it rarely reduces kVA demand charges.",
      discovery: `Annualized consumption ${Math.round(res.cons.annualKwh).toLocaleString()} kWh` + (ds ? `; ${Math.round(ds * 100)}% of average weekday energy falls 08:00–18:00.` : "."),
      rule: "Per-kWh components of the selected rate; micro-generation inflow-only rule.", annual: null, cost: null, conf: INV,
      why: "No production model entered (enter monthly kWh/kWp from PVWatts or NRCan to model it).", approvals: "Interconnection", utility: true, equipment: true, partner: true,
      info: ["Roof area / orientation", "Monthly specific yield", "Retail and export rates"], next: "Evaluate after the administrative and operational items.", assumptions: [], share: false });
  }
  if (S.chp) {
    const H = C.CHP, R = S.chp, st = R.steady, kw = R.chpKw;
    const elec = st.byComponent.filter(PER_KWH).reduce((a, c) => a + c.savings, 0) * st.factor;
    const mwh = (R.info.kwhEliminated || 0) / 1000 * st.factor;
    const fuel = mwh * H.heatRate * H.gasPerGJ, om = mwh * 1000 * H.om, heat = mwh * H.heatPerMWh / H.boilerEff * H.gasPerGJ;
    const low = elec - fuel - om, high = low + heat, cost = kw * H.costPerKw;
    const f = (x) => `$${Math.round(x).toLocaleString()}`;
    out.push({ key: `${sid}_chp`, site: site.name, title: `Combined heat and power (CHP) — what's possible: ${kw} kW`, category: "Equipment",
      mechanism: "A natural-gas engine-generator makes electricity on site around the clock; its waste heat replaces boiler gas for space or process heat. It pays when gas is cheap relative to grid power and the heat is used.",
      discovery: `Overnight base load ${res.profile.baseKw.toFixed(1)} kW (measured), so a ${kw} kW unit could run around the clock without exporting: about ${Math.round(mwh).toLocaleString()} MWh a year at ${Math.round(H.avail * 100)}% availability.`,
      rule: "Per-kWh grid charges avoided (energy, per-kWh delivery, Local Access Fee). Demand charges NOT counted: one unit trip during a peak can set a 12-month ratchet.",
      // low/high are already net of fuel and O&M, so om stays 0 here (finish() would subtract it a second time: v7.16 fix).
      // INVESTIGATION REQUIRED until gas bills show the heat load: without heat use the screening is a loss (directive v2.0 s.5.3).
      annual: high, low: Math.min(low, high), high, year1: high, cost, om: 0, omIncluded: Math.round(om), conf: INV,
      why: `ASSUMED screening. Electricity avoided ${f(elec)}/yr; gas ${f(fuel)}/yr (heat rate ${H.heatRate} GJ/MWh at $${H.gasPerGJ}/GJ delivered); O&M ${f(om)}/yr ($${H.om}/kWh). `
        + `Low case ${f(low)}/yr if no heat is used; high case ${f(high)}/yr if all recovered heat (${H.heatPerMWh} GJ/MWh) replaces a ${Math.round(H.boilerEff * 100)}% boiler. `
        + `Installed cost ${f(cost)} at $${H.costPerKw.toLocaleString()}/kW (ASSUMED); simple payback ${high > 0 ? (cost / high).toFixed(1) + " yr" : "none"} with heat used${low > 0 ? `, ${(cost / low).toFixed(1)} yr without` : ", none without"}.`,
      approvals: "Gas service upgrade check; WSP interconnection (parallel generation); air permit check.", utility: true, equipment: true, partner: true,
      info: ["Natural gas bills (12 months) and the heating / process heat load", "Gas service capacity", "Vendor quote", "Space and noise constraints"],
      next: "If the customer wants to explore it: get 12 months of gas bills to confirm the heat load, then a vendor sizing and quote.",
      assumptions: ["Not included in the combined total or the best case: CHP overlaps solar and other kWh measures.", "Federal fuel charge on natural gas removed April 1, 2025; no carbon cost assumed.",
        "Natural-gas CHP counting useful heat can meet Alberta's micro-generation emissions test (418 kg/MWh of electricity and/or useful heat); not needed if the unit never exports."],
      combine: null, share: false });
  }
  if (S.solar && S.solar.club) {
    const K = C.SOLAR_CLUB, z = S.solar.club, so = opts.solar, c = (x) => `${(x * 100).toFixed(2)}¢`, m = (x) => `$${Math.round(x).toLocaleString()}`;
    const rateLine = `Solar Club HI ${c(K.hi)}/kWh, LO ${c(K.lo)}/kWh (term: ${K.loTerm}), ${(K.cashBack * 100).toFixed(0)}% cash back on imports in HI months, the same rate on imports and exports; retrieved ${K.retrieved} from solarclub.ca (shared rates v${K.version}). NOT yet checked by a reviewer.`;
    const ck = contractNote(site, "switching this site to a Solar Club retailer");
    const cmp = z.R === null ? "Not compared: no current retail energy rate is entered." : `Compared with the current retail energy rate of ${c(z.R)}/kWh from ${z.Rsrc}, on the same solar, with exports also credited at that rate (s.7(5) small micro-generator).`;
    out.push({ key: `${sid}_solarclub`, site: site.name, title: `Solar Club HI/LO rates with solar PV ${so.kwp} kWp (scenario)`, category: "Equipment",
      mechanism: "On Solar Club, one retail rate applies to both the kWh bought and the kWh exported in a billing period. Choosing HI in months when solar produces more than the site uses earns the high rate on the surplus; LO keeps the energy rate low in the other months.",
      discovery: `${z.nHi} of ${z.months} billing periods have modelled production above measured use${z.nHi ? "" : ", so the HI rate would never pay"}. Best choice each period: ${z.rows.map((r) => `${r.start.slice(0, 7)} ${r.best}`).join(", ")}.`,
      rule: "Retail product terms (solarclub.ca FAQ and the energy marketer's rates page), not a tariff. Micro-Generation Regulation AR 27/2008 for the small micro-generator class.",
      annual: z.savingSeason, low: z.savingSeason, high: z.savingBest, year1: null, cost: null, om: 0, conf: z.blocked || z.R === null || !z.nHi || ck.level === "block" ? INV : EST,
      why: rateLine + " " + cmp + ` The headline follows the usual season (HI March–October, LO November–February). Picking the best rate every billing period would give up to $${Math.round(z.savingBest).toLocaleString()}/yr, an upper bound: it needs a switch at exactly the right time each cycle and the plan's switching rules confirmed.`
        + (ck.level === "block" ? " " + ck.text : "")
        + (z.blocked ? " The site does not meet a published eligibility rule (see assumptions), so this is shown for discussion only." : "")
        + (!z.nHi ? " Solar never produces more than the site uses in a billing period, so the HI rate never pays: any difference is only LO against the current energy rate, a retail-offer comparison rather than a solar benefit." : ""),
      approvals: "Solar Club / energy marketer enrolment; exit from the current retail contract; bidirectional meter from the wire owner.", utility: false, equipment: true, partner: false,
      info: ["Written confirmation from Solar Club that this site qualifies", "Current retail contract term and exit fee", ...(z.R === null ? ["Current retail energy rate from a bill"] : [])],
      next: "Check the rates in Tariff database, then confirm eligibility with Solar Club before showing this to the customer.",
      timeline: "With the solar install", risk: "Retail rates change; LO is fixed only to its expiry. The best-choice figure assumes the rate is switched at the right time each billing cycle.",
      assumptions: [
        `Energy cost each period = rate × (use − production). Best choice: ${m(z.best)}/yr${z.cur !== null ? `; current rate: ${m(z.cur)}/yr` : ""}. Following the usual season instead (HI March–October, LO November–February) would cost ${m(z.season)}/yr${z.season > z.best + 0.5 ? `, ${m(z.season - z.best)} more` : ""}: choose HI only in months with a surplus. Retail energy only; wires charges do not change with the retailer. CALCULATED from MEASURED use and modelled production.`,
        ...(z.cur !== null ? [`Of the best-choice difference of ${m(z.savingBest)}/yr, ${m(z.rateGapPart)} is only the LO rate being ${z.R > K.lo ? "below" : "above"} the current rate on every kWh, and ${m(z.hiPart)} is the HI rate on months of surplus. ${Math.abs(z.rateGapPart) > Math.abs(z.hiPart) ? "Most of it is a plain rate comparison: compare with other fixed-rate offers before crediting it to solar." : ""}`] : []),
        `Admin fee: Park Power example ${m(z.adminYr)}/yr ($${K.adminMonth}/month); varies by marketer. ${z.curAdmin !== null ? `Current admin ${m(z.curAdmin)}/yr. ` : ""}Not included in the figures above.`,
        `Variable product (${K.variable}) not modelled. Cash back applies only on HI and is not counted.`,
        ...z.elig.map((e) => `Eligibility — ${e.test}: ${e.status === "meets" ? "meets" : e.status === "does_not_meet" ? "DOES NOT MEET as published" : "to confirm"}. ${e.detail}`),
        ...K.conflicts.map((x) => "Source conflict: " + x), "Retail contract: " + ck.text,
        "Not included in the combined total: a retail-product scenario shown on its own."],
      clubRows: z.rows, calc: null, combine: null, share: false });
  }
  if (S.placement) {
    const P = S.placement, T = P.terms, m = (x) => `$${Math.round(x).toLocaleString()}`, so = opts.solar;
    const lv = { block: "BLOCKER", warn: "CHECK", ok: "OK", info: "NOTE" };
    out.push({ key: `${sid}_placement`, site: site.name, title: `Third-party placement: solar ${so.kwp} kWp${P.value.pfSteady ? " + PF correction" : ""}, ${m(T.creditMonth)}/month credit (scenario)`, category: "Financing / ownership",
      mechanism: `A partner installs, owns, insures and maintains the equipment on this meter and keeps the bill savings and export credits. The customer pays a shadow bill (as if nothing changed) less a ${m(T.creditMonth)}/month credit for ${T.termYears} years, can buy the equipment from year ${T.buyoutYear} for ${m(T.buyoutPrice)} stepping down ${m(T.buyoutStep)}/yr, and owns it for $1 at year ${T.termYears}.`,
      discovery: `Equipment value ${m(P.value.steady)}/yr steady state (solar ${m(P.value.solarLow)}${P.value.solarHigh > P.value.solarLow + 1 ? `–${m(P.value.solarHigh)}` : ""} + PF ${m(P.value.pfSteady)}); the customer receives ${m(T.creditYr)}/yr, ${P.host.shareOfTermValue === null ? "?" : Math.round(P.host.shareOfTermValue * 100)}% of the value over the term. Owner: net cost ${m(P.cost.ownerNet)} after the ITC, ${P.owner.payback ? `simple payback ${P.owner.payback.toFixed(1)} years` : "no payback"}${P.owner.irr !== null ? `, IRR ${(P.owner.irr * 100).toFixed(1)}% over the term` : ""}.`,
      rule: "Commercial structure, not a tariff. Micro-Generation Regulation AR 27/2008 (sizing, s.7(5) export credit); Electric Utilities Act retail rules and the retail contract (customer of record, resale) to be reviewed by counsel.",
      annual: T.creditYr, year1: T.creditYr, cost: 0, om: 0, conf: P.blocked ? INV : EST,
      why: (P.blocked ? "Shown for discussion only: at least one BLOCKER below must be cleared first. " : "") + P.method,
      approvals: `Customer board / owner approval; ${site.wsp} micro-generation application; retailer consent where the contract lists this account; legal review of the agreement.`, utility: true, equipment: true, partner: true,
      info: ["Retail contract (accounts listed, exclusivity, account-change and early termination terms)", "WSP position on sizing", "Roof condition and remaining life", "PF correction quote", "Owner's tax position"],
      next: "Clear the BLOCKER items, then compare the customer's three options (placement, buyout at year " + T.buyoutYear + ", direct purchase) with their own numbers.",
      timeline: "3–9 months incl. agreement and interconnection", risk: "The owner carries production and export-rate risk; the customer carries contract and counterparty risk.",
      assumptions: [...P.checks.map((c) => `${lv[c.level]} — ${c.text}`), `Customer options over ${T.life} years at ${(T.discount * 100).toFixed(1)}%: placement with transfer at year ${T.termYears} NPV ${m(P.host.npvTransfer)}; buyout at year ${T.buyoutYear} NPV ${m(P.host.npvBuyout)}${P.host.npvDirect !== null ? `; direct purchase NPV ${m(P.host.npvDirect)}` : ""}.`, T.src,
        "Not included in the combined total: it replaces the direct solar and PF measures for this meter."],
      placement: P, calc: null, combine: null, share: false });
  }
  for (const r of res.recon || []) {
    const bad = (r.rows || []).filter((x) => /DISCREPANCY/.test(x.flag));
    if (bad.length) out.push({ key: `${sid}_billing_${r.period}`, site: site.name, title: `Potential billing discrepancy (${r.period})`, category: "Administrative",
      mechanism: "Invoice charges differ from the published tariff applied to the billed determinants.",
      discovery: bad.filter((x) => x.invoice !== null).map((x) => `${x.category}: invoice $${x.invoice.toFixed(2)} vs calculated $${x.calc.toFixed(2)}`).join("; "),
      rule: PV ? `${SN} Terms and Conditions — billing correction rules not verified in this app.` : "ENMAX T&C s.4.9 — errors are corrected if found within 24 months.", annual: null, cost: 0, conf: INV,
      why: "Variance not yet explained; could be grouping, rounding, prior-period adjustments or read-date differences.", approvals: `Retailer / ${SN} billing review`,
      utility: true, equipment: false, partner: false, info: ["Full invoice detail", "Meter read data"], next: "Review line items; if unexplained, request a billing review through the retailer.", assumptions: [], share: true });
  }
  const hd = res.hufBd && res.hufBd.matched === res.hufBd.total ? null : hufDemandFinding(res);
  if (hd && res.hufBd) hd.notes.push(`The engine's billing demand matches the HUF's other demand codes in ${res.hufBd.matched} of ${res.hufBd.total} comparisons.`);
  if (hd) out.push({ key: `${sid}_huf_demand`, site: site.name, title: "Billed demand held up by past peaks (WSP demand records)", category: "Operational",
    mechanism: "The WSP file reports a second demand value well above the month's metered demand in several months. If that value is the billed (ratcheted) demand, short peaks are setting demand charges for months afterwards.",
    discovery: "MEASURED (from the HUF): " + hd.text, rule: `Demand type code definitions (AUC Rule 004, Table A5-15) and the ${site.wsp} demand ratchet terms — not yet verified in this app.`,
    annual: null, cost: null, conf: INV, why: res.engine ? "Compare with the reconstructed bill and an invoice before relying on it." : `No verified ${site.wsp} tariff is loaded, so the value of avoiding these peaks cannot be calculated.`,
    approvals: "None (customer operations).", utility: false, equipment: false, partner: false,
    info: ["Invoice showing billed demand", `${site.wsp} tariff schedule (ratchet %, look-back period, demand rates)`, "Customer explanation of the peak events"],
    next: "Confirm what the demand codes mean on an invoice, then review the peak dates with the customer to find the cause.", timeline: "Weeks; ratchet relief can lag up to 12 months",
    risk: "Low", assumptions: hd.notes, share: false });
  return out.map(finish).sort((a, b) => (b.annual || 0) - (a.annual || 0));
}
function hufDemandFinding(res) {
  for (const h of res.huf || []) {
    const per = new Map();
    for (const d of h.demand) {
      if (d.value === null) continue;
      const key = d.start + "|" + d.uom;
      const x = per.get(key) || { start: d.start, uom: d.uom, met: null, other: [] };
      if (d.code === "4080") x.met = d.value; else x.other.push(d);
      per.set(key, x);
    }
    const ps = [...per.values()].filter((p) => p.met !== null).sort((a, b) => a.start.localeCompare(b.start));
    const hi = ps.filter((p) => p.other.some((o) => o.value > p.met * 1.15 + 1));
    if (hi.length < 2) continue;
    const uom = [...new Set(hi.map((p) => p.uom))].join("/") || "KW";
    const top = (p) => p.other.reduce((a, b) => (b.value > a.value ? b : a));
    const ex = hi.slice(0, 4).map((p) => { const o = top(p); return `${p.start.slice(0, 7)}: metered ${p.met.toFixed(1)} ${uom} vs code ${o.code} ${o.value.toFixed(1)} ${uom}`; });
    const notes = [];
    const ratios = hi.map((p) => { const i = ps.indexOf(p); const prior = Math.max(...ps.slice(Math.max(0, i - 11), i + 1).map((x) => x.met)); return top(p).value / prior; });
    const r0 = ratios[0];
    if (ratios.every((r) => Math.abs(r - r0) < 0.005)) notes.push(`Calculated: in every such month the higher value equals ${(r0 * 100).toFixed(1)}% of the highest metered demand in the preceding 12 months. That pattern is consistent with a demand ratchet, but the code definition is not verified.`);
    notes.push(`Highest monthly metered demand ${Math.max(...ps.map((p) => p.met)).toFixed(1)} ${uom}; lowest ${Math.min(...ps.map((p) => p.met)).toFixed(1)} ${uom}.`);
    return { text: `In ${hi.length} of ${ps.length} periods another demand code exceeds metered demand (code 4080) by more than 15% — ${ex.join("; ")}.`, notes };
  }
  return null;
}

function combined(sd, res, opts) {
  const opps = res.opps.filter((o) => o.combine); const out = {};
  for (const [label, levels] of [["verified", [VER]], ["all", [VER, EST]]]) {
    // A measure that loses money on its own is not part of the best combined result (v7.16: a 50 kW battery at -$229/yr was pulling the total down).
    const ch = opps.filter((o) => levels.includes(o.conf) && o.annual > 0);
    if (!ch.length) { out[label] = null; continue; }
    const alt = (ch.find((o) => o.combine.rate) || { combine: {} }).combine.rate || null;
    const mods = ch.filter((o) => o.combine.mod).map((o) => o.combine.mod);
    const title = "Combined: " + ch.map((o) => o.title).join(" + ");
    let r;
    if (mods.length && sd.prof) { // with PF correction, the assumed prior peak is corrected in proportion too, as in the PF measure itself (v7.16)
      r = scenario(sd, (p) => { let x = p; const info = []; for (const m of mods) { const [y, i] = applyMod(m, x, opts, res.unit); x = y; info.push(i); } return [x, { steps: info }]; }, title, opts.rateDate, alt, mods.includes("pf"));
    } else if (mods.includes("pf") && sd.dataType === "billing_period") {
      const kw = new Map(sd.periods.map((p) => [p.start, p.kw]));
      r = periodScenario(sd, (k, p) => p && kw.get(p.start) ? Math.min(k, kw.get(p.start) / 0.95) : k, title, opts.rateDate, alt);
    } else {
      const c = compareRuns(title, sd.site, sd.ttm, sd.hist, sd.ttm, sd.hist, C.params(sd.site, null, opts.rateDate), C.params(sd.site, alt, opts.rateDate));
      r = { label: title, steady: c, year1: c, info: {} };
    }
    r.included = ch.map((o) => o.key); r.sumStandalone = ch.reduce((a, o) => a + (o.annual || 0), 0);
    if (mods.includes("solar")) { const so = res.S.solar; r.steady.annual += so.credit || 0; }
    out[label] = r;
  }
  return out;
}
/** Micro-generation class of a solar scenario (02 Method and defaults, Micro-Generation Regulation AR 27/2008):
 *  "large" from 150 kW AC, or when the site has an interval meter (s.3(4): a small micro-generator with an interval
 *  meter is treated as large); "small" under 150 kW AC on a non-interval meter; null when kW AC is not entered. */
function microGenClass(sd, kwac) {
  const meters = new Set((sd.huf || []).flatMap((h) => (h.usage || []).map((u) => u.meterType)).filter(Boolean));
  if ((sd.files || []).some((f) => f.meterType === "cumulative" || /cumulative/i.test(f.layout || ""))) meters.add("C");
  const meter = meters.has("I") ? "interval" : meters.has("C") ? "cumulative" : null;
  const ok = kwac !== null && kwac !== undefined && kwac !== "" && !isNaN(kwac) && +kwac > 0;
  const L = C.SOLAR_METHOD.largeKwAc;
  if (ok && +kwac >= L) return { klass: "large", meter, why: `${+kwac} kW AC is at or above ${L} kW (s.7(5))` };
  if (!ok) return { klass: null, meter, why: `kW AC not entered, so the ${L} kW test cannot be applied` };
  // 02 v1.2: only a small micro-generator that asks for an interval meter is deemed large (s.3(3), s.3(4));
  // an interval meter the utility installed on its own (what the HUF shows) is not a request.
  return { klass: "small", meter, why: `${+kwac} kW AC is under ${L} kW (s.7(5))${meter === "interval" ? "; the HUF's interval meter was not requested by the customer, so s.3(4) does not apply" : ""}` };
}
C.microGenClass = microGenClass;
/** Export credit for solar (02 Method and defaults): a rate entered on the Analyze tab or read from the customer's
 *  bill/contract wins (a retailer can agree a rate in writing). Otherwise small micro-generators are credited at the
 *  retailer's energy rate, large ones at pool price for each interval (AESO hourly prices from Settings when loaded),
 *  else the expected pool price entered for this analysis, else the team default from Settings (ASSUMED). */
function solarExport(site, opts, sd) {
  const ok = (x) => x !== null && x !== undefined && x !== "" && !isNaN(x);
  const so = opts.solar || {}, mg = microGenClass(sd, so.kwac);
  const base = { klass: mg.klass, meter: mg.meter, why: mg.why, pool: false };
  if (ok(so.exportRate)) return { ...base, rate: +so.exportRate, source: "entered for this analysis", assumed: false, override: true };
  if (ok(site.exportRate)) return { ...base, rate: +site.exportRate, source: "customer's bill / contract", assumed: false, override: true };
  const NM = provOf(site) && provOf(site).netMetering;
  if (NM) return netMeterExport(site, so, sd, NM);
  if (mg.klass === "small") {
    if (ok(site.retailRate)) return { ...base, rate: +site.retailRate, source: `the retailer's energy rate (${site.retailSource === "bill" ? "bill / contract" : "entered"}), s.7(5) small micro-generator`, assumed: false };
    if (site._d && ok(site._d.retailRate)) return { ...base, rate: +site._d.retailRate, source: "the ASSUMED market energy rate (Settings), s.7(5) small micro-generator", assumed: true };
    return { ...base, rate: null, source: "not priced: small micro-generators are credited at the retailer's energy rate, which is not entered" };
  }
  if (mg.klass === "large") {
    if (POOL && sd.prof) return { ...base, rate: null, pool: true, source: "AESO hourly pool price for each exported interval (Settings import), s.7(5) large micro-generator", assumed: false };
    if (ok(so.poolPrice)) return { ...base, rate: +so.poolPrice, source: "expected pool price entered for this analysis (an expectation, not a contract rate), s.7(5) large micro-generator", assumed: true };
    if (site._d && ok(site._d.exportRate)) return { ...base, rate: +site._d.exportRate, source: "the team's ASSUMED expected pool price (Settings), s.7(5) large micro-generator", assumed: true };
    return { ...base, rate: null, source: "not priced: large micro-generators earn pool price; import AESO pool prices in Settings or enter an expected pool price" };
  }
  return { ...base, rate: null, source: `not priced: ${mg.why}` };
}
C.solarExport = solarExport;
/** Net metering outside Alberta (a provider's netMetering block): exports offset imports kWh for kWh at the account's own rate,
 *  so a surplus kWh is worth the price of the account's last kWh in that billing (its marginal block). Size limits are warnings. */
function netMeterExport(site, so, sd, NM) {
  const kwac = so.kwac !== null && so.kwac !== undefined && so.kwac !== "" && !isNaN(so.kwac) ? +so.kwac : null;
  const day = Math.floor(Date.now() / DAY), ps = (sd.ttm || sd.periods || []).filter((p) => p.kwh !== null && p.kwh !== undefined);
  const m = ps.map((p) => NM.marginal(p.kwh, site.rate, day, site)).filter((x) => x !== null);
  const rate = m.length ? m.reduce((a, b) => a + b, 0) / m.length : null;
  const why = kwac === null ? "kW AC not entered, so the size limits cannot be checked"
    : `${kwac} kW AC${kwac > NM.capKwAc ? `: ${NM.overText || `over the ${NM.capKwAc} kW net metering limit, needs the utility's written approval`}` : kwac > NM.pendingKwAc ? `: over ${NM.pendingKwAc} kW, which a pending rule change would move off the retail-rate credit` : ` is within the ${NM.pendingKwAc} kW and ${NM.capKwAc} kW lines`}`;
  return { klass: "net", meter: null, why, pool: false, rate, assumed: false, netMetering: true, kwac, capKwAc: NM.capKwAc, pendingKwAc: NM.pendingKwAc,
    surplusRate: NM.surplusRate ?? null, surplusFrom: NM.surplusFrom || null, rebate: NM.rebate || null, ...nmYearEnd(site, so, NM),
    source: rate === null ? `not priced: ${(NM.unpriced && NM.unpriced(site.rate)) || `${NM.rule}; the account's rate code or kWh is missing`}`
      : `${NM.rule}; $${rate.toFixed(4)}/kWh is the average price of the account's last kWh each billing (Rate ${site.rate})` };
}
C.netMeterExport = netMeterExport;
/** Annual kWh bank (FortisBC RS 95): the price paid for kWh left in the bank at the yearly settlement. It is set outside the
 *  utility's own tariff (BC Hydro RS 3808 Tranche 1), so it is never built in: entered for this analysis, on the site, or in
 *  Settings, else the leftover kWh are shown and not credited. */
function nmYearEnd(site, so, NM) {
  if (!NM.bank) return {};
  const ok = (x) => x !== null && x !== undefined && x !== "" && !isNaN(x);
  const [v, src] = ok(so.nmYearEnd) ? [+so.nmYearEnd, "entered for this analysis"] : ok(site.nmYearEnd) ? [+site.nmYearEnd, "entered on the site"]
    : site._d && ok(site._d.nmYearEnd) ? [+site._d.nmYearEnd, "team value in Settings"] : [null, null];
  return { bank: NM.bank, yearEndRate: v, yearEndSource: src };
}
/** One year of a kWh bank. rows: [{ start, end, exp, imp }] per billing (days; exp = kWh exported beyond that billing's own use,
 *  imp = kWh still bought in that billing after its own solar). Each billing first draws on the bank, then adds its excess. The
 *  bank is settled at the first meter reading after the settlement date (bank.month/bank.day, e.g. March 31), so the year runs
 *  from the billing after that reading round to it. Steady state: the bank starts the year empty. → { drawn, leftover, settleEnd } */
function nmBankYear(rows, bank) {
  const rs = rows.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start); if (!rs.length) return { drawn: 0, leftover: 0, settleEnd: null };
  let k = -1;
  for (let i = 0; i < rs.length; i++) { const y = +iso(rs[i].end).slice(0, 4), cut = dayOf(`${y}-${String(bank.month).padStart(2, "0")}-${String(bank.day).padStart(2, "0")}`);
    if (rs[i].end > cut && rs[i].start <= cut) { k = i; break; } }
  const order = k < 0 ? rs : [...rs.slice(k + 1), ...rs.slice(0, k + 1)];
  let b = 0, drawn = 0;
  for (const r of order) { const d = Math.min(b, Math.max(0, r.imp)); b -= d; drawn += d; b += Math.max(0, r.exp); }
  return { drawn, leftover: b, settleEnd: k < 0 ? null : iso(rs[k].end) };
}
C.nmBankYear = nmBankYear;
/** Words for the bank result, shared by the interval and billing-period methods. */
function nmBankNote(xr, bk) {
  const yr = xr.yearEndRate, L = Math.round(bk.leftover).toLocaleString();
  return `${Math.round(bk.drawn).toLocaleString()} kWh of excess is banked and used on later bills at the energy charge; ${L} kWh is left in the bank at the yearly settlement`
    + (bk.leftover < 0.5 ? "" : yr !== null && yr !== undefined ? ` and is paid at $${yr.toFixed(4)}/kWh (${xr.bank.label}, ${xr.yearEndSource})` : ` and is not credited: the settlement price (${xr.bank.label}) is not entered (Settings → Market rate assumptions)`)
    + (bk.settleEnd ? "" : "; no billing spans the settlement date, so the bank was run in date order");
}
/** Solar production (kWh) on one day: the hourly file's 24 hours or the month's yield spread evenly over its days.
 *  The 8760 has no Feb 29, so Feb 29 uses Feb 28's production (02 Method and defaults). */
const CUM_DAYS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334], MON_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function dayProduction(so, day) {
  const t = new Date(day * DAY), m = t.getUTCMonth(), d = Math.min(t.getUTCDate(), m === 1 ? 28 : 31);
  if (so.hourly) { const i0 = (CUM_DAYS[m] + d - 1) * 24; let s = 0; for (let h = 0; h < 24; h++) s += so.hourly[i0 + h] || 0; return s * so.kwp; }
  return so.kwp * so.yields[m] / MON_DAYS[m];
}
C.dayProduction = dayProduction;
/** Solar on billing-period data (cumulative meters), 02 Method and defaults: each period's production is laid over
 *  that period's measured use. Valued two ways — cautious: every kWh at the export value; full: production up to the
 *  period's use at the on-site value (the bill recalculated with that many fewer kWh, so every per-kWh charge of the
 *  tariff is included) plus the rest at the export value. The real figure lies between them. */
// A power factor surcharge (BC Hydro, Penticton) is a % of the bill but moves with PF, not kWh: solar lowers billed kWh and not
// kVARh, so the modelled average PF can fall. That change is shown with the demand change, not counted in the headline.
const PER_KWH = (c) => c.group !== "tax" && !/_pf$/.test(c.key || "") && (c.group === "laf" || /^per_kwh|^pct_kwh|^pct_of_/.test(c.basis || ""));
function periodSolar(sd, so, rd, xr) {
  const days = sd.ttm.reduce((a, p) => a + (p.end - p.start), 0);
  if (days < 360) return { error: `Solar not valued: the cumulative-meter method needs the trailing 12 full months of billing periods, and this file has ${days} days. Ask for a longer HUF.` };
  const rows = sd.ttm.map((p) => {
    let prod = 0; for (let d = p.start; d < p.end; d++) prod += dayProduction(so, d);
    const use = p.kwh || 0, used = Math.min(prod, use);
    return { start: iso(p.start), end: iso(p.end - 1), use, prod, used, excess: prod - used };
  });
  const prop = sd.ttm.map((p, i) => {
    const u = rows[i].used; if (!u || !p.kwh) return p; const f = (p.kwh - u) / p.kwh, sc = (x) => x === null || x === undefined ? x : x * f;
    const q = { ...p, kwh: p.kwh - u, on: sc(p.on), off: sc(p.off) };
    if (p.daily) { q.daily = new Map(); for (const [d, v] of p.daily) q.daily.set(d, { ...v, h: v.h ? v.h.map((x) => x * f) : v.h, kwh: v.kwh * f, on: v.on * f, off: v.off * f, pool: (v.pool || 0) * f, poolKwh: (v.poolKwh || 0) * f, poolMiss: (v.poolMiss || 0) * f }); }
    return q;
  });
  const label = `Solar PV ${so.kwp} kWp (monthly production over measured monthly use)`;
  const bp = C.params(sd.site, null, rd);
  const steady = compareRuns(label, sd.site, sd.ttm, sd.hist, prop, sd.hist, bp, bp);
  const k = steady.factor, sum = (f) => rows.reduce((a, r) => a + r[f], 0) * k;
  const productionKwh = sum("prod"), usedKwh = sum("used"), exportedKwh = sum("excess");
  // 02: the on-site value counts only per-kWh charges (energy, volumetric delivery, per-kWh riders, LAF / municipal %);
  // demand and daily charges are held fixed because a cumulative meter cannot show solar lowering them.
  const changed = steady.byComponent.filter((c) => Math.abs(c.savings) > 0.005);
  const kept = changed.filter(PER_KWH), held = changed.filter((c) => !PER_KWH(c));
  const onsite = kept.reduce((a, c) => a + c.savings, 0) * k;
  const xv = xr.rate !== null && xr.rate !== undefined ? xr.rate : null;
  // Net billing per billing cycle (BC Hydro RS 2289): a period's production beyond its use is net surplus at the surplus rate.
  const xs = xv !== null && xr.netMetering && xr.surplusRate !== null && xr.surplusRate !== undefined ? xr.surplusRate : xv;
  // Annual kWh bank (FortisBC RS 95): a billing's excess is banked for later bills; what is left at the yearly settlement earns the settlement price.
  const bk = xv !== null && xr.netMetering && xr.bank ? nmBankYear(sd.ttm.map((p, i) => ({ start: p.start, end: p.end, exp: rows[i].excess, imp: rows[i].use - rows[i].used })), xr.bank) : null;
  const xValue = xv === null ? 0 : bk ? (bk.drawn * xv + bk.leftover * (xr.yearEndRate || 0)) * k : exportedKwh * xs;
  const cautious = xv === null ? null : usedKwh * xv + xValue;
  const full = onsite + xValue;
  const onsiteParts = kept.map((c) => ({ key: c.key, name: c.name, perKwh: usedKwh ? c.savings * k / usedKwh : null }));
  const retailGap = steady.unpriced.filter((x) => /retail energy on .* not priced/.test(x));
  const notes = [...steady.notes, ...steady.unpriced.filter((x) => !retailGap.includes(x))];
  if (retailGap.length) notes.push(`Retail energy on the ${Math.round(usedKwh).toLocaleString()} kWh/yr used on site is not priced (retail rate not entered), so the full value leaves it out.`);
  if (held.length) notes.push(`Held fixed (not per-kWh, so not counted in the full value): ${held.map((c) => c.name).join(", ")}.`);
  if (usedKwh) notes.push(`CALCULATED on-site value ${(onsite / usedKwh * 100).toFixed(3)}¢/kWh = ${onsiteParts.map((x) => `${x.name} ${(x.perKwh * 100).toFixed(3)}¢`).join(" + ")}.`);
  if (bk && exportedKwh > 0.5) notes.push(nmBankNote(xr, { ...bk, drawn: bk.drawn * k, leftover: bk.leftover * k }) + ".");
  if (xs !== xv && exportedKwh > 0.5) notes.push(`${Math.round(exportedKwh).toLocaleString()} kWh/yr is net surplus over its billing's use and earns ${(xs * 100).toFixed(0)}¢/kWh, not the energy charge.`);
  if (xv === null && exportedKwh > 0.5) notes.push(`${Math.round(exportedKwh).toLocaleString()} kWh/yr above the month's use is not credited (export rate not priced).`);
  return { label, kind: "period", rows, steady, year1: steady, credit: 0, cautious, full, onsite, onsitePerKwh: usedKwh ? onsite / usedKwh : null, onsiteParts, exportRate: xr,
    info: { kwp: so.kwp, productionKwh, usedKwh, exportedKwh, ttmProductionKwh: productionKwh, ttmExportKwh: exportedKwh, selfRatio: productionKwh ? usedKwh / productionKwh : 0,
      notes, assumption: (so.hourly ? "Daily production from the imported hourly file, added up by billing period." : "ASSUMED: monthly production totals typed in or from a monthly PVWatts file, spread evenly over the days of each month (an 8760 hourly file is preferred).")
        + " Production is matched to the meter's own billing periods, not calendar months, so results can differ slightly from the assessment skill's calendar-month split when read dates are not month ends."
        + " A cumulative meter gives one kWh total per period, so the share used on site cannot be measured: the full value assumes every kWh up to the period's use is used on site." } };
}
/** Micro-generation and sizing checks for a solar scenario (02 Method and defaults). Warnings only: Aurora, the wire
 *  service provider and the retailer decide what is buildable and how exports are credited. */
/** One solar scenario: interval data → hourly model with the export credit; billing periods → periodSolar. */
function runSolar(sd, site, opts, so, rd) {
  const o2 = { ...opts, solar: so };
  if (!sd.prof) return periodSolar(sd, so, rd, solarExport(site, o2, sd));
  const xr = solarExport(site, o2, sd);
  const R = scenario(sd, (p) => M.solar(p, so.kwp, so.yields, so.hourly || null), `Solar PV ${so.kwp} kWp`, rd);
  const inf = R.info;
  if (xr.pool) {
    const miss = (inf.ttmExportKwh || 0) - (inf.ttmExportPoolKwh || 0);
    R.credit = (inf.ttmExportPoolValue || 0) * sd.info.factor;
    xr.rate = inf.ttmExportPoolKwh ? inf.ttmExportPoolValue / inf.ttmExportPoolKwh : null; xr.rateIsAverage = true;
    if (miss > 0.5) xr.source += `; ${Math.round(miss).toLocaleString()} exported kWh fall in hours with no pool price loaded and are not credited`;
  } else if (xr.netMetering && xr.surplusRate !== null && xr.surplusRate !== undefined && xr.rate !== null && inf.exportByStart) {
    // Net billing per billing cycle (BC Hydro RS 2289): exports offset the same billing's imports at the energy charge; only the
    // billing's net surplus earns the surplus rate. Valuing every exported kWh at the energy charge overstated oversized systems.
    let c = 0, sur = 0;
    for (const pp of R.steady.perPeriod) { const e = inf.exportByStart[dayOf(pp.start)] || 0, imp = pp.propKwh || 0, x = Math.max(0, e - imp);
      c += (e - x) * xr.rate + x * xr.surplusRate; sur += x; }
    R.credit = c * sd.info.factor; inf.ttmSurplusKwh = sur;
    if (sur > 0.5) xr.source += `; ${Math.round(sur).toLocaleString()} kWh are net surplus over their billing's use and earn ${(xr.surplusRate * 100).toFixed(0)}¢/kWh`;
  } else if (xr.netMetering && xr.bank && xr.rate !== null && xr.rate !== undefined && inf.exportByStart) {
    // Annual kWh bank (FortisBC RS 95): exports offset the same billing's imports, the billing's excess is banked for later
    // billings, and only what is left at the yearly settlement earns the settlement price (entered; else not credited).
    const rows = R.steady.perPeriod.map((pp) => { const e = inf.exportByStart[dayOf(pp.start)] || 0, imp = pp.propKwh || 0, o = Math.min(e, imp);
      return { start: dayOf(pp.start), end: dayOf(pp.end) + 1, off: o, exp: e - o, imp: imp - o }; });
    const bk = nmBankYear(rows, xr.bank), off = rows.reduce((a, r) => a + r.off, 0);
    R.credit = ((off + bk.drawn) * xr.rate + bk.leftover * (xr.yearEndRate || 0)) * sd.info.factor;
    inf.ttmBankDrawnKwh = bk.drawn; inf.ttmBankLeftKwh = bk.leftover;
    if (rows.some((r) => r.exp > 0.5)) xr.source += `; ${nmBankNote(xr, { ...bk, drawn: bk.drawn * sd.info.factor, leftover: bk.leftover * sd.info.factor })}`;
  } else R.credit = (inf.ttmExportKwh || 0) * (xr.rate || 0) * sd.info.factor;
  R.exportRate = xr;
  return R;
}
/** Headline annual solar value, as in the solar opportunity: per-kWh charges saved + export credit (interval), or the
 *  cautious value (cumulative meter; full value when no export rate is priced). Demand changes are not counted. */
function solarHeadline(S) {
  if (S.kind === "period") return S.cautious !== null ? S.cautious : S.full;
  return S.steady.byComponent.filter(PER_KWH).reduce((a, c) => a + c.savings, 0) * S.steady.factor + (S.credit || 0);
}
/** Installed-cost curve fitted to Solar YYC's 2026 quotes (pre-tax, "no extra fees"): cost = fixed + perKw × kW DC,
 *  least squares. INTERNAL, ROUGH: excludes electrical upgrades, structural work and interconnection surprises. */
C.SOLAR_COST = { quotes: [
  { name: "Solar YYC job J4", kw: 43.4, cost: 70742, src: "Preliminary quote, job J4 (May 20 2026)" },
  { name: "Commercial rooftop quote, case Q1", kw: 78.12, cost: 114448, src: "Installer quote, May 20 2026 (case Q1)" },
  { name: "Solar YYC job J1", kw: 107.5, cost: 154800, src: "Quoting.pdf (Apr 24 2026)" },
  { name: "Solar YYC job J5", kw: 129.6, cost: 191788, src: "Quote, job J5 (Apr 7 2026)" },
  { name: "Solar YYC job J6", kw: 874, cost: 1162420, src: "Example Proposal.pdf (May 15 2026)" }], retrieved: "2026-10-23" };
(() => { const Q = C.SOLAR_COST.quotes, n = Q.length, mx = Q.reduce((a, q) => a + q.kw, 0) / n, my = Q.reduce((a, q) => a + q.cost, 0) / n;
  const b = Q.reduce((a, q) => a + (q.kw - mx) * (q.cost - my), 0) / Q.reduce((a, q) => a + (q.kw - mx) ** 2, 0);
  C.SOLAR_COST.perKw = b; C.SOLAR_COST.fixed = my - b * mx;
  C.SOLAR_COST.maxDev = Math.max(...Q.map((q) => Math.abs((C.SOLAR_COST.fixed + b * q.kw) / q.cost - 1))); })();
C.solarCostEstimate = (kw) => C.SOLAR_COST.fixed + C.SOLAR_COST.perKw * kw;
/** Solar size options: the scenario size plus 75% and 50% of it, the largest size under the 150 kW AC line (when kW AC is
 *  entered, at the same DC/AC ratio) and the size whose production equals the site's yearly use, when smaller. Each is run
 *  through the same bill engine. Cost: the entered cost scaled by $/W, else the quote curve (ASSUMED, internal only). */
function solarOptions(sd, site, opts, rd, res, S0) {
  const so = opts.solar, k0 = +so.kwp; if (!(k0 > 0)) return null;
  const ratio = so.kwac > 0 ? so.kwac / k0 : null, L = C.SOLAR_METHOD.largeKwAc;
  const perKwp = S0.info.ttmProductionKwh / k0, use = res.cons && (res.cons.ttmKwh || res.cons.annualKwh);
  const cand = [[k0, "Scenario size"], [k0 * 0.75, "75% of scenario"], [k0 * 0.5, "50% of scenario"]];
  if (ratio && k0 * ratio >= L) cand.push([Math.floor((L - 0.1) / ratio * 10) / 10, `Largest under ${L} kW AC`]);
  if (perKwp > 0 && use && use / perKwp < k0) cand.push([Math.floor(use / perKwp * 10) / 10, "Production = yearly use"]);
  const seen = new Set(), list = cand.map(([k, why]) => [Math.round(k * 10) / 10, why]).filter(([k]) => k > 0 && !seen.has(k) && seen.add(k)).sort((a, b) => b[0] - a[0]);
  const fo = C.solarFinanceOpts(so);
  return list.map(([k, why]) => {
    const R = k === k0 ? S0 : runSolar(sd, site, opts, { ...so, kwp: k, kwac: ratio ? k * ratio : so.kwac }, rd);
    if (R.error) return { kwp: k, why, error: R.error };
    const annual = solarHeadline(R), prod = R.info.ttmProductionKwh * (R.kind === "period" ? 1 : sd.info.factor);
    const costSrc = so.capex ? "entered cost scaled by $/W" : C.solarCostLabel ? C.solarCostLabel() : "quote curve (ASSUMED)";
    const cost = so.capex ? so.capex * k / k0 : C.solarCostEstimate(k);
    const fin = C.solarFinance({ annual1: annual, capex: cost, om: (so.om || 0) * k / k0, ...fo });
    return { kwp: k, kwac: ratio ? k * ratio : null, why, production: prod, selfPct: R.info.selfRatio, annual, cost, costSrc, payback: fin.payback, effPayback: fin.effPayback, net: fin.cumulative, irr: fin.irr };
  });
}
function solarChecks(sd, res, so, S) {
  const out = [], L = C.SOLAR_METHOD.largeKwAc, kwac = +so.kwac || null;
  const NMx = S.exportRate && S.exportRate.netMetering ? S.exportRate : null;
  if (NMx) { // net metering outside Alberta: the Micro-Generation Regulation checks below do not apply
    const dc = dcacNote(+so.kwp, so.kwac); if (dc && dc.level !== "ok") out.push(dc.text);
    if (!kwac) out.push("kW AC not entered: the net metering size limits cannot be checked.");
    else if (kwac > NMx.capKwAc) out.push(NMx.overText ? `${kwac} kW AC is ${NMx.overText}.` : `${kwac} kW AC is over the ${NMx.capKwAc} kW net metering limit: it needs the utility's written approval, and the export credit may be negotiated.`);
    else if (kwac > NMx.pendingKwAc) out.push(`${kwac} kW AC is over ${NMx.pendingKwAc} kW: a proposed rule change would end the retail-rate export credit above that size. Confirm with the utility.`);
    if (NMx.surplusRate !== null && NMx.surplusRate !== undefined) {
      const prod = S.info && S.info.ttmProductionKwh, use = res.cons && (res.cons.ttmKwh || res.cons.annualKwh);
      out.push(`Exported kWh are valued at the energy charge because they offset the same billing's consumption. Only a billing's net surplus earns ${(NMx.surplusRate * 100).toFixed(0)}¢/kWh (from ${NMx.surplusFrom})${prod && use && prod > use ? `: yearly production (${Math.round(prod).toLocaleString()} kWh) is above yearly use, so some months will have a surplus. Check them month by month` : ""}.`);
    }
    if (NMx.rebate) out.push(NMx.rebate);
    return out;
  }
  const prod = S.info.ttmProductionKwh, use = res.cons && (res.cons.ttmKwh || res.cons.annualKwh);
  if (prod && use && prod >= use) out.push(`Production ${Math.round(prod).toLocaleString()} kWh/yr is not below the site's use of ${Math.round(use).toLocaleString()} kWh/yr. The Micro-Generation Regulation requires a system intended to meet all or part of the site's yearly use.`);
  if (prod && so.aggregateUse) out.push(`Sized against the combined use of ${so.aggregateUse.names.join(", ")} (${Math.round(so.aggregateUse.kwh).toLocaleString()} kWh/yr): production is ${Math.round(prod / so.aggregateUse.kwh * 100)}% of it. ASSUMED: the array connects to one meter, so this only holds if the WSP accepts sizing across sites. Get its written confirmation.`);
  const dc = dcacNote(+so.kwp, so.kwac); if (dc && dc.level !== "ok") out.push(dc.text);
  if (!kwac) out.push(`kW AC not entered: the ${L} kW micro-generation line cannot be checked.`);
  else {
    if (kwac > C.SOLAR_METHOD.maxKwAc) out.push(`${kwac} kW AC is above the regulation's 5 MW limit.`);
    if (Math.abs(kwac - L) <= 0.1 * L) out.push(`${kwac} kW AC is close to the ${L} kW line, which changes how exports are credited. Confirm the inverter size with the design.`);
  }
  const xr = S.exportRate || {};
  if (xr.override) out.push(`The export rate ${xr.source === "entered for this analysis" ? "entered for this analysis" : "from the bill / contract"} ($${xr.rate}/kWh) replaces the s.7(5) rule. For this site the rule gives ${xr.klass === "small" ? "the retailer's energy rate (small micro-generator)" : xr.klass === "large" ? "pool price for each interval (large micro-generator)" : "an undetermined class (" + xr.why + ")"}; use another rate only with the retailer's written agreement, and confirm with the WSP.`);
  if (xr.klass === "small") out.push(`Valued as a small micro-generator (exports at the retail energy rate only). If the customer asks for an interval meter, s.3(3) and s.3(4) deem it large and exports earn pool price instead; a meter the utility changes on its own is not a request. Confirm with the wire owner.`);
  return out;
}
/** Solar Club scenario (C.SOLAR_CLUB). Because one rate applies to both imports and exports in a billing period, the retail
 *  energy cost of each period is rate × (use − production), exact on a cumulative meter. The best choice is HI when the
 *  period's production is above its use and LO otherwise; a fixed season (HI March–October, LO November–February) is shown
 *  too. Compared with the site's current retail energy rate R on the same solar, with exports also credited at R
 *  (small micro-generator, s.7(5)). Wires charges do not change with the retailer and are left out. A scenario: eligibility
 *  is checked against the published rules and the rates still need a reviewer's check. */
function solarClub(sd, S, so, site) {
  const K = C.SOLAR_CLUB, ok = (x) => x !== null && x !== undefined && x !== "" && !isNaN(x);
  const k = (S.steady && S.steady.factor) || 1, by = S.info.prodByStart;
  const rows = S.kind === "period" ? S.rows.map((r) => ({ start: r.start, end: r.end, use: r.use, prod: r.prod }))
    : by ? sd.ttm.map((p) => ({ start: iso(p.start), end: iso(p.end - 1), use: p.kwh || 0, prod: by[p.start] || 0 })) : null;
  if (!rows) return null;
  const R = ok(site.retailRate) ? +site.retailRate : site._d && ok(site._d.retailRate) ? +site._d.retailRate : null;
  const Rsrc = ok(site.retailRate) ? (site.retailSource === "bill" ? "the customer's bill / contract" : "entered") : R !== null ? "the ASSUMED market energy rate (Settings)" : null;
  let best = 0, season = 0, cur = 0, hiPart = 0, nHi = 0, nSeasonHi = 0;
  for (const r of rows) {
    const t = new Date((dayOf(r.start) + (dayOf(r.end) - dayOf(r.start)) / 2) * DAY);
    r.net = r.use - r.prod; r.best = r.prod > r.use ? "HI" : "LO"; r.season = K.hiMonths.includes(t.getUTCMonth()) ? "HI" : "LO";
    r.bestCost = (r.best === "HI" ? K.hi : K.lo) * r.net; r.seasonCost = (r.season === "HI" ? K.hi : K.lo) * r.net;
    r.curCost = R === null ? null : R * r.net;
    best += r.bestCost; season += r.seasonCost; if (R !== null) cur += r.curCost;
    if (r.best === "HI") { nHi++; hiPart += (K.lo - K.hi) * r.net; } if (r.season === "HI") nSeasonHi++;
  }
  best *= k; season *= k; cur *= k; hiPart *= k;
  const months = rows.length, adminYr = K.adminMonth * 12;
  const curAdmin = ok(site.retailAdmin) ? +site.retailAdmin * 365 : site._d && ok(site._d.retailAdmin) ? +site._d.retailAdmin * 365 : null;
  const mg = microGenClass(sd, so.kwac), kwac = ok(so.kwac) ? +so.kwac : null;
  const elig = [
    kwac === null ? { test: `System under ${K.maxKwAc} kW AC`, status: "confirm", detail: "kW AC not entered." }
      : { test: `System under ${K.maxKwAc} kW AC`, status: kwac < K.maxKwAc ? "meets" : "does_not_meet", detail: `${kwac} kW AC entered.` },
    { test: "Bidirectional cumulative meter", status: mg.meter === "cumulative" ? "meets" : mg.meter === "interval" ? "does_not_meet" : "confirm",
      detail: mg.meter === "interval" ? "The HUF shows an interval meter. As published, Solar Club is for small micro-generators on a bidirectional cumulative meter; ask Solar Club whether this site can join before using this scenario."
        : mg.meter === "cumulative" ? "The usage file shows a cumulative meter. After solar it must be bidirectional (the wire owner installs it)." : "Meter type not shown in the file." },
    { test: "Business customer accepted", status: "confirm", detail: "Business and farm are listed on the marketer's rates page; confirm this site and its load with the marketer." },
    { test: "Current retail contract", status: "confirm", detail: (site.contractInfo && site.contractInfo.term_end ? `The current contract ends ${site.contractInfo.term_end}. ` : "") + "Check the term and any exit fee before switching." }];
  const blocked = elig.some((e) => e.status === "does_not_meet");
  return { rows, months, nHi, nSeasonHi, best, season, cur: R === null ? null : cur, R, Rsrc,
    savingBest: R === null ? null : cur - best, savingSeason: R === null ? null : cur - season,
    rateGapPart: R === null ? null : cur - best - hiPart, hiPart, adminYr, curAdmin, elig, blocked, factor: k };
}
function applyMod(m, p, opts, unit) {
  if (m === "pf") return M.pf(p, 0.95);
  if (m === "isolated") return M.isolated(p, 0.25, unit);
  if (m === "battery") return M.batteryCtl(p, opts.battery.kw, opts.battery.kwh, opts.battery.rte, 0.1, 0.95, unit);
  if (m === "solar") return M.solar(p, opts.solar.kwp, opts.solar.yields, opts.solar.hourly || null);
  return [p, {}];
}

function missing(sd, res) {
  const s = sd.site, m = []; const add = (item, why) => m.push({ item, why });
  if (!sd.files.length) add("Historical Usage File", "Required for any analysis.");
  if (!s.rate || !s.rateSource || s.rateSource === "unknown") add("Current rate code from an invoice", "The rate class cannot be assumed from size or consumption.");
  if (!sd.engine) add(`Verified ${s.wsp} tariff schedules`, "Bills cannot be reconstructed until they are loaded and verified.");
  const PV0 = provOf(s), bundled = !!(PV0 && PV0.bundled); // BC utilities bill one bundled price: no retailer, no municipal rider
  if (!bundled && (s.retailRate === null || s.retailRate === undefined || s.retailRate === "")) add(s._d && s._d.retailRate ? "Customer's retail energy price (currently an ASSUMED market rate) — scan a bill" : "Retail energy price ($/kWh) and admin fee", "Needed to value kWh reductions and complete the bill.");
  const PV = provOf(s), un = C.demandUnit(s.wsp, s.rate);
  if (!PV && s.inCalgary && (s.lafPct === null || s.lafPct === undefined) && (s.lafEnergy === null || s.lafEnergy === undefined)) add("Local Access Fee as billed (from an invoice)", "The tool applies the City of Calgary's flat $0.015507/kWh (calgary.ca/LAF); an invoice confirms the LAF actually billed.");
  if (PV && !bundled && s.municipalApplies !== false && (s.municipalPct === null || s.municipalPct === undefined || s.municipalPct === "")) add("Municipal fee % (from an invoice or the provider's municipal rider table)", "Municipal access / franchise fees vary by municipality.");
  if (s.wsp === "EPCOR Distribution & Transmission" && ["TOU", "TOUP"].includes(s.rate) && !POOL && (s.poolPrice === null || s.poolPrice === undefined || s.poolPrice === "")) add("AESO hourly pool prices (import in Settings) or an average pool price assumption", "EPCOR's operating reserve charge is a % of kWh × hourly pool price.");
  if (s.wsp === "FortisAlberta" && s.rate === "63" && (s.contractKm === null || s.contractKm === undefined || s.contractKm === "")) add("Contract km (Rate 63)", "The Rate 63 distribution system usage charge is billed per contract km.");
  if (PV && un && sd.dataType === "billing_period" && !sd.periods.some((p) => p[un === "kW" ? "kw" : "kva"] !== null)) add(`Billed ${un} demand per period`, `${C.shortName(s.wsp)} demand charges need ${un} demand data.`);
  if (PV && sd.basis !== "unknown" && sd.kwBasis && !["huf_matched", "derived_interval_confirmed"].includes(sd.kwBasis) && un === "kW") add("Confirmation that interval demand matches billed demand (invoice or HUF demand records)", "Interval-derived kW stays ESTIMATED until it matches billed demand.");
  if (sd.dataType === "billing_period") add("Interval (15-minute) data", sd.files.some((f) => f.meterType === "cumulative" || (f.huf && (f.huf.usage || []).some((u) => u.meterType === "C")))
    ? "The site has a cumulative meter, so there is no load shape. Ask the WSP whether an interval meter is installed or can be, or log the load for a few weeks (CT logger or energy monitor), before sizing a battery, peak shaving or solar self-consumption."
    : "Billing-period data has no load shape; peak shaving, battery and solar self-consumption need interval data.");
  if ((sd.info.days || 0) < 360) add("12+ months of usage history", "Annual figures are annualized estimates.");
  else if (sd.periods.length && sd.periods[sd.periods.length - 1].end - sd.periods[0].start < 700) add("24 months of usage history", "Demand ratchets look back 365 days; early periods have incomplete history.");
  if (sd.basis === "unknown" && ["D300", "D310", "D410"].includes(s.rate)) add("kVA demand data (interval kVARh/kVA or billed kVA)", "ENMAX demand charges are billed on kVA.");
  if (sd.basis === "derived_interval" && !s.demandConfirmed && (!PV || un === "kVA" || C.pfMatters(s.wsp, s.rate))) add("Confirmation of the billed demand interval (compare invoice kVA)", "Interval-derived kVA stays ESTIMATED until it matches billed kVA.");
  if (sd.basis === "assumed_pf") add("Measured kVA or kVARh", "Demand charges currently use an ASSUMED power factor.");
  if (!s.voltage || s.voltage === "unknown") add("Service voltage (primary / secondary)", "Required for D310/D410 eligibility.");
  if (["D300", "D310", "D410"].includes(s.rate) && !s.contract) add("Contract / minimum demand (if any)", "Billing Demand includes Contract Demand.");
  if (s.retailProduct === "fixed_block_plus_market") add("Retail contract terms for the fixed-price block (volumes, how deviations are settled)", "The bill shows energy at a fixed price plus energy bought/sold at market; savings on kWh may be worth the market price, not the fixed price.");
  if (!(s.invoices || []).length) add("At least one recent invoice", "Needed to verify the rate code and reconcile charges.");
  return m;
}

/* ------------------------------------------------------------- reconciliation */
function reconcile(sd, inv) {
  const site = sd.site; const start = dayOf(inv.start), last = dayOf(inv.end); const end = inv.inclusive === false ? last : last + 1;
  let p = null; const notes = [];
  if (sd.prof) p = C.customPeriod(sd.prof, sd.basis, start, end, sd.kwBasis);
  else { const c = sd.periods.find((x) => Math.abs(x.start - start) <= 1 && Math.abs(x.end - end) <= 1); if (c) { p = { ...c }; notes.push(`Matched HUF billing period ${iso(c.start)} → ${iso(c.end - 1)}.`); } }
  if (!p) { p = { start, end, kwh: null, on: null, off: null, kva: null, kw: null, kvaBasis: "unknown", onoff: "unknown", basisP: "invoice_only", daily: null, uncKwh: 0, coverage: 1, notes: [] }; notes.push("No HUF data for these dates; invoice determinants used."); }
  const huf = { kwh: p.kwh, kva: p.kva, kw: p.kw };
  if (inv.kwh !== null && inv.kwh !== undefined) {
    const r = huf.kwh ? inv.kwh / huf.kwh : null;
    if (p.on !== null && r !== null) { p.on *= r; p.off *= r; }
    // keep the daily detail (needed for mid-period rate splits and hourly pool pricing), scaled to the invoice kWh
    if (p.daily && r !== null) { const d2 = new Map(); for (const [d, v] of p.daily) d2.set(d, { h: v.h ? v.h.map((x) => x * r) : v.h, kwh: v.kwh * r, on: v.on * r, off: v.off * r, pool: (v.pool || 0) * r, poolKwh: (v.poolKwh || 0) * r, poolMiss: (v.poolMiss || 0) * r }); p.daily = d2; } else p.daily = null;
    p.kwh = inv.kwh;
  }
  if (inv.kva !== null && inv.kva !== undefined) { p.kva = inv.kva; p.kvaBasis = "measured"; }
  const rate = inv.rate || site.rate; const checks = [];
  if (inv.rate && site.rate && inv.rate !== site.rate) checks.push({ check: "Rate code", invoice: inv.rate, analysis: site.rate, flag: "MISMATCH — confirm which rate the site is billed on" });
  for (const [k, lab, iv] of [["kwh", "kWh", inv.kwh], ["kva", "Metered kVA", inv.kva], ["kw", "Metered kW", inv.kw]]) {
    const hv = huf[k]; if (iv !== null && iv !== undefined && hv) { const v = (iv - hv) / hv; checks.push({ check: `${lab}: invoice vs HUF`, invoice: iv, analysis: +hv.toFixed(2), flag: Math.abs(v) <= 0.01 ? "OK" : `Variance ${(v * 100).toFixed(1)}% — check read dates, estimates or demand interval` }); }
  }
  if (inv.kw !== null && inv.kw !== undefined) { p.kw = inv.kw; p.kwBasis = "measured"; }
  const b = C.calcAny(site, p, C.params(site, rate), sd.hist);
  const bu = b.bdUnit || "kVA";
  if (inv.bd !== null && inv.bd !== undefined && b.bd !== null) { const d = inv.bd - b.bd; checks.push({ check: `Billing Demand ${bu}`, invoice: inv.bd, analysis: +b.bd.toFixed(2), flag: Math.abs(d) <= Math.max(0.5, 0.01 * b.bd) ? "OK" : `Differs by ${d.toFixed(1)} ${bu} — check ratchet history / contract demand` }); }
  const calc = { distribution: total(b, (l) => l.group === "distribution"), transmission: total(b, (l) => l.group === "transmission"),
    riders: total(b, (l) => l.group.startsWith("rider")), laf: total(b, (l) => l.group === "laf"), retail: total(b, (l) => l.group === "retail"), tax: total(b, (l) => l.group === "tax") };
  const unk = new Set(b.lines.filter((l) => l.amount === null).map((l) => l.group.startsWith("rider") ? "riders" : l.group));
  const ic = {}; for (const li of inv.lines || []) { const c = li.category.startsWith("rider") ? "riders" : li.category; ic[c] = (ic[c] || 0) + (+li.amount || 0); }
  const rows = []; const tol = (cv) => Math.max(2, 0.02 * Math.abs(cv));
  const combined = "wires" in ic;
  if (combined) {
    // A retailer statement may show the wire service provider's charge as one line. It is compared with the calculated
    // distribution + transmission + riders, plus the municipal fee rider unless the invoice lists that separately.
    const inclLaf = !("laf" in ic);
    const parts = ["distribution", "transmission", "riders", ...(inclLaf ? ["laf"] : [])];
    const wi = ic.wires + ["distribution", "transmission", "riders"].reduce((a, k) => a + (ic[k] || 0), 0);
    const wc = parts.reduce((a, k) => a + (calc[k] || 0), 0); const inc = parts.filter((k) => unk.has(k));
    rows.push({ category: `Wire service provider charges (combined line${inclLaf ? "; compared incl. the municipal fee rider" : ""})`, invoice: wi, calc: inc.length ? null : wc, variance: inc.length ? null : wi - wc,
      flag: inc.length ? `Calculation incomplete (${inc.join(", ")} unknown${inc.includes("laf") ? " — enter the municipal fee %" : ""}) — cannot compare` : Math.abs(wi - wc) <= tol(wc) ? "Within tolerance" : "POTENTIAL DISCREPANCY — review" });
    notes.push(inclLaf ? "The combined wires line is assumed to include the provider's municipal fee rider; if the bill lists that fee separately, categorise it as laf." : "");
  }
  for (const [k, lab] of [["distribution", "Distribution (DAS)"], ["transmission", "Transmission (SAS)"], ["riders", "Riders"], ["laf", "Local Access Fee"], ["retail", "Retail energy & admin"], ["tax", "GST / tax"]]) {
    if (combined && ["distribution", "transmission", "riders"].includes(k)) continue;
    if (combined && k === "laf" && !("laf" in ic)) continue;
    if (!(k in ic) && !["distribution", "transmission"].includes(k)) continue;
    const iv = k in ic ? ic[k] : null, cv = calc[k];
    let flag; if (unk.has(k)) flag = "Calculation incomplete (unknown component) — cannot compare"; else if (iv === null) flag = "Not itemized on invoice";
    else flag = Math.abs(iv - cv) <= tol(cv) ? "Within tolerance" : "POTENTIAL DISCREPANCY — review line items";
    rows.push({ category: lab, invoice: iv, calc: cv, variance: iv === null || unk.has(k) ? null : iv - cv, flag });
  }
  if (!combined && ["distribution", "transmission", "riders"].some((k) => k in ic)) {
    const wi = ["distribution", "transmission", "riders"].reduce((a, k) => a + (ic[k] || 0), 0), wc = calc.distribution + calc.transmission + calc.riders;
    rows.push({ category: "Wires total (Distribution + Transmission + Riders)", invoice: wi, calc: wc, variance: wi - wc, flag: Math.abs(wi - wc) <= tol(wc) ? "Within tolerance" : "POTENTIAL DISCREPANCY — review" });
  }
  if ("other" in ic) rows.push({ category: "Unclassified invoice lines", invoice: ic.other, calc: null, variance: null, flag: "Classify these lines to compare" });
  const flagged = rows.filter((r) => /DISCREPANCY/.test(r.flag)).length + checks.filter((c) => c.flag !== "OK").length;
  return { ok: true, period: `${inv.start} → ${inv.end}`, rate, rows, checks, lines: b.lines, flags: [...b.flags, ...notes.filter(Boolean)],
    summary: flagged ? `${flagged} item(s) need review. These are potential discrepancies, not confirmed billing errors.${provOf(site) ? "" : " ENMAX corrects errors found within 24 months (T&C s.4.9)."}` : "No discrepancies above tolerance." };
}
C.reconcile = reconcile;

/* ---------------------------------------------------------------- company */
/** Attach team defaults (assumed market rates) to a site without changing the stored site. */
C.withDefaults = (site, d) => d ? { ...site, _d: d } : site;
/* ------------------------------------------ v7.6: retail contracts, facility type, solar designs, third-party placement */
// Added after the case B review (2026-10-23). Each check here exists because a real proposal missed it.
const okN = (x) => x !== null && x !== undefined && x !== "" && !isNaN(x);
const normSid = (x) => String(x ?? "").replace(/[^0-9A-Za-z]/g, "").replace(/^0+/, "").toUpperCase();
const sidList = (t) => (Array.isArray(t) ? t : String(t || "").split(/[,;\s]+/)).map(normSid).filter((x) => x.length >= 4);
const yes = (t) => t === true || /^\s*(y|yes|true)\b/i.test(String(t || "")) || /exclusive|full[- ]requirements/i.test(String(t || ""));

/** Dated retail prices (site.retailTerms: [{ from, to, rate, adders, label }], dates YYYY-MM-DD, $/kWh). */
function retailTerms(site) {
  return (site.retailTerms || []).filter((t) => t && okN(t.rate) && t.from).map((t) => ({ ...t, rate: +t.rate, adders: okN(t.adders) ? +t.adders : null,
    f: dayOf(t.from), t: t.to ? dayOf(t.to) : Infinity })).sort((a, b) => a.f - b.f);
}
function termFor(site, day) { return retailTerms(site).find((t) => day >= t.f && day <= t.t) || null; }
C.retailTerms = retailTerms; C.termFor = termFor;
/** Parses "2028-01-01 to 2028-12-31, 0.07812, 0.005, TransAlta schedule 900014049" lines into retail terms. */
C.parseRetailTerms = function (text) {
  const out = [], bad = [];
  for (const raw of String(text || "").split(/\n/)) {
    const ln = raw.trim(); if (!ln) continue;
    const m = ln.match(/^(\d{4}-\d{2}-\d{2})\s*(?:to|–|-|→)\s*(\d{4}-\d{2}-\d{2})?\s*,\s*([0-9.]+)\s*(?:,\s*([0-9.]*)\s*)?(?:,\s*(.*))?$/i);
    if (!m) { bad.push(ln); continue; }
    out.push({ from: m[1], to: m[2] || null, rate: +m[3], adders: m[4] !== undefined && m[4] !== "" ? +m[4] : null, label: (m[5] || "").trim() });
  }
  return { terms: out, bad };
};
C.formatRetailTerms = (terms) => (terms || []).map((t) => `${t.from} to ${t.to || ""}, ${t.rate}${t.adders !== null && t.adders !== undefined ? `, ${t.adders}` : ", "}${t.label ? `, ${t.label}` : ""}`).join("\n");

/** What the site's retail contract says about moving or changing this account. Null when no contract is on file. */
function contractFlag(site) {
  const ci = site.contractInfo || {}; if (!Object.keys(ci).length) return null;
  const listed = sidList(ci.accounts_listed), me = normSid(site.siteCode);
  return { listed: !!me && listed.includes(me), unknown: !listed.length, exclusive: yes(ci.exclusive_supply),
    name: [ci.retailer || site.retailer, ci.contract_number ? `contract ${ci.contract_number}` : "", ci.schedule_id ? `pricing schedule ${ci.schedule_id}` : ""].filter(Boolean).join(" ") || "the retail contract on file",
    change: ci.account_change_terms || null, etp: ci.early_termination || null, resale: ci.resale_restriction || null, termStart: ci.term_start || null, termEnd: ci.term_end || null };
}
C.contractFlag = contractFlag;
function contractNote(site, what) {
  const cf = contractFlag(site);
  if (!cf) return { level: "warn", text: `No retail contract on file for ${site.name}. Before ${what}, read the supply contract: is this site ID listed, is supply exclusive, and what does removing an account cost?` };
  if (cf.listed) return { level: cf.exclusive || cf.change ? "block" : "warn", text: `Site ID ${site.siteCode} is listed in ${cf.name}${cf.exclusive ? " on an exclusive (full requirements) basis" : ""}${cf.termEnd ? `, term to ${cf.termEnd}` : ""}. ${what[0].toUpperCase() + what.slice(1)} changes a listed account. `
    + `${cf.change ? `Account-change terms: ${cf.change}. ` : "The account-change terms are not entered. "}${cf.etp ? `Early termination: ${cf.etp}. ` : ""}Get the retailer's written position (re-pricing or termination payment) before recommending it.` };
  if (cf.unknown) return { level: "warn", text: `The contract on file (${cf.name}) does not list its site IDs here. Check whether ${site.name} (${site.siteCode || "no site ID"}) is covered before ${what}.` };
  return { level: "ok", text: `Site ID ${site.siteCode} is not among the accounts listed in ${cf.name}.` };
}
C.contractNote = contractNote;

/** Annual retail energy cost on the trailing-year kWh at each dated price, and the solar value at that price. */
function retailOutlook(site, res, S) {
  const terms = retailTerms(site); if (!terms.length || !res.cons) return null;
  const kwh = res.cons.annualKwh, loss = okN(site.lineLossPct) ? +site.lineLossPct / 100 : 0;
  const R = okN(site.retailRate) ? +site.retailRate : null, A = okN(site.retailAdders) ? +site.retailAdders : 0;
  const cost = (r, a) => kwh * (r * (1 + loss) + a);
  const sol = S && S.solar && !S.solar.error ? S.solar : null;
  let used = 0, exp = 0, prod = 0, smallX = false;
  if (sol) { const inf = sol.info; prod = inf.ttmProductionKwh || inf.productionKwh || 0; exp = sol.kind === "period" ? inf.exportedKwh : inf.ttmExportKwh || 0; used = sol.kind === "period" ? inf.usedKwh : prod - exp;
    smallX = sol.exportRate && sol.exportRate.klass === "small" && !sol.exportRate.override; }
  const rows = terms.map((t) => {
    const a = t.adders === null ? A : t.adders, dOn = R === null ? null : (t.rate - R) * (1 + loss) + (a - A), dEx = R === null || !smallX ? 0 : t.rate - R;
    const solarAt = !sol || dOn === null ? null : sol.kind === "period"
      ? { low: (sol.cautious !== null ? sol.cautious : sol.full) + prod * dEx, high: sol.full + used * dOn + exp * dEx }
      : { low: solarHeadline(sol) + used * dOn + exp * dEx, high: null };
    return { label: t.label || "", from: t.from, to: t.to || null, rate: t.rate, adders: a, annualCost: cost(t.rate, a), vsCurrent: R === null ? null : cost(t.rate, a) - cost(R, A), solarAt };
  });
  return { kwh, loss, current: R === null ? null : { rate: R, adders: A, annualCost: cost(R, A) }, rows,
    note: "CALCULATED: trailing-year kWh × (price × (1 + line-loss %) + per-kWh fees). Solar value at each price moves the on-site kWh and, for a small micro-generator, the exported kWh (credited at the retail energy rate, s.7(5)). Wires charges are unchanged." };
}

/** Facility types and their expected operating season (months 1–12). Sets expectations; never changes a calculation.
 *  `sector` links a type to its sector defaults (C.SECTORS in strategy_v2.js): what to check and ask for, never a number. */
C.FACILITY_TYPES = {
  "": { label: "Not set" },
  arena: { sector: "recreation", label: "Arena / ice rink", active: [10, 11, 12, 1, 2, 3], season: "October–March (ice season)", note: "Ice plants run in winter; most solar output falls in the idle summer months and is exported." },
  curling: { sector: "recreation", label: "Curling rink", active: [10, 11, 12, 1, 2, 3], season: "October–March (ice season)", note: "Ice plants run in winter; most solar output falls in the idle summer months and is exported." },
  pool: { sector: "recreation", label: "Aquatic centre", active: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], season: "all year" },
  school: { label: "School", active: [1, 2, 3, 4, 5, 6, 9, 10, 11, 12], season: "September–June", note: "July and August are low; solar exports peak then." },
  agri_seasonal: { label: "Agricultural, seasonal (grain drying, irrigation)", active: [8, 9, 10, 11], season: "harvest season (set by the customer)", note: "Confirm the actual season with the customer." },
  office: { label: "Office", active: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], season: "all year, weekdays" },
  retail: { label: "Retail", active: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], season: "all year" },
  warehouse: { sector: "warehousing", label: "Warehouse / storage", active: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], season: "all year" },
  manufacturing: { sector: "manufacturing", label: "Manufacturing / shop", active: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], season: "all year" },
  hall: { label: "Community hall / church", active: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], season: "all year, event-driven" },
  food_bev: { sector: "food_bev", label: "Food and beverage processing", active: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], season: "all year" },
  dealership: { sector: "dealership", label: "Vehicle dealership", active: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], season: "all year" },
  recreation: { sector: "recreation", label: "Recreation facility (other)" },
  other: { label: "Other" } };
function facilityCheck(site, res) {
  const F = C.FACILITY_TYPES[site.facilityType || ""]; if (!F || !F.active || !res.monthly || !res.monthly.length) return null;
  const all = res.monthly.filter((m) => m.kwh !== null && m.kwh !== undefined), tot = all.reduce((a, m) => a + m.kwh, 0); if (!(tot > 0)) return null;
  const mid = (m) => new Date((dayOf(m.start) + m.days / 2) * DAY).getUTCMonth() + 1;
  const act = new Set(F.active), inSeason = all.filter((m) => act.has(mid(m))).reduce((a, m) => a + m.kwh, 0), share = inSeason / tot;
  const seasonal = F.active.length < 12, notes = [];
  if (seasonal) {
    notes.push(`MEASURED: ${Math.round(share * 100)}% of use falls in the expected season for a ${F.label.toLowerCase()} (${F.season}).`);
    if (share < 0.75) notes.push(`More off-season use than expected for a ${F.label.toLowerCase()}: ask what runs outside ${F.season} (it may be a saving, or the facility type is wrong).`);
    if (F.note) notes.push(F.note);
  }
  return { type: site.facilityType, label: F.label, season: F.season, seasonal, share: seasonal ? share : null, notes };
}

/** One row per solar design, so two designs for the same site can be compared side by side. */
function designRow(name, so, R, res, checks) {
  const inf = R.info, prod = inf.ttmProductionKwh || inf.productionKwh || 0, exp = R.kind === "period" ? inf.exportedKwh : inf.ttmExportKwh || 0;
  const use = res.cons && (res.cons.ttmKwh || res.cons.annualKwh), kwac = okN(so.kwac) ? +so.kwac : null;
  return { name, kwp: +so.kwp, kwac, dcac: kwac ? +so.kwp / kwac : null, kwh: prod, perKwp: prod / so.kwp, pctOfUse: use ? prod / use : null,
    exportShare: prod ? exp / prod : null, value: solarHeadline(R), full: R.kind === "period" ? R.full : null, capex: okN(so.capex) ? +so.capex : null,
    perW: okN(so.capex) ? +so.capex / (so.kwp * 1000) : null, basisNote: so.basisNote || "", checks: checks || [] };
}
function dcacNote(kwp, kwac) {
  if (!okN(kwac) || !okN(kwp) || !(kwac > 0)) return null;
  const r = kwp / kwac;
  if (r < 1) return { level: "warn", text: `DC/AC ratio ${r.toFixed(2)}: the inverter (${kwac} kW AC) is larger than the array (${kwp} kW DC). That is unusual and costs more than it earns; check the design (a larger AC size can also move the system toward the 150 kW micro-generation line).` };
  if (r > 1.5) return { level: "warn", text: `DC/AC ratio ${r.toFixed(2)} is high: expect clipping losses the production model may not show.` };
  return { level: "ok", text: `DC/AC ratio ${r.toFixed(2)} (typical 1.1–1.4).` };
}

/** Third-party placement ("energy equipment placement", energy-as-a-service). A partner installs, owns and maintains
 *  solar and/or PF correction on a host meter, keeps the bill savings and export credits, and pays the customer a fixed
 *  monthly credit; the customer can buy the equipment from a set year at a price that steps down to $1 at the end of the
 *  term. Structure learned from onBuild's case B proposal (28 Sep 2026). Every number is an input, and the
 *  checks below are the ones that proposal skipped. Value is at the s.7(5) export rule; HI/LO retail is a scenario only. */
C.PLACEMENT_DEFAULTS = { creditMonth: 500, termYears: 15, buyoutYear: 10, buyoutPrice: 60000, buyoutStep: 12000, life: 25, discount: 0.06, ownerTaxable: true, hostTaxable: false,
  includePfc: true, om: 0, src: "Structure from onBuild's Energy Equipment Placement proposal for case B (28 Sep 2026); defaults are that offer's terms, every value is an input." };
function npvAt(r, flows) { return flows.reduce((a, f, t) => a + f / Math.pow(1 + r, t), 0); }
function irrOf(flows) {
  if (!(flows.some((f) => f < 0) && flows.some((f) => f > 0))) return null;
  let lo = -0.99, hi = 1; if (npvAt(lo, flows) * npvAt(hi, flows) > 0) return null;
  for (let k = 0; k < 100; k++) { const m = (lo + hi) / 2; if (npvAt(m, flows) > 0) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
function placementCalc(sd, site, opts, res, S) {
  const po = { ...C.PLACEMENT_DEFAULTS, ...opts.placement }, so = opts.solar, sol = S.solar, Mth = C.SOLAR_METHOD;
  const per = sol.kind === "period", solarLow = solarHeadline(sol), solarHigh = per && sol.full !== null ? sol.full : solarLow;
  const pfs = S.pf || [], t95 = pfs.find((p) => Math.abs((p.info.targetPf || 0) - 0.95) < 1e-9) || pfs[1];
  const pfOn = po.includePfc !== false && !!t95 && t95.steady.annual > 1;
  const pfSteady = pfOn ? t95.steady.annual : 0, pfY1 = pfOn ? t95.year1.annual : 0;
  const creditYr = 12 * (+po.creditMonth || 0), term = +po.termYears || 15, life = Math.max(term, +po.life || 25), om = +po.om || 0;
  const degr = okN(so.degr) ? +so.degr : Mth.degr;
  const capS = okN(po.capexSolar) ? +po.capexSolar : okN(so.capex) ? +so.capex : C.solarCostEstimate(+so.kwp);
  const capSsrc = okN(po.capexSolar) ? "entered for the placement" : okN(so.capex) ? "solar scenario installed cost" : (C.COST_BASIS === "db" && C.dbSolarPrice ? "ROUGH hardware database build-up (no cost entered)" : "ROUGH quote curve (no cost entered)");
  const kvar = t95 && t95.info ? t95.info.maxKvar : null;
  const capP = !pfOn ? 0 : okN(po.capexPfc) ? +po.capexPfc : kvar && opts.pfCost ? kvar * opts.pfCost : null;
  const itcRate = okN(so.itcRate) ? +so.itcRate : Mth.itcRate, itc = po.ownerTaxable ? itcRate * capS : 0;
  const cap = capS + (capP || 0);
  const solarY = (y) => solarLow * Math.pow(1 - degr, y - 1), pfY = (y) => (y === 1 ? pfY1 : pfSteady), val = (y) => solarY(y) + pfY(y);
  const price = (y) => y < +po.buyoutYear ? null : y >= term ? 1 : Math.max(1, +po.buyoutPrice - (+po.buyoutStep || 0) * (y - +po.buyoutYear));
  const rows = []; const owner = [-(cap - itc)], hostT = [0], hostB = [0], direct = [-(cap - (po.hostTaxable ? itcRate * capS : 0))];
  for (let y = 1; y <= life; y++) {
    const v = val(y);
    owner.push(y <= term ? v - creditYr - om : 0);
    hostT.push(y <= term ? creditYr : v - om);
    hostB.push(y < +po.buyoutYear ? creditYr : y === +po.buyoutYear ? creditYr - price(y) : v - om);
    direct.push(v - om);
    rows.push({ y, solar: solarY(y), pf: pfY(y), value: v, credit: y <= term ? creditYr : 0, owner: owner[y], hostTransfer: hostT[y], hostBuyout: hostB[y], buyoutPrice: price(y) });
  }
  const sum = (a, n) => a.slice(1, n + 1).reduce((x, f) => x + f, 0), termValue = rows.slice(0, term).reduce((a, r) => a + r.value, 0);
  const ownerNet1 = val(2) - creditYr - om, r = +po.discount;
  const club = sol.club && sol.club.R !== null && !sol.club.blocked ? { season: solarHigh + sol.club.savingSeason, best: solarHigh + sol.club.savingBest } : null;
  // checks onBuild's proposal skipped
  const checks = [];
  if (C.regionOf(site.wsp) === "BC") checks.push({ key: "region", level: "block", text: "This placement model is built on Alberta's market (the meter moves to the owner's retailer, exports under the Micro-Generation Regulation). BC Hydro and other BC utilities sell one bundled rate with no retailer choice, so the structure has not been checked for BC: get the utility's and counsel's view first." });
  const cn = contractNote(site, "moving this meter to the equipment owner's account or another retailer");
  checks.push({ key: "contract", ...cn });
  if ((po.alsoMoves || []).length) checks.push({ key: "contract_also", level: cn.level === "ok" ? "warn" : cn.level, text: `The placement also moves site(s) ${po.alsoMoves.join(", ")} to another retailer: check each against the contract the same way.` });
  const use = res.cons && (res.cons.ttmKwh || res.cons.annualKwh), prod = sol.info.ttmProductionKwh || sol.info.productionKwh || 0;
  const agg = so.aggregateUse;
  if (use && prod >= use) checks.push({ key: "sizing", level: agg && prod < agg.kwh ? "warn" : "block", text: `Production ${Math.round(prod).toLocaleString()} kWh/yr is ${Math.round(prod / use * 100)}% of this meter's use (${Math.round(use).toLocaleString()} kWh/yr). The Micro-Generation Regulation sizes a generator to the site's own yearly use.`
    + (agg ? ` Against the combined use of ${agg.names.join(", ")} (${Math.round(agg.kwh).toLocaleString()} kWh/yr) it is ${Math.round(prod / agg.kwh * 100)}%, but that only counts if ${site.wsp} accepts sizing across sites: get it in writing.` : " Size it to this meter, or get the WSP's written acceptance of sizing against the whole facility.") });
  else if (use) checks.push({ key: "sizing", level: "ok", text: `Production is ${Math.round(prod / use * 100)}% of this meter's yearly use.` });
  const exp = per ? sol.info.exportedKwh : sol.info.ttmExportKwh || 0;
  if (prod) checks.push({ key: "export", level: "info", text: `CALCULATED: at least ${Math.round(exp / prod * 100)}% of production is exported${per ? " (cumulative meter: everything above each billing period's use; the real share is higher, since daytime production does not line up with night-time use)" : " (interval model)"}. Quote this figure, not a rule of thumb.` });
  const xr = sol.exportRate || {};
  checks.push({ key: "rate", level: club ? "warn" : "info", text: `Value uses the export rule for this site (${xr.klass === "small" ? "small micro-generator: exports credited at the retailer's energy rate, s.7(5)" : xr.klass === "large" ? "large micro-generator: pool price" : xr.source || "rule not determined"}).`
    + (club ? ` A HI/LO solar retail plan would raise the owner's value to about $${Math.round(club.season).toLocaleString()}/yr (seasonal switching) or $${Math.round(club.best).toLocaleString()}/yr (best month by month): a scenario, only once that plan's rates and eligibility are confirmed in writing.` : "") });
  if (pfOn) checks.push({ key: "pf_lag", level: "info", text: `PF correction: year 1 about $${Math.round(pfY1).toLocaleString()}, steady state $${Math.round(pfSteady).toLocaleString()}/yr. The ratchet keeps billing the old kVA peaks for up to 12 months, so the first year is lower.` });
  else checks.push({ key: "pf_lag", level: "info", text: "No PF correction value on this meter in the model." });
  const dc = dcacNote(+so.kwp, so.kwac); if (dc) checks.push({ key: "dcac", ...dc });
  checks.push({ key: "resale", level: "warn", text: `Customer of record: the owner holds the meter and bills the host for the electricity it uses. Selling electricity to a customer can be retail activity under Alberta's Electric Utilities Act and the WSP's terms; ${contractFlag(site) && contractFlag(site).resale ? `the retail contract on file also says: "${contractFlag(site).resale}". ` : "check the retail contract's resale clause too. "}Have counsel review the structure before it goes to a board.` });
  checks.push({ key: "shadow", level: "info", text: "The host's statement is a shadow bill: the current energy price on every kWh the sub-meter records plus the published delivery charges on the recorded demand. Use the contract price, fees and line losses exactly (not a rounded rate), and say who pays for the revenue-grade sub-meter and how its readings can be audited." });
  if (okN(po.roofLifeYears)) checks.push({ key: "roof", level: +po.roofLifeYears < term ? "block" : "ok", text: +po.roofLifeYears < term ? `Roof life ${po.roofLifeYears} years is shorter than the ${term}-year term: price the removal and reinstall (or re-roof first) before signing.` : `Roof life ${po.roofLifeYears} years covers the ${term}-year term.` });
  else checks.push({ key: "roof", level: "warn", text: `Roof remaining life not entered. Ask whether a re-roof is planned within the ${term}-year term: the array would have to come off.` });
  if (S.designs && S.designs.length > 1) checks.push({ key: "designs", level: "warn", text: `${S.designs.length} designs are in circulation for this site (${S.designs.map((d) => `${d.name}: ${d.kwp} kW DC${d.kwac ? ` / ${d.kwac} kW AC` : ""}`).join("; ")}). Settle one before the agreement.` });
  if (!po.ownerTaxable) checks.push({ key: "tax", level: "info", text: "Owner not taxable: no investment tax credit is counted." });
  else checks.push({ key: "tax", level: "info", text: `Owner's Clean Technology ITC ${Math.round(itcRate * 100)}% of the solar cost ($${Math.round(itc).toLocaleString()}) is counted for the owner only; a non-profit host cannot claim it, which is the real reason the structure can beat a direct purchase. Owner's tax advisor to confirm.` });
  if (capP === null) checks.push({ key: "pfc_cost", level: "warn", text: "PF correction cost not entered: the owner's payback leaves it out." });
  const pb = ownerNet1 > 0 ? (cap - itc) / ownerNet1 : null, need = (cap - itc) / term + creditYr + om;
  checks.push({ key: "viability", level: pb === null || pb > term ? "warn" : "info", text: `Owner economics at the export rule: about ${ownerNet1 < 0 ? "−" : ""}$${Math.abs(Math.round(ownerNet1)).toLocaleString()}/yr after the credit${om ? " and O&M" : ""}, ${pb === null ? "no payback" : `simple payback ${pb.toFixed(1)} years`} against a ${term}-year term. The owner needs about $${Math.round(need).toLocaleString()}/yr of equipment value just to recover its net cost within the term.`
    + (pb === null || pb > term ? (club ? ` It only works at a HI/LO solar retail rate (seasonal: payback ${((cap - itc) / Math.max(1, club.season + pfSteady - creditYr - om)).toFixed(1)} years), so the offer depends on that plan's rates, eligibility and the host contract allowing the switch.` : " At this site's export rule the offer does not pay back for the owner: expect the terms to change.") : "") });
  const blocked = checks.some((c) => c.level === "block");
  return {
    terms: { alsoMoves: po.alsoMoves || [], creditMonth: +po.creditMonth, creditYr, termYears: term, buyoutYear: +po.buyoutYear, buyoutPrice: +po.buyoutPrice, buyoutStep: +po.buyoutStep, life, om, discount: r, ownerTaxable: !!po.ownerTaxable, src: po.src },
    value: { solarLow, solarHigh, pfSteady, pfY1, steady: solarLow + pfSteady, club },
    cost: { solar: capS, solarSrc: capSsrc, pfc: capP, itc, ownerNet: cap - itc },
    owner: { year2: ownerNet1, payback: ownerNet1 > 0 ? (cap - itc) / ownerNet1 : null, irr: irrOf(owner.slice(0, term + 1)), irrNote: capP === null ? "excludes the PF correction cost (not entered)" : "", npv: npvAt(r, owner.slice(0, term + 1)),
      breakeven: (cap - itc) / term + creditYr + om,
      club: club ? { year2: club.season + pfSteady - creditYr - om, payback: club.season + pfSteady - creditYr - om > 0 ? (cap - itc) / (club.season + pfSteady - creditYr - om) : null } : null },
    host: { creditsTerm: creditYr * term, shareOfTermValue: termValue ? creditYr * term / termValue : null, npvTransfer: npvAt(r, hostT), npvBuyout: npvAt(r, hostB), npvDirect: capP === null ? null : npvAt(r, direct),
      totalTransfer: sum(hostT, life), totalBuyout: sum(hostB, life), totalDirect: capP === null ? null : sum(direct, life) + direct[0] },
    rows, checks, blocked,
    method: `CALCULATED from the bill engine: solar at the cautious value${per ? " (cumulative meter)" : ""}, PF correction to 0.95 (year 1 with the ratchet lag, then steady state), ${Math.round(degr * 1000) / 10}%/yr degradation, no price escalation (conservative). Discount rate ${Math.round(r * 1000) / 10}% for the NPVs. Host after transfer pays the O&M entered.`,
  };
}

/** Sites that share one retail contract (same contract number, else the same list of accounts). Band test: the contract's
 *  lowest % of plan against the group's use after each scenario. Planned volume: the contract's figure when entered,
 *  else the group's own trailing-year use (ASSUMED proxy). Months are compared with the same month's historical use. */
function contractGroups(sites) {
  const key = (s) => { const ci = s.site.contractInfo || {}; return ci.contract_number ? "c:" + ci.contract_number : sidList(ci.accounts_listed).length ? "a:" + sidList(ci.accounts_listed).sort().join(",") : null; };
  const by = new Map();
  for (const s of sites) { const k = key(s); if (!k || !s.monthly) continue; if (!by.has(k)) by.set(k, []); by.get(k).push(s); }
  const out = [], mid = (m) => new Date((dayOf(m.start) + m.days / 2) * DAY).getUTCMonth() + 1;
  for (const [k, g] of by) {
    const ci = g[0].site.contractInfo, cf = contractFlag(g[0].site), lo = okN(ci.volume_band_min_pct) ? +ci.volume_band_min_pct / 100 : null, hi = okN(ci.volume_band_max_pct) ? +ci.volume_band_max_pct / 100 : null;
    const listed = sidList(ci.accounts_listed), missingSites = listed.filter((x) => !g.some((s) => normSid(s.site.siteCode) === x));
    const mon = new Map(); // calendar month (1–12) of each billing period's midpoint → kWh, total and by site
    for (const s of g) for (const m of s.monthly.slice(-12)) { const x = mon.get(mid(m)) || { base: 0, sites: {} }; x.base += m.kwh || 0; x.sites[s.site.id] = (x.sites[s.site.id] || 0) + (m.kwh || 0); mon.set(mid(m), x); }
    const base = [...mon.values()].reduce((a, x) => a + x.base, 0);
    const plan = okN(ci.planned_volume_kwh) ? +ci.planned_volume_kwh : base;
    const planSrc = okN(ci.planned_volume_kwh) ? "contract planned volume" : "ASSUMED: the group's trailing-year use stands in for the planned volume";
    const cases = [];
    // solar on site: imports fall by production up to each period's use (the most they can fall, so the band test is cautious)
    const solarCut = new Map();
    for (const s of g) { const S = s.S && s.S.solar; if (!S || S.error) continue;
      const rows = S.kind === "period" ? S.rows.map((r) => ({ start: r.start, days: dayOf(r.end) - dayOf(r.start) + 1, cut: Math.min(r.use, r.prod) }))
        : (s.monthly || []).slice(-12).map((m) => ({ start: m.start, days: m.days, cut: Math.min(m.kwh || 0, (S.info.prodByStart || {})[dayOf(m.start)] || 0) }));
      for (const r of rows) solarCut.set(mid(r), (solarCut.get(mid(r)) || 0) + r.cut); }
    if (solarCut.size) cases.push({ name: "Solar on site (imports fall by production up to each period's use)", cut: (mm) => solarCut.get(mm) || 0 });
    for (const s of g) if (s.S && s.S.placement) {
      const also = (s.S.placement.terms.alsoMoves || []).map(String), mv = g.filter((x) => x === s || also.includes(String(x.site.id)));
      cases.push({ name: `Placement moves ${mv.map((x) => x.site.name).join(" and ")} off the contract`, cut: (mm, x) => mv.reduce((a, y) => a + (x.sites[y.site.id] || 0), 0), site: s.site.id }); }
    const res = cases.map((c) => {
      const ms = [...mon.entries()].sort((a, b) => a[0] - b[0]).map(([mm, x]) => ({ month: mm, base: x.base, after: x.base - c.cut(mm, x) }));
      const after = ms.reduce((a, x) => a + x.after, 0), worst = ms.filter((x) => x.base > 0).reduce((a, x) => (!a || x.after / x.base < a.after / a.base ? x : a), null);
      const annualPct = plan ? after / plan : null, ok = lo === null ? null : annualPct >= lo && (!worst || worst.after / worst.base >= lo);
      return { name: c.name, site: c.site || null, after, annualPct, worst: worst && { month: worst.month, pct: worst.after / worst.base, base: worst.base, after: worst.after }, ok, months: ms };
    });
    out.push({ key: k, name: cf ? cf.name : k, sites: g.map((s) => s.site.name), missingSites, bandMin: lo, bandMax: hi, basis: ci.volume_band_basis || null, plan, planSrc, base, cases: res,
      note: (lo === null ? "No volume band entered for this contract." : `Band ${Math.round(lo * 100)}–${hi === null ? "?" : Math.round(hi * 100)}% of plan${ci.volume_band_basis ? ` (${ci.volume_band_basis})` : ""}. Monthly test against the same month's historical use (no monthly plan is entered); state the kWh limit in the proposal.`)
        + (missingSites.length ? ` ${missingSites.length} listed account(s) are not set up as sites here (${missingSites.join(", ")}), so the group total is incomplete.` : "") });
  }
  return out;
}
C.contractGroups = contractGroups;
C.analyzeCompany = function (project, opts) {
  // Solar sized against several sites' combined use (needs the WSP's confirmation; shown as a check, never assumed).
  if (opts.solar && opts.solar.sizeAgainst === "all") {
    const sds = project.sites.map((s0) => C.buildSiteData(C.withDefaults(s0, opts.defaults))).filter((sd) => sd.periods.length);
    const kwh = sds.reduce((a, sd) => a + ((consumption(sd) || {}).annualKwh || 0), 0);
    opts = { ...opts, solar: { ...opts.solar, aggregateUse: { kwh, names: sds.map((sd) => sd.site.name) } } };
  }
  const sites = project.sites.map((s0) => { const s = C.withDefaults(s0, opts.defaults); const sd = C.buildSiteData(s); try { return C.analyzeSite(sd, opts); } catch (e) { return { site: s, errors: [...sd.errors, "Analysis failed: " + e.message], opps: [], engine: sd.engine }; } });
  const groups = contractGroups(sites);
  // A placement on one meter must not hide PF correction on the others (case B: the main meter's PF was left out),
  // and moving a listed meter off a banded contract is tested against the band.
  for (const s of sites) for (const o of (s.opps || []).filter((x) => x.key.endsWith("_placement"))) {
    const ca = o.placement.checks.find((c) => c.key === "contract_also");
    if (ca) { const mv = sites.filter((x) => o.placement.terms.alsoMoves.map(String).includes(String(x.site.id)));
      const notes = mv.map((x) => contractNote(x.site, "moving this meter to another retailer"));
      ca.level = notes.some((n) => n.level === "block") ? "block" : notes.some((n) => n.level === "warn") || !mv.length ? "warn" : "ok";
      ca.text = mv.length ? `The placement also moves ${mv.map((x) => x.site.name).join(", ")} to another retailer. ${notes.map((n) => n.text).join(" ")}` : ca.text;
      const i = o.assumptions.findIndex((a) => a.includes("also moves site(s)")); if (i >= 0) o.assumptions[i] = ({ block: "BLOCKER", warn: "CHECK", ok: "OK" })[ca.level] + " — " + ca.text; }
    const other = sites.filter((x) => x !== s).flatMap((x) => (x.opps || []).filter((q) => q.key.endsWith("_pf") && q.annual > 100).map((q) => `${x.site.name} $${Math.round(q.annual).toLocaleString()}/yr`));
    if (other.length) { const t = `PF correction on other meters is not part of this placement: ${other.join("; ")}. Offer it separately or include it.`;
      o.placement.checks.push({ key: "other_pf", level: "warn", text: t }); o.assumptions.unshift("CHECK — " + t); }
    for (const gr of groups) for (const c of gr.cases.filter((c) => c.site === s.site.id)) {
      const t = c.ok === false ? `${c.name}: ${gr.name} volume falls to ${Math.round(c.annualPct * 100)}% of plan for the year${c.worst ? ` and ${Math.round(c.worst.pct * 100)}% in month ${c.worst.month}` : ""}, below the ${Math.round(gr.bandMin * 100)}% band.`
        : c.ok === true ? `${c.name}: ${gr.name} volume stays at ${Math.round(c.annualPct * 100)}% of plan for the year${c.worst ? ` (lowest month ${(c.worst.pct * 100).toFixed(1)}%, month ${c.worst.month})` : ""}, inside the ${Math.round(gr.bandMin * 100)}% band.${c.worst && c.worst.pct - gr.bandMin < 0.05 ? ` Only ${((c.worst.pct - gr.bandMin) * 100).toFixed(1)} points of margin: a warm month or a schedule change could breach it, and billing periods are matched to calendar months only roughly.` : ""}${gr.planSrc.startsWith("ASSUMED") ? " " + gr.planSrc + "." : ""} The band does not remove the account-change clause.`
        : `${c.name}: no volume band entered for ${gr.name}.`;
      const lev = c.ok === false ? "block" : c.ok === true ? (c.worst && c.worst.pct - gr.bandMin < 0.05 ? "warn" : "ok") : "warn";
      o.placement.checks.push({ key: "band", level: lev, text: t }); o.assumptions.unshift(({ block: "BLOCKER", ok: "OK", warn: "CHECK" })[lev] + " — " + t);
      if (c.ok === false) { o.placement.blocked = true; o.conf = INV; } }
  }
  let cost = 0, complete = true, kwh = 0, ver = 0, all = 0, inv = 0, adm = 0, eng = 0; const unav = [];
  for (const s of sites) {
    if (!s.engine) unav.push({ site: s.site.name, wsp: s.site.wsp, reason: C.UNAVAILABLE[s.site.wsp] || "" });
    if (s.baseFwd) { eng++; cost += s.baseFwd.total * (s.info && s.info.factor ? s.info.factor : 1); if (s.baseFwd.status === U) complete = false; }
    else if (s.engine) { complete = false; unav.push({ site: s.site.name, wsp: s.site.wsp, reason: (s.errors && s.errors[0]) || "Bills not calculated." }); } // e.g. rate code not set
    kwh += (s.cons && s.cons.annualKwh) || 0;
    if (s.combined && s.combined.verified) ver += s.combined.verified.steady.annual;
    if (s.combined && s.combined.all) all += s.combined.all.steady.annual;
    inv += (s.opps || []).filter((o) => o.conf === INV).length;
    const a = (s.opps || []).filter((o) => o.category === "Administrative" && o.share && o.conf !== INV && o.annual);
    if (a.length) adm += Math.max(...a.map((o) => o.annual));
  }
  return { project, runAt: new Date().toISOString(), opts: { ...opts, rateDate: iso(opts.rateDate) }, sites,
    summary: { sites: sites.length, engineSites: eng, unavailable: unav, kwh, cost, complete, ver, all, inv, admPerf: adm, contractGroups: groups } };
};
C.iso = iso; C.PER_KWH = PER_KWH; C.applyMod = applyMod; C.missingInfo = missing;
C._h = { iso, dayOf, R, E, U };
if (typeof module !== "undefined") module.exports = C; else root.Core = C;
})(this);

