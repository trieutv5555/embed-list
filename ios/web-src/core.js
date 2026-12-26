"use strict";
// Bản JavaScript của playlist.rs và sniff.rs. Sửa bên Rust thì sửa cả ở đây, tests/ios.test.js dùng chung bộ mẫu.
const Core = (() => {
  // ---------- Danh sách ----------
  const IFRAME = /<iframe\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>(?:\s*<\/iframe\s*>)?/gis;
  const attr = (line, k) => (line.match(new RegExp(k + '="([^"]*)"'))?.[1] ?? "").trim();
  const clean = (s) => s.replace(/^[\s|,;:\-–]+|[\s|,;:\-–]+$/g, "");
  function extinfName(s) {
    let q = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '"') q = !q;
      else if (s[i] === "," && !q) return s.slice(i + 1).trim();
    }
    return "";
  }
  function nameFromUrl(u) {
    const p = new URL(u), h = p.hostname.replace(/^www\./, ""), last = p.pathname.split("/").filter(Boolean).pop();
    return last ? `${h} · ${last.slice(0, 40)}` : h;
  }
  const blank = () => ({ name: "", url: "", group: "", referer: "", user_agent: "" });

  function parse(text) {
    text = text.replace(/^\uFEFF/, "").replace(IFRAME, (_, a, b, c) => {
      const s = (a ?? b ?? c ?? "").trim().replaceAll("&amp;", "&");
      return "\n" + (s.startsWith("//") ? "https:" + s : s) + "\n";
    });
    const out = [];
    let next = blank();
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("#EXTINF:")) {
        next = { ...blank(), name: extinfName(line.slice(8)) || attr(line, "tvg-name"), group: attr(line, "group-title"), referer: attr(line, "http-referrer"), user_agent: attr(line, "http-user-agent") };
        continue;
      }
      if (line.startsWith("#EXTGRP:")) { next.group = line.slice(8).trim(); continue; }
      if (line.startsWith("#EXTVLCOPT:")) {
        const v = line.slice(11).trim();
        const r = v.match(/^http-refer(?:r)?er=(.*)$/), u = v.match(/^http-user-agent=(.*)$/);
        if (r) next.referer = r[1].trim();
        if (u) next.user_agent = u[1].trim();
        continue;
      }
      if (line.startsWith("#")) continue;
      const at = line.search(/https?:\/\//i);
      if (at < 0) { if (!line.startsWith("<")) next.name = clean(line); continue; }
      const before = clean(line.slice(0, at)), rest = line.slice(at), end = rest.search(/\s/);
      let link = end < 0 ? rest : rest.slice(0, end), tail = "";
      const after = end < 0 ? "" : clean(rest.slice(end)), bar = link.indexOf("|");
      if (bar >= 0) { tail = link.slice(bar + 1); link = link.slice(0, bar); }
      for (const [k, v] of new URLSearchParams(tail)) {
        if (/^referr?er$/i.test(k) && v) next.referer = v;
        else if (/^user-agent$/i.test(k) && v) next.user_agent = v;
      }
      try { if (!new URL(link).hostname) continue; } catch { continue; }
      const e = next; next = blank();
      e.url = link;
      if (before) e.name = before;
      else if (!e.name) { const t = clean(tail); e.name = after || (t && !t.includes("=") ? t : nameFromUrl(link)); }
      out.push(e);
    }
    return out;
  }
  function toM3u(items) {
    const one = (s) => (s || "").replace(/[\r\n]/g, " ");
    let s = "#EXTM3U\n";
    for (const e of items) {
      s += "#EXTINF:-1" + (e.group ? ` group-title="${one(e.group).replaceAll('"', "'")}"` : "") + "," + one(e.name) + "\n";
      if (e.referer) s += "#EXTVLCOPT:http-referrer=" + one(e.referer) + "\n";
      if (e.user_agent) s += "#EXTVLCOPT:http-user-agent=" + one(e.user_agent) + "\n";
      s += one(e.url) + "\n";
    }
    return s;
  }

  // ---------- Phụ đề trong mã trang ----------
  // Phần nhận dạng và chọn link phát nằm ở ui/finder.js, dùng chung mọi bản.
  const web = (u) => u && /^https?:$/.test(u.protocol);
  const subPath = (p) => /\.(vtt|srt|ass)$/i.test(p) && !/thumb|sprite|storyboard|preview/i.test(p);
  function subtitlesIn(html, base) {
    html = html.replaceAll("\\/", "/").replaceAll("\\u002F", "/").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
    const out = new Set();
    for (const m of html.matchAll(/["'`]([^"'`\s<>\\$]+\.(?:vtt|srt|ass)(?:[?#][^"'`\s<>\\$]*)?)["'`]/gi)) {
      try { const u = new URL(m[1], base); if (web(u) && subPath(u.pathname)) out.add(u.href); } catch {}
    }
    return [...out].slice(0, 30);
  }
  // ---------- Phụ đề ----------
  function seconds(t) { return t.replace(",", ".").split(":").reduce((a, x) => a * 60 + parseFloat(x), 0); }
  /** VTT, SRT và ASS thành [[bắt đầu, kết thúc, chữ]]. */
  function cues(text) {
    text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const strip = (s) => s.replace(/<[^>]*>|\{\\[^}]*\}/g, "").replaceAll("&nbsp;", " ").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&").trim();
    const out = [];
    if (/^\[Events\]/m.test(text)) {
      for (const m of text.matchAll(/^Dialogue:\s*(.*)$/gm)) {
        const f = m[1].split(",");
        out.push([seconds(f[1]), seconds(f[2]), strip(f.slice(9).join(",").replace(/\\N/gi, "\n"))]);
      }
    } else {
      for (const block of text.split(/\n{2,}/)) {
        const lines = block.split("\n"), n = lines.findIndex((l) => l.includes("-->"));
        const m = n >= 0 && lines[n].match(/([\d:.,]+)\s*-->\s*([\d:.,]+)/);
        if (m) out.push([seconds(m[1]), seconds(m[2]), strip(lines.slice(n + 1).join("\n"))]);
      }
    }
    return out.filter((c) => c[2] && c[1] > c[0]).sort((a, b) => a[0] - b[0]);
  }
  return { parse, toM3u, subtitlesIn, cues };
})();
if (typeof window !== "undefined") window.Core = Core;
