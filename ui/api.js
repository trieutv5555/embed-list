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
  // ---------- Nguồn là trang web (HTML), phần nhận dạng nằm ở site.js ----------
  /** Link trang danh sách thứ `page`. Mặc định theo kiểu /page/2/, trang 1 giữ nguyên link đã dán. */
  function sitePage(tpl, page) {
    if (tpl.includes("{page}")) return tpl.replaceAll("{page}", page);
    const u = new URL(tpl);
    if (/\/page\/\d+/.test(u.pathname)) u.pathname = u.pathname.replace(/\/page\/\d+/, "/page/" + page);
    else if (u.searchParams.has("page")) u.searchParams.set("page", page);
    else if (page > 1) u.pathname = u.pathname.replace(/\/*$/, "/") + `page/${page}/`;
    return u.href;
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

  const plain = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  /** Lọc phim đã tải: đủ mọi từ, không phân biệt dấu và hoa thường. */
  function filter(list, q) {
    const words = plain(q).split(/\s+/).filter(Boolean);
    return list.filter((m) => { const t = plain(m.name + " " + (m.sub || "")); return words.every((w) => t.includes(w)); });
  }
  /** Lỗi này nghĩa là nguồn không có API tìm kiếm, khác với mất mạng nhất thời. */
  const noSearch = (e) => /lỗi 4(0[0-6]|10)|không trả về JSON/.test(String(e?.message ?? e));

  return { filter, noSearch, read, sitePage, pageUrl, parseList, parseDetail, detailUrls, searchUrl, searchOk };
})();
