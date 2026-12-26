"use strict";
// Nguồn là trang web: tìm danh sách phim, trang kế tiếp, tập và link luồng trong HTML bất kỳ.
// Chỉ đọc HTML tải bằng GET, không chạy script của trang.
const Site = (() => {
  const text = (e) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
  const join = (u, base) => { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x : null; } catch { return null; } };
  const bare = (h) => h.replace(/^www\./, "");
  const parse = (html) => new DOMParser().parseFromString(html, "text/html");
  const pathOf = (u) => u.pathname + u.search;
  const fold = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
  const words = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

  // ---------- Ảnh ----------
  const IMG = /\.(jpe?g|png|webp|avif|gif)(\?|$)/i;
  const ICON = /(^|[/_-])(logo|icon|flag|avatar|star|play|loading|blank|placeholder|spinner|no-?image|spacer)[^/]*\.\w+(\?|$)|\.svg(\?|$)/i;
  /** Ảnh do chính phần tử này khai báo, không xét phần tử con. */
  function ownImage(x, base) {
    const ok = (v) => {
      const first = (v || "").trim().split(/\s*,\s+/)[0].split(/\s+/)[0];
      if (!first || /^(data|blob):/.test(first)) return "";
      const u = join(first, base)?.href ?? "";
      return ICON.test(u) ? "" : u;
    };
    const bg = /background[^;]*url\(\s*(['"]?)(.*?)\1\s*\)/i.exec(x.getAttribute("style") ?? "");
    if (bg?.[2] && ok(bg[2])) return ok(bg[2]);
    if (x.tagName === "NOSCRIPT") {
      for (const i of parse(x.textContent).querySelectorAll("img")) { const r = ownImage(i, base); if (r) return r; }
      return "";
    }
    const real = /^(IMG|SOURCE)$/.test(x.tagName);
    // Trang tải ảnh chậm để ảnh thật trong data-*, còn src chỉ là ảnh chờ.
    const attrs = [...x.attributes].sort((a, b) => b.name.startsWith("data") - a.name.startsWith("data"));
    for (const a of attrs) {
      if (!/src|bg|background|original|lazy|image|poster|thumb/i.test(a.name)) continue;
      if (!IMG.test(a.value) && !(real && /src/i.test(a.name))) continue;
      const r = ok(a.value);
      if (r) return r;
    }
    return "";
  }

  // ---------- Danh sách phim ----------
  function linkOf(e, base) {
    for (const k of ["href", "data-href", "data-url", "data-link"]) {
      const v = e.getAttribute(k);
      if (v && !/^(#|javascript:|mailto:|tel:)/i.test(v.trim())) return join(v, base);
    }
    const m = /location(?:\.href)?\s*=\s*['"]([^'"]+)/.exec(e.getAttribute("onclick") ?? "");
    return m && join(m[1], base);
  }
  const LINKS = "a[href],[data-href],[data-url],[data-link],[onclick]";
  /** Dấu nhận dạng của một thẻ, bỏ các class đổi theo từng mục. */
  const mark = (e) => (e ? e.tagName + "." + [...e.classList].filter((c) => !/\d|active|first|last|current|odd|even/.test(c)).sort().join(".") : "");
  const NEWS = /\/(tin-tuc|tin|news|blog|bai-viet|review)(\/|$)/i;
  const EPISODE = /^(?:(?:tập|tap|episode|ep)\s*)?\d+(\s*\/\s*\d+)?$|^full(\s*hd)?$|^(hd|cam|vietsub|thuyết minh|lồng tiếng|trailer|new|hot)\b.{0,14}$/i;

  /** Chọn tên phim: ưu tiên chỗ có class gợi ý, và chỗ khớp nhất với đường dẫn. */
  function nameOf(card, link) {
    const slug = new Set(words(decodeURIComponent(link.pathname.split("/").filter(Boolean).pop() ?? "").replace(/\.\w+$/, "")));
    const cand = [];
    const add = (s, bonus) => { s = (s || "").replace(/\s+/g, " ").trim(); if (s.length > 1 && s.length < 160 && !EPISODE.test(s)) cand.push([s, bonus]); };
    for (const e of card.querySelectorAll('[class*="-vn"],[class*="name" i],[class*="title" i]')) add(text(e), 0.3);
    for (const e of card.querySelectorAll("h1,h2,h3,h4,h5")) add(text(e), 0.25);
    for (const e of [card, ...card.querySelectorAll("[title]")]) add(e.getAttribute("title"), 0.15);
    for (const e of card.querySelectorAll("img[alt]")) add(e.getAttribute("alt"), 0.1);
    for (const e of card.querySelectorAll("*")) if (!e.children.length && !/^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName)) add(text(e), 0);
    if (!card.children.length) add(text(card), 0);
    let best = "", top = -1;
    for (const [s, bonus] of cand) {
      const w = [...new Set(words(s))], hit = w.filter((x) => slug.has(x)).length;
      const score = (w.length && slug.size ? (2 * hit) / (w.length + slug.size) : 0) + bonus;
      if (score > top) [best, top] = [s, score];
    }
    return best;
  }
  function noteOf(card, name) {
    const out = new Set(), add = (s) => { if (s && s !== name && s.length < 60 && !name.includes(s)) out.add(s); };
    for (const e of card.querySelectorAll('[class*="-en"],[class*="original" i],[class*="chap" i],[class*="episode" i],[class*="ribbon" i],[class*="status" i],[class*="view" i]')) add(text(e));
    for (const e of card.querySelectorAll("*")) if (!e.children.length && (EPISODE.test(text(e)) || /^(19|20)\d\d$/.test(text(e)))) add(text(e));
    return [...out].slice(0, 2).join(" · ");
  }

  /** Một thẻ phim: đúng một ảnh, một link chính. */
  function cardInfo(card, base, pick) {
    let thumb = "", at = null;
    for (const x of [card, ...card.querySelectorAll("*")]) if ((thumb = ownImage(x, base))) { at = x; break; }
    const links = [...(card.matches(LINKS) ? [card] : []), ...card.querySelectorAll(LINKS)].map((e) => ({ e, u: linkOf(e, base) })).filter((l) => l.u && pick(l.u));
    if (!thumb || !links.length) return null;
    // Trong thẻ có thể có link thể loại, năm... Link phim là link bọc ảnh, nếu không thì link lặp lại nhiều nhất.
    const count = (u) => links.filter((l) => pathOf(l.u) === pathOf(u)).length;
    const main = links.find((l) => l.e.contains(at)) ?? links.find((l) => l.e.closest("h1,h2,h3,h4,h5") || l.e.querySelector("h1,h2,h3,h4,h5")) ?? links.sort((a, b) => count(b.u) - count(a.u))[0];
    const name = nameOf(card, main.u);
    return name ? { u: main.u, name, sub: noteOf(card, name), thumb } : null;
  }

  function blocks(doc, base, pick) {
    // Đếm số ảnh khác nhau trong mỗi phần tử tổ tiên, để biết đâu là ranh giới của một thẻ.
    const MANY = Symbol(), inside = new Map(), units = [];
    for (const x of doc.body?.querySelectorAll("*") ?? []) {
      const img = ownImage(x, base);
      if (!img) continue;
      units.push(x);
      for (let p = x; p; p = p.parentElement) { const old = inside.get(p); if (old === undefined) inside.set(p, img); else if (old !== img) inside.set(p, MANY); }
    }
    const groups = new Map(), done = new Set();
    for (const x of units) {
      let c = x;
      while (c.parentElement && c.parentElement !== doc.body && inside.get(c.parentElement) !== MANY) c = c.parentElement;
      if (done.has(c)) continue;
      done.add(c);
      const m = cardInfo(c, base, pick);
      if (!m) continue;
      const key = mark(c.parentElement) + ">" + mark(c);
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { key, list: [], side: 0, news: 0 }));
      g.list.push(m);
      if (c.closest('aside,header,footer,nav,[class*="sidebar" i],[id*="sidebar" i]')) g.side++;
      if (NEWS.test(m.u.pathname)) g.news++;
    }
    for (const g of groups.values()) {
      const n = g.list.length, uniq = (f) => new Set(g.list.map(f)).size / n;
      g.score = n * uniq((m) => m.name) * uniq((m) => pathOf(m.u)) * uniq((m) => m.thumb) * (g.side > n / 2 ? 0.3 : 1) * (g.news > n / 2 ? 0.2 : 1);
    }
    return [...groups.values()].sort((a, b) => b.score - a.score);
  }

  /** Danh sách phim có sẵn dưới dạng JSON trong trang (JSON-LD, __NEXT_DATA__...). */
  function embedded(doc, base, detail) {
    let best = [];
    const row = (i) => {
      i = i?.item && typeof i.item === "object" ? i.item : i;
      if (!i || typeof i !== "object") return null;
      const s = (...k) => { for (const x of k) { const v = i[x]; if (typeof v === "string" && v) return v; if (v && typeof v === "object") { const w = Array.isArray(v) ? v[0] : v.url ?? v.contentUrl; if (typeof w === "string" && w) return w; } } return ""; };
      const name = s("name", "title"), link = s("url", "link", "href", "slug"), img = s("image", "poster", "poster_url", "thumb", "thumb_url", "thumbnail", "cover");
      if (!name || !link || !img) return null;
      // Chỉ có slug trần thì phải ghép với mẫu link chi tiết.
      const u = join(/[/:]/.test(link) ? link : detail ? detail.replaceAll("{slug}", encodeURIComponent(link)) : "/phim/" + link, base);
      return u && { u, name, sub: s("origin_name", "alternateName", "episode_current"), thumb: join(img, base)?.href ?? "" };
    };
    for (const s of doc.querySelectorAll('script[type*="json"]')) {
      let root;
      try { root = JSON.parse(s.textContent); } catch { continue; }
      (function walk(x, d) {
        if (!x || typeof x !== "object" || d > 10) return;
        if (Array.isArray(x) && x.length > 2) { const r = x.map(row).filter(Boolean); if (r.length > 2 && r.length > best.length) best = r; }
        for (const v of Object.values(x)) walk(v, d + 1);
      })(root, 0);
    }
    return best;
  }

  // ---------- Trang kế tiếp ----------
  const PAGER = '[class*="pagin" i],[class*="pagenav" i],[class*="page-nav" i],[class*="phan-trang" i],[class*="phantrang" i],[class*="pager" i],[id*="pagin" i],[class~="page-numbers"],[class~="pages"]';
  const NEXT = /^(trang\s*)?(sau|kế tiếp|tiếp( theo)?|next( page)?|older( posts)?|[›»→>]|>>)\s*[›»→>]*$/i;
  function nextPage(doc, base, page) {
    const good = (e) => { const u = e && linkOf(e, base); return u && bare(u.host) === bare(base.host) && u.href.split("#")[0] !== base.href.split("#")[0] ? u : null; };
    const rel = good(doc.querySelector('link[rel~="next"],a[rel~="next"]'));
    if (rel) return { next: rel.href, pager: true };
    const pagers = [...doc.querySelectorAll(PAGER)].filter((p) => p.matches("a") || p.querySelector("a[href]"));
    const inPager = pagers.flatMap((p) => (p.matches("a[href]") ? [p] : [...p.querySelectorAll("a[href]")]));
    const num = inPager.find((a) => /^\d+$/.test(text(a)) && +text(a) === page + 1);
    if (good(num)) return { next: good(num).href, pager: true };
    const label = (a) => [text(a), a.getAttribute("title"), a.getAttribute("aria-label")].some((s) => s && NEXT.test(s.trim()));
    const word = inPager.find((a) => label(a) || /(^|[\s_-])next([\s_-]|$)/i.test(a.className));
    // Mũi tên đôi thường là trang cuối: chỉ nhận khi số trang trong link đúng bằng trang kế.
    if (good(word)) { const n = good(word).href.match(/(\d+)(?=\D*$)/)?.[1]; if (!n || +n === page + 1) return { next: good(word).href, pager: true }; }
    // Không có khung phân trang: tìm một link chỉ ghi số trang kế, đường dẫn cùng gốc với trang này.
    if (!pagers.length) {
      const near = [...doc.querySelectorAll("a[href]")].find((a) => text(a) === String(page + 1) && good(a) && /(page|trang|p)[=/_-]?\d+/i.test(good(a).href));
      if (near) return { next: good(near).href, pager: true };
    }
    return { next: "", pager: pagers.length > 0 };
  }

  /** `opt`: only = mẫu CSS người dùng điền, page = số trang, key = dấu nhận dạng khối phim ở trang 1, detail = mẫu link chi tiết. */
  function parseList(html, url, opt = {}) {
    const doc = parse(html), base = join(doc.querySelector("base[href]")?.getAttribute("href") ?? url, url) ?? new URL(url), page = opt.page ?? 1;
    const here = new URL(url);
    const pick = (u) => bare(u.host) === bare(here.host) && u.pathname !== "/" && pathOf(u) !== pathOf(here);
    let list = [], how = "", key = "";
    if (opt.only) {
      const roots = [...doc.querySelectorAll(opt.only)], cards = roots.map((r) => cardInfo(r, base, pick)).filter(Boolean);
      // Mẫu có thể trỏ vào từng phim, hoặc vào khung bọc cả danh sách.
      if (cards.length > 1) list = cards;
else list = blocks(parse(roots.map((r) => r.outerHTML).join("")), base, pick)[0]?.list ?? cards;
      how = "mẫu CSS bạn điền";
    } else {
      const groups = blocks(doc, base, pick), data = embedded(doc, base, opt.detail).filter((m) => bare(m.u.host) === bare(here.host));
      // Trang sau phải lấy đúng khối của trang đầu, kể cả khi trang cuối còn ít phim.
      const g = (opt.key && groups.find((x) => x.key === opt.key)) || groups[0];
      if (g && (g.list.length >= 3 || !data.length)) { list = g.list; key = g.key; how = `khối lặp ${g.key.split(">").pop().toLowerCase().replace(/\.$/, "")}`; }
      if (data.length > list.length * 1.5) { list = data; key = ""; how = "dữ liệu JSON trong trang"; }
    }
    const movies = new Map();
    for (const m of list) { const slug = pathOf(m.u); if (!movies.has(slug)) movies.set(slug, { id: slug, slug, name: m.name, sub: m.sub, thumb: m.thumb }); }
    return { movies: [...movies.values()], pages: 0, total: 0, found: movies.size > 0, html: true, how, key, ...nextPage(doc, base, page) };
  }

  // ---------- Link luồng ----------
  const VIDEO = /\.(m3u8|mpd|mp4|mkv|webm)(?=$|[?#/])/i, SUB = /\.(vtt|srt|ass)$/i;
  const ASSET = /\.(js|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|json|xml)$/i;
  const JUNK = /(^|\.)(youtube(-nocookie)?\.com|youtu\.be|facebook\.com|google\.com|googletagmanager\.com|doubleclick\.net|googlesyndication\.com|disqus\.com|twitter\.com|x\.com|tiktok\.com|telegram\.org|t\.me)$/i;
  function unbase(s) {
    try {
      const v = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(s.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
      return /^[\t\n\r\x20-\x7e\u00a0-\uffff]+$/.test(v) ? v : "";
    } catch { return ""; }
  }
  const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  /** Mở mã nén kiểu eval(function(p,a,c,k,e,d){...}) bằng cách thay chữ, không chạy mã. */
  function unpack(s) {
    return s.replace(/\}\s*\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*(\d+)\s*,\s*\d+\s*,\s*'((?:[^'\\]|\\.)*)'\.split\('\|'\)[^)]*\)\s*\)/g, (_, body, radix, dict) => {
      const k = dict.split("|"), num = (w) => { let r = 0; for (const ch of w) { const i = DIGITS.indexOf(ch); if (i < 0 || i >= +radix) return -1; r = r * +radix + i; } return r; };
      return body.replace(/\\'/g, "'").replace(/\b\w+\b/g, (w) => k[num(w)] || w);
    });
  }

  /** Các biến chữ hoặc số khai báo sẵn trong mã trang. */
  function varsOf(t) {
    const out = new Map();
    for (const m of t.matchAll(/(?:^|[\s;,{(])(?:(?:var|let|const)\s+)?([A-Za-z_$][\w$]*)\s*=\s*(?:(["'`])((?:(?!\2)[^\\\n]){0,500})\2|(\d{1,15}))(?=\s*[;,)\n\r]|\s*$)/g)) if (!out.has(m[1])) out.set(m[1], m[3] ?? m[4]);
    return out;
  }
  /** Ghép lại link mà trang chia thành nhiều mảnh để giấu: "a" + b + "c", `${a}/b`, ["a","b"].join(""), chữ viết ngược. Không chạy mã của trang. */
  function glue(t) {
    if (t.length > 2 << 20) return "";
    const vars = varsOf(t), out = [], lit = `(?:"[^"\\n]{0,300}"|'[^'\\n]{0,300}'|[A-Za-z_$][\\w$]*)`;
    const value = (x) => (/^["']/.test(x) ? x.slice(1, -1) : vars.get(x));
    const keep = (v) => { if (v && /^(https?:)?\/|\.(m3u8|mpd|mp4)/i.test(v)) out.push(`"${v}"`); };
    for (const m of t.matchAll(new RegExp(`${lit}(?:\\s*\\+\\s*${lit}){1,12}`, "g"))) {
      const parts = m[0].match(new RegExp(lit, "g")).map(value);
      if (parts.every((x) => x != null)) keep(parts.join(""));
    }
    for (const m of t.matchAll(/`([^`\n]*\$\{[^`\n]+)`/g)) { let ok = true; const v = m[1].replace(/\$\{\s*([\w$]+)\s*\}/g, (_, k) => vars.get(k) ?? (ok = false, "")); if (ok && !v.includes("${")) keep(v); }
    for (const m of t.matchAll(/\[((?:\s*(?:"[^"\n]*"|'[^'\n]*')\s*,?){2,40})\]\s*\.join\(\s*(["'])(.*?)\2\s*\)/g)) keep(m[1].match(/"[^"\n]*"|'[^'\n]*'/g).map((x) => x.slice(1, -1)).join(m[3]));
    for (const m of t.matchAll(/(["'])([^"'\n]{8,2000})\1\s*\.split\(\s*(?:""|'')\s*\)\s*\.reverse\(\)/g)) keep([...m[2]].reverse().join(""));
    for (const m of t.matchAll(/String\.fromCharCode\(\s*((?:\d{2,3}\s*,\s*){7,}\d{2,3})\s*\)/g)) keep(String.fromCharCode(...m[1].split(",").map(Number)));
    return out.length ? "\n" + [...new Set(out)].join("\n") : "";
  }

  /** Link mẫu còn chỗ trống như {streamName}, trang chỉ điền lúc chạy. */
  const BLANK = /(?:\{|%7B)(?:\s|%20)*[a-z_]\w*(?:\s|%20)*(?:\}|%7D)/i;

  /** Mọi link luồng, phụ đề và khung nhúng trong một đoạn mã, kể cả khi bị mã hoá nhiều lớp. */
  function dig(source, url) {
    const streams = new Map(), subs = new Set(), frames = new Set(), maybe = new Set(), seen = new Set();
    const put = (raw, label = "", sure = false) => {
      const u = !BLANK.test(raw) && join(raw, url);
      if (!u || JUNK.test(u.hostname)) return;
      // player?url=https://.../a.m3u8: link thật nằm trong tham số.
      for (const [, v] of u.searchParams) {
        const inner = /^https?:\/\//.test(v) ? v : unbase(v);
        if (/^https?:\/\//.test(inner) && VIDEO.test(inner)) return put(inner, label);
      }
      if (SUB.test(u.pathname)) { if (!/thumb|sprite|storyboard|preview/i.test(u.pathname)) subs.add(u.href); return; }
      if (VIDEO.test(u.pathname) || sure) { if (!streams.get(u.href)) streams.set(u.href, label); }
    };
    const frame = (raw) => {
      const u = raw && !BLANK.test(raw) && join(raw, url);
      if (!u || JUNK.test(u.hostname) || ASSET.test(u.pathname) || u.href === url) return;
      const n = streams.size;
      put(u.href);
      if (streams.size === n && !SUB.test(u.pathname)) frames.add(u.href);
    };
    (function scan(t, depth) {
      if (depth > 4 || seen.has(t)) return;
      seen.add(t);
      t = unpack(t).replaceAll("\\/", "/").replace(/\\u00([0-9a-f]{2})|\\x([0-9a-f]{2})/gi, (_, a, b) => String.fromCharCode(parseInt(a ?? b, 16))).replace(/&amp;|&#0?38;/g, "&").replace(/&quot;|&#0?34;/g, '"');
      t += glue(t);
      const label = (at) => /label["']?\s*:\s*["'`]([^"'`]{1,30})/i.exec(t.slice(at, at + 400).split("}")[0])?.[1] ?? "";
      const whole = t.trim();
      if (/^(https?:)?\/\/\S+$/i.test(whole)) put(whole);
      for (const m of t.matchAll(/["'`]([^"'`\s<>]{1,2000}?\.(?:m3u8|mpd|mp4|mkv|webm|vtt|srt|ass)(?:[?#][^"'`\s<>]*)?)["'`]/gi)) if (!/%2F/i.test(m[1]) || /^https?:/.test(m[1])) put(m[1], label(m.index));
      for (const m of t.matchAll(/https?:\/\/[^"'`\s<>\\]+?\.m3u8(?:\?[^"'`\s<>\\]*)?/gi)) put(m[0], label(m.index));
      // Link không có đuôi nhưng khai rõ là HLS.
      for (const m of t.matchAll(/(?:file|src|source|url)["']?\s*[:=]\s*["'`](https?:\/\/[^"'`\s<>]+)["'`]([^{}]{0,200})/gi)) if (/mpegurl|["']hls["']/i.test(m[2])) put(m[1], label(m.index), true);
      // Đuôi lạ (.vl, .txt, .bin...) do trang tự đặt: ghi lại để tải thử và xét theo nội dung.
      for (const m of t.matchAll(/(?:([\w-]+)["']?\s*[:=]\s*|[(,[]\s*)["'`]((?:https?:)?\/[^"'`\s<>]{3,2000})["'`]/gi)) {
        const u = join(m[2], url), ext = u && (/\.([a-z0-9]{1,5})$/i.exec(u.pathname)?.[1] ?? "").toLowerCase();
        if (!u || BLANK.test(m[2]) || JUNK.test(u.hostname) || ASSET.test(u.pathname) || VIDEO.test(u.pathname) || SUB.test(u.pathname) || /^(html?|php|aspx?|jsp|map|mp3|zip|rar|pdf|apk|exe|vn|com|net)$/.test(ext) || u.href === url) continue;
        const named = /^(file|src|sources?|link|stream|hls|manifest|playlist|m3u8?|video|url|link_?m3u8|(video|stream|hls|play)_?(url|src|link))$/i.test(m[1] ?? ""), looks = /manifest|playlist|master|(^|[/_-])(hls|m3u8)([/_-]|$)/i.test(u.pathname);
        if ((ext && (named || looks) && !/^\d+$/.test(ext)) || (!ext && named && looks)) maybe.add(u.href);
      }
      for (const m of t.matchAll(/<iframe[^>]+?src\s*=\s*\\?["']([^"'\\]+)/gi)) frame(m[1]);
      for (const m of t.matchAll(/["'`]([^"'`\s<>]*%(?:2F|3A)[^"'`\s<>]*)["'`]/gi)) try { scan(decodeURIComponent(m[1]), depth + 1); } catch {}
      for (const m of t.matchAll(/(atob\(\s*)?["'`]([A-Za-z0-9+/_-][A-Za-z0-9+/_\s-]{10,20000}={0,2})["'`]/g)) {
        const v = unbase(m[2]);
        if (!v) continue;
        if (m[1] && /^(https?:)?\/\/\S+$/.test(v.trim()) && !VIDEO.test(v)) {
          // atob() ra link không có đuôi: là luồng nếu nằm trong khai báo nguồn phát, không thì là khung nhúng.
          const around = t.slice(Math.max(0, m.index - 60), m.index + m[0].length + 200);
          if (/mpegurl|(file|sources?)["']?\s*[:=][^,;]*$/i.test(around.slice(0, 60)) || /mpegurl/i.test(around)) put(v.trim(), label(m.index), !ASSET.test(v.trim())); else frame(v.trim());
        } else scan(/^[A-Za-z0-9+/_=-]{20,}$/.test(v) ? `"${v}"` : v, depth + 1);
      }
    })(source, 0);
    return { streams, subs, frames, maybe, frame };
  }

  // ---------- Trang phim ----------
  const EP = /^(?:(?:tập|tap|episode|ep)\s*)?0*(\d{1,4})\s*(?:[a-z]|end|\+|[-.&]\s*\d+)?$|^(?:tập\s*)?full$/i;
  const WATCH = /^(xem\s*(phim|ngay|online|full)?|phát|watch(\s*(now|online|movie))?|play(\s*now)?)$/i;
  const epName = (s) => (/^\d/.test(s) ? "Tập " + s : s);

  /** Các nhóm tập: link hoặc nút đứng cạnh nhau, chữ là số tập. */
  function episodes(doc, base) {
    const groups = new Map(), here = pathOf(base);
    for (const a of doc.querySelectorAll("a[href],[data-link],[data-embed],[data-href],[data-url]")) {
      const n = text(a) || a.getAttribute("title") || "";
      if (!EP.test(n) || a.closest(PAGER + ',nav,header,footer,[class*="rating" i],[class*="star" i]')) continue;
      const direct = ["data-link", "data-embed", "data-url", "data-href"].map((k) => a.getAttribute(k)).find((v) => v && /^(https?:)?\/|^\//.test(v));
      const u = join(direct ?? "", base) && direct ? join(direct, base) : linkOf(a, base);
      if (!u || (!direct && bare(u.host) !== bare(base.host)) || /\/page\/\d|[?&]page=/.test(u.href)) continue;
      let p = a.parentElement;
      while (p?.parentElement && p !== doc.body && [...p.querySelectorAll("a,button,[data-link],[data-embed],[data-href],[data-url]")].filter((x) => EP.test(text(x))).length < 2) p = p.parentElement;
      if (!groups.has(p)) groups.set(p, new Map());
      const g = groups.get(p);
      if (![...g.values()].some((x) => x.u === u.href)) g.set(n + u.href, { name: epName(n.trim()), u: u.href });
    }
    const out = [];
    for (const [box, g] of groups) {
      const list = [...g.values()], nums = list.map((x) => +(/\d+/.exec(x.name)?.[0] ?? 0));
      // Bộ lọc theo năm cũng là một dãy số.
      if (list.length > 1 && nums.every((x) => x >= 1950 && x <= 2100)) continue;
      if (list.length === 1 && new URL(list[0].u).pathname === here) continue;
      if (out.some((o) => o.list.length === list.length && o.list.every((x, i) => x.u === list[i].u))) continue;
      // Tên máy chủ: dòng chữ ngắn ngay phía trên nhóm.
      let server = "";
      for (let e = box, i = 0; e && !server && i < 3; e = e.parentElement, i++) {
        const prev = e?.previousElementSibling, inner = e?.querySelector?.("h2,h3,h4,h5,strong,[class*=server i],[class*=title i]");
        for (const x of [inner, prev]) { const s = text(x); if (s && s.length <= 40 && !EP.test(s) && !x.querySelector("a[href] + a[href]")) { server = s.replace(/[:：]\s*$/, ""); break; } }
      }
      out.push({ server, list });
    }
    const big = out.filter((o) => o.list.length > 1);
    return big.length ? big : out;
  }

  function parseWatch(html, url) {
    const doc = parse(html), base = new URL(url), d = dig(html, url);
    for (const s of doc.querySelectorAll('script[type*="json"]')) {
      try { (function walk(x) { if (typeof x === "string") { if (VIDEO.test(x) && /^(https?:)?\//.test(x)) for (const k of dig(`"${x}"`, url).streams.keys()) if (!d.streams.has(k)) d.streams.set(k, ""); } else if (x && typeof x === "object") Object.values(x).forEach(walk); })(JSON.parse(s.textContent)); } catch {}
    }
    for (const f of doc.querySelectorAll("iframe,embed,[data-embed],[data-iframe],[data-link]"))
      for (const k of ["src", "data-src", "data-lazy-src", "data-embed", "data-iframe", "data-link"]) if (!EP.test(text(f))) d.frame(f.getAttribute(k)?.replace(/^\\?"|\\?"$/g, "")); // HTML nằm trong JSON còn dấu \".
    // Link nhúng thuộc về một tập thì không phải trình phát của trang này.
    const eps = episodes(doc, base);
    let watch = "";
    for (const a of doc.querySelectorAll("a[href]")) {
      const u = linkOf(a, base);
      if (u && bare(u.host) === bare(base.host) && pathOf(u) !== pathOf(base) && u.pathname !== "/" && WATCH.test(text(a) || a.getAttribute("title") || "")) { watch = u.href; break; }
    }
    const rank = (u) => (/m3u8/i.test(u) ? 0 : /\.mpd/i.test(u) ? 1 : 2);
    return {
      streams: [...d.streams].map(([u, label]) => ({ url: u, label })).sort((a, b) => rank(a.url) - rank(b.url)),
      subs: [...d.subs].slice(0, 30),
      frames: [...d.frames].sort((a, b) => /embed|player|play|video/i.test(b) - /embed|player|play|video/i.test(a)),
      maybe: [...d.maybe].slice(0, 3), episodes: eps, watch,
    };
  }

  const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "";
  const form = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v)).join("&");
  const wpAjax = (html, base) => { const u = join(/["']([^"'\s]*admin-ajax\.php)["']/i.exec(html.replaceAll("\\/", "/"))?.[1] ?? "/wp-admin/admin-ajax.php", base); return u?.origin === base.origin ? u.href : ""; };
  /** Giao diện WordPress DooPlay: mỗi máy chủ là một nút có data-post, data-nume, data-type. */
  function dooplay(html, base) {
    const out = [], url = wpAjax(html, base);
    for (const m of html.matchAll(/<\w+[^>]*\sdata-nume\s*=[^>]*>/gi)) {
      const post = attr(m[0], "data-post"), nume = attr(m[0], "data-nume"), type = attr(m[0], "data-type");
      if (post && nume && type && !/trailer/i.test(nume) && url) out.push({ url, body: form({ action: "doo_player_ajax", post, nume, type }) });
    }
    return out.slice(0, 3);
  }
  /** Giao diện WordPress HaLim, hay gặp ở trang phim Việt: cấu hình nằm trong biến halim_cfg. */
  function halim(html, base) {
    const t = html.replaceAll("\\/", "/");
    if (!/halim_cfg|halim-player|halimmovies/i.test(t)) return [];
    const get = (...ks) => { for (const k of ks) { const v = new RegExp(`["']?\\b${k}["']?\\s*[:=]\\s*["']?([^"',;}\\s<>]+)`, "i").exec(t)?.[1]; if (v) return v; } return ""; };
    const id = get("post_id", "postid"), ep = get("episode_slug", "episode"), sv = get("server_id", "server") || "1", nonce = get("nonce") || attr(t, "data-nonce");
    if (!id) return [];
    const out = [], player = join(get("player_url"), base);
    if (get("player_url") && player?.origin === base.origin) { for (const [k, v] of [["episode_slug", ep], ["server_id", sv], ["subsv_id", ""], ["post_id", id], ["nonce", nonce], ["custom_var", ""]]) player.searchParams.set(k, v); out.push({ url: player.href }); }
    const url = join(get("ajax_url"), base)?.origin === base.origin && get("ajax_url") ? join(get("ajax_url"), base).href : wpAjax(html, base);
    if (url) out.push({ url, body: form({ action: "halim_ajax_player", nonce, episode: /\d+/.exec(ep)?.[0] ?? ep, server: sv, postid: id }) });
    return out;
  }
  /** Lệnh gọi ngầm viết thẳng trong mã trang: $.post("/ajax/player", {id: 5}), fetch("/api/source/7")... Chỉ gọi khi biết đủ tham số. */
  function inlineCalls(html, base) {
    const out = [], t = html.replaceAll("\\/", "/"), vars = varsOf(t);
    const want = /ajax|api|source|player|embed|getlink|get_link|stream|link|episode|load/i, never = /login|register|logout|comment|rating|rate|vote|like|report|search|track|count|view|follow|bookmark|delete|remove|upload|cart|pay/i;
    const fields = (src) => {
      const o = {};
      for (const m of (src ?? "").matchAll(/["']?([\w$-]+)["']?\s*:\s*(?:(["'])(.*?)\2|(-?\d+(?:\.\d+)?)|([A-Za-z_$][\w$.]*))/g)) { const v = m[3] ?? m[4] ?? vars.get(m[5]); if (v == null) return null; o[m[1]] = v; }
      return o;
    };
    const add = (raw, method, data) => {
      const u = !BLANK.test(raw) && join(raw, base);
      if (!u || u.origin !== base.origin || u.href === base.href || ASSET.test(u.pathname) || VIDEO.test(u.pathname) || !want.test(u.pathname + u.search) || never.test(u.pathname + u.search)) return;
      const o = fields(data);
      if (!o) return;
      if (/post/i.test(method)) { if (Object.keys(o).length) out.push({ url: u.href, body: form(o) }); }
      else { for (const [k, v] of Object.entries(o)) u.searchParams.set(k, v); out.push({ url: u.href }); }
    };
    for (const m of t.matchAll(/(?:\$|jQuery|axios)\.(post|get|getJSON)\(\s*["'`]([^"'`\s]+)["'`]\s*(?:,\s*\{([^{}]*)\})?/g)) add(m[2], m[1], m[3]);
    for (const m of t.matchAll(/\.ajax\(\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)?)/g)) { const u = /\burl\s*:\s*["'`]([^"'`\s]+)["'`]/.exec(m[1])?.[1]; if (u) add(u, /(?:type|method)\s*:\s*["'](\w+)/i.exec(m[1])?.[1] ?? "get", /data\s*:\s*\{([^{}]*)\}/.exec(m[1])?.[1]); }
    for (const m of t.matchAll(/\bfetch\(\s*["'`]([^"'`\s]+)["'`]\s*(\)|,\s*\{[^;]{0,400})/g)) add(m[1], /method\s*:\s*["'](\w+)/i.exec(m[2])?.[1] ?? "get", /URLSearchParams\(\s*\{([^{}]*)\}/.exec(m[2])?.[1]);
    const seen = new Set();
    return out.filter((c) => { const k = c.url + (c.body ?? ""); return !seen.has(k) && seen.add(k); }).slice(0, 3);
  }
  /** Trang phát nằm trong câu trả lời JSON: {"embed_url": "https://..."}. */
  function framesIn(t, url) {
    const out = [];
    let root;
    try { root = JSON.parse(t); } catch { return out; }
    (function walk(x, name, d) {
      if (d > 6) return;
      if (typeof x === "string") { const u = /^(https?:)?\/\//.test(x) && /embed|iframe|player|link|url|src|file|source/i.test(name) && !BLANK.test(x) && join(x, url); if (u && !JUNK.test(u.hostname) && !ASSET.test(u.pathname) && !VIDEO.test(u.pathname)) out.push(u.href); }
      else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) walk(v, Array.isArray(x) ? name : k, d + 1);
    })(root, "", 0);
    return out;
  }

  /** Chạy các hướng cùng lúc, hướng đứng trước được ưu tiên. Có kết quả rồi thì chỉ đợi hướng ưu tiên hơn thêm `grace` ms. */
  function race(jobs, grace = 400) {
    if (jobs.length < 2) return Promise.resolve(jobs[0] ?? null);
    return new Promise((ok, no) => {
      const got = jobs.map(() => undefined);
      let late = false, timer = 0;
      const look = () => {
        for (const g of got) { if (g) { clearTimeout(timer); return ok(g); } if (g === undefined && !late) break; }
        if (got.every((g) => g !== undefined)) return ok(got.find(Boolean) ?? null);
        if (got.some(Boolean) && !timer) timer = setTimeout(() => { late = true; look(); }, grace);
      };
      jobs.forEach((j, n) => Promise.resolve(j).then((v) => { got[n] = v || null; look(); }, no));
    });
  }

  /**
   * Trang chỉ đưa trình phát ra khi POST tới /ajax.php (kiểu vlxx_server=1&id=3235&server=1).
   * `sure`: mã trang có nhắc tới cách này; không thì chỉ thử một lần khi hết cách khác.
   */
  function ajaxCalls(html, url) {
    const base = new URL(url), ids = [], add = (v) => { if (v && !ids.includes(v)) ids.push(v); };
    const named = /["'`]((?:[^"'`\s<>]*\/)?ajax\.php)["'`?]/i.exec(html.replaceAll("\\/", "/"))?.[1];
    const sure = !!named || /\b\w+_server\b|\bserver\(\s*\d+\s*,\s*\d+\s*\)/i.test(html);
    // Số phim: trong link, trong nút chọn máy chủ, ở khung phát, rồi mới tới biến trong mã trang.
    add(/(?:^|[/_-])0*(\d{2,})(?=\/?$|\.html?$|\/)/.exec(base.pathname.replace(/\/(page|trang)\/\d+/i, ""))?.[1]);
    add(/\bserver\(\s*\d+\s*,\s*["']?(\d+)/i.exec(html)?.[1]);
    add(/<[^>]+id\s*=\s*["'](?:video|player)[^>]*?\sdata-id\s*=\s*["'](\d+)/i.exec(html)?.[1]);
    add(/\b(?:video_?|movie_?|film_?|post_?)id["']?\s*[:=]\s*["']?(\d{2,})/i.exec(html)?.[1]);
    const rules = [...dooplay(html, base), ...halim(html, base)];
    if (rules.length) return { sure: true, calls: rules };
    const to = join(named || "/ajax.php", base), key = /\b(\w+_server)\b/.exec(html)?.[1] ?? "vlxx_server";
    if (!to || to.origin !== base.origin) return { sure: false, calls: [] };
    const calls = ids.slice(0, 2).flatMap((id) => [1, 2].map((n) => ({ url: to.href, body: `${key}=${n}&id=${id}&server=${n}` })));
    return { sure, calls: sure ? calls : calls.slice(0, 1) };
  }

  /**
   * Đi từ trang phim tới link luồng. `get(url, referer, body)` trả về nội dung trang, có `body` thì gửi POST.
   * Trả về { episodes } nếu trang có nhiều tập, hoặc { streams, subs, page } khi tìm thấy luồng.
   * Các khung nhúng và lệnh AJAX độc lập được tải cùng lúc; có kết quả tốt thì các hướng còn lại dừng.
   * `check(streams, page)`: xem nội dung thật rồi bỏ link hỏng, giả, quá ngắn (Finder.check). `log` nhận từng bước để nút Kiểm tra nguồn hiển thị.
   */
  async function resolve(url, get, { log = () => {}, eps: wantEps = true, max = 10, check = null } = {}) {
    const seen = new Set(), subs = new Set();
    let left = max, found = null, over = false;
    const good = async (list, page) => {
      if (!check || !list.length) return list;
      const r = await check(list, page);
      if (r.length < list.length) log(`Bỏ ${list.length - r.length} link hỏng, giả hoặc ngắn dưới 3 phút`);
      return r;
    };
    async function visit(u, referer, depth) {
      if (seen.has(u) || left <= 0 || over) return null;
      seen.add(u); left--;
      // Link đuôi lạ: chỉ cần xem vài KB đầu là biết có phải luồng không.
      if (depth > 8 && check) { const r = await good([{ url: u, label: "" }], referer); log(`Xem ${u}: ${r.length ? "là luồng phát" : "không phải luồng"}`); return r.length ? { streams: r, page: referer } : null; }
      let html;
      try { html = await get(u, referer); }
      catch (e) { log(`GET ${u}: ${e.message ?? e}`); if (!depth) throw e; return null; }
      if (over) return null;
      if (/^\s*#EXTM3U/.test(html)) {
        log(`GET ${u}: đây là luồng HLS`);
        // Người dùng đưa thẳng link luồng thì phát, ngắn dài gì cũng được.
        const r = depth ? await good([{ url: u, label: "" }], referer || u) : [{ url: u, label: "" }];
        return r.length ? { streams: r, page: referer || u } : null;
      }
      // Link đuôi lạ mà không phải HLS thì thôi, không coi như trang web.
      if (depth > 8) { log(`GET ${u}: không phải luồng HLS`); return null; }
      const w = parseWatch(html, u);
      w.subs.forEach((s) => subs.add(s));
      log(`GET ${u}: ${w.streams.length} luồng, ${w.frames.length} khung nhúng, ${w.episodes.reduce((n, g) => n + g.list.length, 0)} tập`);
      if (wantEps && !found && w.episodes.some((g) => g.list.length > 1)) { const here = await good(w.streams, u); found ??= { episodes: w.episodes, here: here.length ? { url: u, streams: here } : null }; }
      if (found && wantEps) return null;
      const ajax = ajaxCalls(html, u);
      // Bước 1: thứ trang chỉ thẳng ra.
      const first = [];
      if (ajax.sure) first.push(post(ajax.calls, u, depth));
      if (w.streams.length) first.push(good(w.streams, u).then((r) => r.length && { streams: r, page: u }));
      const direct = await race(first);
      if (direct || over || (found && wantEps)) return direct;
      // Bước 2: link chưa rõ, lệnh gọi ngầm và khung nhúng, cùng lúc.
      const next = w.maybe.filter((m) => !w.frames.includes(m)).map((m) => visit(m, u, 9));
      if (depth < 4) next.push(...w.frames.slice(0, 4).map((f) => visit(f, u, depth + 1)));
      if (!ajax.sure) next.push(post(inlineCalls(html, new URL(u)), u, depth));
      const deep = await race(next);
      if (deep || over || (found && wantEps) || depth >= 4) return deep;
      // Bước 3: sang trang xem, rồi mới đoán.
      const on = w.watch || w.episodes[0]?.list[0]?.u;
      const r = on && on !== u ? await visit(on, u, depth + 1) : null;
      return r || found || ajax.sure ? r : post(ajax.calls, u, depth);
    }
    async function post(calls, u, depth) {
      for (const c of calls) {
        const name = c.body ? `POST ${c.url} ${c.body}` : `GET ${c.url}`;
        if (over || seen.has(name) || left <= -4) return null;
        seen.add(name); left--;
        let t;
        try { t = await get(c.url, u, c.body); } catch (e) { log(`${name}: ${e.message ?? e}`); continue; }
        // Trả về cả một trang web nghĩa là địa chỉ này không phải nơi lấy trình phát.
        if (t.length > 50000 || /<html[\s>]/i.test(t)) { log(`${name}: không trả về trình phát`); return null; }
        const w = parseWatch(t, c.url), frames = [...new Set([...w.maybe, ...w.frames, ...framesIn(t, c.url)])];
        log(`${name}: ${w.streams.length} luồng, ${frames.length} khung nhúng`);
        w.subs.forEach((s) => subs.add(s));
        const mine = await good(w.streams, u);
        if (mine.length) return { streams: mine, page: u };
        left = Math.max(left, 3);
        const r = await race(frames.slice(0, 3).map((f) => visit(f, u, Math.min(depth + 1, 4))));
        if (r) return r;
      }
      return null;
    }
    const r = await visit(url, "", 0);
    over = true;
    if (found) return { ...found, subs: [...subs] };
    return r ? { ...r, subs: [...subs] } : { streams: [], subs: [...subs], page: url };
  }

  /** Các link phát nằm trong một đoạn JSON hay mã, cho bộ tìm link khi trang ngầm nhận được câu trả lời của API. */
  const links = (text, url) => { const d = dig(text, url); return [...d.streams.keys(), ...d.maybe].slice(0, 8); };

  return { parseList, parseWatch, resolve, links };
})();
if (typeof module !== "undefined") module.exports = { Site };
