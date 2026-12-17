
/* Solar YYC Energy Analyzer — assessment types (Pre-assessment, New build, Retrofit) and the New build assessment.
 * New build: the build package (energy model, electrical, structural, architectural) is the source of truth. Claude reads it,
 * every value is shown with its source for a person to check, and the as-built utility bill is priced with the same
 * verified tariff engines as the pre-assessment (12 monthly periods built from the energy model). Solar sizes are swept
 * through the same engine; battery and EV charging are ESTIMATED from monthly peaks. Valuation uses the developer's own
 * NOI multiplier — Solar YYC does not appraise buildings. */
const ATYPES = {
  pre: { label: "Pre-assessment", lead: "Existing building: Historic Usage File, power bills and retail contract." },
  newbuild: { label: "New build", lead: "Building not yet built: the build package (energy model, electrical, structural) is the source." },
  retrofit: { label: "Retrofit", lead: "Existing building adding solar: customer bills and/or the Historic Usage File (PDF or Google Drive link)." } };
const atype = (p) => (p && ATYPES[p.type]) ? p.type : "pre";

const NB_FIELDS = [
  ["Site", [["project_name", "Project name"], ["address", "Address"], ["municipality", "Municipality"], ["postal_code", "Postal code"], ["utility_named", "Utility named in the package"]]],
  ["Building", [["building_type", "Building type / occupancy"], ["gfa_m2", "Gross floor area (m²)", "n"], ["storeys", "Storeys", "n"], ["residential_units", "Residential units", "n"],
    ["roof_area_m2", "Roof area (m²)", "n"], ["roof_type", "Roof type"], ["pv_dead_load_kpa", "Structural allowance for solar (kPa)", "n"], ["snow_load_kpa", "Snow load (kPa)", "n"], ["parking_stalls", "Parking stalls", "n"]]],
  ["Electrical", [["service_amps", "Service size (A)", "n"], ["service_voltage", "Service voltage, line-to-line (V; 600 for a 347/600 V service)", "n"], ["service_phases", "Phases", "n"], ["transformer_kva", "Transformer (kVA)", "n"],
    ["calc_demand_kw", "Calculated demand load (kW)", "n"], ["connected_load_kw", "Connected load (kW)", "n"], ["ev_chargers_count", "EV chargers shown", "n"], ["ev_charger_kw", "kW per EV charger", "n"],
    ["ev_ready_stalls", "EV-ready stalls", "n"], ["pv_provisions", "Solar provisions (conduit, breaker space)"], ["battery_provisions", "Battery provisions"], ["generator_kw", "Generator (kW)", "n"]]],
  ["Energy model", [["annual_kwh", "Annual electricity, whole building (kWh)", "n"], ["common_kwh", "Common-area (house meter) electricity (kWh)", "n"], ["peak_kw", "Peak electrical demand (kW)", "n"], ["annual_gas_gj", "Annual natural gas (GJ)", "n"], ["eui_kwh_m2", "Energy use intensity (kWh/m²·yr)", "n"],
    ["energy_standard", "Code / standard (e.g. NECB 2020 Tier)"], ["heating_system", "Heating"], ["cooling_system", "Cooling"], ["dhw_system", "Domestic hot water"], ["model_software", "Modelling software"]]]];
const NB_KEYS = NB_FIELDS.flatMap(([, fs]) => fs);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const NB_DOC_KINDS = [["energy_model", "Energy model / energy report"], ["electrical", "Electrical drawings / load calculation"], ["structural", "Structural drawings / report"], ["architectural", "Architectural / site plan"], ["other", "Other"]];
const NB_DEF = { retail: 0.09, pf: 0.95, esc: 0.025, dcac: 1.3, discount: 0.06, ownerShare: 100, multiplier: 15, years: 10, evPorts: 0, evKw: 7.2, evKwhDay: 15, evManaged: true, batKw: 0, batKwh: 0, basis: "cautious", scope: "common", meters: "each" };

function nbState(p) {
  p.nb = p.nb || {}; const n = p.nb;
  n.docs = n.docs || []; n.ex = n.ex || {}; n.f = n.f || {}; n.monthlyKwh = n.monthlyKwh || Array(12).fill(null); n.monthlyKw = n.monthlyKw || Array(12).fill(null);
  n.inp = { ...NB_DEF, ...(n.inp || {}) }; n.conflicts = n.conflicts || [];
  return n;
}
const nbv = (n, k) => (n.f[k] !== undefined && n.f[k] !== null && n.f[k] !== "") ? n.f[k] : (n.ex[k] ? n.ex[k].value : null);
const nbNum = (x) => { if (x === null || x === undefined || x === "") return null; const v = +String(x).replace(/[, ]/g, ""); return isNaN(v) ? null : v; };

/* ---------- WSP and rate class hints (always confirmed by a person) */
function nbWspHint(n) {
  const t = `${nbv(n, "utility_named") || ""} ${nbv(n, "municipality") || ""} ${nbv(n, "address") || ""}`.toLowerCase();
  if (/enmax/.test(t)) return ["ENMAX Power", "the package names ENMAX"]; if (/fortis/.test(t)) return ["FortisAlberta", "the package names FortisAlberta"];
  if (/epcor/.test(t)) return ["EPCOR Distribution & Transmission", "the package names EPCOR"]; if (/atco/.test(t)) return ["ATCO Electric", "the package names ATCO"];
  if (/penticton/.test(t)) return ["City of Penticton Electric Utility", "the City of Penticton runs its own electric utility"];
  if (/calgary/.test(t)) return ["ENMAX Power", "Calgary is ENMAX Power's service area"]; if (/edmonton/.test(t)) return ["EPCOR Distribution & Transmission", "Edmonton is EPCOR's service area"];
  return [null, "not clear from the package — confirm the wire owner for this address (FortisAlberta or ATCO Electric outside Calgary and Edmonton, or a municipal/REA utility)"];
}
function nbHasModel(n) { return n.docs.some((d) => d.kind === "energy_model") || ["annual_kwh", "eui_kwh_m2", "peak_kw", "common_kwh"].some((k) => nbNum(nbv(n, k)) !== null) || n.monthlyKwh.some((x) => nbNum(x) !== null); }
/* ---------- house-meter share of an energy model that reports the whole building, by end use */
const NB_EU_DEF = [[/exterior light/i, 100, "site lighting is on the house meter"], [/elevat|escalat/i, 100, "elevators are on the house meter"], [/pump/i, 100, "central pumps"],
  [/hot water|dhw|service water/i, 100, "central water heating, if electric, is on the house meter"], [/interior light/i, 40, "corridors, stairs and amenity lighting; suites carry the rest"],
  [/recept|plug|equipment/i, 5, "common rooms have little plug load next to the suites"], [/fan/i, 15, "corridor make-up air and amenity ventilation; suite ERVs and fan coils are on suite panels"],
  [/cool|rejection/i, 10, "only the amenity, fitness and office spaces are cooled from the house panel"], [/heat/i, 20, "baseboards in corridors, stairs and service rooms; suite heat pumps are on suite meters"],
  [/.*/, 25, "not classified"]];
const nbEuDef = (name) => NB_EU_DEF.find(([re]) => re.test(name || "")) || NB_EU_DEF[NB_EU_DEF.length - 1];
function nbEndUseSplit(n) {
  const E = n.endUses; if (!E || !Array.isArray(E.rows) || !E.rows.length) return null;
  const monthly = Array(12).fill(0); let house = 0, total = 0;
  const rows = E.rows.map((r) => {
    const sh = nbNum(r.share), share = sh === null ? nbEuDef(r.name)[1] : sh, m = (r.monthly || []).map((x) => nbNum(x) || 0), ann = m.reduce((a, b) => a + b, 0);
    m.forEach((x, i) => { monthly[i] += x * share / 100; }); house += ann * share / 100; total += ann;
    return { ...r, share, ann, house: ann * share / 100, basis: r.basis || nbEuDef(r.name)[2] };
  });
  return { rows, monthly, house, total, assumed: rows.some((r) => r.shareSrc !== "entered"), src: E.src || "energy model" };
}
/* ---------- multi-dwelling rule (always checked): a duplex, semi, triplex or row house usually has one energy model (HOT2000 / EnerGuide)
 * per unit. Every unit model found is kept separately and the units are added together; the check warns when the package shows more
 * dwellings than unit models. In ENMAX territory each dwelling is normally its own meter on D100. */
