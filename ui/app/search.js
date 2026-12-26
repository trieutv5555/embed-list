"use strict";
// Tìm phim và gợi ý.
// Nguồn không có API tìm kiếm thì lọc ngay trong các phim đã tải: `localQ` là từ khoá đang lọc.
let localQ = "", filtered = { from: null, n: 0, q: "", list: [] };
const movies = () => {
  if (!localQ) return feed.list;
  if (filtered.from !== feed.list || filtered.n !== feed.list.length || filtered.q !== localQ) filtered = { from: feed.list, n: feed.list.length, q: localQ, list: MovieApi.filter(feed.list, localQ) };
  return filtered.list;
};
const noApi = new Set();
/** Có link tìm kiếm riêng thì dùng. Không có thì API JSON thử link mặc định, còn trang web coi như không có. */
const hasApi = (src) => !!src.search || (!feed.html && !noApi.has(src.list));
function searchLocal(q) {
  closeHints();
  if (query) search("");
  if (q === localQ) return;
  localQ = q; $("list").scrollTop = 0; draw(); feedStatus();
}
/** API tìm kiếm hỏng: chuyển sang lọc phim đã tải. */
function apiFailed(src, q, e) {
  if (!src.search && MovieApi.noSearch(e)) noApi.add(src.list);
  searchLocal(q);
}

// ---------- Tìm phim ----------
// `query` là từ khoá đang áp dụng cho danh sách, khác với chữ đang gõ trong ô tìm.
let query = "", home = null, hints = [], hintAt = -1, hintSeq = 0;
const hintCache = new Map();

function typed() {
  clearTimeout(searchTimer);
  const q = $("search").value.trim(), n = ++hintSeq;
  if (!q) { closeHints(); if (query) search(""); return searchLocal(""); }
  const src = source();
  if (!src) return closeHints();
  if (!hasApi(src)) return searchLocal(q);
  if (q.length < 2) return closeHints();
  searchTimer = setTimeout(async () => {
    const url = MovieApi.searchUrl(src, q, 1);
    let list = hintCache.get(url);
    if (!list) {
      if ($("suggest").hidden) showHints([], "Đang tìm…");
      try {
        const got = await getPage(url);
        list = (got.html ? Site.parseList(got.html, url, { only: src.item, detail: src.detail }) : MovieApi.parseList(got.json, url)).movies;
        hintCache.set(url, list);
      } catch (e) { if (n === hintSeq) apiFailed(src, q, e); return; }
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
  if (q && source() && !hasApi(source())) return searchLocal(q);
  if (localQ) { localQ = ""; draw(); feedStatus(); }
  if (q === query) return;
  if (!query) home = { feed, top: $("list").scrollTop };
  query = q;
  if (q || !home) return browse();
  feed = home.feed; draw(); $("list").scrollTop = home.top; home = null;
  draw(); feedStatus(); more();
}
function resetSearch() { closeHints(); query = localQ = ""; home = null; $("search").value = ""; }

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
$("search").addEventListener("focus", () => { if (mode() !== "mine" && ![query, localQ].includes($("search").value.trim())) typed(); });

