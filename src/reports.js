
/* Pre-assessment outputs live in Reports, apart from the customer proposal: the customer email with the authorization
 * form, the customer comparison spreadsheet, and the internal (Solar YYC only) site comparison. */
function preOutputsPanel(p) {
  const has = p.sites.some((s) => (s.billSnaps || []).length);
  if (!has) return `<section class="panel" id="preout"><h2>Pre-assessment outputs</h2><p class="empty">No bills read yet — upload the customer's bills in <button class="link" data-act="tab" data-tab="setup">Setup &amp; data</button>. The email, authorization form and comparison spreadsheets appear here.</p>${companyPanel(p)}</section>`;
  const withBills = p.sites.filter((s) => (s.billSnaps || []).length);
  const maxE = Math.max(0, ...withBills.map((s) => { const L = lastSnap(s); return L && L.energy && L.days ? L.energy * 365 / L.days : 0; }));
  const best = withBills.map((s) => ({ s, r: screenScore(s, maxE) })).sort(screenSort)[0];
  return `<section class="panel" id="preout"><h2>Pre-assessment outputs</h2>
    <p class="lead">From the bills only, ${withBills.length} site${withBills.length === 1 ? "" : "s"}. Lead site: <b>${esc(best.s.name)}</b> (${best.r.total}/100${best.r.lead ? ", chosen by the team" : ""}). <button class="link" data-act="tab" data-tab="setup">Change the research or ranking in Setup &amp; data</button></p>
    <h3>1 · For the customer</h3>${custPanel(p)}
    <h3>2 · Company overview</h3>${companyPanel(p)}
    <h3>3 · Internal — Solar YYC only</h3><div class="sub"><h4>Site comparison with research and scoring</h4>
      <p class="fine">Every site ranked, every bill read, monthly usage from the bills' graphs and tables, the company profile and the scoring rules, with Google Maps, satellite and UtilityNet links — values as read, to check against the bills. Not for the customer.</p>
      <div class="row gap"><button class="primary" data-scx="xlsx">Download internal comparison (.xlsx)</button><button class="ghost" data-scx="drive">Save it to the bills folder in Google Drive</button>${p.screenSheet && p.screenSheet.url ? `<a href="${esc(p.screenSheet.url)}" target="_blank" rel="noopener">Open the saved Google Sheet</a><span class="fine">saved ${esc(p.screenSheet.at.slice(0, 16).replace("T", " "))}</span>` : ""}</div></div></section>`;
}