function nbUnitModelAdd(n, r, file, sw) {
  n.models = n.models || [];
  const f = r.fields || {}, v = (k) => nbNum(f[k] && f[k].value), pg = (k) => (f[k] && f[k].page ? `, p. ${f[k].page}` : "");
  let m = n.models.find((x) => x.file === file);
  if (!m) { m = { file, unit: null, software: sw || null, annual: null, monthly: null, peak: null, src: "" }; n.models.push(m); }
  if (r.unit_label && !m.unit) m.unit = String(r.unit_label);
  if (m.annual === null && v("annual_kwh") !== null) { m.annual = v("annual_kwh"); m.src = `${file}${pg("annual_kwh")}`; }
  if (!m.monthly && Array.isArray(r.monthly_kwh) && r.monthly_kwh.length === 12 && r.monthly_kwh.every((x) => x !== null && !isNaN(+x))) m.monthly = r.monthly_kwh.map(Number);
  if (m.peak === null && v("peak_kw") !== null) m.peak = v("peak_kw");
}
/* A unit's name from its file name or address ("3053 - 20 St", "Unit B"); copies of one file ("report (1).pdf") are the same unit. */
function nbUnitGuess(file) {
  const t = String(file || "");
  const a = /\b(\d{2,5}[A-Z]?)\s*[-–]?\s*(\d{1,3}(?:st|nd|rd|th)?\s+(?:St|Ave|Street|Avenue|Dr|Rd|Cres|Way|Blvd)\.?(?:\s+[NS][EW])?)/i.exec(t);
  if (a) return `${a[1]} ${a[2]}`.replace(/\s+/g, " ").trim();
  const u = /\b(unit|suite)\s*([A-Z0-9]{1,4})\b/i.exec(t); if (u) return `Unit ${u[2].toUpperCase()}`;
  return nbFileKey(t);
}
const nbFileKey = (f) => String(f || "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/\s*\(\d+\)/g, "").replace(/\s+/g, " ").trim().toLowerCase();
/* Projects read before the per-unit rule: the first unit's figure went into the whole-building field and the second into "Values to check".
 * Rebuild one record per energy-model file from those two places. */
function nbRecoverModels(n) {
  if ((n.models || []).some((m) => m.annual !== null || m.monthly)) return;
  const em = (n.docs || []).filter((d) => d.kind === "energy_model"); if (em.length < 2) return;
  const t = String(nbv(n, "building_type") || "").toLowerCase();
  const unitish = em.some((d) => /hot\s*2000|energuide|house report|full house|semi-?detached|duplex|single[- ]unit|dwelling/i.test(`${d.name} ${d.summary || ""}`))
    || /hot\s*2000|energuide/i.test(String(nbv(n, "model_software") || "")) || /duplex|semi-?detached|tri-?plex|four-?plex|row/.test(t);
  if (!unitish) return;
  const lab = NB_KEYS.find((f) => f[0] === "annual_kwh")[1], files = em.map((d) => d.name), found = new Map();
  const fileOf = (src) => String(src || "").replace(/, p\. .*$/, "");
  const ex = n.ex.annual_kwh; if (ex && files.includes(fileOf(ex.src)) && nbNum(ex.value) !== null) found.set(fileOf(ex.src), nbNum(ex.value));
  for (const c of n.conflicts || []) {
    if (!c.startsWith(lab + ": ")) continue; const body = c.slice(lab.length + 2);
    for (const f of files) { const i = body.indexOf(` (${f}`); if (i < 0) continue; const v = nbNum(body.slice(0, i).split(" vs ").pop()); if (v !== null && !found.has(f)) found.set(f, v); }
  }
  if (found.size < 2) return;
  n.models = [...found].map(([file, annual]) => ({ file, unit: nbUnitGuess(file), software: null, annual, monthly: null, peak: null, src: `${file} (recovered from the earlier read — re-read the model for its monthly table)` }));
  if (ex && found.has(fileOf(ex.src))) delete n.ex.annual_kwh; // that figure was one unit, not the building
}
/* The unit models in use: switched-off rows and second copies of the same file or unit are left out (and listed). */
function nbModelsInUse(n) {
  const keep = [], dup = [];
  for (const m of n.models || []) {
    if (m.off || (m.annual === null && !m.monthly)) continue;
    const same = keep.find((k) => (!m.manual && !k.manual && nbFileKey(k.file) === nbFileKey(m.file)) || (m.unit && k.unit && String(m.unit).toLowerCase() === String(k.unit).toLowerCase()));
    if (same) dup.push({ m, of: same }); else keep.push(m);
  }
  return { models: keep, dup };
}
function nbDwellings(n) {
  nbRecoverModels(n);
  const t = String(nbv(n, "building_type") || "").toLowerCase(), u = nbNum(nbv(n, "residential_units"));
  const byType = /four-?plex|fourplex|quadplex/.test(t) ? 4 : /tri-?plex/.test(t) ? 3 : /duplex|semi-?detached|double|side-by-side|up-?down/.test(t) ? 2 : null;
  const { models, dup } = nbModelsInUse(n);
  const count = Math.max(u || 0, byType || 0, models.length) || null;
  const residential = !!(models.length || byType || (/dwelling|house|duplex|residential|semi|row|town/.test(t) && count && count <= 4));
  return { count, byType, units: u, models, dup, residential };
}
/* Separate meters: in ENMAX territory (and most of Alberta) each dwelling of a duplex or row house is its own meter. */
function nbMeters(n) {
  const dw = nbDwellings(n); if (!dw.residential || n.inp.meters === "shared") return 1;
  return Math.max(1, dw.models.length > 1 ? dw.models.length : dw.byType || 1);
}
function nbUnitModels(n) {
  const dw = nbDwellings(n), M = dw.models; if (!M.length) return null;
  const monthlyOf = (m) => m.monthly || MDAYS.map((d) => m.annual * d / 365);
  const units = M.map((m) => { const kwh = monthlyOf(m); return { label: m.unit || nbUnitGuess(m.file), file: m.file, kwh, kw: m.peak !== null && m.peak !== undefined ? Array(12).fill(m.peak) : kwh.map((x, i) => x / (24 * MDAYS[i] * 0.45)), annual: kwh.reduce((a, b) => a + b, 0), shapeAssumed: !m.monthly, src: m.src }; });
  const kwh = Array(12).fill(0); units.forEach((x) => x.kwh.forEach((v, i) => { kwh[i] += v; }));
  const shapeAssumed = units.some((x) => x.shapeAssumed);
  const peaks = M.every((m) => m.peak !== null && m.peak !== undefined) ? M.reduce((a, m) => a + m.peak, 0) : null;
  const names = units.map((x) => `${x.label}: ${num(x.annual)} kWh`).join("; ");
  const warn = [], meters = nbMeters(n);
  if (dw.dup.length) warn.push(`Duplicate energy model copies left out: ${dw.dup.map((d) => `${d.m.file} (same as ${d.of.file})`).join("; ")}.`);
  if (dw.count && M.length < dw.count) warn.push(`MULTI-DWELLING CHECK: the package shows ${dw.count} dwellings but only ${M.length} unit energy model(s) were found (${names}). Each unit usually has its own HOT2000 / EnerGuide report — add the missing one(s) in the dwelling table in Step 2. Until then the load is understated.`);
  else if (M.length > 1) warn.push(`MULTI-DWELLING CHECK: ${M.length} unit energy models found and added together (${names}).`);
  if (meters > 1) warn.push(`Each dwelling is its own meter (${meters} meters${n.f.wsp === "ENMAX Power" ? " on ENMAX D100" : ""}): the bill includes ${meters} sets of daily charges, and solar is split between the meters by each unit's use. Change this in Step 2 if the building has one shared service.`);
  return { kwh, annual: kwh.reduce((a, b) => a + b, 0), src: `sum of ${M.length} unit energy model(s) — ${names}${shapeAssumed ? " (monthly shape ASSUMED by days for models without a monthly table)" : ""}`, peaks, warn, count: M.length, dw, units };
}
function nbLoads(n) {
  const I = n.inp, E = n.est && n.est.used ? n.est : null, warn = [];
  const UM = nbUnitModels(n);
  const common = UM ? false : I.scope !== "whole";
  if (UM) {
    warn.push(...UM.warn);
    if (I.scope !== "whole") warn.push("Scope is set to common load, but the unit energy models cover whole dwellings, so the dwellings' total is used.");
    const kw = UM.peaks !== null ? Array(12).fill(UM.peaks) : UM.kwh.map((x, i) => x / (24 * MDAYS[i] * 0.45));
    return { kwh: UM.kwh, kw, annual: UM.annual, peak: Math.max(...kw), kwhSrc: UM.src, kwSrc: UM.peaks !== null ? "sum of the unit models' peaks, same every month (ASSUMED coincident — conservative)" : "ASSUMED: 45% load factor on each month's kWh", warn, common: false, units: UM.units, unitCount: UM.count };
  }
  const gfa = nbNum(nbv(n, "gfa_m2")), ei = nbNum(I.elecIntensity), cm = nbNum(nbv(n, "common_kwh")), am = nbNum(nbv(n, "annual_kwh")), eui = nbNum(nbv(n, "eui_kwh_m2"));
  let ann = null, annSrc = null;
  const EU = common && cm === null ? nbEndUseSplit(n) : null;
  if (common && cm !== null) { ann = cm; annSrc = "energy model (common-area electricity)"; }
  else if (EU && EU.house > 0) { ann = EU.house; annSrc = `energy model end uses × house-meter shares (${EU.assumed ? "shares ASSUMED" : "shares entered"})`; }
  else if (am !== null) { ann = am; annSrc = "energy model"; if (common) warn.push("The energy model's figure is for the whole building, but this assessment is for the common load — enter the model's common-area electricity, or switch the scope to whole building."); }
  else if (eui !== null && gfa) { ann = eui * gfa; annSrc = "ASSUMED: EUI × floor area (the EUI may include gas — check)"; if (common) warn.push("The EUI covers the whole building, not just the common load."); }
  else if (E) { ann = E.annual_kwh; annSrc = `Claude estimate of the ${common ? "common load" : "whole building"} from the floor area and reference buildings (ASSUMED, range ${num(E.low_kwh || 0)}–${num(E.high_kwh || 0)} kWh)`; }
  else if (ei && gfa) { ann = ei * gfa; annSrc = `ASSUMED: ${ei} kWh/m² entered × ${Math.round(gfa).toLocaleString()} m² (no energy model)`; }
  const mk = n.monthlyKwh.map(nbNum), haveM = mk.every((x) => x !== null && x >= 0) && mk.some((x) => x > 0);
  const em = E && Array.isArray(E.monthly_kwh) && E.monthly_kwh.length === 12 && !am && !cm && !eui ? E.monthly_kwh.map(Number) : null;
  let kwh = null, mSrc = "";
  if (EU && EU.house > 0) { kwh = EU.monthly; mSrc = `${EU.src} monthly end uses × house-meter shares in Step 2 (${EU.assumed ? "shares ASSUMED until the engineer confirms the panel schedule" : "shares entered"})`; }
  else if (haveM) { const t = mk.reduce((a, b) => a + b, 0); kwh = common && cm !== null && t ? mk.map((x) => x * cm / t) : mk; mSrc = common && cm !== null ? "energy model monthly shape, scaled to its common-area total" : "energy model (monthly)"; }
  else if (em) { kwh = em; mSrc = "Claude estimate (monthly)"; }
  else if (ann) { kwh = MDAYS.map((d) => ann * d / 365); mSrc = `${annSrc}, spread by days in the month (ASSUMED shape)`; }
  const pk0 = nbNum(nbv(n, "peak_kw")), mp = n.monthlyKw.map(nbNum), haveP = mp.every((x) => x !== null && x > 0);
  const ep = E && !pk0 && !haveP ? (Array.isArray(E.monthly_peak_kw) && E.monthly_peak_kw.length === 12 ? E.monthly_peak_kw.map(Number) : E.peak_kw ? Array(12).fill(+E.peak_kw) : null) : null;
  const lfPeak = kwh ? kwh.map((x, i) => x / (24 * MDAYS[i] * 0.45)) : null, cd = nbNum(nbv(n, "calc_demand_kw"));
  let kw = null, kwSrc = "";
  if (haveP) { kw = mp; kwSrc = "energy model (monthly peaks)"; }
  else if (pk0 !== null) { kw = Array(12).fill(pk0); kwSrc = "energy model peak, same every month (ASSUMED)"; }
  else if (ep) { kw = ep; kwSrc = "Claude estimate"; }
  else if (cd && !common) { kw = Array(12).fill(cd * 0.6); kwSrc = "ASSUMED: 60% of the electrical calculated demand load, same every month"; }
  else if (lfPeak) { kw = lfPeak; kwSrc = "ASSUMED: 45% load factor on each month's kWh"; }
  return { kwh, kw, annual: kwh ? kwh.reduce((a, b) => a + b, 0) : null, peak: kw ? Math.max(...kw) : null, kwhSrc: mSrc || null, kwSrc: kwSrc || null, warn, common };
}
const NB_REFS = [
  "RDH Building Engineering (2012), Energy Consumption and Conservation in Mid- and High-Rise Residential Buildings in British Columbia: 39 MURBs, 1998–2009 data, total energy 213 kWh/m²·yr on average (range 144–299); electricity 49% of it — 28% suites, 21% common (so roughly 45 kWh/m²·yr common electricity; mostly gas-heated buildings). Common meter covers corridors, lobby and amenity spaces, elevators, stairways, the parking garage and outdoor lighting.",
  "RDH (2011), Energy Consumption in Mid to High Rise Residential Buildings (CCBST): six BC condominium towers, common electricity 175,593 to 554,398 kWh/yr per building (about 21% of total energy).",
  "BC Hydro (2019), High-powered high-rises: in condos built 2011–2017, up to about 50% of the building's electricity runs through the common-use account, driven by amenities (pool, hot tub, gym, theatre, party room), elevators, lobby, hallway and parkade lighting, and heating, cooling and ventilation; newer high-rises use about twice the electricity of 1980s high-rises."];
function nbEstPrompt(n) {
  const I = n.inp, common = I.scope !== "whole";
  const facts = NB_KEYS.map(([k, l]) => [l, nbv(n, k)]).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([l, v]) => `- ${l}: ${v}`).join("\n") || "- (none)";
  return `You are an energy engineer at Solar YYC (Calgary, Alberta). The build package for this new building has NO energy model. Estimate the building's ${common ? "COMMON (house-meter) electrical load only — corridors and lobby, amenity spaces, elevators, stairwells, parkade lighting and ventilation (CO/NO2 exhaust), exterior and site lighting, corridor pressurization / make-up air fans, central pumps and controls, and any central heating, cooling or domestic hot water that is electric and on the house meter. EXCLUDE residential suites and separately metered commercial units" : "WHOLE-BUILDING electricity, all meters"}.
Building facts read from the build package (a person has checked them):
${facts}
Location: ${nbv(n, "municipality") || nbv(n, "address") || "Alberta"} (cold climate, about 5,000 heating degree-days below 18 °C for Calgary).
Reference buildings (published measurements — use them to sanity-check, and say how this building differs):
${NB_REFS.map((r) => "- " + r).join("\n")}
Method: build the estimate from end uses (installed W/m² or kW × hours, elevators by count and rise, parkade fans by area and run hours, make-up air fan power, etc.), state every assumption, then compare the total per m² of floor area with the references. Give a low and high case. Monthly values should follow Calgary seasons (more lighting and fan heat in winter, cooling in summer if any). Peak kW is the highest 15-minute demand on that meter each month.
Reply with ONLY this JSON:
{"annual_kwh": 0, "low_kwh": 0, "high_kwh": 0, "peak_kw": 0, "monthly_kwh": [12 numbers Jan–Dec], "monthly_peak_kw": [12 numbers], "kwh_per_m2": 0,
 "end_uses": [{"name": "", "kwh": 0, "kw": 0, "basis": "short assumption"}], "assumptions": ["…"], "comparison": "one or two sentences comparing with the references", "missing": ["facts that would most improve the estimate"]}`;
}
async function nbEstimate() {
  const p = project(), n = nbState(p);
  if (!sampleFn) return toast("The estimate needs this page open in Claude.", "bad");
  if (!nbNum(nbv(n, "gfa_m2"))) return toast("Enter the floor area in Step 2 first (and anything else known: storeys, units, parking, elevators).", "bad");
  st.pending.nbscan = { status: "reading", msg: `Claude is estimating the ${n.inp.scope !== "whole" ? "common load" : "building's electricity"} from the floor area and reference buildings…`, ctl: new AbortController() }; render();
  try {
    const r = await sampleFn.json(nbEstPrompt(n), { modelTier: "complex", signal: st.pending.nbscan.ctl.signal });
    if (!r || !(+r.annual_kwh > 0)) throw new Error("Claude did not return an estimate. Try again.");
    n.est = { ...r, scope: n.inp.scope || "common", at: new Date().toISOString(), used: false };
    await saveProject(p); st.pending.nbscan = null; render();
  } catch (e) { st.pending.nbscan = { status: "error", error: e && e.code ? `Estimate failed (${e.code}).` : e.message }; render(); }
}
function nbEstPanel(n) {
  const has = nbHasModel(n), E = n.est;
  if (has && !E) return "";
  const common = n.inp.scope !== "whole";
  const ask = !has && !E && !n.estDeclined ? `<div class="notice warn"><b>No energy model in this build package.</b> Should Claude estimate the ${common ? "common (house-meter) load" : "building's electricity"} from the floor area, using published reference buildings of a similar size and type?
      <div class="row gap"><button class="primary small" data-nb="est">Yes, estimate the ${common ? "common load" : "usage"}</button><button class="ghost small" data-nb="estno">No, I'll enter the usage</button></div></div>` : "";
  const declined = !has && !E && n.estDeclined ? `<p class="fine">No energy model. Enter the annual kWh below, or an electricity intensity in Step 3. <button class="link" data-nb="estyes">Ask Claude to estimate it instead</button></p>` : "";
  const show = E ? `<div class="preview"><h4>Claude's estimate — ${E.scope !== "whole" ? "common load" : "whole building"} (ASSUMED)</h4>
      <p><b>${num(E.annual_kwh)} kWh a year</b> (range ${num(E.low_kwh || 0)}–${num(E.high_kwh || 0)}), about ${num(E.kwh_per_m2 || 0)} kWh/m², peak about ${num(E.peak_kw || 0)} kW.</p>
      ${(E.end_uses || []).length ? `<div class="tablewrap"><table><thead><tr><th>End use</th><th class="num">kWh/yr</th><th class="num">kW</th><th>Basis</th></tr></thead><tbody>${E.end_uses.map((u) => `<tr><td>${esc(u.name)}</td><td class="num">${num(u.kwh || 0)}</td><td class="num">${num(u.kw || 0, 1)}</td><td class="fine">${esc(u.basis || "")}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${E.comparison ? `<p class="fine"><b>Against the references:</b> ${esc(E.comparison)}</p>` : ""}
      ${(E.assumptions || []).length ? `<details><summary>Assumptions (${E.assumptions.length})</summary><ul>${E.assumptions.map((a) => `<li class="fine">${esc(a)}</li>`).join("")}</ul></details>` : ""}
      ${(E.missing || []).length ? `<p class="fine"><b>Would improve it:</b> ${esc(E.missing.join("; "))}</p>` : ""}
      <details><summary>Reference buildings used</summary><ul>${NB_REFS.map((r) => `<li class="fine">${esc(r)}</li>`).join("")}</ul></details>
      <div class="row gap">${E.used ? `<span class="pill good">In use for the bill</span><button class="ghost small" data-nb="estunuse">Stop using it</button>` : `<button class="primary small" data-nb="estuse">Use this estimate</button>`}<button class="ghost small" data-nb="est">Estimate again</button></div>
      ${has ? `<p class="fine">The package now has energy-model values; those are used instead of this estimate.</p>` : ""}</div>` : "";
  return `<div class="sub">${ask}${declined}${show}</div>`;
}
/* One click: read the Drive folder, pick the utility and rate, value the design, show the quote. */
async function nbQuick() {
  const p = project(); if (!p) return; const n = nbState(p); nbCollect(p);
  const link = (($("#nb_drive_q") || {}).value || "").trim();
  st.pending.nbquick = { busy: true }; render();
  try {
    if (link) { await nbScanDrive(link); const sc = st.pending.nbscan; if (sc && sc.status === "error") throw new Error(sc.error); }
    if (!n.docs.length && !nbHasModel(n)) throw new Error("No documents read yet. Paste the project's Google Drive folder link.");
    if (!n.f.wsp) { const [w] = nbWspHint(n); if (w) { n.f.wsp = w; n.inp.esc = escDefault(w); } }
    if (!n.f.wsp) throw new Error("The documents don't say which utility serves this address. Open \"Project details\" and choose it.");
    if (!n.f.rate) { const L = nbLoads(n), [rh] = L.peak ? nbRateHint(n.f.wsp, L.peak, n.inp.pf, L.kwh, nbDwellings(n)) : [null]; if (rh) n.f.rate = rh; }
    if (!n.f.rate) throw new Error("Couldn't pick the rate class. Open \"Project details\" and choose it.");
    nbDesignFinish(n);
    if (!nbDesign(n)) throw new Error("Enter the number of panels in the solar design.");
    if (!nbDesign(n).monthly) throw new Error("Enter the yearly production from Aurora, or load its hourly production file.");
    await saveProject(p);
    st.pending.nbres = { pid: p.id, out: nbRun(p) }; st.pending.nbquick = null; render();
    setTimeout(() => { const el = document.getElementById("nb_prop"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 60);
  } catch (e) { st.pending.nbquick = { error: e.message || String(e) }; render(); }
}
const nbK0 = (x) => Math.round(x).toLocaleString("en-CA");
function nbQuickPanel(p, n) {
  const I = n.inp, q = st.pending.nbquick, sc = st.pending.nbscan, D = nbDesign(n), raw = n.designRaw;
  const v = (k) => esc(I[k] ?? "");
  return `<div class="panel hufstep"><h3>Make the quote</h3>
    <p class="fine">Paste the project's Google Drive folder, enter the solar design from Aurora (panels, watts, yearly production — or its hourly file), and press <b>Make the quote</b>. Claude reads the energy models and drawings; the quote shows at the bottom, ready to export as a Google Doc.</p>
    <div class="formgrid four"><label style="grid-column:span 2">Google Drive folder<input id="nb_drive_q" value="${esc(n.driveLink || "")}" placeholder="https://drive.google.com/drive/folders/…"></label>
      <label>Panels<input data-nbq="designPanels" value="${v("designPanels")}" inputmode="decimal"></label><label>Panel watts<input data-nbq="moduleW" value="${v("moduleW")}" inputmode="decimal" placeholder="620"></label>
      <label>Production kWh/yr (from Aurora)<input data-nbq="designAnnual" value="${v("designAnnual")}" inputmode="decimal" placeholder="blank = hourly file"></label>
      <label>Exported kWh/yr (from Aurora)<input data-nbq="exportKwh" value="${v("exportKwh")}" inputmode="decimal" placeholder="Energy flow: to grid"></label>
      <label>Price before GST (optional)<input data-nbq="propPrice" value="${v("propPrice")}" inputmode="decimal" placeholder="blank = estimate"></label>
      <label class="filebtn">Hourly production (.csv)<input type="file" id="nb_design_q" accept=".csv,text/csv"></label>
      <label class="filebtn">Design picture<input type="file" id="nb_dimg_q" accept="image/png,image/jpeg,image/webp"></label></div>
    <p class="fine">${n.design ? `Hourly file: <b>${esc(n.design.name)}</b>${D && D.annual ? ` — ${num(D.annual)} kWh a year` : ""}.` : raw ? `Hourly file: <b>${esc(raw.name)}</b> — enter the panels to use it.` : "No hourly file yet."} ${n.designImg ? `Design picture: <b>${esc(n.designImg.name)}</b>.` : ""}</p>
    ${n.designImg ? nbDesignReadBox(n.designImg) : ""}
    <div class="row gap"><button class="primary" data-nb="quick" ${q && q.busy ? "disabled" : ""}>Make the quote</button></div>
    ${q && q.busy ? `<p class="box"><span class="spin"></span> ${esc(sc && sc.status === "reading" ? sc.msg : "Working out the quote…")}</p>` : q && q.error ? `<p class="notice bad">${esc(q.error)}</p>` : ""}</div>`;
}
function nbUnitsPanel(n) {
  const dw = nbDwellings(n), rows = n.models || [], show = rows.length || dw.byType || dw.residential;
  if (!show) return "";
  const inUse = new Set(dw.models), dupOf = new Map(dw.dup.map((d) => [d.m, d.of]));
  return `<h4>Dwellings — one energy model per unit</h4>
    <p class="fine">A duplex, semi-detached, triplex or row house has one HOT2000 / EnerGuide report per unit. Each unit found is listed here and the units are added together for the bill and the solar size. Edit a figure, add a missing unit, or untick a row that should not count.</p>
    <div class="tablewrap"><table><thead><tr><th>Use</th><th>Unit</th><th class="num">Electricity kWh/yr</th><th class="num">Peak kW (optional)</th><th>Source</th><th></th></tr></thead><tbody>
    ${rows.map((m, i) => `<tr><td><input type="checkbox" data-nbu="on" data-i="${i}" ${m.off ? "" : "checked"}></td><td><input data-nbu="unit" data-i="${i}" value="${esc(m.unit || "")}" placeholder="${esc(nbUnitGuess(m.file))}"></td>
      <td class="num"><input data-nbu="annual" data-i="${i}" value="${m.annual ?? (m.monthly ? Math.round(m.monthly.reduce((a, b) => a + b, 0)) : "")}" inputmode="decimal" style="width:8em"></td>
      <td class="num"><input data-nbu="peak" data-i="${i}" value="${m.peak ?? ""}" inputmode="decimal" style="width:6em"></td>
      <td class="fine">${esc(m.src || m.file || "")}${m.monthly ? " — monthly table read" : ""}${dupOf.has(m) ? ` — <b>duplicate of ${esc(dupOf.get(m).unit || dupOf.get(m).file)}, not counted</b>` : !m.off && !inUse.has(m) && !dupOf.has(m) ? " — no figure yet" : ""}</td>
      <td><button class="small ghost" data-nb="unitdel" data-i="${i}">Remove</button></td></tr>`).join("") || `<tr><td colspan="6" class="fine">No unit energy models read yet${dw.byType ? ` — the package shows ${dw.byType} dwellings` : ""}. Read the HOT2000 reports in Step 1, or add each unit here.</td></tr>`}
    </tbody></table></div>
    <div class="row gap"><button class="small ghost" data-nb="unitadd">+ Add a unit</button>
      <label class="inline">Meters <select data-nbi="meters"><option value="each" ${n.inp.meters !== "shared" ? "selected" : ""}>Each dwelling has its own meter (usual)</option><option value="shared" ${n.inp.meters === "shared" ? "selected" : ""}>One shared meter for the building</option></select></label>
      <span class="fine">${dw.models.length ? `Counting ${dw.models.length} unit(s): ${num(dw.models.reduce((a, m) => a + (m.annual ?? m.monthly.reduce((x, y) => x + y, 0)), 0))} kWh/yr together.` : ""}</span></div>`;
}
function nbEuPanel(n) {
  const common = n.inp.scope !== "whole", EU = nbEndUseSplit(n), cm = nbNum(nbv(n, "common_kwh"));
  if (!common) return "";
  if (cm !== null) return `<p class="fine">The energy model gives the common-area electricity (${num(cm)} kWh), so no end-use split is needed.</p>`;
  if (!EU) return nbNum(nbv(n, "annual_kwh")) !== null ? `<p class="notice warn">The energy model's electricity is for the whole building. Read the build package again so Claude can pick up the model's monthly end-use table, then set each end use's share on the house meter here.</p>` : "";
  return `<h4>House-meter share of the energy model's electricity</h4>
    <p class="fine">The model reports the whole building (${num(EU.total)} kWh/yr). Each end use is split between the suite meters and the house meter. ${EU.assumed ? "Shares are ASSUMED until the electrical engineer confirms which panels feed what; change any of them and press Save." : "Shares entered by hand."} Source: ${esc(EU.src)}.</p>
    <div class="tablewrap"><table><thead><tr><th>End use (electricity)</th><th class="num">Whole building kWh/yr</th><th class="num">% on house meter</th><th class="num">House kWh/yr</th><th>Basis</th></tr></thead><tbody>
    ${EU.rows.map((r, i) => `<tr><td>${esc(r.name)}</td><td class="num">${num(r.ann)}</td><td class="num"><input data-nbs="${i}" value="${r.share}" inputmode="decimal" style="width:5em"></td><td class="num">${num(r.house)}</td><td class="fine">${r.shareSrc === "entered" ? "entered" : "ASSUMED: "}${r.shareSrc === "entered" ? "" : esc(r.basis)}</td></tr>`).join("")}
    <tr class="tot"><td>House meter (common load)</td><td class="num">${num(EU.total)}</td><td class="num">${Math.round(EU.house / EU.total * 100)}%</td><td class="num">${num(EU.house)}</td><td class="fine">${(n.endUses.notes || []).map(esc).join(" ")}</td></tr></tbody></table></div>`;
}
function nbRateHint(wsp, peakKw, pf, kwh, dw) {
  const kva = peakKw / pf, small = kwh ? kwh.filter((x) => x < 5000).length : 0;
  if (wsp === "ENMAX Power" && dw && dw.residential) return ["D100", `${dw.count > 1 ? `${dw.count} dwellings, each on its own meter` : "a dwelling on its own meter"}: D100 Residential${dw.count > 1 ? " per meter" : ""} (one extra suite may share a meter)`];
  if (wsp === "ENMAX Power") return kva > 150 ? ["D310", `peak about ${Math.round(kva)} kVA is over 150 kVA`] : small >= 7 ? ["D200", "under 5,000 kWh in most months"] : ["D300", `peak about ${Math.round(kva)} kVA, 5,000 kWh or more in most months`];
  if (wsp === "City of Penticton Electric Utility") return ["20", "secondary metered from a City-owned transformer, as most buildings on a City pad-mount are; 30 if the transformer is the customer's"];
  if (wsp === "FortisAlberta") return peakKw < 75 ? ["41", "expected peak under 75 kW"] : peakKw <= 2000 ? ["61", "expected peak 75 to 2,000 kW"] : ["63", "expected peak over 2,000 kW"];
  return [null, "choose the rate class from the provider's availability rules"];
}

/* ---------- British Columbia (Penticton): escalation, power factor, rate history, incentives — checked Oct 23, 2026 */
const PENT_WSP = "City of Penticton Electric Utility";
const isBC = (wsp) => { const P = Core.provOf(wsp); return !!(P && P.region === "BC"); };
const peSrc = (k) => { const P = Core.provOf(PENT_WSP); return ((P && P.sources) || []).find((s) => s.source_key === "PENTICTON_" + k) || { title: k, url: "" }; };
/* Escalation for Penticton: the City buys almost all its power from FortisBC (RS 40), so FortisBC's increases drive the City's. */
const PE_ESC = {
  low: 0.03, base: 0.045, high: 0.07,
  why: "Base 4.5%/yr: Penticton's general-service increases since the 2023 rate review compound to about 4.6%/yr (Oct 2023 +5% interim, 2024 +3%, 2025 about +5.4%, 2026 Rate 20 energy +5.1%), and FortisBC's wholesale increases averaged 5.3%/yr over 2024–2026 (6.7%, 5.65% interim, 3.63%). Low 3%/yr is about BC Hydro's policy path (3.75%/yr, held below inflation). High 7%/yr is the rate review's recommended path for 2025–2027 (7–8%/yr), which council did not adopt in full.",
  hist: [
    ["2017–2022", 0, "No change for six years (City reduced rates about 3% while FortisBC bulk rose almost 9%)", "NR22"],
    ["Oct 2023", 0.05, "Interim electric increase after the utility rate review", "RR24"],
    ["2024", 0.03, "Further increase for 2024 (review had recommended 10%)", "RR24"],
    ["2025", 0.054, "Business bill at 5,000 kWh/month, $688 → $724", "HER25"],
    ["2026", 0.051, "Rate 20 energy, next-90,000 kWh block $0.1107 → $0.1163; basic and demand +14.4%; residential +8.0%", "FC"]],
  wholesale: [["2024", 0.067, "FBC24"], ["2025", 0.0565, "FBC25"], ["2026", 0.0363, "FBC26"]],
};
const escDefault = (wsp) => wsp === PENT_WSP ? PE_ESC.base : NB_DEF.esc;
const pfNote = (wsp) => isBC(wsp) ? "ASSUMED 0.95 for a new building (LED, VFDs, heat pumps). Penticton adds a surcharge below 0.90 PF, the same schedule as BC Hydro (Bylaw 2014-07 App. 7; BC Hydro power-factor page). Penticton bills demand in kVA, so PF also raises the demand charge: kVA = kW ÷ PF." : "ASSUMED 0.95";
/* House-panel limit for a load-side solar connection: CEC 2024 Rule 64-112(4) (adopted in BC as the BC Electrical Code 2024, Mar 4, 2025,
 * no BC deviations): the OCPDs feeding the bus may total 120% of the bus rating (125% in a dwelling unit), with the solar breaker at the far end. */
const NB_BRK = [15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500, 600, 700, 800];
const NB_CEC = [
  { title: "Technical Safety BC, Information Bulletin IB-EL 2024-01 — BC adopts the Canadian Electrical Code, Part I, 26th Edition (CSA C22.1-24) as the BC Electrical Code 2024, effective Mar 4, 2025, with no deviations", url: "https://files.technicalsafetybc.ca/v3/assets/bltdec2ded849740f4d/blt5b395befa7ab010c/666b1e50664d45cff520f01c/IB-EL_2024-01_BC_Electrical_Code_Adoption.pdf" },
  { title: "Electrical Safety Authority Bulletin 64-1-5 (May 2025), explaining CEC Rule 64-112: load-side inverter connections may bring the OCPDs feeding a bus to 120% of its rating (125% in dwelling units), with the inverter breaker at the opposite end from the main; otherwise connect supply side or use a current-limiting system (64-112(4)(g)). Ontario's bulletin; the rule text is the same CEC rule BC adopts.", url: "https://esasafe.com/assets/files/esasafe/pdf/Electrical_Safety_Products/Bulletins/64-01-5.pdf" }];
function nbPanel(I) {
  const bus = nbNum(I.panelBusA), main = nbNum(I.panelMainA), v = nbNum(I.panelV) || 600, ph = nbNum(I.panelPh) || 3;
  if (!bus || !main) return null;
  const pct = I.panelDwelling ? 1.25 : 1.2, ocpd = Math.max(0, bus * pct - main), amps = ocpd / 1.25, k = ph === 3 ? Math.sqrt(3) : 1;
  const kwac = amps * v * k / 1000;
  const brk = (kw) => { const a = kw * 1000 / (v * k) * 1.25; return NB_BRK.find((x) => x >= a - 1e-9) || null; };
  return { bus, main, v, ph, pct, ocpd, amps, kwac, brk, name: I.panelName || "house panel", spare: I.panelSpare || "",
    formula: `${bus} A bus × ${Math.round(pct * 100)}% − ${main} A feed = ${num(ocpd, 0)} A of solar breakers; ÷ 1.25 continuous = ${num(amps, 1)} A × ${v} V${ph === 3 ? " × √3" : ""} ÷ 1000 = ${num(kwac, 1)} kW AC` };
}
/* Incentives and financing for a multi-unit residential new build in Penticton, BC (searched Oct 23, 2026). Amounts change: confirm before quoting. */
const NB_INC_BC = [
  { level: "Federal", name: "Clean Technology Investment Tax Credit (30%, refundable)", what: "30% of the solar (and fixed-location battery) cost, already in this cash flow; with accelerated CCA.", fit: "Applies to the solar on any taxable owner.", status: "In force", src: [] },
  { level: "Federal", name: "CMHC MLI Select (insured financing for rental)", what: "Insured construction/term loans up to 95% loan-to-cost, 1.10 DCR, 40–50-year amortization, scored on affordability, accessibility and energy. Energy points for new builds: 20 / 35 / 50 points at 25% / 50% / 60% better than NECB 2020 Tier 1 (or 20% / 40% / 70% better than NBC 2020). Energy-efficiency premium rebates are discontinued.", fit: "If the building is purpose-built rental. Ask the energy modeller (IESVE report) for the % better than NECB 2020 Tier 1; Step 3 / EL-1 alone does not give the points.", status: "Open", src: [{ title: "CMHC — MLI Select", url: "https://www.cmhc-schl.gc.ca/professionals/project-funding-and-mortgage-financing/mortgage-loan-insurance/multi-unit-insurance/mliselect" }] },
  { level: "Federal", name: "CMHC Apartment Construction Loan Program (ACLP)", what: "Low-cost construction loans from $1 million, up to 100% of the residential cost, for standard rental, seniors and student housing; energy efficiency and accessibility are scored (incentive-based). BC signed an ACLP–BC Builds agreement on Jan 23, 2025.", fit: "If rental. Usually paired with MLI Select.", status: "Open (per CMHC page; confirm intake)", src: [{ title: "CMHC — Apartment Construction Loan Program", url: "https://www.cmhc-schl.gc.ca/professionals/project-funding-and-mortgage-financing/funding-programs/all-funding-programs/apartment-construction-loan-program" }] },
  { level: "Federal", name: "GST/HST purpose-built rental housing rebate (100% of GST)", what: "Full GST rebate on a new rental building of 10+ units (4+ with their own kitchen, bath and living area), 90%+ held for long-term rental; construction started after Sep 13, 2023 and before 2031, finished before 2036.", fit: "If rental; not for condominium (strata) units.", status: "In force", src: [{ title: "Canada Revenue Agency — GST/HST purpose-built rental housing rebate", url: "https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/gst-hst-rebates/purpose-built-rental-housing.html" }] },
  { level: "Provincial", name: "BC property transfer tax exemption for purpose-built rental", what: "Full PTT exemption on purchases Jan 1, 2025 – Dec 31, 2030 of a newly built, non-stratified rental building of 4+ apartments, with a 10-year rental covenant.", fit: "If the building is sold or transferred as rental.", status: "In force to Dec 31, 2030", src: [{ title: "Province of BC — Purpose-built rental exemption (property transfer tax)", url: "https://www2.gov.bc.ca/gov/content/taxes/property-taxes/property-transfer-tax/exemptions/purpose-built-rental-exemption" }] },
  { level: "Utility (FortisBC)", name: "FortisBC new multi-unit residential building rebates", what: "For new MURBs in the FortisBC electric service area, which includes Penticton's municipal utility: heat pumps (all-in-one $2,000/unit; CO2 heat pump systems $3,000/unit; split systems $2,000/unit under 5.4 tonnes; VRF $600–750/tonne, cap $200,000), gas absorption heat pumps (75% up to $200,000), dual-fuel RTUs, LED lighting and controls, appliances, bathroom fans. Approval needed BEFORE installing.", fit: "Strong fit: the model has ductless split heat pumps in 146 suites, ducted splits in amenity spaces, LED lighting and a central DHW plant. Contact a FortisBC electricity technical advisor now, before equipment is bought.", status: "Open (no end date stated)", src: [{ title: "FortisBC — New multi-unit residential building rebates", url: "https://www.fortisbc.com/rebates/business/custom-rebates-for-new-multi-unit-residential-buildings" }] },
  { level: "Utility (BC Hydro)", name: "BC Hydro solar and battery rebates — NOT available here", what: "Up to $10,000 solar and $10,000 battery for commercial and multi-unit buildings ($50,000 for social housing).", fit: "Penticton is not in BC Hydro's service territory (the City runs its own utility), so the building is not eligible.", status: "Not eligible", src: [{ title: "BC Hydro — Solar and battery rebates (eligibility)", url: "https://app.bchydro.com/accounts-billing/electrical-connections/customer-generation/solar-battery-rebates.html" }] },
  { level: "Federal (FCM)", name: "Green Municipal Fund — Sustainable Affordable Housing", what: "Grants and loans for energy-efficient affordable housing.", fit: "Only for non-profit, co-op or municipal affordable housing providers — not a private market building.", status: "Program phase changing; confirm", src: [{ title: "FCM Green Municipal Fund — Sustainable Affordable Housing", url: "https://greenmunicipalfund.ca/funding/study-retrofit-new-construction-sustainable-affordable-housing" }] },
  { level: "Municipal (Penticton)", name: "City of Penticton — no developer grants found", what: "No municipal cash grant or fee waiver for market multi-family housing was found. Council raised development cost charges 2.6% (Dec 12, 2025) and plans a full DCC review in 2026, possibly moving to a per-m² charge that would favour apartments. Housing Accelerator Fund initiatives (2023) are planning measures: parking-reduction pilot, pre-zoning, pre-approved plans. Net metering credits exports at the account's own rate for systems of 30 kW nameplate or less (Bylaws 2026-39/2026-40: third reading Sep 29, 2026, adoption on the Oct 20 agenda); larger systems need a Council-approved power purchase agreement.", fit: "Ask the City's development services about any 2026 DCC changes before permit.", status: "No program", src: [{ title: "Penticton Western News, Dec 24, 2025 — DCCs up 2.6%, full review in 2026", url: "https://pentictonwesternnews.com/2025/12/24/penticton-increases-development-charges-to-meet-inflation-ahead-of-larger-review/" }, { title: "City of Penticton — Seven initiatives to develop more housing (HAF, Jul 28, 2023)", url: "https://www.penticton.ca/node/35427" }] }];

/* ---------- the bill engine on 12 modelled months */
function nbProject(n, { kwh, kw, solar, rateDate, rate, meters } = {}) {
  const I = n.inp, wsp = n.f.wsp, rows = [["start", "end", "kwh", "kw", "kva"]];
  for (let m = 0; m < 12; m++) { const a = new Date(Date.UTC(2025, m, 1)), b = new Date(Date.UTC(2025, m + 1, 0));
    rows.push([a.toISOString().slice(0, 10), b.toISOString().slice(0, 10), Math.max(0, kwh[m]), Math.max(0, kw[m]), Math.max(0, kw[m] / I.pf)]); }
  const res = Core.importRows([rows], { conv: "auto", label: "auto", mapping: null });
  const PVb = Core.provOf(wsp), bundled = !!(PVb && PVb.bundled);
  const s = blankSite("Modelled building", wsp); s.rate = rate || n.f.rate || ""; s.rateSource = "user_entered"; s.retailRate = bundled ? null : I.retail; s.pf = null;
  s.municipalPct = I.munPct ?? null; s.municipalApplies = I.munPct !== null && I.munPct !== undefined && I.munPct !== ""; s.inCalgary = wsp === "ENMAX Power"; // ENMAX Power's distribution area is the City of Calgary
  s.lafPct = I.lafPct ?? null; s.lafEnergy = I.lafEnergy ?? null; s.demandConfirmed = true; s.residential = nbDwellings(n).residential;
  s.files.push(fileFrom("energy model (12 modelled months)", res));
  const p = { id: "nb", name: "nb", sites: [s], notes: [], savings: [] };
  const R = Core.analyzeCompany(p, { rateDate: rateDate ?? TODAY, defaults: defaultsOn(), solar: solar || null });
  const mt = meters ?? nbMeters(n);
  if (mt > 1 && R.sites[0] && R.sites[0].lines) { // the other meters' daily / monthly charges (the per-kWh charges are already in the combined kWh)
    let add = 0; const k = mt - 1;
    for (const b of R.sites[0].lines) { const extra = (b.lines || []).filter((l) => /^per_(day|month|bill)$/.test(l.basis || "")).map((l) => ({ ...l, key: l.key + "_meters", name: `${l.name} — ${k} more meter${k > 1 ? "s" : ""}`, qty: (l.qty || 0) * k, amount: (l.amount || 0) * k, formula: `${l.formula || ""} × ${k} more meter${k > 1 ? "s" : ""}` }));
      extra.forEach((l) => { add += l.amount; }); b.lines.push(...extra); }
    R.summary.cost += add; R.meters = { count: mt, fixedAdded: add };
  }
  return R;
}
/* Bills for each dwelling on its own meter, before and after its share of the solar (split by each unit's yearly use). */
function nbUnitBills(n, L, sys) {
  if (!L.units || L.units.length < 2 || nbMeters(n) < 2) return null;
  const Y = nbYields(n), tot = L.units.reduce((a, u) => a + u.annual, 0), I = n.inp;
  return L.units.map((u) => {
    const sh = u.annual / tot, b0 = nbCost(nbProject(n, { kwh: u.kwh, kw: u.kw, meters: 1 }));
    const row = { label: u.label, annual: u.annual, share: sh, base: b0 };
    if (!sys) return row;
    const kwp = sys.kwp * sh, kwac = sys.kwac * sh, Yk = sys.yields ? { yields: sys.yields } : Y.design ? nbYields(n, kwp, kwac) : Y;
    const R = nbProject(n, { kwh: u.kwh, kw: u.kw, meters: 1, solar: { kwp, kwac, yields: Yk.yields, capex: (sys.cost || 0) * sh } }), S = R.sites[0].S && R.sites[0].S.solar;
    const sav = S && !S.error ? (I.basis === "full" ? S.full : S.cautious ?? S.full) : null;
    return { ...row, kwp, kwac, panels: sys.panels ? Math.round(sys.panels * sh) : null, prod: S && S.info ? S.info.productionKwh : null, sav, after: sav !== null ? b0 - sav : null };
  });
}
const nbCost = (R) => R.summary.cost;
/* Solar design loaded from an hourly production file (Aurora / design tool export): per-kWp hourly AC output of the designed array. */
const NB_MDAYS_CUM = MDAYS.reduce((a, d) => (a.push(a[a.length - 1] + d), a), [0]);
function nbDesignMonthly(D, kwp, kwac) { // kWh by month for an array of kwp on an inverter of kwac, clipping each hour at the design's own clip ratio
  if (!D || !Array.isArray(D.h) || D.h.length < 8760) return null;
  const clip = kwac ? kwac * (D.clipRatio || 0.98) : Infinity, m = Array(12).fill(0);
  for (let i = 0; i < 8760; i++) { const mo = NB_MDAYS_CUM.findIndex((c) => c > Math.floor(i / 24)) - 1; m[mo] += Math.min(D.h[i] * kwp, clip); }
  return m;
}
function nbYields(n, kwp, kwac) {
  const D = n.design;
  if (D && D.h && D.h.length >= 8760) {
    const perKwp = D.annual / D.kwp, m = kwp ? nbDesignMonthly(D, kwp, kwac) : D.monthly.map((x) => x / D.kwp * 1);
    const yields = kwp ? m.map((x) => x / kwp) : m;
    return { perKwp: kwp ? yields.reduce((a, b) => a + b, 0) : perKwp, yields, src: `${D.name}: ${num(D.kwp, 1)} kW DC design, ${num(D.annual)} kWh/yr (${num(perKwp)} kWh/kWp), hourly production scaled to each size and capped hour by hour at the inverter's output`, design: true };
  }
  const R = Core.SOLAR_REF, y = nbNum(n.inp.yieldKwhKwp) || R.median; return { perKwp: y, yields: R.shape.map((f) => f * y), src: nbNum(n.inp.yieldKwhKwp) ? "entered (Aurora / PVWatts)" : `median of ${R.jobs.length} Solar YYC Aurora designs, 2026 (ASSUMED until an Aurora design exists)` }; }
function nbNpv(flows, r) { return flows.reduce((a, f, t) => a + f / Math.pow(1 + r, t), 0); }

function nbRun(p) {
  const n = nbState(p), I = n.inp, L = nbLoads(n);
  if (!n.f.wsp) throw new Error("Choose the Wire Service Provider for this address in Step 2.");
  if (!Core.engineAvailable(n.f.wsp)) throw new Error(`${n.f.wsp} has no verified tariff engine in this app.`);
  if (!n.f.rate) throw new Error("Choose the expected rate class in Step 2.");
  if (!L.kwh || !L.kw) throw new Error("No electricity use yet. If there is an energy model, enter its kWh in Step 2. If not, enter the floor area and press \"Yes, estimate\" in Step 2 (or enter an electricity intensity in Step 3).");
  const out = { loads: L, notes: [...L.warn] };
  if (n.est && n.est.used && /Claude estimate/.test(L.kwhSrc || "")) out.notes.push(`Usage estimate by Claude (${n.est.at.slice(0, 10)}), not an energy model: ${(n.est.assumptions || []).slice(0, 6).join("; ")}. References: RDH 2011 and 2012 (BC MURBs), BC Hydro 2019.`);
  // EV charging load (ESTIMATED)
  const evK = (+I.evPorts || 0) * (+I.evKw || 0), evE = MDAYS.map((d) => (+I.evPorts || 0) * (+I.evKwhDay || 0) * d);
  const evPk = I.evManaged ? 0 : evK;
  const base = nbProject(n, { kwh: L.kwh, kw: L.kw });
  out.base = base; out.baseCost = nbCost(base); out.site = base.sites[0];
  if (out.site.errors && out.site.errors.length) out.notes.push(...out.site.errors);
  // solar sweep
  const Y = nbYields(n); out.yields = Y;
  const useCap = L.annual / Y.perKwp;
  let roofCap = nbNum(I.maxKwp);
  if (!roofCap && nbNum(nbv(n, "roof_area_m2"))) { try { roofCap = Core.quickSolar({ roofType: I.roofType || "flat_south", area: nbNum(nbv(n, "roof_area_m2")), unit: "m2" }).kwp; out.roofSrc = "ROUGH roof estimate from the roof area (Analyze tab method)"; } catch (e) { roofCap = null; } }
  else if (roofCap) out.roofSrc = "entered";
  const NM0 = Core.provOf(n.f.wsp) && Core.provOf(n.f.wsp).netMetering, bcNoUseCap = isBC(n.f.wsp); out.bcNoUseCap = bcNoUseCap; // BC has no rule tying solar size to annual use (unlike Alberta's Micro-Generation Regulation)
  const cap = bcNoUseCap ? Math.min(roofCap || Infinity, Math.max(useCap * 1.5, NM0 ? NM0.capKwAc * I.dcac * 1.5 : 0)) : Math.min(useCap * 0.98, roofCap || Infinity); out.cap = cap; out.useCap = useCap; out.roofCap = roofCap;
  const sizes = new Set(); for (let i = 1; i <= 10; i++) sizes.add(Math.round(cap * i / 10 * 10) / 10);
  const L150 = Core.SOLAR_METHOD.largeKwAc, NM = Core.provOf(n.f.wsp) && Core.provOf(n.f.wsp).netMetering; out.nm = NM || null;
  if (NM) { for (const ac of [NM.pendingKwAc, NM.capKwAc]) { const k = Math.floor(ac * I.dcac * 10) / 10; if (k < cap) sizes.add(k); } if (NM.nameplate && NM.capKwAc < cap) sizes.add(NM.capKwAc); } // net metering lines (kW AC; and the same kW in DC where 'nameplate' is not defined)
  const PNL = nbPanel(I); out.panel = PNL;
  if (PNL && PNL.kwac > 0) { const k = Math.floor(PNL.kwac * I.dcac * 10) / 10; if (k < cap) sizes.add(k); } // house-panel limit line
  else { const under = Math.floor((L150 - 0.1) * I.dcac * 10) / 10; if (under < cap) sizes.add(under); }
  const fo = C_FO(I), cost = (k) => nbNum(I.perW) ? k * 1000 * nbNum(I.perW) : Core.solarCostEstimate(k);
  out.costSrc = nbNum(I.perW) ? `$${nbNum(I.perW)}/W entered` : (Core.COST_BASIS === "db" && Core.dbSolarPrice ? "Solar YYC hardware database build-up (ASSUMED, internal — excludes electrical upgrades and site work; replace with an estimate)" : "Solar YYC 2026 quote curve (ASSUMED, internal — replace with an estimate)");
  out.sweep = [...sizes].filter((k) => k > 0).sort((a, b) => a - b).map((k) => {
    const kwac = k / I.dcac;
    const Yk = Y.design ? nbYields(n, k, kwac) : Y;
    const R = nbProject(n, { kwh: L.kwh, kw: L.kw, solar: { kwp: k, kwac, yields: Yk.yields, capex: cost(k) } });
    const S = R.sites[0].S && R.sites[0].S.solar; if (!S || S.error) return { kwp: k, kwac, error: S ? S.error : "not valued" };
    const annual = I.basis === "full" ? S.full : S.cautious !== null ? S.cautious : S.full;
    const fin = Core.solarFinance({ annual1: annual, capex: cost(k), ...fo });
    return { kwp: k, kwac, prod: S.info.productionKwh, pctUse: S.info.productionKwh / L.annual, cautious: S.cautious, full: S.full, annual, cost: cost(k), fin, npv: nbNpv(fin.flows, I.discount), irr: fin.irr, payback: fin.payback, large: NM ? kwac > NM.capKwAc + 0.05 : kwac >= L150, dcOver: NM && NM.nameplate ? k > NM.capKwAc + 0.05 && kwac <= NM.capKwAc + 0.05 : false, over: NM ? kwac > NM.pendingKwAc + 0.05 : false,
      overPanel: PNL ? kwac > PNL.kwac + 0.05 : false, brk: PNL ? PNL.brk(kwac) : null };
  });
  const ok = out.sweep.filter((x) => !x.error && !x.overPanel && !(NM && NM.overText && x.large)); out.ppaExcluded = !!(NM && NM.overText) && out.sweep.some((x) => x.large);
  out.bestNpv = ok.length ? ok.reduce((a, b) => (b.npv > a.npv ? b : a)) : null;
  out.bestIrr = ok.filter((x) => x.irr !== null).reduce((a, b) => (!a || b.irr > a.irr ? b : a), null);
  const best = out.bestNpv;
  out.rr = nbRetailRate(n, L, out);
  out.meters = nbMeters(n);

  // Inverter-limited options at the net metering limit (the sizes that need no approval), from the design's hourly production
  const PNL2 = nbPanel(I), modW = nbNum(I.moduleW) || 620, acLim = NM ? NM.capKwAc : null;
  const optVal = (kwp, kwac, rate) => { const Yk = Y.design ? nbYields(n, kwp, kwac) : Y; const R = nbProject(n, { kwh: L.kwh, kw: L.kw, rate, solar: { kwp, kwac, yields: Yk.yields, capex: cost(kwp) } }); const S = R.sites[0].S && R.sites[0].S.solar;
    if (!S || S.error) return null; const annual = I.basis === "full" ? S.full : S.cautious ?? S.full; const fin = Core.solarFinance({ annual1: annual, capex: cost(kwp), ...fo });
    return { kwp, kwac, prod: S.info.productionKwh, annual, cost: cost(kwp), fin, npv: nbNpv(fin.flows, I.discount), irr: fin.irr, payback: fin.payback, base: nbCost(R) + annual, after: nbCost(R) }; };
  const brkAt = (kwac) => PNL2 ? PNL2.brk(kwac) : NB_BRK.find((x) => x >= kwac * 1000 / (600 * Math.sqrt(3)) * 1.25) || null;
  if (acLim) {
    out.opts = [1.0, 1.1, 1.2, 1.3, 1.4, 1.5].map((r) => { const mods = Math.floor(acLim * r * 1000 / modW + 1e-9), kwp = mods * modW / 1000; const v = optVal(kwp, acLim); if (!v) return null;
      const unclipped = Y.design ? nbDesignMonthly(n.design, kwp, null).reduce((a, b) => a + b, 0) : v.prod; return { ...v, ratio: kwp / acLim, mods, clipPct: unclipped ? Math.max(0, 1 - v.prod / unclipped) : 0, brk: brkAt(acLim), dcOver: kwp > acLim + 0.05 }; }).filter(Boolean);
    const want = nbNum(I.recDcac) || I.dcac || 1.3;
    out.rec = out.opts.reduce((a, b) => (Math.abs(b.ratio - want) < Math.abs(a.ratio - want) ? b : a), out.opts[0]);
    const dcMods = Math.floor(acLim * 1000 / modW + 1e-9); const dcSafe = optVal(dcMods * modW / 1000, acLim); if (dcSafe) out.recDc = { ...dcSafe, mods: dcMods, ratio: dcMods * modW / 1000 / acLim, brk: brkAt(acLim) };
    out.modW = modW;
  }
  // The design we built (Step 3) is the recommended system when no net-metering option set made one (Alberta)
  const DS = nbDesign(n);
  if (!out.rec && DS && DS.monthly) { const R = nbProject(n, { kwh: L.kwh, kw: L.kw, solar: { kwp: DS.kwp, kwac: DS.kwac, yields: DS.yields, capex: cost(DS.kwp) } }), S = R.sites[0].S && R.sites[0].S.solar;
    if (S && !S.error) { const annual = I.basis === "full" ? S.full : S.cautious ?? S.full, fin = Core.solarFinance({ annual1: annual, capex: cost(DS.kwp), ...fo });
      out.rec = { kwp: DS.kwp, kwac: DS.kwac, prod: S.info.productionKwh, annual, cost: cost(DS.kwp), fin, npv: nbNpv(fin.flows, I.discount), irr: fin.irr, payback: fin.payback, base: nbCost(R) + annual, after: nbCost(R), ratio: DS.kwp / DS.kwac, mods: DS.panels, brk: brkAt(DS.kwac), design: true };
      out.modW = DS.W; } }
  out.unitsSys = out.rec || best || null;
  try { out.units = nbUnitBills(n, L, out.unitsSys ? { kwp: out.unitsSys.kwp, kwac: out.unitsSys.kwac, cost: out.unitsSys.cost, yields: out.rec && out.rec.design ? DS.yields : null } : null); } catch (e) { out.units = null; }
  // High house-load sensitivity: the worst case for solar savings on a block rate (more kWh in the cheaper block)
  const EUx = nbEndUseSplit(n), hiPct = nbNum(I.loadHighPct);
  if (hiPct && EUx && EUx.total && (out.rec || best)) { const f = hiPct / 100 * EUx.total / L.annual, sys = out.rec || best;
    const kwhH = L.kwh.map((x) => x * f), kwH = L.kw.map((x) => x * f), b0 = nbCost(nbProject(n, { kwh: kwhH, kw: kwH }));
    const Yk = Y.design ? nbYields(n, sys.kwp, sys.kwac) : Y, RH = nbProject(n, { kwh: kwhH, kw: kwH, solar: { kwp: sys.kwp, kwac: sys.kwac, yields: Yk.yields, capex: cost(sys.kwp) } }), S = RH.sites[0].S && RH.sites[0].S.solar;
    const sav = S && !S.error ? (I.basis === "full" ? S.full : S.cautious ?? S.full) : null, fin = sav ? Core.solarFinance({ annual1: sav, capex: cost(sys.kwp), ...fo }) : null;
    out.hiLoad = { pct: hiPct, annual: L.annual * f, peak: Math.max(...kwH), base: b0, sav, payback: fin && fin.payback, irr: fin && fin.irr, npv: fin ? nbNpv(fin.flows, I.discount) : null }; }
  // The same building and recommended system on the other plausible rate code(s), for comparison
  const altRates = n.f.wsp === PENT_WSP ? ["20", "10"].filter((r) => r !== n.f.rate).concat(n.f.rate ? [] : []) : [];
  const recSys = out.rec || (best ? { kwp: best.kwp, kwac: best.kwac } : null);
  if (altRates.length && recSys) out.rcmp = [n.f.rate, ...altRates].map((rc) => { const b0 = nbCost(nbProject(n, { kwh: L.kwh, kw: L.kw, rate: rc })); const v = optVal(recSys.kwp, recSys.kwac, rc);
    const NMm = Core.provOf(n.f.wsp).netMetering, marg = L.kwh.map((k) => NMm.marginal(k, rc, TODAY)), mAvg = marg.reduce((a, m, i) => a + m * L.kwh[i], 0) / L.annual;
    return { rc, label: Core.rateLabel(n.f.wsp, rc), base: b0, perKwh: b0 / L.annual, marg: mAvg, sys: recSys, sav: v ? v.annual : null, after: v ? b0 - v.annual : null, payback: v ? v.payback : null, irr: v ? v.irr : null, npv: v ? v.npv : null }; });
  // battery (ESTIMATED: shaves each month's peak by its kW)
  const batK = +I.batKw || 0, bkw = L.kw.map((x) => Math.max(0, x - batK));
  // scenarios
  const sc = (label, kwh, kw, solar) => { const R = nbProject(n, { kwh, kw, solar }); const S = solar && R.sites[0].S && R.sites[0].S.solar; const sv = S && !S.error ? (I.basis === "full" ? S.full : S.cautious ?? S.full) : 0; return { label, cost: nbCost(R) - sv, R }; };
  const evKwh = L.kwh.map((x, i) => x + evE[i]), evKw = L.kw.map((x) => x + evPk), evBkw = evKw.map((x) => Math.max(0, x - batK));
  const sol = best ? { kwp: best.kwp, kwac: best.kwac, yields: (Y.design ? nbYields(n, best.kwp, best.kwac) : Y).yields, capex: best.cost } : null;
  out.scen = [sc("As built", L.kwh, L.kw)];
  if (sol) out.scen.push(sc(`With solar (${num(best.kwp)} kW DC)`, L.kwh, L.kw, sol));
  if (batK) out.scen.push(sc(`With a ${num(batK)} kW battery`, L.kwh, bkw));
  if (+I.evPorts) out.scen.push(sc(`With ${num(+I.evPorts)} EV chargers${I.evManaged ? " (managed)" : ""}`, evKwh, evKw));
  if (sol && (batK || +I.evPorts)) out.scen.push(sc("Solar + battery + EV charging", evKwh, evBkw, sol));
  out.evRevenue = (+I.evPorts || 0) * (+I.evKwhDay || 0) * 365 * (nbNum(I.evPrice) || 0);
  out.batSavings = batK ? out.baseCost - out.scen.find((x) => /battery/.test(x.label) && !/\+/.test(x.label)).cost : null;
  if (batK && nbNum(I.batCost)) out.batFin = Core.solarFinance({ annual1: out.batSavings, capex: nbNum(I.batCost), ...fo });
  // NOI and value
  if (best) {
    const H = +I.years || 10, s = (+I.ownerShare || 0) / 100, M = +I.multiplier || 0, e = I.esc;
    const yrs = []; let cum = 0;
    for (let t = 1; t <= H; t++) {
      const opex0 = out.baseCost * Math.pow(1 + e, t - 1), sav = best.annual * Math.pow(1 + e, t - 1), tax = best.fin.rows[t - 1] ? best.fin.rows[t - 1].credit + best.fin.rows[t - 1].ccaTax : 0;
      cum += sav * s + tax; yrs.push({ t, opex0, opex1: opex0 - sav, sav, noi: sav * s, tax, cum });
    }
    const last = yrs[H - 1], uplift = last.noi * M, flows = [-best.cost, ...yrs.map((y) => y.noi + y.tax)]; flows[H] += uplift;
    let irr = null; if (flows.slice(1).reduce((a, b) => a + b, 0) > best.cost) { let lo = -0.99, hi = 2; for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (nbNpv(flows, mid) > 0) lo = mid; else hi = mid; } irr = (lo + hi) / 2; }
    const baseNoi = nbNum(I.baseNoi);
    out.val = { H, s, M, yrs, uplift, gain: last.cum + uplift - best.cost, roi: (last.cum + uplift - best.cost) / best.cost, irr, baseNoi,
    };
  }
  return out;
}
/* Average retail cost of electricity for this load, with the work shown: the tariff engine at 2025 and 2026 rates, earlier years
 * back-cast from the published % changes (ESTIMATED), later years projected at low / base / high escalation. */
function nbRetailRate(n, L, out) {
  const wsp = n.f.wsp, rc = n.f.rate, P = Core.provOf(wsp);
  const c26 = out.baseCost, a26 = c26 / L.annual;
  const S = out.site, lines = (S.lines || []).flatMap((b) => b.lines || []);
  const sumBy = (re) => lines.filter((l) => re.test(l.key || "")).reduce((a, l) => a + (l.amount || 0), 0);
  const parts = wsp === PENT_WSP ? [["Basic charge", sumBy(/^pe_basic/)], ["Energy, first 10,000 kWh", sumBy(/^pe_e1/)], ["Energy, next 90,000 kWh", sumBy(/^pe_e2/)], ["Energy, over 100,000 kWh", sumBy(/^pe_e3/)], ["Demand (kVA above 45)", sumBy(/^pe_dem/)], ["Power factor surcharge", sumBy(/^pe_pf/)]] : [];
  const NM = P && P.netMetering, marg = NM ? L.kwh.map((k) => NM.marginal(k, rc, TODAY)) : null;
  const margAvg = marg && marg.every((x) => x !== null) ? marg.reduce((a, m, i) => a + m * L.kwh[i], 0) / L.annual : null;
  let c25 = null; try { const R25 = nbProject(n, { kwh: L.kwh, kw: L.kw, rateDate: Core.dayOf("2025-07-01") }); c25 = nbCost(R25); if (!(c25 > 0) || Math.abs(c25 - c26) < 0.01) c25 = null; } catch (e) { c25 = null; }
  const hist = [];
  if (wsp === PENT_WSP) {
    const y25 = c25 ?? c26 / 1.051, y24 = y25 / 1.054, y23 = y24 / 1.03, y22 = y23 / 1.05;
    hist.push(["2017–2023 (before Oct 2023)", y22, "back-cast: flat for six years, then ÷ 1.05", "ESTIMATED"], ["Oct 2023 – 2024", y23, "back-cast ÷ 1.03", "ESTIMATED"], ["2024", y24, "back-cast ÷ 1.054", "ESTIMATED"],
      ["2025", y25, c25 !== null ? "tariff engine, Bylaw 2014-07 App. 7, 2025 column" : "back-cast ÷ 1.051", c25 !== null ? "CALCULATED" : "ESTIMATED"], ["2026", c26, "tariff engine, Bylaw 2014-07 App. 7, 2026 column", "CALCULATED"]);
  }
  const E = wsp === PENT_WSP ? PE_ESC : { low: 0.02, base: n.inp.esc, high: 0.05 };
  const proj = []; for (let t = 1; t <= 10; t++) proj.push([2026 + t, ...["low", "base", "high"].map((k) => a26 * Math.pow(1 + E[k], t))]);
  const lev = (r, yrs) => { let s = 0; for (let t = 0; t < yrs; t++) s += a26 * Math.pow(1 + r, t); return s / yrs; };
  return { a26, c26, c25, parts, margAvg, marg, hist: hist.map(([y, c, how, tag]) => [y, c, c / L.annual, how, tag]), proj, E, lev10: lev(E.base, 10), lev25: lev(E.base, 25) };
}
function C_FO(I) { const d = Core.SOLAR_METHOD; return { years: d.years, esc: I.esc, degr: nbNum(I.degr) !== null ? nbNum(I.degr) : d.degr, itcRate: d.itcRate, taxRate: nbNum(I.taxRate) !== null ? nbNum(I.taxRate) / 100 : d.taxRate, ccaFirst: d.ccaFirst, ccaRate: d.ccaRate }; }

/* ---------- reading the build package with Claude */
function nbPrompt(name, text, note) {
  const keys = NB_KEYS.map(([k, l, t]) => `"${k}": ${t === "n" ? "number" : "text"} — ${l}`).join("\n");
  return `You are reading a building permit / construction "build package" document for Solar YYC, an Alberta energy consultant. File: ${name}. First decide what the document is: "energy_model" (energy model / energy report), "electrical" (electrical drawings, specifications or load calculation), "structural", "architectural" (architectural drawings, site plan, code analysis) or "other". A combined drawing set can hold several kinds; pick the main one and read every field it shows.${note ? " " + note : ""}
Rules:
- Extract ONLY values printed in the document. Never estimate. Use null when a value is not printed.
- Give numbers as plain numbers in the units named in the field (convert ft² to m² by × 0.0929 and psf to kPa by × 0.04788, and say so in the quote). kWh not MWh (× 1000, say so).
- annual_kwh is whole-building electricity; common_kwh is the common-area / house-meter electricity only if the model breaks it out.
- monthly_kwh / monthly_peak_kw: the energy model's monthly ELECTRICITY use and peak electrical demand, January to December, only if a monthly table is printed; else null.
- monthly_end_uses: if the energy model prints a monthly (or annual) breakdown of energy BY END USE (lighting, receptacles, fans, pumps, elevators, heating, cooling, hot water…), give each end use with its fuel and 12 monthly values in kWh (Jan–Dec; if only an annual figure, spread it in "annual_kwh" instead). Column headers in extracted tables are often out of order: check that the electric end uses add up to the electricity total, and if they fall short, the difference is usually electric space heating — add it as "Electric space heating (by difference)". Else null.
- model_scope / unit_label: say whether an energy model covers the WHOLE building or ONE dwelling unit. HOT2000 / EnerGuide (ERS) house reports model one dwelling each: a duplex, semi-detached, triplex or row house usually has one HOT2000 report per unit. For a single-unit model set model_scope "single_unit" and unit_label to the unit name or civic address printed (e.g. "Unit A", "123A Main St"), and give that unit's ELECTRICITY in annual_kwh (convert GJ × 277.78, say so; do not include natural gas). For a whole-building model set "whole_building". Otherwise "unknown". In a HOT2000 report take the electricity total from the annual energy consumption by fuel (all electric end uses: space heating fans, cooling, ventilation, water heating, base loads) — not the "Total Average Electrical Load" in the base-loads summary. If the report prints monthly electricity by device (lights and appliances, fans, air conditioner…, often in MJ), add the electric devices per month and give them in monthly_kwh (MJ ÷ 3.6).
- For every value give the page (as printed or the PDF page) and a short quote.
Fields:
${keys}
Reply with ONLY this JSON object:
{"document_type": "energy_model|electrical|structural|architectural|other", "fields": {"<field>": {"value": null, "page": null, "quote": null}}, "monthly_kwh": null, "monthly_peak_kw": null, "monthly_end_uses": [{"name": "", "fuel": "electricity|gas|other", "monthly_kwh": null, "annual_kwh": null}], "model_scope": "whole_building|single_unit|unknown", "unit_label": null, "summary": "one sentence on what this document is", "uncertain": ["field: reason"]}
${text ? `\nText of the document:\n"""\n${text.slice(0, 90000)}\n"""` : "\nThe document is attached as images."}`;
}
async function nbPdf(file) {
  await loadScript(PDFJS); await loadScript(PDFJS_W);
  const lib = window.pdfjsLib; if (!lib) throw new Error("The PDF reader did not load.");
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  let text = ""; const scans = []; const n = Math.min(pdf.numPages, 150);
  for (let i = 1; i <= n; i++) { const page = await pdf.getPage(i); const tc = await page.getTextContent(); const t = tc.items.map((x) => x.str + (x.hasEOL ? "\n" : " ")).join("");
    if (t.replace(/\s/g, "").length < 120) scans.push(i); else text += `\n--- ${file.name} page ${i} ---\n` + t; }
  const tiles = [];
  for (const i of scans.slice(0, 6)) { const page = await pdf.getPage(i); const vp0 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: Math.min(3, 2400 / vp0.width) });
    const cv = document.createElement("canvas"); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height); await page.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise;
    tiles.push(...await tilesOf(cv, cv.width, cv.height, `${file.name} — PDF page ${i} of ${pdf.numPages}`, false)); }
  return { text, tiles, pages: pdf.numPages, truncated: pdf.numPages > n, scans: scans.length };
}
async function nbScan(files) {
  const p = project(), n = nbState(p);
  if (!sampleFn) return toast("Reading the build package needs this page open in Claude (claude.ai or the Claude app). You can type the values in Step 2 instead.", "bad");
  const ctl = new AbortController(); st.pending.nbscan = { status: "reading", msg: "Preparing pages…", ctl }; render();
  try {
    sampleLimits = sampleLimits || await sampleFn.limits().catch(() => null);
    const maxImg = (sampleLimits && sampleLimits.images && sampleLimits.images.maxCount) || 0;
    for (const f of files) {
      st.pending.nbscan.msg = `Claude is reading ${f.name} — about a minute per document.`; render();
      let text = "", tiles = [], info = "", kind = null, summary = "";
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) { const r = await nbPdf(f); text = r.text; tiles = r.tiles; info = `${r.pages} pages${r.truncated ? " (first 150 read)" : ""}${r.scans ? `, ${r.scans} scanned page(s)` : ""}`; }
      else if (/^image\//.test(f.type)) tiles = await imageTiles(f);
      const chunks = []; for (let i = 0; i < Math.max(1, text.length); i += 90000) chunks.push(text.slice(i, i + 90000));
      const imgs = maxImg ? tiles.slice(0, maxImg) : [];
      for (let c = 0; c < chunks.length; c++) {
        const note = chunks.length > 1 ? `This is part ${c + 1} of ${chunks.length} of the document's text.` : "";
        const r = await sampleFn.json(nbPrompt(f.name, chunks[c], note), { images: c === 0 && imgs.length ? imgs.map((t) => t.blob) : undefined, modelTier: "complex", signal: ctl.signal });
        if (r && !kind) kind = NB_DOC_KINDS.some(([k]) => k === r.document_type) ? r.document_type : "other";
        if (r && r.summary && !summary) summary = r.summary;
        nbMerge(n, r, f.name, kind || "other", chunks[c]);
      }
      n.docs.push({ name: f.name, kind: kind || "other", summary, scannedAt: new Date().toISOString(), info });
    }
    await saveProject(p); st.pending.nbscan = null; render(); toast("Build package read. Check every value in Step 2 — the source is shown next to each one.");
  } catch (e) { st.pending.nbscan = { status: "error", error: e && e.code ? `Reading failed (${e.code}).` : e.message }; render(); }
}
let nbMcp = null; (async () => { try { nbMcp = await window.claude?.use?.("mcp"); } catch (e) { nbMcp = null; } })();
const GD = "Google Drive";
const GD_READABLE = /pdf|google-apps\.(document|spreadsheet|presentation)|msword|wordprocessingml|spreadsheetml|presentationml|opendocument|image\/(png|jpe?g)/;
function driveId(link) {
  const s = String(link || "").trim();
  const m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(s) || /\/d\/([A-Za-z0-9_-]{10,})/.exec(s) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(s) || /^([A-Za-z0-9_-]{20,})$/.exec(s);
  return m ? m[1] : null;
}
function driveErr(e) {
  const c = e && e.code;
  return c === "server_not_connected" ? "Google Drive is not connected. Add it in claude.ai Settings → Connectors, then try again."
    : c === "needs_reauth" ? "Google Drive needs to be reconnected in claude.ai Settings → Connectors."
    : c === "not_in_manifest" || c === "approval_required" ? "Google Drive access was not allowed for this page. Allow it when Claude asks, or from the page's Permissions menu."
    : c === "selection_required" ? "Choose which Google Drive account to use when Claude asks."
    : c === "tool_error" ? `Google Drive could not open that link: ${e.message || ""}`
    : c === "server_unavailable" ? "Google Drive did not answer. Try again in a minute."
    : (e && e.message) || "Reading from Google Drive failed.";
}
async function driveList(folderId, depth, out) {
  let token = null;
  do {
    const r = await nbMcp.callTool(GD, "search_files", { query: `parentId = '${folderId}'`, pageSize: 100, excludeContentSnippets: true, ...(token ? { pageToken: token } : {}) });
    const pl = r.payload || {}; token = pl.nextPageToken || null;
    for (const f of pl.files || []) {
      if (f.mimeType === "application/vnd.google-apps.folder") { if (depth < 3) await driveList(f.id, depth + 1, out); }
      else out.push(f);
      if (out.length >= 40) return out;
    }
  } while (token);
  return out;
}
async function nbScanDrive(link) {
  const p = project(), n = nbState(p);
  if (!sampleFn) return toast("Reading documents needs this page open in Claude.", "bad");
  if (!nbMcp) return toast("Reading from Google Drive needs this page open in Claude, with the Google Drive connector added.", "bad");
  const id = driveId(link); if (!id) return toast("That doesn't look like a Google Drive link. Paste the folder's or file's share link.", "bad");
  n.driveLink = link; const ctl = new AbortController(); st.pending.nbscan = { status: "reading", msg: "Opening the Google Drive link…", ctl }; render();
  try {
    const meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: id, excludeContentSnippets: true })).payload || {};
    const files = meta.mimeType === "application/vnd.google-apps.folder" ? await driveList(id, 0, []) : [meta];
    const read = files.filter((f) => GD_READABLE.test(f.mimeType || "")), skipped = files.filter((f) => !read.includes(f));
    if (!read.length) throw new Error(files.length ? `None of the ${files.length} file(s) in that folder can be read (supported: PDF, Google Docs/Sheets/Slides, Word, Excel, PowerPoint, PNG, JPEG).` : "That folder is empty, or this account can't see its files.");
    const reread = (d) => d.kind === "energy_model" && !(n.models || []).some((m) => m.file === d.name) && /hot\s*2000|energuide|house|dwelling|unit|semi|duplex/i.test(`${d.name} ${d.summary || ""}`);
    const done = new Set(n.docs.filter((d) => d.driveId && !reread(d)).map((d) => d.driveId + "|" + d.modified));
    let k = 0;
    for (const f of read) {
      k++; if (done.has(f.id + "|" + f.modifiedTime)) continue;
      n.docs = n.docs.filter((d) => d.driveId !== f.id); // a re-read replaces the earlier entry
      st.pending.nbscan.msg = `Reading ${f.title} (${k} of ${read.length}) from Google Drive…`; render();
      const c = (await nbMcp.callTool(GD, "read_file_content", { fileId: f.id }, { signal: ctl.signal })).payload || {};
      const text = typeof c === "string" ? c : c.fileContent || "";
      if (!text.trim()) { n.docs.push({ name: f.title, kind: "other", driveId: f.id, modified: f.modifiedTime, scannedAt: new Date().toISOString(), info: "no readable text", summary: "" }); continue; }
      let kind = null, summary = "";
      for (let i = 0; i < text.length; i += 90000) {
        const chunks = Math.ceil(text.length / 90000), note = chunks > 1 ? `This is part ${i / 90000 + 1} of ${chunks} of the document's text.` : "";
        const r = await sampleFn.json(nbPrompt(f.title, text.slice(i, i + 90000), note), { modelTier: "complex", signal: ctl.signal });
        if (r && !kind) kind = NB_DOC_KINDS.some(([x]) => x === r.document_type) ? r.document_type : "other";
        if (r && r.summary && !summary) summary = r.summary;
        nbMerge(n, r, f.title, kind || "other", text.slice(i, i + 90000));
      }
      n.docs.push({ name: f.title, kind: kind || "other", summary, driveId: f.id, modified: f.modifiedTime, scannedAt: new Date().toISOString(), info: "from Google Drive" });
    }
    if (skipped.length) n.conflicts.push(`Not read from Drive (file type not supported): ${skipped.map((f) => f.title).slice(0, 10).join(", ")}${skipped.length > 10 ? "…" : ""}`);
    await saveProject(p); st.pending.nbscan = null; render(); toast(`Read ${read.length} document(s) from Google Drive.`);
  } catch (e) { st.pending.nbscan = { status: "error", error: e && e.code === "cancelled" ? "Stopped." : driveErr(e) }; render(); }
}
function nbMerge(n, r, file, kind, text) {
  if (!r || typeof r !== "object") return;
  const sw = String((r.fields && r.fields.model_software && r.fields.model_software.value) || "");
  // A HOT2000 / EnerGuide house report models one dwelling, whatever the reply says; so does any later chunk of a file already kept as a unit model
  if (kind === "energy_model" && r.model_scope !== "whole_building" && text && /hot\s*2000|energuide|house type\s*:?\s*(double|semi|duplex|row|attached)/i.test(text)) r.model_scope = "single_unit";
  const unitModel = kind === "energy_model" && (r.model_scope === "single_unit" || /hot\s*2000|energuide/i.test(sw) || (n.models || []).some((m) => m.file === file));
  if (unitModel && !r.unit_label) r.unit_label = nbUnitGuess(file);
  if (unitModel) nbUnitModelAdd(n, r, file, sw);
  for (const [k] of NB_KEYS) {
    const x = r.fields && r.fields[k]; if (!x || x.value === null || x.value === undefined || x.value === "") continue;
    if (unitModel && /^(annual_kwh|common_kwh|peak_kw|eui_kwh_m2|annual_gas_gj|model_software)$/.test(k)) continue; // per-unit figures are summed in nbUnitModels, not merged
    const cur = n.ex[k]; const v = { value: x.value, src: `${file}${x.page ? ", p. " + x.page : ""}`, quote: x.quote || "", kind };
    if (!cur) n.ex[k] = v;
    else if (String(cur.value) !== String(x.value)) {
      const prefer = (k.match(/kwh|peak|gas|eui|standard|heating|cooling|dhw|model/) && kind === "energy_model") || (k.match(/service|transformer|demand|connected|ev_|generator|provisions/) && kind === "electrical") || (k.match(/load_kpa/) && kind === "structural");
      n.conflicts.push(`${NB_KEYS.find((f) => f[0] === k)[1]}: ${cur.value} (${cur.src}) vs ${x.value} (${v.src})${prefer ? " — using the " + kind.replace("_", " ") : ""}`);
      if (prefer) n.ex[k] = v;
    }
  }
  const take = (arr, key) => { if (Array.isArray(arr) && arr.length === 12 && arr.every((x) => x !== null && !isNaN(+x)) && (kind === "energy_model" || !n[key].some((x) => x !== null))) n[key] = arr.map(Number); };
  if (!unitModel) { take(r.monthly_kwh, "monthlyKwh"); take(r.monthly_peak_kw, "monthlyKw"); }
  if (kind === "energy_model" && !unitModel && !n.endUses && Array.isArray(r.monthly_end_uses)) {
    const rows = r.monthly_end_uses.filter((u) => u && u.name && /elec/i.test(u.fuel || "electricity")).map((u) => {
      const m = Array.isArray(u.monthly_kwh) && u.monthly_kwh.length === 12 && u.monthly_kwh.every((x) => !isNaN(+x)) ? u.monthly_kwh.map(Number) : +u.annual_kwh > 0 ? MDAYS.map((d) => +u.annual_kwh * d / 365) : null;
      return m ? { name: String(u.name), monthly: m, share: nbEuDef(u.name)[1] } : null; }).filter(Boolean);
    if (rows.length) n.endUses = { rows, src: `${file} (end-use table, read by Claude)`, notes: [] };
  }
  (r.uncertain || []).forEach((u) => n.conflicts.push(`Check: ${u} (${file})`));
}

