
/* Customer-facing pre-assessment outputs: a plain comparison of every site (no internal research columns), fuller
 * opportunity notes per site written for the customer, and the message explaining which site we picked and what the
 * Historic Usage File (HUF) review would show them. Meter type and power factor are left as "HUF required" — a bill
 * cannot show them reliably. */
const lastInv = (s) => (s.invoices || []).slice().sort((a, b) => String(a.end || "").localeCompare(String(b.end || ""))).pop() || null;
const perYear = (v, days) => isNum(v) && days ? +v * 365 / days : null;
function custOpps(s) {
  const L = lastSnap(s) || {}, sc = s.screen || {}, un = s.unet || {}, inv = lastInv(s) || {}, o = [];
  const code = un.rate || sc.utilitynetRate || s.rate || "", rn = code ? rateName(s.wsp, code) : "", rc = rateRefClass(s.wsp, code);
  const days = L.days || null, kva = isNum(L.kva) ? +L.kva : null, kw = isNum(L.kw) ? +L.kw : null, bd = isNum(inv.bd) ? +inv.bd : null, bdu = inv.bdUnit || (kva !== null ? "kVA" : "kW");
  const totY = perYear(L.total, days), demY = perYear(L.demand, days), enY = perYear(L.energy, days), u = screenUsage(s);
  // 1. size of the prize
  if (totY) o.push(`Size: this bill (${days} days, ${L.total !== undefined ? money(+L.total, 2) : "?"}) works out to about ${money(Math.round(totY / 100) * 100)} a year${u ? ` on roughly ${num(Math.round(u.kwh / 1000) * 1000)} kWh` : ""}.`);
  // 2. rate class
  if (rn) o.push(`Rate class: ${s.wsp ? Core.shortName(s.wsp) + " " : ""}${rn}${rc ? ` (${rc.elig})` : ""}. The HUF's 12-month peak confirms whether this is the lowest-cost class the site qualifies for; a change is requested through the wire service provider.`);
  else o.push("Rate class: not printed on the bill — the HUF and the wire service provider's site record confirm it, and whether a lower-cost class fits.");
  // 3. demand / ratchet
  const now = /kva/i.test(bdu) ? kva : kw; let ratchet = false;
  if (bd !== null && now !== null && bd > now * 1.3) ratchet = o.push(`Peak demand: billed on ${num(bd, 2)} ${bdu} while this period's peak was ${num(now, 2)} ${bdu} — a higher peak in the past 12 months is still setting the charge. Managing the few peak intervals that set it can lower delivery charges for a full year.`);
  if (isNum(L.demand) && isNum(L.energy) && +L.demand + +L.energy > 0) { const sh = +L.demand / (+L.demand + +L.energy);
    if (sh >= 0.3) o.push(`Demand charges: ${Math.round(sh * 100)}% of energy plus demand charges (about ${money(Math.round(demY / 100) * 100)} a year). The HUF's 15-minute data shows when the peaks happen and how much peak management or load shifting would save.`); }
  else if (bd !== null && !isNum(L.demand) && !ratchet) o.push(`Delivery charges: billed on ${num(bd, 2)} ${bdu} of demand. The HUF shows the 15-minute peaks behind it and what peak management could save.`);
  // 4. power factor
  o.push(bd !== null && /kva/i.test(bdu) ? `Power factor: HUF required. Demand is billed in kVA, so a power factor below about 90–95% raises the demand charge every month; the HUF's kW and kVA readings show whether correction pays.` : "Power factor: HUF required — the HUF's kW and kVA readings show whether power factor correction pays.");
  // 5. retail energy
  const prod = String(s.retailProduct || (s.contractInfo || {}).product || "");
  if (/last resort|rolr/i.test(prod + " " + (L.rate || ""))) o.push(`Energy price: on the Rate of Last Resort${isNum(s.retailRate) ? ` at ${(+s.retailRate * 100).toFixed(2)}¢/kWh` : ""} — the default price when there is no contract. Worth comparing with fixed-price contract offers.`);
  else if (prod) o.push(`Energy price: ${prod}${isNum(s.retailRate) ? ` at ${(+s.retailRate * 100).toFixed(2)}¢/kWh` : ""}. The HUF lets solar be valued against this price hour by hour.`);
  // 6. solar
  const shared = sc.building === "shared" || (!sc.building && un.unit);
  if (shared) o.push("Solar: the site is a unit in a shared building — rooftop solar would need the building owner's and other tenants' permission, so it is a lower priority.");
  else if (/south|flat|east/.test(sc.roof || "")) o.push(`Solar: ${{ south_pitched_metal: "a south-facing metal", south_pitched: "a south-facing", flat: "a flat", east_west: "an east–west" }[sc.roof]} roof${sc.roofClear === "clear" ? ", free and clear of rooftop units" : sc.roofClear === "some" ? " with some rooftop units to work around" : ""}${sc.building === "freestanding" ? " on a freestanding building" : ""}. The HUF's daytime load sets the system size with the best return.`);
  else o.push("Solar: roof not yet reviewed — the HUF's daytime load sets the system size with the best return.");
  if (sc.hq === "yes") o.push("Head office / main operations: the most activity and the longest planning horizon of the sites.");
  return o;
}
function custWorkbook(p) {
  const withBills = p.sites.filter((s) => (s.billSnaps || []).length);
  const maxE = Math.max(0, ...withBills.map((s) => { const L = lastSnap(s); return L && L.energy && L.days ? L.energy * 365 / L.days : 0; }));
  const rows = withBills.map((s) => ({ s, r: screenScore(s, maxE) })).sort(screenSort);
  const head = ["Rank", "Score /100", "Site", "Customer", "Service address", "Region", "Google Maps", "Wire service provider", "Site ID", "Meter number", "Meter type",
    "Bill period start", "Bill period end", "Days", "kWh this bill", "Metered kW", "Metered kVA", "Power factor %", "Energy charge $", "Demand charge $", "Bill total $",
    "Roof clear of rooftop units", "Freestanding / shared building", "Building ownership (to confirm)", "Head office", "Why this site", "Opportunities"];
  const sheet = [head];
  rows.forEach(({ s, r }, k) => { const L = r.L, sc = s.screen || {}, m = mapLinks(s);
    sheet.push([k + 1, r.total, s.name, L.customer || "", L.address || s.address || "", r.region, m.map || "", s.wsp, s.siteCode || "", s.meterId || L.meter || (s.unet || {}).meter || "", "HUF required",
      L.period_start || "", L.period_end || "", L.days ?? "", L.kwh ?? "", L.kw ?? "", L.kva ?? "", "HUF required", L.energy ?? "", L.demand ?? "", L.total ?? "",
      sc.roofClear ? SCREEN_CLEAR[sc.roofClear] : "", sc.building ? SCREEN_BLDG[sc.building] : "", sc.ownership ? SCREEN_OWN[sc.ownership] : "", sc.hq === "yes" ? "Yes" : sc.hq === "no" ? "No" : "",
      k === 0 ? (sc.leadWhy || "Highest-ranked site") : "", custOpps(s).join("\n")]); });
  const n = sheet.length;
  if (n > 2) sheet.push(["Total", "", "", "", "", "", "", "", "", "", "", "", "", "", { f: `SUM(O2:O${n})`, v: null }, "", "", "", { f: `SUM(S2:S${n})`, v: null }, { f: `SUM(T2:T${n})`, v: null }, { f: `SUM(U2:U${n})`, v: null }]);
  const huf = [["What the Historic Usage File (HUF) review shows"], [],
    ["What it is", "The wire service provider's record of the site's metered use — usually every 15 minutes for the last 24 months. You authorize us in writing to request it; there is no cost to you and nothing changes on your account."],
    ["Rate class", "Your 12-month peak and load shape show whether the site is in the lowest-cost rate class it qualifies for."],
    ["Peak demand", "The few 15-minute intervals that set your demand charge — and how much managing them (scheduling, controls, storage) would save."],
    ["Power factor", "kW against kVA in every interval — whether power factor correction would lower a demand charge billed in kVA."],
    ["Solar", "Hour-by-hour daytime use, so a solar system is sized to the load that gives the best return, with production valued at your own energy price."],
    ["Meter type", "Confirmed from the HUF (interval or cumulative)."], [],
    ["Values in the comparison are as printed on one recent bill for each site. Meter type and power factor need the HUF."], ["Prepared by Solar YYC", new Date().toISOString().slice(0, 10)]];
  const msg = [["Summary"], ...String(p.custMessage || custMessage(p)).split("\n").map((l) => [l])];
  return Kit.xlsx([{ name: "Site comparison", rows: sheet, cols: head.map((h) => /Opportunities/.test(h) ? 110 : /Why this site/.test(h) ? 60 : /address|Google/.test(h) ? 40 : h === "Rank" ? 6 : 16) },
    { name: "Summary", rows: msg, header: false, cols: [140] }, { name: "What the HUF shows", rows: huf, header: false, cols: [22, 120] }]);
}
const custFileName = (p) => `${p.name} — site comparison (customer)`;
/* A starting message from the numbers; the team (or Claude in chat) edits it before sending. */
function custMessage(p) {
  const withBills = p.sites.filter((s) => (s.billSnaps || []).length); if (!withBills.length) return "";
  const maxE = Math.max(0, ...withBills.map((s) => { const L = lastSnap(s); return L && L.energy && L.days ? L.energy * 365 / L.days : 0; }));
  const rows = withBills.map((s) => ({ s, r: screenScore(s, maxE) })).sort(screenSort), b = rows[0], L = b.r.L, sc = b.s.screen || {};
  const tot = rows.reduce((a, x) => a + (perYear(x.r.L.total, x.r.L.days) || 0), 0), bt = perYear(L.total, L.days) || 0;
  return [`We reviewed one recent electricity bill for each of your ${rows.length} sites and looked up each site's rate class with the wire service provider's site catalog.`,
    "", `We recommend starting with ${b.s.name}${L.address ? ` (${L.address})` : ""}.`,
    ...(sc.leadWhy ? [sc.leadWhy] : []),
    tot ? `Its bill works out to about ${money(Math.round(bt / 100) * 100)} a year — about ${Math.round(bt / tot * 100)}% of the roughly ${money(Math.round(tot / 1000) * 1000)} a year across all ${rows.length} sites.` : "",
    "", "What we found:", ...custOpps(b.s).map((x) => "• " + x),
    "", "Next step: with your written authorization we request this site's Historic Usage File (HUF) — 24 months of 15-minute readings — from the wire service provider. It costs you nothing and changes nothing on your account. From it we confirm the rate class, find the peaks that set your demand charges, check power factor, and size solar to your daytime use, then show you the savings in dollars."].filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n");
}
function custPanel(p) {
  const ok = p.sites.some((s) => (s.billSnaps || []).length); if (!ok) return "";
  const txt = p.custMessage || custMessage(p);
  return `<div class="sub" id="custout"><h4>Customer-facing outputs</h4>
    <p class="fine">The email (edit before sending), the wire service provider's authorization form for the lead site, and a simple site comparison with meter type and power factor marked "HUF required" and each site's opportunities written out.</p>
    <div class="formgrid"><label>Bills sent by (named in the greeting)<input id="cust_from" value="${esc(p.billsFrom || "")}" placeholder="e.g. Demri"></label><label>Email subject<input id="cust_subj" value="${esc(p.custSubject || p.name + " — initial energy assessment")}"></label></div>
    <label>Message to the customer${p.custMessageBy ? ` <span class="fine">— last edited by ${esc(p.custMessageBy)} ${esc((p.custMessageAt || "").slice(0, 10))}</span>` : " <span class=\"fine\">— drafted from the numbers</span>"}<textarea id="cust_msg" rows="14">${esc(txt)}</textarea></label>
    <div class="row gap"><button class="ghost small" data-cust="save">Save message</button><button class="ghost small" data-cust="copy">Copy message</button><button class="ghost small" data-cust="redraft">Redraft from the numbers</button><button class="ghost small" data-cust="mail">Open in email</button></div>
    ${typeof authPanel === "function" ? authPanel(p) : ""}
    <div class="row gap"><button class="primary" data-cust="xlsx">Download customer comparison (.xlsx)</button><button class="ghost" data-cust="drive">Save it to the bills folder in Google Drive</button>${p.custSheet && p.custSheet.url ? `<a href="${esc(p.custSheet.url)}" target="_blank" rel="noopener">Open the customer Google Sheet</a><span class="fine">saved ${esc(p.custSheet.at.slice(0, 16).replace("T", " "))}</span>` : ""}</div></div>`;
}
async function custToDrive(p) {
  const typed = (document.getElementById("bills_drive") || {}).value; if (typed && typed.trim() && typed.trim() !== p.billsDrive) p.billsDrive = typed.trim();
  const fid = driveId(p.billsDrive || "");
  if (!nbMcp) return toast("Saving to Google Drive needs this page open in Claude, with the Google Drive connector added.", "bad");
  if (!fid) return toast("Add the Google Drive link to the bills folder first — the customer comparison is saved there.", "bad");
  try {
    const meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: fid, excludeContentSnippets: true })).payload || {};
    const parent = meta.mimeType === "application/vnd.google-apps.folder" ? fid : meta.parentId; if (!parent) throw new Error("Couldn't find the folder for that link.");
    const name = custFileName(p), q = `title = '${name.replace(/'/g, "\\'")}' and parentId = '${parent}'`;
    const old = ((await nbMcp.callTool(GD, "search_files", { query: q, excludeContentSnippets: true })).payload || {}).files || [];
    const bytes = custWorkbook(p); const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(await new Blob([bytes]).arrayBuffer());
    const made = (await nbMcp.callTool(GD, "create_file", { title: name, parentId: parent, base64Content: b64(u8), contentMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).payload || {};
    for (const f of old) { try { await nbMcp.callTool(GD, "trash_file", { fileId: f.id }); } catch (e) { /* the new copy is saved */ } }
    p.custSheet = { url: made.viewUrl || made.webViewLink || made.url || (made.id ? `https://drive.google.com/open?id=${made.id}` : ""), at: new Date().toISOString() }; await saveProject(p); render();
    toast(`Saved "${name}" as a Google Sheet in the bills folder${old.length ? " (the previous copy was moved to the trash)" : ""}.`);
  } catch (e) { toast(`Not saved to Drive: ${driveErr(e)}`, "bad"); }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-cust]"); if (!b) return; const p = project(); if (!p) return; const k = b.dataset.cust, ta = document.getElementById("cust_msg");
  if (k === "save" && ta) { p.custMessage = ta.value; p.custMessageAt = new Date().toISOString(); p.custMessageBy = (typeof Shared !== "undefined" && Shared.myName) || "this browser"; await saveProject(p); render(); toast("Message saved."); }
  if (k === "copy" && ta) { try { await navigator.clipboard.writeText(ta.value); toast("Message copied."); } catch (er) { ta.select(); toast("Select-all is on — press Ctrl/Cmd+C to copy.", "bad"); } }
  if (k === "redraft" && ta) { ta.value = custMessage(p); toast("Redrafted from the numbers — Save message to keep it."); }
  if (k === "xlsx") saveFile(`${custFileName(p).replace(/[^\w.-]+/g, "_").replace(/_+/g, "_")}.xlsx`, custWorkbook(p));
  if (k === "drive") { b.disabled = true; try { await custToDrive(p); } finally { b.disabled = false; } }
});
