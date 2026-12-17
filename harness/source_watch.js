// Source watch: fetches every official source the analyzer's figures come from (harness/sources.json) and reports what changed
// since the last run. A page is reduced to what matters, so timestamps and tracking code don't count as changes:
//   - its document links (PDF / Excel / Word), which is how new tariff schedules and riders appear;
//   - every figure with a unit in its visible text (¢/kWh, $/kW, $/kVA, $/day, $/month, %).
// A file source (PDF) is compared by its SHA-256.
//   node harness/source_watch.js           check, print the report, update harness/source_state.json
//   node harness/source_watch.js --dry     check and report without saving
// Fetches go through curl so they use the session's proxy. Nothing here changes a figure in the tool: a person (or Claude, with
// the official document open) updates the figure, cites the source and logs it in the change log.
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { execFileSync } = require('child_process');
const SRC = JSON.parse(fs.readFileSync(path.join(__dirname, 'sources.json'), 'utf8'));
const STATE_F = path.join(__dirname, 'source_state.json'), dry = process.argv.includes('--dry');
const state = fs.existsSync(STATE_F) ? JSON.parse(fs.readFileSync(STATE_F, 'utf8')) : {};
const today = new Date().toISOString().slice(0, 10);
function get(url) {
  return execFileSync('curl', ['-sSL', '--max-time', '60', '--retry', '2', '-A', 'Mozilla/5.0 (rate check)', url], { maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}
function reduce(html, base) {
  const links = new Set(), figs = new Set();
  for (const m of html.matchAll(/href\s*=\s*["']([^"']+\.(?:pdf|xlsx?|docx?)(?:\?[^"']*)?)["']/gi)) {
    try { const u = new URL(m[1].replace(/&amp;/g, '&'), base); u.search = ''; links.add(u.href); } catch (e) {} }
  // document stores that serve files by id (ENMAX): a new or replaced document gets a new id
  for (const m of html.matchAll(/https:\/\/assets\.enmax\.com\/api\/public\/content\/[0-9a-f]{32}/g)) links.add(m[0]);
  const text = html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&cent;/g, '¢')
    .replace(/&amp;/g, '&').replace(/&#\d+;/g, ' ').replace(/\s+/g, ' ');
  const re = /(\$\s?\d[\d,]*(?:\.\d+)?\s*(?:\/|per)\s*(?:kWh|kW|kVA|day|month|mo|GJ|MWh)|\d+(?:\.\d+)?\s*(?:¢|cents)\s*(?:\/|per)?\s*kWh|\d+(?:\.\d+)?\s*%)/gi;
  for (const m of text.matchAll(re)) figs.add(m[0].replace(/\s+/g, ' ').trim());
  // a title for each document: the link's aria-label, else its text (so reports read "DT rate schedule effective Jan 1, 2027")
  const titles = {};
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]{0,300}?)<\/a>/gi)) {
    const h = (m[1].match(/href\s*=\s*["']([^"']+)["']/i) || [])[1]; if (!h) continue;
    let u; try { u = new URL(h.replace(/&amp;/g, '&'), base); u.search = ''; u = u.href; } catch (e) { continue; }
    if (!links.has(u)) continue;
    const t = ((m[1].match(/aria-label\s*=\s*["']([^"']+)["']/i) || [])[1] || m[2].replace(/<[^>]+>/g, ' ')).replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    if (t && !titles[u]) titles[u] = t.slice(0, 120); }
  return { links: [...links].sort(), figs: [...figs].sort(), titles };
}
const diff = (a = [], b = []) => ({ added: b.filter((x) => !a.includes(x)), removed: a.filter((x) => !b.includes(x)) });
const report = [`# Source watch, ${today}`, ''], changed = [], failed = [];
for (const s of SRC) {
  const prev = state[s.id];
  let cur;
  if (s.kind === 'probe') { // a dated file that isn't published yet: report the day it appears
    let buf = null; try { buf = get(s.url); } catch (e) {}
    const there = !!buf && /^%PDF/.test(buf.slice(0, 5).toString());
    const was = prev && prev.published;
    if (there && !was) { changed.push(s); report.push(`- CHANGED **${s.id}**: now published (${s.feeds}) ${s.url}`); }
    else report.push(`- ${there ? 'published' : 'not yet published'} ${s.id}`);
    state[s.id] = { url: s.url, published: there, lastChecked: today, lastChanged: there && !was ? today : prev ? prev.lastChanged : today, firstSeen: prev ? prev.firstSeen : today };
    continue;
  }
  try {
    const buf = get(s.url);
    if (s.kind === 'file' || /^%PDF/.test(buf.slice(0, 5).toString())) cur = { sha: crypto.createHash('sha256').update(buf).digest('hex'), bytes: buf.length };
    else { const r = reduce(buf.toString('utf8'), s.url); cur = { links: r.links, figs: r.figs, titles: { ...((prev && prev.titles) || {}), ...r.titles } }; if (!r.links.length && !r.figs.length) throw new Error('page had no links or figures (blocked or changed layout)'); }
  } catch (e) { failed.push(s); report.push(`- FAILED **${s.id}** (${s.feeds}): ${String(e.message || e).split('\n')[0].slice(0, 160)}`); if (prev) prev.lastFailed = today; continue; }
  const next = { ...cur, url: s.url, lastChecked: today, lastChanged: prev ? prev.lastChanged : today, firstSeen: prev ? prev.firstSeen : today };
  if (!prev || !prev.links && !prev.sha) report.push(`- NEW **${s.id}**: baseline saved (${cur.sha ? `${cur.bytes} bytes` : `${cur.links.length} documents, ${cur.figs.length} figures`}).`);
  else {
    const L = diff(prev.links, cur.links), F = diff(prev.figs, cur.figs), shaChg = cur.sha && prev.sha && cur.sha !== prev.sha;
    if (L.added.length || L.removed.length || F.added.length || F.removed.length || shaChg) {
      next.lastChanged = today; changed.push(s);
      report.push(`- CHANGED **${s.id}** (${s.feeds}) ${s.url}`);
      if (shaChg) report.push(`  - file content changed (${prev.bytes} → ${cur.bytes} bytes)`);
      for (const x of L.added) report.push(`  - new document: ${cur.titles[x] ? cur.titles[x] + ' — ' : ''}${x}`);
      for (const x of L.removed) report.push(`  - document gone: ${(prev.titles || {})[x] ? prev.titles[x] + ' — ' : ''}${x}`);
      if (F.added.length) report.push(`  - figures now on the page: ${F.added.slice(0, 30).join(' · ')}${F.added.length > 30 ? ` … (+${F.added.length - 30})` : ''}`);
      if (F.removed.length) report.push(`  - figures no longer on the page: ${F.removed.slice(0, 30).join(' · ')}${F.removed.length > 30 ? ` … (+${F.removed.length - 30})` : ''}`);
    } else report.push(`- unchanged ${s.id} (since ${prev.lastChanged})`);
  }
  state[s.id] = next;
}
// the reverse check: documents the tool itself cites from a watched index page that the page no longer lists
const cited = new Set(); for (const f of fs.readdirSync(path.join(__dirname, '..', 'src'))) if (f.endsWith('.js'))
  for (const m of fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8').matchAll(/https:\/\/assets\.enmax\.com\/api\/public\/content\/[0-9a-f]{32}/g)) cited.add(m[0]);
// citations kept on purpose as history (not current figures): no alert when the WSP takes them down
const HISTORY = { 'https://assets.enmax.com/api/public/content/3122b28cde86484a8d392730bff4dc21': 'ENMAX LAF as of April 1, 2024: history; the tool uses calgary.ca/LAF since Jan 2025' };
for (const u of Object.keys(HISTORY)) cited.delete(u);
const en = state.enmax_tariffs; if (en && en.links && en.lastChecked === today) { const gone = [...cited].filter((u) => !en.links.includes(u));
  report.push('', gone.length ? `- CHANGED **enmax_cited**: the tool cites ${gone.length} ENMAX document(s) no longer listed on enmax.com/tariffs: ${gone.join(' · ')}` : `- ok: all ${cited.size} ENMAX documents the tool cites are still listed on enmax.com/tariffs`);
  if (gone.length) changed.push({ id: 'enmax_cited' }); }
report.splice(2, 0, `${SRC.length} sources: ${changed.length} changed, ${failed.length} failed.`, '');
if (!dry) fs.writeFileSync(STATE_F, JSON.stringify(state, null, 1));
console.log(report.join('\n'));
process.exitCode = changed.length ? 3 : 0;