/* ---------- views */
function nbChoice(sel) {
  return `<fieldset class="atype"><legend>Assessment type *</legend>${Object.entries(ATYPES).map(([k, v]) => `<label class="achoice"><input type="radio" name="np_type" value="${k}" ${k === sel ? "checked" : ""}> <b>${v.label}</b><span class="fine">${v.lead}</span></label>`).join("")}</fieldset>`;
}
function vNewBuild() {
  const p = project(), n = nbState(p), I = n.inp, sc = st.pending.nbscan, L = nbLoads(n);
  const [wh, whWhy] = nbWspHint(n), wsp = n.f.wsp || "", bundled = !!(Core.provOf(wsp) && Core.provOf(wsp).bundled);
  const [rh, rhWhy] = wsp && L.peak ? nbRateHint(wsp, L.peak, I.pf, L.kwh, nbDwellings(n)) : [null, ""];
  const fld = ([k, l, t]) => { const ex = n.ex[k], v = nbv(n, k); return `<tr><td>${esc(l)}</td><td><input data-nbf="${k}" value="${esc(v ?? "")}" ${t === "n" ? 'inputmode="decimal"' : ""}></td>
    <td class="fine">${n.f[k] !== undefined && n.f[k] !== "" && n.f[k] !== null ? "entered by hand" : ex ? `${esc(ex.src)}${ex.quote ? ` — “${esc(String(ex.quote).slice(0, 120))}”` : ""}` : "—"}</td></tr>`; };
  const svc = nbNum(nbv(n, "service_amps")) && nbNum(nbv(n, "service_voltage")) ? nbNum(nbv(n, "service_amps")) * nbNum(nbv(n, "service_voltage")) * ((nbNum(nbv(n, "service_phases")) || 3) === 3 ? Math.sqrt(3) : 1) / 1000 : null;
  const inp = (k, label, extra = "", fine = "") => `<label>${label}<input data-nbi="${k}" value="${esc(I[k] ?? "")}" ${extra}>${fine ? `<span class="fine">${fine}</span>` : ""}</label>`;
  const res = st.pending.nbres && st.pending.nbres.pid === p.id ? st.pending.nbres : null;
  return `<div class="panel"><h2>New build assessment — ${esc(p.name)}</h2><label class="inline">Assessment type <select id="p_type">${Object.entries(ATYPES).map(([k, v]) => `<option value="${k}" ${k === atype(p) ? "selected" : ""}>${v.label}</option>`).join("")}</select></label>
    <p class="lead">Estimated utility costs as built, then with solar, a battery and EV charging, and what solar adds to net operating income and building value. The build package is the source of truth: every value below shows where it came from.</p></div>
  ${nbQuickPanel(p, n)}
  <details class="panel"><summary><b>Project details, documents and assumptions</b> <span class="fine">— optional: check or change anything the quote used</span></summary>
  ${companyPanel(p)}
  <div class="panel hufstep"><h3>Step 1 — Upload the build package</h3>
    <p class="fine">Upload whatever the project has — drawings, specifications, an energy model report, a load calculation, a site plan. Claude works out what each document is and reads what it needs. An energy model is not required: without one, electricity use and peak come from the floor area and the electrical load calculation (labelled ASSUMED). PDFs or photos, several at once. Files go to Claude on your account to be read and are not stored in this app.</p>
    ${sampleFn ? `<div class="formgrid"><label class="filebtn">Upload your documents here<input type="file" id="nb_files" multiple accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"></label>
      <label>Or paste a Google Drive link (a folder with all the documents, or one file)<input id="nb_drive" placeholder="https://drive.google.com/drive/folders/…" value="${esc(n.driveLink || "")}"></label></div>
      <div class="row gap"><button class="ghost" data-nb="drive">Read the Drive folder</button><span class="fine">Uses your Google Drive connector in Claude; subfolders are read too (up to 40 files).</span></div>`
      : `<p class="notice warn">Reading documents works when the analyzer is open in Claude. You can type the values in Step 2.</p>`}
    ${sc && sc.status === "reading" ? `<div class="notice">${esc(sc.msg)} <button class="small ghost" data-nb="stop">Stop</button></div>` : sc && sc.status === "error" ? `<div class="notice bad">${esc(sc.error)}</div>` : ""}
    ${n.docs.length ? `<ul class="files">${n.docs.map((d) => `<li><b>${esc(d.name)}</b> — read as: ${esc((NB_DOC_KINDS.find((x) => x[0] === d.kind) || [0, d.kind])[1])}${d.info ? ", " + esc(d.info) : ""}${d.summary ? ` — ${esc(d.summary)}` : ""}, read ${esc(d.scannedAt.slice(0, 10))}</li>`).join("")}</ul>` : "<p class='empty'>No documents read yet.</p>"}
    ${n.conflicts.length ? `<details open><summary>Values to check (${n.conflicts.length})</summary><ul>${n.conflicts.map((c) => `<li class="fine">${esc(c)}</li>`).join("")}</ul></details>` : ""}</div>
  <div class="panel"><h3>Step 2 — Building details (from the build package — check each)</h3>
    <div class="formgrid three"><label>Wire Service Provider for this address *<select id="nb_wsp">${wspOpts(wsp, true)}</select><span class="fine">${wh ? `Suggested: ${esc(wh)} (${esc(whWhy)}). Confirm with the utility.` : esc(whWhy)}</span></label>
      <label>Expected rate class *<select id="nb_rate"><option value="">(choose)</option>${wsp && Core.engineAvailable(wsp) ? Core.ratesFor(wsp).map((r) => `<option value="${r}" ${r === n.f.rate ? "selected" : ""}>${esc(Core.rateLabel(wsp, r))}</option>`).join("") : ""}</select><span class="fine">${rh ? `Suggested: ${esc(rh)} (${esc(rhWhy)}). The utility assigns the rate.` : ""}</span></label>
      <label>Electrical service (CALCULATED)<input value="${svc ? Math.round(svc) + " kVA" : ""}" disabled><span class="fine">amps × volts${(nbNum(nbv(n, "service_phases")) || 3) === 3 ? " × √3" : ""} ÷ 1000</span></label>
      <label>What load are we assessing?<select data-nbi="scope"><option value="common" ${I.scope !== "whole" ? "selected" : ""}>Common load only (house meter) — usual</option><option value="whole" ${I.scope === "whole" ? "selected" : ""}>Whole building</option></select><span class="fine">Suites and commercial units on their own meters are left out of a common-load assessment.</span></label></div>
    ${nbEstPanel(n)}
    ${nbUnitsPanel(n)}
    ${NB_FIELDS.map(([g, fs]) => `<h4>${esc(g)}</h4><div class="tablewrap"><table class="nbf"><thead><tr><th>Item</th><th>Value</th><th>Source</th></tr></thead><tbody>${fs.map(fld).join("")}</tbody></table></div>`).join("")}
    <h4>Monthly electricity from the energy model</h4><div class="tablewrap"><table><thead><tr><th></th>${MONTHS.map((m) => `<th>${m}</th>`).join("")}</tr></thead><tbody>
      <tr><td>kWh</td>${n.monthlyKwh.map((v, i) => `<td><input data-nbm="kwh" data-i="${i}" value="${v ?? ""}" inputmode="decimal" style="width:6em"></td>`).join("")}</tr>
      <tr><td>Peak kW</td>${n.monthlyKw.map((v, i) => `<td><input data-nbm="kw" data-i="${i}" value="${v ?? ""}" inputmode="decimal" style="width:6em"></td>`).join("")}</tr></tbody></table></div>
    ${nbEuPanel(n)}
    <p class="fine">Used for the bill (${L.common ? "common load" : "whole building"}): ${L.kwh ? `${num(L.annual)} kWh/yr (${esc(L.kwhSrc)}); peak ${num(L.peak)} kW (${esc(L.kwSrc)}).` : "enter the annual or monthly kWh and the peak kW, or let Claude estimate them."}</p>
    ${L.warn.map((w) => `<p class="notice warn">${esc(w)}</p>`).join("")}
    <div class="row gap"><button class="primary" data-nb="save">Save details</button></div></div>
  <div class="panel"><h3>Step 3 — Assumptions</h3><p class="fine">Yellow items are ASSUMED until a person confirms them; each one goes into the fine print.</p>
    <h4>Electricity use when there is no energy model</h4><div class="formgrid four">${inp("elecIntensity", "Electricity intensity kWh/m²·yr", 'inputmode="decimal"', "only used when the package has no energy model or EUI; from a similar building")}</div>
    <h4>Bill</h4><div class="formgrid four">${bundled ? `<p class="fine">${esc(wsp)} sells electricity at one bundled City rate (energy, delivery and transmission together), so there is no retail energy rate or municipal fee to enter. Rates: Fees and Charges Bylaw 2014-07, Appendix 7 (2026 column).</p>` : inp("retail", "Retail energy rate $/kWh", 'inputmode="decimal"', "ASSUMED 8–10¢ market range (02 Method) until a contract exists")}${inp("pf", "Power factor", 'inputmode="decimal"', pfNote(wsp))}
      ${bundled ? "" : wsp === "ENMAX Power" ? inp("lafPct", "Calgary LAF % of delivery", 'inputmode="decimal"', "from a Calgary bill") + inp("lafEnergy", "LAF energy $/kWh", 'inputmode="decimal"') : inp("munPct", "Municipal fee % (franchise + Rider A-1)", 'inputmode="decimal"', "from the provider's municipal rider table")}
      ${inp("esc", "Utility cost escalation /yr", 'inputmode="decimal"', wsp === PENT_WSP ? `Penticton default ${PE_ESC.base} (ESTIMATED from the City's and FortisBC's published increases; low ${PE_ESC.low}, high ${PE_ESC.high}) — the working is in the results under "Average retail cost". Alberta default 0.025 (02 Method).` : "02 default 0.025")}</div>
    <h4>Solar</h4><div class="formgrid four">${inp("perW", "Installed price $/W DC", 'inputmode="decimal"', "from Taylor or estimating; blank = 2026 quote curve (ASSUMED)")}${inp("dcac", "DC/AC ratio", 'inputmode="decimal"')}${inp("yieldKwhKwp", "Specific yield kWh/kWp", 'inputmode="decimal"', `blank = ${num(Core.SOLAR_REF.median)} (Solar YYC Aurora median)`)}${inp("maxKwp", "Most solar the roof holds (kW DC)", 'inputmode="decimal"', "blank = rough estimate from roof area")}
      ${inp("discount", "Discount rate for NPV", 'inputmode="decimal"', "ASSUMED 0.06")}${inp("degr", "Module degradation /yr", 'inputmode="decimal"', `blank = ${Core.SOLAR_METHOD.degr} (02 Method); 0.004 = the 0.4%/yr panel warranty`)}${inp("taxRate", "Tax rate %", 'inputmode="decimal"', "blank = 23% (02)")}
      <label>Savings basis<select data-nbi="basis"><option value="cautious" ${I.basis !== "full" ? "selected" : ""}>Cautious (every kWh at the energy rate)</option><option value="full" ${I.basis === "full" ? "selected" : ""}>Full (on-site kWh at the full per-kWh value)</option></select></label></div>
    ${nbDesignPanel(n)}
    <h4>Assessment assumptions and insights</h4><label>One per line. They appear in the results, the building summary workbook and the customer proposal.<textarea data-nbt="insights" rows="8">${esc(I.insights ?? "")}</textarea></label>
    <h4>House panel the solar connects to (load side)</h4><p class="fine">From the single-line diagram and panel schedule. The limit uses CEC 2024 Rule 64-112(4), which BC adopted without changes (BC Electrical Code 2024, Mar 4, 2025): breakers feeding the bus may total 120% of its rating (125% in a dwelling unit), with the solar breaker at the far end from the feed. Larger systems need a supply-side connection, a bigger bus, or a current-limiting system (64-112(4)(g)) — an electrical engineer's call.</p>
    <div class="formgrid four"><label>Panel<input data-nbt="panelName" value="${esc(I.panelName ?? "")}" placeholder="e.g. PP-H0"></label>${inp("panelBusA", "Bus rating (A)", 'inputmode="decimal"')}${inp("panelMainA", "Main / feed breaker (A)", 'inputmode="decimal"')}${inp("panelV", "Voltage, line-to-line (V)", 'inputmode="decimal"', "blank = 600")}${inp("panelPh", "Phases", 'inputmode="decimal"', "blank = 3")}
      <label>Spare breaker spaces<input data-nbt="panelSpare" value="${esc(I.panelSpare ?? "")}" placeholder="from the panel schedule"></label><label class="check"><input type="checkbox" data-nbi="panelDwelling" ${I.panelDwelling ? "checked" : ""}> Panel is inside a dwelling unit (125%)</label></div>
    ${(() => { const P = nbPanel(I); return P ? `<p class="fine"><b>Most solar on ${esc(P.name)}: ${num(P.kwac, 1)} kW AC</b> — ${esc(P.formula)}.${P.spare ? ` Spare spaces: ${esc(P.spare)}.` : " Spare breaker spaces: not known — get the panel schedule or shop drawing."}</p>` : ""; })()}
    <h4>Battery and EV charging (ESTIMATED from monthly peaks)</h4><div class="formgrid four">${inp("batKw", "Battery power kW", 'inputmode="decimal"')}${inp("batKwh", "Battery energy kWh", 'inputmode="decimal"')}${inp("batCost", "Battery installed cost $", 'inputmode="decimal"', "quote needed")}
      ${inp("evPorts", "EV charging ports", 'inputmode="decimal"')}${inp("evKw", "kW per port", 'inputmode="decimal"')}${inp("evKwhDay", "kWh per port per day", 'inputmode="decimal"', "ASSUMED 15")}${inp("evPrice", "Charging fee to drivers $/kWh", 'inputmode="decimal"', "blank = no revenue")}
      <label class="check"><input type="checkbox" data-nbi="evManaged" ${I.evManaged ? "checked" : ""}> Load-managed chargers (do not add to the building peak)</label></div>
    <h4>Investment view</h4><div class="formgrid four">${inp("ownerShare", "Share of utilities paid by the owner %", 'inputmode="decimal"', "100 if the owner pays; lower if tenants pay their own")}${inp("multiplier", "NOI multiplier (value ÷ NOI)", 'inputmode="decimal"', `the developer's; ${I.multiplier ? "= cap rate " + (100 / I.multiplier).toFixed(1) + "%" : ""}`)}${inp("years", "Horizon (years)", 'inputmode="decimal"')}${inp("baseNoi", "Building NOI before solar, year 1 $ (optional)", 'inputmode="decimal"')}</div>
    <div class="row gap"><button class="primary" data-nb="run">Save and calculate</button></div></div></details>
  ${res ? (res.error ? `<div class="panel"><p class="notice bad">${esc(res.error)}</p></div>` : `<details class="panel"><summary><b>Full analysis</b> <span class="fine">— bills, solar sizes, cash flow and sources</span></summary>${nbResults(p, n, res.out)}</details>` + nbPropPanel(p, res.out)) : ""}`;
}
function nbResults(p, n, o) {
  const I = n.inp, money0 = (x) => money(Math.round(x)), b = o.bestNpv, S = o.site;
  const lines = (S.lines || []).map((bl) => ({ period: bl.period, total: bl.lines.reduce((a, l) => a + (l.amount || 0), 0), energy: bl.lines.filter((l) => /retail|kwh/i.test(l.group + l.basis)).reduce((a, l) => a + (l.amount || 0), 0) }));
  const tot = lines.reduce((a, x) => a + x.total, 0);
  const cls = (S.classify || []).reduce((m, c) => { const t = /Demand|Fixed/.test(c.type) ? "demand" : "energy"; m[t] += c.amount || 0; return m; }, { energy: 0, demand: 0 });
  const unknown = (S.classify || []).filter((c) => c.unknown && !c.amount).map((c) => c.component);
  const sweep = o.sweep.map((x) => x.error ? `<tr><td class="num">${num(x.kwp, 1)}</td><td colspan="${o.panel ? 10 : 9}">${esc(x.error)}</td></tr>` : `<tr class="${x === b ? "best" : ""}"><td class="num">${num(x.kwp, 1)}</td><td class="num">${num(x.kwac, 1)}${o.nm ? (x.large ? ` <span class="pill bad">&gt;${o.nm.capKwAc}: ${o.nm.overText ? "PPA" : "approval"}</span>` : x.over ? ` <span class="pill warn">&gt;${o.nm.pendingKwAc}</span>` : x.dcOver ? ` <span class="pill warn">DC &gt;${o.nm.capKwAc}: confirm</span>` : "") : x.large ? ' <span class="pill warn">≥150</span>' : ""}${x.overPanel ? ' <span class="pill bad">over panel</span>' : ""}</td>${o.panel ? `<td class="num">${x.brk ? x.brk + " A" : "—"}</td>` : ""}<td class="num">${num(x.prod)}</td><td class="num">${Math.round(x.pctUse * 100)}%</td>
    <td class="num">${money0(x.annual)}</td><td class="num">${money0(x.cost)}</td><td class="num">${money0(x.cost - x.fin.credit)}</td><td class="num">${x.payback ? x.payback.toFixed(1) : "—"}</td><td class="num">${x.irr !== null ? (x.irr * 100).toFixed(1) + "%" : "—"}</td><td class="num">${money0(x.npv)}</td></tr>`).join("");
  const v = o.val;
  const fine = [`Energy use and peak: ${o.loads.kwhSrc}; ${o.loads.kwSrc}.`, `Bill: ${n.f.wsp} ${Core.rateLabel(n.f.wsp, n.f.rate)} at the tariff in effect today; ${o.nm ? "the City's bundled rate (no separate retailer)" : `retail energy ${(I.retail * 100).toFixed(2)}¢/kWh (ASSUMED unless from a contract)`}; power factor ${I.pf} — ${pfNote(n.f.wsp)}`,
    `Escalation: ${(I.esc * 100).toFixed(1)}%/yr on utility costs and savings${n.f.wsp === PENT_WSP ? ` — ${PE_ESC.why}` : " (02 Method default for Alberta)."}`,
    ...(o.panel ? [`House panel: ${o.panel.name} — ${o.panel.formula} (CEC 2024 Rule 64-112(4), BC Electrical Code 2024). Sizes above that need a supply-side connection, a larger bus or a current-limiting system. Breaker sizes are the next standard size at 125% of inverter current. Spare spaces: ${o.panel.spare || "not known"}.`] : []),
    `Solar production: ${num(o.yields.perKwp)} kWh/kWp — ${o.yields.src}, monthly shape from the same designs; DC/AC ${I.dcac}. Cost: ${o.costSrc}.`, `Savings basis: ${I.basis === "full" ? "full (on-site kWh at the full per-kWh value)" : "cautious (every kWh at the energy rate)"}; demand and daily charges are held fixed for solar.`,
    `Tax: ${Core.SOLAR_METHOD.itcRate * 100}% refundable Clean Technology ITC (solar and fixed-location storage are eligible property); CCA ${Core.SOLAR_METHOD.ccaFirst * 100}% of cost after the credit in year 1, then ${Core.SOLAR_METHOD.ccaRate * 100}%, at ${((nbNum(I.taxRate) ?? Core.SOLAR_METHOD.taxRate * 100))}% tax — Bill C-15 (2026) may allow a larger first-year deduction; confirm with the tax advisor.`,
    o.nm ? `Exports: net metering at the account's own rate code — a surplus kWh is worth the price of the account's last kWh that month (${o.nm.rule}). ${o.nm.overText ? `Sizes ${o.nm.overText}; their exports are still valued here at the net metering rate, which overstates them until a PPA rate is known.${o.nm.nameplate ? ` "Nameplate capacity" is not defined as AC or DC: the City's application form asks for kW AC, but a DC array above ${o.nm.capKwAc} kW ("DC > ${o.nm.capKwAc}: confirm") should be confirmed in writing with the Manager of Energy & Environment before it is proposed.` : ""}` : `Over ${o.nm.capKwAc} kW AC needs the utility's written approval${o.nm.pendingKwAc < o.nm.capKwAc ? `; a proposal would end the retail-rate credit over ${o.nm.pendingKwAc} kW AC` : ""}.`} ${o.bcNoUseCap ? "BC has no rule limiting production to the building's yearly use, so larger sizes are tested; production above the yearly use is credited, and the City's rules don't say whether unused credits carry forward or are paid out." : "Each size's production stays below the building's yearly use."}`
      : `Exports: under 150 kW AC they earn the retail energy rate (Micro-Generation Regulation s.7(5)); at 150 kW AC and above, pool price. Each size's production stays below the building's yearly use, as the regulation requires.`,
    `Battery and EV charging: ESTIMATED from monthly peaks — the battery is assumed to cut every month's peak by its full kW; unmanaged chargers add every port's kW to the peak. Needs 15-minute data or a load simulation before a decision.`,
    `Value: the developer's NOI multiplier (${I.multiplier}); Solar YYC does not appraise buildings.`, ...unknown.map((u) => `Not priced: ${u}.`), ...o.notes];
  const U = o.units, bu = o.unitsSys, unitsHtml = U ? `<div class="panel"><h3>By dwelling — ${U.length} meters</h3><p class="fine">Each unit is billed on its own meter. ${bu ? `Solar (${num(bu.kwp, 1)} kW DC${bu.design ? ", the design in Step 3" : ", the best-return size"}) is split by each unit's yearly use.` : ""}</p>
    <div class="tablewrap"><table><thead><tr><th>Unit</th><th class="num">kWh/yr</th><th class="num">Bill a year without solar</th>${bu ? `<th class="num">Solar kW DC</th><th class="num">Solar kWh/yr</th><th class="num">Bill a year with solar</th>` : ""}</tr></thead><tbody>
    ${U.map((u) => `<tr><td>${esc(u.label)}</td><td class="num">${num(u.annual)}</td><td class="num">${money0(u.base)}</td>${bu ? `<td class="num">${num(u.kwp, 2)}</td><td class="num">${num(u.prod)}</td><td class="num">${u.after !== null ? money0(u.after) : "—"}</td>` : ""}</tr>`).join("")}
    <tr><td><b>Total</b></td><td class="num"><b>${num(U.reduce((a, u) => a + u.annual, 0))}</b></td><td class="num"><b>${money0(U.reduce((a, u) => a + u.base, 0))}</b></td>${bu ? `<td class="num"><b>${num(bu.kwp, 1)}</b></td><td class="num"><b>${num(U.reduce((a, u) => a + (u.prod || 0), 0))}</b></td><td class="num"><b>${money0(U.reduce((a, u) => a + (u.after || 0), 0))}</b></td>` : ""}</tr></tbody></table></div></div>` : "";
  return `${unitsHtml}<div class="panel"><h3>As built: estimated utility costs</h3>
    ${o.loads.common ? `<p class="fine">Common (house-meter) load only — suites and separately metered units are not included.</p>` : ""}<div class="kp"><div><span>Electricity a year${o.loads.common ? " (common load)" : ""}</span><b>${num(o.loads.annual)} kWh</b></div><div><span>Peak demand</span><b>${num(o.loads.peak)} kW</b></div><div><span>Annual electricity cost (before GST)</span><b>${money0(o.baseCost)}</b><span class="fine">${(o.baseCost / o.loads.annual * 100).toFixed(1)}¢ per kWh all-in</span></div></div>
    <p>Per-kWh charges (energy and per-kWh delivery): <b>${money0(cls.energy)}</b> · demand and daily charges: <b>${money0(cls.demand)}</b> a year. Solar lowers the first; managing the peak lowers the second.</p>
    <div class="tablewrap"><table><thead><tr><th>Month</th><th class="num">kWh</th><th class="num">Peak kW</th><th class="num">Bill</th></tr></thead><tbody>${lines.map((x, i) => `<tr><td>${MONTHS[i] || esc(x.period)}</td><td class="num">${num(o.loads.kwh[i])}</td><td class="num">${num(o.loads.kw[i])}</td><td class="num">${money0(x.total)}</td></tr>`).join("")}<tr class="tot"><td>Year</td><td class="num">${num(o.loads.annual)}</td><td></td><td class="num">${money0(tot)}</td></tr></tbody></table></div></div>
  <div class="panel"><h3>Solar size for the best return</h3>
    <p>Largest size tested: <b>${num(o.cap, 1)} kW DC</b> — ${o.roofCap && o.roofCap < o.useCap ? `what the roof holds (${esc(o.roofSrc)})` : o.bcNoUseCap ? "1.5 × the size whose production equals the building's yearly use (BC has no annual-use limit; the panel and net metering limits apply)" : "the size whose production equals the building's yearly use (the regulation's limit)"}.</p>
    ${o.ppaExcluded ? `<p class="fine">Sizes marked PPA are left out of the best-return pick: their export rate would be negotiated with Council, so their value here is not reliable.</p>` : ""}
    ${b ? `<p class="box">Best return: <b>${num(b.kwp, 1)} kW DC</b> (${num(b.kwac, 1)} kW AC) — ${num(b.prod)} kWh a year, ${Math.round(b.pctUse * 100)}% of the building's use, about <b>${money0(b.annual)}</b> saved in year 1, ${b.irr !== null ? `${(b.irr * 100).toFixed(1)}% IRR` : ""}, NPV ${money0(b.npv)} at ${(I.discount * 100).toFixed(0)}%.${o.bestIrr && o.bestIrr !== b ? ` The highest IRR is at ${num(o.bestIrr.kwp, 1)} kW (${(o.bestIrr.irr * 100).toFixed(1)}%): smaller systems earn more per dollar, larger ones earn more dollars.` : ""}</p>` : ""}
    <div class="tablewrap"><table><thead><tr><th class="num">kW DC</th><th class="num">kW AC</th>${o.panel ? `<th class="num">Solar breaker</th>` : ""}<th class="num">kWh/yr</th><th class="num">% of use</th><th class="num">Year-1 savings</th><th class="num">Installed cost</th><th class="num">After 30% ITC</th><th class="num">Simple payback (yrs)</th><th class="num">IRR (25 yr)</th><th class="num">NPV</th></tr></thead><tbody>${sweep}</tbody></table></div></div>
  <div class="panel"><h3>Utility costs with solar, a battery and EV charging</h3>
    <div class="tablewrap"><table><thead><tr><th>Scenario</th><th class="num">Annual electricity cost</th><th class="num">Change vs as built</th></tr></thead><tbody>${o.scen.map((x) => `<tr><td>${esc(x.label)}</td><td class="num">${money0(x.cost)}</td><td class="num">${x === o.scen[0] ? "—" : money0(x.cost - o.baseCost)}</td></tr>`).join("")}</tbody></table></div>
    ${o.evRevenue ? `<p>EV charging fees at $${nbNum(I.evPrice)}/kWh would bring in about ${money0(o.evRevenue)} a year.</p>` : ""}
    ${o.batSavings !== null ? `<p>Battery: about ${money0(o.batSavings)} a year from lower demand charges (ESTIMATED)${o.batFin ? `; simple payback ${o.batFin.payback ? o.batFin.payback.toFixed(1) : "—"} years, IRR ${o.batFin.irr !== null ? (o.batFin.irr * 100).toFixed(1) + "%" : "below zero"}` : " — enter its installed cost for a payback"}.</p>` : ""}
    <h4>What each one does</h4><ul>
      ${o.nm ? `<li><b>Solar</b> replaces kWh the house account would buy at its rate code's price for the last kWh each month (the City's rate is bundled: energy, delivery and transmission in one price). Under net metering, surplus kWh are credited at the same rate. ${o.nm.overText ? `Up to ${o.nm.capKwAc} kW keeps the net metering rate with a standard application; ${o.nm.overText}.` : `Up to ${o.nm.pendingKwAc} kW AC is the safe size while the proposed change is pending; ${o.nm.pendingKwAc}–${o.nm.capKwAc} kW AC keeps today's credit only if the rule is not adopted; over ${o.nm.capKwAc} kW AC needs the utility's written approval.`} The 30% refundable Clean Technology ITC and accelerated CCA apply.</li>` : `<li><b>Solar</b> replaces kWh the building would buy, at the energy rate plus per-kWh delivery. Under 150 kW AC, kWh sent to the grid earn the retail energy rate (Micro-Generation Regulation s.7(5)); from 150 kW AC they earn pool price, which is lower, so many Alberta buildings find their best return just under that line or at the size the roof and the yearly use allow. The 30% refundable Clean Technology ITC and accelerated CCA apply.</li>`}
      <li><b>Batteries</b> lower demand charges only if they cut the monthly peak every month; with an 85–90% ratchet, a missed month holds the charge up for a year. They are eligible for the Clean Technology ITC as fixed-location storage. Value them on 15-minute data before buying.</li>
      <li><b>EV charging</b> adds load. Load-managed chargers avoid raising the building's peak (and its demand charges); unmanaged ones can push a site into a higher rate class (for example ENMAX D300 to D310 above 150 kVA)${o.nm ? "; in Penticton every kVA above 45 kVA is billed, with a 75% ratchet for 364 days" : ""}. Federal ZEVIP funding (up to 50%) was closed to new applications at its last update (March 2026).</li></ul></div>
  ${v ? `<div class="panel"><h3>Operating costs, NOI and value over ${v.H} years</h3>
    <div class="tablewrap"><table><thead><tr><th>Year</th><th class="num">Utility cost without solar</th><th class="num">With solar</th><th class="num">Owner's NOI gain</th><th class="num">Tax credit + CCA</th><th class="num">Cumulative</th></tr></thead><tbody>
      ${v.yrs.map((y) => `<tr><td>${y.t}</td><td class="num">${money0(y.opex0)}</td><td class="num">${money0(y.opex1)}</td><td class="num">${money0(y.noi)}</td><td class="num">${money0(y.tax)}</td><td class="num">${money0(y.cum)}</td></tr>`).join("")}</tbody></table></div>
    <div class="kp"><div><span>Solar investment (${num(b.kwp, 1)} kW DC)</span><b>${money0(b.cost)}</b></div><div><span>Added building value in year ${v.H}</span><b>${money0(v.uplift)}</b><span class="fine">year-${v.H} NOI gain ${money0(v.yrs[v.H - 1].noi)} × ${v.M}</span></div>
      <div><span>${v.H}-year gain on the solar investment</span><b>${money0(v.gain)}</b><span class="fine">${(v.roi * 100).toFixed(0)}% of the investment${v.irr !== null ? `; IRR ${(v.irr * 100).toFixed(1)}% including the added value` : ""}</span></div></div>
    ${v.baseNoi !== null ? `<div class="tablewrap"><table><thead><tr><th></th><th class="num">NOI without solar</th><th class="num">NOI with solar</th><th class="num">Value without solar (×${v.M})</th><th class="num">Value with solar</th></tr></thead><tbody>
      ${[1, v.H].map((t) => { const g = v.yrs[t - 1].noi; return `<tr><td>Year ${t}</td><td class="num">${money0(v.baseNoi)}</td><td class="num">${money0(v.baseNoi + g)}</td><td class="num">${money0(v.baseNoi * v.M)}</td><td class="num">${money0((v.baseNoi + g) * v.M)}</td></tr>`; }).join("")}</tbody></table></div>
      <p class="fine">The building's NOI before solar is held at the year-1 figure entered, so the table isolates what solar adds; only the solar gain grows with utility costs (${(I.esc * 100).toFixed(1)}%/yr).</p>` : ""}
    <p class="fine">Owner's NOI gain = utility savings × ${Math.round(v.s * 100)}% paid by the owner. Gain = NOI gains + tax credit + CCA tax savings over ${v.H} years + added value in year ${v.H} − investment. If tenants pay their own electricity, the owner's gain depends on recovering it through rent.</p></div>` : ""}
  ${nbOptsPanel(n, o)}
  ${nbRcmpPanel(n, o)}
  ${nbPanelPanel(o)}
  ${nbRrPanel(n, o)}
  ${nbInsightsPanel(n)}
  ${isBC(n.f.wsp) ? nbIncPanel() : ""}
  <div class="panel"><h4>Building summary spreadsheet</h4><p class="fine">One workbook with the building at a glance (size, type, electrical makeup, loads and costs), the monthly table, the retail-rate working, incentives, notes and sources. Also on the Reports tab.</p><div class="row gap"><button class="primary" data-act="exp_s">Download building summary for ${esc(p.name)} (.xlsx)</button></div></div>
  <div class="panel"><h4>Assumptions and sources</h4><ul>${fine.map((f) => `<li class="fine">${esc(f)}</li>`).join("")}</ul></div>`;
}
const cents = (x, d = 2) => x === null || x === undefined || isNaN(x) ? "—" : (x * 100).toFixed(d) + "¢";
const srcLink = (s) => s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>` : esc(s.title);
function nbPanelPanel(o) {
  const P = o.panel; if (!P) return "";
  const fit = o.sweep.filter((x) => !x.error && !x.overPanel), big = fit.length ? fit[fit.length - 1] : null;
  return `<div class="panel"><h3>House panel limit for solar — ${esc(P.name)}</h3>
    <p>A load-side connection on ${esc(P.name)} can take up to <b>${num(P.kwac, 1)} kW AC</b> of inverters (${num(P.ocpd, 0)} A of solar breakers). ${big ? `The largest size tested that fits is ${num(big.kwp, 1)} kW DC / ${num(big.kwac, 1)} kW AC on one ${big.brk} A${P.ph === 3 ? "-3P" : ""} breaker.` : ""} Sizes marked "over panel" are left out of the best-return pick.</p>
    <p class="fine">${esc(P.formula)}. Rule: CEC 2024 Rule 64-112(4) — breakers feeding a bus may total ${Math.round(P.pct * 100)}% of its rating${P.pct === 1.2 ? " (125% applies only inside dwelling units)" : ""}, with the solar breaker at the opposite end from the feed and a label beside it. Spare breaker spaces: ${P.spare ? esc(P.spare) : "<b>not known</b> — ask the electrical engineer for the panel schedule or shop drawing, and have a solar breaker added during construction"}.</p>
    <ul class="fine">${NB_CEC.map((s) => `<li>${srcLink(s)}</li>`).join("")}</ul></div>`;
}
function nbRrPanel(n, o) {
  const r = o.rr; if (!r) return "";
  const pe = n.f.wsp === PENT_WSP, money0 = (x) => money(Math.round(x));
  return `<div class="panel"><h3>Average retail cost of electricity — ${esc(n.f.wsp)}${pe ? " (Rate " + esc(n.f.rate) + ")" : ""}</h3>
    <p>For this building's ${o.loads.common ? "common (house-meter) " : ""}load, ${num(o.loads.annual)} kWh and a ${num(o.loads.peak)} kW peak a year: <b>${cents(r.a26)} per kWh all-in</b> at 2026 rates (${money0(r.c26)} ÷ ${num(o.loads.annual)} kWh, before GST)${r.margAvg !== null ? `; a kWh that solar saves or exports is worth <b>${cents(r.margAvg)}</b> on average (the price of the last kWh each month — the demand and basic charges do not fall)` : ""}. Averaged over the next 10 years at ${(r.E.base * 100).toFixed(1)}%/yr: ${cents(r.lev10)}; over 25 years: ${cents(r.lev25)}.</p>
    ${r.parts.length ? `<h4>Work shown: 2026 bill by component</h4><div class="tablewrap"><table><thead><tr><th>Component</th><th class="num">$/yr</th><th class="num">¢ per kWh of use</th><th class="num">Share</th></tr></thead><tbody>${r.parts.filter(([, v]) => v).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${money0(v)}</td><td class="num">${cents(v / o.loads.annual)}</td><td class="num">${Math.round(v / r.c26 * 100)}%</td></tr>`).join("")}<tr class="tot"><td>Total</td><td class="num">${money0(r.c26)}</td><td class="num">${cents(r.a26)}</td><td class="num">100%</td></tr></tbody></table></div>
      ${r.marg ? `<p class="fine">Monthly price of the last kWh (block the account ends in): ${r.marg.map((m, i) => `${MONTHS[i]} ${cents(m)}`).join(" · ")}. Blocks per billing: first 10,000 kWh, next 90,000, over 100,000 (Bylaw 2014-07 App. 7).</p>` : ""}` : ""}
    ${r.hist.length ? `<h4>History for this same load</h4><div class="tablewrap"><table><thead><tr><th>Period</th><th class="num">Annual cost</th><th class="num">¢/kWh all-in</th><th>How</th></tr></thead><tbody>${r.hist.map(([y, c, a, how, tag]) => `<tr><td>${esc(y)}</td><td class="num">${money0(c)}</td><td class="num">${cents(a)}</td><td class="fine">${esc(tag)}: ${esc(how)}</td></tr>`).join("")}</tbody></table></div>
      <h4>Published increases behind it</h4><div class="tablewrap"><table><thead><tr><th>Year</th><th class="num">Change</th><th>What</th><th>Source</th></tr></thead><tbody>${PE_ESC.hist.map(([y, c, w, k]) => `<tr><td>${esc(y)}</td><td class="num">${(c * 100).toFixed(1)}%</td><td class="fine">${esc(w)}</td><td class="fine">${srcLink(peSrc(k))}</td></tr>`).join("")}
      ${PE_ESC.wholesale.map(([y, c, k]) => `<tr><td>${esc(y)} FortisBC</td><td class="num">${(c * 100).toFixed(2)}%</td><td class="fine">FortisBC general rate change (the City's wholesale supplier, almost 90% of its electric budget)</td><td class="fine">${srcLink(peSrc(k))}</td></tr>`).join("")}
      <tr><td>2025–2026 BC Hydro</td><td class="num">3.75%</td><td class="fine">Provincial context only (not Penticton's supplier)</td><td class="fine">${srcLink(peSrc("BCH"))}</td></tr></tbody></table></div>` : ""}
    <h4>Projection (¢/kWh all-in, same load)</h4><div class="tablewrap"><table><thead><tr><th>Year</th><th class="num">Low ${(r.E.low * 100).toFixed(1)}%</th><th class="num">Base ${(r.E.base * 100).toFixed(1)}%</th><th class="num">High ${(r.E.high * 100).toFixed(1)}%</th></tr></thead><tbody>${r.proj.map(([y, a, b, c]) => `<tr><td>${y}</td><td class="num">${cents(a)}</td><td class="num">${cents(b)}</td><td class="num">${cents(c)}</td></tr>`).join("")}</tbody></table></div>
    ${pe ? `<p class="fine">${esc(PE_ESC.why)} Rates after 2026 are not published; Penticton sets them each year in the Fees and Charges Bylaw. The cash flow uses the escalation in Step 3 (now ${(n.inp.esc * 100).toFixed(1)}%/yr).</p>` : ""}</div>`;
}
function nbIncPanel() {
  return `<div class="panel"><h3>Incentives, grants and financing — British Columbia (searched Oct 23, 2026)</h3>
    <p class="fine">Programs open and close often: confirm each one before it goes in a proposal. Rental-only programs depend on whether the building is purpose-built rental or strata.</p>
    <div class="tablewrap"><table><thead><tr><th>Level</th><th>Program</th><th>What it gives</th><th>Fit for this building</th><th>Status</th><th>Source</th></tr></thead><tbody>
    ${NB_INC_BC.map((x) => `<tr><td>${esc(x.level)}</td><td><b>${esc(x.name)}</b></td><td class="fine">${esc(x.what)}</td><td class="fine">${esc(x.fit)}</td><td>${/Not eligible|No program/.test(x.status) ? `<span class="pill muted">${esc(x.status)}</span>` : `<span class="pill good">${esc(x.status)}</span>`}</td><td class="fine">${x.src.map(srcLink).join("<br>") || "Income Tax Act s.127.45 (in the cash flow)"}</td></tr>`).join("")}</tbody></table></div></div>`;
}
/* ---------- Retrofit assessment (Nov 2, 2026): existing building adding solar, from customer bills and/or the HUF.
 * Outputs are the generic copies of the Wacker Neuson business case (Nov 2026): the six-question Google Doc
 * (Commercial Deals / TEMPLATE - Retrofit Solar Business Case) and the calculation workbook (published with this page).
 * Every {{token}} on the doc is filled from the workbook; the page lists what is still missing before they can be filled. */
const RF_TEMPLATE_DOC = "1lWio30EuVEuR9WRMvg1u4G4DiJJh9qXYiuf_JEc2eIU";
const RF_TEMPLATE_XLSX = "templates/retrofit-business-case-workbook.b64.txt"; // the .xlsx, base64 (the host does not serve .xlsx files)
const RF_NEEDS = [
  ["design", "Solar design: Aurora hourly production (8760 CSV), kW DC / AC, panel count and model, inverter, racking", "Production, export months, sizing check, ARMA fee (panels × $14)"],
  ["price", "Installed price (quote or estimating) and the electrical upgrade scope", "Cost, ITC, CCA, payback"],
  ["carbon", "Carbon credit estimate and term", "Cash flow"],
  ["club", "Solar Club HI and LO rates, checked on blueringutilities.ca/solarrate.html", "Export credits and winter import cost"],
  ["contract", "Retail contract: plan, rate, end date and any exit fee", "Energy rate before solar, switching risk"],
  ["tax", "Customer's tax rate and whether they have taxable income (accountant)", "CCA value, ITC taxed in year 2"],
  ["om", "Solar YYC O&M price (if included)", "Annual operating cost"],
  ["contact", "Customer contact name and logo", "Doc header"]];
function rfState(p) { p.rf = p.rf || {}; p.rf.have = p.rf.have || {}; return p.rf; }
function vRetrofit() {
  const p = project(); if (!p) return "";
  const r = rfState(p), sites = p.sites || [];
  const billSites = sites.filter((s) => (s.billSnaps || []).length).length, hufSites = sites.filter((s) => s.hufHeader).length;
  const billsOk = billSites > 0 || !!r.billsLink, hufOk = hufSites > 0 || !!r.hufLink;
  const pill = (ok, yes, no) => `<span class="pill ${ok ? "good" : "bad"}">${ok ? yes : no}</span>`;
  const missing = [];
  if (!billsOk && !hufOk) missing.push("Customer bills or the HUF (at least one)");
  else { if (!billsOk) missing.push("Customer bills (needed for the energy rate, line losses, local access fee and riders)"); if (!hufOk) missing.push("HUF (12 months of usage and demand; bills alone give only the billed months)"); }
  RF_NEEDS.forEach(([k, t]) => { if (!r.have[k]) missing.push(t); });
  const out = r.out || {};
  return `<div class="panel hufstep" id="rfpanel"><h2>Retrofit assessment</h2>
    <p class="lead">Existing building adding solar (and other upgrades). Inputs: the customer's bills and/or Historic Usage File (HUF), as PDF or a Google Drive link. Upload files in the steps below, or paste Drive links here.</p>
    <h3>Inputs</h3>
    <div class="tablewrap"><table><thead><tr><th>Input</th><th>Status</th><th>Google Drive link (optional)</th></tr></thead><tbody>
      <tr><td><b>Customer bills</b> (PDF or Drive link)</td><td>${pill(billsOk, billSites ? `Read for ${billSites} site${billSites > 1 ? "s" : ""}` : "Drive link added", "Missing")}</td><td><input id="rf_bills" placeholder="https://drive.google.com/…" value="${esc(r.billsLink || "")}" style="width:100%"></td></tr>
      <tr><td><b>HUF</b> (PDF/CSV or Drive link)</td><td>${pill(hufOk, hufSites ? `Read for ${hufSites} site${hufSites > 1 ? "s" : ""}` : "Drive link added", "Missing")}</td><td><input id="rf_huf" placeholder="https://drive.google.com/…" value="${esc(r.hufLink || "")}" style="width:100%"></td></tr>
    </tbody></table></div>
    <h3>Outputs</h3>
    <div class="tablewrap"><table><thead><tr><th>Output</th><th>What it is</th><th>Template</th><th>This project's copy</th></tr></thead><tbody>
      <tr><td><b>Solar business case</b><br><span class="fine">Google Doc</span></td><td class="fine">The six-question approval summary: current situation, recommendation, business case (Economic Performance card and 25-year cash flow), what could change it, verification and O&amp;M, and the decision today. Includes the Solar Club sweet-spot section and the ARMA $14/panel fee as a line item after the pre-tax cost. Every customer value is a {{token}} filled from the workbook.</td><td><a href="https://docs.google.com/document/d/${RF_TEMPLATE_DOC}/edit" target="_blank" rel="noopener">Open template</a></td><td>${out.docUrl ? `<a href="${esc(out.docUrl)}" target="_blank" rel="noopener">Open</a>` : "—"}</td></tr>
      <tr><td><b>Business case workbook</b><br><span class="fine">Excel</span></td><td class="fine">Inputs with sources, month-by-month before (current retailer) vs after (solar + Solar Club HI/LO), 25-year cash flow at current and comparison Solar Club rates (CCA in year 1, ITC taxed in year 2, ARMA fee), and the rate-class check after solar (e.g. D300 to D200). Yellow cells are what to fill for this project.</td><td><button class="link" data-rf="dl">Download template</button></td><td>${out.xlsxUrl ? `<a href="${esc(out.xlsxUrl)}" target="_blank" rel="noopener">Open</a>` : "—"}</td></tr>
    </tbody></table></div>
    <div class="row gap"><label class="inline">Output folder (Google Drive) <input id="rf_out" placeholder="Project folder link" value="${esc(r.outLink || "")}" style="min-width:320px"></label>
      <button class="primary small" data-rf="copy">Make this project's copies in Drive</button></div>
    <p class="fine">Copies are named "${esc(p.name)} — Solar Business Case" and "${esc(p.name)} — Business Case Workbook"; older copies with the same names in that folder go to the Drive trash, so the folder holds one current version of each.</p>
    <h3>What's still needed ${missing.length ? `<span class="pill bad">${missing.length} missing</span>` : `<span class="pill good">Ready to fill</span>`}</h3>
    <p class="fine">Bills and the HUF cover the "before" side only. The business case also needs the items below; tick each one once it is in hand.</p>
    <div class="tablewrap"><table><thead><tr><th></th><th>Needed</th><th>Feeds</th></tr></thead><tbody>
      ${RF_NEEDS.map(([k, t, f]) => `<tr><td><input type="checkbox" data-rfhave="${k}" ${r.have[k] ? "checked" : ""}></td><td>${esc(t)}</td><td class="fine">${esc(f)}</td></tr>`).join("")}
    </tbody></table></div>
    ${missing.length ? `<div class="notice warn"><b>Missing before the outputs can be filled:</b><ul>${missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></div>` : ""}
  </div>`;
}
async function rfTemplateBytes() { const res = await fetch(RF_TEMPLATE_XLSX); if (!res.ok) throw new Error("The workbook template could not be loaded."); const bin = atob((await res.text()).trim()); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8; }
async function rfCopies(p) {
  const r = rfState(p), typed = (document.getElementById("rf_out") || {}).value; if (typed !== undefined) r.outLink = typed.trim();
  if (!nbMcp) return toast("Saving to Google Drive needs this page open in Claude, with the Google Drive connector added.", "bad");
  const fid = driveId(r.outLink || ""); if (!fid) return toast("Add the project's Google Drive output folder link first.", "bad");
  try {
    const meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: fid, excludeContentSnippets: true })).payload || {};
    const parent = meta.mimeType === "application/vnd.google-apps.folder" ? fid : meta.parentId; if (!parent) throw new Error("Couldn't find the folder for that link.");
    const kids = await nbDriveChildren(parent);
    const docName = `${p.name} — Solar Business Case`, xName = `${p.name} — Business Case Workbook.xlsx`;
    const oldDoc = kids.filter((f) => f.title === docName), oldX = kids.filter((f) => f.title === xName);
    const doc = (await nbMcp.callTool(GD, "copy_file", { fileId: RF_TEMPLATE_DOC, parentId: parent, title: docName })).payload || {};
    const u8 = await rfTemplateBytes();
    const wb = (await nbMcp.callTool(GD, "create_file", { title: xName, parentId: parent, base64Content: b64(u8), contentMimeType: XLSX_MIME, disableConversionToGoogleType: true })).payload || {};
    for (const f of [...oldDoc, ...oldX]) { try { await nbMcp.callTool(GD, "trash_file", { fileId: f.id }); } catch (e) { /* the new copies are saved */ } }
    r.out = { docUrl: doc.viewUrl || (doc.id ? `https://docs.google.com/document/d/${doc.id}/edit` : ""), xlsxUrl: wb.viewUrl || (wb.id ? `https://drive.google.com/open?id=${wb.id}` : ""), at: new Date().toISOString() };
    await saveProject(p); render();
    toast(`Made the business case doc and workbook in "${meta.title || "the folder"}"${oldDoc.length + oldX.length ? " (older copies moved to the trash)" : ""}. Fill the workbook's yellow cells, then the doc's {{tokens}}.`);
  } catch (e) { toast(`Not saved to Drive: ${driveErr(e)}`, "bad"); }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-rf]"); if (!b) return; const p = project(); if (!p) return;
  if (b.dataset.rf === "dl") { try { saveFile("TEMPLATE - Retrofit Business Case Workbook (Solar YYC Energy Analyzer).xlsx", await rfTemplateBytes()); } catch (err) { toast(err.message, "bad"); } }
  else if (b.dataset.rf === "copy") rfCopies(p);
});
document.addEventListener("change", async (e) => {
  const t = e.target; if (!t || !t.closest || !t.closest("#rfpanel")) return; const p = project(); if (!p) return; const r = rfState(p);
  if (t.id === "rf_bills") r.billsLink = t.value.trim(); else if (t.id === "rf_huf") r.hufLink = t.value.trim(); else if (t.id === "rf_out") r.outLink = t.value.trim();
  else if (t.dataset && t.dataset.rfhave) r.have[t.dataset.rfhave] = t.checked; else return;
  await saveProject(p); render();
});

