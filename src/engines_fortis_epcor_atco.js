
/* Solar YYC Energy Analyzer — FortisAlberta, EPCOR and ATCO Electric billing engines.
 * Every rate below was transcribed from the provider's official tariff document (sources listed per provider).
 * Values were read on 2026-10-18 and still need a second-person check against the PDFs before production use.
 * Lines use the same structure as the ENMAX engine: {key,name,group,basis,qty,unit,days,rate,amount,status,src,formula,seg,notes}. */
(function (root) {
"use strict";
const C = typeof module !== "undefined" ? require("./core.js") : root.Core;
const { iso, dayOf, R, E, U } = C._h;
const D = (s) => dayOf(s);
const n2 = (x, d = 2) => Number(x).toLocaleString("en-CA", { maximumFractionDigits: d });

/* ---------------------------------------------------------------- shared helpers */
function pick(list, day) { // list of {from:'YYYY-MM-DD', to?:'YYYY-MM-DD' (exclusive), ...}
  let best = null;
  for (const v of list) { const s = D(v.from), e = v.to ? D(v.to) : Infinity; if (day >= s && day < e && (!best || s > D(best.from))) best = v; }
  return best;
}
function breaks(lists, s, e) {
  const pts = new Set();
  for (const l of lists) for (const v of l) for (const d of [v.from, v.to]) if (d) { const x = D(d); if (x > s && x < e) pts.add(x); }
  return [...pts].sort((a, b) => a - b);
}
/** Highest metered value in the look-back window (days), from hist (daily or per-period) plus the current period. */
function lookback(p, hist, field, days, prm) {
  const last = p.end - 1, ws = last - (days - 1);
  const inW = hist.filter((h) => h[field] !== null && h[field] !== undefined && h.end > ws && h.start <= last && !(h.start === p.start && h.end === p.end));
  const vals = inW.map((h) => h[field]); if (p[field] !== null && p[field] !== undefined) vals.push(p[field]);
  const earliest = Math.min(p.start, ...hist.filter((h) => h[field] !== null && h[field] !== undefined).map((h) => h.start));
  const complete = earliest <= ws;
  let note = "";
  // priorPeakDate (day number) is the latest day the prior peak can have occurred; it stops counting once it leaves the window.
  const inDate = prm.priorPeakDate === null || prm.priorPeakDate === undefined || prm.priorPeakDate >= ws;
  if (!complete && prm.priorPeak && inDate) { vals.push(prm.priorPeak); note = ` (includes assumed prior peak ${n2(prm.priorPeak, 1)})`; }
  return { max: vals.length ? Math.max(...vals) : null, complete, ws, last, note };
}
const RECON = new Set(["measured", "huf_matched", "derived_interval_confirmed"]);
function demandStatus(p, field) {
  const b = field === "kw" ? p.kwBasis : p.kvaBasis;
  return RECON.has(b) ? R : E;
}
function kwhSegments(p, bounds) {
  const days = p.end - p.start; const out = [];
  for (let k = 0; k + 1 < bounds.length; k++) {
    const s = bounds[k], e = bounds[k + 1], sd = e - s;
    let kwh = p.kwh, st = R;
    if (bounds.length > 2) {
      if (p.daily) { kwh = 0; for (const [d, v] of p.daily) if (d >= s && d < e) kwh += v.kwh; }
      else { kwh = p.kwh === null ? null : p.kwh * sd / days; st = E; }
    }
    out.push({ s, e, sd, kwh, kst: st, seg: `${iso(s)}→${iso(e - 1)}` });
  }
  return out;
}
function mkBill(p, rc) { return { p, rc, lines: [], bd: null, bdUnit: null, metered: null, ratchet: null, rsrc: "", complete: true, flags: [] }; }
function line(o) { const l = Object.assign({ key: "", name: "", group: "distribution", basis: "", qty: null, unit: "", days: 0, rate: 0, amount: null, status: R, src: "", formula: "", seg: "", notes: "" }, o);
  l.formula = String(l.formula).replace(/\$-/g, "−$"); return l; } // credits print as −$0.00475, not $-0.00475
const perDay = (key, name, group, rate, sd, src, seg, extra = {}) => line({ key, name, group, basis: "per_day", qty: sd, unit: "days", days: sd, rate, amount: rate * sd, src, seg,
  formula: `$${rate}/day × ${sd} days`, ...extra });
const perKwh = (key, name, group, rate, kwh, kst, sd, src, seg, extra = {}) => kwh === null || kwh === undefined
  ? line({ key, name, group, basis: "per_kwh", unit: "kWh", days: sd, rate, status: U, src, seg, notes: "kWh not available", ...extra })
  : line({ key, name, group, basis: "per_kwh", qty: kwh, unit: "kWh", days: sd, rate, amount: rate * kwh, status: kst, src, seg, formula: `$${rate}/kWh × ${n2(kwh)} kWh`, ...extra });
const perDem = (key, name, group, rate, q, unit, lab, st, sd, src, seg, extra = {}) => q === null || q === undefined
  ? line({ key, name, group, basis: `per_${unit.toLowerCase()}_day`, unit, days: sd, rate, status: U, src, seg, notes: `${unit} demand not available`, demand: true, ...extra })
  : line({ key, name, group, basis: `per_${unit.toLowerCase()}_day`, qty: q, unit: `${unit} (${lab})`, days: sd, rate, amount: rate * q * sd, status: st, src, seg, demand: true,
    formula: `$${rate}/${unit}/day × ${n2(q)} ${unit} × ${sd} days`, ...extra });
const pctOf = (key, name, group, pct, base, sd, src, seg, label, extra = {}) => line({ key, name, group, basis: "pct_of_charges", qty: base, unit: `$ ${label}`, days: sd, rate: pct / 100,
  amount: base * pct / 100, src, seg, formula: `${pct}% × $${base.toFixed(2)} (${label})`, ...extra });
const sumL = (ls, pred) => ls.reduce((a, l) => a + (l.amount !== null && pred(l) ? l.amount : 0), 0);
function municipalLines(bill, site, label, baseFn, src) {
  const pct = site.municipalPct;
  if (pct === null || pct === undefined || pct === "") {
    if (site.municipalApplies !== false) bill.lines.push(line({ key: "municipal", name: label, group: "laf", status: U, notes: "Percentage varies by municipality — enter it from an invoice or the provider's municipal rider table.", src,
      skipNote: "Municipal fee change not priced (municipal % not entered)." }));
    return;
  }
  const base = baseFn(bill);
  bill.lines.push(line({ key: "municipal", name: label, group: "laf", basis: "pct_of_charges", qty: base, unit: "$ base charges", days: bill.p.end - bill.p.start, rate: pct / 100,
    amount: base * pct / 100, status: E, src: "User-entered municipal %", formula: `${pct}% × $${base.toFixed(2)}`, notes: "Percentage entered by user; check against the provider's municipal rider table." }));
}
function ratchetFlags(bill, lb, days, what) {
  if (!lb.complete) { bill.complete = false; bill.flags.push(`${what} look-back (${days} days) not fully covered by data; ratchet may be understated.`); }
}

/* ================================================================== EPCOR (Edmonton) */
const EP_SRC = {
  DAS25: { title: "EPCOR Distribution Access Service Tariff — effective January 1, 2025 (2025 interim, Decision 29293-D01-2024)", url: "https://www.epcor.com/content/dam/epcor/documents/rates/distribution-access-service-tariffs/2025-01_distribution-access-service-tariff.pdf", eff: "2025-01-01" },
  DAS26: { title: "EPCOR Distribution Access Service Tariff — effective January 1, 2026 (2026 interim rates)", url: "https://www.epcor.com/content/dam/epcor/documents/rates/distribution-access-service-tariffs/2026-01-distribution-access-service-tariff.pdf", eff: "2026-01-01" },
  SAS25: { title: "EPCOR System Access Service Tariff — effective January 1, 2025 (2025 interim, Decision 29293-D01-2024)", url: "https://www.epcor.com/content/dam/epcor/documents/rates/system-access-service-tariffs/2025-01_system-access-service-tariff.pdf", eff: "2025-01-01" },
  SAS26: { title: "EPCOR System Access Service Tariff — effective January 1, 2026 (2026 interim; based on proposed AESO 2026 tariff, Proceeding 30427)", url: "https://www.epcor.com/content/dam/epcor/documents/rates/system-access-service-tariffs/2026-01-system-access-service-tariff.pdf", eff: "2026-01-01" },
  G25: { title: "EPCOR Rider G — Balancing Pool Rider, 2025", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2025-01_rider-g.pdf", eff: "2025-01-01" },
  G26: { title: "EPCOR Rider G — Balancing Pool Rider, 2026", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2026-01-rider-g.pdf", eff: "2026-01-01" },
  J25: { title: "EPCOR Rider J — SAS True-Up Rider, 2025", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2025-01_rider-j.pdf", eff: "2025-01-01" },
  J26: { title: "EPCOR Rider J — SAS True-Up Rider, 2026", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2026-01-rider-j.pdf", eff: "2026-01-01" },
  K2501: { title: "EPCOR Rider K — Transmission Charge Deferral Account True-Up, effective Jan 1, 2025", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2025-01_rider-k.pdf", eff: "2025-01-01" },
  K2504: { title: "EPCOR Rider K — effective Apr 1, 2025", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2025-04_rider-k.pdf", eff: "2025-04-01" },
  K2507: { title: "EPCOR Rider K — effective Jul 1, 2025", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2025-07_rider-k.pdf", eff: "2025-07-01" },
  K2510: { title: "EPCOR Rider K — effective Oct 1, 2025", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2025-10_rider-k.pdf", eff: "2025-10-01" },
  K2601: { title: "EPCOR Rider K — effective Jan 1, 2026", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2026-01-rider-k.pdf", eff: "2026-01-01" },
  K2604: { title: "EPCOR Rider K — effective Apr 1, 2026", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2026-04-rider-k.pdf", eff: "2026-04-01" },
  K2607: { title: "EPCOR Rider K — effective Jul 1, 2026 (published PDF has no machine-readable text; values NOT loaded)", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2026-07-rider-k.pdf", eff: "2026-07-01" },
  K2610: { title: "EPCOR Rider K — effective Oct 1, 2026", url: "https://www.epcor.com/content/dam/epcor/documents/rates/riders/2026-10-rider-k.pdf", eff: "2026-10-01" },
};
const EP = {
  DAS: [
    { from: "2025-01-01", to: "2026-01-01", src: "DAS25", SC: { cust: 0.61346, energy: 0.03207, pg: "p. 4" }, MC: { cust: 1.87271, dem: 0.26066, pg: "p. 5" },
      TOU: { cust: 41.67072, dem: 0.21935, pg: "pp. 6–7" }, TOUP: { cust: 64.93432, dem: 0.13305, pg: "pp. 8–9" } },
    { from: "2026-01-01", src: "DAS26", SC: { cust: 0.64111, energy: 0.03351, pg: "p. 3" }, MC: { cust: 1.94742, dem: 0.27106, pg: "p. 4" },
      TOU: { cust: 43.46210, dem: 0.22878, pg: "pp. 5–6" }, TOUP: { cust: 67.45678, dem: 0.13822, pg: "pp. 7–8" } },
  ],
  SAS: [
    { from: "2025-01-01", to: "2026-01-01", src: "SAS25", SC: { energy: 0.03983, pg: "p. 4" }, MC: { cap: 0.10746, energy: 0.00527, dem: 0.20858, pg: "p. 5" },
      TOU: { energy: 0.00259, cap: 0.14030, oss: 0.00121, or: 4.82, dem: 0.25529, pg: "pp. 6–7" }, TOUP: { energy: 0.00255, cap: 0.13650, oss: 0.00117, or: 4.76, dem: 0.27799, pg: "pp. 8–9" } },
    { from: "2026-01-01", src: "SAS26", SC: { energy: 0.04300, pg: "p. 3" }, MC: { cap: 0.11085, energy: 0.00668, dem: 0.21567, pg: "p. 4" },
      TOU: { energy: 0.00253, cap: 0.12868, oss: 0.00107, or: 8.09, dem: 0.24154, pg: "pp. 5–6" }, TOUP: { energy: 0.00250, cap: 0.13497, oss: 0.00112, or: 7.99, dem: 0.28126, pg: "pp. 7–8" } },
  ],
  G: [{ from: "2025-01-01", to: "2026-01-01", src: "G25", SC: 0.00135, MC: 0.00135, TOU: 0.00133, TOUP: 0.00132 },
      { from: "2026-01-01", to: "2027-01-01", src: "G26", SC: 0.00130, MC: 0.00130, TOU: 0.00129, TOUP: 0.00128 }],
  J: [{ from: "2025-01-01", to: "2026-01-01", src: "J25", SC: -0.00037, MC: -0.00206, TOU: -0.00114, TOUP: 0.00130 },
      { from: "2026-01-01", to: "2027-01-01", src: "J26", SC: -0.00001, MC: 0.00064, TOU: -0.00120, TOUP: -0.00024 }],
  K: [{ from: "2025-01-01", to: "2025-04-01", src: "K2501", SC: 0.00483, MC: 0.00484, TOU: 0.00500, TOUP: 0.00529 },
      { from: "2025-04-01", to: "2025-07-01", src: "K2504", SC: 0.00118, MC: 0.00115, TOU: 0.00240, TOUP: 0.00236 },
      { from: "2025-07-01", to: "2025-10-01", src: "K2507", SC: -0.00095, MC: -0.00091, TOU: -0.00008, TOUP: -0.00003 },
      { from: "2025-10-01", to: "2026-01-01", src: "K2510", SC: 0.00037, MC: 0.00036, TOU: 0.00009, TOUP: 0.00011 },
      { from: "2026-01-01", to: "2026-04-01", src: "K2601", SC: 0.00174, MC: 0.00173, TOU: 0.00102, TOUP: 0.00111 },
      { from: "2026-04-01", to: "2026-07-01", src: "K2604", SC: -0.00200, MC: -0.00197, TOU: -0.00063, TOUP: -0.00064 },
      { from: "2026-07-01", to: "2026-10-01", src: "K2607", unknown: true },
      { from: "2026-10-01", src: "K2610", SC: 0.00113, MC: 0.00113, TOU: 0.00255, TOUP: 0.00259 }],
};
const EP_RATES = {
  SC: { label: "DAS/SAS-SC — Commercial/Industrial < 50 kVA", unit: null },
  MC: { label: "DAS/SAS-MC — Commercial/Industrial 50 to < 150 kVA", unit: "kVA" },
  TOU: { label: "DAS/SAS-TOU — Commercial/Industrial 150 to < 5,000 kVA, secondary", unit: "kW" },
  TOUP: { label: "DAS/SAS-TOUP — Primary Commercial/Industrial ≥ 150 kVA", unit: "kW" },
};
function epcorCalc(p, prm, hist, site) {
  const rc = prm.rate, bill = mkBill(p, rc), meta = EP_RATES[rc];
  const unit = meta.unit, field = unit === "kVA" ? "kva" : "kw";
  let met = null, bdD = null, bdS = null, st = R;
  if (unit) {
    met = p[field];
    if (met === null || met === undefined) bill.flags.push(`Metered ${unit} not available — demand charges cannot be calculated.`);
    else {
      st = demandStatus(p, field);
      if (st === E) bill.flags.push(`Metered ${unit} reconstructed from interval data; confirm against an invoice or the HUF demand records.`);
      const lb = lookback(p, hist, field, 365, prm); ratchetFlags(bill, lb, 365, "Ratchet"); if (!lb.complete) st = E;
      const minD = unit === "kVA" ? 5 : 50, con = prm.contract || 0;
      bdD = Math.max(met, 0.85 * lb.max, con, minD);
      bdS = Math.max(met, (rc === "MC" ? 0.90 : 0.85) * lb.max, con, minD);
      bill.bd = bdD; bill.bdUnit = unit; bill.metered = met; bill.ratchet = 0.85 * lb.max;
      bill.rsrc = `DAS: max(metered ${n2(met)}, 85% × ${n2(lb.max)} ${unit} [highest ${iso(lb.ws)}–${iso(lb.last)}]${lb.note}, contract ${con}, minimum ${minD} ${unit})` +
        (bdS !== bdD ? `; SAS billing demand ${n2(bdS)} ${unit} (${rc === "MC" ? "90%" : "85%"} ratchet)` : "");
    }
  }
  const tables = [EP.DAS, EP.SAS, EP.G, EP.J, EP.K];
  const bounds = prm.rateDate !== null && prm.rateDate !== undefined ? [p.start, p.end] : [p.start, ...breaks(tables, p.start, p.end), p.end];
  if (bounds.length > 2) bill.flags.push("Tariff or rider changed during this period; charges split by days " + (p.daily ? "using daily interval kWh." : "with kWh prorated by days."));
  for (const sg of kwhSegments(p, bounds)) {
    const look = prm.rateDate ?? sg.s;
    const das = pick(EP.DAS, look), sas = pick(EP.SAS, look);
    if (!das || !sas) { bill.lines.push(line({ key: "no_tariff", name: "EPCOR tariff (no verified schedule for this date)", status: U, seg: sg.seg, notes: `No verified EPCOR rates effective ${iso(look)}.` })); continue; }
    const d = das[rc], s = sas[rc], dsrc = `EPCOR_${das.src} ${d.pg}`, ssrc = `EPCOR_${sas.src} ${s.pg}`;
    bill.lines.push(perDay("das_customer", `DAS-${rc} Customer Charge`, "distribution", d.cust, sg.sd, dsrc, sg.seg));
    if (d.energy) bill.lines.push(perKwh("das_energy", `DAS-${rc} Energy Charge`, "distribution", d.energy, sg.kwh, sg.kst, sg.sd, dsrc, sg.seg));
    if (d.dem) bill.lines.push(perDem("das_demand", `DAS-${rc} Demand Charge`, "distribution", d.dem, bdD, unit, "Billing Demand", st, sg.sd, dsrc, sg.seg, { ratcheted: true }));
    bill.lines.push(perKwh("sas_energy", `SAS-${rc} Energy Charge`, "transmission", s.energy, sg.kwh, sg.kst, sg.sd, ssrc, sg.seg));
    if (s.cap) bill.lines.push(perDem("sas_capacity", `SAS-${rc} Capacity Charge`, "transmission", s.cap, bdS, unit, "Billing Demand", st, sg.sd, ssrc, sg.seg, { ratcheted: true }));
    if (s.dem) bill.lines.push(perDem("sas_demand", `SAS-${rc} Demand Charge`, "transmission", s.dem, met, unit, "Peak Metered Demand", st, sg.sd, ssrc, sg.seg));
    if (s.oss) bill.lines.push(perDem("sas_oss", `SAS-${rc} Other System Support Charge`, "transmission", s.oss, bdS, unit, "Billing Demand — basis assumed", E, sg.sd, ssrc, sg.seg,
      { notes: "The tariff states this charge per kW per day without naming the demand basis; billing demand is assumed." }));
    if (s.or) {
      const pp = site.poolPrice;
      let pool = null;
      if (p.daily) { pool = { cost: 0, kwh: 0, miss: 0 }; for (const [dd, v] of p.daily) if (dd >= sg.s && dd < sg.e) { pool.cost += v.pool || 0; pool.kwh += v.poolKwh || 0; pool.miss += v.poolMiss || 0; } }
      if (pool && pool.kwh > 0) {
        let cost = pool.cost, st2 = sg.kst, note = "Priced with imported AESO hourly pool prices (each interval's kWh × that hour's price).";
        if (pool.miss > 0.01) { const avg = pp !== null && pp !== undefined && pp !== "" ? +pp : pool.cost * 1000 / pool.kwh; cost += pool.miss * avg / 1000; st2 = E;
          note += ` ${n2(pool.miss)} kWh fell in hours with no imported price and were priced at ${pp ? "the assumed" : "the period's average"} $${n2(avg)}/MWh.`; }
        bill.lines.push(line({ key: "sas_or", name: `SAS-${rc} Operating Reserve Charge`, group: "transmission", basis: "pct_kwh_pool", qty: sg.kwh, unit: "kWh", days: sg.sd, rate: s.or / 100,
          amount: s.or / 100 * cost, status: st2, src: ssrc, seg: sg.seg, formula: `${s.or}% × Σ(kWh × hourly pool price) = ${s.or}% × $${cost.toFixed(2)}`, notes: note }));
      } else if (pp === null || pp === undefined || pp === "") bill.lines.push(line({ key: "sas_or", name: `SAS-${rc} Operating Reserve Charge`, group: "transmission", basis: "pct_kwh_pool", unit: "kWh", days: sg.sd,
        rate: s.or / 100, status: U, src: ssrc, seg: sg.seg, notes: `${s.or}% × kWh each hour × hourly pool price. Enter an assumed average pool price ($/MWh) in site settings to estimate it.`, skipNote: "EPCOR operating reserve change not priced (no pool price entered)." }));
      else if (sg.kwh !== null) bill.lines.push(line({ key: "sas_or", name: `SAS-${rc} Operating Reserve Charge`, group: "transmission", basis: "pct_kwh_pool", qty: sg.kwh, unit: "kWh", days: sg.sd,
        rate: s.or / 100, amount: s.or / 100 * sg.kwh * pp / 1000, status: E, src: ssrc, seg: sg.seg, formula: `${s.or}% × ${n2(sg.kwh)} kWh × $${pp}/MWh (assumed average pool price)`,
        notes: "The tariff applies the hourly pool price to each hour's kWh; an average price is an approximation." }));
    }
    const rid = (tab, key, name, group) => { const v = pick(tab, look);
      if (!v) return bill.lines.push(line({ key, name, group, status: U, seg: sg.seg, notes: `No ${name} value loaded for ${iso(look)}.` }));
      if (v.unknown) return bill.lines.push(line({ key, name, group, status: U, seg: sg.seg, src: `EPCOR_${v.src}`, notes: "The provider's published rider document for this quarter has no machine-readable text; value not loaded.", skipNote: `${name} not loaded for this quarter; its change is not priced.` }));
      if (v[rc] === undefined || v[rc] === null) return bill.lines.push(line({ key, name, group, status: U, seg: sg.seg, src: `EPCOR_${v.src}`, notes: `No ${rc} value loaded for this version.`, skipNote: `${name} not loaded for this period; its change is not priced.` }));
      bill.lines.push(perKwh(key, name, group, v[rc], sg.kwh, sg.kst, sg.sd, `EPCOR_${v.src}`, sg.seg, { notes: v.approvedBy ? `Value approved in-app by ${v.approvedBy}.` : "Rider document does not state the unit; $/kWh as shown in the energy charge column." })); };
    rid(EP.G, "rider_g", "Rider G — Balancing Pool Rider", "rider_other");
    rid(EP.J, "rider_j", "Rider J — SAS True-Up Rider", "rider_transmission");
    rid(EP.K, "rider_k", "Rider K — Transmission Charge Deferral True-Up", "rider_transmission");
  }
  if (p.coverage < 0.98) bill.flags.push(`Interval data covers only ${(p.coverage * 100).toFixed(1)}% of this period.`);
  return bill;
}
function epcorElig(sd) {
  const ps = sd.periods.filter((x) => x.coverage >= 0.9).sort((a, b) => a.start - b.start), last12 = ps.slice(-12);
  const out = { classes: {}, notes: [] }; if (!last12.length) return out;
  const end = last12[last12.length - 1].end - 1, ws = end - 364;
  const kva = ps.filter((x) => x.end > ws && x.kva !== null).map((x) => x.kva), kw = ps.filter((x) => x.end > ws && x.kw !== null).map((x) => x.kw);
  const mx = kva.length ? Math.max(...kva) : null; const volt = sd.site.voltage || "unknown";
  const graded = ps.filter((x) => x.end > ws && x.kva !== null).every((x) => RECON.has(x.kvaBasis));
  out.window = `${iso(ws)} to ${iso(end)}`;
  out.summary = mx === null ? `No kVA data in ${out.window}${kw.length ? ` (highest kW ${n2(Math.max(...kw), 1)})` : ""}: EPCOR's rate bands are defined in kVA.`
    : `Highest metered demand ${n2(mx, 1)} kVA in ${out.window}. EPCOR assigns rates by the site's normal maximum demand (kVA).`;
  const st = (ok, reasons) => ({ status: mx === null ? "undetermined" : ok ? (graded ? "meets" : "pending") : "does_not_meet", reasons });
  out.classes.SC = st(mx !== null && mx < 50, [`Normal maximum demand under 50 kVA (highest: ${mx === null ? "unknown" : n2(mx, 1) + " kVA"}).`]);
  out.classes.MC = st(mx !== null && mx >= 50 && mx < 150, [`Normal maximum demand 50 to under 150 kVA, demand metered.`]);
  const tou = st(mx !== null && mx >= 150 && mx < 5000, [`Normal maximum demand 150 to under 5,000 kVA at secondary voltage; interval metering required. Service voltage: ${volt}.`]);
  if (tou.status !== "does_not_meet" && volt !== "secondary") tou.status = volt === "primary" ? "does_not_meet" : tou.status === "undetermined" ? "undetermined" : "pending";
  out.classes.TOU = tou;
  const toup = st(mx !== null && mx >= 150, [`Normal maximum demand 150 kVA or more at primary voltage; Electric Service Agreement required. Service voltage: ${volt}.`]);
  if (toup.status !== "does_not_meet") toup.status = volt === "primary" ? toup.status : volt === "secondary" ? "does_not_meet" : "pending";
  out.classes.TOUP = toup;
  if (!graded && mx !== null) out.notes.push("kVA values are reconstructed from interval data, so the bands are indicative until confirmed against an invoice.");
  out.notes.push("EPCOR assigns these rates by demand band; a change follows from the site's demand, not from customer choice.");
  return out;
}

/* ================================================================== FortisAlberta */
const FA_SRC = {
  R2501: { title: "FortisAlberta Rates, Options and Riders Schedules — effective January 1, 2025 (Decision 29297-D01-2024)", url: "https://www.fortisalberta.com/docs/default-source/default-document-library/january-1-2025-fortisalberta-rates-options-and-riders-schedules94daf76ee9f66f33ad1fff0000409c46.pdf?sfvrsn=822c981b_1", eff: "2025-01-01" },
  R2510: { title: "FortisAlberta Rates, Options and Riders Schedules — effective October 1, 2025 (full 2025 QTAR table)", url: "https://www.fortisalberta.com/docs/default-source/default-document-library/rates-options-and-riders-schedule-effective-oct-2025.pdf?sfvrsn=5644981b_5", eff: "2025-10-01" },
  R2601: { title: "FortisAlberta Rates, Options and Riders Schedules — effective January 1, 2026 (Decision 30274-D01-2025)", url: "https://www.fortisalberta.com/docs/default-source/default-document-library/2026-rates-options-and-riders-schedules.pdf?sfvrsn=192c981b_16", eff: "2026-01-01" },
  R2610: { title: "FortisAlberta Rates, Options and Riders Schedules — effective October 1, 2026 (full 2026 QTAR table)", url: "https://www.fortisalberta.com/docs/default-source/default-document-library/rates-options-and-riders-schedules-effective-october1-2026.pdf?sfvrsn=859d971b_10", eff: "2026-10-01" },
};
const FA = {
  base: [
    { from: "2025-01-01", to: "2026-01-01", src: "R2501",
      "41": { tsuc: 0.146925, tcap: 0.112439, tvar: 0.007239, dsuc: 0.154816, dlf: 0.280322, svc: 1.094781, pg: "pp. 15–16" },
      "61": { tsuc: 0.251736, tcap: 0.134525, tvar: 0.007411, dsuc: 0.105600, dlf: 0.112129, svc: 1.356513, pg: "pp. 21–22" },
      "63": { tsuc: 0.226312, tcap: 0.178654, tvar: 0.007189, dsucKm: 26.682735, dlf: 0.014949, svc: 15.763811, pg: "pp. 24–25" } },
    { from: "2026-01-01", src: "R2601",
      "41": { tsuc: 0.150213, tcap: 0.120582, tvar: 0.006276, dsuc: 0.158148, dlf: 0.286351, svc: 1.118330, pg: "pp. 14–15" },
      "61": { tsuc: 0.244663, tcap: 0.140959, tvar: 0.006424, dsuc: 0.107884, dlf: 0.114553, svc: 1.385825, pg: "pp. 20–21" },
      "63": { tsuc: 0.214447, tcap: 0.174184, tvar: 0.006228, dsucKm: 27.080602, dlf: 0.015170, svc: 15.998863, pg: "pp. 23–24" } },
  ],
  btar: [{ from: "2025-01-01", to: "2026-01-01", src: "R2501", pg: "p. 43", "41": -9.07, "61": -13.39, "63": -2.16 },
         { from: "2026-01-01", to: "2027-01-01", src: "R2601", pg: "p. 41", "41": 3.30, "61": -1.84, "63": -2.69 }],
  qtar: [{ from: "2025-01-01", to: "2025-04-01", src: "R2510", pg: "p. 44", "41": -0.000044, "61": -0.000044, "63": -0.000042 },
         { from: "2025-04-01", to: "2025-07-01", src: "R2510", pg: "p. 44", "41": -0.001186, "61": -0.001165, "63": -0.001082 },
         { from: "2025-07-01", to: "2025-10-01", src: "R2510", pg: "p. 44", "41": -0.004979, "61": -0.004983, "63": -0.004856 },
         { from: "2025-10-01", to: "2026-01-01", src: "R2510", pg: "p. 44", "41": -0.004855, "61": -0.004896, "63": -0.004978 },
         { from: "2026-01-01", to: "2026-04-01", src: "R2610", pg: "p. 41", "41": 0.000649, "61": 0.000665, "63": 0.000661 },
         { from: "2026-04-01", to: "2026-07-01", src: "R2610", pg: "p. 41", "41": -0.001491, "61": -0.001488, "63": -0.001386 },
         { from: "2026-07-01", to: "2026-10-01", src: "R2610", pg: "p. 41", "41": -0.001866, "61": -0.001884, "63": -0.001834,
           note41: "The Rate 41 value is printed without its opening parenthesis; read as a credit, consistent with the other Q3 values." },
         { from: "2026-10-01", to: "2027-01-01", src: "R2610", pg: "p. 41", "41": 0.000212, "61": 0.000223, "63": 0.000251 }],
  bpar: [{ from: "2025-01-01", to: "2026-01-01", src: "R2501", pg: "p. 45", "41": 0.001248, "61": 0.001278, "63": 0.001239 },
         { from: "2026-01-01", to: "2027-01-01", src: "R2601", pg: "p. 43", "41": 0.001208, "61": 0.001235, "63": 0.001199 }],
};
const FA_RULE = { "41": { pct: 0.85, lessKw: 50, lessKva: 55.5556, min: 3, contractMult: 1 }, "61": { pct: 0.85, lessKw: 0, lessKva: 0, min: 50, contractMult: 1 },
  "63": { pct: 0.90, lessKw: 0, lessKva: 0, min: 2000, contractMult: 1.35 } };
const FA_RATES = { "41": { label: "Rate 41 — Small General Service (expected peak < 75 kW)", unit: "kW" },
  "61": { label: "Rate 61 — General Service (expected peak ≤ 2,000 kW)", unit: "kW" }, "63": { label: "Rate 63 — Large General Service (expected peak > 2,000 kW)", unit: "kW" } };
function fortisCalc(p, prm, hist, site) {
  const rc = prm.rate, bill = mkBill(p, rc), ru = FA_RULE[rc];
  const kw = p.kw, kva = p.kva;
  let kwCap = null, kvaCap = null, st = R;
  if (kw === null || kw === undefined) bill.flags.push("Metered kW not available — demand charges cannot be calculated.");
  else {
    st = demandStatus(p, "kw");
    const lb = lookback(p, hist, "kw", 365, prm); ratchetFlags(bill, lb, 365, "Ratchet"); if (!lb.complete) st = E;
    const con = (prm.contract || 0) * ru.contractMult;
    kwCap = Math.max(kw, ru.pct * lb.max - ru.lessKw, con, ru.min);
    bill.rsrc = `kW of Capacity = max(metered ${n2(kw)} kW, ${Math.round(ru.pct * 100)}% × ${n2(lb.max)} kW${ru.lessKw ? ` − ${ru.lessKw} kW` : ""} [highest ${iso(lb.ws)}–${iso(lb.last)}]${lb.note}, contract ${n2(con)}, minimum ${ru.min} kW)`;
    if (kva !== null && kva !== undefined) {
      // The kVA ratchet has its own look-back, so a peak from before the file starts needs its own prior-peak input (kVA).
      const lv = lookback(p, hist, "kva", 365, { ...prm, priorPeak: prm.priorPeakKva || null, priorPeakDate: prm.priorPeakKvaDate });
      kvaCap = Math.max(kva, ru.pct * lv.max - ru.lessKva);
      if (demandStatus(p, "kva") === E && 0.9 * kvaCap > kwCap) st = E;
      if (!lv.complete && 0.9 * kvaCap > kwCap) st = E;
      bill.rsrc += `; kVA of Capacity = max(metered ${n2(kva)} kVA, ${Math.round(ru.pct * 100)}% × ${n2(lv.max)} kVA${ru.lessKva ? ` − ${ru.lessKva} kVA` : ""})${lv.note} = ${n2(kvaCap)} kVA`;
    } else if (!(site.pf >= 0.9)) { st = E; bill.flags.push("No kVA data: FortisAlberta bills the greater of the kW and kVA charge, so charges may be understated if power factor is below 90%."); }
    bill.bd = Math.max(kwCap, kvaCap === null ? 0 : 0.9 * kvaCap); bill.bdUnit = "kW"; bill.kwCap = kwCap; bill.kvaCap = kvaCap; bill.metered = Math.max(kw, kva ? 0.9 * kva : 0);
  }
  const tables = [FA.base, FA.btar, FA.qtar, FA.bpar];
  const bounds = prm.rateDate !== null && prm.rateDate !== undefined ? [p.start, p.end] : [p.start, ...breaks(tables, p.start, p.end), p.end];
  if (bounds.length > 2) bill.flags.push("Tariff or rider changed during this period; charges split by days " + (p.daily ? "using daily interval kWh." : "with kWh prorated by days."));
  const greater = (key, name, group, rate, qkw, qkva, lab, sd, src, seg, extra) => {
    if (qkw === null) return line({ key, name, group, basis: "per_kw_day", unit: "kW", days: sd, rate, status: U, src, seg, demand: true, notes: "kW demand not available", ...extra });
    const a = rate * qkw * sd, b = qkva === null ? null : 0.9 * rate * qkva * sd;
    if (b !== null && b > a) return line({ key, name, group, basis: "per_kva_day", qty: qkva, unit: `kVA (${lab})`, days: sd, rate: +(0.9 * rate).toFixed(7), amount: b, status: st, src, seg, demand: true,
      formula: `$${+(0.9 * rate).toFixed(7)}/kVA/day × ${n2(qkva)} kVA × ${sd} days (kVA charge exceeds kW charge $${a.toFixed(2)})`, ...extra });
    return line({ key, name, group, basis: "per_kw_day", qty: qkw, unit: `kW (${lab})`, days: sd, rate, amount: a, status: st, src, seg, demand: true,
      formula: `$${rate}/kW/day × ${n2(qkw)} kW × ${sd} days` + (b !== null ? ` (≥ kVA charge $${b.toFixed(2)})` : ""), ...extra });
  };
  for (const sg of kwhSegments(p, bounds)) {
    const look = prm.rateDate ?? sg.s; const b = pick(FA.base, look);
    if (!b) { bill.lines.push(line({ key: "no_tariff", name: "FortisAlberta tariff (no verified schedule for this date)", status: U, seg: sg.seg })); continue; }
    const r = b[rc], src = `FORTIS_${b.src} ${r.pg}`;
    const tLines = [
      greater("fa_t_suc", `Rate ${rc} Transmission System Usage Charge`, "transmission", r.tsuc, kw ?? null, kva ?? null, "Peak Metered Demand", sg.sd, src, sg.seg, {}),
      greater("fa_t_cap", `Rate ${rc} Transmission Capacity Charge`, "transmission", r.tcap, kwCap, kvaCap, "Capacity", sg.sd, src, sg.seg, { ratcheted: true }),
      perKwh("fa_t_var", `Rate ${rc} Transmission Variable Charge`, "transmission", r.tvar, sg.kwh, sg.kst, sg.sd, src, sg.seg),
    ];
    bill.lines.push(...tLines);
    if (rc === "63") {
      const km = site.contractKm;
      bill.lines.push(km === null || km === undefined || km === "" ? line({ key: "fa_d_suc", name: "Rate 63 Distribution System Usage Charge", group: "distribution", basis: "per_km_day", days: sg.sd, rate: r.dsucKm, status: U, src, seg: sg.seg, notes: "Billed per contract km; enter the contract km from the Electric Service Agreement." })
        : line({ key: "fa_d_suc", name: "Rate 63 Distribution System Usage Charge", group: "distribution", basis: "per_km_day", qty: +km, unit: "contract km", days: sg.sd, rate: r.dsucKm, amount: r.dsucKm * km * sg.sd, status: E, src, seg: sg.seg, formula: `$${r.dsucKm}/km/day × ${km} km × ${sg.sd} days`, notes: "Contract km entered by user." }));
    } else bill.lines.push(greater("fa_d_suc", `Rate ${rc} Distribution System Usage Charge`, "distribution", r.dsuc, kw ?? null, kva ?? null, "Peak Metered Demand", sg.sd, src, sg.seg, {}));
    bill.lines.push(greater("fa_d_lf", `Rate ${rc} Distribution Local Facilities Charge`, "distribution", r.dlf, kwCap, kvaCap, "Capacity", sg.sd, src, sg.seg, { ratcheted: true }));
    bill.lines.push(perDay("fa_d_svc", `Rate ${rc} Distribution Service Charge`, "distribution", r.svc, sg.sd, src, sg.seg));
    const bt = pick(FA.btar, look), base = sumL(tLines, () => true);
    if (bt) bill.lines.push(pctOf("fa_btar", "Base Transmission Adjustment Rider", "rider_transmission", bt[rc], base, sg.sd, `FORTIS_${bt.src} ${bt.pg}`, sg.seg, "base transmission charges",
      { status: tLines.some((l) => l.amount === null) ? U : tLines.some((l) => l.status === E) ? E : R, notes: "Applied to the rate schedule's Transmission Charges (the rider says 'base Transmission Charges')." }));
    const q = pick(FA.qtar, look);
    const miss = (key, name, group) => bill.lines.push(line({ key, name, group, status: U, seg: sg.seg, notes: `No verified value loaded for ${iso(look)}.`, skipNote: `${name} not loaded for ${iso(look)}; its change is not priced.` }));
    if (!bt) miss("fa_btar", "Base Transmission Adjustment Rider", "rider_transmission");
    if (!q) miss("fa_qtar", "Quarterly Transmission Adjustment Rider", "rider_transmission");
    if (q) bill.lines.push(perKwh("fa_qtar", "Quarterly Transmission Adjustment Rider", "rider_transmission", q[rc], sg.kwh, rc === "41" && q.note41 ? E : sg.kst, sg.sd, `FORTIS_${q.src} ${q.pg}`, sg.seg, { notes: rc === "41" && q.note41 ? q.note41 : "" }));
    const bp = pick(FA.bpar, look);
    if (!bp) miss("fa_bpar", "Balancing Pool Allocation Rider", "rider_other");
    if (bp) bill.lines.push(perKwh("fa_bpar", "Balancing Pool Allocation Rider", "rider_other", bp[rc], sg.kwh, sg.kst, sg.sd, `FORTIS_${bp.src} ${bp.pg}`, sg.seg));
  }
  if (p.coverage < 0.98) bill.flags.push(`Interval data covers only ${(p.coverage * 100).toFixed(1)}% of this period.`);
  return bill;
}
function fortisElig(sd) {
  const ps = sd.periods.filter((x) => x.coverage >= 0.9).sort((a, b) => a.start - b.start), last12 = ps.slice(-12);
  const out = { classes: {}, notes: [] }; if (!last12.length) return out;
  const end = last12[last12.length - 1].end - 1, ws = end - 364;
  const kw = ps.filter((x) => x.end > ws && x.kw !== null).map((x) => x.kw); const mx = kw.length ? Math.max(...kw) : null;
  out.window = `${iso(ws)} to ${iso(end)}`;
  out.summary = mx === null ? `No kW demand data in ${out.window}.` : `Highest metered demand ${n2(mx, 1)} kW in ${out.window}. FortisAlberta assigns rates by Expected Peak Capacity, which it determines.`;
  const s = (ok, alt, reasons) => ({ status: mx === null ? "undetermined" : ok ? alt : "does_not_meet", reasons });
  out.classes["41"] = s(mx !== null && mx < 75, "pending", ["Available with Expected Peak Capacity under 75 kW (not residential, farm, irrigation or oil & gas)."]);
  out.classes["61"] = s(mx !== null && mx <= 2000, "pending", ["Available with Expected Peak Capacity of 2,000 kW or less."]);
  out.classes["63"] = s(mx !== null && mx > 2000, "pending", ["Available with Expected Peak Capacity greater than 2,000 kW."]);
  out.notes.push("Expected Peak Capacity is FortisAlberta's determination, and its rate-change rules (Customer Terms and Conditions) are not verified in this app, so every alternative is PENDING FortisAlberta confirmation.");
  return out;
}

/* ================================================================== ATCO Electric */
const AT_SRC = {
  PS25: { title: "ATCO Electric Distribution Price Schedules — effective 2025-01-01 (Decision 29298-D01-2024)", url: "https://electric.atco.com/content/dam/atco-electric-website/en-ca/assets/understanding-rates/2025-01-01-atco-electric-price-schedules.pdf", eff: "2025-01-01" },
  PS26: { title: "ATCO Electric Distribution Price Schedules — effective 2026-01-01 (Decision 30300-D01-2025)", url: "https://electric.atco.com/content/dam/atco-electric-website/en-ca/assets/understanding-rates/2026-01-01-atco-electric-price-schedules.pdf", eff: "2026-01-01" },
  G26: { title: "ATCO Electric Rider G — Temporary Adjustment, 2026", url: "https://electric.atco.com/content/dam/atco-electric-website/en-ca/assets/understanding-rates/2026-01-01-rider-g.pdf", eff: "2026-01-01" },
  S2501: { title: "ATCO Electric Rider S — SAS Deferral, effective 2025-01-01", url: "https://electric.atco.com/content/dam/web/atco-electric/rates/2025-01-01-rider-s.pdf", eff: "2025-01-01" },
  S2504: { title: "ATCO Electric Rider S — effective 2025-04-01", url: "https://electric.atco.com/content/dam/web/atco-electric/rates/2025-04-01-rider-s.pdf", eff: "2025-04-01" },
  S2507: { title: "ATCO Electric Rider S — effective 2025-07-01", url: "https://electric.atco.com/content/dam/atco-electric-website/en-ca/assets/understanding-rates/2025-07-01-rider-s.pdf", eff: "2025-07-01" },
  S2510: { title: "ATCO Electric Rider S — effective 2025-10-01 (Disposition 30280-D01-2025)", url: "https://electric.atco.com/content/dam/atco-electric-website/en-ca/assets/understanding-rates/2025-10-01-rider-s.pdf", eff: "2025-10-01" },
  S2601: { title: "ATCO Electric Rider S — effective 2026-01-01 (Disposition 30491-D01-2025)", url: "https://electric.atco.com/content/dam/atco-electric-website/en-ca/assets/understanding-rates/2026-01-01-rider-s.pdf", eff: "2026-01-01" },
  S2604: { title: "ATCO Electric Rider S — effective 2026-04-01 (Disposition 30660-D01-2026)", url: "https://electric.atco.com/content/dam/atco-electric-website/en-ca/assets/understanding-rates/2026-04-01-rider-s.pdf", eff: "2026-04-01" },
  S2607: { title: "ATCO Electric Rider S — effective 2026-07-01 (Disposition 30881-D01-2026)", url: "https://electric.atco.com/content/dam/atco-electric-website/en-ca/assets/understanding-rates/2026-07-01-rider-s.pdf", eff: "2026-07-01" },
};
const AT = {
  ps: [
    { from: "2025-01-01", to: "2026-01-01", src: "PS25",
      D21: { custD: 38.35, custS: 32.86, demT: 30.80, demD: 30.85, enT: 0.56, enD200: 4.29 },
      D31: { custD: 224.64, custS: 181.04, t1: 37.98, d1: 34.67, t2: 46.04, d2: 24.30, s2: 0.63, enT: 0.56, pf: 31.77 } },
    { from: "2026-01-01", src: "PS26",
      D21: { custD: 38.06, custS: 32.62, demT: 31.58, demD: 30.62, enT: 0.58, enD200: 4.26 },
      D31: { custD: 222.94, custS: 179.67, t1: 38.95, d1: 34.41, t2: 47.21, d2: 24.11, s2: 0.62, enT: 0.58, pf: 31.53 } },
  ],
  B: [{ from: "2025-01-01", to: "2026-01-01", src: "PS25", D21: 0.137, D31: 0.137 }, { from: "2026-01-01", to: "2027-01-01", src: "PS26", D21: 0.133, D31: 0.133 }],
  G: [{ from: "2025-01-01", to: "2026-01-01", src: "PS25", D21: -0.428, D31: -0.018 }, { from: "2026-01-01", to: "2027-01-01", src: "G26", D21: -0.475, D31: -0.206 }],
  S: [{ from: "2025-01-01", to: "2025-04-01", src: "S2501", D21: 0.147, D31: 0.155 }, { from: "2025-04-01", to: "2025-07-01", src: "S2504", D21: 0.066, D31: 0.050 },
      { from: "2025-07-01", to: "2025-10-01", src: "S2507", D21: -0.327, D31: -0.318 }, { from: "2025-10-01", to: "2026-01-01", src: "S2510", D21: -0.175, D31: -0.162 },
      { from: "2026-01-01", to: "2026-04-01", src: "S2601", D21: 0.121, D31: 0.120 }, { from: "2026-04-01", to: "2026-07-01", src: "S2604", D21: -0.139, D31: -0.117 },
      { from: "2026-07-01", to: "2026-10-01", src: "S2607", D21: -0.288, D31: -0.279 }, { from: "2026-10-01", src: "PS26", D21: 0.075, D31: 0.089 }],
  J: [{ from: "2025-09-01", to: "2026-03-01", src: "PS26", D21: -13.50, D31: -13.81 }],
};
const AT_RATES = { D21: { label: "D21 — Standard Small General Service (not over 500 kW)", unit: "kW" }, D31: { label: "D31 — Large General Service/Industrial, distribution connected", unit: "kW" } };
function atcoCalc(p, prm, hist, site) {
  const rc = prm.rate, bill = mkBill(p, rc), kw = p.kw;
  let bdT = null, bdD = null, st = R;
  if (kw === null || kw === undefined) bill.flags.push("Metered kW not available — demand charges cannot be calculated.");
  else {
    st = demandStatus(p, "kw");
    const lb = lookback(p, hist, "kw", 365, prm); ratchetFlags(bill, lb, 365, "Ratchet"); if (!lb.complete) st = E;
    const con = prm.contract || 0;
    if (rc === "D21") {
      bdT = bdD = Math.max(kw, 0.85 * Math.max(lb.max - 150, 0), con, 5);
      bill.rsrc = `max(metered ${n2(kw)} kW, 85% × (${n2(lb.max)} − 150 kW) [highest ${iso(lb.ws)}–${iso(lb.last)}]${lb.note}, contract ${con}, minimum 5 kW)`;
    } else {
      bdD = Math.max(kw, 0.85 * lb.max, con, 50);
      const l24 = lookback(p, hist, "kw", 730, { ...prm, priorPeak: null });
      const big = l24.max !== null && l24.max >= 1000;
      bdT = Math.max(bdD, big ? 0.8 * l24.max : 0);
      if (big && !l24.complete) { st = E; bill.flags.push("24-month look-back not fully covered by data (80% clause for loads ≥ 1,000 kW)."); }
      bill.rsrc = `max(metered ${n2(kw)} kW, 85% × ${n2(lb.max)} kW [highest ${iso(lb.ws)}–${iso(lb.last)}]${lb.note}, contract ${con}, minimum 50 kW)` + (bdT !== bdD ? `; transmission billing demand ${n2(bdT)} kW (80% of 24-month highest)` : "");
    }
    bill.bd = bdD; bill.bdUnit = "kW"; bill.metered = kw; bill.ratchet = bdD;
  }
  const tables = [AT.ps, AT.B, AT.G, AT.S, AT.J];
  const bounds = prm.rateDate !== null && prm.rateDate !== undefined ? [p.start, p.end] : [p.start, ...breaks(tables, p.start, p.end), p.end];
  if (bounds.length > 2) bill.flags.push("Price schedule or rider changed during this period; charges split by days " + (p.daily ? "using daily interval kWh." : "with kWh prorated by days."));
  const days = p.end - p.start;
  for (const sg of kwhSegments(p, bounds)) {
    const look = prm.rateDate ?? sg.s; const ps = pick(AT.ps, look);
    if (!ps) { bill.lines.push(line({ key: "no_tariff", name: "ATCO Electric price schedule (none verified for this date)", status: U, seg: sg.seg })); continue; }
    const r = ps[rc], src = `ATCO_${ps.src} ${rc}`, c = (x) => x / 100;
    const base = [];
    const add = (l, cls) => { l.component = cls; bill.lines.push(l); base.push(l); };
    add(perDay("at_cust_d", `${rc} Customer Charge — Distribution`, "distribution", c(r.custD), sg.sd, src, sg.seg), "D");
    add(perDay("at_cust_s", `${rc} Customer Charge — Service`, "distribution", c(r.custS), sg.sd, src, sg.seg), "S");
    if (rc === "D21") {
      add(perDem("at_dem_t", "D21 Demand Charge — Transmission", "transmission", c(r.demT), bdT, "kW", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }), "T");
      add(perDem("at_dem_d", "D21 Demand Charge — Distribution", "distribution", c(r.demD), bdD, "kW", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }), "D");
      add(perKwh("at_en_t", "D21 Energy Charge — Transmission", "transmission", c(r.enT), sg.kwh, sg.kst, sg.sd, src, sg.seg), "T");
      if (bdD === null || sg.kwh === null) add(line({ key: "at_en_d", name: "D21 Energy Charge — Distribution (first 200 kWh per kW)", group: "distribution", status: U, seg: sg.seg, src, notes: "Needs billing demand and kWh." }), "D");
      else {
        const cap = 200 * bdD * sg.sd / days, q = Math.min(sg.kwh, cap);
        add(line({ key: "at_en_d", name: "D21 Energy Charge — Distribution (first 200 kWh per kW of billing demand)", group: "distribution", basis: "per_kwh", qty: q, unit: "kWh", days: sg.sd, rate: c(r.enD200),
          amount: c(r.enD200) * q, status: st === E || sg.kst === E ? E : R, src, seg: sg.seg, formula: `$${c(r.enD200)}/kWh × ${n2(q)} kWh (block = 200 × ${n2(bdD)} kW${sg.sd !== days ? `, prorated ${sg.sd}/${days} days` : ""})` }), "D");
      }
    } else {
      const blk = (bd, a, b) => bd === null ? [null, null] : [Math.min(bd, 500), Math.max(bd - 500, 0)];
      const [t1, t2] = blk(bdT), [d1, d2] = blk(bdD);
      add(perDem("at_dem_t1", "D31 Demand Charge — Transmission, first 500 kW", "transmission", c(r.t1), t1, "kW", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }), "T");
      add(perDem("at_dem_d1", "D31 Demand Charge — Distribution, first 500 kW", "distribution", c(r.d1), d1, "kW", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }), "D");
      if ((t2 || 0) > 0 || (d2 || 0) > 0) {
        add(perDem("at_dem_t2", "D31 Demand Charge — Transmission, over 500 kW", "transmission", c(r.t2), t2, "kW", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }), "T");
        add(perDem("at_dem_d2", "D31 Demand Charge — Distribution, over 500 kW", "distribution", c(r.d2), d2, "kW", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }), "D");
        add(perDem("at_dem_s2", "D31 Demand Charge — Service, over 500 kW", "distribution", c(r.s2), d2, "kW", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }), "S");
      }
      add(perKwh("at_en_t", "D31 Energy Charge — Transmission", "transmission", c(r.enT), sg.kwh, sg.kst, sg.sd, src, sg.seg), "T");
      if (p.kva === null || p.kva === undefined || kw === null || kw === undefined)
        add(line({ key: "at_pf", name: "D31 Deficient Power Factor Charge", group: "distribution", basis: "per_kva_day", days: sg.sd, rate: c(r.pf), status: U, src, seg: sg.seg,
          notes: "Applies when PF < 90%: kVA above 111% of kW. Needs metered kVA and kW." }), "D");
      else {
        const ex = kw / p.kva < 0.9 ? Math.max(p.kva - 1.11 * kw, 0) : 0;
        if (ex > 0) add(line({ key: "at_pf", name: "D31 Deficient Power Factor Charge", group: "distribution", basis: "per_kva_day", qty: ex, unit: "kVA above 111% of kW", days: sg.sd, rate: c(r.pf),
          amount: c(r.pf) * ex * sg.sd, status: demandStatus(p, "kva") === E || st === E ? E : R, src, seg: sg.seg, demand: true,
          formula: `$${c(r.pf)}/kVA/day × (${n2(p.kva)} − 1.11 × ${n2(kw)}) kVA × ${sg.sd} days` }), "D");
      }
    }
    const rid = (tab, key, name, group, note) => { const v = pick(tab, look);
      if (!v) return bill.lines.push(line({ key, name, group, status: U, seg: sg.seg, notes: `No verified value loaded for ${iso(look)}.`, skipNote: `${name} not loaded for ${iso(look)}; its change is not priced.` }));
      if (v[rc] === undefined || v[rc] === null) return bill.lines.push(line({ key, name, group, status: U, seg: sg.seg, notes: `No ${rc} value loaded for this version.`, skipNote: `${name} not loaded; its change is not priced.` }));
      bill.lines.push(perKwh(key, name, group, c(v[rc]), sg.kwh, sg.kst, sg.sd, `ATCO_${v.src}`, sg.seg, { notes: note || "" })); };
    rid(AT.B, "at_rider_b", "Rider B — Balancing Pool Adjustment", "rider_other");
    rid(AT.G, "at_rider_g", "Rider G — Temporary Adjustment", "rider_other");
    rid(AT.S, "at_rider_s", "Rider S — SAS (transmission) Deferral", "rider_transmission");
    const j = pick(AT.J, look);
    if (j) {
      const ds = base.filter((l) => l.component === "D" || l.component === "S"); const b = sumL(ds, () => true);
      bill.lines.push(pctOf("at_rider_j", "Rider J — PBR Re-Opener Refund", "rider_other", j[rc], b, sg.sd, `ATCO_${j.src}`, sg.seg, "base Distribution and Service charges",
        { status: ds.some((l) => l.amount === null) ? U : ds.some((l) => l.status === E) ? E : R }));
    }
  }
  if (p.coverage < 0.98) bill.flags.push(`Interval data covers only ${(p.coverage * 100).toFixed(1)}% of this period.`);
  return bill;
}
function atcoElig(sd) {
  const ps = sd.periods.filter((x) => x.coverage >= 0.9).sort((a, b) => a.start - b.start), last12 = ps.slice(-12);
  const out = { classes: {}, notes: [] }; if (!last12.length) return out;
  const end = last12[last12.length - 1].end - 1, ws = end - 364;
  const kw = ps.filter((x) => x.end > ws && x.kw !== null).map((x) => x.kw); const mx = kw.length ? Math.max(...kw) : null;
  out.window = `${iso(ws)} to ${iso(end)}`;
  out.summary = mx === null ? `No kW demand data in ${out.window}.` : `Highest metered demand ${n2(mx, 1)} kW in ${out.window}.`;
  out.classes.D21 = { status: mx === null ? "undetermined" : mx <= 500 ? "pending" : "does_not_meet", reasons: ["Secondary-voltage service; not applicable to any service over 500 kW."] };
  out.classes.D31 = { status: mx === null ? "undetermined" : "pending", reasons: ["Distribution-connected general service; loads over 500 kW need interval metering."] };
  out.notes.push("Both schedules can be available below 500 kW. ATCO Electric's rules for changing schedules (Terms and Conditions) are not verified in this app, so alternatives are PENDING ATCO confirmation.");
  return out;
}

/* ================================================================== registration */
const srcList = (prefix, S) => Object.entries(S).map(([k, v]) => ({ source_key: `${prefix}_${k}`, title: v.title, url: v.url, document_effective_date: v.eff, approval_reference: "", retrieved_date: "2026-10-18", notes: "" }));
function tableRows(provider, prefix, tabs, tables) { // flattened list for the Tariff database view; each row has a stable id
  const rows = [];
  for (const [tname, list, rcs, fmt] of tabs) {
    const table = Object.keys(tables).find((k) => tables[k] === list);
    for (const v of list) for (const rc of rcs) {
      const base = { p: provider, rc, table, start: v.from, end: v.to || null, src: `${prefix}_${v.src}`, approvedBy: v.approvedBy || null };
      if (v.unknown || v[rc] === undefined || v[rc] === null) { if (v.unknown) rows.push({ ...base, id: `${provider}|${table}|${v.from}|${rc}|`, field: null, name: `${tname}`, rate: "not loaded", unit: "", page: "" }); continue; }
      const r = v[rc];
      for (const [name, val, unit, field] of fmt(r, rc)) if (val !== undefined && val !== null)
        rows.push({ ...base, id: `${provider}|${table}|${v.from}|${rc}|${field || ""}`, field: field || null, name: `${tname}: ${name}`.replace(/: $/, ""), rate: val, unit, page: (typeof r === "object" && r.pg) || v.pg || "" });
    }
  }
  return rows;
}
/** Apply a reviewed value change: a new version starts on `from`; the version it replaces is end-dated and kept. */
function applyChange(tables, ch) {
  const list = tables[ch.table]; if (!list) throw new Error(`Unknown table ${ch.table}`);
  const day = D(ch.from);
  const cur = list.filter((v) => D(v.from) <= day && (!v.to || day < D(v.to))).sort((a, b) => D(b.from) - D(a.from))[0] || list[list.length - 1];
  const nv = JSON.parse(JSON.stringify(cur));
  nv.from = ch.from; if (cur.to && D(cur.to) > day) nv.to = cur.to; else if (D(cur.from) > day) nv.to = cur.from; else delete nv.to;
  delete nv.unknown; nv.src = "APPROVED"; nv.approvedBy = ch.reviewer; nv.approvalSource = ch.src;
  if (D(cur.from) < day) cur.to = ch.from; else if (D(cur.from) === day) list.splice(list.indexOf(cur), 1);
  if (ch.field) nv[ch.rc] = { ...(typeof nv[ch.rc] === "object" ? nv[ch.rc] : {}), [ch.field]: Number(ch.value) };
  else nv[ch.rc] = Number(ch.value);
  list.push(nv);
  return nv;
}
C.applyProviderChange = (wsp, ch) => { const P = C.PROV[wsp]; if (!P || !P.tables) throw new Error(`No editable tables for ${wsp}`); return applyChange(P.tables, ch); };
const numF = (unit) => (r) => [["", r, unit]];
C.registerProvider({
  wsp: "EPCOR Distribution & Transmission", short: "EPCOR", rates: EP_RATES, calc: epcorCalc, eligibility: epcorElig,
  unit: (rc) => EP_RATES[rc] && EP_RATES[rc].unit, pfMatters: (rc) => rc === "MC",
  municipal: (bill, site) => municipalLines(bill, site, "Local Access Fee (City of Edmonton) / municipal fee", (b) => sumL(b.lines, (l) => ["distribution", "transmission", "rider_transmission", "rider_other"].includes(l.group)), ""),
  rateAlias: (code) => { const c = String(code || "").toUpperCase(); if (/TOUP$/.test(c)) return "TOUP"; if (/TOU$/.test(c)) return "TOU"; if (/(^|[_-])MC$/.test(c)) return "MC"; if (/(^|[_-])SC$/.test(c)) return "SC"; return null; },
  text: { tc: "EPCOR assigns these rates by the site's demand band; the Terms and Conditions for rate changes are not verified in this app.", ratchet: "85% (DAS and SAS-TOU) or 90% (SAS-MC) of the highest metered demand in the 12 months including the billing period" },
  extraInputs: ["poolPrice"],
  sources: srcList("EPCOR", EP_SRC),
  tables: { DAS: EP.DAS, SAS: EP.SAS, G: EP.G, J: EP.J, K: EP.K },
  rows: () => tableRows("EPCOR Distribution & Transmission", "EPCOR", [
    ["DAS", EP.DAS, ["SC", "MC", "TOU", "TOUP"], (r, rc) => [["Customer charge", r.cust, "$/day", "cust"], ["Energy charge", r.energy, "$/kWh", "energy"], ["Demand charge (billing demand)", r.dem, rc === "MC" ? "$/kVA/day" : "$/kW/day", "dem"]]],
    ["SAS", EP.SAS, ["SC", "MC", "TOU", "TOUP"], (r, rc) => [["Energy charge", r.energy, "$/kWh", "energy"], ["Capacity charge (billing demand)", r.cap, rc === "MC" ? "$/kVA/day" : "$/kW/day", "cap"],
      ["Demand charge (peak metered)", r.dem, rc === "MC" ? "$/kVA/day" : "$/kW/day", "dem"], ["OSS charge", r.oss, "$/kW/day", "oss"], ["Operating reserve", r.or, "% × kWh × pool price", "or"]]],
    ["Rider G", EP.G, ["SC", "MC", "TOU", "TOUP"], numF("$/kWh")], ["Rider J", EP.J, ["SC", "MC", "TOU", "TOUP"], numF("$/kWh")], ["Rider K", EP.K, ["SC", "MC", "TOU", "TOUP"], numF("$/kWh")]], { DAS: EP.DAS, SAS: EP.SAS, G: EP.G, J: EP.J, K: EP.K }),
  rules: [["All demand classes", "Billing demand = highest of metered, ratchet (85% DAS/SAS-TOU, 90% SAS-MC) of the 12-month highest, estimated, contracted minimum, and 5 kVA (MC) or 50 kW (TOU/TOUP)."],
    ["SAS-TOU/TOUP", "Operating reserve = % × kWh each hour × hourly pool price (needs pool price data; estimated from an average if entered)."],
    ["All", "Rider G/J/K are per-kWh adjustments on SAS rate classes; Local Access Fee applies in Edmonton (enter from an invoice)."]],
  gaps: ["Rider K for Jul 1–Sep 30, 2026 is published only as an image; those bills show an UNKNOWN line.", "2025 and 2026 rates are labelled interim by EPCOR.",
    "The demand basis for the SAS OSS charge is not stated; billing demand is assumed (ESTIMATED)."],
});
C.registerProvider({
  wsp: "FortisAlberta", short: "FortisAlberta", rates: FA_RATES, calc: fortisCalc, eligibility: fortisElig,
  unit: () => "kW", pfMatters: () => true,
  municipal: (bill, site) => municipalLines(bill, site, "Rider A-1 Municipal Assessment + Municipal Franchise Fee", (b) => sumL(b.lines, (l) => ["distribution", "transmission"].includes(l.group)), ""),
  rateAlias: (code) => { const m = /(41|61|63)/.exec(String(code || "")); return m ? m[1] : null; },
  text: { tc: "FortisAlberta determines Expected Peak Capacity; its Customer Terms and Conditions for rate changes are not verified in this app.", ratchet: "85% (Rates 41, 61) or 90% (Rate 63) of the highest metered demand in the past 12 months" },
  extraInputs: ["contractKm"],
  sources: srcList("FORTIS", FA_SRC),
  tables: { base: FA.base, btar: FA.btar, qtar: FA.qtar, bpar: FA.bpar },
  rows: () => tableRows("FortisAlberta", "FORTIS", [
    ["Base rates", FA.base, ["41", "61", "63"], (r) => [["Transmission System Usage", r.tsuc, "$/kW-day (kVA rate = 90%)", "tsuc"], ["Transmission Capacity", r.tcap, "$/kW-day (kVA rate = 90%)", "tcap"], ["Transmission Variable", r.tvar, "$/kWh", "tvar"],
      ["Distribution System Usage", r.dsuc ?? r.dsucKm, r.dsucKm ? "$/contract km/day" : "$/kW-day (kVA rate = 90%)", r.dsucKm !== undefined ? "dsucKm" : "dsuc"], ["Distribution Local Facilities", r.dlf, "$/kW-day (kVA rate = 90%)", "dlf"], ["Distribution Service Charge", r.svc, "$/day", "svc"]]],
    ["Base Transmission Adjustment Rider", FA.btar, ["41", "61", "63"], numF("% of base transmission charges")],
    ["Quarterly Transmission Adjustment Rider", FA.qtar, ["41", "61", "63"], numF("$/kWh")], ["Balancing Pool Allocation Rider", FA.bpar, ["41", "61", "63"], numF("$/kWh")]], { base: FA.base, btar: FA.btar, qtar: FA.qtar, bpar: FA.bpar }),
  rules: [["Rates 41/61/63", "Each demand charge is the greater of the kW charge and the kVA charge (kVA rates are 90% of kW rates)."],
    ["kW of Capacity", "Greater of metered kW, ratchet (85% of 12-month highest, less 50 kW for Rate 41; 90% for Rate 63), Contract Minimum Demand (135% for Rate 63) and the rate minimum (3 / 50 / 2,000 kW)."],
    ["Municipal riders", "Rider A-1 and the Municipal Franchise Fee are % of total transmission + distribution charges excluding riders; the % varies by municipality (enter from an invoice)."]],
  gaps: ["Rate 63 Distribution System Usage is billed per contract km (enter it in site settings).", "Rate 41 Q3 2026 QTAR sign read as a credit (printed without its opening parenthesis)."],
});
C.registerProvider({
  wsp: "ATCO Electric", short: "ATCO Electric", rates: AT_RATES, calc: atcoCalc, eligibility: atcoElig,
  unit: () => "kW", pfMatters: (rc) => rc === "D31",
  municipal: (bill, site) => municipalLines(bill, site, "Rider A — Municipal Assessment (tax + franchise fee)", (b) => sumL(b.lines, (l) => ["distribution", "transmission"].includes(l.group)), ""),
  rateAlias: (code) => { const m = /(D21|D31)/.exec(String(code || "").toUpperCase()); return m ? m[1] : null; },
  text: { tc: "ATCO Electric's Terms and Conditions for changing price schedules are not verified in this app.", ratchet: "85% of the highest metered demand in the 12 months (D21: 85% of the amount above 150 kW)" },
  extraInputs: [],
  sources: srcList("ATCO", AT_SRC),
  tables: { ps: AT.ps, B: AT.B, G: AT.G, S: AT.S, J: AT.J },
  rows: () => tableRows("ATCO Electric", "ATCO", [
    ["Price schedule", AT.ps, ["D21", "D31"], (r, rc) => rc === "D21" ? [["Customer — Distribution", r.custD, "¢/day", "custD"], ["Customer — Service", r.custS, "¢/day", "custS"], ["Demand — Transmission", r.demT, "¢/kW/day", "demT"],
      ["Demand — Distribution", r.demD, "¢/kW/day", "demD"], ["Energy — Transmission", r.enT, "¢/kWh", "enT"], ["Energy — Distribution, first 200 kWh/kW", r.enD200, "¢/kWh", "enD200"]]
      : [["Customer — Distribution", r.custD, "¢/day", "custD"], ["Customer — Service", r.custS, "¢/day", "custS"], ["Demand — Transmission, first 500 kW", r.t1, "¢/kW/day", "t1"], ["Demand — Distribution, first 500 kW", r.d1, "¢/kW/day", "d1"],
        ["Demand — Transmission, over 500 kW", r.t2, "¢/kW/day", "t2"], ["Demand — Distribution, over 500 kW", r.d2, "¢/kW/day", "d2"], ["Demand — Service, over 500 kW", r.s2, "¢/kW/day", "s2"], ["Energy — Transmission", r.enT, "¢/kWh", "enT"], ["Deficient power factor", r.pf, "¢/kVA/day", "pf"]]],
    ["Rider B", AT.B, ["D21", "D31"], numF("¢/kWh")], ["Rider G", AT.G, ["D21", "D31"], numF("¢/kWh")], ["Rider S", AT.S, ["D21", "D31"], numF("¢/kWh")], ["Rider J", AT.J, ["D21", "D31"], numF("% of Distribution + Service charges")]], { ps: AT.ps, B: AT.B, G: AT.G, S: AT.S, J: AT.J }),
  rules: [["D21", "Billing demand = highest of metered, 85% of (12-month highest − 150 kW), contract, 5 kW. Distribution energy applies to the first 200 kWh per kW of billing demand."],
    ["D31", "Billing demand = highest of metered, 85% of 12-month highest, contract, 50 kW (transmission also 80% of 24-month highest if ≥ 1,000 kW). Deficient PF charge on kVA above 111% of kW when PF < 90%."],
    ["Rider A", "Municipal assessment + franchise fee %, varies by municipality; its base ('base revenue') is not defined in the schedule, so base charges are assumed (enter % from an invoice)."]],
  gaps: ["Rider A base is assumed to be all base price-schedule charges.", "Rider J applies only to consumption Sep 1, 2025 – Feb 28, 2026.",
    "2025 D21 demand components were read from a scrambled PDF layout (Transmission 30.80 + Distribution 30.85 = printed total 61.65 ¢/kW/day); confirm against the PDF."],
});

/* ================================================================== City of Penticton Electric Utility (British Columbia) */
/* A municipal utility outside Alberta: one bundled rate (no separate retailer, wires or riders), General Service rate codes by
 * metering voltage and transformer ownership, a kVA demand charge above 45 kVA and net metering at the customer's own rate code. */
const PENT = "City of Penticton Electric Utility";
const PE_SRC = {
  FC: { title: "City of Penticton Fees and Charges Bylaw No. 2014-07, Appendix 7 (Electric Utility rates, 2025 and 2026 columns) — consolidated September 2025", url: "https://www.penticton.ca/sites/default/files/uploads/bylaws/2014-07%20Fees%20and%20Charges%20Bylaw%20-%20CONSOLIDATED%20PACKAGE%20-%20September%202025.pdf", eff: "2025-01-01" },
  EUS: { title: "City of Penticton Electric Utility Services Bylaw No. 2017-44 (consolidated) — service and net metering terms", url: "https://www.penticton.ca/sites/default/files/uploads/bylaws/2017-44%20Electric%20Utility%20Services%20Bylaw%20-%20Consolidated%20-%20January%202020%20-%20website.pdf", eff: "2020-01-01" },
  CR29: { title: "City of Penticton council report, Sep 29, 2026 — Net Metering Program Limits: Bylaws 2026-39 and 2026-40 given first, second and third reading (resolution 269/2026); net metering rate for systems of 30 kW nameplate or less, larger systems by Council-approved power purchase agreement; adoption on the Oct 20, 2026 agenda", url: "https://pub-penticton.escribemeetings.com/filestream.ashx?DocumentId=6712", eff: "2026-09-29" },
  HER: { title: "Penticton Herald, Oct 2, 2026 — staff proposal to limit the retail-rate net metering credit to systems of 30 kW or less", url: "https://www.pentictonherald.ca/news/local_news/article_5f50710f-24b3-4325-9fcd-c97478396ae2.html", eff: "2026-10-02" },
  NR22: { title: "City of Penticton news release, Dec 2, 2022 — electric rates unchanged for six years; FortisBC bulk power is almost 90% of the electric utility budget; 5% proposed for 2023", url: "https://www.penticton.ca/node/34772", eff: "2022-12-02" },
  RR23: { title: "City of Penticton news release, Aug 11, 2023 — Utility Rate Review preliminary results: electricity +10% in 2024, then +7% a year for three years (residential)", url: "https://www.penticton.ca/city-hall/news-alerts/preliminary-results-utility-rate-review-engagement-next", eff: "2023-08-11" },
  RR24: { title: "City of Penticton news release, Sep 29, 2023 — review complete: 5% interim electric increase (Oct 2023), a further 3% for 2024, 8% a year proposed for the following years", url: "https://www.penticton.ca/city-hall/news-alerts/review-complete-2024-utility-rates-proposed", eff: "2023-09-29" },
  OV24: { title: "City of Penticton council report, Feb 6, 2024 — Electric Utility Overview: wholesale supply from FortisBC Rate Schedule 40 (2021–2023 charges, energy about 64%, demand about 36%)", url: "https://www.penticton.ca/sites/default/files/2024-12/2024-03-06%20-%20Electric%20Utility%20Overview.pdf", eff: "2024-02-06" },
  HER25: { title: "Penticton Herald, Aug 2024 — 2025 utility rates: a 5,000 kWh/month business bill rises from $688 to $724 (about 5.4%)", url: "https://www.pentictonherald.ca/news/article_31c5bdec-60b7-11ef-826e-33235989d4cb.html", eff: "2024-08-20" },
  FBC24: { title: "Penticton Herald, Dec 2023 — FortisBC hiking power rate by 6.7% for 2024", url: "https://www.pentictonherald.ca/news/article_5a107b08-9b77-11ee-bce6-b7f80ba972ab.html", eff: "2023-12-14" },
  FBC25: { title: "BCUC Order (FortisBC Inc.) — interim general rate increase of 5.65% effective Jan 1, 2025", url: "https://www.ordersdecisions.bcuc.com/bcuc/orders/en/522543/1/document.do", eff: "2025-01-01" },
  FBC26: { title: "FortisBC news release, Dec 11, 2025 — electricity rates rise 3.63% on Jan 1, 2026", url: "https://www.fortisbc.com/news-events/media-centre-details/2025/12/11/electricity-rates-will-change-on-january-1--2026--to-help-meet-growing-customer-demand", eff: "2026-01-01" },
  BCH: { title: "Province of BC news release, Mar 17, 2025 — BC Hydro rates +3.75% on Apr 1, 2025 and Apr 1, 2026 (provincial context; not Penticton's rate)", url: "https://news.gov.bc.ca/releases/2025ECS0011-000216", eff: "2025-03-17" },
  BCHPF: { title: "BC Hydro — Power factor and your bill: surcharge when the billing period's power factor is below 90% (same schedule as Penticton's)", url: "https://app.bchydro.com/accounts-billing/rates-energy-use/electricity-rates/power-factor.html", eff: "2026-10-23" },
};
const PE = {
  rates: [
    { from: "2025-01-01", to: "2026-01-01", src: "FC",
      "10": { basic: 21.81, e1: 0.1332, e2: 0.1332, e3: 0.1332, dem: 0, flat: true },
      "20": { basic: 21.81, e1: 0.1405, e2: 0.1107, e3: 0.0776, dem: 11.76 }, "25": { basic: 21.81, e1: 0.1384, e2: 0.1089, e3: 0.0764, dem: 11.56 },
      "30": { basic: 21.81, e1: 0.1405, e2: 0.1107, e3: 0.0776, dem: 10.68 }, "35": { basic: 21.81, e1: 0.1384, e2: 0.1089, e3: 0.0764, dem: 10.53 } },
    { from: "2026-01-01", src: "FC",
      "10": { basic: 24.94, e1: 0.1438, e2: 0.1438, e3: 0.1438, dem: 0, flat: true },
      "20": { basic: 24.94, e1: 0.1476, e2: 0.1163, e3: 0.0815, dem: 13.45 }, "25": { basic: 24.94, e1: 0.1454, e2: 0.1144, e3: 0.0803, dem: 13.22 },
      "30": { basic: 24.94, e1: 0.1476, e2: 0.1163, e3: 0.0815, dem: 12.21 }, "35": { basic: 24.94, e1: 0.1454, e2: 0.1144, e3: 0.0803, dem: 12.04 } },
  ],
};
const PE_RATES = {
  "10": { label: "Rate 10 — Residential (one flat energy price, no demand charge)", unit: "kVA" },
  "20": { label: "Rate 20 — General, secondary metered, City-owned transformer", unit: "kVA" },
  "25": { label: "Rate 25 — General, primary metered, City-owned transformer", unit: "kVA" },
  "30": { label: "Rate 30 — General, secondary metered, customer-owned transformer", unit: "kVA" },
  "35": { label: "Rate 35 — General, primary metered, customer-owned transformer", unit: "kVA" },
};
const PE_B1 = 10000, PE_B2 = 90000; // kWh per billing: first 10,000, next 90,000, then the rest
const PE_PF = [[0.90, 0], [0.88, 2], [0.85, 4], [0.80, 9], [0.75, 16], [0.70, 24], [0.65, 34], [0.60, 44], [0.55, 57], [0.50, 72], [0, 90]];
/** Price of the last kWh of a billing (the block the account ends in): what one kWh less, or one kWh credited, is worth. */
function pentictonMarginal(kwh, rc, day) {
  const v = pick(PE.rates, day), r = v && v[rc]; if (!r || kwh === null || kwh === undefined) return null;
  return kwh > PE_B1 + PE_B2 ? r.e3 : kwh > PE_B1 ? r.e2 : r.e1;
}
function pentictonCalc(p, prm, hist, site) {
  const rc = prm.rate, bill = mkBill(p, rc), days = p.end - p.start, look = prm.rateDate ?? p.start, v = pick(PE.rates, look);
  if (!v || !v[rc]) { bill.lines.push(line({ key: "no_tariff", name: "City of Penticton electric rates (none loaded for this date)", status: U })); return bill; }
  const r = v[rc], src = `PENTICTON_${v.src} Rate ${rc}`;
  if (days < 27 || days > 35) bill.flags.push(`Billing of ${days} days: Penticton's basic charge and kWh blocks are per billing (monthly), so a period this long or short is priced as one billing.`);
  bill.lines.push(line({ key: "pe_basic", name: `Rate ${rc} basic charge`, basis: "per_bill", qty: 1, unit: "billing", days, rate: r.basic, amount: r.basic, src, formula: `$${r.basic} per billing` }));
  const kwh = p.kwh, ok = kwh !== null && kwh !== undefined;
  const q = ok ? [Math.min(kwh, PE_B1), Math.min(Math.max(kwh - PE_B1, 0), PE_B2), Math.max(kwh - PE_B1 - PE_B2, 0)] : [null, null, null];
  if (r.flat) { bill.lines.push(perKwh("pe_e1", `Rate ${rc} energy — all kWh`, "distribution", r.e1, ok ? kwh : null, R, days, src, "", { notes: "Bundled City rate: energy, delivery and transmission in one price; one price for all consumption." })); return bill; }
  [["pe_e1", "first 10,000 kWh", r.e1], ["pe_e2", "next 90,000 kWh", r.e2], ["pe_e3", "over 100,000 kWh", r.e3]].forEach(([key, lab, rate], i) =>
    bill.lines.push(perKwh(key, `Rate ${rc} energy — ${lab} per billing`, "distribution", rate, q[i], R, days, src, "", { notes: "Bundled City rate: energy, delivery and transmission in one price." })));
  if (p.kva === null || p.kva === undefined) bill.lines.push(line({ key: "pe_dem", name: `Rate ${rc} demand charge (kVA above 45 kVA)`, basis: "per_kva_bill", unit: "kVA", days, rate: r.dem, status: U, src, demand: true, notes: "Metered kVA not available." }));
  else {
    let st = demandStatus(p, "kva");
    const lb = lookback(p, hist, "kva", 365, prm); ratchetFlags(bill, lb, 364, "Demand ratchet"); if (!lb.complete) st = E;
    const cur = Math.max(p.kva - 45, 0), rat = 0.75 * Math.max((lb.max ?? 0) - 45, 0), bd = Math.max(cur, rat);
    bill.bd = bd; bill.bdUnit = "kVA"; bill.metered = p.kva; bill.ratchet = rat;
    bill.rsrc = `max(${n2(p.kva)} − 45 kVA, 75% × (${n2(lb.max)} − 45) kVA [highest ${iso(lb.ws)}–${iso(lb.last)}]${lb.note})`;
    bill.lines.push(line({ key: "pe_dem", name: `Rate ${rc} demand charge (kVA above 45 kVA)`, basis: "per_kva_bill", qty: bd, unit: "kVA above 45 (billing demand)", days, rate: r.dem, amount: r.dem * bd,
      status: st, src, demand: true, formula: `$${r.dem}/kVA × ${n2(bd)} kVA (${bill.rsrc})` }));
  }
  if (p.kw === null || p.kw === undefined || !p.kva) bill.flags.push("Power factor not known (needs kW and kVA): the surcharge below 90% PF is not priced.");
  else {
    const pf = p.kw / p.kva, pct = PE_PF.find(([lo]) => pf >= lo)[1];
    if (pct > 0) bill.lines.push(pctOf("pe_pf", `Power factor surcharge (PF ${(pf * 100).toFixed(1)}%)`, "distribution", pct, sumL(bill.lines, () => true), days, src, "", "rates and minimum charges", { status: E, demand: true }));
  }
  return bill;
}
function pentictonElig() {
  const why = { "10": "Residential (Appendix 7 does not say whether an apartment building's common-area account is residential or general).", "20": "Secondary metered from a City-owned transformer.", "25": "Primary metered from a City-owned transformer.", "30": "Secondary metered from a customer-owned transformer.", "35": "Primary metered from a customer-owned transformer." };
  const out = { classes: {}, notes: ["Penticton assigns General Service rate codes by metering voltage and transformer ownership, not by demand. Confirm the code with the City's Electric Utility (250-490-2535)."] };
  out.summary = "Rate code depends on metering voltage and who owns the transformer.";
  for (const k of Object.keys(why)) out.classes[k] = { status: "pending", reasons: [why[k]] };
  return out;
}
C.registerProvider({
  wsp: PENT, short: "Penticton Electric", region: "BC", bundled: true, rateBasis: "physical", rates: PE_RATES, calc: pentictonCalc, eligibility: pentictonElig,
  unit: () => "kVA", pfMatters: () => true, municipal: () => {},
  rateAlias: (code) => { const m = /\b(10|20|25|30|35)\b/.exec(String(code || "")); return m ? m[1] : null; },
  text: { tc: "The City of Penticton sets the rate code from the metering voltage and transformer ownership (Fees and Charges Bylaw 2014-07, Appendix 7).", ratchet: "75% of the highest kVA above 45 kVA in the previous 364 days" },
  extraInputs: [],
  sources: srcList("PENTICTON", PE_SRC),
  tables: { rates: PE.rates },
  rows: () => tableRows(PENT, "PENTICTON", [["Appendix 7", PE.rates, ["10", "20", "25", "30", "35"], (r) => [["Basic charge", r.basic, "$/billing", "basic"], ["Energy, first 10,000 kWh", r.e1, "$/kWh", "e1"],
    ["Energy, next 90,000 kWh", r.e2, "$/kWh", "e2"], ["Energy, over 100,000 kWh", r.e3, "$/kWh", "e3"], ["Demand, kVA above 45 kVA", r.dem, "$/kVA/billing", "dem"]]]], { rates: PE.rates }),
  rules: [["Rates 20/25/30/35", "Basic charge per billing; energy in blocks of the first 10,000 kWh, the next 90,000 kWh and the rest, per billing; demand charge on billing kVA above 45 kVA."],
    ["Billing demand", "Greater of this billing's highest kVA above 45 kVA and 75% of the highest kVA above 45 kVA in the previous 364 days."],
    ["Power factor", "Surcharge on the whole bill when PF is below 90%: 2% (88–89.99%) rising to 90% below 50%."],
    ["Net metering", "Exports credited at the customer's own rate code (Appendix 7, Micro-DR) for systems of 30 kW nameplate or less. Larger systems need the Manager of Energy & Environment's written authorization and a Council-approved power purchase agreement (Bylaws 2026-39 and 2026-40: third reading Sep 29, 2026; adoption on the Oct 20, 2026 agenda). No rule limits production to the customer's annual use; the application form asks for kW AC."],
    ["No retailer", "The City's rate is bundled: there is no separate retail energy, transmission rider or municipal fee line."]],
  gaps: ["The bylaw also lists a 1.5% discount on consumption and demand for Rates 25/30/35 and a 9% demand discount for customer-owned transformers; the consolidated layout is unclear on whether the printed Rate 30/35 demand prices already include it, so no extra discount is applied.",
    "Rates after 2026 are not published; the 2026 column is used for later dates.", "The kWh blocks are per billing; billings are assumed monthly.",
    "Net metering settlement details (carry-forward, any annual payout) are not stated in Appendix 7; surplus kWh are valued at the account's rate code each month."],
  netMetering: { capKwAc: 30, pendingKwAc: 30, nameplate: true, marginal: pentictonMarginal,
    overText: "over 30 kW nameplate: no net metering rate — needs a power purchase agreement approved by Council and the Manager of Energy & Environment's written authorization (Bylaws 2026-39 and 2026-40)",
    rule: "City of Penticton net metering: exports offset imports at the customer's own rate code for systems of 30 kW nameplate capacity or less (Fees and Charges Bylaw 2014-07, Appendix 7, as amended by Bylaw 2026-39; Electric Utility Services Bylaw 2017-44, as amended by Bylaw 2026-40 — third reading Sep 29, 2026, adoption on the Oct 20, 2026 agenda)" },
});

/* ================================================================== City of Red Deer Electric Light & Power (Alberta) */
/* Unbundled Alberta WSP: System Access (transmission) and Distribution Access charges, each a basic ($/day) or
 * demand ($/kVA of billing demand/day) charge plus a variable $/kWh charge; Balancing Pool Allocation and a quarterly
 * Transmission Rider per kWh; Local Access Fee 15% of every SA and DA charge. Billing demand (Rates 64, 78) = the higher of
 * this month's kVA and the highest kVA in the 12 months including this month. Checked Oct 28–29, 2026. */
const RDE = "City of Red Deer Electric Light & Power";
const RD_SRC = {
  A25: { title: "City of Red Deer Electric Utility Bylaw 3273/2000 — Schedule 'A' — Distribution Tariff, effective January 1, 2025 (Bylaw 3273/B-2024)", url: "https://reddeer.ca/media/reddeerca/city-services/electric-light-and-power/Electric-Utility-Bylaw-3273-2000---Schedule-'A'---Distribution-Tariff---Effective-January-1,-2025.pdf", eff: "2025-01-01" },
  A26: { title: "City of Red Deer Electric Utility Bylaw 3273/2000 — Schedule 'A' — Distribution Tariff, effective March 1, 2026 (same SA/DA values as the January 1, 2026 rate table)", url: "https://www.reddeer.ca/media/reddeerca/city-services/electric-light-and-power/Appendix_A.pdf", eff: "2026-03-01" },
  WEB: { title: "City of Red Deer — Delivery Rates and Charges ('Current Delivery Rates — January 1, 2026'; Transmission Rider by quarter, 2025–2026)", url: "https://www.reddeer.ca/city-services/electric-light-and-power/understanding-your-electricity-bill-and-meter/delivery-rates-and-charges/", eff: "2026-01-01" },
};
const RD = {
  rates: [
    { from: "2025-01-01", to: "2026-01-01", src: "A25",
      "61": { saB: 0.6556, saV: 0.0174, daB: 0.4932, daV: 0.0172 }, "63": { saB: 0.9576, saV: 0.0341, daB: 1.5348, daV: 0.0146 },
      "64": { saD: 0.2390, saV: 0.0135, daD: 0.1742, daV: 0.0135 }, "78": { saD: 0.2359, saV: 0.0131, daD: 0.1776, daV: 0.0119 } },
    { from: "2026-01-01", src: "WEB",
      "61": { saB: 0.6949, saV: 0.0184, daB: 0.5228, daV: 0.0182 }, "63": { saB: 1.0151, saV: 0.0361, daB: 1.6269, daV: 0.0155 },
      "64": { saD: 0.2533, saV: 0.0143, daD: 0.1847, daV: 0.0143 }, "78": { saD: 0.2501, saV: 0.0139, daD: 0.1883, daV: 0.0126 } },
  ],
  bpa: [{ from: "2024-03-01", to: "2026-03-01", src: "A25", "*": 0.00135 }, { from: "2026-03-01", src: "A26", "*": 0.00131 }],
  tr: [{ from: "2025-01-01", to: "2025-04-01", src: "WEB", "*": 0.0016 }, { from: "2025-04-01", to: "2025-07-01", src: "WEB", "*": -0.0030 }, { from: "2025-07-01", to: "2025-10-01", src: "WEB", "*": 0.0030 },
    { from: "2025-10-01", to: "2026-01-01", src: "WEB", "*": 0.0030 }, { from: "2026-01-01", src: "WEB", "*": 0.0024 }],
  laf: 15,
};
const RD_RATES = {
  "61": { label: "Rate 61 — Residential", unit: null },
  "63": { label: "Rate 63 — General Service (kVA metered demand under 50 kVA)", unit: null },
  "64": { label: "Rate 64 — General Service (50 kVA or more)", unit: "kVA" },
  "78": { label: "Rate 78 — Large General Service/Industrial (4,160 V+, 1,000 kVA or more)", unit: "kVA" },
};
function redDeerCalc(p, prm, hist, site) {
  const rc = prm.rate, bill = mkBill(p, rc), dem = rc === "64" || rc === "78";
  let bd = null, st = R;
  if (dem) {
    if (p.kva === null || p.kva === undefined) bill.flags.push("Metered kVA not available — Red Deer demand charges cannot be calculated.");
    else {
      st = demandStatus(p, "kva");
      const lb = lookback(p, hist, "kva", 365, prm); ratchetFlags(bill, lb, 365, "12-month kVA ratchet"); if (!lb.complete) st = E;
      bd = Math.max(p.kva, lb.max ?? 0);
      bill.bd = bd; bill.bdUnit = "kVA"; bill.metered = p.kva; bill.ratchet = lb.max;
      bill.rsrc = `max(metered ${n2(p.kva)} kVA, highest ${n2(lb.max)} kVA [${iso(lb.ws)}–${iso(lb.last)}]${lb.note})`;
    }
  }
  const bounds = prm.rateDate !== null && prm.rateDate !== undefined ? [p.start, p.end] : [p.start, ...breaks([RD.rates, RD.bpa, RD.tr], p.start, p.end), p.end];
  if (bounds.length > 2) bill.flags.push("Red Deer rates or riders changed during this period; charges split by days " + (p.daily ? "using daily interval kWh." : "with kWh prorated by days."));
  for (const sg of kwhSegments(p, bounds)) {
    const look = prm.rateDate ?? sg.s, v = pick(RD.rates, look);
    if (!v || !v[rc]) { bill.lines.push(line({ key: "no_tariff", name: `Red Deer Rate ${rc} (no verified rates for this date)`, status: U, seg: sg.seg })); continue; }
    const r = v[rc], src = `REDDEER_${v.src} Rate ${rc}`, base = [];
    const add = (l) => { bill.lines.push(l); base.push(l); };
    if (dem) {
      add(perDem("rd_sa_d", `Rate ${rc} System Access demand`, "transmission", r.saD, bd, "kVA", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }));
      add(perDem("rd_da_d", `Rate ${rc} Distribution Access demand`, "distribution", r.daD, bd, "kVA", "Billing Demand", st, sg.sd, src, sg.seg, { ratcheted: true }));
    } else {
      add(perDay("rd_sa_b", `Rate ${rc} System Access basic charge`, "transmission", r.saB, sg.sd, src, sg.seg));
      add(perDay("rd_da_b", `Rate ${rc} Distribution Access basic charge`, "distribution", r.daB, sg.sd, src, sg.seg));
    }
    add(perKwh("rd_sa_v", `Rate ${rc} System Access variable`, "transmission", r.saV, sg.kwh, sg.kst, sg.sd, src, sg.seg));
    add(perKwh("rd_da_v", `Rate ${rc} Distribution Access variable`, "distribution", r.daV, sg.kwh, sg.kst, sg.sd, src, sg.seg));
    const b = pick(RD.bpa, look), t = pick(RD.tr, look);
    if (b) bill.lines.push(perKwh("rd_bpa", "Balancing Pool Allocation", "rider_other", b["*"], sg.kwh, sg.kst, sg.sd, `REDDEER_${b.src}`, sg.seg));
    if (t) bill.lines.push(perKwh("rd_tr", "Transmission Rider", "rider_transmission", t["*"], sg.kwh, sg.kst, sg.sd, `REDDEER_${t.src}`, sg.seg));
    else bill.lines.push(line({ key: "rd_tr", name: "Transmission Rider", group: "rider_transmission", status: U, seg: sg.seg, notes: `No rider published for ${iso(look)}.`, skipNote: "Transmission Rider not loaded for this date." }));
    const lb2 = sumL(base, () => true);
    bill.lines.push(pctOf("rd_laf", "Local Access Fee — City of Red Deer", "laf", RD.laf, lb2, sg.sd, `REDDEER_${v.src}`, sg.seg, "System Access and Distribution Access charges",
      { status: base.some((l) => l.amount === null) ? U : base.some((l) => l.status === E) ? E : R }));
  }
  if (p.coverage < 0.98) bill.flags.push(`Interval data covers only ${(p.coverage * 100).toFixed(1)}% of this period.`);
  return bill;
}
function redDeerElig(sd) {
  const ps = sd.periods.filter((x) => x.coverage >= 0.9).sort((a, b) => a.start - b.start), last12 = ps.slice(-12);
  const out = { classes: {}, notes: [] }; if (!last12.length) return out;
  const end = last12[last12.length - 1].end - 1, ws = end - 364;
  const kva = ps.filter((x) => x.end > ws && x.kva !== null).map((x) => x.kva), mx = kva.length ? Math.max(...kva) : null;
  out.window = `${iso(ws)} to ${iso(end)}`;
  out.summary = mx === null ? `No kVA demand data in ${out.window}.` : `Highest metered demand ${n2(mx, 1)} kVA in ${out.window}.`;
  out.classes["63"] = { status: mx === null ? "undetermined" : mx < 50 ? "pending" : "does_not_meet", reasons: ["Kilovolt-ampere metered demand below 50 kVA (Schedule A, Rate 63)."] };
  out.classes["64"] = { status: mx === null ? "undetermined" : mx >= 50 ? "pending" : "does_not_meet", reasons: ["50 kVA or more at Rate 63 voltages (Schedule A, Rate 64)."] };
  out.classes["78"] = { status: mx === null ? "undetermined" : mx >= 1000 ? "pending" : "does_not_meet", reasons: ["Service at 4,160 V or higher with 1,000 kVA or more, or billed on Rate 78 before Dec 31, 2000."] };
  out.notes.push("Schedule A: a Rate 63 site that goes over 50 kVA moves to Rate 64 immediately and stays there — a move back to Rate 63 is not described. Confirm with the City's Electric Light & Power department.");
  return out;
}
C.registerProvider({
  wsp: RDE, short: "Red Deer", rates: RD_RATES, calc: redDeerCalc, eligibility: redDeerElig,
  unit: (rc) => RD_RATES[rc] && RD_RATES[rc].unit, pfMatters: (rc) => rc === "64" || rc === "78", municipal: () => {},
  rateAlias: (code) => { const m = /\b(61|63|64|78)\b/.exec(String(code || "")); return m ? m[1] : null; },
  text: { tc: "The City of Red Deer assigns the rate class from metered kVA and service voltage (Distribution Tariff, Schedule 'A'); a Rate 63 site over 50 kVA moves to Rate 64 and stays there.", ratchet: "100% of the highest kVA metered demand in the 12 months including the billing month" },
  extraInputs: [],
  sources: srcList("REDDEER", RD_SRC).map((x) => ({ ...x, retrieved_date: "2026-10-29" })),
  tables: { rates: RD.rates, bpa: RD.bpa, tr: RD.tr },
  rows: () => tableRows(RDE, "REDDEER", [
    ["Schedule A", RD.rates, ["61", "63", "64", "78"], (r) => [["System Access basic", r.saB, "$/day", "saB"], ["System Access demand", r.saD, "$/kVA of billing demand/day", "saD"], ["System Access variable", r.saV, "$/kWh", "saV"],
      ["Distribution Access basic", r.daB, "$/day", "daB"], ["Distribution Access demand", r.daD, "$/kVA of billing demand/day", "daD"], ["Distribution Access variable", r.daV, "$/kWh", "daV"]]],
    ["Balancing Pool Allocation", RD.bpa, ["*"], (r) => [["", r, "$/kWh"]]],
    ["Transmission Rider", RD.tr, ["*"], (r) => [["", r, "$/kWh"]]]], { rates: RD.rates, bpa: RD.bpa, tr: RD.tr }),
  rules: [["Rates 61/63", "System Access and Distribution Access: basic charge per day plus a variable charge per kWh. Minimum charge = the basic charges plus Local Access Fee."],
    ["Rates 64/78", "System Access and Distribution Access: demand charge per kVA of billing demand per day plus a variable charge per kWh."],
    ["Billing demand", "Higher of this month's highest kVA and the highest kVA in the trailing 12 months including this month (no percentage — a 100% ratchet)."],
    ["Riders", "Balancing Pool Allocation per kWh ($0.00135 to Feb 28, 2026; $0.00131 from Mar 1, 2026); Transmission Rider per kWh set quarterly."],
    ["Local Access Fee", "15.00% of each System Access and Distribution Access charge."],
    ["Power factor", "No provision in Schedule A; Rates 64/78 bill demand in kVA, so low power factor raises the demand charge."]],
  gaps: ["2024 and earlier rates are not loaded (bills before Jan 1, 2025 show no tariff).", "Transmission Rider values come from the City's web page, not the bylaw.",
    "Rates 81/82 (lights) and 83 (distributed generation) are in the rate class reference only."],
});

/* ================================================================== BC Hydro (British Columbia, Rate Zone I) */
/* A bundled Crown utility: one bill for energy, delivery and transmission (no retailer, no Wire Service Provider split).
 * General Service rates by annual peak demand; demand billed in kW; Deferral Account Rate Rider as a % of the bill;
 * power-factor surcharge below 90%; self-generation credit (RS 2289) from July 1, 2026. Checked Oct 24, 2026. */
const BCH = "BC Hydro";
const BCH_SRC = {
  GS: { title: "BC Hydro — General service (business) rates: Small, Medium and Large General Service (current rates, page undated; read Oct 24, 2026)", url: "https://app.bchydro.com/accounts-billing/rates-energy-use/electricity-rates/non-residential-rates/general-service-rates.html", eff: "2026-04-01" },
  BR: { title: "BC Hydro — Business rates page (still shows the April 1, 2024 rates; also eligibility, primary-metering and transformer discounts)", url: "https://app.bchydro.com/accounts-billing/rates-energy-use/electricity-rates/business-rates.html", eff: "2024-04-01" },
  WS: { title: "BC Hydro — Optional Residential & Small General Service Rates workshop, Oct 20, 2025 (slide 'General Service Rates', F2026 column)", url: "https://www.bchydro.com/content/dam/BCHydro/customer-portal/documents/corporate/regulatory-planning-documents/regulatory-matters/optional-residential-small-general-service-rates-workshop-presentation-2025-10-20.pdf", eff: "2025-04-01" },
  G76: { title: "BCUC Order G-76-25 (Mar 26, 2025) — general rate increases 3.42% (Apr 1, 2025) and 0.59% (Apr 1, 2026); Deferral Account Rate Rider (4.5)% F2026 and (1.5)% F2027", url: "https://www.bchydro.com/content/dam/BCHydro/customer-portal/documents/corporate/suppliers/transmission-scheduling/bulletins/2025/2025_03_26_BCH_F26_F27_RRA_ORDF_G_76_25.pdf", eff: "2025-04-01" },
  AR: { title: "BC Hydro Electricity Rate Annual Report 17 (Feb 18, 2025) — Deferral Account Rate Rider history: (2.5)% from Apr 1, 2024", url: "https://www.bchydro.com/content/dam/BCHydro/customer-portal/documents/corporate/regulatory-planning-documents/regulatory-filings/reports/2025-02-18-bchydro-electricity-rate-annual-report-17.pdf", eff: "2024-04-01" },
  ER: { title: "energyrates.ca — BC general service rates 'as of April 1, 2024' (third-party; used only to date the business-rates page values)", url: "https://energyrates.ca/british-columbia/explaining-your-british-columbia-electricity-natural-gas-rates/", eff: "2024-04-01" },
  PF: { title: "BC Hydro Electric Tariff, Terms and Conditions s.7.2 (Power Factor) and BC Hydro power-factor page — surcharge table below 90% lagging", url: "https://app.bchydro.com/accounts-billing/rates-energy-use/electricity-rates/power-factor.html", eff: "2026-04-01" },
  SG: { title: "BC Hydro — Self-generation (RS 2289 from July 1, 2026: excess credited at 10¢/kWh, net over the billing cycle, energy charges only; RS 1289 net metering closed; 100 kW AC limit)", url: "https://app.bchydro.com/accounts-billing/electrical-connections/customer-generation/self-generation.html", eff: "2026-07-01" },
  PST: { title: "Province of BC — PST Tax Interpretation Manual, Part 6 s.140.1: electricity exempt from PST for all purchasers from April 1, 2019", url: "https://www2.gov.bc.ca/gov/content/taxes/tim/pst/parts/pt-6", eff: "2019-04-01" },
  MH: { title: "BC Hydro — Track your business consumption (MyHydro: hourly data for Small General Service; down to 5-minute intervals for Medium/Large General Service)", url: "https://www.bchydro.com/powersmart/business/track-business-consumption.html", eff: "2026-10-24" },
  RB: { title: "BC Hydro — Solar and battery rebates (business: $1,000/kW DC solar and $500/kWh battery, each capped at the lesser of 50% of cost or $10,000; pre-approval; HPCN installer from June 1, 2026)", url: "https://app.bchydro.com/accounts-billing/electrical-connections/customer-generation/solar-battery-rebates.html", eff: "2026-10-24" },
};
/* Rates in $ (basic $/day, energy $/kWh, demand $/kW per billing). F2027 values were read from BC Hydro's page and CONFIRMED by
 * recalculating F2026 × 1.0059 (G-76-25); F2026 = F2025 × 1.0342 within rounding (workshop slide); F2025 from the business-rates page. */
const BH = {
  rates: [
    { from: "2024-04-01", to: "2025-04-01", src: "BR", darr: -2.5, darrSrc: "AR",
      "1300": { basic: 0.3931, energy: 0.1352 }, "1500": { basic: 0.2882, energy: 0.1044, dem: 5.83 }, "1600": { basic: 0.2882, energy: 0.0653, dem: 13.30 } },
    { from: "2025-04-01", to: "2026-04-01", src: "WS", darr: -4.5, darrSrc: "G76",
      "1300": { basic: 0.4065, energy: 0.1398 }, "1500": { basic: 0.2981, energy: 0.1080, dem: 6.03 }, "1600": { basic: 0.2981, energy: 0.0675, dem: 13.75 } },
    { from: "2026-04-01", src: "GS", darr: -1.5, darrSrc: "G76",
      "1300": { basic: 0.4089, energy: 0.1406 }, "1500": { basic: 0.2999, energy: 0.1086, dem: 6.07 }, "1600": { basic: 0.2999, energy: 0.0679, dem: 13.83 } },
  ],
};
const BH_RATES = {
  "1300": { label: "RS 1300 — Small General Service (annual peak under 35 kW)", unit: null },
  "1500": { label: "RS 1500 — Medium General Service (35 to 150 kW and under 550,000 kWh/yr)", unit: "kW" },
  "1600": { label: "RS 1600 — Large General Service (150 kW or more, or over 550,000 kWh/yr)", unit: "kW" },
};
const BH_PF = [[0.90, 0], [0.88, 2], [0.85, 4], [0.80, 9], [0.75, 16], [0.70, 24], [0.65, 34], [0.60, 44], [0.55, 57], [0.50, 72], [0, 80]];
const BH_EXPORT = { rate: 0.10, from: "2026-07-01" };
/** What one kWh less (or one kWh credited inside the billing) is worth: the energy charge after the rate rider. */
function bchydroMarginal(kwh, rc, day) {
  const v = pick(BH.rates, day), r = v && v[rc]; if (!r || kwh === null || kwh === undefined) return null;
  return r.energy * (1 + (v.darr || 0) / 100);
}
function bchydroCalc(p, prm, hist, site) {
  const rc = prm.rate, bill = mkBill(p, rc), days = p.end - p.start, look = prm.rateDate ?? p.start, v = pick(BH.rates, look);
  if (!v || !v[rc]) { bill.lines.push(line({ key: "no_tariff", name: "BC Hydro general service rates (none loaded for this date)", status: U })); return bill; }
  const r = v[rc], src = `BCHYDRO_${v.src} RS ${rc}`, monthly = days >= 27 && days <= 35, f = monthly ? 1 : days * 12 / 365;
  if (!monthly) bill.flags.push(`Billing of ${days} days: the demand charge is per billing period, prorated here on a 365-day year (Electric Tariff T&C s.5.2.1).`);
  bill.lines.push(perDay("bh_basic", `RS ${rc} basic charge`, "distribution", r.basic, days, src, "", { notes: "Bundled BC Hydro rate: energy, delivery and transmission in one price." }));
  bill.lines.push(perKwh("bh_energy", `RS ${rc} energy charge`, "distribution", r.energy, p.kwh, R, days, src, "", { notes: "Bundled BC Hydro rate." }));
  if (r.dem !== undefined) {
    if (p.kw === null || p.kw === undefined) bill.lines.push(line({ key: "bh_dem", name: `RS ${rc} demand charge`, basis: "per_kw_bill", unit: "kW", days, rate: r.dem, status: U, src, demand: true, notes: "Metered kW not available." }));
    else {
      const bd = Math.max(1, Math.floor(p.kw)); bill.bd = bd; bill.bdUnit = "kW"; bill.metered = p.kw; bill.ratchet = null;
      bill.rsrc = `${n2(p.kw)} kW highest demand in the billing, rounded down (T&C s.5.4)`;
      bill.lines.push(line({ key: "bh_dem", name: `RS ${rc} demand charge`, basis: "per_kw_bill", qty: bd, unit: "kW (billing demand)", days, rate: r.dem, amount: r.dem * bd * f,
        status: demandStatus(p, "kw"), src, demand: true, formula: `$${r.dem}/kW × ${bd} kW${monthly ? "" : ` × ${f.toFixed(3)} (prorated)`}` }));
      // Minimum charge: 50% of the highest demand charge in the previous November 1 – March 31.
      const y = new Date(p.start * 86400000).getUTCFullYear(), m = new Date(p.start * 86400000).getUTCMonth();
      const winEnd = D(`${m >= 3 ? y : y - 1}-04-01`), winStart = D(`${m >= 3 ? y - 1 : y - 2}-11-01`);
      const w = hist.filter((h) => h.kw !== null && h.kw !== undefined && h.start >= winStart && h.end <= winEnd).map((h) => h.kw);
      if (w.length) {
        const min = 0.5 * r.dem * Math.floor(Math.max(...w)) * f, sub = sumL(bill.lines, () => true);
        if (min > sub) bill.lines.push(line({ key: "bh_min", name: `RS ${rc} minimum charge top-up`, basis: "minimum", qty: 1, unit: "billing", days, rate: min - sub, amount: min - sub, status: E, src, demand: true,
          formula: `50% × $${r.dem}/kW × ${n2(Math.max(...w))} kW (highest ${iso(winStart)}–${iso(winEnd - 1)}) = $${min.toFixed(2)} > $${sub.toFixed(2)}` }));
      } else bill.flags.push("Minimum charge not checked: no demand data for the previous November–March.");
    }
  }
  if (p.kw === null || p.kw === undefined || !p.kva) bill.flags.push("Power factor not known (needs kW and kVA): the surcharge below 90% PF is not priced.");
  else {
    // BC Hydro bills on the period's average PF. Interval data gives it (p.epf); otherwise the peak kW/kVA ratio stands in. Using the
    // peak ratio with interval data made a battery look like it raised the surcharge (it lowers peak kW, not the kVARh).
    const avg = p.epf !== null && p.epf !== undefined, pf = avg ? p.epf : p.kw / p.kva, pct = BH_PF.find(([lo]) => pf >= lo)[1];
    if (pct > 0) bill.lines.push(pctOf("bh_pf", `Power factor surcharge (PF ${(pf * 100).toFixed(1)}% ${avg ? "billing average" : "at peak"})`, "distribution", pct, sumL(bill.lines, () => true), days, `BCHYDRO_PF`, "", "all rate charges",
      { status: E, demand: true, notes: avg ? "BC Hydro uses the billing period's average PF; here it is kWh ÷ √(kWh² + kVARh²) from the interval data (lagging kVARh, derived from kVA where the file has no kVARh), so ESTIMATED until checked on a bill."
        : "BC Hydro uses the billing period's average PF (kWh and kVARh); the file has no interval kVARh, so the peak kW/kVA ratio is used here and this is ESTIMATED." }));
  }
  // Discounts (business-rates page; amounts as printed there with the April 2024 rates, not re-confirmed for April 2026): 1.5% of the bill
  // when metered at primary voltage, then $0.25/kW of billing demand when the customer supplies the primary-to-secondary transformation.
  if (site && site.voltage === "primary") bill.lines.push(pctOf("bh_prim", "Primary metering discount (1.5%)", "distribution", -1.5, sumL(bill.lines, () => true), days, "BCHYDRO_BR", "", "rate charges",
    { status: E, notes: "Applies when BC Hydro meters at primary voltage. 1.5% is from BC Hydro's business-rates page (shown with the April 2024 rates); confirm on the bill." }));
  if (site && site.custXfmr && r.dem !== undefined && bill.bd) bill.lines.push(line({ key: "bh_xfmr", name: "Customer-supplied transformation discount", basis: "per_kw_bill", qty: bill.bd, unit: "kW (billing demand)", days, rate: -0.25,
    amount: -0.25 * bill.bd * f, status: E, src: "BCHYDRO_BR", demand: true, formula: `−$0.25/kW × ${bill.bd} kW`, notes: "Customer owns the primary-to-secondary transformer. $0.25/kW is from BC Hydro's business-rates page (April 2024 table); confirm on the bill." }));
  if (v.darr) bill.lines.push(pctOf("bh_darr", `Deferral Account Rate Rider (RS 1901) ${v.darr}%`, "rider_other", v.darr, sumL(bill.lines, () => true), days, `BCHYDRO_${v.darrSrc}`, "", "all charges before taxes",
    { status: E, notes: "Applied to the whole bill before taxes (ASSUMED base; the RS 1901 page was not read)." }));
  return bill;
}
function bchydroElig(sd) {
  const ps = sd.periods.filter((x) => x.coverage >= 0.9).sort((a, b) => a.start - b.start), last12 = ps.slice(-12);
  const out = { classes: {}, notes: [] }; if (!last12.length) return out;
  const end = last12[last12.length - 1].end - 1, ws = end - 364, inW = ps.filter((x) => x.end > ws);
  const kw = inW.filter((x) => x.kw !== null).map((x) => x.kw), mx = kw.length ? Math.max(...kw) : null, kwh = inW.reduce((a, x) => a + (x.kwh || 0), 0);
  out.window = `${iso(ws)} to ${iso(end)}`;
  out.summary = mx === null ? `No kW demand data in ${out.window}; ${n2(kwh, 0)} kWh.` : `Highest demand ${n2(mx, 1)} kW and ${n2(kwh, 0)} kWh in ${out.window}. BC Hydro assigns the class from the annual peak and yearly use; it is not a customer choice.`;
  const s = (ok, reasons) => ({ status: mx === null ? "undetermined" : ok ? "pending" : "does_not_meet", reasons });
  out.classes["1300"] = s(mx !== null && mx < 35, ["Annual peak demand under 35 kW."]);
  out.classes["1500"] = s(mx !== null && mx >= 35 && mx < 150 && kwh < 550000, ["Annual peak 35 to 150 kW and under 550,000 kWh a year."]);
  out.classes["1600"] = s(mx !== null && (mx >= 150 || kwh > 550000), ["Annual peak of 150 kW or more, or over 550,000 kWh a year."]);
  out.notes.push("BC Hydro moves an account between Small, Medium and Large General Service from its own annual peak and consumption, so a class change is not an administrative saving the customer can elect. Keeping the peak under 35 kW or 150 kW is what changes the class.");
  return out;
}
C.registerProvider({
  wsp: BCH, short: "BC Hydro", region: "BC", bundled: true, rates: BH_RATES, calc: bchydroCalc, eligibility: bchydroElig,
  unit: (rc) => rc === "1300" ? null : "kW", pfMatters: () => true, municipal: () => {},
  rateAlias: (code) => { const m = /\b1([356])[01][01]\b/.exec(String(code || "")); return m ? `1${m[1]}00` : null; },
  text: { tc: "BC Hydro assigns Small, Medium or Large General Service from the account's annual peak demand and yearly kWh (business-rates page).", ratchet: "no demand ratchet; a minimum charge of 50% of the highest demand charge in the previous November–March" },
  extraInputs: [],
  sources: srcList("BCHYDRO", BCH_SRC).map((x) => ({ ...x, retrieved_date: "2026-10-24" })),
  tables: { rates: BH.rates },
  rows: () => tableRows(BCH, "BCHYDRO", [["General Service", BH.rates, ["1300", "1500", "1600"], (r) => [["Basic charge", r.basic, "$/day", "basic"], ["Energy charge", r.energy, "$/kWh", "energy"],
    ["Demand charge", r.dem, "$/kW/billing", "dem"]]]], { rates: BH.rates }),
  rules: [["RS 1300 / 1500 / 1600", "Basic charge per day; one energy price per kWh; Medium and Large add a demand charge per kW of the billing's highest demand. Codes 1301/1310/1311 (and the 1500/1600 equivalents) are read as the same class; their differences are not loaded."],
    ["Minimum charge", "Medium and Large: 50% of the highest demand charge in the previous November 1 to March 31."],
    ["Deferral Account Rate Rider (RS 1901)", "(2.5)% from Apr 1, 2024, (4.5)% from Apr 1, 2025, (1.5)% from Apr 1, 2026 (G-76-25), applied to the bill before taxes."],
    ["Power factor", "Surcharge on all rate charges when the average PF is below 90%: 2% (88–89.99%) rising to 80% below 50% (Electric Tariff s.7.2.2). No credit for leading PF."],
    ["Discounts", "1.5% off the bill when metered at primary voltage (site's service voltage = primary); $0.25/kW of billing demand when the customer supplies the transformation (site checkbox). If both apply the 1.5% is taken first. Amounts from the business-rates page, which still shows the April 2024 rates: ESTIMATED until seen on a 2026 bill."],
    ["Taxes", "GST 5% applies (site checkbox). No PST: electricity has been exempt from BC PST for all purchasers since April 1, 2019 (PST Act s.140.1). BC's consumer carbon tax ended April 1, 2025 and never applied to electricity."],
    ["Self-generation (RS 2289)", "From July 1, 2026: up to 100 kW AC; generation offsets the billing's consumption and any excess earns a 10¢/kWh bill credit against energy charges. RS 1289 (net metering) is closed; existing customers stay up to 10 years."],
    ["No retailer", "BC Hydro's rate is bundled: there is no separate retailer, Wire Service Provider, rider set or municipal fee line as in Alberta."]],
  gaps: ["The individual rate schedule pages (RS 1300/1500/1600, RS 1901, RS 2289) could not be read from the Electric Tariff PDF; values come from BC Hydro's rate pages and are cross-checked against BCUC Order G-76-25 percentages.",
    "Rate Zone II (non-integrated areas) and Rate Zone IB (Bella Bella, RS 1200-series) are not loaded.", "Rates after March 31, 2027 are not published; the April 2026 rates are used for later dates.",
    "Power factor surcharge uses the billing-period average PF from interval kWh and kVARh; on billing-only data the peak kW/kVA ratio stands in (ESTIMATED).", "Excess generation is valued at the energy charge; the 10¢/kWh credit applies only to a billing's net surplus (see the solar notes)."],
  netMetering: { capKwAc: 100, pendingKwAc: 100, marginal: bchydroMarginal, surplusRate: BH_EXPORT.rate, surplusFrom: BH_EXPORT.from,
    rule: "BC Hydro self-generation (RS 2289, from July 1, 2026): generation offsets the billing's consumption at the energy charge; a billing's net surplus earns 10¢/kWh",
    rebate: "BC Hydro business solar rebate: $1,000/kW DC (max the lesser of 50% of cost or $10,000) and $500/kWh battery with solar (same cap); pre-approval before buying, HPCN installer from June 1, 2026. Not counted in the cash flow." },
});

/* ================================================================== FortisBC Inc. (electric, Southern Interior BC) */
/* A bundled BCUC-regulated utility (no retailer). Commercial rate schedules: RS 20 Small Commercial, RS 21 Commercial,
 * RS 22A/23A time-of-use, RS 30/31 Large Commercial (primary/transmission). Prices are transcribed from the FortisBC Electric
 * Tariff (B.C.U.C. No. 2), the consolidated PDF dated Mar 17, 2026 that Felix saved to the project Drive folder on Oct 27, 2026
 * (119 pages; each value carries its tariff sheet, PDF page and BCUC order). Billings before Jan 1, 2026 fall back to prices
 * entered from a FortisBC bill (site.fbcBill, labelled FROM BILL). Nothing is filled from news articles or third-party sites. */
const FBC = "FortisBC (electric)";
const FBC_SRC = {
  TAR: { title: "FortisBC Inc. Electric Tariff B.C.U.C. No. 2, consolidated PDF (Word export Mar 17, 2026; 119 pages). Rate sheets R-20.1 to R-31.1 are the Tenth Revision, Orders G-265-25/G-293-25, effective Jan 1, 2026, accepted for filing Dec 22, 2025. General Terms s.9.4 (sheet TC-28): keep PF of at least 90% lagging, no credit for leading PF", url: "https://www.cdn.fortisbc.com/libraries/docs/default-source/about-us-documents/regulatory-affairs-documents/electric-utility/fortisbcelectrictariff.pdf", eff: "2026-01-01" },
  NR26: { title: "FortisBC news release, Dec 11, 2025 — electricity rates rise 3.63% on Jan 1, 2026", url: "https://www.fortisbc.com/news-events/media-centre-details/2025/12/11/electricity-rates-will-change-on-january-1--2026--to-help-meet-growing-customer-demand", eff: "2026-01-01" },
  COSA: { title: "BCUC Order G-265-25 (Nov 13, 2025), FBC 2025 Cost of Service Allocation and Revenue Rebalancing, effective Jan 1, 2026: RS 20/22 revenue −2.4%; RS 31/33 −0.3%; RS 40/42 +1.1%; RS 60/61 +3.7%/yr for 4 years; RS 21 and RS 30 not rebalanced; transformation discounts before the 2026 general increase RS 21 $0.4841/kW ($0.4357/kVA), RS 30 $5.980/kVA", url: "https://www.cdn.fortisbc.com/libraries/docs/default-source/about-us-documents/regulatory-affairs-documents/electric-utility/g-265-25-fbc-2025-cosa-rev-rebal-decision-and-final-order.pdf", eff: "2026-01-01" },
  AR: { title: "FortisBC Annual Review for 2025 and 2026 Rates (Jul 31, 2025): 2026 permanent increase proposed 3.45% (about 3.64% with the 2025 COSA)", url: "https://www.cdn.fortisbc.com/libraries/docs/default-source/about-us-documents/regulatory-affairs-documents/electric-utility/250731-fbc-ar-2025-26-rates-application-ff-1069046455.pdf", eff: "2026-01-01" },
  HOL: { title: "Government of B.C., Employment Standards — Statutory holidays in B.C.: New Year's Day, Family Day, Good Friday, Victoria Day, Canada Day, B.C. Day, Labour Day, National Day for Truth and Reconciliation, Thanksgiving Day, Remembrance Day, Christmas Day (Easter Monday and Boxing Day are not statutory holidays in B.C.). The FortisBC tariff defines a Business Day as a day other than a Saturday, Sunday or statutory holiday in the Province of British Columbia (General Terms and Conditions s.1 Definitions, sheet TC-1)", url: "https://www2.gov.bc.ca/gov/content/employment-business/employment-standards-advice/employment-standards/statutory-holidays", eff: "2023-09-30" },
  NM: { title: "FortisBC Electric Tariff Rate Schedule 95 — Net Metering, sheets R-95.1 to R-95.4 (PDF pp. 98–101), Order G-63-18, effective Jul 18, 2019: systems of 50 kW or less for RS 1, 2A, 20, 21, 22, 22A, 23A, 60, 61; net excess generation is held in a kWh bank (TOU: separate On-Peak and Off-Peak banks); a balance left at the first reading after March 31 is bought at BC Hydro's RS 3808 Tranche 1 energy rate", url: "https://www.cdn.fortisbc.com/libraries/docs/default-source/about-us-documents/regulatory-affairs-documents/electric-utility/fortisbcelectrictariff.pdf", eff: "2019-07-18" },
};
/* Prices per rate schedule from the tariff sheets. page = tariff sheet, pdf = page of the consolidated PDF, order = BCUC order on the sheet.
 * basic $/month; e1 $/kWh (flat: no energy blocks on any commercial sheet); dem $/unit/month on billing demand above thr;
 * contractPct / ratchetPct = billing-demand floors (share of Contract Demand / of the highest demand in the previous 11 months);
 * kva = the RS 21 prices that apply when FortisBC measures demand in kVA (R-21.2); psc = RS 31 power supply charge on the month's peak kVA;
 * tou = seasons [{ months, on $/kWh, off $/kWh, win: [[from h, to h)…], days: "monfri" | "monsat" }]. */
const FB_ORD = "G-265-25/G-293-25";
const FB = {
  rates: [{ from: "2026-01-01", src: "TAR",
    "20": { page: "R-20.1", pdf: 58, order: FB_ORD, basic: 29.755, basicNote: "$59.51 per two-month period, prorated monthly (sheet note)", e1: 0.12934, blk1: null, e2: null, dem: null },
    "21": { page: "R-21.1, R-21.2", pdf: "59–60", order: FB_ORD, basic: 71.57, e1: 0.09147, blk1: null, e2: null, dem: 15.06, thr: 40, unit: "kW", kva: { dem: 13.53, thr: 45 }, contractPct: 0.25, ratchetPct: 0.75 },
    "22A": { page: "R-22A.1", pdf: 61, order: FB_ORD, basic: 21.32, dem: null,
      tou: [{ label: "Summer (Jul–Aug)", months: [7, 8], on: 0.19559, off: 0.06339, win: [[9, 11], [15, 23]], days: "monfri" },
            { label: "All other months", months: [1, 2, 3, 4, 5, 6, 9, 10, 11, 12], on: 0.19559, off: 0.06339, win: [[8, 13], [17, 22]], days: "monfri" }] },
    "23A": { page: "R-23A.1", pdf: 62, order: "G-293-25", basic: 49.21, dem: null,
      tou: [{ label: "Winter (Nov–Feb)", months: [11, 12, 1, 2], on: 0.28943, off: 0.07249, win: [[7, 12], [16, 22]], days: "bizday" },
            { label: "Summer (Jul–Aug)", months: [7, 8], on: 0.27850, off: 0.06019, win: [[10, 21]], days: "bizday" },
            { label: "Shoulder (Mar–Jun, Sep–Oct)", months: [3, 4, 5, 6, 9, 10], on: 0.07971, off: 0.05006, win: [[6, 22]], days: "monsat" }] },
    "30": { page: "R-30.1, R-30.2", pdf: "63–64", order: FB_ORD, basic: 1252.43, e1: 0.07384, blk1: null, e2: null, dem: 12.18, thr: 0, unit: "kVA", contractPct: 0.25, ratchetPct: 0.75 },
    "31": { page: "R-31.1", pdf: 65, order: FB_ORD, basic: 4077.97, e1: 0.06851, blk1: null, e2: null, dem: 6.29, thr: 0, unit: "kVA", contractPct: 0.80, ratchetPct: 0.80, psc: 4.39 } }],
  // Customer-owned transformation, per unit of billing demand. The tariff values equal the G-265-25 amounts × 1.0363 (the 2026 general increase), rounded.
  xfmr: [{ from: "2026-01-01", src: "TAR", "21": { amt: 0.502, unit: "kW", kvaAmt: 0.452, pg: "R-21.2" }, "30": { amt: 6.197, unit: "kVA", pg: "R-30.2" } }],
  // Metering-voltage discount: 1.5% "applied to the above rate" when metered at a higher voltage than the schedule's standard.
  meterDisc: { pct: 1.5, "20": "primary", "21": "primary", "30": "transmission" },
};
for (const v of FB.rates) for (const k of Object.keys(v)) if (v[k] && v[k].page) v[k].pg = `${v[k].page} (PDF p. ${v[k].pdf})`; // page shown in the Tariff database
const FB_RATES = {
  "20": { label: "RS 20 — Small Commercial Service", unit: null },
  "21": { label: "RS 21 — Commercial Service", unit: "kW" },
  "22A": { label: "RS 22A — Commercial Service, Secondary, Time of Use", unit: null },
  "23A": { label: "RS 23A — Commercial Service, Primary, Time of Use", unit: null },
  "30": { label: "RS 30 — Large Commercial Service, Primary", unit: "kVA" },
  "31": { label: "RS 31 — Large Commercial Service, Transmission", unit: "kVA" },
};
const fbRef = (r) => `FortisBC Electric Tariff ${r.page} (PDF p. ${r.pdf}), Order ${r.order}`;
/** Prices for a billing: the tariff table first; else the site's bill-entered prices; else null. */
function fbcPrices(site, rc, day) {
  const v = pick(FB.rates, day); if (v && v[rc]) return { r: v[rc], src: `FORTISBC_TAR ${v[rc].page}`, from: "tariff", status: R };
  const b = site && site.fbcBill; if (b && (b.e1 !== null && b.e1 !== undefined)) return { r: b, src: `FROM BILL (${b.billDate || "date not entered"})`, from: "bill", status: E };
  return null;
}
/** B.C. statutory holidays (Employment Standards; FBC_SRC.HOL) for year y → Map(day → name). The tariff's Business Day excludes
 *  "a statutory holiday", so the holiday's own date is used; when it falls on a weekend that day is Off-Peak anyway. */
const BC_HOL = new Map();
function bcHolidays(y) {
  if (BC_HOL.has(y)) return BC_HOL.get(y);
  const D = (m, d) => Math.floor(Date.UTC(y, m, d) / 86400000);
  const out = new Map([[D(0, 1), "New Year's Day"], [C.easter(y) - 2, "Good Friday"], [C.victoria(y), "Victoria Day"], [D(6, 1), "Canada Day"],
    [C.nthWeekday(y, 7, 0, 1), "B.C. Day"], [C.nthWeekday(y, 8, 0, 1), "Labour Day"], [C.nthWeekday(y, 9, 0, 2), "Thanksgiving Day"],
    [D(10, 11), "Remembrance Day"], [D(11, 25), "Christmas Day"]]);
  if (y >= 2013) out.set(C.nthWeekday(y, 1, 0, y >= 2019 ? 3 : 2), "Family Day"); // third Monday in February since 2019 (second, 2013–2018)
  if (y >= 2023) out.set(D(8, 30), "National Day for Truth and Reconciliation"); // statutory in B.C. from 2023
  BC_HOL.set(y, out); return out;
}
C.bcHolidays = bcHolidays;
/** Is local hour h of day d On-Peak for a time-of-use schedule? → { s: season, on, hol }. "bizday" seasons (RS 23A winter and
 *  summer) exclude B.C. statutory holidays as the sheet says; "monfri" (RS 22A) and "monsat" (RS 23A shoulder) name days only. */
function fbTou(tou, d, h) {
  const m = +iso(d).slice(5, 7), wd = (new Date(d * 86400000).getUTCDay() + 6) % 7, s = tou.find((x) => x.months.includes(m));
  const hol = s.days === "bizday" && wd < 5 ? bcHolidays(+iso(d).slice(0, 4)).get(d) || null : null;
  const dayOk = s.days === "monsat" ? wd < 6 : wd < 5 && !hol;
  return { s, on: dayOk && s.win.some(([a, b]) => h >= a && h < b), hol };
}
/** On/Off-Peak kWh and cost by season from the period's hourly kWh, scaled to the period's kWh. null without hourly data. */
function fbTouSplit(p, tou) {
  if (!p.daily || !p.daily.size || p.kwh === null || p.kwh === undefined) return null;
  const by = new Map(), hols = new Map(); let tot = 0;
  for (const [d, v] of p.daily) { if (d < p.start || d >= p.end) continue; if (!v.h) return null;
    for (let h = 0; h < 24; h++) { const e = v.h[h]; if (!e) continue; const t = fbTou(tou, d, h), k = t.s.label;
      if (t.hol) hols.set(d, t.hol);
      if (!by.has(k)) by.set(k, { s: t.s, on: 0, off: 0 }); by.get(k)[t.on ? "on" : "off"] += e; tot += e; } }
  if (!(tot > 0)) return null;
  const f = p.kwh / tot; for (const x of by.values()) { x.on *= f; x.off *= f; }
  const out = [...by.values()]; out.holidays = [...hols].map(([d, n]) => `${n} (${iso(d)})`);
  return out;
}
function fortisbcMarginal(kwh, rc, day, site) {
  if (!FB_NM_RS.has(rc)) return null;
  const P = fbcPrices(site, rc, day); if (!P || kwh === null || kwh === undefined) return null;
  const r = P.r; if (r.tou) return null;
  return r.blk1 && kwh > r.blk1 && r.e2 !== null && r.e2 !== undefined ? r.e2 : r.e1;
}
const FB_NM_RS = new Set(["20", "21", "22A", "23A"]);
function fortisbcCalc(p, prm, hist, site) {
  const rc = prm.rate, bill = mkBill(p, rc), days = p.end - p.start, look = prm.rateDate ?? p.start, P = fbcPrices(site, rc, look);
  if (!P) {
    bill.lines.push(line({ key: "no_tariff", name: `FortisBC RS ${rc} prices not loaded for this date`, status: U, notes: "The analyzer holds the FortisBC tariff from Jan 1, 2026. For earlier billings enter the prices from a FortisBC bill (site editor, 'FortisBC prices from a bill')." }));
    bill.flags.push("FortisBC prices before Jan 1, 2026 are not in the analyzer: enter them from a FortisBC bill of that time to price this billing."); return bill;
  }
  const r = P.r, f = days * 12 / 365, tar = P.from === "tariff", ref = tar ? fbRef(r) : P.src;
  const kvaRs21 = tar && rc === "21" && site && site.fbcKva;
  const unit = kvaRs21 ? "kVA" : r.unit || FB_RATES[rc]?.unit || "kW";
  if (!tar) bill.flags.push(`Priced from FortisBC bill values entered for this site (${r.billDate || "bill date not entered"}): ESTIMATED until checked against the FortisBC tariff page for RS ${rc}.`);
  if (r.basic !== null && r.basic !== undefined) bill.lines.push(line({ key: "fb_basic", name: `RS ${rc} customer charge`, basis: "per_month", qty: f, unit: "months", days, rate: r.basic, amount: r.basic * f,
    status: P.status, src: P.src, formula: `$${r.basic}/month × ${f.toFixed(3)} months (${days} days)`, notes: `${r.basicNote ? r.basicNote + ". " : ""}Bundled FortisBC rate: energy, delivery and transmission in one price. ${tar ? ref : ""}`.trim() }));
  const kwh = p.kwh, ok = kwh !== null && kwh !== undefined;
  if (r.tou) {
    const sp = fbTouSplit(p, r.tou);
    if (!sp) {
      bill.lines.push(line({ key: "fb_tou", name: `RS ${rc} energy (On-Peak / Off-Peak)`, basis: "per_kwh", unit: "kWh", days, status: U, src: P.src, notes: "Time-of-use energy needs hourly or shorter interval data; this billing has none." }));
      bill.flags.push(`RS ${rc} is time-of-use: On-Peak and Off-Peak kWh need interval data, so the energy charge is not priced for this billing.`);
    } else {
      const DAYS = { monsat: "Monday to Saturday", bizday: "business days (B.C. statutory holidays are Off-Peak)", monfri: "Monday to Friday" };
      for (const x of sp) for (const k of ["on", "off"]) bill.lines.push(perKwh(`fb_${k}`, `RS ${rc} energy — ${x.s.label}, ${k === "on" ? "On-Peak" : "Off-Peak"}`, "distribution", x.s[k], x[k], P.status, days, P.src, "",
        { notes: `${k === "on" ? `On-Peak ${x.s.win.map(([a, b]) => `${a}:00–${b}:00`).join(" and ")}, ${DAYS[x.s.days] || x.s.days}` : "All other hours"}. ${ref}.` }));
      if (sp.holidays.length) bill.flags.push(`RS ${rc}: ${sp.holidays.join(", ")} counted as Off-Peak all day (B.C. statutory holiday; tariff Business Day definition, sheet TC-1).`);
    }
  } else if (r.blk1 && r.e2 !== null && r.e2 !== undefined) {
    const b1 = r.blk1 * f;
    bill.lines.push(perKwh("fb_e1", `RS ${rc} energy — first ${n2(r.blk1, 0)} kWh/month`, "distribution", r.e1, ok ? Math.min(kwh, b1) : null, P.status, days, P.src, ""));
    bill.lines.push(perKwh("fb_e2", `RS ${rc} energy — over ${n2(r.blk1, 0)} kWh/month`, "distribution", r.e2, ok ? Math.max(kwh - b1, 0) : null, P.status, days, P.src, ""));
  } else bill.lines.push(perKwh("fb_e1", `RS ${rc} energy charge`, "distribution", r.e1, kwh, P.status, days, P.src, "", tar ? { notes: `All kWh, one price. ${ref}.` } : {}));
  let bd = null;
  if (r.dem !== null && r.dem !== undefined) {
    const fld = unit === "kVA" ? "kva" : "kw", m = p[fld], dem = kvaRs21 ? r.kva.dem : r.dem, thr = kvaRs21 ? r.kva.thr : +r.thr || 0;
    if (m === null || m === undefined) bill.lines.push(line({ key: "fb_dem", name: `RS ${rc} demand charge`, basis: "per_kw_bill", unit, days, rate: dem, status: U, src: P.src, demand: true, notes: `Metered ${unit} not available.` }));
    else {
      let st = P.status === R ? demandStatus(p, fld) : E, why = `${n2(m)} ${unit} highest demand in the billing`;
      bd = m;
      if (tar && r.ratchetPct) {
        const lb = lookback(p, hist, fld, days + 334, prm), rt = lb.max === null ? 0 : r.ratchetPct * lb.max; ratchetFlags(bill, lb, days + 334, "Billing-demand"); if (!lb.complete) st = E;
        const ct = prm.contract ? r.contractPct * prm.contract : 0; bill.ratchet = rt;
        if (rt > bd) { bd = rt; why = `${Math.round(r.ratchetPct * 100)}% of ${n2(lb.max)} ${unit}, the highest in the previous 11 months${lb.note}`; }
        if (ct > bd) { bd = ct; why = `${Math.round(r.contractPct * 100)}% of the ${n2(prm.contract)} ${unit} Contract Demand`; }
      }
      const q = Math.max(bd - thr, 0); bill.bd = bd; bill.bdUnit = unit; bill.metered = m;
      bill.rsrc = `Billing demand ${n2(bd)} ${unit} (${why})${thr ? `; first ${thr} ${unit} not charged` : ""}`;
      bill.lines.push(line({ key: "fb_dem", name: `RS ${rc} ${rc === "31" ? "wires charge" : "demand charge"}${thr ? ` (${unit} above ${thr})` : ""}`, basis: "per_kw_bill", qty: q, unit: `${unit} (billing demand)`, days, rate: dem, amount: dem * q * f,
        status: st, src: P.src, demand: true, ratcheted: !!(tar && r.ratchetPct), formula: `$${dem}/${unit} × ${n2(q)} ${unit} × ${f.toFixed(3)} months`,
        notes: tar ? `Billing demand = greatest of ${Math.round(r.contractPct * 100)}% of Contract Demand, this month's maximum ${unit}, and ${Math.round(r.ratchetPct * 100)}% of the maximum in the previous 11 months. ${ref}.`
          : "Billing demand taken as this billing's metered peak (bill-entered prices: no ratchet)." }));
      if (tar && r.psc) bill.lines.push(line({ key: "fb_psc", name: `RS ${rc} power supply charge (this month's peak kVA)`, basis: "per_kw_bill", qty: m, unit: "kVA (metered)", days, rate: r.psc, amount: r.psc * m * f,
        status: demandStatus(p, fld), src: P.src, demand: true, formula: `$${r.psc}/kVA × ${n2(m)} kVA × ${f.toFixed(3)} months`, notes: `Charged on the maximum kVA in the current billing month (no ratchet). ${ref}.` }));
    }
  }
  if (tar && FB.meterDisc[rc] && site && (site.voltage === FB.meterDisc[rc] || (FB.meterDisc[rc] === "primary" && site.voltage === "transmission"))) {
    const base = sumL(bill.lines, (l) => /^fb_(basic|e1|e2|on|off|dem|psc)$/.test(l.key));
    bill.lines.push(pctOf("fb_meter", `RS ${rc} metering-voltage discount (metered at ${FB.meterDisc[rc]} voltage)`, "distribution", -FB.meterDisc.pct, base, days, P.src, "", "rate charges",
      { status: E, notes: `"A discount of 1.5% will be applied to the above rate" (${r.page}). Applied here to every rate charge including the customer charge: confirm on a FortisBC bill.` }));
  }
  const x = tar ? pick(FB.xfmr, look) : null, xr = x && x[rc];
  if (site && site.custXfmr && xr && bd !== null) { const amt = kvaRs21 ? xr.kvaAmt : xr.amt, u = kvaRs21 ? "kVA" : xr.unit;
    bill.lines.push(line({ key: "fb_xfmr", name: `RS ${rc} transformation discount (customer-owned transformer)`, basis: "per_kw_bill", qty: bd, unit: `${u} (billing demand)`, days, rate: -amt,
      amount: -amt * bd * f, status: R, src: P.src, demand: true, formula: `−$${amt}/${u} × ${n2(bd)} ${u} × ${f.toFixed(3)} months`, notes: `Per ${u} of Billing Demand, applied after the metering-voltage discount (${xr.pg}).` })); }
  if (p.kw === null || p.kw === undefined || !p.kva) { if (unit) bill.flags.push("Power factor not known (needs kW and kVA)."); }
  else if (p.kw / p.kva < 0.9) {
    const pf = (p.kw / p.kva * 100).toFixed(1);
    if (unit === "kVA") bill.flags.push(`Power factor ${pf}% at peak, below the 90% lagging FortisBC requires (General Terms s.9.4). RS ${rc} bills demand in kVA, so the low PF is already in the demand charge above.`);
    else if (tar && rc === "21") { const extra = (Math.max(p.kva - r.kva.thr, 0) * r.kva.dem - Math.max(p.kw - r.thr, 0) * r.dem) * f;
      bill.flags.push(`Power factor ${pf}% at peak, below the 90% lagging FortisBC requires (General Terms s.9.4: the bill "may be increased by an adjustment for low Power Factor", amount not stated). FortisBC may also measure RS 21 demand in kVA (R-21.2); on this billing that would ${extra > 0 ? `add about $${extra.toFixed(2)}` : "not add to the demand charge"}. Not priced.`); }
    else bill.flags.push(`Power factor ${pf}% at peak is below the 90% lagging FortisBC requires (General Terms s.9.4); the tariff does not state the adjustment amount. Not priced.`);
  }
  return bill;
}
function fortisbcElig(sd) {
  const ps = (sd && sd.periods || []).filter((x) => x.coverage >= 0.9).sort((a, b) => a.start - b.start), last12 = ps.slice(-12);
  const out = { classes: {}, notes: ["FortisBC places the account on a rate schedule; RS 22A/23A are customer-elected time-of-use options (FortisBC must accept the load factor, minimum 12 months, and the customer may stay 36 months)."] };
  if (!last12.length) { out.summary = "No usage periods: availability not checked."; for (const k of Object.keys(FB_RATES)) out.classes[k] = { status: "undetermined", reasons: ["No usage data."] }; return out; }
  const end = last12[last12.length - 1].end - 1, ws = end - 364, inW = ps.filter((x) => x.end > ws);
  const kw = inW.filter((x) => x.kw !== null && x.kw !== undefined).map((x) => x.kw), kva = inW.filter((x) => x.kva !== null && x.kva !== undefined).map((x) => x.kva);
  const mx = kw.length ? Math.max(...kw) : null, mva = kva.length ? Math.max(...kva) : null, volt = sd.site && sd.site.voltage;
  out.window = `${iso(ws)} to ${iso(end)}`;
  out.summary = mx === null ? `No demand data in ${out.window}.` : `Highest demand ${n2(mx, 1)} kW${mva !== null ? ` / ${n2(mva, 1)} kVA` : ""} in ${out.window}. Availability per the FortisBC Electric Tariff RS sheets (Jan 1, 2026).`;
  const s = (ok, reasons) => ({ status: mx === null ? "undetermined" : ok ? "pending" : "does_not_meet", reasons });
  out.classes["20"] = s(mx !== null && mx <= 40, ["Demand generally not more than 40 kW, one meter (R-20.1)."]);
  out.classes["21"] = s(mx !== null && mx > 40 && mx < 500, ["Demand generally greater than 40 kW but less than 500 kW, one meter (R-21.1)."]);
  out.classes["22A"] = s(mx !== null && mx < 500 && volt !== "primary", ["Demand less than 500 kW at secondary voltage, one meter; load factor satisfactory to FortisBC (R-22A.1)."]);
  out.classes["23A"] = s(mx !== null && mx < 500 && volt === "primary", ["Demand less than 500 kW at primary voltage, one meter; load factor satisfactory to FortisBC (R-23A.1)."]);
  out.classes["30"] = { status: "undetermined", reasons: ["Contract Demand of 500 kVA or more, by written agreement (R-30.1); primary service."] };
  out.classes["31"] = { status: "undetermined", reasons: ["Industrial loads of 5,000 kVA or more at 60 kV or higher, by written agreement (R-31.1)."] };
  return out;
}
C.registerProvider({
  wsp: FBC, short: "FortisBC", region: "BC", bundled: true, rates: FB_RATES, calc: fortisbcCalc, eligibility: fortisbcElig,
  unit: (rc) => FB_RATES[rc] ? FB_RATES[rc].unit : null, pfMatters: (rc) => !!(FB_RATES[rc] && FB_RATES[rc].unit), municipal: () => {},
  rateAlias: (code) => { const m = /\b(20|21|22A|23A|30|31)\b/i.exec(String(code || "")); return m ? m[1].toUpperCase() : null; },
  text: { tc: "FortisBC assigns the rate schedule (Electric Tariff B.C.U.C. No. 2); RS 22A/23A time-of-use are optional with FortisBC's acceptance.", ratchet: "RS 21/30: 75% of the highest demand in the previous 11 months or 25% of Contract Demand; RS 31: 80% of either" },
  extraInputs: ["fbcBill", "fbcKva"],
  sources: srcList("FORTISBC", FBC_SRC).map((x) => ({ ...x, retrieved_date: x.url === FBC_SRC.TAR.url || x.url === FBC_SRC.HOL.url ? "2026-10-27" : "2026-10-24" })),
  tables: { rates: FB.rates, xfmr: FB.xfmr },
  rows: () => tableRows(FBC, "FORTISBC", [["Rate schedules", FB.rates, ["20", "21", "30", "31"], (r) => [["Customer charge", r.basic, "$/month", "basic"], ["Energy charge", r.e1, "$/kWh", "e1"],
    ["Demand charge", r.dem, `$/${r.unit}/month`, "dem"], ["Demand not charged", r.thr || null, r.unit, "thr"], ["Demand charge if measured in kVA", r.kva && r.kva.dem, "$/kVA/month", "kvadem"],
    ["Power supply charge (month's peak)", r.psc, "$/kVA/month", "psc"]]],
    ["Time of use", FB.rates, ["22A", "23A"], (r) => [["Customer charge", r.basic, "$/month", "basic"], ...r.tou.flatMap((s, i) => [[`${s.label} On-Peak`, s.on, "$/kWh", `on${i}`], [`${s.label} Off-Peak`, s.off, "$/kWh", `off${i}`]])]],
    ["Transformation discount", FB.xfmr, ["21", "30"], (r) => [["Discount", r.amt, `$/${r.unit}/month`, "amt"], ["Discount if measured in kVA", r.kvaAmt, "$/kVA/month", "kvaAmt"]]]], { rates: FB.rates, xfmr: FB.xfmr }),
  rules: [["Prices", "From the FortisBC Electric Tariff rate sheets (Tenth Revision, Orders G-265-25/G-293-25, effective Jan 1, 2026). Billings before 2026 use prices entered from a FortisBC bill (FROM BILL, ESTIMATED)."],
    ["RS 20", "Bi-monthly rate: 12.934¢ for all kWh plus $59.51 per two-month customer charge (prorated to $29.755 a month). No demand charge. 1.5% discount if metered at primary voltage."],
    ["RS 21", "$71.57/month, 9.147¢/kWh, $15.06/kW of billing demand above 40 kW. If FortisBC measures kVA: $13.53/kVA above 45 kVA. Billing demand = greatest of 25% of Contract Demand, this month's maximum, 75% of the maximum in the previous 11 months."],
    ["RS 22A / 23A", "Time of use, no demand charge. 22A (secondary): 19.559¢ On-Peak, 6.339¢ Off-Peak, $21.32/month. 23A (primary): winter 28.943/7.249¢, summer 27.850/6.019¢, shoulder 7.971/5.006¢, $49.21/month. Needs interval data to price."],
    ["RS 30", "$1,252.43/month, 7.384¢/kWh, $12.18/kVA of billing demand (same 25% / 75% billing-demand rule). 1.5% discount if metered at transmission voltage."],
    ["RS 31", "$4,077.97/month, 6.851¢/kWh, wires $6.29/kVA of billing demand (80% of Contract Demand or of the 11-month maximum) plus power supply $4.39/kVA of this month's maximum."],
    ["Transformation discount", "Customer-owned transformer: RS 21 50.2¢/kW (45.2¢/kVA), RS 30 $6.197/kVA of billing demand (R-21.2, R-30.2). These are the G-265-25 amounts plus the 3.63% 2026 increase."],
    ["Power factor", "Customers must keep PF at 90% lagging or better (General Terms s.9.4); no credit for leading PF. RS 30/31 bill kVA, so a low PF raises the demand charge directly. RS 20/21/22A/23A sheets set no PF charge; FortisBC may measure RS 21 demand in kVA."],
    ["Minimum charge", "No minimum charge on the commercial sheets other than the Contract Demand floor in billing demand (25%, or 80% on RS 31)."],
    ["Net metering (RS 95)", "Renewable generation of 50 kW or less on RS 20, 21, 22A or 23A. Each billing's net excess goes into a kWh bank used against later billings (TOU: separate On-Peak and Off-Peak banks); the bank left at the first reading after March 31 is bought at BC Hydro's RS 3808 Tranche 1 energy rate (Order G-63-18, 2019). The analyzer runs this bank over the year; the RS 3808 price is entered in Settings (it is not in the FortisBC tariff). RS 30/31 are not eligible."],
    ["Statutory holidays", "RS 23A winter and summer: On-Peak applies on business days only; weekends and B.C. statutory holidays are Off-Peak all day (Business Day, sheet TC-1; holiday list from gov.bc.ca). RS 22A and the RS 23A shoulder season name weekdays (Mon–Fri / Mon–Sat), so holidays are priced as ordinary days."],
    ["Taxes", "GST 5%; no PST on electricity in BC since Apr 1, 2019."],
    ["No retailer", "One bundled FortisBC bill: no retailer, WSP split or Alberta-style riders."]],
  gaps: ["Prices before Jan 1, 2026 are not loaded (enter them from a bill); rates after Dec 31, 2026 are not published, so the 2026 rates are used for later dates.",
    "RS 22A/23A time-of-use needs interval data. RS 23A winter and summer On-Peak exclude B.C. statutory holidays (gov.bc.ca list, actual date; no substitute day when a holiday falls on a weekend). RS 22A and the RS 23A shoulder season name weekdays only, so holidays are not excluded there.",
    "Net metering is modelled as a yearly kWh bank (each billing's excess carried to later billings, settled at the first reading after March 31). The settlement price is BC Hydro's RS 3808 Tranche 1 energy rate, which is not in the FortisBC tariff: enter it in Settings, otherwise kWh left at settlement are shown but not credited.",
    "The tariff does not state the demand interval (minutes) or the size of the low-PF adjustment in General Terms s.9.4.",
    "Metering-voltage discount (1.5%) applied to all rate charges including the customer charge: confirm on a bill."],
  netMetering: { capKwAc: 50, pendingKwAc: 50, marginal: fortisbcMarginal,
    bank: { month: 3, day: 31, label: "BC Hydro RS 3808 Tranche 1 energy rate (RS 95 clause 6)" },
    unpriced: (rc) => FB_NM_RS.has(rc) ? (/^2[23]A$/.test(rc) ? `RS ${rc} is time-of-use: exports are banked separately in On-Peak and Off-Peak hours (RS 95), which needs the hourly solar profile; not priced here` : null)
      : `RS ${rc || "?"} is not eligible for FortisBC net metering (RS 95 applies to RS 1, 2A, 20, 21, 22, 22A, 23A, 60, 61)`,
    rule: "FortisBC net metering (Electric Tariff RS 95): generation offsets the billing's consumption at the customer's rate; a billing's net excess is banked as kWh for later billings, and the balance at the first reading after March 31 is bought at BC Hydro's RS 3808 Tranche 1 energy rate (enter it in Settings; not in the FortisBC tariff)",
    rebate: "No FortisBC solar rebate was found for business customers (Oct 24, 2026). BC Hydro's solar and battery rebates are for BC Hydro customers only." },
});
C.REGION = Object.assign(C.REGION || {}, { [BCH]: "BC", [PENT]: "BC", [FBC]: "BC" });
})(this);

