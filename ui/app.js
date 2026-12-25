"use strict";
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);
const REVEAL_MS = 8000;

// ---------- Dữ liệu ----------
let items = [], shown = [], sel = null;
let settings = { volume: 80, ads: true, next: true, sources: [], source: 0, tab: "mine", quality: 0 };
let nextId = 1, saveTimer = 0;

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = 0;
    invoke("save_library", { data: { version: 1, items, settings } })
      .catch((e) => toast("Không lưu được danh sách: " + e));
  }, 300);
}

let toastTimer = 0;
function toast(msg) {
  $("toast").textContent = msg;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 4000);
}

/** Thêm vào danh sách. `head` (referer, user_agent) dùng cho mục chưa ghi sẵn giá trị riêng. */
function addEntries(list, group = "", head = {}) {
  const have = new Map(items.map((i) => [i.url, i]));
  let added = 0, changed = 0;
  for (const e of list) {
    const old = have.get(e.url);
    if (old) {
      // Nhập lại link cũ kèm Referer/User-Agent mới: cập nhật cho mục đang có.
      const up = Object.entries(head).filter(([k, v]) => v && old[k] !== v);
      if (up.length) { Object.assign(old, Object.fromEntries(up)); changed++; }
      continue;
    }
    const n = { id: nextId++, name: e.name, url: e.url, stream: e.stream || "", ...(e.page && { page: true }), ...(e.movie && { key: e.key, movie: e.movie, epName: e.epName, title: e.title }), group: group || e.group,
      referer: e.referer || head.referer || "", user_agent: e.user_agent || head.user_agent || "", fav: false, mode: "auto" };
    items.push(n); have.set(n.url, n);
    added++;
  }
  const dup = list.length - added - changed;
  toast(list.length ? [`Đã thêm ${added} mục`, changed && `cập nhật ${changed}`, dup && `bỏ qua ${dup} link trùng`].filter(Boolean).join(", ") : "Không tìm thấy link nào");
  if (added || changed) { refresh(); save(); }
}

