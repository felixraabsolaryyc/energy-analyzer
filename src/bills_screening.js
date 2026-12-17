
/* Bills-only site screening (Pre-assessment). Many bills for one customer, several sites: each bill's printed values
 * are kept per site (s.billSnaps), the past year's usage is estimated from the bill's usage graph or table, and every
 * site is scored on Solar YYC's targeting criteria so the team can pick the one site to show the customer first —
 * the one most likely to get the Historic Usage File through a third-party authorization. Roof and building facts
 * (s.screen) are filled in by a person or by Claude in chat (Google Maps satellite view, the company's website). */
const SCREEN_ROOF = { "": "Not researched", south_pitched_metal: "South-facing pitched, metal", south_pitched: "South-facing pitched, other material", flat: "Flat / low-slope",
  east_west: "East–west pitched", north_or_shaded: "North-facing, shaded or cluttered", none: "No usable roof" };
const SCREEN_CLEAR = { "": "Not researched", clear: "Free and clear — no or very few RTUs", some: "Some RTUs / equipment", cluttered: "Many RTUs, cluttered" };
const SCREEN_BLDG = { "": "Not researched", freestanding: "Freestanding — the business's own building", shared: "Shared / multi-tenant building (needs other owners' permission)", unknown: "Could not tell" };
const SCREEN_OWN = { "": "Not researched", owner: "Owner-operated — the business owns the building", likely_owner: "Likely owner-operated", leased: "Leased / landlord owns it", unknown: "Could not tell" };
const SCREEN_AGE = { "": "Not researched", new_build: "New building (about 5 years or less)", moved_in: "Recently moved in / renovated", older: "Older building", unknown: "Could not tell" };
const SOUTH_AB = /\b(calgary|lethbridge|medicine hat|airdrie|okotoks|high river|brooks|strathmore|cochrane|chestermere|taber|cardston|claresholm|pincher creek|canmore|banff|vulcan|drumheller|coaldale|raymond|magrath|nanton|black diamond|turner valley|crossfield|didsbury|olds|sundre|carstairs)\b/i;
function screenRegion(addr) {
  const a = String(addr || ""); const pc = /\b([A-Z])(\d)[A-Z]\s?\d[A-Z]\d\b/i.exec(a);
  if (pc) { const L = pc[1].toUpperCase(), d = +pc[2];
    if (L === "V") return ["BC", "British Columbia"];
    if (L === "T") { if (d <= 3 || (d === 4 && /\bT4[ABC]\b/i.test(a.replace(/\s/g, " ")))) return ["south", "Southern Alberta"]; if (d === 4) return SOUTH_AB.test(a) ? ["south", "Southern Alberta"] : ["central", "Central Alberta"]; return ["north", "Northern Alberta"]; } }
  if (SOUTH_AB.test(a)) return ["south", "Southern Alberta"];
  if (/\b(edmonton|st\.? albert|sherwood park|fort mcmurray|grande prairie|spruce grove|leduc|fort saskatchewan)\b/i.test(a)) return ["north", "Northern Alberta"];
  if (/\b(red deer|lacombe|camrose|wetaskiwin|ponoka|sylvan lake|innisfail)\b/i.test(a)) return ["central", "Central Alberta"];
  if (/\b(BC|British Columbia|Penticton|Kelowna|Vancouver|Kamloops|Vernon)\b/i.test(a)) return ["BC", "British Columbia"];
  return ["", "Unknown"];
}
const lastSnap = (s) => (s.billSnaps || []).slice().sort((a, b) => String(a.period_end || "").localeCompare(String(b.period_end || ""))).pop() || null;
function screenUsage(s) {
  const L = lastSnap(s); if (!L) return null;
  const hist = new Map(); (s.billSnaps || []).forEach((b) => (b.history || []).forEach((h) => { if (h && h.month && isNum(h.kwh)) hist.set(h.month, { kwh: +h.kwh, src: b.historySource || "graph" }); }));
  (s.billSnaps || []).forEach((b) => { if (b.period_end && isNum(b.kwh)) { const m = b.period_end.slice(0, 7); if (!hist.has(m)) hist.set(m, { kwh: +b.kwh, src: "bill" }); } });
  const months = [...hist.keys()].sort().slice(-12);
  if (isNum(L.usage12)) return { kwh: +L.usage12, basis: "12-month total printed on the bill" };
  if (months.length >= 10) { const t = months.reduce((a, m) => a + hist.get(m).kwh, 0) * 12 / months.length; const g = months.some((m) => hist.get(m).src === "graph");
    return { kwh: t, basis: `${months.length} months from the bill's ${g ? "usage graph (read off the bars — approximate)" : "usage table"}${months.length < 12 ? ", scaled to 12" : ""}` }; }
  if (isNum(L.kwh) && L.days) return { kwh: L.kwh * 365 / L.days, basis: `one bill (${num(L.kwh)} kWh over ${L.days} days) × 365 — rough, no seasons` };
  return null;
}
function screenOpps(s, L) {
  const o = [], kva = isNum(L.kva) ? +L.kva : null, kw = isNum(L.kw) ? +L.kw : null, rc = String(L.rate || s.rate || (s.screen || {}).utilitynetRate || "").toUpperCase();
  if (s.wsp === "ENMAX Power" && /D310/.test(rc) && kva !== null && kva <= 150) o.push("Rate class: D310 with a peak at or under 150 kVA — check D300");
  if (s.wsp === "ENMAX Power" && /D300/.test(rc) && isNum(L.kwh) && L.kwh < 5000) o.push("Rate class: under 5,000 kWh this period — check D200");
  if (s.wsp === "FortisAlberta" && /61/.test(rc) && kw !== null && kw < 75) o.push("Rate class: Rate 61 with a peak under 75 kW — check Rate 41");
  if (isNum(L.pf) && +L.pf < 90) o.push(`Power factor ${L.pf}% printed — correction may lower demand charges`);
  else if (kw !== null && kva !== null && kva > 0 && kw / kva < 0.9) o.push(`Power factor about ${Math.round(kw / kva * 100)}% (kW ÷ kVA) — check correction`);
  const tot = (isNum(L.energy) ? +L.energy : 0) + (isNum(L.demand) ? +L.demand : 0);
  if (isNum(L.demand) && tot > 0 && L.demand / tot >= 0.3) o.push(`Demand charges are ${Math.round(L.demand / tot * 100)}% of energy + demand — peak management worth a look`);
  const r = (s.screen || {}).roof || ""; if (/south|flat|east/.test(r)) o.push("Solar: roof looks usable");
  return o;
}
function screenScore(s, maxEnergy) {
  const L = lastSnap(s) || {}, sc = s.screen || {}, un = s.unet || {}, parts = [];
  const [reg, regL] = screenRegion(L.address || s.address || ""); const rp = { south: 10, central: 6, north: 3, BC: 3 }[reg] || 0; parts.push(["Location", rp, 10, regL]);
  const wp = s.wsp === "ENMAX Power" ? 10 : s.wsp === "FortisAlberta" ? 6 : Core.regionOf(s.wsp) === "AB" ? 4 : 2; parts.push(["Wire service provider", wp, 10, s.wsp]);
  const ea = L.energy && L.days ? L.energy * 365 / L.days : null, ep = ea && maxEnergy ? Math.round(20 * ea / maxEnergy) : 0;
  parts.push(["Energy charges", ep, 20, ea ? `about ${money(Math.round(ea))}/yr (this bill × 365 ÷ ${L.days} days)` : "not on the bill"]);
  const mt = String(L.meterType || "").toLowerCase(), mp = /cumul|non.?interval|dial|scalar/.test(mt) ? 5 : /interval/.test(mt) ? 2 : 1; parts.push(["Meter type", mp, 5, L.meterType || "not printed"]);
  const roofP = { south_pitched_metal: 15, south_pitched: 12, flat: 10, east_west: 6, north_or_shaded: 0, none: 0 }[sc.roof] ?? 0; parts.push(["Roof", roofP, 15, SCREEN_ROOF[sc.roof || ""]]);
  const clrP = { clear: 5, some: 2, cluttered: 0 }[sc.roofClear] ?? 0; parts.push(["Roof clear of RTUs", clrP, 5, SCREEN_CLEAR[sc.roofClear || ""]]);
  const unitHint = !sc.building && un.unit ? ` (UtilityNet lists unit ${un.unit} — probably shared)` : "";
  const bP = { freestanding: 10, shared: 0 }[sc.building] ?? 0; parts.push(["Freestanding building", bP, 10, SCREEN_BLDG[sc.building || ""] + unitHint]);
  const oP = { owner: 10, likely_owner: 6, leased: 0 }[sc.ownership] ?? 0; parts.push(["Owner-operated", oP, 10, SCREEN_OWN[sc.ownership || ""]]);
  const hP = sc.hq === "yes" ? 5 : 0; parts.push(["Head office / main operations", hP, 5, sc.hq === "yes" ? "Head office or main operations site" : sc.hq === "no" ? "Branch / secondary site" : "Not researched"]);
  const ageP = { new_build: 5, moved_in: 4, older: 0, unknown: 0 }[sc.age] ?? 0; parts.push(["Building age / move-in", ageP, 5, SCREEN_AGE[sc.age || ""]]);
  const opp = screenOpps(s, L).filter((x) => !/^Solar/.test(x)).length, op = Math.min(5, opp * 2); parts.push(["Other savings (rate class, PF, peaks)", op, 5, opp ? `${opp} flag(s)` : "none flagged"]);
  return { total: parts.reduce((a, p) => a + p[1], 0), parts, L, ea, region: regL, lead: sc.lead === "yes", researched: !!(sc.roof || sc.age || sc.building || sc.ownership || sc.roofClear) };
}
/* The team's pick leads, then the score. */
const screenSort = (a, b) => (b.r.lead - a.r.lead) || (b.r.total - a.r.total);
function screenPanel(p) {
  const withBills = p.sites.filter((s) => (s.billSnaps || []).length);
  const maxE = Math.max(0, ...withBills.map((s) => { const L = lastSnap(s); return L && L.energy && L.days ? L.energy * 365 / L.days : 0; }));
  const rows = withBills.map((s) => ({ s, r: screenScore(s, maxE), u: screenUsage(s) })).sort(screenSort);
  const best = rows[0];
  const open = st.pending.screenEdit;
  const tr = ({ s, r, u }, k) => { const L = r.L;
    return `<tr class="${k === 0 && rows.length > 1 ? "best" : ""}"><td class="num"><b>${r.total}</b>${r.lead ? `<br><span class="pill good">lead</span>` : ""}</td><td><b>${esc(s.name)}</b><br><span class="fine">${esc(L.customer || "")}</span></td>
      <td>${esc(L.address || s.address || "—")}<br><span class="fine">${esc(r.region)}</span>${(() => { const m = mapLinks(s); return [m.map ? `<a href="${m.map}" target="_blank" rel="noopener">Google Maps</a>` : "", m.sat ? `<a href="${m.sat}" target="_blank" rel="noopener">satellite</a>` : ""].filter(Boolean).map((x) => " · " + x).join(""); })()}</td>
      <td>${esc(s.wsp)}<br><span class="fine">${L.rate || s.rate ? `bill: ${esc(rateName(s.wsp, L.rate || s.rate))}` : ""}${(s.screen || {}).utilitynetRate ? `${L.rate || s.rate ? "<br>" : ""}UtilityNet: <b>${esc(rateName(s.wsp, s.screen.utilitynetRate))}</b>` : ""}${RATE_REF[s.wsp] ? `<br><a href="#" data-goto-rateref="1">rate classes</a>` : ""}</span></td><td class="mono">${esc(s.siteCode || "—")}${s.siteCode ? `<br><a class="fine" href="${UNET_DETAIL(s.siteCode)}" target="_blank" rel="noopener">UtilityNet record</a>` : ""}${s.unet && s.unet.microGen === "Y" ? `<br><span class="pill warn">micro-gen on site</span>` : ""}</td><td class="mono">${esc(s.meterId || L.meter || "—")}</td><td>${esc(L.meterType || "—")}</td>
      <td>${esc(L.period_start || "?")} → ${esc(L.period_end || "?")}${L.days ? `<br><span class="fine">${L.days} days</span>` : ""}</td>
      <td class="num">${isNum(L.energy) ? money(L.energy, 2) : "—"}</td><td class="num">${isNum(L.demand) ? money(L.demand, 2) : "—"}</td>
      <td class="num">${u ? `<b>${num(Math.round(u.kwh / 100) * 100)}</b> kWh<br><span class="fine">${esc(u.basis)}</span>` : "—"}</td>
      <td>${esc(SCREEN_ROOF[(s.screen || {}).roof || ""])}<br><span class="fine">${[[SCREEN_CLEAR, "roofClear"], [SCREEN_BLDG, "building"], [SCREEN_OWN, "ownership"]].map(([E, k]) => (s.screen || {})[k] ? esc(E[s.screen[k]]) : "").filter(Boolean).join("<br>") || esc(SCREEN_AGE[(s.screen || {}).age || ""])}${(s.screen || {}).hq === "yes" ? "<br>Head office" : ""}</span><br><button class="link" data-scr="edit" data-id="${s.id}">${open === s.id ? "close" : "edit research"}</button></td></tr>
      ${open === s.id ? `<tr><td colspan="12">${screenEditor(s, r)}</td></tr>` : ""}`; };
  return `<div class="panel hufstep" id="screen"><h3>Bills only? Screen every site and pick the one to pursue</h3>
    <p class="fine">No Historic Usage File yet? Upload all of the customer's bills below — several sites at once is fine. Each bill's values are kept per site, the past year's use is estimated from the bill's usage graph or table, and the sites are ranked on our targeting criteria: southern Alberta first, ENMAX Power, high energy charges, a cumulative meter, a south-facing pitched (ideally metal) or flat roof, and a newer building or recent move-in, plus any rate-class, power-factor or peak-demand flags. The top site is the one to show the customer, to win the third-party authorization for its HUF.</p>
    <div class="sub"><h4>Bills in a Google Drive folder</h4><div class="formgrid"><label>Google Drive link to the folder with all the bills (or one bill)<input id="bills_drive" placeholder="https://drive.google.com/drive/folders/…" value="${esc(p.billsDrive || "")}"></label></div>
      <div class="row gap"><button class="ghost" data-scrd="drive">Read the bills from Drive</button>${p.billsDrive && driveId(p.billsDrive) ? `<a class="fine" href="${esc(p.billsDrive)}" target="_blank" rel="noopener">Open the folder</a>` : ""}<span class="fine">Uses your Google Drive connector in Claude; PDFs and photos, up to 20 per read. Or upload PDFs below.</span></div></div>
    ${scanPanel(null)}
    ${rows.length ? `<div class="tablewrap"><table class="screen"><thead><tr><th class="num">Score /100</th><th>Site</th><th>Address</th><th>Wire service provider · rate</th><th>Site ID</th><th>Meter</th><th>Meter type</th><th>Billing cycle</th><th class="num">Energy charge</th><th class="num">Demand charge</th><th class="num">Past year (best guess)</th><th>Roof · building</th></tr></thead><tbody>${rows.map(tr).join("")}</tbody></table></div>
      ${best ? `<div class="box"><b>Pursue first: ${esc(best.s.name)}</b> (${best.r.total}/100${best.r.lead ? ", chosen by the team" : ""})${best.r.lead && (best.s.screen || {}).leadWhy ? ` — <i>${esc(best.s.screen.leadWhy)}</i><br>Score detail` : ""} — ${best.r.parts.filter((x) => x[1] > 0).map((x) => `${x[0].toLowerCase()}: ${esc(x[3])}`).join("; ")}.${screenOpps(best.s, best.r.L).length ? ` Opportunities: ${esc(screenOpps(best.s, best.r.L).join("; "))}.` : ""}${rows.some((x) => !x.r.researched) ? ` <span class="pill warn">Roof and building not researched for ${rows.filter((x) => !x.r.researched).length} site(s)</span> — open "edit research", or ask Claude in chat to research them (Google Maps satellite view and the company's website).` : ""}</div>` : ""}
      <div class="box row gap"><span>The customer email, the authorization form and both comparison spreadsheets are in <b>Reports</b>.</span><button class="primary small" data-act="tab" data-tab="reports">Open pre-assessment outputs</button></div>
      <details><summary>How the score works</summary><p class="fine">Energy charges 20 (scaled to the highest site in this project) · Roof 15 (south pitched metal 15, south pitched 12, flat 10, east–west 6) · Roof clear of RTUs 5 (clear 5, some 2) · Freestanding building 10 (shared / multi-tenant 0 — needs the other owners' permission) · Owner-operated 10 (likely 6, leased 0) · Location 10 (southern Alberta 10, central 6, northern or BC 3) · Wire service provider 10 (ENMAX 10, FortisAlberta 6, other Alberta 4, BC 2) · Meter type 5 (cumulative 5, interval 2, not printed 1) · Head office / main operations 5 · Newer building or recent move-in 5 · Other savings flags 5. A site the team marks "lead with this site" is listed first whatever its score. Energy charge = charges billed per kWh on the bill; demand charge = charges billed per kW or kVA; both as printed for that bill's period.</p></details>` : `<p class="empty">No bills read yet.</p>`}</div>`;
}
function screenEditor(s, r) {
  const sc = s.screen || {};
  return `<div class="formgrid four" data-screen="${s.id}"><label>Roof<select data-sk="roof">${Object.entries(SCREEN_ROOF).map(([k, v]) => `<option value="${k}" ${k === (sc.roof || "") ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
    <label>Usable roof area (m², rough)<input data-sk="roofArea" value="${esc(sc.roofArea ?? "")}" inputmode="decimal"></label>
    <label>Roof clear of RTUs?<select data-sk="roofClear">${Object.entries(SCREEN_CLEAR).map(([k, v]) => `<option value="${k}" ${k === (sc.roofClear || "") ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
    <label>Freestanding or shared building<select data-sk="building">${Object.entries(SCREEN_BLDG).map(([k, v]) => `<option value="${k}" ${k === (sc.building || "") ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
    <label>Who owns the building<select data-sk="ownership">${Object.entries(SCREEN_OWN).map(([k, v]) => `<option value="${k}" ${k === (sc.ownership || "") ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
    <label>Head office / main operations?<select data-sk="hq">${[["", "Not researched"], ["yes", "Yes"], ["no", "No — branch / secondary"]].map(([k, v]) => `<option value="${k}" ${k === (sc.hq || "") ? "selected" : ""}>${v}</option>`).join("")}</select></label>
    <label>Lead with this site?<select data-sk="lead">${[["", "Use the score"], ["yes", "Yes — lead with this site"]].map(([k, v]) => `<option value="${k}" ${k === (sc.lead || "") ? "selected" : ""}>${v}</option>`).join("")}</select></label>
    <label class="span3">Why lead with it (shown in "Pursue first")<input data-sk="leadWhy" value="${esc(sc.leadWhy || "")}"></label>
    <label>Building age / move-in<select data-sk="age">${Object.entries(SCREEN_AGE).map(([k, v]) => `<option value="${k}" ${k === (sc.age || "") ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
    <label>Rate class from UtilityNet (by Site ID)<input data-sk="utilitynetRate" value="${esc(sc.utilitynetRate || "")}"></label>
    <label class="span2">Notes (what you saw, with dates)<input data-sk="notes" value="${esc(sc.notes || "")}"></label><label class="span2">Sources (map / web links)<input data-sk="sources" value="${esc(sc.sources || "")}"></label></div>
    <div class="sub"><p class="fine"><b>UtilityNet:</b> ${s.siteCode ? `<a href="${UNET_DETAIL(s.siteCode)}" target="_blank" rel="noopener">open this Site ID's record</a>` : `<a href="${UNET_SEARCH}" target="_blank" rel="noopener">search the Site Catalog</a>`}, select all the page's text, copy it and paste it here — the rate code, meter, location, micro-generation flag and set-up date are read from it.${s.unet ? ` Saved: rate ${esc(s.unet.rate || "?")}, micro-generation ${esc(s.unet.microGen || "?")}, set up ${esc(s.unet.siteDate || "?")}, ${esc(s.unet.municipality || "")} (${esc((s.unet.at || "").slice(0, 10))}).` : ""}</p>
      <textarea data-unet="${s.id}" rows="3" placeholder="Paste the UtilityNet Site Catalog Detail page here"></textarea><button class="ghost small" data-scx="unet" data-id="${s.id}">Read UtilityNet record</button></div>
    <div class="row gap"><button class="primary small" data-scr="save" data-id="${s.id}">Save research</button><span class="fine">${sc.by ? `Last researched by ${esc(sc.by)} on ${esc((sc.at || "").slice(0, 10))}.` : ""} Score breakdown: ${r.parts.map((x) => `${x[0]} ${x[1]}/${x[2]}`).join(" · ")}</span></div>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-scr]"); if (!b) return; const p = project(); if (!p) return;
  if (b.dataset.scr === "edit") { st.pending.screenEdit = st.pending.screenEdit === b.dataset.id ? null : b.dataset.id; render(); return; }
  if (b.dataset.scr === "save") { const s = p.sites.find((x) => x.id === b.dataset.id); const box = $(`[data-screen="${b.dataset.id}"]`); if (!s || !box) return;
    s.screen = s.screen || {}; box.querySelectorAll("[data-sk]").forEach((el) => { s.screen[el.dataset.sk] = el.value.trim(); });
    s.screen.at = new Date().toISOString(); s.screen.by = (typeof Shared !== "undefined" && Shared.myName) || "this browser";
    await saveProject(p); st.pending.screenEdit = null; render(); toast("Research saved — the ranking is updated."); }
});
/* Bill values kept per site at apply time (independent of which fields were ticked for the bill engine). */
function screenSnap(s, d, docName) {
  const N = (x) => isNum(x) ? +x : null;
  const days = N(d.billing_days) || (isV(d.period_start) && isV(d.period_end) ? Core.dayOf(d.period_end) - Core.dayOf(d.period_start) + 1 : null);
  const hist = (Array.isArray(d.usage_history) ? d.usage_history : []).filter((h) => h && /^\d{4}-\d{2}$/.test(String(h.month || "")) && isNum(h.kwh)).map((h) => ({ month: h.month, kwh: +h.kwh }));
  const snap = { doc: docName, at: new Date().toISOString(), address: d.service_address || null, customer: d.customer_name || null, meter: d.meter_id || null, meterType: d.meter_type || null,
    wspPrinted: d.wire_service_provider || null, rate: d.rate_code || null, period_start: d.period_start || null, period_end: d.period_end || null, days,
    kwh: N(d.kwh_total), kw: N(d.metered_kw), kva: N(d.metered_kva), pf: N(d.power_factor_pct), energy: N(d.energy_charge_amount) ?? (N(d.retail_energy_rate_per_kwh) !== null && N(d.kwh_total) !== null ? +(N(d.retail_energy_rate_per_kwh) * N(d.kwh_total)).toFixed(2) : null), demand: N(d.demand_charge_amount),
    total: N(d.subtotal) ?? N(d.total_amount), usage12: N(d.usage_12mo_kwh), history: hist, historySource: d.usage_history_source || null };
  s.billSnaps = (s.billSnaps || []).filter((x) => !(x.period_end && x.period_end === snap.period_end && x.period_start === snap.period_start));
  s.billSnaps.push(snap);
  if (!s.address && snap.address) s.address = snap.address;
}