/* ---------- Building summary spreadsheet (every assessment type): the building at a glance, monthly loads, rate working, incentives, notes, sources */
function buildingSummaryXlsx(p) { return Kit.xlsx(buildingSummarySheets(p)); }
function buildingSummarySheets(p) {
  const sheets = [], add = (name, rows, cols) => sheets.push({ name, rows, cols });
  const ty = atype(p), today = new Date().toISOString().slice(0, 10), R0 = (x) => x === null || x === undefined || isNaN(x) ? null : Math.round(x);
  const head = [[`${p.name} — building summary (${ATYPES[ty].label})`], [`Prepared ${today} with the Solar YYC Energy Analyzer. CALCULATED = from the tariff engine; ASSUMED / ESTIMATED = to be confirmed.`], []];
  const notes = (p.notes || []).map((x) => [x.at ? String(x.at).slice(0, 10) : "", x.author || "", x.text || ""]);
  const sources = [];
  if (ty === "newbuild") {
    const n = nbState(p), I = n.inp, L = nbLoads(n), wsp = n.f.wsp || "";
    let o = null, err = ""; try { o = nbRun(p); } catch (e) { err = e.message; }
    const v = (k) => nbv(n, k), srcOf = (k) => n.f[k] !== undefined && n.f[k] !== "" && n.f[k] !== null ? "entered by hand" : n.ex[k] ? n.ex[k].src : "";
    const svc = nbNum(v("service_amps")) && nbNum(v("service_voltage")) ? nbNum(v("service_amps")) * nbNum(v("service_voltage")) * ((nbNum(v("service_phases")) || 3) === 3 ? Math.sqrt(3) : 1) / 1000 : null;
    const P = nbPanel(I), rows = [...head, ["Item", "Value", "Unit / note", "Source"]];
    const r = (label, val, unit, src) => rows.push([label, val ?? "", unit || "", src || ""]);
    rows.push([{ v: "SITE", bold: true }]); r("Project", p.name, "", ""); r("Address", v("address") || p.location || "", "", srcOf("address")); r("Municipality", v("municipality"), "", srcOf("municipality"));
    r("Wire service provider / utility", wsp, "", "confirmed in Step 2"); r("Rate class", wsp && n.f.rate ? Core.rateLabel(wsp, n.f.rate) : "", "", "Step 2 (the utility assigns it)");
    rows.push([], [{ v: "BUILDING", bold: true }]);
    [["building_type", "Building type / occupancy"], ["energy_standard", "Code / standard"], ["gfa_m2", "Floor area", "m²"], ["storeys", "Storeys"], ["residential_units", "Residential units"], ["roof_area_m2", "Roof area", "m²"], ["roof_type", "Roof"], ["parking_stalls", "Parking stalls"]].forEach(([k, l, u]) => r(l, v(k), u, srcOf(k)));
    rows.push([], [{ v: "ELECTRICAL MAKEUP", bold: true }]);
    r("Service", v("service_amps") ? `${v("service_amps")} A, ${v("service_voltage") || "?"} V, ${v("service_phases") || "?"} phase` : "", svc ? `${Math.round(svc)} kVA (CALCULATED)` : "", srcOf("service_amps"));
    [["transformer_kva", "Transformer", "kVA"], ["calc_demand_kw", "Calculated demand load", "kW"], ["connected_load_kw", "Connected load", "kW"], ["ev_chargers_count", "EV chargers shown"], ["ev_charger_kw", "kW per EV charger", "kW"], ["ev_ready_stalls", "EV-ready stalls"], ["pv_provisions", "Solar provisions"], ["battery_provisions", "Battery provisions"], ["generator_kw", "Generator", "kW"]].forEach(([k, l, u]) => r(l, v(k), u, srcOf(k)));
    if (P) { r("House panel for solar", `${P.name}: ${P.bus} A bus, ${P.main} A feed, ${P.v} V ${P.ph}-phase`, "", "Step 3"); r("Most solar on that panel (load side)", R0(P.kwac * 10) / 10, "kW AC — " + P.formula, "CEC 2024 Rule 64-112(4)"); r("Spare breaker spaces", P.spare || "not known", "", ""); }
    rows.push([], [{ v: "HEATING, COOLING, HOT WATER", bold: true }]);
    [["heating_system", "Heating"], ["cooling_system", "Cooling"], ["dhw_system", "Domestic hot water"]].forEach(([k, l]) => r(l, v(k), "", srcOf(k)));
    rows.push([], [{ v: "ENERGY", bold: true }]);
    [["annual_kwh", "Electricity, whole building (energy model)", "kWh/yr"], ["common_kwh", "Electricity, common area (energy model)", "kWh/yr"], ["annual_gas_gj", "Natural gas (energy model)", "GJ/yr"], ["eui_kwh_m2", "Energy use intensity", "kWh/m²·yr"], ["model_software", "Modelling software"]].forEach(([k, l, u]) => r(l, v(k), u, srcOf(k)));
    r(`Electricity used for the bill (${L.common ? "common load" : "whole building"})`, R0(L.annual), "kWh/yr", L.kwhSrc || ""); r("Peak demand", R0(L.peak), "kW", L.kwSrc || "");
    if (o) {
      r("Annual electricity cost, as built", R0(o.baseCost), "$ before GST", "CALCULATED, tariff in effect today");
      r("All-in cost per kWh", o.rr ? +(o.rr.a26 * 100).toFixed(2) : "", "¢/kWh", "CALCULATED");
      if (o.rr && o.rr.margAvg !== null) r("Value of a kWh solar saves or exports", +(o.rr.margAvg * 100).toFixed(2), "¢/kWh", "price of the last kWh each month");
      r("Utility cost escalation", I.esc, "per year", wsp === PENT_WSP ? "ESTIMATED from published increases (Retail_Rate sheet)" : "02 Method default");
      r("Power factor", I.pf, "", pfNote(wsp));
      if (o.yields && o.yields.design) r("Solar production source", n.design.name, `${num(n.design.kwp, 1)} kW DC design, ${num(n.design.annual)} kWh/yr, ${num(n.design.annual / n.design.kwp)} kWh/kWp`, "design tool hourly export");
      if (o.rec) { const rc = o.rec; r("Recommended system (no extra approvals)", `${num(rc.kwp, 2)} kW DC (${rc.mods} × ${o.modW} W) on ${o.nm.capKwAc} kW AC`, `DC/AC ${rc.ratio.toFixed(2)}; ${R0(rc.prod)} kWh/yr; $${R0(rc.annual)} year-1 savings`, "CALCULATED from the design's hourly production");
        r("Tie-in breaker (by the building's electrical contractor)", `${rc.brk} A, 3-pole`, o.panel ? `${o.panel.v} V in ${o.panel.name}` : "600 V", "inverter current × 1.25, next standard size; not in Solar YYC's estimate");
        if (o.recDc) r("Fallback if 30 kW means DC", `${num(o.recDc.kwp, 2)} kW DC (${o.recDc.mods} modules) on ${o.nm.capKwAc} kW AC`, `${R0(o.recDc.prod)} kWh/yr; $${R0(o.recDc.annual)} year-1 savings`, "CALCULATED"); }
      if (o.bestNpv) { const b = o.bestNpv; r("Best-return solar", `${num(b.kwp, 1)} kW DC / ${num(b.kwac, 1)} kW AC`, `${R0(b.prod)} kWh/yr, ${Math.round(b.pctUse * 100)}% of use`, "CALCULATED"); r("Year-1 savings", R0(b.annual), "$", ""); r("Installed cost / after ITC", `${R0(b.cost)} / ${R0(b.cost - b.fin.credit)}`, "$", o.costSrc); r("IRR / NPV", `${b.irr !== null ? (b.irr * 100).toFixed(1) + "%" : "—"} / ${R0(b.npv)}`, "", `${(I.discount * 100).toFixed(0)}% discount rate`); }
    } else r("Bill", "not calculated", err, "");
    add("Building_Summary", rows, [42, 48, 46, 60]);
    const mrows = [["Month", "kWh", "Peak kW", "Bill $ (as built)"]], bills = o ? (o.site.lines || []).map((bl) => bl.lines.reduce((a, l) => a + (l.amount || 0), 0)) : [];
    MONTHS.forEach((m, i) => mrows.push([m, L.kwh ? R0(L.kwh[i]) : null, L.kw ? +(+L.kw[i]).toFixed(1) : null, bills[i] !== undefined ? +bills[i].toFixed(2) : null]));
    mrows.push(["Year", { f: "SUM(B2:B13)", v: L.annual ? R0(L.annual) : 0 }, { f: "MAX(C2:C13)", v: L.peak || 0 }, { f: "SUM(D2:D13)", v: bills.reduce((a, b) => a + b, 0) }]);
    add("Monthly", mrows, [10, 14, 12, 18]);
    if (o && o.sweep) add("Solar_Sizes", [["kW DC", "kW AC", "Solar breaker A", "Over panel?", "kWh/yr", "% of use", "Year-1 savings $", "Installed $", "After ITC $", "Payback yrs", "IRR", "NPV $"],
      ...o.sweep.filter((x) => !x.error).map((x) => [x.kwp, +x.kwac.toFixed(1), x.brk || "", x.overPanel ? "yes" : "", R0(x.prod), +(x.pctUse * 100).toFixed(0), R0(x.annual), R0(x.cost), R0(x.cost - x.fin.credit), x.payback ? +x.payback.toFixed(1) : "", x.irr !== null ? +(x.irr * 100).toFixed(1) : "", R0(x.npv)])], [9, 9, 14, 11, 11, 9, 15, 13, 13, 11, 8, 12]);
    if (o && o.opts) add("Recommended_System", [[`Sizes on one ${o.nm.capKwAc} kW AC inverter (the net metering limit) — production from ${o.yields.design ? n.design.name + ", hourly, capped at the inverter" : "the assumed yield"}`], ["DC/AC", "Modules", "kW DC", "kWh/yr", "Clipping loss %", "Year-1 savings $", "Installed $", "After ITC $", "Payback yrs", "IRR %", "NPV $", "Breaker", "Recommended"],
      ...o.opts.map((x) => [+x.ratio.toFixed(2), x.mods, +x.kwp.toFixed(2), R0(x.prod), +(x.clipPct * 100).toFixed(1), R0(x.annual), R0(x.cost), R0(x.cost - x.fin.credit), x.payback ? +x.payback.toFixed(1) : "", x.irr !== null ? +(x.irr * 100).toFixed(1) : "", R0(x.npv), `${x.brk} A 3P`, x === o.rec ? "yes" : ""])], [8, 9, 9, 10, 14, 15, 12, 12, 11, 8, 11, 10, 12]);
    if (o && o.rcmp) add("Rate_Comparison", [[`Same building and ${num(o.rcmp[0].sys.kwp, 2)} kW DC / ${o.rcmp[0].sys.kwac} kW AC system on each plausible rate code (2026 rates)`], ["Rate code", "Annual cost before solar $", "All-in ¢/kWh", "Value of a solar kWh ¢", "Year-1 savings $", "Cost after solar $", "Payback yrs", "IRR %", "NPV $", "Note"],
      ...o.rcmp.map((x, i) => [x.label, R0(x.base), +(x.perKwh * 100).toFixed(2), +(x.marg * 100).toFixed(2), R0(x.sav), R0(x.after), x.payback ? +x.payback.toFixed(1) : "", x.irr !== null ? +(x.irr * 100).toFixed(1) : "", R0(x.npv), i === 0 ? "ASSUMED for the proposal" : "comparison"]),
      ...(o.hiLoad ? [[], [`High house-load check: ${o.hiLoad.pct}% of building electricity`, R0(o.hiLoad.base), "", "", R0(o.hiLoad.sav), o.hiLoad.sav !== null ? R0(o.hiLoad.base - o.hiLoad.sav) : "", o.hiLoad.payback ? +o.hiLoad.payback.toFixed(1) : "", o.hiLoad.irr ? +(o.hiLoad.irr * 100).toFixed(1) : "", R0(o.hiLoad.npv), `${R0(o.hiLoad.annual)} kWh/yr on the assumed rate`]] : []),
      [], ["No time-of-use pricing on either code: the price depends only on monthly volume (Rate 20 blocks) — Fees and Charges Bylaw 2014-07, Appendix 7."]], [52, 18, 12, 18, 14, 16, 11, 8, 12, 24]);
    if (nbInsightList(n).length) add("Assumptions_Insights", [["#", "Assumption or insight (worst reasonable case where uncertain)"], ...nbInsightList(n).map((x, i) => [i + 1, x])], [5, 160]);
    if (o && o.rr) {
      const rr = o.rr, rows2 = [[`Average retail cost — ${wsp}${n.f.rate ? ", rate " + n.f.rate : ""} — for ${R0(L.annual)} kWh/yr and a ${R0(L.peak)} kW peak`], [], ["2026 bill by component", "$/yr", "¢ per kWh of use"]];
      rr.parts.filter(([, x]) => x).forEach(([k, x]) => rows2.push([k, +x.toFixed(2), +(x / L.annual * 100).toFixed(3)]));
      rows2.push(["Total (CALCULATED)", +rr.c26.toFixed(2), +(rr.a26 * 100).toFixed(3)], []);
      if (rr.marg) rows2.push(["Price of the last kWh by month (¢)", ...rr.marg.map((m) => +(m * 100).toFixed(2))], ["", ...MONTHS], []);
      if (rr.hist.length) { rows2.push(["History for this load", "Annual cost $", "¢/kWh", "How"]); rr.hist.forEach(([y, c, a, how, tag]) => rows2.push([y, +c.toFixed(0), +(a * 100).toFixed(2), `${tag}: ${how}`])); rows2.push([]);
        rows2.push(["Published increases", "Change", "What", "Source"]); PE_ESC.hist.forEach(([y, c, w, k]) => rows2.push([y, c, w, `${peSrc(k).title} ${peSrc(k).url}`])); PE_ESC.wholesale.forEach(([y, c, k]) => rows2.push([`${y} FortisBC (wholesale)`, c, "FortisBC general rate change", `${peSrc(k).title} ${peSrc(k).url}`])); rows2.push([]); }
      rows2.push(["Projection, ¢/kWh all-in", `Low ${rr.E.low}`, `Base ${rr.E.base}`, `High ${rr.E.high}`]); rr.proj.forEach(([y, a, b, c]) => rows2.push([y, +(a * 100).toFixed(2), +(b * 100).toFixed(2), +(c * 100).toFixed(2)]));
      rows2.push([], ["Average over 10 years at base (¢/kWh)", +(rr.lev10 * 100).toFixed(2)], ["Average over 25 years at base (¢/kWh)", +(rr.lev25 * 100).toFixed(2)]);
      if (wsp === PENT_WSP) rows2.push([], ["Why these escalation rates", PE_ESC.why]);
      add("Retail_Rate", rows2, [44, 16, 16, 90]);
    }
    if (isBC(wsp)) { add("Incentives", [["Level", "Program", "What it gives", "Fit for this building", "Status", "Source"], ...NB_INC_BC.map((x) => [x.level, x.name, x.what, x.fit, x.status, x.src.map((s) => `${s.title} ${s.url}`).join(" | ")])], [18, 40, 70, 60, 18, 70]);
      const PV = Core.provOf(wsp); (PV && PV.sources || []).forEach((s) => sources.push([s.title, s.url])); NB_CEC.forEach((s) => sources.push([s.title, s.url])); NB_INC_BC.forEach((x) => x.src.forEach((s) => sources.push([s.title, s.url]))); }
    (n.docs || []).forEach((d) => sources.push([`Build package: ${d.name} (${d.kind})`, d.driveId ? "Google Drive" : "uploaded"]));
  } else {
    const res = runAnalysis(), rows = [...head, ["Site", "Wire service provider", "Rate", "Months of data", "kWh (last 12 months)", "Peak kW", "Peak kVA", "Power factor at peak", "Load factor", "Delivery cost calculated $", "¢/kWh", "Retailer / contract", "Notes"]];
    const mrows = [["Site", "Period", "Days", "kWh", "Peak kW", "Peak kVA", "Load factor"]];
    (res ? res.sites : []).forEach((sd) => {
      const s = sd.site, t = (sd.monthly || []).filter((m) => !sd.info || !sd.info.start || m.start >= sd.info.start), kwh = t.reduce((a, x) => a + (x.kwh || 0), 0), kw = t.length ? Math.max(...t.map((x) => x.kw || 0)) : null, kva = t.length ? Math.max(...t.map((x) => x.kva || 0)) : null;
      const cost = (sd.lines || []).reduce((a, bl) => a + (bl.lines || []).reduce((b, l) => b + (l.amount || 0), 0), 0);
      rows.push([s.name, s.wsp, s.rate || "", t.length, R0(kwh), kw ? +kw.toFixed(1) : null, kva ? +kva.toFixed(1) : null, kw && kva ? +(kw / kva).toFixed(3) : null, kwh && kw ? +(kwh / (kw * 24 * Math.max(1, sd.info && sd.info.days || 365))).toFixed(2) : null, cost ? +cost.toFixed(0) : null, cost && kwh ? +(cost / kwh * 100).toFixed(2) : null, [s.retailer, s.retailType, s.retailRate ? s.retailRate + " $/kWh" : ""].filter(Boolean).join(", "), s.notes || ""]);
      (sd.monthly || []).forEach((m) => mrows.push([s.name, m.label, m.days, m.kwh, m.kw, m.kva, m.lf !== null && m.lf !== undefined ? +m.lf.toFixed(2) : null]));
    });
    if (res) rows.push([], ["All sites", "", "", "", R0(res.summary.kwh), "", "", "", "", R0(res.summary.cost), res.summary.kwh ? +(res.summary.cost / res.summary.kwh * 100).toFixed(2) : null, "", res.summary.complete ? "" : "some charges need an invoice (retail energy, local access fee)"]);
    add("Building_Summary", rows, [28, 26, 10, 10, 16, 10, 10, 12, 10, 18, 9, 30, 50]);
    add("Monthly", mrows, [24, 26, 6, 12, 10, 10, 10]);
    (res ? res.sites : []).forEach((sd) => { const PV = Core.provOf(sd.site.wsp); (PV && PV.sources || []).forEach((s) => sources.push([s.title, s.url])); });
  }
  if (notes.length) add("Notes", [["Date", "By", "Note"], ...notes], [12, 22, 120]);
  const seen = new Set(), uniq = sources.filter(([t]) => !seen.has(t) && seen.add(t));
  if (uniq.length) add("Sources", [["Source", "Link / location"], ...uniq], [110, 90]);
  return sheets.map((x) => ({ name: x.name, rows: x.rows, cols: x.cols }));
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest('[data-act="exp_s"]'); if (!b) return; const p = project(); if (!p) return;
  if (atype(p) === "newbuild") nbCollect(p);
  try {
    if (atype(p) === "newbuild") { let o = null; try { o = nbRun(p); } catch (e2) { o = null; }
      if (o && o.rec) return saveFile(`${safeName(p.name)} - Solar Calculations.xlsx`, nbCalcWorkbookBytes(p, nbState(p), o)); }
    saveFile(`${safeName(p.name)}_building_summary.xlsx`, buildingSummaryXlsx(p));
  } catch (err) { toast("Could not build the workbook: " + err.message, "bad"); }
});

