"use strict";
// Giao diện tivi. Phần đọc API, trang web và phụ đề dùng chung với bản Windows (api.js, site.js, core.js).
const $ = (id) => document.getElementById(id);
const el = (tag, cls = "", text = "") => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const originOf = (u) => { try { return new URL(u).origin + "/"; } catch { return ""; } };
const fmt = (t) => { t = Math.max(0, Math.floor(t || 0)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = String(t % 60).padStart(2, "0"); return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`; };
const KEEP_MS = 3 * 24 * 3600e3;

let toastTimer = 0;
function toast(t) { $("toast").textContent = t; $("toast").classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => $("toast").classList.remove("show"), 4000); }

// ---------- Lưu trữ ----------
const disk = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); }
    catch { for (const x of Object.keys(localStorage)) if (x.startsWith("list:")) localStorage.removeItem(x); try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast("Bộ nhớ của app đã đầy"); } }
  },
};
const data = Object.assign({ sources: [], source: 0, items: [], next: true }, disk.get("data", {}));
const save = () => disk.set("data", data);
// Giống bản Windows: vị trí từng tập { t, d, done, at } và mục đang xem { last, ... }.
const watched = disk.get("watched", {});
function saveWatched() {
  const all = Object.entries(watched);
  if (all.length > 800) for (const [k] of all.sort((a, b) => b[1].at - a[1].at).slice(600)) delete watched[k];
  disk.set("watched", watched);
}
const source = () => data.sources.find((s) => s.id === data.source) ?? data.sources[0];
const keyOf = (i) => i.key || i.url;
const siteOf = (s) => (s ? host(s.list) : "");

// ---------- Dịch vụ nền ----------
let base = "", nodeVersion = "";
/** Khởi động dịch vụ và giữ đăng ký để TV không tắt nó. */
const service = new Promise((ok, no) => {
  const Bridge = window.PalmServiceBridge || window.WebOSServiceBridge;
  if (!Bridge) return no(new Error("Không thấy dịch vụ của webOS"));
  const b = (window.keepBridge = new Bridge());
  b.onservicecallback = (m) => {
    const r = JSON.parse(m);
    if (!r.port) return no(new Error(r.errorText || "Dịch vụ nền không chạy"));
    base = r.base || `http://127.0.0.1:${r.port}/${r.token}`; nodeVersion = r.node || "bản cũ"; ok(base);
  };
  // Để giao diện hiện xong rồi mới gọi dịch vụ.
  setTimeout(() => b.call("luna://vn.embedlist.tv.service/start", JSON.stringify({ subscribe: true })), 500);
  setTimeout(() => no(new Error("Dịch vụ nền không trả lời")), 15000);
});
service.catch(() => {});
async function call(path, body) {
  const r = await fetch((await service) + "/" + path, body ? { method: "POST", body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j;
}
const pack = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const media = (s) => { const ext = /\.(m3u8|mpd|mp4|mkv|webm)(?=$|\?)/i.exec(s.url)?.[1] ?? "m3u8"; return `${base}/m/${pack({ u: s.url, r: s.referer || "", a: s.user_agent || "" })}/v.${ext}`; };
const picture = (url, ref) => (url ? `${base}/img/${pack({ u: url, r: ref || "" })}` : "");

async function getText(url, referer = "", userAgent = "", body = "") {
  const r = await call("fetch", { url, referer, userAgent, body, accept: "application/json,text/html;q=0.9,*/*;q=0.8" });
  if (r.status < 200 || r.status >= 300) throw new Error(`Máy chủ trả về lỗi ${r.status}`);
  return r.text;
}
/** GET cho một nguồn, gửi Referer như trình duyệt trừ khi nguồn đặt riêng. */
const getter = (own, ua, start, alive) => (url, from, body) => Finder.net.run(url, () => getText(url, own || (from ? (originOf(from) === originOf(url) ? from : originOf(from)) : originOf(start)), ua, body), alive);

// ---------- Màn hình và di chuyển bằng remote ----------
const stack = [];
let focused = null;
const top = () => stack[stack.length - 1];
/** Mở màn hình. Mỗi màn hình: { root, key(k), show(), hide(), back() } */
function open(s) { top()?.hide?.(); if (top()) top().at = focused; stack.push(s); paint(); }
function back() {
  const s = top();
  if (s.back?.()) return;
  if (stack.length < 2) return exit();
  s.close?.(); stack.pop(); paint();
}
function paint() {
  const s = top();
  focused = null;
  $("app").replaceChildren(s.root); s.show?.();
  if (!focused) focus(s.at && s.root.contains(s.at) ? s.at : s.root.querySelector(".first") ?? s.root.querySelector(".f"));
}
let exitAt = 0;
function exit() {
  if (window.NativeTV) return window.webOSSystem.close(); // Android có hộp hỏi riêng
  if (Date.now() - exitAt < 3000) { if (window.webOSSystem?.close) return window.webOSSystem.close(); return window.close(); }
  exitAt = Date.now(); toast("Bấm Back lần nữa để thoát");
}
function focus(e) {
  if (!e) return;
  focused?.classList.remove("focus");
  if (document.activeElement?.tagName === "INPUT" && document.activeElement !== e) document.activeElement.blur();
  focused = e; e.classList.add("focus");
  e.onfocused?.();
  const box = e.closest(".chips,#pbtn");
  if (box) box.scrollLeft = Math.max(0, e.offsetLeft - box.clientWidth / 2 + e.offsetWidth / 2);
}
/** Ô gần nhất theo hướng bấm. */
function move(dir, scope) {
  const a = focused?.getBoundingClientRect();
  if (!a) return focus(scope.querySelector(".f"));
  const cx = a.left + a.width / 2, cy = a.top + a.height / 2;
  let best = null, min = Infinity;
  for (const e of scope.querySelectorAll(".f")) {
    if (e === focused) continue;
    const r = e.getBoundingClientRect();
    if (!r.width) continue;
    const dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
    const on = { left: -dx, right: dx, up: -dy, down: dy }[dir];
    const edge = { left: r.right <= a.left + 8, right: r.left >= a.right - 8, up: r.bottom <= a.top + 8, down: r.top >= a.bottom - 8 }[dir];
    if (!edge || on <= 0) continue;
    // Đi ngang phải cùng hàng; đi dọc ưu tiên cột thẳng, tính theo khoảng hở chứ không theo tâm.
    const row = r.top < a.bottom && r.bottom > a.top;
    if ((dir === "left" || dir === "right") && !row) continue;
    const gap = Math.max(0, r.left - a.right, a.left - r.right);
    const d = dir === "left" || dir === "right" ? on : on * 3 + gap;
    if (d < min) [best, min] = [e, d];
  }
  if (best) focus(best);
  return !!best;
}
function button(text, act, cls = "btn") { const b = el("div", cls + " f", text); b.onclick = act; return b; }

const KEYS = { 37: "left", 38: "up", 39: "right", 40: "down", 13: "ok", 461: "back", 27: "back", 415: "play", 19: "pause", 413: "stop", 417: "ff", 412: "rw", 33: "chup", 34: "chdown", 403: "red", 404: "green", 405: "yellow", 406: "blue" };
document.addEventListener("keydown", (e) => {
  const k = KEYS[e.keyCode], typing = document.activeElement?.tagName === "INPUT";
  if (!k || (typing && ["left", "right"].includes(k))) return;
  e.preventDefault();
  if (!$("web").hidden) { if (k === "back") closeWeb(); else if (k === "ok") focused?.click(); return; }
  if (watching) return playerKey(k, e.repeat);
  if (k === "back") return back();
  if (top().key?.(k)) return;
  if (k === "ok") { if (focused?.tagName === "INPUT") { focused.focus(); if (typing) focused.onenter?.(); } else focused?.click(); return; }
  if (["left", "right", "up", "down"].includes(k)) move(k, top().root);
});
// Con trỏ của Magic Remote.
document.addEventListener("mouseover", (e) => { const f = e.target.closest?.(".f"); if (f && f !== focused && !f.closest(".roll")) focus(f); else if (f) { focused?.classList.remove("focus"); focused = f; f.classList.add("focus"); f.onfocused?.(true); } if (watching) wake(); });
document.addEventListener("wheel", (e) => { if (!watching && $("web").hidden) top().wheel?.(Math.sign(e.deltaY)); });

/**
 * Lưới chỉ vẽ các hàng đang thấy. `o`: cols, w, h, count(), draw(n) trả về phần tử, pick(n), near() khi gần cuối.
 */
function grid(o) {
  const view = el("div", "view"), roll = el("div", "roll");
  view.append(roll);
  let at = 0, first = 0, inside = false;
  const nodes = new Map(), rows = () => Math.max(1, Math.floor(view.clientHeight / o.h));
  function render() {
    const from = Math.max(0, first - 1) * o.cols, to = Math.min(o.count(), (first + rows() + 2) * o.cols);
    for (const [n, e] of nodes) if (n < from || n >= to) { e.remove(); nodes.delete(n); }
    for (let n = from; n < to; n++) if (!nodes.has(n)) {
      const e = o.draw(n);
      e.classList.add("f");
      e.style.left = 80 + (n % o.cols) * o.w + "px"; e.style.top = Math.floor(n / o.cols) * o.h + "px";
      e.onclick = () => { at = n; api.picked?.(); o.pick(n); };
      e.onfocused = (mouse) => { at = n; inside = true; if (!mouse) follow(); };
      nodes.set(n, e); roll.append(e);
    }
    roll.style.transform = `translateY(${-first * o.h}px)`;
    if (first + rows() + 2 >= o.count() / o.cols) o.near?.();
  }
  function follow() {
    const r = Math.floor(at / o.cols);
    if (r < first) first = r; else if (r >= first + rows()) first = r - rows() + 1;
    render();
  }
  function go(n) { at = Math.max(0, Math.min(o.count() - 1, n)); follow(); focus(nodes.get(at)); return true; }
  const api = {
    view, go,
    get at() { return at; },
    has: () => inside && focused && roll.contains(focused),
    /** Vẽ lại từ đầu, `keep` giữ vị trí. */
    reset(keep) { const was = this.has(); if (!keep) at = first = 0; at = Math.min(at, Math.max(0, o.count() - 1)); for (const e of nodes.values()) e.remove(); nodes.clear(); follow(); if (was && nodes.get(at)) focus(nodes.get(at)); },
    more: render,
    key(k) {
      if (!this.has() || !o.count()) return false;
      const col = at % o.cols;
      if (k === "left") return col ? go(at - 1) : true;
      if (k === "right") return col < o.cols - 1 && at < o.count() - 1 ? go(at + 1) : true;
      if (k === "down") return Math.floor(at / o.cols) < Math.floor((o.count() - 1) / o.cols) ? go(at + o.cols) : true;
      if (k === "up") { if (at >= o.cols) return go(at - o.cols); inside = false; return false; }
      if (k === "chdown") return go(at + o.cols * rows());
      if (k === "chup") return go(at - o.cols * rows());
      return false;
    },
    wheel(d) { const max = Math.max(0, Math.ceil(o.count() / o.cols) - rows()); first = Math.max(0, Math.min(max, first + d)); render(); },
    enter() { if (o.count()) { go(at); return true; } return false; },
  };
  return api;
}
function card(m, ref, note, part) {
  const c = el("div", "card"), im = el("div", "im");
  if (m.thumb) im.style.backgroundImage = `url("${picture(m.thumb, ref)}")`;
  c.append(im);
  if (part) { const b = el("div", "bar"); b.style.width = part * 208 + "px"; c.append(b); }
  c.append(el("b", "", m.name), el("small", "", note ?? m.sub ?? ""));
  return c;
}

// ---------- Trang chính ----------
const TABS = [["api", "Kho phim"], ["recent", "Đang xem"], ["mine", "Danh sách"], ["setup", "Cài đặt"]];
const RED = window.NativeTV ? "Giữ nút OK" : "Bấm nút đỏ";
let tab = "api";
function home() {
  const root = el("div"), bar = el("div", "top"), chips = el("div", "chips"), body = el("div"), foot = el("div", "foot");
  let list = null, red = null;
  const s = {
    root,
    show() { build(); },
    key(k) {
      if (list?.key(k)) return true;
      if (k === "down" && list && !list.has()) { const box = focused?.closest(".top") && chips.children.length ? chips : null; if (box) { focus(box.querySelector(".on") ?? box.querySelector(".f")); return true; } return list.enter(); }
      if (k === "up" && focused?.closest(".chips")) { focus(bar.querySelector(".on")); return true; }
      if (k === "up" && !chips.children.length && !focused?.closest(".top")) { focus(bar.querySelector(".on")); return true; }
      if (k === "red" && red && list?.has()) { s.pos = list.at; s.grab = true; red(); focused = null; build(); if (!list?.has()) focus(bar.querySelector(".on")); return true; }
      if (k === "blue" && tab === "api") { browse(true); return true; }
      return false;
    },
    wheel: (d) => list?.wheel(d),
    back() { if (list?.has()) { focus(bar.querySelector(".on")); return true; } return false; },
  };
  root.append(bar, chips, body, foot);
  for (const [id, name] of TABS) { const t = button(name, () => { tab = id; build(); focus(bar.children[TABS.findIndex((x) => x[0] === id)]); }, "tab"); t.dataset.id = id; bar.append(t); }

  function build() {
    for (const t of bar.children) t.classList.toggle("on", t.dataset.id === tab);
    chips.replaceChildren(); body.replaceChildren(); foot.textContent = ""; list = red = null;
    ({ api: movies, recent, mine, setup })[tab]();
    if (list && s.grab) { s.grab = false; list.go(s.pos || 0); }
  }
  const show = (g) => { g.picked = () => { s.grab = true; s.pos = g.at; }; list = g; body.replaceChildren(g.view); g.reset(true); };
  const none = (t) => body.replaceChildren(el("div", "view empty", t));

  function movies() {
    for (const x of data.sources) chips.append(Object.assign(button(x.name, () => { data.source = x.id; save(); build(); focus(chips.querySelector(".on")); browse(); }, "chip"), { className: "chip f" + (x === source() ? " on" : "") }));
    const src = source();
    if (!src) { none("Chưa có nguồn phim nào.\nVào Cài đặt để thêm nguồn hoặc gửi từ điện thoại, máy tính."); return; }
    if (!feed || feed.src !== src) feed = null;
    chips.append(button("Tìm phim", () => open(search(src)), "chip"));
    chips.append(button("Làm mới", () => browse(true), "chip"));
    const g = grid({ cols: 7, w: 250, h: 405, count: () => feed?.list.length ?? 0, near: () => more(),
      draw: (n) => { const m = feed.list[n], w = watched[`m:${siteOf(src)}:${m.slug}`]; return card(m, src.referer || (feed.html ? originOf(src.list) : ""), w ? "Đang xem " + w.ep : m.sub); },
      pick: (n) => { open(movieScreen(feed.list[n], src)); } });
    show(g);
    onFeed = () => { if (tab !== "api" || top() !== s) return; g.more(); foot.textContent = status(); };
    onReset = () => { if (tab === "api" && top() === s) g.reset(); };
    if (!feed) browse(); else onFeed();
  }
  function recent() {
    const all = Object.entries(watched).filter(([, h]) => h.last).sort((a, b) => b[1].at - a[1].at).map(([k, h]) => ({ k, h, e: watched[h.last] }));
    if (!all.length) return none("Chưa có gì đang xem dở.");
    foot.textContent = RED + " để bỏ một mục khỏi danh sách";
    const g = grid({ cols: 7, w: 250, h: 405, count: () => all.length,
      draw: (n) => { const { h, e } = all[n]; return card(h, h.item.referer || (h.movie?.slug.startsWith("/") ? originOf(h.item.url) : ""), [h.ep, e && (e.done ? "Đã xem" : fmt(e.t))].filter(Boolean).join(" · "), e ? (e.done ? 1 : e.t / e.d) : 0); },
      pick: (n) => { openRecent(all[n].h); } });
    show(g);
    red = () => { delete watched[all[list.at].k]; saveWatched(); };
  }
  function mine() {
    const groups = [...new Set(data.items.map((i) => i.group).filter(Boolean))];
    if (!data.items.length) return none("Danh sách đang trống.\nVào Cài đặt, chọn Nhập từ điện thoại hoặc máy tính để gửi file M3U sang.");
    for (const g of ["", ...groups]) chips.append(Object.assign(button(g || "Tất cả", () => { s.group = g; build(); focus(chips.querySelector(".on")); }, "chip"), { className: "chip f" + ((s.group || "") === g ? " on" : "") }));
    const all = data.items.filter((i) => !s.group || i.group === s.group);
    foot.textContent = `${all.length.toLocaleString("vi")} mục. ${RED} để xoá mục đang chọn`;
    show(grid({ cols: 1, w: 1744, h: 104, count: () => all.length,
      draw: (n) => { const i = all[n], h = watched[keyOf(i)], e = el("div", "line", i.name); e.append(el("small", "", [i.group, host(i.url), h && (h.done ? "Đã xem" : "Đang xem " + fmt(h.t))].filter(Boolean).join(" · "))); return e; },
      pick: (n) => { start(all[n], resumeAt(all[n]), all); } }));
    red = () => { const i = all[list.at]; data.items = data.items.filter((x) => x !== i); save(); };
  }
  function setup() {
    const rows = [["Nhập từ điện thoại hoặc máy tính", "Quét một lần là nhận hết nguồn của điện thoại", () => open(lanScreen())], ...(data.sources.length ? [["Chia sẻ nguồn bằng mã QR", "Điện thoại quét là có đủ nguồn của tivi này", () => open(shareScreen())]] : []), ["Thêm nguồn phim", "Gõ link API hoặc trang danh sách phim", () => open(sourceScreen(null))],
      ...data.sources.map((x) => ["Sửa nguồn: " + x.name, host(x.list), () => open(sourceScreen(x))]),
      ["Tự phát tập kế tiếp", data.next ? "Đang bật" : "Đang tắt", () => { data.next = !data.next; save(); s.grab = true; build(); }],
      ["Xoá danh sách phim đã lưu tạm", "Tải lại từ nguồn ở lần mở sau", () => { for (const x of Object.keys(localStorage)) if (x.startsWith("list:")) localStorage.removeItem(x); feed = null; toast("Đã xoá"); }],
      ...(native ? [["Dùng giao diện điện thoại", "Cho máy có màn hình cảm ứng", () => native.phone()]] : []),
      ...(native ? [["Cập nhật app", newVersion ? "Đã có bản " + newVersion.version : "Tải và cài bản mới ngay trên tivi", () => open(updateScreen())]] : []),
      ["Thông tin để báo lỗi", "Chụp màn hình này khi app trục trặc", () => open(aboutScreen())]];
    show(grid({ cols: 1, w: 1744, h: 104, count: () => rows.length, draw: (n) => { const e = el("div", "line", rows[n][0]); e.append(el("small", "", rows[n][1])); return e; }, pick: (n) => { rows[n][2](); } }));
    foot.textContent = base ? "" : "Đang khởi động dịch vụ nền…";
    service.catch((e) => { foot.textContent = e.message; });
  }
  return s;
}

// ---------- Tải danh sách phim ----------
let feed = null, onFeed = () => {}, onReset = () => {};
function status(f = feed) {
  if (!f) return "";
  if (f.error) return f.error + ". Chọn Làm mới để thử lại";
  const n = f.list.length.toLocaleString("vi");
  if (f.busy) return f.list.length ? `${n} phim, đang tải trang ${f.page + 1}…` : "Đang tải…";
  return f.list.length ? `${n}${f.total ? " / " + f.total.toLocaleString("vi") : ""} phim, trang ${f.page}${f.pages ? "/" + f.pages : ""}. Cập nhật ${new Date(f.at).toLocaleString("vi", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}` : "Không có phim nào";
}
function browse(fresh = false) {
  const src = source();
  if (!src) return;
  const f = feed = { src, list: [], seen: new Set(), at: 0, page: 0, pages: 0, total: 0, dry: 0, busy: false, end: false, error: "" };
  const c = !fresh && disk.get("list:" + src.list, null);
  if (c && Date.now() - c.at < KEEP_MS) Object.assign(f, c, { seen: new Set(c.list.map((m) => m.id)) });
  onReset(); onFeed(); more();
}
/** Tải thêm một trang cho `f`. Cách sang trang giống bản Windows. */
async function more(f = feed, q = "", changed = () => onFeed()) {
  if (!f || f.busy || f.end || f.error) return;
  f.busy = true; changed();
  const { src } = f, page = f.page + 1;
  try {
    const url = q ? MovieApi.searchUrl(src, q, page) : page === 1 ? MovieApi.sitePage(src.list, 1) : !f.html ? MovieApi.pageUrl(src.list, page) : f.next && !src.list.includes("{page}") ? f.next : MovieApi.sitePage(src.list, page);
    const got = MovieApi.read(await getText(url, src.referer || (f.html ? originOf(src.list) : ""), src.user_agent));
    if (page === 1) f.html = !!got.html;
    const r = got.html ? Site.parseList(got.html, url, { only: src.item, page, key: f.block, detail: src.detail }) : MovieApi.parseList(got.json, url);
    if (page === 1 && !r.found && !q) throw new Error("Không thấy phim nào trong nguồn này");
    const fresh = r.movies.filter((m) => !f.seen.has(m.id) && f.seen.add(m.id));
    f.list.push(...fresh);
    if (got.html) { f.next = r.next; f.block = f.block || r.key; }
    if (page === 1) f.at = Date.now();
    f.page = page; f.pages = r.pages || f.pages; f.total = r.total || f.total; f.dry = fresh.length ? 0 : f.dry + 1;
    f.end = !r.movies.length || f.dry >= (q ? 1 : 5) || (q && !f.pages && r.movies.length < 10) || (f.pages > 0 && page >= f.pages) || (f.html && r.pager && !r.next && !src.list.includes("{page}"));
    // Bộ nhớ TV ít: chỉ lưu tối đa 600 phim mỗi nguồn.
    if (!q && f.list.length <= 600) disk.set("list:" + src.list, { list: f.list, at: f.at, page: f.page, pages: f.pages, total: f.total, end: f.end, html: f.html, next: f.next, block: f.block });
  } catch (e) {
    if (f.html && page > 1 && /lỗi 404/.test(e.message)) f.end = true;
    else {
      f.error = e.message || String(e);
      const old = page === 1 && !q && disk.get("list:" + src.list, null);
      if (old) { Object.assign(f, old, { error: "", busy: false, seen: new Set(old.list.map((m) => m.id)) }); toast("Không tải được, đang dùng danh sách cũ"); if (f === feed) onReset(); }
    }
  }
  f.busy = false;
  if (f === feed || q) changed();
}

const noApi = new Set();
function search(src) {
  const root = el("div"), bar = el("div", "top"), input = el("input", "f first"), foot = el("div", "foot");
  input.placeholder = "Tìm phim trong " + src.name; bar.append(input);
  let f = null, timer = 0;
  const g = grid({ cols: 7, w: 250, h: 405, count: () => f?.list.length ?? 0, near: () => f && more(f, f.q, done),
    draw: (n) => card(f.list[n], src.referer || (f.list[n].slug.startsWith("/") ? originOf(src.list) : "")), pick: (n) => open(movieScreen(f.list[n], src)) });
  // Có API thì tìm bằng API; không có hoặc API hỏng thì lọc trong các phim đã tải.
  const hasApi = () => !!src.search || (!feed?.html && !noApi.has(src.list));
  function local(q) {
    f = { q, src, local: true, list: MovieApi.filter(feed?.list ?? [], q), busy: false, end: true, error: "" };
    g.reset(); done();
  }
  function done() {
    if (f && !f.local && f.error && !f.page) { if (!src.search && MovieApi.noSearch(f.error)) noApi.add(src.list); return local(f.q); }
    foot.textContent = !f ? "" : f.local ? `${f.list.length.toLocaleString("vi")} phim khớp trong ${(feed?.list.length ?? 0).toLocaleString("vi")} phim đã tải` : status(f); g.more();
  }
  function run() {
    const q = input.value.trim();
    if (q === (f?.q ?? "")) return;
    if (q && !hasApi()) return local(q);
    f = q.length > 1 ? { q, src, list: [], seen: new Set(), at: 0, page: 0, pages: 0, total: 0, dry: 0, busy: false, end: false, error: "" } : null;
    g.reset();
    if (f) { const now = f; more(f, q, () => { if (f === now) done(); }); } else done();
  }
  // Kết quả hiện ngay khi gõ, như gợi ý trên bản Windows.
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 500); });
  input.onenter = () => { clearTimeout(timer); run(); input.blur(); g.enter(); };
  root.append(bar, g.view, foot);
  return { root, wheel: (d) => g.wheel(d), key(k) { if (g.key(k)) return true; if (k === "down" && !g.has()) { input.blur(); return g.enter() || true; } if (k === "up" && !g.has()) { focus(input); return true; } return false; }, show() { if (!f) setTimeout(() => input.focus(), 100); } };
}

