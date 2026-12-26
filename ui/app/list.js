"use strict";
// Khung danh sách bên trái, dùng chung cho mọi thẻ.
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