function nbOptsPanel(n, o) {
  if (!o.opts || !o.opts.length) return "";
  const I = n.inp, m0 = (x) => money(Math.round(x)), NM = o.nm, P = o.panel, r = o.rec, d = o.recDc;
  const v = P ? `${P.v} V ${P.ph}-phase` : "600 V 3-phase";
  return `<div class="panel"><h3>Recommended size without extra approvals — ${num(NM.capKwAc)} kW AC inverter</h3>
    <p>The largest system that keeps the 1:1 net metering rate with a standard application is a <b>${num(NM.capKwAc)} kW AC</b> inverter. ${o.yields.design ? `Production comes from the design's hourly file, scaled to each array and capped hour by hour at the inverter's output.` : "Production uses the assumed yield (no design loaded)."} Modules: ${num(o.modW)} W.</p>
    <div class="tablewrap"><table><thead><tr><th class="num">DC/AC</th><th class="num">Modules</th><th class="num">kW DC</th><th class="num">kWh/yr</th><th class="num">Lost to clipping</th><th class="num">Year-1 savings</th><th class="num">Installed cost</th><th class="num">After 30% ITC</th><th class="num">Payback (yrs)</th><th class="num">IRR</th><th class="num">NPV</th></tr></thead><tbody>
    ${o.opts.map((x) => `<tr class="${x === r ? "best" : ""}"><td class="num">${x.ratio.toFixed(2)}</td><td class="num">${x.mods}</td><td class="num">${num(x.kwp, 2)}${x.dcOver ? ` <span class="pill warn">DC &gt;${NM.capKwAc}: confirm</span>` : ""}</td><td class="num">${num(x.prod)}</td><td class="num">${(x.clipPct * 100).toFixed(1)}%</td><td class="num">${m0(x.annual)}</td><td class="num">${m0(x.cost)}</td><td class="num">${m0(x.cost - x.fin.credit)}</td><td class="num">${x.payback ? x.payback.toFixed(1) : "—"}</td><td class="num">${x.irr !== null ? (x.irr * 100).toFixed(1) + "%" : "—"}</td><td class="num">${m0(x.npv)}</td></tr>`).join("")}</tbody></table></div>
    <p class="box">Recommended: <b>${num(r.kwp, 2)} kW DC (${r.mods} × ${num(o.modW)} W modules) on one ${num(NM.capKwAc)} kW AC inverter</b> — DC/AC ${r.ratio.toFixed(2)}, about ${num(r.prod)} kWh a year and ${m0(r.annual)} saved in year 1.
      Breaker for the tie-in: <b>one ${r.brk} A, 3-pole breaker at ${esc(v)}</b>${P ? ` in ${esc(P.name)}` : ""} (inverter current × 1.25, next standard size), placed at the end of the bus opposite the feed and labelled. ${d ? `If the City reads "nameplate capacity" as DC, the fallback is ${num(d.kwp, 2)} kW DC (${d.mods} modules) on the same inverter: about ${num(d.prod)} kWh and ${m0(d.annual)} a year.` : ""}</p>
    <p class="fine">Hourly data understates clipping a little (the inverter caps each minute, not each hour). Breakers and electrical equipment upstream of the tie-in point are not part of Solar YYC's solar estimate; the building's electrical contractor can supply and install the breaker.</p></div>`;
}
function nbRcmpPanel(n, o) {
  if (!o.rcmp) return "";
  const m0 = (x) => money(Math.round(x)), c = (x) => (x * 100).toFixed(2) + "¢", a = o.rcmp[0];
  return `<div class="panel"><h3>Rate code comparison — ${esc(a.label.split(" —")[0])} (assumed) vs ${o.rcmp.slice(1).map((x) => esc(x.label.split(" —")[0])).join(", ")}</h3>
    <p class="fine">The City's rate schedule does not say whether an apartment building's common-area account is billed as Residential (Rate 10) or General (Rate 20). Same building, same ${num(a.sys.kwp, 2)} kW DC / ${num(a.sys.kwac, 1)} kW AC system, 2026 rates.</p>
    <div class="tablewrap"><table><thead><tr><th>Rate code</th><th class="num">Annual cost before solar</th><th class="num">All-in ¢/kWh</th><th class="num">Value of a solar kWh</th><th class="num">Year-1 savings</th><th class="num">Cost after solar</th><th class="num">Payback (yrs)</th><th class="num">IRR</th><th class="num">NPV</th></tr></thead><tbody>
    ${o.rcmp.map((x, i) => `<tr class="${i === 0 ? "best" : ""}"><td>${esc(x.label)}${i === 0 ? " <span class='pill muted'>assumed</span>" : ""}</td><td class="num">${m0(x.base)}</td><td class="num">${c(x.perKwh)}</td><td class="num">${c(x.marg)}</td><td class="num">${x.sav !== null ? m0(x.sav) : "—"}</td><td class="num">${x.after !== null ? m0(x.after) : "—"}</td><td class="num">${x.payback ? x.payback.toFixed(1) : "—"}</td><td class="num">${x.irr !== null ? (x.irr * 100).toFixed(1) + "%" : "—"}</td><td class="num">${x.npv !== null ? m0(x.npv) : "—"}</td></tr>`).join("")}</tbody></table></div>
    ${o.hiLoad ? `<p><b>High house-load check (worst case for savings):</b> if the house meter carries ${o.hiLoad.pct}% of the building's electricity (${num(o.hiLoad.annual)} kWh, peak ${num(o.hiLoad.peak)} kW) instead of ${Math.round(o.loads.annual / nbEndUseSplit(n).total * 100)}%, it costs about ${m0(o.hiLoad.base)} a year on ${esc(a.label.split(" —")[0])} and the same system saves ${o.hiLoad.sav !== null ? m0(o.hiLoad.sav) : "—"} a year${o.hiLoad.payback ? ` (payback ${o.hiLoad.payback.toFixed(1)} years, IRR ${(o.hiLoad.irr * 100).toFixed(1)}%)` : ""}: more of each month's kWh fall in the cheaper block, so each solar kWh is worth less.</p>` : ""}
    <p class="fine">Rate 20 charges three energy prices by monthly volume (first 10,000 kWh, next 90,000, the rest) plus a demand charge on kVA above 45. Rate 10 charges one energy price for every kWh and no demand charge. Neither has time-of-use pricing: the price does not change with the hour or the season, only with how many kWh the account has used that month.</p></div>`;
}
const nbInsightList = (n) => String(n.inp.insights || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
function nbInsightsPanel(n) {
  const L = nbInsightList(n); if (!L.length) return "";
  return `<div class="panel"><h3>Assessment assumptions and insights (go into every customer output)</h3><p class="fine">Solar YYC's approach: where something is uncertain, the numbers use the worst reasonable case and say so.</p><ul class="notes">${L.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
}
/* Design file: an hourly production CSV (8760 rows) from the solar design tool. */
/* The solar design we built (Aurora or similar): panels, module, inverter, production, and its picture. Production comes from the
 * hourly file when one is loaded (each hour capped at the inverter), else from the design's annual figure spread by the Solar YYC
 * Aurora monthly shape (ASSUMED). */
function nbDesign(n) {
  const I = n.inp, D = n.design, W = nbNum(I.moduleW) || 620, pan = nbNum(I.designPanels);
  const kwp = nbNum(I.designKwp) || (pan ? pan * W / 1000 : D ? D.kwp : null); if (!kwp) return null;
  const kwac = nbNum(I.designKwac) || (D && D.kwac) || kwp / (nbNum(I.dcac) || 1.3);
  const ann0 = nbNum(I.designAnnual); let monthly = null, src = "", note = "";
  if (D && D.h && D.h.length >= 8760) {
    const clip = nbNum(I.designKwac) || D.kwac || null; // clip only at an inverter size someone entered
    monthly = nbDesignMonthly(D, kwp, clip); src = `hourly production file ${D.name}${Math.abs(D.kwp - kwp) > 0.05 ? ` (made for ${num(D.kwp, 2)} kW DC, scaled to ${num(kwp, 2)} kW DC)` : ""}${clip ? `, each hour capped at ${num(clip, 1)} kW AC` : ""}`;
    const t = monthly.reduce((a, b) => a + b, 0); if (ann0 && Math.abs(t - ann0) / ann0 > 0.03) note = `The hourly file gives ${num(t)} kWh a year; the design report says ${num(ann0)}. Check that they are the same design.`;
  } else if (ann0) { const sh = Core.SOLAR_REF.shape, t = sh.reduce((a, b) => a + b, 0); monthly = sh.map((f) => ann0 * f / t); src = "the design's annual production, spread by month like Solar YYC's Aurora designs (ASSUMED until the hourly file is loaded)"; }
  const annual = monthly ? monthly.reduce((a, b) => a + b, 0) : null;
  return { name: I.designName || (D && D.name) || "Solar design", panels: pan || Math.round(kwp * 1000 / W), W, kwp, kwac, annual, monthly, yields: monthly ? monthly.map((x) => x / kwp) : null, src, note, hourly: !!(D && D.h) };
}
function nbDesignPanel(n) {
  const I = n.inp, X = nbDesign(n), L = nbLoads(n), inp = (k, label, extra = "", fine = "") => `<label>${label}<input data-nbi="${k}" value="${esc(I[k] ?? "")}" ${extra}>${fine ? `<span class="fine">${fine}</span>` : ""}</label>`;
  const img = n.designImg;
  return `<h4>Solar design — the design we built</h4><p class="fine">Enter the design from Aurora (or upload its picture and let Claude read the numbers), then load its hourly production file. The proposal uses this design as it is; the size sweep below still shows other sizes.</p>
    <div class="formgrid four"><label>Design name / version<input data-nbt="designName" value="${esc(I.designName || "")}" placeholder="e.g. Aurora — Design 2, Nov 20"></label>${inp("designPanels", "Panels", 'inputmode="decimal"')}${inp("moduleW", "Module W", 'inputmode="decimal"', "blank = 620")}${inp("designKwp", "kW DC", 'inputmode="decimal"', "blank = panels × W")}
      ${inp("designKwac", "Inverter kW AC (total)", 'inputmode="decimal"', "for its clipping limit")}${inp("designAnnual", "Production from the design, kWh/yr", 'inputmode="decimal"', "from the design report; blank = the hourly file")}${inp("recDcac", "Recommended DC/AC ratio", 'inputmode="decimal"', "blank = the DC/AC ratio above")}${inp("loadHighPct", "High house-load check, % of building electricity", 'inputmode="decimal"', "worst case for savings; blank = skip")}
      <label class="filebtn">Design picture (PNG or JPG)<input type="file" id="nb_dimg" accept="image/png,image/jpeg,image/webp"></label>
      <label class="filebtn">Hourly production (.csv, 8,760 rows)<input type="file" id="nb_design" accept=".csv,text/csv"></label></div>
    ${img ? `<div class="row gap"><img src="${img.url}" alt="Solar design" style="max-width:340px;max-height:220px;border:1px solid var(--line,#ccc);border-radius:6px"><div><p class="fine">${esc(img.name)}</p><button class="small ghost" data-nb="dread">${img.read && img.read.r ? "Read it again" : "Read the numbers from the picture"}</button> <button class="small ghost" data-nb="dimgclear">Remove picture</button></div></div>${nbDesignReadBox(img)}` : ""}
    ${n.design ? `<p class="fine">Hourly file in use: <b>${esc(n.design.name)}</b> — ${num(n.design.kwp, 2)} kW DC${n.design.kwac ? ` on ${num(n.design.kwac)} kW AC` : ""}, ${num(n.design.annual)} kWh/yr (${num(n.design.annual / n.design.kwp)} kWh/kWp), loaded ${esc(String(n.design.loaded).slice(0, 10))}.</p>` : ""}
    ${X && X.monthly ? `<div class="tablewrap"><table><thead><tr><th>${esc(X.name)}</th>${MONTHS.map((m) => `<th class="num">${m}</th>`).join("")}<th class="num">Year</th></tr></thead><tbody>
      <tr><td>Production kWh</td>${X.monthly.map((v) => `<td class="num">${num(v)}</td>`).join("")}<td class="num"><b>${num(X.annual)}</b></td></tr>
      ${L.kwh ? `<tr><td>Use kWh</td>${L.kwh.map((v) => `<td class="num">${num(v)}</td>`).join("")}<td class="num">${num(L.annual)}</td></tr>` : ""}</tbody></table></div>
      <p class="fine">${X.panels} × ${num(X.W)} W = ${num(X.kwp, 2)} kW DC on ${num(X.kwac, 1)} kW AC: ${num(X.annual)} kWh a year (${num(X.annual / X.kwp)} kWh/kWp)${L.annual ? `, ${Math.round(X.annual / L.annual * 100)}% of the electricity used` : ""}. Production: ${esc(X.src)}.${L.annual && X.annual > L.annual && !isBC(n.f.wsp) ? " <b>More than the yearly use: Alberta's Micro-Generation Regulation sizes a system to the site's own use.</b>" : ""}</p>
      ${X.note ? `<p class="notice warn">${esc(X.note)}</p>` : ""}` : X ? `<p class="fine">${num(X.kwp, 2)} kW DC entered — add the production from the design report or load the hourly file to value it.</p>` : `<p class="fine">No design entered: the proposal uses the Analyzer's recommended size, with production from the Solar YYC Aurora median (ASSUMED).</p>`}`;
}
/* Pictures (design, building) are kept with the project as reduced JPEGs. */
async function nbImgData(file, maxPx = 1600) {
  const bmp = await createImageBitmap(file), sc = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * sc); cv.height = Math.round(bmp.height * sc);
  const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(bmp, 0, 0, cv.width, cv.height);
  return { name: file.name, url: cv.toDataURL("image/jpeg", 0.85), w: cv.width, h: cv.height, at: new Date().toISOString() };
}
async function nbImgLoad(file, key) {
  const p = project(); if (!p) return; const n = nbState(p); nbCollect(p);
  try { n[key] = await nbImgData(file); await saveProject(p); render(); toast(key === "designImg" ? "Design picture saved — Claude is reading it." : "Building picture saved with the project."); if (key === "designImg") nbDesignRead(); }
  catch (e) { toast("That picture could not be read: " + (e.message || e), "bad"); }
}
/* Claude reads the design picture: printed numbers first; when the picture is only a roof layout (no numbers), it counts the panels.
 * Claude only sees about 1.2 megapixels per picture, so a wide screenshot is also sent as left and right halves for small print.
 * The answer is shown under the picture and applied only when the person presses "Use these values". */
const NB_SAMPLE_ERR = { images_unavailable: "This view can't send pictures to Claude. Open the Analyzer in claude.ai or the Claude desktop app, and allow pictures when Claude asks (or in the page's Permissions menu).",
  not_granted: "Sending pictures to Claude was not allowed for this page. Allow it from the page's Permissions menu, then try again.", image_rejected: "Claude could not open that picture (it must be a PNG, JPEG, WebP or GIF under 20 MB). Save it again as PNG or JPEG and re-upload it.",
  rate_limited: "Claude is busy — wait a minute and try again.", cancelled: "Stopped." };
async function nbDesignRead() {
  const p = project(), n = nbState(p), img = n.designImg; if (!img) return;
  if (!sampleFn) { img.read = { error: "Reading pictures needs this page open in claude.ai or the Claude desktop app." }; render(); return; }
  img.read = { busy: true }; render();
  try {
    sampleLimits = sampleLimits || await sampleFn.limits().catch(() => null);
    const L = sampleLimits && sampleLimits.images; if (!L) throw { code: "images_unavailable" };
    const bmp = await createImageBitmap(await (await fetch(img.url)).blob()), blobs = [];
    const cut = async (x0, w) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = bmp.height; cv.getContext("2d").drawImage(bmp, x0, 0, w, bmp.height, 0, 0, w, bmp.height); return canvasJpeg(cv); };
    blobs.push(await cut(0, bmp.width));
    if (bmp.width > 1100 && (L.maxCount || 1) >= 3) { const h = Math.round(bmp.width * 0.55); blobs.push(await cut(0, h), await cut(bmp.width - h, h)); }
    const r = await sampleFn.json(`You are looking at ${blobs.length > 1 ? `${blobs.length} pictures: the whole screenshot, then its left and right halves enlarged for small print` : "a screenshot"} of a rooftop solar design (Aurora Solar or similar) for Solar YYC, an Alberta solar installer.
1. Read every value PRINTED in the picture: number of panels/modules, module wattage and model, system size kW DC, inverter model and kW AC, annual production kWh, design name.
2. If the number of panels is NOT printed, count the solar panels drawn on the roof (dark rectangles in a grid). Count carefully, array by array.
3. Never guess a value that is neither printed nor countable: use null.
Reply with ONLY JSON: {"panels": number|null, "panels_how": "printed"|"counted"|null, "module_w": number|null, "module_name": text|null, "kw_dc": number|null, "inverter_kw_ac": number|null, "inverter_name": text|null, "annual_kwh": number|null, "design_name": text|null, "seen": "one sentence: what the picture shows and which numbers are printed"}`, { images: blobs, modelTier: "complex" });
    if (!r || typeof r !== "object") throw { code: "empty" };
    img.read = { r, at: new Date().toISOString() };
  } catch (e) { img.read = { error: NB_SAMPLE_ERR[e && e.code] || `Claude could not read the picture${e && e.code ? ` (${e.code})` : ""}. Enter the numbers by hand.` }; }
  await saveProject(p).catch(() => {}); render();
}
function nbDesignReadUse() {
  const p = project(), n = nbState(p), r = n.designImg && n.designImg.read && n.designImg.read.r; if (!r) return;
  const I = n.inp, put = (k, v) => { if (v !== null && v !== undefined && v !== "") I[k] = v; };
  put("designPanels", nbNum(r.panels)); put("moduleW", nbNum(r.module_w)); put("designKwp", nbNum(r.kw_dc)); put("designKwac", nbNum(r.inverter_kw_ac)); put("designAnnual", nbNum(r.annual_kwh));
  if (r.design_name) I.designName = String(r.design_name); if (r.module_name) I.moduleName = String(r.module_name); if (r.inverter_name) I.invName = String(r.inverter_name);
  saveProject(p).then(() => { render(); toast("Design values filled in from the picture — check them, then Save and calculate."); });
}
function nbDesignReadBox(img) {
  const R = img && img.read; if (!R) return "";
  if (R.busy) return `<p class="box"><span class="spin"></span> Claude is reading the design picture…</p>`;
  if (R.error) return `<p class="notice warn">${esc(R.error)}</p>`;
  const r = R.r, items = [["Panels", r.panels !== null && r.panels !== undefined ? `${num(+r.panels)}${r.panels_how === "counted" ? " (counted on the roof — no count printed)" : ""}` : null], ["Module", [r.module_w ? `${num(+r.module_w)} W` : "", r.module_name || ""].filter(Boolean).join(" ") || null],
    ["kW DC", r.kw_dc ? num(+r.kw_dc, 2) : null], ["Inverter", [r.inverter_kw_ac ? `${num(+r.inverter_kw_ac, 1)} kW AC` : "", r.inverter_name || ""].filter(Boolean).join(" ") || null], ["Production", r.annual_kwh ? `${num(+r.annual_kwh)} kWh/yr` : null]].filter((x) => x[1]);
  const missing = ["module W", "inverter kW AC", "production"].filter((x, i) => ![r.module_w, r.inverter_kw_ac, r.annual_kwh][i]);
  return `<div class="box"><p class="fine">${esc(r.seen || "")}</p>${items.length ? `<p>Claude read: ${items.map(([k, v]) => `<b>${esc(k)}</b> ${esc(v)}`).join(" · ")}</p><button class="small primary" data-nb="duse">Use these values</button>` : `<p>No design numbers are printed in this picture.</p>`}
    ${missing.length ? `<p class="fine">Not in the picture: ${missing.join(", ")} — enter ${missing.length > 1 ? "them" : "it"} from the Aurora design report, or load the hourly file.</p>` : ""}</div>`;
}
async function nbDesignLoad(file) {
  const p = project(), n = nbState(p);
  const text = await file.text(), rows = text.split(/\r?\n/).filter((l) => l.trim());
  const vals = []; for (const l of rows.slice(1)) { const cells = l.split(",").map((c) => c.replace(/"/g, "").trim()); const v = +cells[cells.length - 1]; if (!isNaN(v)) vals.push(v); }
  if (vals.length < 8760) return toast(`That file has ${vals.length} hourly values; an hourly production file needs 8,760 (one year).`, "bad");
  n.designRaw = { name: file.name, h: vals.slice(0, 8760), loaded: new Date().toISOString() }; n.design = null;
  const ok = nbDesignFinish(n); await saveProject(p); render();
  const annual = n.designRaw ? n.designRaw.h.reduce((a, b) => a + b, 0) : n.design.annual;
  toast(ok ? `Hourly production loaded: ${Math.round(annual).toLocaleString()} kWh a year.` : `Hourly production saved (${Math.round(annual).toLocaleString()} kWh a year) — enter the number of panels to use it.`);
}
/* Turn the uploaded hourly file into the design once its size (panels × W, or kW DC) is known. */
function nbDesignFinish(n) {
  const R = n.designRaw, I = n.inp; if (!R) return !!n.design;
  const kwp = nbNum(I.designKwp) || (nbNum(I.designPanels) ? nbNum(I.designPanels) * (nbNum(I.moduleW) || 620) / 1000 : null); if (!kwp) return false;
  const h = R.h, annual = h.reduce((a, b) => a + b, 0), monthly = Array(12).fill(0); h.forEach((x, i) => { monthly[NB_MDAYS_CUM.findIndex((c) => c > Math.floor(i / 24)) - 1] += x; });
  const inv = nbNum(I.designKwac), peak = Math.max(...h);
  n.design = { name: R.name, kwp, kwac: inv, annual, monthly, h: h.map((x) => Math.round(x / kwp * 1e5) / 1e5), clipRatio: inv ? peak / inv : 0.98, peak, loaded: R.loaded };
  n.designRaw = null; return true;
}
document.addEventListener("change", (e) => { const f0 = e.target.files && e.target.files[0]; if (f0 && (e.target.id === "nb_dimg" || e.target.id === "nb_dimg_q")) nbImgLoad(f0, "designImg"); if (f0 && e.target.id === "nb_bimg") nbImgLoad(f0, "bldgImg"); });
document.addEventListener("change", (e) => { if (e.target.id === "nb_design" || e.target.id === "nb_design_q") { const f = e.target.files[0]; if (f) { const p = project(); if (p) nbCollect(p); nbDesignLoad(f); } } });

/* ---------- wiring */
const n0 = (p) => nbState(p);
function nbCollect(p) {
  const n = nbState(p);
  $$("[data-nbf]").forEach((el) => { const k = el.dataset.nbf, ex = n.ex[k], v = el.value.trim(); if (ex && String(ex.value) === v) delete n.f[k]; else if (v === "" && !ex) delete n.f[k]; else n.f[k] = v; });
  $$("[data-nbs]").forEach((el) => { const r = n.endUses && n.endUses.rows[+el.dataset.nbs], v = nbNum(el.value); if (r && v !== null && v !== nbNum(r.share)) { r.share = Math.max(0, Math.min(100, v)); r.shareSrc = "entered"; } });
  $$("[data-nbm]").forEach((el) => { const arr = el.dataset.nbm === "kwh" ? n.monthlyKwh : n.monthlyKw; arr[+el.dataset.i] = nbNum(el.value); });
  $$("[data-nbi]").forEach((el) => { const k = el.dataset.nbi; if (el.type === "checkbox") n.inp[k] = el.checked; else if (el.tagName === "SELECT") n.inp[k] = el.value; else { const x = nbNum(el.value); n.inp[k] = el.value.trim() === "" ? (k === "esc" ? escDefault(n.f.wsp) : NB_DEF[k] ?? null) : x; } });
  $$("[data-nbt]").forEach((el) => { n.inp[el.dataset.nbt] = el.value.trim() || null; });
  const dq = $("#nb_drive_q"); if (dq && dq.value.trim()) n.driveLink = dq.value.trim();
  $$("[data-nbq]").forEach((el) => { if (el.value !== el.defaultValue) { const v = el.value.trim(); n.inp[el.dataset.nbq] = v === "" ? null : nbNum(v); } }); // the "Make the quote" box
  $$("[data-nbu]").forEach((el) => { const m = (n.models || [])[+el.dataset.i]; if (!m) return; const k = el.dataset.nbu;
    if (k === "on") m.off = !el.checked;
    else if (k === "unit") m.unit = el.value.trim() || null;
    else { const v = nbNum(el.value); if (v !== m[k]) { m[k] = v; if (k === "annual") { m.monthly = m.monthly && v !== null ? (() => { const t = m.monthly.reduce((a, b) => a + b, 0); return t ? m.monthly.map((x) => x * v / t) : null; })() : m.monthly; m.src = `${m.manual ? "entered by hand" : (m.file + " — edited by hand")}`; } } } });
  const w = $("#nb_wsp"); if (w) { if (w.value !== n.f.wsp) { const oldDef = escDefault(n.f.wsp); n.f.wsp = w.value; n.f.rate = ""; if (n.inp.esc === oldDef || n.inp.esc === NB_DEF.esc) n.inp.esc = escDefault(w.value); } }
  const r = $("#nb_rate"); if (r && r.value) n.f.rate = r.value;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-nb]"); if (!b) return; const p = project(); if (!p) return; const a = b.dataset.nb;
  if (a === "stop") { const sc = st.pending.nbscan; if (sc && sc.ctl) sc.ctl.abort(); st.pending.nbscan = null; render(); return; }
  nbCollect(p);
  if (a === "save") { await saveProject(p); render(); toast("Details saved."); return; }
  if (a === "unitadd") { const n = n0(p); n.models = n.models || []; n.models.push({ file: `Unit entered ${n.models.length + 1}`, unit: null, software: null, annual: null, monthly: null, peak: null, src: "entered by hand", manual: true }); await saveProject(p); render(); return; }
  if (a === "unitdel") { const n = n0(p); (n.models || []).splice(+b.dataset.i, 1); await saveProject(p); render(); return; }
  if (a === "quick") { nbQuick(); return; }
  if (a === "dread") { nbDesignRead(); return; }
  if (a === "duse") { nbDesignReadUse(); return; }
  if (a === "dimgclear" || a === "bimgclear") { const n = n0(p); if (a === "dimgclear") n.designImg = null; else n.bldgImg = null; await saveProject(p); render(); return; }
  if (a === "est" || a === "estyes") { n0(p).estDeclined = false; nbEstimate(); return; }
  if (a === "estno") { n0(p).estDeclined = true; await saveProject(p); render(); return; }
  if (a === "estuse" || a === "estunuse") { const n = n0(p); if (n.est) n.est.used = a === "estuse"; await saveProject(p); render(); toast(a === "estuse" ? "Estimate in use — it is labelled ASSUMED in the results." : "Estimate no longer used."); return; }
  if (a === "drive") { const l = ($("#nb_drive") || {}).value || ""; nbScanDrive(l.trim()); return; }
  if (a === "run") { await saveProject(p); try { st.pending.nbres = { pid: p.id, out: nbRun(p) }; } catch (err) { st.pending.nbres = { pid: p.id, error: err.message }; } render(); }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "nb_files") { const f = [...e.target.files]; if (f.length) nbScan(f); }
  if (e.target.id === "p_prov") { const p = project(); if (p) { p.province = e.target.value; saveProject(p).then(() => { render(); toast(`Province: ${Core.PROVINCES[p.province]}.`); }); } return; }
    if (e.target.id === "p_type") { const p = project(); if (p) { p.type = e.target.value; saveProject(p).then(() => { render(); toast(`Assessment type: ${ATYPES[p.type].label}.`); }); } return; }
  if (e.target.id === "nb_wsp") { const p = project(); if (p) { nbCollect(p); render(); } }
});



/* ---------- Proposal outputs to Google Drive (new build + solar design): the Solar YYC proposal deck from the
   team template, plus the calculation workbook (live formulas), filed in the project's Drive folder. Older copies
   of both are replaced so the folder holds one current version of each. */
const NB_TEMPLATE_DECK = "130o8_JHl4WuahvWCAV3jCi_-JaOi0ZZnDRwYTyWmql8"; // Commercial Deals / TEMPLATE - New Build Solar Proposal (Solar YYC Energy Analyzer), made from the Wexford deck (Oct 29, 2026)
const GS = "Google Slides";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// Every {{token}} on the template. Numbers are computed here (nbDeckValues); the text boxes in NB_NARR are written by Claude.
const NB_DECK_TOKENS = ["a1", "a1l", "a2", "a2l", "a3", "a3l", "a4", "a4l", "a_card1", "a_card2", "a_card3", "a_card3l", "a_consumption", "a_delivery", "a_energy", "a_head2", "a_peak", "a_profile", "address", "b_consumption", "b_delivery", "b_energy", "b_peak", "b_profile", "bt1", "bt1b", "bt1d", "bt1e", "bt1k", "bt1t", "bt2", "bt2b", "bt2d", "bt2e", "bt2k", "bt2t", "bt3", "bt3b", "bt3d", "bt3e", "bt3k", "bt3t", "bt_head", "c1a", "c1b", "c1c", "c2a", "c2b", "c2c", "c3a", "c3b", "c3c", "c4a", "c4b", "c4c", "c5a", "c5b", "c5c", "c6a", "c6b", "c6c", "c_intro", "c_note", "cca_pct", "client", "contact", "d_caption", "d_inverter", "d_modules", "d_monitoring", "d_racking", "d_tiein", "date", "delivery_basis", "f_cca", "f_cost", "f_itc", "f_kwdc", "f_kwh", "f_net", "f_ret", "f_sav", "fin_head", "fin_price", "fin_sav", "fin_tax", "h1c0", "h1c1", "h1c2", "h1c3", "h2c0", "h2c1", "h2c2", "h2c3", "h3c0", "h3c1", "h3c2", "h3c3", "h4c0", "h4c1", "h4c2", "h4c3", "h5c0", "h5c1", "h5c2", "h5c3", "h6c0", "h6c1", "h6c2", "h6c3", "h7c0", "h7c1", "h7c2", "h7c3", "h8c0", "h8c1", "h8c2", "h8c3", "h_intro", "h_san1", "h_san2", "h_san_h", "h_src", "h_why", "h_why_h", "i1c0", "i1c1", "i1c2", "i2c0", "i2c1", "i2c2", "i3c0", "i3c1", "i3c2", "i4c0", "i4c1", "i4c2", "i5c0", "i5c1", "i5c2", "inc_intro", "inc_src", "insight", "m1", "m10", "m11", "m12", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "opps", "permit_time", "pf_text", "price_label", "price_range", "prod_kwh", "project_title", "rate_class", "rate_heading", "s_needs", "savings_opp", "sched_note", "step2", "sum_case", "sum_change", "sum_rec", "sum_solve", "tiein_panel", "v_commission", "v_permits"];
// Text boxes Claude writes, with the longest text that fits each box on the template (characters, from the Wexford deck).
// chg_factors and fin_excl are not template boxes: they are joined to computed sentences (nbCompose).
const NB_NARR = {"sum_rec": 300, "chg_factors": 160, "s_needs": 150, "b_profile": 233, "opps": 63, "b_energy": 216, "delivery_basis": 27, "b_delivery": 190, "h_intro": 152, "h_why_h": 28, "h_why": 176, "h_san_h": 28, "h_san1": 328, "h_san2": 367, "h_src": 187, "d_monitoring": 38, "d_racking": 56, "d_tiein": 51, "rate_heading": 60, "a_card1": 181, "a_card2": 191, "a_card3l": 20, "a_card3": 170, "a_head2": 52, "a1l": 20, "a1": 260, "a2l": 20, "a2": 320, "a3l": 30, "a3": 131, "a4l": 20, "a4": 225, "a_profile": 141, "a_energy": 137, "a_delivery": 210, "insight": 210, "fin_excl": 120, "inc_intro": 140, "inc_src": 99, "i1c0": 43, "i1c1": 137, "i1c2": 88, "i2c0": 42, "i2c1": 80, "i2c2": 36, "i3c0": 34, "i3c1": 95, "i3c2": 62, "i4c0": 41, "i4c1": 49, "i4c2": 22, "i5c0": 34, "i5c1": 58, "i5c2": 33, "c_note": 183, "v_permits": 87, "v_commission": 134, "permit_time": 14, "sched_note": 512, "step2": 97};
// The Wexford deck (Oct 29, 2026) is the house style: plain words, conservative, every number from the data.
const NB_NARR_EXAMPLE = {
 "sum_rec": "A 44.64 kW DC rooftop solar system: 72 JA Solar 620 W panels and one 30 kW AC Solis inverter, on the south wing roof the architect set aside for solar. It makes about 48,200 kWh a year, 33% of the house meter's use. At 30 kW AC it qualifies for the City's standard net metering, the fastest approval.",
 "chg_factors": "The City's rate code, EV charging on the house meter, the engineers' findings, future rate increases and eligibility for the federal tax credit and CCA.",
 "s_needs": "We also need the site electrical contractor's name: they install the step-up transformer and breaker in house panel PP-H0, which are not in our price.",
 "b_profile": "About 148,000 kWh a year (energy model, no EV charging). Peaks are estimated (the model gives none) with a 45% load factor: average hour ÷ busiest hour, not the 95% power factor. January: 18,900 kWh ÷ 744 h ÷ 0.45 = 56 kW, or 59 kVA.",
 "opps": "Solar PV + Import/Export Monitoring; EV charger load management",
 "b_energy": "Penticton's City rate bundles energy, delivery and transmission into one price per kWh. On Rate 20 it steps down with monthly use: 14.76¢ for the first 10,000 kWh, then 11.63¢. About $20,900 a year, 91% of this bill.",
 "delivery_basis": "Billed on Peak Demand (kVA)",
 "b_delivery": "Rate 20 charges $13.45 a month per kVA of peak above 45 kVA, with a 75% ratchet for 364 days, plus $24.94 a month. About $2,100 a year (9%). Below 90% power factor the City adds a surcharge.",
 "h_intro": "The energy model reports the whole building's electricity by end use, not just the house meter. We reasonably split the site meters and the house meter.",
 "h_why_h": "Why 20% for electric heating",
 "h_why": "The corridor and stair baseboards and service-room heaters are on house panels. The suites' heat pumps are on suite meters, and a gas make-up air unit ventilates the corridors.",
 "h_san_h": "Sanity check and EV charging",
 "h_san1": "RDH Building Engineering study of 39 older BC apartment buildings found common meters used about 45 kWh per m² a year, about 43% of their electricity. This building comes out at 15 kWh per m² and 24%, because its suites heat and cool electrically on their own meters. The engineer's house panel schedules will confirm the split.",
 "h_san2": "EV charging is not in the energy model, so it is not in these figures. The 16 chargers are on the house meter; with charger load management, daily use of about 15 kWh per port would add about 87,600 kWh and $10,250 a year. With that extra load every month is above 10,000 kWh, so each solar kWh saves 11.63¢ and year-1 savings would be about $5,600 instead of $6,106.",
 "h_src": "Source: Energy Model Report V0.2 (IESVE, Appendix F); RDH Building Engineering, Energy Consumption and Conservation in Mid- and High-Rise Residential Buildings in British Columbia (2012).",
 "d_monitoring": "Solis monitoring + import/export meter",
 "d_racking": "Rails fastened to the roof trusses (engineer to confirm)",
 "d_tiein": "PP-H0 via 45 kVA step-up + 40 A breaker (by others)",
 "rate_heading": "How the City prices the shared-area power (Rate 20, General)",
 "a_card1": "Each month the City adds up the kWh used, then prices them in steps: the first 10,000 kWh at 14.76¢ each, the rest at 11.63¢. The time of day doesn't matter, only the month's total.",
 "a_card2": "Solar lowers the month's total, so the kWh it saves come off the top step: 11.63¢ in the busier months (October to April, and July) and 14.76¢ in the lighter ones. We use the average, 12.67¢.",
 "a_card3l": "Example, January: ",
 "a_card3": "18,900 kWh costs 10,000 × 14.76¢ + 8,900 × 11.63¢ = $2,511. Solar makes about 1,240 kWh, so the City bills 17,660 kWh. All 1,240 kWh came off the 11.63¢ step: $144 saved.",
 "a_head2": "Why 30 kW AC, and what the City confirmed (Oct 2026)",
 "a1l": "Faster approval: ",
 "a1": "30 kW AC is the City's limit for standard net metering. Bigger systems need a Council-approved power purchase agreement, which adds time and an unknown buy-back rate. The City confirmed the limit is AC, so 44.64 kW of panels on one 30 kW AC inverter qualifies.",
 "a2l": "Credits: ",
 "a2": "kWh sent to the grid at midday are credited 1:1. Unused credits carry forward month to month and also cover the electric and water base charges and water use; the City pays out a surplus on request (about $25 per cheque). At this size solar never makes more than the building uses in a month, so credits rarely build up.",
 "a3l": "Rate code, not yet confirmed: ",
 "a3": "we price the cautious case, General Rate 20. On Residential Rate 10 (14.38¢ for every kWh) solar would save about $820 more a year.",
 "a4l": "Over 25 years: ",
 "a4": "utility costs rise 4.5% a year: Penticton's increases since 2023 average about 4.6% a year, and FortisBC's wholesale increases (most of the City's cost) averaged 5.3% a year in 2024 to 2026. Panels lose 0.4% of output a year.",
 "a_profile": "Same estimated house load. The 30 kW AC system supplies about 48,200 kWh a year, 33% of it, and never more than the building uses in a month.",
 "a_energy": "Solar replaces about 48,200 kWh a year at 11.63¢ or 14.76¢ each (page 8). Energy charges fall from about $20,900 to about $14,800 a year.",
 "a_delivery": "Unchanged at about $2,100 a year. We don't count on solar to lower the monthly peak, because one cloudy hour can set it. EV charger load management (chargers share a set power limit) keeps the peak from rising.",
 "insight": "72 modules (44.64 kW DC) on the south wing's east, south and west roof faces, one 30 kW AC inverter: about 48,200 kWh a year (1,079 kWh per kW). The design already counts shading, losses and the inverter limit.",
 "fin_excl": "The step-up transformer and 40 A breaker in PP-H0 are by the site electrical contractor.",
 "inc_intro": "Programs we found on Oct 23, 2026. They change often, so we confirm each before you apply. The City of Penticton offers no developer grants.",
 "inc_src": "Sources: FortisBC; Canada Revenue Agency; CMHC; Province of BC; BC Hydro (program pages, Oct 2026).",
 "i1c0": "FortisBC new multi-unit residential rebates",
 "i1c1": "Heat pumps ($2,000 per suite unit for split systems under 5.4 tonnes), LED lighting, appliances. Penticton is in FortisBC's service area.",
 "i1c2": "Strong: 146 suites with ductless heat pumps. Approval needed before equipment is bought.",
 "i2c0": "30% Clean Technology ITC and CCA (federal)",
 "i2c1": "30% refundable tax credit on solar and battery cost, plus accelerated CCA (100%)",
 "i2c2": "Included in this proposal's numbers.",
 "i3c0": "CMHC MLI Select and ACLP (federal)",
 "i3c1": "Insured or low-cost construction loans; energy points at 25%, 50% or 60% better than NECB 2020.",
 "i3c2": "If rental. Ask the energy modeller for the % better than NECB.",
 "i4c0": "GST purpose-built rental rebate (federal)",
 "i4c1": "100% of GST on new rental buildings of 10+ units.",
 "i4c2": "If rental, not strata.",
 "i5c0": "BC property transfer tax exemption",
 "i5c1": "Full exemption for new purpose-built rental, 2025 to 2030.",
 "i5c2": "If sold or transferred as rental.",
 "c_note": "Not in our price: the 45 kVA step-up transformer and 40 A breaker in PP-H0 (site electrical contractor). The City confirmed its 30 kW limit is AC, so the system's size is not at risk.",
 "v_permits": "The City approves the net metering application; building and electrical permits follow.",
 "v_commission": "we test the system, pass the electrical and building inspections and the fire department's sign-off; the City then installs its meter.",
 "permit_time": "Up to 6 months",
 "sched_note": "The City signs a net metering agreement before it issues the building permit and allows up to 6 months to review it (it hopes to speed this up in 2027); the building permit follows within about 14 days. Panels take 4–6 weeks to arrive, so we order them as permits near. Installation assumes the site electrician has installed the transformer and breaker. Commissioning covers inspections, the fire department's sign-off and the City's meter and interconnection agreement. Total: about 5 to 8 months from signing.",
 "step2": "Confirm timelines and any open details with the City of Penticton; finalize the design and quote."
};
const colName = (i) => Kit.colName(i);
const nbM0 = (x) => "$" + Math.round(x).toLocaleString("en-CA");
const nbM2 = (x) => { const r = Math.round(x * 100) / 100; return "$" + (Number.isInteger(r) ? r.toLocaleString("en-CA") : r.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })); };
const nbK = (x) => Math.round(x).toLocaleString("en-CA");
const nbR = (x, s) => Math.round(x / s) * s;
const nbYr = (x) => (x === null || x === undefined || !isFinite(x) ? "over 25" : x.toFixed(1));
const NB_MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function nbOutNames(p) { return { deck: `${p.name} - Solar Proposal`, wb: `${p.name} - Solar Calculations.xlsx`, base: p.name }; }
function nbClient(p, n) { return (n.inp.clientName || "").trim() || String(p.name || "").split(" - ")[0].trim() || p.name; }
function nbRateShort(wsp, rc) {
  let lab = ""; try { lab = Core.rateLabel(wsp, rc) || ""; } catch (e) { lab = ""; }
  if (!lab && typeof PE_RATES !== "undefined" && PE_RATES[rc]) lab = PE_RATES[rc].label;
  if (!lab) return rc ? `Rate ${rc}` : "rate to confirm";
  const [a, b] = lab.split(" — "); return b ? `${a.trim()}, ${b.split(/[,(]/)[0].trim()}` : a.trim();
}

/* Values the analyzer computes itself (numbers are never left to the writer). */
function nbDeckValues(p, n, o) {
  const r = o.rec, f = r.fin, L = o.loads, I = n.inp, pf = nbNum(I.pf) || 0.95, EU = nbEndUseSplit(n), fo = C_FO(I), bc = isBC(n.f.wsp);
  const prodM = n.design ? nbDesignMonthly(n.design, r.kwp, r.kwac) : null;
  const sav25 = f.rows.reduce((a, x) => a + x.savings, 0), ccaTax1 = f.rows[0].ccaTax, net = r.cost - f.credit - ccaTax1 - r.annual;
  const kvaM = L.kw.map((x) => x / pf), kvaAvg = kvaM.reduce((a, b) => a + b, 0) / 12, kvaMax = Math.max(...kvaM), mMax = kvaM.indexOf(kvaMax);
  const rs = nbRateShort(n.f.wsp, n.f.rate), pc = (x) => +(x * 100).toFixed(2) + "%", common = !!L.common;
  const eff = f.effPayback, itcP = pc(fo.itcRate), ccaP = pc(fo.ccaFirst);
  const pb = (sav, capex, over = {}) => Core.solarFinance({ annual1: sav, capex, ...fo, ...over });
  const marg = o.rr && o.rr.marg && o.rr.marg.every((x) => x !== null) ? o.rr.marg : null;
  const v = {
    project_title: String(nbv(n, "project_name") || p.name.split(" - ").slice(1).join(" - ") || p.name),
    address: p.location || String(nbv(n, "address") || ""), contact: p.contact || "", date: new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" }),
    client: nbClient(p, n), tiein_panel: (I.panelName || "").trim() || "house panel",
    sum_solve: `${common ? "The shared areas" : "The building"} will use about ${nbK(nbR(L.annual, 1000))} kWh a year${common ? " on the house meter" : ""}: about ${nbM0(nbR(o.baseCost, 100))} in ${new Date().getFullYear()}, rising about ${pc(I.esc)} a year, for the life of the building.`,
    sum_case: `${nbM0(r.cost)} before GST. About ${nbM0(nbR(r.annual, 100))} saved in year 1 and ${nbM0(nbR(sav25, 1000))} over 25 years. With the ${itcP} federal tax credit (${nbM0(f.credit)}) and the ${ccaP} first-year CCA write-off, the system pays for itself in about ${nbYr(eff)} years. 25-year return (IRR): ${(f.irr * 100).toFixed(1)}%.`,
    d_modules: `${r.mods} × ${(I.moduleName || "").trim() ? I.moduleName.trim() + " " : ""}${num(o.modW)} W (${num(r.kwp, 2)} kW DC)`,
    d_inverter: `1 × ${(I.invName || "").trim() ? I.invName.trim() + " " : ""}${num(r.kwac)} kW AC`,
    d_caption: `${r.mods} × ${num(o.modW)} W modules, ${num(r.kwp, 2)} kW DC, one ${num(r.kwac)} kW AC inverter`,
    prod_kwh: nbK(r.prod),
    b_consumption: `${nbK(L.annual)} kWh (${common ? "house meter, " : ""}estimated)`, b_peak: `${Math.round(kvaAvg)} kVA; ${Math.round(kvaMax)} in ${NB_MON[mMax]} (estimated)`,
    pf_text: `${Math.round(pf * 100)}% (assumed)`, rate_class: `${rs} (assumed)`,
    price_range: marg ? (Math.min(...marg) === Math.max(...marg) ? `${(marg[0] * 100).toFixed(1)}¢ / kWh` : `${(Math.min(...marg) * 100).toFixed(1)} to ${(Math.max(...marg) * 100).toFixed(1)}¢ / kWh`) : `${(o.baseCost / L.annual * 100).toFixed(1)}¢ / kWh all-in`,
    a_consumption: `${nbK(Math.max(0, L.annual - r.prod))} kWh from the grid (solar: ${nbK(r.prod)} kWh)`, a_peak: `${Math.round(kvaAvg)} kVA (solar not counted)`,
    savings_opp: `About ${nbM0(r.annual)} saved in year 1 (${Math.round(r.annual / o.baseCost * 100)}% of the bill) and about ${nbM0(nbR(sav25, 1000))} over 25 years. Effective payback is ${nbYr(eff)} years after the ${itcP} ITC and CCA.`,
    f_kwdc: num(r.kwp, 2), price_label: bc ? "Price before GST (PST included)" : "Price before GST", f_cost: nbM0(r.cost), f_itc: nbM0(f.credit), f_cca: nbM0(ccaTax1), f_sav: nbM0(r.annual), f_net: nbM0(net),
    f_ret: Math.round((f.credit + ccaTax1 + r.annual) / r.cost * 100) + "%", f_kwh: nbK(r.prod), cca_pct: ccaP,
    fin_head: `${nbYr(eff)} years effective payback, after the tax credit and CCA. 25-year IRR ${(f.irr * 100).toFixed(1)}%; about ${nbM0(nbR(sav25, 1000))} of savings over 25 years.`,
    fin_price_head: `Price: ${nbM0(r.cost)} before GST${bc ? " (PST included)" : ""}, for the solar system wired to the tie-in point. `,
    fin_tax: `${itcP} refundable Clean Technology Investment Tax Credit; CCA: ${ccaP} of the cost after the credit is written off in year 1 (Class 43.1 clean energy equipment in use 2025 to 2029, Bill C-15), saving tax at a ${pc(fo.taxRate)} rate (confirm with your tax advisor). This assumes taxable income in the first year.`,
    fin_sav: `Savings on ${rs} (assumed), rising ${pc(I.esc)} a year, with panels losing ${pc(fo.degr)} of output a year.`,
    c_intro: `What would move the numbers most. Today's case: ${nbM0(r.annual)} saved in year 1; payback ${nbYr(eff)} years after the tax credit and CCA.`,
  };
  for (let i = 0; i < 12; i++) v["m" + (i + 1)] = prodM ? nbK(prodM[i]) : "";
  // Bill table: highest and lowest month and the full year, from the tariff engine's line items
  const mons = (o.site && o.site.lines) || [];
  const split = (m, i) => { const z = { kwh: L.kwh[i], e: 0, d: 0, b: 0, t: 0 }; (m.lines || []).forEach((x) => { const a = +x.amount || 0; z.t += a; if (x.basis === "per_kwh") z.e += a; else if (/per_kva|per_kw(?!h)/.test(x.basis || "")) z.d += a; else z.b += a; }); return z; };
  const B = mons.map(split);
  if (B.length === 12) {
    const hi = B.reduce((a, x, i) => (x.t > B[a].t ? i : a), 0), lo = B.reduce((a, x, i) => (x.t < B[a].t ? i : a), 0);
    const yr = B.reduce((a, x) => ({ kwh: a.kwh + x.kwh, e: a.e + x.e, d: a.d + x.d, b: a.b + x.b, t: a.t + x.t }), { kwh: 0, e: 0, d: 0, b: 0, t: 0 });
    v.bt_head = `Estimated bill, ${rs}${+I.evPorts ? " (no EV)" : ""}`;
    [[`${NB_MON[hi]} (highest month)`, B[hi]], [`${NB_MON[lo]} (lowest month)`, B[lo]], ["Full year", yr]].forEach(([lab, z], i) => {
      const k = "bt" + (i + 1); v[k] = lab; v[k + "k"] = nbK(z.kwh); v[k + "e"] = nbM0(z.e); v[k + "d"] = nbM0(z.d); v[k + "b"] = nbM0(z.b); v[k + "t"] = nbM0(z.t); });
  } else { v.bt_head = `Estimated bill, ${rs}`; for (let i = 1; i <= 3; i++) for (const s of ["", "k", "e", "d", "b", "t"]) v[`bt${i}${s}`] = ""; }
  // What could change the result: each case re-run through the same finance model
  const rows = [], baseMarg = (o.rcmp || []).find((x) => x.rc === n.f.rate)?.marg ?? (o.rr && o.rr.margAvg);
  const cell = (sav, fin) => `${nbM0(Math.abs(sav - r.annual) < 1 ? sav : nbR(sav, 100))} / ${nbYr(fin.effPayback)} years${fin.effPayback != null && eff != null && fin.effPayback < eff - 0.05 ? " (better)" : ""}`;
  const alt = (o.rcmp || []).find((x) => x.rc !== n.f.rate && x.sav != null);
  if (alt) rows.push([`Billed on ${nbRateShort(n.f.wsp, alt.rc)} instead`, `Each solar kWh is worth about ${cents(alt.marg)} instead of ${cents(baseMarg)}. Year-1 savings and payback:`, cell(alt.sav, pb(alt.sav, r.cost))]);
  if (+I.evPorts > 0) {
    const ports = +I.evPorts, evE = MDAYS.map((d) => ports * (+I.evKwhDay || 0) * d), evPk = I.evManaged ? 0 : ports * (+I.evKw || 0);
    const kwh = L.kwh.map((x, i) => x + evE[i]), kw = L.kw.map((x) => x + evPk), Y = o.yields, Yk = Y && Y.design ? nbYields(n, r.kwp, r.kwac) : Y;
    try { const R = nbProject(n, { kwh, kw, solar: { kwp: r.kwp, kwac: r.kwac, yields: Yk.yields, capex: r.cost } }), S = R.sites[0].S && R.sites[0].S.solar;
      if (S && !S.error) { const sv = I.basis === "full" ? S.full : S.cautious ?? S.full;
        rows.push(["EV charging is added to the house meter", `${num(ports)} chargers at about ${num(+I.evKwhDay || 0)} kWh a day each add about ${nbK(nbR(evE.reduce((a, b) => a + b, 0), 100))} kWh a year. The power bill rises either way.`, cell(sv, pb(sv, r.cost))]); } } catch (e) { /* EV case left out */ }
  }
  rows.push(["Production is 10% lower", "Weather, snow or dust. The design already counts shading and losses.", cell(r.annual * 0.9, pb(r.annual * 0.9, r.cost))]);
  rows.push(["The engineers find extra work", "Your engineers of record may require structural or electrical upgrades. We re-price before the agreement is confirmed (example: 10% more).", cell(r.annual, pb(r.annual, r.cost * 1.1))]);
  const esc2 = Math.max(0, I.esc - 0.02), fE = pb(r.annual, r.cost, { esc: esc2 });
  rows.push([`Power prices rise ${pc(esc2)} a year, not ${pc(I.esc)}`, `Savings grow more slowly: about ${nbM0(nbR(fE.rows.reduce((a, x) => a + x.savings, 0), 1000))} over 25 years instead of ${nbM0(nbR(sav25, 1000))}.`, cell(r.annual, fE)]);
  const fN = pb(r.annual, r.cost, { itcRate: 0, taxRate: 0 });
  rows.push([`No ${itcP} tax credit or CCA (for example, no taxable income)`, "Bill savings are the same, but the cost is recovered from savings alone, so payback takes longer.", cell(r.annual, fN)]);
  const keep = rows.length > 6 ? [...rows.slice(0, 5), rows[rows.length - 1]] : rows;
  for (let i = 0; i < 6; i++) ["a", "b", "c"].forEach((s, j) => { v[`c${i + 1}${s}`] = keep[i] ? keep[i][j] : ""; });
  const pbs = keep.slice(0, -1).map((x) => parseFloat(x[2].split(" / ")[1])).concat(eff != null ? [eff] : []).filter((x) => isFinite(x));
  v.sum_change_tail = `Most cases still pay for themselves in about ${Math.min(...pbs).toFixed(1).replace(/\.0$/, "")} to ${Math.max(...pbs).toFixed(1).replace(/\.0$/, "")} years; without the tax credit and CCA it is about ${nbYr(fN.effPayback)} years (page 12).`;
  v.sensitivity = keep.map((x) => ({ case: x[0], result: x[2] }));
  // End-use table: the six largest house-meter uses, then the rest, then the total
  if (EU) {
    const rws = [...EU.rows].sort((a, b) => b.house - a.house), top = rws.slice(0, 6), rest = rws.slice(6);
    const line = (name, ann, house) => [String(name).replace(/\s*\(.*\)\s*$/, ""), nbK(ann), ann ? Math.round(house / ann * 100) + "%" : "—", nbK(house)];
    const out = top.map((x) => line(x.name, x.ann, x.house));
    if (rest.length) out.push(line(rest.length === 1 ? rest[0].name : "Other end uses", rest.reduce((a, x) => a + x.ann, 0), rest.reduce((a, x) => a + x.house, 0)));
    while (out.length < 7) out.push(["", "", "", ""]);
    out.push(line("Total", EU.total, EU.house));
    out.forEach((row, i) => row.forEach((c, j) => { v[`h${i + 1}c${j}`] = c; }));
  } else for (let i = 1; i <= 8; i++) for (let j = 0; j < 4; j++) v[`h${i}c${j}`] = "";
  return v;
}
/* Join Claude's text with the computed values; the computed values always win. */
function nbCompose(narr, v) {
  const a = { ...narr, ...v };
  a.sum_change = `${String(narr.chg_factors || "").trim()} ${v.sum_change_tail}`.trim();
  a.fin_price = `${v.fin_price_head}${String(narr.fin_excl || "").trim()}`.trim();
  return a;
}

/* Facts handed to Claude for the narrative boxes. */
function nbDeckFacts(p, n, o, v) {
  const r = o.rec, f = r.fin, I = n.inp, L = o.loads, EU = nbEndUseSplit(n);
  const pick = (k) => { const x = nbv(n, k); return x === null || x === undefined || x === "" ? undefined : x; };
  return {
    project: { name: p.name, client: v.client, title: v.project_title, address: v.address, contact: v.contact, province: isBC(n.f.wsp) ? "BC" : "AB",
      building_type: pick("building_type"), storeys: pick("storeys"), units: pick("residential_units"), floor_area_m2: pick("gfa_m2"), roof_type: pick("roof_type"), roof_area_m2: pick("roof_area_m2"),
      service: [pick("service_voltage"), pick("service_amps"), pick("service_phases")].filter(Boolean).join(" / "), heating: pick("heating_system"), dhw: pick("dhw_system"), ev_chargers: pick("ev_chargers_count") },
    utility: { wire_service_provider: n.f.wsp, rate_code: n.f.rate, rate_label: v.rate_class, retail_rate_working: o.rr ? { annual_cost_2026: o.baseCost, avg_last_kwh_price: o.rr.margAvg } : null,
      net_metering: o.nm ? { cap_kw_ac: o.nm.capKwAc, rule: o.nm.rule, over_cap: o.nm.overText } : null },
    house_load: { annual_kwh: Math.round(L.annual), monthly_kwh: L.kwh.map(Math.round), monthly_peak_kw: L.kw.map((x) => +x.toFixed(1)), source: L.kwhSrc, peak_source: L.kwSrc,
      end_uses: EU ? EU.rows.map((x) => ({ name: x.name, building_kwh: Math.round(x.ann), house_share_pct: x.share, basis: x.basis })) : null },
    system: { modules: r.mods, module_w: o.modW, kw_dc: r.kwp, kw_ac: r.kwac, dc_ac: +r.ratio.toFixed(2), kwh_year: Math.round(r.prod), kwh_per_kwp: Math.round(r.prod / r.kwp),
      breaker: r.brk ? `${r.brk} A, 3-pole` : null, tie_in_panel: I.panelName || null, panel: o.panel ? { bus_a: I.panelBusA, main_a: I.panelMainA, v: I.panelV, max_solar_kw_ac: o.panel.kwac } : null,
      dc_fallback: o.recDc ? { kw_dc: o.recDc.kwp, kwh_year: Math.round(o.recDc.prod), year1_savings: Math.round(o.recDc.annual) } : null, design_file: n.design ? n.design.name : null },
    money: { cost: r.cost, cost_basis: o.costSrc, year1_savings: Math.round(r.annual), itc: f.credit, cca_tax_year1: Math.round(f.rows[0].ccaTax), simple_payback_yrs: +f.payback.toFixed(1),
      payback_after_tax_yrs: f.effPayback != null ? +f.effPayback.toFixed(1) : null, irr_25yr: +(f.irr * 100).toFixed(1), savings_25yr: Math.round(f.rows.reduce((a, x) => a + x.savings, 0)),
      escalation: I.esc, degradation: I.degr, bill_before: Math.round(o.baseCost), share_of_bill: Math.round(r.annual / o.baseCost * 100) },
    comparisons: { rate_options: (o.rcmp || []).map((x) => ({ rate: x.rc, label: x.label, bill_before: Math.round(x.base), year1_savings: Math.round(x.sav ?? x.sys?.annual ?? 0), payback: x.payback, irr: x.irr })),
      high_house_load: o.hiLoad ? { pct_of_building: o.hiLoad.pct, annual_kwh: Math.round(o.hiLoad.annual), year1_savings: Math.round(o.hiLoad.sav) } : null },
    incentives: isBC(n.f.wsp) && typeof NB_INC_BC !== "undefined" ? NB_INC_BC : null,
    insights_and_assumptions: I.insights || "",
    notes: (p.notes || []).map((x) => x.text).slice(0, 6),
    documents: (n.docs || []).map((d) => d.name),
    deck_numbers: { summary_cost: v.sum_case, house_load: v.sum_solve, savings: v.savings_opp, bill_before: { energy_price_range: v.price_range, peak: v.b_peak, rate: v.rate_class },
      bill_table: v.bt1 ? [[v.bt1, v.bt1k + " kWh", v.bt1t], [v.bt2, v.bt2k + " kWh", v.bt2t], [v.bt3, v.bt3k + " kWh", v.bt3t]] : null,
      monthly_solar_kwh: Array.from({ length: 12 }, (_, i) => v["m" + (i + 1)]), what_could_change: v.sensitivity, tie_in_panel: v.tiein_panel },
  };
}

function nbNarrPrompt(facts) {
  const lim = Object.entries(NB_NARR).map(([k, c]) => `${k} (≤${c})`).join(", ");
  return `You are writing the text boxes of a Solar YYC customer proposal deck for a new building. Solar YYC is a commercial solar installer. The deck is a fixed template built around six questions (what will the electricity cost, what do we recommend, the business case, what could change it, how we verify it, the decision today); you fill named boxes. The numbers on the slides are already filled in by the Analyzer; your text must agree with them.

Rules:
- Use only the facts below. Every number must come from the facts (deck_numbers first), rounded the way a customer reads it ($6,100; 48,200 kWh; 6.8 years). Never invent a rate, program, date, name or price.
- Plain, short, customer-facing sentences. No sales language. Conservative: where something is uncertain, say what we assumed (the cautious case) and what will confirm it.
- Keep each box within its character limit: ${lim}.
- Labels (a1l..a4l, a_card3l) are 1 to 4 words ending with ": " (colon and a space).
- The customer's own engineers of record review and stamp the structural and electrical work; Solar YYC supplies the system weight, layout and tie-in details. The decision today is a conditional solar agreement, confirmed once their engineers approve.
- sum_rec: the recommended system (panel count and wattage, kW DC, inverter kW AC, where on the roof), its yearly kWh and share of the use, and why this size (e.g. net metering limit).
- chg_factors: one sentence listing what could change the result (rate code, EV charging, engineers' findings, rate increases, tax credit eligibility, as they apply). A computed sentence with the payback range follows it.
- s_needs: what we still need from the customer (or "").
- b_profile, b_energy, b_delivery describe the meter before solar: how the yearly use and peaks were estimated, how energy is priced, how demand or delivery is billed (with the yearly amount and share). delivery_basis is like "Billed on Peak Demand (kVA)". opps lists the opportunities, like "Solar PV + Import/Export Monitoring".
- h_* explain how the house-meter (common-area) load was estimated from the energy model: h_intro; h_why_h/h_why the most important share assumption; h_san_h/h_san1/h_san2 a sanity check and anything not in the model (e.g. EV charging); h_src the sources. If there is no energy-model split, say how the load was estimated instead.
- d_monitoring, d_racking, d_tiein: the system table cells (monitoring; racking/attachment; tie-in point and anything by others).
- rate_heading, a_card1..a_card3 (with a_card3l, a worked one-month example), a_head2 and a1..a4 explain how the utility prices power and why solar saves what it does: size limit and approval, how exports are credited, an unconfirmed assumption and its effect, and the 25-year escalation and degradation basis.
- a_profile, a_energy, a_delivery, insight describe the meter after solar and the design.
- fin_excl: what is not in our price (e.g. transformer or breaker by the site electrician), one sentence.
- inc_intro, inc_src and incentive table rows i1..i5 (c0 program, c1 what it gives, c2 fit for this building): use only the incentives in the facts; leave unused rows as "".
- c_note: anything not in our price or not at risk, for the "what could change" slide.
- v_permits (approvals and permits), v_commission (testing, inspections, meter), permit_time (like "Up to 6 months"), sched_note (the schedule from signing to start-up), step2 (confirm open details with the utility or City and finalize the design and quote).
- If a box does not apply, return "".

House style example (another project; copy the tone and length, not the facts):
${JSON.stringify(NB_NARR_EXAMPLE)}

Facts:
${JSON.stringify(facts)}

Return only a JSON object with exactly these keys: ${Object.keys(NB_NARR).join(", ")}.`;
}

/* ---------- Calculation workbook with live formulas (new build + design) */
function nbCalcXlsx(p, n, o) {
  const r = o.rec, f = r.fin, I = n.inp, L = o.loads, EU = nbEndUseSplit(n), D = n.design;
  const S = { b: 1, in: 2, key: 3, cur: 4, k: 5, pct: 6, p4: 7, d2: 8, ink: 9, inpct: 10, inp4: 11, incur2: 12, bcur: 13, link: 14, note: 15, bk: 17, ind2: 18 };
  const c = (v, s) => (s ? { v, s } : v), F = (f, s, v) => ({ f, s, ...(v !== undefined ? { v } : {}) });
  const sheets = [];
  const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  // Inputs
  const inRows = [["Inputs and assumptions"], [], [c("Input", S.b), c("Value", S.b), c("Unit", S.b), c("Source / note", S.b)]];
  const R = {}; const add = (k, label, val, unit, src, style) => { inRows.push([label, c(val, style || S.in), unit, src]); R[k] = `Inputs!$B$${inRows.length}`; };
  const sec = (t) => inRows.push([c(t, S.b)]);
  sec("System");
  add("mods", "Modules", r.mods, "panels", D ? `Solar design: ${D.name}` : "Analyzer recommended size");
  add("modW", "Module rating", o.modW, "W DC", "Design module");
  add("kwac", "Inverter AC rating", r.kwac, "kW AC", o.nm ? `Net metering limit: ${o.nm.capKwAc} kW (read as AC)` : "Recommended inverter", S.key);
  add("designKwp", "Design array size (hourly file)", D ? D.kwp : r.kwp, "kW DC", "Size the hourly production file was modelled at");
  add("clip", "Inverter output cap per kW AC (from the design file)", D ? +(D.clipRatio || 0.98).toFixed(5) : 0.98, "kWh per hour per kW AC", "Highest hourly output ÷ the design's inverter size", S.ind2);
  sec("Cost and tax");
  add("perW", "Installed price", +(r.cost / (r.kwp * 1000)).toFixed(4), "$/W DC", o.costSrc, S.key);
  add("itc", "Clean Technology ITC", f.itcRate, "of cost", "Federal refundable Clean Technology Investment Tax Credit (confirm with tax advisor)", S.inpct);
  add("ccaFirst", "CCA rate, year 1", f.ccaFirst, "of balance", "100% first-year CCA, Class 43.1 clean energy equipment available for use 2025-2029 (Bill C-15); confirm with tax advisor", S.inpct);
  add("ccaRate", "CCA rate, later years", f.ccaRate, "of balance", "Declining balance", S.inpct);
  add("tax", "Corporate tax rate", f.taxRate, "", "ASSUMED; confirm with tax advisor", S.inpct);
  sec("Projection");
  add("years", "Years", f.years, "years", "Panel performance warranty period");
  add("esc", "Utility cost escalation", f.esc, "a year", "Analyzer default for this utility (see Assumptions_Insights)", S.inpct);
  add("degr", "Panel degradation", f.degr, "a year", "Module linear warranty", S.inpct);
  add("disc", "Discount rate for NPV", nbNum(I.discount) ?? 0.06, "a year", "ASSUMED: set to the owner's cost of capital or hurdle rate", S.inpct);
  sec("House load");
  add("pf", "Power factor", nbNum(I.pf) || 0.95, "", "ASSUMED for a new building", S.inpct);
  inRows.push([]); inRows.push([c("Calculated", S.b)]);
  const kwpRow = inRows.length + 1;
  inRows.push(["Array size (kW DC)", F(`${R.mods}*${R.modW}/1000`, S.d2, r.kwp)]); R.kwp = `Inputs!$B$${kwpRow}`;
  inRows.push(["DC/AC ratio", F(`B${kwpRow}/${R.kwac}`, S.d2)]);
  inRows.push(["Installed cost ($, before GST)", F(`B${kwpRow}*1000*${R.perW}`, S.cur, r.cost)]); R.cost = `Inputs!$B$${kwpRow + 2}`;
  inRows.push(["Inverter cap per hour (kWh)", F(`${R.kwac}*${R.clip}`, S.d2)]); R.cap = `Inputs!$B$${kwpRow + 3}`;
  inRows.push([]); inRows.push([c("Blue cells are inputs; key assumptions are highlighted. Change one and the workbook recalculates.", S.note)]);
  sheets.push({ name: "Inputs", rows: inRows, cols: [44, 14, 22, 80] });
  // House load
  const hl = [["House (common-area) meter load"], [c(EU ? "Energy model monthly electricity by end use × the share on the house meter (ASSUMED until the house panel schedules confirm it)." : (L.kwhSrc || ""), S.note)], []];
  let hRow; const hp = (k) => `House_Load!${k}`;
  if (EU) {
    hl.push([c("End use (whole building, kWh)", S.b), c("House share", S.b), ...MON.map((m) => c(m, S.b)), c("Building kWh/yr", S.b), c("House kWh/yr", S.b)]);
    const r0 = hl.length + 1;
    EU.rows.forEach((x, i) => { const rr = r0 + i; hl.push([x.name, c(x.share / 100, S.inpct), ...MON.map((_, m) => c(+(nbNum(x.monthly[m]) || 0), S.ink)), F(`SUM(C${rr}:N${rr})`, S.k), F(`O${rr}*B${rr}`, S.k)]); });
    const rl = r0 + EU.rows.length - 1, rt = rl + 1;
    hl.push([c("Building total", S.b), F(`P${rt}/O${rt}`, S.pct), ...MON.map((_, m) => F(`SUM(${colName(2 + m)}${r0}:${colName(2 + m)}${rl})`, S.k)), F(`SUM(O${r0}:O${rl})`, S.k), F(`SUM(P${r0}:P${rl})`, S.k)]);
    hl.push([]);
    hRow = hl.length + 1;
    hl.push([c("House meter kWh", S.b), "", ...MON.map((_, m) => F(`SUMPRODUCT($B$${r0}:$B$${rl},${colName(2 + m)}${r0}:${colName(2 + m)}${rl})`, S.k)), F(`SUM(C${hRow}:N${hRow})`, S.bk)]);
  } else {
    hl.push([c("Month", S.b), "", ...MON.map((m) => c(m, S.b)), c("Year", S.b)]);
    hRow = hl.length + 1;
    hl.push([c("House meter kWh", S.b), "", ...L.kwh.map((x) => c(Math.round(x), S.ink)), F(`SUM(C${hRow}:N${hRow})`, S.bk)]);
  }
  hl.push([c("House peak kW", S.b), c(L.kwSrc || "", S.note), ...L.kw.map((x) => c(+x.toFixed(1), S.ind2)), F(`MAX(C${hRow + 1}:N${hRow + 1})`, S.d2)]);
  hl.push([c("House peak kVA", S.b), "", ...MON.map((_, m) => F(`${colName(2 + m)}${hRow + 1}/${R.pf}`, S.d2)), F(`MAX(C${hRow + 2}:N${hRow + 2})`, S.d2)]);
  sheets.push({ name: "House_Load", rows: hl, cols: [46, 12, ...MON.map(() => 10), 14, 14] });
  // Hourly solar
  const hs = [["Hourly production per kW DC from the solar design"], [c(D ? `${D.name}: ${num(D.kwp, 2)} kW DC on ${num(D.kwac)} kW AC; kWh per kW DC each hour` : "No hourly design file loaded", S.note)], [c("#", S.b), c("Month", S.b), c("kWh per kW DC", S.b), c("kWh for this system", S.b)]];
  const hs0 = hs.length + 1;
  if (D) { for (let i = 0; i < 8760; i++) { const mo = NB_MDAYS_CUM.findIndex((x) => x > Math.floor(i / 24)) - 1, rr = hs0 + i; hs.push([i + 1, MON[mo], c(D.h[i], S.in), F(`MIN(C${rr}*${R.kwp},${R.cap})`, S.d2)]); } }
  const hsL = hs0 + 8759;
  sheets.push({ name: "Hourly_Solar", rows: hs, cols: [7, 8, 14, 18] });
  // Monthly, bill and savings
  const bm = [["Monthly solar, house use and the value of each solar kWh"], [c(`Last-kWh price each month from the Analyzer's verified tariff engine (${n.f.wsp || ""}${n.f.rate ? ", rate " + n.f.rate : ""}, current rates).`, S.note)], [c("Month", S.b), c("Solar kWh", S.b), c("House kWh", S.b), c("Solar / use", S.b), c("Last-kWh price", S.b), c("Exports (monthly)", S.b)]];
  const b0 = bm.length + 1;
  const NM = o.nm && Core.provOf(n.f.wsp) && Core.provOf(n.f.wsp).netMetering;
  const prodM = D ? nbDesignMonthly(D, r.kwp, r.kwac) : null;
  MON.forEach((m, i) => {
    const rr = b0 + i; let price = null;
    try { price = NM && NM.marginal ? NM.marginal(L.kwh[i], n.f.rate, Math.floor(Date.now() / 864e5), { wsp: n.f.wsp, rate: n.f.rate }) : null; } catch (e) { price = null; }
    if (price === null || price === undefined) price = r.annual / r.prod;
    bm.push([m, D ? F(`SUMIF(Hourly_Solar!$B$${hs0}:$B$${hsL},A${rr},Hourly_Solar!$D$${hs0}:$D$${hsL})`, S.k, prodM ? Math.round(prodM[i]) : undefined) : c(Math.round(r.prod / 12), S.ink),
      F(`House_Load!${colName(2 + i)}${hRow}`, S.link, Math.round(L.kwh[i])), F(`B${rr}/C${rr}`, S.pct), c(+price.toFixed(5), S.inp4), F(`MAX(B${rr}-C${rr},0)`, S.k)]);
  });
  const bl = b0 + 11;
  bm.push([c("Year", S.b), F(`SUM(B${b0}:B${bl})`, S.bk), F(`SUM(C${b0}:C${bl})`, S.bk), F(`B${bl + 1}/C${bl + 1}`, S.pct), F(`AVERAGE(E${b0}:E${bl})`, S.p4), F(`SUM(F${b0}:F${bl})`, S.k)]);
  bm.push([]);
  const sv = bm.length + 1;
  if (NM) bm.push([c("Year-1 savings used in the proposal (solar kWh × average last-kWh price)", S.b), "", "", "", F(`B${bl + 1}*E${bl + 1}`, S.bcur, Math.round(r.annual))]);
  else bm.push([c("Year-1 savings used in the proposal (Analyzer tariff engine)", S.b), "", "", "", c(Math.round(r.annual), S.incur2)]);
  bm.push(["House meter bill before solar (Analyzer tariff engine, current rates)", "", "", "", c(Math.round(o.baseCost), S.incur2)]);
  bm.push(["Share of the bill saved", "", "", "", F(`E${sv}/E${sv + 1}`, S.pct)]);
  sheets.push({ name: "Solar_Value", rows: bm, cols: [52, 14, 14, 12, 16, 16] });
  const SAV = `Solar_Value!$E$${sv}`;
  // Options on the same inverter
  if (D && o.opts && o.opts.length) {
    const op = [["Options on one inverter (hourly production, capped at the inverter each hour)"], [], [c("Option", S.b), c("Modules", S.b), c("kW DC", S.b), c("DC/AC", S.b), c("kWh/yr", S.b), c("Installed cost", S.b)]];
    o.opts.forEach((x) => { const rr = op.length + 1; op.push([x === r ? "Recommended" : "", c(x.mods, S.in), F(`B${rr}*${R.modW}/1000`, S.d2), F(`C${rr}/${R.kwac}`, S.d2),
      F(`SUMPRODUCT((Hourly_Solar!$C$${hs0}:$C$${hsL}*C${rr}>${R.cap})*${R.cap}+(Hourly_Solar!$C$${hs0}:$C$${hsL}*C${rr}<=${R.cap})*Hourly_Solar!$C$${hs0}:$C$${hsL}*C${rr})`, S.k, Math.round(x.prod)), F(`C${rr}*1000*${R.perW}`, S.cur, x.cost)]); });
    sheets.push({ name: "Options", rows: op, cols: [16, 10, 10, 10, 14, 16] });
  }
  // Cash flow
  const cf = [["25-year cash flow, payback, IRR and NPV"], [], [c("Year", S.b), c("Savings factor", S.b), c("Savings", S.b), c("Tax credit (ITC)", S.b), c("CCA claimed", S.b), c("CCA tax saving", S.b), c("Cash flow", S.b), c("Cumulative", S.b), c("Discount factor", S.b), c("Present value", S.b), c("Payback crossing", S.b)]];
  const y0 = cf.length + 1;
  cf.push([0, "", "", "", "", "", F(`-${R.cost}`, S.cur), F(`G${y0}`, S.cur), 1, F(`G${y0}*I${y0}`, S.cur), ""]);
  for (let y = 1; y <= f.years; y++) {
    const rr = y0 + y;
    cf.push([y, F(`(1-${R.degr})^(A${rr}-1)*(1+${R.esc})^(A${rr}-1)`, S.d2), F(`${SAV}*B${rr}`, S.cur), F(`IF(A${rr}=1,${R.itc}*${R.cost},0)`, S.cur),
      y === 1 ? F(`${R.ccaFirst}*(${R.cost}-D${rr})`, S.cur) : F(`${R.ccaRate}*(${R.cost}-$D$${y0 + 1}-SUM($E$${y0 + 1}:E${rr - 1}))`, S.cur),
      F(`E${rr}*${R.tax}`, S.cur), F(`C${rr}+D${rr}+F${rr}`, S.cur), F(`H${rr - 1}+G${rr}`, S.cur), F(`1/(1+${R.disc})^A${rr}`, S.d2), F(`G${rr}*I${rr}`, S.cur), F(`IF(AND(H${rr - 1}<0,H${rr}>=0),A${rr}-1-H${rr - 1}/G${rr},"")`, S.d2)]);
  }
  const yl = y0 + f.years, res = yl + 2;
  cf.push([]); cf.push([c("Results", S.b)]);
  cf.push(["Simple payback (cost ÷ year-1 savings), years", "", "", "", "", "", F(`${R.cost}/C${y0 + 1}`, S.d2, +f.payback.toFixed(2))]);
  cf.push(["Payback after the tax credit and CCA, years", "", "", "", "", "", F(`MAX(K${y0 + 1}:K${yl})`, S.d2)]);
  cf.push(["25-year IRR", "", "", "", "", "", F(`IRR(G${y0}:G${yl})`, S.pct, f.irr)]);
  cf.push(["NPV at the discount rate on Inputs", "", "", "", "", "", F(`G${y0}+NPV(${R.disc},G${y0 + 1}:G${yl})`, S.cur)]);
  cf.push(["Return in the first year: (ITC + CCA tax + year-1 savings) ÷ cost", "", "", "", "", "", F(`(D${y0 + 1}+F${y0 + 1}+C${y0 + 1})/${R.cost}`, S.pct)]);
  cf.push(["Net investment at the end of year 1", "", "", "", "", "", F(`${R.cost}-D${y0 + 1}-F${y0 + 1}-C${y0 + 1}`, S.cur)]);
  cf.push([`Savings over ${f.years} years`, "", "", "", "", "", F(`SUM(C${y0 + 1}:C${yl})`, S.cur)]);
  cf.push([]); cf.push([c("NPV = today's cost plus every later year's cash flow ÷ (1 + discount rate)^year: the value added above the discount rate, in today's dollars. It is not the system's cost or resale value.", S.note)]);
  sheets.push({ name: "Cash_Flow", rows: cf, cols: [8, 14, 14, 14, 14, 14, 14, 14, 14, 14, 14] });
  // README first, then the formula sheets, then the building summary sheets (sources, rate working, incentives, notes)
  const readme = [["Solar YYC Energy Analyzer — " + p.name], [c(`Calculation workbook, ${new Date().toLocaleDateString("en-CA")}. Blue = inputs (with sources); black = formulas; key assumptions highlighted. Change an input and every result recalculates.`, S.note)], [],
    [c("Tabs", S.b)], ["Inputs → House_Load → Hourly_Solar → Solar_Value → Options → Cash_Flow; then the building summary tabs (Building_Summary, Monthly, Solar_Sizes, Recommended_System, Rate_Comparison, Assumptions_Insights, Retail_Rate, Incentives, Notes, Sources)."], [],
    [c("Headline", S.b)], [`${num(r.kwp, 2)} kW DC on ${num(r.kwac)} kW AC, ${nbK(r.prod)} kWh a year; ${nbM0(r.cost)} before GST; year-1 savings ${nbM0(r.annual)}; payback ${f.payback.toFixed(1)} years (${f.effPayback != null ? f.effPayback.toFixed(1) : "—"} after the tax credit and CCA); 25-year IRR ${(f.irr * 100).toFixed(1)}%.`]];
  return { sheets: [{ name: "README", rows: readme, cols: [140] }, ...sheets], summaryWith: true };
}
/* Re-pack a stored (uncompressed) zip from Kit.xlsx with deflate, so a workbook with 8,760 hourly rows uploads small. */
const NB_CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
const nbCrc32 = (u) => { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = NB_CRC[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
async function nbDeflateZip(stored) {
  if (typeof CompressionStream === "undefined") return stored;
  const dv = new DataView(stored.buffer, stored.byteOffset, stored.byteLength), files = []; let p = 0;
  while (p + 30 <= stored.length && dv.getUint32(p, true) === 0x04034b50) {
    const sz = dv.getUint32(p + 18, true), nl = dv.getUint16(p + 26, true), xl = dv.getUint16(p + 28, true);
    files.push({ name: stored.subarray(p + 30, p + 30 + nl), data: stored.subarray(p + 30 + nl + xl, p + 30 + nl + xl + sz) }); p += 30 + nl + xl + sz;
  }
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const parts = [], central = []; let off = 0;
  for (const f of files) {
    const comp = new Uint8Array(await new Response(new Blob([f.data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
    const crc = nbCrc32(f.data);
    const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(8), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(comp.length), ...u32(f.data.length), ...u16(f.name.length), ...u16(0)]);
    parts.push(lh, f.name, comp);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(8), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(comp.length), ...u32(f.data.length), ...u16(f.name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), f.name);
    off += lh.length + f.name.length + comp.length;
  }
  const cd = central.reduce((a, b) => a + b.length, 0), eocd = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cd), ...u32(off), ...u16(0)]);
  const all = [...parts, ...central, eocd], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0)); let q = 0; for (const x of all) { out.set(x, q); q += x.length; }
  return out;
}
function nbCalcWorkbookBytes(p, n, o) {
  const a = nbCalcXlsx(p, n, o);
  let extra = [];
  try { extra = buildingSummarySheets(p); } catch (e) { extra = []; }
  return Kit.xlsx([...a.sheets, ...extra.filter((s) => !a.sheets.some((x) => x.name === s.name))]);
}