// ---------- Trang phim ----------
async function loadEpisodes(m, src) {
  let error = "";
  for (const url of MovieApi.detailUrls(src, m.slug)) {
    try {
      const got = Date.now();
      let eps;
      if (m.slug.startsWith("/")) {
        const r = await Site.resolve(url, getter(src.referer, src.user_agent, src.list), { check: checker(src, true) });
        if (r.episodes) eps = r.episodes.flatMap((g, n) => g.list.map((e) => { const s = r.here?.url === e.u ? r.here.streams[0].url : ""; return { server: g.server || (n ? "Máy chủ " + (n + 1) : "Trang web"), name: e.name, embed: e.u, stream: s, from: s && r.here.url, subs: s ? r.subs : [] }; }));
        else if (!r.streams.length) eps = [{ server: "Trang web", name: "Full", embed: url, stream: "", subs: r.subs }];
        else eps = r.streams.map((s, n) => ({ server: "Trang web", name: !s.label || /^auto$/i.test(s.label) ? (n ? "Nguồn " + (n + 1) : "Full") : s.label, embed: url, stream: s.url, from: r.page, subs: r.subs }));
      } else eps = MovieApi.parseDetail(MovieApi.read(await getText(url, src.referer, src.user_agent)).json);
      if (!eps.length) { error = "Phim này chưa có link xem"; continue; }
      const mv = { site: siteOf(src), slug: m.slug, name: m.name, thumb: m.thumb };
      return eps.map((e) => ({ key: `e:${mv.site}:${m.slug}:${e.server}:${e.name}`, movie: mv, epName: e.name, name: e.name, server: e.server, title: `${m.name} - ${e.name}`,
        url: e.embed || e.stream, stream: e.stream, from: e.from, subs: e.subs || [], got, referer: src.referer || "", user_agent: src.user_agent || "" }));
    } catch (e) { error = error || e.message || String(e); }
  }
  throw new Error(error);
}
function movieScreen(m, src, playKey = "") {
  const root = el("div"), head = el("div", "top"), chips = el("div", "chips"), foot = el("div", "foot", "Đang lấy các tập…");
  head.append(el("h1", "", m.name)); root.append(head, chips, foot);
  let all = [], eps = [], g = null, server = "";
  const pickServer = (name, want) => {
    server = name; eps = all.filter((e) => e.server === name);
    chips.replaceChildren();
    const names = [...new Set(all.map((e) => e.server))];
    if (names.length > 1) for (const n of names) chips.append(Object.assign(button(n, () => { pickServer(n); focus(chips.querySelector(".on")); }), { className: "chip f" + (n === name ? " on" : "") }));
    g?.view.remove();
    g = grid({ cols: 4, w: 440, h: 104, count: () => eps.length, pick: (n) => start(eps[n], resumeAt(eps[n]), eps),
      draw: (n) => { const e = eps[n], h = watched[e.key], x = el("div", "ep" + (h?.done ? " done" : ""), e.name + (h && !h.done ? "  " + fmt(h.t) : "")); if (h) { const b = el("div", "bar"); b.style.width = (h.done ? 100 : (h.t / h.d) * 100) + "%"; x.append(b); } return x; } });
    root.append(g.view); g.reset();
    if (want !== undefined && top() === s) g.go(Math.max(0, want));
    foot.textContent = `${eps.length} tập`;
  };
  const s = { root, wheel: (d) => g?.wheel(d),
    key(k) { if (g?.key(k)) return true; if (k === "down" && !g?.has()) return g?.enter() || true; if (k === "up" && chips.children.length && g) { focus(chips.querySelector(".on")); return true; } return k !== "ok"; },
    show() { if (g) { const n = g.at; g.reset(true); g.go(n); } } };
  loadEpisodes(m, src).then((r) => {
    all = r;
    const last = all.find((e) => e.key === (playKey || watched[`m:${siteOf(src)}:${m.slug}`]?.last)) ?? all[0];
    pickServer(last.server, all.filter((e) => e.server === last.server).indexOf(last));
    if (playKey && top() === s) start(last, resumeAt(last), eps);
  }, (e) => { foot.textContent = e.message; toast(e.message); });
  return s;
}
function openRecent(h) {
  const src = h.movie && data.sources.find((s) => siteOf(s) === h.movie.site);
  if (src) return open(movieScreen({ id: h.movie.slug, slug: h.movie.slug, name: h.movie.name, thumb: h.movie.thumb }, src, h.last));
  start(h.item, resumeAt(h.item), [h.item]);
}

