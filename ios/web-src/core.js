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

  // ---------- Bắt luồng ----------
  const ADS = ["doubleclick.net", "googlesyndication.com", "googleadservices.com", "googletagservices.com", "popads.net", "popcash.net",
    "propellerads.com", "propellerclick.com", "exoclick.com", "exosrv.com", "exdynsrv.com", "juicyads.com", "adsterra.com", "adsterratech.com",
    "onclickads.net", "onclickalgo.com", "hilltopads.net", "trafficjunky.net", "taboola.com", "outbrain.com", "mgid.com", "clickadu.com",
    "monetag.com", "adnxs.com", "amazon-adsystem.com"];
  const toUrl = (u) => { try { return new URL(u); } catch { return null; } };
  const web = (u) => u && /^https?:$/.test(u.protocol);
  const isAd = (url) => { const h = toUrl(url)?.hostname; return !!h && ADS.some((a) => h === a || h.endsWith("." + a)); };
  function classify(url, type = "") {
    const u = toUrl(url);
    if (!web(u) || isAd(url) || u.hostname.endsWith("googlevideo.com")) return null;
    const p = u.pathname.toLowerCase(), ct = type.toLowerCase();
    if (/mpegurl|dash\+xml/.test(ct) || p.includes(".m3u8") || p.endsWith(".mpd") || p.endsWith(".vl")) return "manifest";
    const ext = p.split("/").pop().match(/\.([^.]*)$/)?.[1] ?? "";
    if (/^(ts|m4s|aac|m4a|vtt|key|jpg|png|gif)$/.test(ext) || /\/seg|\/frag|init\.mp4/.test(p)) return null;
    return /^(mp4|mkv|webm|flv)$/.test(ext) || /^video\/(mp4|webm|x-matroska)$/.test(ct.split(";")[0]) ? "file" : null;
  }
  const subPath = (p) => /\.(vtt|srt|ass)$/i.test(p) && !/thumb|sprite|storyboard|preview/i.test(p);
  function isSubtitle(url) {
    const u = toUrl(url);
    if (!web(u) || !subPath(u.pathname)) return false;
    const stem = u.pathname.toLowerCase().split("/").pop().replace(/\.[^.]*$/, "");
    return !u.pathname.toLowerCase().includes("/seg") && !stem.includes("seg") && !/\d{3}$/.test(stem);
  }
  function subtitlesIn(html, base) {
    html = html.replaceAll("\\/", "/").replaceAll("\\u002F", "/").replaceAll("&quot;", '"').replaceAll("&amp;", "&");
    const out = new Set();
    for (const m of html.matchAll(/["'`]([^"'`\s<>\\$]+\.(?:vtt|srt|ass)(?:[?#][^"'`\s<>\\$]*)?)["'`]/gi)) {
      try { const u = new URL(m[1], base); if (web(u) && subPath(u.pathname)) out.add(u.href); } catch {}
    }
    return [...out].slice(0, 30);
  }
  function collector() {
    const found = new Map();
    let done = false;
    return {
      /** Trả về số ms nên chờ trước khi chốt, null nếu không liên quan. */
      add(s, type, status) {
        if (done) return null;
        if (status && (status < 200 || status >= 300)) { found.delete(s.url); return null; }
        const kind = classify(s.url, type);
        if (!kind) return null;
        if (!found.has(s.url) || status) found.set(s.url, { kind, s, ok: !!status });
        return kind === "manifest" ? 700 : 2500;
      },
      take(allowFile) {
        if (done) return null;
        const all = [...found.values()], pick = (k) => all.find((x) => x.kind === k && x.ok) ?? all.find((x) => x.kind === k);
        const r = pick("manifest") ?? (allowFile ? pick("file") : undefined);
        done = !!r;
        return r?.s ?? null;
      },
    };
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
  return { parse, toM3u, ADS, isAd, classify, isSubtitle, subtitlesIn, collector, cues };
})();
if (typeof window !== "undefined") window.Core = Core;