// ---------- Ô chọn Referer và User-Agent, dùng chung cho các hộp thoại ----------
const browserUA = navigator.userAgent;
const chromeV = /Chrome\/(\d+)/.exec(browserUA)?.[1] ?? "140";
const UAS = {
  "Chrome Windows": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeV}.0.0.0 Safari/537.36`,
  "Chrome Android": `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeV}.0.0.0 Mobile Safari/537.36`,
  "Safari iPhone": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
};
function fixReferer(v) {
  v = v.trim();
  if (!v) return "";
  try { return new URL(/^https?:\/\//i.test(v) ? v : "https://" + v).href; } catch { return v; }
}
function headerBox(id) {
  const root = $(id);
  const line = (text, placeholder) => {
    const l = document.createElement("label"), c = document.createElement("input");
    c.type = "checkbox"; l.append(c, text);
    const f = document.createElement("div"), i = document.createElement("input");
    f.className = "field"; i.placeholder = placeholder; i.setAttribute("aria-label", text); i.spellcheck = false; f.append(i);
    const sync = () => { f.hidden = !c.checked; };
    c.onchange = () => { sync(); if (c.checked) { if (!i.value) i.value = box.guess(i); i.focus(); } };
    root.append(l, f);
    return { c, i, f, sync };
  };
  const box = { guess: (i) => (i === ua.i ? UAS["Chrome Windows"] : box.hint()), hint: () => "" };
  const ref = line("Gửi Referer riêng", "https://trang-goc.com/"), ua = line("Gửi User-Agent riêng", "Mozilla/5.0 ...");
  const pick = document.createElement("select");
  pick.setAttribute("aria-label", "Mẫu User-Agent");
  pick.append(new Option("Chọn mẫu", ""), ...Object.keys(UAS).map((k) => new Option(k, k)));
  pick.onchange = () => { if (pick.value) ua.i.value = UAS[pick.value]; pick.value = ""; };
  ua.f.append(pick);
  box.set = (h = {}) => {
    for (const [l, v] of [[ref, h.referer], [ua, h.user_agent]]) { l.i.value = v || ""; l.c.checked = !!v; l.sync(); }
  };
  box.get = () => ({ referer: ref.c.checked ? fixReferer(ref.i.value) : "", user_agent: ua.c.checked ? ua.i.value.trim() : "" });
  return box;
}
const heads = Object.fromEntries(["addHdr", "eHdr", "sHdr", "impHdr"].map((id) => [id, headerBox(id)]));
const originOf = (u) => { try { return new URL(u).origin + "/"; } catch { return ""; } };
heads.addHdr.hint = () => originOf(parsed[0]?.url);
heads.eHdr.hint = () => originOf($("eUrl").value.trim());
heads.sHdr.hint = () => originOf($("sList").value.trim());

// ---------- Danh sách (chỉ vẽ những dòng đang thấy) ----------
const plain = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");

function refresh() {
  const groups = [...new Set(items.map((i) => i.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  const cur = $("group").value || "all";
  $("group").replaceChildren(
    new Option("Tất cả", "all"), new Option("Yêu thích", "fav"),
    ...groups.map((g) => new Option(g, "g:" + g)));
  $("group").value = cur;
  if ($("group").selectedIndex < 0) $("group").value = "all";
  $("groups").replaceChildren(...groups.map((g) => new Option("", g)));
  filter();
}

function filter() {
  const g = $("group").value, q = plain($("search").value.trim());
  shown = items.filter((i) =>
    (g === "all" || (g === "fav" ? i.fav : i.group === g.slice(2))) &&
    (!q || plain(i.name + " " + i.url).includes(q)));
  $("clear").disabled = !shown.length;
  draw();
}

// Ba kiểu danh sách dùng chung một khung: mục đã lưu, phim trong API, các tập của một phim.
const mode = () => (settings.tab !== "api" ? settings.tab : movie ? "eps" : "movies");
const rows = () => ({ mine: () => shown, movies, eps: () => episodes, recent: () => recents })[mode()]();
const rowH = () => (mode() === "movies" || mode() === "recent" ? 74 : 50);
function activate(r) {
  sel = r.id;
  if (mode() === "movies") openMovie(r);
  else if (mode() === "recent") openRecent(r);
  else start(r, resumeAt(r), false, rows());
}

// Poster gốc thường rất lớn (một ảnh 1000x1500 chiếm khoảng 6 MB khi giải nén).
// Rust tải về và thu nhỏ, ở đây chỉ nhận đúng số điểm ảnh cần hiển thị.
const posters = new Map(), loading = new Set();
function paint(c, px) { c.getContext("2d", { willReadFrequently: true }).putImageData(px, 0, 0); }
function poster(url, w, h, from) {
  const c = document.createElement("canvas"), k = Math.max(1, devicePixelRatio);
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  if (!url) return c;
  const key = c.dataset.key = c.width + " " + url, px = posters.get(key);
  if (px) { posters.delete(key); posters.set(key, px); paint(c, px); return c; }
  if (loading.has(key)) return c;
  loading.add(key);
  const shownNow = () => [...document.querySelectorAll("canvas")].filter((x) => x.dataset.key === key);
  setTimeout(async () => {
    try {
      if (!shownNow().length) return; // Cuộn lướt qua thì không tải.
      const b = await invoke("poster", { url, w: c.width, h: c.height, ...(from?.head ?? srcHead()) });
      const px = new ImageData(new Uint8ClampedArray(b), c.width, c.height);
      posters.set(key, px);
      if (posters.size > 150) posters.delete(posters.keys().next().value);
      for (const x of shownNow()) paint(x, px);
    } catch { /* Ảnh hỏng hoặc sai định dạng: để khung trống. */ }
    finally { loading.delete(key); }
  }, 120);
  return c;
}

function draw() {
  const shown = rows(), ROW = rowH(), m = mode();
  $("rows").style.height = shown.length * ROW + "px";
  const top = $("list").scrollTop, h = $("list").clientHeight;
  const from = Math.max(0, Math.floor(top / ROW) - 3), to = Math.min(shown.length, Math.ceil((top + h) / ROW) + 3);
  document.body.classList.toggle("playing", !!play);
  document.body.classList.toggle("nosearch", m === "movies" && !!feed.html);
  const out = [];
  for (let n = from; n < to; n++) {
    const i = shown[n], r = document.createElement("div");
    r.className = "row" + (play?.item.id === i.id ? " on" : "") + (sel === i.id ? " sel" : "");
    r.style.top = n * ROW + "px";
    r.style.height = ROW + "px";
    r.dataset.n = n;
    r.setAttribute("role", "option");
    r.title = i.url || i.name;
    const t = document.createElement("div"), b = document.createElement("b"), s = document.createElement("small");
    b.textContent = i.name;
    s.textContent = m === "mine" ? [i.group, host(i.url)].filter(Boolean).join(" · ") : i.sub;
    t.append(b, s);
    const h = m === "movies" ? null : m === "recent" ? watched.get(i.last) : watched.get(keyOf(i));
    if (h) {
      if (m !== "recent") s.textContent += h.done ? " · Đã xem" : " · Đang xem " + fmt(h.t);
      r.classList.toggle("done", h.done && m !== "recent");
      const p = document.createElement("i"); p.className = "seen";
      p.style.width = (h.done ? 100 : (h.t / h.d) * 100) + "%";
      r.append(p);
    } else if (m === "movies") {
      const w = watched.get(movieKey(source(), i));
      if (w) s.textContent = ["Đang xem " + w.ep, i.sub].filter(Boolean).join(" · ");
    }
    if (m !== "mine") {
      if (m === "movies" || m === "recent") r.append(poster(i.thumb, 42, 60, i));
      r.append(t);
      if (m === "recent") {
        const x = document.createElement("button");
        x.className = "forget"; x.textContent = "Bỏ"; x.title = "Bỏ khỏi danh sách đang xem";
        r.append(x);
      }
      out.push(r);
      continue;
    }
    const f = document.createElement("button");
    f.className = "fav" + (i.fav ? " yes" : "");
    f.textContent = i.fav ? "★" : "☆";
    f.setAttribute("aria-label", "Yêu thích");
    const e = document.createElement("button");
    e.className = "edit"; e.textContent = "Sửa";
    r.append(t, f, e);
    out.push(r);
  }
  $("rows").replaceChildren(...out);
}
function host(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } }

$("list").addEventListener("scroll", () => { draw(); more(); }, { passive: true });
$("rows").addEventListener("click", (ev) => {
  const row = ev.target.closest(".row"); if (!row) return;
  const item = rows()[+row.dataset.n]; if (!item) return;
  if (ev.target.classList.contains("fav")) { item.fav = !item.fav; filter(); save(); }
  else if (ev.target.classList.contains("edit")) edit(item);
  else if (ev.target.classList.contains("forget")) { watched.drop(item.key); listRecents(); draw(); }
  else activate(item);
});
$("list").addEventListener("keydown", (ev) => {
  const shown = rows(), ROW = rowH(), n = shown.findIndex((i) => i.id === sel);
  if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
    ev.preventDefault(); ev.stopPropagation();
    const m = Math.max(0, Math.min(shown.length - 1, n + (ev.key === "ArrowDown" ? 1 : -1)));
    if (!shown[m]) return;
    sel = shown[m].id;
    const l = $("list"), y = m * ROW;
    if (y < l.scrollTop) l.scrollTop = y;
    else if (y + ROW > l.scrollTop + l.clientHeight) l.scrollTop = y + ROW - l.clientHeight;
    draw();
  } else if (ev.key === "Enter" && shown[n]) activate(shown[n]);
});
$("search").addEventListener("input", () => {
  if (mode() === "mine") { $("list").scrollTop = 0; return filter(); }
  typed();
});
$("group").addEventListener("change", () => { $("list").scrollTop = 0; filter(); });

// ---------- Kho phim (API) ----------
let searchTimer = 0, movie = null, episodes = [], allEpisodes = [], listTop = 0;
let feed = { list: [], at: 0, page: 0, pages: 0, total: 0, busy: false, end: true, error: "" };
const source = () => settings.sources.find((s) => s.id === settings.source);
const srcHead = () => ({ referer: source()?.referer || (feed.html ? originOf(source().list) : ""), userAgent: source()?.user_agent || browserUA });
const getPage = async (url) => MovieApi.read(await invoke("fetch_text", { url, ...srcHead() }));
/** Tải trang cho nguồn trang web, có `body` thì gửi POST. Referer là trang dẫn tới nó, trừ khi người dùng đặt Referer riêng. */
const siteGet = (own, ua, start) => (url, referer, body) => invoke("fetch_text", { url, body, referer: own || (referer ? pageReferer(referer, url) : originOf(start)), userAgent: ua || browserUA });
/** Như trình duyệt: khác tên miền thì chỉ gửi phần gốc. */
const pageReferer = (from, to) => (originOf(from) === originOf(to) ? from : originOf(from));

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

const movies = () => feed.list;

// ---------- Tìm phim ----------
// `query` là từ khoá đang áp dụng cho danh sách, khác với chữ đang gõ trong ô tìm.
let query = "", home = null, hints = [], hintAt = -1, hintSeq = 0;
const hintCache = new Map();

function typed() {
  clearTimeout(searchTimer);
  const q = $("search").value.trim(), n = ++hintSeq;
  if (!q) { closeHints(); if (query) search(""); return; }
  if (q.length < 2 || !source()) return closeHints();
  searchTimer = setTimeout(async () => {
    const url = MovieApi.searchUrl(source(), q, 1);
    let list = hintCache.get(url);
    if (!list) {
      if ($("suggest").hidden) showHints([], "Đang tìm…");
      try { list = MovieApi.parseList((await getPage(url)).json, url).movies; hintCache.set(url, list); }
      catch (e) { if (n === hintSeq) showHints([], "Không tìm được: " + (e.message ?? e)); return; }
      if (hintCache.size > 50) hintCache.delete(hintCache.keys().next().value);
    }
    if (n === hintSeq) showHints(list.slice(0, 7), list.length ? "" : "Không có phim nào khớp");
  }, 300);
}
function showHints(list, note) {
  hints = list; hintAt = -1;
  const out = list.map((m, n) => {
    const d = document.createElement("div"); d.className = "hint"; d.dataset.n = n; d.setAttribute("role", "option");
    const img = poster(m.thumb, 32, 46);
    const t = document.createElement("div"), b = document.createElement("b"), s = document.createElement("small");
    b.textContent = m.name; s.textContent = m.sub; t.append(b, s); d.append(img, t);
    return d;
  });
  const last = document.createElement("div");
  last.className = note ? "note" : "hint all";
  last.textContent = note || "Xem tất cả kết quả";
  $("suggest").replaceChildren(...out, last);
  $("suggest").hidden = false;
}
function closeHints() { hintSeq++; clearTimeout(searchTimer); hints = []; hintAt = -1; $("suggest").hidden = true; }

/** Đưa kết quả tìm vào danh sách. Từ khoá rỗng: trở lại danh sách phim, đúng chỗ đang xem dở. */
function search(q) {
  closeHints();
  if (q === query) return;
  if (!query) home = { feed, top: $("list").scrollTop };
  query = q;
  if (q || !home) return browse();
  feed = home.feed; draw(); $("list").scrollTop = home.top; home = null;
  draw(); feedStatus(); more();
}
function resetSearch() { closeHints(); query = ""; home = null; $("search").value = ""; }

$("search").addEventListener("keydown", (e) => {
  if (mode() === "mine" || e.isComposing) return;
  const opts = [...$("suggest").querySelectorAll(".hint")];
  if (e.key === "Escape" && !$("suggest").hidden) { e.preventDefault(); return closeHints(); }
  if (e.key === "Enter") {
    if (hints[hintAt]) { const m = hints[hintAt]; closeHints(); return openMovie(m); }
    return search($("search").value.trim());
  }
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && opts.length) {
    e.preventDefault();
    hintAt = (hintAt + (e.key === "ArrowDown" ? 1 : hintAt < 0 ? 0 : -1) + opts.length) % opts.length;
    opts.forEach((o, n) => o.classList.toggle("sel", n === hintAt));
  }
});
$("suggest").addEventListener("mousedown", (e) => e.preventDefault());
$("suggest").addEventListener("click", (e) => {
  const h = e.target.closest(".hint"); if (!h) return;
  if (h.dataset.n == null) return search($("search").value.trim());
  const m = hints[+h.dataset.n]; closeHints(); openMovie(m);
});
$("search").addEventListener("blur", closeHints);
$("search").addEventListener("focus", () => { if (mode() !== "mine" && $("search").value.trim() !== query) typed(); });

function status(text, retry = false) { $("statusText").textContent = text; $("retry").hidden = !retry; }
function feedStatus() {
  if (movie) return;
  if (!source()) return status("Chưa có nguồn nào. Bấm Thêm để dán link.");
  if (feed.error) return status(feed.error, true);
  if (feed.busy) return status(`Đang tải trang ${feed.page + 1}…`);
  const n = feed.list.length.toLocaleString("vi");
  status(n === "0" ? (query ? `Không có phim nào khớp "${query}"` : "Không có phim nào") : query ? `${feed.total ? feed.total.toLocaleString("vi") : n} kết quả cho "${query}"` : `Đã tải ${n}${feed.total ? " / " + feed.total.toLocaleString("vi") : ""} phim, trang ${feed.page}${feed.pages ? "/" + feed.pages : ""}. Cập nhật ${new Date(feed.at).toLocaleString("vi", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}`);
}

/** Mở danh sách phim: dùng bản đã lưu nếu chưa quá 3 ngày, `fresh` thì tải lại từ trang 1. */
async function browse(fresh = false) {
  clearTimeout(searchTimer);
  const src = source();
  const f = feed = { list: [], seen: new Set(), at: 0, page: 0, pages: 0, total: 0, dry: 0, busy: false, end: !src, error: "", key: src && !query ? src.list : "" };
  $("list").scrollTop = 0;
  draw(); feedStatus();
  if (f.key && !fresh) {
    f.busy = true;
    const c = await cache.get(f.key);
    if (f !== feed) return;
    f.busy = false;
    if (c && Date.now() - c.at < KEEP_MS) { restore(f, c); checkNew(f, src); }
  }
  more();
}
function restore(f, c) {
  Object.assign(f, c, { seen: new Set(c.list.map((m) => m.id)), error: "" });
  draw(); feedStatus();
}
function keep(f) {
  if (f.key) cache.put(f.key, { list: f.list, at: f.at, checked: f.checked, page: f.page, pages: f.pages, total: f.total, end: f.end, html: f.html, next: f.next, block: f.block });
}
/** Đang dùng danh sách đã lưu: tải ngầm trang 1 để đưa phim mới lên đầu. Không báo lỗi, vì danh sách cũ vẫn dùng được. */
async function checkNew(f, src) {
  if (!f.page || Date.now() - (f.checked ?? f.at) < 10 * 60e3) return;
  try {
    const url = MovieApi.sitePage(src.list, 1), got = await getPage(url);
    const r = got.html ? Site.parseList(got.html, url, { only: src.item, page: 1, key: f.block, detail: src.detail }) : MovieApi.parseList(got.json, url);
    if (f !== feed || !r.movies.length) return;
    const top = new Map(r.movies.map((m) => [m.id, m])), fresh = [...top.keys()].filter((id) => !f.seen.has(id)).length;
    // Cả trang đều mới: ở giữa có thể còn phim chưa biết, tải lại từ đầu mới đủ. Đang xem dở danh sách thì để lần sau.
    if (fresh === top.size) { if (!movie && !query && !$("list").scrollTop) browse(true); return; }
    f.list = [...top.values(), ...f.list.filter((m) => !top.has(m.id))];
    for (const id of top.keys()) f.seen.add(id);
    f.total = r.total || f.total; f.checked = Date.now();
    keep(f);
    // Giữ nguyên phim đang nhìn thấy khi có dòng chèn lên trên.
    if (movie) { if (listTop) listTop += fresh * 74; }
    else if (mode() === "movies") {
      const l = $("list"), at = l.scrollTop;
      draw(); if (at) { l.scrollTop = at + fresh * rowH(); draw(); }
    }
    if (fresh) toast(`Có ${fresh} phim mới`);
    feedStatus();
  } catch { /* Mất mạng: vẫn dùng danh sách đã lưu. */ }
}
$("refresh").onclick = () => browse(true);

/** Tải trang kế tiếp khi còn cách cuối danh sách chưa tới một màn hình. */
async function more() {
  const l = $("list"), f = feed, src = source();
  if (mode() !== "movies" || !src || f.busy || f.end || f.error) return;
  if (movies().length * rowH() - l.scrollTop > l.clientHeight * 2) return;
  f.busy = true; feedStatus();
  const q = query, page = f.page + 1;
  try {
    // Lần đầu chưa biết nguồn là JSON hay trang web nên tải đúng link đã dán.
    const url = q ? MovieApi.searchUrl(src, q, page) : page === 1 ? MovieApi.sitePage(src.list, 1)
      : !f.html ? MovieApi.pageUrl(src.list, page) : f.next && !src.list.includes("{page}") ? f.next : MovieApi.sitePage(src.list, page);
    const got = await getPage(url);
    if (page === 1) f.html = !!got.html;
    const r = got.html ? Site.parseList(got.html, url, { only: src.item, page, key: f.block, detail: src.detail }) : MovieApi.parseList(got.json, url);
    if (f !== feed) return;
    if (page === 1 && !r.found && !q) throw got.html ? "Không thấy phim nào trong trang này. Bấm Sửa rồi Kiểm tra nguồn để xem hỏng ở đâu" : "Không thấy danh sách phim (items có slug và name) trong JSON";
    const fresh = r.movies.filter((m) => !f.seen.has(m.id) && f.seen.add(m.id));
    f.list.push(...fresh);
    if (page === 1) f.at = Date.now();
    if (got.html) { f.next = r.next; f.block ||= r.key; }
    f.page = page; f.pages = r.pages || f.pages; f.total = r.total || f.total;
    // API bỏ qua "page" sẽ trả lại đúng các phim cũ: dừng sau vài lần.
    // Với danh sách lấy từ cache, phim mới đẩy phim cũ sang trang sau nên vài trang trùng là bình thường.
    f.dry = fresh.length ? 0 : f.dry + 1;
    f.end = !r.movies.length || f.dry >= (q ? 1 : 5) || (q && !f.pages && r.movies.length < 10) || (f.pages > 0 && page >= f.pages)
      // Trang có khung phân trang mà không còn link trang sau nghĩa là đã hết.
      || (f.html && r.pager && !r.next && !src.list.includes("{page}"));
    if (page === 1) f.checked = Date.now();
    keep(f);
  } catch (e) {
    if (f !== feed) return;
    // Trang web thường trả 404 khi đã hết trang.
    if (f.html && page > 1 && /lỗi 404/.test(String(e))) { f.end = true; f.busy = false; return feedStatus(); }
    f.error = String(e.message ?? e);
    // Mất mạng hoặc API hỏng: vẫn cho xem danh sách cũ.
    const old = page === 1 && f.key && await cache.get(f.key);
    if (f !== feed) return;
    if (old) { toast("Không làm mới được, đang dùng danh sách cũ. " + f.error); f.busy = false; return restore(f, old); }
  }
  f.busy = false;
  if (mode() === "movies") draw();
  feedStatus();
  more();
}
$("retry").onclick = () => { if (movie) openMovie(movie); else { feed.error = ""; more(); } };

/** `playKey`: mở phim rồi phát luôn tập này (từ thẻ Đang xem). */
async function openMovie(m, playKey = "") {
  if (!movie) listTop = $("list").scrollTop;
  movie = m; episodes = []; allEpisodes = [];
  showTab(); $("movieName").textContent = m.name; status("Đang lấy các tập…");
  let error = "";
  for (const url of MovieApi.detailUrls(source(), m.slug)) {
    try {
      // Phim lấy từ trang web: đi từ trang phim tới danh sách tập hoặc link luồng, chỉ bằng GET.
      const eps = m.slug.startsWith("/") ? await siteEpisodes(url, source()) : MovieApi.parseDetail((await getPage(url)).json);
      if (movie !== m) return;
      error = "Phim này chưa có link xem";
      if (!eps.length) continue;
      const mv = { site: siteOf(source()), slug: m.slug, name: m.name, thumb: m.thumb };
      allEpisodes = eps.map((e, n) => ({
        key: `e:${mv.site}:${m.slug}:${e.server}:${e.name}`, movie: mv, epName: e.name,
        id: `${m.slug}#${n}`, name: e.name, sub: e.server, server: e.server, title: `${m.name} - ${e.name}`,
        url: e.embed || e.stream, stream: e.stream, subs: e.subs, page: e.page, from: e.from, got: e.got, group: m.name, referer: source().referer || "", user_agent: source().user_agent || "", mode: "auto",
      }));
      const servers = [...new Set(allEpisodes.map((e) => e.server))];
      $("server").replaceChildren(...servers.map((s) => new Option(s, s)));
      $("server").hidden = servers.length < 2;
      $("keep").hidden = false;
      // Mở đúng máy chủ và tập đang xem dở.
      const last = allEpisodes.find((e) => e.key === (playKey || watched.get(movieKey(source(), m))?.last));
      if (last) { $("server").value = last.server; sel = last.id; }
      pickServer();
      if (last) reveal(episodes.indexOf(last));
      if (playKey && last) start(last, resumeAt(last), false, episodes);
      return;
    } catch (e) {
      if (movie !== m) return;
      error ||= String(e.message ?? e);
    }
  }
  status(error, true);
}
async function siteEpisodes(url, src) {
  const r = await Site.resolve(url, siteGet(src.referer, src.user_agent, src.list)), got = Date.now();
  if (r.episodes) {
    return r.episodes.flatMap((g, n) => g.list.map((e) => {
      const s = r.here?.url === e.u ? r.here.streams[0].url : "";
      return { server: g.server || (n ? "Máy chủ " + (n + 1) : "Trang web"), name: e.name, embed: e.u, stream: s, page: true, from: s && r.here.url, got, subs: s ? r.subs : [] };
    }));
  }
  if (!r.streams.length) return [{ server: "Trang web", name: "Full", embed: url, stream: "", page: true, subs: r.subs }];
  return r.streams.map((s, n) => ({ server: "Trang web", name: !s.label || /^auto$/i.test(s.label) ? (n ? "Nguồn " + (n + 1) : "Full") : s.label, embed: url, stream: s.url, page: true, from: r.page, got, subs: r.subs }));
}
function reveal(n) {
  const l = $("list"), y = n * rowH();
  if (y < l.scrollTop || y + rowH() > l.scrollTop + l.clientHeight) l.scrollTop = Math.max(0, y - l.clientHeight / 2);
  draw();
}
function pickServer() {
  episodes = allEpisodes.filter((e) => e.server === $("server").value);
  $("list").scrollTop = 0; draw(); status(`${episodes.length} tập`);
}
$("server").onchange = pickServer;
$("back").onclick = () => { movie = null; showTab(); $("list").scrollTop = listTop; draw(); feedStatus(); if (feed.page) more(); else browse(); };
$("keep").onclick = () => addEntries(episodes.map((e) => ({ ...e, name: e.title })), movie.name);