// ---------- Thêm nguồn ----------
function sourceScreen(src) {
  const root = el("div", "page"), box = {};
  root.append(el("h1", "", src ? "Sửa nguồn phim" : "Thêm nguồn phim"));
  for (const [k, label, hint] of [["list", "Link API hoặc trang danh sách phim", "https://ten-mien/..."], ["name", "Tên hiển thị", "Để trống: dùng tên miền"], ["referer", "Referer riêng", "Để trống trừ khi nguồn báo lỗi 403"], ["item", "Mẫu mục phim (CSS, chỉ cho trang web)", "Để trống: tự nhận"]]) {
    const f = el("div", "field"), i = box[k] = el("input", "f"); i.placeholder = hint; i.value = src?.[k] ?? ""; i.onenter = () => { i.blur(); move("down", root); };
    f.append(el("span", "", label), i); root.append(f);
  }
  const row = el("div", "row");
  row.append(button("Lưu", () => {
    let list = box.list.value.trim(), referer = box.referer.value.trim();
    if (list && !/^https?:\/\//i.test(list)) list = "https://" + list;
    if (referer && !/^https?:\/\//i.test(referer)) referer = "https://" + referer;
    try { new URL(list); } catch { return toast("Link không hợp lệ"); }
    try { el("i").querySelector(box.item.value.trim() || "i"); } catch { return toast("Mẫu mục phim không đúng cú pháp CSS"); }
    if (!src) { src = { id: Math.max(0, ...data.sources.map((x) => x.id)) + 1, detail: "", search: "" }; data.sources.push(src); }
    Object.assign(src, { list, name: box.name.value.trim() || host(list), referer, item: box.item.value.trim() });
    localStorage.removeItem("list:" + list);
    data.source = src.id; save(); feed = null; tab = "api"; back();
  }, "btn main"), button("Huỷ", back));
  if (src) row.append(button("Xoá nguồn", () => { data.sources = data.sources.filter((x) => x !== src); localStorage.removeItem("list:" + src.list); save(); feed = null; back(); }, "btn warn"));
  root.append(row);
  return { root };
}
/** Nhận nội dung gửi từ máy khác: library.json của bản Windows, danh sách nguồn, hoặc M3U. */
function importText(text, as) {
  let j = null;
  try { j = JSON.parse(text); } catch {}
  const addSource = (x) => { if (!x.list || data.sources.some((y) => y.list === x.list)) return 0; data.sources.push({ id: Math.max(0, ...data.sources.map((y) => y.id)) + 1, list: x.list, name: x.name || host(x.list), detail: x.detail || "", search: x.search || "", item: x.item || "", referer: x.referer || "", user_agent: x.user_agent || "" }); return 1; };
  const addItem = (x) => { if (!x.url || have.has(x.url)) return 0; have.add(x.url); data.items.push({ name: x.name, url: x.url, stream: x.stream || "", group: x.group || "", referer: x.referer || "", user_agent: x.user_agent || "", ...(x.key && { key: x.key, movie: x.movie, epName: x.epName, title: x.title }) }); return 1; };
  const have = new Set(data.items.map((i) => i.url));
  let s = 0, n = 0;
  if (j?.settings || j?.items) { for (const x of j.settings?.sources ?? []) s += addSource(x); for (const x of j.items ?? []) n += addItem(x); }
  else for (const x of Core.parse(text)) if (as === "sources") s += addSource({ list: x.url, name: x.name.includes(" · ") ? "" : x.name, referer: x.referer, user_agent: x.user_agent }); else n += addItem(x);
  if (s || n) { save(); feed = null; }
  return s || n ? `Đã thêm ${[s && s + " nguồn", n && n + " mục"].filter(Boolean).join(", ")}` : "Không có gì mới để thêm";
}
function aboutScreen() {
  const root = el("div", "page"), p = el("p");
  const draw = (state) => { p.textContent = `Embed List 0.8.1\nChromium ${window.boot.chrome}\nDịch vụ nền: ${state}\nHLS của tivi: ${video.canPlayType("application/vnd.apple.mpegurl") || "không"} · hls.js: ${window.Hls?.isSupported() ? "có" : "không"}\nNguồn: ${data.sources.length} · Mục: ${data.items.length}\n${navigator.userAgent}\n\nLỗi gần đây:\n${[...window.boot.errors, ...log].slice(-10).join("\n") || "không có"}`; };
  draw("đang hỏi…"); service.then(() => draw("chạy, Node " + nodeVersion), (e) => draw(e.message));
  root.append(el("h1", "", "Thông tin để báo lỗi"), p, button("Xong", back, "btn main"));
  return { root };
}
// Chỉ có trên Android: bản webOS cài qua máy tính.
let newVersion = null;
async function checkUpdate() {
  const info = await native.info();
  if (!info.kind) throw new Error(info.note);
  return newVersion = Update.pick(await getText(Update.API, "", "EmbedList/" + info.version), info);
}
function updateScreen() {
  const root = el("div", "page"), p = el("p", "", "Đang kiểm tra…"), go = button("Cập nhật", run, "btn main"), done = button("Đóng", back, "btn");
  let busy = false;
  go.hidden = true; root.append(el("h1", "", "Cập nhật app"), p, go, done);
  native.onUpdate = (e) => { p.textContent = e.error || `Đang tải ${Math.floor((e.done / e.total) * 100)}% của ${(e.total / 1048576).toFixed(0)} MB…`; };
  async function run() {
    if (busy) return;
    busy = true;
    try { await native.install(newVersion); p.textContent = "Đã tải xong. Chọn đồng ý trong hộp hỏi của Android để cài.\n\nLần đầu, Android có thể đưa tới phần cài đặt để cho phép Embed List cài app. Bật lên rồi bấm Back để quay lại."; }
    catch (e) { p.textContent = "Không cập nhật được: " + Update.why(e); }
    busy = false;
  }
  checkUpdate().then((u) => { p.textContent = u ? "Đã có bản " + u.version + ". Dữ liệu trên tivi được giữ nguyên." : "Đang dùng bản mới nhất."; if (u) { go.hidden = false; if (top().root === root) focus(go); } }, (e) => { p.textContent = Update.why(e); });
  return { root, close() { native.onUpdate = () => {}; } };
}
function shareScreen() {
  const root = el("div", "page"), info = el("p"), code = el("canvas", "qr");
  root.append(el("h1", "", "Chia sẻ nguồn bằng mã QR"), code, info, button("Xong", back, "btn main"));
  let timer = 0, at = 0, all = [];
  try { all = Share.pack(data.sources); } catch (e) { info.textContent = e.message; code.hidden = true; }
  const draw = () => { Share.paint(code, all[at]); at = (at + 1) % all.length; };
  if (all.length) {
    draw(); if (all.length > 1) timer = setInterval(draw, 1200);
    info.textContent = `Mã này chứa ${data.sources.length} nguồn.\n\nTrên điện thoại, mở Embed List, vào Cài đặt, chọn Chia sẻ, nhận bằng mã QR rồi bấm Quét mã.` + (all.length > 1 ? `\n\nNhiều nguồn nên mã tự đổi (${all.length} mã). Giữ máy quét cho tới khi đủ.` : "");
  }
  return { root, close() { clearInterval(timer); } };
}
function lanScreen() {
  const root = el("div", "page"), info = el("p", "", "Đang mở…"), pin = el("div", "pin"), code = el("div", "qr");
  code.hidden = true;
  root.append(el("h1", "", "Nhập từ điện thoại hoặc máy tính"), code, info, pin, button("Xong", back, "btn main"));
  let timer = 0;
  call("lan-open", {}).then((r) => {
    if (!r.ip) { info.textContent = "Tivi chưa kết nối mạng. Kết nối rồi mở lại màn hình này."; return; }
    const url = `http://${r.ip}:${r.port}`;
    info.textContent = `Điện thoại có Embed List, chung Wi-Fi với tivi: vào Cài đặt, chọn Chia sẻ, nhận bằng mã QR, bấm Quét mã.\n\nChưa có app: quét bằng camera của máy, hoặc mở trình duyệt vào ${url}\n\nMã PIN:`; pin.textContent = r.pin;
    // Mã PIN nằm sau dấu # nên trình duyệt không gửi nó đi khi mở trang.
    const q = qrcode(0, "M"); q.addData(`${url}/#${r.pin}`); q.make();
    code.innerHTML = q.createSvgTag({ cellSize: 10, margin: 40, scalable: true }); code.hidden = false;
    timer = setInterval(async () => { try { for (const g of (await call("lan-poll")).got) { const t = importText(g.text, g.as); toast(t); } } catch {} }, 1500);
  }, (e) => { info.textContent = e.message; });
  return { root, close() { clearInterval(timer); call("lan-close").catch(() => {}); } };
}

// ---------- Trình phát ----------
// Trên Android, ExoPlayer nằm dưới giao diện và giả làm thẻ video (android/web/tv-native.js).
const video = $("video"), native = window.NativeTV;
let watching = null, playId = 0, hls = null, idle = 0;
function resumeAt(i) { const h = watched[keyOf(i)]; return h && !h.done && h.t > 30 ? h.t : 0; }
function track(done = false) {
  const p = watching, d = p?.duration;
  if (!p?.loaded || !d || !isFinite(d) || (!done && p.time < 5)) return;
  done = done || p.time > d * 0.95; p.tracked = p.time;
  const i = p.item, at = Date.now(), key = keyOf(i), mv = i.movie, k = mv ? `m:${mv.site}:${mv.slug}` : "i:" + key;
  watched[key] = { t: p.time, d, done, at };
  watched[k] = { last: key, at, name: mv?.name ?? i.name, ep: mv ? i.epName ?? i.name : "", thumb: mv?.thumb ?? "", movie: mv, item: { name: i.name, title: i.title, url: i.url, stream: i.stream, referer: i.referer, user_agent: i.user_agent, key: i.key, movie: mv, epName: i.epName } };
  saveWatched();
}
const log = [];
const note = (t) => { log.push(new Date().toLocaleTimeString("vi") + " " + t); if (log.length > 30) log.shift(); };
/** Thông số kỹ thuật khi đang xem, bật bằng nút xanh lá. */
function info() {
  const p = watching; if (!p || $("info").hidden) return;
  $("info").textContent = `Trình phát: ${p.engine === "native" ? (native ? "ExoPlayer" : "của tivi") : p.engine || "chưa có"}\nLuồng: ${p.stream ? p.stream.url.slice(0, 160) : "chưa có"}\nHình: ${video.videoWidth}x${video.videoHeight} · Trạng thái: ${video.readyState}/${video.networkState} · Giây: ${video.currentTime.toFixed(1)} / ${fmt(video.duration)}\n${log.slice(-6).join("\n")}`;
}
setInterval(info, 1000);
const mid = (t) => { $("pmid").textContent = t; };
function start(item, resume = 0, queue = watching?.queue ?? [item]) {
  track(); unload();
  watching = { id: ++playId, item, queue, resume, time: 0, duration: 0, loaded: false, tried: new Set(), subs: [], sid: -1 };
  $("app").hidden = true; $("player").hidden = false; document.body.classList.add("watch");
  $("ptitle").textContent = item.title || item.name; $("pnote").textContent = ""; mid("Đang mở…");
  buttons(); clock(); wake();
  findStream(watching);
}
function unload() { hls?.destroy(); hls = null; clearInterval(watching?.timer); video.pause(); video.removeAttribute("src"); video.replaceChildren(); video.load(); $("cue").textContent = ""; }
function stop() {
  track(); unload(); watching = null; clearTimeout(idle);
  $("player").hidden = true; $("app").hidden = false; document.body.classList.remove("watch", "bar");
  paint();
}

/** Có phần máy thì xem nội dung thật của link để bỏ link hỏng, giả, ngắn dưới 3 phút. webOS chưa có. */
const checker = (i, all = false, alive) => window.NativeTV ? (list, page) => Finder.check(list, Finder.looker((u, h) => NativeTV.peek(u, h, alive), { referer: i.referer || originOf(page), user_agent: i.user_agent }), { all }) : null;
const isDirect = (u) => /\.(m3u8|mpd|mp4|mkv|webm|ts)$/i.test(new URL(u).pathname);
/** Thứ tự: link có sẵn còn mới, rồi GET trang để đọc link, cuối cùng mới mở trang. */
async function findStream(p) {
  const i = p.item, alive = () => watching === p;
  try { await service; } catch (e) { if (alive()) mid(e.message); return; }
  const direct = isDirect(i.url), stale = i.got && Date.now() - i.got > 600000;
  const add = (url, referer) => ({ url, referer: i.referer || referer, user_agent: i.user_agent });
  if (!direct) subsFrom(p);
  if (direct) return playStream(p, add(i.url, ""));
  if (i.stream && !stale && !p.tried.has(i.stream)) return playStream(p, add(i.stream, originOf(i.from || i.url)));
  mid("Đang đọc trang " + host(i.url) + "…");
  let done = false;
  const wanted = () => alive() && !done, check = checker(i, false, wanted), get = getter(i.referer, i.user_agent, i.url, wanted);
  const read = Site.resolve(i.url, get, { eps: false, check: check && ((l, page) => check(l.filter((x) => !p.tried.has(x.url)), page)) }).catch(() => null);
  let r = null, s = null, page = null;
  const pick = (x) => { r = x; return (s = x?.streams.find((y) => !p.tried.has(y.url)) ?? null); };
  if (native && !p.sniffed) {
    // Đọc mã trang chưa xong sau 1,5 giây thì mở thêm trang ngầm, cách nào ra trước thì dùng.
    const first = await Promise.race([read.then((x) => ({ x })), new Promise((ok) => setTimeout(ok, 1500))]);
    if (!alive()) return;
    if (first) pick(first.x);
    else {
      p.sniffed = true;
      page = native.sniff(i, p.tried);
      const g = await Promise.race([page.then((x) => x || read.then((y) => (pick(y), null))), read.then((x) => (pick(x) ? null : page))]);
      if (!alive()) return;
      if (g) { done = true; return playStream(p, g); }
      if (s) native.cancel();
    }
  } else { pick(await read); if (!alive()) return; }
  // Đọc mã trang không ra thì mở trang ngầm, để trang tự tải luồng.
  if (!s && native && !p.sniffed) {
    p.sniffed = true;
    mid("Đang mở trang ngầm để lấy luồng…");
    const g = await native.sniff(i, p.tried);
    if (!alive()) return;
    if (g) return playStream(p, g);
  }
  if (!s) { mid("Không đọc được link luồng từ trang này.\nChọn Mở trang để xem bằng trình phát của trang."); p.failed = true; buttons(); wake(true); return; }
  r.subs.forEach((u) => addSub(p, u));
  done = true;
  Object.assign(i, { stream: s.url, from: r.page, got: Date.now() });
  playStream(p, add(s.url, originOf(r.page)));
}

function playStream(p, s) {
  p.stream = s; p.tried.add(s.url); p.loaded = p.started = false; p.first = undefined;
  mid("Đang mở video…");
  const src = media(s), list = !/\.(mp4|mkv|webm|mpd)(\?|$)/i.test(s.url);
  // Trình phát phần cứng của TV trước, nhẹ hơn nhiều so với hls.js.
  if (!list || (video.canPlayType("application/vnd.apple.mpegurl") && !p.useJs)) {
    p.engine = "native";
    const e = el("source"); e.src = src; e.type = list ? "application/vnd.apple.mpegurl" : /\.mkv/i.test(s.url) ? "video/x-matroska" : /\.webm/i.test(s.url) ? "video/webm" : "video/mp4";
    e.onerror = () => { note("tivi không nhận luồng"); failed(p); };
    video.append(e); video.load();
  } else if (window.Hls?.isSupported()) {
    p.engine = "hls.js";
    hls = new Hls({ maxBufferLength: 30, maxMaxBufferLength: 60, maxBufferSize: 40e6, backBufferLength: 10, enableWorker: true, startPosition: p.resume || -1 });
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal || watching !== p) return;
      note(`hls.js: ${d.details} ${d.response?.code ?? ""}`);
      if (p.loaded && d.type === Hls.ErrorTypes.MEDIA_ERROR && !p.healed) { p.healed = true; return hls.recoverMediaError(); }
      failed(p);
    });
    hls.loadSource(src); hls.attachMedia(video);
  } else return failed(p);
  video.play()?.catch?.(() => {});
  // Có khi TV đọc được thông tin video nhưng không chạy hình nào: cũng coi là hỏng.
  const from = Date.now();
  p.timer = setInterval(() => {
    if (watching !== p || p.started) return clearInterval(p.timer);
    if (document.hidden || (p.loaded && video.paused && p.touched)) return;
    if (Date.now() - from > (p.engine === "native" ? 15000 : 30000)) { note(`${p.engine} không chạy hình, trạng thái ${video.readyState}/${video.networkState}`); failed(p); }
  }, 1000);
}
/** Luồng hỏng: đổi trình phát, rồi lấy link mới, rồi mới chịu thua. */
async function failed(p) {
  if (watching !== p || p.failing) return;
  p.failing = true; clearInterval(p.timer);
  const was = p.started; if (p.time > 5) p.resume = p.time;
  unload();
  if (p.engine === "native" && !was && !p.useJs && /m3u8|^(?!.*\.(mp4|mkv|webm)).*$/i.test(p.stream.url)) { p.useJs = true; p.failing = false; return playStream(p, p.stream); }
  p.useJs = false; p.failing = false;
  // Đang xem mà đứt thường do link hết hạn: cho phép dùng lại link cũ một lần.
  if (was && Date.now() - (p.retriedAt || 0) > 60000) { p.retriedAt = Date.now(); p.tried.clear(); if (p.item.got) p.item.got = 1; toast("Luồng bị ngắt, đang lấy lại link"); return isDirect(p.item.url) ? playStream(p, p.stream) : findStream(p); }
  if (!isDirect(p.item.url)) return findStream(p);
  mid("Không phát được link này. Đang kiểm tra nguyên nhân…");
  let why;
  try { const { status: c } = await call("fetch", { url: p.stream.url, referer: p.stream.referer, userAgent: p.stream.user_agent, probe: true }); why = c === 403 || c === 401 ? `Máy chủ từ chối (lỗi ${c}). Nguồn này có thể cần Referer riêng.` : c >= 400 ? `Máy chủ trả lỗi ${c}.` : "Máy chủ có trả lời nhưng TV không đọc được luồng này."; } catch (e) { why = e.message; }
  if (watching === p) { mid("Không phát được link này.\n" + why); wake(true); }
}

