"use strict";
// Những gì giữ trong WebView: lịch sử xem, danh sách phim đã tải.
// ---------- Lịch sử xem ----------
/** Mở kho lưu trong WebView. Lỗi thì trả undefined, app vẫn chạy như không có dữ liệu cũ. */
let db;
async function store(name, kind, fn) {
  try {
    db ??= await new Promise((ok, no) => {
      const r = indexedDB.open("movies", 2);
      r.onupgradeneeded = () => {
        for (const n of ["lists", "history"]) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n);
      };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
    return await new Promise((ok, no) => {
      const r = fn(db.transaction(name, kind).objectStore(name));
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  } catch { return undefined; }
}

// Hai loại bản ghi: vị trí của từng tập { t, d, done, at } và mục "đang xem" { last, name, ep, at, ... }.
const watched = (() => {
  const all = new Map(), MAX = 2000;
  return {
    get: (k) => all.get(k),
    list: () => [...all.values()],
    put(k, v) { all.set(k, v); store("history", "readwrite", (s) => s.put(v, k)); },
    drop(k) { all.delete(k); store("history", "readwrite", (s) => s.delete(k)); },
    async load() {
      const keys = await store("history", "readonly", (s) => s.getAllKeys()), vals = await store("history", "readonly", (s) => s.getAll());
      if (!keys || !vals) return;
      const pairs = keys.map((k, n) => [k, vals[n]]).sort((a, b) => b[1].at - a[1].at);
      for (const [k] of pairs.splice(MAX)) store("history", "readwrite", (s) => s.delete(k));
      for (const [k, v] of pairs) all.set(k, v);
    },
  };
})();
const siteOf = (s) => (s ? host(s.list) : "");
const movieKey = (s, m) => `m:${siteOf(s)}:${m.slug}`;
/** Link m3u8 của API thay đổi theo thời gian, nên tập phim được nhớ theo tên phim và tên tập. */
const keyOf = (i) => i.key || i.url;

/** Vị trí để xem tiếp: bỏ qua nếu mới xem vài giây hoặc đã xem gần hết. */
function resumeAt(i) {
  const h = watched.get(keyOf(i));
  return h && !h.done && h.t > 30 ? h.t : 0;
}
function track(p, done = false) {
  // Kênh trực tiếp không có thời lượng thì không nhớ.
  if (!p?.duration || !p.seekable || (!done && p.time < 5)) return;
  done ||= p.time > p.duration * 0.95;
  p.trackedAt = p.time;
  const i = p.item, at = Date.now(), key = keyOf(i);
  watched.put(key, { t: p.time, d: p.duration, done, at });
  const mv = i.movie;
  const k = mv ? `m:${mv.site}:${mv.slug}` : "i:" + key;
  watched.put(k, { key: k, last: key, at, name: mv?.name ?? i.name, ep: mv ? i.epName ?? i.name : "", thumb: mv?.thumb ?? "", movie: mv,
    item: { name: i.name, title: i.title, url: i.url, stream: i.stream, referer: i.referer, user_agent: i.user_agent, mode: i.mode, page: i.page, key: i.key, movie: mv, epName: i.epName } });
}

let recents = [];
function listRecents() {
  recents = watched.list().filter((h) => h.last).sort((a, b) => b.at - a.at).map((h) => {
    const e = watched.get(h.last);
    return { ...h, id: h.key, sub: [h.ep, e && (e.done ? "Đã xem" : `${fmt(e.t)} / ${fmt(e.d)}`)].filter(Boolean).join(" · "),
      head: { referer: h.item.referer || (h.movie?.slug.startsWith("/") ? originOf(h.item.url) : ""), userAgent: h.item.user_agent || browserUA } };
  });
}
async function openRecent(h) {
  const src = h.movie && settings.sources.find((s) => siteOf(s) === h.movie.site);
  if (!src) {
    const own = items.find((i) => i.url === h.item.url) ?? { ...h.item, id: h.key };
    return start(own, resumeAt(own), false, [own]);
  }
  // Phim từ API: lấy lại danh sách tập để có link mới và thấy tập mới ra.
  if (settings.source !== src.id) { settings.source = src.id; $("source").value = src.id; feed = { list: [], at: 0, page: 0, end: true }; }
  settings.tab = "api"; resetSearch(); save();
  await openMovie({ id: h.movie.slug, slug: h.movie.slug, name: h.movie.name, thumb: h.movie.thumb }, h.last);
}

// Danh sách phim của mỗi API được giữ 3 ngày, gồm mọi trang đã tải. Kết quả tìm kiếm và các tập không lưu.
const KEEP_MS = 3 * 24 * 3600e3;
const cache = {
  get: (key) => store("lists", "readonly", (s) => s.get(key)),
  put: (key, v) => store("lists", "readwrite", (s) => s.put(v, key)),
  drop: (key) => store("lists", "readwrite", (s) => s.delete(key)),
};