function showTab() {
  const m = mode();
  document.body.dataset.view = m;
  $("tabMine").setAttribute("aria-selected", m === "mine"); $("tabApi").setAttribute("aria-selected", settings.tab === "api"); $("tabRecent").setAttribute("aria-selected", m === "recent");
  $("search").placeholder = m === "mine" ? "Tìm theo tên hoặc link" : "Tìm phim";
  if (m === "eps") { $("server").hidden = true; $("keep").hidden = true; }
  $("list").scrollTop = 0; draw();
  if (!play) message(m === "recent" ? (recents.length ? "Chọn mục để xem tiếp." : "Chưa có gì đang xem dở.") : m !== "mine" ? (source() ? "Chọn một phim để xem các tập." : "Bấm Thêm để dán link API hoặc trang phim.")
    : items.length ? "Chọn một mục trong danh sách để xem." : "Danh sách đang trống.\nBấm Thêm link để dán link embed, hoặc kéo file .m3u vào đây.");
}
function setTab(tab) {
  if (settings.tab === tab) return;
  if (query && home) feed = home.feed;
  settings.tab = tab; resetSearch(); save();
  if (tab === "mine") { showTab(); filter(); }
  else if (tab === "recent") { track(play); listRecents(); showTab(); }
  else { movie = null; showTab(); if (feed.page && Date.now() - feed.at < KEEP_MS) { feedStatus(); more(); } else browse(); }
}
$("tabMine").onclick = () => setTab("mine");
$("tabApi").onclick = () => setTab("api");
$("tabRecent").onclick = () => setTab("recent");