video.addEventListener("loadedmetadata", () => {
  const p = watching; if (!p) return;
  p.loaded = true;
  p.duration = isFinite(video.duration) ? video.duration : 0;
  if (p.resume && p.duration && Math.abs(video.currentTime - p.resume) > 3) video.currentTime = p.resume;
  if (p.resume) $("pnote").textContent = "Xem tiếp từ " + fmt(p.resume);
  buttons(); clock(); wake();
});
video.addEventListener("durationchange", () => { if (watching) { watching.duration = isFinite(video.duration) ? video.duration : 0; clock(); } });
video.addEventListener("waiting", () => { if (watching?.loaded) mid("Đang tải…"); });
for (const e of ["playing", "seeked", "canplay"]) video.addEventListener(e, () => { if (watching?.started) mid(""); });
video.addEventListener("timeupdate", () => {
  const p = watching; if (!p?.loaded || p.aim !== undefined) return;
  if (!p.started) {
    // Tính là đã chạy khi thời gian thật sự nhích lên, không tính cú nhảy tới chỗ xem dở.
    if (p.first === undefined || Math.abs(video.currentTime - p.first) > 3) { p.first = video.currentTime; return; }
    if (video.currentTime - p.first < 0.2) return;
    p.started = true; clearInterval(p.timer); mid(""); note(`${p.engine} chạy ${video.videoWidth}x${video.videoHeight}`); wake();
  }
  p.time = video.currentTime; cue();
  if (Math.abs(p.time - (p.tracked || 0)) >= 10) track();
  if (!$("player").classList.contains("idle")) clock();
});
video.addEventListener("ended", () => {
  const p = watching; if (!p) return;
  // Hết sớm hơn nhiều so với thời lượng: link hết hạn giữa chừng.
  if (p.duration && p.time < p.duration - 15) return failed(p);
  track(true);
  if (data.next && p.duration && neighbour(1)) return go(1);
  stop();
});
video.addEventListener("error", () => { if (watching && video.error) { note(`lỗi video ${video.error.code} ${video.error.message || ""}`); failed(watching); } });
video.addEventListener("pause", () => { buttons(); wake(); });
video.addEventListener("play", () => buttons());

