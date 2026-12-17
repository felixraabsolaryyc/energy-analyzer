
/* Rate class reference: rate classes published by a wire service provider that has no billing engine here yet, transcribed
 * from the provider's own tariff for review (eligibility, charges, billing demand). Not used to calculate bills. */
const RATE_REF = {
  "City of Red Deer Electric Light & Power": {
    short: "Red Deer", effective: "2026-03-01", retrieved: "2026-10-28",
    sources: [
      { label: "Electric Utility Bylaw 3273/2000 — Schedule 'A' — Distribution Tariff, effective March 1, 2026 (PDF)", url: "https://www.reddeer.ca/media/reddeerca/city-services/electric-light-and-power/Appendix_A.pdf" },
      { label: "Delivery Rates and Charges (City of Red Deer web page, 'Current Delivery Rates')", url: "https://www.reddeer.ca/city-services/electric-light-and-power/understanding-your-electricity-bill-and-meter/delivery-rates-and-charges/" },
      { label: "Tariff Schedules (Terms and Conditions, Schedule of Fees, Regulated Rate Tariff)", url: "https://www.reddeer.ca/city-services/electric-light-and-power/understanding-your-electricity-bill-and-meter/tariff-schedules/" }],
    rules: [
      ["Billing demand (kVA)", "Higher of this month's highest kVA metered demand and the highest kVA metered demand in the 12 months including this month (Schedule A, p. 1). No percentage ratchet — a 100% ratchet on the 12-month peak."],
      ["Demand metering", "Thermal demand meter (90% response in 15 minutes) or 15-minute interval metering (p. 1)."],
      ["Rate 63 → 64", "A Rate 63 site whose kVA metered demand goes over 50 kVA moves to Rate 64 immediately and stays there (p. 3)."],
      ["Local Access Fee", "15.00% of each System Access and Distribution Access charge (pp. 2–8)."],
      ["Balancing Pool Allocation", "$0.00131 per kWh, from March 1, 2026 (pp. 2–7)."],
      ["Transmission Rider", "$/kWh, set quarterly: 2026 Q1–Q4 $0.0024; 2025 Q1 $0.0016, Q2 −$0.0030, Q3 $0.0030, Q4 $0.0030 (Delivery Rates page)."],
      ["Power factor", "Schedule A has no power factor provision. Billing is on kVA for Rates 64 and 78, so a low power factor still raises the demand charge."]],
    classes: [
      { code: "61", name: "Residential", elig: "Residential premises on a single meter with no more than two dwelling units.",
        charges: [["System Access basic", 0.6949, "$/day"], ["System Access variable", 0.0184, "$/kWh"], ["Distribution Access basic", 0.5228, "$/day"], ["Distribution Access variable", 0.0182, "$/kWh"]] },
      { code: "63", name: "General Service (small)", elig: "Non-residential, residential not on Rate 61, apartment house lights; kVA metered demand under 50 kVA; 120/240 V 1-phase, 120/208Y V or 347/600Y V 3-phase.",
        charges: [["System Access basic", 1.0151, "$/day"], ["System Access variable", 0.0361, "$/kWh"], ["Distribution Access basic", 1.6269, "$/day"], ["Distribution Access variable", 0.0155, "$/kWh"]] },
      { code: "64", name: "General Service (large)", elig: "Commercial and industrial at the Rate 63 voltages with kVA metered demand of 50 kVA or more.",
        charges: [["System Access demand", 0.2533, "$/kVA of billing demand/day"], ["System Access variable", 0.0143, "$/kWh"], ["Distribution Access demand", 0.1847, "$/kVA of billing demand/day"], ["Distribution Access variable", 0.0143, "$/kWh"]] },
      { code: "78", name: "Large General Service / Industrial", elig: "Service at 4,160 V or higher, balanced 3-phase, kVA metered demand of 1,000 kVA or more (or billed on Rate 78 before December 31, 2000).",
        charges: [["System Access demand", 0.2501, "$/kVA of billing demand/day"], ["System Access variable", 0.0139, "$/kWh"], ["Distribution Access demand", 0.1883, "$/kVA of billing demand/day"], ["Distribution Access variable", 0.0126, "$/kWh"]] },
      { code: "81", name: "Street Lights", elig: "Standard street light fixtures; demand and kWh set per fixture by the Utilities Manager.",
        charges: [["System Access demand", 0.4402, "$/kVA/day"], ["System Access variable", 0.0183, "$/kWh"], ["Distribution Access demand", 0.3150, "$/kVA/day"], ["Distribution Access variable", 0.0198, "$/kWh"]] },
      { code: "82", name: "Traffic Lights", elig: "Standard traffic light systems; demand and kWh set per fixture.",
        charges: [["System Access demand", 0.5011, "$/kVA/day"], ["System Access variable", 0.0209, "$/kWh"], ["Distribution Access demand", 0.2788, "$/kVA/day"], ["Distribution Access variable", 0.0230, "$/kWh"]] },
      { code: "83", name: "Distribution Generation", elig: "AESO-defined distributed generator connected at distribution voltage with a bi-directional 15-minute interval meter. The site's own consumption stays on its usual rate.",
        charges: [["Distribution Access service fee", 15.00, "$/day"], ["Distribution Access variable", 0.0080, "$/kWh supplied"]] }],
  },
};
document.addEventListener("click", (e) => { const a = e.target.closest("[data-goto-rateref]"); if (!a) return; e.preventDefault(); st.tab = "tariffs"; render(); setTimeout(() => { const el = document.querySelector("[id^=rateref-]"); if (el) el.scrollIntoView({ behavior: "smooth" }); }, 50); });
const rateRefClass = (wsp, code) => { const R = RATE_REF[wsp]; if (!R || !R.classes) return null; const c0 = String(code || "").toUpperCase().replace(/^(RATE|RS)\s*/, "").trim(); if (!c0) return null;
  const tok = (x) => String(x).toUpperCase().split(/[\s\/(),]+/).map((t) => t.replace(/^(RATE|RS)$/, "")).filter(Boolean);
  return R.classes.find((c) => tok(c.code).includes(c0)) || R.classes.find((c) => tok(c.code).some((t) => t && c0.endsWith(t) && t.length >= 2)) || null; };