function listSources() {
  $("source").replaceChildren(...settings.sources.map((s) => new Option(s.name, s.id)));
  if (!source()) settings.source = settings.sources[0]?.id ?? 0;
  $("source").value = settings.source; $("source").hidden = $("srcEdit").hidden = $("refresh").hidden = !settings.sources.length;
}
$("source").onchange = (e) => { settings.source = +e.target.value; resetSearch(); save(); showTab(); browse(); };
async function editSource(s) {
  $("srcTitle").textContent = s ? "Sửa nguồn phim" : "Thêm nguồn phim";
  $("sDelete").hidden = !s;
  heads.sHdr.set(s ?? {});
  checkSeq++; $("sReport").hidden = $("sCopy").hidden = true; $("sCheck").disabled = false;
  for (const [id, k] of [["sList", "list"], ["sDetail", "detail"], ["sSearch", "search"], ["sName", "name"], ["sItem", "item"]]) $(id).value = s?.[k] ?? "";
  const r = await open($("srcDlg"));
  if (r === "delete") { cache.drop(s.list); settings.sources = settings.sources.filter((x) => x !== s); }
  else if (r === "ok") {
    const v = (id) => $(id).value.trim(), abs = (x) => (x ? new URL(x, v("sList")).href.replace(/%7B/gi, "{").replace(/%7D/gi, "}") : "");
    let data;
    try { data = { list: v("sList"), detail: abs(v("sDetail")), search: abs(v("sSearch")), name: v("sName") || host(v("sList")), ...heads.sHdr.get() }; }
    catch { return toast("Link không hợp lệ"); }
    data.item = v("sItem");
    try { document.createElement("i").querySelector(data.item || "i"); } catch { return toast("Mẫu mục phim không đúng cú pháp CSS"); }
    if (data.search && !MovieApi.searchOk(data.search)) return toast("Link tìm kiếm cần có keyword=... hoặc {keyword}");
    if (!s) { s = { id: Math.max(0, ...settings.sources.map((x) => x.id)) + 1 }; settings.sources.push(s); }
    Object.assign(s, data); settings.source = s.id;
  } else return;
  resetSearch(); hintCache.clear(); listSources(); save(); showTab(); browse();
}
// ---------- Kiểm tra nguồn ----------
let checkSeq = 0;
async function checkSource() {
  const n = ++checkSeq, out = [], v = (id) => $(id).value.trim(), h = heads.sHdr.get();
  const say = (s) => { if (n !== checkSeq) return; out.push(s); $("sReport").textContent = out.join("\n"); $("sReport").scrollTop = 1e6; };
  $("sReport").hidden = false; $("sCopy").hidden = true; $("sCheck").disabled = true;
  try {
    const list = v("sList"), detail = v("sDetail"), base = { list, detail: detail && new URL(detail, list).href.replace(/%7B/gi, "{").replace(/%7D/gi, "}"), item: v("sItem") };
    const get = siteGet(h.referer, h.user_agent, list), url = MovieApi.sitePage(list, 1);
    say(`1. Danh sách: GET ${url}`);
    const got = MovieApi.read(await get(url, ""));
    const r = got.html ? Site.parseList(got.html, url, { only: base.item, detail: base.detail }) : MovieApi.parseList(got.json, url);
    say(`   Loại: ${got.html ? "trang web" : "API JSON"}${r.how ? ", nhận theo " + r.how : ""}`);
    say(`   ${r.movies.length} phim, ${r.movies.filter((m) => m.thumb).length} có poster`);
    if (!r.movies.length) return say(/just a moment|cf-chl|challenge-platform|captcha/i.test(got.html || "") ? "   HỎNG: trang đang kiểm tra trình duyệt, GET không lấy được nội dung" : "   HỎNG: không thấy phim nào. Danh sách có thể do JavaScript tạo ra");
    for (const m of r.movies.slice(0, 5)) say("   - " + m.name + (m.sub ? ` (${m.sub})` : ""));
    if (got.html) say(`   Trang 2: ${list.includes("{page}") ? MovieApi.sitePage(list, 2) : r.next || (r.pager ? "không có, chỉ một trang" : "không thấy link, sẽ thử " + MovieApi.sitePage(list, 2))}`);
    else say(`   Trang 2: ${MovieApi.pageUrl(list, 2)}`);

    const m = r.movies[0], page = MovieApi.detailUrls(base, m.slug)[0];
    say(`2. Phim đầu tiên: ${m.name}`);
    let stream = "", from = page;
    if (m.slug.startsWith("/")) {
      const log = (s) => say("   " + s);
      let w = await Site.resolve(page, get, { log });
      if (w.episodes) {
        say(`   ${w.episodes.map((g) => `${g.server || "Trang web"}: ${g.list.length} tập`).join("; ")}`);
        const e = w.episodes[0].list[0];
        say(`   Mở ${e.name}`);
        w = await Site.resolve(e.u, get, { log, eps: false });
      }
      if (w.subs.length) say(`   ${w.subs.length} phụ đề`);
      stream = w.streams[0]?.url ?? ""; from = w.page;
      if (!stream) return say("   GET không thấy link luồng. Lúc xem, app sẽ mở trang ngầm để bắt.");
    } else {
      const eps = MovieApi.parseDetail(MovieApi.read(await get(page, "")).json);
      say(`   ${eps.length} tập`);
      stream = eps[0]?.stream || "";
      if (!stream) return say(eps.length ? "   Chỉ có link embed: app sẽ mở trang ngầm để bắt luồng." : "   HỎNG: không thấy link_embed hay link_m3u8");
    }
    say(`3. Luồng: ${stream}`);
    const code = await invoke("probe", { url: stream, referer: h.referer || originOf(from), userAgent: h.user_agent || browserUA });
    say(code < 400 ? `   Máy chủ trả lời ${code}: ổn` : `   HỎNG: máy chủ trả lỗi ${code}${code === 403 ? ", thử tích Gửi Referer riêng" : ""}`);
  } catch (e) { say("   HỎNG: " + (e.message ?? e)); }
  finally { if (n === checkSeq) { $("sCheck").disabled = false; $("sCopy").hidden = false; } }
}
$("sCheck").onclick = () => { if ($("sList").reportValidity()) checkSource(); };
$("sCopy").onclick = () => navigator.clipboard.writeText($("sReport").textContent).then(() => { $("sCopy").textContent = "Đã sao chép"; setTimeout(() => { $("sCopy").textContent = "Sao chép kết quả"; }, 1500); }).catch(() => getSelection().selectAllChildren($("sReport")));

