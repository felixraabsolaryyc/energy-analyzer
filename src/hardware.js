
/* ============================================================ hardware database
 * Solar YYC equipment prices and quoting factors, copied from the Drive quoting template
 * "(USE THIS TEMPLATE) MAY 2026" (DI and CI tabs). The DI tab is an IMPORTRANGE of the master sheet "DB2025",
 * which this account cannot open, so these are the values as the template showed them on 2026-10-24.
 * Prices are Solar YYC cost (pre-markup, CAD, pre-tax). No battery or power-factor items are in the database.
 */
(function (root) {
  const C = typeof module !== "undefined" ? require("./core.js") : root.Core;
  const M = (brand, product, price, w) => ({ cat: "Module", brand, product, price, w });
  const I = (brand, product, price, w) => ({ cat: "Inverter", brand, product, price, w });
  const R = (brand, product, price) => ({ cat: "Racking", brand, product, price });
  const A = (product, price) => ({ cat: "Attachment", brand: product, product, price });
  const X = (brand, product, price) => ({ cat: "MLPE", brand, product, price });
  C.HARDWARE_DB = {
    source: { title: "(USE THIS TEMPLATE) MAY 2026 — DI and CI tabs", id: "1ipdfQhm_iqxu8imppoBR4TvbD_ba2wk_iT_KeiHqxM8",
      url: "https://docs.google.com/spreadsheets/d/1ipdfQhm_iqxu8imppoBR4TvbD_ba2wk_iT_KeiHqxM8", modified: "2026-09-16", retrieved: "2026-10-24",
      master: "DB2025 (1seXd-Xn4QXhyqfQL8od-auA6FsuofSLAnvEMcj1C6rM, Master!A1:F100) — not accessible from Felix's account; values are the template's imported copy" },
    items: [
      M("JA Solar", "JAM54D41-445/LB", 120.35, 445), M("JA Solar", "JAM60D41-500/LB", 131, 500), M("JA Solar", "JAM60D41-505/LB", 141.15, 505),
      M("JA Solar", "JAM66D45-620LB", 171.6, 620), M("JA Solar", "JAM66D45-625LB", 163.75, 625),
      M("LONGi", "LR8-54HGBB-500", 131, 500), M("LONGi", "LR8-54HGBB-505", 136.15, 505), M("LONGi", "LR7-72HGD-620M", 175.6, 620),
      I("APS", "QT2 208V, 1728W, W/TRUNK", 440, 1728), I("APS", "QT2 480V, 1800W, W/TRUNK", 455, 1800), I("APS", "DS3", 261, 880), I("APS", "DS3-L", 238, 778),
      I("SMA", "Sunny Tripower CORE1-US STP50-US-41", 7657, 53000), I("SMA", "Sunny Tripower CORE1-US STP62-US-41", 8458, 66000),
      I("Solis", "Solis-1P7.6K-4G-US-APST", 1425, 7600), I("Solis", "Solis-1P10K-4G-US-APST", 1564, 10000),
      I("Solis", "S6-GC30K-LV-US-APST", 4615, 30000), I("Solis", "S6-GC36K-LV-US-APST", 3851, 36000), I("Solis", "S5-GC60K-LV-US-APST", 7901, 60000),
      I("Solis", "S6-GC40K-US-APST", 5111, 44000), I("Solis", "S6-GC60K-US-APST", 5747, 66000), I("Solis", "S5-GC75K-US-APST", 6149, 75000),
      I("Solis", "S5-GC100K-US-APST", 6967, 100000), I("Solis", "S5-GC125K-US-APST", 7901, 125000),
      I("Solis", "Solis-125K EHV-5G-US-PLUS", 9116, 137500), I("Solis", "Solis-185K-EHV-5G-US-PLUS", 11804, 185000),
      I("SolarEdge", "SE17.3KUS", 3243, 17300), I("SolarEdge", "SE120K-US08IBNZ4", 8164, 120000), I("SolarEdge", "Synergy Manager SE40K-USR8IBNZ4", 2825, 40000),
      I("SolarEdge", "SE100K-US08IBNZ4", 7463, 100000), I("SolarEdge", "SE50K-US02IBNZ4", 8164, 50000), I("SolarEdge", "SE30K-USR8IBNZ4", 2978, 30000),
      I("SolarEdge", "SE80K-US08IBNZ4", 7197, 80000), I("Fronius", "Gen24 7.7kW", 2616, 7700),
      R("Flush Mount", "Portrait (FM)", 65), R("Flush Mount", "Landscape (FM)", 75), R("Ballasted", "Portrait", 135), R("Ballasted", "Landscape", 135),
      R("Ballasted", "East/West", 115), R("Ground Mount", "Any", 340),
      A("Ballast Blocks", 20), A("Standing Seam", 15), A("Fixed Tilt", 35),
      X("SolarEdge", "S650B", 106), X("SolarEdge", "S1201", 105), X("SolarEdge", "500B", 105), X("SolarEdge", "P950", 67), X("APS", "APSM-RSD-S-PLC-415", 33)],
    // Main tab: per-watt (DC) lines, markup and commission factors (CI tab), electrical upgrade budgets ($/W AC)
    perW: { bos: 0.075, engineering: 0.02, rentals: 0.04, labourItc: 0.25, labourNoItc: 0.175, commuting: 0.025, misc: 0.025 },
    markup: { B2B: 0.8, "BID/RFQ": 0.85 }, commission: { Standard: 0.95, Special: 0.975, "Public Bid": 1 },
    upgrades: { none: 0, minimal: 0.05, medium: 0.075, large: 0.15 }, permitShare: 0.01,
    notIncluded: ["batteries (no battery items in the database)", "power-factor correction (no capacitor items)", "structural work, interconnection costs and building-height/parapet/slope adjustments (the CI tab lists these factors, but the Main tab's per-watt lines do not apply them)"] };
  const DB = C.HARDWARE_DB, find = (cat, product) => DB.items.find((x) => x.cat === cat && x.product === product);
  C.hwItems = (cat) => DB.items.filter((x) => x.cat === cat);
  C.hwDefaults = { module: "JAM66D45-620LB", inverterBrand: "Solis", racking: "Portrait", attachment: "Ballast Blocks", mlpe: null,
    ratio: 1.25, type: "B2B", itc: true, commission: "Standard", upgrades: "none" };
  const up100 = (x) => Math.ceil(x / 100 - 1e-9) * 100, up1000 = (x) => Math.ceil(x / 1000 - 1e-9) * 1000;
  /** Cheapest inverter set of one brand covering the AC target: n × one model, or n × A + 1 × B. */
  C.hwInverters = (acW, brand) => {
    const L = C.hwItems("Inverter").filter((x) => x.brand === brand); let best = null;
    const take = (set) => { const cost = set.reduce((a, s) => a + s.qty * s.item.price, 0), w = set.reduce((a, s) => a + s.qty * s.item.w, 0);
      if (w >= acW - 1e-6 && (!best || cost < best.cost - 1e-9 || (Math.abs(cost - best.cost) < 1e-9 && w < best.w))) best = { set, cost, w }; };
    for (const a of L) { const n = Math.max(1, Math.ceil(acW / a.w - 1e-9)); take([{ item: a, qty: n }]);
      for (const b of L) if (b !== a && n > 1) take([{ item: a, qty: n - 1 }, { item: b, qty: 1 }]); }
    return best;
  };
  /** Price build-up the way the quoting template does it (Main tab). kwdc = target kW DC; kwac optional (else kW DC ÷ ratio). */
  C.dbSolarPrice = (kwdc, kwac, sel) => {
    const s = { ...C.hwDefaults, ...(sel || {}) }, mod = find("Module", s.module), rack = DB.items.find((x) => x.cat === "Racking" && x.product === s.racking);
    const att = s.attachment ? find("Attachment", s.attachment) : null, mlpe = s.mlpe ? find("MLPE", s.mlpe) : null;
    if (!mod || !rack || !(kwdc > 0)) return null;
    const qty = Math.ceil(kwdc * 1000 / mod.w - 1e-9), dcW = qty * mod.w, acTarget = kwac > 0 ? kwac * 1000 : dcW / s.ratio;
    const inv = C.hwInverters(acTarget, s.inverterBrand); if (!inv) return null;
    const mk = DB.markup[s.type] || 0.8, cf = DB.commission[s.commission] || 0.95, P = DB.perW;
    const lines = [
      ["Modules", `${qty} × ${mod.brand} ${mod.product} @ $${mod.price}`, qty * mod.price],
      ["Inverters", inv.set.map((x) => `${x.qty} × ${x.item.brand} ${x.item.product} @ $${x.item.price}`).join(" + "), inv.cost],
      ["Racking", `${qty} × ${rack.brand} ${rack.product} @ $${rack.price}`, qty * rack.price],
      ["Attachments", att ? `${qty} × ${att.product} @ $${att.price}` : "none", att ? qty * att.price : 0],
      ["MLPE", mlpe ? `${qty} × ${mlpe.brand} ${mlpe.product} @ $${mlpe.price}` : "none", mlpe ? qty * mlpe.price : 0],
      ["Balance of system", `$${P.bos}/W DC`, P.bos * dcW], ["Engineering", `$${P.engineering}/W DC`, P.engineering * dcW], ["Rentals", `$${P.rentals}/W DC`, P.rentals * dcW],
      ["Labour", `$${s.itc ? P.labourItc : P.labourNoItc}/W DC (ITC ${s.itc ? "yes" : "no"})`, (s.itc ? P.labourItc : P.labourNoItc) * dcW],
      ["Commuting", `$${P.commuting}/W DC`, P.commuting * dcW], ["Misc", `$${P.misc}/W DC`, P.misc * dcW]]
      .map(([cat, what, pre]) => ({ cat, what, pre, sell: up100(pre / mk) }));
    const pre = lines.reduce((a, l) => a + l.pre, 0), semi = lines.reduce((a, l) => a + l.sell, 0);
    const upg = (DB.upgrades[s.upgrades] || 0) * inv.w;
    const price = up1000((semi + upg) / (cf - 0.01)), permits = DB.permitShare * price, commission = price * (1 - cf);
    const build = pre + permits + upg;
    return { kwdc: dcW / 1000, kwac: inv.w / 1000, modules: qty, lines, pre, semi, upgrades: upg, permits, commission, build, price, profit: price - build - commission, perW: price / dcW, sel: s };
  };
  /** Check against the 2026 quotes (same defaults; quotes may include upgrades and site work the database leaves out). */
  if (C.SOLAR_COST) C.HARDWARE_DB.quoteCheck = C.SOLAR_COST.quotes.map((q) => { const p = C.dbSolarPrice(q.kw); return { ...q, db: p.price, dev: p.price / q.cost - 1 }; });
  // Solar cost estimates now come from the database build-up; the 2026 quote curve stays available for comparison.
  C.COST_BASIS = C.COST_BASIS || "db";
  C.solarCurveEstimate = C.solarCostEstimate;
  C.solarCostEstimate = (kw) => { if (C.COST_BASIS === "db") { const p = C.dbSolarPrice(kw); if (p) return p.price; } return C.solarCurveEstimate(kw); };
  C.solarCostLabel = () => C.COST_BASIS === "db" ? `hardware database build-up (${C.hwDefaults.module}, ${C.hwDefaults.inverterBrand}, ballasted, ${C.hwDefaults.type}; template retrieved ${DB.source.retrieved}; ASSUMED, excludes electrical upgrades and site work)` : "2026 quote curve (ASSUMED)";
})(this);

