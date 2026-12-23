
/* Solar YYC Energy Analyzer — v2.0 strategy layer (Master Development Directive v2.0, Phase 2; added in 7.16, 2026-10-27).
 * Pure functions on top of the existing engine, no DOM. Nothing here changes a bill, a tariff or an existing opportunity:
 *  - C.dataGaps     what is still needed per site and for the customer, why, which calculations depend on it, required or not
 *  - C.requestEmail a customer-facing request drafted from the gaps (text only; the analyzer never sends anything)
 *  - C.scorecard    mechanic-style site health check; grey = not enough data (never shown as poor performance)
 *  - C.rankOpps     opportunity ranking with every dimension and weight shown, under adjustable customer priorities
 *  - C.stackSite    measures applied one after another on the residual load (no double counting), per site
 *  - C.strategies   do nothing / no-cost / best hardware / financing (not built) / best combined, for the whole customer
 * Every money figure comes from the engine's own scenarios; this file only orders, labels and compares them. */
(function (root) {
"use strict";
const C = typeof module !== "undefined" ? require("./core.js") : root.Core;
const { VER, EST, INV } = C.CONF;
const ok = (x) => x !== null && x !== undefined && x !== "" && !(typeof x === "number" && isNaN(x));
const money = (x) => ok(x) ? `$${Math.round(x).toLocaleString("en-CA")}` : "—";
const sfx = (k) => String(k || "").replace(/^[^_]+_/, "");

/* ------------------------------------------------------------------ customer profile (project.profile) */
C.PROFILE_FIELDS = [
  { k: "ownership", label: "Building ownership", opts: [["unknown", "Not known yet"], ["owned", "Owned by the customer"], ["leased", "Leased"]] },
  { k: "leaseYears", label: "Years left on the lease", num: true, when: (p) => p.ownership === "leased" },
  { k: "taxStatus", label: "Who would own equipment (tax status)", opts: [["unknown", "Not known yet"], ["taxable_corp", "Taxable Canadian corporation"], ["nonprofit", "Non-profit / charity"], ["municipal", "Municipality / public body"], ["other", "Other (sole proprietor, partnership…)"]] },
  { k: "capital", label: "Capital available for projects", opts: [["unknown", "Not known yet"], ["constrained", "Limited: needs low or no upfront cost"], ["available", "Available: will invest for the best return"]] },
  { k: "financing", label: "Financing preference", opts: [["unknown", "Not known yet"], ["cash", "Cash purchase"], ["loan", "Equipment loan"], ["lease", "Equipment lease"], ["ppa", "Power purchase agreement / third party"], ["open", "Open to options"]] },
  { k: "roofAge", label: "Roof age (years)", num: true },
  { k: "plans", label: "Planned expansion or electrification", text: true },
  { k: "goal", label: "Customer's main goal", opts: [["pay", "Pay less for power"], ["budget", "Costs we can budget"], ["nocapital", "Improve the site without capital"], ["running", "Keep the operation running"], ["addload", "Add load without a bigger service"], ["esg", "Hit an emissions / ESG target"]] },
  { k: "sector", label: "Type of customer (sets what we check and ask for; never a number)", opts: [["", "Not set"], ["manufacturing", "Manufacturing"], ["warehousing", "Warehousing and distribution"], ["food_bev", "Food and beverage"], ["property", "Property portfolio"], ["dealership", "Vehicle dealership"], ["recreation", "Recreation facility"], ["municipal", "Municipality"], ["housing", "Housing provider"]] },
  { k: "priority", label: "Rank opportunities for", opts: [["balanced", "Balanced"], ["capital", "Low upfront cost (capital-constrained)"], ["lifetime", "Largest long-term savings"], ["tenure", "Short payback (short lease)"]] },
];
C.profileOf = (project) => {
  const p = { ownership: "unknown", taxStatus: "unknown", capital: "unknown", financing: "unknown", goal: "pay", priority: null, leaseYears: null, roofAge: null, plans: "", ...((project && project.profile) || {}) };
  if (!p.priority) p.priority = p.ownership === "leased" && ok(p.leaseYears) && +p.leaseYears < 7 ? "tenure" : p.capital === "constrained" ? "capital" : p.capital === "available" ? "lifetime" : "balanced";
  return p;
};

/* ------------------------------------------------------------------ data-gap engine */
/** Requests per site, in priority order. need: "required" (a result shown today depends on it and stays ESTIMATED or unpriced
 *  without it), "recommended" (needed before a proposal), "optional" (improves a screening). from: who can supply it.
 *  Nothing is marked as held unless the project actually holds it. */
C.dataGaps = function (sr, project) {
  const s = sr.site || {}, sd = sr._sd || { files: s.files || [], info: {}, periods: [] }, out = [], prof = C.profileOf(project);
  const opps = sr.opps || [], has = (suffix) => opps.find((o) => sfx(o.key) === suffix || o.key.endsWith("_" + suffix));
  const PV = C.provOf ? C.provOf(s) : null, bundled = !!(PV && PV.bundled), W = C.shortName ? C.shortName(s.wsp || "") : s.wsp;
  const add = (id, need, item, why, feeds, without, from, ask, status = "missing") => out.push({ id, site: s.name, need, item, why, feeds, without, from, ask, status });
  const files = sd.files || s.files || [];
  if (!files.length) add("huf", "required", "Historical Usage File (12–24 months)", "Every calculation starts from the measured usage.", ["all bills", "all savings"],
    "Nothing can be calculated.", s.wsp || "WSP", `Your Historical Usage File from ${W || "your wire service provider"} for the last 24 months (we can request it with your signed authorization).`);
  const inv = (s.invoices || []), verifiedInv = inv.filter((i) => i.verified).length;
  if (!s.rate || !s.rateSource || s.rateSource === "unknown") add("rate", "required", "Rate code confirmed on an invoice", "The rate class decides every delivery charge; it is never assumed from size.", ["bill rebuild", "rate review"],
    "Bills are not calculated or rest on an unconfirmed rate.", "customer", "A recent electricity invoice (all pages) so we can confirm your rate code.");
  if (!verifiedInv) add("invoice", "required", "One or more recent invoices (all pages)", "Reconciles our rebuilt bill with what was actually charged and confirms billed demand.", ["bill reconciliation", "billing-error check", "moving ESTIMATED to VERIFIED"],
    "All savings stay ESTIMATED; billing errors cannot be found.", "customer", "Your last 2–3 electricity invoices, all pages (the detail pages show each charge).", inv.length ? "partial" : "missing");
  const ci = s.contractInfo || {};
  if (!bundled && !Object.keys(ci).length) add("contract", "required", "Current retail electricity contract", "Needed to judge whether your energy price and terms are competitive, when you can renew, and how solar exports would be credited.",
    ["retail purchasing review", "solar export credit", "contract volume band"], ok(s.retailRate) ? "Energy price known from a bill, but term, exit fee and volume band are not." : "Retail energy is valued at an ASSUMED market rate or not priced.",
    "customer", "A copy of your current electricity retail contract (or the retailer's name, price, start and end date, and any exit fee).", ok(s.retailRate) ? "partial" : "missing");
  if (ci.term_end) { const d = Date.parse(ci.term_end); if (!isNaN(d) && d - Date.now() < 183 * 86400000) add("renewal", "recommended", `Retail contract ends ${ci.term_end}: renewal options`, "A contract ending within six months is the moment to compare offers.", ["retail purchasing review"],
    "The contract may roll onto a default or market rate.", "customer / retailer", `Your retailer's renewal offer and any notice period, since the contract ends ${ci.term_end}.`); }
  if (!bundled && !ok(s.retailRate) && Object.keys(ci).length) add("retail_rate", "required", "Retail energy price", "Values every kWh saved.", ["solar value", "after-hours load value"], "kWh savings use an ASSUMED market rate.", "customer", "An invoice showing your energy price per kWh.");
  (sr.missing || []).forEach((m) => { // the engine's own list, kept word for word
    if (/Historical Usage File|rate code|invoice|Retail energy price|retail energy price/i.test(m.item)) return;
    const req = /Municipal|Local Access|kVA|Interval|Contract km|Billed|demand interval|AESO|Confirmation/i.test(m.item);
    add("engine:" + m.item.slice(0, 40), req ? "required" : "recommended", m.item, m.why, ["bill rebuild"], req ? "The affected charges stay estimated or unpriced." : "Annual figures carry more uncertainty.", /Interval|HUF|usage history|kVA demand/i.test(m.item) ? "WSP" : "customer", m.item + ".");
  });
  if (!s.voltage || s.voltage === "unknown") add("voltage", "required", "Service voltage and transformer ownership", "Decides which rate classes you qualify for and how power factor correction would be designed.", ["rate eligibility", "PF correction design"], "Rate alternatives that depend on voltage stay unconfirmed.", "customer / electrician", "Your main service voltage and whether you or the utility own the transformer (a photo of the main switchgear nameplate helps).");
  else if (has("pf") && has("pf").annual > 0) add("sld", "recommended", "Single-line diagram and main motor loads", "Power factor correction is sized and located from the electrical layout; harmonics must be checked.", ["PF correction sizing and cost"], "The PF saving is a tariff estimate; equipment size and cost are not known.", "customer / electrician", "Your electrical single-line diagram (if one exists) and a list of large motors, compressors or VFDs.");
  if (sr.priorPeakApplied) add("prior_peak", "required", `A bill from before ${sd.periods && sd.periods[0] ? C.iso(sd.periods[0].start) : "the usage file"} showing billing demand`, "The first months use a prior peak back-calculated from the WSP's records (DERIVED).", ["demand charges", "ratchet savings"], "The early-period demand charges rest on a DERIVED value.", "customer", "An older invoice that shows the billing demand for the months before your usage file starts.");
  if (sr.contract) add("mda", "required", "Minimum (contract) demand agreement", "Lowering contract demand may require repaying part of the utility's investment.", ["contract demand review"], "The gross saving is known but the repayment is not.", "customer / WSP", "Your minimum demand or contract demand agreement with the utility.");
  if (has("peaks") || opps.some((o) => /_ops_/.test(o.key))) add("schedule", "recommended", "Operating schedule and explanation of the peak events", "Confirms whether the peaks and after-hours loads are avoidable.", ["peak prevention", "after-hours load"], "Operational savings remain ESTIMATED or unquantified.", "customer", "Your normal operating hours and shifts, and what was running on the peak dates we list.");
  const sol = opps.find((o) => /_solar$/.test(o.key)), auto = sol && /assumed starter system/i.test(sol.title || ""), quick = sol && /ROUGH ESTIMATE/.test(sol.title || "");
  if (auto || quick || opps.some((o) => /_solar_screen$/.test(o.key))) add("roof", "recommended", "Roof area, age and structure, or an existing solar design", "Solar is sized today from an ASSUMED starter system or a rough estimate, not from your roof.", ["solar size", "production", "installed cost"],
    "Solar figures are illustrations only.", "customer / site visit", "Roof dimensions or drawings, roof age and planned replacement, and any solar design or quote you already have.");
  if (opps.some((o) => /_chp$/.test(o.key))) add("gas", "optional", "12 months of natural gas bills and the heat load", "Combined heat and power only pays when its heat is used.", ["CHP screening"], "CHP stays INVESTIGATION REQUIRED.", "customer", "Your last 12 months of natural gas bills and what the gas heats (space, water, process).");
  if ((sd.info && sd.info.days || 0) >= 360 && sd.periods && sd.periods.length && sd.periods[sd.periods.length - 1].end - sd.periods[0].start < 700 && !out.some((x) => /24 months/.test(x.item)))
    add("history24", "recommended", "24 months of usage history", "Demand ratchets look back 365 days, so the first year of a 12-month file has incomplete ratchet history.", ["ratchet savings", "year-1 savings"], "Year-1 savings carry more uncertainty.", s.wsp || "WSP", "A 24-month Historical Usage File.");
  return out;
};
/** Customer-level questions from the profile (asked once per customer, not per site). */
C.profileGaps = function (project, res) {
  const p = C.profileOf(project), out = [], sites = (res && res.sites) || [];
  const equip = sites.some((s) => (s.opps || []).some((o) => o.equipment && o.annual > 0)), solar = sites.some((s) => (s.opps || []).some((o) => /_solar$/.test(o.key)));
  const add = (id, need, item, why, feeds, without, ask) => out.push({ id, site: "Customer", need, item, why, feeds, without, from: "customer", ask, status: "missing" });
  if (p.ownership === "unknown") add("ownership", equip ? "required" : "recommended", "Building ownership or lease, and years left on a lease", "Decides who can own equipment and whether a payback fits inside the time you will occupy the building.", ["equipment recommendations", "financing options", "ranking"], "Equipment is ranked without knowing your time horizon.", "Do you own the building? If leased, how many years are left and does the lease allow equipment on the roof?");
  else if (p.ownership === "leased" && !ok(p.leaseYears)) add("lease", "required", "Years left on the lease", "Paybacks longer than the lease cannot be recovered by the tenant.", ["ranking", "financing options"], "Short-tenure ranking cannot be applied.", "How many years are left on your lease, and are there renewal options?");
  if (solar && p.taxStatus === "unknown") add("tax", "recommended", "Who would own the equipment and its tax status", "The solar cash flow ASSUMES a 30% Clean Technology Investment Tax Credit and CCA; these depend on the owner being eligible.", ["solar cash flow", "incentive eligibility", "PPA vs ownership"], "Tax benefits in the solar cash flow are unconfirmed.", "Which legal entity would own the equipment, and is it a taxable corporation? (Your tax advisor confirms eligibility.)");
  if (equip && p.capital === "unknown") add("capital", "optional", "Capital budget or financing preference", "Changes which option ranks first: lowest upfront cost or largest long-term savings.", ["ranking", "financing comparison"], "Ranking uses balanced priorities.", "Roughly what budget could you commit, and would you prefer to pay cash, finance, or have a third party own the equipment?");
  if (!p.plans) add("plans", "optional", "Planned expansion, new equipment or electrification", "New load changes rate eligibility, demand and solar sizing.", ["rate review", "solar size"], "Recommendations assume today's load continues.", "Are you planning to add equipment, EV chargers, heat pumps or space in the next 3 years?");
  return out;
};
/** Plain-text request a salesperson can paste into an email after review. Lists only items the customer can supply. */
C.requestEmail = function (project, gaps, from) {
  const cust = gaps.filter((g) => /customer/.test(g.from)), rank = { required: 0, recommended: 1, optional: 2 };
  const uniq = [...new Map(cust.sort((a, b) => rank[a.need] - rank[b.need]).map((g) => [g.ask, g])).values()];
  const wsp = gaps.filter((g) => !/customer/.test(g.from));
  if (!uniq.length && !wsp.length) return "";
  const lines = [`Hi,`, ``, `Thanks for sharing your electricity information. To finish the analysis for ${project && project.name ? project.name : "your business"} and make sure every number is confirmed rather than estimated, could you send us the following:`, ``];
  uniq.forEach((g, i) => lines.push(`${i + 1}. ${g.ask}${g.need === "optional" ? " (helpful, not essential)" : ""}`, `   Why: ${g.why}`));
  if (wsp.length) lines.push(``, `With your written authorization we can also ask your wire service provider for: ${[...new Set(wsp.map((g) => g.item))].join("; ")}.`);
  lines.push(``, `Until these arrive, any savings we show are estimates and are labelled that way.`, ``, `Thank you,`, from || "Solar YYC");
  return lines.join("\n");
};

/* ------------------------------------------------------------------ scorecard */
/** Statuses: green / yellow / orange / red, or grey when the data to judge is missing. Each category says which way its colours read. */
C.SCORE_STATUS = { green: "Good", yellow: "Worth a look", orange: "Act", red: "Act now", grey: "Not enough data" };
C.scorecard = function (sr, project, gaps) {
  const s = sr.site || {}, opps = sr.opps || [], f = sr.baseFwd, cards = [], prof = C.profileOf(project);
  const PV = C.provOf ? C.provOf(s) : null, bundled = !!(PV && PV.bundled);
  const find = (re) => opps.filter((o) => re.test(o.key));
  const best = (re) => find(re).filter((o) => o.conf !== INV && o.annual > 0).sort((a, b) => b.annual - a.annual)[0] || null;
  const conf = (o) => !o ? "—" : o.conf === VER ? "High" : o.conf === EST ? "Medium" : "Low";
  const card = (id, name, family, status, evidence, criteria, potential, action, confidence) => cards.push({ id, name, family, status, evidence, criteria, potential: ok(potential) ? potential : null, action, confidence });
  const band = (x, t) => x <= t[0] ? "green" : x <= t[1] ? "yellow" : x <= t[2] ? "orange" : "red";
  const priced = !!(f && f.total > 0 && sr.engine);
  // 1 tariff efficiency
  { const crit = "Best eligible rate saving as a share of delivery (wires) charges: ≤1% green, ≤3% yellow, ≤6% orange, above red. Grey without a verified tariff engine and a rate code.";
    if (!priced) card("tariff", "Rate class (tariff efficiency)", "cost", "grey", sr.engine ? "Bills could not be calculated (rate code or prices missing)." : `No verified ${s.wsp || ""} tariff engine for this site.`, crit, null, "Confirm the rate code on an invoice.", "—");
    else { const o = best(/_rate_/), und = find(/_rate_/).filter((x) => x.conf === INV).length, pct = o && f.wires ? o.annual / f.wires * 100 : 0;
      card("tariff", "Rate class (tariff efficiency)", "cost", o ? band(pct, [1, 3, 6]) : und ? "yellow" : "green",
        o ? `${o.title}: ${money(o.annual)}/yr (${pct.toFixed(1)}% of ${money(f.wires)} delivery charges).` : und ? `${und} alternative rate(s) could not be judged from the data.` : `No cheaper eligible ${s.rate} alternative found in the rate comparison.`,
        crit, o ? o.annual : null, o ? o.next : und ? "Collect the data the rate comparison asks for." : "None: re-check when the rates change in January.", o ? conf(o) : "Medium"); } }
  // 2 purchasing
  { const ci = s.contractInfo || {}, crit = "Can only be judged against the customer's own contract. Orange when the contract ends within 6 months. The analyzer holds no verified market price benchmark, so a price is never called competitive or not.";
    if (bundled) card("purchasing", "Electricity purchasing", "cost", "grey", `${C.shortName(s.wsp)} bills a bundled regulated price: no retailer to compare.`, crit, null, "None.", "—");
    else if (!Object.keys(ci).length) card("purchasing", "Electricity purchasing", "cost", "grey", ok(s.retailRate) ? `Energy price on file ${(s.retailRate * 100).toFixed(3)}¢/kWh (${s.retailSource === "bill" ? "from a bill" : "entered"}); contract terms not on file.` : "No retail contract or bill price on file.", crit, null, "Request the retail contract.", "—");
    else { const end = Date.parse(ci.term_end), soon = !isNaN(end) && end - Date.now() < 183 * 86400000, past = !isNaN(end) && end < Date.now();
      card("purchasing", "Electricity purchasing", "cost", past ? "red" : soon ? "orange" : "yellow", `${ci.retailer || "Retailer"} ${ci.product || ""}${ci.term_end ? `, ends ${ci.term_end}` : ", end date not on file"}${ok(ci.energy_rate_per_kwh) ? `, ${(ci.energy_rate_per_kwh * 100).toFixed(3)}¢/kWh` : ""}.${past ? " The end date has passed: the site may be on a default rate." : ""}`,
        crit, null, soon || past ? "Compare renewal offers now (check exit fees and volume band first)." : "Diary the renewal window six months before the end date.", "Medium"); } }
  // 3 demand management
  { const crit = "Avoidable demand cost (old peaks still billed through the ratchet + isolated peak events) as a share of demand charges: ≤3% green, ≤8% yellow, ≤15% orange, above red. Grey without demand data.";
    const dem = f && f.demand, pk = best(/_peaks$/), rp = sr.ratchetPrem && sr.ratchetPrem.total > 0 ? sr.ratchetPrem.total : 0;
    if (!priced || !(dem > 0)) card("demand", "Demand management", "cost", "grey", "No billed demand charges could be calculated (no demand data or no tariff).", crit, null, "Get interval or demand data.", "—");
    else { const av = (pk ? pk.annual : 0), pct = (av + rp) / dem * 100;
      card("demand", "Demand management", "cost", band(pct, [3, 8, 15]), `Demand charges ${money(dem)}/yr. ${rp > 1 ? `Last year about ${money(rp)} came from ratchets (billing on an earlier, higher peak). ` : "No material ratchet premium last year. "}${pk ? `Isolated peaks worth ${money(pk.annual)}/yr if avoidable.` : "No isolated peak events found."}${sr.cons && sr.cons.lf ? ` Load factor ${(sr.cons.lf * 100).toFixed(0)}%.` : ""}`,
        crit, av || null, pk ? pk.next : "Keep start-ups staggered; no action found.", pk ? conf(pk) : "Medium"); } }
  // 4 power factor
  { const pf = sr.pf || {}, crit = "PF at monthly peaks: ≥0.95 green, ≥0.90 yellow, ≥0.85 orange, below red, where the tariff charges for kVA or low PF. Green with a note where the tariff has no PF charge. Grey without kVA/kVARh data.";
    const o = best(/_pf$/), m = pf.minPfAtPeaks || pf.energyPf, pfm = C.pfMatters ? C.pfMatters(s.wsp, s.rate) : true;
    if (!["measured", "approximate"].includes(pf.reliability) || !ok(m)) card("pf", "Power factor", "cost", "grey", "No kVA or kVARh data: power factor not measured.", crit, null, "Ask the WSP whether kVA/kVARh interval data is available.", "—");
    else if (!pfm) card("pf", "Power factor", "cost", "green", `Lowest PF at monthly peaks ${m.toFixed(2)}, but ${s.rate} has no kVA or PF charge.`, crit, 0, "None for billing.", "High");
    else card("pf", "Power factor", "cost", m >= 0.95 ? "green" : m >= 0.9 ? "yellow" : m >= 0.85 ? "orange" : "red", `Lowest PF at monthly peaks ${m.toFixed(2)}${pf.energyPf ? `, energy-weighted ${pf.energyPf.toFixed(2)}` : ""} (${pf.method}).${o ? ` Correction to 0.95 worth ${money(o.annual)}/yr.` : ""}`,
      crit, o ? o.annual : null, o ? o.next : "None.", o ? conf(o) : pf.reliability === "measured" ? "High" : "Medium"); }
  // 5 load profile
  { const pr = sr.profile, c = sr.cons || {}, crit = "Night base load as a share of the average load: ≤40% green, ≤60% yellow, ≤80% orange, above red (a high share means much of the energy is used when nobody may be working). For information: some processes run around the clock. Grey without interval data.";
    if (!pr || !ok(pr.baseKw) || !c.annualKwh) card("profile", "Load profile", "cost", "grey", "No interval data: no load shape.", crit, null, "Get interval data.", "—");
    else { const avg = c.annualKwh / 8760, sh = pr.baseKw / avg * 100;
      card("profile", "Load profile", "cost", band(sh, [40, 60, 80]), `Overnight base load ${pr.baseKw.toFixed(1)} kW = ${sh.toFixed(0)}% of the ${avg.toFixed(1)} kW average.${c.lf ? ` Load factor ${(c.lf * 100).toFixed(0)}%.` : ""}`, crit, null, sh > 60 ? "Ask what runs overnight; confirm on a walk-through." : "None.", "High"); } }
  // 6 operational efficiency
  { const ob = (sr.obs || []).filter((o) => o.sel !== "peaks"), crit = "Measured after-hours / weekend patterns flagged by the engine: none green, one yellow, two or more orange. Never red without a site audit. Grey without interval data.";
    if (!sr.profile) card("ops", "Operational efficiency", "cost", "grey", "No interval data.", crit, null, "Get interval data.", "—");
    else card("ops", "Operational efficiency", "cost", ob.length === 0 ? "green" : ob.length === 1 ? "yellow" : "orange", ob.length ? ob.map((o) => o.measured).join(" ") : "No unusual after-hours or weekend load measured.", crit, null, ob.length ? "Walk-through with the facility manager." : "None.", ob.length ? "Low" : "Medium"); }
  // 7 solar
  { const o = opps.find((x) => /_solar$/.test(x.key)), crit = "Opportunity strength from simple payback (installed cost ÷ year-1 savings, before tax effects): ≤8 yr green, ≤12 yellow, ≤16 orange, longer red. Grey when retail energy or exports are not priced, or no cost. An ASSUMED starter system is marked Low confidence.";
    if (!o) card("solar", "Solar opportunity", "opportunity", "grey", opps.some((x) => /_solar_screen$/.test(x.key)) ? "Not modelled for this site yet (screening only)." : "Not modelled.", crit, null, "Enter a design or roof estimate on the Analyze tab.", "—");
    else if (/NOT priced|not credited|not priced/i.test(o.why || "") || !(o.cost > 0)) card("solar", "Solar opportunity", "opportunity", "grey", `${o.title}: ${money(o.annual)}/yr, but ${!(o.cost > 0) ? "no installed cost" : "retail energy or exports are not priced, so value is understated"}.`, crit, o.annual, "Enter the retail price from a bill (and a cost).", "Low");
    else { const pb = o.payback, auto = /assumed starter/i.test(o.title);
      card("solar", "Solar opportunity", "opportunity", !pb ? "red" : pb <= 8 ? "green" : pb <= 12 ? "yellow" : pb <= 16 ? "orange" : "red", `${o.title}: ${money(o.annual)}/yr on ${money(o.cost)}, simple payback ${pb ? pb.toFixed(1) + " yr" : "none"}.${auto ? " Size and cost are ASSUMED (no roof data)." : ""}`, crit, o.annual, o.next, auto ? "Low" : conf(o)); } }
  // 8 battery
  { const o = opps.find((x) => /_battery$/.test(x.key)), sc = sr.S && sr.S.screen, crit = "Opportunity strength from simple payback: ≤8 yr green, ≤12 yellow, ≤16 orange, longer or loss red. Grey until a battery size and cost are modelled.";
    if (!o) card("battery", "Battery opportunity", "opportunity", "grey", sc ? `Not modelled. Screening: shaving ${sc.map((x) => `${x.reduction} ${sr.unit || "kVA"} needs ${Math.ceil(x.energy)} kWh on the worst day`).join("; ")}.` : "Not modelled.", crit, null, "Model a battery size on the Scenario explorer.", "—");
    else { const pb = o.payback; card("battery", "Battery opportunity", "opportunity", !(o.annual > 0) ? "red" : !pb ? "grey" : pb <= 8 ? "green" : pb <= 12 ? "yellow" : pb <= 16 ? "orange" : "red",
      `${o.title}: ${money(o.annual)}/yr${o.cost ? ` on ${money(o.cost)}` : ", no cost entered"}${o.upper ? `; perfect-foresight upper bound ${money(o.upper)}/yr` : ""}.`, crit, o.annual, o.annual > 0 ? o.next : "Not worthwhile at this size: try another size or skip.", conf(o)); } }
  // 9 financing readiness
  { const crit = "Readiness to compare financing: grey until ownership, tax status and capital preference are known; orange when a lease has under 7 years left (limits ownership options); yellow when known (the financing comparison itself is Phase 3 and not built). Never green: no lender or financing product is verified in the analyzer.";
    const known = prof.ownership !== "unknown" && prof.taxStatus !== "unknown" && prof.capital !== "unknown";
    const shortL = prof.ownership === "leased" && ok(prof.leaseYears) && +prof.leaseYears < 7;
    card("financing", "Financing readiness", "readiness", shortL ? "orange" : known ? "yellow" : "grey", shortL ? `Leased with ${prof.leaseYears} years left: equipment paybacks must fit the lease or transfer with it.` : known ? `Ownership ${prof.ownership}, tax status ${prof.taxStatus.replace("_", " ")}, capital ${prof.capital}.` : "Customer ownership, tax status or capital preference not recorded (Strategy tab → Customer profile).", crit, null, known ? "Financing comparison comes with the Phase 3 finance engine." : "Fill in the customer profile.", "—"); }
  // 10 incentives
  { const crit = "Grey until the incentive registry (Phase 3) holds programs verified against official sources. The solar cash flow ASSUMES the 30% Clean Technology ITC; that is an assumption, not a verified eligibility.";
    card("incentives", "Incentive eligibility", "readiness", "grey", `No incentive program is verified in the analyzer yet.${["nonprofit", "municipal"].includes(prof.taxStatus) ? " The owner is not a taxable corporation, so the ITC assumed in the solar cash flow may not be available to it (confirm with a tax advisor)." : ""}`, crit, null, "Confirm owner and tax status; programs are checked case by case until the registry exists.", "—"); }
  // 11 data completeness
  { const req = (gaps || []).filter((g) => g.need === "required"), crit = "Required items still missing: 0 green, 1–2 yellow, 3–4 orange, 5+ red.";
    card("data", "Data completeness", "readiness", req.length === 0 ? "green" : req.length <= 2 ? "yellow" : req.length <= 4 ? "orange" : "red", req.length ? `${req.length} required: ${req.map((g) => g.item).join("; ")}.` : "No required item missing.", crit, null, req.length ? "Send the request on this tab." : "None.", "High"); }
  return cards;
};

/* ------------------------------------------------------------------ ranking */
C.RANK_PROFILES = {
  balanced: { label: "Balanced", w: { savings: 0.30, cost: 0.15, payback: 0.15, confidence: 0.20, complexity: 0.10, time: 0.10 } },
  capital: { label: "Low upfront cost", w: { savings: 0.20, cost: 0.30, payback: 0.20, confidence: 0.15, complexity: 0.10, time: 0.05 } },
  lifetime: { label: "Largest long-term savings", w: { savings: 0.45, cost: 0.05, payback: 0.10, confidence: 0.20, complexity: 0.10, time: 0.10 } },
  tenure: { label: "Short payback (short lease)", w: { savings: 0.20, cost: 0.20, payback: 0.30, confidence: 0.15, complexity: 0.05, time: 0.10 } },
};
C.RANK_DIMS = {
  savings: "Annual net savings, scaled to the largest found here (log scale)",
  cost: "Upfront cost: none 100; under $10k 80; under $50k 60; under $250k 35; above 15; equipment with no cost yet 30",
  payback: "Simple payback: no cost 100; ≤2 yr 90; ≤5 75; ≤8 55; ≤12 35; longer 15; unknown 30",
  confidence: "VERIFIED 100, ESTIMATED 60, INVESTIGATION REQUIRED 20",
  complexity: "Administrative 90, operational 70, power factor 45, other equipment 30",
  time: "Time to see savings: administrative 80, operational 85, power factor 55, equipment 35",
};
C.rankOpps = function (res, profileKey, project) {
  const P = C.RANK_PROFILES[profileKey] || C.RANK_PROFILES.balanced, prof = C.profileOf(project);
  const all = (res.sites || []).flatMap((s) => (s.opps || []).map((o) => ({ o, site: s.site.name }))).filter(({ o }) => !/_pf_none$/.test(o.key));
  const net = (o) => ok(o.net) ? o.net : ok(o.annual) ? o.annual - (o.om || 0) : null;
  const maxNet = Math.max(1, ...all.map(({ o }) => net(o) || 0));
  const rows = all.map(({ o, site }) => {
    const n = net(o), eq = !!o.equipment, cat = o.category;
    const sc = {
      savings: n > 0 ? 100 * Math.log10(1 + n) / Math.log10(1 + maxNet) : 0,
      cost: !eq && !(o.cost > 0) ? 100 : !(o.cost > 0) ? 30 : o.cost < 1e4 ? 80 : o.cost < 5e4 ? 60 : o.cost < 2.5e5 ? 35 : 15,
      payback: !(o.cost > 0) ? (eq ? 30 : 100) : !o.payback ? (n > 0 ? 30 : 0) : o.payback <= 2 ? 90 : o.payback <= 5 ? 75 : o.payback <= 8 ? 55 : o.payback <= 12 ? 35 : 15,
      confidence: o.conf === VER ? 100 : o.conf === EST ? 60 : 20,
      complexity: cat === "Administrative" ? 90 : cat === "Operational" ? 70 : cat === "Demand & power factor" ? 45 : 30,
      time: cat === "Administrative" ? 80 : cat === "Operational" ? 85 : cat === "Demand & power factor" ? 55 : 35,
    };
    let score = Object.entries(P.w).reduce((a, [k, w]) => a + w * sc[k], 0); const flags = [];
    if (!(n > 0) && ok(n)) { flags.push("Loses money as modelled"); score = 0; }
    if (!ok(n)) flags.push("Value not known yet");
    if (prof.ownership === "leased" && ok(prof.leaseYears) && o.payback && o.payback > +prof.leaseYears) { flags.push(`Payback ${o.payback.toFixed(1)} yr is longer than the ${prof.leaseYears} years left on the lease`); score *= 0.5; }
    if (/assumed starter|ROUGH ESTIMATE/i.test(o.title || "")) flags.push("Size and cost ASSUMED");
    return { key: o.key, site, title: o.title, category: cat, conf: o.conf, net: n, cost: o.cost || null, payback: o.payback || null, scores: sc, score: Math.round(score * 10) / 10, flags, oldPriority: o.priority };
  });
  rows.sort((a, b) => b.score - a.score);
  return { profile: profileKey in C.RANK_PROFILES ? profileKey : "balanced", label: P.label, weights: P.w, dims: C.RANK_DIMS, rows };
};

/* ------------------------------------------------------------------ stacked scenarios (no double counting) */
const ORDER = [["rate", "Administrative"], ["peaks", "Operational"], ["pf", "Demand & power factor"], ["solar", "Equipment"], ["battery", "Equipment"]];
/** Applies the site's positive, non-INVESTIGATION measures in a fixed order — rate class, peak prevention, PF correction, solar,
 *  battery (the battery dispatches on the load left after solar) — each on the residual load and bills of the previous ones.
 *  Each step's value is the change in the site's total bill from adding it. Solar counts only its per-kWh charges and export
 *  credit (the headline rule since 7.0); its modelled demand change is reported, not counted. */
C.stackSite = function (sr, how = {}) {
  const sd = sr._sd, opts = sr._opts || {}, opps = sr.opps || [], excluded = [];
  if (!sd || !sd.engine || !sr.baseFwd || !sd.ttm || !sd.ttm.length) return { site: sr.site && sr.site.name, steps: [], total: 0, error: "Bills could not be calculated for this site, so measures cannot be combined." };
  const pick = [];
  const rateO = opps.filter((o) => /_rate_/.test(o.key) && o.combine && o.combine.rate && o.conf !== INV && o.annual > 0)[0];
  if (rateO) pick.push({ id: "rate", o: rateO, alt: rateO.combine.rate });
  for (const [id] of ORDER.slice(1)) { const o = opps.find((x) => sfx(x.key) === id || x.key.endsWith("_" + id)); if (!o) continue;
    if (o.conf === INV) { excluded.push({ title: o.title, reason: "needs investigation first" }); continue; }
    if (!(o.annual > 0)) { excluded.push({ title: o.title, reason: "loses money on its own" }); continue; }
    pick.push({ id, o }); }
  for (const o of opps) { if (/_chp$/.test(o.key)) excluded.push({ title: o.title, reason: "screening only; overlaps solar and needs gas data" });
    if (/_ops_/.test(o.key)) excluded.push({ title: o.title, reason: "reducible load not known until confirmed on site" });
    if (/_contract$/.test(o.key)) excluded.push({ title: o.title, reason: "repayment amount unknown" });
    if (/_placement$/.test(o.key)) excluded.push({ title: o.title, reason: "third-party structure: compared separately" }); }
  const alt = rateO ? rateO.combine.rate : null, rd = opts.rateDate, unit = sr.unit, steps = [];
  const so = opts.solar, S = sr.S || {};
  let prev = null, prevComp = new Map(), total = 0;
  const comp = (r) => new Map((r.steady.byComponent || []).map((c) => [c.key, c]));
  for (let i = 0; i < pick.length; i++) {
    const mods = pick.slice(0, i + 1).filter((x) => x.id !== "rate").map((x) => x.id === "peaks" ? "isolated" : x.id);
    if (!sd.prof && mods.some((m) => m !== "pf")) { excluded.push({ title: pick[i].o.title, reason: "billing-period data has no load shape to stack on" }); pick.splice(i, 1); i--; continue; }
    const label = "Stack: " + pick.slice(0, i + 1).map((x) => x.o.title).join(" + ");
    let r;
    if (sd.prof && mods.length) r = C.scenario(sd, (p) => { let x = p; for (const m of mods) x = C.applyMod(m, x, opts, unit)[0]; return [x, {}]; }, label, rd, alt, mods.includes("pf"), mods.includes("isolated") && !how.firstYear ? C.dropPriorEvents(unit) : undefined);
    else if (mods.includes("pf")) { const kw = new Map(sd.periods.map((p) => [p.start, p.kw])); r = C.periodScenario(sd, (k, p) => p && kw.get(p.start) ? Math.min(k, kw.get(p.start) / 0.95) : k, label, rd, alt, "kva", false, true); }
    else { const c = C.compareRuns(label, sd.site, sd.ttm, sd.hist, sd.ttm, sd.hist, C.params(sd.site, null, rd), C.params(sd.site, alt, rd)); r = { label, steady: c, info: {} }; }
    const cm = comp(r), st = r.steady, f = st.factor;
    const billChange = st.annual - (prev ? prev.steady.annual : 0); let inc = billChange, notCounted = 0, credit = 0;
    if (pick[i].id === "solar") {
      const per = [...cm.values()].filter(C.PER_KWH).reduce((a, c) => a + (c.savings - ((prevComp.get(c.key) || {}).savings || 0)), 0) * f;
      const sx = S.solar && S.solar.info && S.solar.info.ttmExportKwh, nx = r.info && r.info.ttmExportKwh;
      credit = S.solar && S.solar.credit ? (sx > 0 && ok(nx) ? S.solar.credit * nx / sx : S.solar.credit) : 0;
      notCounted = inc - per; inc = per + credit;
    } // a step after solar (battery) is measured on the bill that already includes solar's modelled demand change
    total += inc;
    steps.push({ id: pick[i].id, key: pick[i].o.key, title: pick[i].o.title, category: pick[i].o.category, conf: pick[i].o.conf, cost: pick[i].o.cost || null, om: pick[i].o.om || 0,
      standalone: pick[i].o.annual, billChange, incremental: inc, cumulative: total, overlap: pick[i].o.annual - inc, demandNotCounted: pick[i].id === "solar" ? notCounted : null, exportCredit: pick[i].id === "solar" ? credit : null,
      status: [st.baseStatus, st.propStatus], unpriced: st.unpriced || [], incomplete: st.incomplete || [], factor: f,
      periods: (st.perPeriod || []).map((x) => ({ start: x.start, base: x.base, prop: x.proposed, baseKva: x.baseKva, propKva: x.propKva, baseKwh: x.baseKwh, propKwh: x.propKwh })) });
    prev = r; prevComp = cm;
  }
  const sumStandalone = steps.reduce((a, x) => a + (x.standalone || 0), 0);
  return { site: sr.site.name, alt, steps, total, sumStandalone, overlap: sumStandalone - total, excluded, interval: !!sd.prof,
    note: "Each measure is applied to the load and bills left after the measures above it, so overlapping savings are counted once. Solar counts per-kWh charges and export credits only; its modelled demand change is shown, not counted." };
};
/** Customer-level comparison the directive asks for (s.11): do nothing, no-cost, best single hardware measure, best financing-supported
 *  (not built: Phase 3), best combined. Sites are separate meters and bills, so site results add. */
C.strategies = function (res) {
  const sites = (res.sites || []).filter((s) => s.opps), stacks = sites.map((s) => { if (!s._stack) Object.defineProperty(s, "_stack", { value: C.stackSite(s), enumerable: false }); return s._stack; });
  const cost = (xs) => { const known = xs.filter((x) => x.cost > 0).reduce((a, x) => a + x.cost, 0), unk = xs.filter((x) => !(x.cost > 0) && /Equipment|power factor/i.test(x.category || "")).map((x) => x.title);
    return { known, unknown: unk }; };
  const worstConf = (xs) => xs.some((x) => x.conf === INV) ? INV : xs.some((x) => x.conf === EST) ? EST : xs.length ? VER : "—";
  const pb = (annual, c) => c.unknown.length || !(c.known > 0) || !(annual > 0) ? null : c.known / annual;
  const out = [{ id: "nothing", name: "Do nothing", annual: 0, cost: { known: 0, unknown: [] }, payback: null, conf: "—", included: [], note: `Known electricity charges stay at about ${money(res.summary && res.summary.cost)}/yr${res.summary && !res.summary.complete ? " (incomplete: some charges need an invoice)" : ""}. A valid choice when nothing below has a supported business case.` }];
  const nc = stacks.flatMap((k) => { const s = (k.steps || []).filter((x) => ["Administrative", "Operational"].includes(x.category)); return s.length ? [{ site: k.site, steps: s, annual: s[s.length - 1].cumulative }] : []; });
  { const steps = nc.flatMap((x) => x.steps), a = nc.reduce((t, x) => t + x.annual, 0);
    out.push({ id: "nocost", name: "No-cost and low-cost changes", annual: a, cost: cost(steps), payback: null, conf: worstConf(steps), included: steps.map((x) => x.title), note: steps.length ? "Paperwork and operating changes only, stacked without double counting." : "None found with a quantified value yet." }); }
  { const hw = sites.flatMap((s) => (s.opps || []).filter((o) => o.equipment && o.conf !== INV && o.annual > 0 && !/_solarclub$|_placement$/.test(o.key)));
    const withCost = hw.filter((o) => o.cost > 0 && o.payback), b = withCost.sort((a, c) => a.payback - c.payback)[0] || hw.sort((a, c) => c.annual - a.annual)[0];
    out.push(b ? { id: "hardware", name: "Best single equipment measure", annual: b.annual - (b.om || 0), cost: cost([b]), payback: b.payback || null, conf: b.conf, included: [`${b.site}: ${b.title}`], note: withCost.length ? "Shortest simple payback among equipment measures with a cost." : "No equipment measure has a cost yet; largest annual value shown." }
      : { id: "hardware", name: "Best single equipment measure", annual: null, cost: { known: 0, unknown: [] }, payback: null, conf: "—", included: [], note: "No equipment measure with a positive quantified value." }); }
  out.push({ id: "financing", name: "Best financing-supported option", annual: null, cost: null, payback: null, conf: "—", included: [], unavailable: true, note: "Not shown here: Solar YYC has no financing product of its own, and no lender or lease rate is on file. Solar financing through onBuild (50/50 shared ownership or onBuild owns 100%) is in the plan on this tab, from onBuild's quote per site." });
  { const steps = stacks.flatMap((k) => k.steps || []), a = stacks.reduce((t, k) => t + (k.total || 0), 0), c = cost(steps);
    out.push({ id: "combined", name: "Best combined strategy", annual: a, cost: c, payback: pb(a, c), conf: worstConf(steps), included: steps.map((x) => x.title), overlap: stacks.reduce((t, k) => t + (k.overlap || 0), 0),
      note: "Every positive measure, applied one after another on each site's residual load." + (c.unknown.length ? ` Payback not shown: no cost yet for ${c.unknown.join(", ")}.` : "") }); }
  return { strategies: out, stacks };
};
/* ------------------------------------------------------------------ the plan (step 2 of the v2 rebuild, 2026-12-16)
 * "We start from your meter data, rank every option by what it returns, and build only what pays."
 * C.plan turns the engine's opportunities into one ranked plan in three groups, in this order:
 *   1 free  — fixes that cost nothing: rate class, billing errors, contract terms, when the big loads run
 *   2 pays  — equipment that pays for itself, ordered by payback
 *   3 nopay — equipment that doesn't pay, each with a one-line reason
 * "Nothing needs fixing" is a valid result and is said plainly. The combined bill comes from C.stackSite run on the plan's own
 * measures only, so nothing is double-counted. Every number carries a label:
 *   MEASURED   read from a customer or supplier document (HUF, invoice, contract, quote)
 *   CALCULATED worked out from MEASURED inputs and the verified tariff
 *   ASSUMED    rests on at least one team default or assumed input (starter solar size, cost curve, market energy price…)
 * Confidence (High / Medium / Low) starts from the engine's label and drops for every missing input, with the document that
 * would restore it. The customer view states numbers with their basis; questions, risks and confidence stay internal. */
const LBL = { M: "MEASURED", C: "CALCULATED", A: "ASSUMED" };
const worstLbl = (...xs) => xs.includes(LBL.A) ? LBL.A : xs.includes(LBL.C) ? LBL.C : LBL.M;
C.PLAN_RULES = {
  paysYears: 10,     // Felix, 2026-12-16: "pays for itself" = payback within 10 years (and within the equipment's life),
  basis: "after_tax", // measured after the tax credit and CCA where the analyzer models them (solar, 02 Method); simple payback otherwise
  minAnnual: 100,    // below $100/yr a measure is reported as "nothing worth doing", not as an opportunity
  life: { solar: C.SOLAR_METHOD.years, chp: C.CHP.life }, // only lives with a team source; others are tested on paysYears alone
  src: "Plan rules confirmed by Felix 2026-12-16: 10 years, after tax credit and CCA ($100/yr floor is still a proposal)",
};
C.PLAN_TOOLS = [
  [1, "Rates and delivery charges"], [2, "Demand management"], [3, "Power factor / power quality"],
  [4, "On-site generation"], [5, "Battery storage"], [6, "Operations and monitoring"]];
const PPA_HOW = "through our financing partner, who owns the system";
C.PLAN_ROUTES = {
  performance: "Performance-based: no upfront cost, paid from the measured saving",
  purchase: "Purchase",
  ppa: "No capital: our financing partner owns the system and keeps the larger share of the savings until it passes to the customer",
  partner: "Shared ownership: 50/50 with our financing partner; the customer puts in half the cash and keeps more of the savings",
};
// Step 4: Solar YYC has no PPA of its own; solar financing goes through the partner (onBuild), who quotes each deal (Felix, 2026-12-18).
// Two structures: 50/50 shared ownership (customer pays half, keeps more of the savings) or partner-owned 100% (no capital, the partner
// keeps more of the savings). The partner's quote for a site is entered on the site and used as quoted; our own model only cross-checks it.
// Until a site has a 50/50 quote, the partner's Nov 17 2026 example is scaled to the site's solar cost and shown as a placeholder.
C.PARTNER = { name: "onBuild",
  example: { kind: "coown", capex: 175000, custCash: 30000, custCredit: 15000, earn1: 109300, earn2: 221500, ownerFrom: 16, custIrr: 0.28, partnerIrr: 0.25, ltv: 0.65,
    date: "2026-11-17", ref: "onBuild partnership proposal email (placeholder figures until a site visit and firm price)" },
  terms: { coown: "onBuild designs, finances (65% equipment loan), claims the credits and runs the system; Solar YYC builds it; customer and onBuild each put in half the cash and split returns until the customer owns it all",
    owned: "onBuild pays for and owns the system; Solar YYC builds it; the customer pays nothing upfront and gets a share of the savings until the system passes to the customer" } };
C.PARTNER_QUOTE_FIELDS = [["capex", "Array cost $"], ["custCash", "Customer cash in $"], ["custCredit", "Tax credit back to customer $"], ["earn1", "Customer earnings until transfer $"],
  ["earn2", "Customer earnings after transfer $"], ["ownerFrom", "Customer owns it all from year"], ["custIrr", "Customer IRR %"], ["partnerIrr", "Partner IRR %"], ["date", "Quote date"], ["ref", "Quote reference"]];
/** The partner's quote for one structure on a site: as entered, else (50/50 only) the example scaled to this solar cost. */
C.partnerQuote = function (site, kind, capex) {
  const q = ((site || {}).partnerOffers || {})[kind];
  if (q && (ok(q.earn1) || ok(q.earn2))) return { kind, entered: true, ...q, ownerFrom: ok(q.ownerFrom) ? +q.ownerFrom : null, capexGap: ok(q.capex) && capex > 0 ? q.capex / capex - 1 : null };
  if (kind !== "coown" || !(capex > 0)) return null;
  const E = C.PARTNER.example, k = capex / E.capex, sc = (x) => x * k;
  return { kind, entered: false, scale: k, capex, custCash: sc(E.custCash), custCredit: sc(E.custCredit), earn1: sc(E.earn1), earn2: sc(E.earn2), ownerFrom: E.ownerFrom,
    custIrr: E.custIrr, partnerIrr: E.partnerIrr, date: E.date, ref: E.ref };
};
// step 4: our own model of the two partner structures, on the plan's own solar value. A CROSS-CHECK of the partner's quotes only:
// Solar YYC has no PPA of its own (Felix, 2026-12-18). Every input is shown; all results ASSUMED. Partner years from the quote (default 1–15).
// Financing is not modelled until a loan rate and term are known (the offer gives 65% loan-to-value but no rate or term).
C.PPA_TERMS = { partnerYears: 15, share: 0.5, partnerIrr: 0.25, ltv: 0.65, loanRate: null, loanYears: null, src: "Structure and the ~25% partner return from the partner's proposal (Nov 17 2026); savings escalation, credit, CCA and tax rate from " + C.SOLAR_METHOD.source };
const irrOf = (flows) => { const npv = (r) => flows.reduce((a, f, t) => a + f / Math.pow(1 + r, t), 0); if (npv(0) <= 0) return null;
  let lo = -0.99, hi = 5; for (let k = 0; k < 90; k++) { const m = (lo + hi) / 2; if (npv(m) > 0) lo = m; else hi = m; } return (lo + hi) / 2; };
C.ppaModel = function ({ capex, value1, prodKwh = null, om = 0, terms = {} }) {
  if (!(capex > 0) || !(value1 > 0)) return null;
  const T = { ...C.PPA_TERMS, ...terms }, M = C.SOLAR_METHOD, N = M.years, P = T.partnerYears;
  const V = (y) => value1 * Math.pow(1 - M.degr, y - 1) * Math.pow(1 + M.esc, y - 1);
  // an owner's tax benefits on its share s of the cost: the credit in year 1, CCA on (cost − credit) at the tax rate
  const tax = (s) => { const base = s * capex, credit = M.itcRate * base; let bal = base - credit; const out = [];
    for (let y = 1; y <= N; y++) { const cca = (y === 1 ? M.ccaFirst : M.ccaRate) * bal; bal -= cca; out.push((y === 1 ? credit : 0) + cca * M.taxRate); } return { credit, out }; };
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  // purchase: the customer owns all of it from day one
  const tp = tax(1), purchaseFlows = [-capex, ...Array.from({ length: N }, (_, i) => V(i + 1) - om + tp.out[i])];
  // 50/50 co-ownership: each pays its share and earns its share until the partner's years end; then the customer has all of it
  // with a loan (only when a rate and term are entered): equity is (1 − LTV) of the cost; debt service shared like the returns
  const lev = ok(T.loanRate) && ok(T.loanYears) && T.loanYears > 0, debt = lev ? T.ltv * capex : 0;
  const ds = !lev ? 0 : T.loanRate > 0 ? debt * T.loanRate / (1 - Math.pow(1 + T.loanRate, -T.loanYears)) : debt / T.loanYears, D = (y) => y <= (lev ? T.loanYears : 0) ? ds : 0;
  const sc = T.share, tc = tax(sc), tq = tax(1 - sc), eq = capex - debt;
  const cust = [-sc * eq, ...Array.from({ length: N }, (_, i) => (i < P ? sc : 1) * (V(i + 1) - om - D(i + 1)) + tc.out[i])];
  const part = [-(1 - sc) * eq, ...Array.from({ length: P }, (_, i) => (1 - sc) * (V(i + 1) - om - D(i + 1)) + tq.out[i])];
  const coown = { loan: lev ? { debt, rate: T.loanRate, years: T.loanYears, service: ds } : null, custCash: sc * eq, custCredit: tc.credit, custNet: sc * eq - tc.credit, earn1: sum(cust.slice(1, P + 1)) - sum(tc.out.slice(0, P)), earn2: sum(cust.slice(P + 1)) - sum(tc.out.slice(P)),
    custIrr: irrOf(cust), partnerIrr: irrOf(part), partnerEarn: sum(part.slice(1)) - sum(tq.out.slice(0, P)) };
  // partner buys it all (PPA / shared savings): customer keeps share c of the value for the partner's years, all of it after.
  // c is the largest share that still gives the partner its target return.
  const tAll = tax(1), pFlows = (c) => [-capex, ...Array.from({ length: P }, (_, i) => (1 - c) * V(i + 1) - om + tAll.out[i])];
  let ppa;
  const pIrr0 = irrOf(pFlows(0));
  if (pIrr0 === null || pIrr0 < T.partnerIrr) ppa = { reachable: false, partnerIrrAtZero: pIrr0 };
  else { let lo = 0, hi = 1; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2, r = irrOf(pFlows(m)); if (r !== null && r >= T.partnerIrr) lo = m; else hi = m; }
    const c = lo, pay1 = (1 - c) * value1;
    ppa = { reachable: true, custShare: c, custSave1: c * value1, custSave1to15: sum(Array.from({ length: P }, (_, i) => c * V(i + 1))), custSave16to25: sum(Array.from({ length: N - P }, (_, i) => V(P + i + 1) - om)),
      partnerPay1: pay1, pricePerKwh: prodKwh > 0 ? pay1 / prodKwh : null, partnerIrr: T.partnerIrr }; }
  return { terms: T, capex, value1, prodKwh, om, purchase: { irr: irrOf(purchaseFlows), net: capex - tp.credit }, coown, ppa, label: LBL.A };
};
// Figures from outside sources that Claude keeps current (Felix, 2026-12-17): each with where to check it and when it was last checked.
// C.staleRates(today) lists the ones not checked within maxDays; the internal plan view shows them.
C.RATE_WATCH = [
  { what: "Solar Club HI / LO / variable rates, cash back, eligibility", where: "solarclub.ca (home, energy-marketer/spotpower, faq)", checked: () => C.SOLAR_CLUB.checked || C.SOLAR_CLUB.retrieved, maxDays: 30 },
  { what: "onBuild example terms used as the 50/50 placeholder", where: "onBuild's latest written proposal", checked: () => C.PARTNER.example.date, maxDays: 60 },
  { what: "Calgary Local Access Fee", where: "calgary.ca/LAF", checked: () => "2026-11-24", maxDays: 90 },
];
C.staleRates = function (today) { const t = Date.parse(today || new Date().toISOString().slice(0, 10));
  return C.RATE_WATCH.map((r) => ({ ...r, last: r.checked(), age: Math.floor((t - Date.parse(r.checked())) / 864e5) })).filter((r) => r.age > r.maxDays); };
/** Internal lines for a solar measure's two partner structures: the partner's quote (or placeholder), and our cross-check. */
C.partnerLines = function (x) {
  const r = (x.routes || []).find((y) => y.id === "partner" && y.info); if (!r) return [];
  const I = r.info, A = `[${LBL.A}]`, pc = (v) => ok(v) ? `${Math.round(v * 100)}%` : "n/a", m = (v) => ok(v) ? `${moneyR(v)} ${A}` : "—", M = C.SOLAR_METHOD, out = [];
  const mb = I.model && I.model.base, mc = I.model && I.model.club;
  const implied = (q) => { if (!ok(q.earn2) || !ok(q.ownerFrom) || q.ownerFrom > M.years) return null; let f = 0; for (let y = q.ownerFrom; y <= M.years; y++) f += Math.pow(1 - M.degr, y - 1) * Math.pow(1 + M.esc, y - 1); return q.earn2 / f; };
  const head = (q, name) => !q ? `${name}: no ${C.PARTNER.name} quote for this site yet.`
    : `${name}, ${q.entered ? `${C.PARTNER.name} quote ${q.date || ""}${q.ref ? ` (${q.ref})` : ""}` : `placeholder: ${C.PARTNER.name}'s ${q.date} example scaled to ${moneyR(q.capex)}; enter ${C.PARTNER.name}'s quote for this site`}: `
      + [ok(q.custCash) ? `customer cash ${m(q.custCash)}` : null, ok(q.custCredit) ? `${m(q.custCredit)} back as the tax credit` : null,
        ok(q.earn1) ? `customer earnings ${m(q.earn1)} until year ${q.ownerFrom ? q.ownerFrom - 1 : "?"}` : null, ok(q.earn2) ? `${m(q.earn2)} after, once the customer owns it` : null,
        ok(q.custIrr) ? `customer IRR ${pc(q.custIrr)}` : null, ok(q.partnerIrr) ? `${C.PARTNER.name} IRR ${pc(q.partnerIrr)}` : null].filter(Boolean).join("; ") + ".";
  const check = (q) => { if (!q || !mb) return [];
    const v1 = implied(q), bits = [];
    if (v1) bits.push(`its figures imply about ${moneyR(v1)} of solar value in year 1; our model has ${moneyR(mb.value1)} at the plan's value${mc ? ` and ${moneyR(mc.value1)} on Solar Club rates` : ""}`);
    if (q.kind === "coown" && ok(q.custCredit) && ok(q.capex) && q.capex > 0) { const sh = 2 * q.custCredit / q.capex; if (Math.abs(sh - M.itcRate) > 0.02) bits.push(`its tax credit line is ${pc(sh)} of the array cost, against the ${pc(M.itcRate)} Clean Technology ITC`); }
    if (q.capexGap !== null && q.capexGap !== undefined && Math.abs(q.capexGap) > 0.1) bits.push(`its array cost differs from this plan's solar cost by ${pc(q.capexGap)}`);
    if (ok(q.ownerFrom) && q.ownerFrom <= M.years) bits.push(`years ${q.ownerFrom}–${M.years} assume today's export arrangement (e.g. Solar Club) still holds`);
    return bits.length ? [`  Check against our numbers: ${bits.join("; ")}.`] : []; };
  // 50/50
  out.push(head(I.coown, "Shared ownership 50/50"), ...check(I.coown));
  const ours = (mm, nm) => mm && mm.coown ? `  Our model, ${nm}, no loan: customer IRR ${pc(mm.coown.custIrr)}, ${C.PARTNER.name} IRR ${pc(mm.coown.partnerIrr)} ${A}.` : null;
  out.push(...[ours(mb, "plan's value"), ours(mc, "Solar Club")].filter(Boolean));
  // partner-owned 100%
  out.push(head(I.owned, `${C.PARTNER.name} owns 100%`), ...check(I.owned));
  const own = (mm, nm) => { if (!mm || !mm.ppa) return null; const p = mm.ppa, T = mm.terms;
    return p.reachable ? `  Our estimate, ${nm}: for ${C.PARTNER.name} to earn ${pc(T.partnerIrr)}, the customer keeps about ${pc(p.custShare)} of the solar value for ${T.partnerYears} years (${moneyR(p.custSave1)} ${A} in year 1, no capital), then all of it.`
      : `  Our estimate, ${nm}: ${C.PARTNER.name} can't reach ${pc(T.partnerIrr)} on this system even keeping all the value for ${T.partnerYears} years (${pc(p.partnerIrrAtZero)} at best).`; };
  out.push(...[own(mb, "plan's value"), own(mc, "Solar Club")].filter(Boolean));
  if (I.clubNote) out.push(`  ${I.clubNote}`);
  out.push(`  Our model: ${C.PPA_TERMS.src}. No loan modelled until ${C.PARTNER.name} gives its loan rate and term.`);
  return out;
};

const toolOf = (k) => /_rate_|_contract$|_billing_|_renewal$/.test(k) ? 1 : /_peaks$/.test(k) ? 2 : /_pf(_none)?$/.test(k) ? 3
  : /_solar|_chp$|_placement$/.test(k) ? 4 : /_battery$/.test(k) ? 5 : /_ops_/.test(k) ? 6 : 0;
const moneyR = (x) => ok(x) ? `$${Math.round(x).toLocaleString("en-CA")}` : "—";
const yrs = (x) => ok(x) ? `${x.toFixed(1)} years` : "—";
const addMonths = (isoD, n) => { const [y, m] = isoD.slice(0, 7).split("-").map(Number), t = y * 12 + m - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, "0")}`; };
const monthName = (ym) => { const [y, m] = ym.split("-").map(Number); return `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${y}`; };

/* ------------------------------------------------------------------ step 5: sector defaults and input modes */
/** Sector defaults (Felix, 2026-12-17: "no numbers"). A sector sets which of the six tools to chase first (focus), what
 *  to look for (check) and what to ask the customer for (ask). It never supplies a kWh, kW, power factor, rate or saving:
 *  every figure still comes from the customer's own data. Checks are things to verify, not facts about the site. */
C.SECTORS = {
  manufacturing: { label: "Manufacturing", focus: [2, 3, 1, 6, 5, 4],
    check: ["Which large motors, compressors, welders or furnaces start together, and whether those starts set the monthly peak (interval data shows it)",
      "Power factor: worth checking on a motor-heavy site; the meter data or a site survey confirms it, it is never assumed",
      "Shift pattern: which shifts and days run, and which loads could move to another time"],
    ask: ["the production schedule (shifts and days)", "a list of the large motors, compressors and process loads", "any planned expansion or new equipment"] },
  warehousing: { label: "Warehousing and distribution", focus: [1, 2, 6, 5, 3, 4],
    check: ["Forklift and equipment charging: when the chargers run, and whether they line up with other loads at the peak",
      "Lighting, heating and dock-door heaters: hours and controls",
      "Refrigerated or freezer space, if any: it runs around the clock and shows in the overnight base load"],
    ask: ["the operating hours", "the number of forklift chargers and when they charge", "whether any space is refrigerated or frozen"] },
  food_bev: { label: "Food and beverage", focus: [2, 6, 3, 1, 5, 4],
    check: ["Refrigeration and process cooling: if they run around the clock, the overnight base load shows how much",
      "Production lines and compressors starting together at the start of a shift",
      "Cleaning and sanitation cycles (hot water, pumps): when they run"],
    ask: ["the production and cleaning schedule", "the refrigeration and compressor equipment list", "any planned production increase"] },
  property: { label: "Property portfolio", focus: [1, 6, 2, 3, 5, 4],
    check: ["Each meter's rate class and contract terms, checked one by one; small meters are easy to overlook",
      "Who pays each bill (landlord or tenant): that decides who keeps a saving and who must agree to a change",
      "Vacant units and common areas (parkades, lighting, make-up air): what runs when no one is there"],
    ask: ["a list of all Site IDs and who pays each bill", "the lease terms for utilities (who pays, recoveries)", "the retail contract(s) covering the meters"] },
  dealership: { label: "Vehicle dealership", focus: [2, 6, 1, 3, 4, 5],
    check: ["EV chargers for demo and customer vehicles: when they charge can set the monthly peak; load management can stagger them",
      "Car wash, service-bay compressors and lifts: when they run together",
      "Lot and showroom lighting: hours and controls"],
    ask: ["a list of the EV chargers (kW each) and when they are used", "the car wash and service-bay hours", "any planned EV charger additions"] },
  recreation: { label: "Recreation facility", focus: [2, 1, 6, 3, 5, 4],
    check: ["Ice plant, pool pumps and ventilation: their schedules and the season each runs",
      "Event days and tournaments: whether they set the monthly peak",
      "Off-season use: what still runs when the ice or pool is out"],
    ask: ["the facility schedule and season (ice in, ice out)", "the ice plant, pool and ventilation equipment list", "the event calendar for the past year"] },
  municipal: { label: "Municipality", focus: [1, 6, 2, 3, 5, 4],
    check: ["Each account's rate class: many small sites, each checked on its own",
      "Street, park and area lighting accounts: list them separately; they are not building meters",
      "Tax status: set it in the profile; the analyzer judges a municipality's equipment on simple payback (no tax credit or CCA)"],
    ask: ["a list of all accounts and Site IDs", "the procurement and council approval process", "the retail contract covering the accounts"] },
  housing: { label: "Housing provider", focus: [1, 6, 2, 3, 5, 4],
    check: ["Common-area meters (hallways, parkades, elevators, make-up air) versus suite meters: which ones the provider pays",
      "Parkade lighting and block heaters: on timers or controls?",
      "Tax status: set it in the profile; a non-profit's equipment is judged on simple payback (no tax credit or CCA)"],
    ask: ["a list of the common-area meters and Site IDs", "who pays the suite bills", "non-profit or charity status"] },
};
/** The sector that applies to a site: its facility type's sector, else the customer's. */
C.sectorOf = (site, prof) => { const ft = (C.FACILITY_TYPES || {})[(site && site.facilityType) || ""]; const k = (ft && ft.sector) || (prof && prof.sector) || ""; return C.SECTORS[k] ? { key: k, ...C.SECTORS[k] } : null; };

/** What each kind of input lets the plan check. Nothing here is a number; it decides what is said and asked for. */
const HUF_DOC = "the Historical Usage File (15-minute data, requested from the wire owner with the customer's signed authorization)";
C.INPUT_MODES = {
  interval: { label: "15-minute meter data", can: ["rate class", "demand pattern and spikes", "power factor (where the data has kVA or kVAR)", "solar and battery sizing against the real load"], cant: [] },
  huf_cumulative: { label: "Historical Usage File, cumulative meter (monthly reads)", can: ["rate class", "monthly use and billed demand", "seasonal pattern"],
    cant: [{ what: "short demand spikes, timing of use and battery sizing", doc: "This meter records monthly reads only, so 15-minute data does not exist for it; ask the wire owner whether an interval meter can be installed" }] },
  bills: { label: "monthly bills", can: ["rate class", "monthly use and billed demand", "seasonal pattern"],
    cant: [{ what: "short demand spikes, timing of use and battery sizing", doc: HUF_DOC }] },
  contract: { label: "retail contract only", can: ["contract end date and renewal timing", "early termination fee", "volume band", "energy price"],
    cant: [{ what: "every saving: rate class, demand, power factor, solar and battery all need the usage history", doc: HUF_DOC }] },
  none: { label: "no usage data or contract yet", can: [], cant: [{ what: "everything", doc: HUF_DOC }, { what: "the energy price and contract terms", doc: "the retail contract or a recent invoice" }] },
};
// step 6d: carport / ground mount, geothermal and CHP screening. No saving is claimed for any of them:
// each says what decides it and what a partner study needs. The roof's life is not assumed; only the entered age is shown.
const chpWhy = (sr) => { const site = sr.site || {}, b = sr.profile && sr.profile.baseKw;
  if (!sr._sd || !sr._sd.prof) return "CHP: not screened; needs 15-minute data for the overnight base load, 12 months of gas bills and the heat use.";
  if (C.regionOf(site.wsp) === "BC") return "CHP: not screened for BC sites.";
  if (!sr.engine) return "CHP: not screened; no verified tariff for this WSP to price the grid power it would replace.";
  if (Number.isFinite(b) && b < C.CHP.minKw) return `CHP: not a fit; the overnight base load is ${b.toFixed(1)} kW [MEASURED], below the ${C.CHP.minKw} kW smallest unit [ASSUMED].`;
  return "CHP: not screened.";
};
C.screenTool4 = function (sr, prof, opps) {
  const out = [], so = ((sr && sr._opts) || {}).solar || {}, kwp = +so.kwp > 0 ? Math.round(+so.kwp) : null;
  const age = prof && Number.isFinite(+prof.roofAge) && prof.roofAge !== null && prof.roofAge !== "" ? +prof.roofAge : null, T = C.SOLAR_METHOD.years;
  out.push(kwp
    ? { status: "open", text: `Carport or ground mount: worth comparing only if the roof can't hold about ${kwp} kW DC or won't last the ${T}-year solar term (roof age ${age === null ? "not entered" : age + " years"}). Needs the roof area or a design layout, and the roof's age and condition.` }
    : { status: "open", text: "Carport or ground mount: not screened; no solar size for this site yet (needs 15-minute data or a design size)." });
  out.push({ status: "open", text: "Geothermal: not screened. Needs 12 months of natural gas bills (heating GJ) and the heating and cooling equipment list; a partner study sizes it." });
  const chp = (opps || []).find((o) => /_chp$/.test(o.key) && (!sr.site || o.site === sr.site.name));
  out.push(chp
    ? { status: "open", text: `CHP: screened at ${sr.S && sr.S.chp ? sr.S.chp.chpKw + " kW" : "the overnight base load"}; stays an investigation until 12 months of gas bills show the heat use, then a vendor quote.` }
    : { status: "open", text: chpWhy(sr) });
  return out;
};
const hasContract = (site) => Object.keys(site.contractInfo || {}).length > 0;
C.inputMode = function (sr) {
  const site = sr.site || {}, files = site.files || [];
  const key = sr.dataType === "interval" ? "interval"
    : sr.dataType === "billing_period" ? (files.some((f) => f.dataType === "billing_period" && (f.huf || /Rule 010/.test(f.layout || ""))) ? "huf_cumulative" : "bills")
    : hasContract(site) || ok(site.retailRate) ? "contract" : "none";
  const M = C.INPUT_MODES[key];
  return { key, label: M.label, can: M.can, cant: M.cant, usage: !!sr.dataType, contract: hasContract(site), price: ok(site.retailRate),
    huf: files.some((f) => f.huf || /Rule 010/.test(f.layout || "")) };
};
/** What the retail contract on file states, each figure labelled MEASURED (read from the customer's document). */
function contractFacts(site) {
  const ci = site.contractInfo || {}; if (!hasContract(site) && !ok(site.retailRate)) return null;
  const n = (x) => ok(x) && !isNaN(+x) ? +x : null;
  return { site: site.name, siteId: site.id, termEnd: ci.term_end || null, exitFee: n(ci.exit_fee) !== null ? { v: n(ci.exit_fee), label: LBL.M } : null,
    exitTerms: ci.early_termination || null, band: n(ci.volume_band_min_pct) !== null || n(ci.volume_band_max_pct) !== null ? { min: n(ci.volume_band_min_pct), max: n(ci.volume_band_max_pct), basis: ci.volume_band_basis || null } : null,
    price: ok(site.retailRate) ? { v: +site.retailRate, label: LBL.M } : null };
}