// Phụ đề
async function addSub(p, url) {
  if (p.subs.some((s) => s.url === url)) return;
  const s = { url, name: decodeURIComponent(new URL(url).pathname.split("/").pop()), cues: null };
  p.subs.push(s);
  try { s.cues = Core.cues(await getText(url, p.item.referer || originOf(p.item.from || p.item.url), p.item.user_agent)); } catch { s.cues = []; }
  if (watching !== p) return;
  if (!s.cues.length) { p.subs = p.subs.filter((x) => x !== s); return; }
  // Ưu tiên phụ đề tiếng Việt, trừ khi người dùng đã tự chọn.
  const vi = /(^|[^a-z])(vi|vie|viet\w*|vn)([^a-z]|$)/i;
  if (!p.picked && (p.sid < 0 || (vi.test(s.url) && !vi.test(p.subs[p.sid]?.url ?? "")))) p.sid = p.subs.indexOf(s);
  buttons();
}
async function subsFrom(p) {
  for (const u of p.item.subs ?? []) addSub(p, u);
  if (p.item.subs?.length) return;
  try { for (const u of Core.subtitlesIn(await getText(p.item.url, p.item.referer || originOf(p.item.url), p.item.user_agent), p.item.url)) addSub(p, u); } catch {}
}
function cue() {
  const p = watching, c = p?.subs[p.sid]?.cues, t = video.currentTime;
  const s = c ? c.filter((x) => x[0] <= t && t < x[1]).map((x) => x[2]).join("\n") : "";
  if ($("cue").textContent !== s) $("cue").textContent = s;
}