/* Name of a rate class for display, for any provider: engine label, reference class, or the code as printed. */
function rateName(wsp, code) {
  if (!code) return ""; const rc = rateRefClass(wsp, code); if (rc) return `${rc.code} — ${rc.name}`;
  const PV = Core.provOf(wsp); if (PV && PV.rateAlias) { const a = PV.rateAlias(code); if (a && PV.rates[a]) return `${code} — ${PV.rates[a].label}`; }
  return String(code);
}
function rateRefPanel(only) {
  const one = (title, R, eng) => `${R.summary ? `<p>${esc(R.summary)}</p>` : ""}
    ${R.classes && R.classes.length ? `<div class="tablewrap"><table><thead><tr><th>Rate</th><th>Class</th><th>Who it applies to</th><th>Charges</th></tr></thead><tbody>${R.classes.map((c) => `<tr><td class="mono"><b>${esc(c.code)}</b></td><td>${esc(c.name)}</td><td class="fine">${esc(c.elig)}</td><td class="fine">${c.charges.map((x) => `${esc(x[0])}: <b>${esc(String(x[1]))}</b> ${esc(x[2] || "")}`).join("<br>")}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${R.list ? `<h4>Alberta REAs and whose tariff applies</h4><table class="kv">${R.list.map(([a, b]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td></tr>`).join("")}</table>` : ""}
    ${R.rules && R.rules.length ? `<h4>Billing rules</h4><ul class="fine">${R.rules.map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join("")}</ul>` : ""}
    ${R.notes ? `<p class="notice warn fine"><b>Check before quoting:</b> ${esc(R.notes)}</p>` : ""}
    <h4>Sources</h4><ul class="fine">${(R.sources || []).map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a></li>`).join("")}</ul>
    ${(R.subs || []).map((sub) => `<div class="sub"><h3>${esc(sub.name)} <span class="fine">effective ${esc(sub.effective)}</span></h3>${one(sub.name, sub)}</div>`).join("")}`;
  const list = Object.entries(RATE_REF).filter(([w]) => !only || w === only);
  if (!list.length) return "";
  return `<section class="panel" id="rateref"><h2>Rate class reference — providers without a full billing engine</h2>
    <p class="fine">Researched from each utility's own bylaws and tariffs (retrieved ${esc(list[0][1].retrieved || "")}). Used to name and check rate classes on bills and UtilityNet records. Values marked in a note are not verified — check them against the source before quoting.</p>
    ${list.map(([w, R]) => `<details class="sub" id="rateref-${esc(String(R.short || w).replace(/\W/g, ""))}"${only ? " open" : ""}><summary><b>${esc(w)}</b> <span class="fine">${R.region ? esc(R.region) + " · " : ""}effective ${esc(R.effective || "?")}${Core.engineAvailable(w) ? " · bills calculated by the verified engine; full class list below" : " · reference only"}</span></summary>${one(w, R)}</details>`).join("")}</section>`;
}