/** When the steady-state saving of a demand measure starts in full: the last avoided peak has left the ratchet window. */
function fullFrom(sr) {
  const I = sr.S && sr.S.isolated && sr.S.isolated.info; if (!I) return null;
  const days = [...(I.events || []).flatMap((e) => e.days || [e.day]), ...(I.priorEvents || []).map((e) => e.date)].filter(Boolean).sort();
  if (!days.length) return null;
  const last = days[days.length - 1], wsp = sr.hufPeaksApplied && sr.hufPeaksApplied.window === "wsp_month";
  // WSP practice (Fix 1): a peak counts through the same billing period a year later. Tariff text: 365 days.
  const ym = wsp ? addMonths(last, 13) : addMonths(last, 13);
  return { lastPeak: last, month: ym, label: LBL.C, rule: wsp ? "the WSP's own ratchet records: a peak counts until the same billing period one year later" : "the tariff's 365-day ratchet window" };
}

/** Confidence for one measure: starts at the engine's label, each missing input lowers it and names the document that fixes it. */
function confidence(o, sr, gaps, extra) {
  const lv = ["Low", "Medium", "High"]; let c = o.conf === VER ? 2 : o.conf === EST ? 2 : 0; const drops = [];
  const drop = (to, why, doc) => { drops.push({ why, doc }); c = Math.min(c, to); };
  const g = (id) => gaps.find((x) => x.id === id && x.status !== "held");
  if (g("rate")) drop(0, "Rate code not confirmed on an invoice", "A recent invoice showing the rate code");
  if (o.conf === EST && g("invoice")) drop(1, "Our rebuilt bill is not yet reconciled with an actual invoice", "The last 2–3 invoices, all pages");
  for (const e of extra || []) drop(e.to, e.why, e.doc);
  return { level: lv[c], drops };
}