function nbDeckRequests(all) { return NB_DECK_TOKENS.map((k) => ({ replaceAllText: { containsText: { text: `{{${k}}}`, matchCase: true }, replaceText: String(all[k] ?? "").slice(0, (NB_NARR[k] || 400) + 40) } })); }
/* ---------- Drive helpers */
async function nbDriveChildren(folderId) {
  const out = []; let token = null;
  do {
    const r = await nbMcp.callTool(GD, "search_files", { query: `parentId = '${folderId}'`, pageSize: 100, excludeContentSnippets: true, ...(token ? { pageToken: token } : {}) });
    const pl = r.payload || {}; token = pl.nextPageToken || null; out.push(...(pl.files || []));
  } while (token && out.length < 400);
  return out;
}
async function nbOutFolder(p, n) {
  const id = driveId(n.outLink || n.driveLink); if (!id) throw new Error("Add the project's Google Drive folder link (Step 1, build package) or paste the output folder below.");
  let meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: id, excludeContentSnippets: true })).payload || {};
  if (meta.mimeType !== "application/vnd.google-apps.folder") meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: meta.parentId, excludeContentSnippets: true })).payload || {};
  if (n.outLink) return { id: meta.id, title: meta.title };
  const kids = await nbDriveChildren(meta.id);
  const da = kids.find((f) => f.mimeType === "application/vnd.google-apps.folder" && /^data\s*(and|&)\s*assessments?$/i.test((f.title || "").trim()));
  return da ? { id: da.id, title: `${meta.title} / ${da.title}` } : { id: meta.id, title: meta.title };
}
function nbOldOutputs(files, p, n) {
  const nm = nbOutNames(p), ids = new Set([n.out && n.out.deckId, n.out && n.out.xlsxId].filter(Boolean));
  const base = (nm.base || "").toLowerCase();
  return files.filter((f) => f.id !== NB_TEMPLATE_DECK && f.mimeType !== "application/vnd.google-apps.folder" && (ids.has(f.id) ||
    ((f.title || "").toLowerCase().startsWith(base) && /solar (proposal|calculations)/i.test(f.title || ""))));
}
const nbB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };

