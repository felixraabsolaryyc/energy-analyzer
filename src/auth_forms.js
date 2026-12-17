
/* Third-party authorization forms by wire service provider: what the customer signs so we can get the site's HUF. */
const AUTH_FORMS = {
  "EPCOR Distribution & Transmission": { name: "EPCOR Distribution & Transmission 3rd Party Consent Form", short: "EPCOR consent form", url: "https://www.epcor.com/content/dam/epcor/documents/supporting-documents/edti_third-party-consent-form.pdf",
    submit: "Return the signed form to EPCOR Market Support at retcomm@epcor.com (or the customer sends it to us and we submit it).", rev: "rev. 2024-02-23",
    fields: ["Site ID(s)", "Service address", "Primary account holder name(s) — every account holder signs", "Authorized to receive: Solar YYC", "Information requested: Historic Usage File — 15-minute interval data, with from/to dates (12 months)", "Consent expiry date (at most one year from when EPCOR receives it)", "Delivery: Solar YYC contact name, mailing address, phone and email", "Date, name and signature"] },
  "FortisAlberta": { name: "FortisAlberta Customer authorization form (online)", short: "FortisAlberta authorization", url: "https://service.fortisalberta.com/forms/third-party-authorization",
    submit: "The account holder completes it online; FortisAlberta then releases the information to the named third party.", rev: "",
    fields: ["Site ID", "Account holder details", "Third party: Solar YYC", "Information: Historic Usage File / interval data, 12 months"] },
};
const authForm = (wsp) => AUTH_FORMS[wsp] || null;
const cityOf = (s) => { const u = (s.unet || {}).municipality; if (u) return u.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  const a = String((lastSnap(s) || {}).address || s.address || ""); const m = /,\s*([^,]+?)\s+(AB|BC)\b/i.exec(a); return m ? m[1].replace(/\b\w+/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()) : s.name; };
const numWord = (n) => ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] || String(n);
const streetOf = (a) => String(a || "").split(",")[0].trim().replace(/\b([A-Za-z]+)\b/g, (w) => /^(NW|NE|SW|SE|N|S|E|W)$/i.test(w) ? w.toUpperCase() : /^\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1).toLowerCase());
const shareWords = (f) => f >= 0.6 && f <= 0.7 ? "two-thirds" : f >= 0.45 && f < 0.55 ? "about half" : f >= 0.7 && f <= 0.8 ? "three-quarters" : `${Math.round(f * 100)}%`;
/* Draft in the team's format: what we did, what we recommend and why, what we need next (the HUF) and what it shows, other sites, next step. Short. */
custMessage = function (p) {
  const withBills = p.sites.filter((s) => (s.billSnaps || []).length); if (!withBills.length) return "";
  const maxE = Math.max(0, ...withBills.map((s) => { const L = lastSnap(s); return L && L.energy && L.days ? L.energy * 365 / L.days : 0; }));
  const rows = withBills.map((s) => ({ s, r: screenScore(s, maxE) })).sort(screenSort), b = rows[0], L = b.r.L, sc = b.s.screen || {}, inv = lastInv(b.s) || {};
  const tot = rows.reduce((a, x) => a + (perYear(x.r.L.total, x.r.L.days) || 0), 0), bt = perYear(L.total, L.days) || 0, n = rows.length;
  const first = String(p.contact || "").trim().split(/\s+/)[0] || "there", W = b.s.wsp ? Core.shortName(b.s.wsp) : "the utility", F = authForm(b.s.wsp);
  const prov = [...new Set(rows.map((x) => Core.regionOf(x.s.wsp)))].map((r) => r === "BC" ? "BC" : "Alberta").join(" and ");
  const why = [];
  if (bt && tot) why.push(`• About ${money(Math.round(bt / 1000) * 1000)} a year — ${shareWords(bt / tot)} of your total spend.`);
  if (isNum(L.demand) && isNum(L.energy) && +L.demand + +L.energy > 0) { const sh = +L.demand / (+L.demand + +L.energy);
    if (sh >= 0.3) why.push(`• Demand charges are ${Math.round(sh * 100)}% of the bill (about ${money(Math.round(perYear(L.demand, L.days) / 100) * 100)} a year). They're set by a few short peaks, so they're one of the most controllable costs.`); }
  if (isNum(inv.bd) && /kva/i.test(inv.bdUnit || "")) why.push("• It's billed on kVA, so a low power factor may be adding to that charge.");
  if (sc.building !== "shared" && /south|flat|east/.test(sc.roof || "")) why.push(`• It's ${sc.building === "freestanding" ? "a freestanding building" : "a building"} with ${sc.roofClear === "clear" ? "a clear, " : "a "}${{ south_pitched_metal: "south-facing metal", south_pitched: "south-facing", flat: "flat", east_west: "east–west" }[sc.roof]} roof — a good fit for solar if interested.`);
  const other = rows.slice(1).map(({ s, r }) => { const i = lastInv(s) || {}, l = r.L, sc2 = s.screen || {}, now = /kva/i.test(i.bdUnit || "") ? l.kva : l.kw, bits = [];
    if (isNum(i.bd) && isNum(now) && i.bd > now * 1.3) bits.push(`you're being charged for an earlier peak ${i.bd >= now * 2 ? "more than twice" : "well above"} this month's demand`);
    if (/last resort|rolr/i.test(String(s.retailProduct || "") + " " + (l.rate || ""))) bits.push(`on the default Rate of Last Resort${isNum(s.retailRate) ? ` (about ${Math.round(s.retailRate * 100)}¢/kWh)` : ""} — a fixed-price contract is worth comparing`);
    return bits.length ? `• ${cityOf(s)}: ${bits.join("; ")}.` : ""; }).filter(Boolean);
  return [`Hi ${first}, I hope you're well! ${p.billsFrom ? `${p.billsFrom} sent the bills over` : "Thanks for sending the bills over"} and we completed our initial assessment for you.`, "",
    `What we did: We reviewed a recent bill for each of your ${n === 1 ? "" : numWord(n) + " "}${prov} site${n === 1 ? "" : "s"} and confirmed each site's rate class with its utility.`,
    tot ? `Together, the ${numWord(n)} sites (${rows.map((x) => cityOf(x.s)).join(", ")}) cost about ${money(Math.round(tot / 1000) * 1000)} a year in electricity.` : "", "",
    "What we recommend", `Start with your ${cityOf(b.s)}${sc.hq === "yes" ? " head office" : " site"} (${streetOf(L.address || b.s.address) || b.s.name}):`, ...why, "",
    "What we need next", `The site's Historic Usage File (HUF): 12 months of 15-minute meter data from ${W}. It costs nothing and doesn't change your account. It shows us in dollars,`,
    "• whether you're on the lowest-cost rate class", "• what managing your peaks would save", "• whether power factor correction pays", "• the right-size solar system for your daytime use",
    ...(other.length ? ["", "Other sites", ...other] : []), "",
    "Next step", `Sign the attached ${F ? F.short : "authorization"} for the ${cityOf(b.s)} site${b.s.siteCode ? ` (Site ID ${b.s.siteCode})` : ""} and send it back. We'll request the file and come back with a savings review for that site.`, "",
    `Thanks,\n${(typeof Shared !== "undefined" && Shared.myName) || "Solar YYC"}`].filter((x, i, a) => !(x === "" && a[i - 1] === "")).join("\n");
};
function authPanel(p) {
  const withBills = p.sites.filter((s) => (s.billSnaps || []).length); if (!withBills.length) return "";
  const maxE = Math.max(0, ...withBills.map((s) => { const L = lastSnap(s); return L && L.energy && L.days ? L.energy * 365 / L.days : 0; }));
  const b = withBills.map((s) => ({ s, r: screenScore(s, maxE) })).sort(screenSort)[0].s, F = authForm(b.wsp), L = lastSnap(b) || {};
  const fill = [["Site ID", b.siteCode || "—"], ["Service address", L.address || b.address || "—"], ["Account holder", L.customer || p.name], ["Authorized to receive", "Solar YYC"],
    ["Information requested", "Historic Usage File — 15-minute interval data, last 12 months"], ["Send to", (typeof Shared !== "undefined" && Shared.myName ? Shared.myName + ", " : "") + "Solar YYC"]];
  return `<div class="sub" id="authform"><h4>Authorization form for the lead site — ${esc(b.name)} (${esc(b.wsp || "no provider set")})</h4>
    ${F ? `<p><a href="${esc(F.url)}" target="_blank" rel="noopener"><b>${esc(F.name)}</b></a>${F.rev ? ` <span class="fine">${esc(F.rev)}</span>` : ""} — download it and attach it to the email.</p><p class="fine">${esc(F.submit)}</p>
      <p class="fine"><b>The form asks for:</b> ${F.fields.map(esc).join(" · ")}</p>`
      : `<p class="fine">No form on file for ${esc(b.wsp || "this provider")} yet — ask its customer service for the third-party authorization (consent) form to release the site's historic usage data, or ask Claude in chat to look it up.</p>`}
    <table class="kv">${fill.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table><p class="fine">Pre-fill these before sending; the customer signs.</p></div>`;
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-cust=mail]"); if (!b) return; const p = project(); const ta = document.getElementById("cust_msg"); if (!p || !ta) return;
  const subj = (document.getElementById("cust_subj") || {}).value || `${p.name} — initial energy assessment`;
  window.open(`mailto:?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(ta.value)}`, "_blank"); });
document.addEventListener("change", async (e) => { const el = e.target; if (!el || !["cust_from", "cust_subj"].includes(el.id)) return; const p = project(); if (!p) return;
  p[el.id === "cust_from" ? "billsFrom" : "custSubject"] = el.value.trim(); await saveProject(p); });