$("srcAdd").onclick = () => editSource(null);
$("srcEdit").onclick = () => editSource(source());

// ---------- Phát ----------
// stage: "sniff" (đang dò) | "mpv" | "web"
let play = null, playId = 0, fullscreen = false;
const isDirect = (u) => /\.(m3u8|mpd|mp4|mkv|webm|flv|ts)$/i.test(new URL(u).pathname);
/** File có đuôi lạ (.vl, .txt...): có thể là HLS đổi tên, tải thử để xem nội dung thay vì mở như trang web. */
const isOdd = (u) => { const e = /\.([a-z0-9]{1,5})$/i.exec(new URL(u).pathname)?.[1]; return !!e && !isDirect(u) && !/^(html?|php|aspx?|jsp|\d+)$/i.test(e); };

function box() {
  const r = $("stage").getBoundingClientRect(), k = devicePixelRatio;
  return { x: Math.round(r.left * k), y: Math.round(r.top * k), w: Math.round(r.width * k), h: Math.round(r.height * k) };
}
/** Cửa sổ video nằm đè lên HTML nên phải giấu khi có hộp thoại. */
function place() {
  const covered = !!document.querySelector("dialog[open]");
  invoke("video_place", { bounds: play?.stage === "mpv" && !covered ? box() : null });
  const seen = play && (play.stage === "web" || (play.stage === "sniff" && play.revealed));
  if (play && play.stage !== "mpv" && play.opened)
    invoke("embed_place", { bounds: seen && !covered ? box() : null, muted: play.stage === "sniff" && !play.revealed }).catch(() => {});
}
new ResizeObserver(place).observe($("stage"));

function message(t) { $("message").textContent = t; }
function notice(t) {
  $("restart").hidden = true; $("noticeText").textContent = t; $("notice").hidden = !t; }

function start(item, resume = 0, retried = false, queue = play?.queue ?? [], skipStream = false) {
  const same = play?.item.id === item.id ? play : null;
  track(play);
  clearTimeout(play?.timer);
  play = { id: ++playId, item, queue, skipStream, viaStream: false, subs: new Map(), stage: "sniff", opened: false, revealed: false, loaded: false, resume,
    time: 0, duration: 0, retriedAt: retried ? Date.now() : same?.retriedAt ?? 0 };
  notice(""); $("toWeb").hidden = false; bar(true); draw(); nav();
  if (item.mode === "web") return openWeb();
  if (!isDirect(item.url) && !item.page) findSubs(play);
  for (const u of item.subs ?? []) addSub(play, u);
  // Link lấy từ trang web thường có hạn: quá 10 phút thì GET lại trang để lấy link mới.
  const odd = !item.page && isOdd(item.url);
  if ((item.page || odd) && !(item.stream && !skipStream && Date.now() - item.got < 600000)) return readPage(play, skipStream && !retried && item.stream);
  if (item.stream && !skipStream && (odd || item.stream !== item.url)) {
    // API đã cho sẵn link m3u8: phát thẳng, khỏi mở trang embed.
    play.viaStream = true;
    invoke("embed_close", { id: playId }).catch(() => {});
    return playMpv({ url: item.stream, referer: item.referer || originOf(item.from || item.url) });
  }
  if (isDirect(item.url)) {
    invoke("embed_close", { id: playId }).catch(() => {});
    return playMpv({ url: item.url, referer: item.referer });
  }
  sniff();
}