const neighbour = (d) => { const p = watching, at = p.queue.findIndex((i) => keyOf(i) === keyOf(p.item)); return at < 0 ? undefined : p.queue[at + d]; };
function go(d) { const n = neighbour(d); if (n) start(n, resumeAt(n), watching.queue); }
function buttons() {
  const p = watching; if (!p) return;
  const was = p.chosen && focused && $("pbtn").contains(focused) ? focused.dataset.id : "", add = (id, text, act) => { const b = button(text, act); b.dataset.id = id; $("pbtn").append(b); };
  $("pbtn").replaceChildren();
  if (neighbour(-1)) add("prev", "Tập trước", () => go(-1));
  if (p.loaded) add("pause", video.paused ? "Phát" : "Tạm dừng", toggle);
  if (neighbour(1)) add("next", "Tập sau", () => go(1));
  if (p.subs.some((s) => s.cues?.length)) add("sub", "Phụ đề: " + (p.sid < 0 ? "Tắt" : p.subs.length > 1 ? p.subs[p.sid].name.slice(0, 18) : "Bật"), () => { p.picked = true; p.sid = p.sid + 1 >= p.subs.length ? -1 : p.sid + 1; cue(); buttons(); });
  if (p.loaded && p.duration) add("zero", "Xem từ đầu", () => { video.currentTime = 0; $("pnote").textContent = ""; });
  if (!isDirect(p.item.url)) add("web", "Mở trang", () => openWeb(p.item));
  const next = [...$("pbtn").children].find((b) => b.dataset.id === (was || (p.failed ? "web" : "pause")));
  focus(next ?? $("pbtn").firstChild);
}
function clock(at = watching?.time) {
  const p = watching; if (!p) return;
  $("ptime").style.visibility = p.duration ? "visible" : "hidden";
  $("now").textContent = fmt(at); $("total").textContent = fmt(p.duration); $("fill").style.width = p.duration ? (at / p.duration) * 100 + "%" : "0";
}
function wake(stay) {
  $("player").classList.remove("idle"); document.body.classList.add("bar"); clearTimeout(idle); clock(watching?.aim ?? watching?.time);
  if (stay !== true) idle = setTimeout(() => { if (watching?.started && !video.paused && watching.aim === undefined) { $("player").classList.add("idle"); document.body.classList.remove("bar"); $("pnote").textContent = ""; } }, 4000);
}
const toggle = () => { watching.touched = true; if (video.paused) video.play()?.catch?.(() => {}); else video.pause(); };
/** Bấm giữ thì tua nhanh dần; thả ra 0,6 giây mới nhảy thật để TV không phải tải lại liên tục. */
function seek(d) {
  const p = watching; if (!p.loaded || !p.duration) return;
  p.steps = p.aim === undefined ? 0 : p.steps + 1;
  const step = p.steps < 6 ? 10 : p.steps < 15 ? 30 : 60;
  p.aim = Math.max(0, Math.min(p.duration - 5, (p.aim ?? video.currentTime) + d * step));
  wake(); clearTimeout(p.seekTimer);
  p.seekTimer = setTimeout(() => { if (watching !== p) return; video.currentTime = p.time = p.aim; p.aim = undefined; wake(); }, 600);
}
function playerKey(k) {
  const hidden = $("player").classList.contains("idle");
  if (k === "back") { if (!hidden && watching.loaded && !video.paused) { $("player").classList.add("idle"); document.body.classList.remove("bar"); return; } return stop(); }
  if (k === "green") { $("info").hidden = !$("info").hidden; return info(); }
  if (k === "stop") return stop();
  if (k === "play") { video.play()?.catch?.(() => {}); return wake(); }
  if (k === "pause") { video.pause(); return; }
  if (k === "ff") return seek(1);
  if (k === "rw") return seek(-1);
  if (k === "chup") return go(1);
  if (k === "chdown") return go(-1);
  // Đang ẩn thanh điều khiển: trái phải để tua, OK để tạm dừng, lên xuống để hiện nút.
  if (hidden || watching.aim !== undefined) { if (k === "left") return seek(-1); if (k === "right") return seek(1); if (k === "ok" && hidden) { toggle(); return wake(); } return wake(); }
  if (k === "ok") { focused?.click(); return wake(); }
  if (k === "left" || k === "right") { watching.chosen = true; move(k, $("pbtn")); }
  wake();
}
$("track").onclick = (e) => { const p = watching, r = $("track").getBoundingClientRect(); if (p?.duration) video.currentTime = ((e.clientX - r.left) / r.width) * p.duration; };
video.onclick = $("pmid").onclick = () => { if (watching?.loaded) toggle(); };

