"use strict";
// Mở một mục: tìm luồng, mở trang ngầm, đổi cách khi lỗi.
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

