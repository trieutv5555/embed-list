"use strict";
// Tìm phim và gợi ý.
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