// ---------- Xem bằng trang web ----------
let webTimer = 0;
function openWeb(i) {
  if (native) {
    const p = watching;
    track(); unload(); mid("Đang mở trang…");
    // Trang tải được luồng thì chuyển sang trình phát của app, giống bản Windows.
    native.web(i, p.tried).then((s) => { if (watching !== p) return; if (s) { p.failed = false; playStream(p, s); } else stop(); });
    return;
  }
  const f = el("iframe"), bar = el("div", "bar2"), b = button("Đóng trang (Back)", closeWeb);
  track(); unload();
  // Không cho trang mở cửa sổ mới hay đẩy cả app sang trang khác.
  f.sandbox = "allow-scripts allow-same-origin allow-forms allow-presentation"; f.allow = "autoplay; fullscreen; encrypted-media"; f.allowFullscreen = true; f.src = i.url;
  bar.append(b); $("web").replaceChildren(bar, f); $("web").hidden = false; focus(b);
  toast("Dùng con trỏ của remote để bấm Play trong trang");
  // Khung của trang giành phím: kéo về để nút Back luôn hoạt động.
  webTimer = setInterval(() => window.focus(), 1000);
}
function closeWeb() { clearInterval(webTimer); $("web").replaceChildren(); $("web").hidden = true; stop(); }

document.addEventListener("visibilitychange", () => { if (document.hidden && watching) { track(); video.pause(); } });

open(home());
window.boot.ready();
if (native?.info) setTimeout(() => checkUpdate().then((u) => u && toast(`Đã có bản ${u.version}. Vào Cài đặt để cập nhật`)).catch(() => {}), 8000);
service.then(() => { if (top().root && tab === "api" && !feed && source()) browse(); }, (e) => toast(e.message));