/* ------------------------------------------------------------------ goals (step 3, 2026-12-16)
 * A goal never changes which group a measure is in or what it saves: the plan still builds only what pays. It sets the order
 * inside each group, adds one figure per measure for that goal, and writes the headline for it. Every figure is worked out
 * from the engine's own bill periods (the stack, so measures add up without double counting) and keeps its label. */
C.GOALS = {
  pay: { label: "Pay less for power", figure: "Saving a year", unit: "$/yr" },
  budget: { label: "Costs we can budget", figure: "Lower highest monthly bill", unit: "$" },
  nocapital: { label: "Improve the site without capital", figure: "Upfront cost to you", unit: "$" },
  running: { label: "Keep the operation running", figure: "Change to how the site runs", unit: "" },
  addload: { label: "Add load without a bigger service", figure: "Peak demand freed", unit: "kVA" },
  esg: { label: "Hit an emissions / ESG target", figure: "Emissions avoided", unit: "t CO2e/yr" },
};
const runsChange = (k) => /_peaks$|_ops_/.test(k);   // measures that change when loads run (the rest change equipment or paperwork)
/** Per-measure goal figures from bill periods: `cur` = the plan's bills after this measure, `prev` = before it. */
function goalFigures(it, prev, cur, f, sr) {
  const mx = (a, k) => a.length ? Math.max(...a.map((x) => x[k] || 0)) : null, sum = (a, k) => a.reduce((t, x) => t + (x[k] || 0), 0);
  const g = {};
  if (cur && cur.length) {
    g.budget = { v: mx(prev, "prop") - mx(cur, "prop"), label: it.values.annual.label || LBL.C };
    const kv = cur.every((x) => ok(x.propKva)) && prev.every((x) => ok(x.propKva));
    g.addload = /_solar$/.test(it.key) ? { v: 0, label: LBL.C, note: "not counted: a cloud at the time of the peak removes it" } : kv ? { v: mx(prev, "propKva") - mx(cur, "propKva"), label: LBL.C } : null;
    g.kwh = runsChange(it.key) && /_peaks$/.test(it.key) ? 0 : (sum(prev, "propKwh") - sum(cur, "propKwh")) * (f || 1); // a prevented spike moves load, it doesn't remove it
  }
  if (/_solar$/.test(it.key) && sr.S && sr.S.solar && sr.S.solar.info) g.kwh = sr.S.solar.info.ttmProductionKwh || sr.S.solar.info.productionKwh || g.kwh; // all production displaces grid power
  const M = C.SOLAR_METHOD;
  g.esg = ok(g.kwh) ? { v: Math.max(0, g.kwh) / 1000 * M.gridFactor.t_per_mwh, label: LBL.A, note: `${M.gridFactor.t_per_mwh} t/MWh, Alberta grid ${M.gridFactor.year} (${M.source})` } : null;
  const ppa = (it.routes || []).some((r) => r.id === "ppa"), perf = (it.routes || []).some((r) => r.id === "performance");
  g.nocapital = perf ? { v: 0, label: LBL.C, how: "no upfront cost" } : ppa ? { v: 0, label: LBL.C, how: PPA_HOW } : { v: it.cost && it.cost.v, label: it.cost && it.cost.label, how: "purchase" };
  g.running = runsChange(it.key) ? { v: 1, text: "Changes when some loads run" } : { v: 0, text: "No change to how the site runs" };
  g.pay = { v: it.added ? it.added.v : it.values.annual.v, label: it.values.annual.label };
  return g;
}
/** One line for a measure's goal figure, with its label ("" for the default goal). */
C.goalFigure = function (x, goal) {
  const g = x.goal && x.goal[goal]; if (!g || goal === "pay") return "";
  if (goal === "running") return g.text;
  if (goal === "nocapital") return g.v === 0 ? `$0 [${LBL.C}] upfront (${g.how})` : ok(g.v) ? `${moneyR(g.v)} [${g.label}] upfront (purchase)` : "upfront cost not priced yet (purchase)";
  if (!ok(g.v)) return "";
  if (goal === "budget") return `highest monthly bill ${g.v >= 0 ? "down" : "up"} ${moneyR(Math.abs(g.v))} [${g.label}]`;
  if (goal === "addload") return `${Math.round(g.v)} ${x.goalUnit || "kVA"} of peak freed [${g.label}]${g.note ? ` (${g.note})` : ""}`;
  if (goal === "esg") return g.v < 0.05 ? "no change in energy use, so no emissions change" : `${g.v.toFixed(1)} t CO2e a year avoided [${g.label}]`;
  return "";
};
/** Orders the plan for a goal and writes its headline. */
function applyGoal(plan, goal) {
  const G = C.GOALS[goal] ? goal : "pay", all = [...plan.groups.free, ...plan.groups.pays, ...plan.groups.nopay];
  const val = (x) => x.goal && x.goal[G] && ok(x.goal[G].v) ? x.goal[G].v : null;
  const money0 = (x) => (x.added ? x.added.v : x.values.annual.v) || 0;
  if (G !== "pay") {
    const key = G === "nocapital" ? (x) => [x.goal.nocapital.how === "no upfront cost" ? 0 : x.goal.nocapital.how === "purchase" ? 2 : 1, -money0(x)] : G === "running" ? (x) => [x.goal.running.v, -money0(x)] : (x) => [-(val(x) || 0), -money0(x)];
    const cmp = (a, b) => { const A = key(a), B = key(b); return A[0] - B[0] || A[1] - B[1]; };
    plan.groups.free.sort(cmp); plan.groups.pays.sort(cmp); plan.groups.nopay.sort(cmp);
  }
  const inPlan = [...plan.groups.free, ...plan.groups.pays], tot = (k) => inPlan.reduce((a, x) => a + (val(x) && x.goal[k] ? x.goal[k].v : 0), 0);
  const unit = plan.combined.length && plan.combined.every((c) => c.unit === "kW") ? "kW" : "kVA";
  const bySite = (k) => plan.combined.map((c) => { const xs = inPlan.filter((x) => x.siteId === c.siteId && val(x) !== null && x.goal[k]);
    return { site: c.site, c, v: xs.reduce((a, x) => a + x.goal[k].v, 0), label: xs.some((x) => x.goal[k].label === LBL.A) ? LBL.A : LBL.C }; });
  let text = plan.verdict.text, needs = [];
  const n = inPlan.length;
  if (plan.verdict.kind === "plan") {
    if (G === "budget") { const per = bySite("budget").filter((r) => r.v > 0.5);
      text = `For bills you can budget: the plan lowers the highest monthly bill${per.length > 1 ? "s" : ""} ${per.map((r) => `${per.length > 1 ? `at ${r.site} ` : ""}by about ${moneyR(r.v)} [${r.label}]${r.c && r.c.highest ? ` (from ${moneyR(r.c.highest)} [${LBL.C}])` : ""}`).join(", ")}, and saves ${moneyR(plan.total.saving)} [${plan.total.label}] a year.`;
      needs = ["the retail contract (fixed price and end date), to lock in the energy part of the bill"]; }
    if (G === "nocapital") { const perf = inPlan.filter((x) => x.goal.nocapital.how === "no upfront cost"), ppa = inPlan.filter((x) => x.goal.nocapital.how === PPA_HOW);
      const v = perf.reduce((a, x) => a + money0(x), 0), lab = perf.some((x) => x.values.annual.label === LBL.A) ? LBL.A : LBL.C;
      text = (perf.length ? `${moneyR(v)} [${lab}] a year of savings needs no capital: ${perf.length === 1 ? "one change" : `${perf.length} changes`} to paperwork or operations, before any performance fee.` : "None of the savings comes without equipment.")
        + (ppa.length ? ` ${ppa.length === 1 ? "The equipment in group 2 can" : `The ${ppa.length} equipment measures in group 2 can`} also be installed with no capital through our financing partner, who owns the system; you then share ${ppa.length === 1 ? "its" : "their"} saving with the partner until ownership passes to you.` : ""); }
    if (G === "running") { const ch = inPlan.filter((x) => x.goal.running.v === 1).length;
      text = `${n - ch} of the ${n} measures ${n - ch === 1 ? "doesn't" : "don't"} change how the site runs${ch ? `; ${ch} change${ch > 1 ? "" : "s"} when some loads run and ${ch > 1 ? "are" : "is"} agreed with your operations team first` : ""}. Together they save ${moneyR(plan.total.saving)} [${plan.total.label}] a year.`;
      needs = ["a list of critical loads and recent outages, to size backup power"]; }
    if (G === "addload") { const per = bySite("addload").filter((r) => r.v >= 0.5);
      text = per.length ? `The plan lowers the year's highest demand ${per.map((r) => { const u = r.c && r.c.unit === "kW" ? "kW" : "kVA";
        return `${per.length > 1 ? `at ${r.site} ` : ""}by about ${Math.round(r.v)} ${u} [${LBL.C}]${r.c && ok(r.c.peakBase) ? ` (from ${Math.round(r.c.peakBase)} ${u} [${LBL.M}])` : ""}`; }).join(", ")}, room for new load on the existing service, and saves ${moneyR(plan.total.saving)} [${plan.total.label}] a year.`
        : `The plan doesn't lower peak demand, so it doesn't make room for new load; it saves ${moneyR(plan.total.saving)} [${plan.total.label}] a year.`;
      needs = ["the service size (main breaker or transformer rating, or the single-line diagram), to say how much load can be added", "the new load you plan to add (kW and when it runs)"]; }
    if (G === "esg") { const t = tot("esg"), more = plan.groups.nopay.reduce((a, x) => a + (val(x) || 0), 0);
      text = t < 0.05 ? `The measures in this plan don't change how much energy the site uses, so they don't lower emissions; they save ${moneyR(plan.total.saving)} [${plan.total.label}] a year.${more > 0.05 ? ` The equipment that doesn't pay would avoid about ${more.toFixed(1)} t CO2e [${LBL.A}] a year.` : ""}` : `The plan avoids about ${t.toFixed(1)} t CO2e [${LBL.A}] a year and saves ${moneyR(plan.total.saving)} [${plan.total.label}] a year.${more > 0.05 ? ` The equipment that doesn't pay would avoid about ${more.toFixed(1)} t [${LBL.A}] more.` : ""}`;
      needs = ["your emissions target and reporting year"]; }
  }
  for (const x of all) { const c = plan.combined.find((c) => c.siteId === x.siteId); x.goalUnit = c && c.unit === "kW" ? "kW" : "kVA"; }
  plan.goal = { key: G, ...C.GOALS[G], text, needs, unit: G === "addload" ? unit : C.GOALS[G].unit };
  return plan;
}
/** Places one equipment measure on its value: the standalone value first, then what it adds inside the plan. */
function judge(it, value, R) {
  const J = it._j, T = (v, l) => `${moneyR(v)}${l ? ` [${l}]` : ""}`, lim = J.life ? Math.min(R.paysYears, J.life) : R.paysYears;
  it.quoteNeeded = false; it.payback = null; it.cost = { v: J.costV, label: J.costLbl };
  if (!(value > 0)) { it.group = "nopay"; it.reason = it.added ? "Adds nothing once the measures above it are in place." : "Costs more to run than it saves."; return; }
  if (value < R.minAnnual) { it.group = "nopay"; it.reason = `Saves only ${T(value, J.annualLbl)} a year${it.added ? " once the measures above it are in place" : ""}.`; return; }
  if (J.costV === null) { // no price yet: state the most it can cost and still pay
    const be = value * lim;
    it.group = "pays"; it.quoteNeeded = true; it.cost = { v: null, label: null, breakEven: be, breakEvenLabel: J.annualLbl, perKvar: J.kvar ? be / J.kvar : null };
    it.confidence = confidence(J.o, J.sr, J.gaps, [...J.extra, { to: 1, why: "No installed price yet", doc: "A supplier quote" }]);
    it.reason = `Pays back within ${lim} years at any installed price under ${T(be, J.annualLbl)}${J.kvar ? ` (about $${Math.round(be / J.kvar)}/kVAR [${J.annualLbl}] for ${Math.round(J.kvar)} kVAR)` : ""}.`; return; }
  const simple = J.costV / value, pbLbl = worstLbl(J.annualLbl, J.costLbl);
  // Payback after the tax credit and CCA (Felix, 2026-12-16) where the analyzer has a tax model for the equipment: solar, under
  // 02 Method and defaults. An owner that can't use them (non-profit, municipality) is judged on simple payback.
  let pb = simple, basis = "simple", note = "";
  if (J.tax && J.tax.eligible !== "no" && R.basis === "after_tax") {
    const fin = C.solarFinance({ annual1: value, capex: J.costV, om: 0, ...C.solarFinanceOpts(J.so || {}) });
    if (ok(fin.effPayback)) { pb = fin.effPayback; basis = "after_tax"; }
    else { pb = Infinity; basis = "after_tax"; }
    if (J.tax.eligible === "unknown" && !it.confidence.drops.some((d) => /tax status/.test(d.why))) {
      it.confidence = confidence(J.o, J.sr, J.gaps, [...J.extra, { to: 1, why: "Owner's tax status not confirmed (the tax credit and CCA need a taxable Canadian corporation)", doc: "The owner's tax status, confirmed by their tax advisor" }]); }
  } else if (R.basis === "after_tax") note = J.tax ? "the owner can't use the tax credit or CCA" : "tax effects not modelled for this equipment";
  it.payback = { v: isFinite(pb) ? pb : null, label: basis === "after_tax" ? LBL.A : pbLbl, basis, simple: { v: simple, label: pbLbl }, note };
  const pbTxt = isFinite(pb) ? yrs(pb) : `more than ${C.SOLAR_METHOD.years} years`;
  const how = basis === "after_tax" ? " after the tax credit and CCA" : "";
  if (isFinite(pb) && pb <= lim) { it.group = "pays"; it.reason = ""; return; }
  it.group = "nopay";
  it.reason = `${T(value, J.annualLbl)} a year${it.added ? " added after the measures above it" : ""} against ${T(J.costV, J.costLbl)} installed: ${pbTxt} to pay back${how} [${it.payback.label}]${basis === "after_tax" ? ` (${yrs(simple)} before them)` : ""}${J.life && pb > J.life ? `, longer than its ${J.life}-year life` : ""}.`;
}
/** The plan for one analysis result. cfg: { rules } to try other thresholds. */
/* ------------------------------------------------------------------ step 6a: battery sizing with a break-even price */
/** Felix, 2026-12-17: no battery price yet, so a battery is sized and given the highest installed price at which it would
 *  still pay back within the plan's years. Nothing here is a battery cost. Efficiency and charge window are the
 *  simulator's own defaults and are labelled as such. Shave steps are a screen of sizes, not a recommendation. */