/* Step 1: find the folder and what is already there; Step 2 (after the person confirms): write the new files, then remove the old ones. */
async function nbOutPrepare(mode = "all") {
  const p = project(); if (!p) return; const n = nbState(p); nbCollect(p);
  if (!nbMcp) return toast("Creating Drive files needs this page open in Claude, with Google Drive and Google Slides connected.", "bad");
  if (!sampleFn) return toast("Writing the deck needs this page open in Claude.", "bad");
  st.pending.nbout = { status: "working", msg: "Finding the project's Drive folder…" }; render();
  try {
    const o = nbRun(p); if (!o.rec) throw new Error("No recommended system yet: load the solar design (Step 3) and run the analysis first.");
    const folder = await nbOutFolder(p, n), files = await nbDriveChildren(folder.id), old = nbOldOutputs(files, p, n).filter((f) => mode === "all" || /solar calculations/i.test(f.title || "") || f.id === (n.out && n.out.xlsxId));
    st.pending.nbout = { status: "confirm", mode, folder, old, others: files.filter((f) => !old.includes(f) && f.mimeType !== "application/vnd.google-apps.folder").map((f) => f.title) }; render();
  } catch (e) { st.pending.nbout = { status: "error", msg: driveErr(e) }; render(); }
}
async function nbOutRun() {
  const p = project(); if (!p) return; const n = nbState(p), pend = st.pending.nbout; if (!pend || !pend.folder) return;
  const folder = pend.folder, old = pend.old || [], nm = nbOutNames(p), step = (msg) => { st.pending.nbout = { ...pend, status: "working", msg }; render(); };
  try {
    nbCollect(p); const o = nbRun(p), vals = nbDeckValues(p, n, o);
    const wbOnly = pend.mode === "wb"; let copy = n.out && n.out.deckId ? { id: n.out.deckId } : {};
    if (!wbOnly) {
    step("Claude is writing the deck text from the analysis…");
    const facts = nbDeckFacts(p, n, o, vals);
    let narr = await sampleFn.json(nbNarrPrompt(facts), { modelTier: "complex" });
    if (!narr || typeof narr !== "object") throw new Error("The deck text came back empty. Try again.");
    const all = nbCompose(narr, vals);
    step("Copying the Solar YYC template into the project folder…");
    copy = (await nbMcp.callTool(GD, "copy_file", { fileId: NB_TEMPLATE_DECK, parentId: folder.id, title: nm.deck })).payload || {};
    if (!copy.id) throw new Error("Google Drive did not return the new deck.");
    step("Filling the deck…");
    const reqs = nbDeckRequests(all);
    const logo = (n.inp.logoUrl || "").trim();
    if (logo) {
      const src = /\.svg(\?|$)/i.test(logo) ? `https://images.weserv.nl/?url=${encodeURIComponent(logo.replace(/^https?:\/\//, ""))}&output=png&w=1200` : logo;
      reqs.push({ createImage: { url: src, elementProperties: { pageObjectId: "g3f13969266f_0_0", size: { width: { magnitude: 2743200, unit: "EMU" }, height: { magnitude: 902368, unit: "EMU" } }, transform: { scaleX: 1, scaleY: 1, translateX: 2754487, translateY: 2337435, unit: "EMU" } } } });
    }
    try { await nbMcp.callTool(GS, "update_presentation", { presentationId: copy.id, requests: reqs }); }
    catch (e) { if (logo) { reqs.pop(); await nbMcp.callTool(GS, "update_presentation", { presentationId: copy.id, requests: reqs }); toast("The client logo could not be placed (the link must be a public PNG, JPG or SVG). The deck was made without it.", "bad"); } else throw e; }
    }
    step("Building the calculation workbook…");
    const bytes = await nbDeflateZip(nbCalcWorkbookBytes(p, n, o));
    step("Uploading the workbook…");
    const wb = (await nbMcp.callTool(GD, "create_file", { title: nm.wb, parentId: folder.id, base64Content: nbB64(bytes), contentMimeType: XLSX_MIME, disableConversionToGoogleType: true })).payload || {};
    if (old.length) { step(`Moving ${old.length} older version${old.length > 1 ? "s" : ""} to Drive trash…`); for (const f of old) { try { await nbMcp.callTool(GD, "trash_file", { fileId: f.id }); } catch (e) { /* keep going: a file we cannot trash stays */ } } }
    n.out = { deckId: copy.id || null, deckUrl: copy.id ? `https://docs.google.com/presentation/d/${copy.id}/edit` : null, xlsxId: wb.id || null, xlsxUrl: wb.viewUrl || null, folderId: folder.id, folderTitle: folder.title, at: new Date().toISOString(), replaced: old.map((f) => f.title) };
    await saveProject(p); st.pending.nbout = null; render(); toast(wbOnly ? "Calculation workbook is in Google Drive." : "Proposal deck and calculation workbook are in Google Drive.");
  } catch (e) { st.pending.nbout = { ...pend, status: "error", msg: driveErr(e) }; render(); }
}
/* ---------- Customer proposal: one short Google Doc that answers the six questions of the Solar YYC proposal (Wexford / New Build
 * template): 1 what you pay without solar, 2 what we recommend, 3 what you pay with solar, 4 what could change, 5 how we confirm it,
 * 6 what happens next. Every number is computed here; nothing is left to a writer. */