// ---------- Phụ đề ----------
async function findSubs(p) {
  try {
    for (const u of await invoke("find_subs", { url: p.item.url, referer: p.item.referer, userAgent: p.item.user_agent || browserUA }) || []) addSub(p, u);
  } catch { /* Không đọc được mã trang: vẫn còn cách bắt link khi trang đang mở. */ }
}
function addSub(p, url) {
  if (play !== p || p.subs.has(url)) return;
  p.subs.set(url, false);
  if (p.stage === "mpv" && p.loaded) sendSubs(p);
}
function sendSubs(p) {
  const wait = [...p.subs].filter(([, sent]) => !sent).map(([u]) => u);
  // Có nhiều phụ đề thì ưu tiên tiếng Việt.
  const vi = (u) => /(^|[^a-z])(vi|vie|viet\w*|vn)([^a-z]|$)/i.test(new URL(u).pathname);
  const pick = p.subOn ? null : wait.find(vi) || wait[0];
  for (const u of wait) {
    p.subs.set(u, true);
    let name = new URL(u).pathname.split("/").pop();
    try { name = decodeURIComponent(name); } catch {}
    mpv("sub-add", u, u === pick ? "select" : "auto", name);
    if (u === pick) p.subOn = true;
  }
}
listen("sub-found", ({ payload }) => { if (play?.id === payload.id) addSub(play, payload.url); });

const findLink = (i) => Site.resolve(i.url, siteGet(i.referer, i.user_agent, i.url), { eps: false }).catch(() => null); // Trang chặn GET: để WebView thử.
/** Lấy sẵn link của tập sau khi gần hết tập, để chuyển tập gần như không phải chờ. */
const ahead = new Map();
function lookAhead(p) {
  const left = p.duration - p.time;
  if (p.looked || !p.duration || !p.seekable || left > Math.min(90, p.duration / 4)) return;
  p.looked = true;
  const i = neighbour(1);
  if (!i || i.mode === "web" || !(i.page || isOdd(i.url)) || (i.stream && Date.now() - i.got < 300000)) return;
  const job = findLink(i).then((r) => {
    ahead.delete(i.url);
    const s = r?.streams[0];
    if (s) { i.stream = s.url; i.from = r.page; i.got = Date.now(); i.subs = [...new Set([...(i.subs ?? []), ...r.subs])]; }
    return r;
  });
  ahead.set(i.url, job);
}

/** Tập phim của nguồn trang web: thử đọc link bằng GET, không được mới mở trang ngầm. `bad` là link vừa phát lỗi. */
async function readPage(p, bad = "") {
  const i = p.item;
  message("Đang đọc trang " + host(i.url) + "…");
  place();
  invoke("embed_close", { id: p.id }).catch(() => {}); invoke("mpv_stop", { id: p.id });
  // Tập này có thể đang được lấy sẵn từ tập trước: chờ kết quả đó thay vì tải lại.
  const r = await (!bad && ahead.get(i.url) || findLink(i));
  if (play !== p) return;
  const s = r?.streams.find((x) => x.url !== bad);
  if (!s) return sniff();
  for (const u of r.subs) addSub(p, u);
  i.stream = s.url; i.from = r.page; i.got = Date.now();
  p.viaPage = true;
  playMpv({ url: s.url, referer: i.referer || originOf(r.page) });
}

async function sniff() {
  const p = play;
  message("Đang lấy luồng video từ " + host(p.item.url) + "…");
  place();
  invoke("mpv_stop", { id: playId });
  p.timer = setTimeout(() => {
    if (play !== p || p.stage !== "sniff") return;
    p.revealed = true;
    notice("Chưa thấy luồng video. Hãy bấm Play trong trang, app sẽ tự chuyển sang trình phát.");
    place();
  }, REVEAL_MS);
  await openEmbed(p, true);
}

async function openEmbed(p, hidden) {
  try {
    await invoke("embed_open", { id: p.id, url: p.item.url, referer: p.item.referer, userAgent: p.item.user_agent || "", bounds: box(), hidden, blockAds: settings.ads });
    if (play !== p) return;
    p.opened = true;
    place();
  } catch (e) {
    if (play === p) fail("Không mở được trang: " + e);
  }
}

async function openWeb(why = "") {
  const p = play; if (!p) return;
  clearTimeout(p.timer);
  invoke("mpv_stop", { id: playId });
  bar(true);
  const had = p.stage === "sniff" && p.opened;
  p.stage = "web"; p.revealed = true;
  message("Đang mở trang…");
  notice(why); $("toWeb").hidden = true;
  if (had) place(); else await openEmbed(p, false);
}

/** Trình phát không trả lời thì đổi cách khác, không để màn hình đen mãi. */
function giveUpAfter(p, ms) {
  clearTimeout(p.timer);
  p.timer = setTimeout(() => { if (play === p && p.stage === "mpv" && !p.loaded) recover(p); }, ms);
}
async function playMpv(stream) {
  const p = play;
  // Luồng bắt từ trang embed đã có sẵn User-Agent của trang; còn lại dùng của trình duyệt thay cho của mpv.
  stream = { ...stream, user_agent: stream.user_agent || p.item.user_agent || browserUA };
  clearTimeout(p.timer);
  Object.assign(p, { stage: "mpv", opened: false, stream, loaded: false });
  notice(""); message("Đang mở video…");
  $("seekLine").hidden = true;
  $("pause").textContent = "Tạm dừng";
  for (const k of ["vid", "aid", "sid"]) $(k).hidden = true;
  $("swap").hidden = isDirect(p.item.url);
  bar(false);
  // Phải tự báo vị trí: chuyển từ dò luồng sang phát không phải lúc nào cũng làm khung đổi cỡ.
  place();
  // Hạn chờ rộng cho lúc kiểm tra luồng và khởi động, rồi tính lại từ khi trình phát bắt đầu tải.
  giveUpAfter(p, 60000);
  try {
    await invoke("mpv_play", { id: p.id, stream, start: p.resume, volume: settings.volume });
    if (play === p && p.stage === "mpv" && !p.loaded) giveUpAfter(p, 30000);
  } catch (e) {
    if (play !== p) return;
    if (isDirect(p.item.url)) fail(String(e)); else openWeb(String(e) + " Đang xem bằng trang web.");
  }
}

function fail(t) {
  track(play);
  clearTimeout(play?.timer);
  play = null; playId++;
  invoke("embed_close", { id: playId }).catch(() => {}); invoke("mpv_stop", { id: playId });
  $("bar").hidden = true; notice(""); message(t); place(); draw();
  if (fullscreen) setFull(false);
}
/** `lite`: đang dò luồng hoặc xem bằng trang web, chỉ còn nút chuyển mục và Dừng. */
function bar(lite) {
  $("bar").hidden = false; $("bar").classList.toggle("lite", lite);
  $("title").textContent = play.item.title || play.item.name;
}
/** Mục trước (-1) hoặc sau (+1) trong danh sách đang phát. */
function neighbour(step) {
  if (!play) return;
  const at = play.queue.findIndex((i) => i.id === play.item.id);
  return at < 0 ? undefined : play.queue[at + step];
}
function nav() {
  for (const [id, step] of [["prev", -1], ["next1", 1]]) {
    const n = neighbour(step);
    $(id).disabled = !n; $(id).hidden = (play?.queue.length ?? 0) < 2;
    $(id).title = (step < 0 ? "Trước (P)" : "Sau (N)") + (n ? ": " + n.name : "");
  }
}
function go(step) {
  const n = neighbour(step); if (!n) return;
  sel = n.id; start(n, resumeAt(n), false, play.queue);
  const at = rows().findIndex((i) => i.id === n.id);
  if (at >= 0) reveal(at);
}
$("prev").onclick = () => go(-1);
$("next1").onclick = () => go(1);
$("restart").onclick = () => { mpv("seek", 0, "absolute"); notice(""); };

function stop() { fail("Chọn một mục trong danh sách để xem."); }