C.BATTERY_SIZING = { steps: [0.05, 0.1, 0.2, 0.3], rte: 0.88, socMin: 0.1, socMax: 0.95,
  src: "Round-trip efficiency 88% and a 10–95% charge window are the analyzer's simulation defaults, not a supplier figure: replace them with the supplier's specification" };
/** Sizes a battery on the load left after the plan's other measures (rate change, scheduling the spikes, power factor, solar),
 *  so it is never credited with peaks those already remove. For each shave step: the power and energy needed on the trailing
 *  year's worst day, then the bill with that battery under the realistic controller (no foresight) and under perfect foresight
 *  (upper bound). The saving is what the battery adds to the plan; break-even = that saving × the plan's payback years. */
C.batterySizing = function (sr, planOpps, R) {
  const sd = sr._sd, opts = sr._opts || {}, unit = sr.unit, B = C.BATTERY_SIZING;
  if (!sd || !sd.prof || !sd.engine || !sr.baseFwd || !unit || !sd.ttm || !sd.ttm.length) return null;
  if (unit !== "kW" && !sd.prof.Q.some((q) => !isNaN(q))) return null;
  const rateO = planOpps.find((o) => /_rate_/.test(o.key) && o.combine && o.combine.rate), alt = rateO ? rateO.combine.rate : null, rd = opts.rateDate;
  const mods = ORDER.slice(1).map(([id]) => id).filter((id) => id !== "battery" && planOpps.some((o) => sfx(o.key) === id || o.key.endsWith("_" + id))).map((id) => id === "peaks" ? "isolated" : id);
  const ck = JSON.stringify([mods, alt, R.paysYears]);
  if (sr._batt && sr._batt.k === ck) return sr._batt.v;
  let prof = sd.prof; for (const m of mods) prof = C.applyMod(m, prof, opts, unit)[0];
  const cal = C.calFields(prof), h = prof.interval / 60, s0 = sd.ttm[0].start, n = prof.P.length;
  const Qv = (i) => unit === "kW" || isNaN(prof.Q[i]) ? 0 : prof.Q[i], Sv = (i) => unit === "kW" ? prof.P[i] : Math.hypot(prof.P[i], Qv(i));
  const months = new Map(); for (let i = 0; i < n; i++) if (cal.day[i] >= s0) { const m = cal.mon[i]; if (!months.has(m)) months.set(m, []); months.get(m).push(i); }
  if (!months.size) return null;
  const top = Math.max(...[...months.values()].map((ix) => Math.max(...ix.map(Sv))));
  const steps = [...new Set(B.steps.map((f) => Math.max(1, Math.round(top * f))))];
  const run = (bat, perfect) => C.scenario(sd, (p) => { let x = p; for (const m of mods) x = C.applyMod(m, x, opts, unit)[0];
    if (bat) x = (perfect ? C.M.battery(x, bat.kw, bat.kwh, B.rte, B.socMin, B.socMax, unit) : C.M.batteryCtl(x, bat.kw, bat.kwh, B.rte, B.socMin, B.socMax, unit))[0]; return [x, {}]; },
    bat ? `Battery ${bat.kw} kW / ${bat.kwh} kWh after the plan` : "Plan without a battery", rd, alt, mods.includes("pf"), mods.includes("isolated") ? C.dropPriorEvents(unit) : undefined);
  const planOnly = run(null).steady.annual;
  const sizes = steps.map((X) => {
    let kw = 0, ok2 = true; const dayE = new Map();
    for (const ix of months.values()) { const cap = Math.max(...ix.map(Sv)) - X;
      for (const i of ix) { if (Sv(i) <= cap) continue; const q = Qv(i); if (q >= cap) { ok2 = false; continue; }
        const need = prof.P[i] - (unit === "kW" ? cap : Math.sqrt(cap * cap - q * q)); kw = Math.max(kw, need); dayE.set(cal.day[i], (dayE.get(cal.day[i]) || 0) + need * h); } }
    if (!ok2) return { reduction: X, unit, feasible: false, why: `Reactive power alone is above the target in some intervals: a battery can't take ${X} ${unit} off the peak without power factor correction` };
    const worst = Math.max(0, ...dayE.values()), bat = { kw: Math.ceil(kw), kwh: Math.ceil(worst / (B.socMax - B.socMin) / Math.sqrt(B.rte)) };
    const added = run(bat, false).steady.annual - planOnly, be = added > 0 ? added * R.paysYears : 0;
    return { reduction: X, unit, feasible: true, kw: bat.kw, kwh: bat.kwh, worstDayKwh: worst, days: dayE.size,
      added: { v: added, label: LBL.A }, upper: null, breakEven: { v: be, label: LBL.A }, perKwh: { v: bat.kwh ? be / bat.kwh : null, label: LBL.A } };
  });
  const ok3 = sizes.filter((x) => x.feasible && x.added.v > 0);
  const best = ok3.length ? ok3.reduce((a, x) => x.perKwh.v > a.perKwh.v ? x : a) : null;
  if (best) best.upper = { v: run({ kw: best.kw, kwh: best.kwh }, true).steady.annual - planOnly, label: LBL.A }; // perfect foresight: the most this size could add
  const out = { after: mods.map((m) => ({ isolated: "scheduling the spikes", pf: "power factor correction", solar: "solar" })[m]).concat(alt ? [`the move to ${alt}`] : []),
    top: { v: top, label: mods.length ? LBL.C : LBL.M }, unit, sizes, best, maxAdded: Math.max(0, ...sizes.filter((x) => x.feasible).map((x) => x.added.v)), years: R.paysYears, assumptions: B.src,
    note: "Battery power and energy cover the worst day of the trailing year for each shave, assuming a full battery at the start of each day. The best size is the one with the highest break-even price per kWh; small systems carry fixed costs (inverter, installation), so compare each break-even with a quote for that size. Degradation, battery life and any service contract are not modelled (they need the supplier's warranty and offer)." };
  Object.defineProperty(sr, "_batt", { value: { k: ck, v: out }, configurable: true, enumerable: false });
  return out;
};

