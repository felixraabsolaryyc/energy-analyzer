
/* Bills from a Google Drive folder: each PDF or image is downloaded through the viewer's Google Drive connector and read
 * by the same bill scanner as an upload (page images included, so usage graphs can be read). */
function driveBlob(res) {
  const blocks = (res && res.content) || [];
  for (const b of blocks) { const r = b.resource || b; const data = r.blob || r.data || (b.type === "image" ? b.data : null); if (data) return { data, type: r.mimeType || b.mimeType || "application/octet-stream" }; }
  const pl = res && res.payload; if (pl && typeof pl === "object") { const data = pl.base64Content || pl.content || pl.data; if (typeof data === "string") return { data, type: pl.mimeType || "application/octet-stream" }; }
  return null;
}
async function scanDriveBills(link) {
  if (!sampleFn) return toast("Reading bills needs this page open in Claude.", "bad");
  if (!nbMcp) return toast("Reading from Google Drive needs this page open in Claude, with the Google Drive connector added.", "bad");
  const id = driveId(link); if (!id) return toast("That doesn't look like a Google Drive link. Paste the folder's or file's share link.", "bad");
  const p = project(); p.billsDrive = link; await saveProject(p);
  st.pending.scan = { siteId: "", status: "reading", name: "Google Drive bills", kind: "bill", msg: "Opening the Google Drive link…" }; render();
  try {
    const meta = (await nbMcp.callTool(GD, "get_file_metadata", { fileId: id, excludeContentSnippets: true })).payload || {};
    const list = meta.mimeType === "application/vnd.google-apps.folder" ? await driveList(id, 0, []) : [meta];
    const ok = list.filter((f) => /pdf|image\/(png|jpe?g|webp)/.test(f.mimeType || "")), skip = list.filter((f) => !ok.includes(f));
    if (!ok.length) throw new Error(list.length ? `No PDF or image bills in that folder (${list.length} other file(s)).` : "That folder is empty, or this account can't see its files.");
    const files = [], failed = [];
    for (let i = 0; i < Math.min(ok.length, 20); i++) {
      const f = ok[i]; st.pending.scan.msg = `Downloading ${f.title} (${i + 1} of ${Math.min(ok.length, 20)}) from Google Drive…`; render();
      try { const b = driveBlob(await nbMcp.callTool(GD, "download_file_content", { fileId: f.id }));
        if (!b) { failed.push(f.title); continue; }
        const bin = atob(b.data), u8 = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
        files.push(new File([u8], f.title, { type: f.mimeType || b.type })); }
      catch (e) { failed.push(`${f.title} (${driveErr(e)})`); }
    }
    if (!files.length) throw new Error(`Could not download the bills: ${failed.join("; ")}`);
    const note = [ok.length > 20 ? `Only the first 20 of ${ok.length} bills were read — split the folder.` : "", failed.length ? `Not downloaded: ${failed.join("; ")}.` : "", skip.length ? `Skipped (not PDF or image): ${skip.slice(0, 8).map((f) => f.title).join(", ")}.` : ""].filter(Boolean).join(" ");
    st.pending.scan = null; await scanFiles("", files, "bill");
    if (note) toast(note, "bad");
  } catch (e) { st.pending.scan = { siteId: "", status: "error", error: driveErr(e) }; render(); }
}
/* Company profile — researched by Claude in chat (web search) or by a person; shown on every project. */
const CO_FIELDS = [["description", "What the business does"], ["headOffice", "Head office"], ["locations", "Number of locations"], ["president", "President / CEO"],
  ["growth", "Growth mode? (expanding, new locations, hiring, acquisitions)"], ["sustainability", "Stated view on sustainability (reports, targets, certifications, public statements)"],
  ["website", "Website"], ["sources", "Sources (links)"]];
const CO_LIKE = { "": "Not assessed", high: "High — likely to choose sustainable technology", medium: "Medium — open if the numbers work", low: "Low — likely to stay with traditional technology" };
function companyPanel(p) {
  const c = p.company || {}, ed = st.pending.coEdit === p.id;
  const view = CO_FIELDS.filter(([k]) => c[k]).map(([k, l]) => `<dt>${esc(l.replace(/ \(.*\)$/, ""))}</dt><dd>${k === "website" ? `<a href="${esc(/^https?:/.test(c[k]) ? c[k] : "https://" + c[k])}" target="_blank" rel="noopener">${esc(c[k])}</a>` : k === "sources" ? esc(c[k]).replace(/(https?:\/\/[^\s,;]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>') : esc(c[k])}</dd>`).join("");
  return `<div class="panel"><h3>The company — ${esc(p.name)}</h3>
    ${view || c.likelihood ? `<dl class="defs">${view}<dt>Likely to choose sustainable technology</dt><dd><b>${esc(CO_LIKE[c.likelihood || ""])}</b>${c.likelihoodWhy ? ` — ${esc(c.likelihoodWhy)}` : ""}</dd></dl>
      <p class="fine">${c.by ? `Researched by ${esc(c.by)} on ${esc((c.at || "").slice(0, 10))}. ` : ""}Public information only; check it before quoting it to the customer.</p>`
      : `<p class="${atype(p) === "pre" ? "notice warn" : "empty"}">${atype(p) === "pre" ? "<b>Company overview missing — every pre-assessment needs one.</b> " : "Not researched yet. "}Ask Claude in chat to research the company (business, head office, locations, president, growth, sustainability), or fill it in yourself.</p>`}
    <button class="ghost small" data-co="edit">${ed ? "Close" : "Edit company profile"}</button>
    ${ed ? `<div class="formgrid" data-cobox>${CO_FIELDS.map(([k, l]) => `<label>${esc(l)}<textarea data-ck="${k}" rows="${["description", "growth", "sustainability", "sources"].includes(k) ? 3 : 1}">${esc(c[k] || "")}</textarea></label>`).join("")}
      <label>Likely to choose sustainable technology<select data-ck="likelihood">${Object.entries(CO_LIKE).map(([k, v]) => `<option value="${k}" ${k === (c.likelihood || "") ? "selected" : ""}>${esc(v)}</option>`).join("")}</select></label>
      <label>Why<textarea data-ck="likelihoodWhy" rows="2">${esc(c.likelihoodWhy || "")}</textarea></label></div>
      <button class="primary small" data-co="save">Save company profile</button>` : ""}</div>`;
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-co],[data-scrd]"); if (!b) return; const p = project(); if (!p) return;
  if (b.dataset.scrd === "drive") { scanDriveBills((($("#bills_drive") || {}).value || "").trim()); return; }
  if (b.dataset.co === "edit") { st.pending.coEdit = st.pending.coEdit === p.id ? null : p.id; render(); return; }
  if (b.dataset.co === "save") { p.company = p.company || {}; $$("[data-cobox] [data-ck]").forEach((el) => { p.company[el.dataset.ck] = el.value.trim(); });
    p.company.at = new Date().toISOString(); p.company.by = (typeof Shared !== "undefined" && Shared.myName) || "this browser";
    await saveProject(p); st.pending.coEdit = null; render(); toast("Company profile saved."); }
});

