
/* Solar YYC Energy Analyzer — user interface. Depends on Core (calculation), Kit (charts, Excel), and optionally pdf.js (bill scanning) and SheetJS (legacy .xls). */
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (x, d = 0) => x === null || x === undefined || isNaN(x) ? "—" : (x < 0 ? "−$" : "$") + Math.abs(x).toLocaleString("en-CA", { minimumFractionDigits: d, maximumFractionDigits: d });
const num = (x, d = 0, u = "") => x === null || x === undefined || isNaN(x) ? "—" : x.toLocaleString("en-CA", { minimumFractionDigits: d, maximumFractionDigits: d }) + u;
const pct = (x) => x === null || x === undefined || isNaN(x) ? "—" : Math.round(x * 100) + "%";
const uid = () => Math.random().toString(36).slice(2, 10);
const optNum = (v) => { if (v === null || v === undefined || String(v).trim() === "") return null; const n = Number(String(v).replace(/[,$]/g, "")); return isFinite(n) ? n : null; };
const STATUSES = ["New analysis", "Additional data required", "Internal review", "Partner review", "Customer presentation", "Utility approval pending", "Implementation", "Savings verification", "Completed"];
const CATS = ["distribution", "transmission", "rider_transmission", "rider_other", "wires", "laf", "retail", "tax", "other"];
const TODAY = Core.dayOf(new Date().toISOString().slice(0, 10));

const st = { projects: [], cur: null, tab: "dashboard", res: null, resKey: null, opts: { rateDate: TODAY, pfCost: null, contractProposed: null, share: 50, battery: null, solar: null },
  pending: {}, sort: { k: "annual", dir: -1 }, oppSel: null, siteSel: 0, siteTab: "costs", tariffChanges: [], branding: { name: "Solar YYC", contact: "Solar YYC · Calgary, Alberta", preparedBy: "" }, editSite: null,
  defaults: {}, poolMeta: null, tariffChecks: {}, reviewer: "", provChanges: [] };
let downloads = null;

/* ---------------------------------------------------------------- storage */
/* Two layers:
 *  - Shared: the page's team database (claude.use("db")). Projects, usage files and tariff settings live here,
 *    so everyone the page is shared with works on the same data, live.
 *  - LocalDB: this browser's IndexedDB. Used for everything when the team database is unavailable (page opened
 *    outside Claude, signed out), and otherwise only as a cache of decoded usage rows and for per-person settings. */
const LocalDB = {
  db: null,
  async open() {
    try {
      this.db = await new Promise((res, rej) => {
        const r = indexedDB.open("syyc_analyzer", 2);
        r.onupgradeneeded = () => { const d = r.result;
          if (!d.objectStoreNames.contains("projects")) d.createObjectStore("projects", { keyPath: "id" });
          if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
          if (!d.objectStoreNames.contains("rows")) d.createObjectStore("rows"); };
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
    } catch (e) { this.db = null; }
  },
  tx(store, mode, fn) {
    if (!this.db) return Promise.resolve(null);
    return new Promise((res) => { try { const t = this.db.transaction(store, mode); const r = fn(t.objectStore(store)); t.oncomplete = () => res(r && r.result); t.onerror = () => res(null); } catch (e) { res(null); } });
  },
  all() { return this.tx("projects", "readonly", (s) => s.getAll()); },
  put(p) { return this.tx("projects", "readwrite", (s) => s.put(p)); },
  del(id) { return this.tx("projects", "readwrite", (s) => s.delete(id)); },
  getMeta(k) { return this.tx("meta", "readonly", (s) => s.get(k)); },
  setMeta(k, v) { return this.tx("meta", "readwrite", (s) => s.put(v, k)); },
  getRows(k) { return this.tx("rows", "readonly", (s) => s.get(k)); },
  putRows(k, rows) { return this.tx("rows", "readwrite", (s) => s.put(rows, k)); },
  delRows(k) { return this.tx("rows", "readwrite", (s) => s.delete(k)); },
};

/** Compact, lossless column encoding for usage rows (2 years of 15-minute data: ~9 MB as objects, well under 1 MB encoded). */
const RowCodec = {
  rle(a) { const v = [], c = []; for (let i = 0; i < a.length;) { const x = a[i]; let j = i + 1; if (x === null || typeof x !== "object") while (j < a.length && a[j] === x) j++; if (j - i > 1) c.push(v.length, j - i); v.push(x); i = j; } return c.length ? { v, c } : { v }; },
  unrle(r) { const out = [], runs = new Map(), c = r.c || []; for (let k = 0; k < c.length; k += 2) runs.set(c[k], c[k + 1]); r.v.forEach((x, i) => { const n = runs.get(i) || 1; for (let k = 0; k < n; k++) out.push(x); }); return out; },
  encode(rows) {
    const keys = [], seen = new Set();
    for (const r of rows) for (const k in r) if (!seen.has(k)) { seen.add(k); keys.push(k); }
    const cols = keys.map((k) => {
      const miss = []; const vals = rows.map((r, i) => { if (!(k in r) || r[k] === undefined) { miss.push(i); return null; } return r[k]; });
      const col = {}; if (miss.length) col.miss = miss;
      if (vals.every((x) => x === null)) col.t = "z";
      else if (vals.every((x) => Number.isSafeInteger(x))) { col.t = "d"; col.r = this.rle(vals.map((x, i) => (i ? x - vals[i - 1] : x))); }
      else if (vals.every((x) => x === null || typeof x === "string")) {
        const dict = [], idx = new Map(); const ix = vals.map((x) => { if (x === null) return -1; if (!idx.has(x)) { idx.set(x, dict.length); dict.push(x); } return idx.get(x); });
        if (dict.length <= Math.max(64, vals.length / 4)) { col.t = "s"; col.dict = dict; col.r = this.rle(ix); } else { col.t = "r"; col.r = this.rle(vals); }
      } else { col.t = "r"; col.r = this.rle(vals); }
      return col;
    });
    return { v: 1, n: rows.length, keys, cols };
  },
  decode(e) {
    const rows = Array.from({ length: e.n }, () => ({}));
    e.keys.forEach((k, j) => {
      const col = e.cols[j]; let vals = null;
      if (col.t === "d") { const d = this.unrle(col.r); let acc = 0; vals = d.map((x, i) => (acc = i ? acc + x : x)); }
      else if (col.t === "s") vals = this.unrle(col.r).map((i) => (i < 0 ? null : col.dict[i]));
      else if (col.t === "r") vals = this.unrle(col.r);
      const miss = col.miss ? new Set(col.miss) : null;
      for (let i = 0; i < e.n; i++) if (!miss || !miss.has(i)) rows[i][k] = vals ? vals[i] : null;
    });
    return rows;
  },
};

const SHARED_META = ["tariffChanges", "provChanges", "branding", "defaults", "tariffChecks", "poolMeta", "poolPrices", "senderWsp"];
const skey = (id) => String(id).replace(/[^A-Za-z0-9_\-~:@+]/g, "_").slice(0, 150) || "x";
const fileKeys = (p) => new Set((p.sites || []).flatMap((s) => (s.files || []).map((f) => f.rowsRef && f.rowsRef.key).filter(Boolean)));
const RowsMem = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function retry(fn) { try { return await fn(); } catch (e) { if (e && e.code === "unavailable") { await sleep(300 + Math.random() * 700); return fn(); } throw e; } }
function dbErrText(e) {
  const c = e && e.code;
  if (c === "invalid_argument") return "the team workspace refused the change — you may have view-only access (ask for Contributor or Editor).";
  if (c === "quota_exceeded") return "the team workspace is full — delete old projects or files. " + (e.message || "");
  if (c === "resource_exhausted") return "too many changes at once — wait a moment and try again.";
  if (c === "revoked" || c === "not_granted") return "this page no longer has access to the team workspace — reload.";
  return (e && (e.message || e.code)) || String(e);
}

const Shared = {
  on: false, db: null, user: null, me: null, myName: "", canWrite: null, meta: {}, known: new Map(), big: new Set(), initialDocs: [], unsubs: [],
  async init() {
    try {
      const use = window.claude && window.claude.use; if (!use) return false;
      const db = await window.claude.use("db"); if (!db) return false;
      const snap = await retry(() => db.collection("projects").get());
      const ss = await retry(() => db.collection("settings").get());
      this.db = db; this.initialDocs = snap.docs;
      ss.docs.forEach((d) => { this.meta[d.id] = (d.data() || {}).v; });
      try { this.user = await window.claude.use("user"); } catch (e) { this.user = null; }
      if (this.user) { const me = await this.user.me(); this.me = me.id || null; this.myName = me.name || ""; try { this.canWrite = await this.user.can("data.write"); } catch (e) { this.canWrite = null; } }
      this.on = true; return true;
    } catch (e) { console.warn("Team workspace unavailable, using this browser only.", e); this.db = null; this.on = false; return false; }
  },
  /* chunked JSON values (usage rows, large project bodies, pool prices): header doc + chunk docs under it */
  async writeBlob(key, value) {
    const s = JSON.stringify(value); const ver = uid(); const parts = []; let pos = 0, size = 200000;
    while (pos < s.length) { let part = s.slice(pos, pos + size); while (new Blob([JSON.stringify({ part, ver, i: 99999 })]).size > 240000) { size = Math.floor(size * 0.6); part = s.slice(pos, pos + size); } parts.push(part); pos += part.length; }
    if (!parts.length) parts.push("");
    const head = this.db.doc(`blobs/${key}`); const old = await retry(() => head.get()); const oldN = old.exists ? (old.data().n || 0) : 0;
    for (let i = 0; i < parts.length; i++) await retry(() => this.db.doc(`blobs/${key}/c/${i}`).set({ part: parts[i], ver, i }));
    await retry(() => head.set({ n: parts.length, ver, len: s.length, at: new Date().toISOString(), by: this.me || "" }));
    for (let i = parts.length; i < oldN; i++) await retry(() => this.db.doc(`blobs/${key}/c/${i}`).delete());
  },
  async readBlob(key) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const h = await retry(() => this.db.doc(`blobs/${key}`).get()); if (!h.exists) return undefined;
      const { n, ver } = h.data(); const parts = [];
      for (let i = 0; i < n; i += 4) parts.push(...await Promise.all(Array.from({ length: Math.min(4, n - i) }, (_, j) => retry(() => this.db.doc(`blobs/${key}/c/${i + j}`).get()))));
      if (parts.every((p) => p.exists && p.data().ver === ver)) return JSON.parse(parts.map((p) => p.data().part).join(""));
      await sleep(500 + Math.random() * 800); // a teammate was writing it; read again
    }
    throw new Error("shared data changed while loading — try again.");
  },
  async deleteBlob(key) {
    const h = await retry(() => this.db.doc(`blobs/${key}`).get()); const n = h.exists ? (h.data().n || 0) : 0;
    await retry(() => this.db.doc(`blobs/${key}`).delete());
    for (let i = 0; i < n; i++) await retry(() => this.db.doc(`blobs/${key}/c/${i}`).delete());
  },
  /* projects */
  body(p) {
    const body = { ...p, sites: (p.sites || []).map((s) => ({ ...s, files: (s.files || []).map(({ rows, ...f }) => { for (const k of Object.keys(f)) if (k[0] === "_") delete f[k]; return f; }) })) };
    for (const k of Object.keys(body)) if (k[0] === "_") delete body[k];
    return body;
  },
  fromDoc(d) {
    // database documents arrive read-only; copy so files can take their rows when the project is opened
    if (d.body) return { ...JSON.parse(JSON.stringify(d.body)), _by: d.updatedBy || "" };
    return { id: d.id, name: d.name, location: d.location, status: d.status, updated: d.updated, demo: !!d.demo, notes: [], savings: [], sites: [], _stub: true, _nSites: d.nSites || 0, _by: d.updatedBy || "" };
  },
  allProjects() {
    return this.initialDocs.map((doc) => { const d = doc.data(); if (!d || !d.id) return null; const p = this.fromDoc(d); if (d.bodyBlob) this.big.add(d.id); attachRows(p); if (!p._stub) this.known.set(p.id, fileKeys(p)); return p; }).filter(Boolean);
  },
  async putProject(p) {
    // new usage files: claim a key now (synchronously, so the saved body references it), upload before the project doc
    const fresh = [];
    for (const s of p.sites || []) for (const f of s.files || []) if (Array.isArray(f.rows) && !f.rowsRef) { f.rowsRef = { key: "f_" + skey(f.id) + "_" + uid(), n: f.rows.length }; fresh.push(f); }
    const body = this.body(p); const keysNow = fileKeys(p); const before = this.known.get(p.id) || new Set();
    try {
      for (const f of fresh) { await this.writeBlob(f.rowsRef.key, RowCodec.encode(f.rows)); RowsMem.set(f.rowsRef.key, f.rows); LocalDB.putRows(f.rowsRef.key, f.rows); }
    } catch (e) { fresh.forEach((f) => delete f.rowsRef); throw e; }
    const sum = { id: p.id, name: p.name || "", location: p.location || "", status: p.status || "", updated: p.updated, updatedBy: this.me || "", nSites: (p.sites || []).length, demo: !!p.demo };
    const json = JSON.stringify(body); const ref = this.db.doc(`projects/${skey(p.id)}`);
    if (new Blob([json]).size < 200000) { await retry(() => ref.set({ ...sum, body })); if (this.big.has(p.id)) { this.big.delete(p.id); this.deleteBlob("p_" + skey(p.id)).catch(() => {}); } }
    else { await this.writeBlob("p_" + skey(p.id), body); await retry(() => ref.set({ ...sum, bodyBlob: true })); this.big.add(p.id); }
    p._by = this.me || "";
    this.known.set(p.id, keysNow);
    for (const k of before) if (!keysNow.has(k)) { this.deleteBlob(k).catch(() => {}); LocalDB.delRows(k); RowsMem.delete(k); }
  },
  async delProject(id) {
    let keys = this.known.get(id);
    if (!keys && this.big.has(id)) { try { const b = await this.readBlob("p_" + skey(id)); keys = b ? fileKeys(b) : null; } catch (e) { keys = null; } }
    await retry(() => this.db.doc(`projects/${skey(id)}`).delete());
    for (const k of keys || []) { this.deleteBlob(k).catch(() => {}); LocalDB.delRows(k); RowsMem.delete(k); }
    if (this.big.has(id)) { this.deleteBlob("p_" + skey(id)).catch(() => {}); this.big.delete(id); }
    this.known.delete(id);
  },
  /* settings shared by the team */
  async getMeta(k) { if (k === "poolPrices") { try { return (await this.readBlob("pool")) || null; } catch (e) { return null; } } return this.meta[k]; },
  async setMeta(k, v) {
    if (k === "poolPrices") { if (v && v.length) await this.writeBlob("pool", v); else await this.deleteBlob("pool"); return; }
    this.meta[k] = v === undefined ? null : JSON.parse(JSON.stringify(v));
    await retry(() => this.db.doc(`settings/${k}`).set({ v: this.meta[k], by: this.me || "", at: new Date().toISOString() }));
  },
};

const DB = {
  async open() { await LocalDB.open(); await Shared.init(); },
  all() { return Shared.on ? Promise.resolve(Shared.allProjects()) : LocalDB.all(); },
  put(p) { return Shared.on ? Shared.putProject(p) : LocalDB.put(p); },
  del(id) { return Shared.on ? Shared.delProject(id) : LocalDB.del(id); },
  getMeta(k) { return Shared.on && SHARED_META.includes(k) ? Shared.getMeta(k) : LocalDB.getMeta(k); },
  async setMeta(k, v) {
    if (!(Shared.on && SHARED_META.includes(k))) return LocalDB.setMeta(k, v);
    try { await Shared.setMeta(k, v); } catch (e) { toast("Not saved: " + dbErrText(e), "bad"); throw e; }
  },
};
const project = () => st.projects.find((p) => p.id === st.cur) || null;
async function saveProject(p) {
  p.updated = new Date().toISOString();
  try { await DB.put(p); } catch (e) { toast("Not saved to the team workspace: " + dbErrText(e), "bad"); throw e; }
}

/* ---------------------------------------------------------------- loading usage rows on demand */
function attachRows(p) { for (const s of p.sites || []) for (const f of s.files || []) if (!f.rows && f.rowsRef && RowsMem.has(f.rowsRef.key)) f.rows = RowsMem.get(f.rowsRef.key); }
const needsLoad = (p) => !!p && (p._stub || (p.sites || []).some((s) => (s.files || []).some((f) => !f.rows && f.rowsRef)));
async function ensureLoaded(p) {
  if (p._stub && Shared.on) {
    const body = await Shared.readBlob("p_" + skey(p.id));
    if (body) { const by = p._by; for (const k of Object.keys(p)) delete p[k]; Object.assign(p, body, { _by: by }); Shared.known.set(p.id, fileKeys(p)); }
  }
  attachRows(p);
  for (const s of p.sites || []) for (const f of s.files || []) {
    if (f.rows || !f.rowsRef) continue;
    const k = f.rowsRef.key; let rows = RowsMem.get(k) || await LocalDB.getRows(k);
    if (!rows) {
      const enc = Shared.on ? await Shared.readBlob(k) : undefined;
      if (enc === undefined) { f.rows = []; f._missing = true; toast(`Usage data for ${f.name} is missing from the team workspace — upload it again.`, "bad"); continue; }
      rows = RowCodec.decode(enc); LocalDB.putRows(k, rows);
    }
    RowsMem.set(k, rows); f.rows = rows;
  }
}
async function openProject(id, tab = "dashboard") {
  const p = st.projects.find((x) => x.id === id); if (!p) return;
  if (needsLoad(p)) {
    $("#main").innerHTML = `<div class="panel"><h2>Loading ${esc(p.name)}…</h2><p class="fine">Fetching usage data from the team workspace.</p></div>`;
    try { await ensureLoaded(p); } catch (e) { toast("Could not load this project: " + dbErrText(e), "bad"); st.tab = "projects"; render(); return; }
  }
  st.cur = id; st.tab = tab; st.res = null; st.siteSel = 0; st.oppSel = null; render();
}

/* ---------------------------------------------------------------- live sync with teammates */
const Sync = { dirty: false, bannerMsg: "" };
document.addEventListener("input", (e) => { if (e.target && e.target.closest && e.target.closest("#main")) Sync.dirty = true; }, true);
function editingNow() { const a = document.activeElement; return Sync.dirty || !!(a && a.closest && a.closest("#main") && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== "checkbox" && a.type !== "file"); }
function refreshView(msg) {
  if (editingNow()) { const sb = $("#syncbar"); if (sb) { $("#syncmsg").textContent = (msg || "A teammate made changes.") + " Your unsaved typing is kept until you choose to refresh."; sb.hidden = false; } return; }
  render(); if (msg) toast(msg);
}
const Names = { map: new Map(), want: new Set(), timer: null };
function nameOf(id) {
  if (!id) return ""; if (id === Shared.me) return "you";
  if (Names.map.has(id)) return Names.map.get(id) || "a teammate";
  Names.want.add(id); clearTimeout(Names.timer);
  Names.timer = setTimeout(async () => {
    const ids = [...Names.want]; Names.want.clear(); if (!Shared.user) return;
    try { const ps = await Shared.user.profiles(ids); ids.forEach((i) => Names.map.set(i, (ps[i] && ps[i].name) || "")); if (ids.some((i) => Names.map.get(i)) && !editingNow()) render(); } catch (e) { /* names are cosmetic */ }
  }, 50);
  return "a teammate";
}
function applySetting(k, v) {
  if (k === "poolPrices") return false;
  if (JSON.stringify(v ?? null) === JSON.stringify(Shared.meta[k] ?? null)) return false;
  Shared.meta[k] = v ?? null;
  if (k === "branding") st.branding = v || { ...BRAND0 };
  else if (k === "defaults") st.defaults = v || {};
  else if (k === "tariffChecks") st.tariffChecks = v || {};
  else if (k === "tariffChanges") {
    const had = new Set(st.tariffChanges.filter((c) => c.status === "approved").map((c) => c.id)); st.tariffChanges = JSON.parse(JSON.stringify(v || []));
    st.tariffChanges.filter((c) => c.status === "approved" && !had.has(c.id)).forEach((c) => { try { applyTariffChange(c); } catch (e) { console.warn(e); } });
  } else if (k === "provChanges") {
    const had = new Set(st.provChanges.filter((c) => c.status === "approved").map((c) => c.id)); st.provChanges = JSON.parse(JSON.stringify(v || []));
    st.provChanges.filter((c) => c.status === "approved" && !had.has(c.id)).forEach((c) => { try { Core.applyProviderChange(c.prov, { table: c.table, rc: c.rc, field: c.field, value: c.value, from: c.from, reviewer: c.reviewer, src: c.src }); } catch (e) { console.warn(e); } });
  } else if (k === "poolMeta") {
    st.poolMeta = v || null;
    Shared.getMeta("poolPrices").then((pp) => { Core.setPoolPrices(pp && pp.length ? new Map(pp) : null); st.res = null; refreshView(); });
  }
  st.res = null; return true;
}
function startSync() {
  if (!Shared.on) return;
  const onErr = (e) => console.warn("Team workspace sync stopped:", e);
  Shared.unsubs.push(Shared.db.collection("projects").onSnapshot(async (snap) => {
    let curChanged = null, listChanged = false;
    for (const ch of snap.docChanges()) {
      const d = ch.doc.data() || {}; const id = d.id;
      if (ch.type === "removed") {
        const gone = st.projects.find((x) => x.id === id) || { name: "A project" };
        if (!id || !st.projects.some((x) => x.id === id)) continue;
        st.projects = st.projects.filter((x) => x.id !== id); Shared.known.delete(id); listChanged = true;
        if (st.cur === id) { st.cur = null; st.tab = "projects"; curChanged = `${gone.name} was deleted by a teammate.`; }
        continue;
      }
      if (!id) continue;
      const mine = st.projects.find((x) => x.id === id);
      if (mine && mine.updated === d.updated) { mine._by = d.updatedBy || mine._by; continue; } // our own save echoing back
      if (mine && d.updated && mine.updated && d.updated < mine.updated) continue; // older than what we hold
      const fresh = Shared.fromDoc(d); if (d.bodyBlob) Shared.big.add(id); else Shared.big.delete(id);
      if (mine) { for (const k of Object.keys(mine)) delete mine[k]; Object.assign(mine, fresh); } else st.projects.push(fresh);
      const p = mine || fresh; attachRows(p); if (!p._stub) Shared.known.set(id, fileKeys(p));
      listChanged = true;
      if (st.cur === id) { curChanged = `${nameOf(d.updatedBy)} updated ${p.name}.`.replace(/^a teammate/, "A teammate"); st.res = null; }
    }
    if (curChanged && st.cur) { const p = project(); if (p && needsLoad(p)) { try { await ensureLoaded(p); } catch (e) { toast("Could not load the latest usage data: " + dbErrText(e), "bad"); } } st.res = null; }
    if (curChanged) refreshView(curChanged); else if (listChanged && st.tab === "projects") refreshView();
  }, onErr));
  Shared.unsubs.push(Shared.db.collection("settings").onSnapshot((snap) => {
    let changed = false; for (const ch of snap.docChanges()) { const v = ch.type === "removed" ? null : (ch.doc.data() || {}).v; if (applySetting(ch.doc.id, v)) changed = true; }
    if (changed) refreshView();
  }, onErr));
  Shared.unsubs.push(Shared.db.collection("ideas").onSnapshot((snap) => {
    st.ideas = snap.docs.map((d) => ({ id: d.id, ...d.data() })); if (st.tab === "team") refreshView();
  }, onErr));
}

/* ---------------------------------------------------------------- toasts */
function toast(msg, kind = "ok") {
  const t = document.createElement("div"); t.className = `toast ${kind}`; t.textContent = msg; $("#toasts").appendChild(t);
  setTimeout(() => t.remove(), 4200);
}

/* ---------------------------------------------------------------- demo data */
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function demoTables() {
  const r = rng(20261016); const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const pad = (n) => String(n).padStart(2, "0");
  const foods = [["Customer:", "Synthetic Foods Ltd (SYNTHETIC TEST DATA)"], [], ["Site ID", "Meter ID", "Interval Start", "kWh", "kVARh"]];
  const t0 = Core.localToUTC(Date.UTC(2024, 9, 1), 0), t1 = Core.localToUTC(Date.UTC(2026, 9, 1), 0);
  const evS = Core.localToUTC(Date.UTC(2026, 0, 14, 9), 0), evE = evS + 30 * 60000;
  for (let u = t0; u < t1; u += 15 * 60000) {
    const l = Core.utcToLocal(u); const d = new Date(l); const h = d.getUTCHours() + d.getUTCMinutes() / 60; const wd = (d.getUTCDay() + 6) % 7;
    const doy = Math.floor((l - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5) + 1; const season = 1 + 0.12 * Math.cos((doy - 15) / 365 * 2 * Math.PI);
    const work = wd < 5 && h >= 7 && h < 18 ? 1 : 0; const ramp = Math.max(0, Math.min(h - 6.5, 18.5 - h, 1));
    let kw = 30 * season + work * ramp * (50 + 8 * season) + (wd === 5 && h >= 8 && h < 13 ? 25 : 0) + gauss() * 3;
    if (work && r() < 0.02) kw += 5 + r() * 13;
    if (u >= evS && u < evE) kw = 152;
    kw = Math.max(kw, 5); const pf = Math.min(0.95, Math.max(0.8, 0.86 + gauss() * 0.01));
    const kwh = kw / 4;
    foods.push(["0031000123456", "M-77881", `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`, +kwh.toFixed(3), +(kwh * Math.tan(Math.acos(pf))).toFixed(3)]);
  }
  const maple = [["Site ID", "Start Date", "End Date", "Days", "kWh", "Demand (kW)", "Demand (kVA)", "Power Factor"]];
  const mk = [6600, 6200, 5400, 4500, 4100, 4400, 4900, 4800, 4200, 4600, 5300, 6400], mw = [41, 40, 37, 33, 31, 38, 42, 41, 33, 32, 36, 40];
  let s = Date.UTC(2024, 9, 4);
  for (let i = 0; i < 24; i++) {
    const days = 29 + Math.floor(r() * 4); const e = s + days * 864e5; const m = new Date(s + 15 * 864e5).getUTCMonth();
    const kw = mw[m] * (0.96 + r() * 0.08), pf = 0.9 + r() * 0.04;
    maple.push(["0031000654321", new Date(s).toISOString().slice(0, 10), new Date(e).toISOString().slice(0, 10), days,
      +(mk[m] * days / 30.4 * (0.97 + r() * 0.06)).toFixed(1), +kw.toFixed(2), +(kw / pf).toFixed(2), +(pf * 100).toFixed(1)]);
    s = e;
  }
  const shop = [["Site ID", "Date", ...Array.from({ length: 24 }, (_, i) => pad(i + 1))]];
  for (let d = Date.UTC(2025, 6, 1); d <= Date.UTC(2026, 8, 30); d += 864e5) {
    const open = new Date(d).getUTCDay() !== 0; const row = ["0031000999000", new Date(d).toISOString().slice(0, 10)];
    for (let he = 1; he <= 24; he++) { const h = he - 1; row.push(+Math.max(2.2 + (open && h >= 9 && h < 18 ? 4.5 : 0) + gauss() * 0.2, 0.3).toFixed(3)); }
    shop.push(row);
  }
  const garage = [["Site ID", "Read Date", "kWh"]];
  for (let i = 0; i < 15; i++) garage.push(["FA-55512", new Date(Date.UTC(2025, 7, 12) + i * 30 * 864e5).toISOString().slice(0, 10), Math.round(2600 + r() * 1600)]);
  return { foods, maple, shop, garage };
}
function fileFrom(name, res) {
  return { id: uid(), name, uploaded: new Date().toISOString(), dataType: res.dataType, interval: res.interval || null, conv: res.conv || "", label: res.label || res.endConvention || "",
    layout: res.layout, start: res.start, end: res.end, totalKwh: res.totalKwh, issues: Core.validate(res), mapping: res.mapping, siteIds: res.siteIds, meterIds: res.meterIds, rows: res.rows,
    huf: res.huf || null, meta: res.meta || {}, meterType: res.meterType || "" };
}
function blankSite(name, wsp) {
  return { id: uid(), name, wsp, rate: "", rateSource: "unknown", siteCode: "", meterId: "", address: "", voltage: "unknown", contract: null, primaryPre2009: false,
    inCalgary: wsp === "ENMAX Power", retailer: "", retailType: "", retailRate: null, retailAdmin: null, lafPct: null, lafEnergy: null, gst: false, pf: null, share: null,
    priorPeak: null, priorPeakKva: null, demandConfirmed: false, hours: "", equipment: "", der: "", notes: "", files: [], invoices: [] };
}
async function createDemo() {
  const t = demoTables();
  const p = { id: uid(), name: "Synthetic Demo Holdings Ltd (TEST DATA)", location: "Calgary, AB", contact: "", status: "Internal review", created: new Date().toISOString(), demo: true, notes: [], savings: [], sites: [] };
  const add = (name, wsp, extra, fname, table) => { const s = Object.assign(blankSite(name, wsp), extra); s.files.push(fileFrom(fname, Core.importRows([table]))); p.sites.push(s); };
  add("Foods plant (SYNTHETIC)", "ENMAX Power", { rate: "D310", rateSource: "user_entered", voltage: "secondary", siteCode: "0031000123456" }, "synthetic_foods_interval_15min.csv", t.foods);
  add("Maple office (SYNTHETIC)", "ENMAX Power", { rate: "D300", rateSource: "user_entered", voltage: "secondary" }, "maple_office_billing.xlsx", t.maple);
  add("Prairie shop (SYNTHETIC)", "ENMAX Power", { rate: "D200", rateSource: "user_entered", voltage: "secondary" }, "prairie_shop_wide_hourly.csv", t.shop);
  add("County garage (SYNTHETIC)", "FortisAlberta", { inCalgary: false, rate: "41", rateSource: "user_entered", municipalApplies: false }, "county_garage_cumulative.csv", t.garage);
  st.projects.push(p); await saveProject(p); return p;
}

/* ---------------------------------------------------------------- analysis */
function analysisKey(p) { return p.id + "|" + p.updated + "|" + JSON.stringify(st.opts, (k, v) => k === "hourly" ? (v ? "hourly" : null) : v) + "|" + st.tariffChanges.length + "|" + JSON.stringify(st.defaults) + "|" + (st.poolMeta ? st.poolMeta.n : 0) + "|" + st.provChanges.filter((c) => c.status === "approved").length; }
function runAnalysis(force) {
  const p = project(); if (!p) return null;
  const k = analysisKey(p);
  if (!force && st.res && st.resKey === k) return st.res;
  const o = st.opts;
  st.res = Core.analyzeCompany(p, { rateDate: o.rateDate, pfCost: o.pfCost, contractProposed: o.contractProposed, battery: o.battery, solar: o.solar, solarDesigns: o.solarDesigns || [], placement: o.placement || null, defaults: defaultsOn() });
  st.res.opts.share = o.share; st.resKey = k; return st.res;
}

/* ---------------------------------------------------------------- charts */
const charts = new Map();
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
/** Render a chart (Chart.js-style config subset) as inline SVG via Kit.chart — no external library. */
function toSpec(cfg) {
  const ds = cfg.data.datasets || [], o = cfg.options || {}, pl = o.plugins || {};
  const stacked = ds.some((d) => d.stack) || !!(o.scales && o.scales.x && o.scales.x.stacked);
  return { kind: o.indexAxis === "y" ? "hbar" : cfg.type, labels: cfg.data.labels, stacked, title: pl.title && pl.title.text, legend: !(pl.legend && pl.legend.display === false) && ds.length > 1,
    series: ds.map((d) => ({ name: d.label, values: d.data, color: Array.isArray(d.backgroundColor) ? d.backgroundColor[0] : (d.borderColor || d.backgroundColor),
      colors: Array.isArray(d.backgroundColor) ? d.backgroundColor : null, kind: d.type || (cfg.type === "line" ? "line" : "bar"), dash: !!d.borderDash, fill: d.fill ? d.backgroundColor : null, noDots: d.pointRadius === 0, width: d.borderWidth })) };
}
function chart(id, cfg) {
  const el = document.getElementById(id); if (!el || typeof Kit === "undefined") return null;
  el.innerHTML = Kit.chart({ ...toSpec(cfg), colors: { ink: css("--ink"), muted: css("--muted"), grid: css("--line") } });
  return el;
}
const C1 = () => css("--chart-1"), C2 = () => css("--chart-2"), C3 = () => css("--chart-3"), C4 = () => css("--chart-4");

/* ---------------------------------------------------------------- render root */
function render() {
  const p = project();
  $("#projname").textContent = p ? p.name : "No project open";
  $("#projmeta").textContent = p ? `${p.location || ""} · ${p.status}` : "";
  $$(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === st.tab ? "true" : "false"));
  const main = $("#main");
  Sync.dirty = false; const sb = $("#syncbar"); if (sb) sb.hidden = true;
  charts.clear();
  try {
    let wanted = null; if (!p && !["projects", "whatsnew", "tariffs", "settings", "team"].includes(st.tab)) { wanted = st.tab; st.tab = "projects"; $$(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === "projects" ? "true" : "false")); }
    const ty = p ? atype(p) : "pre", nbOnly = () => `<div class="panel"><h2>New build assessment</h2><p>New build results — utility costs as built, with solar, battery and EV charging, and the NOI and value view — are on the Setup &amp; data tab.</p><button class="primary" data-act="tab" data-tab="setup">Go to Setup &amp; data</button></div>`;
    const setupV = () => ty === "newbuild" ? vNewBuild() : ty === "retrofit" ? vRetrofit() + vSetup() : vSetup();
    const V = { projects: vProjects, setup: setupV, analyze: vAnalyze, dashboard: vDashboard, strategy: vStrategy, scenarios: vScenarios, reports: vReports, notes: vNotes, tariffs: vTariffs, settings: vSettings, team: vTeam, whatsnew: vWhatsNew };
    if (ty === "newbuild") for (const k of ["analyze", "dashboard", "strategy", "scenarios", "reports"]) V[k] = nbOnly;
    if (ty === "newbuild") V.reports = () => nbOnly() + nbOutPanel(p) + `<div class="panel"><h3>Building summary — ${esc(p.name)}</h3><p>Excel workbook of this building at a glance: size, type, electrical makeup, loads and costs, with the monthly table, solar sizes, the retail-rate working, incentives (BC projects), notes and sources. It uses the values last saved on Setup &amp; data.</p><button class="primary" data-act="exp_s" style="align-self:flex-start">Download building summary for ${esc(p.name)} (.xlsx)</button></div>`;
    main.innerHTML = (wanted ? `<div class="panel notice-panel" role="status"><h2>Open a project first</h2><p>That tab shows one customer's analysis, so it needs a project. Click <b>Load synthetic demo project</b> below to try the tool with made-up data, or <b>New</b> to start a real customer.</p></div>` : "") + (V[st.tab] || vProjects)();
    if (!(ty === "newbuild" && ["setup", "analyze", "dashboard", "strategy", "scenarios", "reports"].includes(st.tab))) after[st.tab] && after[st.tab]();
  } catch (e) {
    console.error(e); main.innerHTML = `<div class="panel error-panel"><h2>Something went wrong</h2><p>${esc(e.message)}</p></div>`;
  }
}
const after = {};

/* ---------------------------------------------------------------- development (kept apart from the analysis tabs)
   Build history, who did what, time spent and open questions. Nothing here feeds a calculation.
   When you change the analyzer (yourself or through Claude): add a line to DEV_STAGES (newest first)
   with the person's name, and update WHATSNEW_DATE. Bugs and ideas go on the Team tab. */
const WHATSNEW_DATE = "Dec 23, 2026";
/* Change log: one entry per change to the analyzer, newest first. date (YYYY-MM-DD), who, area, what changed, and how it was tested
   (regression baseline / demo bill lock / real files). Milestones still go in DEV_STAGES below. */
const CHANGELOG = [
  { date: "2026-12-23", who: "Felix (with Claude)", area: "Strategy / field playbook", what: "The playbook now says what the rules actually allow. Official documents of ENMAX, FortisAlberta, EPCOR, ATCO Electric and the AUC were read; each lever shows the rule of the site's own WSP with its clause. Findings: removing a low-use meter is free in the ENMAX and EPCOR fee schedules, but an unrecovered-investment or exit charge may apply (ask in writing first); seasonal de-energizing does not stop fixed charges at ENMAX, FortisAlberta or ATCO; no WSP resets a ratchet on request (narrow waivers with a 90-day limit, or a paid contract-demand reduction), so the ratchet game plan was rewritten; billing errors are corrected back 24 months (ENMAX), 8 years for overcharges (FortisAlberta, EPCOR) or with no stated limit (ATCO); a cheaper rate not requested is not refunded for the past. New lever: invoice doesn't match the tariff (from the invoice reconciliation; over-billed flagged lines only, with the WSP's look-back limit). Rate-change items carry the WSP's rate-change rule. No figures changed.", test: "930 plan checks pass (24 new: rules carried per WSP with clauses, none borrowed for a WSP without rules, internal only, billing-error lever counts only over-billed lines and stays silent within tolerance). Demo bills identical; 16 wording values changed against step4e, saved as step4f." },
  { date: "2026-12-23", who: "Claude (source check, asked by Felix)", area: "Tariffs / ENMAX 2027", what: "The AUC published ENMAX's 2027 interim rate schedule (AUC Decision 31049-D01-2026, Dec 10, 2026; rates in effect Jan 1, 2027) and the Q1 2027 quarterly TAC rider (AUC Disposition 31243-D01-2026). Added as new dated rows from Jan 1, 2027; 2026 rows now end Dec 31, 2026, so bills before 2027 are unchanged. Examples, D300: service $9.644493 to $9.678165/day; transmission demand $0.271085 to $0.247893/kVA/day; transmission variable $0.009237 to $0.008395/kWh. D200 transmission variable $0.031577 to $0.038813/kWh. Balancing Pool rider $0.001290 to $0.003500/kWh (page footer says 'Refund Rider', price printed as a charge; applied as printed, like 2026). 2027 TAC deferral riders D200 $0.002022, D300 $0.003252, D310 $0.000546, D410 $0.001171/kWh; Q1 2027 quarterly riders D200 $0.000861, D300 $0.000883, D310 $0.000909, D410 $0.000906/kWh. Rule text unchanged (90%/365-day ratchet, 150 kVA, 5,000 kWh, 8 a.m. to 9 p.m. weekday on-peak). Rates are interim.", test: "906 plan checks pass (4 new: no overlapping rate rows anywhere in the tariff data; 2026 vs 2027 ENMAX values picked by date; every new row has its source). Demo bills identical (all before 2027); baseline unchanged." },
  { date: "2026-12-18", who: "Felix (with Claude)", area: "Strategy / field playbook", what: "New: possible opportunities off the books, each with a game plan (who to call, what to ask). Felix: successful business is sometimes off the books, and onBuild finds options the analyzer ruled out (a low-use meter removed for a small fee or free; a contract end date treated as a wall). Five levers, detected from data the tool already has: low-use meter (multi-site accounts, under 5% of the largest site; at stake = its delivery charges, fixed part shown), site not on the retail contract, contract volume far from actual use (outside the printed band, or 25% off), contract running more than 12 months (ask before it ends), billed demand set by an old peak (at stake = the ratchet premium from the tariff engine). Each shows its source and status (unconfirmed until a deal confirms it). Never added to the plan totals; internal view, internal report and plan text only.", test: "902 plan checks pass (14 new: each lever detected and left silent where it should be, numbers equal the engine's, nothing in the customer view or report, totals unchanged). Demo bills identical; only the new playbook section changed against the baseline." },
  { date: "2026-12-18", who: "Felix (with Claude)", area: "Tariffs / Calgary LAF; Strategy / financing", what: "Out-of-date 'not verified' wording removed. Calgary LAF: re-read calgary.ca/LAF on 2026-12-18; from Jan 1, 2025 the City sets a flat $0.015507 per kWh (AUC-approved for 2025 and 2026, capped at 20% of distribution tariff charges), the rate the tool already applied. The 2024 ENMAX LAF reference (11.11% formula) now ends 2024-12-31 and says it is superseded; the missing-info line now asks for an invoice only to confirm the LAF actually billed. No rate value changed. Financing option: no longer says 'Phase 3'; it says Solar YYC has no financing product of its own and points to the onBuild quotes in the plan.", test: "888 plan checks pass; demo bills identical; only wording changed against the step 4 baseline." },
  { date: "2026-12-18", who: "Felix (with Claude)", area: "Projects", what: "On a page with an empty team workspace, clicking an analysis tab with no project open did nothing, so the tabs looked broken. It now says to open a project first and points to Load synthetic demo project and New.", test: "Simulated empty team workspace: tab click shows the message; after loading the demo every tab opens; plan checks unchanged." },
  { date: "2026-12-18", who: "Felix (with Claude)", area: "Strategy / payment routes (step 4)", what: "Solar YYC has no PPA of its own; onBuild prices each deal. The site editor now has a 'Solar financing quotes from onBuild' group for both structures: 50/50 shared ownership and onBuild owns 100% (cost, customer cash, tax credit back, customer earnings to and after ownership, year ownership passes, IRRs, date, reference). An entered quote is shown exactly as entered, with the gap to our solar cost. Without one, 50/50 shows onBuild's Nov 17 example scaled to the site's cost and marked as a placeholder; onBuild owns 100% shows 'no onBuild quote for this site yet' and no invented figures. Our own model stays as a cross-check under each quote. Customer wording: 'through our financing partner, who owns the system' instead of 'PPA or shared savings'. Partner figures stay out of the customer view and report.", test: "888 plan checks pass. Only route and goal wording changed against the step 4 baseline; demo bills identical; page loads with no errors; no customer names in the page." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Strategy / payment routes (step 4)", what: "Solar measures get a third payment route, partner co-ownership 50/50, shown in the internal view only. Two parts. (1) The partner's offer as quoted (Nov 17 2026: $175,000 array, 65% loan-to-value, $30,000 cash in and $15,000 tax credit back per side, about $109,300 each in years 1–15, $221,500 to the customer in years 16–25, IRR about 28% / 25%), scaled to each site's own solar cost, with two checks: its tax credit line is 17% of cost against the 30% credit, and years 16–25 assume Solar Club rates hold. (2) Our own model on the plan's own solar value, and again on Solar Club rates where the site qualifies: purchase IRR; 50/50 co-ownership (each pays half and earns half for 15 years, then the customer owns it); and partner-buys-all, solving how much of the solar value the customer can keep while the partner still earns 25%. Credit, CCA, tax rate and escalation from 02 Method and defaults. A loan is modelled only once a rate and term are entered. Solar Club rates re-confirmed on solarclub.ca (HI 40.00¢, LO 5.45¢, variable market + 0.67¢, 3% cash back on the HI rate, under 150 kW on a bidirectional cumulative meter); the internal view now lists outside figures due for a re-check.", test: "Purchase IRR equals the solar finance IRR; the solved customer share gives the partner exactly its target; the offer reproduces as quoted at $175,000; partner figures never in the customer view or report. 886 plan checks pass." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Reports / plan", what: "Two new reports on the Reports tab, built from the same plan as the Strategy tab (same goal): a customer plan report and an internal one. Brand colours only, system fonts, print to PDF from the browser. Customer: summary with bill today, with the plan and the saving; a table of sites with what each rests on; no-cost changes; equipment that pays (cost and payback); what doesn't pay and why; how we'd do it (in the plan's order, no invented durations); what we need next; and how to read MEASURED / CALCULATED / ASSUMED. Internal: the same, plus confidence, risks and approvals on each measure and an appendix with the overlap check, open items, battery and solar sizing, sector defaults, six-tool coverage and the rules. The earlier proposal and technical report are still there, unchanged.", test: "872 plan checks pass, including on the private case: brand colours only, no external links, no internal text and every dollar figure labelled in the customer report, figures equal to the plan, contract-only plan shows no bill, names escaped." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Strategy / screening", what: "The 'not screened yet' line for carport, ground mount, geothermal and CHP is replaced by one line each per site, with no saving claimed. Carport or ground mount: worth comparing only if the roof can't hold the plan's solar size or won't last the 25-year solar term; shows the roof age when entered; needs the roof area or a design and the roof's condition. Geothermal: not screened; needs 12 months of gas bills and the heating and cooling equipment list for a partner study. CHP: the existing screening when there is one; otherwise the actual reason (no 15-minute data, no verified tariff, or an overnight base load below the smallest unit, shown as MEASURED). Internal view only.", test: "648 plan checks pass; demo bills identical; only tool 4 coverage lines changed (demo and private case)." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Strategy / EV charging", what: "Planned EV chargers can be entered on a site (number, kW each, kWh a day for all chargers, charging window, weekdays or every day). The plan adds that load to the site's 15-minute data, after its other measures, and runs the bills twice. Unmanaged: every charger at full power from the start of the window until the day's energy is in. Load-managed: the same energy kept under the month's existing highest demand. The difference is what load management is worth, shown in both views and labelled ASSUMED (the charging pattern is a model). Internal view: a warning when unmanaged charging would push an ENMAX site above 150 kVA and end D300 eligibility. The operations tool now says whether EV charging was evaluated, and recommends import/export monitoring alongside solar or a battery, with no saving claimed for it.", test: "Planned chargers change no saving or group. Load-managed charging keeps the peak; value = unmanaged − managed. 629 plan checks pass; demo bills identical; only operations coverage wording changed for the demo." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Solar / starter size", what: "On sites with 15-minute data, the assumed starter solar system is now matched to the site's own load instead of 30% of yearly use. Sizes are stepped in 5% of the size that would cover yearly use, up to the 150 kW AC line, and the starter is the largest size at which at least half of each added kWh is still used on site (PROPOSAL, to confirm). Above that, most extra production would be exported, where it earns only the energy price. Monthly-data sites keep the 30% placeholder and say why. The internal view shows the load match table. The production shape is the team yields on a clear-sky day, so the on-site share is ASSUMED.", test: "Only solar values changed (demo plant 126→194 kW, Prairie 10→15.5 kW; with a retail price both pay back faster after tax: 6.1→6.0 and 8.9→7.5 years). Energy balance, threshold and 150 kW AC limit tested. 615 plan checks pass; demo bills identical." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Privacy", what: "Six past solar jobs in the solar yield reference and the quote cost curve were listed by customer name, with quote file names. They are now Solar YYC jobs J1 to J6; the key is kept outside the page. The build now refuses the page if any of those names returns.", test: "No value changed; build privacy guard passes." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Strategy / battery", what: "Battery sizing with a break-even price (no battery price on file yet, decided by Felix). On 15-minute data, the battery is sized on the load the plan leaves after its other measures (scheduling the spikes, the rate change, power factor, solar), so it is never credited with peaks those already remove. Four shave sizes are screened (5, 10, 20 and 30% of the highest monthly peak). Each gets battery kW and kWh for the worst day of the year, the saving it adds to the plan under the realistic controller, and the highest installed price that pays back in 10 years, in total and per kWh. Everything is labelled ASSUMED, because the 88% efficiency and the 10–95% charge window are simulator defaults. An unpriced battery is never placed as paying: it is 'not placed yet' (internal) when it adds $100 a year or more, otherwise 'doesn't pay' with the reason. Changed: the old line 'scheduling removes the same peaks for free' was replaced where a battery still adds to the plan after scheduling. A rate without a demand charge now says so.", test: "Each sized battery, run with perfect foresight on the same load, reaches its stated shave in every month. 599 plan checks pass. Combined savings and demo bills unchanged." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Strategy / missing inputs", what: "The plan now says what each site's figures rest on: 15-minute meter data, a cumulative-meter HUF, monthly bills, the retail contract only, or nothing yet. The internal view lists what each kind of input can't check and the document that would. A project with only a retail contract shows what the contract states (end date, early termination fee, volume band, energy price, each labelled MEASURED) and asks for the usage history; it never shows a saving. Fixed: a site with no usage data was reported as 'rate class checked'; it is now listed as not checked and named in the headline as not included yet.", test: "577 plan checks pass (183 new). Engine and bills unchanged: 0 existing values moved; 1,762 demo bill lines identical." },
  { date: "2026-12-17", who: "Felix (with Claude)", area: "Strategy / sector defaults", what: "Eight customer types in the profile (manufacturing, warehousing, food and beverage, property portfolio, dealership, recreation, municipality, housing provider), plus matching facility types. Rule decided by Felix: sector defaults carry no numbers. A sector sets which tools to chase first, what to check (internal view) and what to ask the customer for (the next step). A site's facility type overrides the customer type. It never changes a saving, a group or a confidence level.", test: "A test confirms the sector text holds no digits and that a sector leaves every saving and group unchanged." },
  { date: "2026-12-16", who: "Felix (with Claude)", area: "Strategy / goals", what: "Six customer goals on the plan, stored in the customer profile (default: pay less for power). A goal never changes which group a measure is in or what it saves. It sets the order inside each group, adds one figure per measure and writes the headline. Costs we can budget: drop in the highest monthly bill. Improve the site without capital: $0 upfront for paperwork and operating changes and for equipment through a PPA or shared savings (that saving is shared). Keep the operation running: whether a measure changes how the site runs. Add load without a bigger service: drop in the year's highest demand. Emissions: t CO2e a year avoided at the 02 Method grid factor (a prevented spike moves load and doesn't count). Figures come from the stack's bill periods, so they add up per site. Each goal names the documents it still needs (service size, critical loads, emissions target).", test: "Plan checks (394), for every goal: same groups and saving as the default, every figure labelled, order follows the goal, highest-bill and peak drops add up to the site totals, no internal material in the customer view. Existing plan and engine values unchanged; demo bills identical; page loads with no errors." },
  { date: "2026-12-16", who: "Felix", area: "Strategy / the plan", what: "Rule decided: equipment 'pays for itself' when it pays back within 10 years after the tax credit and CCA (solar, 02 Method and defaults), and within its life. Equipment without a tax model in the analyzer (power factor, battery) stays on simple payback. An owner that can't use the credit (non-profit, municipality) is judged on simple payback. If the owner's tax status isn't confirmed, confidence drops and the tax status is asked for.", test: "Demo with a $0.09/kWh energy price: the Foods plant and Prairie shop starter solar move to 'pays' (6.1 and 8.9 years after tax); the County garage stays in 'doesn't pay' (12.9 years). Baselines without an energy price: only the rule text changed. Plan checks pass." },
  { date: "2026-12-16", who: "Felix (with Claude)", area: "Strategy / the plan", what: "New plan on the Strategy tab, with a customer view and an internal view. Three groups in order: changes that cost nothing, equipment that pays for itself (by payback), equipment that doesn't pay (one-line reason each). 'Nothing needs fixing' is said plainly, naming only the checks that actually ran. Equipment is judged on what it adds inside the plan; with no price yet it shows the most it can cost and still pay. The combined bill comes from the stack, so the lines add up to the total. A rate change stays only if it still adds once the other measures are in. Each measure shows its payment route; solar shows the tax credit, CCA, carbon credits and Solar Club, with the retail exit fee as a cost line. Every number is labelled MEASURED, CALCULATED or ASSUMED. Confidence drops for each missing input and names the document that fixes it (internal view only). Solar isn't judged until a retail energy price is on file. 'Pays' = payback within 10 years and within the equipment life (first proposal).", test: "New plan checks (185): group rules and order, lines add up to the combined total, combined no more than the standalone sum, every number labelled, no internal material in the customer view, all six tools covered on every site, a 'nothing' case. Engine baselines unchanged (0 of 41,503 values); 1,762 demo bill lines identical; page loads with no errors." },
  { date: "2026-12-16", who: "Felix (with Claude)", area: "Strategy / combined measures", what: "The stacked combination valued peak prevention at its first-year figure: it kept the WSP-dated earlier spikes in the ratchet, while the measure on its own removes them. Both now use the same rule. A first-year combined figure is shown separately.", test: "Real ENMAX D310 file (case R1): 'Best combined' on the Strategy tab moves up because the peaks are now valued at their full saving; the first-year figure equals the old one. Demo unchanged (no WSP-dated spikes)." },
  { date: "2026-12-16", who: "Felix (with Claude)", area: "Privacy", what: "Real customer names, quote file names and site details removed from the page; real runs are now referred to by case code (case A, B, C, R1, Q1). The build refuses to write the page if a real customer name, site ID, file name or HUF record would be in it.", test: "Build guard tested with a planted site ID (refused). Demo and real-file baselines unchanged; page loads with no errors." },
  { date: "2026-12-16", who: "Felix (with Claude)", area: "Development", what: "Added this change log.", test: "No calculation affected." },
  { date: "2026-12-16", who: "Felix (with Claude)", area: "Rate review / demand", what: "D310 → D300 rate review now lists every peak above 150 kVA (from the data and from the WSP's dated records), the date until which the D310 test was met, and that the saving depends on preventing further peaks above 150 kVA. Opportunity details show Watch out for, Notes and Risk.", test: "Demo bills unchanged (1,762 lines). Text-only changes on the demo." },
  { date: "2026-12-16", who: "Felix (with Claude)", area: "Demand / isolated peaks", what: "Peak events: the normal level is now the month's 4th-highest daily peak, and an event is a day more than 25% and 5 kVA above it (up to 3 days). The old test against the 2nd-highest day missed two-day events and flagged small differences. The steady-state value treats WSP-dated earlier spikes as events too; year 1 keeps them. Thresholds are first proposals to tune.", test: "Real ENMAX D310 file (case R1): a two-day event now found, a small month-to-month difference no longer flagged; steady-state value now includes the WSP-dated earlier spikes. Demo: same single event (Jan 14 2026), same $5,313." },
  { date: "2026-12-16", who: "Felix (with Claude)", area: "HUF / ENMAX ratchet", what: "Peaks from before the interval data are read from the WSP's own dated ratchet records (HUF code 4100 with timestamp) instead of one back-calculated peak with an assumed date. Code roles are inferred from the file (4000 = max(4080, 4100), so 4100 is the ratchet). Where the WSP's records only fit it, the ratchet window starts at the start of the same billing period one year earlier (labelled DERIVED; the tariff text says 365 days).", test: "Real ENMAX D310 file (case R1): engine matches the WSP's demand records 24/24 (was 14/24); the old engine kept an assumed prior peak in the ratchet about four months too long. Demo unchanged." },
];
const DEV_SOURCES = "Compiled Oct 28, 2026 from Felix's Claude chats, the team Drive docs (02 Method and defaults, the rebuild README, Taylor's case C note) and dated notes in the analyzer's code. Work done in Taylor's or Nic's own Claude chats isn't visible from Felix's account, so their entries may be incomplete. Add what's missing.";
const DEV_STAGES = [
  { when: "Oct 28", title: "Development tab", who: ["Felix"], text: "This tab: build history, who did what, time spent and open questions, kept apart from the analysis tabs." },
  { when: "Oct 28", title: "New Build solar proposal template", who: ["Taylor"], text: "Google Slides template for new build solar proposals generated from the analyzer." },
  { when: "Oct 27", title: "Solar on every site, roof-area mode, CHP", who: ["Felix"], text: "Roof area from Google Maps as the only solar input. ASSUMED starter system on every Alberta site (about 30% of yearly use, capped at 149 kW AC; the 30% is a placeholder that a roof area, Aurora file or design replaces). Facts read from the files shown in every report. Solar counted in the best case without double-counting demand measures. Investment line in the proposal. CHP / cogen screening (new, not yet checked)." },
  { when: "Oct 27", title: "Case A test against onBuild", who: ["Felix"], text: "Ran both case A sites and compared with onBuild's Sept 1 proposal. Solar and rate class match; power factor savings and readings don't (see Open questions)." },
  { when: "Oct 27", title: "Version 7.16: Strategy tab", who: [], text: "Strategy tab (Master Development Directive v2.0 preview), more interval-data checks, and a fix so a money-losing measure no longer lowers the combined result. BC solar yields and FortisBC tariff updated." },
  { when: "Oct 23–27", title: "Team workspace, BC, new build and retrofit", who: [], text: "Projects shared across the team with live sync and a Team tab for ideas. BC Hydro, FortisBC and Penticton tariffs. New build and retrofit assessment types (utility costs as built, solar, battery, EV charging, NOI and value)." },
  { when: "Oct 24", title: "Version 7.9 release audit", who: ["Felix"], text: "Five errors fixed (solar export credit on real HUF billing periods, BC Hydro export and power factor handling, unpriceable rate changes, a missing rate code). Tests: providers 54/54, solar 210/210, BC 39/39, FortisBC 25/25, audit 14/14. An ENMAX D310 bill rebuilt by hand within $0.12." },
  { when: "Oct 23", title: "Version 7.5 and the first real client run", who: ["Felix"], text: "Input audit and health check, user guide. Case B (multi-site) run: found and fixed skipped kVA records, power factor on near-zero loads and a ratchet case. Checks added because a real proposal missed them." },
  { when: "Oct 23", title: "Rider A-1 always calculated", who: ["Taylor"], text: "02 Method and defaults v1.3: Rider A-1 Municipal Assessment calculated with the franchise fee on every FortisAlberta site." },
  { when: "Oct 21–22", title: "Version 7: solar to the team method", who: ["Felix", "Taylor"], text: "Solar matched to 02 Method and defaults: 2.5% escalation, 30% ITC, CCA at 23%, simple and effective payback, micro-generation export rules, month-by-month valuation for cumulative meters, savings-only customer proposal. Taylor's case C check (Fortis Rate 61 against an independent calculation) found the municipal fee and pre-file ratchet gaps; both fixed. 02 v1.2 rules added by Taylor." },
  { when: "Oct 20", title: "Team method doc and solar sizing design", who: ["Nic", "Taylor", "Felix"], text: "02 Method and defaults v1.0 (Nic) and v1.1 (Taylor). Solar sizing and financial optimization module designed, not coded. Verified rebuild package with tests and fingerprint saved to Drive (Felix)." },
  { when: "Oct 16–20", title: "Rebuilt as a no-install page", who: ["Felix"], text: "Single browser page, no install. AUC Rule 010 HUF import (interval and cumulative), FortisAlberta, EPCOR and ATCO engines with 54 hand-calculated tests, bill and contract scanning with Claude, customer proposal, tariff verification workflow, PVWatts solar, battery model, AESO pool prices. Published as version 6." },
  { when: "Oct 16", title: "Specification and first build", who: ["Felix"], text: "Full specification written. First version in Python/Streamlit with a verified ENMAX engine (D200 to D410), HUF import and a sourced tariff database. Hard to run for the team, so it moved to a browser page." },
  { when: "Oct 14", title: "First HUF analysis by hand", who: ["Felix"], text: "Case R1, a real interval HUF, analyzed with Claude before the tool existed. The ratchet and rate-class method later went into the analyzer." }
];
const DEV_TIME = [
  ["Calendar time", "15 days", "Oct 14 to Oct 28, 2026"],
  ["Days with recorded work", "10", "Oct 14, 16, 20, 21, 22, 23, 24, 26, 27, 28"],
  ["Published versions", "51", "7 of the first page, 44 of this one"],
  ["Estimated hours", "33–54 h", "ESTIMATED, not logged. Method and split below."]
];
/* ESTIMATED hours: build sessions found in dated chats, Drive docs and published versions, times a typical session
   length. Nobody logged hours. Replace a row with the person's own number when they give one. */
const DEV_HOURS = [
  ["Felix", "10 build sessions: Oct 14 (case R1 by hand), Oct 16 (specification, first build), Oct 18 (two sessions: browser version, engines, scanning), Oct 20 (rebuild package, docs, case A review), Oct 21–22 (version 7), Oct 23 (case B run, 7.5), Oct 24 (7.9 audit), Oct 27 (roof area, solar, CHP, case A test), Oct 28 (this tab)", "2.5–4 h per session", "25–40 h"],
  ["Taylor", "Visible work only: 02 Method and defaults v1.1–1.3 (3 edits), case C engine check, New Build proposal template", "1–2 h per item", "6–10 h"],
  ["Nic", "Visible work only: 02 Method and defaults v1.0, energy assessment package v1.1", "1–2 h per item", "2–4 h"]
];
const DEV_OPEN = [
  ["bad", "Power factor vs onBuild", "On case A, onBuild had about $19k/yr, the analyzer $14.2k/yr ($11.2k year 1). onBuild counted the Calgary Local Access Fee, which on case A's invoices looks per kWh (worked out from two April invoice lines, not a published tariff), so power factor correction wouldn't reduce it. If their method is off, it affects every Calgary power factor proposal. Ask onBuild how they treat the fee. Don't change the analyzer to match them until we know who's right."],
  ["warn", "CHP numbers not checked", "The $3,000/kW cost is an assumption from public sources, and the HUF can't show heat demand. Needs gas bills and a real supplier price."],
  ["warn", "Roof-area sizing", "Not confirmed whether roof-area mode checks size against yearly use and the 150 kW AC line, or fills the whole roof. Test on a big roof with low usage."],
  ["warn", "Starter solar at 30%", "Placeholder only. Better: size from the interval data (largest system the site mostly uses itself)."]
];
const CASE_A_CHECK = [
  ["Solar (Option C)", "$26.9k / $19.0k per yr", "$27.7k / $18.8k per yr", "good", "Match"],
  ["Rate class", "D310 both sites, no better class", "Same", "good", "Match"],
  ["Power factor savings", "$14.2k/yr ($11.2k year 1)", "~$19k/yr", "bad", "Off"],
  ["Power factor at peaks", "Front 0.83–0.88, rear 0.76–0.85", "Front 78–82%, rear 72–76%", "bad", "Off"]
];
function vWhatsNew() {
  const chip = (n) => `<span class="chip">${esc(n)}</span>`;
  const stages = DEV_STAGES.map((e) => `<li><span class="when">${esc(e.when)}</span><div><h4>${esc(e.title)}</h4><p>${esc(e.text)}</p><div class="who">${e.who.length ? e.who.map(chip).join("") : chip("who: not recorded")}</div></div></li>`).join("");
  const time = DEV_TIME.map(([k, v, n]) => `<div class="kpi"><span>${esc(k)}</span><b>${esc(v)}</b><small>${esc(n)}</small></div>`).join("");
  const open = DEV_OPEN.map(([c, t, d]) => `<li><span class="pill ${c}">${c === "bad" ? "Off" : "Check"}</span> <b>${esc(t)}</b><p>${esc(d)}</p></li>`).join("");
  const rows = CASE_A_CHECK.map(([w, a, o, c, l]) => `<tr><td>${esc(w)}</td><td>${esc(a)}</td><td>${esc(o)}</td><td><span class="pill ${c}">${esc(l)}</span></td></tr>`).join("");
  return `<section class="devzone" aria-label="Development area">
  <div class="devband"><span>Development area</span><span>Not part of any customer analysis</span><span>Updated ${esc(WHATSNEW_DATE)}</span></div>
  <div class="panel"><h2>How we work on the analyzer</h2>
    <ul class="rules">
      <li>Run your own projects through it, especially ones where onBuild already sent a proposal, won or lost. Note what matches and what's off.</li>
      <li>Fix things directly with Claude. Add a line to the change log on this tab for every change: date, who, what changed, how it was tested.</li>
      <li>Where the analyzer disagrees with onBuild, agree on who's right before changing it. The analyzer may be the one that's correct.</li>
      <li>Bugs, wrong numbers and ideas go on the <button class="link" data-act="tab" data-tab="team">Team tab</button>.</li>
    </ul></div>
  <div class="panel"><h2>Open questions</h2><ul class="notes">${open}</ul></div>
  <div class="panel"><h2>Time spent so far</h2><div class="kpis">${time}</div>
    <div class="tablewrap"><table><thead><tr><th>Who</th><th>What the estimate counts</th><th>Assumed length</th><th class="num">Estimated hours</th></tr></thead><tbody>${DEV_HOURS.map(([w, c, l, h]) => `<tr><td>${esc(w)}</td><td>${esc(c)}</td><td>${esc(l)}</td><td class="num">${esc(h)}</td></tr>`).join("")}<tr class="tot"><td>Total</td><td>Visible work</td><td></td><td class="num">33–54 h</td></tr></tbody></table></div>
    <p class="fine">ESTIMATED: hours were never logged. The range is the number of build sessions found in dated chats, Drive docs and published versions times a typical session length, so it is a rough guide, not a timesheet. Claude's own build time isn't counted. Taylor's and Nic's numbers only cover what Felix's account can see; their real time is likely higher. Ask Claude to replace a row with your own number.</p></div>
  <div class="panel"><h2>Test case A vs onBuild</h2>
    <p class="lead">The customer declined, so this was only a check on the analyzer. Two Calgary sites on ENMAX D310, full 15-minute data, compared with onBuild's Sept 1 proposal.</p>
    <div class="tablewrap"><table><thead><tr><th>Item</th><th>Analyzer</th><th>onBuild</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>
  <div class="panel"><h2>Change log</h2><p class="lead">Every change to the analyzer, newest first: date, who, what changed and how it was tested.</p>
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Who</th><th>Area</th><th>What changed</th><th>Tested</th></tr></thead><tbody>${CHANGELOG.map((c) => `<tr><td style="white-space:nowrap">${esc(c.date)}</td><td style="white-space:nowrap">${esc(c.who)}</td><td>${esc(c.area)}</td><td>${esc(c.what)}</td><td>${esc(c.test)}</td></tr>`).join("")}</tbody></table></div></div>
  <div class="panel"><h2>Build history</h2><p class="lead">Every stage from the first hand analysis to today, newest first.</p><ol class="tl">${stages}</ol><p class="fine">${esc(DEV_SOURCES)}</p></div>
</section>`;
}

/* ---------------------------------------------------------------- projects */
function vProjects() {
  const rows = st.projects.slice().sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || ""))).map((p) => `<tr><td><button class="link" data-act="open" data-id="${p.id}">${esc(p.name)}</button> <span class="chip">${esc(ATYPES[atype(p)].label)}</span>${p.demo ? ' <span class="chip">synthetic demo</span>' : ""}</td>
    <td>${esc(p.location)}</td><td>${p._stub ? p._nSites : p.sites.length}</td><td>${esc(p.status)}</td><td class="num">${esc((p.updated || "").slice(0, 16).replace("T", " "))}${Shared.on && p._by ? `<br><span class="fine">${esc(nameOf(p._by))}</span>` : ""}</td>
    <td><button class="ghost small danger" data-act="askdel" data-id="${p.id}">Delete</button>${st.pending.del === p.id ? ` <span class="confirm">Delete permanently? <button class="small danger" data-act="del" data-id="${p.id}">Yes, delete</button> <button class="small ghost" data-act="canceldel">Cancel</button></span>` : ""}</td></tr>`).join("");
  return `<section class="grid2">
  <div class="panel"><h2>Customer projects</h2>
    <p class="lead">Each project is one customer. Every billed meter is a site with its own Wire Service Provider and tariff.</p>
    <p class="notice">Analyzer updated ${esc(WHATSNEW_DATE)}. Changes, the build history and open questions are on the <button class="link" data-act="tab" data-tab="whatsnew">Development</button> tab.</p>
    ${st.projects.length ? `<div class="tablewrap"><table><thead><tr><th>Customer</th><th>Location</th><th>Sites</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="empty">No projects yet.</p>`}
    <div class="row gap"><button class="ghost" data-act="demo">Load synthetic demo project</button><label class="filebtn ghost">Open project file…<input type="file" id="openproj" accept=".json"></label></div>
  </div>
  <form class="panel" id="newproj"><h2>New customer project</h2>
    <label>Customer / company name *<input id="np_name" required></label>
    <label>Facility location *<input id="np_loc" required placeholder="e.g. 1234 52 St SE, Calgary"></label>
    <label>Customer contact<input id="np_contact"></label>
    <label>Province *<select id="np_prov">${Object.entries(Core.PROVINCES).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select><span class="fine">Sets the utilities, tariffs and solar rules offered. Alberta: Wire Service Provider + retailer, HUF files. BC: one bundled utility bill (BC Hydro, FortisBC, municipal utilities).</span></label>
    ${nbChoice("pre")}
    <button class="primary" type="submit">Create project</button>
    <p class="fine">${storageNote()}</p>
  </form>${vLocalOnly()}</section>`;
}
after.projects = () => {
  $("#newproj").addEventListener("submit", async (e) => {
    e.preventDefault(); const name = $("#np_name").value.trim(), loc = $("#np_loc").value.trim();
    if (!name || !loc) return toast("Company name and facility location are required.", "bad");
    const ty = (document.querySelector('input[name="np_type"]:checked') || {}).value || "pre";
    const p = { id: uid(), name, location: loc, contact: $("#np_contact").value.trim(), province: ($("#np_prov") || {}).value || "AB", type: ty, status: STATUSES[0], created: new Date().toISOString(), notes: [], savings: [], sites: [] };
    st.projects.push(p); await saveProject(p); st.cur = p.id; st.tab = "setup"; render(); toast("Project created. Add the first site.");
  });
  $("#openproj").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const p = JSON.parse(await f.text()); if (!p.id || !p.sites) throw new Error("Not a project file"); p.sites.forEach((s) => (s.files || []).forEach((f) => { delete f.rowsRef; for (const k of Object.keys(f)) if (k[0] === "_") delete f[k]; }));
      st.projects = st.projects.filter((x) => x.id !== p.id); st.projects.push(p); await saveProject(p); st.cur = p.id; st.tab = "dashboard"; render(); toast("Project opened.");
    } catch (err) { toast("Could not open that file: " + err.message, "bad"); }
  });
};


/* ---------------------------------------------------------------- team workspace: ideas, moving browser-only data in */
const BRAND0 = { ...st.branding };
st.ideas = []; st.localOnly = []; st.localSettings = null;
function setPrivacy() {
  const el = $("#privacy"); if (!el) return;
  const tail = " Verified tariff engines: Alberta: ENMAX Power, FortisAlberta, EPCOR and ATCO Electric (commercial rates). British Columbia: BC Hydro General Service (bundled rates), City of Penticton, and FortisBC (commercial rate schedules 20, 21, 22A, 23A, 30, 31 from Jan 1, 2026). REA and other BC utilities show usage analysis only.";
  el.textContent = Shared.on
    ? `Team workspace: projects, usage files and tariff settings are saved in this page's private database and shared live with everyone this page is shared with.${Shared.canWrite === false ? " You have view-only access." : ""}` + tail
    : "Customer files are processed and stored only in this browser — nothing is uploaded to a server. (Open this page in Claude while signed in to use the shared team workspace.)" + tail;
}
const storageNote = () => Shared.on
  ? "Projects are saved to the team workspace and shared live with everyone who has access to this page. <b>Save project file</b> still makes an offline backup."
  : "Projects are stored only in this browser (IndexedDB). Use <b>Save project file</b> to back up or pass a project to a colleague.";
const privacyNote = () => Shared.on
  ? "Projects, usage files and tariff settings are saved in this page's team database, visible to everyone the page is shared with — keep sharing limited to the team. Your reviewer name stays in this browser. When you scan a bill or contract, that document is sent to Claude on your own Claude account to read it; the document itself is not stored — only the values you approve."
  : "Projects, usage files and settings are stored only in this browser. When you scan a bill or contract, that document is sent to Claude on your own Claude account to read it; the document itself is not stored here — only the values you approve.";

function vLocalOnly() {
  if (!Shared.on || !st.localOnly.length) return "";
  return `<div class="panel"><h2>On this browser only</h2>
    <p class="lead">These projects were created before the tool moved to the team workspace, so only you can see them. Move them in to share them with the team.</p>
    <div class="tablewrap"><table><thead><tr><th>Customer</th><th>Sites</th><th>Updated</th><th></th></tr></thead><tbody>
    ${st.localOnly.map((p) => `<tr><td>${esc(p.name)}${p.demo ? ' <span class="chip">synthetic demo</span>' : ""}</td><td>${(p.sites || []).length}</td><td class="num">${esc((p.updated || "").slice(0, 16).replace("T", " "))}</td>
      <td><button class="small" data-act="migrate" data-id="${esc(p.id)}">Move to team workspace</button> <button class="small ghost danger" data-act="askdiscard" data-id="${esc(p.id)}">Discard</button>${st.pending.discard === p.id ? ` <span class="confirm">Delete this browser's copy? <button class="small danger" data-act="discard" data-id="${esc(p.id)}">Yes, delete</button> <button class="small ghost" data-act="canceldel">Cancel</button></span>` : ""}</td></tr>`).join("")}
    </tbody></table></div></div>`;
}

function vTeam() {
  const open = st.ideas.filter((i) => !i.done).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const done = st.ideas.filter((i) => i.done).sort((a, b) => String(b.doneAt || b.at).localeCompare(String(a.doneAt || a.at)));
  const li = (i) => `<li><span class="fine">${esc(String(i.at || "").slice(0, 10))} · ${esc(nameOf(i.by) || "—")}${i.done ? ` · done${i.doneBy ? " by " + esc(nameOf(i.doneBy)) : ""}` : ""}</span><p>${esc(i.text)}</p>
    <div class="row gap"><button class="small ghost" data-act="ideadone" data-id="${esc(i.id)}">${i.done ? "Reopen" : "Mark done"}</button><button class="small ghost danger" data-act="ideadel" data-id="${esc(i.id)}">Delete</button></div></li>`;
  const ls = st.localSettings;
  return `<section class="grid2">
  <div class="panel"><h2>Ideas to improve this tool</h2>
    ${Shared.on ? `<p class="lead">Log bugs, wrong numbers and feature ideas here while you work. When you want them built, open this page in Claude and ask it to work through the open ideas — Claude reads this list.</p>
    <form id="ideaform"><label>Idea, bug or wrong result<textarea id="idea_text" rows="3" required placeholder="e.g. FortisAlberta rate 61 needs the new 2027 schedule; Dashboard should show kVA as well as kW"></textarea></label><button class="primary" type="submit">Add idea</button></form>
    <ul class="notes">${open.map(li).join("") || "<li class='empty'>No open ideas yet.</li>"}</ul>
    ${done.length ? `<details><summary>Done (${done.length})</summary><ul class="notes">${done.map(li).join("")}</ul></details>` : ""}`
    : `<p class="notice warn">The ideas list is shared through the team workspace, which isn't available in this view. Open the page in Claude while signed in.</p>`}
  </div>
  <div class="panel"><h2>Team workspace</h2>
    ${Shared.on ? `<p class="notice good">Connected${Shared.myName ? " as " + esc(Shared.myName) : ""}. Projects, usage files, tariff changes, tariff checks, assumptions, pool prices and branding are shared with everyone this page is shared with, and update live.</p>
      ${Shared.canWrite === false ? `<p class="notice warn">You have view-only access, so you can't save changes. Ask the page's owner to make you an Editor.</p>` : ""}`
    : `<p class="notice warn">Working in this browser only — nothing here is shared. Open this page in Claude while signed in to use the team workspace.</p>`}
    <h3>Working together</h3>
    <ul class="fine">
      <li>Everyone who should edit needs <b>Editor</b> access in the page's Share menu (Editors can also publish new versions of the tool).</li>
      <li>Changes save as soon as you submit a form; teammates see them within seconds. If two people change the same project at the same moment, the later save wins — use <b>Notes &amp; status</b> to say who is working on which customer.</li>
      <li>Your reviewer name (Settings) stays in this browser, so each tariff check and approval records who did it.</li>
      <li>To change the tool itself, one person at a time asks Claude in a chat opened from this page. The new version publishes to the same link and everyone's data stays as it is.</li>
    </ul>
    ${Shared.on && ls ? `<h3>Settings from before sharing</h3><p class="fine">This browser still holds settings saved before the team workspace: ${esc(ls.summary)}.</p>
      <div class="row gap"><button class="small" data-act="mergesettings">Merge into team settings</button><button class="small ghost" data-act="dismisssettings">Ignore</button></div>` : ""}
  </div></section>`;
}
after.team = () => {
  const f = $("#ideaform"); if (!f) return;
  f.addEventListener("submit", async (e) => {
    e.preventDefault(); const text = $("#idea_text").value.trim(); if (!text) return;
    try { await retry(() => Shared.db.collection("ideas").doc(uid() + uid()).set({ text, by: Shared.me || "", at: new Date().toISOString(), done: false })); Sync.dirty = false; render(); toast("Idea added."); }
    catch (err) { toast("Not saved: " + dbErrText(err), "bad"); }
  });
};

async function loadLocalLeftovers() {
  if (!Shared.on) return;
  const loc = (await LocalDB.all()) || []; const ids = new Set(st.projects.map((p) => p.id));
  st.localOnly = loc.filter((p) => p && p.id && !ids.has(p.id));
  if (await LocalDB.getMeta("mergedSettings")) return;
  const m = {}; for (const k of SHARED_META) m[k] = await LocalDB.getMeta(k);
  const bits = [];
  if ((m.tariffChanges || []).length) bits.push(`${m.tariffChanges.length} tariff change(s)`);
  if ((m.provChanges || []).length) bits.push(`${m.provChanges.length} provider change(s)`);
  if (m.tariffChecks && Object.keys(m.tariffChecks).length) bits.push(`${Object.keys(m.tariffChecks).length} tariff check(s)`);
  if (m.defaults && Object.values(m.defaults).some((v) => v !== null && v !== undefined)) bits.push("market rate assumptions");
  if (m.branding && JSON.stringify(m.branding) !== JSON.stringify(BRAND0)) bits.push("report branding");
  if (m.poolPrices && m.poolPrices.length) bits.push(`${m.poolPrices.length} pool prices`);
  st.localSettings = bits.length ? { m, summary: bits.join(", ") } : null;
}
async function mergeLocalSettings() {
  const m = st.localSettings.m; const S = Shared.meta;
  const union = (a, b) => { const have = new Set((a || []).map((c) => c.id)); return [...(a || []), ...(b || []).filter((c) => !have.has(c.id))]; };
  const plan = {};
  if ((m.tariffChanges || []).length) plan.tariffChanges = union(S.tariffChanges, m.tariffChanges);
  if ((m.provChanges || []).length) plan.provChanges = union(S.provChanges, m.provChanges);
  if (m.tariffChecks && Object.keys(m.tariffChecks).length) plan.tariffChecks = { ...m.tariffChecks, ...(S.tariffChecks || {}) };
  if (m.defaults && !S.defaults) plan.defaults = m.defaults;
  if (m.branding && !S.branding && JSON.stringify(m.branding) !== JSON.stringify(BRAND0)) plan.branding = m.branding;
  for (const [k, v] of Object.entries(plan)) { const prev = Shared.meta[k]; Shared.meta[k] = undefined; applySetting(k, v); Shared.meta[k] = prev; await DB.setMeta(k, v); }
  if (m.poolPrices && m.poolPrices.length && !S.poolMeta) { const pm = await LocalDB.getMeta("poolMeta"); await DB.setMeta("poolPrices", m.poolPrices); await DB.setMeta("poolMeta", pm || { n: m.poolPrices.length }); Core.setPoolPrices(new Map(m.poolPrices)); st.poolMeta = pm || { n: m.poolPrices.length }; }
  await LocalDB.setMeta("mergedSettings", true); st.localSettings = null; st.res = null;
}

async function teamAct(a, b, id) {
  if (a === "syncrender") { Sync.dirty = false; render(); return true; }
  if (a === "migrate") {
    const p = st.localOnly.find((x) => x.id === id); if (!p) return true;
    b.disabled = true; b.textContent = "Moving…";
    for (const s of p.sites || []) for (const f of s.files || []) delete f.rowsRef;
    if (st.projects.some((x) => x.id === p.id)) p.id = uid();
    try { st.projects.push(p); await saveProject(p); } catch (e) { st.projects = st.projects.filter((x) => x !== p); render(); return true; }
    await LocalDB.del(id); st.localOnly = st.localOnly.filter((x) => x.id !== id); render(); toast(`${p.name} is now in the team workspace.`); return true;
  }
  if (a === "askdiscard") { st.pending.discard = id; render(); return true; }
  if (a === "discard") { await LocalDB.del(id); st.localOnly = st.localOnly.filter((x) => x.id !== id); st.pending.discard = null; render(); toast("Removed from this browser."); return true; }
  if (a === "canceldel") { st.pending.discard = null; return false; }
  if (a === "mergesettings") { b.disabled = true; try { await mergeLocalSettings(); render(); toast("Settings merged into the team workspace."); } catch (e) { b.disabled = false; } return true; }
  if (a === "dismisssettings") { await LocalDB.setMeta("mergedSettings", true); st.localSettings = null; render(); return true; }
  if (a === "ideadone" || a === "ideadel") {
    const ref = Shared.db.doc("ideas/" + id); const i = st.ideas.find((x) => x.id === id); if (!i) return true;
    try {
      if (a === "ideadel") await retry(() => ref.delete());
      else await retry(() => ref.update(i.done ? { done: false, doneBy: "", doneAt: "" } : { done: true, doneBy: Shared.me || "", doneAt: new Date().toISOString() }));
    } catch (e) { toast("Not saved: " + dbErrText(e), "bad"); }
    return true;
  }
  return false;
}

/* ---------------------------------------------------------------- setup */
/** Utilities offered for the current project's province (a site's existing choice is always kept in the list). */
const curProv = () => Core.provinceOf(typeof project === "function" ? project() : null);
const wspWord = () => curProv() === "BC" ? "Utility" : "Wire Service Provider";
const wspOpts = (sel, placeholder) => (placeholder ? `<option value="">— select ${wspWord()} —</option>` : "") + Core.WSPS.filter((w) => w === sel || Core.regionOf(w) === curProv()).map((w) => `<option ${w === sel ? "selected" : ""}>${esc(w)}</option>`).join("");
function vSetup() {
  const p = project();
  // Open the first site that has no usage file yet, once per project, so the HUF upload is the first thing on the page.
  st.autoOpened = st.autoOpened || {};
  if (st.editSite === null && !st.autoOpened[p.id]) { const empty = p.sites.find((x) => !x.files.length); if (empty) st.editSite = empty.id; st.autoOpened[p.id] = true; }
  const sites = p.sites.map((s) => {
    const eng = Core.engineAvailable(s.wsp);
    const open = st.editSite === s.id;
    return `<article class="panel site">
      <header class="sitehead"><div><h3>${esc(s.name)}</h3><p class="fine">${esc(s.wsp)} · rate ${esc(s.rate || "unknown")} · ${s.files.length} file(s) · ${s.invoices.length} invoice(s)</p></div>
      <div class="row gap">${(() => { const P = Core.PROV[s.wsp], billOnly = P && P.tables && P.tables.rates && !P.tables.rates.length; return billOnly ? `<span class="pill warn">${s.fbcBill && s.fbcBill.e1 ? "Priced from bill values" : "Enter bill prices"}</span>` : `<span class="pill ${eng ? "good" : "bad"}">${eng ? "Verified tariff engine" : "Engine unavailable"}</span>`; })()}<button class="ghost small" data-act="editsite" data-id="${s.id}">${open ? "Close" : "Edit site, files & invoices"}</button></div></header>
      ${open ? siteEditor(s) : ""}</article>`;
  }).join("");
  const none = !p.sites.length;
  const bc = curProv() === "BC";
  const addSite = `<form class="panel${none ? " hufstep" : ""}" id="addsite"><h3>${none ? (bc ? "Step 1 — Add the site and upload its usage data" : "Step 1 — Add the site and upload its Historic Usage File (HUF)") : "Add another site / meter"}</h3><p class="fine">${bc ? "BC has no HUF: use the utility's interval or hourly export (BC Hydro: MyHydro / business interval data download; format not yet tested with a real file) or a billing-period table. The utility is always selected manually." : "Choose the HUF first. The Wire Service Provider is always selected manually — it is never guessed from the file."}</p>
      <div class="formgrid"><label class="filebtn">${bc ? "Usage data (CSV, XLSX, XLS)" : "Historic Usage File (CSV, XLSX, XLS)"}<input type="file" id="as_file" accept=".csv,.txt,.xlsx,.xls,.xlsm"></label><span class="fine" id="as_fname"></span>
      <label>Site name *<input id="as_name" required></label><label>${wspWord()} *<select id="as_wsp" required>${wspOpts("", true)}</select></label>
      <label>Site ID (filled from the HUF when you save it)<input id="as_code"></label><label>Current rate code (filled from the HUF when you save it)<input id="as_rate" placeholder="e.g. D300 or 61"></label></div>
      <button class="primary" type="submit">${none ? "Add site and read the HUF" : "Add site"}</button></form>`;
  return `<div class="panel"><h2>Setup &amp; data — ${esc(p.name)}</h2><div class="row gap"><label class="inline">Province <select id="p_prov">${Object.entries(Core.PROVINCES).map(([k, v]) => `<option value="${k}" ${k === curProv() ? "selected" : ""}>${v}</option>`).join("")}</select></label>${p.sites.some((x) => Core.regionOf(x.wsp) !== curProv()) ? `<span class="pill warn">a site's utility is outside ${esc(Core.PROVINCES[curProv()])}</span>` : ""}</div><label class="inline">Assessment type <select id="p_type">${Object.entries(ATYPES).map(([k, v]) => `<option value="${k}" ${k === atype(p) ? "selected" : ""}>${v.label}</option>`).join("")}</select></label><p class="fine">Start with the Historic Usage File: ${none ? "add the site and choose its HUF below" : "open a site and upload its HUF in Step 1"}. Project details and bill scanning are further down.</p></div>
    ${companyPanel(p)}
    ${screenPanel(p)}
    ${none ? addSite : sites + addSite}
    <div class="panel"><h3>Project details</h3>
    <form id="projinfo" class="formgrid">
      <label>Company name<input id="pi_name" value="${esc(p.name)}"></label><label>Facility location<input id="pi_loc" value="${esc(p.location)}"></label>
      <label>Customer contact<input id="pi_contact" value="${esc(p.contact)}"></label><div class="formend"><button class="ghost" type="submit">Save project details</button></div></form></div>`;
}
const CONTRACT_KEYS = [["contract_number", "Contract number"], ["schedule_id", "Pricing schedule"], ["term_start", "Term start (YYYY-MM-DD)"], ["term_end", "Term end (YYYY-MM-DD)"],
  ["accounts_listed", "Site IDs listed in the contract (comma-separated)"], ["exclusive_supply", "Exclusive / full requirements? (as printed)"], ["account_change_terms", "Adding or removing an account (as printed)"],
  ["early_termination", "Early termination terms"], ["exit_fee", "Early termination fee $ (amount, if the contract states one)"], ["resale_restriction", "Resale restriction (as printed)"], ["volume_band_min_pct", "Volume band — lowest % of plan"], ["volume_band_max_pct", "Volume band — highest % of plan"],
  ["volume_band_basis", "Volume band measured (e.g. monthly, account-wide)"], ["planned_volume_kwh", "Planned annual volume kWh (load profile total)"]];
function siteEditor(s) {
  const eng = Core.engineAvailable(s.wsp);
  const F = (id, label, val, extra = "") => `<label>${label}<input id="se_${id}" value="${esc(val ?? "")}" ${extra}></label>`;
  const rateSel = eng ? `<label>Current rate code<select id="se_rate"><option value="">(unknown)</option>${Core.ratesFor(s.wsp).map((r) => `<option value="${r}" ${r === s.rate ? "selected" : ""}>${esc(Core.rateLabel(s.wsp, r))}</option>`).join("")}</select></label>` : F("rate", "Current rate code", s.rate);
  const isE = s.wsp === "ENMAX Power", PV = Core.provOf(s.wsp), du = Core.demandUnit(s.wsp, s.rate) || (isE ? "kVA" : "kW");
  const munLabel = { "EPCOR Distribution & Transmission": "Local Access Fee % (Edmonton) or municipal fee % of wires charges", "FortisAlberta": "Municipal Franchise Fee % + Rider A-1 % (total; e.g. Strathmore 20 + 1.07 = 21.07 — the bill's Local Access Fee line shows only the franchise fee)", "ATCO Electric": "Rider A % (municipal assessment + franchise fee)" }[s.wsp] || "Municipal fee %";
  const pend = st.pending.upload && st.pending.upload.siteId === s.id ? uploadPreview(s) : "";
  const files = s.files.map((f) => `<li><b>${esc(f.name)}</b> — ${esc(f.dataType === "interval" ? `${f.interval}-min interval` : "billing periods")}, ${esc(f.layout)}, ${esc(f.start)} → ${esc(f.end)}, ${num(f.totalKwh)} kWh
      <button class="ghost small" data-act="rmfile" data-site="${s.id}" data-id="${f.id}">Remove</button></li>`).join("");
  const invs = s.invoices.map((i) => `<li>${esc(i.start)} → ${esc(i.end)} · rate ${esc(i.rate || "—")} · total ${money(i.total, 2)} · <span class="pill ${i.verified ? "good" : "warn"}">${i.verified ? "verified" : "not verified"}</span>
      <button class="ghost small" data-act="rminv" data-site="${s.id}" data-id="${i.id}">Remove</button></li>`).join("");
  return `<div class="editor">
  <div class="sub hufstep"><h4>Step 1 — Upload the Historic Usage File (HUF)</h4><p class="fine">Start here. Once you save the file, the Site ID, Meter ID and rate code are filled in below from the file. Then add the bills (Step 2) and the retail contract (Step 3).</p><ul class="files">${files || "<li class='empty'>No HUF uploaded yet.</li>"}</ul>
    <div class="formgrid three"><label>Timestamp convention<select id="up_conv">${["auto", "local_prevailing", "mst_fixed", "utc"].map((x) => `<option ${st.pending.conv === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      <label>Interval timestamps mark<select id="up_label">${["auto", "start", "end"].map((x) => `<option ${st.pending.label === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      <label class="filebtn">Upload HUF (CSV, XLSX, XLS)<input type="file" id="up_file" data-site="${s.id}" accept=".csv,.txt,.xlsx,.xls,.xlsm"></label></div>
    <p class="fine">local_prevailing = Alberta clock time with daylight saving; mst_fixed = Mountain Standard Time all year. "auto" detects it from the daylight-saving days.</p>
    ${pend}</div>
  ${scanPanel(s, "bill")}
  ${scanPanel(s, "contract")}
  <h4>Step 4 — Check the site details</h4>
  <form id="siteform" data-id="${s.id}">
    <div class="formgrid three">
      ${F("name", "Site name", s.name)}
      <label>${wspWord()} *<select id="se_wsp">${wspOpts(s.wsp)}</select></label>
      ${rateSel}
      <label>Rate code source<select id="se_src">${["unknown", "invoice", "huf", "customer", "user_entered"].map((x) => `<option ${x === s.rateSource ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      ${F("code", "Site ID", s.siteCode)}${F("meter", "Meter ID", s.meterId)}
      <label>Billing periods<select id="se_per"><option value="auto" ${s.periodSource !== "calendar" ? "selected" : ""}>From the HUF / invoices where available</option><option value="calendar" ${s.periodSource === "calendar" ? "selected" : ""}>Calendar months</option></select></label>
      <label>Service voltage<select id="se_volt">${["unknown", "secondary", "primary", ...(s.wsp === "FortisBC (electric)" ? ["transmission"] : [])].map((x) => `<option ${x === s.voltage ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      ${F("contract", `Contract / minimum demand (${du})`, s.contract, 'inputmode="decimal"')}
      ${F("retailer", "Retailer", s.retailer)}
      ${F("rrate", "Retail energy price $/kWh", s.retailRate, 'inputmode="decimal"')}${F("radmin", "Retail admin $/day", s.retailAdmin, 'inputmode="decimal"')}
      ${F("radd", "Other retailer fees $/kWh (e.g. retailer + trading fee)", s.retailAdders, 'inputmode="decimal"')}${F("rloss", "Line losses % of kWh (charged at the energy price)", s.lineLossPct, 'inputmode="decimal"')}
      ${isE ? F("lafp", "LAF wires % of delivery charges (from invoice)", s.lafPct, 'inputmode="decimal"') + F("lafe", "LAF energy $/kWh (from invoice)", s.lafEnergy, 'inputmode="decimal"') : ""}
      ${PV ? F("mun", munLabel, s.municipalPct, 'inputmode="decimal"') : ""}
      ${s.wsp === "EPCOR Distribution & Transmission" ? F("pool", "Assumed average pool price $/MWh (EPCOR operating reserve)", s.poolPrice, 'inputmode="decimal"') : ""}
      ${s.wsp === "FortisAlberta" ? F("km", "Contract km (Rate 63 only)", s.contractKm, 'inputmode="decimal"') : ""}
    </div>
    ${s.wsp === "FortisBC (electric)" ? (() => { const b = s.fbcBill || {}; return `<div class="panel"><h3>FortisBC</h3><label class="inline"><input type="checkbox" id="se_fbkva" ${s.fbcKva ? "checked" : ""}> FortisBC measures this RS 21 account's demand in kVA (bill code B or D)</label><p class="fine">Billings from Jan 1, 2026 are priced from the FortisBC Electric Tariff. Only for billings before 2026: copy the prices printed on a FortisBC bill of that time for this account (rate schedule ${esc(s.rate || "?")}); those billings are then priced with them and labelled FROM BILL. Leave the block size blank if the bill shows one energy price.</p><div class="formgrid four">
      ${F("fbdate", "Bill date (YYYY-MM-DD)", b.billDate)}${F("fbbasic", "Customer charge $/month", b.basic, 'inputmode="decimal"')}${F("fbe1", "Energy $/kWh (first block)", b.e1, 'inputmode="decimal"')}${F("fbblk", "First block kWh/month (blank = flat)", b.blk1, 'inputmode="decimal"')}
      ${F("fbe2", "Energy $/kWh (over the block)", b.e2, 'inputmode="decimal"')}${F("fbdem", "Demand charge $/kW or $/kVA per month", b.dem, 'inputmode="decimal"')}${F("fbthr", "Demand not charged (first … kW/kVA)", b.thr, 'inputmode="decimal"')}
      <label>Demand unit<select id="se_fbunit">${["kW", "kVA"].map((u) => `<option ${u === (b.unit || "kW") ? "selected" : ""}>${u}</option>`).join("")}</select></label></div></div>`; })() : ""}
    <div class="checks">${isE ? `<label><input type="checkbox" id="se_calg" ${s.inCalgary ? "checked" : ""}> In the City of Calgary (Local Access Fee applies)</label>
      <label><input type="checkbox" id="se_prim" ${s.primaryPre2009 ? "checked" : ""}> D300 primary service before 2009 (transformation credit)</label>` : ""}
      ${PV ? `<label><input type="checkbox" id="se_munap" ${s.municipalApplies !== false ? "checked" : ""}> A municipal fee applies at this site</label>` : ""}
      ${Core.regionOf(s.wsp) === "BC" ? `<label><input type="checkbox" id="se_xfmr" ${s.custXfmr ? "checked" : ""}> Customer owns the transformer (BC Hydro transformation discount; FortisBC RS 21 and RS 30 transformation discounts)</label>` : ""}
      <label><input type="checkbox" id="se_gst" ${s.gst ? "checked" : ""}> Add GST (5%)${Core.regionOf(s.wsp) === "BC" ? " — no PST on electricity in BC" : ""}</label></div>
    ${!eng ? "" : `<p class="fine">Tariff engine: ${esc(Core.shortName(s.wsp))}. Change the Wire Service Provider and save to see its rate codes.</p>`}
    <h4>Assumptions <span class="fine">(any of these makes affected results ESTIMATED)</span></h4>
    <div class="formgrid three">${F("pf", "Assumed power factor (only if kVA is not measured)", s.pf, 'inputmode="decimal"')}
      ${F("share", "Assumed On-Peak share 0–1 (only if TOU kWh not measured)", s.share, 'inputmode="decimal"')}
      ${F("prior", `Assumed prior-year peak ${du} (missing ratchet history)`, s.priorPeak, 'inputmode="decimal"')}
      ${s.wsp === "FortisAlberta" ? F("priork", "Assumed prior-year peak kVA (FortisAlberta kVA ratchet)", s.priorPeakKva, 'inputmode="decimal"') : ""}</div>
    <div class="checks"><label><input type="checkbox" id="se_conf" ${s.demandConfirmed ? "checked" : ""}> Billed demand confirmed = max 15-minute interval demand (checked against an invoice)</label></div>
    <h4>Facility and retail contract <span class="fine">(sets expectations and the contract checks; from the contract scan or typed in)</span></h4>
    <div class="formgrid three"><label>Facility type<select id="se_ftype">${Object.entries(Core.FACILITY_TYPES).map(([k, v]) => `<option value="${k}" ${k === (s.facilityType || "") ? "selected" : ""}>${esc(v.label)}${v.season ? ` — ${esc(v.season)}` : ""}</option>`).join("")}</select></label>
      ${CONTRACT_KEYS.map(([k, lab]) => F("c_" + k, lab, (s.contractInfo || {})[k])).join("")}</div>
    <label class="wide">Dated retail prices, one per line: start to end, $/kWh, other fees $/kWh, label (e.g. "2028-01-01 to 2028-12-31, 0.07812, 0.005, TransAlta schedule 900014049")
      <textarea id="se_terms" rows="2">${esc(Core.formatRetailTerms(s.retailTerms))}</textarea></label>
    <h4>Planned EV charging <span class="fine">(from the customer; leave blank if none. The plan shows the cost with and without load management)</span></h4>
    <div class="formgrid four">${F("evn", "Number of chargers", (s.ev || {}).count, 'inputmode="numeric"')}${F("evkw", "kW per charger", (s.ev || {}).kw, 'inputmode="decimal"')}${F("evkwh", "kWh a day, all chargers", (s.ev || {}).kwhDay, 'inputmode="decimal"')}
      <label>Charging window<select id="se_evw">${Object.entries(Core.EV_WINDOWS).map(([k, w]) => `<option value="${k}" ${k === ((s.ev || {}).window || "work") ? "selected" : ""}>${esc(w.label)}</option>`).join("")}</select></label>
      <label>Days<select id="se_evd"><option value="weekdays" ${(s.ev || {}).days !== "all" ? "selected" : ""}>Weekdays</option><option value="all" ${(s.ev || {}).days === "all" ? "selected" : ""}>Every day</option></select></label></div>
    <h4>Solar financing quotes from ${esc(Core.PARTNER.name)} <span class="fine">(internal; as quoted for this site. Leave blank until ${esc(Core.PARTNER.name)} sends numbers: the plan then shows its example as a placeholder and our own estimate)</span></h4>
    ${[["coown", "Shared ownership 50/50"], ["owned", `${Core.PARTNER.name} owns 100%`]].map(([k, nm]) => { const q = (s.partnerOffers || {})[k] || {};
      return `<p class="fine"><b>${esc(nm)}</b></p><div class="formgrid four">${Core.PARTNER_QUOTE_FIELDS.map(([f, lab]) => F(`po_${k}_${f}`, lab, /Irr$/.test(f) && q[f] !== null && q[f] !== undefined && q[f] !== "" ? +(q[f] * 100).toFixed(2) : q[f], /^(date|ref)$/.test(f) ? "" : 'inputmode="decimal"')).join("")}</div>`; }).join("")}
    <div class="formgrid">${F("hours", "Known operating hours", s.hours)}${F("equip", "Major electrical equipment", s.equipment)}${F("der", "Existing solar / battery", s.der)}${F("notes", "Site notes", s.notes)}</div>
    <div class="row gap"><button class="primary" type="submit">Save site</button>
      <button class="ghost danger" type="button" data-act="askdelsite" data-id="${s.id}">Delete site</button>
      ${st.pending.delsite === s.id ? `<span class="confirm">Delete this site and its files? <button type="button" class="small danger" data-act="delsite" data-id="${s.id}">Yes, delete</button> <button type="button" class="small ghost" data-act="canceldel">Cancel</button></span>` : ""}</div>
  </form>
  <div class="sub"><h4>Invoices (optional — used to reconcile charges)</h4><ul class="files">${invs || "<li class='empty'>No invoices.</li>"}</ul>${invoiceForm(s)}</div>
  </div>`;
}
function uploadPreview(s) {
  const u = st.pending.upload; const r = u.res;
  if (u.error) return `<div class="notice bad">${esc(u.error)}</div>`;
  const issues = Core.validate(r); const caps = Core.capabilities(r, s);
  const mismatch = s.siteCode && r.siteIds.length && !r.siteIds.includes(s.siteCode);
  const cols = ["", ...r.header];
  const mapSel = Core.FIELDS.map((f) => `<label>${f}<select data-map="${f}">${cols.map((c) => `<option ${r.mapping[f] === c ? "selected" : ""} value="${esc(c)}">${esc(c || "—")}</option>`).join("")}</select></label>`).join("");
  const canSave = !issues.some((i) => i.severity === "error");
  return `<div class="preview"><h4>Preview: ${esc(u.name)}</h4>
    ${canSave ? `<div class="row gap"><button class="primary" data-act="savefile">Save this file to the site</button><span class="fine">Nothing is stored until you press this.</span></div>` : ""}
    <p>Detected <b>${r.dataType === "interval" ? `${r.interval}-minute interval` : "billing-period"}</b> data (${esc(r.layout)}); ${r.dataType === "interval" ? `timestamps ${esc(r.conv)}, marking interval ${esc(r.label)}` : esc(r.endConvention)}.
    Site IDs: ${esc(r.siteIds.join(", ") || "—")} · Meters: ${esc(r.meterIds.join(", ") || "—")} · ${esc(r.start)} → ${esc(r.end)} · ${num(r.totalKwh)} kWh</p>
    ${mismatch ? `<div class="notice warn">This site's Site ID (${esc(s.siteCode)}) is not in the file. Check you are uploading to the right site.</div>` : ""}
    ${r.huf ? hufBlock(r.huf, s) : Object.keys(r.meta).length ? `<p class="fine">File header: ${esc(Object.entries(r.meta).map(([k, v]) => k + ": " + v).join("; "))}</p>` : ""}
    ${issueTable(issues)}
    <div class="tablewrap"><table><thead><tr><th>Analysis</th><th>Possible?</th><th>Detail</th></tr></thead><tbody>${caps.map((c) => `<tr><td>${esc(c.analysis)}</td><td><span class="pill ${c.available ? "good" : "muted"}">${c.available ? "yes" : "no"}</span></td><td>${esc(c.detail)}</td></tr>`).join("")}</tbody></table></div>
    <details><summary>Column mapping (change if detection is wrong)</summary><div class="formgrid four" id="mapgrid">${mapSel}</div><button class="ghost small" data-act="remap">Apply mapping</button></details>
    <details><summary>First rows of the file</summary><div class="tablewrap"><table class="mono"><thead><tr>${r.header.slice(0, 12).map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${r.preview.map((row) => `<tr>${row.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>
    <div class="row gap">${issues.some((i) => i.severity === "error") ? `<span class="notice bad">Fix the errors above before saving.</span>` : `<button class="primary" data-act="savefile">Save this file to the site</button>`}<button class="ghost" data-act="cancelupload">Discard</button></div></div>`;
}
/* Standard Alberta HUF (AUC Rule 010): header facts, WSP-consistency hint, usage & demand records vs intervals. */
function hufBlock(h, s) {
  const H = h.header;
  let rateHint = "";
  if (s && H.rate) {
    const PV = Core.provOf(s.wsp), known = s.wsp === "ENMAX Power" ? (Core.SUPPORTED.includes(H.rate.toUpperCase()) ? H.rate.toUpperCase() : null) : PV ? PV.rateAlias(H.rate) : null;
    if (Core.engineAvailable(s.wsp) && !known) rateHint = `<div class="notice warn">The file's tariff rate code is <b>${esc(H.rate)}</b>, which this app does not recognise as one of ${esc(Core.shortName(s.wsp))}'s rate codes (${Core.ratesFor(s.wsp).join(", ")}). Check that ${esc(s.wsp)} is the right Wire Service Provider for this site.</div>`;
    else if (known && known !== H.rate.toUpperCase()) rateHint = `<p class="fine">The file's rate code ${esc(H.rate)} reads as ${esc(Core.rateLabel(s.wsp, known))}. It will be filled in when you save the file (source: HUF — confirm on an invoice).</p>`;
  }
  const codes = [...new Set(h.demand.map((d) => d.code))];
  const checks = h.checks || [];
  const rows = checks.length ? checks.map((c) => `<tr><td>${esc(c.start)} → ${esc(c.endInclusive)}</td><td class="num">${num(c.hufKwh, 1)}</td><td class="num">${num(c.intervalKwh, 1)}</td><td>${c.kwhOk ? '<span class="pill good">match</span>' : '<span class="pill warn">differs</span>'}</td>
      <td class="num">${c.metered === null ? "—" : num(c.metered, 1) + " " + esc(c.meteredUom)}</td><td class="num">${num(c.intervalPeak, 1)}</td><td>${c.demandOk === null ? "—" : c.demandOk ? '<span class="pill good">match</span>' : '<span class="pill warn">differs</span>'}</td>
      <td class="num">${esc(c.others.map((o) => `${o.code}: ${num(o.value, 1)}`).join(" · "))}</td></tr>`).join("")
    : "";
  const head = checks.length ? `<tr><th>Period</th><th class="num">WSP kWh (HU)</th><th class="num">Interval kWh</th><th></th><th class="num">Metered demand (4080)</th><th class="num">Highest interval</th><th></th><th class="num">Other demand codes</th></tr>` : "";
  // Demand records by period, one column per code and unit (a period can carry both kW and kVA for the same code).
  const dcols = [...new Set(h.demand.map((d) => d.code + "|" + d.uom))].sort();
  const dper = [...h.demand.reduce((m, d) => { const k = d.start + "|" + d.endInclusive; if (!m.has(k)) m.set(k, { start: d.start, end: d.endInclusive, v: {} }); m.get(k).v[d.code + "|" + d.uom] = d.value; return m; }, new Map()).values()].sort((x, y) => x.start.localeCompare(y.start));
  const demandTable = dper.length ? `<h4>Demand records (HD)</h4><div class="tablewrap"><table><thead><tr><th>Demand period</th>${dcols.map((c) => { const [k, u] = c.split("|"); return `<th class="num">${esc(k)}${Core.DEMAND_CODES[k] ? " " + esc(Core.DEMAND_CODES[k]) : ""} (${esc(u)})</th>`; }).join("")}</tr></thead><tbody>
    ${dper.map((d) => `<tr><td>${esc(d.start)} → ${esc(d.end)}</td>${dcols.map((c) => `<td class="num">${d.v[c] === undefined ? "—" : num(d.v[c], 2)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "";
  const cum = h.usage.filter((u) => u.meterType === "C");
  const readTable = cum.length ? `<h4>Usage records with meter reads (HU)</h4><div class="tablewrap"><table><thead><tr><th>Period</th><th>Meter</th><th class="num">From read</th><th class="num">To read</th><th class="num">Multiplier</th><th class="num">kWh (file)</th><th class="num">kWh from reads</th><th></th></tr></thead><tbody>
    ${cum.map((u) => `<tr><td>${esc(u.start)} → ${esc(u.endInclusive)}</td><td>${esc(String(u.meter || "").replace(/^0+/, "") || "—")}</td><td class="num">${num(u.fromRead, 4)} <span class="chip">${esc(u.fromCode || "?")}</span></td><td class="num">${num(u.toRead, 4)} <span class="chip">${esc(u.toCode || "?")}</span></td>
      <td class="num">${num(u.mult, 2)}</td><td class="num">${num(u.kwh, 1)}</td><td class="num">${u.readKwh === undefined ? "—" : num(u.readKwh, 1)}</td><td>${u.readOk === null || u.readOk === undefined ? "—" : u.readOk ? '<span class="pill good">match</span>' : '<span class="pill warn">differs</span>'}</td></tr>`).join("")}</tbody></table></div>
    <p class="fine">Read codes (${esc(Object.entries(h.readCodes || {}).map(([k, v]) => `${k} × ${v}`).join(", "))}) are shown as reported; their definitions are in AUC Rule 004 and are not decoded here.</p>` : "";
  const grouped = h.grouped && h.grouped.length ? `<h4>Billing periods used in the analysis</h4><p class="fine">The usage records are split at month-ends, while demand is measured per meter-read period. The app adds the usage records inside each metered-demand period (code 4080) so every billing period has kWh and demand.</p>
    <div class="tablewrap"><table><thead><tr><th>Billing period</th><th class="num">Days</th><th class="num">kWh</th><th class="num">Usage records</th><th class="num">Metered kW</th><th class="num">Metered kVA</th><th class="num">kW ÷ kVA</th></tr></thead><tbody>
    ${h.grouped.map((g) => `<tr><td>${esc(g.start)} → ${esc(g.endInclusive)}</td><td class="num">${g.days}</td><td class="num">${num(g.kwh, 1)}</td><td class="num">${g.parts}</td><td class="num">${num(g.kw, 2)}</td><td class="num">${num(g.kva, 2)}</td><td class="num">${g.kw && g.kva ? (g.kw / g.kva).toFixed(3) : "—"}</td></tr>`).join("")}</tbody></table></div>
    <p class="fine">kW ÷ kVA uses each period's highest kW and highest kVA, which may not occur at the same moment, so it is an approximate power factor.</p>` : "";
  const plain = !checks.length && !cum.length ? `<div class="tablewrap"><table><thead><tr><th>Usage period</th><th class="num">kWh</th></tr></thead><tbody>${h.usage.map((u) => `<tr><td>${esc(u.start)} → ${esc(u.endInclusive)}</td><td class="num">${num(u.kwh, 1)}</td></tr>`).join("")}</tbody></table></div>` : "";
  return `<div class="hufhead"><b>Standard Alberta HUF (AUC Rule 010)</b>
    <dl class="defs"><dt>Site ID</dt><dd>${esc(H.site)}</dd><dt>Distributor (sender) ID</dt><dd>${esc(H.sender)} <span class="fine">— shown for reference; the Wire Service Provider is still selected manually</span></dd>
    <dt>Tariff rate code in file</dt><dd>${esc(H.rate || "—")} <span class="fine">(the most recent rate code — confirm on an invoice)</span></dd><dt>Profile class</dt><dd>${esc(H.profile || "—")}</dd>
    <dt>Usage period</dt><dd>${esc(H.start)} → ${esc(H.end)}</dd><dt>File created</dt><dd>${esc(H.created)}</dd>
    <dt>Meter</dt><dd>${cum.length ? `Cumulative (read-to-read) meter ${esc([...new Set(cum.map((u) => String(u.meter || "").replace(/^0+/, "")))].join(", "))} · multiplier ${esc([...new Set(cum.map((u) => u.mult))].join(", "))} <span class="fine">— no interval data: load-shape analyses (time of use, peak shaving, battery, solar self-consumption) are not possible from this file</span>` : checks.length ? "Interval meter" : "Not stated"}</dd></dl></div>${rateHint}
    ${h.usage.length ? `<details${cum.length ? " open" : ""}><summary>WSP usage and demand records (${h.usage.length} usage records${codes.length ? `; demand codes ${esc(codes.join(", "))}` : ""})</summary>
    ${grouped}${checks.length ? `<div class="tablewrap"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>` : ""}${readTable}${plain}${checks.length ? "" : demandTable}
    <p class="fine">Code 4080 is "Metered" demand (AUC Rule 004). Other code definitions (AUC Rule 004, Table A5-15) are not verified in this app, so their values are shown as reported and not used in calculations.</p></details>` : ""}`;
}
function issueTable(issues) {
  if (!issues.length) return `<p class="notice good">No data problems found.</p>`;
  return `<div class="tablewrap"><table><thead><tr><th>Severity</th><th>Issue</th><th>Count</th><th>Examples</th></tr></thead><tbody>${issues.map((i) => `<tr><td><span class="pill ${i.severity === "warning" ? "warn" : i.severity === "error" ? "bad" : "muted"}">${i.severity}</span></td><td>${esc(i.message)}</td><td class="num">${i.count ?? ""}</td><td class="fine">${esc((i.examples || []).join(", "))}</td></tr>`).join("")}</tbody></table></div>`;
}
function invoiceForm(s) {
  const L = st.pending.invLines && st.pending.invSite === s.id ? st.pending.invLines : [{ name: "", amount: "", category: "distribution" }];
  return `<form id="invform" data-site="${s.id}" class="invform">
    <div class="formgrid four"><label>Period start<input type="date" id="iv_start" required></label><label>Period end<input type="date" id="iv_end" required></label>
      <label>Rate code on invoice<input id="iv_rate" placeholder="D300"></label><label>Billed kWh<input id="iv_kwh" inputmode="decimal"></label>
      <label>Metered kW<input id="iv_kw" inputmode="decimal"></label><label>Metered kVA<input id="iv_kva" inputmode="decimal"></label><label>Billing demand (${esc(Core.demandUnit(s.wsp, s.rate) || "kVA")})<input id="iv_bd" inputmode="decimal"></label>
      <label>On-peak kWh<input id="iv_on" inputmode="decimal"></label><label>Off-peak kWh<input id="iv_off" inputmode="decimal"></label>
      <label>Invoice total $<input id="iv_total" inputmode="decimal"></label></div>
    <div class="checks"><label><input type="checkbox" id="iv_incl" checked> End date is the last day of service (inclusive)</label></div>
    <table class="lineedit"><thead><tr><th>Invoice line</th><th>Amount $</th><th>Category</th><th></th></tr></thead><tbody>
      ${L.map((l, k) => `<tr><td><input data-li="name" data-k="${k}" value="${esc(l.name)}" aria-label="Line name"></td><td><input data-li="amount" data-k="${k}" value="${esc(l.amount)}" inputmode="decimal" aria-label="Amount"></td>
        <td><select data-li="category" data-k="${k}" aria-label="Category">${CATS.map((c) => `<option ${c === l.category ? "selected" : ""}>${c}</option>`).join("")}</select></td><td><button type="button" class="ghost small" data-act="rmline" data-k="${k}">✕</button></td></tr>`).join("")}
    </tbody></table>
    <div class="row gap"><button type="button" class="ghost small" data-act="addline">Add line</button></div>
    <div class="checks"><label><input type="checkbox" id="iv_ver"> I have checked these values against the invoice (marks it verified)</label></div>
    <button class="primary" type="submit">Save invoice</button></form>`;
}
async function readHufTables(f) {
  if (/\.(xlsx|xlsm)$/i.test(f.name)) return (await Kit.readXlsx(await f.arrayBuffer())).map((x) => x.rows);
  if (/\.xls$/i.test(f.name)) {
    if (typeof XLSX === "undefined") throw new Error("Old-format .xls files need the legacy reader, which did not load. Save the file as .xlsx or CSV and upload that instead.");
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    return wb.SheetNames.map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }));
  }
  return [Core.parseCSV(await f.text())];
}
function readInvLines() { return $$("[data-li]").reduce((acc, el) => { const k = +el.dataset.k; acc[k] = acc[k] || {}; acc[k][el.dataset.li] = el.value; return acc; }, []); }
after.setup = () => {
  const p = project();
  $("#projinfo").addEventListener("submit", async (e) => { e.preventDefault(); p.name = $("#pi_name").value.trim() || p.name; p.location = $("#pi_loc").value.trim(); p.contact = $("#pi_contact").value.trim(); await saveProject(p); render(); toast("Project details saved."); });
  $("#addsite").addEventListener("submit", async (e) => {
    e.preventDefault(); const name = $("#as_name").value.trim(), wsp = $("#as_wsp").value;
    if (!name || !wsp) return toast("Site name and a manually selected Wire Service Provider are required.", "bad");
    const s = blankSite(name, wsp); s.siteCode = $("#as_code").value.trim(); s.rate = $("#as_rate").value.trim().toUpperCase(); s.rateSource = s.rate ? "user_entered" : "unknown";
    const hf = $("#as_file") && $("#as_file").files[0];
    p.sites.push(s); await saveProject(p); st.editSite = s.id;
    if (hf) {
      try { const tables = await readHufTables(hf); st.pending.upload = { siteId: s.id, name: hf.name, tables, mapping: null };
        try { st.pending.upload.res = Core.importRows(tables, { conv: st.pending.conv || "auto", label: st.pending.label || "auto", mapping: null }); } catch (err) { st.pending.upload.error = err.message; }
      } catch (err) { st.pending.upload = { siteId: s.id, name: hf.name, error: err.message }; }
      render(); toast("Site added. Check the HUF preview in Step 1, then press \"Save this file to the site\".");
    } else { render(); toast("Site added. Upload its HUF in Step 1."); }
  });
  const asf = $("#as_file");
  if (asf) asf.addEventListener("change", () => { const f = asf.files[0]; const n = $("#as_fname"); if (n) n.textContent = f ? f.name : "";
    const nm = $("#as_name"); if (f && nm && !nm.value) { const m = /(\d{13})/.exec(f.name); nm.value = m ? "Site " + m[1] : ""; } });
  const sf = $("#siteform");
  if (sf) sf.addEventListener("submit", async (e) => {
    e.preventDefault(); const s = p.sites.find((x) => x.id === sf.dataset.id); const v = (id) => { const el = $("#se_" + id); return el ? el.value.trim() : ""; };
    const ck = (id, cur) => { const el = $("#se_" + id); return el ? el.checked : cur; };
    const pf = optNum(v("pf")), share = optNum(v("share"));
    if (pf !== null && (pf < 0.5 || pf > 1)) return toast("Power factor must be between 0.5 and 1.0.", "bad");
    if (share !== null && (share < 0 || share > 1)) return toast("On-Peak share must be between 0 and 1.", "bad");
    const oldWsp = s.wsp;
    Object.assign(s, { name: v("name") || s.name, wsp: $("#se_wsp").value, rate: v("rate").toUpperCase(), rateSource: $("#se_src").value, siteCode: v("code"), meterId: v("meter"),
      voltage: $("#se_volt").value, contract: optNum(v("contract")), retailer: v("retailer"), retailRate: optNum(v("rrate")), retailAdmin: optNum(v("radmin")), retailAdders: optNum(v("radd")), lineLossPct: optNum(v("rloss")),
      lafPct: $("#se_lafp") ? optNum(v("lafp")) : s.lafPct, lafEnergy: $("#se_lafe") ? optNum(v("lafe")) : s.lafEnergy, inCalgary: ck("calg", s.inCalgary), primaryPre2009: ck("prim", s.primaryPre2009), gst: ck("gst", s.gst), custXfmr: ck("xfmr", s.custXfmr),
      municipalPct: $("#se_mun") ? optNum(v("mun")) : s.municipalPct ?? null, municipalApplies: ck("munap", s.municipalApplies !== false), poolPrice: $("#se_pool") ? optNum(v("pool")) : s.poolPrice ?? null,
      contractKm: $("#se_km") ? optNum(v("km")) : s.contractKm ?? null,
      fbcKva: $("#se_fbkva") ? $("#se_fbkva").checked : s.fbcKva ?? false, fbcBill: $("#se_fbe1") ? { billDate: v("fbdate"), basic: optNum(v("fbbasic")), e1: optNum(v("fbe1")), blk1: optNum(v("fbblk")), e2: optNum(v("fbe2")), dem: optNum(v("fbdem")), thr: optNum(v("fbthr")), unit: $("#se_fbunit").value } : s.fbcBill ?? null,
      periodSource: $("#se_per") ? $("#se_per").value : s.periodSource || "auto",
      facilityType: $("#se_ftype") ? $("#se_ftype").value : s.facilityType || "",
      pf, share, priorPeak: optNum(v("prior")), priorPeakKva: $("#se_priork") ? optNum(v("priork")) : s.priorPeakKva ?? null, demandConfirmed: $("#se_conf").checked, hours: v("hours"), equipment: v("equip"), der: v("der"), notes: v("notes") });
    { const ci = { ...(s.contractInfo || {}) }; for (const [k] of CONTRACT_KEYS) { const el = $("#se_c_" + k); if (!el) continue; const x = el.value.trim(); if (x) ci[k] = /_pct$|_kwh$|_fee$/.test(k) && !isNaN(+x) ? +x : x; else delete ci[k]; }
      s.contractInfo = Object.keys(ci).length ? ci : null;
      if ($("#se_evn")) { const evn = optNum(v("evn")), evkw = optNum(v("evkw")), evkwh = optNum(v("evkwh"));
        s.ev = evn > 0 && evkw > 0 && evkwh > 0 ? { count: evn, kw: evkw, kwhDay: evkwh, window: $("#se_evw").value, days: $("#se_evd").value } : null; }
      if ($("#se_po_coown_earn1")) { const po = {};
        for (const k of ["coown", "owned"]) { const q = {};
          for (const [f] of Core.PARTNER_QUOTE_FIELDS) { const raw = v(`po_${k}_${f}`); if (raw === null || raw === undefined || String(raw).trim() === "") continue;
            if (/^(date|ref)$/.test(f)) q[f] = String(raw).trim(); else { const n = optNum(raw); if (n !== null) q[f] = /Irr$/.test(f) ? n / 100 : n; } }
          if (Object.keys(q).length) po[k] = q; }
        s.partnerOffers = Object.keys(po).length ? po : null; }
      const pt = Core.parseRetailTerms($("#se_terms") ? $("#se_terms").value : ""); if (pt.bad.length) toast(`Dated price line not understood: "${pt.bad[0]}"`, "bad"); s.retailTerms = pt.terms; }
    if (s.wsp !== oldWsp && Core.engineAvailable(s.wsp) && !Core.ratesFor(s.wsp).includes(s.rate)) { s.rate = ""; s.rateSource = "unknown"; }
    await saveProject(p); render(); toast(s.wsp !== oldWsp ? "Site saved. Choose the rate code for the new Wire Service Provider." : "Site saved. Results update on the Dashboard.");
  });
  const up = $("#up_file");
  if (up) {
    const reimport = () => { const u = st.pending.upload; if (!u || !u.tables) return;
      try { u.res = Core.importRows(u.tables, { conv: $("#up_conv").value, label: $("#up_label").value, mapping: u.mapping }); u.error = null; } catch (err) { u.error = err.message; u.res = null; }
      st.pending.conv = $("#up_conv").value; st.pending.label = $("#up_label").value; render(); };
    up.addEventListener("change", async (e) => {
      const f = e.target.files[0]; if (!f) return; const siteId = up.dataset.site;
      try {
        const tables = await readHufTables(f);
        st.pending.upload = { siteId, name: f.name, tables, mapping: null };
        reimport();
      } catch (err) { st.pending.upload = { siteId, name: f.name, error: err.message }; render(); }
    });
    $("#up_conv").addEventListener("change", reimport); $("#up_label").addEventListener("change", reimport);
  }
  scanWire();
  const inv = $("#invform");
  if (inv) inv.addEventListener("submit", async (e) => {
    e.preventDefault(); const s = p.sites.find((x) => x.id === inv.dataset.site); const g = (id) => $("#iv_" + id).value.trim();
    const start = g("start"), end = g("end");
    if (!start || !end || end < start) return toast("Enter a valid billing period (end on or after start).", "bad");
    const lines = readInvLines().filter((l) => l && l.name && l.name.trim()).map((l) => ({ name: l.name.trim(), amount: optNum(l.amount) || 0, category: l.category }));
    s.invoices.push({ id: uid(), start, end, inclusive: $("#iv_incl").checked, rate: g("rate").toUpperCase() || null, kwh: optNum(g("kwh")), kw: optNum(g("kw")), kva: optNum(g("kva")), bd: optNum(g("bd")),
      on: optNum(g("on")), off: optNum(g("off")), total: optNum(g("total")), lines, verified: $("#iv_ver").checked });
    if ($("#iv_ver").checked && g("rate") && !s.rate) { s.rate = g("rate").toUpperCase(); s.rateSource = "invoice"; }
    st.pending.invLines = null; await saveProject(p); render(); toast("Invoice saved.");
  });
};

/* ---------------------------------------------------------------- analyze */
const pctIn = (v, d) => +(((v === undefined || v === null) ? d : v) * 100).toFixed(2);
const siteOpts = (sel, anyData) => { const p = project(); return `<option value="all">All sites</option>` + (p ? p.sites : []).filter((x) => x.files.some((f) => f.dataType === "interval" || (anyData && f.dataType === "billing_period"))).map((x) => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.name)}</option>`).join(""); };
function placementForm(o) {
  const P = o.placement || {}, D = Core.PLACEMENT_DEFAULTS, v = (k) => P[k] ?? D[k] ?? "";
  return `<fieldset><legend><label><input type="checkbox" id="op_plc" ${o.placement ? "checked" : ""}> Include a third-party placement scenario (needs the solar scenario)</label></legend>
    <p class="fine">A partner owns and maintains solar (and PF correction) on one meter, keeps the bill savings and export credits, and pays the customer a monthly credit, with a buyout that steps down to $1. Structure from an onBuild placement proposal (case B); the defaults are that offer's terms. The result runs the checks that proposal skipped (contract, sizing, export share, export rate, PF ratchet lag, DC/AC, customer of record, roof, other meters).</p>
    <div class="formgrid four"><label>Host site<select id="pl_site">${siteOpts(P.site, true)}</select></label>
      <label>Monthly credit to the customer $<input id="pl_credit" value="${v("creditMonth")}" inputmode="decimal"></label><label>Term years<input id="pl_term" value="${v("termYears")}" inputmode="decimal"></label>
      <label>Buyout opens at year<input id="pl_byr" value="${v("buyoutYear")}" inputmode="decimal"></label><label>Buyout price then $<input id="pl_bpr" value="${v("buyoutPrice")}" inputmode="decimal"></label>
      <label>Buyout steps down $/yr<input id="pl_bst" value="${v("buyoutStep")}" inputmode="decimal"></label><label>Solar installed cost $ (blank = solar scenario)<input id="pl_caps" value="${P.capexSolar ?? ""}" inputmode="decimal"></label>
      <label>PF correction installed cost $<input id="pl_capp" value="${P.capexPfc ?? ""}" inputmode="decimal"></label><label>Owner O&amp;M $/yr<input id="pl_om" value="${P.om ?? ""}" inputmode="decimal"></label>
      <label>Roof remaining life, years<input id="pl_roof" value="${P.roofLifeYears ?? ""}" inputmode="decimal"></label><label>Equipment life, years<input id="pl_life" value="${v("life")}" inputmode="decimal"></label>
      <label>Discount rate %<input id="pl_disc" value="${+(v("discount") * 100).toFixed(2)}" inputmode="decimal"></label>
      <label>Other sites that move retailer with it<select id="pl_also" multiple size="3">${(project() ? project().sites : []).map((x) => `<option value="${x.id}" ${(P.alsoMoves || []).map(String).includes(String(x.id)) ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label></div>
    <div class="checks"><label><input type="checkbox" id="pl_pfc" ${P.includePfc !== false ? "checked" : ""}> Include PF correction on the host meter</label>
      <label><input type="checkbox" id="pl_tax" ${P.ownerTaxable !== false ? "checked" : ""}> Owner is taxable (claims the investment tax credit)</label>
      <label><input type="checkbox" id="pl_htax" ${P.hostTaxable ? "checked" : ""}> Customer is taxable (for the direct-purchase comparison)</label></div></fieldset>`;
}
function vAnalyze() {
  const o = st.opts; const y = (o.solar && o.solar.yields) || Array(12).fill("");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `<form class="panel" id="optform"><h2>Analyze energy costs</h2>
    <p class="lead">Forward-looking savings apply the tariff in effect on the chosen date to the trailing 12 months of usage. Historical-rate results are shown alongside.</p>
    <div class="formgrid three">
      <label>Evaluate at tariffs in effect on<input type="date" id="op_date" value="${Core.iso(o.rateDate)}"></label>
      <label>Customer share of savings % (performance model)<input id="op_share" value="${o.share}" inputmode="decimal"></label>
      <label>PF correction cost $/kVAR (from a quote; optional)<input id="op_pfc" value="${o.pfCost ?? ""}" inputmode="decimal"></label>
      <label>Proposed contract demand (optional, in the rate's demand unit)<input id="op_cd" value="${o.contractProposed ?? ""}" inputmode="decimal"></label></div>
    <fieldset><legend><label><input type="checkbox" id="op_bat" ${o.battery ? "checked" : ""}> Include a battery scenario</label></legend>
      <div class="formgrid four"><label>Site<select id="b_site">${siteOpts(o.battery && o.battery.site)}</select></label><label>Power kW<input id="b_kw" value="${o.battery ? o.battery.kw : ""}" inputmode="decimal"></label><label>Energy kWh<input id="b_kwh" value="${o.battery ? o.battery.kwh : ""}" inputmode="decimal"></label>
      <label>Round-trip efficiency<input id="b_rte" value="${o.battery ? o.battery.rte : 0.88}" inputmode="decimal"></label><label>Installed cost $<input id="b_cap" value="${o.battery && o.battery.capex ? o.battery.capex : ""}" inputmode="decimal"></label>
      <label>O&amp;M $/yr<input id="b_om" value="${o.battery && o.battery.om ? o.battery.om : ""}" inputmode="decimal"></label></div></fieldset>
    <fieldset><legend><label><input type="checkbox" id="op_sol" ${o.solar ? "checked" : ""}> Include a solar scenario</label></legend>
      <p class="fine">Production comes from one of three places: an Aurora export (hourly CSV, or the 12 monthly kWh from the report), a PVWatts export, or the quick roof estimate below when no design exists yet. An hourly file gives a real production shape instead of a clear-sky estimate. Sites with a cumulative meter are valued month by month, cautious to full (02 Method and defaults).</p>
      ${designPanel()}
      ${quickSolarForm()}
      <div class="row gap"><label class="filebtn">Import Aurora or PVWatts CSV<input type="file" id="pv_file" accept=".csv,.txt,.xlsx"></label><span class="fine">Aurora hourly file: enter the design's kW DC first.</span>
        ${st.pending.pv ? `<span class="fine">${esc(st.pending.pv.name)}: ${esc(st.pending.pv.kind)} data, ${num(st.pending.pv.kwdc, 1)} kW DC modelled, ${num(st.pending.pv.annual)} kWh/yr (${num(st.pending.pv.annual / st.pending.pv.kwdc)} kWh/kWp)</span>` : ""}</div>
      ${st.pending.pv && st.pending.pv.hourly ? `<div class="checks"><label><input type="checkbox" id="s_hourly" ${!o.solar || o.solar.hourly ? "checked" : ""}> Use the hourly production profile</label></div>` : ""}
      <div class="formgrid four"><label>Site<select id="s_site">${siteOpts(o.solar && o.solar.site, true)}</select></label><label>System size kWp (DC)<input id="s_kwp" value="${o.solar ? o.solar.kwp : st.pending.pv ? st.pending.pv.kwdc : ""}" inputmode="decimal"></label>
      <label>Inverter size kW AC (for the 150 kW line)<input id="s_kwac" value="${o.solar && o.solar.kwac ? o.solar.kwac : ""}" inputmode="decimal"></label>
      <label>Export credit $/kWh (blank = bill / contract, then the micro-generation rule)<input id="s_exp" value="${o.solar && o.solar.exportRate ? o.solar.exportRate : ""}" inputmode="decimal"></label>
      <label>Expected pool price $/kWh (150 kW+ or interval meter; blank = AESO prices, then Settings)<input id="s_pool" value="${o.solar && o.solar.poolPrice ? o.solar.poolPrice : ""}" inputmode="decimal"></label>
      <label>Installed cost $<input id="s_cap" value="${o.solar && o.solar.capex ? o.solar.capex : ""}" inputmode="decimal"></label><label>O&amp;M $/yr<input id="s_om" value="${o.solar && o.solar.om ? o.solar.om : ""}" inputmode="decimal"></label>
      <label>Savings escalation %/yr<input id="s_esc" value="${pctIn(o.solar && o.solar.esc, Core.SOLAR_METHOD.esc)}" inputmode="decimal"></label><label>Module degradation %/yr<input id="s_deg" value="${pctIn(o.solar && o.solar.degr, Core.SOLAR_METHOD.degr)}" inputmode="decimal"></label>
      <label>Investment tax credit % of solar cost<input id="s_itc" value="${pctIn(o.solar && o.solar.itcRate, Core.SOLAR_METHOD.itcRate)}" inputmode="decimal"></label><label>Customer tax rate %<input id="s_tax" value="${pctIn(o.solar && o.solar.taxRate, Core.SOLAR_METHOD.taxRate)}" inputmode="decimal"></label></div>
      <p class="fine">Defaults from ${esc(Core.SOLAR_METHOD.source)}: ${+(Core.SOLAR_METHOD.esc * 100).toFixed(2)}% escalation, ${Core.SOLAR_METHOD.years} years, ${Core.SOLAR_METHOD.itcRate * 100}% Clean Technology Investment Tax Credit on the solar cost (eligibility confirmed by the customer's tax advisor), CCA ${Core.SOLAR_METHOD.ccaFirst * 100}% then ${Core.SOLAR_METHOD.ccaRate * 100}%, ${Core.SOLAR_METHOD.taxRate * 100}% tax rate. Use the customer's own tax rate if known.</p>
      <div class="row gap"><label class="inline">Monthly values below are <select id="s_yunit"><option value="perkwp">kWh per kWp</option><option value="total">total kWh for the system (e.g. from the Aurora report)</option></select></label>${o.solar && o.solar.basis ? `<span class="pill ${o.solar.basis === "quick" ? "warn" : "muted"}">production: ${esc({ quick: "ROUGH quick estimate", aurora: "Aurora", pvwatts: "PVWatts", typed: "typed in" }[o.solar.basis] || o.solar.basis)}</span>` : ""}</div>
      <div class="yields">${months.map((m, i) => `<label>${m}<input id="y_${i}" value="${y[i] !== "" && y[i] !== undefined && y[i] !== null ? +Number(y[i]).toFixed(2) : ""}" inputmode="decimal"></label>`).join("")}</div>
      <div class="formgrid three"><label>Name of this design<input id="s_name" value="${esc((o.solar && o.solar.name) || "")}" placeholder="e.g. onBuild proposal, Aurora v2"></label>
        <label>Size the system against<select id="s_agg"><option value="site">This site's meter only (Micro-Generation Regulation)</option><option value="all" ${o.solar && o.solar.sizeAgainst === "all" ? "selected" : ""}>All sites combined (needs the WSP's written OK)</option></select></label></div>
      <h4>Second design to compare (optional)</h4>
      <p class="fine">For two designs in circulation for the same site. Uses the monthly shape above, scaled to its own yearly kWh.</p>
      <div class="formgrid four"><label>Name<input id="s2_name" value="${esc((o.solarDesigns && o.solarDesigns[0] && o.solarDesigns[0].name) || "")}"></label>
        <label>kWp (DC)<input id="s2_kwp" value="${(o.solarDesigns && o.solarDesigns[0] && o.solarDesigns[0].kwp) || ""}" inputmode="decimal"></label>
        <label>kW AC<input id="s2_kwac" value="${(o.solarDesigns && o.solarDesigns[0] && o.solarDesigns[0].kwac) || ""}" inputmode="decimal"></label>
        <label>Production kWh/yr<input id="s2_kwh" value="${(o.solarDesigns && o.solarDesigns[0] && o.solarDesigns[0].kwh) || ""}" inputmode="decimal"></label>
        <label>Installed cost $<input id="s2_cap" value="${(o.solarDesigns && o.solarDesigns[0] && o.solarDesigns[0].capex) || ""}" inputmode="decimal"></label></div></fieldset>
    ${placementForm(o)}
    <button class="primary big" type="submit">Analyze Energy Costs</button><span id="busy" class="fine" hidden>Processing usage, loading verified tariffs, recalculating bills…</span></form>`;
}
after.analyze = () => {
  const dfile = $("#design_file"); if (dfile) dfile.addEventListener("change", (e) => { const f = e.target.files[0]; if (f) designScan(f); });
  $("#pv_file").addEventListener("change", async (e) => { const f = e.target.files[0]; if (!f) return;
    try { const r = await importPVWatts(f); if (!st.opts.solar) st.opts.solar = { kwp: r.kwdc, yields: r.yields, hourly: r.hourly }; else Object.assign(st.opts.solar, { yields: r.yields, hourly: r.hourly });
      render(); $("#op_sol").checked = true; toast(`PVWatts ${r.kind} data imported.`); } catch (err) { toast(err.message, "bad"); } });
  $("#optform").addEventListener("submit", (e) => {
    e.preventDefault(); const o = st.opts; const g = (id) => $("#" + id).value;
    const d = g("op_date"); if (!d) return toast("Choose a tariff date.", "bad");
    o.rateDate = Core.dayOf(d); o.share = Math.min(100, Math.max(0, optNum(g("op_share")) ?? 50)); o.pfCost = optNum(g("op_pfc")); o.contractProposed = optNum(g("op_cd"));
    if ($("#op_bat").checked) { const kw = optNum(g("b_kw")), kwh = optNum(g("b_kwh")); if (!kw || !kwh) return toast("The battery scenario needs power (kW) and energy (kWh).", "bad"); o.battery = { kw, kwh, rte: optNum(g("b_rte")) || 0.88, capex: optNum(g("b_cap")), om: optNum(g("b_om")), site: g("b_site") }; } else o.battery = null;
    if ($("#op_sol").checked) { const kwp = optNum(g("s_kwp")); const ys = Array.from({ length: 12 }, (_, i) => optNum(g("y_" + i)));
      if (!kwp || ys.some((v) => v === null)) return toast("The solar scenario needs a kWp size and all 12 monthly yields.", "bad");
      if (g("s_yunit") === "total") ys.forEach((v, i) => { ys[i] = v / kwp; });
      const pb = st.pending.prodBasis, same = pb && Math.abs(pb.kwp - kwp) < 0.05 && pb.yields.every((v, i) => Math.abs(v - ys[i]) < 0.01);
      const hourly = st.pending.pv && st.pending.pv.hourly && $("#s_hourly") && $("#s_hourly").checked ? st.pending.pv.hourly : null;
      const fr = (id, d) => (optNum(g(id)) ?? d * 100) / 100, M = Core.SOLAR_METHOD;
      o.solar = { site: g("s_site"), kwp, kwac: optNum(g("s_kwac")), yields: ys, hourly, exportRate: optNum(g("s_exp")), poolPrice: optNum(g("s_pool")), capex: optNum(g("s_cap")), om: optNum(g("s_om")) || 0,
        degr: fr("s_deg", M.degr), esc: fr("s_esc", M.esc), itcRate: fr("s_itc", M.itcRate), taxRate: fr("s_tax", M.taxRate),
        basis: same ? pb.basis : "typed", basisNote: same ? pb.note : null, quick: same && pb.basis === "quick" ? pb.quick : null,
        name: g("s_name").trim() || null, sizeAgainst: g("s_agg") === "all" ? "all" : "site" };
      { const qa = st.pending.quickAuto; if (o.solar.basis === "quick" && qa) {
        if (qa.kwac !== undefined && o.solar.kwac !== null && Math.abs(o.solar.kwac - qa.kwac) < 0.05) o.solar.kwacAuto = true;
        if (qa.capex !== undefined && o.solar.capex !== null && Math.abs(o.solar.capex - qa.capex) < 1) o.solar.capexAuto = true; } }
      const k2 = optNum(g("s2_kwp")), e2 = optNum(g("s2_kwh")), tot = ys.reduce((a, x) => a + x, 0);
      o.solarDesigns = k2 && e2 && tot > 0 ? [{ name: g("s2_name").trim() || "Design B", kwp: k2, kwac: optNum(g("s2_kwac")), kwh: e2, capex: optNum(g("s2_cap")),
        yields: ys.map((x) => x / tot * e2 / k2), basisNote: `Second design: ${k2} kW DC, ${e2} kWh/yr entered; monthly split from the first design's shape (ASSUMED).` }] : [];
    } else { o.solar = null; o.solarDesigns = []; }
    if ($("#op_plc").checked) {
      if (!o.solar) return toast("The placement scenario needs the solar scenario.", "bad");
      const pn = (id, d) => optNum(g(id)) ?? d, D = Core.PLACEMENT_DEFAULTS;
      o.placement = { site: g("pl_site") === "all" ? o.solar.site : g("pl_site"), creditMonth: pn("pl_credit", D.creditMonth), termYears: pn("pl_term", D.termYears), buyoutYear: pn("pl_byr", D.buyoutYear),
        buyoutPrice: pn("pl_bpr", D.buyoutPrice), buyoutStep: pn("pl_bst", D.buyoutStep), capexSolar: optNum(g("pl_caps")), capexPfc: optNum(g("pl_capp")), om: optNum(g("pl_om")) || 0,
        roofLifeYears: optNum(g("pl_roof")), life: pn("pl_life", D.life), discount: pn("pl_disc", D.discount * 100) / 100, includePfc: $("#pl_pfc").checked, ownerTaxable: $("#pl_tax").checked, hostTaxable: $("#pl_htax").checked,
        alsoMoves: [...$("#pl_also").selectedOptions].map((x) => x.value).filter((x) => x !== g("pl_site")) };
    } else o.placement = null;
    $("#busy").hidden = false;
    setTimeout(() => { try { runAnalysis(true); const p = project(); if (p.status === STATUSES[0]) { p.status = "Internal review"; saveProject(p); } st.tab = "dashboard"; render(); toast("Analysis complete."); } catch (err) { $("#busy").hidden = true; toast(err.message, "bad"); } }, 30);
  });
};

/* ---------------------------------------------------------------- dashboard */
const CONF_CLASS = { VERIFIED: "good", ESTIMATED: "warn", "INVESTIGATION REQUIRED": "muted" };
const confPill = (c) => `<span class="pill ${CONF_CLASS[c]}">${esc(c)}</span>`;
function allOpps(res) { return res.sites.flatMap((s) => (s.opps || []).map((o) => ({ ...o, _site: s }))); }
function vDashboard() {
  const res = runAnalysis(); const p = project();
  if (!p.sites.some((s) => s.files.length)) return `<div class="panel"><h2>No usage data yet</h2><p>Add a site and upload its Historical Usage File on the Setup &amp; data tab.</p><button class="primary" data-act="tab" data-tab="setup">Go to Setup &amp; data</button></div>`;
  const S = res.summary; const opps = allOpps(res);
  const k = st.sort.k, dir = st.sort.dir;
  const sorted = [...opps].sort((a, b) => { const av = a[k] ?? -Infinity, bv = b[k] ?? -Infinity; return (typeof av === "string" ? av.localeCompare(bv) : av - bv) * dir; });
  const sel = opps.find((o) => o.key === st.oppSel) || sorted[0];
  const th = (key, label, cls = "") => `<th class="${cls}"><button class="sort" data-sort="${key}">${label}${k === key ? (dir < 0 ? " ▾" : " ▴") : ""}</button></th>`;
  const share = res.opts.share;
  return `<section class="kpis">
    <div class="kpi"><span>Sites</span><b>${S.sites}</b><small>${S.engineSites} with a verified tariff</small></div>
    <div class="kpi"><span>Annual consumption</span><b>${num(S.kwh)}<i> kWh</i></b><small>all sites, annualized</small></div>
    <div class="kpi"><span>Known annual charges</span><b>${money(S.cost)}</b><small>${S.complete ? "complete" : "incomplete — see missing info"}</small></div>
    <div class="kpi accent"><span>Verified savings</span><b>${money(S.ver)}<i>/yr</i></b><small>${S.ver ? "combined, no double counting" : "none yet — confirm billed demand on an invoice to firm up estimates"}</small></div>
    <div class="kpi"><span>Including estimates</span><b>${money(S.all)}<i>/yr</i></b><small>${S.inv} item(s) need investigation</small></div>
  </section>
  ${(S.contractGroups || []).map((g) => `<div class="notice ${g.cases.some((c) => c.ok === false) ? "bad" : "warn"}"><b>Retail contract group — ${esc(g.name)}:</b> ${esc(g.sites.join(", "))}. ${esc(g.note)} Plan ${num(g.plan)} kWh (${esc(g.planSrc)}); trailing year ${num(g.base)} kWh.
    ${g.cases.map((c) => `<br>${esc(c.name)}: ${c.annualPct === null ? "—" : Math.round(c.annualPct * 100) + "% of plan"}${c.worst ? `, lowest month ${(c.worst.pct * 100).toFixed(1)}% (month ${c.worst.month})` : ""} — ${c.ok === null ? "no band to test" : c.ok ? "inside the band" : "<b>outside the band</b>"}`).join("")}</div>`).join("")}
  ${S.unavailable.length ? `<div class="notice warn">${S.unavailable.map((u) => `<b>${esc(u.site)}</b> (${esc(u.wsp)}): ${esc(u.reason)}`).join("<br>")}</div>` : ""}
  ${S.admPerf ? `<p class="fine">Performance model (administrative items only): gross ${money(S.admPerf)}/yr → customer ${money(S.admPerf * share / 100)} (${share}%), Solar YYC ${money(S.admPerf * (100 - share) / 100)}.</p>` : ""}
  <section class="panel"><h2>Opportunities</h2>
    ${opps.length ? `<div class="tablewrap"><table class="opps"><thead><tr>${th("site", "Site")}${th("title", "Opportunity")}${th("category", "Category")}${th("annual", "Savings / yr", "num")}${th("year1", "Year 1", "num")}${th("cost", "Cost", "num")}${th("conf", "Confidence")}${th("score", "Priority")}</tr></thead>
    <tbody>${sorted.map((o) => `<tr class="${o.key === (sel && sel.key) ? "sel" : ""}" data-opp="${esc(o.key)}" tabindex="0"><td>${esc(o.site)}</td><td>${esc(o.title)}</td><td>${esc(o.category)}</td><td class="num">${o.annual === null || o.annual === undefined ? (o.unitPerKw ? `<span class="fine">${money(o.unitPerKw)}/kW·yr</span>` : "TBD") : money(o.annual)}</td><td class="num">${o.year1 === null || o.year1 === undefined ? "" : money(o.year1)}</td><td class="num">${o.cost === null || o.cost === undefined ? "—" : money(o.cost)}</td><td>${confPill(o.conf)}</td><td><span class="prio ${o.priority.toLowerCase()}">${o.priority}</span></td></tr>`).join("")}</tbody></table></div>
    <p class="fine">Values are standalone and not additive within a site. Each site's combined result is recalculated in one pass.</p>` : `<p class="empty">No savings opportunity has been established yet. That can be a valid conclusion — check the missing information below.</p>`}
  </section>
  ${sel ? oppDetail(sel, share) : ""}
  <section class="panel"><h2>Sites</h2><div class="segs">${res.sites.map((s, i) => `<button data-site="${i}" aria-selected="${i === st.siteSel}">${esc(s.site.name)}</button>`).join("")}</div>
  ${siteDetail(res.sites[Math.min(st.siteSel, res.sites.length - 1)])}</section>`;
}
/** Solar cash-flow summary (02 Method and defaults) and, for cumulative meters, the period-by-period production table. */
function solarDetail(o) {
  const f = o.finance, R = o.periodRows, P = o.peaks; let h = "";
  if (o.clubRows) { const K = Core.SOLAR_CLUB, c = solarClubChecked(), r2 = (x) => money(x, 0);
    h += `<p class="fine">${c.all ? "Solar Club rates checked by a reviewer." : `<span class="pill warn">rates not checked</span> ${c.n} of ${c.total} Solar Club items ticked in Tariff database; this scenario stays out of proposals until all are.`}</p>
    <table><tr><th>Billing period</th><th class="n">Use kWh</th><th class="n">Solar kWh</th><th class="n">Net kWh</th><th>Best rate</th><th class="n">Club cost</th><th>Usual season</th><th class="n">Season cost</th><th class="n">Current rate cost</th></tr>${o.clubRows.map((r) => `<tr><td>${esc(r.start)} → ${esc(r.end)}</td><td class="n">${num(r.use)}</td><td class="n">${num(r.prod)}</td><td class="n">${num(r.net)}</td><td>${r.best} ${r.best === "HI" ? (K.hi * 100).toFixed(2) : (K.lo * 100).toFixed(2)}¢</td><td class="n">${r2(r.bestCost)}</td><td>${r.season}</td><td class="n">${r2(r.seasonCost)}</td><td class="n">${r.curCost === null ? "—" : r2(r.curCost)}</td></tr>`).join("")}</table>
    <p class="fine">MEASURED use; CALCULATED production and costs. Negative cost = a credit. Retail energy only.</p>`; }
  if (o.demandUpside !== null && o.demandUpside !== undefined) h += `<p class="fine"><b>Demand charges in the model:</b> ${o.demandUpside >= 0 ? "down" : "up"} ${money(Math.abs(o.demandUpside))}/yr (ESTIMATED, not in the headline). Check when each month's peak happens before saying anything about demand.</p>`;
  if (P && P.length) h += `<table><tr><th>Month's peak (local, interval start)</th><th class="num">Peak</th><th class="num">Modelled solar kW then</th></tr>${P.map((x) => `<tr><td>${esc(x.at)}</td><td class="num">${num(x.peak, 1)}</td><td class="num">${num(x.solarKw, 1)}</td></tr>`).join("")}</table>`;
  if (o.options && o.options.length > 1) { const K = Core.SOLAR_COST;
    h += `<h3>Solar size options <span class="pill warn">internal · ROUGH</span></h3><table><tr><th>Size</th><th>Why this size</th><th class="num">kW AC</th><th class="num">kWh/yr</th><th class="num">Used on site</th><th class="num">Savings/yr</th><th class="num">Est. cost</th><th class="num">Simple payback</th><th class="num">Effective payback</th><th class="num">IRR</th></tr>${o.options.map((x) => x.error ? `<tr><td>${num(x.kwp, 1)} kW DC</td><td colspan="9" class="fine">${esc(x.error)}</td></tr>`
      : `<tr><td>${num(x.kwp, 1)} kW DC</td><td>${esc(x.why)}</td><td class="num">${x.kwac ? num(x.kwac, 1) : "—"}</td><td class="num">${num(x.production)}</td><td class="num">${pct(x.selfPct)}</td><td class="num">${money(x.annual)}</td><td class="num">${money(x.cost)}</td><td class="num">${x.payback ? x.payback.toFixed(1) + " yr" : "—"}</td><td class="num">${x.effPayback !== null && x.effPayback !== undefined ? x.effPayback.toFixed(1) + " yr" : "—"}</td><td class="num">${x.irr !== null && x.irr !== undefined ? (x.irr * 100).toFixed(1) + "%" : "—"}</td></tr>`).join("")}</table>
    ${/NOT priced|not credited/i.test(o.why || "") ? `<div class="notice warn">Retail energy or exports are not priced for this site, so these savings and paybacks are far too low. Enter the retail energy price from a bill on Setup &amp; data.</div>` : ""}
    <p class="fine">Each size runs through the same bill engine; savings count per-kWh charges and exports only, as in the headline. Cost: ${esc(o.options[0].costSrc)}${o.options[0].costSrc.includes("database") ? ` — ${dbCostNote()}` : ""}${o.options[0].costSrc.includes("curve") ? ` — $${Math.round(K.fixed).toLocaleString()} + $${Math.round(K.perKw).toLocaleString()}/kW DC, fitted to ${K.quotes.length} Solar YYC quotes from 2026 (${K.quotes.map((q) => `${esc(q.name)} $${(q.cost / q.kw / 1000).toFixed(2)}/W`).join(", ")}; within ${Math.round(K.maxDev * 100)}% of each). Pre-tax, excludes electrical upgrades and structural work` : ""}. Paybacks use the 02 tax credit and CCA defaults. Internal screening only: not for customer assessments.</p>`; }
  if (f) h += `<p><b>${f.years}-year view:</b> simple payback ${o.payback ? o.payback.toFixed(1) + " yr" : "—"} (investment ÷ year-1 savings, before tax effects) · effective payback ${f.effPayback !== null ? f.effPayback.toFixed(1) + " yr" : "beyond " + f.years + " years"} (incl. tax credit ${money(f.credit)} and CCA tax savings) · net ${f.years}-year return ${money(f.cumulative)}${f.irr !== null ? ` · IRR ${(f.irr * 100).toFixed(1)}%` : ""}${f.per100k ? ` · ${money(f.per100k)}/yr per $100,000 invested` : ""}.</p>`;
  if (R) h += `<table><tr><th>Billing period</th><th class="n">Use kWh</th><th class="n">Solar kWh</th><th class="n">Used on site (full)</th><th class="n">Above use</th></tr>${R.map((r) => `<tr><td>${esc(r.start)} → ${esc(r.end)}</td><td class="n">${num(r.use)}</td><td class="n">${num(r.prod)}</td><td class="n">${num(r.used)}</td><td class="n">${num(r.excess)}</td></tr>`).join("")}</table>
    <p class="fine">MEASURED use from the usage file; CALCULATED production. ${o.low !== null && o.low !== undefined ? `Cautious value ${money(o.low)}/yr (every kWh at the export value) to full value ${money(o.high)}/yr (use offset at the on-site value${o.onsitePerKwh ? ` of ${(o.onsitePerKwh * 100).toFixed(2)}¢/kWh, per-kWh charges only` : ""}). The real figure lies between them.` : `Full value ${money(o.annual)}/yr; the cautious value needs an export rate, which is not priced.`}</p>`;
  return h;
}
const LVL = { block: ["bad", "BLOCKER"], warn: ["warn", "CHECK"], ok: ["good", "OK"], info: ["muted", "NOTE"] };
function designsTable(o) {
  if (!o.designs) return "";
  const pc = (x) => x === null || x === undefined ? "—" : Math.round(x * 100) + "%";
  return `<h3>Designs side by side</h3><div class="tablewrap"><table><tr><th>Design</th><th class="num">kW DC</th><th class="num">kW AC</th><th class="num">DC/AC</th><th class="num">kWh/yr</th><th class="num">kWh/kWp</th><th class="num">% of meter's use</th><th class="num">Exported (at least)</th><th class="num">Value/yr</th><th class="num">Cost</th><th class="num">$/W</th></tr>
    ${o.designs.map((d) => `<tr><td>${esc(d.name)}</td><td class="num">${num(d.kwp, 2)}</td><td class="num">${d.kwac ? num(d.kwac, 1) : "—"}</td><td class="num">${d.dcac ? d.dcac.toFixed(2) : "—"}</td><td class="num">${num(d.kwh)}</td><td class="num">${num(d.perKwp)}</td><td class="num">${pc(d.pctOfUse)}</td><td class="num">${pc(d.exportShare)}</td><td class="num">${money(d.value)}${d.full ? `–${money(d.full)}` : ""}</td><td class="num">${d.capex ? money(d.capex) : "—"}</td><td class="num">${d.perW ? "$" + d.perW.toFixed(2) : "—"}</td></tr>`).join("")}</table></div>
    ${o.designs.map((d) => d.checks.length ? `<p class="fine"><b>${esc(d.name)}:</b> ${d.checks.map(esc).join(" ")}</p>` : "").join("")}`;
}
function placementDetail(o) {
  const P = o.placement; if (!P) return ""; const T = P.terms, V = P.value, m = (x) => x === null || x === undefined ? "—" : money(x);
  const yr = P.rows.filter((r) => r.y <= T.termYears + 1 || r.y === T.life);
  return `<h3>Checks before this goes to a customer</h3><ul class="checks">${P.checks.map((c) => `<li><span class="pill ${LVL[c.level][0]}">${LVL[c.level][1]}</span> ${esc(c.text)}</li>`).join("")}</ul>
    <h3>Who gets what</h3><div class="tablewrap"><table><tr><th></th><th class="num">Per year</th><th>Notes</th></tr>
      <tr><td>Equipment value (steady state)</td><td class="num">${m(V.steady)}</td><td class="fine">Solar ${m(V.solarLow)}${V.solarHigh > V.solarLow + 1 ? `–${m(V.solarHigh)}` : ""} at the export rule + PF ${m(V.pfSteady)} (year 1 ${m(V.pfY1)})</td></tr>
      ${V.club ? `<tr><td>Same, on a HI/LO solar retail plan (scenario)</td><td class="num">${m(V.club.season + V.pfSteady)}</td><td class="fine">Seasonal switching; best month by month ${m(V.club.best + V.pfSteady)}. Only once the plan's rates, eligibility and the contract allow it.</td></tr>` : ""}
      <tr><td>Customer credit</td><td class="num">${m(T.creditYr)}</td><td class="fine">${m(T.creditMonth)}/month for ${T.termYears} years = ${m(P.host.creditsTerm)}; ${P.host.shareOfTermValue === null ? "" : Math.round(P.host.shareOfTermValue * 100) + "% of the equipment value over the term"}</td></tr>
      <tr><td>Owner, after the credit${T.om ? " and O&amp;M" : ""}</td><td class="num">${m(P.owner.year2)}</td><td class="fine">Net cost ${m(P.cost.ownerNet)} (solar ${m(P.cost.solar)}, ${esc(P.cost.solarSrc)}; PF ${P.cost.pfc === null ? "cost not entered" : m(P.cost.pfc)}; ITC ${m(P.cost.itc)}). Payback ${P.owner.payback ? P.owner.payback.toFixed(1) + " yr" : "none"}${P.owner.irr !== null ? `, IRR ${(P.owner.irr * 100).toFixed(1)}% over the term${P.owner.irrNote ? ` (${esc(P.owner.irrNote)})` : ""}` : ""}. Needs ${m(P.owner.breakeven)}/yr of value to recover its cost in the term.${P.owner.club ? ` On HI/LO: ${m(P.owner.club.year2)}/yr, payback ${P.owner.club.payback ? P.owner.club.payback.toFixed(1) + " yr" : "none"}.` : ""}</td></tr></table></div>
    <h3>The customer's options over ${T.life} years</h3><div class="tablewrap"><table><tr><th>Option</th><th class="num">Total</th><th class="num">NPV at ${(T.discount * 100).toFixed(1)}%</th></tr>
      <tr><td>Placement, equipment transfers for $1 at year ${T.termYears}</td><td class="num">${m(P.host.totalTransfer)}</td><td class="num">${m(P.host.npvTransfer)}</td></tr>
      <tr><td>Placement, buy out at year ${T.buyoutYear} for ${m(T.buyoutPrice)}</td><td class="num">${m(P.host.totalBuyout)}</td><td class="num">${m(P.host.npvBuyout)}</td></tr>
      <tr><td>Buy the equipment now</td><td class="num">${m(P.host.totalDirect)}</td><td class="num">${m(P.host.npvDirect)}</td></tr></table></div>
    <details><summary>Year-by-year</summary><div class="tablewrap"><table><tr><th>Year</th><th class="num">Solar</th><th class="num">PF</th><th class="num">Credit</th><th class="num">Owner</th><th class="num">Customer (transfer)</th><th class="num">Customer (buyout)</th><th class="num">Buyout price</th></tr>
      ${yr.map((r) => `<tr><td>${r.y}</td><td class="num">${m(r.solar)}</td><td class="num">${m(r.pf)}</td><td class="num">${m(r.credit)}</td><td class="num">${m(r.owner)}</td><td class="num">${m(r.hostTransfer)}</td><td class="num">${m(r.hostBuyout)}</td><td class="num">${r.buyoutPrice === null ? "—" : m(r.buyoutPrice)}</td></tr>`).join("")}</table></div></details>
    <p class="fine">${esc(P.method)} ${esc(T.src)}</p>`;
}
function oppDetail(o, share) {
  const c = o.calc;
  const comp = c ? c.byComponent.filter((x) => Math.abs(x.savings) > 0.005).map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${money(x.base * c.factor, 2)}</td><td class="num">${money(x.proposed * c.factor, 2)}</td><td class="num">${money(x.savings * c.factor, 2)}</td></tr>`).join("") : "";
  return `<section class="panel detail"><div class="dethead"><h2>${esc(o.title)}</h2>${confPill(o.conf)}<span class="prio ${o.priority.toLowerCase()}">${o.priority} · ${o.score}</span></div>
  <div class="facts"><div><span>Annual savings</span><b>${money(o.annual)}</b>${o.low !== null && o.low !== undefined ? `<small>range ${money(o.low)} – ${money(o.high)}</small>` : ""}</div>
    <div><span>Year 1</span><b>${money(o.year1)}</b><small>ratchet carry-over</small></div><div><span>Implementation cost</span><b>${money(o.cost)}</b></div>
    <div><span>Simple payback</span><b>${o.payback ? o.payback.toFixed(1) + " yr" : "—"}</b></div></div>
  ${o.unitPerKw !== undefined && o.unitPerKw !== null ? `<p class="fine">Value of each 1 kW reduction in these hours: ${money(o.unitPerKw)}/yr in wires charges.</p>` : ""}
  <dl class="defs"><dt>Billing mechanism</dt><dd>${esc(o.mechanism)}</dd><dt>How it was found</dt><dd>${esc(o.discovery)}</dd><dt>Tariff rule</dt><dd>${esc(o.rule)}</dd>
  <dt>Confidence</dt><dd>${esc(o.why)}</dd><dt>Approvals</dt><dd>${esc(o.approvals || "—")}</dd>
  <dt>Equipment / partner</dt><dd>${o.equipment ? "Equipment required" : "No equipment"} · ${o.partner ? "engineering partner needed" : "no engineering partner needed"}</dd>
  <dt>Information still needed</dt><dd>${esc((o.info || []).join(", ") || "—")}</dd><dt>Next step for Solar YYC</dt><dd>${esc(o.next || "—")}</dd>
  ${(o.watch || []).length ? `<dt>Watch out for</dt><dd>${o.watch.map(esc).join("<br>")}</dd>` : ""}${(o.notes || []).length ? `<dt>Notes</dt><dd>${o.notes.map(esc).join("<br>")}</dd>` : ""}${o.risk ? `<dt>Risk</dt><dd>${esc(o.risk)}</dd>` : ""}</dl>
  ${(o.assumptions || []).length && !o.placement ? `<ul class="assume">${o.assumptions.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}${solarDetail(o)}${designsTable(o)}${placementDetail(o)}
  ${c ? `<h3>Original vs proposed (annual, affected charges only)</h3><div class="tablewrap"><table><thead><tr><th>Charge</th><th class="num">Original</th><th class="num">Proposed</th><th class="num">Difference</th></tr></thead><tbody>${comp}
    <tr class="tot"><td>Total</td><td class="num">${money(c.annualBase, 2)}</td><td class="num">${money(c.annualProp, 2)}</td><td class="num">${money(c.annual, 2)}</td></tr></tbody></table></div>
    <p class="fine">Status original / proposed: ${esc(c.baseStatus)} / ${esc(c.propStatus)}. ${(c.unpriced || []).slice(0, 1).map(esc).join("")}</p>
    <div class="chartbox"><div class="svgchart" id="ch_opp" aria-label="Per-period comparison"></div></div>` : ""}
  ${o.share && o.annual ? `<p class="fine">Performance model: customer ${money(o.annual * share / 100)} / Solar YYC ${money(o.annual * (100 - share) / 100)} per year — shares of the underlying utility savings.</p>` : ""}
  </section>`;
}
const STAB = [["costs", "Costs"], ["usage", "Usage"], ["tariff", "Tariff & eligibility"], ["demand", "Demand & PF"], ["invoices", "Invoices"], ["quality", "Data quality"], ["missing", "Missing info"]];
function siteDetail(s) {
  if (!s) return "";
  const c = s.cons || {};
  const head = `${s.errors.map((e) => `<div class="notice warn">${esc(e)}</div>`).join("")}${!s.engine ? `<div class="notice bad">${esc(s.engineReason)}</div>` : ""}
    <div class="facts"><div><span>Annual kWh${c.isFullYear ? "" : " (annualized)"}</span><b>${num(c.annualKwh)}</b></div><div><span>Peak kVA</span><b>${num(c.peakKva, 1)}</b></div>
    <div><span>Peak kW</span><b>${num(c.peakKw, 1)}</b></div><div><span>Load factor</span><b>${pct(c.lf)}</b></div><div><span>Data</span><b class="small">${esc(s.dataType || "—")}</b><small>kVA basis: ${esc(s.basis)}${s.unit === "kW" ? ` · billed in kW` : ""}</small></div></div>
    <div class="segs small">${STAB.map(([k, l]) => `<button data-stab="${k}" aria-selected="${st.siteTab === k}">${l}</button>`).join("")}</div>`;
  return head + ({ costs: tCosts, usage: tUsage, tariff: tTariff, demand: tDemand, invoices: tInv, quality: tQuality, missing: tMissing }[st.siteTab] || tCosts)(s);
}
function tCosts(s) {
  const f = s.baseFwd, h = s.baseHist; if (!f) return `<p class="empty">Bill reconstruction is not available for this site.</p>`;
  const rows = [["Distribution", "distribution"], ["Transmission", "transmission"], ["Transmission riders", "ridersT"], ["Other riders", "ridersO"], ["  of which demand-related (subset, not additive)", "demand"], ["Retail (entered)", "retail"], ["Local Access Fee (entered)", "laf"], ["GST", "tax"], ["Known total", "total"]];
  const lines = s.lines || []; const li = Math.min(st.pending.lineIdx || 0, lines.length - 1);
  return `<div class="grid2"><div><div class="tablewrap"><table><thead><tr><th>Category</th><th class="num">Historical rates</th><th class="num">Current rates</th></tr></thead><tbody>
    ${rows.map(([l, k]) => `<tr class="${k === "total" ? "tot" : k === "demand" ? "subrow" : ""}"><td>${l}</td><td class="num">${money(h[k])}</td><td class="num">${money(f[k])}</td></tr>`).join("")}</tbody></table></div>
    <p class="fine">Status: ${esc(f.status)}. Not included: ${esc(f.unknown.join(", ") || "nothing")}.</p></div>
    <div class="chartbox"><div class="svgchart" id="ch_cost" aria-label="Annual charges by category"></div></div></div>
    <h3>Charge components</h3><div class="tablewrap"><table><thead><tr><th>Component</th><th>Type</th><th class="num">Annual (current)</th><th>How it can change</th><th>Why</th></tr></thead><tbody>
    ${s.classify.map((x) => `<tr><td>${esc(x.component)}</td><td>${esc(x.type)}</td><td class="num">${x.unknown && !x.amount ? "unknown" : money(x.amount)}</td><td>${esc(x.lever)}</td><td class="fine">${esc(x.why)}</td></tr>`).join("")}</tbody></table></div>
    <h3>Line-by-line bill</h3><label class="inline">Billing period <select id="lineidx">${lines.map((l, i) => `<option value="${i}" ${i === li ? "selected" : ""}>${esc(l.period)}</option>`).join("")}</select></label>
    ${lines[li] ? `<div class="tablewrap"><table class="mono"><thead><tr><th>Charge</th><th>Calculation</th><th class="num">Amount</th><th>Status</th><th>Source</th></tr></thead><tbody>
    ${lines[li].lines.map((l) => `<tr><td>${esc(l.name)}</td><td>${esc(l.formula || l.notes)}</td><td class="num">${l.amount === null ? "unknown" : money(l.amount, 2)}</td><td><span class="pill ${l.status === "reconstructed" ? "good" : l.status === "estimated" ? "warn" : "muted"}">${l.status}</span></td><td class="fine">${esc(l.src)}</td></tr>`).join("")}
    </tbody></table></div><p class="fine">${lines[li].bd ? `Billing demand ${num(lines[li].bd, 2)} ${esc(lines[li].bdUnit || "kVA")} (${esc(lines[li].rsrc)}). ` : ""}${esc(lines[li].flags.join(" "))}</p>` : ""}`;
}
function tUsage(s) {
  const pr = s.profile;
  return `<div class="grid2"><div class="chartbox"><div class="svgchart" id="ch_kwh" aria-label="Monthly consumption"></div></div><div class="chartbox"><div class="svgchart" id="ch_peak" aria-label="Monthly peak demand"></div></div>
    ${pr ? `<div class="chartbox"><div class="svgchart" id="ch_prof" aria-label="Average daily load profile"></div></div><div class="chartbox"><div class="svgchart" id="ch_ldc" aria-label="Load duration curve"></div></div>` : ""}</div>
    ${pr ? `<div class="facts"><div><span>Overnight baseload</span><b>${num(pr.baseKw, 1)} kW</b></div><div><span>Inferred operating hours</span><b class="small">${esc(pr.ops)}</b></div>
    <div><span>After-hours energy</span><b>${pct(pr.afterShare)}</b></div><div><span>Weekend energy</span><b>${pct(pr.weekendShare)}</b></div></div>` : ""}
    ${(s.obs || []).map((o) => `<div class="obs"><p><b>Measured:</b> ${esc(o.measured)}</p><p class="fine"><b>Hypothesis (unconfirmed):</b> ${esc(o.hypothesis)}</p></div>`).join("")}
    ${s.cons && s.cons.yoy !== undefined ? `<p class="fine">Year-over-year change in annual consumption: ${s.cons.yoy.toFixed(1)}%.</p>` : ""}
    <div class="tablewrap"><table><thead><tr><th>Period</th><th class="num">Days</th><th class="num">kWh</th><th class="num">On-peak kWh</th><th class="num">Peak kW</th><th class="num">Peak kVA</th><th class="num">Load factor</th><th class="num">Coverage</th></tr></thead><tbody>
    ${(s.monthly || []).map((m) => `<tr><td>${esc(m.label)}</td><td class="num">${m.days}</td><td class="num">${num(m.kwh)}</td><td class="num">${num(m.on)}</td><td class="num">${num(m.kw, 1)}</td><td class="num">${num(m.kva, 1)}</td><td class="num">${pct(m.lf)}</td><td class="num">${pct(m.coverage)}</td></tr>`).join("")}</tbody></table></div>`;
}
function retailBlock(s) {
  const R = s.retailOutlook, F = s.facility, cf = Core.contractFlag(s.site); let h = "";
  if (cf) h += `<h3>Retail contract</h3><p>${esc(cf.name)}${cf.termStart || cf.termEnd ? `, ${esc(cf.termStart || "?")} to ${esc(cf.termEnd || "?")}` : ""}. ${cf.unknown ? "Site IDs listed: not entered." : cf.listed ? `This site ID is <b>listed</b>${cf.exclusive ? " (exclusive supply)" : ""}.` : "This site ID is not listed."}${cf.change ? ` Account changes: ${esc(cf.change)}.` : ""}${cf.etp ? ` Early termination: ${esc(cf.etp)}.` : ""}${cf.resale ? ` Resale: ${esc(cf.resale)}.` : ""}</p>`;
  if (R) h += `<h3>Dated retail prices</h3><div class="tablewrap"><table><tr><th>Price period</th><th class="num">Energy $/kWh</th><th class="num">Fees $/kWh</th><th class="num">Energy cost/yr</th><th class="num">vs current</th><th class="num">Solar value/yr at this price</th></tr>
    ${R.current ? `<tr><td>Current price</td><td class="num">${R.current.rate}</td><td class="num">${R.current.adders}</td><td class="num">${money(R.current.annualCost)}</td><td class="num">—</td><td class="num">—</td></tr>` : ""}
    ${R.rows.map((r) => `<tr><td>${esc(r.from)} → ${esc(r.to || "open")}${r.label ? ` <span class="fine">${esc(r.label)}</span>` : ""}</td><td class="num">${r.rate}</td><td class="num">${r.adders}</td><td class="num">${money(r.annualCost)}</td><td class="num">${r.vsCurrent === null ? "—" : money(r.vsCurrent)}</td><td class="num">${r.solarAt ? money(r.solarAt.low) + (r.solarAt.high ? "–" + money(r.solarAt.high) : "") : "—"}</td></tr>`).join("")}</table></div><p class="fine">${esc(R.note)}</p>`;
  if (F) h += `<h3>Facility type: ${esc(F.label)}</h3>${F.notes.map((n) => `<p class="fine">${esc(n)}</p>`).join("")}`;
  return h;
}
function tTariff(s) {
  const e = s.elig; if (!e || !e.window) return `<p class="empty">Eligibility tests need usage data and a verified tariff engine.</p>` + retailBlock(s);
  const stCls = { meets: "good", pending: "warn", undetermined: "muted", does_not_meet: "bad" };
  const isE = s.site.wsp === "ENMAX Power";
  return `${isE ? `<p>Window ${esc(e.window)}: <b>${e.ge5000}</b> period(s) ≥ 5,000 kWh; <b>${e.gt150}</b> monthly peak(s) above 150 kVA ${e.exceed.length ? `(${esc(e.exceed.join(", "))})` : ""}. kVA data: ${esc(e.quality.join(", ") || "none")}.</p>` : `<p>${esc(e.summary || "")}</p>`}
    <div class="tablewrap"><table><thead><tr><th>${esc(Core.shortName(s.site.wsp))} rate class</th><th>Status</th><th>Published test applied to this data</th></tr></thead><tbody>
    ${Object.entries(e.classes).map(([k, v]) => `<tr><td><b>${k}</b>${k === s.site.rate ? ' <span class="chip">current</span>' : ""}</td><td><span class="pill ${stCls[v.status]}">${v.status.replace(/_/g, " ")}</span></td><td>${esc(v.reasons.join(" "))}</td></tr>`).join("")}</tbody></table></div>
    ${[...e.notes, ...(s.warnings || [])].map((n) => `<p class="fine">${esc(n)}</p>`).join("")}
    ${(s.rateCmp || []).length ? `<h3>Same usage, other rate classes</h3><div class="tablewrap"><table><thead><tr><th>Alternative</th><th>Eligibility</th><th class="num">Annual savings (current rates)</th><th class="num">Annual savings (historical rates)</th></tr></thead><tbody>
    ${s.rateCmp.map((c) => `<tr><td>${c.alt}</td><td><span class="pill ${stCls[c.elig.status]}">${c.elig.status.replace(/_/g, " ")}</span></td><td class="num">${money(c.fwd.annual)}${c.fwd.low !== null ? `<br><span class="fine">${money(c.fwd.low)}–${money(c.fwd.high)}</span>` : ""}</td><td class="num">${money(c.hist.annual)}</td></tr>`).join("")}</tbody></table></div>
    <p class="fine">Only classes the site meets or may meet appear as opportunities.${isE ? " ENMAX T&amp;C s.4.6: one rate change per 12 months, no refund of past differences." : ` ${esc(Core.provOf(s.site.wsp) ? Core.provOf(s.site.wsp).text.tc : "")}`}</p>` : ""}
    ${s.contract ? `<p>Contract demand ${num(s.contract.kva)} ${esc(s.contract.unit || "kVA")} exceeds metered demand in ${s.contract.binds} period(s). Gross annual effect of the proposed contract level: ${money(s.contract.cmp.annual)} (net of any contract repayment, which is unknown).</p>` : ""}${retailBlock(s)}`;
}
function tDemand(s) {
  const rp = s.ratchetPrem, pf = s.pf || {}, S = s.S || {};
  const rows = [...(S.demand || []), ...(S.pf || []), ...(S.isolated ? [S.isolated] : []), ...(S.battery ? [S.battery] : []), ...(S.solar ? [S.solar] : [])];
  return `${s.lines && s.lines.some((l) => l.bd) ? `<div class="chartbox"><div class="svgchart" id="ch_bd" aria-label="Metered versus billing demand"></div></div>` : ""}
    ${rp && rp.rows.length ? `<p>Ratchet premium over the last 12 months (historical rates): <b>${money(rp.total)}</b> — charges paid because Billing Demand exceeded that month's metered ${esc(rp.unit || "kVA")}.</p>` : ""}
    ${s.hufBd ? `<p class="${s.hufBd.matched === s.hufBd.total ? "notice good" : "notice warn"}">Cross-check: the billing demand calculated from the published ratchet ${s.hufBd.matched === s.hufBd.total ? "matches" : "differs from"} the WSP's own demand records in the HUF (codes other than 4080) in ${s.hufBd.matched} of ${s.hufBd.total} comparisons.</p>` : ""}
    <h3>Power factor</h3><p>Method: ${esc(pf.method)}. Reliability: ${esc(pf.reliability)}. ${pf.energyPf ? `Energy-weighted PF ${pf.energyPf.toFixed(3)}. ` : ""}${pf.minPfAtPeaks ? `Lowest PF at a monthly peak ${pf.minPfAtPeaks.toFixed(3)}${pf.minPfAtPeaks < 0.9 ? (s.site.wsp === "ENMAX Power" ? " — below the 90% requirement in ENMAX T&C s.5.14" : " — below 90%") : ""}${pf.lowLoadSkipped ? ` (${pf.lowLoadSkipped} low-load month(s) under 10% of the year's peak left out)` : ""}.` : ""} ${esc(pf.needed || "")}</p>
    ${rows.length ? `<h3>Hypothetical scenarios</h3><p class="fine">Inputs to test, not achievable reductions. Year 1 keeps last year's peaks in the 365-day ratchet.</p><div class="tablewrap"><table><thead><tr><th>Scenario</th><th class="num">Year 1</th><th class="num">Steady state</th><th>Status</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(r.label)}</td><td class="num">${money(r.year1.annual)}</td><td class="num">${money(r.steady.annual)}</td><td>${esc(r.steady.propStatus)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${S.screen ? `<h3>Storage screening</h3><p class="fine">Measured energy above (monthly peak − reduction) on the worst day — before efficiency, state-of-charge limits and forecasting error. No costs.</p><div class="tablewrap"><table><thead><tr><th>Reduction</th><th class="num">Worst-day energy above cap</th><th class="num">Intervals above cap</th></tr></thead><tbody>
    ${S.screen.map((b) => `<tr><td>${b.reduction} ${esc(s.unit || "kVA")}</td><td class="num">${num(b.energy, 0)} ${s.unit === "kW" ? "kWh" : "kVAh"}</td><td class="num">${b.intervals}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
}
function tInv(s) {
  const nInv = ((s.site && s.site.invoices) || []).filter((i) => i.verified).length;
  if (!(s.recon || []).length) return nInv ? `<p class="empty">${nInv} verified invoice(s) saved. Upload this site's HUF to reconcile ${nInv === 1 ? "it" : "them"}.</p>` : `<p class="empty">No verified invoices for this site. Add one on Setup &amp; data to reconcile charges.</p>`;
  return s.recon.map((r) => `<h3>${esc(r.period)}</h3><p>${esc(r.summary || r.error || "")}</p><div class="tablewrap"><table><thead><tr><th>Category</th><th class="num">Invoice</th><th class="num">Calculated</th><th class="num">Variance</th><th>Result</th></tr></thead><tbody>
    ${r.rows.map((x) => `<tr><td>${esc(x.category)}</td><td class="num">${money(x.invoice, 2)}</td><td class="num">${money(x.calc, 2)}</td><td class="num">${money(x.variance, 2)}</td><td><span class="pill ${/DISCREP/.test(x.flag) ? "bad" : /Within/.test(x.flag) ? "good" : "muted"}">${esc(x.flag)}</span></td></tr>`).join("")}</tbody></table></div>
    ${(r.checks || []).map((c) => `<p class="fine">${esc(c.check)}: invoice ${esc(c.invoice)} vs analysis ${esc(c.analysis)} — ${esc(c.flag)}</p>`).join("")}`).join("");
}
function tQuality(s) {
  const files = s.site.files || [];
  return files.map((f) => `<h3>${esc(f.name)}</h3><p class="fine">${esc(f.layout)} · ${esc(f.start)} → ${esc(f.end)}</p>${f.huf ? hufBlock(f.huf, s.site) : ""}${issueTable(f.issues || [])}`).join("") +
    ((s.flags || []).length ? `<h3>Calculation flags</h3>${s.flags.slice(0, 12).map((f) => `<p class="fine"><b>${esc(f.period)}:</b> ${esc(f.flags.join(" "))}</p>`).join("")}` : "");
}
function tMissing(s) {
  return (s.missing || []).length ? `<div class="tablewrap"><table><thead><tr><th>Information needed</th><th>Why it matters</th></tr></thead><tbody>${s.missing.map((m) => `<tr><td>${esc(m.item)}</td><td>${esc(m.why)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="empty">Nothing missing.</p>`;
}
after.dashboard = () => {
  const res = st.res; if (!res) return;
  const opps = allOpps(res); const sel = opps.find((o) => o.key === st.oppSel) || [...opps].sort((a, b) => ((b[st.sort.k] ?? -Infinity) - (a[st.sort.k] ?? -Infinity)) * (st.sort.dir < 0 ? 1 : -1))[0];
  if (sel && sel.calc) { const pp = sel.calc.perPeriod; chart("ch_opp", { type: "bar", data: { labels: pp.map((x) => x.start.slice(0, 7)), datasets: [{ label: "Original", data: pp.map((x) => x.base), backgroundColor: C3() }, { label: "Proposed", data: pp.map((x) => x.proposed), backgroundColor: C1() }] }, options: { plugins: { title: { display: true, text: "Affected charges per billing period ($)", color: css("--ink"), align: "start" } } } }); }
  const s = res.sites[Math.min(st.siteSel, res.sites.length - 1)]; if (!s) return;
  const ml = (s.monthly || []).filter((m) => m.coverage >= 0.9);
  if ($("#ch_cost") && s.baseFwd) { const f = s.baseFwd; const parts = [["Distribution", f.distribution], ["Transmission", f.transmission], ["Transmission riders", f.ridersT], ["Other riders", f.ridersO], ["Retail", f.retail], ["LAF", f.laf], ["GST", f.tax]].filter((x) => Math.abs(x[1]) > 0.5);
    chart("ch_cost", { type: "bar", data: { labels: parts.map((x) => x[0]), datasets: [{ label: "Annual $ (current rates)", data: parts.map((x) => x[1]), backgroundColor: [C2(), C1(), C4(), C3(), C3(), C3(), C3()] }] }, options: { indexAxis: "y", plugins: { legend: { display: false } } } }); }
  if ($("#ch_kwh")) { const hasOn = ml.some((m) => m.on !== null && m.on !== undefined);
    chart("ch_kwh", { type: "bar", data: { labels: ml.map((m) => m.start.slice(0, 7)), datasets: hasOn ? [{ label: "On-peak kWh", data: ml.map((m) => m.on), backgroundColor: C2(), stack: "a" }, { label: "Off-peak kWh", data: ml.map((m) => m.off), backgroundColor: C3(), stack: "a" }] : [{ label: "kWh", data: ml.map((m) => m.kwh), backgroundColor: C2() }] },
      options: { scales: { x: { stacked: true, ticks: { color: css("--muted") }, grid: { color: css("--line") } }, y: { stacked: true, ticks: { color: css("--muted") }, grid: { color: css("--line") } } }, plugins: { title: { display: true, text: "Monthly consumption (kWh)", color: css("--ink"), align: "start" } } } }); }
  if ($("#ch_peak")) { const top = Math.max(0, ...ml.map((m) => m.kva || m.kw || 0)); const ds = [];
    if (ml.some((m) => m.kva)) ds.push({ label: "Peak kVA", data: ml.map((m) => m.kva), borderColor: C2(), backgroundColor: C2(), pointRadius: 2 });
    if (ml.some((m) => m.kw)) ds.push({ label: "Peak kW", data: ml.map((m) => m.kw), borderColor: C1(), backgroundColor: C1(), pointRadius: 2 });
    if (top > 90 && s.site.wsp === "ENMAX Power") ds.push({ label: "150 kVA class threshold", data: ml.map(() => 150), borderColor: css("--muted"), borderDash: [4, 4], pointRadius: 0, borderWidth: 1 });
    chart("ch_peak", { type: "line", data: { labels: ml.map((m) => m.start.slice(0, 7)), datasets: ds }, options: { plugins: { title: { display: true, text: "Monthly peak demand", color: css("--ink"), align: "start" } } } }); }
  if ($("#ch_prof") && s.profile) { const pr = s.profile;
    chart("ch_prof", { type: "line", data: { labels: [...Array(24).keys()].map((h) => String(h).padStart(2, "0")), datasets: [{ label: "Weekday kW", data: pr.wk, borderColor: C2(), pointRadius: 0, tension: 0.3 }, { label: "Weekend kW", data: pr.we, borderColor: C1(), pointRadius: 0, tension: 0.3 }, { label: "Overnight baseload", data: Array(24).fill(pr.baseKw), borderColor: css("--muted"), borderDash: [4, 4], pointRadius: 0, borderWidth: 1 }] },
      options: { plugins: { title: { display: true, text: "Average daily load profile (local time)", color: css("--ink"), align: "start" } } } });
    chart("ch_ldc", { type: "line", data: { labels: pr.ldc.map((_, i) => Math.round(i / pr.ldc.length * 100) + "%"), datasets: [{ label: pr.ldcUnit, data: pr.ldc, borderColor: C2(), backgroundColor: css("--chart-fill"), fill: true, pointRadius: 0 }] },
      options: { plugins: { legend: { display: false }, title: { display: true, text: `Load duration curve (${pr.ldcUnit})`, color: css("--ink"), align: "start" } }, scales: { x: { ticks: { maxTicksLimit: 11, color: css("--muted") }, grid: { color: css("--line") } }, y: { ticks: { color: css("--muted") }, grid: { color: css("--line") } } } } }); }
  if ($("#ch_bd")) { const L = s.lines.filter((l) => l.bd);
    chart("ch_bd", { type: "bar", data: { labels: L.map((l) => l.period.slice(0, 7)), datasets: [{ type: "line", label: `Billing demand ${L[0].bdUnit || "kVA"} (incl. ratchet/contract)`, data: L.map((l) => l.bd), borderColor: C1(), backgroundColor: C1(), pointRadius: 3 }, { label: `Metered ${L[0].bdUnit || "kVA"}`, data: L.map((l) => l.metered ?? null), backgroundColor: C3() }] },
      options: { plugins: { title: { display: true, text: "Metered vs billing demand — the gap is the ratchet", color: css("--ink"), align: "start" } } } }); }
  const li = $("#lineidx"); if (li) li.addEventListener("change", () => { st.pending.lineIdx = +li.value; render(); });
};

/* ---------------------------------------------------------------- scenarios */
function vScenarios() {
  const p = project(); const res = runAnalysis();
  const sites = p.sites; const sp = st.pending.scn || {};
  const out = st.pending.scnResult;
  return `<form class="panel" id="scnform"><h2>Scenario explorer</h2><p class="lead">Each scenario recalculates the full bill with the site's own tariff. Measures you combine are applied to one load profile and recalculated once.</p>
    <div class="formgrid three"><label>Site<select id="sc_site">${sites.map((s, i) => `<option value="${i}" ${+sp.site === i ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>
      <label>Rate class<select id="sc_rate"><option value="">(current)</option>${Core.ratesFor((sites[+sp.site || 0] || {}).wsp).map((r) => `<option value="${r}" ${sp.rate === r ? "selected" : ""}>${esc(Core.rateLabel((sites[+sp.site || 0] || {}).wsp, r))}</option>`).join("")}</select></label>
      <label>Demand reduction per month (${esc(Core.demandUnit((sites[+sp.site || 0] || {}).wsp, (sites[+sp.site || 0] || {}).rate) || "kVA")})<input id="sc_red" value="${sp.red ?? ""}" inputmode="decimal"></label>
      <label>Power factor target (blank = none)<input id="sc_pf" value="${sp.pf ?? ""}" inputmode="decimal"></label>
      <label>Load reduction kW<input id="sc_lr" value="${sp.lr ?? ""}" inputmode="decimal"></label>
      <label>…during<select id="sc_lrsel">${["overnight", "weekend", "after_hours"].map((x) => `<option ${sp.lrsel === x ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      <label>Battery kW<input id="sc_bkw" value="${sp.bkw ?? ""}" inputmode="decimal"></label><label>Battery kWh<input id="sc_bkwh" value="${sp.bkwh ?? ""}" inputmode="decimal"></label></div>
    <div class="checks"><label><input type="checkbox" id="sc_iso" ${sp.iso ? "checked" : ""}> Avoid isolated peak events</label><label><input type="checkbox" id="sc_sol" ${sp.sol ? "checked" : ""}> Add solar from the Analyze tab inputs</label></div>
    <button class="primary" type="submit">Run scenario</button></form>
    ${out ? (out.error ? `<div class="notice bad">${esc(out.error)}</div>` : `<section class="panel"><h2>${esc(out.label)}</h2>
      <div class="facts"><div><span>Steady-state savings</span><b>${money(out.steady.annual)}/yr</b>${out.steady.low !== null ? `<small>${money(out.steady.low)}–${money(out.steady.high)}</small>` : ""}</div><div><span>Year 1</span><b>${money(out.year1.annual)}</b><small>ratchet carry-over</small></div><div><span>Status</span><b class="small">${esc(out.steady.propStatus)}</b></div></div>
      <div class="tablewrap"><table><thead><tr><th>Charge</th><th class="num">Original</th><th class="num">Scenario</th><th class="num">Difference</th></tr></thead><tbody>${out.steady.byComponent.filter((c) => Math.abs(c.savings) > 0.005).map((c) => `<tr><td>${esc(c.name)}</td><td class="num">${money(c.base * out.steady.factor, 2)}</td><td class="num">${money(c.proposed * out.steady.factor, 2)}</td><td class="num">${money(c.savings * out.steady.factor, 2)}</td></tr>`).join("")}</tbody></table></div>
      <div class="chartbox"><div class="svgchart" id="ch_scn" aria-label="Scenario per period"></div></div>
      ${[...out.steady.notes, ...out.steady.unpriced.slice(0, 2), ...out.notes].map((n) => `<p class="fine">${esc(n)}</p>`).join("")}</section>`) : ""}`;
}
after.scenarios = () => {
  $("#sc_site").addEventListener("change", (e) => { st.pending.scn = { ...(st.pending.scn || {}), site: e.target.value, rate: "" }; st.pending.scnResult = null; render(); });
  $("#scnform").addEventListener("submit", (e) => {
    e.preventDefault(); const g = (id) => $("#sc_" + id).value;
    const sp = st.pending.scn = { site: g("site"), rate: g("rate"), red: optNum(g("red")), pf: optNum(g("pf")), lr: optNum(g("lr")), lrsel: g("lrsel"), bkw: optNum(g("bkw")), bkwh: optNum(g("bkwh")), iso: $("#sc_iso").checked, sol: $("#sc_sol").checked };
    try {
      const site = project().sites[+sp.site]; const sd = Core.buildSiteData(site); const notes = [];
      if (!sd.engine) throw new Error(Core.UNAVAILABLE[site.wsp] || "No verified tariff for this provider.");
      if (!Core.ratesFor(site.wsp).includes(site.rate)) throw new Error("Set this site's rate code first (Setup & data).");
      if (sp.rate && !Core.ratesFor(site.wsp).includes(sp.rate)) sp.rate = "";
      if (!sd.ttm.length) throw new Error("This site needs usage data.");
      if (sp.pf !== null && (sp.pf < 0.5 || sp.pf > 1)) throw new Error("Power factor target must be between 0.5 and 1.");
      let r; const u = Core.demandUnit(site.wsp, site.rate) || "kVA";
      if (sd.prof) {
        const steps = [];
        if (sp.pf) steps.push((p) => Core.M.pf(p, sp.pf));
        if (sp.lr) steps.push((p) => Core.M.reduce(p, sp.lr, sp.lrsel));
        if (sp.iso) steps.push((p) => Core.M.isolated(p, 0.08, u));
        if (sp.red) steps.push((p) => Core.M.peakCap(p, sp.red, u));
        if (sp.bkw && sp.bkwh) steps.push((p) => Core.M.batteryCtl(p, sp.bkw, sp.bkwh, 0.88, 0.1, 0.95, u));
        if (sp.sol) { if (!st.opts.solar) notes.push("Solar skipped: enter solar inputs on the Analyze tab first."); else steps.push((p) => Core.M.solar(p, st.opts.solar.kwp, st.opts.solar.yields)); }
        if ((sp.pf || (u === "kVA" && (sp.red || sp.iso || sp.bkw))) && !sd.prof.Q.some((q) => !isNaN(q))) notes.push("This site has no kVA data, so kVA and power-factor effects cannot be calculated.");
        if (sp.red) notes.push(`Demand reduction applied in ${u} (the unit this rate bills).`);
        r = Core.scenario(sd, (p) => { let x = p; const info = []; for (const f of steps) { const [y, i] = f(x); x = y; info.push(i); } return [x, { steps: info }]; }, "Custom scenario — " + site.name, st.opts.rateDate, sp.rate || null);
      } else {
        if (sp.lr || sp.iso || sp.bkw || sp.sol) notes.push("Load-shape, battery and solar measures need interval data and were skipped.");
        const kw = new Map(sd.periods.map((p) => [p.start, p.kw]));
        if (u === "kW") {
          if (sp.pf) notes.push("Power factor target is not applied to billing-period data on a kW-billed rate here; use the Dashboard power factor scenarios.");
          r = Core.periodScenario(sd, (k) => Math.max(k - (sp.red || 0), 0), "Custom scenario — " + site.name, st.opts.rateDate, sp.rate || null, "kw", true);
        } else r = Core.periodScenario(sd, (k, p) => { let v = k; if (sp.pf && p && kw.get(p.start)) v = Math.min(v, kw.get(p.start) / sp.pf); return Math.max(v - (sp.red || 0), 0); }, "Custom scenario — " + site.name, st.opts.rateDate, sp.rate || null);
      }
      r.notes = notes; st.pending.scnResult = r;
    } catch (err) { st.pending.scnResult = { error: err.message }; }
    render();
  });
  const r = st.pending.scnResult;
  if (r && !r.error) { const pp = r.steady.perPeriod; chart("ch_scn", { type: "bar", data: { labels: pp.map((x) => x.start.slice(0, 7)), datasets: [{ label: "Original", data: pp.map((x) => x.base), backgroundColor: C3() }, { label: "Scenario", data: pp.map((x) => x.proposed), backgroundColor: C1() }] }, options: { plugins: { title: { display: true, text: "Affected charges per billing period ($)", color: css("--ink"), align: "start" } } } }); }
};

/* ---------------------------------------------------------------- reports */
function vReports() {
  runAnalysis();
  const pp = project(), pre = pp && atype(pp) === "pre" && (pp.sites.some((s) => (s.billSnaps || []).length) || !pp.sites.some((s) => (s.files || []).some((f) => f.huf)));
  return `${pre && typeof preOutputsPanel === "function" ? preOutputsPanel(pp) : pp && atype(pp) === "pre" ? companyPanel(pp) : ""}<section class="panel"><h2>${pre ? "Full assessment reports" : "Reports"}</h2>${pre ? `<p class="fine">These use the Historic Usage File — they fill in once the HUF is uploaded in Setup &amp; data.</p>` : ""}<p class="lead">Each export asks you to confirm the download. Open the HTML reports in your browser and use its Print → Save as PDF to make a PDF.</p>
    <div class="reports">
      <div class="rep"><h3>Plan report — customer</h3><p>Branded, print-ready plan from the Strategy tab: summary, your sites, no-cost changes, equipment that pays, what doesn't pay, how we'd do it and next steps. Every figure carries its basis. Uses the goal picked on the Strategy tab.</p><button class="primary" data-act="exp_pc">Download (HTML)</button></div>
      <div class="rep"><h3>Plan report — internal</h3><p>Solar YYC and partners only: the same plan plus confidence, risks, the overlap check, open items, battery and solar sizing tables, sector defaults and six-tool coverage.</p><button class="primary" data-act="exp_pi">Download (HTML)</button></div>
      <div class="rep"><h3>Building summary</h3><p>Excel workbook for every assessment: the building or sites at a glance — size, type, electrical makeup, usage, peaks and costs — with the monthly table, and for BC projects the retail-rate working and incentives.</p><button class="primary" data-act="exp_s">Download for ${esc((project() || {}).name || "this project")} (.xlsx)</button></div>
      <div class="rep"><h3>Customer proposal</h3><p>Branded, print-ready proposal: executive summary, facility profile, consumption and demand charts, opportunities by confidence, financial scenarios, priorities, roadmap and next steps. Open it and press <b>Save as PDF</b>.</p><button class="primary" data-act="exp_b">Download proposal</button></div>
      <div class="rep"><h3>Technical energy analysis</h3><p>For Solar YYC staff and engineering partners: data validation, bill reconstruction, eligibility tests, scenarios, every opportunity with its calculation, assumptions and sources.</p><button class="primary" data-act="exp_a">Download (HTML)</button></div>
      <div class="rep"><h3>Calculation workbook</h3><p>Excel workbook with billing inputs, every charge line as rate × quantity × days formulas, scenarios, opportunities, performance share, tariff references and sources.</p><button class="primary" data-act="exp_c">Download (.xlsx)</button></div>
      <div class="rep"><h3>Project file</h3><p>Everything in this project — sites, usage files, invoices, notes — to back up or hand to a colleague. Open it from the Projects tab.</p><button class="ghost" data-act="exp_p">Download (.json)</button></div>
    </div>
    <p class="fine">Company name, contact line and "prepared by" for the proposal are set in <button class="link" data-act="tab" data-tab="settings">Settings</button>.</p>
    ${downloads === null ? `<p class="notice warn">Downloads are not available in this view. Open the artifact in claude.ai to export files.</p>` : ""}</section>
    <section class="panel"><h2>Plan report preview (customer)</h2><iframe class="propframe" title="Plan report preview" id="planframe"></iframe></section>
    <section class="panel"><h2>Customer proposal preview (earlier format)</h2><iframe class="propframe" title="Proposal preview" id="propframe"></iframe></section>`;
}
// step 7: plan reports use the same plan (and goal) as the Strategy tab
function planForReport() { const res = runAnalysis(), p = project(); if (!res || !p) return null; const g = st.planGoal || Core.profileOf(p).goal || "pay"; return Core.plan(res, p, { goal: g }); }
function planReportDoc(view, printbar = true) { const p = project(), P = planForReport(); return P ? Core.planReport(P, view, { project: p.name, location: p.location, brand: st.branding, printbar }) : null; }
after.reports = () => {
  const pf = $("#planframe"); if (pf) { try { const d = planReportDoc("customer", false); if (d) pf.srcdoc = d; } catch (e) { pf.srcdoc = "<p>Could not build the plan report: " + esc(e.message) + "</p>"; } }
  const fr = $("#propframe"); if (fr && st.res) fr.srcdoc = proposalDoc("Proposal preview", proposalBody(st.res)).replace('<div class="printbar">', '<div class="printbar" style="display:none">');
};
async function saveFile(filename, data) {
  if (!downloads) return toast("Downloads are not available in this view.", "bad");
  try { await downloads.save({ filename, data }); toast("Saved " + filename + "."); }
  catch (e) { if (e && e.code === "declined") return; toast("Could not save the file (" + ((e && e.code) || "error") + ").", "bad"); }
}
const safeName = (s) => String(s).replace(/[^A-Za-z0-9]+/g, "_").slice(0, 40);
const REPORT_CSS = `body{font:14px/1.5 "Public Sans",system-ui,sans-serif;color:#16222B;max-width:860px;margin:0 auto;padding:32px 24px}h1{font:700 26px/1.2 "Archivo",system-ui,sans-serif;margin:0}h2{font:700 19px/1.25 "Archivo",system-ui,sans-serif;margin:28px 0 8px;color:#1F3A4D;break-after:avoid}h3{font-size:15px;margin:18px 0 6px;break-after:avoid}
.cover{border-top:6px solid #E89B00;background:#1F3A4D;color:#fff;padding:28px 28px 22px;margin:-32px -24px 24px}.cover p{margin:6px 0 0;opacity:.85}table{border-collapse:collapse;width:100%;margin:6px 0 12px;font-size:12.5px}th,td{border-bottom:1px solid #D8DEE3;padding:5px 6px;text-align:left;vertical-align:top}th{background:#EEF1F3}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
.fine{color:#5B6B76;font-size:12px}.pill{display:inline-block;padding:1px 8px;border-radius:9px;font-size:11px;font-weight:600}.good{background:#DCEFE3;color:#1E5C38}.warn{background:#F8E8C8;color:#7A4E0A}.muted{background:#E7EBEE;color:#44525C}.bad{background:#F6D9D3;color:#8A2E1E}
.kp{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:12px 0}.kp div{border:1px solid #D8DEE3;padding:10px;border-radius:6px}.kp b{display:block;font-size:20px}.box{border-left:3px solid #E89B00;background:#FBF6EA;padding:8px 12px;margin:10px 0}@media print{.cover{margin:0 0 24px}body{padding:0}}`;
function customerReportBody(res) {
  if (!res) return "<p>Run the analysis first.</p>";
  const S = res.summary, p = res.project, all = allOpps(res);
  const ver = all.filter((o) => o.conf === "VERIFIED" && o.annual), est = all.filter((o) => o.conf === "ESTIMATED" && o.annual), inv = all.filter((o) => o.conf === "INVESTIGATION REQUIRED");
  const req = (o) => [o.utility ? "Utility approval" + (o.eligStatus === "pending" ? " (eligibility pending)" : "") : "", o.equipment ? "Equipment" : "", o.partner ? "Engineering partner" : ""].filter(Boolean).join("; ") || "Customer action";
  const otab = (list, title, note) => list.length ? `<h3>${title}</h3><p class="fine">${note}</p><table><tr><th>Opportunity</th><th>Site</th><th class="n">Est. annual savings</th><th>Requires</th></tr>${list.map((o) => `<tr><td>${esc(o.title)}</td><td>${esc(o.site)}</td><td class="n">${o.annual === null || o.annual === undefined ? "To be determined" : money(o.annual)}</td><td>${esc(req(o))}</td></tr>`).join("")}</table>` : "";
  const steps = ["Share one recent electricity invoice for each site so we can confirm rate codes and complete the bill (retail energy, Local Access Fee)."];
  if ([...ver, ...est].some((o) => o.category === "Administrative")) steps.push("Authorize Solar YYC to request a rate classification review with the wire service provider.");
  if (all.some((o) => o.category === "Operational")) steps.push("Schedule a short site walk-through to review peak events and after-hours equipment operation.");
  if (est.some((o) => o.partner)) steps.push("Engineering assessment (power factor / storage) with our technical partner for firm pricing.");
  return `<div class="cover"><h1>Energy Savings Assessment</h1><p>${esc(p.name)} — ${esc(p.location || "")}</p><p class="fine" style="color:#fff">${esc(st.branding.contact)} · ${new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" })}</p></div>
  <h2>Executive summary</h2><p>We reviewed historical electricity usage for <b>${esc(p.name)}</b> — ${S.sites} site(s), about ${num(S.kwh)} kWh per year. Using each site's own wire service provider tariff, the delivery charges we can calculate total about <b>${money(S.cost)} per year</b> at current rates${S.complete ? "" : " (some charges — typically retail energy and the Local Access Fee — need an invoice to be included)"}.</p>
  <div class="kp"><div><span class="fine">Confirmed calculation</span><b>${money(S.ver)}/yr</b><span class="fine">From your measured usage and the published tariff. Still needs utility approval.</span></div>
  <div><span class="fine">Including estimates</span><b>${money(S.all)}/yr</b><span class="fine">Adds measures that depend on stated assumptions.</span></div>
  <div><span class="fine">Needs investigation</span><b>${S.inv} item(s)</b><span class="fine">Promising; more information needed before a dollar value.</span></div></div>
  <p class="fine">Savings are combined per site in one recalculation, so overlapping measures are not double-counted. None of these figures is a guaranteed result.</p>
  ${[...ver, ...est].length ? `<h3>Highest-value opportunities</h3><ul>${[...ver, ...est].slice(0, 4).map((o) => `<li><b>${esc(o.title)}</b> (${esc(o.site)}) — about ${money(o.annual)}/yr [${o.conf.toLowerCase()}]. ${esc(o.mechanism)}</li>`).join("")}</ul>` : ""}
  <h2>Your current electricity costs</h2><table><tr><th>Site</th><th>Wire service provider</th><th>Rate</th><th class="n">kWh / yr</th><th class="n">Peak kVA</th><th class="n">Delivery charges / yr</th><th>Not included</th></tr>
  ${res.sites.map((s) => `<tr><td>${esc(s.site.name)}</td><td>${esc(s.site.wsp)}</td><td>${esc(s.site.rate || "—")}</td><td class="n">${num(s.cons && s.cons.annualKwh)}</td><td class="n">${num(s.cons && s.cons.peakKva, 0)}</td><td class="n">${s.baseFwd ? money(s.baseFwd.wires) : "Not calculated"}</td><td class="fine">${esc(s.baseFwd ? s.baseFwd.unknown.join(", ") : s.engineReason || "")}</td></tr>`).join("")}</table>
  <p class="fine">Demand charges (billed on kW or kVA, depending on the provider and rate) are part of the delivery charges above.</p>
  <h2>What we observed</h2>${res.sites.filter((s) => s.cons && s.cons.annualKwh).map((s) => `<h3>${esc(s.site.name)}</h3><ul>${meterLine(s)}<li>Annual consumption about ${num(s.cons.annualKwh)} kWh${s.cons.peakKva ? `; highest monthly peak ${num(s.cons.peakKva, 0)} kVA` : ""}.</li>${s.cons.lf ? `<li>Annual load factor ${pct(s.cons.lf)} (average load ÷ peak load).</li>` : ""}
    ${s.ratchetPrem && s.ratchetPrem.total > 1 ? `<li>About ${money(s.ratchetPrem.total)} of last year's charges came from demand "ratchets" — billing on 90% of an earlier, higher peak.</li>` : ""}${(s.obs || []).map((o) => `<li>${esc(o.measured)}</li>`).join("")}${(s.warnings || []).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>`).join("")}
  <h2>Identified opportunities</h2>${otab(ver, "Confirmed calculations", "Calculated line by line from measured usage and the verified tariff. Eligibility and implementation still need utility confirmation.")}
  ${otab(est, "Estimated opportunities", "Mathematically supported but dependent on stated assumptions.")}${otab(inv, "Opportunities requiring investigation", "We need more information before stating savings.")}
  ${!all.length ? "<p>No savings opportunity has been established from the data provided so far.</p>" : ""}
  <h2>Recommended next steps</h2><ol>${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
  <div class="box fine">Figures use the wire service provider's published tariffs in effect on ${esc(res.opts.rateDate)} applied to the most recent 12 months of usage. Actual savings depend on utility approval, future usage and rate changes. Estimates are labelled and are not guarantees. Sites served by providers whose tariffs are not yet verified in our system show usage information only.</div>`;
}
/* Facts the uploaded files and the calculation give without any manual input, for the reports (Felix, 2026-10-27). */
function fileFacts(s) {
  const site = s.site, rows = [], files = site.files || [], mapW = st.senderWsp || {};
  files.forEach((f) => {
    const H = f.huf && f.huf.header, M = f.meta || {}, U = (f.huf && f.huf.usage) || [];
    const mt = M["Meter type"] || (U.some((u) => u.meterType === "I") ? "I — interval meter" : U.some((u) => u.meterType === "C") ? "C — cumulative (dial-read) meter" : f.dataType === "interval" ? `interval data (${f.interval}-minute)` : "not stated in the file");
    const meters = M["Meter number(s)"] || [...new Set(U.map((u) => String(u.meter || "").replace(/^0+/, "")).filter(Boolean))].join(", ") || (f.meterIds || []).join(", ") || "not given in the file";
    rows.push(["File", f.name, ""]);
    if (H) {
      const w = mapW[H.sender];
      rows.push(["Wire service provider (from distributor ID)", `${H.sender}${w ? " = " + w : " (not in the ID list)"}`, w && w !== site.wsp && !(w.startsWith("EPCOR") && /EPCOR/.test(site.wsp)) ? `Site is set to ${site.wsp} — check` : ""],
        ["Site ID", H.site || "—", site.siteCode && H.site && site.siteCode !== H.site ? `Site settings say ${site.siteCode}` : ""],
        ["Tariff rate code on file (most recent)", H.rate || "—", site.rate ? `Analyzed as ${site.rate}` : ""],
        ["Profile class", H.profile || "—", ""], ["HUF response status", M["HUF response status"] || H.status || "—", ""], ["File created by the WSP", H.created || "—", ""]);
    }
    rows.push(["Meter type", mt, ""], ["Meter number(s)", meters, ""], ["Data", f.dataType === "interval" ? `${f.interval}-minute interval data` : "billing-period data (no interval data)", ""],
      ["Data period", `${f.start} → ${f.end}`, ""]);
    if (M["Interval completeness"]) rows.push(["Interval completeness", M["Interval completeness"], ""]);
    if (M["Billing multiplier"]) rows.push(["Billing multiplier", M["Billing multiplier"], ""]);
    const iss = (f.issues || []), warn = iss.filter((i) => i.severity === "warning").length;
    rows.push(["File checks", warn ? `${warn} warning(s) — see Data files and validation` : `${iss.length} check(s), no warnings`, ""]);
    const codes = [...new Set(((f.huf && f.huf.demand) || []).map((d) => `${d.code} (${d.uom || "?"})`))];
    if (codes.length) rows.push(["Demand records in file", codes.join(", "), "4080 = metered; other codes are billing demands"]);
  });
  const c = s.cons || {}, p = s.profile, pf = s.pf;
  if (c.annualKwh) rows.push(["Annual consumption", `${num(c.annualKwh)} kWh`, "calculated"]);
  if (p) rows.push(["Highest interval demand", `${num(p.peakKw, 1)} kW`, "measured"], ["Overnight base load", `${num(p.baseKw, 1)} kW (${pct(p.baseShare)} of energy)`, "measured"],
    ["Operating hours (inferred)", p.ops, "inferred from the load shape"], ["After-hours / weekend energy", `${pct(p.afterShare)} / ${pct(p.weekendShare)}`, "measured"]);
  if (c.peakKva) rows.push(["Highest monthly peak kVA", num(c.peakKva, 1), "measured"]);
  if (c.lf) rows.push(["Load factor", pct(c.lf), "calculated"]);
  if (pf && pf.reliability !== "none") {
    rows.push(["Power factor at monthly peaks", pf.maxPfAtPeaks ? `${pf.minPfAtPeaks.toFixed(2)}–${pf.maxPfAtPeaks.toFixed(2)}` : pf.minPfAtPeaks ? `lowest ${pf.minPfAtPeaks.toFixed(2)}` : "—", pf.reliability]);
    if (pf.energyPf) rows.push(["Average (energy-weighted) power factor", pf.energyPf.toFixed(2), pf.reliability]);
    if (pf.p10Pf) rows.push(["Power factor at light load (lowest 10% of intervals)", pf.p10Pf.toFixed(2), "measured"]);
    if (pf.kvarAtPeaks && pf.kvarAtPeaks.length) rows.push(["Reactive power at monthly peaks", `${num(Math.min(...pf.kvarAtPeaks), 1)}–${num(Math.max(...pf.kvarAtPeaks), 1)} kVAR (median over the year ${num(pf.kvarMedian, 1)} kVAR)`,
      files.some((f) => /Rule 010/.test(f.layout || "") && f.dataType === "interval") ? "derived as √(kVA² − kW²); lagging or leading is not recorded" : "measured"]);
  }
  return rows;
}
function fileFactsTable(s) {
  const r = fileFacts(s); if (!r.length) return "";
  return `<h3>From the data files (no manual input)</h3><table><tr><th>Item</th><th>Value</th><th>Note</th></tr>${r.map(([a, b, c]) => a === "File" ? `<tr><td colspan="3"><b>${esc(b)}</b></td></tr>` : `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td class="fine">${esc(c)}</td></tr>`).join("")}</table>`;
}
function meterLine(s) {
  const f = (s.site.files || []).find((x) => x.huf || x.meta); if (!f) return "";
  const M = f.meta || {}, U = (f.huf && f.huf.usage) || [], H = f.huf && f.huf.header;
  const kind = U.some((u) => u.meterType === "C") || /cumulative/i.test(f.layout || "") ? "a cumulative (dial-read) meter, read once per billing period" : f.dataType === "interval" ? `an interval meter recording every ${f.interval} minutes` : "a meter with billing-period readings";
  return `<li>Your site${H && H.site ? ` (site ID ${esc(H.site)})` : ""} has ${kind}${H && H.rate ? `, billed on tariff code ${esc(H.rate)}` : ""}. We reviewed data from ${esc(f.start)} to ${esc(f.end)}${M["Interval completeness"] ? ` (${esc(M["Interval completeness"].replace(/^.*\((.*)\)$/, "$1"))} of intervals present)` : ""}.</li>`;
}
function technicalReportBody(res) {
  const S = res.summary, p = res.project, T = Core.tariff();
  const site = (s) => {
    const bf = s.baseFwd, bh = s.baseHist, e = s.elig;
    const opp = (o) => `<h3>${esc(o.title)} — <span class="pill ${CONF_CLASS[o.conf]}">${esc(o.conf)}</span> · priority ${o.priority} (${o.score})</h3>
      <p><b>Annual savings</b> ${money(o.annual)}${o.low !== null && o.low !== undefined ? ` (range ${money(o.low)}–${money(o.high)})` : ""} · <b>Year 1</b> ${money(o.year1)} · <b>Cost</b> ${money(o.cost)}${o.payback ? ` · <b>Payback</b> ${o.payback.toFixed(1)} yr` : ""}</p>
      <p><b>Mechanism:</b> ${esc(o.mechanism)}<br><b>Discovery:</b> ${esc(o.discovery)}<br><b>Tariff rule:</b> ${esc(o.rule)}<br><b>Confidence:</b> ${esc(o.why)}<br><b>Approvals:</b> ${esc(o.approvals || "—")} · <b>Equipment:</b> ${o.equipment ? "yes" : "no"} · <b>Partner:</b> ${o.partner ? "yes" : "no"}<br><b>Next step:</b> ${esc(o.next || "—")}</p>
      ${(o.assumptions || []).length ? `<p class="fine"><b>Assumptions:</b> ${esc(o.assumptions.join(" | "))}</p>` : ""}${solarDetail(o)}
      ${o.calc ? `<table><tr><th>Charge</th><th class="n">Original</th><th class="n">Proposed</th><th class="n">Difference</th></tr>${o.calc.byComponent.filter((c) => Math.abs(c.savings) > 0.005).map((c) => `<tr><td>${esc(c.name)}</td><td class="n">${money(c.base * o.calc.factor, 2)}</td><td class="n">${money(c.proposed * o.calc.factor, 2)}</td><td class="n">${money(c.savings * o.calc.factor, 2)}</td></tr>`).join("")}</table>` : ""}`;
    const scen = s.S ? [...(s.S.demand || []), ...(s.S.pf || []), ...(s.S.isolated ? [s.S.isolated] : []), ...(s.S.battery ? [s.S.battery] : []), ...(s.S.solar ? [s.S.solar] : [])] : [];
    return `<h2 style="break-before:page">Site: ${esc(s.site.name)}</h2>
    <table><tr><th>WSP (user-selected)</th><td>${esc(s.site.wsp)}</td><th>Engine</th><td>${s.engine ? "verified" : "UNAVAILABLE"}</td></tr><tr><th>Rate code / source</th><td>${esc(s.site.rate || "—")} / ${esc(s.site.rateSource || "—")}</td><th>Service voltage</th><td>${esc(s.site.voltage)}</td></tr>
    <tr><th>Site ID / meter</th><td>${esc(s.site.siteCode || "—")} / ${esc(s.site.meterId || "—")}</td><th>Data / kVA basis</th><td>${esc(s.dataType)} / ${esc(s.basis)}</td></tr><tr><th>Trailing period</th><td colspan="3">${esc(s.info ? s.info.start + " to " + s.info.endInclusive + " (" + s.info.days + " days)" : "—")}</td></tr></table>
    ${s.errors.map((x) => `<p class="box">${esc(x)}</p>`).join("")}${!s.engine ? `<p class="box">${esc(s.engineReason)}</p>` : ""}
    ${fileFactsTable(s)}
    <h3>Data files and validation</h3>${(s.site.files || []).map((f) => `<p><b>${esc(f.name)}</b> — ${esc(f.layout)}, ${esc(f.start)} → ${esc(f.end)}</p><table><tr><th>Severity</th><th>Issue</th><th>Examples</th></tr>${(f.issues || []).map((i) => `<tr><td>${i.severity}</td><td>${esc(i.message)}</td><td class="fine">${esc((i.examples || []).join(", "))}</td></tr>`).join("")}</table>`).join("")}
    ${s.monthly ? `<h3>Consumption and demand by period</h3><table><tr><th>Period</th><th class="n">kWh</th><th class="n">On-peak</th><th class="n">Peak kW</th><th class="n">Peak kVA</th><th>kVA basis</th><th class="n">LF</th></tr>${s.monthly.slice(-24).map((m) => `<tr><td>${esc(m.label)}</td><td class="n">${num(m.kwh)}</td><td class="n">${num(m.on)}</td><td class="n">${num(m.kw, 1)}</td><td class="n">${num(m.kva, 1)}</td><td>${esc(m.basis)}</td><td class="n">${pct(m.lf)}</td></tr>`).join("")}</table>` : ""}
    ${s.profile ? `<h3>Load profile (measured)</h3><p>Overnight baseload ${num(s.profile.baseKw, 1)} kW; inferred operating hours ${esc(s.profile.ops)}; after-hours energy ${pct(s.profile.afterShare)}; weekend energy ${pct(s.profile.weekendShare)}.</p>${(s.obs || []).map((o) => `<p><b>Measured:</b> ${esc(o.measured)}<br><span class="fine"><b>Hypothesis (unconfirmed):</b> ${esc(o.hypothesis)}</span></p>`).join("")}` : ""}
    ${s.pf ? `<h3>Power factor</h3><p>${esc(s.pf.method)} — reliability ${esc(s.pf.reliability)}.${s.pf.energyPf ? ` Energy-weighted PF ${s.pf.energyPf.toFixed(3)}.` : ""}${s.pf.minPfAtPeaks ? ` Lowest PF at a monthly peak ${s.pf.minPfAtPeaks.toFixed(3)}.` : ""}${s.pf.p10Pf ? ` PF in the lowest-load 10% of intervals ${s.pf.p10Pf.toFixed(2)}.` : ""}${s.pf.kvarMedian !== undefined && s.pf.kvarMedian !== null ? ` Median reactive power ${num(s.pf.kvarMedian, 1)} kVAR.` : ""}</p>
      ${s.pf.peaks && s.pf.peaks.length ? `<table><tr><th>Monthly peak (interval)</th><th class="n">kW</th><th class="n">kVA</th><th class="n">kVAR</th><th class="n">PF</th></tr>${s.pf.peaks.map((a) => `<tr><td>${esc(a.at)}</td><td class="n">${num(a.kw, 1)}</td><td class="n">${num(a.kva, 1)}</td><td class="n">${num(a.kvar, 1)}</td><td class="n">${a.pf.toFixed(2)}</td></tr>`).join("")}</table>` : ""}` : ""}
    ${bf ? `<h3>Bill reconstruction (wires charges)</h3><table><tr><th>Category</th><th class="n">Historical rates</th><th class="n">Current rates</th></tr>${[["Distribution", "distribution"], ["Transmission", "transmission"], ["Transmission riders", "ridersT"], ["Other riders", "ridersO"], ["Demand-related (subset)", "demand"], ["Retail (entered)", "retail"], ["LAF (entered)", "laf"], ["Known total", "total"]].map(([l, k]) => `<tr><td>${l}</td><td class="n">${money(bh[k])}</td><td class="n">${money(bf[k])}</td></tr>`).join("")}</table><p class="fine">Status ${esc(bf.status)}; unknown: ${esc(bf.unknown.join(", ") || "none")}.</p>
      <h3>Charge components</h3><table><tr><th>Component</th><th>Type</th><th class="n">Annual</th><th>How it can change</th></tr>${s.classify.map((c) => `<tr><td>${esc(c.component)}</td><td>${esc(c.type)}</td><td class="n">${c.unknown && !c.amount ? "unknown" : money(c.amount)}</td><td>${esc(c.lever)}</td></tr>`).join("")}</table>
      ${s.ratchetPrem.rows.length ? `<h3>Ratchet premium: ${money(s.ratchetPrem.total)}</h3><table><tr><th>Period</th><th class="n">Metered ${s.ratchetPrem.unit || "kVA"}</th><th class="n">Billing ${s.ratchetPrem.unit || "kVA"}</th><th class="n">Premium</th></tr>${s.ratchetPrem.rows.map((r) => `<tr><td>${esc(r.period)}</td><td class="n">${num(r.metered, 1)}</td><td class="n">${num(r.billing, 1)}</td><td class="n">${money(r.premium)}</td></tr>`).join("")}</table>` : ""}` : ""}
    ${e && e.window ? `<h3>Rate class eligibility (${esc(Core.shortName(s.site.wsp))} published availability tests)</h3><p>${s.site.wsp === "ENMAX Power" ? `Window ${esc(e.window)}: ${e.ge5000} period(s) ≥ 5,000 kWh; ${e.gt150} monthly peak(s) &gt; 150 kVA.` : esc(e.summary || "")}</p><table><tr><th>Class</th><th>Status</th><th>Reasons</th></tr>${Object.entries(e.classes).map(([k, v]) => `<tr><td>${k}</td><td>${v.status}</td><td>${esc(v.reasons.join(" "))}</td></tr>`).join("")}</table>` : ""}
    ${(s.rateCmp || []).length ? `<table><tr><th>Alternative</th><th>Eligibility</th><th class="n">Annual (current rates)</th><th class="n">Annual (historical)</th><th>Status</th></tr>${s.rateCmp.map((c) => `<tr><td>${c.alt}</td><td>${c.elig.status}</td><td class="n">${money(c.fwd.annual)}</td><td class="n">${money(c.hist.annual)}</td><td>${c.fwd.baseStatus}/${c.fwd.propStatus}</td></tr>`).join("")}</table>` : ""}
    ${scen.length ? `<h3>Scenario results (current rates)</h3><table><tr><th>Scenario</th><th class="n">Year 1</th><th class="n">Steady state</th><th>Status</th></tr>${scen.map((r) => `<tr><td>${esc(r.label)}</td><td class="n">${money(r.year1.annual)}</td><td class="n">${money(r.steady.annual)}</td><td>${esc(r.steady.propStatus)}</td></tr>`).join("")}</table>` : ""}
    ${(s.recon || []).map((r) => `<h3>Invoice reconciliation ${esc(r.period)}</h3><p>${esc(r.summary || "")}</p><table><tr><th>Category</th><th class="n">Invoice</th><th class="n">Calculated</th><th class="n">Variance</th><th>Result</th></tr>${r.rows.map((x) => `<tr><td>${esc(x.category)}</td><td class="n">${money(x.invoice, 2)}</td><td class="n">${money(x.calc, 2)}</td><td class="n">${money(x.variance, 2)}</td><td>${esc(x.flag)}</td></tr>`).join("")}</table>`).join("")}
    <h3>Opportunities</h3>${(s.opps || []).map(opp).join("") || "<p>None established.</p>"}
    ${s.combined ? Object.entries(s.combined).filter(([, v]) => v).map(([k, v]) => `<p class="box">Combined (${k === "all" ? "verified + estimated" : "verified only"}): ${money(v.steady.annual)}/yr steady state, ${money(v.year1.annual)} year 1 — vs ${money(v.sumStandalone)} if standalone values were (incorrectly) added.</p>`).join("") : ""}
    ${(s.missing || []).length ? `<h3>Missing information</h3><table><tr><th>Item</th><th>Why</th></tr>${s.missing.map((m) => `<tr><td>${esc(m.item)}</td><td>${esc(m.why)}</td></tr>`).join("")}</table>` : ""}`;
  };
  return `<div class="cover"><h1>Technical Energy Analysis</h1><p>${esc(p.name)} — internal / partner use</p><p class="fine" style="color:#fff">Run ${esc(res.runAt.slice(0, 16).replace("T", " "))} · rates as of ${esc(res.opts.rateDate)}</p></div>
  <p class="fine">VERIFIED = verified tariff × measured determinants (utility approval may still be pending); ESTIMATED = depends on stated assumptions; INVESTIGATION REQUIRED = no defensible number.</p>
  <table><tr><th>Sites / with verified engine</th><td class="n">${S.sites} / ${S.engineSites}</td></tr><tr><th>Annual kWh (annualized)</th><td class="n">${num(S.kwh)}</td></tr><tr><th>Known annual charges (current rates)</th><td class="n">${money(S.cost)}${S.complete ? "" : " (incomplete)"}</td></tr>
  <tr><th>Verified savings — combined</th><td class="n">${money(S.ver)}</td></tr><tr><th>Verified + estimated — combined</th><td class="n">${money(S.all)}</td></tr><tr><th>Investigation items</th><td class="n">${S.inv}</td></tr></table>
  ${res.sites.map(site).join("")}
  <h2 style="break-before:page">Appendix — tariff sources</h2><table><tr><th>Key</th><th>Document</th><th>Effective</th><th>Approval</th></tr>${[...(res.sites.some((x) => x.site.wsp === "ENMAX Power") ? T.sources : []), ...usedProviders(res).flatMap((P) => P.sources)].map((x) => `<tr><td>${esc(x.source_key)}</td><td>${esc(x.title)}<br><span class="fine">${esc(x.url)}</span></td><td>${esc(x.document_effective_date)}</td><td>${esc(x.approval_reference)}</td></tr>`).join("")}</table>
  <h2>Appendix — verified tariff components</h2><table><tr><th>Rate</th><th>Component</th><th class="n">Rate</th><th>Unit</th><th>Effective</th><th>Source</th></tr>${[...(res.sites.some((x) => x.site.wsp === "ENMAX Power") ? T.components : []), ...usedProviders(res).flatMap((P) => P.rows())].map((c) => `<tr><td>${esc((c.p && c.p !== "ENMAX Power" ? c.p + " " : "") + c.rc)}</td><td>${esc(c.name)}</td><td class="n">${esc(c.rate)}</td><td>${esc(c.unit)}</td><td>${c.start} → ${c.end || "open"}</td><td class="fine">${esc(c.src)} ${esc(c.page)}</td></tr>`).join("")}</table>`;
}
const reportDoc = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@600;700&family=Public+Sans:wght@400;600&display=swap"><style>${REPORT_CSS}</style></head><body>${body}</body></html>`;

const usedProviders = (res) => [...new Set(res.sites.map((x) => x.site.wsp))].map((w) => Core.provOf(w)).filter(Boolean);
/* Header facts from every Historic Usage File saved to a site, as label/value rows for the top of the workbook sheets. */
function hufHeaderRows(site) {
  const out = [];
  (site.files || []).forEach((f) => {
    const H = f.huf && f.huf.header;
    out.push(["Historic Usage File", f.name]);
    if (H) {
      out.push(["Format", "AUC Rule 010 Historic Usage File"], ["Site ID (HUF)", H.site || ""], ["Distributor (sender) ID", H.sender || ""], ["Recipient ID", H.recipient || ""],
        ["Tariff rate code in file (most recent)", H.rate || ""], ["Profile class", H.profile || ""], ["Usage period", `${H.start} → ${H.end}`], ["File created", H.created || ""]);
      Object.entries(f.meta || {}).filter(([k]) => !["Format", "Distributor (sender) ID", "Site ID", "Tariff rate code in file (most recent)", "Profile class", "File created", "Usage period"].includes(k))
        .forEach(([k, v]) => out.push([k, String(v ?? "")]));
    } else Object.entries(f.meta || {}).forEach(([k, v]) => out.push([k, String(v ?? "")]));
    out.push(["Data type", f.dataType === "interval" ? `${f.interval}-minute interval` : "billing-period"], ["Layout", f.layout || ""], ["Data period", `${f.start} → ${f.end}`],
      ["Site IDs in file", (f.siteIds || []).join(", ")], ["Meter IDs in file", (f.meterIds || []).join(", ") || (f.meta && f.meta["Meter number(s)"]) || ""], ["Total kWh in file", f.totalKwh ?? null]);
  });
  return out;
}
function workbook(res) {
  const sheets = []; const T = Core.tariff();
  // Each sheet is rows of values; formula cells are assigned by address (ws["J5"] = {f, v}) and merged in before writing.
  const add = (name, aoa, widths) => { const ws = {}; sheets.push({ name, rows: aoa.map((r) => (r || []).slice()), cols: widths, cells: ws }); return ws; };
  add("Summary", [["Solar YYC — Financial Calculation Workbook"], ["Company", res.project.name], ["Run at", res.runAt], ["Rates evaluated as of", res.opts.rateDate],
    ["Known annual charges (engine sites)", res.summary.cost], ["Verified savings (combined)", res.summary.ver], ["Verified + estimated savings (combined)", res.summary.all], [],
    ["How to audit: each S#_Calc sheet lists every charge line as Rate × Quantity × Days-factor with live formulas; totals are SUMIFS over those lines."],
    ["Line status: reconstructed = verified tariff × measured determinant; estimated = depends on an assumption; unknown = cannot be calculated (excluded from totals)."]], [40, 60]);
  add("Tariff_References", [["provider", "rate_code", "component", "key", "group", "basis", "rate", "unit", "effective_start", "effective_end", "source", "page", "method", "condition", "notes"],
    ...T.components.map((c) => [c.p, c.rc, c.name, c.key, c.group, c.basis, Number(c.rate), c.unit, c.start, c.end || "", c.src, c.page, c.method, c.cond || "", c.notes]),
    ...usedProviders(res).flatMap((P) => P.rows().map((c) => [c.p, c.rc, c.name, "", "", "", typeof c.rate === "number" ? c.rate : String(c.rate), c.unit, c.start, c.end || "", c.src, c.page, "transcribed from provider PDF", "", ""]))], [12, 8, 34, 20, 16, 18, 11, 22, 12, 12, 20, 12, 50, 18, 40]);
  add("Sources", [["key", "title", "url", "effective", "approval", "retrieved", "notes"], ...T.sources.map((s) => [s.source_key, s.title, s.url, s.document_effective_date, s.approval_reference, s.retrieved_date, s.notes]),
    ...usedProviders(res).flatMap((P) => P.sources.map((s) => [s.source_key, s.title, s.url, s.document_effective_date, s.approval_reference, s.retrieved_date, s.notes]))], [20, 60, 60, 12, 40, 12, 60]);
  const oc = ["site", "title", "category", "conf", "priority", "annual", "year1", "low", "high", "cost", "om", "net", "payback", "approvals", "next", "why"];
  add("Opportunities", [oc, ...allOpps(res).map((o) => oc.map((k) => o[k] ?? null))], [22, 40, 18, 22, 9, 13, 13, 12, 12, 12, 10, 12, 9, 40, 50, 60]);
  const ps = [["Performance-based savings model — edit the customer share in B2"], ["Customer share %", res.opts.share], ["Solar YYC share %", null], [], ["Site", "Opportunity", "Confidence", "Gross annual utility savings", "Customer share", "Solar YYC share"]];
  const elig = allOpps(res).filter((o) => o.share && o.annual && o.conf !== "INVESTIGATION REQUIRED");
  elig.forEach((o) => ps.push([o.site, o.title, o.conf, o.annual, null, null]));
  const wsP = add("Performance_Share", ps, [24, 44, 18, 22, 16, 16]);
  wsP["B3"] = { t: "n", f: "100-B2", v: 100 - res.opts.share };
  elig.forEach((o, i) => { const r = 6 + i; wsP["E" + r] = { t: "n", f: `D${r}*$B$2/100`, v: o.annual * res.opts.share / 100 }; wsP["F" + r] = { t: "n", f: `D${r}-E${r}`, v: o.annual * (100 - res.opts.share) / 100 }; });
  res.sites.forEach((s, i) => {
    const tag = "S" + (i + 1);
    const hufRows = hufHeaderRows(s.site);
    add(tag + "_Info", [["Site", s.site.name], ["WSP", s.site.wsp], ["Rate", s.site.rate], ["Rate code source", s.site.rateSource || ""], ["Site ID", s.site.siteCode || ""], ["Meter ID", s.site.meterId || ""],
      ["Engine", s.engine ? "verified" : "unavailable"], ["kVA basis", s.basis], ...(hufRows.length ? [[], ...hufRows] : []), [], ["Missing information"], ...(s.missing || []).map((m) => [m.item, m.why]), [], ["Calculation flags"], ...(s.flags || []).map((f) => [f.period, f.flags.join(" | ")])], [36, 110]);
    if (s.monthly) add(tag + "_Billing_Inputs", [...(hufRows.length ? [...hufRows, []] : []), ["period", "days", "kWh", "on-peak kWh", "off-peak kWh", "peak kW", "peak kVA", "kVA basis", "load factor", "coverage"], ...s.monthly.map((m) => [m.label, m.days, m.kwh, m.on, m.off, m.kw, m.kva, m.basis, m.lf, m.coverage])], [26, 6, 12, 12, 12, 10, 10, 18, 10, 10]);
    if (s.lines) {
      const aoa = [[`Baseline bills at rates in effect ${res.opts.rateDate}`], ["period", "component", "group", "basis", "rate", "quantity", "unit", "days", "days factor", "amount", "status", "source", "formula", "notes"]];
      const f = [];
      s.lines.forEach((b) => b.lines.forEach((l) => {
        const r = aoa.length + 1; const dfac = l.basis.endsWith("_day") ? l.days : 1;
        aoa.push([b.period, l.name, l.group, l.basis, l.rate, l.qty, l.unit, l.days, dfac, l.amount, l.status, l.src, l.formula, l.notes]);
        if (l.amount !== null && l.qty !== null && l.basis && !l.basis.startsWith("pct")) f.push([r, l.basis === "per_day" ? `E${r}*I${r}` : `E${r}*F${r}*I${r}`, l.amount]);
      }));
      const end = aoa.length; aoa.push([]); aoa.push(["Totals by group (known lines)"]);
      const groups = ["distribution", "transmission", "rider_transmission", "rider_other", "retail", "laf", "tax"]; const gStart = aoa.length + 1;
      groups.forEach((g) => aoa.push([null, g])); aoa.push([null, "TOTAL (known)"]);
      const ws = add(tag + "_Calc", aoa, [26, 40, 16, 18, 11, 12, 18, 6, 8, 13, 13, 26, 46, 50]);
      f.forEach(([r, fm, v]) => (ws["J" + r] = { t: "n", f: fm, v }));
      groups.forEach((g, k) => { const r = gStart + k; ws["J" + r] = { t: "n", f: `SUMIFS(J3:J${end},C3:C${end},"${g}")`, v: s.lines.reduce((a, b) => a + b.lines.filter((l) => l.group === g && l.amount !== null).reduce((x, l) => x + l.amount, 0), 0) }; });
      ws["J" + (gStart + groups.length)] = { t: "n", f: `SUM(J3:J${end})`, v: s.lines.reduce((a, b) => a + b.lines.reduce((x, l) => x + (l.amount || 0), 0), 0) };
    }
    const cmps = [];
    (s.rateCmp || []).forEach((c) => cmps.push([c.fwd.label, c.fwd]));
    const S = s.S || {}; [...(S.demand || []), ...(S.pf || []), ...(S.isolated ? [S.isolated] : []), ...(S.battery ? [S.battery] : []), ...(S.solar ? [S.solar] : [])].forEach((r) => { cmps.push([r.label + " — steady state", r.steady]); cmps.push([r.label + " — year 1", r.year1]); });
    if (s.combined) Object.entries(s.combined).forEach(([k, v]) => v && cmps.push([`COMBINED (${k}) — steady state`, v.steady]));
    if (cmps.length) {
      const aoa = [["scenario", "component", "baseline (period total)", "proposed", "difference", "annualization factor", "annual difference", "status", "notes"]]; const fx = [];
      cmps.forEach(([label, c]) => { c.byComponent.forEach((x) => { const r = aoa.length + 1; aoa.push([label, x.name, x.base, x.proposed, null, c.factor, null, `${c.baseStatus}/${c.propStatus}`, c.notes.join(" | ")]); fx.push([r, x.base - x.proposed, (x.base - x.proposed) * c.factor]); });
        const r = aoa.length + 1; aoa.push([label, "TOTAL", c.baseTotal, c.propTotal, null, c.factor, null, "", (c.unpriced || []).slice(0, 2).join(" | ")]); fx.push([r, c.savings, c.annual]); });
      const ws = add(tag + "_Scenarios", aoa, [52, 40, 16, 16, 14, 10, 16, 26, 60]);
      fx.forEach(([r, d, a]) => { ws["E" + r] = { t: "n", f: `C${r}-D${r}`, v: d }; ws["G" + r] = { t: "n", f: `E${r}*F${r}`, v: a }; });
    }
  });
  for (const sh of res.sites.filter((x) => (x.opps || []).some((o) => o.finance))) {
    for (const o of sh.opps.filter((x) => x.finance)) {
      // 02 Method and defaults cash flow, with live formulas: inputs in B2:B10, one row per year from row 13 (year 0).
      const f = o.finance; const rows = [[`${o.site} — ${o.title}: ${f.years}-year cash flow (ESTIMATED; method: ${f.source})`], ["Year 1 savings (incl. export credit)", o.annual], ["Installed solar cost", o.cost || 0], ["Module degradation %/yr", f.degr * 100], ["Savings escalation %/yr", f.esc * 100], ["O&M $/yr", o.om || 0],
        ["Investment tax credit % of solar cost (ASSUMED)", f.itcRate * 100], ["CCA year 1 % of (cost − credit)", f.ccaFirst * 100], ["CCA later years % of remaining balance", f.ccaRate * 100], ["Tax rate % (ASSUMED)", f.taxRate * 100], [],
        ["Year", "Utility savings", "O&M", "Tax credit", "CCA", "CCA tax savings", "Cash flow", "Cumulative", "Undepreciated balance"]];
      const ws = add(`Solar_${sh.site.name}`.slice(0, 31), rows, [36, 16, 12, 14, 14, 16, 16, 16, 20]);
      let cum = 0, bal = (o.cost || 0) - f.credit;
      for (let y = 0; y <= f.years; y++) { const r = 13 + y; sheets[sheets.length - 1].rows.push([y]);
        if (y === 0) { cum = f.flows[0]; ws["G" + r] = { f: "-B3", v: f.flows[0] }; ws["H" + r] = { f: `G${r}`, v: cum }; continue; }
        const x = f.rows[y - 1]; cum += x.flow; bal -= x.cca;
        ws["B" + r] = { f: `$B$2*(1-$B$4/100)^(A${r}-1)*(1+$B$5/100)^(A${r}-1)`, v: x.savings };
        ws["C" + r] = { f: "$B$6", v: x.om };
        ws["D" + r] = { f: `IF(A${r}=1,$B$7/100*$B$3,0)`, v: x.credit };
        ws["E" + r] = y === 1 ? { f: "$B$8/100*($B$3-$B$7/100*$B$3)", v: x.cca } : { f: `$B$9/100*I${r - 1}`, v: x.cca };
        ws["F" + r] = { f: `E${r}*$B$10/100`, v: x.ccaTax };
        ws["G" + r] = { f: `B${r}-C${r}+D${r}+F${r}`, v: x.flow };
        ws["H" + r] = { f: `H${r - 1}+G${r}`, v: cum };
        ws["I" + r] = y === 1 ? { f: `$B$3-$B$7/100*$B$3-E${r}`, v: bal } : { f: `I${r - 1}-E${r}`, v: bal }; }
    }
  }
  const docs = res.sites.flatMap((x) => (x.site.documents || []).map((d) => [x.site.name, d.name, d.kind, d.scannedAt, d.appliedAt || "", JSON.stringify(d.fields || {})]));
  if (docs.length) add("Scanned_Documents", [["site", "document", "type", "scanned", "applied", "extracted fields (reviewed values)"], ...docs], [24, 34, 12, 20, 20, 120]);
  for (const sh of sheets) for (const [addr, cell] of Object.entries(sh.cells)) {
    const m = /^([A-Z]+)(\d+)$/.exec(addr); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; c--; const r = +m[2] - 1;
    while (sh.rows.length <= r) sh.rows.push([]); sh.rows[r] = sh.rows[r] || []; sh.rows[r][c] = { f: cell.f, v: cell.v };
  }
  return Kit.xlsx(sheets.map((x) => ({ name: x.name, rows: x.rows, cols: x.cols })));
}

/* ---------------------------------------------------------------- notes */
function vNotes() {
  const p = project(); const share = st.opts.share;
  return `<section class="grid2"><div class="panel"><h2>Workflow status</h2><label>Status<select id="nt_status">${STATUSES.map((s) => `<option ${s === p.status ? "selected" : ""}>${s}</option>`).join("")}</select></label>
    <form id="noteform"><label>Author<input id="nt_author" value="${esc(st.reviewer || "")}"></label><label>Note<textarea id="nt_text" rows="3"></textarea></label><button class="primary" type="submit">Add note</button></form>
    <ul class="notes">${(p.notes || []).slice().reverse().map((n) => `<li><span class="fine">${esc(n.at.slice(0, 16).replace("T", " "))} · ${esc(n.author || "—")} · ${esc(n.status)}</span><p>${esc(n.text)}</p></li>`).join("") || "<li class='empty'>No notes yet.</li>"}</ul></div>
    <div class="panel"><h2>Savings verification</h2><p class="fine">After implementation, record costs for the agreed verification period on the same tariff basis. Verified savings = baseline − actual.</p>
    <form id="svform" class="formgrid"><label>Opportunity<input id="sv_opp" required></label><label>Period start<input type="date" id="sv_s" required></label><label>Period end<input type="date" id="sv_e" required></label>
      <label>Baseline cost $<input id="sv_b" inputmode="decimal" required></label><label>Actual cost $<input id="sv_a" inputmode="decimal" required></label><label>Method / notes<input id="sv_n"></label><div class="formend"><button class="primary" type="submit">Add record</button></div></form>
    ${(p.savings || []).length ? `<div class="tablewrap"><table><thead><tr><th>Opportunity</th><th>Period</th><th class="num">Baseline</th><th class="num">Actual</th><th class="num">Verified savings</th><th class="num">Customer ${share}%</th><th class="num">Solar YYC</th></tr></thead><tbody>
    ${p.savings.map((r) => { const v = r.base - r.actual; return `<tr><td>${esc(r.opp)}</td><td>${esc(r.s)} → ${esc(r.e)}</td><td class="num">${money(r.base)}</td><td class="num">${money(r.actual)}</td><td class="num">${money(v)}</td><td class="num">${money(v * share / 100)}</td><td class="num">${money(v * (100 - share) / 100)}</td></tr>`; }).join("")}</tbody></table></div>` : ""}</div></section>`;
}
after.notes = () => {
  const p = project();
  $("#nt_status").addEventListener("change", async (e) => { p.status = e.target.value; p.notes.push({ at: new Date().toISOString(), author: st.reviewer || "", status: p.status, text: `Status changed to ${p.status}` }); await saveProject(p); render(); });
  $("#noteform").addEventListener("submit", async (e) => { e.preventDefault(); const t = $("#nt_text").value.trim(); if (!t) return; p.notes.push({ at: new Date().toISOString(), author: $("#nt_author").value.trim(), status: p.status, text: t }); await saveProject(p); render(); });
  $("#svform").addEventListener("submit", async (e) => { e.preventDefault(); const b = optNum($("#sv_b").value), a = optNum($("#sv_a").value); if (b === null || a === null) return toast("Enter both costs.", "bad");
    p.savings = p.savings || []; p.savings.push({ opp: $("#sv_opp").value.trim(), s: $("#sv_s").value, e: $("#sv_e").value, base: b, actual: a, notes: $("#sv_n").value }); await saveProject(p); render(); });
};

/* ---------------------------------------------------------------- tariffs */
function vTariffs() {
  const T = Core.tariff(); const f = st.pending.tf || { rc: "D300", on: "", prov: "ENMAX Power" };
  const prov = f.prov || "ENMAX Power", PV = Core.provOf(prov), isE = prov === "ENMAX Power";
  const onDay = f.on ? Core.dayOf(f.on) : null;
  const inDate = (sd, ed) => onDay === null || (Core.dayOf(sd) <= onDay && (!ed || onDay < Core.dayOf(ed)));
  const rcs = Core.ratesFor(prov);
  const comps = tariffRowsFor(prov).filter((c) => (f.rc === "all" || !rcs.includes(f.rc) || c.rc === f.rc || c.rc === "*") && inDate(c.start, c.end));
  const sources = isE ? T.sources : PV.sources;
  const qs = quarterlyStatus();
  const detail = (w) => w === "ENMAX Power" ? "D100 (Residential), D200, D300, D310, D410 — rates Jan 1 2025 → Oct 1 2026 schedule, including the 2025/2026 quarterly TAC riders (D100 Q4 2025 not yet loaded)."
    : Core.provOf(w) ? `${Core.ratesFor(w).map((r) => Core.rateLabel(w, r)).join("; ")}. Known gaps: ${Core.provOf(w).gaps.join(" ")}` : Core.UNAVAILABLE[w];
  return `<section class="panel"><h2>Tariff database</h2><p class="lead">Calculations use only verified values. Every value carries its official source, page and effective dates; older versions stay in place so historical bills use the rates in effect at the time.</p>
    <div class="tablewrap"><table><thead><tr><th>Wire Service Provider</th><th>Status</th><th>Detail</th></tr></thead><tbody>${Core.WSPS.map((w) => `<tr><td>${esc(w)}</td><td><span class="pill ${Core.engineAvailable(w) ? "good" : "bad"}">${Core.engineAvailable(w) ? "verified engine" : "unavailable"}</span>${Core.engineAvailable(w) ? (() => { const c = checkSummary(w); return `<br><span class="fine">${c.n} of ${c.total} values human-checked</span>`; })() : ""}</td><td class="fine">${esc(detail(w))}</td></tr>`).join("")}</tbody></table></div>
    <p class="fine">ENMAX values were transcribed from official ENMAX / AUC documents on ${esc(T.verified_on)}; FortisAlberta, EPCOR and ATCO Electric values on 2026-10-18. A second-person check against the PDFs is still required before production use.</p></section>
    ${rateRefPanel()}
    <section class="panel"><h2>Verified components</h2><form class="formgrid three" id="tfform"><label>Provider<select id="tf_prov">${Core.WSPS.filter((w) => Core.engineAvailable(w)).map((w) => `<option ${w === prov ? "selected" : ""}>${esc(w)}</option>`).join("")}</select></label>
      <label>Rate code<select id="tf_rc">${["all", ...rcs].map((r) => `<option value="${r}" ${r === f.rc ? "selected" : ""}>${esc(r === "all" ? "all" : Core.rateLabel(prov, r))}</option>`).join("")}</select></label><label>Effective on (blank = all versions)<input type="date" id="tf_on" value="${esc(f.on)}"></label></form>
    <p class="fine">Tick <b>Checked</b> after comparing a value with its official PDF (your name from Settings is recorded). ${(() => { const c = checkSummary(prov); return `${c.n} of ${c.total} ${esc(Core.shortName(prov))} values checked so far.`; })()}${isE ? "" : " Use <b>Change</b> to stage a new value when the provider publishes one."}</p>
    ${isE ? "" : provChangeForm(prov)}
    <div class="tablewrap"><table class="mono"><thead><tr><th>Checked</th><th>Rate</th><th>Component</th><th class="num">Rate</th><th>Unit</th><th>Effective</th><th>Source</th><th>Page</th>${isE ? "" : "<th></th>"}</tr></thead><tbody>${comps.map((c) => { const ck = st.tariffChecks[c.id];
      return `<tr><td><input type="checkbox" data-act="tcheck" data-id="${esc(c.id)}" ${ck ? "checked" : ""} aria-label="Checked against PDF">${ck ? `<br><span class="fine">${esc(ck.by)} ${esc(ck.at)}</span>` : ""}</td><td>${c.rc}</td><td>${esc(c.name)}${c.cond ? ' <span class="chip">conditional</span>' : ""}${c.approvedBy ? ` <span class="chip">approved by ${esc(c.approvedBy)}</span>` : ""}</td><td class="num">${esc(c.rate)}</td><td>${esc(c.unit)}</td><td>${c.start} → ${c.end || "open"}</td><td class="fine">${esc(c.src)}</td><td class="fine">${esc(c.page)}</td>${isE ? "" : `<td>${c.rate !== "not loaded" || c.table ? `<button class="small ghost" data-act="pchg" data-id="${esc(c.id)}">Change</button>` : ""}</td>`}</tr>`; }).join("")}</tbody></table></div>
    ${isE ? "" : provChangesTable(prov)}</section>
    ${(() => { const K = Core.SOLAR_CLUB, c = solarClubChecked(); return `<section class="panel"><h2>Solar Club retail rates (solar scenario)</h2>
    <p class="fine">Retail offers, not tariffs: they change without notice. Retrieved ${esc(K.retrieved)} from the official pages below; ${c.n} of ${c.total} checked. The Solar Club scenario is kept out of proposals until all ${c.total} are ticked. ${c.all ? "" : '<span class="pill warn">needs check</span>'}</p>
    <div class="tablewrap"><table class="mono"><thead><tr><th>Checked</th><th>Item</th><th class="num">Value</th><th>Unit</th><th>Source</th></tr></thead><tbody>${K.rows.map((r) => { const ck = st.tariffChecks[r.id];
      return `<tr><td><input type="checkbox" data-act="tcheck" data-id="${esc(r.id)}" ${ck ? "checked" : ""} aria-label="Checked against source">${ck ? `<br><span class="fine">${esc(ck.by)} ${esc(ck.at)}</span>` : ""}</td><td>${esc(r.name)}</td><td class="num">${esc(r.rate)}</td><td>${esc(r.unit)}</td><td class="fine">${esc(r.src)}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="fine">Shared rates v${esc(K.version)}, retrieved ${esc(K.retrieved)}; the Solar Payback Builder carries the same stamp. LO term: ${esc(K.loTerm)}; expiry: ${esc(K.expires)}. Source conflicts: ${K.conflicts.map(esc).join(" ")} <a href="https://solarclub.ca/energy-marketer/spotpower/" target="_blank" rel="noopener">Solar Club rates</a> · <a href="https://solarclub.ca/faq/" target="_blank" rel="noopener">Solar Club FAQ</a></p></section>`; })()}
    ${hardwarePanel()}
    <section class="panel"><h2>Quarterly rider check</h2><p class="fine">Transmission riders change every quarter. When a quarter starts, check the provider's page and stage the new values.</p>
    <div class="tablewrap"><table><thead><tr><th>Provider</th><th>Rider</th><th>Latest loaded</th><th>Next update due</th><th></th></tr></thead><tbody>${qs.map((q) => `<tr><td>${esc(Core.shortName(q.prov))}</td><td>${esc(q.name)}</td><td>${esc(q.last)}</td><td>${esc(q.due)} ${q.overdue ? '<span class="pill warn">due now</span>' : ""}</td><td><a href="${esc(q.link)}" target="_blank" rel="noopener">Official page</a></td></tr>`).join("")}</tbody></table></div></section>
    <section class="grid2"><div class="panel"><h2>Sources — ${esc(Core.shortName(prov))}</h2>${sources.map((s) => `<div class="src"><b>${esc(s.source_key)}</b><p>${esc(s.title)}</p><p class="fine">Effective ${esc(s.document_effective_date)}${s.approval_reference ? " · " + esc(s.approval_reference) : ""}</p><a href="${esc(s.url)}" target="_blank" rel="noopener">Open official document</a>${s.notes ? `<p class="fine">${esc(s.notes)}</p>` : ""}</div>`).join("")}
    <h3>Published rules used</h3><ul class="rules">${isE ? T.rules.map((r) => `<li><b>${r.rc} · ${esc(r.key.replace(/_/g, " "))}</b> <span class="fine">(${esc(r.src)} ${esc(r.page)})</span><br><span class="fine">${esc(r.value.text || JSON.stringify(r.value))}</span></li>`).join("")
      : PV.rules.map(([k, t]) => `<li><b>${esc(k)}</b><br><span class="fine">${esc(t)}</span></li>`).join("") + PV.gaps.map((g) => `<li><b>Known gap</b><br><span class="fine">${esc(g)}</span></li>`).join("")}</ul></div>
    <div class="panel"><h2>Tariff updates</h2><p class="fine">Check the official pages for new schedules: <a href="https://www.enmax.com/tariffs" target="_blank" rel="noopener">ENMAX</a> · <a href="https://www.fortisalberta.com/customer-service/rates-and-billing/rates-options-and-riders" target="_blank" rel="noopener">FortisAlberta</a> · <a href="https://www.epcor.com/products-services/power/rates-tariffs-fees/Pages/default.aspx" target="_blank" rel="noopener">EPCOR</a> · <a href="https://electric.atco.com/" target="_blank" rel="noopener">ATCO Electric</a> · <a href="https://www.auc.ab.ca/" target="_blank" rel="noopener">AUC</a> · <a href="https://app.bchydro.com/accounts-billing/rates-energy-use/electricity-rates/business-rates/general-service-rates.html" target="_blank" rel="noopener">BC Hydro</a> · <a href="https://www.bcuc.com/" target="_blank" rel="noopener">BCUC</a>. The in-app review workflow below covers ENMAX components; FortisAlberta, EPCOR and ATCO values are updated in the app's provider tables. Enter a changed ENMAX value exactly as printed; it stays pending (unused) until a named reviewer approves it.</p>
    <form id="tcform" class="formgrid"><label>Rate code (* for all-class riders)<input id="tc_rc" required></label><label>Component key<select id="tc_key">${[...new Set(T.components.map((c) => c.key))].map((k) => `<option>${k}</option>`).join("")}</select></label>
      <label>Rate (exactly as printed)<input id="tc_rate" required inputmode="decimal"></label><label>Effective start<input type="date" id="tc_start" required></label><label>Source document / URL<input id="tc_src" required></label><label>Page<input id="tc_page"></label>
      <div class="formend"><button class="primary" type="submit">Stage value for review</button></div></form>
    ${st.tariffChanges.length ? `<div class="tablewrap"><table><thead><tr><th>Rate</th><th>Component</th><th class="num">Value</th><th>From</th><th>Status</th><th></th></tr></thead><tbody>${st.tariffChanges.map((c) => `<tr><td>${esc(c.rc)}</td><td>${esc(c.key)}</td><td class="num">${esc(c.rate)}</td><td>${esc(c.start)}</td><td><span class="pill ${c.status === "approved" ? "good" : c.status === "pending" ? "warn" : "muted"}">${c.status}${c.reviewer ? " · " + esc(c.reviewer) : ""}</span></td>
      <td>${c.status === "pending" ? `<input class="tiny" id="rv_${c.id}" placeholder="Reviewer name" aria-label="Reviewer name"> <button class="small" data-act="approve" data-id="${c.id}">Approve</button> <button class="small ghost" data-act="reject" data-id="${c.id}">Reject</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : ""}
    </div></section>`;
}
after.tariffs = () => {
  const pf = $("#pchgform");
  if (pf) pf.addEventListener("submit", async (e) => { e.preventDefault(); const f = st.pending.pchg; const val = $("#pc_val").value.trim();
    if (!/^-?\d+(\.\d+)?$/.test(val)) return toast("Enter the value as a plain number, exactly as printed.", "bad");
    st.provChanges.push({ id: uid(), prov: f.prov, table: f.table, rc: f.rc, field: f.field, name: f.name, value: Number(val), from: $("#pc_from").value, src: $("#pc_src").value.trim(), page: $("#pc_page").value.trim(), status: "pending", created: new Date().toISOString() });
    st.pending.pchg = null; await DB.setMeta("provChanges", st.provChanges); render(); toast("Staged. It is not used until approved."); });
  const upd = (e) => { const prov = $("#tf_prov").value; const cur = st.pending.tf || {}; st.pending.tf = { prov, rc: e && e.target.id === "tf_prov" ? "all" : $("#tf_rc").value, on: $("#tf_on").value }; render(); };
  $("#tf_prov").addEventListener("change", upd); $("#tf_rc").addEventListener("change", upd); $("#tf_on").addEventListener("change", upd);
  $("#tcform").addEventListener("submit", async (e) => {
    e.preventDefault(); const rate = $("#tc_rate").value.trim(); if (!/^-?\d+(\.\d+)?$/.test(rate)) return toast("Enter the rate as a plain number, exactly as printed.", "bad");
    const rc = $("#tc_rc").value.trim().toUpperCase() || "*"; const key = $("#tc_key").value;
    if (!Core.tariff().components.some((c) => c.key === key && c.rc === rc)) return toast(`There is no ${key} component for ${rc} to update.`, "bad");
    st.tariffChanges.push({ id: uid(), rc, key, rate, start: $("#tc_start").value, src: $("#tc_src").value.trim(), page: $("#tc_page").value.trim(), status: "pending", created: new Date().toISOString() });
    await DB.setMeta("tariffChanges", st.tariffChanges); render(); toast("Value staged. It is not used until approved.");
  });
};
/** Hardware database panel: equipment prices from the Drive quoting template and how the solar cost estimate is built. */
function dbCostNote() {
  const H = Core.HARDWARE_DB, d = Core.hwDefaults; if (!H) return "";
  return `built the way the quoting template prices a job: ${esc(d.module)} modules, cheapest ${esc(d.inverterBrand)} inverter set at DC/AC ${d.ratio}, ballasted ${esc(d.racking.toLowerCase())} racking with ${esc(d.attachment.toLowerCase())}, ${esc(d.type)} markup, ITC labour, ${esc(d.commission.toLowerCase())} commission, no electrical upgrades (prices from "${esc(H.source.title)}", retrieved ${esc(H.source.retrieved)}; ${H.quoteCheck.map((q) => `${esc(q.name)} ${q.dev >= 0 ? "+" : "−"}${Math.abs(Math.round(q.dev * 100))}%`).join(", ")} against the 2026 quotes)`;
}
function hardwarePanel() {
  const H = Core.HARDWARE_DB; if (!H) return "";
  const cats = ["Module", "Inverter", "Racking", "Attachment", "MLPE"], d = Core.hwDefaults, P = H.perW;
  return `<section class="panel"><h2>Hardware database (solar cost estimates)</h2>
    <p class="fine">Equipment prices (Solar YYC cost, before markup) and quoting factors from <a href="${esc(H.source.url)}" target="_blank" rel="noopener">${esc(H.source.title)}</a>, retrieved ${esc(H.source.retrieved)}. The template's DI tab imports the master sheet ${esc(H.source.master)}. <span class="pill warn">ask Bailey for access to DB2025</span> so prices can be read from the master directly.</p>
    <p class="fine"><b>Used for:</b> every solar cost the analyzer estimates when no installed cost is entered (size options, placement model, quick sweeps). <b>Defaults:</b> ${dbCostNote()}. Per-watt lines: BOS $${P.bos}, engineering $${P.engineering}, rentals $${P.rentals}, labour $${P.labourItc} (ITC) / $${P.labourNoItc} (no ITC), commuting $${P.commuting}, misc $${P.misc} per W DC. Each line ÷ markup (B2B ${H.markup.B2B}, BID/RFQ ${H.markup["BID/RFQ"]}) and rounded up to $100; final = round up to $1,000 of (sum + upgrades) ÷ (commission factor − 0.01). Permits 1% of final.</p>
    <p class="fine"><b>Not in the database:</b> ${H.notIncluded.map(esc).join("; ")}. Battery and power-factor costs still come from quotes entered on Setup &amp; data.</p>
    <div class="tablewrap"><table><thead><tr><th>2026 quote</th><th class="num">kW DC</th><th class="num">Quoted</th><th class="num">Database build-up</th><th class="num">Difference</th></tr></thead><tbody>${H.quoteCheck.map((q) => `<tr><td>${esc(q.name)}</td><td class="num">${num(q.kw, 1)}</td><td class="num">${money(q.cost)}</td><td class="num">${money(q.db)} <span class="fine">($${(q.db / q.kw / 1000).toFixed(2)}/W)</span></td><td class="num">${q.dev >= 0 ? "+" : "−"}${Math.abs(q.dev * 100).toFixed(1)}%</td></tr>`).join("")}</tbody></table></div>
    <p class="fine">Quotes can include electrical upgrades and site work the database leaves out, so a lower database figure is expected. Treat the build-up as ASSUMED until a designer prices the job.</p>
    <details><summary>All ${H.items.length} database items</summary><div class="tablewrap"><table class="mono"><thead><tr><th>Category</th><th>Brand</th><th>Product</th><th class="num">Price</th><th class="num">Watts</th></tr></thead><tbody>${cats.map((c) => Core.hwItems(c).map((x) => `<tr><td>${c}</td><td>${esc(x.brand)}</td><td>${esc(x.product)}</td><td class="num">${money(x.price, 2)}${c === "Racking" || c === "Attachment" || c === "MLPE" ? " /module" : ""}</td><td class="num">${x.w ? num(x.w) : "—"}</td></tr>`).join("")).join("")}</tbody></table></div></details></section>`;
}
function applyTariffChange(c) {
  const T = Core.tariff(); const d = Core.dayOf(c.start);
  const prev = T.components.filter((x) => x.key === c.key && x.rc === c.rc && x.s <= d).sort((a, b) => b.s - a.s)[0];
  if (!prev) return;
  T.components.filter((x) => x.key === c.key && x.rc === c.rc && x.s < d && (x.e === null || x.e > d)).forEach((x) => { x.e = d; x.end = c.start; });
  T.components.push({ ...prev, rate: c.rate, r: Number(c.rate), start: c.start, s: d, end: null, e: null, src: c.src, page: c.page, approvedBy: c.reviewer, notes: "Approved in this browser by " + c.reviewer });
}

/* ================================================================ Solar YYC Energy Analyzer — extensions
 * Settings (assumed market rates, AESO pool prices, branding), bill & contract scanning with Claude, tariff
 * verification checklist and change workflow for every provider, PVWatts import, and the customer proposal. */

/* ---------------------------------------------------------------- shared helpers */
let sampleFn = null, sampleLimits = null;
const loadScript = (src) => new Promise((res, rej) => { if ([...document.scripts].some((s) => s.src === src)) return res(); const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Could not load " + src)); document.head.appendChild(s); });
const PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", PDFJS_W = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
const SHEETJS = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
const fmtD = (iso) => iso ? new Date(iso + "T12:00:00Z").toLocaleDateString("en-CA", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "—";
const isNum = (x) => x !== null && x !== undefined && x !== "" && !isNaN(x);
const defaultsOn = () => { const d = st.defaults || {}; return isNum(d.retailRate) || isNum(d.retailAdmin) || isNum(d.exportRate) ? d : null; };

/* ---------------------------------------------------------------- settings */
function parsePoolCSV(rows) {
  const s = (v) => String(v ?? "").trim();
  const hi = rows.findIndex((r) => r.some((c) => /price/i.test(s(c))) && r.some((c) => /date|\bhe\b|hour/i.test(s(c))));
  if (hi < 0) throw new Error("Could not find the Date and Price columns. Use the AESO Historical Pool Price report exported as CSV.");
  const H = rows[hi].map(s); const cd = H.findIndex((c) => /date/i.test(c)); let cp = H.findIndex((c) => /^price/i.test(c)); if (cp < 0) cp = H.findIndex((c) => /price/i.test(c) && !/avg|average/i.test(c));
  const m = new Map(); let bad = 0, n = 0, lo = Infinity, hi2 = -Infinity;
  for (const r of rows.slice(hi + 1)) {
    const d = s(r[cd]), pr = optNum(r[cp]); if (!d || pr === null) continue;
    let y, mo, dd, he, star = /\*\s*$/.test(d);
    let mm = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2})\*?$/.exec(d);
    if (mm) { mo = +mm[1]; dd = +mm[2]; y = +mm[3]; he = +mm[4]; }
    else if ((mm = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2})(?::\d{2})?\*?$/.exec(d))) { y = +mm[1]; mo = +mm[2]; dd = +mm[3]; he = +mm[4]; }
    else { bad++; continue; }
    if (he < 1 || he > 24) { bad++; continue; }
    const u = Core.localToUTC(Date.UTC(y, mo - 1, dd) + (he - 1) * 3600000, star ? 1 : 0);
    if (u === null) { bad++; continue; }
    m.set(u, pr); n++; lo = Math.min(lo, u); hi2 = Math.max(hi2, u);
  }
  if (!n) throw new Error("No hourly prices found in the file.");
  return { map: m, n, bad, from: new Date(Core.utcToLocal(lo)).toISOString().slice(0, 10), to: new Date(Core.utcToLocal(hi2)).toISOString().slice(0, 10) };
}
function vSettings() {
  const d = st.defaults || {}, pm = st.poolMeta, b = st.branding;
  const F = (id, label, val, extra = "") => `<label>${label}<input id="${id}" value="${esc(val ?? "")}" ${extra}></label>`;
  return `<section class="grid2">
  <form class="panel" id="defform"><h2>Market rate assumptions</h2>
    <p class="lead">Used only when a site has no bill or contract on file. Every amount based on these is labelled <b>ASSUMED</b> and is replaced as soon as you scan the customer's bill.</p>
    <div class="formgrid">${F("df_rate", "Retail energy price $/kWh", d.retailRate, 'inputmode="decimal" placeholder="e.g. 0.095"')}${F("df_admin", "Retail admin fee $/day", d.retailAdmin, 'inputmode="decimal"')}
      ${F("df_export", "Expected pool price $/kWh for solar exports from 150 kW or on interval meters (ASSUMED)", d.exportRate, 'inputmode="decimal"')}
      ${F("df_nmye", "BC · FortisBC net metering: BC Hydro RS 3808 Tranche 1 price $/kWh (pays kWh left in the bank after March 31)", d.nmYearEnd, 'inputmode="decimal" placeholder="from the BC Hydro tariff"')}</div>
    <p class="fine">The RS 3808 price is set in BC Hydro's tariff, not FortisBC's, so it is not built in. Enter it from BC Hydro's Electric Tariff (Rate Schedule 3808) with the date you read it; until then kWh left in a FortisBC net-metering bank at settlement are shown but not credited.</p>
    <div class="row gap"><button class="primary" type="submit">Save assumptions</button><button class="ghost" type="button" data-act="cleardefaults">Clear</button></div></form>
  <div class="panel"><h2>AESO pool prices</h2>
    <p class="lead">EPCOR's operating reserve charge is a percentage of each hour's kWh × that hour's pool price. Import the AESO Historical Pool Price report (CSV) covering the analysis period to price it exactly.</p>
    ${pm ? `<p class="notice good">${num(pm.n)} hourly prices loaded, ${esc(pm.from)} to ${esc(pm.to)}${pm.bad ? ` (${pm.bad} rows skipped)` : ""}.</p>` : `<p class="fine">No pool prices loaded.</p>`}
    <div class="row gap"><label class="filebtn">Import AESO pool price CSV<input type="file" id="poolfile" accept=".csv,.txt"></label>${pm ? `<button class="ghost" data-act="clearpool">Remove prices</button>` : ""}</div>
    <p class="fine">Expected columns: "Date (HE)" as MM/DD/YYYY HH (hour ending, Alberta clock time; "*" marks the repeated fall-back hour) and "Price ($)". Get it from aeso.ca (market data → pool price).</p></div>
  <form class="panel" id="brandform2"><h2>Report branding</h2>
    <div class="formgrid">${F("br_name", "Company name on reports", b.name)}${F("br_contact", "Contact line", b.contact)}${F("br_prep", "Prepared by", b.preparedBy || "")}</div>
    <button class="primary" type="submit">Save branding</button></form>
  <form class="panel" id="revform"><h2>Tariff reviewer</h2><p class="fine">Your name is recorded when you tick a tariff value as checked against its PDF or approve a tariff change.</p>
    <div class="formgrid">${F("rv_name", "Your name", st.reviewer || "")}</div><button class="primary" type="submit">Save</button>
    <h3>Data &amp; privacy</h3><p class="fine">${privacyNote()}</p></form>
  </section>`;
}
after.settings = () => {
  $("#defform").addEventListener("submit", async (e) => { e.preventDefault(); st.defaults = { retailRate: optNum($("#df_rate").value), retailAdmin: optNum($("#df_admin").value), exportRate: optNum($("#df_export").value), nmYearEnd: optNum($("#df_nmye").value) };
    if (isNum(st.defaults.nmYearEnd) && st.defaults.nmYearEnd > 1) return toast("That looks like ¢/kWh or $/MWh: enter $/kWh (e.g. 0.06).", "bad");
    if (isNum(st.defaults.retailRate) && st.defaults.retailRate > 1) return toast("That looks like ¢/kWh — enter $/kWh (e.g. 0.095).", "bad");
    await DB.setMeta("defaults", st.defaults); st.res = null; render(); toast("Assumptions saved. Analyses now use them where no bill is on file."); });
  $("#brandform2").addEventListener("submit", async (e) => { e.preventDefault(); st.branding = { name: $("#br_name").value.trim() || "Solar YYC", contact: $("#br_contact").value.trim(), preparedBy: $("#br_prep").value.trim() }; await DB.setMeta("branding", st.branding); toast("Branding saved."); });
  $("#revform").addEventListener("submit", async (e) => { e.preventDefault(); st.reviewer = $("#rv_name").value.trim(); await DB.setMeta("reviewer", st.reviewer); toast("Saved."); });
  $("#poolfile").addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const r = parsePoolCSV(Core.parseCSV(await f.text())); Core.setPoolPrices(r.map); st.poolMeta = { n: r.n, bad: r.bad, from: r.from, to: r.to, name: f.name };
      await DB.setMeta("poolPrices", [...r.map]); await DB.setMeta("poolMeta", st.poolMeta); st.res = null; render(); toast(`${r.n} hourly pool prices loaded.`);
    } catch (err) { toast(err.message, "bad"); }
  });
};

/* ---------------------------------------------------------------- bill & contract scanning
 * One document can cover several sites (a retailer's multi-site statement). Claude returns one entry per Site ID;
 * each entry is matched to a site in the project (by Site ID) and reviewed before anything is applied. */
const SCAN_FIELDS = [
  ["Identification", [["site_id", "Site ID"], ["site_name", "Site name (as printed)"], ["meter_id", "Meter number"], ["meter_type", "Meter type (as printed)"], ["rate_code", "Rate code"],
    ["rate_description", "Rate description"], ["wire_service_provider", "Wire Service Provider (as printed)"], ["retailer", "Retailer"], ["customer_name", "Customer name"], ["service_address", "Service address"]]],
  ["Billing period & usage", [["statement_date", "Statement date"], ["period_start", "Energy period start"], ["period_end", "Energy period end"], ["billing_days", "Billing days"], ["kwh_total", "kWh billed (Energy Charge line)"],
    ["kwh_on_peak", "On-peak kWh"], ["kwh_off_peak", "Off-peak kWh"], ["metered_kw", "Metered kW"], ["metered_kva", "Metered kVA"], ["billing_demand", "Billing demand"], ["billing_demand_unit", "Billing demand unit"],
    ["power_factor_pct", "Power factor %"], ["contract_demand", "Contract / minimum demand"], ["contract_demand_unit", "Contract demand unit"]]],
  ["Retail energy & solar", [["retail_product", "Retail product (as read)"], ["retail_energy_rate_per_kwh", "Retail energy price $/kWh"], ["retail_energy_charge", "Retail energy charge $"],
    ["retail_fees_per_kwh", "Other retailer per-kWh fees $/kWh (sum of printed prices)"], ["line_loss_pct", "Line losses % of kWh (calculated: loss kWh ÷ kWh)"],
    ["retail_admin_fee", "Retail admin fee $"], ["retail_admin_fee_basis", "Admin fee basis"], ["export_credit_per_kwh", "Export credit $/kWh (micro-generation)"], ["exported_kwh", "Exported kWh"]]],
  ["Contract terms", [["contract.product", "Product (fixed / floating / index)"], ["contract.energy_rate_per_kwh", "Contract energy price $/kWh"], ["contract.term_start", "Term start"], ["contract.term_end", "Term end"],
    ["contract.admin_fee", "Contract admin fee $"], ["contract.admin_fee_basis", "Contract admin fee basis"], ["contract.export_credit_per_kwh", "Contract export credit $/kWh"], ["contract.early_termination", "Early termination terms"],
    ["contract.renewal_terms", "Renewal terms"], ["contract.contract_demand", "Contract demand (agreement)"],
    ["contract.volume_band_min_pct", "Volume band — lowest % of plan"], ["contract.volume_band_max_pct", "Volume band — highest % of plan"], ["contract.volume_band_basis", "Volume band measured (e.g. monthly, account-wide)"],
    ["contract.contract_number", "Contract number"], ["contract.schedule_id", "Pricing schedule number"], ["contract.accounts_listed", "Site IDs listed (as printed)"],
    ["contract.exclusive_supply", "Exclusive / full requirements (as printed)"], ["contract.account_change_terms", "Adding or removing an account (as printed)"],
    ["contract.resale_restriction", "Resale restriction (as printed)"], ["contract.planned_volume_kwh", "Planned annual volume kWh (load profile total, as printed)"],
    ["contract.notes", "Other notes"]]],
  ["Charges", [["local_access_fee_amount", "Local Access Fee / municipal fee $"], ["municipal_fee_pct", "Municipal fee %"], ["laf_energy_per_kwh", "Local Access Fee energy portion $/kWh (only if printed)"], ["subtotal", "Site subtotal (before GST) $"], ["gst_amount", "GST $"], ["total_amount", "Site total $"]]],
];
const SCAN_CATS = CATS;
const getF = (o, k) => k.split(".").reduce((a, x) => (a === null || a === undefined ? null : a[x]), o);
const isV = (v) => v !== null && v !== undefined && v !== "" && v !== "null";
const normId = (x) => String(x ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
const sameId = (a, b) => { const x = normId(a), y = normId(b); return !!x && !!y && (x === y || x.replace(/^0+/, "") === y.replace(/^0+/, "")); };
const PRIOR = new Set(["prior_initial", "prior_final", "prior_adjustment"]);
const KIND_LAB = { current: "Current period", prior_initial: "Prior period — initial settlement", prior_final: "Prior period — final settlement", prior_adjustment: "Prior-period adjustment", wires: "Wires", other: "Other" };

function scanPrompt(kind, sites, text, batch) {
  const doc = kind === "bill" ? "bill or energy statement" : kind === "retail_contract" ? "retail energy supply contract" : "utility / electric service agreement";
  const known = sites.length ? sites.map((s) => `- "${s.name}": Site ID ${s.siteCode || "not set"}, Wire Service Provider ${s.wsp}`).join("\n") : "- (none yet)";
  return `You are reading an Alberta or British Columbia commercial electricity ${doc} for Solar YYC, an energy consultant.${batch ? ` ${batch}` : ""}
Sites already set up in this project (match by Site ID when the document names them):
${known}
Rules:
- Extract ONLY values printed in the document. Never calculate, estimate or infer a value that is not printed — use null instead. Dates as YYYY-MM-DD. Numbers as plain numbers (no $ or commas). Amounts or quantities in parentheses are negative.
- Read only the printed document. Ignore handwriting, stamps, sticky notes, cost-allocation or coding slips, and highlighter marks.
- Report electricity ("power") only. Ignore natural gas charges.
- One document can cover several sites. Return one entry in "sites" per Site ID and put every charge under the site whose detail section it appears in. When a page continues a site from an earlier page, repeat that Site ID.
- Retail statements often show the current month plus earlier months' settlement adjustments ("Initial Charges for …", "Final Charges for …", "Adjustment"). Put each printed block in "sections" with its own dates and a kind: "current" for the current period, "prior_initial", "prior_final" or "prior_adjustment" for earlier months, "other" otherwise. Never put prior-period amounts into the current-period fields.
- kwh_total is the kWh the site was BILLED for in the current energy period: the quantity printed on the current-period Energy Charge line (e.g. "Energy Charge 6,825.527 kWh @ $0.0879/kWh" → 6825.527), which already includes line losses / UFE&LL. Do not use the meter-read USE column or any adjusted, estimated-then-corrected or prior-period figure for it. If there is no Energy Charge line with a quantity, use the summary table's Total kWh, or the usage on a per-kWh retailer fee line — never a fixed-price block volume. metered_kwh: the meter-read USE (kWh) before losses, if printed separately. period_start / period_end are that current energy period.
- If energy is billed as a fixed-price volume plus "energy bought/sold at market price", give the fixed price as retail_energy_rate_per_kwh and set retail_product to "fixed_block_plus_market".
- per_kwh_fees: other retailer charges priced per kWh in the current period (e.g. retailer fee, trading charge), with the printed price. line_loss_kwh: the kWh on the current-period Line Losses or UFE&LL line/column, if printed.
- wire_service_provider: the wire service provider exactly as the bill names it. Look first at the delivery / transmission and distribution section: it usually names the provider in its heading or lines (e.g. "Delivery Charges - ENMAX Power", "Wire Service Provider Tariff - Fortis", "EPCOR Distribution & Transmission", "ATCO Electric", "City of Red Deer"). Also check "Electricity provided by", the outage phone list and the Site ID section. Do not give the retailer (ENMAX Energy, EPCOR Energy, Direct Energy, etc.) as the wire service provider.
- wires_charges: every printed wire service provider / delivery charge line with its own dates (e.g. "Wire Service Provider Tariff - Fortis").
- Energy prices in $/kWh: if a price is printed in ¢/kWh, divide by 100 and say so in the evidence.
- Line categories: distribution, transmission, rider_transmission, rider_other, wires (one combined wire service provider charge), laf (local access / municipal fee), retail (energy, retailer fees, losses, trading, market settlement), tax, other.
- municipal_fee_pct and laf_energy_per_kwh: only the percentage or $/kWh price printed for the Local Access Fee / municipal fee; null when the bill shows only a dollar amount.
- pages_seen: the printed page labels you can see (e.g. "4 of 11").
- energy_charge_amount: always fill it when the bill has an Energy Charge line (e.g. "6,825.527 kWh @ $0.0879/kWh ... $599.97" → at least 599.97). It is the total of the current period's charges billed per kWh (energy, retailer per-kWh fees, per-kWh delivery/transmission lines), as printed; demand_charge_amount: the total of the current period's charges billed per kW or kVA (demand, capacity, distribution/transmission demand lines), as printed. Add the printed line amounts; null if the bill does not split them.
- usage_history: monthly usage from the bill's usage history graph or table (often 13 months), one entry per month {"month": "YYYY-MM", "kwh": number}. If the bill prints the numbers, copy them and set usage_history_source to "table". If it only shows bars, read each bar's height against the axis as closely as you can and set usage_history_source to "graph" (this is the one place an approximate reading is allowed). usage_12mo_kwh: a printed 12-month or annual total, if any.
- meter_type: as printed (e.g. "Interval", "Cumulative", "Non-interval"); null if not printed.
- contract.volume_band_min_pct / volume_band_max_pct: the printed consumption band as % of the planned volume (e.g. 80 and 120), and volume_band_basis how it is measured as printed (e.g. "monthly, account-wide").
- contract.accounts_listed: every Site ID the contract or its pricing schedule lists, comma-separated, exactly as printed. contract.exclusive_supply, account_change_terms, resale_restriction: quote the clause (with its section number) that says supply is exclusive / full requirements, what happens when an account is added or removed, and any ban on reselling electricity. contract.planned_volume_kwh: the printed total of the load profile, in kWh.
- contract.pricing_schedules: one entry per printed price period: {"from", "to", "energy_rate_per_kwh", "fees_per_kwh" (other per-kWh fees printed in the schedule, summed), "label" (schedule number)}.
Reply with ONLY this JSON object (keep every key; null where not printed):
{"document_type": "bill|retail_contract|utility_agreement|other", "retailer": null, "wire_service_provider": null, "customer_name": null, "account_number": null, "invoice_number": null,
 "statement_date": null, "due_date": null, "pages_seen": [], "document_power_total_before_gst": null, "document_total": null,
 "contract": {"product": null, "energy_rate_per_kwh": null, "term_start": null, "term_end": null, "admin_fee": null, "admin_fee_basis": null, "export_credit_per_kwh": null, "early_termination": null, "renewal_terms": null, "contract_demand": null, "volume_band_min_pct": null, "volume_band_max_pct": null, "volume_band_basis": null,
   "contract_number": null, "schedule_id": null, "accounts_listed": null, "exclusive_supply": null, "account_change_terms": null, "resale_restriction": null, "planned_volume_kwh": null,
   "pricing_schedules": [{"from": null, "to": null, "energy_rate_per_kwh": null, "fees_per_kwh": null, "label": null}], "notes": null},
 "sites": [{"site_id": null, "site_name": null, "service_address": null, "meter_type": null, "meter_id": null, "meter_last_read": null, "wire_service_provider": null, "rate_code": null, "rate_description": null,
   "period_start": null, "period_end": null, "period_end_inclusive": null, "billing_days": null, "kwh_total": null, "kwh_on_peak": null, "kwh_off_peak": null,
   "metered_kw": null, "metered_kva": null, "billing_demand": null, "billing_demand_unit": null, "power_factor_pct": null, "contract_demand": null, "contract_demand_unit": null,
   "retail_product": null, "retail_energy_rate_per_kwh": null, "retail_energy_charge": null, "retail_admin_fee": null, "retail_admin_fee_basis": "per_day|per_month|per_bill|null",
   "export_credit_per_kwh": null, "exported_kwh": null, "per_kwh_fees": [{"name": "", "price_per_kwh": 0, "kwh": null, "amount": null}], "line_loss_kwh": null, "metered_kwh": null,
   "sections": [{"title": "", "kind": "current", "period_start": null, "period_end": null, "lines": [{"name": "", "kwh": null, "price": null, "amount": 0, "category": "retail"}], "total": null}],
   "wires_charges": [{"name": "", "period_start": null, "period_end": null, "amount": 0}],
   "local_access_fee_amount": null, "municipal_fee_pct": null, "laf_energy_per_kwh": null, "energy_charge_amount": null, "demand_charge_amount": null,
   "usage_history": [{"month": null, "kwh": null}], "usage_history_source": "table|graph|null", "usage_12mo_kwh": null, "subtotal": null, "gst_amount": null, "total_amount": null,
   "summary": {"total_kwh": null, "current_charges": null, "delivery_charges": null, "prior_and_other": null, "gst": null, "total": null},
   "evidence": {"field_name": "short quote from the document showing the value"}, "uncertain": ["field names you are not sure about, with a short reason"]}],
 "uncertain": []}
${text ? `\nText extracted from the document (page images, if any, are attached; trust the images for layout):\n"""\n${text.slice(0, 60000)}\n"""` : "\nThe document is attached as images."}`;
}

/* Page images. Scanned pages (no text layer) are sent as two overlapping halves so small print survives the
 * platform's ~1.2-megapixel downsizing. */
async function canvasJpeg(cv) { return await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.88)); }
async function tilesOf(src, w, h, label, split) {
  const out = [];
  const parts = split && h > w * 1.15 ? [[0, 0.56, "top half"], [0.44, 1, "bottom half"]] : [[0, 1, ""]];
  for (const [a, b, lab] of parts) {
    const y0 = Math.round(h * a), y1 = Math.round(h * b), sh = y1 - y0;
    const sc = Math.min(1, 2400 / w); const cv = document.createElement("canvas"); cv.width = Math.round(w * sc); cv.height = Math.round(sh * sc);
    cv.getContext("2d").drawImage(src, 0, y0, w, sh, 0, 0, cv.width, cv.height);
    out.push({ blob: await canvasJpeg(cv), label: lab ? `${label} (${lab})` : label });
  }
  return out;
}
async function pdfPages(file) {
  await loadScript(PDFJS); await loadScript(PDFJS_W);
  const lib = window.pdfjsLib; if (!lib) throw new Error("The PDF reader did not load. Upload photos or screenshots of the pages instead.");
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  let text = ""; const tiles = []; const n = Math.min(pdf.numPages, 24);
  for (let i = 1; i <= n; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent(); const t = tc.items.map((x) => x.str + (x.hasEOL ? "\n" : " ")).join("");
    const scanned = t.replace(/\s/g, "").length < 200;
    if (!scanned) text += `\n--- ${file.name} page ${i} ---\n` + t;
    const vp0 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: Math.min(3, 2400 / vp0.width) });
    const cv = document.createElement("canvas"); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    await page.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise;
    tiles.push(...await tilesOf(cv, cv.width, cv.height, `${file.name} — PDF page ${i} of ${pdf.numPages}`, scanned));
  }
  return { text, tiles, pages: pdf.numPages, truncated: pdf.numPages > n };
}
async function imageTiles(file) {
  const bmp = await createImageBitmap(file);
  return tilesOf(bmp, bmp.width, bmp.height, file.name, true);
}

/* Merge the answers of several calls (one per batch of images) into one document. */
function mergeScan(parts) {
  const out = { pages_seen: [], uncertain: [], contract: {}, sites: [] };
  for (const r of parts) {
    if (!r || typeof r !== "object") continue;
    for (const [k, v] of Object.entries(r)) if (!["sites", "pages_seen", "uncertain", "contract", "line_items", "evidence"].includes(k) && !isV(out[k]) && isV(v)) out[k] = v;
    for (const [k, v] of Object.entries(r.contract || {})) if (!isV(out.contract[k]) && isV(v)) out.contract[k] = v;
    out.pages_seen.push(...(Array.isArray(r.pages_seen) ? r.pages_seen : []).map(String));
    out.uncertain.push(...(Array.isArray(r.uncertain) ? r.uncertain : []).map(String));
    if (Array.isArray(r.line_items)) out.line_items = [...(out.line_items || []), ...r.line_items];
    if (r.evidence && typeof r.evidence === "object") out.evidence = { ...(out.evidence || {}), ...r.evidence };
    for (const s of Array.isArray(r.sites) ? r.sites : []) {
      if (!s || typeof s !== "object") continue;
      const key = normId(s.site_id) || (out.sites.length ? out.sites[out.sites.length - 1]._key : "_");
      let t = out.sites.find((x) => x._key === key || (normId(s.site_id) && sameId(x.site_id, s.site_id)));
      if (!t) { t = { _key: key, sections: [], wires_charges: [], per_kwh_fees: [], evidence: {}, uncertain: [], summary: {} }; out.sites.push(t); }
      for (const [k, v] of Object.entries(s)) if (!["sections", "wires_charges", "per_kwh_fees", "evidence", "uncertain", "summary"].includes(k) && isV(v) && (!isV(t[k]) || (["site_name", "service_address"].includes(k) && String(v).length > String(t[k]).length))) t[k] = v;
      for (const [k, v] of Object.entries(s.summary || {})) if (!isV(t.summary[k]) && isV(v)) t.summary[k] = v;
      const add = (arr, xs, sig) => { for (const x of Array.isArray(xs) ? xs : []) if (x && !arr.some((y) => sig(y) === sig(x))) arr.push(x); };
      add(t.sections, s.sections, (x) => [x.title, x.kind, x.period_start, x.period_end, (x.lines || []).map((l) => l.name + l.amount).join("|")].join("~"));
      add(t.wires_charges, s.wires_charges, (x) => [x.name, x.period_start, x.period_end, x.amount].join("~"));
      add(t.per_kwh_fees, s.per_kwh_fees, (x) => [String(x.name || "").toLowerCase(), x.price_per_kwh].join("~"));
      Object.assign(t.evidence, s.evidence || {}); t.uncertain.push(...(Array.isArray(s.uncertain) ? s.uncertain : []).map(String));
    }
  }
  out.pages_seen = [...new Set(out.pages_seen)];
  // A contract or single-site bill may put everything at the top level: treat it as one site.
  if (!out.sites.length) {
    const DOCK = new Set(["document_type", "retailer", "customer_name", "account_number", "invoice_number", "statement_date", "due_date", "pages_seen", "document_power_total_before_gst", "document_total", "contract", "sites", "uncertain", "line_items", "evidence"]);
    const s = { _key: "_", sections: [], wires_charges: [], per_kwh_fees: [], evidence: out.evidence || {}, uncertain: [], summary: {} };
    for (const [k, v] of Object.entries(out)) if (!DOCK.has(k)) s[k] = v;
    if (Array.isArray(out.line_items) && out.line_items.length) s.sections.push({ title: "Charges", kind: "current", period_start: s.period_start || null, period_end: s.period_end || null, lines: out.line_items });
    out.sites.push(s);
  }
  return out;
}
const dnum = (x) => isNum(x) ? +x : null;
/** Flat per-site view used by the review table, plus derived (calculated) helpers. */
function flatSite(s, doc0) {
  const doc = s._doc ? { ...doc0, ...s._doc } : doc0;
  const d = { ...s, retailer: doc.retailer, statement_date: doc.statement_date, customer_name: doc.customer_name, contract: doc.contract || {} };
  d.wire_service_provider = s.wire_service_provider || doc.wire_service_provider || null;
  const fees = (s.per_kwh_fees || []).filter((f) => isNum(f.price_per_kwh));
  d.retail_fees_per_kwh = fees.length ? +fees.reduce((a, f) => a + +f.price_per_kwh, 0).toFixed(6) : null;
  const llBase = isNum(s.metered_kwh) && +s.metered_kwh > 0 ? +s.metered_kwh : isNum(s.kwh_total) && isNum(s.line_loss_kwh) ? +s.kwh_total - +s.line_loss_kwh : null;
  d.line_loss_pct = isNum(s.line_loss_kwh) && llBase > 0 ? +(100 * s.line_loss_kwh / llBase).toFixed(3) : null;
  const ps = isV(s.period_start) ? Core.dayOf(s.period_start) : null, pe = isV(s.period_end) ? Core.dayOf(s.period_end) : null;
  const overlaps = (x) => ps === null || !isV(x.period_start) || !isV(x.period_end) || (Core.dayOf(x.period_start) <= pe && Core.dayOf(x.period_end) >= ps);
  d.sections = (s.sections || []).map((x) => ({ ...x, kind: x.kind === "current" && !overlaps(x) ? "prior_adjustment" : (KIND_LAB[x.kind] ? x.kind : "other"), lines: (x.lines || []).filter((l) => l && isNum(l.amount)) }));
  const cur = d.sections.filter((x) => x.kind === "current"), prior = d.sections.filter((x) => PRIOR.has(x.kind));
  const isRetail = (l) => !l.category || l.category === "retail";
  d.curEnergy = cur.reduce((a, x) => a + x.lines.filter(isRetail).reduce((b, l) => b + +l.amount, 0), 0);
  d.priorTotal = prior.reduce((a, x) => a + x.lines.reduce((b, l) => b + +l.amount, 0), 0);
  d.wires = (s.wires_charges || []).filter((w) => isNum(w.amount));
  d.wiresTotal = d.wires.reduce((a, w) => a + +w.amount, 0);
  const ws = d.wires.filter((w) => isV(w.period_start) && isV(w.period_end));
  d.wiresStart = ws.length ? ws.map((w) => w.period_start).sort()[0] : null; d.wiresEnd = ws.length ? ws.map((w) => w.period_end).sort().pop() : null;
  d.effRate = cur.some((x) => x.lines.some(isRetail)) && isNum(s.kwh_total) && +s.kwh_total > 0 ? d.curEnergy / +s.kwh_total : null;
  const sec = cur.flatMap((x) => x.lines.map((l) => ({ name: `${l.name} (${x.title || "current"})`, amount: +l.amount, category: l.category === "wires" ? "wires" : l.category || "retail" })));
  d.line_items = [...d.wires.map((w) => ({ name: `${w.name || "Wire service provider charge"}${w.period_start ? ` (${w.period_start} → ${w.period_end})` : ""}`, amount: +w.amount, category: "wires" })), ...sec];
  return d;
}
/** Usage records from the site's HUF that exactly cover a date range (works for interval and cumulative files). */
function hufKwh(site, start, end) {
  if (!site || !isV(start) || !isV(end)) return null;
  const a = Core.dayOf(start), b = Core.dayOf(end) + 1;
  for (const f of site.files || []) {
    const us = ((f.huf && f.huf.usage) || []).map((u) => ({ s: Core.dayOf(u.start), e: Core.dayOf(u.endInclusive) + 1, kwh: u.kwh })).filter((u) => u.s >= a && u.e <= b && isNum(u.kwh));
    const days = us.reduce((x, u) => x + (u.e - u.s), 0);
    if (us.length && days === b - a) return { kwh: us.reduce((x, u) => x + u.kwh, 0), records: us.length, file: f.name };
  }
  return null;
}
function hufMeterType(site) {
  for (const f of (site && site.files) || []) { const u = (f.huf && f.huf.usage) || []; if (u.some((x) => x.meterType === "C")) return "cumulative"; if (f.dataType === "interval") return "interval"; }
  return null;
}
function siteChecks(d, site) {
  const out = []; const T = (x) => (+x).toFixed(2);
  const all = [...d.sections.flatMap((x) => x.lines), ...d.wires];
  const tgt = isNum(d.subtotal) ? [+d.subtotal, "the site subtotal"] : isNum(d.total_amount) ? [+d.total_amount, "the total"] : null;
  if (all.length && tgt) { const sum = all.reduce((a, x) => a + +x.amount, 0) + (isNum(d.local_access_fee_amount) && !all.some((x) => x.category === "laf") ? +d.local_access_fee_amount : 0);
    out.push(Math.abs(sum - tgt[0]) <= Math.max(1, 0.002 * Math.abs(tgt[0])) ? ["good", `All charge lines add up to ${tgt[1]} ($${T(sum)}).`] : ["warn", `Charge lines add to $${T(sum)} but ${tgt[1]} is $${T(tgt[0])} — a line may be missing, misread, counted twice, or a prior balance is included.`]); }
  if (isNum(d.subtotal) && isNum(d.gst_amount) && isNum(d.total_amount)) { const t = +d.subtotal + +d.gst_amount;
    out.push(Math.abs(t - d.total_amount) <= 0.05 ? ["good", `Subtotal + GST = site total ($${T(d.total_amount)}).`] : ["warn", `Subtotal + GST = $${T(t)}, but the site total reads $${T(d.total_amount)}.`]); }
  const sm = d.summary || {};
  if ([sm.current_charges, sm.delivery_charges, sm.prior_and_other, sm.gst, sm.total].every(isNum)) { const t = +sm.current_charges + +sm.delivery_charges + +sm.prior_and_other + +sm.gst;
    if (Math.abs(t - sm.total) > 0.05) out.push(["warn", `Summary row: current + delivery + prior/other + GST = $${T(t)}, not the printed $${T(sm.total)}.`]);
    if (d.wires.length && Math.abs(sm.delivery_charges - d.wiresTotal) > 0.05) out.push(["warn", `Summary delivery charges ($${T(sm.delivery_charges)}) differ from the wires lines in the site detail ($${T(d.wiresTotal)}).`]);
    if (d.curEnergy && Math.abs(sm.current_charges - d.curEnergy) > 0.05) out.push(["warn", `Summary current charges ($${T(sm.current_charges)}) differ from the current-period lines in the site detail ($${T(d.curEnergy)}).`]); }
  if (isNum(sm.total_kwh) && isNum(d.kwh_total) && Math.abs(sm.total_kwh - d.kwh_total) > 0.05) out.push(["warn", `Summary Total kWh (${sm.total_kwh}) differs from the current-period kWh (${d.kwh_total}).`]);
  const bad = d.sections.flatMap((x) => x.lines).filter((l) => isNum(l.kwh) && isNum(l.price) && Math.abs(l.kwh * l.price - l.amount) > Math.max(0.02, 0.005 * Math.abs(l.amount)));
  if (bad.length) out.push(["warn", `${bad.length} line(s) where kWh × price ≠ amount: ${bad.slice(0, 3).map((l) => `${l.name} ${l.kwh} × ${l.price} vs $${l.amount}`).join("; ")}.`]);
  if (d.effRate !== null) out.push(["info", `Current-period retail cost ÷ kWh = $${d.effRate.toFixed(4)}/kWh (calculated from the printed lines: $${T(d.curEnergy)} ÷ ${num(+d.kwh_total, 2)} kWh). This all-in figure includes fees, losses and market settlement; the printed energy price is used for the analysis unless you change it.`]);
  if (isNum(d.municipal_fee_pct) && /fortis/i.test(d.wire_service_provider || "")) out.push(["warn", `The bill shows a municipal fee of ${d.municipal_fee_pct}%. In FortisAlberta territory the analyzer needs the franchise fee plus Rider A-1 (e.g. Strathmore 20% + 1.07% = 21.07%), and the bill's Local Access Fee line usually shows only the franchise fee. Add Rider A-1 from the FortisAlberta schedule before applying.`]);
  if (d.retail_product === "fixed_block_plus_market") out.push(["warn", "Fixed-price block plus market settlement: kWh above or below the fixed volume are bought or sold at the market price. A kWh saved by solar or efficiency may be worth the market price rather than the fixed price — confirm with the retail contract before valuing savings."]);
  if (d.priorTotal) out.push(["info", `Prior-period settlement adjustments on this bill: ${money(d.priorTotal, 2)}. They are listed below but not used as current-period usage or price.`]);
  if (d.wires.length && !d.sections.some((x) => x.lines.some((l) => ["distribution", "transmission"].includes(l.category)))) out.push(["info", `Wires charges are one combined line${d.wires.length > 1 ? " per period" : ""} (${d.wires.map((w) => `${w.period_start || "?"} → ${w.period_end || "?"}: $${T(w.amount)}`).join("; ")}), so reconciliation compares the total, not each component.`]);
  if (d.wiresStart && isV(d.period_start) && (d.wiresStart !== d.period_start || d.wiresEnd !== d.period_end)) out.push(["info", `Wires period ${d.wiresStart} → ${d.wiresEnd} differs from the energy period ${d.period_start} → ${d.period_end} (typical for a cumulative meter: wires follow the meter-read dates, retail energy follows the calendar month).`]);
  for (const k of ["retail_energy_rate_per_kwh", "export_credit_per_kwh", "contract.energy_rate_per_kwh", "contract.export_credit_per_kwh"]) { const v = getF(d, k); if (isNum(v) && (v > 1 || v < 0)) out.push(["warn", `${k.replace("contract.", "contract ").replace(/_/g, " ")} = ${v} — outside 0–1 $/kWh; it may be in ¢/kWh.`]); }
  if (site) {
    const w = String(d.wire_service_provider || "").toLowerCase();
    const key = Core.shortName(site.wsp).toLowerCase().replace(/[^a-z]/g, "").slice(0, 5);
    if (w && !w.replace(/[^a-z]/g, "").includes(key)) out.push(["warn", `The document names "${d.wire_service_provider}" as the wire service provider, but "${site.name}" is set to ${site.wsp}. Check before applying.`]);
    if (d.site_id && site.siteCode && !sameId(d.site_id, site.siteCode)) out.push(["warn", `Site ID on the document (${d.site_id}) differs from "${site.name}" (${site.siteCode}).`]);
    const mt = hufMeterType(site), bt = String(d.meter_type || "").toLowerCase();
    if (mt && bt && !bt.includes(mt)) out.push(["warn", `The bill says the meter is "${d.meter_type}", but this site's HUF is from a ${mt} meter — check for a meter change.`]);
    const h = hufKwh(site, d.period_start, d.period_end);
    if (h && isNum(d.kwh_total)) { const diff = +d.kwh_total - h.kwh;
      out.push(Math.abs(diff) <= Math.max(1, 0.005 * h.kwh) ? ["good", `Bill kWh matches the HUF for ${d.period_start} → ${d.period_end} (${num(h.kwh, 2)} kWh from ${h.records} usage record(s)).`]
        : ["warn", `Bill kWh (${num(+d.kwh_total, 2)}) differs from the HUF for the same dates (${num(h.kwh, 2)} kWh) by ${num(diff, 2)} kWh — estimated reads, a later correction, or different dates.`]); }
  }
  return out;
}
function docChecks(doc, flats) {
  const out = [];
  const nums = doc.pages_seen.map((p) => /(\d+)\s*(?:of|\/)\s*(\d+)/i.exec(p)).filter(Boolean);
  if (nums.length) { const N = Math.max(...nums.map((m) => +m[2])); const seen = new Set(nums.map((m) => +m[1])); const miss = []; for (let i = 1; i <= N; i++) if (!seen.has(i)) miss.push(i);
    if (miss.length) out.push(["warn", `Pages ${miss.join(", ")} of ${N} were not found by their printed page number (a cover page often has none). Charges on any missing page are not read — check whether pages are missing from the scan.`]); }
  const subs = flats.filter((d) => isNum(d.subtotal));
  if (subs.length > 1 && isNum(doc.document_power_total_before_gst)) { const s = subs.reduce((a, d) => a + +d.subtotal, 0);
    out.push(Math.abs(s - doc.document_power_total_before_gst) <= 1 ? ["good", `The ${subs.length} site subtotals add up to the statement's power total ($${s.toFixed(2)}).`] : ["warn", `Site subtotals add to $${s.toFixed(2)}, but the statement's power total is $${(+doc.document_power_total_before_gst).toFixed(2)} — a site or page may be missing.`]); }
  return out;
}

async function scanRead(files, kind, p, ctl, setMsg) {
    sampleLimits = sampleLimits || await sampleFn.limits().catch(() => null);
    const maxImg = (sampleLimits && sampleLimits.images && sampleLimits.images.maxCount) || 0;
    let text = ""; const tiles = []; let truncated = false;
    for (const f of files) {
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) { const r = await pdfPages(f); text += r.text; tiles.push(...r.tiles); truncated = truncated || r.truncated; }
      else if (/^image\//.test(f.type)) tiles.push(...await imageTiles(f));
    }
    if (!text.trim() && (!tiles.length || !maxImg)) throw new Error(maxImg ? "No readable pages found in that file." : "This view can't send images to Claude. Upload a PDF with selectable text, or open the analyzer in claude.ai.");
    // Text-layer PDFs go as text; images are added only when the text is thin (scans and photos).
    const useImg = maxImg ? tiles.filter((t, i) => !text.trim() || i < maxImg) : [];
    // Keep both halves of a page in the same call, and pack pages into calls of at most maxImg images.
    const groups = []; for (const t of useImg) { const g = t.label.replace(/ \((top|bottom) half\)$/, ""); if (groups.length && groups[groups.length - 1].page === g) groups[groups.length - 1].tiles.push(t); else groups.push({ page: g, tiles: [t] }); }
    const batches = [];
    for (const g of groups) { const last = batches[batches.length - 1]; if (last && last.length + g.tiles.length <= maxImg) last.push(...g.tiles); else if (g.tiles.length <= maxImg) batches.push([...g.tiles]); else g.tiles.forEach((t) => batches.push([t])); }
    if (!batches.length) batches.push([]);
    const parts = new Array(batches.length); let doneN = 0;
    const msg = () => { setMsg(batches.length > 1 ? `Claude is reading the document in ${batches.length} parts (${doneN} done) — about a minute per part.` : "Claude is reading the document — this usually takes 20–90 seconds."); };
    msg();
    const one = async (b) => {
      const imgs = batches[b];
      const note = imgs.length ? `The attached images are, in order: ${imgs.map((t, k) => `image ${k + 1} = ${t.label}`).join("; ")}.${batches.length > 1 ? ` This is part ${b + 1} of ${batches.length} of the document; report only what is visible in these images.` : ""}${imgs.some((t) => / half\)$/.test(t.label)) ? " The two halves of a page overlap slightly — never count a line twice." : ""}` : "";
      parts[b] = await sampleFn.json(scanPrompt(kind, p.sites, b === 0 ? text : "", note), { images: imgs.length ? imgs.map((t) => t.blob) : undefined, modelTier: "complex", signal: ctl.signal });
      doneN++; msg();
    };
    for (let b = 0; b < batches.length; b += 2) await Promise.all([one(b), ...(b + 1 < batches.length ? [one(b + 1)] : [])]);
    const doc = mergeScan(parts);
    if (truncated) doc.uncertain.push("Only the first 24 PDF pages were read.");
    return { doc, images: useImg.length, calls: batches.length, textChars: text.length };
}

async function scanFiles(siteId, files, kind) {
  const p = project();
  if (!sampleFn) return toast("Scanning needs this page open in Claude (claude.ai or the Claude app).", "bad");
  const ctl = new AbortController(); const name = [...files].map((f) => f.name).join(", ");
  st.pending.scan = { siteId, status: "reading", name, kind, ctl, msg: "Preparing pages…" }; render();
  try {
    let doc, info;
    const DOCF = ["retailer", "statement_date", "customer_name", "wire_service_provider", "contract", "account_number", "invoice_number"];
    if (kind === "bill" && files.length > 1) {
      // Several bills: read each file on its own so one bill's retailer, dates and sites never blend into another's.
      const list = [...files], docs = new Array(list.length); let k = 0; info = { images: 0, calls: 0, textChars: 0 };
      st.pending.scan.status = "asking";
      const runOne = async (i) => { const r = await scanRead([list[i]], kind, p, ctl, (m) => { if (st.pending.scan && st.pending.scan.status === "asking") { st.pending.scan.msg = `Reading ${list.length} bills one at a time (${k} done) — now ${list[i].name}. ${m}`; render(); } });
        k++; docs[i] = r.doc; info.images += r.images; info.calls += r.calls; info.textChars += r.textChars; };
      for (let i = 0; i < list.length; i += 2) await Promise.all([runOne(i), ...(i + 1 < list.length ? [runOne(i + 1)] : [])]);
      doc = { pages_seen: [], uncertain: [], contract: {}, sites: [], multi: true };
      docs.forEach((d, i) => {
        const meta = {}; DOCF.forEach((f) => { if (isV(d[f])) meta[f] = d[f]; });
        doc.uncertain.push(...(d.uncertain || []).map((u) => `${list[i].name}: ${u}`));
        for (const st0 of d.sites) {
          const site = { ...st0, _doc: meta, _file: list[i].name };
          const twin = doc.sites.find((x) => normId(x.site_id) && sameId(x.site_id, site.site_id));
          if (!twin) { doc.sites.push(site); continue; }
          const newer = String(site.period_end || "") > String(twin.period_end || "");
          const keep = newer ? site : twin, drop = newer ? twin : site;
          keep.uncertain = [...(keep.uncertain || []), `Another bill for this Site ID (${drop._file}, ${drop.period_start || "?"} → ${drop.period_end || "?"}) was also read; the newer bill is used.`];
          doc.sites[doc.sites.indexOf(twin)] = keep;
        }
      });
    } else {
      st.pending.scan.status = "asking";
      const r = await scanRead(files, kind, p, ctl, (m) => { if (st.pending.scan && st.pending.scan.status === "asking") { st.pending.scan.msg = m; render(); } });
      doc = r.doc; info = r; if (files.length === 1) doc.sites.forEach((x) => (x._file = files[0].name));
    }
    // match each document site to a project site by Site ID; a single-site scan started from a site defaults to it
    const used = new Set();
    const map = doc.sites.map((s) => {
      const m = p.sites.find((x) => !used.has(x.id) && (sameId(x.siteCode, s.site_id) || (x.files || []).some((f) => f.huf && sameId(f.huf.header.site, s.site_id))));
      const t = m ? m.id : doc.sites.length === 1 && siteId ? siteId : "";
      if (t) used.add(t);
      return t || (s.site_id ? "new" : "skip");
    });
    st.pending.scan = { siteId, status: "review", name, kind, doc, map, images: info.images, calls: info.calls, textChars: info.textChars };
  } catch (e) {
    const msg = e && e.code ? ({ cancelled: "Scan stopped.", not_granted: "Claude access was not allowed for this page.", rate_limited: "Too many requests right now — try again in a minute.",
      image_rejected: "Claude could not read one of the images; try a clearer photo or a PDF.", images_unavailable: "This view can't send images; upload a PDF with selectable text.",
      invalid_json: "Claude's answer was not in the expected format. Try again.", refused: "Claude declined to read this document." }[e.code] || `Scan failed (${e.code}).`) : e.message;
    st.pending.scan = { siteId, status: "error", error: msg };
  }
  render();
}

function scanPanel(s, preset) {
  const inGroup = (k) => !preset || (preset === "bill" ? k === "bill" : k !== "bill");
  const sc0 = st.pending.scan && (st.pending.scan.siteId || "") === (s ? s.id : "") ? st.pending.scan : null;
  const sc = sc0 && (!preset || !sc0.kind || inGroup(sc0.kind)) ? sc0 : null;
  const docs = s ? (s.documents || []).filter((d) => inGroup(d.kind)).slice().reverse() : [];
  const avail = !!sampleFn; const sid = s ? s.id : "";
  let body = "";
  if (sc && (sc.status === "reading" || sc.status === "asking")) body = `<div class="notice">${esc(sc.msg || "Reading the document…")} <button class="small ghost" data-act="scanstop">Stop</button></div>`;
  else if (sc && sc.status === "error") body = `<div class="notice bad">${esc(sc.error)}</div>`;
  else if (sc && sc.status === "review") body = scanReview(sc);
  const kid = "scan_kind" + (sid ? "" : "_p") + (preset ? "_" + preset : "");
  const title = preset === "bill" ? "Step 2 — Upload the power bills" : preset === "contract" ? "Step 3 — Upload the retail energy contract" : s ? "Bills &amp; contracts — scan with Claude" : "Scan a bill or contract (one or several sites)";
  const lead = preset === "bill" ? "Upload the customer's recent electricity bills or statements (PDF or photos) — several at once is fine." : preset === "contract" ? "Upload the retail energy contract or electric service agreement (PDF or photos)." : s ? "Upload the customer's bill, retail contract or service agreement (PDF or photos)." : "Use this for a retailer statement that covers several sites — each Site ID on the bill is matched to a site here.";
  const kindSel = preset === "bill" ? `<input type="hidden" id="${kid}" value="bill">` : preset === "contract" ? `<label>Document type<select id="${kid}"><option value="retail_contract">Retail energy contract</option><option value="utility_agreement">Utility / electric service agreement</option></select></label>`
    : `<label>Document type<select id="${kid}"><option value="bill">Electricity bill / statement</option><option value="retail_contract">Retail energy contract</option><option value="utility_agreement">Utility / electric service agreement</option></select></label>`;
  return `<div class="sub${preset ? " hufstep" : ""}"><h4>${title}</h4>
    <p class="fine">${lead} Claude reads it and fills in the retail price, fees, contract terms, usage and charges; you review every value before anything is applied. Handwriting, stamps and gas charges are ignored. The document goes to Claude on your Claude account and is not stored in this app.</p>
    ${avail ? `<div class="formgrid three">${kindSel}
      <label class="filebtn">${preset === "bill" ? "Choose the bills (PDF or photos)" : preset === "contract" ? "Choose the contract (PDF or photos)" : "Choose PDF or photos"}<input type="file" class="scan_files" data-site="${sid}" data-kind="${kid}" multiple accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"></label></div>`
      : `<p class="notice warn">Scanning works when the analyzer is open in Claude (claude.ai or the Claude app). You can still enter bill values by hand${s ? " below" : " in each site"}.</p>`}
    ${body}
    ${s && s.contractInfo && preset !== "bill" ? `<p class="fine"><b>Contract on file:</b> ${esc([s.contractInfo.retailer, s.contractInfo.product, s.contractInfo.term_end ? "ends " + fmtD(s.contractInfo.term_end) : ""].filter(Boolean).join(" · "))}</p>` : ""}
    ${docs.length ? `<ul class="files">${docs.map((d) => `<li>${esc(d.name)} — ${esc(d.kind.replace("_", " "))}, scanned ${esc(d.scannedAt.slice(0, 10))}${d.appliedAt ? `, ${Object.keys(d.fields || {}).length} values applied` : ", not applied"}${d.summary ? ` · ${esc(d.summary)}` : ""}</li>`).join("")}</ul>` : ""}</div>`;
}
/* Suggest the WSP from the name printed on the bill's delivery section (or, failing that, the Site ID's prefix). A suggestion only: the person confirms it. */
function wspGuess(printed, siteId) {
  const w = String(printed || "").toLowerCase();
  if (/red\s*deer/.test(w)) return "City of Red Deer Electric Light & Power";
  if (/fortis\s*bc|fortisbc/.test(w)) return "FortisBC (electric)";
  if (/fortis/.test(w)) return "FortisAlberta";
  if (/enmax/.test(w)) return "ENMAX Power";
  if (/epcor/.test(w)) return "EPCOR Distribution & Transmission";
  if (/atco/.test(w)) return "ATCO Electric";
  if (/bc\s*hydro/.test(w)) return "BC Hydro";
  if (/penticton/.test(w)) return "City of Penticton Electric Utility";
  if (/\brea\b|rural electrification/.test(w)) return "Other / Rural Electrification Association";
  const pre = String(siteId || "").replace(/\D/g, "").slice(0, 4);
  return { "0020": "ENMAX Power", "0040": "FortisAlberta", "0030": "EPCOR Distribution & Transmission", "0010": "ATCO Electric", "0070": "City of Red Deer Electric Light & Power" }[pre] || "";
}
function scanReview(sc) {
  const p = project(); const doc = sc.doc; const flats = doc.sites.map((s) => flatSite(s, doc));
  const head = [doc.retailer, doc.account_number ? "account " + doc.account_number : "", doc.invoice_number ? "invoice " + doc.invoice_number : "", doc.statement_date ? "statement " + doc.statement_date : ""].filter(Boolean).join(" · ");
  const dchk = docChecks(doc, flats);
  const cards = flats.map((d, i) => {
    const tgt = sc.map[i]; const site = p.sites.find((x) => x.id === tgt) || null;
    const ev = d.evidence || {}; const unc = new Set((d.uncertain || []).map((x) => String(x).split(/[ :—-]/)[0]));
    const rows = SCAN_FIELDS.map(([grp, fs]) => {
      const has = fs.filter(([k]) => isV(getF(d, k)));
      if (!has.length) return "";
      return `<tr class="tot"><td colspan="4">${esc(grp)}</td></tr>` + has.map(([k, lab]) => { const v = getF(d, k); const calc = k === "line_loss_pct";
        const key = `${i}|${k}`; const shown = sc.edits && key in sc.edits ? sc.edits[key] : typeof v === "boolean" ? String(v) : typeof v === "object" ? JSON.stringify(v) : v;
        return `<tr><td><input type="checkbox" data-sf="${key}" ${sc.offs && sc.offs[key] ? "" : "checked"} aria-label="Apply ${esc(lab)}"></td><td>${esc(lab)}${unc.has(k) || unc.has(k.split(".").pop()) ? ' <span class="pill warn">check</span>' : ""}${calc ? ' <span class="pill muted">calculated</span>' : ""}</td>
          <td><input data-sv="${key}" value="${esc(shown)}" aria-label="${esc(lab)}"></td><td class="fine">${esc(ev[k] || ev[k.split(".").pop()] || (k === "retail_fees_per_kwh" ? (d.per_kwh_fees || []).map((f) => `${f.name} $${f.price_per_kwh}/kWh`).join(" + ") : k === "line_loss_pct" ? `${d.line_loss_kwh} kWh ÷ ${d.kwh_total} kWh` : ""))}</td></tr>`; }).join("");
    }).join("");
    const secs = [...d.sections, ...(d.wires.length ? [{ title: "Wires charges", kind: "wires", lines: d.wires.map((w) => ({ name: w.name, amount: w.amount, period: `${w.period_start || "?"} → ${w.period_end || "?"}` })) }] : [])];
    const secTable = secs.length ? `<details><summary>Charge details as read (${secs.length} block${secs.length === 1 ? "" : "s"})</summary><div class="tablewrap"><table><thead><tr><th>Block</th><th>Line</th><th class="num">kWh</th><th class="num">Price</th><th class="num">Amount</th><th>Category</th></tr></thead><tbody>
      ${secs.map((x) => x.lines.map((l, k) => `<tr${PRIOR.has(x.kind) ? ' class="muted"' : ""}><td>${k ? "" : `<b>${esc(x.title || "")}</b><br><span class="fine">${esc(KIND_LAB[x.kind] || x.kind)}${x.period_start ? ` · ${esc(x.period_start)} → ${esc(x.period_end || "")}` : ""}</span>`}</td><td>${esc(l.name)}${l.period ? ` <span class="fine">${esc(l.period)}</span>` : ""}</td>
        <td class="num">${isNum(l.kwh) ? num(+l.kwh, 2) : ""}</td><td class="num">${isNum(l.price) ? (+l.price).toFixed(6) : ""}</td><td class="num">${money(+l.amount, 2)}</td><td>${esc(l.category || (x.kind === "wires" ? "wires" : ""))}</td></tr>`).join("")).join("")}</tbody></table></div></details>` : "";
    const checks = siteChecks(d, site);
    const sel = `<select data-smap="${i}" aria-label="Site for ${esc(d.site_id || "document")}"><option value="skip" ${tgt === "skip" ? "selected" : ""}>Don't apply</option>${p.sites.map((x) => `<option value="${x.id}" ${x.id === tgt ? "selected" : ""}>${esc(x.name)}${x.siteCode ? ` (${esc(x.siteCode)})` : ""}</option>`).join("")}<option value="new" ${tgt === "new" ? "selected" : ""}>Create a new site</option></select>`;
    const newForm = tgt === "new" ? `<div class="formgrid three"><label>New site name<input data-nname="${i}" value="${esc((sc.nn && sc.nn["n" + i]) ?? (d.site_name || (d.service_address ? String(d.service_address).split(",")[0] : "") || "Site " + (d.site_id || i + 1)))}"></label>
      <label>Wire Service Provider *<select data-nwsp="${i}"><option value="">— select —</option>${(() => { const sel = (sc.nn && sc.nn["w" + i]) || wspGuess(d.wire_service_provider, d.site_id); return Core.WSPS.map((w) => `<option ${w === sel ? "selected" : ""}>${esc(w)}</option>`).join(""); })()}</select></label><p class="fine">The bill prints "${esc(d.wire_service_provider || "—")}"${wspGuess(d.wire_service_provider, d.site_id) ? ` — pre-selected from the bill's delivery charges${!d.wire_service_provider ? " (Site ID prefix)" : ""}; check it` : " — select the provider"}. UtilityNet's record for the Site ID confirms it.</p></div>` : "";
    const isBill = d.wires.length || (isV(d.period_start) && isV(d.period_end));
    return `<section class="scansite"><header class="row gap"><h4>${esc(d.site_id ? "Site ID " + d.site_id : "Document values")}${d.site_name ? ` — ${esc(d.site_name)}` : ""}${doc.multi && d._file ? ` <span class="fine">· ${esc(d._file)}${d.retailer ? " · " + esc(d.retailer) : ""}${d.statement_date ? " · " + esc(d.statement_date) : ""}</span>` : ""}</h4><label class="inline">Apply to ${sel}</label></header>${newForm}
      ${checks.map(([k, t]) => `<p class="notice ${k === "good" ? "good" : k === "warn" ? "warn" : ""}">${esc(t)}</p>`).join("")}
      ${(d.uncertain || []).length ? `<p class="fine"><b>Claude flagged:</b> ${esc(d.uncertain.join("; "))}</p>` : ""}
      <div class="tablewrap"><table><thead><tr><th>Apply</th><th>Field</th><th>Value (edit if needed)</th><th>Where it was found</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="empty">No values found.</td></tr>`}</tbody></table></div>
      ${secTable}
      ${isBill ? `<label class="inline"><input type="checkbox" data-sinv="${i}" ${sc.offs && sc.offs["inv" + i] ? "" : "checked"}> Save the ${d.wires.length ? "wires charges" : "bill"} as an invoice for reconciliation${d.wiresStart ? ` (${esc(d.wiresStart)} → ${esc(d.wiresEnd)})` : ""}</label>` : ""}</section>`;
  }).join("");
  return `<div class="preview"><h4>Review: ${esc(sc.name)}</h4><p class="fine">${esc(head)}${doc.multi ? ` · ${doc.sites.length} site(s) from ${String(sc.name).split(", ").length} bills, each read separately` : doc.sites.length > 1 ? ` · ${doc.sites.length} sites on this document` : ""}${sc.calls > 1 ? ` · read in ${sc.calls} parts` : ""}</p>
    ${dchk.map(([k, t]) => `<p class="notice ${k === "good" ? "good" : k === "warn" ? "warn" : ""}">${esc(t)}</p>`).join("")}
    ${(doc.uncertain || []).length ? `<p class="fine"><b>Claude flagged:</b> ${esc(doc.uncertain.join("; "))}</p>` : ""}
    ${cards}
    <div class="checks"><label><input type="checkbox" id="scan_ok"> I have compared these values with the document</label></div>
    <div class="row gap"><button class="primary" data-act="scanapply">Apply checked values</button><button class="ghost" data-act="scandiscard">Discard</button></div>
    <p class="fine">Prices from a bill or contract replace the ASSUMED market rate for that site. Values not ticked, and sites set to "Don't apply", are ignored.</p></div>`;
}
async function scanApply() {
  const p = project(); const sc = st.pending.scan; if (!sc || sc.status !== "review") return;
  if (!$("#scan_ok").checked) return toast("Tick 'I have compared these values with the document' first.", "bad");
  const doc = sc.doc; const flats = doc.sites.map((s) => flatSite(s, doc));
  // validate targets first so nothing is half-applied
  const plan = [];
  for (let i = 0; i < flats.length; i++) {
    const tgt = sc.map[i]; if (!tgt || tgt === "skip") continue;
    if (tgt === "new") { const nm = ($(`[data-nname="${i}"]`) || {}).value || ""; const w = ($(`[data-nwsp="${i}"]`) || {}).value || "";
      if (!nm.trim() || !w) return toast(`Give the new site for ${flats[i].site_id || "this document"} a name and select its Wire Service Provider.`, "bad");
      plan.push({ i, newSite: { name: nm.trim(), wsp: w } }); }
    else if (plan.some((x) => x.tgt === tgt)) return toast("Two bill sites are set to the same project site — choose one.", "bad");
    else plan.push({ i, tgt });
  }
  if (!plan.length) return toast("No site selected to apply to.", "bad");
  const vals = plan.map(({ i }) => { const v = {}; $$(`[data-sf^="${i}|"]`).forEach((cb) => { if (cb.checked) { const k = cb.dataset.sf.split("|")[1]; const el = $(`[data-sv="${i}|${k}"]`); v[k] = el ? el.value.trim() : null; } }); return v; });
  for (const v of vals) { const rr = isNum(v.retail_energy_rate_per_kwh) ? +v.retail_energy_rate_per_kwh : isNum(v["contract.energy_rate_per_kwh"]) ? +v["contract.energy_rate_per_kwh"] : null;
    if (rr !== null && rr > 1) return toast("A retail price looks like ¢/kWh — correct it to $/kWh before applying.", "bad"); }
  const done = [];
  plan.forEach(({ i, tgt, newSite }, n) => {
    const val = vals[n], d = flats[i];
    let s;
    if (newSite) { s = blankSite(newSite.name, newSite.wsp); p.sites.push(s); } else s = p.sites.find((x) => x.id === tgt);
    const N = (k) => isNum(val[k]) ? +val[k] : null; const T = (k) => isV(val[k]) ? val[k] : null;
    const applied = {}; const set = (k, v) => { if (v !== null && v !== undefined) { applied[k] = v; return true; } return false; };
    if (set("siteCode", T("site_id"))) s.siteCode = applied.siteCode.replace(/\s/g, "");
    if (set("meterId", T("meter_id"))) s.meterId = applied.meterId;
    if (T("rate_code")) { const rc = T("rate_code"); const PV = Core.provOf(s.wsp); const mapped = s.wsp === "ENMAX Power" ? (Core.SUPPORTED.includes(rc.toUpperCase()) ? rc.toUpperCase() : null) : PV ? PV.rateAlias(rc) : rc;
      if (mapped) { s.rate = mapped; s.rateSource = "invoice"; applied.rate = mapped; } else toast(`Rate code "${rc}" isn't a known ${Core.shortName(s.wsp)} code; not applied.`, "bad"); }
    if (set("retailer", T("retailer"))) s.retailer = applied.retailer;
    const days = N("billing_days") || (T("period_start") && T("period_end") ? Core.dayOf(T("period_end")) - Core.dayOf(T("period_start")) + 1 : null);
    const rr = N("retail_energy_rate_per_kwh") ?? N("contract.energy_rate_per_kwh");
    if (rr !== null) { s.retailRate = rr; s.retailSource = "bill"; applied.retailRate = rr; }
    if (N("retail_fees_per_kwh") !== null) { s.retailAdders = N("retail_fees_per_kwh"); s.retailAddersNote = (d.per_kwh_fees || []).map((f) => `${f.name} $${f.price_per_kwh}/kWh`).join(" + "); applied.retailAdders = s.retailAdders; }
    if (N("line_loss_pct") !== null) { s.lineLossPct = N("line_loss_pct"); applied.lineLossPct = s.lineLossPct; }
    if (T("retail_product")) { s.retailProduct = T("retail_product"); applied.retailProduct = s.retailProduct; }
    const fee = N("retail_admin_fee") ?? N("contract.admin_fee"), basis = String(T("retail_admin_fee_basis") || T("contract.admin_fee_basis") || "").toLowerCase();
    if (fee !== null) { const perDay = basis.includes("day") ? fee : basis.includes("month") ? fee * 12 / 365 : days ? fee / days : null;
      if (perDay !== null) { s.retailAdmin = +perDay.toFixed(5); applied.retailAdmin = s.retailAdmin; } }
    const xr = N("export_credit_per_kwh") ?? N("contract.export_credit_per_kwh"); if (xr !== null) { s.exportRate = xr; applied.exportRate = xr; }
    const cd = N("contract_demand") ?? N("contract.contract_demand"); if (cd !== null) { s.contract = cd; applied.contract = cd; }
    // printed PF % for this period; used only where kVA is not metered, and never over a value someone already entered
    const pfp = N("power_factor_pct"); if (pfp !== null && pfp > 30 && pfp <= 100 && (s.pf === null || s.pf === undefined || s.pf === "")) { s.pf = +(pfp / 100).toFixed(3); applied.pf = `${s.pf} (bill shows ${pfp}% for ${T("period_start") || "?"} → ${T("period_end") || "?"})`; }
    if (s.wsp === "ENMAX Power" && !s.inCalgary && /\bcalgary\b/i.test(T("service_address") || "")) { s.inCalgary = true; applied.inCalgary = "yes (service address is in Calgary, so the Local Access Fee applies)"; }
    if (N("municipal_fee_pct") !== null && Core.provOf(s.wsp)) { s.municipalPct = N("municipal_fee_pct"); applied.municipalPct = s.municipalPct; }
    if (s.wsp === "ENMAX Power" && N("municipal_fee_pct") !== null) { s.lafPct = N("municipal_fee_pct"); applied.lafPct = s.lafPct; }
    if (s.wsp === "ENMAX Power" && N("laf_energy_per_kwh") !== null) { s.lafEnergy = N("laf_energy_per_kwh"); applied.lafEnergy = s.lafEnergy; }
    const ci = {}; for (const k of ["product", "energy_rate_per_kwh", "term_start", "term_end", "admin_fee", "admin_fee_basis", "export_credit_per_kwh", "early_termination", "renewal_terms", "volume_band_min_pct", "volume_band_max_pct", "volume_band_basis", "contract_number", "schedule_id", "accounts_listed", "exclusive_supply", "account_change_terms", "resale_restriction", "planned_volume_kwh", "notes"]) if (T("contract." + k)) ci[k] = T("contract." + k);
    if (Object.keys(ci).length) { s.contractInfo = { retailer: T("retailer") || s.retailer || "", ...ci }; applied.contractInfo = s.contractInfo; }
    // dated price periods from the pricing schedule (printed values; shown in the applied summary and editable in Setup)
    const sch = ((d.contract && d.contract.pricing_schedules) || []).filter((x) => x && x.from && isNum(x.energy_rate_per_kwh) && +x.energy_rate_per_kwh < 1);
    if (sch.length) { s.retailTerms = sch.map((x) => ({ from: x.from, to: x.to || null, rate: +x.energy_rate_per_kwh, adders: isNum(x.fees_per_kwh) ? +x.fees_per_kwh : null, label: x.label || T("contract.schedule_id") || "" }));
      applied.retailTerms = Core.formatRetailTerms(s.retailTerms).replace(/\n/g, "; "); }
    const inv = $(`[data-sinv="${i}"]`);
    if (inv && inv.checked) {
      // Wires charges follow the meter-read dates; retail energy may follow the calendar month. The invoice covers the wires dates;
      // kWh and demand are attached only when the bill prints them for those same dates.
      const ws = d.wiresStart || T("period_start"), we = d.wiresEnd || T("period_end");
      const samePeriod = ws === T("period_start") && we === T("period_end");
      const lines = d.wires.length ? [...d.wires.map((w) => ({ name: `${w.name || "Wire service provider charge"} (${w.period_start || "?"} → ${w.period_end || "?"})`, amount: +w.amount, category: "wires" })),
        ...d.sections.filter((x) => x.kind === "current").flatMap((x) => x.lines.filter((l) => ["distribution", "transmission", "rider_transmission", "rider_other", "laf"].includes(l.category) && !d.wires.some((w) => isNum(w.amount) && isNum(l.amount) && Math.abs(Math.abs(+w.amount) - Math.abs(+l.amount)) < 0.005)).map((l) => ({ name: l.name, amount: +l.amount, category: l.category })))]
        : d.line_items.map((l) => ({ name: l.name, amount: l.amount, category: SCAN_CATS.includes(l.category) ? l.category : "other" }));
      if (ws && we) {
        const bdu = String(T("billing_demand_unit") || "").toUpperCase();
        s.invoices.push({ id: uid(), start: ws, end: we, inclusive: val.period_end_inclusive === "false" ? false : true, rate: applied.rate || s.rate || null,
          kwh: samePeriod ? N("kwh_total") : null, on: samePeriod ? N("kwh_on_peak") : null, off: samePeriod ? N("kwh_off_peak") : null, kw: N("metered_kw"), kva: N("metered_kva"), bd: N("billing_demand"), bdUnit: bdu || null,
          total: d.wires.length ? +d.wiresTotal.toFixed(2) : N("total_amount"), lines, verified: true, source: "scan", note: d.wires.length ? "Wires charges from a retailer statement (one combined line)." : "" });
        applied.invoice = `${ws} → ${we}`;
      }
    }
    if (sc.kind === "bill") screenSnap(s, d, d._file || sc.name);
    s.documents = s.documents || [];
    s.documents.push({ id: uid(), name: d._file || sc.name, kind: sc.kind, scannedAt: new Date().toISOString(), appliedAt: new Date().toISOString(), fields: applied,
      summary: [d.period_start && d.period_end ? `${d.period_start} → ${d.period_end}` : "", isNum(d.kwh_total) ? `${num(+d.kwh_total, 0)} kWh` : "", d.effRate !== null ? `all-in $${d.effRate.toFixed(4)}/kWh (calculated)` : "", d.priorTotal ? `prior-period adj. ${money(d.priorTotal, 2)}` : ""].filter(Boolean).join(" · ") });
    done.push(`${s.name}: ${Object.keys(applied).length} value(s)`);
  });
  st.pending.scan = null; await saveProject(p); st.res = null; render();
  toast(`Applied — ${done.join("; ")}.`);
}

function scanCapture() {
  const sc = st.pending.scan; if (!sc || sc.status !== "review") return;
  sc.edits = {}; $$("[data-sv]").forEach((el) => (sc.edits[el.dataset.sv] = el.value));
  sc.offs = {}; $$("[data-sf]").forEach((cb) => { if (!cb.checked) sc.offs[cb.dataset.sf] = 1; }); $$("[data-sinv]").forEach((cb) => { if (!cb.checked) sc.offs["inv" + cb.dataset.sinv] = 1; });
  sc.nn = {}; $$("[data-nname]").forEach((el) => (sc.nn["n" + el.dataset.nname] = el.value)); $$("[data-nwsp]").forEach((el) => (sc.nn["w" + el.dataset.nwsp] = el.value));
}
function scanWire() {
  $$(".scan_files").forEach((inp) => inp.addEventListener("change", (e) => { const files = [...e.target.files]; const k = $("#" + inp.dataset.kind); if (files.length) scanFiles(inp.dataset.site || "", files, k ? k.value : "bill"); }));
  $$("[data-smap]").forEach((el) => el.addEventListener("change", () => { const sc = st.pending.scan; if (!sc) return; scanCapture(); sc.map[+el.dataset.smap] = el.value; render(); }));
}

/* ---------------------------------------------------------------- tariff verification & change workflow */
function tariffRowsFor(prov) {
  if (prov === "ENMAX Power") return Core.tariff().components.map((c) => ({ id: `ENMAX|${c.rc}|${c.key}|${c.start}`, p: prov, rc: c.rc, name: c.name, rate: c.rate, unit: c.unit, start: c.start, end: c.end, src: c.src, page: c.page, cond: c.cond, approvedBy: c.approvedBy }));
  const P = Core.provOf(prov); return P ? P.rows() : [];
}
function solarClubChecked() { const rows = Core.SOLAR_CLUB.rows, n = rows.filter((r) => st.tariffChecks[r.id]).length; return { n, total: rows.length, all: n === rows.length }; }
function checkSummary(prov) { const rows = tariffRowsFor(prov).filter((r) => r.rate !== "not loaded"); const n = rows.filter((r) => st.tariffChecks[r.id]).length; return { n, total: rows.length }; }
function quarterlyStatus() {
  const T = Core.tariff(); const out = [];
  const nextQ = (iso) => { const d = new Date(iso + "T00:00:00Z"); const m = d.getUTCMonth(); const nq = new Date(Date.UTC(d.getUTCFullYear() + (m >= 9 ? 1 : 0), (Math.floor(m / 3) * 3 + 3) % 12, 1)); return nq.toISOString().slice(0, 10); };
  const add = (prov, name, list, link) => { if (!list.length) return; const last = list.sort().slice(-1)[0]; const due = nextQ(last); out.push({ prov, name, last, due, overdue: Core.dayOf(due) <= TODAY, link }); };
  add("ENMAX Power", "TAC quarterly rider", T.components.filter((c) => c.key === "tac_quarterly_rider").map((c) => c.start), "https://www.enmax.com/tariffs");
  const PV = (w) => Core.provOf(w);
  if (PV("FortisAlberta")) add("FortisAlberta", "Quarterly Transmission Adjustment Rider", PV("FortisAlberta").tables.qtar.map((v) => v.from), "https://www.fortisalberta.com/customer-service/rates-and-billing/rates-options-and-riders");
  if (PV("EPCOR Distribution & Transmission")) add("EPCOR Distribution & Transmission", "Rider K (transmission deferral true-up)", PV("EPCOR Distribution & Transmission").tables.K.filter((v) => !v.unknown).map((v) => v.from), "https://www.epcor.com/products-services/power/rates-tariffs-fees/Pages/default.aspx");
  if (PV("ATCO Electric")) add("ATCO Electric", "Rider S (SAS deferral)", PV("ATCO Electric").tables.S.map((v) => v.from), "https://electric.atco.com/");
  return out;
}
function provChangeForm(prov) {
  const f = st.pending.pchg; if (!f || f.prov !== prov) return "";
  return `<form class="preview" id="pchgform"><h4>Stage a new value — ${esc(f.name)} (${esc(f.rc)})</h4><p class="fine">Current value ${esc(f.rate)} ${esc(f.unit)}, effective ${esc(f.start)}. Enter the new value exactly as printed; it is not used until a named reviewer approves it. The current version is end-dated and kept.</p>
    <div class="formgrid"><label>New value<input id="pc_val" required inputmode="decimal"></label><label>Effective from<input type="date" id="pc_from" required></label><label>Source document / URL<input id="pc_src" required></label><label>Page<input id="pc_page"></label></div>
    <div class="row gap"><button class="primary" type="submit">Stage for review</button><button class="ghost" type="button" data-act="pchgcancel">Cancel</button></div></form>`;
}
function provChangesTable(prov) {
  const list = st.provChanges.filter((c) => c.prov === prov); if (!list.length) return "";
  return `<h3>Staged and approved changes</h3><div class="tablewrap"><table><thead><tr><th>Component</th><th>Rate</th><th class="num">New value</th><th>From</th><th>Source</th><th>Status</th><th></th></tr></thead><tbody>${list.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.rc)}</td><td class="num">${esc(c.value)}</td><td>${esc(c.from)}</td><td class="fine">${esc(c.src)} ${esc(c.page || "")}</td>
    <td><span class="pill ${c.status === "approved" ? "good" : c.status === "pending" ? "warn" : "muted"}">${c.status}${c.reviewer ? " · " + esc(c.reviewer) : ""}</span></td>
    <td>${c.status === "pending" ? `<button class="small" data-act="pcapprove" data-id="${c.id}">Approve as ${esc(st.reviewer || "(set your name in Settings)")}</button> <button class="small ghost" data-act="pcreject" data-id="${c.id}">Reject</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
}

/* ---------------------------------------------------------------- PVWatts import (Analyze tab) */
async function importPVWatts(file) {
  const rows = /\.xlsx$/i.test(file.name) ? (await Kit.readXlsx(await file.arrayBuffer()))[0].rows : Core.parseCSV(await file.text());
  const kwp = optNum(($("#s_kwp") || {}).value || "");
  const r = Core.parseAurora(rows, kwp) || Core.parsePVWatts(rows); st.pending.pv = { ...r, name: file.name };
  st.pending.prodBasis = { basis: r.source === "aurora" ? "aurora" : "pvwatts", kwp: r.kwdc, yields: r.yields, note: r.note || `PVWatts ${r.kind} export (${file.name}).` };
  return r;
}
/* ---------------------------------------------------------------- solar design reader (Analyze tab) */
const DESIGN_FIELDS = [["kw_dc", "System size kW DC"], ["kw_ac", "Inverter kW AC (total)"], ["module_count", "Number of modules"], ["module_watts", "Module rating W"], ["module_model", "Module model"], ["inverter_model", "Inverters (as printed)"],
  ["annual_kwh", "Annual production kWh"], ["installed_cost", "Installed cost $ (before tax credits)"], ["tool", "Production tool named (Aurora, PVWatts…)"], ["site_name", "Customer / site"]];
function designPrompt(text) {
  return `You are reading a Solar YYC solar proposal, quote or Aurora design report for an energy consultant.
Extract ONLY values printed in the document; never calculate or estimate; use null when a value is not printed. Numbers as plain numbers (no $ or commas). A decimal comma ("129,6 kW") means 129.6.
Return JSON: {"kw_dc":number|null,"kw_ac":number|null,"module_count":number|null,"module_watts":number|null,"module_model":string|null,"inverter_model":string|null,
"annual_kwh":number|null,"monthly_kwh":[12 numbers Jan..Dec]|null,"installed_cost":number|null,"installed_cost_basis":string|null,"tool":string|null,"site_name":string|null,
"where":{"<field>":"page or section where it was printed"},"uncertain":[strings]}
kw_ac is the total inverter AC rating (count × unit rating when printed as "2 x 60kW AC"; give the total only if the count and unit rating are both printed, and say so in uncertain).
installed_cost is the pre-tax project cost before any tax credit or refund.
Document text:
${text.slice(0, 60000)}`;
}
async function designScan(file) {
  if (!sampleFn) return toast("Reading a design needs this page open in Claude (claude.ai or the Claude app).", "bad");
  st.pending.design = { status: "reading", name: file.name }; render();
  try {
    const r = /\.pdf$/i.test(file.name) ? await pdfPages(file) : { text: await file.text() };
    if (!r.text || !r.text.trim()) throw new Error("No selectable text in that file. Use a text PDF of the quote or Aurora report.");
    const d = await sampleFn.json(designPrompt(r.text), { modelTier: "complex" });
    if (d.kw_ac === null && d.inverter_model) { const m = /(\d+)\s*[x×]\s*[^/]*\/?\s*(\d+(?:\.\d+)?)\s*kW\s*AC/i.exec(d.inverter_model); if (m) { d.kw_ac = +m[1] * +m[2]; (d.uncertain = d.uncertain || []).push(`kW AC ${d.kw_ac} calculated from "${d.inverter_model}".`); } }
    st.pending.design = { status: "review", name: file.name, d, checks: Core.designChecks(d) };
  } catch (err) { st.pending.design = null; toast(err.message, "bad"); }
  render();
}
function designPanel() {
  const ds = st.pending.design;
  const head = `<div class="row gap"><label class="filebtn">Read a solar quote or Aurora report (PDF)<input type="file" id="design_file" accept=".pdf,application/pdf,.txt"></label><span class="fine">Fills kW DC, kW AC, monthly or annual production and cost. You confirm each value before it is used.</span></div>`;
  if (!ds) return head;
  if (ds.status === "reading") return head + `<div class="notice">Claude is reading ${esc(ds.name)}…</div>`;
  const d = ds.d, w = d.where || {};
  return head + `<div class="panel sub"><h4>Read from ${esc(ds.name)} <span class="pill warn">confirm against the document</span></h4>
    <table><tr><th></th><th>Field</th><th>Value</th><th>Where printed</th></tr>${DESIGN_FIELDS.map(([k, lab]) => `<tr><td><input type="checkbox" data-dsf="${k}" ${d[k] !== null && d[k] !== undefined ? "checked" : ""}></td><td>${esc(lab)}</td><td><input class="tiny" data-dsv="${k}" value="${esc(d[k] ?? "")}"></td><td class="fine">${esc(w[k] || "")}</td></tr>`).join("")}
    <tr><td><input type="checkbox" data-dsf="monthly_kwh" ${Array.isArray(d.monthly_kwh) ? "checked" : ""}></td><td>Monthly production kWh (Jan–Dec)</td><td colspan="2"><input data-dsv="monthly_kwh" value="${esc(Array.isArray(d.monthly_kwh) ? d.monthly_kwh.join(", ") : "")}"></td></tr></table>
    <ul class="checks">${ds.checks.map(([c, t]) => `<li><span class="pill ${c === "good" ? "good" : "warn"}">${c === "good" ? "confirmed" : "check"}</span> ${esc(t)}</li>`).join("")}${(d.uncertain || []).map((t) => `<li><span class="pill muted">note</span> ${esc(t)}</li>`).join("")}</ul>
    <label class="inline"><input type="checkbox" id="ds_ok"> I have compared these values with the document</label>
    <div class="row gap"><button type="button" class="primary small" data-act="designapply">Use these values</button><button type="button" class="ghost small" data-act="designdiscard">Discard</button></div></div>`;
}
function designApply() {
  const ds = st.pending.design; if (!ds) return;
  if (!$("#ds_ok").checked) return toast("Tick 'I have compared these values with the document' first.", "bad");
  const v = {}; $$("[data-dsf]").forEach((cb) => { if (cb.checked) { const k = cb.dataset.dsf; v[k] = ($(`[data-dsv="${k}"]`) || {}).value || ""; } });
  const kwp = optNum(v.kw_dc); if (!kwp) return toast("kW DC is needed.", "bad");
  const mon = v.monthly_kwh ? v.monthly_kwh.split(/[,;\s]+/).filter(Boolean).map(optNum) : null, ann = optNum(v.annual_kwh);
  let yields, note;
  if (mon && mon.length === 12 && mon.every((x) => x !== null)) { yields = mon.map((x) => +(x / kwp).toFixed(2)); note = `Monthly production read from ${ds.name} (${Math.round(mon.reduce((a, b) => a + b, 0)).toLocaleString()} kWh/yr for ${kwp} kW DC), confirmed by the user against the document.`; }
  else if (ann) { yields = Core.SOLAR_REF.shape.map((f) => +(f * ann / kwp).toFixed(2)); note = `Annual production ${Math.round(ann).toLocaleString()} kWh read from ${ds.name} for ${kwp} kW DC; the monthly split is ASSUMED from the average shape of three Solar YYC Aurora designs.`; }
  else return toast("Monthly or annual production is needed.", "bad");
  const cap = optNum(v.installed_cost), kwac = optNum(v.kw_ac);
  st.opts.solar = { ...(st.opts.solar || { site: "all" }), kwp, yields, hourly: null, kwac: kwac ?? (st.opts.solar && st.opts.solar.kwac), capex: cap ?? (st.opts.solar && st.opts.solar.capex), basis: "aurora", basisNote: note };
  st.pending.prodBasis = { basis: "aurora", kwp, yields, note }; st.pending.pv = null; st.pending.design = null;
  render(); const cb = $("#op_sol"); if (cb) cb.checked = true; toast("Design values filled in. Review, then analyze.");
}
/* ---------------------------------------------------------------- quick roof estimate (Analyze tab) */
function quickSolarForm() {
  const q = st.pending.quickIn || {}, R = Core.SOLAR_REF, t = R.roofTypes[q.roofType || "flat_south"], r = st.pending.quickOut;
  return `<details class="quick" ${r || q.area ? "open" : ""}><summary><b>Quick solar estimate</b> — before a design exists (ROUGH)</summary>
    <div class="formgrid four"><label>Roof type<select id="q_type">${Object.entries(R.roofTypes).map(([k, v]) => `<option value="${k}" ${k === (q.roofType || "flat_south") ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select></label>
      <label>Roof area<input id="q_area" value="${q.area ?? ""}" inputmode="decimal"></label><label>Unit<select id="q_unit"><option value="ft2" ${q.unit !== "m2" ? "selected" : ""}>ft²</option><option value="m2" ${q.unit === "m2" ? "selected" : ""}>m²</option></select></label>
      <label>Usable share % (blank = ${Math.round(t.usable * 100)})<input id="q_use" value="${q.usable ? q.usable * 100 : ""}" inputmode="decimal"></label>
      <label>Module coverage % of usable area (blank = ${Math.round(t.cover * 100)})<input id="q_cov" value="${q.cover ? q.cover * 100 : ""}" inputmode="decimal"></label>
      <label>Module W per m² (blank = ${R.moduleWPerM2})<input id="q_w" value="${q.wPerM2 ?? ""}" inputmode="decimal"></label>
      ${curProv() === "BC" ? `<label>BC location (scales the Alberta yields)<select id="q_place"><option value="">Choose…</option>${Object.entries(Core.SOLAR_REF_BC.places).map(([k, v]) => `<option value="${k}" ${k === q.place ? "selected" : ""}>${esc(v.label)} (NRCan ${v.nrcan})</option>`).join("")}</select></label>
      <label>…or NRCan PV potential for the town, kWh/kW (Interior, North)<input id="q_nrcan" value="${q.nrcan ?? ""}" inputmode="decimal"></label>` : ""}</div>
    ${curProv() === "BC" ? `<p class="fine">BC: ${Object.keys(Core.SOLAR_REF_BC.places).length} towns from NRCan's municipal table. ${esc(Core.SOLAR_REF_BC.missing)} For another town, look it up on <a href="${Core.SOLAR_REF_BC.sources.MAP.url}" target="_blank" rel="noopener">NRCan's PV potential map</a> (south-facing, latitude tilt) and enter it. Without a place the Alberta yields are used unchanged, which overstates coastal BC by about 22% and the Okanagan and Kootenays by about 6–14%.</p>` : ""}
    <div class="row gap"><button type="button" class="small" data-act="quicksolar">Estimate and use for the solar scenario</button></div>
    ${r ? `<p><b>${num(r.kwp, 1)} kW DC</b> · about <b>${num(r.annual)} kWh/yr</b> (range ${num(r.low)}–${num(r.high)}) <span class="pill warn">ROUGH ESTIMATE</span></p><p class="fine">${esc(r.note)}</p>${quickAutoNote()}` : ""}
    <p class="fine">Yields come from ${R.jobs.length} Solar YYC Aurora designs (2026, read from Drive ${esc(R.retrieved)}): ${R.jobs.map((j) => `${esc(j.name)} ${num(j.kwh / j.kwp)}`).join(", ")} kWh/kWp. Usable share, coverage and W/m² are starting assumptions; calibrate them with a past Aurora job whose roof area is known. Replace with the Aurora design before anything goes to a customer.</p></details>`;
}
function quickAutoNote() {
  const qa = st.pending.quickAuto; if (!qa || (qa.kwac === undefined && qa.capex === undefined)) return "";
  const p = []; if (qa.kwac !== undefined) p.push(`${num(qa.kwac, 1)} kW AC (DC/AC ${Core.SOLAR_METHOD.quickDcac})`);
  if (qa.capex !== undefined) p.push(`installed cost ${money(qa.capex)} (${esc(Core.solarCostLabel ? Core.solarCostLabel() : "2026 quote curve (ASSUMED)")})`);
  return `<p class="fine"><span class="pill muted">ASSUMED</span> Filled in for you: ${p.join(" and ")}. Type over either field below to use your own number. Everything else uses the defaults shown in this form.</p>`;
}
function quickSolarRun() {
  const g = (id) => ($("#" + id) || {}).value || "";
  const q = { roofType: g("q_type"), area: optNum(g("q_area")), unit: g("q_unit"), usable: optNum(g("q_use")) ? optNum(g("q_use")) / 100 : null, cover: optNum(g("q_cov")) ? optNum(g("q_cov")) / 100 : null, wPerM2: optNum(g("q_w")), place: g("q_place") || null, nrcan: optNum(g("q_nrcan")) };
  st.pending.quickIn = q;
  const r = Core.quickSolar(q); st.pending.quickOut = r;
  const kwp = +r.kwp.toFixed(1), yields = r.yields.map((y) => +y.toFixed(2));
  // Roof area is the only manual input: kW AC and installed cost are filled in as ASSUMED values unless the user typed their own.
  const qa0 = st.pending.quickAuto || {}, uKwac = optNum(g("s_kwac")), uCap = optNum(g("s_cap"));
  const keepKwac = uKwac !== null && !(qa0.kwac !== undefined && Math.abs(uKwac - qa0.kwac) < 0.05), keepCap = uCap !== null && !(qa0.capex !== undefined && Math.abs(uCap - qa0.capex) < 1);
  const kwac = keepKwac ? uKwac : +(kwp / Core.SOLAR_METHOD.quickDcac).toFixed(1), capex = keepCap ? uCap : Math.round(Core.solarCostEstimate(kwp));
  st.pending.quickAuto = { kwac: keepKwac ? undefined : kwac, capex: keepCap ? undefined : capex };
  st.opts.solar = { ...(st.opts.solar || { site: "all" }), kwp, yields, hourly: null, kwac, capex, basis: "quick", basisNote: r.note, quick: r };
  st.pending.pv = null; st.pending.prodBasis = { basis: "quick", kwp, yields, note: r.note, quick: r };
  render(); const cb = $("#op_sol"); if (cb) cb.checked = true; toast("Quick estimate filled in, with kW AC and installed cost ASSUMED. Analyze when ready.");
}

/* ---------------------------------------------------------------- customer proposal */
const PCOL = { navy: "#1F3A4D", amber: "#E89B00", ink: "#16222B", muted: "#5B6B76", grid: "#D8DEE3", light: "#9AAAB5", blue: "#3A6A8C", good: "#2E7D4F" };
const PROPOSAL_CSS = `.lede{font-size:12.5pt;line-height:1.45;max-width:64ch;margin:4px 0 14px}.lede b{color:#1F3A4D}
.glance{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:0 0 16px}.glance>div{border:1px solid #D8DEE3;border-radius:8px;padding:12px 14px;display:flex;flex-direction:column;gap:2px;break-inside:avoid}
.glance span{font-size:8pt;text-transform:uppercase;letter-spacing:.06em;color:#5B6B76;font-weight:600}.glance b{font:700 17pt/1.15 "Archivo",system-ui,sans-serif;color:#1F3A4D}.glance b small{font-size:9pt;color:#5B6B76;font-weight:600}.glance i{font-style:normal;font-size:8.6pt;color:#5B6B76}
.glance .hl{background:#1F3A4D;border-color:#1F3A4D}.glance .hl span,.glance .hl i,.glance .hl b small{color:#C9D6DF}.glance .hl b{color:#fff}.glance .ok{border-top:4px solid #2E7D4F}
.costbar{display:flex;height:22px;border-radius:5px;overflow:hidden;margin:4px 0 6px}.costbar div{min-width:2px}.costkey{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:8.6pt;color:#44525C;margin-bottom:14px}.costkey i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.acts{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:0 0 14px}.act{border:1px solid #D8DEE3;border-top:5px solid var(--c);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:5px;break-inside:avoid}
.act .ty{font-size:7.6pt;font-weight:700;letter-spacing:.06em;color:var(--c);text-transform:uppercase}.act h4{margin:0;font:600 10.5pt/1.3 "Archivo",system-ui,sans-serif;color:#1F3A4D}.act .v{font:700 14pt/1.2 "Archivo",system-ui,sans-serif;color:#16222B}.act .v small{font-size:8.5pt;color:#5B6B76;font-weight:600}.act p{margin:0;font-size:9pt}.act .s{font-size:8.3pt;color:#5B6B76;margin-top:auto}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:0 0 10px}.steps>div{background:#F3F5F7;border-radius:8px;padding:10px 12px;break-inside:avoid}.steps b{display:block;color:#1F3A4D}.steps ul{margin:4px 0 0;padding-left:16px;font-size:9pt}.steps .fine{display:block}
.need{border-left:3px solid #E89B00;background:#FBF6EA;padding:8px 12px;font-size:9.5pt;margin:0 0 10px}
@media (max-width:700px){.glance{grid-template-columns:repeat(2,1fr)}.acts,.steps{grid-template-columns:1fr}}
@page{size:letter;margin:16mm 15mm 18mm}*{box-sizing:border-box}body{font:10.5pt/1.5 "Public Sans",system-ui,-apple-system,"Segoe UI",sans-serif;color:#16222B;margin:0;background:#fff}
.page{max-width:820px;margin:0 auto;padding:28px 32px}h1,h2,h3{font-family:"Archivo",system-ui,sans-serif;color:#1F3A4D;text-wrap:balance}h1{font-size:28pt;line-height:1.1;margin:0 0 8px;color:#fff}
h2{font-size:15pt;margin:0 0 10px;padding-top:6px;border-top:3px solid #E89B00;break-after:avoid}h2 .n{color:#E89B00;margin-right:8px}h3{font-size:11.5pt;margin:16px 0 6px;break-after:avoid}
section{margin:0 0 26px}.sec{break-before:page}p{margin:0 0 8px;max-width:72ch}.fine{color:#5B6B76;font-size:8.8pt}
.cover{background:#1F3A4D;color:#fff;padding:44px 40px 36px;border-top:10px solid #E89B00;margin:-28px -32px 28px;min-height:330px;display:flex;flex-direction:column;justify-content:space-between}
.cover .brand{font:700 13pt "Archivo",sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#F2B233}.cover .who{font-size:13pt;color:#fff}.cover .meta{color:#C9D6DE;font-size:9.5pt}
.kp{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:12px 0 14px}.kp div{border:1px solid #D8DEE3;border-radius:6px;padding:10px 12px;break-inside:avoid}.kp span{display:block;font-size:8pt;text-transform:uppercase;letter-spacing:.06em;color:#5B6B76}
.kp b{display:block;font:700 15pt "Archivo",sans-serif;color:#1F3A4D}.kp .hl{border-top:4px solid #E89B00}
table{border-collapse:collapse;width:100%;margin:6px 0 12px;font-size:9.3pt}th,td{border-bottom:1px solid #D8DEE3;padding:5px 6px;text-align:left;vertical-align:top}th{background:#EEF1F3;color:#44525C;font-weight:600}tr{break-inside:avoid}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}tr.tot td{font-weight:700;background:#F6F8F9}
.lab{display:inline-block;padding:1px 7px;border-radius:9px;font-size:7.8pt;font-weight:700;letter-spacing:.03em;white-space:nowrap}.lab.v{background:#DCEFE3;color:#1E5C38}.lab.e{background:#F8E8C8;color:#7A4E0A}.lab.i{background:#E7EBEE;color:#44525C}.lab.n{background:#fff;border:1px solid #D8DEE3;color:#5B6B76}.card{border:1px solid #D8DEE3;border-left:5px solid var(--c,#9AAAB5);border-radius:6px;padding:10px 14px;margin:0 0 10px;break-inside:avoid}.card h3{margin:0 0 6px}.card .hd{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}.card .big{font:700 14pt "Archivo",sans-serif;color:#1F3A4D;text-align:right;white-space:nowrap}.card .big small{display:block;font:400 8pt "Public Sans",sans-serif;color:#5B6B76}.sub{background:#F1F4F6;border-radius:4px;padding:6px 10px;margin-top:6px;font-size:8.8pt}.ty{display:inline-block;font-size:7pt;font-weight:700;padding:1px 6px;border-radius:8px;color:#fff;vertical-align:middle;letter-spacing:.03em}.scn{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:8px 0}.scn>div{border-radius:6px;padding:10px 14px;break-inside:avoid}.scn .lo{background:#EEF1F3}.scn .hi{background:#DCEFE3}.scn span{font-size:8pt;text-transform:uppercase;letter-spacing:.06em;color:#5B6B76}.scn b{display:block;font:700 20pt "Archivo",sans-serif;color:#1F3A4D}.scn b small{font-size:10pt;font-weight:400}.scn p{margin:2px 0 0;font-size:8.5pt;color:#44525C}.pot{margin:12px 0 6px}.pot .r{display:grid;grid-template-columns:40% 1fr 24%;gap:10px;align-items:center;padding:5px 0;border-bottom:1px solid #EEF1F3;font-size:9pt;break-inside:avoid}.pot .tr{position:relative;height:14px;background:#EEF1F3;border-radius:7px}.pot .f{position:absolute;top:0;bottom:0;border-radius:7px;min-width:4px}.pot .mk{position:absolute;top:-3px;bottom:-3px;width:2px;background:#16222B}.pot .na{position:absolute;inset:0;border:1px dashed #9AAAB5;border-radius:7px;background:repeating-linear-gradient(45deg,#fff 0 4px,#EEF1F3 4px 8px)}.pot .v{text-align:right;font-variant-numeric:tabular-nums}.pot .v small{display:block;color:#5B6B76;font-size:7.5pt}.tiles{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:8px 0}.tile{border:1px solid #D8DEE3;border-top:5px solid var(--c);border-radius:6px;padding:8px 10px;break-inside:avoid;font-size:8.8pt}.tile h4{margin:0 0 2px;font-size:10pt;color:#1F3A4D;display:flex;justify-content:space-between;gap:6px}.tile .st{font-size:7pt;font-weight:700;letter-spacing:.04em;color:var(--c);white-space:nowrap}.tile .w{font-weight:700;color:#1F3A4D;margin-top:4px}.tile .s{color:#5B6B76;margin-top:3px}.legend{display:flex;flex-wrap:wrap;gap:12px;font-size:8.5pt;color:#5B6B76;margin:4px 0}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:-1px}@media(max-width:640px){.tiles{grid-template-columns:1fr}.pot .r{grid-template-columns:1fr 1fr}.pot .r>div:first-child{grid-column:1/-1}}.card table{margin:0}.card th{width:26%;background:none;font-weight:600;color:#1F3A4D}
.box{border-left:4px solid #E89B00;background:#FBF6EA;padding:10px 14px;margin:10px 0;break-inside:avoid}.chart{border:1px solid #D8DEE3;border-radius:6px;padding:10px;margin:8px 0 14px;break-inside:avoid}
.rec{border:1px solid #D8DEE3;border-radius:6px;padding:10px 14px;margin:0 0 10px;break-inside:avoid}.rec h3{margin:0 0 4px}.phase{display:grid;grid-template-columns:150px 1fr;gap:6px 14px;border-bottom:1px solid #D8DEE3;padding:8px 0;break-inside:avoid}
.phase b{color:#1F3A4D}ol,ul{margin:4px 0 10px 18px;padding:0}li{margin:0 0 4px}.foot{color:#5B6B76;font-size:8pt;border-top:1px solid #D8DEE3;margin-top:24px;padding-top:8px}
.printbar{position:sticky;top:0;background:#1F3A4D;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;justify-content:space-between;font-size:10pt;z-index:5}.printbar button{background:#E89B00;color:#1A1300;border:0;border-radius:5px;padding:8px 14px;font-weight:700;cursor:pointer}
@media print{.printbar{display:none}.page{padding:0;max-width:none}.cover{margin:0 0 20px;min-height:0}a{color:inherit;text-decoration:none}}
@media (max-width:640px){.kp{grid-template-columns:repeat(2,1fr)}.phase{grid-template-columns:1fr}.page{padding:16px}.cover{margin:-16px -16px 20px;padding:28px 20px}}`;
const labOf = (c) => c === "VERIFIED" ? `<span class="lab v">CONFIRMED</span>` : c === "ESTIMATED" ? `<span class="lab e">ESTIMATED</span>` : `<span class="lab i">TO INVESTIGATE</span>`;
const pc = { colors: { ink: PCOL.ink, muted: PCOL.muted, grid: PCOL.grid } };
function plainWhat(o) {
  const t = o.title.toLowerCase();
  if (o.key.includes("_rate_")) return "Move the account to a rate class that costs less for the same usage. Paperwork only — no equipment or change in how you operate.";
  if (o.key.endsWith("_peaks")) return "A few short demand spikes set your demand charges for months afterwards. Preventing them (staggered start-ups, scheduling) lowers the bill without reducing production.";
  if (o.key.endsWith("_huf_demand")) return "Your utility's records show billed demand held high by occasional peaks. Finding and managing those events is the first step to lowering demand charges.";
  if (o.key.endsWith("_pf")) return "Correct power factor (usually a capacitor bank) so the utility bills less apparent power for the same work.";
  if (o.key.endsWith("_pf_none")) return "Your rate bills demand in kW, so power factor correction would not lower the bill.";
  if (o.key.includes("_ops_")) return "Reduce load that runs outside your operating hours. Savings depend on what is running — a short walk-through confirms it.";
  if (o.key.endsWith("_battery")) return "A battery discharges during demand peaks so the metered peak — and the demand charges based on it — are lower.";
  if (o.key.endsWith("_solarclub")) return "With solar, a Solar Club retail plan charges and credits one rate per billing period: a high rate in months when the panels produce more than you use, a low rate otherwise.";
  if (o.key.endsWith("_solar") || t.includes("solar")) return "Solar panels produce part of your electricity on site, cutting the energy and per-kWh delivery charges you buy from the grid.";
  if (o.key.endsWith("_contract")) return "Reduce a contract (minimum) demand that is higher than you use, if the agreement allows it.";
  if (o.key.includes("_billing_")) return "An invoice differs from the published tariff. A billing review confirms whether a correction or refund is due.";
  return o.mechanism;
}
/* How each opportunity would be fixed, whether paperwork alone does it, and who does the work (report design 2026-10-26). */
function fixOf(o, wsp) {
  const W = wsp ? Core.shortName(wsp) : "the wire service provider", k = o.key;
  const r = (fix, admin, who) => ({ fix, admin, who, needs: (o.info || []).join("; "), when: o.timeline || "" });
  if (k.includes("_rate_")) return r(`We send a written rate-change request to ${W} through your retailer, with your authorization. ${W} decides.`, "Yes", `Solar YYC on your behalf; ${W} approves`);
  if (k.endsWith("_contract")) return r(`Ask ${W} to lower the contract (minimum) demand. The agreement may require a repayment, which we confirm with ${W} before you decide.`, "Yes", `Solar YYC on your behalf; ${W} decides`);
  if (k.includes("_billing_")) return r("We review the invoice line by line. If the difference is not explained, we request a billing correction through your retailer.", "Yes", `Solar YYC; your retailer and ${W} correct`);
  if (k.endsWith("_huf_demand")) return r(`Confirm on an invoice what ${W}'s demand figures mean, then go through the peak dates with you to find the cause.`, "Partly", "Solar YYC with your facility staff");
  if (k.endsWith("_peaks")) return r("We give you the list of peak events (date, time, size). Your team checks what started then; staggering start-ups or moving a large load usually prevents a repeat without equipment.", "No (operational)", "Your facility staff, with our event list");
  if (k.includes("_ops_")) return r("A short walk-through to see what runs in these hours, then timers, controls or a shut-down routine.", "No (operational)", "Your facility staff and Solar YYC");
  if (k.endsWith("_pf_none")) return r("No action needed: power factor does not change this bill.", "Not applicable", "—");
  if (k.endsWith("_pf")) return r("Power factor correction (usually a capacitor bank) sized from your interval data, after a power quality check on site.", "No (equipment)", "Solar YYC with an engineering partner and electrical contractor");
  if (k.endsWith("_battery")) return r("A battery sized from your peak events that discharges at those times. Considered only after the no-cost and operational fixes.", "No (equipment)", "Solar YYC with an engineering partner");
  if (k.endsWith("_solarclub")) return r("Move to a Solar Club retail plan once solar is running, if your meter and system size fit the plan.", "Partly (retail plan, needs solar)", "You and your retailer, with Solar YYC");
  if (k.endsWith("_placement")) return r("A partner installs and owns the equipment; you receive a fixed monthly credit and can buy the system later.", "No (contract)", "Partner, with Solar YYC");
  if (k.endsWith("_solar") || k.endsWith("_solar_screen")) return r("Solar sized to your daytime use and roof. A site visit and a design confirm the size before any price.", "No (equipment)", "Solar YYC");
  return r(o.next || o.mechanism || "", o.category === "Administrative" ? "Yes" : "No", "Solar YYC");
}
/* The no-cost checks every report shows, each with what we found. Status: Possible · To review · Nothing found · Not applicable · Need information. */
function adminChecks(res) {
  const sites = res.sites, multi = sites.length > 1, nm = (s) => multi ? `${s.site.name}: ` : "";
  const per = (fn) => sites.map((s) => { const x = fn(s); return x && { ...x, site: s.site.name, text: nm(s) + x.text }; }).filter(Boolean);
  const opp = (s, test) => (s.opps || []).filter((o) => test(o.key));
  const W = (s) => Core.shortName(s.site.wsp);
  const kwhMax = Math.max(0, ...sites.map((s) => (s.cons && s.cons.annualKwh) || 0));
  const rows = [
    ["Rate class", "Your usage may fit a cheaper class under the provider's published tests", per((s) => {
      const r = opp(s, (k) => k.includes("_rate_")), q = r.filter((o) => o.annual > 0 && o.conf !== "INVESTIGATION REQUIRED");
      if (q.length) { const b = q.sort((a, c) => c.annual - a.annual)[0]; return { st: "Possible", text: `${b.title.replace(/^Rate classification review: /, "")}.`, worth: `about ${money(b.annual)}/yr`, basis: "CALCULATED", subj: `${W(s)} approving the change; your current rate code on an invoice` }; }
      if (r.length) return { st: "Need information", text: r[0].why };
      if (!s.engine) return { st: "Need information", text: `${W(s)} tariff not loaded in our tool yet.` };
      if (!s.site.rate) return { st: "Need information", text: "Current rate code (from an invoice)." };
      return { st: "Nothing found", text: `No cheaper class found for your usage in our check of the published ${W(s)} tariff.` }; })],
    ["Billing errors", "Invoice charges that differ from the tariff applied to your metered data", per((s) => {
      if (opp(s, (k) => k.includes("_billing_")).length) return { st: "To review", text: "An invoice differs from our calculation; we review it before raising it.", subj: "a line-by-line invoice review" };
      if ((s.recon || []).length) return { st: "Nothing found", text: `Invoice${s.recon.length > 1 ? "s" : ""} for ${s.recon.map((r) => r.period).join(", ")} match the tariff.` };
      return { st: "Need information", text: "One to three recent invoices." }; })],
    ["Billed vs metered demand", "Billed demand higher than the peaks in your own meter data", per((s) => {
      if (opp(s, (k) => k.endsWith("_huf_demand")).length) return { st: "To review", text: `${W(s)}'s file shows billed demand above the metered peaks in some months.` };
      if (s.hufBd && s.hufBd.total && s.hufBd.matched === s.hufBd.total) return { st: "Nothing found", text: `Matches ${W(s)}'s own demand records.` };
      return { st: "Need information", text: "An invoice showing billed demand." }; })],
    ["Contract (minimum) demand", "A contract level above what the site uses", per((s) => {
      if (opp(s, (k) => k.endsWith("_contract")).length) return { st: "Possible", text: `Contract level ${s.site.contract} is above your use.`, ...(() => { const c = opp(s, (k) => k.endsWith("_contract"))[0]; return c && c.annual ? { worth: `up to ${money(c.annual)}/yr before any repayment`, basis: "CALCULATED" } : {}; })(), subj: `the repayment ${W(s)} would require` };
      if (s.site.contract) return { st: "Nothing found", text: "Your contract level is not setting the bill." };
      return { st: "Need information", text: "Whether a contract or minimum demand applies (on the invoice or service agreement)." }; })],
    ["Old peaks still billed", "A ratchet still set by a peak from equipment or a process that has since changed", per((s) => {
      const p = s.ratchetPrem && s.ratchetPrem.total;
      if (p > 1) return { st: "To review", text: `About ${money(p)} of the last 12 months came from the ratchet (billing on an earlier, higher peak).`, worth: `up to ${money(p)}/yr`, basis: "ASSUMED", subj: `the load behind the old peak being gone for good, and ${W(s)} agreeing to reset it (not confirmed in the tariff). Overlaps with peak prevention, so not added to it` };
      if (s.ratchetPrem) return { st: "Not applicable", text: "No ratchet charges in the last 12 months." };
      return { st: "Need information", text: "Monthly demand history." }; })],
    ["Retail energy contract", "Your rate against the market, end date, renewal window, fees and volume terms", per((s) => {
      const c = s.site.contractInfo, kwh = s.cons && s.cons.annualKwh, sens = kwh ? { worth: `${money(kwh * 0.01)}/yr for every 1¢/kWh lower`, basis: "CALCULATED" } : {};
      if (c && c.term_end) return { st: "To review", text: `${[c.retailer, c.energy_rate_per_kwh ? `$${c.energy_rate_per_kwh}/kWh` : ""].filter(Boolean).join(", ")}, ends ${fmtD(c.term_end)}. Plan the renewal 3–6 months ahead.`, ...sens, subj: "today's market offers and your contract's exit terms" };
      if (s.site.retailRate) return { st: "To review", text: "Rate from your bill; the contract would show the end date and terms.", ...sens, subj: "your retail contract and today's market offers" };
      return { st: "Need information", text: "Your retail contract or a recent bill.", ...sens }; })],
    ["Idle or low-use sites", "Site IDs paying fixed charges for very little electricity", multi
      ? sites.filter((s) => s.cons && s.cons.annualKwh !== null && s.cons.annualKwh < 0.05 * kwhMax).map((s) => ({ st: "To review", text: `${s.site.name}: about ${num(s.cons.annualKwh)} kWh a year. Worth checking whether the service is still needed.`, subj: "your confirmation the service isn't needed, and your retail contract's terms for removing a site" }))
      : [{ st: "Need information", text: "A list of all site IDs on your account." }]],
    ["Municipal fee (Local Access Fee)", "The fee charged at your municipality's rate", per((s) => s.baseFwd && s.baseFwd.laf > 0
      ? { st: "To review", text: "We confirm the rate against your municipality's published fee." } : { st: "Need information", text: "A recent invoice." })],
    ["Meter data quality", "Estimated reads, gaps or unit problems in the usage file", per((s) => {
      const f = s.site.files || []; if (!f.length) return { st: "Need information", text: "The usage file." };
      const bad = f.flatMap((x) => (x.issues || []).filter((i) => i.severity === "error" || i.severity === "warning"));
      return bad.length ? { st: "To review", text: bad.slice(0, 2).map((i) => i.message).join(" ") } : { st: "Nothing found", text: "The file is complete and consistent." }; })],
    ["Retail plan for solar (Solar Club)", "Only once solar is planned: whether the meter and system size fit a solar retail plan", per((s) =>
      opp(s, (k) => k.endsWith("_solar") || k.endsWith("_solarclub") || k.endsWith("_solar_screen")).length
        ? { st: "To review", text: "Depends on your meter type and the system size.", subj: "a solar design and your meter type" } : { st: "Not applicable", text: "Only relevant if solar is added." })],
  ];
  // A check passes up its most useful status across sites.
  const order = ["Possible", "To review", "Need information", "Nothing found", "Not applicable"];
  return rows.map(([name, what, items]) => ({ name, what, items, st: items.length ? order.find((o) => items.some((i) => i.st === o)) : "Nothing found" }));
}
const TYPE_OF = (o) => o.category === "Administrative" ? ["No-cost", "#2E7D4F"] : o.category === "Operational" ? ["Operational", "#3A6A8C"] : o.category === "Financing / ownership" ? ["Financing", "#5B6B76"] : ["Equipment", "#E89B00"];
const CHK_COL = { "Possible": "#2E7D4F", "To review": "#E89B00", "Need information": "#3A6A8C", "Nothing found": "#9AAAB5", "Not applicable": "#D8DEE3" };
const CHK_CLASS = { "Possible": "v", "To review": "e", "Need information": "i", "Nothing found": "n", "Not applicable": "n" };
function proposalBody(res, opts = {}) {
  // The Solar Club scenario stays out of customer documents until a reviewer has ticked its rates in Tariff database.
  const S = res.summary, p = res.project, all = allOpps(res).filter((o) => !o.key.endsWith("_solarclub") || solarClubChecked().all), share = res.opts.share;
  const sites = res.sites; const b = st.branding;
  const ver = all.filter((o) => o.conf === "VERIFIED" && o.annual > 0), est = all.filter((o) => o.conf === "ESTIMATED" && o.annual > 0), inv = all.filter((o) => o.conf === "INVESTIGATION REQUIRED");
  const ranked = [...ver, ...est].sort((a, b2) => b2.score - a.score);
  const multi = res.sites.length > 1;
  const T = (o) => esc(o.title) + (multi && o.site ? ` <span class="fine">— ${esc(o.site)}</span>` : "");
  // Identical "to investigate" items across sites are listed once with their sites.
  const invG = [...inv.reduce((m, o) => { const k = o.title; if (!m.has(k)) m.set(k, { ...o, sites: [] }); m.get(k).sites.push(o.site); return m; }, new Map()).values()]
    .map((o) => ({ ...o, site: o.sites.join(", ") }));
  const usedAssumed = sites.some((s) => s.baseFwd && (s.lines || []).some((l) => l.lines.some((x) => x.assumed)));
  const unit = (s) => s.unit || (s.cons && s.cons.peakKva ? "kVA" : "kW");
  const peak = (s) => s.cons ? (unit(s) === "kW" ? s.cons.peakKw : s.cons.peakKva ?? s.cons.peakKw) : null;
  const costTotal = S.cost;
  const invN = new Set(inv.map((o) => o.title)).size;
  const exec = ranked.length
    ? (S.ver > 0 ? `Our review of ${esc(p.name)}'s electricity data found <b>${money(S.ver)} per year</b> in savings we can confirm from your own usage and the published tariff${S.all > S.ver ? `, and <b>${money(S.all)} per year</b> including estimated measures` : ""}.`
      : `Our review of ${esc(p.name)}'s electricity data identified about <b>${money(S.all)} per year</b> in potential savings. Each figure is calculated from your usage and the published tariff, and depends on assumptions we list and will confirm with you (for example, that a demand peak was avoidable or that a utility approves a rate change).`)
      + (invN ? ` ${invN} further opportunit${invN === 1 ? "y needs" : "ies need"} a short investigation before we can put a number on ${invN === 1 ? "it" : "them"}.` : "")
    : `We reviewed ${esc(p.name)}'s electricity data against the published tariff. We did not find savings we can quantify from the data provided so far${inv.length ? `; ${inv.length} item${inv.length === 1 ? "" : "s"} need${inv.length === 1 ? "s" : ""} more information` : ""}. That is a valid result — it means your account is already on a sensible footing.`;
  // charts
  const chartKwh = (s) => { const ml = (s.monthly || []).filter((m) => m.coverage >= 0.9).slice(-24); if (!ml.length) return "";
    return `<div class="chart">${Kit.chart({ ...pc, kind: "bar", title: `${s.site.name} — monthly consumption (kWh)`, labels: ml.map((m) => m.start.slice(0, 7)), stacked: ml.some((m) => m.on !== null && m.on !== undefined),
      series: ml.some((m) => m.on !== null && m.on !== undefined) ? [{ name: "On-peak", values: ml.map((m) => m.on), color: PCOL.navy }, { name: "Off-peak", values: ml.map((m) => m.off), color: PCOL.light }] : [{ name: "kWh", values: ml.map((m) => m.kwh), color: PCOL.navy }], height: 250 })}</div>`; };
  const chartDemand = (s) => { const L = (s.lines || []).filter((l) => l.bd); if (!L.length) return "";
    return `<div class="chart">${Kit.chart({ ...pc, kind: "bar", title: `${s.site.name} — metered vs billed demand (${L[0].bdUnit || "kVA"})`, labels: L.map((l) => l.period.slice(0, 7)), legend: true,
      series: [{ name: "Metered (this month's peak)", values: L.map((l) => l.metered), color: PCOL.light }, { name: "Billed (incl. ratchet)", values: L.map((l) => l.bd), color: PCOL.amber, kind: "line" }], height: 250 })}
      <p class="fine">Where the amber line sits above the bars, you are paying demand charges on a peak from an earlier month (the "ratchet").</p></div>`; };
  const chartProfile = (s) => { const pr = s.profile; if (!pr) return "";
    return `<div class="chart">${Kit.chart({ ...pc, kind: "line", title: `${s.site.name} — average daily load profile (kW)`, labels: [...Array(24).keys()].map((h) => String(h).padStart(2, "0") + ":00"), legend: true,
      series: [{ name: "Weekday", values: pr.wk, color: PCOL.navy, noDots: true }, { name: "Weekend", values: pr.we, color: PCOL.amber, noDots: true }, { name: "Overnight baseload", values: Array(24).fill(pr.baseKw), color: PCOL.muted, dash: true, noDots: true, width: 1 }], height: 240 })}</div>`; };
  const chartCost = (s) => { const f = s.baseFwd; if (!f) return ""; const parts = [["Distribution", f.distribution], ["Transmission", f.transmission], ["Riders", f.ridersT + f.ridersO], ["Retail energy", f.retail], ["Municipal fees", f.laf], ["GST", f.tax]].filter((x) => Math.abs(x[1]) > 1);
    return `<div class="chart">${Kit.chart({ ...pc, kind: "hbar", title: `${s.site.name} — annual electricity cost by component`, labels: parts.map((x) => x[0]), prefix: "$", series: [{ name: "$/yr", values: parts.map((x) => x[1]), color: PCOL.navy, colors: [PCOL.navy, PCOL.blue, PCOL.light, PCOL.amber, PCOL.light, PCOL.light] }], height: 40 + parts.length * 34 })}</div>`; };
  // roadmap
  const phase = (pred) => ranked.concat(invG).filter(pred);
  const ph1 = phase((o) => o.category === "Administrative"), ph2 = phase((o) => o.category === "Operational"), ph3 = phase((o) => o.category === "Equipment" || o.category === "Demand & power factor");
  const missing = [...new Map(sites.flatMap((s) => (s.missing || []).map((m) => [m.item, m]))).values()];
  const contracts = sites.filter((s) => s.site.contractInfo && s.site.contractInfo.term_end);
  const finRows = all.filter((o) => o.finance), solarRows = all.filter((o) => o.key.endsWith("_solar"));
  const chk = adminChecks(res), cnt = (x) => chk.filter((c) => c.st === x).length;
  const wspOf = (o) => (sites.find((s) => s.site.name === o.site) || sites[0] || { site: {} }).site.wsp;
  const admLine = S.admPerf > 0
    ? `About <b>${money(S.admPerf)} per year</b>${ranked.length ? " of this" : ""} could come from <b>administrative changes alone</b>: paperwork with the utility or retailer, with no equipment and no change in how you operate.`
    : `We have not found savings from administrative changes alone yet. The tiles below show each no-cost check and what we still need to finish it.`;
  const subjOf = (o, f) => { const W = Core.shortName(wspOf(o) || ""); const xs = [...(o.info || []).map((x) => x.replace(/^Customer /, "your ")), o.utility ? `${W} approval` : "", o.conf === "ESTIMATED" ? "the assumptions in the appendix holding" : ""].filter(Boolean);
    return xs.length ? xs.join("; ") : "your review of these findings"; };
  const savTxt = (o) => o.annual ? (o.low !== null && o.low !== undefined && o.high > o.low ? `${money(o.low)}–${money(o.high)}` : money(o.annual)) : o.unitPerKw ? `${money(o.unitPerKw)} per kW` : "";
  const card = (o) => { const f = fixOf(o, wspOf(o)), [tn, tc] = TYPE_OF(o);
    const rows = [["What we found", o.discovery && !/^User-configured/.test(o.discovery) ? o.discovery.replace(/^MEASURED( \(from the HUF\))?: /, "").replace(/ HYPOTHESIS: /, " Possible cause (not confirmed): ").replace(/ Confirm the hours with the customer\.$/, "") : ""], ["Why it costs you", o.mechanism], ["How we'd fix it", f.fix],
      ["Administrative only?", f.admin], ["Who does it", f.who], ["When you'd see it", f.when]].filter((r) => r[1]);
    return `<div class="card" style="--c:${tc}"><div class="hd"><h3>${T(o)} <span class="ty" style="background:${tc}">${tn.toUpperCase()}</span> ${labOf(o.conf)}</h3>
      <div class="big">${savTxt(o) ? savTxt(o) + "<small>per year" + (o.year1 && o.annual && Math.abs(o.year1 - o.annual) > 1 ? ` · first year about ${money(o.year1)}` : "") + "</small>" : "<small>value to be confirmed</small>"}</div></div>
      <table>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join("")}</table>
      <div class="sub"><b>Subject to:</b> ${esc(subjOf(o, f))}.</div></div>`; };
  // Worst and best case per measure, and in total. Worst = only what holds if every assumption fails; best = every stated assumption holds.
  // Measures overlap, so totals come from the per-site combined calculation, not from adding the rows.
  const rngOf = (o) => o.conf === "VERIFIED" ? [o.low ?? o.annual, o.high ?? o.annual] : [o.low ?? 0, o.high ?? o.annual];
  const assumedRows = chk.flatMap((c) => c.items.filter((x) => x.basis === "ASSUMED" && /up to/.test(x.worth || "")).map((x) => ({ o: { title: c.name + " (if reset)", category: "Administrative", conf: "ESTIMATED", site: x.site }, lo: 0, hi: +String(x.worth).replace(/[^0-9.]/g, ""), assumed: x.subj, peakSite: x.site })));
  const potRows = [...ranked.map((o) => { const [lo, hi] = rngOf(o); return { o, lo, hi }; }), ...invG.filter((o) => !o.key.endsWith("_pf_none")).map((o) => ({ o, lo: null, hi: null })), ...assumedRows];
  const worstTot = S.ver;
  // Best: the combined figure, plus the top of each measure's range above its central value, plus an assumed ratchet reset where it is worth more than
  // peak prevention on the same site (both act on the same demand charges, so only the larger one counts).
  // Solar is a capital measure kept out of the combined total, but the best case shows it (Felix, 2026-10-27). Its headline counts only
  // per-kWh charges and export credits (demand savings excluded), so it does not overlap the demand-side measures in S.all.
  const solarBest = ranked.filter((o) => /_solar$/.test(o.key) && o.annual > 0).reduce((a, o) => a + o.annual, 0);
  const solarCost = ranked.filter((o) => /_solar$/.test(o.key) && o.annual > 0).reduce((a, o) => a + (o.cost || 0), 0);
  const unquoted = ranked.filter((o) => o.equipment && !(o.cost > 0) && o.annual > 0 && !/_solar$|_chp$/.test(o.key)).map((o) => o.title.replace(/ to 0\.\d+$/, "").toLowerCase());
  const investTxt = solarCost > 0 || unquoted.length ? `Investment: ${solarCost > 0 ? `about ${money(solarCost)} for solar (ASSUMED, before the tax credit)` : ""}${solarCost > 0 && unquoted.length ? "; " : ""}${unquoted.length ? `${[...new Set(unquoted)].join(", ")} equipment to be quoted` : ""}.` : "";
  const bestTot = solarBest + S.all + ranked.reduce((a, o) => a + Math.max(0, (rngOf(o)[1] || 0) - (o.annual || 0)), 0)
    + assumedRows.reduce((a, r) => { const pk = ranked.filter((o) => o.key.endsWith("_peaks") && o.site === r.peakSite).reduce((m, o) => Math.max(m, o.annual || 0), 0); return a + Math.max(0, r.hi - pk); }, 0);
  const notIn = [...invG.filter((o) => !o.key.endsWith("_pf_none")).map((o) => o.title), ...chk.filter((c) => c.st === "Need information").map((c) => c.name.toLowerCase())];
  const potMax = Math.max(1, ...potRows.map((r) => r.hi || 0));
  const pot = `<h3>Your savings range</h3>
    <div class="scn"><div class="lo"><span>Worst case</span><b>${money(worstTot)}<small>/yr</small></b><p>Only savings confirmed line by line from your data. Every assumption fails and nothing more is found.</p></div>
      <div class="hi"><span>Best case</span><b>${money(bestTot)}<small>/yr</small></b><p>Every assumption below holds and the missing information confirms it. Overlapping measures counted once.${solarBest > 0 ? ` Includes ${money(solarBest)}/yr from solar, which needs an investment.` : ""} These are yearly bill savings before equipment costs. ${investTxt}</p></div></div>
    ${notIn.length ? `<p class="fine"><b>Not in either figure yet</b> (needs information first, could add more): ${esc(notIn.join("; "))}.</p>` : ""}
    ${potRows.length ? `<div class="legend">${[["No-cost", "#2E7D4F"], ["Operational", "#3A6A8C"], ["Equipment", "#E89B00"]].map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join("")}<span>solid = worst case, light = up to best case</span><span><i style="border:1px dashed #9AAAB5"></i>needs information first</span></div>
    <div class="pot">${potRows.map((r) => { const [, c] = TYPE_OF(r.o), w = (x) => (100 * x / potMax).toFixed(1) + "%";
      const bar = r.hi === null ? `<div class="na"></div>` : `${r.lo > 0 ? `<div class="f" style="left:0;width:${w(r.lo)};background:${c}"></div>` : ""}<div class="f" style="left:${w(r.lo)};width:${w(Math.max(0, r.hi - r.lo))};background:${c};opacity:.4"></div>`;
      const sub = r.assumed || (r.o.key ? subjOf(r.o, fixOf(r.o, wspOf(r.o))) : "");
      return `<div class="r"><div><b>${esc(r.o.title)}</b>${multi && r.o.site ? ` <span class="fine">${esc(r.o.site)}</span>` : ""} ${r.assumed ? `<span class="lab e">ASSUMED</span>` : labOf(r.o.conf)}${sub ? `<br><span class="fine">Subject to: ${esc(sub)}</span>` : ""}</div><div class="tr">${bar}</div>
        <div class="v">${r.hi === null ? `<small>needs information</small>` : `${money(r.lo)} – ${money(r.hi)}<small>worst – best, per year</small>`}</div></div>`; }).join("")}</div>
    <p class="fine">Each row is one measure on its own; rows overlap, so they don't add up to the totals. Worst case for an estimated measure is $0 (its assumption fails) unless a lower bound was calculated. Best case uses the top of each range.</p>` : ""}`;
  // At a glance (page 1): what the bill is, what could be saved (worst – best), how much is paperwork only, top 3 actions, what happens next.
  // Bundled BC bills have no distribution / transmission / retail split: show the bill by charge type (shares of the priced billing lines).
  const bundledAll = sites.length && sites.every((s) => Core.PROV[s.site.wsp] && Core.PROV[s.site.wsp].bundled);
  const typeOf = (l) => l.demand ? "Demand charges" : /per_(day|month)/.test(l.basis) ? "Customer charge" : /^per_kwh/.test(l.basis) ? "Energy charges" : "Other";
  const byType = bundledAll ? sites.flatMap((s) => (s.lines || []).flatMap((l) => l.lines)).filter((l) => l.amount !== null && l.amount !== undefined).reduce((m, l) => (m[typeOf(l)] = (m[typeOf(l)] || 0) + l.amount, m), {}) : null;
  const byTot = byType ? Object.values(byType).reduce((a, v) => a + Math.max(v, 0), 0) : 0;
  const comp = bundledAll ? [["Energy charges", "#E89B00"], ["Demand charges", "#1F3A4D"], ["Customer charge", "#3A6A8C"], ["Other", "#9AAAB5"]].map(([n, c]) => [n, byTot > 0 ? costTotal * Math.max(byType[n] || 0, 0) / byTot : 0, c]).filter((x) => x[1] > 1) : [["Distribution", "distribution", "#1F3A4D"], ["Transmission", "transmission", "#3A6A8C"], ["Riders", null, "#9AAAB5"], ["Retail energy", "retail", "#E89B00"], ["Municipal fees", "laf", "#C9D6DF"], ["GST", "tax", "#DDE3E8"]]
    .map(([n, k, c]) => [n, sites.reduce((a, s) => { const f = s.baseFwd; return f ? a + (k ? f[k] || 0 : (f.ridersT || 0) + (f.ridersO || 0)) : a; }, 0), c]).filter((x) => x[1] > 1);
  const compTot = comp.reduce((a, x) => a + x[1], 0);
  const kwhTot = sites.reduce((a, s) => a + ((s.cons && s.cons.annualKwh) || 0), 0);
  const one = sites.length === 1 ? sites[0] : null;
  const billSub = one ? [one.site.wsp ? `${esc(Core.shortName(one.site.wsp))} ${esc(one.site.rate || "")}` : "", `${num(kwhTot)} kWh`, peak(one) ? `peak ${num(peak(one), 0)} ${unit(one)}` : ""].filter(Boolean).join(" · ") : `${sites.length} sites · ${num(kwhTot)} kWh`;
  const share0 = costTotal > 0 && bestTot > 0 ? Math.round(100 * bestTot / costTotal) : null;
  const lede = ranked.length
    ? `On about <b>${money(costTotal)} a year</b> of electricity, we see <b>up to ${money(bestTot)} a year</b> in savings${solarBest > 0 ? `, ${money(solarBest)} of it from solar` : ""}${share0 ? ` (up to ${share0}% of the bill)` : ""}${S.ver > 0 ? `, of which <b>${money(S.ver)}</b> is confirmed from your own data` : ""}. ${S.admPerf > 0 ? `About <b>${money(S.admPerf)}</b> of it needs paperwork only, no equipment.` : "None of it is paperwork-only yet."}`
    : `We checked about <b>${money(costTotal)} a year</b> of electricity against the published tariff and have not found savings we can put a number on yet${invN ? `; ${invN} item${invN === 1 ? "" : "s"} need more information first` : ""}.`;
  const top = [...ranked, ...invG].slice(0, 3);
  const act = (o) => { const [tn, tc] = TYPE_OF(o), v = savTxt(o), sub = subjOf(o, fixOf(o, wspOf(o)));
    return `<div class="act" style="--c:${tc}"><span class="ty">${tn}</span><h4>${T(o)}</h4><div class="v">${v ? `${v}<small> /yr</small>` : `<small>value to be confirmed</small>`}</div><div>${labOf(o.conf)}</div>
      <p>${esc(plainWhat(o))}</p><div class="s"><b>Subject to:</b> ${esc(sub.length > 140 ? sub.slice(0, 137).replace(/[;,]?\s+\S*$/, "") + "…" : sub)}</div></div>`; };
  const stepList = (xs) => xs.length ? `<ul>${xs.slice(0, 3).map((o) => `<li>${esc(o.title)}</li>`).join("")}${xs.length > 3 ? `<li class="fine">and ${xs.length - 3} more</li>` : ""}</ul>` : `<span class="fine">Nothing here yet.</span>`;
  const glance = `<p class="lede">${lede}</p>
    <div class="glance"><div><span>Your electricity today</span><b>${money(costTotal)}<small> /yr</small></b><i>${billSub}${S.complete ? "" : " · known charges"}</i></div>
      <div class="hl"><span>Possible savings</span><b>${ranked.length ? `up to ${money(bestTot)}` : money(0)}<small> /yr</small></b><i>best case${solarBest > 0 ? ` incl. ${money(solarBest)} solar` : ""} · confirmed ${money(worstTot)}/yr${solarCost > 0 ? ` · before about ${money(solarCost)} solar investment` : ""}</i></div>
      <div class="ok"><span>Paperwork only</span><b>${money(S.admPerf || 0)}<small> /yr</small></b><i>${S.admPerf > 0 ? "no equipment · subject to utility approval" : `${cnt("Need information")} no-cost check${cnt("Need information") === 1 ? "" : "s"} need information`}</i></div>
      <div><span>Still to confirm</span><b>${invN + missing.length}</b><i>${invN} opportunit${invN === 1 ? "y" : "ies"} · ${missing.length} information item${missing.length === 1 ? "" : "s"}</i></div></div>
    ${compTot > 0 ? `<h3>Where your money goes today</h3><div class="costbar">${comp.map(([n, v, c]) => `<div title="${n}" style="width:${(100 * v / compTot).toFixed(2)}%;background:${c}"></div>`).join("")}</div>
      <div class="costkey">${comp.map(([n, v, c]) => `<span><i style="background:${c}"></i>${n} ${money(v)} (${Math.round(100 * v / compTot)}%)</span>`).join("")}</div>
      ${!comp.some((x) => x[0] === "Retail energy") && sites.some((s) => !(Core.PROV[s.site.wsp] && Core.PROV[s.site.wsp].bundled)) ? `<p class="fine">Retail energy is not included yet: we need your retail contract or a recent bill.</p>` : ""}` : ""}
    ${top.length ? `<h3>Top ${top.length === 1 ? "action" : top.length + " actions"}</h3><div class="acts">${top.map(act).join("")}</div>` : ""}
    <h3>What happens next</h3>
    <div class="steps"><div><b>Now · 0–3 months</b><span class="fine">No-cost and paperwork</span>${stepList(ph1)}</div><div><b>1–6 months</b><span class="fine">How the site runs</span>${stepList(ph2)}</div><div><b>3–12 months</b><span class="fine">Equipment and solar</span>${stepList(ph3)}</div></div>
    ${missing.length ? `<div class="need"><b>What we need from you:</b> ${esc(missing.slice(0, 4).map((m) => m.item).join("; "))}${missing.length > 4 ? ` and ${missing.length - 4} more (section 10)` : ""}.</div>` : ""}
    <p class="fine">Worst case = only savings confirmed line by line; best case = every stated assumption holds, overlapping measures counted once. Details, ranges and assumptions are in sections 5 to 7. None of these figures is a guarantee.</p>`;
  return `
  <div class="cover"><div><div class="brand">${esc(b.name || "Solar YYC")}</div></div>
    <div><h1>Electricity Cost Reduction Proposal</h1><div class="who">${esc(p.name)}</div><div class="meta">${esc(p.location || "")} · ${sites.length} site${sites.length === 1 ? "" : "s"}</div></div>
    <div class="meta">Prepared ${new Date().toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" })}${b.preparedBy ? ` by ${esc(b.preparedBy)}` : ""} · ${esc(b.contact || "")}</div></div>

  <section><h2><span class="n">1</span>At a glance</h2>
    ${glance}</section>

  <section class="sec"><h2><span class="n">2</span>Your facility and electricity profile</h2>
    <table><tr><th>Site</th><th>Wire service provider</th><th>Rate</th><th class="n">kWh / year</th><th class="n">Peak demand</th><th class="n">Load factor</th><th>Data</th></tr>
    ${sites.map((s) => `<tr><td>${esc(s.site.name)}</td><td>${esc(s.site.wsp)}</td><td>${esc(s.site.rate ? Core.rateLabel(s.site.wsp, s.site.rate) : "—")}</td><td class="n">${num(s.cons && s.cons.annualKwh)}</td><td class="n">${peak(s) ? num(peak(s), 0) + " " + unit(s) : "—"}</td><td class="n">${pct(s.cons && s.cons.lf)}</td>
      <td class="fine">${s.dataType === "interval" ? `${s.info && s.info.start ? esc(s.info.start) + " to " + esc(s.info.endInclusive) : ""} · 15-min interval` : s.dataType ? "monthly billing data" : "no data"}</td></tr>`).join("")}</table>
    <p class="fine">Load factor = average demand ÷ peak demand. A low load factor means a few short peaks drive the demand charges.</p>
    ${(() => { const ml = sites.map(meterLine).filter(Boolean); return ml.length ? `<ul>${ml.join("")}</ul>` : ""; })()}
    ${contracts.map((s) => `<p class="box"><b>Retail contract — ${esc(s.site.name)}:</b> ${esc([s.site.contractInfo.retailer, s.site.contractInfo.product].filter(Boolean).join(", "))}${s.site.contractInfo.energy_rate_per_kwh ? ` at $${esc(s.site.contractInfo.energy_rate_per_kwh)}/kWh` : ""}, ends ${fmtD(s.site.contractInfo.term_end)}.${s.site.contractInfo.volume_band_min_pct ? ` Consumption must stay within ${esc(s.site.contractInfo.volume_band_min_pct)}% to ${esc(s.site.contractInfo.volume_band_max_pct || "?")}% of plan${s.site.contractInfo.volume_band_basis ? ` (${esc(s.site.contractInfo.volume_band_basis)})` : ""}.` : ""} Plan the renewal 3–6 months ahead.</p>`).join("")}</section>

  <section class="sec"><h2><span class="n">3</span>Historical electricity consumption</h2>
    ${sites.map((s) => chartKwh(s) + chartProfile(s) + ((s.obs || []).length ? `<ul>${s.obs.map((o) => `<li>${esc(o.measured)}</li>`).join("")}</ul>` : "")).join("")}</section>

  <section class="sec"><h2><span class="n">4</span>Demand and billing observations</h2>
    ${sites.map((s) => `${chartCost(s)}${chartDemand(s)}<ul>${s.ratchetPrem && s.ratchetPrem.total > 1 ? `<li>About <b>${money(s.ratchetPrem.total)}</b> of the last 12 months' charges at ${esc(s.site.name)} came from the demand ratchet — billing on a share of an earlier, higher peak.</li>` : ""}
      ${s.pf && s.pf.energyPf ? `<li>Average power factor ${s.pf.energyPf.toFixed(2)}${s.pf.minPfAtPeaks ? `; ${s.pf.minPfAtPeaks.toFixed(2)} at the lowest monthly peak` : ""}. ${Core.pfMatters(s.site.wsp, s.site.rate) ? "Your rate's charges depend on power factor." : "Your rate bills demand in kW, so power factor does not affect the bill."}</li>` : ""}
      ${(s.warnings || []).map((w) => `<li>${esc(w)}</li>`).join("")}${s.hufBd && s.hufBd.matched === s.hufBd.total ? `<li>The billed demand we calculate matches ${esc(Core.shortName(s.site.wsp))}'s own demand records in your data file.</li>` : ""}</ul>`).join("")}</section>

  <section class="sec"><h2><span class="n">5</span>No-cost changes we checked</h2>
    <p>These changes need paperwork, not equipment. We check all of them on every account, including the ones we can't finish without more information.</p>
    <p class="box">${admLine}<br><span class="fine">${cnt("Possible")} possible · ${cnt("To review")} to review · ${cnt("Need information")} need information · ${cnt("Nothing found") + cnt("Not applicable")} clear or not applicable.</span></p>
    <div class="legend">${Object.entries(CHK_COL).map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join("")}</div>
    <div class="tiles">${chk.map((c) => { const col = CHK_COL[c.st], it = c.items.length ? c.items : [{ text: "No site uses far less than the others." }];
      return `<div class="tile" style="--c:${col}"><h4><span>${esc(c.name)}</span><span class="st">${esc(c.st.toUpperCase())}</span></h4><div class="fine">${esc(c.what)}</div>
        ${it.map((x) => `${x.st === "Need information" ? `<div><b>Needed to finish:</b> ${esc(x.text)}</div>` : `<div>${esc(x.text)}</div>`}${x.worth ? `<div class="w">Could be worth ${esc(x.worth)} <span class="lab ${x.basis === "ASSUMED" ? "e" : "v"}">${x.basis || "CALCULATED"}</span></div>` : ""}${x.subj ? `<div class="s"><b>Subject to:</b> ${esc(x.subj)}.</div>` : ""}`).join("")}</div>`; }).join("")}</div>
    <p class="fine">POSSIBLE: the data shows a saving the utility or retailer would need to approve. TO REVIEW: worth a closer look; any figure shown is what it could be worth if the condition holds. NEED INFORMATION: we can't finish the check without the item listed.</p></section>

  <section class="sec"><h2><span class="n">6</span>Identified energy management opportunities</h2>
    <p><span class="lab v">CONFIRMED</span> calculated line by line from your measured usage and the published tariff (utility approval may still be needed) · <span class="lab e">ESTIMATED</span> depends on stated assumptions · <span class="lab i">TO INVESTIGATE</span> promising, needs information before we state a number.</p>
    ${[...ranked, ...invG].map(card).join("") || "<p>No opportunity has been established from the data provided so far.</p>"}</section>

  <section class="sec"><h2><span class="n">7</span>Financial scenarios</h2>
    <p>${exec}</p>
    ${pot}
    <p class="fine">Savings for each site are calculated together in one pass, so overlapping measures are never counted twice. None of these figures is a guarantee; each is labelled with how certain it is.</p>
    ${ranked.length ? `<table><tr><th>Measure</th><th class="n">Savings / yr</th><th class="n">First year</th></tr>
      ${ranked.map((o) => `<tr><td>${T(o)}</td><td class="n">${money(o.annual)}</td><td class="n">${money(o.year1)}</td></tr>`).join("")}
      ${sites.filter((s) => s.combined && s.combined.all).map((s) => `<tr class="tot"><td>Combined${sites.length > 1 ? " — " + esc(s.site.name) : ""} (calculated together)</td><td class="n">${money(s.combined.all.steady.annual)}</td><td class="n">${money(s.combined.all.year1.annual)}</td></tr>`).join("")}</table>
      <p class="fine">"First year" is lower than the ongoing figure where the demand ratchet keeps last year's peaks on the bill for up to 12 months. Equipment costs are confirmed separately with a quote.</p>` : `<p>No measure has a calculated saving yet.</p>`}
    ${all.filter((o) => o.periodRows).map((o) => `<h3>${T(o)} — solar production over your monthly use</h3>
      <div class="chart">${Kit.chart({ ...pc, kind: "bar", title: "Electricity use and solar production by billing period (kWh)", labels: o.periodRows.map((r) => r.start.slice(0, 7)), legend: true,
        series: [{ name: "Your use (measured)", values: o.periodRows.map((r) => r.use), color: PCOL.light }, { name: "Solar production (calculated)", values: o.periodRows.map((r) => r.prod), color: PCOL.amber, kind: "line" }], height: 240 })}</div>
      <table><tr><th>Billing period</th><th class="n">Use kWh</th><th class="n">Solar kWh</th><th class="n">Up to the month's use</th><th class="n">Above the month's use</th></tr>${o.periodRows.map((r) => `<tr><td>${esc(fmtD(r.start))} – ${esc(fmtD(r.end))}</td><td class="n">${num(r.use)}</td><td class="n">${num(r.prod)}</td><td class="n">${num(r.used)}</td><td class="n">${num(r.excess)}</td></tr>`).join("")}</table>
      <p class="fine">Your meter records one total per billing period, so we can't measure how much solar you would use at the moment it is made. ${o.low !== null && o.low !== undefined ? `Valuing every solar kWh at the export credit gives ${money(o.low)} a year; valuing production up to each month's use at what you pay per kWh gives ${money(o.high)} a year. The real figure lies between them.` : "The export credit is not priced yet, so only the full value is shown."}</p>`).join("")}
    ${solarRows.map((o) => { const y = Core.solarYear1Returns(o.finance ? o.finance : null); const pc0 = (x) => `${Math.round(x * 100)}%`;
      return `<h3>${T(o)} — what solar could return in year 1</h3><table><tr><th>Return</th><th class="n">Year 1</th></tr>
      <tr><td>Energy savings (per-kWh charges and export credits)</td><td class="n">${money(o.annual)}</td></tr>
      <tr><td>Clean Technology Investment Tax Credit (refundable)</td><td class="n">${pc0(y.itcPct)} of install cost</td></tr>
      <tr><td>Capital cost allowance tax saving (50% × (1 − 30%) × ${pc0(y.taxRate)} tax rate)</td><td class="n">${pc0(y.ccaPct)} of install cost</td></tr>
      <tr><td>Carbon credits if the system produces ${num(y.carbon.kwh)} kWh a year</td><td class="n">about ${money(y.carbon.value)} a year</td></tr></table>
      <p class="fine">ASSUMED: ${pc0(y.taxRate)} tax rate (Alberta general combined rate unless told otherwise); assumes taxable income to offset, and unclaimed CCA carries forward. Eligibility is confirmed by your tax advisor. Carbon credits at $${y.carbon.price} a tonne and Alberta's ${y.carbon.factor.year} grid displacement factor (${y.carbon.factor.t_per_mwh} t CO2e/MWh, declining each year), before the aggregator's commission. Source: ${esc(Core.SOLAR_METHOD.source)}.</p>`; }).join("")}
    ${S.admPerf ? `<div class="box"><b>Performance-based option.</b> Administrative savings (rate and billing changes) can be delivered with no upfront cost: you keep ${share}% of the verified utility savings (${money(S.admPerf * share / 100)}/yr on current estimates) and ${esc(b.name || "Solar YYC")} receives ${100 - share}%. Shares apply only to savings verified on your bills.</div>` : ""}</section>

  <section class="sec"><h2><span class="n">8</span>Recommended solutions and priorities</h2>
    ${ranked.concat(invG).slice(0, 8).map((o, k) => `<div class="rec"><h3>${k + 1}. ${T(o)} ${labOf(o.conf)}</h3><p>${esc(plainWhat(o))}</p>
      <p class="fine"><b>Why now:</b> ${o.annual ? `about ${money(o.annual)}/yr` : "value to be confirmed"}${o.cost === 0 ? ", no equipment needed" : ""}. <b>Next step:</b> ${esc(o.next || "—")}${o.approvals ? ` <b>Approvals:</b> ${esc(o.approvals)}` : ""}</p></div>`).join("") || "<p>No recommendations yet — see next steps.</p>"}</section>

  <section class="sec"><h2><span class="n">9</span>Implementation roadmap</h2>
    ${[["Phase 1 · 0–3 months", "No-cost and administrative", ph1], ["Phase 2 · 1–6 months", "Operational changes", ph2], ["Phase 3 · 3–12 months", "Equipment and engineering", ph3]].map(([t, sub, items]) =>
      `<div class="phase"><div><b>${t}</b><br><span class="fine">${sub}</span></div><div>${items.length ? `<ul>${items.map((o) => `<li>${T(o)}${o.timeline ? ` <span class="fine">— ${esc(o.timeline)}</span>` : ""}</li>`).join("")}</ul>` : `<span class="fine">Nothing in this phase yet.</span>`}</div></div>`).join("")}
    <p class="fine">Savings are verified against your bills after each change; performance-based fees apply only to verified savings.</p></section>

  <section class="sec"><h2><span class="n">10</span>Information needed and next steps</h2>
    ${missing.length ? `<h3>To firm up the numbers we need</h3><table><tr><th>Item</th><th>Why it matters</th></tr>${missing.map((m) => `<tr><td>${esc(m.item)}</td><td class="fine">${esc(m.why)}</td></tr>`).join("")}</table>` : ""}
    <h3>Next steps</h3><ol><li>Review this proposal with us and confirm which measures to pursue.</li>${missing.some((m) => /invoice|bill|retail/i.test(m.item)) ? "<li>Share a recent electricity bill and your retail contract for each site so we can confirm rates and complete the cost picture.</li>" : ""}
      ${ph1.length ? "<li>Authorize Solar YYC to request the rate or billing review with your wire service provider.</li>" : ""}${ph2.length ? "<li>Schedule a short site walk-through to review peak events and after-hours loads.</li>" : ""}${ph3.length ? "<li>Engineering assessment and firm pricing for equipment measures with our technical partner.</li>" : ""}
      <li><b>Re-check in January ${new Date().getFullYear() + 1}.</b> New distribution and transmission rates usually take effect on January 1, and old peaks age out of the demand ratchet. We'll re-run this review on your latest data and the new rates, and tell you if anything changed.</li></ol></section>

  <section class="sec"><h2>Appendix — methodology, assumptions and sources</h2>
    <ul><li>Costs use each site's wire service provider tariffs in effect on ${esc(fmtD(res.opts.rateDate))}, applied to the most recent 12 months of measured usage. Billing periods follow ${sites.some((s) => (s.monthly || []).some((m) => m.period === "wsp_usage_period" || m.period === "invoice_period")) ? "the utility's own usage records and invoice dates" : "calendar months (interval data) or the billing periods in the usage file"}.</li>
      <li>Demand ratchets, minimum charges and contract demand are applied as published. A lower peak reduces the ratcheted charges only as earlier peaks age out (up to 12 months).</li>
      ${usedAssumed ? `<li><b>Retail energy:</b> where no bill was available, an <b>assumed market rate</b> of $${esc(String((st.defaults || {}).retailRate))}/kWh was used. It will be replaced with your contract price.</li>` : ""}
      ${solarRows.length ? `<li>Solar returns follow our standard method (${esc(Core.SOLAR_METHOD.source)}). Tax credit, capital cost allowance and carbon credit figures are ASSUMED and shown as a share of install cost or per 100,000 kWh; eligibility is confirmed by your tax advisor. Production is a typical-weather estimate.</li>` : ""}
      <li>For context, Alberta's pool price averaged about ${Math.round(Core.AESO_POOL.avg / 10)}¢/kWh in ${Core.AESO_POOL.year} (on-peak about ${Math.round(Core.AESO_POOL.onPeak / 10)}¢, 7 a.m. to 11 p.m.; off-peak about ${Math.round(Core.AESO_POOL.offPeak / 10)}¢). Source: ${esc(Core.AESO_POOL.source)}. A retail rate includes the retailer's costs and risk on top of the pool price, so the two are not directly comparable.</li>
      ${all.some((o) => o.key.endsWith("_solar")) ? "<li>Exported solar is credited under the Micro-Generation Regulation (AR 27/2008, s.7(5)): under 150 kW at the retailer's energy rate, from 150 kW at pool price for each interval, unless the retailer agrees another rate in writing. Your retailer and wire service provider confirm how your exports are credited.</li>" : ""}
      <li>Opportunities that need utility approval are shown with that requirement; nothing here is a guaranteed outcome.</li></ul>
    <h3>Tariff documents</h3><ul class="fine">${[...new Set(sites.map((s) => s.site.wsp))].map((w) => { const P = Core.provOf(w); const src = w === "ENMAX Power" ? Core.tariff().sources : P ? P.sources : [];
      return src.slice(0, 6).map((x) => `<li>${esc(x.title)}${x.url ? ` — ${esc(x.url)}` : ""}</li>`).join(""); }).join("")}</ul>
    <p class="foot">${esc(b.contact && b.contact.includes(b.name || "Solar YYC") ? b.contact : [b.name || "Solar YYC", b.contact].filter(Boolean).join(" · "))} · This proposal is based on the data and documents provided and the published tariffs listed above. Estimated savings are not guaranteed; actual results depend on utility approval, future usage and rate changes.</p></section>`;
}
const proposalDoc = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@600;700&family=Public+Sans:wght@400;600;700&display=swap"><style>${PROPOSAL_CSS}</style></head>
<body><div class="printbar"><span>${esc(title)}</span><button onclick="window.print()">Save as PDF / Print</button></div><div class="page">${body}</div></body></html>`;

/* ---------------------------------------------------------------- extension actions (called by the main click handler) */
async function extAct(a, b, id) {
  const p = project();
  if (a === "cleardefaults") { st.defaults = {}; await DB.setMeta("defaults", st.defaults); st.res = null; render(); toast("Assumptions cleared."); return true; }
  if (a === "clearpool") { Core.setPoolPrices(null); st.poolMeta = null; await DB.setMeta("poolPrices", null); await DB.setMeta("poolMeta", null); st.res = null; render(); toast("Pool prices removed."); return true; }
  if (a === "scanstop") { if (st.pending.scan && st.pending.scan.ctl) st.pending.scan.ctl.abort(); return true; }
  if (a === "scandiscard") { st.pending.scan = null; render(); return true; }
  if (a === "scanapply") { scanCapture(); await scanApply(); return true; }
  if (a === "designapply") { designApply(); return true; }
  if (a === "designdiscard") { st.pending.design = null; render(); return true; }
  if (a === "quicksolar") { try { quickSolarRun(); } catch (err) { toast(err.message, "bad"); } return true; }
  if (a === "tcheck") {
    if (!st.reviewer) { toast("Set your name in Settings first — it is recorded with each check.", "bad"); b.checked = false; return true; }
    if (b.checked) st.tariffChecks[id] = { by: st.reviewer, at: new Date().toISOString().slice(0, 10) }; else delete st.tariffChecks[id];
    await DB.setMeta("tariffChecks", st.tariffChecks); render(); return true;
  }
  if (a === "pchg") { const prov = (st.pending.tf || {}).prov; const r = tariffRowsFor(prov).find((x) => x.id === id); if (r) st.pending.pchg = { prov, ...r }; render(); return true; }
  if (a === "pchgcancel") { st.pending.pchg = null; render(); return true; }
  if (a === "pcapprove" || a === "pcreject") {
    const c = st.provChanges.find((x) => x.id === id); if (!c) return true;
    if (a === "pcapprove") { if (!st.reviewer) return toast("Set your name in Settings first.", "bad"), true;
      try { Core.applyProviderChange(c.prov, { table: c.table, rc: c.rc, field: c.field, value: c.value, from: c.from, reviewer: st.reviewer, src: c.src }); c.status = "approved"; c.reviewer = st.reviewer; c.approvedAt = new Date().toISOString(); }
      catch (err) { return toast(err.message, "bad"), true; } }
    else { c.status = "rejected"; c.reviewer = st.reviewer || ""; }
    await DB.setMeta("provChanges", st.provChanges); st.res = null; render(); toast(a === "pcapprove" ? `Approved — new version in effect from ${c.from}.` : "Rejected."); return true;
  }
  return false;
}
async function extBoot() {
  st.defaults = (await DB.getMeta("defaults")) || {};
  const pp = await DB.getMeta("poolPrices"); if (pp && pp.length) { Core.setPoolPrices(new Map(pp)); st.poolMeta = (await DB.getMeta("poolMeta")) || { n: pp.length }; }
  st.tariffChecks = (await DB.getMeta("tariffChecks")) || {};
  // Distributor (sender) IDs read from the HH record of real HUFs on 2026-10-23: 0020 ENMAX (Site 0020004063664), 0030 EPCOR (Site 0030400163700),
  // 0040 FortisAlberta (Site 0040002755478). ATCO not seen yet, so it is learned from the first ATCO HUF a person confirms.
  st.senderWsp = { ...((await DB.getMeta("senderWsp")) || {}), "0020": "ENMAX Power", "0030": "EPCOR Distribution & Transmission", "0040": "FortisAlberta" };
  st.reviewer = (await DB.getMeta("reviewer")) || "";
  st.provChanges = (await DB.getMeta("provChanges")) || [];
  for (const c of st.provChanges.filter((x) => x.status === "approved")) { try { Core.applyProviderChange(c.prov, { table: c.table, rc: c.rc, field: c.field, value: c.value, from: c.from, reviewer: c.reviewer, src: c.src }); } catch (e) { console.warn(e); } }
  try { sampleFn = await window.claude?.use?.("sample"); } catch (e) { sampleFn = null; }
}

/* ============================================================ Solar YYC Energy Analyzer — v2.0 strategy tab (7.16, 2026-10-27)
 * Master Development Directive v2.0, Phase 2. Uses Core.dataGaps / scorecard / rankOpps / strategies (strategy.js).
 * Read-only views of the analysis plus the customer profile (project.profile). Nothing here is sent anywhere: the request
 * email is a draft to copy after review. */
const SC_COL = { green: "var(--good)", yellow: "var(--sc-yellow)", orange: "var(--sc-orange)", red: "var(--bad)", grey: "var(--muted)" };
const SC_FAM = { cost: "Red = costing you money now", opportunity: "Green = promising opportunity", readiness: "Green = ready" };
function v2Data(res, p) {
  const key = st.resKey + "|" + JSON.stringify(p.profile || {});
  if (st.v2 && st.v2.key === key) return st.v2.d;
  const gaps = res.sites.map((s) => Core.dataGaps(s, p)), pg = Core.profileGaps(p, res);
  const d = { gaps, pg, cards: res.sites.map((s, i) => Core.scorecard(s, p, gaps[i])), str: Core.strategies(res), plan: Core.plan(res, p) };
  st.v2 = { key, d }; return d;
}
/* The plan (step 2): three groups, the combined bill from the stack, payment routes. Customer view: numbers with their basis.
   Internal view adds confidence, what would raise it, risks, what partners must confirm, open items and six-tool coverage. */
function planPanel(P) {
  const I = st.planView === "internal", GK = P.goal ? P.goal.key : "pay", GF = (x) => { const t = Core.goalFigure(x, GK); return t ? esc(t).replace(/ \[(MEASURED|CALCULATED|ASSUMED)\]/g, (m, l) => ` <span class="pill muted">${l}</span>`) : ""; },
    gcol = GK !== "pay", gth = gcol ? `<th>${esc(P.goal.figure)}</th>` : "", gtd = (x) => gcol ? `<td class="fine">${GF(x)}</td>` : "", tag = (l) => l ? ` <span class="pill muted">${esc(l)}</span>` : "", amt = (x) => x && x.v !== null && x.v !== undefined ? money(x.v) + tag(x.label) : "—";
  const ROUTE = (x) => (x.routes || []).map((r) => esc(Core.PLAN_ROUTES[r.id].split(":")[0])).join(" · ") || "—";
  const CONF = { High: "good", Medium: "warn", Low: "bad" };
  const T = (x) => esc(I ? x.title : x.ctitle || x.title);
  const internal = (x) => !I ? "" : `<br><span class="pill ${CONF[x.confidence.level]}">Confidence ${esc(x.confidence.level)}</span>${x.confidence.drops.map((d) => ` <span class="fine">${esc(d.why)} → <b>${esc(d.doc)}</b>.</span>`).join("")}`
    + `${(x.watch || []).length ? `<br><span class="fine"><b>Watch:</b> ${esc(x.watch.join(" · "))}</span>` : ""}${x.risk ? `<br><span class="fine"><b>Risk:</b> ${esc(x.risk)}</span>` : ""}`
    + `${(x.info || []).length ? `<br><span class="fine"><b>Before quoting:</b> ${esc(x.info.join("; "))}</span>` : ""}${x.partner ? `<br><span class="fine"><b>Approvals:</b> ${esc(x.partner)}</span>` : ""}${Core.partnerLines(x).map((y) => `<br><span class="fine">${esc(y)}</span>`).join("")}`
    + `${x.added && Math.abs(x.added.v - x.values.annual.v) > 1 ? `<br><span class="fine">On its own ${money(x.values.annual.v)}/yr; ${money(x.added.v)}/yr added after the measures above it.</span>` : ""}`
    + ((x.routes || []).flatMap((r) => r.incentives || []).length ? `<br><span class="fine"><b>Purchase:</b> ${x.routes.flatMap((r) => r.incentives || []).map((c) => `${esc(c.name)} ${c.v ? money(c.v) + " " + esc(c.label) : ""} (applies: ${esc(c.applies)}; ${esc(c.note)})${c.exitCost ? `; exit cost ${c.exitCost.v !== null ? money(c.exitCost.v) + " " + esc(c.exitCost.label) : "not on file"}` : ""}`).join(" · ")}</span>` : "");
  const yr1 = (x) => x.added && x.added.firstYear !== null && x.added.firstYear !== undefined ? `<br><span class="fine">${money(x.added.firstYear)}${tag(x.added.label)} in the first year${x.fullFrom ? `; full saving from the ${esc(Core.planMonth(x.fullFrom.month))} bill${tag(x.fullFrom.label)}` : ""}</span>` : "";
  const g1 = P.groups.free.map((x, i) => `<tr><td>${i + 1}</td><td><b>${T(x)}</b> <span class="fine">${esc(x.site)}</span><br><span class="fine">${esc(x.what)}</span>${yr1(x)}${internal(x)}</td><td class="num">${x.notPriced ? '<span class="fine">not priced yet</span>' : amt(x.added || x.values.annual)}</td>${gtd(x)}<td>${ROUTE(x)}</td></tr>`).join("");
  const g2 = P.groups.pays.map((x, i) => `<tr><td>${i + 1}</td><td><b>${T(x)}</b> <span class="fine">${esc(x.site)}</span><br><span class="fine">${esc(x.what)}</span>${internal(x)}</td><td class="num">${amt(x.added || x.values.annual)}</td>
    <td class="num">${x.quoteNeeded ? `under ${money(x.cost.breakEven)}${tag(x.cost.breakEvenLabel)}<br><span class="fine">to pay back in ${P.rules.paysYears} yr</span>` : amt(x.cost)}</td>${gtd(x)}<td class="num">${x.payback ? x.payback.v.toFixed(1) + " yr" + tag(x.payback.label) + (x.payback.basis === "after_tax" ? `<br><span class="fine">after tax credit and CCA; ${x.payback.simple.v.toFixed(1)} yr before</span>` : "") : "—"}</td><td>${ROUTE(x)}</td></tr>`).join("");
  const g3 = P.groups.nopay.map((x) => `<li><b>${T(x)}</b> <span class="fine">${esc(x.site)}</span>: ${esc(x.reason)}${GK === "esg" && GF(x) ? ` <span class="fine">· ${GF(x)}</span>` : ""}${internal(x)}</li>`).join("");
  const none = (n) => `<tr><td colspan="${n}" class="fine">None.</td></tr>`;
  const t = P.total, what = P.scope === "full" ? "Electricity bill" : "Delivery charges (retail energy not included)";
  const cov = I ? `<details><summary>Six tools — what was checked on every site</summary><div class="tablewrap"><table><tbody>${Core.PLAN_TOOLS.map(([n, name]) => `<tr><td><b>${n}. ${esc(name)}</b></td><td>${Core.planCoverage(P, n).map((r) => `<div class="fine">${esc(r.sites.join(", "))}: ${esc(r.text)}</div>`).join("") || "—"}</td></tr>`).join("")}</tbody></table></div></details>` : "";
  const fieldL = I && P.field && P.field.length ? `<div class="notice"><p><b>Possible opportunities off the books</b> <span class="fine">(field playbook: not in the plan's totals; unconfirmed until a deal confirms them)</span></p>${P.field.map((f) => `<p><b>${esc(f.title)}</b> — ${esc(f.site)}<br><span class="fine">${esc(f.facts.join("; "))}.${esc(Core.fieldValue(f.value))}</span></p><ol class="fine">${f.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>${f.rules ? `<p class="fine"><b>Rules (${esc(f.rules.wsp)}):</b> ${esc(f.rules.text)}.</p>` : ""}<p class="fine">Source: ${esc(f.source)}. Status: ${esc(f.status)}.</p>`).join("")}</div>` : "";
  const openL = I && P.open.length ? `<p class="fine"><b>Not placed yet (needs information):</b> ${P.open.map((x) => `${esc(x.title)} (${esc(x.site)}) — needs ${esc(x.need || "investigation")}`).join("; ")}.</p>` : "";
  // step 6a: battery sizes screened, with the break-even installed price (internal only: no battery price is on file)
  const batT = (bs, site) => `<details><summary>Battery sizing: ${esc(site)} <span class="fine">· after ${esc(bs.after.length ? bs.after.join(", ") : "today's bills")} · highest monthly peak ${Math.round(bs.top.v)} ${esc(bs.unit)}${tag(bs.top.label)}</span></summary>
    <div class="tablewrap"><table><thead><tr><th class="num">Off each peak</th><th class="num">Battery</th><th class="num">Worst day</th><th class="num">Adds /yr</th><th class="num">Pays back in ${bs.years} yr if installed under</th><th class="num">per kWh</th></tr></thead><tbody>
    ${bs.sizes.map((x) => x.feasible ? `<tr${x === bs.best ? ' class="hl"' : ""}><td class="num">${x.reduction} ${esc(x.unit)}</td><td class="num">${x.kw} kW / ${x.kwh} kWh</td><td class="num">${Math.round(x.worstDayKwh)} kWh · ${x.days} days</td><td class="num">${amt(x.added)}${x === bs.best && x.upper ? `<br><span class="fine">up to ${money(x.upper.v)} with perfect forecasting</span>` : ""}</td><td class="num">${amt(x.breakEven)}</td><td class="num">${money(x.perKwh.v)}${x === bs.best ? "<br><span class=\"fine\">best</span>" : ""}</td></tr>`
      : `<tr><td class="num">${x.reduction} ${esc(x.unit)}</td><td colspan="5" class="fine">${esc(x.why)}.</td></tr>`).join("")}</tbody></table></div><p class="fine">${esc(bs.assumptions)}. ${esc(bs.note)}</p></details>`;
  const batL = I ? [...P.open, ...P.groups.nopay].filter((x) => x.battery).map((x) => batT(x.battery, x.site)).join("") : "";
  // step 6b: the load match behind each assumed starter solar size
  const solL = I ? (P.sites || []).filter((x) => x.solarSizing).map((x) => { const lm = x.solarSizing, pct = (v) => Math.round(v * 100) + "%";
    return `<details><summary>Solar starter size: ${esc(x.site)} <span class="fine">· ${lm.pick.kwp} kW DC · ${esc(lm.rule)}</span></summary><div class="tablewrap"><table><thead><tr><th class="num">kW DC</th><th class="num">kWh a year</th><th class="num">of yearly use</th><th class="num">used on site</th><th class="num">last 5% step used on site</th></tr></thead><tbody>
    ${lm.rows.map((r) => `<tr${r === lm.pick ? ' class="hl"' : ""}><td class="num">${r.kwp}${r === lm.pick ? " ← starter" : ""}</td><td class="num">${Math.round(r.production).toLocaleString()}</td><td class="num">${pct(r.pctOfUse)}</td><td class="num">${pct(r.selfShare)}</td><td class="num">${pct(r.marginal)}</td></tr>`).join("")}</tbody></table></div>
    <p class="fine">Production uses the team's monthly yields on a clear-sky daily shape, so the on-site share is ASSUMED (an imported hourly production file replaces it). Roof space, shading and structure are not checked.${lm.capped ? " The largest size is the 150 kW AC micro-generation line at a 1.3 DC/AC ratio." : ""}</p></details>`; }).join("") : "";
  // step 5: what the figures rest on, the contract facts on file, and (internal) the sector checks
  const byMode = {}; (P.sites || []).forEach((x) => (byMode[x.mode.label] = byMode[x.mode.label] || []).push(x.site));
  const basis = (P.sites || []).length ? `<p class="fine"><b>Based on:</b> ${Object.entries(byMode).map(([m, ss]) => `${esc(m)} (${esc(ss.join(", "))})`).join("; ")}.${I ? (P.sites || []).flatMap((x) => x.mode.cant.map((c) => `<br>${esc(x.site)}: can't check ${esc(c.what)} yet → <b>${esc(c.doc)}</b>.`)).join("") : ""}</p>` : "";
  const cons = (P.contracts || []).length ? `<h3>What the retail contract shows</h3><ul>${P.contracts.map((c) => `<li><b>${esc(c.site)}</b>: ${[c.termEnd ? `fixed price ends ${esc(c.termEnd)}` : "end date not on file",
    c.exitFee ? `early termination fee ${money(c.exitFee.v)}${tag(c.exitFee.label)}` : c.exitTerms ? `early termination: ${esc(c.exitTerms)}` : "", c.band ? `volume band ${c.band.min ?? "—"}–${c.band.max ?? "—"}% of plan${c.band.basis ? ` (${esc(c.band.basis)})` : ""}` : "",
    c.price ? `energy price $${c.price.v.toFixed(4)}/kWh${tag(c.price.label)}` : ""].filter(Boolean).join("; ")}</li>`).join("")}</ul>` : "";
  const secs = I ? [...new Map([P.sector, ...(P.sites || []).map((x) => x.sector)].filter(Boolean).map((x) => [x.key, x])).values()] : [];
  const secL = secs.map((x) => { const ss = (P.sites || []).filter((y) => y.sector && y.sector.key === x.key).map((y) => y.site);
    return `<details><summary>Sector defaults: ${esc(x.label)} <span class="fine">${esc(ss.length ? ss.join(", ") : "customer type")} · what to check and ask for, never a number</span></summary><ul>${x.check.map((c) => `<li>${esc(c)}.</li>`).join("")}</ul><p class="fine"><b>Ask for:</b> ${esc(x.ask.join("; "))}.</p></details>`; }).join("");
  const combinedHtml = `<h3>Combined</h3><p>${esc(what)}${(P.sites || []).some((x) => !x.mode.usage) ? " for the sites with usage data" : ""}: <b>${money(t.base)}</b>${tag("CALCULATED")} a year today${t.saving > 0 ? `; <b>${money(t.after)}</b>${tag(t.label)} with groups 1 and 2, a saving of <b>${money(t.saving)}</b>${tag(t.label)} a year${t.firstYear !== null ? ` (${money(t.firstYear)}${tag(t.label)} in the first year, while earlier peaks still count in the demand ratchet)` : ""}` : ""}.</p>`;
  const evL = (P.ev || []).filter((e) => !e.error).map((e) => { const i0 = e.inputs, kv = (x) => `${Math.round(x.v)} ${esc(e.unit)}${tag(x.label)}`;
    return `<li><b>${esc(e.site)}</b>: ${i0.count} chargers × ${i0.kw} kW, ${i0.kwhDay} kWh a day, ${esc(i0.window)}, ${esc(i0.days)}.<br>${!e.demandBilled ? `The rate has no demand charge, so when the chargers run doesn't change the bill; the energy adds ${amt(e.unmanaged.cost)} a year.`
      : `Without load management: ${amt(e.unmanaged.cost)} a year more, highest demand ${kv(e.peakNow)} → ${kv(e.unmanaged.peak)}.<br>With load management: ${amt(e.managed.cost)} a year more, highest demand ${kv(e.managed.peak)}. <b>Load management is worth about ${amt(e.worth)} a year.</b>`}
      ${I ? `${e.watch ? `<br><span class="fine"><b>Watch:</b> ${esc(e.watch)}</span>` : ""}<br><span class="fine">${esc(e.note)} Load left after ${esc(e.after.length ? e.after.join(", ") : "today's bills")}.</span>` : ""}</li>`; }).join("");
  const evH = evL ? `<h3>Planned EV charging</h3><ul>${evL}</ul>` : "";
  const alts = I && P.alternatives.length ? `<p class="fine"><b>Alternatives considered:</b> ${P.alternatives.map((x) => `${esc(x.title)} (${esc(x.site)}): ${esc(x.why)}`).join("; ")}.</p>` : "";
  return `<section class="panel"><div class="dethead"><h2>The plan</h2><div class="segs small"><button data-planview="customer" aria-selected="${!I}">Customer view</button><button data-planview="internal" aria-selected="${I}">Internal view</button></div></div>
    <div class="segs small" aria-label="Customer goal">${Object.entries(Core.GOALS).map(([k, g]) => `<button data-plangoal="${k}" aria-selected="${k === GK}">${esc(g.label)}</button>`).join("")}</div>
    <p class="lead"><b>${esc((GK === "pay" ? P.verdict.text : P.goal.text).replace(/ \[(MEASURED|CALCULATED|ASSUMED)\]/g, ""))}</b></p>
    ${basis}
    ${I ? `<p><span class="pill ${CONF[P.confidence.level]}">Plan confidence ${esc(P.confidence.level)}</span>${P.confidence.docs.length ? ` <span class="fine">Raised by: ${esc(P.confidence.docs.join("; "))}.</span>` : ""}</p>` : ""}
    ${cons}
    <h3>1. Changes that cost nothing</h3><div class="tablewrap"><table><thead><tr><th>#</th><th>Change</th><th class="num">Saving /yr</th>${gth}<th>How it's paid</th></tr></thead><tbody>${g1 || none(gcol ? 5 : 4)}</tbody></table></div>
    <h3>2. Equipment that pays for itself</h3><div class="tablewrap"><table><thead><tr><th>#</th><th>Equipment</th><th class="num">Saving /yr</th><th class="num">Installed cost</th>${gth}<th class="num">Payback</th><th>How it's paid</th></tr></thead><tbody>${g2 || none(gcol ? 7 : 6)}</tbody></table></div>
    <h3>3. Equipment that doesn't pay</h3>${g3 ? `<ul>${g3}</ul>` : `<p class="fine">None.</p>`}
    ${evH}
    ${["contract", "nodata"].includes(P.verdict.kind) ? "" : combinedHtml}
    <p class="fine">Each measure is counted on what the ones before it leave, so the lines add up to the total and nothing is counted twice.${P.next.length || P.goal.needs.length ? ` <b>Next step:</b> ${esc([...P.next, ...P.goal.needs].join("; "))}.` : ""}</p>
    ${I ? P.combined.map((c) => `<p class="fine">${esc(c.site)}: measures on their own ${money(c.sumStandalone)}/yr, combined ${money(c.saving)}/yr, overlap removed ${money(c.overlap)}/yr.${c.error ? " " + esc(c.error) : ""}</p>`).join("") : ""}
    ${openL}${fieldL}${batL}${solL}${alts}${secL}${cov}
    <p class="fine">MEASURED = read from a customer or supplier document · CALCULATED = worked out from measured inputs and the verified tariff · ASSUMED = rests on a team default or assumed input. ${I ? esc(`Rules: pays = payback within ${P.rules.paysYears} years (after the tax credit and CCA where modelled) and within the equipment life; under $${P.rules.minAnnual}/yr is not worth acting on. ${P.rules.src}.`) : ""}</p></section>`;
}
function vStrategy() {
  const p = project(); if (!p) return "";
  if (!p.sites.some((s) => s.files.length) && p.sites.some((s) => Object.keys(s.contractInfo || {}).length)) { // step 5: contract only → the plan says what the contract shows and asks for the HUF
    const res = runAnalysis(), g = st.planGoal || Core.profileOf(p).goal || "pay";
    return planPanel(Core.plan(res, p, { goal: g })) + `<div class="panel"><p>Upload each site's Historical Usage File on the Setup &amp; data tab to calculate savings.</p><button class="primary" data-act="tab" data-tab="setup">Go to Setup &amp; data</button></div>`; }
  if (!p.sites.some((s) => s.files.length)) return `<div class="panel"><h2>No usage data yet</h2><p>Add a site and upload its Historical Usage File on the Setup &amp; data tab.</p><button class="primary" data-act="tab" data-tab="setup">Go to Setup &amp; data</button></div>`;
  const res = runAnalysis(), D = v2Data(res, p), prof = Core.profileOf(p), si = Math.min(st.siteSel, res.sites.length - 1);
  const rk = st.v2rank || prof.priority, R = Core.rankOpps(res, rk, p);
  const allGaps = [...D.pg, ...D.gaps.flat()], req = allGaps.filter((g) => g.need === "required").length;
  const lab = (c) => c === "VERIFIED" ? `<span class="pill good">VERIFIED</span>` : c === "ESTIMATED" ? `<span class="pill warn">ESTIMATED</span>` : c === "INVESTIGATION REQUIRED" ? `<span class="pill muted">INVESTIGATE</span>` : esc(c || "—");
  const segs = `<div class="segs">${res.sites.map((s, i) => `<button data-site="${i}" aria-selected="${i === si}">${esc(s.site.name)}</button>`).join("")}</div>`;
  const unknownProf = ["ownership", "taxStatus", "capital"].filter((k) => prof[k] === "unknown").length;
  const field = (f) => { if (f.when && !f.when(prof)) return ""; const v = prof[f.k];
    if (f.opts) return `<label>${esc(f.label)}<select data-v2p="${f.k}">${f.opts.map(([k, l]) => `<option value="${k}"${v === k ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
    return `<label>${esc(f.label)}<input data-v2p="${f.k}" ${f.num ? 'inputmode="decimal"' : ""} value="${esc(v ?? "")}"></label>`; };
  const S0 = D.str.strategies;
  const stratRow = (x) => `<tr class="${x.id === "combined" ? "best" : ""}"><td><b>${esc(x.name)}</b></td>
    <td class="num">${x.unavailable ? "—" : x.annual === null ? "—" : money(x.annual)}</td>
    <td class="num">${!x.cost ? "—" : x.cost.unknown && x.cost.unknown.length ? `${x.cost.known ? money(x.cost.known) + " + " : ""}<span class="fine">to quote</span>` : money(x.cost.known)}</td>
    <td class="num">${x.payback ? x.payback.toFixed(1) + " yr" : "—"}</td><td>${x.unavailable ? `<span class="pill muted">NOT BUILT</span>` : lab(x.conf)}</td>
    <td class="fine">${esc(x.included.join("; ") || "—")}${x.overlap > 1 ? `<br>Overlap removed: ${money(x.overlap)}/yr` : ""}<br>${esc(x.note)}</td></tr>`;
  const cards = D.cards[si] || [];
  const tile = (c) => `<div class="sc" style="--sc:${SC_COL[c.status]}"><div class="row gap"><b>${esc(c.name)}</b><span class="st">${esc(Core.SCORE_STATUS[c.status])}</span></div>
    <p>${esc(c.evidence)}</p>${c.potential ? `<p><b>${money(c.potential)}/yr</b> <span class="fine">possible</span></p>` : ""}<p class="fine"><b>Next:</b> ${esc(c.action)} · Confidence: ${esc(c.confidence)}</p>
    <details><summary class="fine">How this is rated</summary><p class="fine">${esc(c.criteria)} ${esc(SC_FAM[c.family])}.</p></details></div>`;
  const stk = D.str.stacks[si] || { steps: [] };
  const stackTbl = stk.error ? `<p class="empty">${esc(stk.error)}</p>` : stk.steps.length ? `<div class="tablewrap"><table><thead><tr><th>Step</th><th>Measure</th><th class="num">On its own</th><th class="num">Added in this combination</th><th class="num">Overlap removed</th><th class="num">Running total</th><th class="num">Cost</th><th>Confidence</th></tr></thead><tbody>
    ${stk.steps.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.title)}${x.demandNotCounted !== null && Math.abs(x.demandNotCounted) > 1 ? `<br><span class="fine">Modelled demand change ${money(x.demandNotCounted)}/yr not counted; export credit ${money(x.exportCredit)}/yr included.</span>` : ""}</td><td class="num">${money(x.standalone)}</td><td class="num">${money(x.incremental)}</td><td class="num">${money(x.overlap)}</td><td class="num">${money(x.cumulative)}</td><td class="num">${x.cost ? money(x.cost) : "—"}</td><td>${lab(x.conf)}</td></tr>`).join("")}
    <tr class="tot"><td></td><td>Combined</td><td class="num">${money(stk.sumStandalone)}</td><td class="num">${money(stk.total)}</td><td class="num">${money(stk.overlap)}</td><td class="num">${money(stk.total)}</td><td></td><td></td></tr></tbody></table></div>`
    : `<p class="empty">No measure with a positive, quantified value to combine for this site.</p>`;
  const W = R.weights, dimH = Object.keys(W);
  const rankTbl = `<div class="tablewrap"><table><thead><tr><th>#</th><th>Opportunity</th><th class="num">Net /yr</th><th class="num">Cost</th><th class="num">Payback</th>${dimH.map((k) => `<th class="num">${k[0].toUpperCase() + k.slice(1)}<br><span class="fine">×${W[k].toFixed(2)}</span></th>`).join("")}<th class="num">Score</th><th>Flags</th></tr></thead><tbody>
    ${R.rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.title)}<br><span class="fine">${esc(r.site)} · ${esc(r.category)} · ${esc(r.conf)} · was ${esc(r.oldPriority || "—")}</span></td><td class="num">${money(r.net)}</td><td class="num">${r.cost ? money(r.cost) : "—"}</td><td class="num">${r.payback ? r.payback.toFixed(1) + " yr" : "—"}</td>${dimH.map((k) => `<td class="num">${Math.round(r.scores[k])}</td>`).join("")}<td class="num"><b>${r.score.toFixed(0)}</b></td><td class="fine">${esc(r.flags.join("; "))}</td></tr>`).join("")}</tbody></table></div>`;
  const NEED = { required: "bad", recommended: "warn", optional: "muted" };
  const gapTbl = allGaps.length ? `<div class="tablewrap"><table><thead><tr><th>Need</th><th>Item</th><th>For</th><th>Why</th><th>Calculations that depend on it</th><th>Without it</th><th>From</th></tr></thead><tbody>
    ${allGaps.sort((a, b) => ["required", "recommended", "optional"].indexOf(a.need) - ["required", "recommended", "optional"].indexOf(b.need)).map((g) => `<tr><td><span class="pill ${NEED[g.need]}">${g.need.toUpperCase()}</span>${g.status === "partial" ? ` <span class="chip">partly held</span>` : ""}</td><td>${esc(g.item)}</td><td>${esc(g.site)}</td><td class="fine">${esc(g.why)}</td><td class="fine">${esc(g.feeds.join(", "))}</td><td class="fine">${esc(g.without)}</td><td class="fine">${esc(g.from)}</td></tr>`).join("")}</tbody></table></div>` : `<p>Nothing outstanding.</p>`;
  const mail = Core.requestEmail(p, allGaps, st.branding && st.branding.preparedBy ? `${st.branding.preparedBy}, ${st.branding.name || "Solar YYC"}` : (st.branding && st.branding.name) || "Solar YYC");
  return `<section class="panel"><div class="dethead"><h2>Strategy</h2><span class="pill muted">v2.0 preview</span></div>
    <p class="lead">One page that answers: what is this customer's site health, what should they do first, what do the measures add up to without double counting, and what do we still need. Every figure comes from the same engine as the Dashboard; nothing here is new money.</p></section>
  ${planPanel((() => { const g = st.planGoal || prof.goal || "pay"; if (D.plan.goal.key === g) return D.plan; D.plans = D.plans || {}; return D.plans[g] || (D.plans[g] = Core.plan(res, p, { goal: g })); })())}
  <section class="panel"><details${unknownProf ? " open" : ""}><summary>Customer profile ${unknownProf ? `<span class="pill warn">${unknownProf} not known yet</span>` : `<span class="pill good">filled in</span>`}</summary>
    <p class="fine">Used to rank options and decide what to ask for. Stored with the project.</p>
    <div class="formgrid">${Core.PROFILE_FIELDS.map(field).join("")}</div><button class="primary" data-v2="saveprof">Save profile</button></details></section>
  <section class="panel"><h2>Compare strategies</h2><div class="tablewrap"><table><thead><tr><th>Strategy</th><th class="num">Savings /yr</th><th class="num">Investment</th><th class="num">Simple payback</th><th>Confidence</th><th>What's in it</th></tr></thead><tbody>${S0.map(stratRow).join("")}</tbody></table></div>
    <p class="fine">Savings are yearly bill savings at today's rates, before financing and tax effects. Simple payback = known investment ÷ savings, shown only when every equipment cost is known. ${req ? `<b>${req} required item(s) still missing</b> (below): until they arrive these are estimates.` : ""}</p></section>
  <section class="panel"><h2>Site health check</h2>${segs}<div class="sc-grid">${cards.map(tile).join("")}</div>
    <p class="fine">Grey means we do not have the data to judge, never that the site is doing badly. Cost areas: red = costing money now. Opportunities: green = promising. Readiness: green = ready.</p></section>
  <section class="panel"><h2>Measures combined without double counting — ${esc(res.sites[si].site.name)}</h2>${stackTbl}
    ${(stk.excluded || []).length ? `<p class="fine"><b>Not in the combination:</b> ${stk.excluded.map((x) => `${esc(x.title)} (${esc(x.reason)})`).join("; ")}.</p>` : ""}<p class="fine">${esc(stk.note || "")}</p></section>
  <section class="panel"><h2>Ranked opportunities</h2><div class="segs small">${Object.entries(Core.RANK_PROFILES).map(([k, v]) => `<button data-v2rank="${k}" aria-selected="${k === R.profile}">${esc(v.label)}</button>`).join("")}</div>
    ${rankTbl}<details><summary class="fine">How each column is scored</summary><ul class="fine">${Object.entries(R.dims).map(([k, v]) => `<li><b>${esc(k)}</b>: ${esc(v)}</li>`).join("")}<li>Score = Σ weight × column. A measure that loses money scores 0; a payback longer than the lease halves the score.</li></ul></details></section>
  <section class="panel"><h2>What we still need</h2>${gapTbl}
    ${mail ? `<details><summary>Request email — draft, review before sending</summary><textarea readonly rows="18" id="v2mail">${esc(mail)}</textarea><div class="row gap"><button class="small" data-v2="copymail">Copy to clipboard</button><span class="fine">The analyzer never sends email.</span></div></details>` : ""}</section>`;
}
document.addEventListener("click", async (e) => {
  const r = e.target.closest("[data-v2rank]"); if (r) { st.v2rank = r.dataset.v2rank; render(); return; }
  const pv = e.target.closest("[data-planview]"); if (pv) { st.planView = pv.dataset.planview; render(); return; }
  const pgl = e.target.closest("[data-plangoal]"); if (pgl) { st.planGoal = pgl.dataset.plangoal; render(); return; }
  const b = e.target.closest("[data-v2]"); if (!b) return; const p = project(); if (!p) return;
  if (b.dataset.v2 === "saveprof") {
    const pr = { ...(p.profile || {}) };
    $$("[data-v2p]").forEach((el) => { const f = Core.PROFILE_FIELDS.find((x) => x.k === el.dataset.v2p); pr[f.k] = f.num ? optNum(el.value) : el.value.trim(); });
    p.profile = pr; st.v2rank = null; await saveProject(p); render(); toast("Customer profile saved.");
  }
  if (b.dataset.v2 === "copymail") { const t = $("#v2mail"); try { await navigator.clipboard.writeText(t.value); toast("Draft copied."); } catch (err) { t.select(); toast("Select-all done: press Ctrl/Cmd+C to copy."); } }
});

/* ---------------------------------------------------------------- events */
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act],[data-tab],[data-sort],[data-opp],[data-site],[data-stab]"); if (!b) return;
  const p = project();
  if (b.dataset.tab && b.closest(".tabs, .panel")) { st.tab = b.dataset.tab; render(); return; }
  if (b.dataset.sort) { st.sort = { k: b.dataset.sort, dir: st.sort.k === b.dataset.sort ? -st.sort.dir : -1 }; render(); return; }
  if (b.dataset.opp) { st.oppSel = b.dataset.opp; render(); $(".detail")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (b.dataset.site !== undefined && b.closest(".segs")) { st.siteSel = +b.dataset.site; render(); return; }
  if (b.dataset.stab) { st.siteTab = b.dataset.stab; render(); return; }
  const a = b.dataset.act, id = b.dataset.id;
  if (a && await teamAct(a, b, id)) return;
  if (a && await extAct(a, b, id)) return;
  if (a === "open") { await openProject(id); }
  else if (a === "demo") { b.disabled = true; b.textContent = "Building synthetic data…"; setTimeout(async () => { const d = await createDemo(); st.cur = d.id; st.tab = "dashboard"; st.res = null; render(); toast("Synthetic demo project loaded."); }, 20); }
  else if (a === "askdel") { st.pending.del = id; render(); }
  else if (a === "canceldel") { st.pending.del = null; st.pending.delsite = null; render(); }
  else if (a === "del") { try { await DB.del(id); } catch (e) { toast("Not deleted: " + dbErrText(e), "bad"); return; } st.projects = st.projects.filter((x) => x.id !== id); if (st.cur === id) st.cur = null; st.pending.del = null; render(); toast("Project deleted."); }
  else if (a === "editsite") { st.editSite = st.editSite === id ? null : id; st.pending.upload = null; render(); }
  else if (a === "askdelsite") { st.pending.delsite = id; render(); }
  else if (a === "delsite") { p.sites = p.sites.filter((s) => s.id !== id); st.pending.delsite = null; await saveProject(p); render(); toast("Site deleted."); }
  else if (a === "rmfile") { const s = p.sites.find((x) => x.id === b.dataset.site); s.files = s.files.filter((f) => f.id !== id); await saveProject(p); render(); }
  else if (a === "rminv") { const s = p.sites.find((x) => x.id === b.dataset.site); s.invoices = s.invoices.filter((f) => f.id !== id); await saveProject(p); render(); }
  else if (a === "cancelupload") { st.pending.upload = null; render(); }
  else if (a === "remap") { const u = st.pending.upload; u.mapping = Object.fromEntries($$("[data-map]").map((s) => [s.dataset.map, s.value])); try { u.res = Core.importRows(u.tables, { conv: $("#up_conv").value, label: $("#up_label").value, mapping: u.mapping }); u.error = null; } catch (err) { u.error = err.message; } render(); }
  else if (a === "savefile") {
    const u = st.pending.upload; const s = p.sites.find((x) => x.id === u.siteId); s.files.push(fileFrom(u.name, u.res));
    const filled = [];
    const H0 = u.res.huf ? u.res.huf.header : null;
    const fileSite = u.res.siteIds.length === 1 ? u.res.siteIds[0] : H0 && H0.site ? H0.site : "";
    if (!s.siteCode && fileSite) { s.siteCode = fileSite; filled.push("Site ID"); }
    const fileMeters = u.res.meterIds && u.res.meterIds.length ? u.res.meterIds
      : u.res.huf ? [...new Set(u.res.huf.usage.map((x) => String(x.meter || "").replace(/^0+/, "")).filter(Boolean))] : [];
    if (!s.meterId && fileMeters.length === 1) { s.meterId = (u.res.meterIds && u.res.meterIds.length === 1) ? u.res.meterIds[0] : fileMeters[0]; filled.push("Meter ID"); }
    else if (!s.meterId && fileMeters.length > 1) filled.push(`nothing for Meter ID — the file shows a meter change (${fileMeters.join(" → ")}); choose the meter in the site settings`);
    if (H0) s.hufHeader = { file: u.name, site: H0.site, sender: H0.sender, rate: H0.rate, profile: H0.profile, start: H0.start, end: H0.end, created: H0.created,
      meterType: (u.res.meta || {})["Meter type"] || "", meters: fileMeters.join(", ") };
    const snd = u.res.huf && u.res.huf.header.sender;
    if (snd) { const known = (st.senderWsp || {})[snd];
      if (known && known !== s.wsp) toast(`Check the Wire Service Provider: this HUF has distributor ID ${snd}, which belongs to ${known}, but this site is set to ${s.wsp}.`, "bad");
      else if (!known) { st.senderWsp = { ...(st.senderWsp || {}), [snd]: s.wsp }; DB.setMeta("senderWsp", st.senderWsp).catch(() => {}); } }
    const hr = u.res.huf && u.res.huf.header.rate;
    if (hr && !s.rate) {
      const code = hr.toUpperCase(), PV = Core.provOf(s.wsp);
      const mapped = s.wsp === "ENMAX Power" ? (Core.SUPPORTED.includes(code) ? code : null) : PV ? PV.rateAlias(hr) : hr;
      if (mapped) { s.rate = mapped; s.rateSource = "huf"; filled.push(`rate code ${mapped}${mapped !== hr ? ` (file shows ${hr})` : ""} — from the HUF, confirm on an invoice`); }
    }
    st.pending.upload = null; await saveProject(p); render(); toast("File saved to the site." + (filled.length ? " Filled in: " + filled.join(", ") + "." : ""));
  }
  else if (a === "addline") { st.pending.invLines = [...readInvLines().filter(Boolean), { name: "", amount: "", category: "distribution" }]; st.pending.invSite = $("#invform").dataset.site; const keep = Object.fromEntries($$("#invform input:not([data-li]), #invform select:not([data-li])").map((el) => [el.id, el.type === "checkbox" ? el.checked : el.value])); render(); Object.entries(keep).forEach(([k, v]) => { const el = document.getElementById(k); if (el) { if (el.type === "checkbox") el.checked = v; else el.value = v; } }); }
  else if (a === "rmline") { const L = readInvLines().filter(Boolean); L.splice(+b.dataset.k, 1); st.pending.invLines = L.length ? L : null; st.pending.invSite = $("#invform").dataset.site; render(); }
  else if (a === "exp_pc" || a === "exp_pi") { const d = planReportDoc(a === "exp_pi" ? "internal" : "customer"); if (!d) toast("No plan yet: add usage data first.", "bad"); else saveFile(`${safeName(p.name)}_${a === "exp_pi" ? "INTERNAL_" : ""}electricity_cost_plan.html`, d); }
  else if (a === "exp_b") saveFile(`${safeName(p.name)}_electricity_cost_proposal.html`, proposalDoc("Electricity Cost Reduction Proposal — " + p.name, proposalBody(runAnalysis())));
  else if (a === "exp_a") saveFile(`${safeName(p.name)}_technical_analysis.html`, reportDoc("Technical Energy Analysis — " + p.name, technicalReportBody(runAnalysis())));
  else if (a === "exp_c") saveFile(`${safeName(p.name)}_calculation_workbook.xlsx`, workbook(runAnalysis()));
  else if (a === "exp_p") saveFile(`${safeName(p.name)}_project.json`, JSON.stringify(p));
  else if (a === "approve" || a === "reject") {
    const c = st.tariffChanges.find((x) => x.id === id); const rv = ($("#rv_" + id) || {}).value || "";
    if (a === "approve" && !rv.trim()) return toast("Enter the reviewer's name to approve.", "bad");
    c.status = a === "approve" ? "approved" : "rejected"; c.reviewer = rv.trim(); if (a === "approve") applyTariffChange(c);
    await DB.setMeta("tariffChanges", st.tariffChanges); st.res = null; render(); toast(a === "approve" ? "Approved — new version in effect from " + c.start + "." : "Rejected.");
  }
});
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.opp) e.target.click(); });
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => render());
new MutationObserver(() => render()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

/* ---------------------------------------------------------------- boot */
(async function boot() {
  Core.init(TARIFF_DATA);
  $("#main").innerHTML = `<div class="panel"><h2>Connecting to the team workspace…</h2></div>`;
  await DB.open();
  setPrivacy();
  st.projects = (await DB.all()) || [];
  st.tariffChanges = (await DB.getMeta("tariffChanges")) || [];
  st.tariffChanges.filter((c) => c.status === "approved").forEach(applyTariffChange);
  st.branding = (await DB.getMeta("branding")) || st.branding;
  await extBoot();
  if (Shared.on && !st.reviewer && Shared.myName) st.reviewer = Shared.myName;
  await loadLocalLeftovers();
  if (!st.projects.length && !Shared.on) { $("#main").innerHTML = `<div class="panel"><h2>Preparing the synthetic demo project…</h2><p class="fine">No customer data is used.</p></div>`; await new Promise((r) => setTimeout(r, 20)); await createDemo(); }
  const first = st.projects.slice().sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || "")))[0];
  if (first) await openProject(first.id); else { st.tab = "projects"; render(); }
  startSync();
  try { downloads = await window.claude?.use?.("downloads"); } catch (e) { downloads = null; }
  if (st.tab === "reports") render();
})();