/* ------------------------------------------------------------------ step 6c: planned EV charging, unmanaged vs load-managed */
/** Planned chargers come from the site (site.ev: count, kW each, kWh a day for all chargers, window, days); nothing is assumed
 *  about them. The charging pattern is: unmanaged = every charger at full power from the start of the window until the
 *  day's energy is in; load-managed = the same energy fitted under the month's existing highest demand (after the plan's
 *  other measures), raising it only on days it can't fit. Both are run through the bills; the difference is what load
 *  management is worth. Figures are ASSUMED because the charging pattern is a model. */
C.EV_WINDOWS = { work: { label: "business hours, 08:00–17:00", from: 8, to: 17 }, overnight: { label: "overnight, 18:00–06:00", from: 18, to: 6 } };
C.evImpact = function (sr, ev, planOpps) {
  if (!ev || !(ev.count > 0) || !(ev.kw > 0) || !(ev.kwhDay > 0)) return null;
  const W = C.EV_WINDOWS[ev.window] || C.EV_WINDOWS.work, sd = sr._sd, opts = sr._opts || {}, unit = sr.unit;
  const base = { inputs: { count: +ev.count, kw: +ev.kw, kwhDay: +ev.kwhDay, window: W.label, days: ev.days === "all" ? "every day" : "weekdays" } };
  if (!sd || !sd.prof || !sd.engine || !sr.baseFwd) return { ...base, error: "needs 15-minute data and calculated bills" };
  const rateO = planOpps.find((o) => /_rate_/.test(o.key) && o.combine && o.combine.rate), alt = rateO ? rateO.combine.rate : null;
  const mods = ORDER.slice(1).map(([id]) => id).filter((id) => id !== "battery" && planOpps.some((o) => sfx(o.key) === id || o.key.endsWith("_" + id))).map((id) => id === "peaks" ? "isolated" : id);
  let prof = sd.prof; for (const m of mods) prof = C.applyMod(m, prof, opts, unit)[0];
  const cal = C.calFields(prof), n = prof.P.length, h = prof.interval / 60, full = ev.count * ev.kw, need = +ev.kwhDay;
  const Qv = (i) => unit !== "kVA" || isNaN(prof.Q[i]) ? 0 : prof.Q[i], Sv = (i, add = 0) => unit === "kVA" ? Math.hypot(prof.P[i] + add, Qv(i)) : prof.P[i] + add;
  const monMax = new Map(); for (let i = 0; i < n; i++) monMax.set(cal.mon[i], Math.max(monMax.get(cal.mon[i]) || 0, Sv(i)));
  // charging sessions: the window's intervals, grouped by the day the session starts
  const sess = new Map(), inW = (hr) => W.from < W.to ? hr >= W.from && hr < W.to : hr >= W.from || hr < W.to;
  for (let i = 0; i < n; i++) { const hr = cal.hour[i]; if (!inW(hr)) continue; const d = W.from < W.to || hr >= W.from ? cal.day[i] : cal.day[i] - 1;
    if (ev.days !== "all") { const wd = ((d + 4) % 7 + 7) % 7; if (wd === 0 || wd === 6) continue; } // day 0 = 1970-01-01, a Thursday
    if (!sess.has(d)) sess.set(d, []); sess.get(d).push(i); }
  const un = new Float64Array(n), mg = new Float64Array(n); let short = 0, raised = 0;
  const room = (i, cap) => Math.max(0, Math.min(full, (unit === "kVA" ? Math.sqrt(Math.max(cap * cap - Qv(i) ** 2, 0)) : cap) - prof.P[i]));
  for (const ix of sess.values()) {
    let left = need; for (const i of ix) { const x = Math.min(full, left / h); un[i] = x; left -= x * h; if (left <= 1e-9) break; }
    if (left > 1e-6) short++; // the window is too short for the day's energy even at full power
    const fits = (cap) => ix.reduce((a, i) => a + room(i, cap) * h, 0) >= Math.min(need, ix.length * full * h) - 1e-6;
    let cap = Math.max(...ix.map((i) => monMax.get(cal.mon[i])));
    if (!fits(cap)) { let lo = cap, hi = cap + full; for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; } cap = hi; raised++; }
    let l2 = Math.min(need, ix.length * full * h); for (const i of ix) { const x = Math.min(room(i, cap), l2 / h); mg[i] = x; l2 -= x * h; if (l2 <= 1e-9) break; }
  }
  const run = (add) => C.scenario(sd, (p) => { let x = p; for (const m of mods) x = C.applyMod(m, x, opts, unit)[0];
    if (add) { x = { ...x, P: Float64Array.from(x.P, (v, i) => v + add[i]) }; } return [x, {}]; }, add ? "Plan with planned EV charging" : "Plan", opts.rateDate, alt, mods.includes("pf"), mods.includes("isolated") ? C.dropPriorEvents(unit) : undefined);
  const r0 = run(null).steady.annual, ru = run(un).steady.annual, rm = run(mg).steady.annual;
  const pk = (add) => { const m = new Map(); for (let i = 0; i < n; i++) if (cal.day[i] >= sd.ttm[0].start) m.set(cal.mon[i], Math.max(m.get(cal.mon[i]) || 0, Sv(i, add ? add[i] : 0))); return Math.max(...m.values()); };
  let kwhYr = 0; for (let i = 0; i < n; i++) if (cal.day[i] >= sd.ttm[0].start) kwhYr += un[i] * h;
  const months150 = (add) => { const m = new Map(); for (let i = 0; i < n; i++) if (cal.day[i] >= sd.ttm[0].start) m.set(cal.mon[i], Math.max(m.get(cal.mon[i]) || 0, Sv(i, add ? add[i] : 0))); return [...m.values()].filter((v) => v > 150).length; };
  const d300 = sd.site.wsp === "ENMAX Power" && unit === "kVA" && (alt === "D300" || sd.site.rate === "D300");
  const lost = d300 ? { unmanaged: months150(un), managed: months150(mg), now: months150(null) } : null;
  return { ...base, unit: unit || "kW", d300: lost, after: mods.map((m) => ({ isolated: "scheduling the spikes", pf: "power factor correction", solar: "solar" })[m]).concat(alt ? [`the move to ${alt}`] : []),
    kwhYear: { v: kwhYr, label: LBL.A }, peakNow: { v: pk(null), label: mods.length ? LBL.C : LBL.M },
    unmanaged: { cost: { v: r0 - ru, label: LBL.A }, peak: { v: pk(un), label: LBL.A } }, managed: { cost: { v: r0 - rm, label: LBL.A }, peak: { v: pk(mg), label: LBL.A }, daysRaised: raised },
    worth: { v: (r0 - ru) - (r0 - rm), label: LBL.A }, short, demandBilled: !!unit,
    watch: lost && lost.unmanaged >= 2 && lost.now < 2 ? `Unmanaged charging would take the peak above 150 kVA in ${lost.unmanaged} months: two such peaks in 365 days end D300 eligibility (ENMAX T&C s.4.5), so the unmanaged cost shown understates it.` + (lost.managed < 2 ? " Load-managed charging keeps the site under 150 kVA." : "") : null,
    note: `Charging pattern ASSUMED: unmanaged = all ${ev.count} chargers at ${ev.kw} kW from the start of the window until ${need} kWh is in; load-managed = the same energy kept under the month's highest demand${raised ? `, raised on ${raised} day(s) when it can't fit` : ""}.${short ? ` On ${short} day(s) the window is too short for ${need} kWh even at full power.` : ""}` };
};

/* ---------------------------------------------------------------- field playbook (Felix, 2026-12-18)
 * "Successful business is sometimes off the books": levers that no tariff or contract states, learned from deals and from
 * partners (onBuild first). Each lever is detected from data the analyzer already has, carries the yearly amount that is at
 * stake (CALCULATED from the tariff engine where possible), and a game plan: who to call and what to ask.
 * Rules: FIELD items are never added to the plan's totals (no double counting with measures); the number shown is what is at
 * stake, not a promised saving; whether the lever works is unconfirmed until a deal confirms it (status + source on each);
 * internal view only, because the customer view carries no open questions. New lessons go in C.FIELD_PLAYBOOK. */
C.FIELD_RULES = {
  idleShare: 0.05,     // a site under 5% of the project's largest site's yearly kWh is "low use" (same rule as the bills-only screening)
  volumeGap: 0.25,     // with no volume band on file: yearly use 25% or more away from the contract's planned volume is worth a call
  contractFar: 366,    // a fixed price ending more than 12 months out (days): the renewal item doesn't cover it, the playbook does
};
C.FIELD_PLAYBOOK = [
  { id: "idle_meter", title: "Remove or consolidate a low-use meter", source: "onBuild, as told by Felix (Dec 2026): a meter with no noticeable use can be bought out for a small fee or removed free; the utility doesn't raise it. Tariff rules read Dec 23, 2026 (see the rules line)", status: "removal documented for ENMAX, FortisAlberta, EPCOR and ATCO; free removal confirmed in the fee schedules of ENMAX and EPCOR, an exit charge may still apply where investment is unrecovered; not yet tested on a deal", added: "2026-12-18" },
  { id: "not_on_contract", title: "Site not on the retail contract", source: "J1 review (Dec 2026): one site was missing from the account's retail contract; such a site may be billed at a default or different rate. Retail contracts are not set by the AUC; nothing in the tariffs governs this (Dec 23, 2026)", status: "unconfirmed", added: "2026-12-18" },
  { id: "volume_mismatch", title: "Contract volume doesn't match actual use", source: "J1 review (Dec 2026): contracted volumes far from actual use; proposed by Claude as grounds to ask the retailer to re-plan. Governed by the contract only", status: "unconfirmed", added: "2026-12-18" },
  { id: "contract_far", title: "Contract isn't a wall: ask before it ends", source: "Felix (Dec 2026), from deals with onBuild: a contract end date is where the conversation starts, not a reason to stop. Governed by the contract only", status: "unconfirmed", added: "2026-12-18" },
  { id: "ratchet_relief", title: "Billed demand set by an old peak", source: "Proposed by Claude (Dec 2026). Tariff rules read Dec 23, 2026: no WSP resets a ratchet on request; each has narrow waivers and a paid route to lower contract demand (see the rules line)", status: "rules documented; narrow, test with the WSP", added: "2026-12-18" },
  { id: "billing_error", title: "Invoice doesn't match the tariff: claim a correction", source: "Tariff rules read Dec 23, 2026: every WSP corrects billing errors, with different look-back limits (see the rules line)", status: "look-back limits documented; the discrepancy itself is unconfirmed until the WSP agrees", added: "2026-12-23" },
];
/** What the WSPs' own approved documents say, per lever (read Dec 23, 2026). Quoted or close paraphrase, with the clause.
 *  ENMAX: Customer T&Cs eff. Jan 1, 2025 and Fee Schedule eff. Jan 1, 2025 (AUC copies; ENMAX's own current copies were not reachable),
 *  Retailer T&Cs eff. Jan 1, 2024. FortisAlberta: Customer T&Cs eff. Jan 1, 2026; Rates, Options and Riders (Oct 1, 2026); Fee Schedule 2026.
 *  EPCOR: DAS T&Cs eff. Jan 1, 2026; DCS T&Cs and Tariff Policies eff. Aug 1, 2026; DAS tariff 2026 (interim).
 *  ATCO Electric: Customer T&Cs, Price Schedules, Supplementary Service Charges, all eff. Jan 1, 2026 (AUC Decision 30300-D01-2025). */
C.FIELD_RULEBOOK = {
  idle_meter: {
    "ENMAX": "Permanent de-energization: no charge, arranged through the retailer (Fee Schedule item 4; T&Cs s.8.2), but ENMAX may charge the unrecovered portion of its investment (s.8.2). Charges continue until the site is permanently de-energized (s.8.3); temporarily de-energized sites keep paying all charges (s.8.12); 18 months de-energized counts as permanent (s.8.1). Re-energizing costs $163/hour (Fee Schedule item 2)",
    "FortisAlberta": "Disconnection is requested by the retailer (T&Cs s.10.1). De-energized with facilities left in place, a site pays Idle Service Charges, i.e. its minimum distribution and transmission charges (s.10.1.2; Option C). Permanent disconnection finalizes billing (s.10.1.4) but may bring a Distribution Customer Exit Charge: buy-down if inside the investment term, payment in lieu of notice, less salvage (s.7.5). No removal fee in the 2026 Fee Schedule",
    "EPCOR": "De-energize service and remove meter and service are both listed as No Charge (DAS tariff fee table, MDOS-3-1 and MDOS-5-1), requested through the retailer (DAS T&Cs s.7.1-7.2). Permanent disconnection finalizes billing; facilities may be removed at the customer's cost under the exit charge (net book value plus salvage cost less salvage value; DCS T&Cs s.11.1.2, s.12.1)",
    "ATCO Electric": "Disconnection is requested by the retailer (T&Cs Art. 14). Idle (Option F) still pays the customer charge plus distribution and transmission demand charges; reconnecting within 12 months back-bills the minimum charge (s.14.1.1). Permanent termination: 30 days' notice and exit costs = buy-down less salvage value plus salvage costs (s.15.1)",
  },
  ratchet_relief: {
    "ENMAX": "Ratchet = 90% of the highest kVA in 365 days (rate schedule). Only waiver: a peak caused by equipment restarting together after an outage within ENMAX's control, requested in writing within 90 days to trac@enmax.com, at ENMAX's discretion (Retailer T&Cs s.6.9). Minimum Contract Demand can be reduced by repaying part of the investment (Customer T&Cs s.14.9)",
    "FortisAlberta": "Rate 61 ratchet = 85% of the 12-month peak (Rates, Options and Riders). Contract Minimum Demand can be lowered by a Review of Minimum letter: 1 month of notice per 30 kW, once a year, possibly a buy-down; if payment in lieu of notice is made, 'demand ratchet history is reduced correspondingly' (T&Cs s.7.3.2)",
    "EPCOR": "Ratchet = 85% of the 12-month peak (DAS tariff; transmission 90%). Ratchets are not reset for a change of customer; reset only for commissioning, repair and maintenance, load restoration, emergency, force majeure or dispatch, with evidence (Tariff Policies Sch. C); request within 90 days to retcomm@epcor.com (DCS T&Cs s.10.6). Service requirements can be lowered once a year, not in the first year, with a buy-down (s.10.4.2)",
    "ATCO Electric": "Ratchet = 85% of the 12-month peak (D31, D41; D21 above 150 kW). Waivers for investment in demand-management equipment (strict criteria) and for peaks caused by an ATCO outage or catastrophe (T&Cs s.11.7). Contract demand can be lowered for a buy-down amount (s.13.1.2)",
  },
  billing_error: {
    "ENMAX": "Errors are corrected back 24 months from when found or raised by the customer, both ways, no interest (Customer T&Cs s.4.9). A cheaper rate the site qualified for but wasn't on is not refunded for the past (s.4.6). Faulty meter: 3 months unless the cause's date is known (Retailer T&Cs s.4.8). Meter test $225-$287, refunded if the meter is wrong",
    "FortisAlberta": "Overcharges for meter-read or clerical errors refunded up to 8 years, undercharges back-billed up to 11 months (T&Cs s.11.8). Faulty metering: 3 months, at most 1 year (s.9.11). Meter test $158, refunded if the meter is faulty. The refund goes to the retailer, which credits the customer",
    "EPCOR": "Meter-read, calculation, rate-application or clerical errors: overcharges refunded up to 8 years, undercharges up to 11 months, no interest (DAS T&Cs s.6.8). A retailer may dispute only bills from the last 12 months (s.6.6), so raise it quickly. Faulty metering: 3 months, at most 1 year (s.9.6)",
    "ATCO Electric": "Meter-read, calculation, rate-application or clerical errors: overcharges refunded 'forthwith' (no limit stated), undercharges back-billed up to 2 years (T&Cs s.11.6.1). A cheaper price schedule not requested is not refunded for the past (s.4.9(a)). Dispute fee $200-$432 if ATCO was not at fault",
  },
  rate_change: {
    "ENMAX": "Request in writing (through the retailer or to ENMAX); one rate change per 12 months unless ownership or occupancy changes; not backdated (Customer T&Cs s.4.6). ENMAX says it will do its best to apply the most favourable rate (s.4.5)",
    "FortisAlberta": "A customer-requested change is made no more than once in 12 months; the rate is set from Operating Demand (T&Cs s.11.2)",
    "EPCOR": "One rate change in 12 months unless occupancy or ownership changes; a customer contribution may be required (DAS T&Cs s.6.2; DCS T&Cs s.10.2)",
    "ATCO Electric": "Written request; effective the next full billing period; once in 12 months unless service needs change; not backdated (T&Cs s.4.9)",
  },
};
C.fieldRule = (lever, wsp) => { const b = C.FIELD_RULEBOOK[lever]; if (!b) return null; const k = wsp === "ENMAX Power" ? "ENMAX" : (C.provOf(wsp) || {}).short;
  return b[k] ? { wsp: k, text: b[k] } : { wsp: k || wsp || "this WSP", text: "No rule on file for this WSP: ask it directly" }; };
