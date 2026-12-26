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
  clearTimeout(play?.timer); clearTimeout(play?.lead); play?.finder?.stop();
  play = { id: ++playId, item, queue, skipStream, viaStream: false, skip: new Set(), tries: 0, subs: new Map(), stage: "sniff", opened: false, revealed: false, loaded: false, resume,
    time: 0, duration: 0, retriedAt: retried ? Date.now() : same?.retriedAt ?? 0 };
  notice(""); $("toWeb").hidden = false; bar(true); draw(); nav();
  if (item.mode === "web") return openWeb();
  for (const u of item.subs ?? []) addSub(play, u);
  // Link lấy từ trang web thường có hạn: quá 10 phút thì GET lại trang để lấy link mới.
  const odd = !item.page && isOdd(item.url);
  if ((item.page || odd) && !(item.stream && !skipStream && Date.now() - item.got < 600000)) return find(play, skipStream && !retried && item.stream || "");
  if (item.stream && !skipStream && (odd || item.stream !== item.url)) {
    // API đã cho sẵn link m3u8: phát thẳng, khỏi mở trang embed.
    play.viaStream = true;
    invoke("embed_close", { id: playId }).catch(() => {});
    findSubs(play);
    return playMpv({ url: item.stream, referer: item.referer || originOf(item.from || item.url) });
  }
  if (isDirect(item.url)) {
    invoke("embed_close", { id: playId }).catch(() => {});
    return playMpv({ url: item.url, referer: item.referer });
  }
  find(play);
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

/** Tải thử vài KB đầu của một link, để bộ tìm link xem nội dung thật. */
const peek = Finder.polite((url, h) => invoke("peek", { url, referer: h.referer || "", origin: h.origin || "", cookie: h.cookie || "", userAgent: h.user_agent || browserUA }), Finder.net);
/** Bộ lọc link đọc từ mã trang: bỏ link hỏng, giả, ngắn dưới 3 phút. */
const checker = (own, ua, all = false, alive) => { const looks = new Map(); return (list, page) => {
  const referer = own || originOf(page);
  if (!looks.has(referer)) looks.set(referer, Finder.looker((u, h) => peek(u, h, alive), { referer, user_agent: ua }));
  return Finder.check(list, looks.get(referer), { all });
}; };
const findLink = (i, skip, alive) => {
  const check = checker(i.referer, i.user_agent, false, alive);
  return Site.resolve(i.url, siteGet(i.referer, i.user_agent, i.url, alive), { eps: false, check: (l, p) => check(skip ? l.filter((x) => !skip.has(x.url)) : l, p) }).catch(() => null); // Trang chặn GET: để WebView thử.
};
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

// Mã trang thường trả lời trong vài trăm ms. Quá lúc này thì mở thêm trang ngầm chạy song song, cách nào ra trước thì dùng.
const PAGE_AFTER = { page: 1500, embed: 500 };
/**
 * Tìm link phát của một mục: đọc mã trang bằng GET và bắt request của trang ngầm, cùng đưa về một bộ chấm điểm.
 * `bad`: link vừa phát lỗi. `readCode` = false khi link đọc từ mã trang đã không phát được.
 */
function find(p, bad = "", readCode = true) {
  const i = p.item;
  message((i.page ? "Đang đọc trang " : "Đang lấy luồng video từ ") + host(i.url) + "…");
  p.finder?.stop();
  if (bad) p.skip.add(bad);
  let opened = false;
  const alive = () => play === p && p.stage === "sniff" && p.finder === f && !f.over;
  const f = p.finder = Finder.session({
    page: i.url, peek, dig: Site.links, skip: p.skip, bodies: window.SNIFF_BODIES ?? true,
    onSub: (u) => addSub(p, u),
    onFound: (stream, c) => {
      if (play !== p || p.stage !== "sniff" || p.finder !== f) return;
      invoke("embed_close", { id: p.id }).catch(() => {});
      p.viaPage = !!c.code;
      if (c.code) Object.assign(i, { stream: c.url, from: c.code, got: Date.now() });
      playMpv(stream);
    },
  });
  place();
  invoke("embed_close", { id: p.id }).catch(() => {}); invoke("mpv_stop", { id: p.id });
  const openPage = () => {
    if (opened || !alive()) return;
    opened = true; clearTimeout(p.lead); clearTimeout(p.timer);
    p.timer = setTimeout(() => {
      if (!alive()) return;
      p.revealed = true; f.touched();
      notice((f.why() || "Chưa thấy luồng video.") + " Hãy bấm Play hoặc chọn máy chủ khác trong trang, app sẽ tự chuyển sang trình phát.");
      place();
    }, REVEAL_MS);
    openEmbed(p, true);
  };
  if (!readCode) return openPage();
  clearTimeout(p.lead);
  p.lead = setTimeout(openPage, i.page || isOdd(i.url) ? PAGE_AFTER.page : PAGE_AFTER.embed);
  // Tập này có thể đang được lấy sẵn từ tập trước: chờ kết quả đó thay vì tải lại.
  (!bad && ahead.get(i.url) || findLink(i, p.skip, () => play === p && p.stage === "sniff")).then((r) => {
    if (play !== p) return;
    for (const u of r?.subs ?? []) addSub(p, u);
    if (!alive()) return;
    const s = r?.streams.find((x) => !p.skip.has(x.url));
    if (!s) return openPage();
    f.offer({ url: s.url, info: s.info ?? { kind: "hls", given: true }, referer: i.referer || originOf(r.page), user_agent: i.user_agent }, r.page);
  });
}
const sniff = () => find(play, "", false);

async function openEmbed(p, hidden) {
  try {
    await invoke("embed_open", { id: p.id, url: p.item.url, referer: p.item.referer, userAgent: p.item.user_agent || "", bounds: box(), hidden, ads: settings.ads ? Finder.ADS : [] });
    if (play !== p) return;
    p.opened = true;
    place();
  } catch (e) {
    if (play === p) fail("Không mở được trang: " + e);
  }
}

async function openWeb(why = "") {
  const p = play; if (!p) return;
  clearTimeout(p.timer); clearTimeout(p.lead); p.finder?.stop();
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
  clearTimeout(p.timer); clearTimeout(p.lead);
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
  clearTimeout(play?.timer); clearTimeout(play?.lead); play?.finder?.stop();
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

// Mọi request của trang ngầm, do phần máy báo về.
listen("request", ({ payload }) => { if (play?.id === payload.id && play.stage === "sniff") play.finder?.request(payload); });
listen("embed-error", ({ payload }) => {
  if (play?.id === payload.id) fail("Không mở được trang: " + payload.message);
});

/** Luồng lỗi: link có hạn thì lấy lại một lần, không được nữa thì dùng trang web. */
function recover(p) {
  if (!p.loaded && p.stream && p.finder) {
    // Trang có nhiều link: thử link đáng tin kế tiếp trước khi bỏ cuộc.
    const other = ++p.tries < 3 && p.finder.next(p.stream.url);
    p.skip.add(p.stream.url);
    if (other) return playMpv(other);
    // Link đọc từ mã trang không phát được: mở trang ngầm để trang tự tải luồng.
    if (p.viaPage) { p.viaPage = false; p.stage = "sniff"; p.revealed = false; bar(true); return sniff(); }
  }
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

