"use strict";
// Tải danh sách phim, mở một phim, chọn tập.
function status(text, retry = "") { $("statusText").textContent = text; $("retry").hidden = !retry; $("retry").textContent = retry === true ? "Thử lại" : retry; }
function feedStatus() {
  if (movie) return;
  if (!source()) return status("Chưa có nguồn nào. Thêm bằng link, hoặc quét mã QR từ máy khác.");
  if (feed.error) return status(feed.error, true);
  if (localQ && !feed.busy) return status(`${movies().length.toLocaleString("vi")} phim khớp trong ${feed.list.length.toLocaleString("vi")} phim đã tải`, feed.end ? "" : "Tải thêm");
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
    if (fresh === top.size) { if (!movie && !query && !localQ && !$("list").scrollTop) browse(true); return; }
    f.list = [...top.values(), ...f.list.filter((m) => !top.has(m.id))];
    for (const id of top.keys()) f.seen.add(id);
    f.total = r.total || f.total; f.checked = Date.now();
    keep(f);
    // Giữ nguyên phim đang nhìn thấy khi có dòng chèn lên trên.
    if (movie) { if (listTop) listTop += fresh * 74; }
    else if (mode() === "movies") {
      const l = $("list"), at = l.scrollTop;
      draw(); if (at && !localQ) { l.scrollTop = at + fresh * rowH(); draw(); }
    }
    if (fresh) toast(`Có ${fresh} phim mới`);
    feedStatus();
  } catch { /* Mất mạng: vẫn dùng danh sách đã lưu. */ }
}
$("refresh").onclick = () => browse(true);

/** Tải trang kế tiếp khi còn cách cuối danh sách chưa tới một màn hình. */
async function more(asked = false) {
  const l = $("list"), f = feed, src = source();
  if (mode() !== "movies" || !src || f.busy || f.end || f.error) return;
  // Đang lọc phim đã tải thì chỉ tải thêm khi người dùng bấm, nếu không app sẽ tải hết cả nguồn.
  if (localQ && f.page && !asked) return;
  if (!asked && movies().length * rowH() - l.scrollTop > l.clientHeight * 2) return;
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
    if (q && page === 1) return apiFailed(src, q, e);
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
$("retry").onclick = () => { if (movie) openMovie(movie); else { feed.error = ""; more(true); } };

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
  const r = await Site.resolve(url, siteGet(src.referer, src.user_agent, src.list), { check: checker(src.referer, src.user_agent, true) }), got = Date.now();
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

