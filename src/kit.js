
/* Solar YYC Energy Analyzer — self-contained toolkit: SVG charts, XLSX writer and XLSX reader (no external libraries). */
(function (root) {
"use strict";
const K = {};
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ------------------------------------------------------------------ SVG charts
 * spec: { kind: "bar" | "line" | "hbar", labels: [], series: [{ name, values, color, kind?: "bar"|"line", dash?, stack?, fill? }],
 *         title?, unit?, stacked?, height?, colors?: { ink, muted, grid, bg } }  →  SVG string (width 100%, responsive). */
function niceTicks(min, max, n = 5) {
  if (!isFinite(min) || !isFinite(max)) return [0, 1];
  if (min === max) { max = min + 1; }
  const span = max - min, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) || 10 * mag;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step; const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}
const fmtTick = (v) => { const a = Math.abs(v); return a >= 1e6 ? (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + "M" : a >= 1e3 ? (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "k" : String(+v.toFixed(2)); };
K.chart = function (spec) {
  const W = 640, H = spec.height || 300, C = spec.colors || {};
  const ink = C.ink || "var(--ink)", muted = C.muted || "var(--muted)", grid = C.grid || "var(--line)";
  const series = spec.series.filter((s) => s.values && s.values.some((v) => v !== null && v !== undefined && !isNaN(v)));
  const labels = spec.labels || [];
  const titleH = spec.title ? 22 : 0, legH = series.length > 1 || spec.legend ? 20 : 0;
  const hbar = spec.kind === "hbar";
  const longest = hbar ? Math.max(...labels.map((l) => String(l).length), 4) : 0;
  const padL = hbar ? Math.min(220, 12 + longest * 6.2) : 52, padR = 14, padT = 8 + titleH + legH, padB = hbar ? 24 : 46;
  const pw = W - padL - padR, ph = H - padT - padB;
  let lo = 0, hi = 0;
  const stacked = !!spec.stacked;
  if (stacked) labels.forEach((_, i) => { let p = 0, n = 0; series.forEach((s) => { const v = s.values[i] || 0; if (v >= 0) p += v; else n += v; }); hi = Math.max(hi, p); lo = Math.min(lo, n); });
  else series.forEach((s) => s.values.forEach((v) => { if (v !== null && v !== undefined && !isNaN(v)) { hi = Math.max(hi, v); lo = Math.min(lo, v); } }));
  if (spec.min !== undefined) lo = spec.min;
  const ticks = niceTicks(lo, hi * 1.04 || 1); const t0 = ticks[0], t1 = ticks[ticks.length - 1];
  const out = [];
  out.push(`<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(spec.title || "chart")}" style="display:block;max-width:100%;height:auto;font-family:inherit">`);
  if (spec.title) out.push(`<text x="0" y="15" font-size="13" font-weight="600" fill="${ink}">${esc(spec.title)}</text>`);
  if (legH) { let x = 0; series.forEach((s) => { const w = 18 + String(s.name).length * 6.3 + 14;
    out.push(`<g transform="translate(${x},${titleH + 6})">${s.kind === "line" || spec.kind === "line" && s.kind !== "bar" ? `<line x1="0" y1="6" x2="12" y2="6" stroke="${s.color}" stroke-width="2.5" ${s.dash ? 'stroke-dasharray="4 3"' : ""}/>` : `<rect width="12" height="12" rx="2" fill="${s.color}"/>`}<text x="17" y="10.5" font-size="11" fill="${muted}">${esc(s.name)}</text></g>`); x += w; }); }
  if (hbar) {
    const sc = (v) => padL + (v - t0) / (t1 - t0) * pw; const bh = ph / Math.max(labels.length, 1);
    ticks.forEach((t) => out.push(`<line x1="${sc(t)}" y1="${padT}" x2="${sc(t)}" y2="${padT + ph}" stroke="${grid}" stroke-width="1"/><text x="${sc(t)}" y="${H - 8}" font-size="10" text-anchor="middle" fill="${muted}">${esc((spec.prefix || "") + fmtTick(t))}</text>`));
    labels.forEach((l, i) => {
      const y = padT + i * bh; out.push(`<text x="${padL - 6}" y="${y + bh / 2 + 4}" font-size="11" text-anchor="end" fill="${ink}">${esc(l)}</text>`);
      series.forEach((s, k) => { const v = s.values[i]; if (v === null || v === undefined) return; const x0 = sc(Math.min(0, v)), x1 = sc(Math.max(0, v)); const h = bh * 0.7 / series.length;
        out.push(`<rect x="${x0}" y="${y + bh * 0.15 + k * h}" width="${Math.max(x1 - x0, 0.5)}" height="${h}" rx="2" fill="${(s.colors && s.colors[i]) || s.color}"><title>${esc(l)}: ${esc((spec.prefix || "") + Number(v).toLocaleString("en-CA", { maximumFractionDigits: 0 }))}${esc(spec.unit ? " " + spec.unit : "")}</title></rect>`); });
    });
    out.push(`</svg>`); return out.join("");
  }
  const sy = (v) => padT + ph - (v - t0) / (t1 - t0) * ph; const n = Math.max(labels.length, 1); const bw = pw / n;
  ticks.forEach((t) => out.push(`<line x1="${padL}" y1="${sy(t)}" x2="${padL + pw}" y2="${sy(t)}" stroke="${grid}" stroke-width="1"/><text x="${padL - 6}" y="${sy(t) + 3.5}" font-size="10" text-anchor="end" fill="${muted}">${esc((spec.prefix || "") + fmtTick(t))}</text>`));
  if (spec.unit) out.push(`<text x="${padL}" y="${padT - 4}" font-size="10" fill="${muted}">${esc(spec.unit)}</text>`);
  const every = Math.ceil(n / Math.max(1, Math.floor(pw / 46)));
  labels.forEach((l, i) => { if (i % every) return; const x = padL + bw * (i + 0.5);
    out.push(`<text x="${x}" y="${padT + ph + 14}" font-size="10" text-anchor="end" fill="${muted}" transform="rotate(-35 ${x} ${padT + ph + 14})">${esc(l)}</text>`); });
  const bars = series.filter((s) => (s.kind || (spec.kind === "line" ? "line" : "bar")) === "bar"), lines = series.filter((s) => (s.kind || (spec.kind === "line" ? "line" : "bar")) === "line");
  const pos = new Array(n).fill(0), neg = new Array(n).fill(0);
  bars.forEach((s, k) => s.values.forEach((v, i) => {
    if (v === null || v === undefined || isNaN(v)) return;
    let y0, y1, x, w;
    if (stacked) { w = bw * 0.7; x = padL + bw * i + bw * 0.15; if (v >= 0) { y0 = pos[i]; y1 = pos[i] + v; pos[i] = y1; } else { y0 = neg[i]; y1 = neg[i] + v; neg[i] = y1; } }
    else { w = bw * 0.75 / bars.length; x = padL + bw * i + bw * 0.125 + k * w; y0 = 0; y1 = v; }
    const top = sy(Math.max(y0, y1)), bot = sy(Math.min(y0, y1));
    out.push(`<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${Math.max(w - 1, 0.8).toFixed(1)}" height="${Math.max(bot - top, 0.5).toFixed(1)}" fill="${s.color}"><title>${esc(labels[i])} · ${esc(s.name)}: ${esc((spec.prefix || "") + Number(v).toLocaleString("en-CA", { maximumFractionDigits: 1 }))}${esc(spec.unit ? " " + spec.unit : "")}</title></rect>`);
  }));
  lines.forEach((s) => {
    const pts = s.values.map((v, i) => v === null || v === undefined || isNaN(v) ? null : [padL + bw * (i + 0.5), sy(v)]);
    let d = ""; pts.forEach((p, i) => { if (!p) return; d += (i && pts[i - 1] ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); });
    if (s.fill) { const f = pts.filter(Boolean); if (f.length) out.push(`<path d="${d}L${f[f.length - 1][0].toFixed(1)} ${sy(Math.max(t0, 0))}L${f[0][0].toFixed(1)} ${sy(Math.max(t0, 0))}Z" fill="${s.fill}" stroke="none"/>`); }
    out.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width || 2}" ${s.dash ? 'stroke-dasharray="5 4"' : ""} stroke-linejoin="round"/>`);
    if (!s.noDots && pts.length <= 60) pts.forEach((p, i) => { if (p) out.push(`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6" fill="${s.color}"><title>${esc(labels[i])} · ${esc(s.name)}: ${esc((spec.prefix || "") + Number(s.values[i]).toLocaleString("en-CA", { maximumFractionDigits: 1 }))}${esc(spec.unit ? " " + spec.unit : "")}</title></circle>`); });
  });
  out.push(`<line x1="${padL}" y1="${sy(Math.max(t0, Math.min(0, t1)))}" x2="${padL + pw}" y2="${sy(Math.max(t0, Math.min(0, t1)))}" stroke="${muted}" stroke-width="1"/>`);
  out.push(`</svg>`);
  return out.join("");
};

/* ------------------------------------------------------------------ ZIP (store) + XLSX writer */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
const enc = (s) => new TextEncoder().encode(s);
function zipStore(files) { // files: [{name, data: Uint8Array}]
  const parts = [], central = []; let off = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const f of files) {
    const nm = enc(f.name), crc = crc32(f.data), sz = f.data.length;
    const lh = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0)]);
    parts.push(lh, nm, f.data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), nm);
    off += lh.length + nm.length + sz;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cdSize), ...u32(off), ...u16(0)]);
  const all = [...parts, ...central, eocd]; const total = all.reduce((a, b) => a + b.length, 0); const out = new Uint8Array(total); let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