const fieldDays = (per) => { const m = String(per || "").match(/(\d{4}-\d{2}-\d{2})\s*→\s*(\d{4}-\d{2}-\d{2})/); return m ? (Date.parse(m[2]) - Date.parse(m[1])) / 86400000 + 1 : null; };
/** Yearly delivery charges from a site's bill lines: all, and those charged whatever the use (per day, per month, billing demand). */
C.fieldCharges = function (sr) {
  const ps = (sr.lines || []).filter((p) => p && Array.isArray(p.lines)); if (!ps.length) return null;
  let days = 0, all = 0, fixed = 0;
  for (const p of ps) { const d = fieldDays(p.period); if (!d) return null; days += d;
    for (const l of p.lines) { const a = +l.amount || 0; all += a; if (/^per_day$|^per_month|billing/.test(l.basis || "")) fixed += a; } }
  const k = days ? 365 / days : null; return k ? { all: all * k, fixed: fixed * k, days } : null;
};
C.fieldValue = (v) => !v ? "" : v.sens ? ` Every 1¢/kWh on its energy price is worth ${moneyR(v.v)}/yr [${v.label}].` : ` At stake: ${moneyR(v.v)}${v.per ? " " + v.per : "/yr"} [${v.label}], ${v.basis}.`;
C.fieldLevers = function (res, project, cfg = {}) {
  const R = { ...C.FIELD_RULES, ...(cfg.fieldRules || {}) }, P = Object.fromEntries(C.FIELD_PLAYBOOK.map((x) => [x.id, x]));
  const now = cfg.today ? Date.parse(cfg.today) : Date.now(), out = [], all = res.sites || [];
  const hit = (id, sr, x) => out.push({ lever: id, title: P[id].title, source: P[id].source, status: P[id].status, site: sr.site.name, siteId: sr.site.id, rules: C.fieldRule(id, sr.site.wsp), ...x });
  const kwhOf = (sr) => sr.cons && ok(sr.cons.annualKwh) ? sr.cons.annualKwh : null, kmax = Math.max(0, ...all.map(kwhOf).filter(ok));
  const contracts = all.map((sr) => sr.site.contractInfo).filter((c) => c && c.accounts_listed);
  for (const sr of all) {
    const s = sr.site, ci = s.contractInfo || {}, kwh = kwhOf(sr), wsp = s.wsp || "the WSP", ch = C.fieldCharges(sr);
    // 1. low-use meter: only on a project with more than one site (the only meter is not removed)
    if (all.length > 1 && ok(kwh) && kmax > 0 && kwh < R.idleShare * kmax) hit("idle_meter", sr, {
      facts: [`about ${Math.round(kwh).toLocaleString("en-CA")} kWh a year [MEASURED], ${Math.round(kwh / kmax * 100)}% of the largest site on this account`],
      value: ch ? { v: ch.all, label: "CALCULATED", basis: `the site's delivery charges a year, ${moneyR(ch.fixed)} of them charged whatever the use (tariff engine, ${Math.round(ch.days)} days of bills)` } : null,
      steps: ["Ask the customer what this meter still feeds and whether it's needed (gate, sign, shed, vacant unit).",
        `Ask the retailer to request permanent removal from ${wsp}, and ask ${wsp} in writing for any exit charge or unrecovered investment first. A temporary de-energization doesn't stop the fixed charges at most WSPs (see the rules).`,
        ci.account_change_terms ? `Retail contract, removing a site: "${ci.account_change_terms}". Confirm with the retailer in writing.` : "Check the retail contract's clause for removing a site, and confirm with the retailer in writing.",
        "If the load is still needed, price moving it onto another meter on the same property (electrician quote)."] });
    // 2. site missing from another site's contract list
    if (s.siteCode && !hasContract(s) && contracts.length && !contracts.some((c) => String(c.accounts_listed).replace(/\s/g, "").includes(String(s.siteCode).replace(/\s/g, "")))) hit("not_on_contract", sr, {
      facts: [`Site ID ${s.siteCode} isn't listed on the account's retail contract`],
      value: ok(kwh) ? { v: kwh * 0.01, sens: true, label: "CALCULATED" } : null,
      steps: ["Find what this site pays for energy now (a recent bill: retailer, rate, default or market).",
        "Check whether the main contract is exclusive or full-requirements (it may already cover this site).",
        "Ask the retailer to add the site at the contract price, or get a competing offer for it."] });
    // 3. planned volume vs actual
    const pv = ok(ci.planned_volume_kwh) ? +ci.planned_volume_kwh : null;
    if (pv && ok(kwh) && pv > 0) { const gap = kwh / pv - 1, lo = ok(ci.volume_band_min_pct) ? +ci.volume_band_min_pct / 100 : null, hi = ok(ci.volume_band_max_pct) ? +ci.volume_band_max_pct / 100 : null;
      const out1 = lo !== null || hi !== null ? (lo !== null && kwh < pv * lo) || (hi !== null && kwh > pv * hi) : Math.abs(gap) >= R.volumeGap; // band as % of plan, e.g. 80 and 120
      if (out1) hit("volume_mismatch", sr, {
        facts: [`contract planned on ${Math.round(pv).toLocaleString("en-CA")} kWh a year [MEASURED] in the contract; actual use ${Math.round(kwh).toLocaleString("en-CA")} kWh [MEASURED], ${gap >= 0 ? "+" : ""}${Math.round(gap * 100)}%${lo !== null || hi !== null ? ", outside the contract's volume band" : ""}`],
        value: { v: kwh * 0.01, sens: true, label: "CALCULATED" },
        steps: [gap > 0 ? "Check the bills: is the use above the planned volume priced at the contract rate or at market? That's what it costs today." : "Check the contract and bills for charges on use below the planned volume.",
          "Ask the retailer to re-plan the volume to actual use (and re-price if it helps the customer).",
          "Use the mismatch in the renewal or a blend-and-extend talk."] }); }
    // 4. long contract: not a wall
    const te = ci.term_end ? Date.parse(ci.term_end) : NaN;
    if (!isNaN(te) && te - now > R.contractFar * 86400000) hit("contract_far", sr, {
      facts: [`fixed price runs to ${ci.term_end}${ok(ci.energy_rate_per_kwh) ? ` at $${ci.energy_rate_per_kwh}/kWh` : ""}${ok(ci.exit_fee) ? `; early termination fee $${Math.round(+ci.exit_fee).toLocaleString("en-CA")}` : ci.early_termination ? `; early termination: ${ci.early_termination}` : ""}`],
      value: ok(kwh) ? { v: kwh * 0.01, sens: true, label: "CALCULATED" } : null,
      steps: ["Get one or two current offers for the same sites (fixed and variable).",
        "Ask the retailer what it would take to re-price now: blend-and-extend, early renewal, or releasing sites.",
        ok(ci.exit_fee) ? "Compare the exit fee with the saving over the remaining term at the best offer." : "Get the exit terms in writing and compare them with the saving over the remaining term."] });
    // 6. invoice vs tariff: a reconciled invoice billed more than the tariff allows
    const over = (sr.recon || []).filter((r) => r && r.ok).map((r) => ({ r, rows: (r.rows || []).filter((x) => /DISCREPANCY/.test(x.flag || "") && ok(x.variance) && x.variance > 0), rc: (r.checks || []).find((c) => c.check === "Rate code" && /MISMATCH/.test(c.flag || "")) })).filter((x) => x.rows.length || x.rc);
    if (over.length) { const amt = over.reduce((a, x) => a + x.rows.reduce((b, y) => b + y.variance, 0), 0);
      hit("billing_error", sr, {
        facts: over.map((x) => `invoice ${x.r.period}: ${x.rows.map((y) => `${y.category} billed ${moneyR(y.invoice)} vs ${moneyR(y.calc)} by the tariff`).concat(x.rc ? [`rate code on the invoice ${x.rc.invoice} vs ${x.rc.analysis} on file`] : []).join("; ")}`),
        value: amt > 0 ? { v: amt, per: "on the invoices reconciled", label: "CALCULATED", basis: "invoice minus our rebuilt bill on the flagged lines; potential, not a confirmed error" } : null,
        steps: ["Check the invoice lines and our inputs first (rate code, meter multiplier, billing days, demand): most differences are input errors.",
          `If it holds, ask the retailer to raise a billing dispute with ${wsp} for every affected bill within the look-back limit (see the rules); get more invoices to size it.`,
          "Correct the rate or multiplier going forward, and get the refund in writing."] }); }
    // 5. billed demand above actual peaks (ratchet)
    const rp = sr.ratchetPrem && ok(sr.ratchetPrem.total) ? sr.ratchetPrem.total : 0;
    if (rp >= (C.PLAN_RULES.minAnnual || 100)) { const last = sr.ratchetPrem.rows[sr.ratchetPrem.rows.length - 1];
      hit("ratchet_relief", sr, {
        facts: [`billed demand above metered demand in ${sr.ratchetPrem.rows.length} billing period${sr.ratchetPrem.rows.length > 1 ? "s" : ""}${last ? `; latest ${Math.round(last.billing)} vs ${Math.round(last.metered)} ${sr.ratchetPrem.unit || "kVA"} (${last.source})` : ""}`],
        value: { v: rp, per: "over the bills on file", label: "CALCULATED", basis: "what the ratchet cost above actual demand (tariff engine); overlaps with preventing spikes, so not added to it" },
        steps: ["Find the date and cause of the peak that sets the ratchet; it drops out 12 months (ENMAX: 365 days) after it was metered.",
          `If the cause is one ${wsp} accepts (see the rules: outage restart, commissioning, maintenance, emergency), ask the retailer to file the waiver request at once: most have a 90-day limit.`,
          "If the site's load is permanently lower, price lowering the contract or minimum demand (a buy-down may apply) against the ratchet cost left to run.",
          "Keep the spike-prevention measure regardless: it stops the next ratchet."] }); }
  }
  return out;
};
C.plan = function (res, project, cfg = {}) {
  const R = { ...C.PLAN_RULES, ...(cfg.rules || {}) }, prof = C.profileOf(project);
  // Step 5: only sites with usage data are analysed. A site with a contract only, or nothing, is listed with its input
  // mode and never credited with a check (before, an empty site was reported as "rate class checked").
  const allSites = res.sites || [], sites = allSites.filter((s) => s.dataType && (s.opps || s.baseFwd)), noUse = allSites.filter((s) => !sites.includes(s));
  const items = [], open = [], alternatives = [], coverage = [], combined = [], evs = [];
  const now = cfg.today ? Date.parse(cfg.today) : Date.now();
  // retail contract terms (tool 1): a fixed price that ends within 12 months is a no-cost action, not priced
  const renewal = (site, base) => { const ci = site.contractInfo || {}; if (!ci.term_end) return; const d = Date.parse(ci.term_end);
    if (!isNaN(d) && d - now < 366 * 86400000) items.push({ ...base, key: `${site.id}_renewal`, tool: 1, group: "free", title: `Retail contract renewal before ${ci.term_end}`, category: "Administrative",
      values: { annual: { v: null, label: null, basis: "Depends on the offers received" } }, cost: { v: 0, label: LBL.C }, payback: null, notPriced: true,
      what: "Compare renewal offers before the fixed price ends", confidence: { level: "Medium", drops: [{ why: "No renewal offers yet", doc: "Retailer renewal offers" }] },
      routes: [{ id: "performance", fit: "best", detail: "Procurement service." }], partner: "", watch: ["Notice period in the current contract"], risk: "", notes: [], next: "Request renewal offers." }); };
  for (const sr of sites) {
    const site = sr.site, opps = sr.opps || [], gaps = C.dataGaps(sr, project), so = (sr._opts || {}).solar || {};
    const ci = site.contractInfo || {}, has = (re) => opps.find((o) => re.test(o.key));
    const retailPriced = ok(site.retailRate) || !!(site._d && ok(site._d.retailRate)), retailAssumed = !ok(site.retailRate);
    const base = { site: site.name, siteId: site.id };
    const ctitle = (o) => /_rate_/.test(o.key) ? `Move to rate ${o.key.split("_rate_")[1]}` : /_peaks$/.test(o.key) ? "Prevent short demand spikes" : /_pf$/.test(o.key) ? "Power factor correction"
      : /_solar$/.test(o.key) ? `Rooftop solar, about ${Math.round(so.kwp)} kW` : /_battery$/.test(o.key) ? "Battery storage" : o.title;
    const add = (o, x) => items.push({ ...base, key: o.key, tool: toolOf(o.key), title: o.title, ctitle: ctitle(o), category: o.category, engineConf: o.conf, ...x });
    // ---- tool 1 rates: one rate class (the engine's chosen alternative); the others are alternatives considered
    const rates = opps.filter((o) => /_rate_/.test(o.key));
    const chosen = rates.find((o) => o.combine && o.combine.rate) || null;
    for (const o of rates) if (o !== chosen) alternatives.push({ ...base, key: o.key, title: o.title, annual: o.annual, conf: o.conf, why: o.conf === INV ? "needs investigation first" : "a better alternative was chosen" });
    // ---- each opportunity
    for (const o of opps) {
      const k = o.key; if (/_pf_none$|_placement$|_solarclub$|_solar_screen$|_huf_demand$/.test(k)) continue;
      if (/_rate_/.test(k) && o !== chosen) continue;
      const tool = toolOf(k), eq = !!o.equipment, net = ok(o.annual) ? o.annual - (o.om || 0) : null;
      if (o.conf === INV || !ok(net)) { // not placed until the missing input arrives (internal only)
        open.push({ ...base, key: k, tool, title: o.title, value: ok(net) && net > 0 ? net : null, why: o.why || "", need: (o.info || []).join("; "), next: o.next || "" }); continue; }
      if (/_solar$/.test(k) && !retailPriced) { open.push({ ...base, key: k, tool, title: o.title, value: null, why: "Solar is valued on delivery charges only: the retail energy it replaces is not priced, so it can't be judged yet.",
        need: "the retail energy price (retail contract or a recent invoice)", next: "Get the energy price, then re-run." }); continue; }
      const extra = [], sizeAssumed = /_solar$/.test(k) && (so.auto || so.basis === "quick"), costAssumed = /_solar$/.test(k) ? !!(so.auto || so.capexAuto) : eq;
      if (sizeAssumed) extra.push({ to: 0, why: "System size and production are a starter assumption, not a design", doc: "Roof review and a solar design (Aurora)" });
      if (/_solar$/.test(k) && retailAssumed) extra.push({ to: 1, why: "Retail energy price not on file", doc: "The retail contract or a recent invoice" });
      if (o.dependsOn) extra.push({ to: 1, why: "Depends on another measure: " + ((opps.find((x) => x.key === o.dependsOn) || {}).title || o.dependsOn), doc: "Agreement on that measure" });
      const annualLbl = sizeAssumed || (/_solar$/.test(k) && retailAssumed) || /_chp$/.test(k) ? LBL.A : LBL.C;
      const cf = confidence(o, sr, gaps, extra);
      const vals = { annual: { v: net, label: annualLbl, basis: o.rule || "" }, year1: ok(o.year1) && Math.abs(o.year1 - o.annual) > 1 ? { v: o.year1 - (o.om || 0), label: annualLbl } : null };
      if (!eq) {
        if (!(net >= R.minAnnual)) { coverage.push({ ...base, tool, status: "checked", text: `${o.title}: under ${moneyR(R.minAnnual)}/yr, not worth acting on.` }); continue; }
        const ff = tool === 2 && vals.year1 ? fullFrom(sr) : null;
        add(o, { group: "free", values: vals, cost: { v: 0, label: LBL.C, note: "No equipment" }, payback: null, fullFrom: ff, confidence: cf,
          routes: [{ id: "performance", fit: "best", detail: "Paperwork or operating change; can be offered with no upfront cost and paid from the saving." }],
          what: tool === 1 ? `Change the rate class (${(chosen && chosen.combine.rate) || ""}) with ${C.shortName ? C.shortName(site.wsp) : site.wsp}` : tool === 2 ? "Keep the short spikes from happening: stagger or schedule the loads that cause them" : o.title,
          partner: o.approvals || "", watch: [...(o.watch || []), ...(tool === 1 && C.fieldRule("rate_change", site.wsp) && !/^No rule/.test(C.fieldRule("rate_change", site.wsp).text) ? [`Rate change rules (${C.fieldRule("rate_change", site.wsp).wsp}): ${C.fieldRule("rate_change", site.wsp).text}.`] : []), ...(o.dependsOn ? [`Needs: ${(opps.find((x) => x.key === o.dependsOn) || {}).title}`] : [])], risk: o.risk || "", notes: o.notes || [], next: o.next || "" });
        continue;
      }
      // equipment
      const life = /_solar$/.test(k) ? R.life.solar : /_chp$/.test(k) ? R.life.chp : (o.life || null);
      const costV = ok(o.cost) && o.cost > 0 ? o.cost : null;
      const costLbl = costV === null ? null : costAssumed ? LBL.A : LBL.M;
      const tax = /_solar$/.test(k) && o.finance ? { eff: o.finance.effPayback, credit: o.finance.credit, label: LBL.A,
        eligible: prof.taxStatus === "taxable_corp" ? "yes" : ["nonprofit", "municipal"].includes(prof.taxStatus) ? "no" : "unknown" } : null;
      const routes = [];
      if (/_solar$/.test(k)) {
        const sc = has(/_solarclub$/), pl = has(/_placement$/), prodKwh = sr.S && sr.S.solar && sr.S.solar.info ? (sr.S.solar.info.ttmProductionKwh || sr.S.solar.info.productionKwh) : null;
        const M = C.SOLAR_METHOD, carbon = prodKwh ? prodKwh / 1000 * M.gridFactor.t_per_mwh * M.carbonPrice : null;
        const exitFee = ok(ci.exit_fee) ? +ci.exit_fee : null;
        routes.push({ id: "purchase", fit: "available", detail: "Customer owns the system.",
          incentives: [
            tax && { name: "Clean Technology Investment Tax Credit", v: tax.credit, label: LBL.A, applies: tax.eligible, note: `${Math.round(M.itcRate * 100)}% of the solar cost for a taxable Canadian corporation` },
            tax && { name: "Capital cost allowance (Class 43.1)", v: null, label: LBL.A, applies: tax.eligible, note: `effective payback with the credit and CCA: ${yrs(tax.eff)}` },
            carbon && { name: "Carbon credits", v: carbon, label: LBL.A, applies: "unknown", note: `${Math.round(prodKwh).toLocaleString()} kWh × ${M.gridFactor.t_per_mwh} t/MWh × $${M.carbonPrice}/t per year, before the aggregator's commission (${M.source})` },
            sc && { name: "Solar Club HI/LO retail rates", v: sc.conf !== INV ? sc.annual : null, label: LBL.A, applies: sc.conf !== INV ? "yes" : "unknown", note: "means changing retailer",
              exitCost: { v: exitFee, label: exitFee === null ? null : LBL.M, note: exitFee === null ? "Early termination fee of the current retail contract: amount not on file" : "Early termination fee from the retail contract" } },
          ].filter(Boolean) });
        routes.push({ id: "ppa", fit: pl ? "modelled" : "available", detail: pl ? pl.title : "A partner owns and maintains the system; the customer pays nothing upfront. Terms not modelled for this site.",
          v: pl && pl.conf !== INV ? pl.annual : null, label: pl ? LBL.A : null });
        const sv = ok(o.annual) ? +o.annual : null, z = sr.S && sr.S.solar && sr.S.solar.club;
        const clubUp = z && !z.blocked && ok(z.savingSeason) ? z.savingSeason - z.adminYr : null;
        const qc = C.partnerQuote(site, "coown", costV), qo = C.partnerQuote(site, "owned", costV);
        const yrsOf = (q) => q && ok(q.ownerFrom) && q.ownerFrom > 1 ? { partnerYears: q.ownerFrom - 1 } : {};
        const tgt = { ...yrsOf(qo || qc), ...(qo && ok(qo.partnerIrr) ? { partnerIrr: +qo.partnerIrr } : qc && ok(qc.partnerIrr) ? { partnerIrr: +qc.partnerIrr } : {}) };
        const mb = costV && sv > 0 ? C.ppaModel({ capex: costV, value1: sv, prodKwh, om: o.om || 0, terms: tgt }) : null;
        const mc = costV && sv > 0 && clubUp !== null ? C.ppaModel({ capex: costV, value1: sv + clubUp, prodKwh, om: o.om || 0, terms: tgt }) : null;
        const info = { coown: qc, owned: qo, model: mb || mc ? { base: mb, club: mc } : null,
          clubNote: z ? (z.blocked ? "Solar Club not modelled: the site fails a published Solar Club rule (see the Solar Club scenario)." : clubUp === null ? "Solar Club not modelled: no current retail rate to compare with." : null) : null };
        if (!pl) { routes[routes.length - 1].detail = C.PARTNER.terms.owned + "."; routes[routes.length - 1].fit = qo ? "quoted" : "available"; }
        routes.push({ id: "partner", fit: qc && qc.entered ? "quoted" : "available", detail: C.PARTNER.terms.coown + ".", info });
      } else routes.push({ id: "purchase", fit: "available", detail: "Customer owns the equipment." }, { id: "ppa", fit: "available", detail: "Can be included in a shared-savings or placement agreement; terms not modelled." });
      const what = /_solar$/.test(k) ? `Rooftop solar, about ${so.kwp} kW DC${sizeAssumed ? (sr.solarSizing && so.auto ? " (starter size, matched to the site's own load)" : " (starter size)") : ""}` : /_pf$/.test(k) ? (sr.S && sr.S.pf && sr.S.pf[1] && sr.S.pf[1].info.maxKvar ? `Capacitor bank, about ${Math.round(sr.S.pf[1].info.maxKvar)} kVAR, to raise power factor to 0.95` : "Capacitor bank to raise power factor to 0.95 (size from interval data or a site survey)") : o.title;
      const common = { values: vals, what, life, confidence: cf, routes, partner: o.approvals || "", watch: o.watch || [], risk: o.risk || "", notes: o.notes || [], next: o.next || "", info: o.info || [] };
      const kvar = /_pf$/.test(k) && sr.S && sr.S.pf && sr.S.pf[1] ? sr.S.pf[1].info.maxKvar : null;
      const it = { ...common, cost: { v: costV, label: costLbl }, payback: null };
      add(o, it); const last = items[items.length - 1];
      Object.defineProperty(last, "_j", { value: { costV, costLbl, annualLbl, life, tax, kvar, o, sr, gaps, extra, so }, enumerable: false });
      judge(last, net, R);
    }
    renewal(site, base);
    // ---- combined bill: the stack, restricted to this plan's free and pays measures. Equipment is then judged on what it adds
    // inside the plan; anything that stops paying leaves and the stack is run again (at most three rounds).
    const mine = () => items.filter((x) => x.siteId === site.id);
    let view, stk, first = null;
    for (let round = 0; round < 3; round++) {
      const inPlan = new Set(mine().filter((x) => ["free", "pays"].includes(x.group)).map((x) => x.key));
      view = Object.create(sr); view.opps = opps.filter((o) => inPlan.has(o.key));
      stk = sr.baseFwd ? C.stackSite(view) : { steps: [], total: 0, error: "Bills could not be calculated for this site." };
      // The rate change is kept only if it adds to the combination: another measure can make the current class the cheaper one.
      const rateItem = mine().find((x) => /_rate_/.test(x.key) && x.group === "free");
      if (round === 0 && rateItem && sr.baseFwd && view.opps.length > 1) {
        const v2 = Object.create(sr); v2.opps = view.opps.filter((o) => o.key !== rateItem.key); const s2 = C.stackSite(v2);
        if (s2.total >= stk.total) { items.splice(items.indexOf(rateItem), 1); view = v2;
          alternatives.push({ ...base, key: rateItem.key, title: rateItem.title, annual: rateItem.values.annual.v, why: `With the other measures in place the current class is as cheap or cheaper (combined ${moneyR(s2.total)} without the change, ${moneyR(stk.total)} with it)` });
          stk = s2; } }
      first = sr.baseFwd && stk.steps.some((x) => x.id === "peaks") ? C.stackSite(view, { firstYear: true }) : null;
      // what each plan measure adds on top of the ones before it (lines then add up to the combined saving)
      for (const x of mine()) delete x.added;
      for (const st of stk.steps) { const it = items.find((x) => x.key === st.key); if (!it) continue; const f = first && first.steps.find((y) => y.key === st.key);
        it.added = { v: st.incremental, label: it.values.annual.label, order: stk.steps.indexOf(st), firstYear: f && Math.abs(f.incremental - st.incremental) > 1 ? f.incremental : null }; }
      let moved = false;
      for (const it of mine().filter((x) => x.group === "pays" && x._j && x.added)) { judge(it, it.added.v, R); if (it.group !== "pays") moved = true; }
      if (!moved) break;
    }
    // ---- battery (tool 5) when none is configured: sized on what the plan leaves (step 6a). No price yet, so it is never
    // placed in a group as paying; it is "not placed yet" with a break-even price, or "doesn't pay" if it adds under the floor.
    if (!has(/_battery$/)) {
      const pk = items.find((x) => x.siteId === site.id && x.tool === 2 && x.group === "free"), bs = C.batterySizing(sr, view.opps, R);
      const nop = (reason) => items.push({ ...base, key: `${site.id}_battery_vs_schedule`, tool: 5, group: "nopay", title: "Battery for peak shaving", category: "Equipment", values: { annual: { v: null, label: null } },
        cost: { v: null, label: null }, payback: null, what: "Battery storage", reason, battery: bs, confidence: { level: "High", drops: [] }, routes: [], watch: [], risk: "", notes: [], next: "" });
      if (bs && bs.best && bs.maxAdded >= R.minAnnual) { const b = bs.best;
        open.push({ ...base, key: `${site.id}_battery_sizing`, tool: 5, title: `Battery for peak shaving: about ${b.kw} kW / ${b.kwh} kWh to take ${b.reduction} ${b.unit} off each monthly peak`, value: b.added.v,
          why: `Sized on the load left after ${bs.after.length ? (bs.after.length < 2 ? bs.after[0] : bs.after.slice(0, -1).join(", ") + " and " + bs.after[bs.after.length - 1]) : "today's bills"}. No battery price yet: it pays back within ${R.paysYears} years if installed for under ${moneyR(b.breakEven.v)} [${b.breakEven.label}] (${moneyR(b.perKwh.v)}/kWh).`,
          need: "an installed battery quote for the sizes screened", internal: true, next: "Ask a battery supplier to quote the sizes screened, with warranty, efficiency and any service contract.", battery: bs }); }
      else if (bs && pk) nop(`Not needed: scheduling the loads that cause the spikes removes them for free; a battery would add ${bs.maxAdded > 0 ? `at most ${moneyR(bs.maxAdded)} [${LBL.A}]` : "nothing"} a year on top.`);
      else if (bs) nop(`A battery would save ${bs.maxAdded > 0 ? `at most ${moneyR(bs.maxAdded)} [${LBL.A}]` : "nothing"} a year here: under the ${moneyR(R.minAnnual)} a year worth acting on.`);
      else if (pk) nop("Not needed: scheduling the loads that cause the spikes removes the same peaks for free.");
      else if (sr._sd && sr._sd.prof && !sr.unit) coverage.push({ ...base, tool: 5, status: "checked", text: `Battery: rate ${site.rate || ""} is not billed on demand, so there is no peak charge for a battery to lower.` });
      else coverage.push({ ...base, tool: 5, status: "open", text: "Battery not evaluated: needs 15-minute data (monthly figures have no load shape to size it on)." });
    }
    // goal figures: stacked measures from the stack's bill periods (so they add up), the rest from their own scenario
    { const sp = stk.steps || [], basePer = sp.length ? sp[0].periods.map((x) => ({ prop: x.base, propKva: x.baseKva, propKwh: x.baseKwh })) : null;
      for (const it of mine()) { const i = sp.findIndex((x) => x.key === it.key), o = opps.find((x) => x.key === it.key);
        if (i >= 0) it.goal = goalFigures(it, i ? sp[i - 1].periods : basePer, sp[i].periods, sp[i].factor, sr);
        else { const pp = o && o.calc && o.calc.perPeriod; it.goal = goalFigures(it, pp ? pp.map((x) => ({ prop: x.base, propKva: x.baseKva, propKwh: x.baseKwh })) : [], pp ? pp.map((x) => ({ prop: x.proposed, propKva: x.propKva, propKwh: x.propKwh })) : null, o && o.calc ? o.calc.factor : 1, sr); } } }
    const sp0 = stk.steps && stk.steps.length ? stk.steps : null, pk = (a, k) => a.every((x) => ok(x[k])) ? Math.max(...a.map((x) => x[k])) : null;
    const highest = sp0 ? Math.max(...sp0[0].periods.map((x) => x.base || 0)) : null;
    const peakBase = sp0 ? pk(sp0[0].periods, "baseKva") : null, peakAfter = sp0 ? pk(sp0[sp0.length - 1].periods, "propKva") : null;
    const baseBill = sr.baseFwd ? sr.baseFwd.total * (sr.info && sr.info.factor ? sr.info.factor : 1) : null;
    combined.push({ ...base, unit: sr.unit || null, highest, peakBase, peakAfter, base: baseBill, baseLabel: LBL.C, saving: stk.total || 0, after: ok(baseBill) ? baseBill - (stk.total || 0) : null, label: stk.steps.some((x) => (items.find((i) => i.key === x.key) || { values: { annual: {} } }).values.annual.label === LBL.A) ? LBL.A : LBL.C,
      firstYear: first && Math.abs(first.total - stk.total) > 1 ? first.total : null, steps: stk.steps, overlap: stk.overlap || 0, sumStandalone: stk.sumStandalone || 0, error: stk.error || null, complete: !(sr.baseFwd && sr.baseFwd.status === "UNPRICED") });
    // ---- six-tool coverage for this site
    const got = (t) => items.filter((x) => x.siteId === site.id && x.tool === t);
    const say = (t, txt, status = "checked") => coverage.push({ ...base, tool: t, status, text: txt });
    if (!got(1).length) say(1, rates.length ? "Rate class: the alternatives need more information first." : sr.engine ? "Rate class: no cheaper class that the site qualifies for was found." : "Rates not checked: no verified tariff for this WSP.", rates.length ? "open" : "checked");
    if (!got(2).length && !open.some((x) => x.siteId === site.id && x.tool === 2)) say(2, sr.S && sr.S.isolated ? "Demand: no avoidable short spikes found; monthly peaks are part of normal operation." : "Demand: needs interval data to look for avoidable peaks.", sr.S && sr.S.isolated ? "checked" : "open");
    if (!got(3).length) { const pn = has(/_pf_none$/); say(3, pn ? pn.title + "." : sr.pf && sr.pf.energyPf ? `Power factor ${sr.pf.energyPf.toFixed(2)}: correction would save nothing worth doing.` : "Power factor: not measurable from this data.", pn || (sr.pf && sr.pf.energyPf) ? "checked" : "open"); }
    for (const l of C.screenTool4(sr, prof, opps)) say(4, l.text, l.status); // step 6d
    // step 6c: planned EV charging (from the site's own entry) and monitoring
    const evr = site.ev ? C.evImpact(sr, site.ev, view.opps) : null;
    if (evr) { evs.push({ ...base, ...evr });
      say(6, evr.error ? `Planned EV charging entered, not evaluated: ${evr.error}.` : `Planned EV charging: load management is worth about ${moneyR(evr.worth.v)} a year (see planned load).`, evr.error ? "open" : "checked"); }
    else say(6, "EV charging: no planned chargers entered (count, kW each, kWh a day, charging window).", "open");
    if (mine().some((x) => ["free", "pays"].includes(x.group) && [4, 5].includes(x.tool)) || open.some((x) => x.siteId === site.id && [4, 5].includes(x.tool)))
      say(6, "Import/export monitoring: recommended with solar or a battery, to confirm what they deliver; no saving is claimed for it.", "checked");
    say(6, "Maintenance programs are not evaluated yet.", "open");
  }
  for (const sr of noUse) { const site = sr.site || {}, base = { site: site.name, siteId: site.id }, m = C.inputMode(sr);
    renewal(site, base);
    for (const [t] of C.PLAN_TOOLS) coverage.push({ ...base, tool: t, status: "open", text: t === 1 && m.key === "contract" ? "Contract on file; the rate class can't be checked without the usage history." : "Not checked: no usage data for this site yet." }); }
  // step 5: each site's input mode and sector; the contract facts on file; open items in the order the sector puts the tools
  const siteInfo = allSites.map((sr) => ({ site: sr.site.name, siteId: sr.site.id, mode: C.inputMode(sr), sector: C.sectorOf(sr.site, prof),
    solarSizing: sr.solarSizing && ((sr._opts || {}).solar || {}).auto ? sr.solarSizing : null }));
  const contracts = allSites.map((sr) => contractFacts(sr.site)).filter(Boolean);
  const psector = C.SECTORS[prof.sector] ? { key: prof.sector, ...C.SECTORS[prof.sector] } : null;
  const rank = (x) => { const si = siteInfo.find((y) => y.siteId === x.siteId), f = si && si.sector ? si.sector.focus : null; return f ? f.indexOf(x.tool) : 0; };
  if (siteInfo.some((x) => x.sector)) open.sort((a, b) => rank(a) - rank(b));
  const by = (g) => items.filter((x) => x.group === g);
  const ord = (x) => x.added ? x.added.order : 99;
  const free = by("free").sort((a, b) => a.site === b.site ? ord(a) - ord(b) || (b.values.annual.v || 0) - (a.values.annual.v || 0) : 0);
  const pays = by("pays").sort((a, b) => (a.payback ? a.payback.v : 1e9) - (b.payback ? b.payback.v : 1e9) || (b.values.annual.v || 0) - (a.values.annual.v || 0));
  const nopay = by("nopay");
  const totalSaving = combined.reduce((a, c) => a + (c.saving || 0), 0), totalBase = combined.reduce((a, c) => a + (c.base || 0), 0);
  const knownCost = pays.filter((x) => x.cost.v > 0).reduce((a, x) => a + x.cost.v, 0);
  const nothing = !free.some((x) => !x.notPriced) && !pays.length;
  let level = [...free, ...pays].reduce((a, x) => Math.min(a, ["Low", "Medium", "High"].indexOf(x.confidence.level)), 2);
  const docs = [...new Set([...free, ...pays].flatMap((x) => x.confidence.drops.map((d) => d.doc)))];
  // which of the core checks (rates, demand, power factor) actually ran on every site; a verdict names only those
  const CORE = [[1, "the rate class"], [2, "the demand pattern"], [3, "the power factor"]];
  const ran = (t) => sites.every((sr) => items.some((x) => x.siteId === sr.site.id && x.tool === t) || alternatives.some((x) => x.siteId === sr.site.id && toolOf(x.key) === t)
    || coverage.some((x) => x.siteId === sr.site.id && x.tool === t && x.status === "checked"));
  const done = CORE.filter(([t]) => ran(t)).map(([, n]) => n), notDone = CORE.filter(([t]) => !ran(t)).map(([, n]) => n);
  const list = (xs) => xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1];
  const missing = siteInfo.filter((x) => !x.mode.usage), names = (xs) => list(xs.map((x) => x.site));
  const nextDocs = [...new Set([...missing.map((x) => `the Historical Usage File for ${x.site}`), ...missing.filter((x) => !x.mode.contract && !x.mode.price).map((x) => `the retail contract or a recent invoice for ${x.site}`),
    ...open.filter((x) => !x.internal).map((x) => x.need).filter(Boolean), ...(sites.length && notDone.length ? ["15-minute interval data (the Historical Usage File with interval readings)"] : []),
    ...[...new Set(siteInfo.filter((x) => x.mode.usage || x.mode.contract).map((x) => x.sector && x.sector.key).filter(Boolean))].flatMap((k) => C.SECTORS[k].ask)])];
  const verdict = !sites.length ? (contracts.length ? { kind: "contract", text: `We have the retail contract${contracts.length > 1 ? "s" : ""} but no usage history yet, so savings can't be calculated. Below is what the contract${contracts.length > 1 ? "s show" : " shows"}.` }
      : { kind: "nodata", text: "Not enough data to tell yet: no usage history is on file." })
    : !combined.some((c) => ok(c.base)) ? { kind: "nodata", text: "Not enough data to tell yet: the bills could not be rebuilt." }
    : nothing ? { kind: "nothing", complete: !notDone.length,
      text: `Nothing needs fixing${notDone.length ? " in what the data lets us check" : ""}. We checked ${list(done) || "the bills"} and found nothing that would lower the bill enough to be worth doing.`
        + (nopay.length ? " The equipment we looked at does not pay for itself at this site." : "") + (notDone.length ? ` Checking ${list(notDone)} needs 15-minute interval data.` : "") }
    : { kind: "plan", text: `${free.filter((x) => !x.notPriced).length ? `${free.filter((x) => !x.notPriced).length} no-cost change${free.filter((x) => !x.notPriced).length > 1 ? "s" : ""}` : ""}${free.filter((x) => !x.notPriced).length && pays.length ? " and " : ""}${pays.length ? `${pays.length} equipment measure${pays.length > 1 ? "s" : ""} that pay${pays.length > 1 ? "" : "s"} for ${pays.length > 1 ? "themselves" : "itself"}` : ""} would lower the electricity bill by about ${moneyR(totalSaving)} [${combined.some((c) => c.label === LBL.A) ? LBL.A : LBL.C}] a year.` };
  if (verdict.kind === "plan" && !sites.every((sr) => ok(sr.site.retailRate))) verdict.text = verdict.text.replace("the electricity bill", "delivery charges");
  if (sites.length && missing.length) verdict.text += ` ${names(missing)} ${missing.length > 1 ? "are" : "is"} not included yet: no usage history is on file.`;
  const fy = combined.some((c) => ok(c.firstYear)) ? combined.reduce((a, c) => a + (ok(c.firstYear) ? c.firstYear : c.saving || 0), 0) : null;
  // a plan built with core checks missing can't be more than Low: the missing checks are where savings would be found
  if (sites.length && notDone.length) { level = 0; docs.unshift("15-minute interval data (for " + list(notDone) + ")"); }
  if (!sites.length) level = 0;
  missing.forEach((x) => docs.unshift(`The usage history (HUF) for ${x.site}`));
  const energyIn = sites.every((sr) => ok(sr.site.retailRate));
  return applyGoal({ scope: energyIn ? "full" : "delivery", rules: R, verdict, groups: { free, pays, nopay }, combined, total: { base: totalBase, saving: totalSaving, firstYear: fy, after: totalBase - totalSaving, knownCost, label: combined.some((c) => c.label === LBL.A) ? LBL.A : LBL.C },
    confidence: { level: ["Low", "Medium", "High"][level], docs, coreMissing: notDone }, next: nextDocs, open, alternatives, coverage, sites: siteInfo, contracts, field: C.fieldLevers(res, project, cfg), ev: evs, sector: psector, labels: LBL, routes: C.PLAN_ROUTES, tools: C.PLAN_TOOLS }, cfg.goal || prof.goal || "pay");
};

