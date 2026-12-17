
/* UtilityNet Site Catalog (UTILITYnet, public): each Site ID has a detail page with the tariff rate code, meter number,
 * municipality, latitude/longitude, micro-generation flag and the date the site was set up. The page can't fetch it
 * (another website), so it links to it; a person pastes the page's text, or Claude fills it from chat. */
const UNET_DETAIL = (id) => `https://www.unetgrid.com/sitecatalog/catalogmanager?doaction=servlet&jobtype=SiteCatalogDetail&siteid=${encodeURIComponent(normId(id))}`;
const UNET_SEARCH = "https://www.unetgrid.com/sitecatalog/catalogmanager?doaction=servlet&jobtype=SiteCatalogInitial";
function unetParse(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean), out = {};
  const pick = (hdr, key, name) => { for (let i = 0; i < lines.length - 1; i++) { const h = lines[i].split(/\t+|\s{2,}/); const k = h.findIndex((x) => x.toLowerCase() === hdr.toLowerCase()); if (k >= 0) { const v = lines[i + 1].split(/\t+|\s{2,}/)[k]; if (v && v !== "null") out[key || name] = v.trim(); return; } } };
  pick("Tariff Rate Code", "rate"); pick("Meter Number", "meter"); pick("Municipality", "municipality"); pick("Latitude", "lat"); pick("Longitude", "lng");
  pick("Micro Generation", "microGen"); pick("Date", "siteDate"); pick("WSP", "wsp"); pick("Site ID", "siteId"); pick("Unit Number", "unit"); pick("Area Name", "area");
  return out;
}
const mapLinks = (s) => { const L = lastSnap(s) || {}, u = s.unet || {}, a = L.address || s.address || "";
  const sat = u.lat && u.lng ? `https://www.google.com/maps/@${u.lat},${u.lng},80m/data=!3m1!1e3` : a ? `https://www.google.com/maps?q=${encodeURIComponent(a)}&t=k` : null;
  return { map: a ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}` : u.lat ? `https://www.google.com/maps/search/?api=1&query=${u.lat},${u.lng}` : null, sat }; };
/* Comparison workbook: ranked sites, every bill read, monthly usage and the scoring rules — values as read, so a person
 * can check each against the bill. Saved locally, or into the bills' Drive folder as a Google Sheet (replacing the last one). */
function screenWorkbook(p) {
  const withBills = p.sites.filter((s) => (s.billSnaps || []).length);
  const maxE = Math.max(0, ...withBills.map((s) => { const L = lastSnap(s); return L && L.energy && L.days ? L.energy * 365 / L.days : 0; }));
  const rows = withBills.map((s) => ({ s, r: screenScore(s, maxE), u: screenUsage(s) })).sort(screenSort);
  const head = ["Rank", "Score /100", "Site", "Customer", "Service address", "Region", "Google Maps", "Satellite view", "Wire service provider", "Rate (bill)", "Rate (UtilityNet)", "Site ID", "UtilityNet record",
    "Meter number", "Meter type", "Micro-generation on site (UtilityNet)", "Site set up (UtilityNet)", "Bill period start", "Bill period end", "Days", "kWh this bill", "Metered kW", "Metered kVA", "Power factor % (printed)",
    "Energy charge $", "Demand charge $", "Bill total $", "Energy charges per year $ (this bill × 365 ÷ days)", "Past year kWh (best guess)", "How the past year was estimated", "Roof", "Roof clear of RTUs", "Freestanding / shared", "Ownership", "Head office", "Lead (team's pick)", "Why lead", "Usable roof m² (rough)", "Building age", "Opportunities",
    ...SCORE_PARTS.map((x) => `${x} (points)`), "Bill file"];
  const sites = [head];
  rows.forEach(({ s, r, u }, k) => { const L = r.L, m = mapLinks(s), sc = s.screen || {}, un = s.unet || {}, rn = sites.length + 1, c0 = head.indexOf(`${SCORE_PARTS[0]} (points)`);
    sites.push([k + 1, { f: `SUM(${colName(c0)}${rn}:${colName(c0 + SCORE_PARTS.length - 1)}${rn})`, v: r.total }, s.name, L.customer || "", L.address || s.address || "", r.region, m.map || "", m.sat || "", s.wsp, L.rate || s.rate || "", rateName(s.wsp, un.rate || sc.utilitynetRate || ""), s.siteCode || "", s.siteCode ? UNET_DETAIL(s.siteCode) : "",
      s.meterId || L.meter || un.meter || "", L.meterType || "", un.microGen || "", un.siteDate || "", L.period_start || "", L.period_end || "", L.days ?? "", L.kwh ?? "", L.kw ?? "", L.kva ?? "", L.pf ?? "",
      L.energy ?? "", L.demand ?? "", L.total ?? "", r.ea ? Math.round(r.ea) : "", u ? Math.round(u.kwh) : "", u ? u.basis : "", SCREEN_ROOF[sc.roof || ""], SCREEN_CLEAR[sc.roofClear || ""], SCREEN_BLDG[sc.building || ""], SCREEN_OWN[sc.ownership || ""], sc.hq === "yes" ? "Yes" : sc.hq === "no" ? "No" : "", sc.lead === "yes" ? "Yes" : "", sc.leadWhy || "", sc.roofArea || "", SCREEN_AGE[sc.age || ""], screenOpps(s, L).join("; "),
      ...r.parts.map((x) => x[1]), L.doc || ""]); });
  const bills = [["Site", "Site ID", "Bill file", "Read on", "Period start", "Period end", "Days", "kWh", "Metered kW", "Metered kVA", "PF %", "Energy charge $", "Demand charge $", "Total $", "Rate", "Meter", "Meter type", "Address", "Customer", "Printed 12-month kWh", "Usage history from"]];
  withBills.forEach((s) => (s.billSnaps || []).forEach((b) => bills.push([s.name, s.siteCode || "", b.doc || "", (b.at || "").slice(0, 10), b.period_start || "", b.period_end || "", b.days ?? "", b.kwh ?? "", b.kw ?? "", b.kva ?? "", b.pf ?? "", b.energy ?? "", b.demand ?? "", b.total ?? "", b.rate || "", b.meter || "", b.meterType || "", b.address || "", b.customer || "", b.usage12 ?? "", b.historySource || ""])));
  const months = [...new Set(withBills.flatMap((s) => (s.billSnaps || []).flatMap((b) => (b.history || []).map((h) => h.month))))].sort();
  const usage = [["Month", ...withBills.map((s) => s.name)], ...months.map((m) => [m, ...withBills.map((s) => { const h = (s.billSnaps || []).flatMap((b) => b.history || []).find((x) => x.month === m); return h ? h.kwh : ""; })])];
  if (months.length) usage.push(["Total", ...withBills.map((_, i) => ({ f: `SUM(${colName(i + 1)}2:${colName(i + 1)}${months.length + 1})`, v: null }))]);
  const how = [["How the score works (points)"], ["Location", "Southern Alberta 10 · central Alberta 6 · northern Alberta or BC 3"], ["Wire service provider", "ENMAX Power 10 · FortisAlberta 6 · other Alberta 4 · BC 2"],
    ["Energy charges", "20 × this site's energy charges per year ÷ the highest site's in the project"], ["Meter type", "Cumulative 5 · interval 2 · not printed 1"],
    ["Roof", "South-facing pitched metal 15 · south-facing pitched 12 · flat 10 · east–west 6 · north/shaded/none 0"], ["Roof clear of RTUs", "Free and clear 5 · some RTUs 2 · many RTUs 0"],
    ["Freestanding building", "Freestanding 10 · shared / multi-tenant 0 (other owners must give permission for work on the building)"], ["Owner-operated", "Business owns the building 10 · likely 6 · leased 0"],
    ["Head office / main operations", "Yes 5"], ["Building age / move-in", "New building 5 · recently moved in 4"], ["Lead (team's pick)", "A site marked 'lead' is ranked first whatever its score"], ["Other savings", "2 per flag (rate class, power factor, demand share), up to 5"],
    [], ["Values are as read from each bill by Claude (usage graphs read off the bars are approximate) — check them against the bills before quoting."], ["UtilityNet Site Catalog", UNET_SEARCH], ["Made", new Date().toISOString().slice(0, 16).replace("T", " ")]];
  const company = p.company ? [["Company", p.name], ...CO_FIELDS.map(([k, l]) => [l, p.company[k] || ""]), ["Likely to choose sustainable technology", CO_LIKE[p.company.likelihood || ""]], ["Why", p.company.likelihoodWhy || ""]] : [["Company profile not researched yet."]];
  return Kit.xlsx([{ name: "Sites ranked", rows: sites, cols: head.map((h, i) => (i < 2 ? 8 : /address|Google|Satellite|UtilityNet record|estimated|Opportunities/.test(h) ? 40 : 16)) },
    { name: "Bills read", rows: bills }, { name: "Monthly usage", rows: usage }, { name: "Company", rows: company, cols: [40, 90] }, { name: "How it's scored", rows: how, header: false, cols: [28, 90] }]);
}
const SCORE_PARTS = ["Location", "Wire service provider", "Energy charges", "Meter type", "Roof", "Roof clear of RTUs", "Freestanding building", "Owner-operated", "Head office / main operations", "Building age / move-in", "Other savings (rate class, PF, peaks)"];
const screenFileName = (p) => `${p.name} — site comparison`;
function b64(u8) { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
async function screenToDrive(p) {
  const typed = (document.getElementById("bills_drive") || {}).value; if (typed && typed.trim() && typed.trim() !== p.billsDrive) p.billsDrive = typed.trim();
  const fid = driveId(p.billsDrive || "");
  if (!nbMcp) return toast("Saving to Google Drive needs this page open in Claude, with the Google Drive connector added.", "bad");
  if (!fid) return toast("Add the Google Drive link to the bills folder first — the comparison is saved there.", "bad");
  try {
    const meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: fid, excludeContentSnippets: true })).payload || {};
    const parent = meta.mimeType === "application/vnd.google-apps.folder" ? fid : meta.parentId; if (!parent) throw new Error("Couldn't find the folder for that link.");
    const name = screenFileName(p), q = `title = '${name.replace(/'/g, "\\'")}' and parentId = '${parent}'`;
    const old = ((await nbMcp.callTool(GD, "search_files", { query: q, excludeContentSnippets: true })).payload || {}).files || [];
    const bytes = screenWorkbook(p); const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(await new Blob([bytes]).arrayBuffer());
    const made = (await nbMcp.callTool(GD, "create_file", { title: name, parentId: parent, base64Content: b64(u8), contentMimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })).payload || {};
    for (const f of old) { try { await nbMcp.callTool(GD, "trash_file", { fileId: f.id }); } catch (e) { /* keep going; the new copy is saved */ } }
    p.screenSheet = { url: made.viewUrl || made.webViewLink || made.url || (made.id ? `https://drive.google.com/open?id=${made.id}` : ""), at: new Date().toISOString() }; await saveProject(p); render();
    toast(`Saved "${name}" as a Google Sheet in the bills folder${old.length ? " (the previous copy was moved to the trash)" : ""}.`);
  } catch (e) { toast(`Not saved to Drive: ${driveErr(e)}`, "bad"); }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-scx]"); if (!b) return; const p = project(); if (!p) return;
  if (b.dataset.scx === "xlsx") { const bytes = screenWorkbook(p); saveFile(`${safeName(p.name)}_site_comparison.xlsx`, bytes); }
  if (b.dataset.scx === "drive") screenToDrive(p);
  if (b.dataset.scx === "unet") { const s = p.sites.find((x) => x.id === b.dataset.id); const ta = $(`[data-unet="${b.dataset.id}"]`); if (!s || !ta) return;
    const u = unetParse(ta.value); if (!u.rate && !u.lat && !u.meter) return toast("Couldn't find the UtilityNet fields — copy the whole Site Catalog Detail page (Ctrl+A, Ctrl+C) and paste it here.", "bad");
    if (u.siteId && s.siteCode && !sameId(u.siteId, s.siteCode)) return toast(`That record is for Site ID ${u.siteId}, not ${s.siteCode}.`, "bad");
    s.unet = { ...u, at: new Date().toISOString(), by: (typeof Shared !== "undefined" && Shared.myName) || "this browser" };
    s.screen = s.screen || {}; if (u.rate) s.screen.utilitynetRate = u.rate; await saveProject(p); render(); toast(`UtilityNet: rate ${u.rate || "?"}${u.microGen ? `, micro-generation ${u.microGen}` : ""} saved for ${s.name}.`); }
});