listen("stream-found", ({ payload }) => {
  if (!play || payload.id !== play.id || play.stage !== "sniff") return;
  invoke("embed_close", { id: playId }).catch(() => {});
  playMpv(payload.stream);
});
listen("embed-error", ({ payload }) => {
  if (play?.id === payload.id) fail("Không mở được trang: " + payload.message);
});

/** Luồng lỗi: link có hạn thì lấy lại một lần, không được nữa thì dùng trang web. */
function recover(p) {
  // Link đọc được bằng GET không phát được: mở trang ngầm để trang tự tải luồng.
  if (p.viaPage && !p.loaded) { p.viaPage = false; p.stage = "sniff"; bar(true); return sniff(); }
  if (p.viaStream) return start(p.item, p.duration ? p.time : p.resume, false, p.queue, true);
  const direct = isDirect(p.item.url);
  if (p.loaded && !direct && Date.now() - p.retriedAt > 60000) {
    toast("Luồng bị ngắt, đang lấy lại link");
    return start(p.item, p.duration ? p.time : 0, true, p.queue, true);
  }
  if (direct) return explain(p);
  openWeb("Trình phát không mở được luồng này nên đang xem bằng trang web.");
}

async function explain(p) {
  fail("Không phát được link này. Đang kiểm tra nguyên nhân…");
  const at = playId;
  let why;
  try {
    const code = await invoke("probe", { url: p.stream.url, referer: p.stream.referer || "", userAgent: p.stream.user_agent });
    why = code === 403 || code === 401 ? `Máy chủ từ chối (lỗi ${code}). Nguồn này có thể cần Referer hoặc User-Agent riêng, hãy bật trong phần Sửa.`
      : code === 404 || code === 410 ? `Link không còn tồn tại (lỗi ${code}).`
      : code >= 400 ? `Máy chủ đang lỗi (${code}). Hãy thử lại sau.`
      : "Máy chủ có trả lời nhưng trình phát không đọc được luồng này.";
  } catch (e) { why = String(e); }
  if (playId === at && !play) message("Không phát được link này.\n" + why);
}

listen("mpv", ({ payload: e }) => {
  const p = play;
  if (!p || p.stage !== "mpv" || e.id !== p.id) return;
  if (e.event === "file-loaded") { clearTimeout(p.timer); p.loaded = true; message(""); sendSubs(p);
    if (p.resume > 30 && !p.retriedAt) {
      notice("Xem tiếp từ " + fmt(p.resume)); $("toWeb").hidden = true; $("restart").hidden = false;
      setTimeout(() => { if (play === p && !$("restart").hidden) notice(""); }, 8000);
    }
    return;
  }
  if (e.event === "reopen") return giveUpAfter(p, 30000);
  if (e.event === "exit") return recover(p);
  if (e.event === "end-file") {
    // Máy không có thiết bị âm thanh: mpv vẫn báo "error" dù đã phát hết phim.
    const ended = p.duration && p.time > p.duration - 5;
    if (e.reason === "error" && !ended) return recover(p);
    if (e.reason !== "eof" && !ended) return;
    // Hết sớm hơn nhiều so với thời lượng: link hết hạn giữa chừng.
    if (p.duration && p.time < p.duration - 15) return recover(p);
    track(p, true); p.time = p.duration;
    if (settings.next && p.duration && neighbour(1)) return go(1);
    return fail("Đã phát xong.");
  }
  const v = e.data;
  switch (e.name) {
    case "time-pos": if (v != null) { p.time = v; clock(); lookAhead(p); if (Math.abs(v - (p.trackedAt ?? 0)) >= 5) track(p); } break;
    case "duration": p.duration = v || 0; clock(); break;
    case "pause": p.paused = !!v; $("pause").textContent = v ? "Phát" : "Tạm dừng"; if (v) wake(); break;
    case "volume": if (v != null && !dragging) $("volume").value = v; break;
    case "mute": $("mute").classList.toggle("muted", !!v); $("mute").title = (v ? "Bật" : "Tắt") + " tiếng (M)"; break;
    case "seekable": p.seekable = !!v; clock(); break;
    case "track-list": tracks(v || []); break;
  }
});

const fmt = (t) => {
  t = Math.max(0, Math.floor(t));
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};
let dragging = false;
let shownAt = "";
function clock() {
  const p = play;
  // Chỉ vẽ lại khi số giây đổi, và không vẽ gì khi thanh điều khiển đang ẩn.
  const at = [p.id, Math.floor(p.time), p.duration, p.seekable].join();
  if (at === shownAt || document.body.classList.contains("idle")) return;
  shownAt = at;
  $("seekLine").hidden = !(p.duration && p.seekable);
  if (dragging) return;
  $("now").textContent = fmt(p.time); $("total").textContent = fmt(p.duration);
  $("seek").value = p.duration ? (p.time / p.duration) * 1000 : 0;
}

function tracks(list) {
  const p = play, of = (t) => list.filter((x) => x.type === t && !x.image);
  const show = (id, opts, on) => { $(id).replaceChildren(...opts); $(id).hidden = !on; };
  const lang = (x) => x.title || x.lang || "Kênh " + x.id;

  // Chất lượng: luôn hiện mức đang xem, khoá lại nếu luồng chỉ có một mức.
  p.videos = of("video").sort((a, b) => (b["demux-h"] || 0) - (a["demux-h"] || 0) || (b["hls-bitrate"] || 0) - (a["hls-bitrate"] || 0));
  p.audios = of("audio");
  const same = (x) => p.videos.filter((v) => v["demux-h"] === x["demux-h"]).length > 1;
  const rate = (x) => (x["hls-bitrate"] / 1e6).toFixed(1) + " Mb/s";
  const level = (x) => !x["demux-h"] ? x.title || (x["hls-bitrate"] ? rate(x) : "Hình " + x.id) : x["demux-h"] + "p" + (same(x) && x["hls-bitrate"] ? " " + rate(x) : "");
  show("vid", p.videos.map((x) => new Option(level(x), x.id, false, !!x.selected)), p.videos.length > 0);
  $("vid").disabled = p.videos.length < 2;
  $("vid").title = p.videos.length < 2 ? "Luồng này chỉ có một mức chất lượng" : "Chất lượng";

  // Mỗi mức HLS kèm một bản tiếng riêng, chỉ liệt kê tiếng thuộc mức đang xem.
  const cur = p.videos.find((x) => x.selected);
  const mine = p.audios.filter((a) => !cur || !a["hls-bitrate"] || a["hls-bitrate"] === cur["hls-bitrate"]);
  const audio = mine.length ? mine : p.audios;
  show("aid", audio.map((x) => new Option(lang(x), x.id, false, !!x.selected)), audio.length > 1);

  const subs = of("sub");
  show("sid", [new Option("Không phụ đề", "no", false, !subs.some((x) => x.selected)), ...subs.map((x) => new Option(lang(x), x.id, false, !!x.selected))], subs.length > 0);

  // Giữ mức đã chọn cho phim sau: lấy mức cao nhất không vượt quá.
  if (cur && !p.levelSet) {
    p.levelSet = true;
    const want = settings.quality && p.videos.length > 1 && (p.videos.find((x) => (x["demux-h"] || 0) <= settings.quality) || p.videos.at(-1));
    if (want && want["demux-h"] !== cur["demux-h"]) setLevel(want.id);
  }
}
function setLevel(id) {
  const v = play.videos.find((x) => x.id === id), old = play.audios.find((x) => x.selected);
  mpv("set_property", "vid", id);
  // Đổi cả tiếng theo, nếu không mpv vẫn tải ngầm mức cũ.
  const a = play.audios.filter((x) => x["hls-bitrate"] && x["hls-bitrate"] === v["hls-bitrate"]);
  const pick = a.find((x) => x.lang === old?.lang) || a[0];
  if (pick && pick !== old) mpv("set_property", "aid", pick.id);
}