C.planMonth = (ym) => monthName(ym);
/** Six-tool coverage rows for one tool: each measure placed and each check, with identical lines merged across sites. */
C.planCoverage = function (plan, t) {
  const rows = [], put = (site, text) => { const r = rows.find((x) => x.text === text); if (r) r.sites.push(site); else rows.push({ sites: [site], text }); };
  for (const x of [...plan.groups.free, ...plan.groups.pays, ...plan.groups.nopay].filter((x) => x.tool === t)) put(x.site, `${x.title} → group ${{ free: 1, pays: 2, nopay: 3 }[x.group]}`);
  for (const x of plan.open.filter((x) => x.tool === t)) put(x.site, `OPEN: ${x.title} (needs ${x.need || "investigation"})`);
  for (const x of plan.alternatives.filter((x) => toolOf(x.key) === t)) put(x.site, `Considered: ${x.title} (${x.why})`);
  for (const x of plan.coverage.filter((x) => x.tool === t)) put(x.site, (x.status === "open" ? "OPEN: " : "") + x.text);
  return rows;
};
/** Load-matched solar starter size lines for the internal view (step 6b): every other 5% step, plus the size chosen. */
C.solarSizingLines = function (lm, site) {
  if (!lm) return [];
  const rows = lm.rows.filter((r, j) => j % 2 === 1 || r === lm.pick || j === lm.rows.length - 1), pct = (x) => `${Math.round(x * 100)}%`;
  return [`Solar starter size for ${site}, matched to its own 15-minute load (${lm.rule}; production shape ASSUMED):`,
    ...rows.map((r) => `  ${r.kwp} kW DC: ${Math.round(r.production).toLocaleString()} kWh a year, ${pct(r.pctOfUse)} of yearly use; ${pct(r.selfShare)} used on site; last step ${pct(r.marginal)} used on site${r === lm.pick ? " ← starter size" : ""}`),
    ...(lm.capped ? ["  The largest size shown is the 150 kW AC micro-generation line (at the 1.3 DC/AC ratio)."] : [])];
};
/** Battery sizing lines for the internal view (step 6a). */
C.batteryLines = function (bs) {
  if (!bs) return [];
  const tag = (l) => l ? ` [${l}]` : "", L = [`Battery sizing, on the load left after ${bs.after.length ? bs.after.join(", ") : "today's bills"} (highest monthly peak ${Math.round(bs.top.v)} ${bs.unit}${tag(bs.top.label)}):`];
  for (const x of bs.sizes) L.push(x.feasible ? `  Take ${x.reduction} ${x.unit} off each monthly peak: about ${x.kw} kW / ${x.kwh} kWh (worst day ${Math.round(x.worstDayKwh)} kWh, used on ${x.days} days); adds ${moneyR(x.added.v)}${tag(x.added.label)} a year; pays back in ${bs.years} years if installed for under ${moneyR(x.breakEven.v)}${tag(x.breakEven.label)} (${moneyR(x.perKwh.v)}/kWh)${x === bs.best ? " ← best" : ""}${x === bs.best && x.upper ? `; up to ${moneyR(x.upper.v)}${tag(x.upper.label)} a year with perfect forecasting` : ""}`
    : `  Take ${x.reduction} ${x.unit} off: not possible. ${x.why}.`);
  L.push(`  ${bs.assumptions}. ${bs.note}`);
  return L;
};
/** Plain-text views of a plan. "customer": numbers with their basis, no open questions, risks or confidence notes.
 *  "internal": everything, including what would raise confidence and what partners must confirm. */
