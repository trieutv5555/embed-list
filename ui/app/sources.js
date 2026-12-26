"use strict";
// Chuyển thẻ; thêm, sửa và kiểm tra nguồn phim.
function showTab() {
  const m = mode();
  document.body.dataset.view = m;
  $("tabMine").setAttribute("aria-selected", m === "mine"); $("tabApi").setAttribute("aria-selected", settings.tab === "api"); $("tabRecent").setAttribute("aria-selected", m === "recent");
  $("search").placeholder = m === "mine" ? "Tìm theo tên hoặc link" : "Tìm phim";
  if (m === "eps") { $("server").hidden = true; $("keep").hidden = true; }
  $("list").scrollTop = 0; draw();
  if (!play) message(m === "recent" ? (recents.length ? "Chọn mục để xem tiếp." : "Chưa có gì đang xem dở.") : m !== "mine" ? (source() ? "Chọn một phim để xem các tập." : "Bấm Thêm nguồn phim để dán link API hoặc trang phim.")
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
  const none = !settings.sources.length;
  $("source").value = settings.source; $("source").hidden = $("refresh").hidden = none;
  $("srcFirst").hidden = $("srcScan").hidden = !none;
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

$("srcAdd").onclick = $("srcFirst").onclick = () => editSource(null);

// ---------- Cài đặt ----------
$("settings").onclick = () => {
  $("srcList").replaceChildren(...settings.sources.map((s) => {
    const d = document.createElement("div"), t = document.createElement("div"), n = document.createElement("b"), h = document.createElement("small"), e = document.createElement("button");
    n.textContent = s.name; h.textContent = host(s.list); t.append(n, h);
    e.type = "button"; e.textContent = "Sửa"; e.dataset.go = ""; e.setAttribute("aria-label", "Sửa nguồn " + s.name); e.onclick = () => editSource(s);
    d.append(t, e);
    return d;
  }));
  $("clear").textContent = shown.length < items.length ? `Xoá ${shown.length} mục đang lọc` : "Xoá tất cả";
  $("clear").disabled = !shown.length; $("export").disabled = !shown.length;
  open($("setDlg"));
};
// Nút mở hộp thoại khác: đóng Cài đặt trước rồi mới chạy việc của nút.
$("setDlg").addEventListener("click", (e) => { if (e.target.closest("[data-go]")) $("setDlg").close(); }, true);