// ---------- Điều khiển ----------
const mpv = (...cmd) => { if (play?.stage === "mpv") invoke("mpv_command", { cmd }); };
$("pause").onclick = () => mpv("cycle", "pause");
$("mute").onclick = () => mpv("cycle", "mute");
$("stop").onclick = stop;
$("swap").onclick = () => openWeb();
$("toWeb").onclick = () => openWeb();
$("vid").onchange = (e) => {
  const id = +e.target.value, top = play.videos[0]?.id === id;
  settings.quality = top ? 0 : play.videos.find((x) => x.id === id)["demux-h"] || 0;
  setLevel(id); save(); e.target.blur();
};
for (const id of ["aid", "sid"])
  $(id).onchange = (e) => { mpv("set_property", id, e.target.value === "no" ? "no" : +e.target.value); e.target.blur(); };
$("seek").addEventListener("input", (e) => { dragging = true; $("now").textContent = fmt((e.target.value / 1000) * play.duration); });
$("seek").addEventListener("change", (e) => {
  dragging = false; shownAt = "";
  if (!play) return;
  play.time = (e.target.value / 1000) * play.duration;
  mpv("seek", play.time, "absolute"); e.target.blur();
});
function volume(v) {
  settings.volume = Math.max(0, Math.min(100, Math.round(v)));
  $("volume").value = settings.volume;
  mpv("set_property", "volume", settings.volume); save();
}
$("volume").addEventListener("input", (e) => { dragging = true; volume(+e.target.value); });
$("volume").addEventListener("change", (e) => { dragging = false; e.target.blur(); });

let idleTimer = 0;
function wake() {
  document.body.classList.remove("idle");
  clearTimeout(idleTimer);
  if (fullscreen && play?.stage === "mpv")
    idleTimer = setTimeout(() => { if (!play?.paused) document.body.classList.add("idle"); }, 2500);
}
async function setFull(on) {
  fullscreen = on;
  document.body.classList.toggle("fs", on);
  wake();
  await invoke("set_fullscreen", { on });
  place();
}
$("full").onclick = () => setFull(!fullscreen);
listen("embed-fullscreen", ({ payload }) => {
  if (play && play.stage !== "mpv") setFull(!!payload);
});

let clickTimer = 0;
listen("video-input", ({ payload: { kind, value } }) => {
  if (kind === "move") wake();
  else if (kind === "wheel") { volume(settings.volume + value * 5); wake(); }
  else if (kind === "dblclick") { clearTimeout(clickTimer); clickTimer = -1; setFull(!fullscreen); }
  else if (kind === "click") {
    // Lần nhả chuột thứ hai của cú nhấp đúp không tính là một lần bấm.
    if (clickTimer === -1) { clickTimer = 0; return; }
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => { clickTimer = 0; mpv("cycle", "pause"); }, 300);
  }
});
addEventListener("mousemove", wake);
addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]") || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  const act = {
    " ": () => mpv("cycle", "pause"), f: () => play && setFull(!fullscreen), m: () => mpv("cycle", "mute"),
    n: () => go(1), p: () => go(-1), PageDown: () => go(1), PageUp: () => go(-1),
    Escape: () => fullscreen && setFull(false),
    ArrowLeft: () => mpv("seek", -10), ArrowRight: () => mpv("seek", 10),
    ArrowUp: () => volume(settings.volume + 5), ArrowDown: () => volume(settings.volume - 5),
  }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!act || (e.key === " " && e.target.tagName === "BUTTON")) return;
  e.preventDefault(); act(); wake();
});

// ---------- Hộp thoại ----------
function open(dlg) {
  dlg.returnValue = "cancel"; dlg.showModal(); place();
  return new Promise((ok) => dlg.addEventListener("close", () => { place(); ok(dlg.returnValue); }, { once: true }));
}
// Enter trong ô nhập bấm nút đầu tiên của form (Huỷ/Xoá), nên phải chỉ định nút chính.
for (const f of document.querySelectorAll("dialog form"))
  f.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.target.tagName !== "INPUT") return;
    e.preventDefault(); f.querySelector('button[value="ok"]').click();
  });

let parsed = [], parseSeq = 0;
$("addText").addEventListener("input", async () => {
  const n = ++parseSeq, r = await invoke("parse_links", { text: $("addText").value });
  if (n !== parseSeq) return;
  parsed = r; $("addCount").textContent = r.length ? `Tìm thấy ${r.length} link` : ""; $("addOk").disabled = !r.length;
});
$("add").onclick = async () => {
  $("addText").value = ""; $("addCount").textContent = ""; $("addOk").disabled = true; heads.addHdr.set();
  $("addGroup").value = $("group").value.startsWith("g:") ? $("group").value.slice(2) : "";
  parsed = [];
  if ((await open($("addDlg"))) === "ok") addEntries(parsed, $("addGroup").value.trim(), heads.addHdr.get());
};
async function edit(i) {
  $("eName").value = i.name; $("eUrl").value = i.url; $("eGroup").value = i.group; heads.eHdr.set(i); $("eMode").value = i.mode;
  const r = await open($("editDlg"));
  if (r === "ok") {
    let url = $("eUrl").value.trim();
    if (url !== i.url) i.stream = "";
    Object.assign(i, { name: $("eName").value.trim(), url, group: $("eGroup").value.trim(), ...heads.eHdr.get(), mode: $("eMode").value });
  } else if (r === "delete") {
    if (play?.item === i) stop();
    items = items.filter((x) => x !== i);
  } else return;
  refresh(); save();
}
$("clear").onclick = async () => {
  $("askText").textContent = `Xoá ${shown.length} mục đang hiện trong danh sách? Không hoàn tác được.`;
  if ((await open($("askDlg"))) !== "ok") return;
  const gone = new Set(shown);
  if (play && gone.has(play.item)) stop();
  items = items.filter((i) => !gone.has(i));
  refresh(); save();
};
async function importEntries(list) {
  if (!list.length) return toast("Không tìm thấy link nào trong file");
  $("impText").textContent = `Tìm thấy ${list.length.toLocaleString("vi")} link.`;
  $("impGroup").value = ""; heads.impHdr.set(); heads.impHdr.hint = () => originOf(list[0].url);
  if ((await open($("impDlg"))) === "ok") addEntries(list, $("impGroup").value.trim(), heads.impHdr.get());
}
$("import").onclick = () => invoke("import_file").then((l) => l && importEntries(l)).catch((e) => toast(String(e)));
$("export").onclick = () => {
  if (!shown.length) return toast("Danh sách đang trống");
  invoke("export_file", { items: shown.map((i) => ({ name: i.name, url: i.url, group: host(i.url), referer: i.referer || "", user_agent: i.user_agent || "" })) })
    .then((ok) => ok && toast(`Đã xuất ${shown.length} mục`)).catch((e) => toast(String(e)));
};
listen("tauri://drag-drop", ({ payload }) => {
  if (payload.paths?.length && !document.querySelector("dialog[open]")) invoke("import_dropped", { paths: payload.paths }).then(importEntries).catch((e) => toast(String(e)));
});
$("ads").onchange = (e) => { settings.ads = e.target.checked; save(); };
$("next").onchange = (e) => { settings.next = e.target.checked; save(); };
new ResizeObserver(draw).observe($("list"));
addEventListener("contextmenu", (e) => { if (!/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) e.preventDefault(); });

(async () => {
  try {
    const d = await invoke("load_library");
    if (d) { items = d.items || []; Object.assign(settings, d.settings); }
  } catch (e) { toast("Không đọc được danh sách đã lưu: " + e); }
  nextId = items.reduce((m, i) => Math.max(m, i.id), 0) + 1;
  $("ads").checked = settings.ads; $("next").checked = settings.next; $("volume").value = settings.volume;
  await watched.load(); listRecents();
  listSources(); refresh(); showTab();
  if (settings.tab === "api") browse();
})();