C.planText = function (plan, view = "customer") {
  const I = view === "internal", L = [], tag = (l) => l ? ` [${l}]` : "", T = (x) => I ? x.title : x.ctitle || x.title;
  const lc = (t) => /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
  const list2 = (xs) => (xs = xs.map(lc), xs.length < 2) ? xs.join("") : xs.length < 2 ? xs.join("") : xs.slice(0, -1).join("; ") + "; and " + xs[xs.length - 1];
  const amt = (x) => x && ok(x.v) ? moneyR(x.v) + tag(x.label) : "";
  const G = plan.goal ? plan.goal.key : "pay", gf = (x) => { const t = C.goalFigure(x, G); return t ? `      For your goal: ${t}.` : null; };
  if (G !== "pay") L.push(`Your goal: ${plan.goal.label}.`);
  L.push(G !== "pay" ? plan.goal.text : plan.verdict.text, "");
  // step 5: what each site's figures rest on; the limits of each input mode are internal
  if (plan.sites && plan.sites.length) { const by = {}; plan.sites.forEach((x) => (by[x.mode.label] = by[x.mode.label] || []).push(x.site));
    L.push(`Based on: ${Object.entries(by).map(([m, ss]) => `${m} (${ss.join(", ")})`).join("; ")}.`);
    if (I) plan.sites.forEach((x) => x.mode.cant.forEach((c) => L.push(`  ${x.site}: can't check ${c.what} yet. Needs: ${c.doc}.`)));
    L.push(""); }
  if (plan.contracts && plan.contracts.length) { L.push("What the retail contract shows:");
    plan.contracts.forEach((c) => L.push(`  ${c.site}: ${[c.termEnd ? `fixed price ends ${c.termEnd}` : "end date not on file", c.exitFee ? `early termination fee ${moneyR(c.exitFee.v)}${tag(c.exitFee.label)}` : c.exitTerms ? `early termination: ${c.exitTerms}` : null,
      c.band ? `volume band ${ok(c.band.min) ? c.band.min : "—"}–${ok(c.band.max) ? c.band.max : "—"}% of plan${c.band.basis ? ` (${c.band.basis})` : ""}` : null, c.price ? `energy price $${c.price.v.toFixed(4)}/kWh${tag(c.price.label)}` : null].filter(Boolean).join("; ")}.`));
    L.push(""); }
  const route = (x) => (x.routes || []).map((r) => C.PLAN_ROUTES[r.id].split(":")[0]).join(" / ");
  const sec = (n, title, xs, line) => { L.push(`${n}. ${title}`); if (!xs.length) L.push("   None."); xs.forEach((x, i) => L.push(...line(x, i))); L.push(""); };
  sec(1, "Changes that cost nothing", plan.groups.free, (x, i) => [
    `   ${i + 1}. ${T(x)} (${x.site})${x.notPriced ? ": not priced until offers are in" : `: ${amt(x.added || x.values.annual)} a year`}${x.added ? (ok(x.added.firstYear) ? `, ${moneyR(x.added.firstYear)}${tag(x.added.label)} in the first year` : "") : x.values.year1 ? `, ${amt(x.values.year1)} in the first year` : ""}`,
    ...(I && x.added && Math.abs(x.added.v - x.values.annual.v) > 1 ? [`      On its own ${amt(x.values.annual)} a year; ${moneyR(x.added.v)} added in this plan after the measures above it.`] : []),
    `      What: ${x.what}. How it's paid: ${route(x)}.`, ...[gf(x)].filter(Boolean),
    ...(x.fullFrom ? [`      Full saving from the ${monthName(x.fullFrom.month)} bill [${x.fullFrom.label}].`] : []),
    ...(I ? [`      Confidence ${x.confidence.level}${x.confidence.drops.length ? ": " + x.confidence.drops.map((d) => `${d.why} (needs: ${d.doc})`).join("; ") : ""}`,
      ...(x.watch.length ? [`      Watch: ${x.watch.join(" | ")}`] : []), ...(x.risk ? [`      Risk: ${x.risk}`] : []), ...(x.partner ? [`      Partner / approvals: ${x.partner}`] : [])] : [])]);
  sec(2, "Equipment that pays for itself", plan.groups.pays, (x, i) => [
    `   ${i + 1}. ${T(x)} (${x.site}): ${amt(x.added || x.values.annual)} a year, ${x.quoteNeeded ? x.reason : `${amt(x.cost)} installed, ${yrs(x.payback.v)} payback${x.payback.basis === "after_tax" ? " after the tax credit and CCA" : ""}${tag(x.payback.label)}`}`,
    `      What: ${x.what}. How it's paid: ${route(x)}.`, ...[gf(x)].filter(Boolean),
    ...(I ? [...C.partnerLines(x).map((y) => "      " + y), `      Confidence ${x.confidence.level}${x.confidence.drops.length ? ": " + x.confidence.drops.map((d) => `${d.why} (needs: ${d.doc})`).join("; ") : ""}`, ...(x.info && x.info.length ? [`      Before quoting: ${x.info.join("; ")}`] : []), ...(x.partner ? [`      Approvals: ${x.partner}`] : []), ...(x.risk ? [`      Risk: ${x.risk}`] : [])] : [])]);
  sec(3, "Equipment that doesn't pay", plan.groups.nopay, (x, i) => [`   ${i + 1}. ${T(x)} (${x.site}): ${x.reason}`, ...(G === "esg" ? [gf(x)].filter(Boolean) : []), ...(I ? C.partnerLines(x).map((y) => "      " + y) : []),
    ...(I && x.routes && x.routes[0] && x.routes[0].incentives ? x.routes[0].incentives.map((r) => `      ${r.name}: ${r.v ? moneyR(r.v) + tag(r.label) : "—"} (applies: ${r.applies}; ${r.note})${r.exitCost ? `; exit cost ${r.exitCost.v !== null ? moneyR(r.exitCost.v) + tag(r.exitCost.label) : "not on file"}` : ""}`) : [])]);
  const evl = (plan.ev || []).filter((e) => !e.error);
  if (evl.length) { L.push("Planned EV charging:");
    for (const e of evl) { const u = e.unit, i0 = e.inputs, kv = (x) => `${Math.round(x.v)} ${u}${tag(x.label)}`;
      L.push(`  ${e.site}: ${i0.count} chargers × ${i0.kw} kW, ${i0.kwhDay} kWh a day, ${i0.window}, ${i0.days}.`);
      if (!e.demandBilled) L.push(`    The rate has no demand charge, so when the chargers run doesn't change the bill; the energy adds ${moneyR(e.unmanaged.cost.v)}${tag(e.unmanaged.cost.label)} a year.`);
      else L.push(`    Without load management: ${moneyR(e.unmanaged.cost.v)}${tag(e.unmanaged.cost.label)} a year more, and the highest demand goes from ${kv(e.peakNow)} to ${kv(e.unmanaged.peak)}.`,
        `    With load management: ${moneyR(e.managed.cost.v)}${tag(e.managed.cost.label)} a year more, highest demand ${kv(e.managed.peak)}. Load management is worth about ${moneyR(e.worth.v)}${tag(e.worth.label)} a year.`);
      if (I) L.push(...(e.watch ? [`    Watch: ${e.watch}`] : []), `    ${e.note} Load left after ${e.after.length ? e.after.join(", ") : "today's bills"}.`); }
    L.push(""); }
  const what = plan.scope === "full" ? "Your electricity bill" : "Your delivery charges (the wire owner's part of the bill; retail energy is not included here)";
  const part = (plan.sites || []).some((x) => !x.mode.usage) ? ` for the sites with usage data` : "";
  if (["contract", "nodata"].includes(plan.verdict.kind)) { /* no bill to show: nothing was calculated */ }
  else if (plan.total.saving > 0) L.push(`${what}${part}: ${moneyR(plan.total.base)}${tag(LBL.C)} a year today; ${moneyR(plan.total.after)}${tag(plan.total.label)} with groups 1 and 2, a saving of ${moneyR(plan.total.saving)}${tag(plan.total.label)} a year${ok(plan.total.firstYear) ? ` (${moneyR(plan.total.firstYear)}${tag(plan.total.label)} in the first year, while earlier peaks still count in the demand ratchet)` : ""}. Each measure is counted on what the ones before it leave, so nothing is counted twice.`);
  else L.push(`${what}${part}: ${moneyR(plan.total.base)}${tag(LBL.C)} a year.`);
  const nx = [...(plan.next || []), ...((plan.goal && plan.goal.needs) || [])];
  if (nx.length) L.push("", `Next step: please send ${list2(nx)}.`);
  if (I) {
    L.push("", `Plan confidence: ${plan.confidence.level}.${plan.confidence.docs.length ? " Raised by: " + plan.confidence.docs.join("; ") + "." : ""}`);
    plan.combined.forEach((c) => L.push(`  ${c.site}: standalone sum ${moneyR(c.sumStandalone)}, combined ${moneyR(c.saving)}, overlap removed ${moneyR(c.overlap)}${c.error ? " — " + c.error : ""}`));
    if (plan.field && plan.field.length) { L.push("", "Possible opportunities off the books (field playbook; not in the plan's totals, unconfirmed until a deal confirms them):");
      plan.field.forEach((f) => { L.push(`  - ${f.title} (${f.site}): ${f.facts.join("; ")}.${C.fieldValue(f.value)}`, "    Game plan:", ...f.steps.map((x, i) => `      ${i + 1}. ${x}`), ...(f.rules ? [`    Rules (${f.rules.wsp}): ${f.rules.text}.`] : []), `    Source: ${f.source}. Status: ${f.status}.`); }); }
    if (plan.open.length) { L.push("", "Not placed yet (needs information):"); plan.open.forEach((x) => { L.push(`  - ${x.title} (${x.site})${x.value ? `, up to ${moneyR(x.value)}/yr` : ""}: needs ${x.need || "investigation"}`);
      if (x.battery) L.push(...C.batteryLines(x.battery).map((y) => "    " + y)); }); }
    plan.groups.nopay.filter((x) => x.battery).forEach((x) => L.push("", `${x.site}:`, ...C.batteryLines(x.battery).map((y) => "  " + y)));
    (plan.sites || []).filter((x) => x.solarSizing).forEach((x) => L.push("", ...C.solarSizingLines(x.solarSizing, x.site)));
    if (plan.alternatives.length) { L.push("", "Alternatives considered:"); plan.alternatives.forEach((x) => L.push(`  - ${x.title} (${x.site}): ${x.why}`)); }
    const secs = [...new Map([plan.sector, ...(plan.sites || []).map((x) => x.sector)].filter(Boolean).map((x) => [x.key, x])).values()];
    secs.forEach((x) => { const ss = (plan.sites || []).filter((y) => y.sector && y.sector.key === x.key).map((y) => y.site);
      L.push("", `Sector defaults: ${x.label}${ss.length ? ` (${ss.join(", ")})` : " (customer type)"}. Tools first: ${x.focus.map((t) => C.PLAN_TOOLS.find((y) => y[0] === t)[1].toLowerCase()).slice(0, 3).join(", ")}.`,
        ...x.check.map((c) => `  Check: ${c}.`), `  Ask for: ${x.ask.join("; ")}.`); });
    L.push("", "Six tools (every site):"); for (const [t, n] of C.PLAN_TOOLS) { L.push(`  ${t} ${n}`);
      for (const r of C.planCoverage(plan, t)) L.push(`     - ${r.sites.join(", ")}: ${r.text}`); }
    const stale = C.staleRates(plan.today); if (stale.length) L.push("", "Figures due for a re-check:", ...stale.map((r) => `  - ${r.what}: last checked ${r.last} (${r.age} days); check ${r.where}.`));
    L.push("", `Rules: pays = payback within ${plan.rules.paysYears} years, after the tax credit and CCA where the analyzer models them (solar), and within the equipment life; under ${moneyR(plan.rules.minAnnual)}/yr is not worth acting on. ${plan.rules.src}.`);
  }
  return L.join("\n");
};
// ---- step 7: branded plan reports (customer and internal), built from the same plan object as planText.
// Customer: confident numbers with their basis, no open questions or risks. Internal: adds confidence, risks,
// the overlap check, open items, sizing tables, sector defaults, six-tool coverage and rules.
// Brand colours only (Solar YYC): #fcbc1d #000000 #ffffff #96a3cd #3f3862 #e0e2f0. System fonts: the file works offline.
C.REPORT_BRAND = { yellow: "#fcbc1d", black: "#000000", white: "#ffffff", lav: "#96a3cd", purple: "#3f3862", pale: "#e0e2f0" };
const escH = (x) => String(x === null || x === undefined ? "" : x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
C.planReport = function (plan, view = "customer", o = {}) {
  const I = view === "internal", B = C.REPORT_BRAND, brand = o.brand || {}, G = plan.goal ? plan.goal.key : "pay";
  const tag = (l) => l ? ` <span class="lb">${escH(l)}</span>` : "", amt = (x) => x && ok(x.v) ? moneyR(x.v) + tag(x.label) : "—";
  const LB = (t) => String(t).replace(/\[(MEASURED|CALCULATED|ASSUMED)\]/g, '<span class="lb">$1</span>'), eT = (t) => LB(escH(t));
  const T = (x) => I ? x.title : x.ctitle || x.title, route = (x) => (x.routes || []).map((r) => C.PLAN_ROUTES[r.id].split(":")[0]).join(" / ");
  const noBill = ["contract", "nodata"].includes(plan.verdict.kind), sites = plan.sites || [], part = sites.some((x) => !x.mode.usage);
  const billWhat = plan.scope === "full" ? "Electricity bill" : "Delivery charges";
  const date = o.date || new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" });
  const H = [];
  H.push(`<header class="cover"><div class="brand">${escH(brand.name || "Solar YYC")}</div><h1>Electricity cost plan</h1><p class="who">${escH(o.project || "")}${o.location ? " · " + escH(o.location) : ""}</p>
    <p class="meta">${escH(date)}${brand.preparedBy ? " · Prepared by " + escH(brand.preparedBy) : ""}${brand.contact ? " · " + escH(brand.contact) : ""}</p>${I ? `<p class="int">INTERNAL — Solar YYC and partners only. Not for the customer.</p>` : ""}</header>`);
  // 1. summary
  H.push(`<section><h2>1. Summary</h2>${G !== "pay" ? `<p class="goal">Your goal: <b>${escH(plan.goal.label)}</b></p>` : ""}<p class="lede">${eT(G !== "pay" ? plan.goal.text : plan.verdict.text)}</p>`);
  if (!noBill && ok(plan.total.base)) H.push(`<div class="kp"><div><span class="k">${billWhat} today${part ? "*" : ""}</span><b>${moneyR(plan.total.base)}</b>${tag(LBL.C)} a year</div>
    <div><span class="k">With the plan</span><b>${moneyR(plan.total.after)}</b>${tag(plan.total.label)} a year</div><div class="hi"><span class="k">Saving</span><b>${moneyR(plan.total.saving)}</b>${tag(plan.total.label)} a year${ok(plan.total.firstYear) ? `<br>${moneyR(plan.total.firstYear)}${tag(plan.total.label)} in the first year` : ""}</div></div>
    ${part ? `<p class="fine">* For the sites with usage data.</p>` : ""}${plan.scope === "full" ? "" : `<p class="fine">Delivery charges are the wire owner's part of the bill; retail energy is not included in these figures.</p>`}`);
  H.push(`</section>`);
  // 2. sites
  if (sites.length) { const cb = (id) => (plan.combined || []).find((c) => c.siteId === id);
    H.push(`<section><h2>2. Your sites</h2><table><thead><tr><th>Site</th><th>Based on</th>${noBill ? "" : `<th class="n">${billWhat} today</th><th class="n">With the plan</th><th class="n">Highest demand today → with the plan</th>`}</tr></thead><tbody>`
      + sites.map((x) => { const c = cb(x.siteId), u = c && c.unit;
        return `<tr><td>${escH(x.site)}</td><td>${escH(x.mode.label)}</td>${noBill ? "" : c ? `<td class="n">${moneyR(c.base)}${tag(c.baseLabel)}</td><td class="n">${moneyR(c.after)}${tag(c.label)}</td><td class="n">${ok(c.peakBase) && u ? `${Math.round(c.peakBase)} → ${Math.round(c.peakAfter)} ${escH(u)}${tag(c.steps && c.steps.length ? LBL.C : LBL.M)}` : "—"}</td>` : `<td class="n" colspan="3">not included yet: no usage data</td>`}</tr>`; }).join("")
      + `</tbody></table>${noBill ? "" : `<p class="fine">Measures are added one after another on each site's own bills, so no saving is counted twice.</p>`}</section>`); }
  if (plan.contracts && plan.contracts.length) H.push(`<section><h3>What the retail contract shows</h3><ul>${plan.contracts.map((c) => `<li><b>${escH(c.site)}:</b> ${[c.termEnd ? `fixed price ends ${escH(c.termEnd)}` : "end date not on file", c.exitFee ? `early termination fee ${moneyR(c.exitFee.v)}${tag(c.exitFee.label)}` : c.exitTerms ? `early termination: ${escH(c.exitTerms)}` : null, c.price ? `energy price $${c.price.v.toFixed(4)}/kWh${tag(c.price.label)}` : null].filter(Boolean).join("; ")}.</li>`).join("")}</ul></section>`);
  // 3–5. the three groups
  const conf = (x) => I ? `<p class="intl">Confidence ${escH(x.confidence.level)}${x.confidence.drops.length ? ": " + escH(x.confidence.drops.map((d) => `${d.why} (needs: ${d.doc})`).join("; ")) : ""}</p>`
    + [x.watch && x.watch.length ? `Watch: ${x.watch.join(" | ")}` : null, x.risk ? `Risk: ${x.risk}` : null, x.info && x.info.length ? `Before quoting: ${x.info.join("; ")}` : null, x.partner ? `Partner / approvals: ${x.partner}` : null, ...C.partnerLines(x)].filter(Boolean).map((t) => `<p class="intl">${eT(t)}</p>`).join("") : "";
  const gf = (x) => { const t = C.goalFigure(x, G); return t ? `<p>For your goal: ${eT(t)}.</p>` : ""; };
  const card = (x, kind) => `<div class="card ${kind}"><div class="hd"><h3>${escH(T(x))}<small>${escH(x.site)}</small></h3><div class="big">${x.notPriced ? "<small>priced once offers are in</small>" : amt(x.added || x.values.annual) + "<small>a year</small>"}</div></div>
    <p><b>What:</b> ${eT(x.what)}.</p>${kind === "pays" ? `<p><b>Cost and payback:</b> ${x.quoteNeeded ? eT(x.reason) : `${amt(x.cost)} installed, ${yrs(x.payback.v)} payback${x.payback.basis === "after_tax" ? " after the tax credit and CCA" : ""}${tag(x.payback.label)}`}</p>` : ""}
    <p><b>How it's paid:</b> ${escH(route(x))}.</p>${gf(x)}${x.fullFrom ? `<p>Full saving from the ${escH(monthName(x.fullFrom.month))} bill${tag(x.fullFrom.label)}.</p>` : ""}
    ${I && x.added && Math.abs(x.added.v - x.values.annual.v) > 1 ? `<p class="intl">On its own ${moneyR(x.values.annual.v)} a year; ${moneyR(x.added.v)} added in this plan after the measures above it.</p>` : ""}${conf(x)}</div>`;
  const grp = (n, title, lead, xs, kind) => H.push(`<section><h2>${n}. ${title}</h2><p class="fine">${lead}</p>${xs.length ? xs.map((x) => card(x, kind)).join("") : `<p>None found.</p>`}</section>`);
  grp(3, "Changes that cost nothing", "Paperwork and operating changes: no equipment and no capital.", plan.groups.free, "free");
  grp(4, "Equipment that pays for itself", `Payback within ${plan.rules.paysYears} years and within the equipment's life.`, plan.groups.pays, "pays");
  H.push(`<section><h2>5. Equipment that doesn't pay</h2><p class="fine">Looked at and set aside, so you know why.</p>${plan.groups.nopay.length ? `<ul>${plan.groups.nopay.map((x) => `<li><b>${escH(T(x))}</b> (${escH(x.site)}): ${eT(x.reason)}</li>`).join("")}</ul>` : "<p>None.</p>"}</section>`);
  const evl = (plan.ev || []).filter((e) => !e.error);
  if (evl.length) H.push(`<section><h3>Planned EV charging</h3>${evl.map((e) => { const u = e.unit, i0 = e.inputs, kv = (x) => `${Math.round(x.v)} ${escH(u)}${tag(x.label)}`;
    return `<p><b>${escH(e.site)}:</b> ${i0.count} chargers × ${i0.kw} kW, ${i0.kwhDay} kWh a day, ${escH(i0.window)}, ${escH(i0.days)}. ` + (!e.demandBilled ? `The rate has no demand charge, so when the chargers run doesn't change the bill; the energy adds ${amt(e.unmanaged.cost)} a year.`
      : `Without load management: ${amt(e.unmanaged.cost)} a year more, highest demand from ${kv(e.peakNow)} to ${kv(e.unmanaged.peak)}. With load management: ${amt(e.managed.cost)} a year more, highest demand ${kv(e.managed.peak)}. Load management is worth about ${amt(e.worth)} a year.`)
      + (I && e.watch ? `</p><p class="intl">Watch: ${eT(e.watch)}` : "") + `</p>`; }).join("")}</section>`);
  // 6. roadmap: the order the plan already puts the measures in; no durations invented
  const multi = new Set([...plan.groups.free, ...plan.groups.pays].map((x) => x.site)).size > 1, rt = (x) => T(x) + (multi ? ` (${x.site})` : "");
  const steps = [plan.groups.free.length && ["Start now", "No-cost changes", plan.groups.free.map(rt)],
    plan.groups.pays.length && ["After a site visit and firm quotes", "Equipment that pays for itself", plan.groups.pays.map(rt)],
    !noBill && ["Every month after", "Check the results on your bills", ["We compare each bill with the figures in this plan."]]].filter(Boolean);
  if (steps.length) H.push(`<section><h2>6. How we'd do it</h2><ol class="road">${steps.map(([w, t, xs]) => `<li><span class="when">${escH(w)}</span><b>${escH(t)}</b><ul>${xs.map((y) => `<li>${escH(y)}</li>`).join("")}</ul></li>`).join("")}</ol></section>`);
  const nx = [...(plan.next || []), ...((plan.goal && plan.goal.needs) || [])];
  H.push(`<section><h2>7. Next steps</h2>${nx.length ? `<p>To firm up and extend this plan, please send:</p><ul>${nx.map((y) => `<li>${escH(y)}</li>`).join("")}</ul>` : "<p>Nothing more is needed to start.</p>"}</section>`);
  // internal appendix: the internal-only part of planText, verbatim, so both views stay in step
  if (I) { const t = C.planText(plan, "internal"), i = t.indexOf("\nPlan confidence:");
    H.push(`<section class="appx"><h2>Internal appendix</h2><p class="fine">Plan confidence, the overlap check, items not placed yet, sizing tables, alternatives, sector defaults, six-tool coverage and the plan rules.</p><pre>${escH(i >= 0 ? t.slice(i + 1) : "")}</pre></section>`); }
  H.push(`<footer><p><b>How to read the figures.</b> <span class="lb">MEASURED</span> read from your meter data or documents. <span class="lb">CALCULATED</span> worked out from measured data and the published tariff. <span class="lb">ASSUMED</span> rests on a stated assumption, such as a typical equipment price.</p>
    <p>Yearly figures are for a full year at today's published rates. ${escH(brand.contact || brand.name || "Solar YYC")}</p></footer>`);
  const css = `@page{size:letter;margin:16mm 14mm}*{box-sizing:border-box}body{font:10.5pt/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:${B.black};background:${B.white};max-width:820px;margin:0 auto;padding:0 20px 30px}
h1{font-size:26pt;line-height:1.1;margin:6px 0 4px}h2{font-size:15pt;color:${B.purple};border-bottom:2px solid ${B.yellow};padding-bottom:3px;margin:26px 0 10px;break-after:avoid}h3{font-size:11.5pt;margin:14px 0 6px;break-after:avoid}
.cover{background:${B.purple};color:${B.white};border-top:8px solid ${B.yellow};padding:26px 26px 20px;margin:0 -20px 10px}.cover .brand{font-weight:800;letter-spacing:.04em;color:${B.yellow};text-transform:uppercase;font-size:10pt}.cover .who{font-size:13pt;margin:2px 0}.cover .meta{color:${B.pale};margin:6px 0 0;font-size:9.5pt}.cover .int{background:${B.yellow};color:${B.black};display:inline-block;padding:3px 10px;font-weight:700;margin:10px 0 0}
.lede{font-size:12pt;max-width:66ch}.lb{display:inline-block;font-size:7pt;font-weight:700;letter-spacing:.03em;background:${B.pale};color:${B.purple};padding:0 5px;border-radius:3px;vertical-align:1px}
.kp{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}.kp div{border:1px solid ${B.lav};border-radius:6px;padding:10px 12px}.kp span.k{display:block;font-size:9pt;color:${B.purple}}.kp b{display:block;font-size:19pt}.kp .hi{background:${B.yellow};border-color:${B.yellow}}.kp .hi .lb{background:${B.white}}
table{border-collapse:collapse;width:100%;font-size:9.5pt;margin:6px 0}th,td{text-align:left;padding:5px 6px;border-bottom:1px solid ${B.pale};vertical-align:top}th{background:${B.pale};color:${B.purple}}.n{text-align:right;font-variant-numeric:tabular-nums}
.card{border:1px solid ${B.lav};border-left:6px solid ${B.purple};border-radius:6px;padding:10px 14px;margin:10px 0;break-inside:avoid}.card.free{border-left-color:${B.yellow}}.card .hd{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}.card h3{margin:0}.card h3 small{display:block;font-weight:400;color:${B.purple};font-size:9pt}
.card .big{font-size:16pt;font-weight:800;text-align:right;white-space:nowrap}.card .big small{display:block;font-size:8.5pt;font-weight:400}.card p{margin:4px 0}.intl{background:${B.pale};padding:3px 8px;border-radius:3px;font-size:9pt}
.road{list-style:none;padding:0;counter-reset:r}.road>li{border-left:3px solid ${B.yellow};padding:2px 0 8px 14px;margin:0 0 6px}.road .when{display:block;font-size:9pt;color:${B.purple};font-weight:700;text-transform:uppercase;letter-spacing:.03em}
.fine{font-size:9pt;color:${B.purple}}.goal{margin:0}pre{white-space:pre-wrap;font:8.5pt/1.45 ui-monospace,Menlo,Consolas,monospace;background:${B.pale};padding:10px;border-radius:4px}.appx{break-before:page}
footer{margin-top:28px;border-top:2px solid ${B.purple};padding-top:8px;font-size:8.5pt}.printbar{position:sticky;top:0;background:${B.black};color:${B.white};padding:8px 12px;margin:0 -20px;display:flex;justify-content:space-between;align-items:center}.printbar button{background:${B.yellow};border:0;padding:6px 14px;font-weight:700;cursor:pointer}
@media print{.printbar{display:none}body{padding:0}.cover{margin:0 0 10px}}`;
  const title = `${I ? "INTERNAL — " : ""}Electricity cost plan${o.project ? " — " + o.project : ""}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${escH(title)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>`
    + (o.printbar === false ? "" : `<div class="printbar"><span>${I ? "Internal report" : "Customer report"}</span><button onclick="window.print()">Save as PDF</button></div>`) + H.join("\n") + `</body></html>`;
};
if (typeof module !== "undefined") module.exports = C;
})(this);

