"use strict";
// Đọc JSON của các API phim. Không phụ thuộc giao diện để dễ kiểm tra.
const MovieApi = (() => {
  const isObj = (x) => x && typeof x === "object";
  const str = (x) => (typeof x === "string" || typeof x === "number" ? String(x).trim() : "");

  /** Duyệt theo tầng, trả về kết quả đầu tiên khác undefined. */
  function find(root, test, depth = 5) {
    let level = [root];
    for (let d = 0; d <= depth && level.length; d++) {
      const next = [];
      for (const x of level) {
        const r = test(x);
        if (r !== undefined) return r;
        if (isObj(x) && !(Array.isArray(x) && x.length > 200)) next.push(...Object.values(x).filter(isObj));
      }
      level = next;
    }
  }

  function pageUrl(tpl, page) {
    if (tpl.includes("{page}")) return tpl.replaceAll("{page}", page);
    const u = new URL(tpl);
    u.searchParams.set("page", page);
    return u.href;
  }

  function image(path, json, base) {
    path = str(path);
    if (!path) return "";
    if (/^https?:/i.test(path)) return path;
    if (path.startsWith("//")) return "https:" + path;
    const dir = find(json, (x) => (isObj(x) && str(x.pathImage)) || undefined, 2);
    const cdn = find(json, (x) => (isObj(x) && str(x.APP_DOMAIN_CDN_IMAGE)) || undefined, 2);
    const root = dir || (cdn && cdn.replace(/\/*$/, "/") + (path.includes("/") ? "" : "uploads/movies/")) || base;
    try { return new URL(path.replace(/^\/+/, ""), root.replace(/\/*$/, "/")).href; } catch { return ""; }
  }

  /** Một trang danh sách: { movies, pages, total } (pages/total = 0 nếu API không cho biết). */
  function parseList(json, url) {
    const arr = find(json, (x) => (Array.isArray(x) && x.some((i) => isObj(i) && str(i.slug) && str(i.name)) ? x : undefined));
    const p = find(json, (x) => (isObj(x) && (x.totalPages || x.total_pages || x.last_page || (x.totalItems && x.totalItemsPerPage)) ? x : undefined)) || {};
    const total = +(p.totalItems ?? p.total ?? 0) || 0;
    const pages = +(p.totalPages ?? p.total_pages ?? p.last_page ?? 0) || (total && Math.ceil(total / +p.totalItemsPerPage)) || 0;
    const base = new URL(url).origin;
    const movies = (arr || []).filter((i) => isObj(i) && str(i.slug)).map((i) => ({
      id: str(i.slug), slug: str(i.slug), name: str(i.name) || str(i.slug),
      sub: [str(i.origin_name), str(i.year), str(i.episode_current)].filter(Boolean).join(" · "),
      thumb: image(i.poster_url || i.thumb_url, json, base),
    }));
    return { movies, pages, total, found: !!arr };
  }

  /** Mọi tập phim trong JSON chi tiết: [{ server, name, embed, stream }] */
  function parseDetail(json) {
    const out = [];
    const web = (x) => { const s = str(x); return s.startsWith("//") ? "https:" + s : /^https?:/i.test(s) ? s : ""; };
    (function walk(x, server) {
      if (!isObj(x)) return;
      if (!Array.isArray(x)) {
        server = str(x.server_name) || server;
        const embed = web(x.link_embed), stream = web(x.link_m3u8);
        if (embed || stream) {
          const n = str(x.name) || str(x.slug) || String(out.length + 1);
          out.push({ server: server || "Máy chủ", name: /^\d+$/.test(n) ? "Tập " + n : n, embed, stream });
          return;
        }
      }
      for (const v of Object.values(x)) walk(v, server);
    })(json, "");
    return out;
  }

  function detailUrls(src, slug) {
    // Phim lấy từ trang web: slug chính là đường dẫn trang phim.
    if (slug.startsWith("/")) return [new URL(slug, src.list).href];
    const s = encodeURIComponent(slug), o = new URL(src.list).origin;
    if (src.detail) return [src.detail.includes("{slug}") ? src.detail.replaceAll("{slug}", s) : src.detail.replace(/\/*$/, "/") + s];
    return ["/api/phim/", "/phim/", "/v1/api/phim/"].map((p) => o + p + s);
  }
  // ---------- Nguồn là trang web (HTML) ----------
  /** Link trang danh sách thứ `page`. Mặc định theo kiểu /page/2/, trang 1 giữ nguyên link đã dán. */
  function sitePage(tpl, page) {
    if (tpl.includes("{page}")) return tpl.replaceAll("{page}", page);
    const u = new URL(tpl);
    if (/\/page\/\d+/.test(u.pathname)) u.pathname = u.pathname.replace(/\/page\/\d+/, "/page/" + page);
    else if (u.searchParams.has("page")) u.searchParams.set("page", page);
    else if (page > 1) u.pathname = u.pathname.replace(/\/*$/, "/") + `page/${page}/`;
    return u.href;
  }
  const text = (e) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
  const join = (u, base) => { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x : null; } catch { return null; } };

  function thumbOf(el, base) {
    for (const x of [el, ...el.querySelectorAll("[style*=background]")]) {
      const m = /background[^;]*url\(\s*(['"]?)(.*?)\1\s*\)/i.exec(x.getAttribute("style") ?? "");
      if (m?.[2]) return join(m[2], base)?.href ?? "";
    }
    for (const x of el.querySelectorAll("img,[data-src],[data-bg],[data-original]"))
      for (const k of ["data-src", "data-original", "data-lazy-src", "data-bg", "src"]) {
        const v = x.getAttribute(k);
        if (v && !v.startsWith("data:")) return join(v, base)?.href ?? "";
      }
    return "";
  }

  /** Mọi link cùng trang có kèm ảnh đều được coi là phim. `only` là mẫu CSS để giới hạn vùng lấy. */
  function parseSite(html, url, only = "") {
    const doc = new DOMParser().parseFromString(html, "text/html"), base = new URL(url);
    const roots = only ? [...doc.querySelectorAll(only)] : [doc];
    const movies = new Map();
    for (const a of roots.flatMap((r) => (r.matches?.("a[href]") ? [r] : [...r.querySelectorAll("a[href]")]))) {
      const link = join(a.getAttribute("href"), base);
      if (!link || link.host !== base.host || link.pathname === "/" || link.pathname === base.pathname) continue;
      // Có web đặt ảnh trong <a>, có web để ảnh và tên cạnh nhau trong cùng một mục.
      const item = a.closest("li,article,[class*=item]"), thumb = thumbOf(a, base);
      if (!thumb) continue;
      const box = item && item.querySelectorAll("a[href]").length <= 4 ? item : a;
      const title = (a.getAttribute("title") || box.querySelector("a[title]")?.getAttribute("title") || "").trim();
      const name = text(box.querySelector('[class*="-vn"],[class*="name"],[class*="title"]:not(a),h2,h3,h4')) || title || (a.querySelector("img")?.getAttribute("alt") ?? "").trim();
      const slug = link.pathname + link.search;
      if (!name || movies.has(slug)) continue;
      const more = [...box.querySelectorAll('[class*="-en"],[class*="original"],[class*="chap"],[class*="episode"],[class*="ribbon"],[class*="status"],[class*="view"]')].map(text);
      const sub = [...new Set([title, ...more])].filter((x) => x && x !== name && x.length < 80).slice(0, 2).join(" · ");
      movies.set(slug, { id: slug, slug, name, sub, thumb });
    }
    return { movies: [...movies.values()], pages: 0, total: 0, found: movies.size > 0, html: true };
  }

  function decode(s) {
    try { return new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s+/g, "")), (c) => c.charCodeAt(0))).trim(); } catch { return ""; }
  }

  /** Các tập trong trang phim. Link có thể viết thẳng hoặc giấu trong atob("..."). */
  function parseWatch(html, url) {
    const plain = html.replaceAll("\\/", "/").replaceAll("&amp;", "&"), found = new Map(), subs = new Set();
    const add = (raw, at) => {
      const u = join(raw, url);
      if (!raw || !u) return;
      if (/\.(vtt|srt|ass)$/i.test(u.pathname)) { if (!/thumb|sprite|storyboard|preview/i.test(u.pathname)) subs.add(u.href); return; }
      if (/\.(js|css|png|jpe?g|gif|webp|svg|ico|html?|php)$/i.test(u.pathname) && !/\.m3u8/i.test(u.href)) return;
      const label = /label["']?\s*:\s*["'`]([^"'`]{1,30})/i.exec(plain.slice(at, at + 400).split("}")[0])?.[1] ?? "";
      if (!found.has(u.href)) found.set(u.href, label);
    };
    for (const m of plain.matchAll(/atob\(\s*["'`]([A-Za-z0-9+/=\s_-]{8,})["'`]\s*\)/g)) {
      const v = decode(m[1].replaceAll("-", "+").replaceAll("_", "/"));
      if (/^(https?:)?\/\//i.test(v)) add(v, m.index);
    }
    for (const m of plain.matchAll(/https?:\/\/[^"'`\s<>\\]+?\.m3u8(?:\?[^"'`\s<>\\]*)?/gi)) add(m[0], m.index);

    const doc = new DOMParser().parseFromString(html, "text/html"), page = new URL(url), eps = new Map();
    for (const a of doc.querySelectorAll('[class*="episode" i] a[href],[class*="tap" i] a[href],[id*="episode" i] a[href],[class*="server" i] a[href]')) {
      const u = join(a.getAttribute("href"), url), n = text(a);
      if (u?.host === page.host && /^(tập\s*)?\d+([a-z]|[-.]\d+)?$|^full$/i.test(n) && !eps.has(u.href)) eps.set(u.href, /^\d/.test(n) ? "Tập " + n : n);
    }
    const streams = [...found].map(([stream, label]) => ({ server: "Trang web", name: /^(auto|)$/i.test(label) ? "Full" : label, embed: url, stream, subs: [...subs] }));
    if (eps.size > 1) return [...eps].map(([u, name]) => ({ server: "Trang web", name, embed: u, stream: u === page.href ? streams[0]?.stream ?? "" : "", subs: u === page.href ? [...subs] : [] }));
    // Không thấy link trong mã: để app mở trang và tự bắt luồng.
    return streams.length ? streams : [{ server: "Trang web", name: "Full", embed: url, stream: "", subs: [] }];
  }

  /** Nội dung tải về là JSON hay HTML. */
  function read(body) {
    try { return { json: JSON.parse(body) }; } catch {}
    if (/<\s*(html|body|div|li|a|!doctype)\b/i.test(body)) return { html: body };
    throw "Link này không trả về JSON hay trang web";
  }

  const KEYS = ["keyword", "q", "query", "search", "s"];
  /** Link tìm kiếm dùng được khi có {keyword} hoặc một tham số như keyword=... */
  const searchOk = (tpl) => tpl.includes("{keyword}") || KEYS.some((k) => new URL(tpl).searchParams.has(k));
  function searchUrl(src, q, page) {
    const tpl = src.search || new URL(src.list).origin + "/api/tim-kiem?keyword={keyword}&limit=20";
    if (tpl.includes("{keyword}")) return pageUrl(tpl.replaceAll("{keyword}", encodeURIComponent(q)), page);
    const u = new URL(tpl);
    u.searchParams.set(KEYS.find((k) => u.searchParams.has(k)), q);
    return pageUrl(u.href, page);
  }

  return { read, sitePage, parseSite, parseWatch, pageUrl, parseList, parseDetail, detailUrls, searchUrl, searchOk };
})();