function nbPropNumbers(p, n, o0) {
  const o = o0 || nbRun(p), L = o.loads, I = n.inp, D = nbDesign(n), W0 = nbNum(I.moduleW) || 620;
  let sys;
  if (D && D.monthly) sys = { ...D, from: "design" };
  else { const r = o.rec || o.bestNpv; if (!r) throw new Error("No system yet: enter the solar design in Step 3 (panels and production, or its hourly file)."); const Yk = o.yields.design ? nbYields(n, r.kwp, r.kwac) : o.yields;
    sys = { name: "Recommended system", panels: r.mods || Math.round(r.kwp * 1000 / W0), W: W0, kwp: r.kwp, kwac: r.kwac, yields: Yk.yields, monthly: Yk.yields.map((y) => y * r.kwp), src: o.yields.src, from: "analyzer" }; }
  const quoted = nbNum(I.propPrice), price = quoted !== null ? quoted : nbNum(I.perW) ? sys.kwp * 1000 * nbNum(I.perW) : Core.solarCostEstimate(sys.kwp);
  const arma = 14 * sys.panels, total = price + arma;
  const value = (kwh, kw, extra = {}) => { const R = nbProject(n, { kwh, kw, solar: { kwp: sys.kwp, kwac: sys.kwac, yields: sys.yields, capex: total }, ...extra }), S = R.sites[0].S && R.sites[0].S.solar;
    if (!S || S.error) throw new Error("Solar could not be valued: " + (S ? S.error : "no result")); return { sav: I.basis === "full" ? S.full : S.cautious ?? S.full, prod: S.info.productionKwh, base: nbCost(R) }; };
  // What each solar kWh is worth (02 Method): used in the building it avoids the retail energy rate plus every per-kWh delivery charge
  // and the Local Access Fee; exported it earns the retail energy rate (Micro-Generation Regulation s.7(5), under 150 kW). The on-site
  // share is Aurora's production minus Aurora's export (hour by hour) when entered, else each month's production up to that month's use (02 "full").
  const base = o.baseCost, Rr = nbNum(I.retail), PVv = Core.provOf(n.f.wsp), bundledV = !!(PVv && PVv.bundled);
  const perKwhDel = (() => { let a = 0; (o.site.lines || []).forEach((b) => (b.lines || []).forEach((l) => { if (l.basis === "per_kwh" && l.group !== "retail") a += l.amount || 0; })); return L.annual ? a / L.annual : 0; })();
  const prodM = sys.monthly.slice(), prodT = prodM.reduce((a, b) => a + b, 0);
  const overlapM = prodM.map((x, i) => Math.min(x, L.kwh[i])), overlapT = overlapM.reduce((a, b) => a + b, 0);
  const exA = nbNum(I.exportKwh), ss = nbNum(I.selfSuff), onsiteT = exA !== null ? Math.max(0, Math.min(overlapT, prodT - exA)) : ss !== null ? Math.min(overlapT, ss / 100 * L.annual) : overlapT;
  const onsiteM = overlapM.map((x) => (overlapT ? x * onsiteT / overlapT : 0)), exportM = prodM.map((x, i) => x - onsiteM[i]);
  let savM, V;
  if (bundledV || Rr === null) { V = value(L.kwh, L.kw); savM = prodM.map((x) => V.sav * x / prodT); } // bundled BC rates: the engine's own valuation
  else { V = { prod: prodT }; savM = prodM.map((x, i) => x * Rr + onsiteM[i] * perKwhDel); }
  const sav = savM.reduce((a, b) => a + b, 0);
  const onsiteSrc = exA !== null ? `Aurora's ${nbK0(prodT)} kWh production minus its ${nbK0(exA)} kWh export` : ss !== null ? `Aurora's hour-by-hour simulation: ${ss}% of use met directly by solar` : "each month's production up to that month's use, an upper bound until Aurora's exported kWh is entered";
  const resid = nbDwellings(n).residential, tax = I.taxCase === "business" ? true : I.taxCase === "none" ? false : !resid;
  const fo = { ...C_FO(I), degr: nbNum(I.degr) !== null ? nbNum(I.degr) : 0.004, ...(tax ? {} : { itcRate: 0, taxRate: 0 }) }, fin = Core.solarFinance({ annual1: sav, capex: total, ...fo });
  const pay = (f) => f.effPayback, yrs = fo.years || 25;
  let b25 = 0; for (let t = 0; t < yrs; t++) b25 += base * Math.pow(1 + I.esc, t);
  const s25 = fin.rows.reduce((a, x) => a + x.savings, 0), taxBack = tax ? fin.credit + fin.rows.reduce((a, x) => a + x.ccaTax, 0) : 0;
  const units = nbUnitBills(n, L, { ...sys, cost: total });
  if (units) { let left = sys.panels; units.forEach((u, i) => { u.panels = i === units.length - 1 ? left : Math.round(sys.panels * u.share); left -= u.panels; u.sav = sav * u.share; u.after = u.base - u.sav; u.cost = total * u.panels / sys.panels; u.fin = Core.solarFinance({ annual1: u.sav, capex: u.cost, ...fo }); u.payback = pay(u.fin); let ub = 0; for (let t = 0; t < yrs; t++) ub += u.base * Math.pow(1 + I.esc, t); u.b25 = ub; u.a25 = ub - u.fin.rows.reduce((a, x) => a + x.savings, 0); }); }
  // What could change: each case through the same bill and finance model
  const pc = (x) => +(x * 100).toFixed(1) + "%", chg = [], F = (sv, cx, over = {}) => Core.solarFinance({ annual1: sv, capex: cx, ...fo, ...over });
  chg.push(["Production is 10% lower than the design (weather, snow, dust)", sav * 0.9, pay(F(sav * 0.9, total))]);
  const PVb = Core.provOf(n.f.wsp);
  if (!(PVb && PVb.bundled) && Rr) { const r2 = Math.max(0, Rr - 0.02), s2 = sav - (Rr - r2) * prodT; chg.push([`Your retail energy rate is 2¢ lower (${(r2 * 100).toFixed(1)}¢/kWh instead of ${(Rr * 100).toFixed(1)}¢)`, s2, pay(F(s2, total))]); }
  const e2 = Math.max(0, I.esc - 0.02); chg.push([`Power prices rise ${pc(e2)} a year instead of ${pc(I.esc)}`, sav, pay(F(sav, total, { esc: e2 }))]);
  chg.push(["The price rises 10% after the engineering review", sav, pay(F(sav, total * 1.1))]);
  const srcs = (() => { const keys = new Set(); (o.site.lines || []).forEach((b) => (b.lines || []).forEach((l) => { const k = String(l.src || "").split(" ")[0]; if (k) keys.add(k); }));
    return (TARIFF_DATA.sources || []).filter((x) => keys.has(x.source_key) && x.url); })();
  // Month by month: bills from the tariff engine; solar's saving spread by production; exports are the months' surplus (a floor: hour by hour there is more)
  const baseM = (o.site.lines || []).map((b) => (b.lines || []).reduce((a, l) => a + (l.amount || 0), 0));
  const withM = baseM.map((b, i) => b - savM[i]), exportKwh = exportM.reduce((a, b) => a + b, 0);
  // Solar Club (Alberta retail plan): one rate on imports and exports each billing period — HI when a meter exports more than it imports, LO otherwise.
  const K = Core.SOLAR_CLUB, PVc = Core.provOf(n.f.wsp);
  let club = null;
  if (K && Rr && !isBC(n.f.wsp) && !(PVc && PVc.bundled) && sys.kwac < K.maxKwAc) {
    const groups = units ? L.units.map((u, gi) => ({ use: u.kwh, prod: prodM.map((x) => x * units[gi].share) })) : [{ use: L.kwh, prod: prodM }];
    const deltaM = Array(12).fill(0), hiM = Array(12).fill(false);
    const deltaU = groups.map(() => 0);
    groups.forEach((g, gi) => g.use.forEach((u, i) => { const net = u - g.prod[i], hi = g.prod[i] > u, rate = hi ? K.hi : K.lo; if (hi) hiM[i] = true; deltaM[i] += (Rr - rate) * net; deltaU[gi] += (Rr - rate) * net; }));
    if (units) units.forEach((u, gi) => { u.clubAfter = u.after - deltaU[gi]; u.clubFin = Core.solarFinance({ annual1: u.sav + deltaU[gi], capex: u.cost, ...fo }); u.clubPayback = u.clubFin.effPayback; u.clubA25 = u.b25 - u.clubFin.rows.reduce((a, x) => a + x.savings, 0); });
    const extra = deltaM.reduce((a, b) => a + b, 0), csav = sav + extra, cfin = Core.solarFinance({ annual1: csav, capex: total, ...fo });
    let c25 = 0; cfin.rows.forEach((x) => { c25 += x.savings; });
    club = { K, extra, sav: csav, after: base - csav, fin: cfin, payback: cfin.effPayback, a25: b25 - c25, net25: c25 + taxBack - total, billM: withM.map((b, i) => b - deltaM[i]), hiMonths: hiM.map((h, i) => (h ? MONTHS[i] : null)).filter(Boolean) };
  }
  return { prodM, onsiteM, exportM, onsiteT, perKwhDel, onsiteSrc, ss, baseM, withM, exportKwh, club, Rr, fo, o, L, I, sys, quoted: quoted !== null, price, arma, total, sav, prod: V.prod, base, after: base - sav, fin, tax, taxBack, b25, s25, a25: b25 - s25, net25: s25 + taxBack - total, payback: pay(fin), units, chg, resid, srcs, meters: nbMeters(n) };
}
function nbBarChart({ title, labels, series, unit = "", money = false, w = 1400, h = 560 }) {
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d"); if (!g) return null;
  const F = (px, b) => `${b ? "700 " : ""}${px}px Montserrat, Arial, sans-serif`, P = "#3F3862";
  g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
  g.fillStyle = P; g.font = F(30, true); g.fillText(title, 24, 44);
  let lx = 24; series.forEach((s) => { g.fillStyle = s.color; g.fillRect(lx, 64, 22, 22); g.fillStyle = "#333"; g.font = F(22); g.fillText(s.name, lx + 30, 83); lx += 30 + g.measureText(s.name).width + 36; });
  const L0 = 96, R0 = 20, T0 = 112, B0 = 56, pw = w - L0 - R0, ph = h - T0 - B0;
  const all = series.flatMap((s) => s.values), max = Math.max(...all, 0), min = Math.min(...all, 0);
  const step = (() => { const raw = (max - min) / 5 || 1, p = Math.pow(10, Math.floor(Math.log10(raw))); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= raw); })();
  const top = Math.ceil(max / step) * step || step, bot = Math.floor(min / step) * step, y = (v) => T0 + ph * (top - v) / (top - bot);
  const fmt = (v) => (money ? (v < 0 ? "−$" : "$") + Math.round(Math.abs(v)).toLocaleString("en-CA") : Math.round(v).toLocaleString("en-CA")) + (unit && !money ? "" : "");
  g.font = F(20); g.textAlign = "right";
  for (let v = bot; v <= top + 1e-9; v += step) { g.strokeStyle = v === 0 ? "#888" : "#e3e4ee"; g.lineWidth = v === 0 ? 2 : 1; g.beginPath(); g.moveTo(L0, y(v)); g.lineTo(w - R0, y(v)); g.stroke(); g.fillStyle = "#555"; g.fillText(fmt(v), L0 - 10, y(v) + 7); }
  const n = labels.length, gw = pw / n, bw = Math.min(46, gw * 0.8 / series.length);
  labels.forEach((lab, i) => { const x0 = L0 + gw * i + (gw - bw * series.length) / 2;
    series.forEach((s, j) => { const v = s.values[i], ya = y(Math.max(v, 0)), yb = y(Math.min(v, 0)); g.fillStyle = s.color; g.fillRect(x0 + j * bw + 2, ya, bw - 4, Math.max(1, yb - ya)); });
    g.fillStyle = "#333"; g.textAlign = "center"; g.font = F(21); g.fillText(lab, L0 + gw * i + gw / 2, h - B0 + 30); });
  if (unit) { g.save(); g.translate(22, T0 + ph / 2); g.rotate(-Math.PI / 2); g.textAlign = "center"; g.fillStyle = "#555"; g.font = F(20); g.fillText(unit, 0, 0); g.restore(); }
  return { url: cv.toDataURL("image/png"), w, h };
}
const nbH = (x) => String(x ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function nbPropHtml(p, n, X, img) {
  const I = n.inp, L = X.L, sys = X.sys, P = "#3F3862", Y = "#FCBC1D", LAV = "#E0E2F0", $ = nbM0, k = nbK, yr = nbYr;
  const many = X.units && X.units.length > 1, who = many ? `the ${X.units.length} homes` : X.resid ? "the home" : "the building";
  const rate = n.f.wsp === "ENMAX Power" ? `ENMAX's ${n.f.rate}${({ D100: " Residential", D200: " Small General Service" })[n.f.rate] || ""} rate` : nbRateShort(n.f.wsp, n.f.rate), title = String(nbv(n, "project_name") || p.name.split(" - ").slice(1).join(" - ") || p.name), client = nbClient(p, n);
  const addr = p.location || String(nbv(n, "address") || ""), date = new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" });
  const font = "font-family:Montserrat,Arial,sans-serif;", h1 = `${font}color:${P};font-size:24pt;font-weight:700;margin:0`, h2 = `font-family:'Titillium Web',Arial,sans-serif;color:${P};font-size:15pt;font-weight:700;margin:18pt 0 6pt 0`;
  const pS = `${font}font-size:10.5pt;color:#222;line-height:1.4;margin:0 0 6pt 0`, fine = `${font}font-size:8pt;color:#555;line-height:1.35;margin:0 0 4pt 0`;
  const th = `${font}background:${P};color:#fff;font-size:9.5pt;font-weight:700;padding:5pt 7pt;border:1px solid ${P};text-align:left`, thR = th.replace("text-align:left", "text-align:right");
  const td = `${font}font-size:10pt;padding:4pt 7pt;border:1px solid #c9cbe0`, tdR = td + ";text-align:right", tdB = td + ";font-weight:700", tdRB = tdR + ";font-weight:700";
  const table = (head, rows, ws = null) => `<table style="border-collapse:collapse;width:100%;margin:4pt 0 8pt 0"><tr>${head.map((h, i) => `<th style="${i ? thR : th}${ws && ws[i] ? `;width:${ws[i]}%` : ""}"${ws && ws[i] ? ` width="${ws[i]}%"` : ""}>${h}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c, i) => `<td style="${typeof c === "object" && c && c.b ? (i ? tdRB : tdB) : i ? tdR : td}">${typeof c === "object" && c ? c.t : c}</td>`).join("")}</tr>`).join("")}</table>`;
  const B = (t) => ({ t, b: true }), pic = (u, w0, cap) => { if (!u) return ""; const w = u.h > u.w ? Math.min(w0, 400) : w0; return `<p style="${pS};text-align:center"><img src="${u.url}" width="${w}" height="${Math.round(w * u.h / u.w)}" alt="${nbH(cap)}"></p>${cap ? `<p style="${fine};text-align:center">${nbH(cap)}</p>` : ""}`; };
  const pct = Math.round(X.prod / L.annual * 100), mo = (x) => $(x / 12);
  const chartPU = nbBarChart({ title: "Solar production and electricity use by month", labels: MONTHS, unit: "kWh", series: [{ name: "Electricity use", color: P, values: L.kwh }, { name: "Solar production", color: Y, values: X.prodM }] });
  const chartBill = nbBarChart({ title: `Monthly electricity bill, year 1${many ? ` (both ${X.units.length === 2 ? "homes" : "meters"} together)` : ""}`, labels: MONTHS, unit: "$ per month", money: true, series: [{ name: "Without solar", color: "#A6A8C4", values: X.baseM }, { name: "With solar", color: P, values: X.withM }, ...(X.club ? [{ name: "With solar + Solar Club", color: Y, values: X.club.billM }] : [])] });
  // 1
  const q1 = `<h2 style="${h2}">1. What will you pay for electricity without solar?</h2>
    <p style="${pS}">About <b>${$(X.base)} in the first year</b> (${mo(X.base)} a month) for ${who}: ${k(nbR(L.annual, 100))} kWh a year from the energy model${many ? "s" : ""}, billed on ${nbH(rate)}${X.meters > 1 ? `, one meter per home` : ""}. With power prices rising about ${+(I.esc * 100).toFixed(1)}% a year, that is about <b>${$(nbR(X.b25, 1000))} over ${X.fin.years} years</b>.</p>
`;
  // 2
  const inv = (I.invName || "").trim(), modn = (I.moduleName || "").trim();
  const split = many ? ` Each home gets its own system on its own meter: ${X.units.map((u) => `${u.panels} panels for ${nbH(u.label)}`).join(", ")}.` : "";
  const q2 = `<h2 style="${h2}">2. What do we recommend?</h2>
    <p style="${pS}"><b>${sys.panels} × ${num(sys.W)} W${modn ? " " + nbH(modn) : ""} solar panels (${num(sys.kwp, 2)} kW DC)</b> ${nbNum(I.designKwac) || sys.from !== "design" ? `with ${num(sys.kwac, 1)} kW AC of inverter${inv ? ` (${nbH(inv)})` : ""}` : `with ${inv ? nbH(inv) + " inverters" : "inverters"} sized to the array`}, making about <b>${k(X.prod)} kWh a year</b> — ${pct}% of the electricity ${who} use${pct >= 100 ? "s" : ""}.${split}</p>
    ${pic(img.design, 560, sys.name)}
    ${chartPU ? pic(chartPU, 620, "") : ""}
    <p style="${pS}">About ${k(nbR(X.onsiteT, 100))} kWh a year is used in ${who} as it is made; the other ${k(nbR(X.exportKwh, 100))} kWh flows to the grid and is credited on ${X.meters > 1 ? "each home's" : "the"} bill${X.club && X.club.hiMonths.length ? `. From ${X.club.hiMonths[0]} to ${X.club.hiMonths[X.club.hiMonths.length - 1]} the panels make more than ${who} use${pct >= 100 ? "s" : ""} over the month` : ""}.</p>`;
  // 3
  const costRows = [["Solar system, installed (before GST)", $(X.price)], [`ARMA fee ($14 × ${sys.panels} panels)`, $(X.arma)], [B("Total before GST"), B($(X.total))]];
  if (X.tax) costRows.push([`Federal Clean Technology tax credit (${Math.round(X.fin.itcRate * 100)}%)`, "−" + $(X.fin.credit)], [`CCA tax savings (accelerated write-off, ${Math.round(X.fin.taxRate * 100)}% tax rate)`, "−" + $(X.taxBack - X.fin.credit)]);
  const both = X.units && X.units.length === 2 ? "Both homes together" : "All homes together", U = X.units || [], pb = (a, b) => `${yr(a)} years${b !== undefined && b !== null ? ` (${yr(b)} with Solar Club)` : ""}`;
  const combo = many ? table(["", both, ...U.map((u) => nbH(u.label))], [
      ["Electricity use, kWh a year", k(U.reduce((t, u) => t + Math.round(u.annual), 0)), ...U.map((u) => k(u.annual))],
      [`Solar panels (${num(sys.W)}W)`, String(sys.panels), ...U.map((u) => String(u.panels ?? "—"))],
      ["Electricity, year 1, without solar", $(X.base), ...U.map((u) => $(u.base))],
      [B("Electricity, year 1, with solar"), B($(X.after)), ...U.map((u) => B($(u.after)))],
      ...(X.club ? [[B("Electricity, year 1, with solar + Solar Club"), B($(X.club.after)), ...U.map((u) => B($(u.clubAfter)))]] : []),
      [`Electricity over ${X.fin.years} years, without solar`, $(nbR(X.b25, 100)), ...U.map((u) => $(nbR(u.b25, 100)))],
      [`Electricity over ${X.fin.years} years, with solar`, $(nbR(X.a25, 100)), ...U.map((u) => $(nbR(u.a25, 100)))],
      ...(X.club ? [[`Electricity over ${X.fin.years} years, with solar + Solar Club`, $(nbR(X.club.a25, 100)), ...U.map((u) => $(nbR(u.clubA25, 100)))]] : []),
      ["Solar system, installed (before GST)", $(X.price), ...U.map((u) => nbM2(X.price * u.panels / sys.panels))],
      [`ARMA fee ($14 per panel)`, $(X.arma), ...U.map((u) => nbM2(14 * u.panels))],
      [B("Total cost before GST"), B($(X.total)), ...U.map((u) => B(nbM2(X.total * u.panels / sys.panels)))],
      [B("Solar pays for itself in"), B(`${yr(X.payback)} years`), ...U.map((u) => B(`${yr(u.payback)} years`))],
      ...(X.club ? [[B("With Solar Club, pays for itself in"), B(`${yr(X.club.payback)} years`), ...U.map((u) => B(`${yr(u.clubPayback)} years`))]] : [])
    ], [37, 21, 21, 21]) : "";
  const q3 = `<h2 style="${h2}">3. What will you pay with solar?</h2>
    ${many ? combo : X.club ? table(["", "Without solar", "With solar", "With solar + Solar Club"], [["Electricity, year 1", $(X.base), B($(X.after)), B($(X.club.after))], ["Average a month, year 1", mo(X.base), B(mo(X.after)), B(mo(X.club.after))], [`Electricity over ${X.fin.years} years`, $(nbR(X.b25, 1000)), B($(nbR(X.a25, 1000))), B($(nbR(X.club.a25, 1000)))], ["Solar pays for itself in", "—", `${yr(X.payback)} years`, `${yr(X.club.payback)} years`]], [40, 20, 20, 20])
      : table(["", "Without solar", "With solar"], [["Electricity, year 1", $(X.base), B($(X.after))], ["Average a month, year 1", mo(X.base), B(mo(X.after))], [`Electricity over ${X.fin.years} years`, $(nbR(X.b25, 1000)), B($(nbR(X.a25, 1000)))]], [50, 25, 25])}
    ${many ? "" : table(["Cost of the solar system", ""], costRows, [75, 25])}
    <p style="${pS}">Solar saves about <b>${$(X.sav)} in the first year</b> and pays for itself in about <b>${yr(X.payback)} years</b>${X.tax ? " after the tax credit and write-off" : ""}. Over ${X.fin.years} years it saves about <b>${$(nbR(X.net25, 1000))}</b> more than it costs.</p>
    ${chartBill ? pic(chartBill, 620, "") : ""}
    ${X.Rr ? `<h3 style="${h2};font-size:12.5pt;margin-top:12pt;page-break-before:always">Selling extra power, and Solar Club</h3>
    <p style="${pS}">Your solar power gets used in one of two ways:</p>
    <ul style="${pS};padding-left:18pt">
      <li style="margin-bottom:4pt"><b>Used in ${X.meters > 1 ? "your home" : who} (about ${k(nbR(X.onsiteT, 100))} kWh a year).</b> Power used as the panels make it never goes through the meter, so you don't pay for it at all: no energy charge, no delivery charges${n.f.wsp === "ENMAX Power" ? " and no City of Calgary fee" : ""}. Each kWh is worth about ${((X.Rr + X.perKwhDel) * 100).toFixed(1)}¢.</li>
      <li><b>Sent to the grid (about ${k(nbR(X.exportKwh, 100))} kWh a year).</b> When the panels make more than ${X.meters > 1 ? "the home" : who} is using at that moment, the extra flows out through the meter. Your electricity retailer credits it on your bill at the same energy rate you pay, ${(X.Rr * 100).toFixed(1)}¢/kWh in this quote (<a href="https://www.alberta.ca/micro-generation">Alberta's micro-generation rules</a>). Delivery charges${n.f.wsp === "ENMAX Power" ? " and the City fee" : ""} are not credited back.</li></ul>
    ${X.club ? `<p style="${pS};margin-top:6pt"><b>What is Solar Club?</b></p>
    <ul style="${pS};padding-left:18pt">
      <li style="margin-bottom:4pt">A retail electricity plan made for homes with solar. You sign up the same way you would with any retailer; your panels, your meter and ${nbH(n.f.wsp || "your utility")} stay the same.</li>
      <li style="margin-bottom:4pt"><b>Summer: high rate, ${(X.club.K.hi * 100).toFixed(2)}¢/kWh.</b> In months when you send more power to the grid than you buy${X.club.hiMonths.length ? ` (${({Jan:"January",Feb:"February",Mar:"March",Apr:"April",May:"May",Jun:"June",Jul:"July",Aug:"August",Sep:"September",Oct:"October",Nov:"November",Dec:"December"})[X.club.hiMonths[0]]} to ${({Jan:"January",Feb:"February",Mar:"March",Apr:"April",May:"May",Jun:"June",Jul:"July",Aug:"August",Sep:"September",Oct:"October",Nov:"November",Dec:"December"})[X.club.hiMonths[X.club.hiMonths.length - 1]]} here)` : ""}, everything you sell and buy is at ${(X.club.K.hi * 100).toFixed(2)}¢. Because you sell more than you buy, you earn a large credit.</li>
      <li style="margin-bottom:4pt"><b>Winter: low rate, ${(X.club.K.lo * 100).toFixed(2)}¢/kWh.</b> In months when you buy more than you sell, everything is at ${(X.club.K.lo * 100).toFixed(2)}¢${X.club.K.lo < X.Rr ? `, less than the ${(X.Rr * 100).toFixed(1)}¢ used in this quote` : ""}.</li>
      <li style="margin-bottom:4pt">Solar Club's RateSwitch moves you between the two rates for you.</li>
      <li><b>For ${X.meters > 1 ? "these homes" : "this building"}:</b> about ${$(X.club.extra)} more saved a year${X.meters > 1 ? ` (about ${$(nbR(X.club.extra / X.meters, 10))} per home)` : ""}, so solar pays for itself in about ${yr(X.club.payback)} years instead of ${yr(X.payback)}.</li></ul>
    <p style="${fine}">Members also get ${Math.round(X.club.K.cashBack * 100)}% cash back on power they buy (not counted here). Rates as posted on <a href="https://solarclub.ca/">solarclub.ca</a> (October 30, 2026). They are a retail offer and can change, and Solar Club charges a monthly admin fee that varies.</p>` : ""}` : ""}`;
  // 4
  const q4 = `<h2 style="${h2}">4. What could change the numbers?</h2>
    ${table(["If…", "Year-1 saving", "Payback"], [...X.chg.map(([c, sv, pb]) => [nbH(c), $(sv), `${yr(pb)} years`])], [62, 19, 19])}`;
  // 5
  const files = [...new Set((n.docs || []).filter((d) => d.kind === "energy_model").map((d) => d.name.replace(/\s*\(\d+\)(?=\.[a-z]+$)/i, "")))];
  const q5 = `<h2 style="${h2}">5. How will we confirm it?</h2><ul style="${pS}">
    <li style="${pS}"><b>Production</b> comes from our design of this roof${sys.hourly ? ", hour by hour for a typical year, with shading and losses counted" : ""}.</li>
    <li style="${pS}"><b>Bills</b> are worked out line by line from ${nbH(rate)} in effect today${n.f.wsp === "ENMAX Power" ? ", plus Calgary's Local Access Fee" : ""} (sources below)${files.length ? ` and the energy model${files.length > 1 ? "s" : ""} (${files.map(nbH).join("; ")})` : ""}${n.f.wsp && !(Core.provOf(n.f.wsp) && Core.provOf(n.f.wsp).bundled) ? `, with retail energy at ${(I.retail * 100).toFixed(1)}¢/kWh until a retail plan is chosen` : ""}.</li>
    <li style="${pS}"><b>After start-up</b>, the monitoring app shows production every day; we check the first year against the monthly chart above.</li></ul>`;
  // 6
  const notes = String(I.propNotes || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const steps = ["Review this proposal and sign the solar agreement.", "We confirm the layout and the electrical tie-in against your drawings and engineers, and confirm the price.",
    `We apply to ${nbH(n.f.wsp || "the utility")} for micro-generation approval${X.meters > 1 ? " for each meter" : ""} and get the permits.`, `We install once the roof is ready; the utility sets the meter${X.meters > 1 ? "s" : ""} and the system turns on.`, ...notes.map(nbH)];
  const q6 = `<h2 style="${h2}">6. What happens next?</h2><ol style="${pS}">${steps.map((x) => `<li style="${pS}">${x}</li>`).join("")}</ol>`;
  const fp = `<p style="${fine};margin-top:14pt">Prices are before GST. Year-1 bills use rates in effect today; later years assume prices rise ${+(I.esc * 100).toFixed(1)}% a year and panels lose ${+(X.fo.degr * 100).toFixed(2)}% of their output a year (the panel warranty rate). Solar used on site (${k(nbR(X.onsiteT, 100))} kWh a year, from ${nbH(X.onsiteSrc)}) is valued at the energy rate plus the per-kWh delivery charges${n.f.wsp === "ENMAX Power" ? ` and the City of Calgary Local Access Fee ($${Core.CALGARY_LAF.rate}/kWh, <a href="https://www.calgary.ca/LAF">calgary.ca/LAF</a>)` : ""}; exported solar at the energy rate. ${X.tax ? `Tax figures assume taxable business income in year 1 — confirm with your accountant.` : `No tax credits are counted.`} ${X.quoted ? "" : "The price is an estimate until we confirm it after the review in step 2."} Prepared by Solar YYC, ${date}.</p>
    ${X.srcs.length ? `<p style="${fine}">Rate sources: ${X.srcs.map((x) => `<a href="${nbH(x.url)}">${nbH(x.title)}</a>`).join("; ")}.</p>` : ""}`;
  const head = `${img.logo ? `<p style="${pS}"><img src="${img.logo.url}" width="110" height="${Math.round(110 * img.logo.h / img.logo.w)}" alt="Solar YYC"></p>` : ""}
    <p style="${h1}">Solar quote</p><p style="${font}color:${P};font-size:14pt;font-weight:700;margin:2pt 0 2pt 0">${nbH(title)}</p>
    <p style="${pS};border-bottom:3px solid ${Y};padding-bottom:6pt">Prepared for ${nbH(client)}${addr ? ` · ${nbH(addr)}` : ""} · ${date}</p>
    ${pic(img.bldg, 600, img.bldg ? img.bldg.caption || "" : "")}`;
  return `<html><head><meta charset="utf-8"><title>${nbH(p.name)} - Solar Quote</title></head><body style="${font}">${head}${q1}${q2}${q3}${q4}${q5}${q6}${fp}</body></html>`;
}
async function nbDriveImage(fileId) {
  const r = await nbMcp.callTool(GD, "download_file_content", { fileId });
  // The image can come back as structured content, an image block or an embedded resource: find the first base64 payload
  const seen = new Set(), find = (x, mime) => {
    if (!x || seen.has(x)) return null;
    if (typeof x === "string") return x.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(x.slice(0, 400)) ? { b64: x, mime } : null;
    if (typeof x !== "object") return null; seen.add(x);
    const m = x.mimeType || x.contentMimeType || mime;
    for (const k of ["data", "blob", "content", "base64Content", "fileContent"]) { const v = x[k]; if (typeof v === "string") { const f = find(v, m); if (f) return f; } }
    for (const v of Array.isArray(x) ? x : Object.values(x)) { const f = find(v, m); if (f) return f; }
    return null; };
  const hit = find(r, null); if (!hit) throw new Error("no image content");
  const mime = /^image\//.test(hit.mime || "") ? hit.mime : "image/png", blob = await (await fetch(`data:${mime};base64,${hit.b64.replace(/\s/g, "")}`)).blob();
  return nbImgData(new File([blob], "image", { type: mime }), 1600);
}
/* ---------- Residential new build: the analyzer's output is two Google files made from Solar YYC's templates (rule set by Taylor, Nov 26, 2026):
 * the proposal doc (TEMPLATE - Residential New Build - Solar Proposal) and the workings sheet (TEMPLATE - Residential New Build - Solar Quote Workings),
 * both in Commercial Sales / Claude. All that is needed is the build package (Google Drive folder link) and the Aurora design. */
const NB_TPL_DOC = "10qXceXY7XmPgE_P795y-LWzOdmGODwdG8kXOXXWZOmA", NB_TPL_SHEET = "1dAlHNM45Orsh6voXQS6aXrNv7jo_MCsGaFWE4K1Iu24", NB_CLAUDE_OUT = "1fbUS0vhjBe1r-xSkQ8O6Om2ggbo3Jw-r";
const GDOC = "Google Docs", GSHT = "Google Sheets";
function nbTplInv(n, X) {
  const I = n.inp, model = (I.invName || "").trim() || "APsystems DS3-L", va = nbNum(I.invVA) || 768, ppi = nbNum(I.invPanels) || 2, mpb = nbNum(I.invPerBranch) || 5;
  const mainA = nbNum(I.mainA) || 200, busA = nbNum(I.busA) || 225, many = X.units && X.units.length > 1;
  const pph = many ? Math.max(...X.units.map((u) => u.panels || 0)) : X.sys.panels, inv = Math.ceil(pph / ppi), invTot = Math.ceil(X.sys.panels / ppi);
  const a1 = va / 240, tot = inv * va, br = Math.ceil(inv / mpb), brA = Math.ceil(mpb * a1 * 1.25 / 5) * 5 || 20, solA = br * brA, room = busA * 1.2 - mainA;
  return { model, va, ppi, mpb, mainA, busA, inv, invTot, a1, tot, br, brA, solA, room, many };
}
function nbTplTokens(p, n, X, img) {
  const I = n.inp, L = X.L, sys = X.sys, $ = nbM0, k = nbK, many = X.units && X.units.length > 1, nu = many ? X.units.length : 1;
  const enmax = n.f.wsp === "ENMAX Power", wsp = enmax ? "ENMAX" : (n.f.wsp || "the utility");
  const who = many ? `the ${nu} homes` : "the home", eachH = many ? "each home's" : "the home's";
  const rate = enmax ? `ENMAX's ${n.f.rate}${({ D100: " Residential", D200: " Small General Service" })[n.f.rate] || ""} rate` : nbRateShort(n.f.wsp, n.f.rate);
  const title = String(nbv(n, "project_name") || p.name.split(" - ").slice(1).join(" - ") || p.name), client = nbClient(p, n);
  const addr = p.location || String(nbv(n, "address") || ""), date = new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" });
  const c1 = (x) => `${(x * 100).toFixed(1)}¢`, pc = (x) => +(x * 100).toFixed(2) + "%", yr = (x) => (x && isFinite(x) ? x.toFixed(1) : "over 25"), mo = (x) => $(x / 12);
  const Rr = X.Rr || 0, rateNote = (I.rateNote || "").trim() || (enmax && Math.abs(Rr - 0.09) < 1e-6 ? "the rate available on a 3-year fixed plan with ENMAX" : "the retail rate assumed for this quote");
  const T = nbTplInv(n, X), W = sys.W || nbNum(I.moduleW) || 0, kwp = +(+sys.kwp).toFixed(2);
  const U = many ? X.units : [], club = X.club, K = club ? club.K : null;
  const chgP = (re) => { const r = X.chg.find((c) => re.test(c[0])); return r ? r : [null, X.sav, null]; };
  const c10 = chgP(/10% lower/), c2 = chgP(/2¢ lower/), cE = chgP(/rise .* a year instead/), cP = chgP(/price rises 10%/);
  const e2 = Math.max(0, I.esc - 0.02), splitTxt = many ? U.map((u, i) => `${u.panels} panels for ${u.label}${i === U.length - 1 ? "." : ","}`) : ["", ""];
  const t = {
    PREPARED_FOR: client, PROJECT_TITLE: title, SITE_ADDRESS: addr, DATE: date, BLDG_CAPTION: img.bldg ? img.bldg.caption || "" : "",
    PROJECT_PARA: many
      ? `${client} is building ${nu} homes at ${addr}. Each home has its own service and ${wsp} meter. Solar YYC will design, supply and install a ${kwp} kW DC rooftop solar system: ${sys.panels} × ${W} W panels, ${U.map((u) => `${u.panels} on ${u.label}`).join(", ")}, with each home's system connected to its own panel and meter.`
      : `${client} is building a new home at ${addr}. Solar YYC will design, supply and install a ${kwp} kW DC rooftop solar system: ${sys.panels} × ${W} W panels, connected to the home's main panel and ${wsp} meter.`,
    WSP: wsp, EACH_HOMES: eachH,
    PROCUREMENT: `${sys.panels} × ${W} W panels, ${T.invTot} ${T.model} microinverters (${many ? `${T.inv} per home, ` : ""}each serving ${T.ppi} panels), racking, wiring and monitoring.`,
    TIE_HEAD: many ? "Electrical tie-in (each home)" : "Electrical tie-in",
    TIE_INV: `${T.inv} ${T.model} × ${T.va} VA = ${k(T.tot)} VA, or ${(T.tot / 240).toFixed(1)} A at 240 V.`,
    TIE_BRANCH: `the ${T.model} allows up to ${T.mpb} units on a ${T.brA} A branch circuit (${T.mpb} × ${T.a1.toFixed(1)} A = ${+(T.mpb * T.a1).toFixed(1)} A, × 125% = ${+(T.mpb * T.a1 * 1.25).toFixed(1)} A), so ${many ? "each home gets" : "the home gets"} ${T.br} branch circuit${T.br > 1 ? "s" : ""} of ${T.inv % T.br ? "up to " : ""}${Math.ceil(T.inv / T.br)} microinverters.`,
    TIE_BREAKERS: `${T.br} × 2-pole ${T.brA} A breaker${T.br > 1 ? "s" : ""} in ${eachH} main panel (${T.br * 2} spaces): ${T.solA} A of solar breakers${many ? " per home" : ""}.`,
    TIE_BUSBAR: `${many ? "each" : "the"} panel has a ${T.busA} A busbar and a ${T.mainA} A main breaker. Under CEC Rule 64-112(4), the main and solar breakers together can total up to 120% of the busbar rating: ${T.busA} A × 120% = ${+(T.busA * 1.2).toFixed(0)} A, which leaves ${+T.room.toFixed(0)} A for solar. ` +
      (T.solA <= T.room ? `The ${T.solA} A fits, with ${+(T.room - T.solA).toFixed(0)} A to spare.` : `The ${T.solA} A is more than that, so the feasibility study will size a supply-side connection or a smaller main breaker.`),
    ASSUME_RATE: `${c1(Rr)}/kWh, ${rateNote}. Delivery charges use ${rate} in effect today.`,
    PANEL_SPACES: `${many ? "each main panel has" : "the main panel has"} ${T.br * 2} free spaces`,
    BASE_Y1: $(X.base), BASE_MO: mo(X.base), WHO: who, USE_KWH: k(nbR(L.annual, 100)), S: many ? "s" : "", RATE_NAME: rate, METER_NOTE: X.meters > 1 ? ", one meter per home" : "",
    ESC: pc(I.esc), BASE_25: $(nbR(X.b25, 1000)), RETAIL_C: c1(Rr), RETAIL_NOTE: `, ${rateNote}`, ONSITE_SRC: X.onsiteSrc,
    LAF_NOTE: enmax ? `and the City of Calgary Local Access Fee ($${Core.CALGARY_LAF.rate}/kWh, calgary.ca/LAF)` : "", DEGR: pc(X.fo.degr),
    KWDC: String(kwp), PANELS: String(sys.panels), WATTS: String(W), PROD: nbK0(X.prod), OFFSET: String(Math.round(X.prod / L.annual * 100)),
    SPLIT_HEAD: many ? "Each home gets its own system on its own meter:" : "", SPLIT_1: splitTxt[0] || "", SPLIT_2: splitTxt.slice(1).join(" ") || "",
    HI_MONTHS: club && club.hiMonths.length ? `From ${club.hiMonths[0]} to ${club.hiMonths[club.hiMonths.length - 1]} the panels make more than ${who} use${many ? "" : "s"} over the month.` : "",
    BOTH: many ? (nu === 2 ? "Both homes together" : `All ${nu} homes together`) : "Your home",
    SOLAR_Y1: $(X.after), SOLAR_MO: mo(X.after), CLUB_Y1: club ? $(club.after) : "—", CLUB_MO: club ? mo(club.after) : "—",
    BASE_25R: $(nbR(X.b25, 100)), SOLAR_25: $(nbR(X.a25, 100)), CLUB_25: club ? $(nbR(club.a25, 100)) : "—", PAYBACK: yr(X.payback), PAYBACK_CLUB: club ? yr(club.payback) : "—",
    U1: U[0] ? U[0].label : "", U2: U[1] ? U[1].label : "", U1_BASE: U[0] ? $(U[0].base) : "", U1_SOLAR: U[0] ? $(U[0].after) : "", U1_CLUB: U[0] && U[0].clubAfter != null ? $(U[0].clubAfter) : "—",
    U2_BASE: U[1] ? $(U[1].base) : "", U2_SOLAR: U[1] ? $(U[1].after) : "", U2_CLUB: U[1] && U[1].clubAfter != null ? $(U[1].clubAfter) : "—",
    PRICE: $(X.price), ARMA: $(X.arma), TOTAL: $(X.total), NET25: $(nbR(X.net25, 1000)), ONSITE: k(nbR(X.onsiteT, 100)), EXPORT: k(nbR(X.exportKwh, 100)),
    ONSITE_VALUE: c1(Rr + X.perKwhDel), CLUB_HI: K ? `${(K.hi * 100).toFixed(2)}¢` : "—", CLUB_LO: K ? `${(K.lo * 100).toFixed(2)}¢` : "—", RETAIL_LESS2: c1(Math.max(0, Rr - 0.02)),
    FOR_THESE: many ? "For these homes:" : "For this home:", CLUB_EXTRA: club ? $(club.extra) : "—", CLUB_PER_HOME: many && club ? ` (about ${$(nbR(club.extra / nu, 10))} per home)` : "",
    CHG1: $(c10[1]), CHG1_P: yr(c10[2]), CHG2: $(c2[1]), CHG2_P: yr(c2[2]), ESC_LOW: pc(e2), SAV_Y1: $(X.sav), CHG3_P: yr(cE[2]), CHG4_P: yr(cP[2]),
    DEPOSIT: "$" + (X.total * 0.15).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    FOR_EACH_METER: X.meters > 1 ? " for each meter" : "", S_METERS: X.meters > 1 ? "s" : "", CITY_FEE: enmax ? " and the City fee" : "",
  };
  return Object.entries(t).map(([key, v]) => ({ replaceAllText: { containsText: { text: `{{${key}}}`, matchCase: true }, replaceText: String(v ?? "") } }));
}
const nbDocOf = (r) => { const pl = (r && r.payload) || {}; const d = pl.content || pl; const tab = d.tabs && d.tabs[0] && d.tabs[0].documentTab; return { rev: d.revisionId, body: (tab || d).body, inl: (tab || d).inlineObjects || {}, pos: (tab || d).positionedObjects || {}, ds: (tab || d).documentStyle || {} }; };
const nbParaText = (pa) => (pa.elements || []).map((e) => (e.textRun ? e.textRun.content : "")).join("");
async function nbTplImages(folderId, imgs) {
  // Google Docs only inserts images from a URL it can fetch: upload them in a scratch doc, take each image's Google-hosted address, then trash the scratch doc.
  const list = imgs.filter(Boolean); if (!list.length) return [];
  const html = `<html><body>${list.map((u) => `<p><img src="${u.url}" width="${u.w}" height="${u.h}"></p>`).join("")}</body></html>`;
  const tmp = (await nbMcp.callTool(GD, "create_file", { title: "Energy Analyzer images (temporary)", parentId: folderId, base64Content: nbB64(new TextEncoder().encode(html)), contentMimeType: "text/html" })).payload || {};
  if (!tmp.id) throw new Error("Google Drive did not return the image upload.");
  try {
    const D = nbDocOf(await nbMcp.callTool(GDOC, "read_doc", { documentId: tmp.id })), ids = [];
    (D.body.content || []).forEach((el) => el.paragraph && (el.paragraph.elements || []).forEach((e) => e.inlineObjectElement && ids.push(e.inlineObjectElement.inlineObjectId)));
    const uris = ids.map((id) => D.inl[id].inlineObjectProperties.embeddedObject.imageProperties.contentUri);
    let j = 0; return imgs.map((u) => (u ? uris[j++] : null));
  } finally { try { await nbMcp.callTool(GD, "trash_file", { fileId: tmp.id }); } catch (e) { /* the scratch file stays */ } }
}
async function nbTplFillDoc(docId, folderId, X, img, tokens, srcs) {
  const many = X.units && X.units.length > 1;
  const chartPU = nbBarChart({ title: "Solar production and electricity use by month", labels: MONTHS, unit: "kWh", series: [{ name: "Electricity use", color: "#3F3862", values: X.L.kwh }, { name: "Solar production", color: "#FCBC1D", values: X.prodM }] });
  const chartBill = nbBarChart({ title: `Monthly electricity bill, year 1${many ? (X.units.length === 2 ? " (both homes together)" : " (all homes together)") : ""}`, labels: MONTHS, unit: "$ per month", money: true, series: [{ name: "Without solar", color: "#A6A8C4", values: X.baseM }, { name: "With solar", color: "#3F3862", values: X.withM }, ...(X.club ? [{ name: "With solar + Solar Club", color: "#FCBC1D", values: X.club.billM }] : [])] });
  const pics = [img.bldg || null, img.design || null, chartPU, chartBill, img.clientLogo || null], uris = await nbTplImages(folderId, pics);
  const D = nbDocOf(await nbMcp.callTool(GDOC, "read_doc", { documentId: docId })), content = D.body.content || [];
  const inl = []; let billAnchor = null, billId = null, rateP = null, tbl = null, split = [];
  content.forEach((el) => {
    if (el.paragraph) { const pa = el.paragraph, tx = nbParaText(pa);
      (pa.elements || []).forEach((e) => e.inlineObjectElement && inl.push({ i: e.startIndex, id: e.inlineObjectElement.inlineObjectId }));
      if (pa.positionedObjectIds && pa.positionedObjectIds.length && !billId) { billId = pa.positionedObjectIds[0]; billAnchor = el.startIndex; }
      if (/^Rate sources:/.test(tx)) rateP = el;
      if (/\{\{SPLIT_(HEAD|1|2)\}\}/.test(tx)) split.push(el); }
    if (el.table && JSON.stringify(el.table).includes("{{U1}}")) tbl = el;
  });
  if (inl.length < 6) throw new Error("The proposal template has changed: expected 6 pictures, found " + inl.length + ".");
  const size = (id) => { const o = D.inl[id] || D.pos[id], e = o && (o.inlineObjectProperties || o.positionedObjectProperties).embeddedObject; return e ? e.size.width.magnitude : 450; };
  const ops = []; // each { at, reqs } — applied from the end of the document back, so earlier positions stay valid
  const swap = (slot, pic, uri) => { const w = Math.min(size(slot.id), 468); ops.push({ at: slot.i, reqs: [{ deleteContentRange: { range: { startIndex: slot.i, endIndex: slot.i + 1 } } }, ...(uri ? [{ insertInlineImage: { uri, location: { index: slot.i }, objectSize: { width: { magnitude: w, unit: "PT" }, height: { magnitude: +(w * pic.h / pic.w).toFixed(1), unit: "PT" } } } }] : [])] }); };
  swap(inl[3], pics[0], uris[0]); swap(inl[4], pics[1], uris[1]); swap(inl[5], pics[2], uris[2]);
  if (billId && billAnchor != null) { const w = 448; ops.push({ at: billAnchor, reqs: [{ deletePositionedObject: { objectId: billId } }, { insertInlineImage: { uri: uris[3], location: { index: billAnchor }, objectSize: { width: { magnitude: w, unit: "PT" }, height: { magnitude: +(w * chartBill.h / chartBill.w).toFixed(1), unit: "PT" } } } }, { updateParagraphStyle: { range: { startIndex: billAnchor, endIndex: billAnchor + 1 }, paragraphStyle: { alignment: "CENTER" }, fields: "alignment" } }] }); }
  if (rateP) { const s = rateP.startIndex, e = rateP.endIndex - 1, head = "Rate sources: ";
    const parts = srcs.map((x) => x.title), txt = parts.length ? head + parts.join("; ") + "." : "", reqs = [{ deleteContentRange: { range: { startIndex: s, endIndex: e } } }];
    if (txt) { reqs.push({ insertText: { location: { index: s }, text: txt } }, { updateTextStyle: { range: { startIndex: s, endIndex: s + txt.length }, textStyle: {}, fields: "link" } });
      let at = s + head.length; srcs.forEach((x, i) => { if (/^https:\/\//.test(x.url)) reqs.push({ updateTextStyle: { range: { startIndex: at, endIndex: at + parts[i].length }, textStyle: { link: { url: x.url } }, fields: "link" } }); at += parts[i].length + 2; }); }
    ops.push({ at: s, reqs }); }
  if (!many) { if (tbl) ops.push({ at: tbl.startIndex, reqs: [{ deleteContentRange: { range: { startIndex: tbl.startIndex, endIndex: tbl.endIndex } } }] });
    if (split.length) { const s = Math.min(...split.map((x) => x.startIndex)), e = Math.max(...split.map((x) => x.endIndex)); ops.push({ at: s, reqs: [{ deleteContentRange: { range: { startIndex: s, endIndex: e } } }] }); } }
  ops.sort((a, b) => b.at - a.at);
  const reqsA = ops.flatMap((o) => o.reqs), fh = D.ds.firstPageHeaderId, logoUri = uris[4] || (/^https:\/\//.test(img.logoUrl || "") ? img.logoUrl : null);
  if (fh && logoUri) { const lw = img.clientLogo ? Math.min(200, 126 * img.clientLogo.w / img.clientLogo.h) : 126, lh = img.clientLogo ? lw * img.clientLogo.h / img.clientLogo.w : 126; // client logo, top right of the cover
    reqsA.push({ insertInlineImage: { uri: logoUri, location: { segmentId: fh, index: 0 }, objectSize: { width: { magnitude: +lw.toFixed(1), unit: "PT" }, height: { magnitude: +lh.toFixed(1), unit: "PT" } } } }); }
  try { await nbMcp.callTool(GDOC, "update_doc", { documentId: docId, writeControl: { requiredRevisionId: D.rev }, requests: reqsA }); }
  catch (e) { if (reqsA.length > ops.flatMap((o) => o.reqs).length && !uris[4]) { await nbMcp.callTool(GDOC, "update_doc", { documentId: docId, writeControl: { requiredRevisionId: D.rev }, requests: ops.flatMap((o) => o.reqs) }); toast("The client logo link could not be placed (it must be a public PNG or JPG). The proposal was made without it.", "bad"); } else throw e; }
  await nbMcp.callTool(GDOC, "update_doc", { documentId: docId, requests: tokens });
  if (many && X.units.length > 2) { // the template has rows for two homes: add the rest
    const $ = nbM0, U = X.units;
    let R = nbDocOf(await nbMcp.callTool(GDOC, "read_doc", { documentId: docId })), t = (R.body.content || []).find((el) => el.table && JSON.stringify(el.table).includes(U[1].label));
    if (t) { await nbMcp.callTool(GDOC, "update_doc", { documentId: docId, writeControl: { requiredRevisionId: R.rev }, requests: U.slice(2).map(() => ({ insertTableRow: { tableCellLocation: { tableStartLocation: { index: t.startIndex }, rowIndex: 2, columnIndex: 0 }, insertBelow: true } })) });
      R = nbDocOf(await nbMcp.callTool(GDOC, "read_doc", { documentId: docId })); t = (R.body.content || []).find((el) => el.table && JSON.stringify(el.table).includes(U[1].label));
      const reqs = []; U.slice(2).forEach((u, j) => { const row = t.table.tableRows[3 + j]; if (!row) return; [u.label, $(u.base), $(u.after), u.clubAfter != null ? $(u.clubAfter) : "—"].forEach((v, c) => reqs.push({ i: row.tableCells[c].content[0].startIndex, v })); });
      reqs.sort((a, b) => b.i - a.i);
      if (reqs.length) await nbMcp.callTool(GDOC, "update_doc", { documentId: docId, writeControl: { requiredRevisionId: R.rev }, requests: reqs.map((r) => ({ insertText: { location: { index: r.i }, text: r.v } })) }); }
  }
}
async function nbTplFillSheet(id, p, n, X, tokens) {
  const L = X.L, many = X.units && X.units.length > 1, title = String(nbv(n, "project_name") || p.name);
  const lines = []; (X.o.site.lines || []).forEach((b) => (b.lines || []).forEach((l) => lines.push(l)));
  const perKwh = {}; let fixed = 0;
  lines.forEach((l) => { if (l.group === "retail") return; if (l.basis === "per_kwh") { const k0 = l.name || l.key; perKwh[k0] = perKwh[k0] || { amt: 0, src: l.src || "" }; perKwh[k0].amt += l.amount || 0; } else fixed += l.amount || 0; });
  const pk = Object.entries(perKwh).slice(0, 6), daily = fixed / 365 / Math.max(1, X.meters);
  const rows = [["Daily charge per meter ($/day)", +daily.toFixed(6), `${n.f.wsp || "Utility"} ${n.f.rate || ""}: fixed charges in the bill, per meter per day`]];
  for (let i = 0; i < 6; i++) { const e = pk[i]; rows.push(e ? [`${e[0]} ($/kWh)`, +(e[1].amt / L.annual).toFixed(6), e[1].src] : ["(not used)", 0, ""]); }
  const ex = nbNum(n.inp.exportKwh), put = (range, values) => nbMcp.callTool(GSHT, "update_values", { spreadsheetId: id, range, values });
  const u1 = many ? X.L.units[0].kwh : L.kwh, u2 = many ? X.L.units.slice(1).reduce((a, u) => a.map((x, i) => x + u.kwh[i]), Array(12).fill(0)) : Array(12).fill(0);
  await put("A1", [[`${title}: how the solar quote is worked out`]]);
  await put("B5:B6", [[X.sys.panels], [X.sys.W || nbNum(n.inp.moduleW) || 0]]);
  await put("B9:B11", [[Math.round(X.price)], [14], [X.Rr || 0]]);
  await put("A12:C18", rows);
  await put("B21:B26", [[X.meters], [n.inp.esc], [X.fo.degr], [X.club ? X.club.K.hi : 0], [X.club ? X.club.K.lo : 0], [ex !== null ? ex : Math.round(X.exportKwh)]]);
  await put("C29:D29", [[many ? `Use, ${X.L.units[0].label} (kWh)` : "Use, the home (kWh)", many ? (X.units.length === 2 ? `Use, ${X.L.units[1].label} (kWh)` : "Use, the other homes (kWh)") : "(not used)"]]);
  await put("C30:D41", u1.map((x, i) => [Math.round(x), Math.round(u2[i])]));
  await put("F30:F41", X.prodM.map((x) => [Math.round(x)]));
}
async function nbPropTemplateRun(p, n, X, img, step) {
  step("Finding the project folder…"); const folder = await nbOutFolder(p, n), name = `${p.name}`;
  if (n.driveLink && !img.clientLogo) { try { const id = driveId(n.driveLink); let meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: id, excludeContentSnippets: true })).payload || {}; const fid = meta.mimeType === "application/vnd.google-apps.folder" ? meta.id : meta.parentId;
    const r = await nbMcp.callTool(GD, "search_files", { query: `'${fid}' in ancestors and mimeType contains 'image/' and title contains 'logo'`, pageSize: 10, excludeContentSnippets: true });
    const f = ((r.payload || {}).files || []).find((x) => /logo/i.test(x.title || "") && !/solar ?yyc|syyc/i.test(x.title || "")); if (f) img.clientLogo = await nbDriveImage(f.id); } catch (e) { /* no client logo */ } }
  img.logoUrl = (n.inp.logoUrl || "").trim();
  step("Copying the proposal and workings templates…");
  const doc = (await nbMcp.callTool(GD, "copy_file", { fileId: NB_TPL_DOC, parentId: folder.id, title: `${name} - Solar Proposal` })).payload || {};
  const sh = (await nbMcp.callTool(GD, "copy_file", { fileId: NB_TPL_SHEET, parentId: folder.id, title: `${name} - Solar Quote Workings` })).payload || {};
  if (!doc.id || !sh.id) throw new Error("Google Drive did not return the copies of the templates.");
  step("Filling the proposal (numbers, pictures and charts)…"); await nbTplFillDoc(doc.id, folder.id, X, img, nbTplTokens(p, n, X, img), X.srcs || []);
  step("Filling the workings sheet…"); await nbTplFillSheet(sh.id, p, n, X);
  step("Saving a copy of the proposal in Claude Outputs…"); try { await nbMcp.callTool(GD, "copy_file", { fileId: doc.id, parentId: NB_CLAUDE_OUT, title: `${name} - Solar Proposal` }); } catch (e) { /* no access to Claude Outputs: the project copy stands */ }
  const prev = n.out || {}; for (const old of [prev.propId, prev.workId]) if (old && old !== doc.id && old !== sh.id) { try { await nbMcp.callTool(GD, "trash_file", { fileId: old }); } catch (e) { /* the older copy stays */ } }
  return { doc, sh, folder };
}
const NB_LOGO = "1ftZ189nDRAS9_ACGwdmX-NPH9bQx6q0m"; // Solar YYC logo (solaryyc_logo.png) in the team Drive
async function nbPropRun() {
  const p = project(); if (!p) return; const n = nbState(p); nbCollect(p);
  const li = document.getElementById("nb_outlink"); if (li) n.outLink = li.value.trim() || null;
  if (!nbMcp) return toast("Creating the proposal needs this page open in Claude, with Google Drive connected.", "bad");
  const step = (msg) => { st.pending.nbprop = { status: "working", msg }; render(); };
  try {
    step("Working out the numbers…"); const X = nbPropNumbers(p, n);
    const img = { design: n.designImg || null, bldg: n.bldgImg || null, logo: null };
    step("Finding the logo and a building picture…");
    try { img.logo = st.nbLogo || await nbDriveImage(NB_LOGO); st.nbLogo = img.logo; } catch (e) { img.logo = null; }
    if ((!img.bldg || !img.design) && n.driveLink) { try { const id = driveId(n.driveLink); let meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: id, excludeContentSnippets: true })).payload || {}; const fid = meta.mimeType === "application/vnd.google-apps.folder" ? meta.id : meta.parentId;
      const r = await nbMcp.callTool(GD, "search_files", { query: `'${fid}' in ancestors and mimeType contains 'image/'`, pageSize: 50, excludeContentSnippets: true });
      const files = (r.payload || {}).files || [];
      const f = !img.bldg && files.find((x) => /render|elevation|exterior|building|front|street/i.test(x.title || ""));
      if (f) { img.bldg = await nbDriveImage(f.id); img.bldg.caption = String(f.title || "").replace(/\.[a-z]+$/i, ""); n.bldgImg = img.bldg; }
      const d = !img.design && files.find((x) => /aurora|solar design|design/i.test(x.title || "") && (!f || x.id !== f.id));
      if (d) { img.design = await nbDriveImage(d.id); img.design.name = String(d.title || ""); n.designImg = img.design; } } catch (e) { /* no pictures */ } }
    if (X.resid) { // residential new build: the two template outputs (proposal doc + workings sheet)
      const R = await nbPropTemplateRun(p, n, X, img, step);
      n.out = { ...(n.out || {}), propId: R.doc.id, propUrl: `https://docs.google.com/document/d/${R.doc.id}/edit`, workId: R.sh.id, workUrl: `https://docs.google.com/spreadsheets/d/${R.sh.id}/edit`, propAt: new Date().toISOString(), propFolder: R.folder.title };
      await saveProject(p); st.pending.nbprop = null; render(); toast(`Proposal and workings sheet are in Google Drive (${R.folder.title}).`); try { window.open(n.out.propUrl, "_blank", "noopener"); } catch (e) { /* the link is on the page */ }
      return;
    }
    step("Writing the Google Doc…");
    const html = nbPropHtml(p, n, X, img), bytes = new TextEncoder().encode(html);
    const folder = await nbOutFolder(p, n);
    const doc = (await nbMcp.callTool(GD, "create_file", { title: `${p.name} - Solar Quote`, parentId: folder.id, base64Content: nbB64(bytes), contentMimeType: "text/html" })).payload || {};
    if (!doc.id) throw new Error("Google Drive did not return the new document.");
    const old = n.out && n.out.propId && n.out.propId !== doc.id ? n.out.propId : null;
    if (old) { try { await nbMcp.callTool(GD, "trash_file", { fileId: old }); } catch (e) { /* the older copy stays */ } }
    n.out = { ...(n.out || {}), propId: doc.id, propUrl: `https://docs.google.com/document/d/${doc.id}/edit`, propAt: new Date().toISOString(), propFolder: folder.title };
    await saveProject(p); st.pending.nbprop = null; render(); toast(`Quote exported to Google Docs (${folder.title}).`); try { window.open(n.out.propUrl, "_blank", "noopener"); } catch (e) { /* the link is on the page */ }
  } catch (e) { st.pending.nbprop = { status: "error", msg: driveErr(e) }; render(); }
}
function nbPropPanel(p, o) {
  const n = nbState(p), I = n.inp, pe = st.pending.nbprop, out = n.out || {}, resid = nbDwellings(n).residential, b = n.bldgImg;
  let prev = "";
  try { const X = nbPropNumbers(p, n, o), h = nbPropHtml(p, n, X, { design: n.designImg || null, bldg: b || null, logo: st.nbLogo || null });
    prev = `<div style="background:#fff;color:#222;max-width:820px;margin:12px auto;padding:28px 32px;border:1px solid #d6d8e6;border-radius:6px;box-shadow:0 2px 8px rgba(0,0,0,.08)">${h.slice(h.indexOf(">", h.indexOf("<body")) + 1, h.lastIndexOf("</body>"))}</div>`; }
  catch (e) { prev = `<p class="notice warn">The quote can't be drawn yet: ${esc(e.message || String(e))}</p>`; }
  return `<div class="panel" id="nb_prop"><h3>Quote</h3>
    <div class="row gap"><button class="primary" data-act="nbout_prop" ${pe && pe.status === "working" ? "disabled" : ""}>${resid ? "Export the proposal and workings sheet to Google Drive" : "Export to Google Docs"}</button>${out.propUrl ? `<a href="${esc(out.propUrl)}" target="_blank" rel="noopener">Open the last ${out.workUrl ? "proposal" : "export"}</a>${out.workUrl ? ` · <a href="${esc(out.workUrl)}" target="_blank" rel="noopener">workings sheet</a>` : ""} <span class="fine">(${esc(new Date(out.propAt).toLocaleString("en-CA"))}, ${esc(out.propFolder || "")})</span>` : ""}</div>
    ${!pe ? "" : pe.status === "working" ? `<p class="box"><span class="spin"></span> ${esc(pe.msg)}</p>` : `<p class="notice bad">${esc(pe.msg)}</p>`}
    ${prev}
    <details><summary class="fine">Quote options — tax credits, extra next steps, building picture</summary>
    <div class="grid2"><label>Tax credits<select data-nbi="taxCase"><option value="" ${!I.taxCase ? "selected" : ""}>Automatic (${resid ? "none — homes" : "business: ITC + CCA"})</option><option value="business" ${I.taxCase === "business" ? "selected" : ""}>Business owner: 30% ITC + CCA</option><option value="none" ${I.taxCase === "none" ? "selected" : ""}>None</option></select></label>
      ${resid ? `<label>Microinverter model<input data-nbt="invName" value="${esc(I.invName || "")}" placeholder="APsystems DS3-L"></label>
      <label>Microinverter VA / panels per unit / units per 20 A branch<span class="row gap"><input data-nbq="invVA" value="${esc(I.invVA ?? "")}" placeholder="768" inputmode="decimal" style="width:5em"><input data-nbq="invPanels" value="${esc(I.invPanels ?? "")}" placeholder="2" inputmode="decimal" style="width:4em"><input data-nbq="invPerBranch" value="${esc(I.invPerBranch ?? "")}" placeholder="5" inputmode="decimal" style="width:4em"></span></label>
      <label>Main breaker A / panel busbar A<span class="row gap"><input data-nbq="mainA" value="${esc(I.mainA ?? "")}" placeholder="200" inputmode="decimal" style="width:5em"><input data-nbq="busA" value="${esc(I.busA ?? "")}" placeholder="225" inputmode="decimal" style="width:5em"></span></label>
      <label>Client logo for the cover (optional: public PNG or JPG link; otherwise an image named "logo" in the build package)<input data-nbt="logoUrl" value="${esc(I.logoUrl || "")}"></label>
      <label>Where the retail rate comes from<input data-nbt="rateNote" value="${esc(I.rateNote || "")}" placeholder="e.g. the rate available on a 3-year fixed plan with ENMAX"></label>` : ""}
      <label>Extra next steps (one per line)<textarea data-nbt="propNotes" rows="3">${esc(I.propNotes || "")}</textarea></label>
      <label class="filebtn">Building picture (rendering or elevation)<input type="file" id="nb_bimg" accept="image/png,image/jpeg,image/webp"></label>
      <div>${b ? `<p class="fine">Building picture: ${esc(b.caption || b.name)} <button class="small ghost" data-nb="bimgclear">Remove</button></p>` : `<p class="fine">No building picture: one is added on export if the Drive folder has an image named rendering, elevation, exterior, front or building.</p>`}<button class="small ghost" data-nb="quick">Update the quote</button></div></div></details>
  </div>`;
}
function nbOutPanel(p) {
  const n = nbState(p), pe = st.pending.nbout, out = n.out;
  const status = !pe ? "" : pe.status === "working" ? `<p class="box"><span class="spin"></span> ${esc(pe.msg)}</p>`
    : pe.status === "error" ? `<p class="box bad">${esc(pe.msg)}</p>`
    : pe.status === "confirm" ? `<div class="box"><p>${pe.mode === "wb" ? "The calculation workbook" : "The proposal deck and calculation workbook"} will be saved to <b>${esc(pe.folder.title)}</b>.</p>${pe.old.length ? `<p>These older versions will be moved to Drive trash after the new files are made:</p><ul>${pe.old.map((f) => `<li>${esc(f.title)}</li>`).join("")}</ul>` : "<p>No older versions found in that folder.</p>"}
        ${pe.others.length ? `<p class="fine">Other files in the folder are left alone (${pe.others.length}).</p>` : ""}<div class="row gap"><button class="primary" data-act="nbout_go">${pe.old.length ? "Create and replace" : "Create"}</button><button data-act="nbout_cancel">Cancel</button></div></div>` : "";
  return `<div class="panel"><h3>Proposal deck and calculation workbook → Google Drive</h3>
    <p>Makes the customer deck from the Solar YYC template (Commercial Deals / TEMPLATE - New Build Solar Proposal (Solar YYC Energy Analyzer), the Wexford format) and the calculation workbook with live formulas, and saves both in the project's Drive folder (its "Data and Assessments" subfolder when there is one). Older copies of both are moved to Drive trash so the folder keeps one current version. Claude writes the text boxes from this analysis; every number comes from the Analyzer.</p>
    <div class="grid2"><label>Output folder (blank = the build package folder)<input id="nb_outlink" value="${esc(n.outLink || "")}" placeholder="${esc(n.driveLink || "Paste a Google Drive folder link")}"></label>
    <label>Client logo link (optional: public PNG, JPG or SVG)<input data-nbt="logoUrl" value="${esc(n.inp.logoUrl || "")}"></label>
    <label>Client name on the deck<input data-nbt="clientName" value="${esc(n.inp.clientName || "")}" placeholder="${esc(nbClient(p, n))}"></label>
    <label>Panel make and model (optional)<input data-nbt="moduleName" value="${esc(n.inp.moduleName || "")}" placeholder="e.g. JA Solar"></label>
    <label>Inverter make and model (optional)<input data-nbt="invName" value="${esc(n.inp.invName || "")}" placeholder="e.g. Solis"></label></div>
    <div class="row gap"><button class="primary" data-act="nbout_prep">Create the deck and workbook in Google Drive</button><button data-act="nbout_wb">Update the workbook only</button></div>${status}
    ${out ? `<p class="fine">Last made ${esc(new Date(out.at).toLocaleString("en-CA"))} in ${esc(out.folderTitle || "")}: ${out.deckUrl ? `<a href="${esc(out.deckUrl)}" target="_blank" rel="noopener">proposal deck</a>` : "no deck"}${out.xlsxUrl ? ` · <a href="${esc(out.xlsxUrl)}" target="_blank" rel="noopener">calculation workbook</a>` : ""}${out.replaced && out.replaced.length ? ` · replaced ${out.replaced.length} older file${out.replaced.length > 1 ? "s" : ""}` : ""}. Paste the design image on the system design slide, then review before sending.</p>` : ""}
  </div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest('[data-act^="nbout_"]'); if (!b) return; const p = project(); if (!p) return; const n = nbState(p);
  const li = document.getElementById("nb_outlink"); if (li) n.outLink = li.value.trim() || null;
  const a = b.dataset.act;
  if (a === "nbout_prep") nbOutPrepare("all");
  else if (a === "nbout_wb") nbOutPrepare("wb");
  else if (a === "nbout_go") nbOutRun();
  else if (a === "nbout_prop") nbPropRun();
  else if (a === "nbout_cancel") { st.pending.nbout = null; render(); }
});