const xesc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
function colName(i) { let s = ""; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
K.colName = colName;
/** sheets: [{name, rows: [[cell]], cols?: [width]}]; cell = number | string | null | {f: "A1*2", v: cached number} | {v, bold:true}. */
K.xlsx = function (sheets) {
  const names = []; const files = [];
  const clean = (n) => { let s = String(n).replace(/[\[\]:*?/\\]/g, "_").slice(0, 31) || "Sheet"; let k = 2; while (names.includes(s)) s = s.slice(0, 28) + "_" + k++; names.push(s); return s; };
  const sheetXml = (sh) => {
    const rows = sh.rows || []; const out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'];
    if (sh.cols && sh.cols.length) out.push("<cols>" + sh.cols.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols>");
    out.push("<sheetData>");
    rows.forEach((r, ri) => {
      if (!r || !r.length) { out.push(`<row r="${ri + 1}"/>`); return; }
      out.push(`<row r="${ri + 1}">`);
      r.forEach((c, ci) => {
        if (c === null || c === undefined || c === "") return;
        const ref = colName(ci) + (ri + 1);
        const style = typeof c === "object" && c.s != null ? ` s="${c.s}"` : typeof c === "object" && c.bold ? ' s="1"' : (ri === 0 && sh.header !== false ? ' s="1"' : "");
        if (typeof c === "object" && c.f !== undefined) { const v = c.v; out.push(`<c r="${ref}"${style}><f>${xesc(c.f)}</f>${typeof v === "number" && isFinite(v) ? `<v>${v}</v>` : ""}</c>`); return; }
        const v = typeof c === "object" ? c.v : c;
        if (typeof v === "number") { if (isFinite(v)) out.push(`<c r="${ref}"${style}><v>${v}</v></c>`); }
        else if (typeof v === "boolean") out.push(`<c r="${ref}" t="b"${style}><v>${v ? 1 : 0}</v></c>`);
        else out.push(`<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xesc(v)}</t></is></c>`);
      });
      out.push("</row>");
    });
    out.push("</sheetData></worksheet>");
    return out.join("");
  };
  const sh = sheets.map((s) => ({ ...s, name: clean(s.name) }));
  files.push({ name: "[Content_Types].xml", data: enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sh.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") + "</Types>") });
  files.push({ name: "_rels/.rels", data: enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') });
  files.push({ name: "xl/workbook.xml", data: enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    sh.map((s, i) => `<sheet name="${xesc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + '</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>') }); // Excel requires <sheets> before <calcPr>
  files.push({ name: "xl/_rels/workbook.xml.rels", data: enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sh.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
    `<Relationship Id="rId${sh.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) });
  files.push({ name: "xl/styles.xml", data: enc('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="6"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0"/><numFmt numFmtId="165" formatCode="#,##0"/><numFmt numFmtId="166" formatCode="0.0%"/><numFmt numFmtId="167" formatCode="&quot;$&quot;0.0000"/><numFmt numFmtId="168" formatCode="0.00"/><numFmt numFmtId="169" formatCode="&quot;$&quot;#,##0.00"/></numFmts><fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF0000FF"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF008000"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF666666"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="19"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="168" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="165" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="166" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="167" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="169" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="165" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/><xf numFmtId="168" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>') });
  sh.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc(sheetXml(s)) }));
  return zipStore(files);
};

/* ------------------------------------------------------------------ XLSX reader (for HUF uploads) */
const dec = (b) => new TextDecoder("utf-8").decode(b);
async function inflateRaw(data) {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function unzip(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf); const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = -1; for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("Not a valid .xlsx file (zip directory not found). Save the file as CSV and upload that instead.");
  const count = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const out = new Map();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), loff = dv.getUint32(p + 42, true);
    const name = dec(b.subarray(p + 46, p + 46 + nlen));
    out.set(name, { method, csize, loff }); p += 46 + nlen + xlen + clen;
  }
  const read = async (name) => {
    const f = out.get(name); if (!f) return null;
    const ln = dv.getUint16(f.loff + 26, true), lx = dv.getUint16(f.loff + 28, true); const start = f.loff + 30 + ln + lx;
    const raw = b.subarray(start, start + f.csize);
    if (f.method === 0) return dec(raw); if (f.method === 8) return dec(await inflateRaw(raw));
    throw new Error(`Unsupported compression in .xlsx (${f.method}).`);
  };
  return { names: [...out.keys()], read };
}
const unx = (s) => s.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-f]+|#\d+);/gi, (m, g) => g === "amp" ? "&" : g === "lt" ? "<" : g === "gt" ? ">" : g === "quot" ? '"' : g === "apos" ? "'" : g[1] === "x" || g[1] === "X" ? String.fromCodePoint(parseInt(g.slice(2), 16)) : String.fromCodePoint(+g.slice(1)));
const tText = (frag) => { let s = ""; frag.replace(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\s*\/>/g, (m, t) => { s += t ? unx(t) : ""; return m; }); return s; };
function colIndex(ref) { const m = /^([A-Z]+)/.exec(ref); let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; }
/** Read an .xlsx (ArrayBuffer/Uint8Array) → [{name, rows: [[value]]}]; numbers stay numbers (dates as Excel serials). */
K.readXlsx = async function (buf) {
  const z = await unzip(buf);
  const wb = await z.read("xl/workbook.xml"); if (!wb) throw new Error("Not an Excel workbook (xl/workbook.xml missing).");
  const rels = (await z.read("xl/_rels/workbook.xml.rels")) || "";
  const relMap = new Map(); rels.replace(/<Relationship\b([^>]*)\/?>/g, (m, a) => { const id = /Id="([^"]+)"/.exec(a), tg = /Target="([^"]+)"/.exec(a); if (id && tg) relMap.set(id[1], tg[1]); return m; });
  const ssXml = (await z.read("xl/sharedStrings.xml")) || ""; const ss = [];
  ssXml.replace(/<si>([\s\S]*?)<\/si>/g, (m, si) => { ss.push(tText(si)); return m; });
  const sheets = [];
  const list = []; wb.replace(/<sheet\b([^>]*)\/?>/g, (m, a) => { const nm = /name="([^"]*)"/.exec(a), rid = /r:id="([^"]+)"/.exec(a); list.push({ name: nm ? unx(nm[1]) : "Sheet", rid: rid ? rid[1] : null }); return m; });
  for (const s of list) {
    let tg = relMap.get(s.rid) || ""; tg = tg.replace(/^\//, ""); if (!tg.startsWith("xl/")) tg = "xl/" + tg;
    const xml = await z.read(tg); if (!xml) continue;
    const rows = [];
    xml.replace(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g, (m, ra, body, ra2) => {
      const rr = /r="(\d+)"/.exec(ra || ra2 || ""); const ri = rr ? +rr[1] - 1 : rows.length; const row = [];
      (body || "").replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (mm, ca, cb) => {
        const ref = /r="([A-Z]+\d+)"/.exec(ca); const t = (/t="([^"]+)"/.exec(ca) || [])[1]; const ci = ref ? colIndex(ref[1]) : row.length;
        let v = null; const vm = /<v>([\s\S]*?)<\/v>/.exec(cb || "");
        if (t === "s") v = vm ? ss[+vm[1]] ?? null : null;
        else if (t === "inlineStr") v = tText(cb || "");
        else if (t === "str" || t === "e") v = vm ? unx(vm[1]) : null;
        else if (t === "b") v = vm ? vm[1] === "1" : null;
        else if (vm) { const n = Number(vm[1]); v = isFinite(n) ? n : unx(vm[1]); }
        row[ci] = v; return mm;
      });
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
      rows[ri] = row; return m;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    sheets.push({ name: s.name, rows });
  }
  return sheets;
};
if (typeof module !== "undefined") module.exports = K; else root.Kit = K;
})(this);

