"use strict";
// Dịch vụ nền trên TV (Node 8.12 của webOS 5, Node 0.12.2 của webOS 4: build.mjs chuyển về ES5). Tải trang và chuyển tiếp video kèm Referer, User-Agent
// mà trình duyệt của TV không cho đặt. Chỉ nghe ở 127.0.0.1, mỗi lần chạy có mã bí mật riêng.
const http = require("http"), https = require("https"), zlib = require("zlib"), crypto = require("crypto"), os = require("os"), fs = require("fs"), path = require("path");
const urls = require("url"), tls = require("tls");

// ---------- Bù cho Node 0.12 ----------
if (!Object.assign) Object.assign = function (to) { for (let i = 1; i < arguments.length; i++) for (const k of Object.keys(arguments[i] || {})) to[k] = arguments[i][k]; return to; };
const bytes = (s, enc) => (parseInt(process.version.slice(1), 10) >= 6 ? Buffer.from(s, enc) : new Buffer(s, enc));
const URL = urls.URL || function (link, base) {
  let s = String(link).trim();
  if (base) s = urls.resolve(base.href || String(base), s);
  // Bản cũ để nguyên chữ có dấu trong đường dẫn, máy chủ sẽ không hiểu.
  const u = urls.parse(s.replace(/[^\x00-\x7f]+/g, (x, at) => (at < s.indexOf("/", 8) || s.indexOf("/", 8) < 0 ? x : encodeURIComponent(x))));
  if (!u.protocol || (/^https?:$/.test(u.protocol) && !u.hostname)) throw new Error("Invalid URL");
  this.protocol = u.protocol; this.hostname = u.hostname || ""; this.host = u.host || ""; this.port = u.port || "";
  this.pathname = u.pathname || "/"; this.search = u.search || ""; this.href = u.href;
};

const ID = "vn.embedlist.tv.service";
const token = crypto.randomBytes(16).toString("hex");
// Bộ chứng chỉ gốc kèm Node 8 đã cũ, nhiều trang mới sẽ bị báo sai chứng chỉ.
let ca;
try { ca = JSON.parse(fs.readFileSync(path.join(__dirname, "ca.json"), "utf8")); } catch (e) { ca = undefined; }
// Dựng sẵn một lần: đọc hơn trăm chứng chỉ cho từng kết nối thì TV rất chậm.
const secureContext = tls.createSecureContext({ ca });
// Node 0.12 không để ý tuỳ chọn secureContext mà luôn dựng bộ mới bằng hàm này.
if (parseInt(process.version.slice(1), 10) < 4) { const make = tls.createSecureContext; tls.createSecureContext = (o) => (o && o.secureContext) || make(o); }
const agents = { "http:": new http.Agent({ keepAlive: true, maxSockets: 8 }), "https:": new https.Agent({ keepAlive: true, maxSockets: 8, secureContext }) };
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const clean = (s) => String(s || "").replace(/[^\x20-\x7e]/g, "");

/** GET có theo chuyển hướng. `done(lỗi, phản hồi, link cuối)`. Trả về hàm huỷ. */
function get(link, headers, done, hops) {
  let u, req, over = false;
  const end = (e, r, f) => { if (!over) { over = true; done(e, r, f); } };
  try { u = new URL(link); } catch (e) { end(new Error("Link không hợp lệ")); return () => {}; }
  if (!agents[u.protocol]) { end(new Error("Chỉ mở được link http hoặc https")); return () => {}; }
  let cancel = () => { over = true; req.abort(); };
  req = (u.protocol === "https:" ? https : http).get({
    protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ""), port: u.port || undefined, path: u.pathname + u.search,
    agent: agents[u.protocol], headers: Object.assign({ Host: u.host }, headers),
  }, (res) => {
    const to = res.headers.location;
    if (res.statusCode >= 300 && res.statusCode < 400 && to) {
      res.resume();
      if ((hops || 0) >= 6) return end(new Error("Chuyển hướng quá nhiều lần"));
      let next;
      try { next = new URL(to, u).href; } catch (e) { return end(new Error("Chuyển hướng tới link hỏng")); }
      if (!over) { const c = get(next, headers, end, (hops || 0) + 1); cancel = () => { over = true; c(); }; }
      return;
    }
    end(null, res, u.href);
  });
  req.setTimeout(20000, () => { end(new Error("Máy chủ không trả lời sau 20 giây")); req.abort(); });
  req.on("error", (e) => end(new Error(e.code === "ENOTFOUND" ? "Không tìm thấy máy chủ " + u.hostname : "Không kết nối được (" + (e.code || e.message) + ")")));
  return () => cancel();
}

/** Tải trọn nội dung chữ, giải nén gzip. */
function text(a, done) {
  const h = { "User-Agent": clean(a.userAgent) || DEFAULT_UA, Accept: clean(a.accept) || "*/*", "Accept-Encoding": "gzip, deflate" };
  if (a.referer) h.Referer = clean(a.referer);
  get(a.url, h, (e, res, final) => {
    if (e) return done(e);
    if (a.probe) { done(null, { status: res.statusCode, text: "", url: final }); return res.destroy(); }
    const enc = res.headers["content-encoding"], body = enc === "gzip" || enc === "deflate" ? res.pipe(zlib.createUnzip()) : res, parts = [];
    let size = 0, over = false;
    const stop = (err) => { if (!over) { over = true; res.destroy(); done(err); } };
    res.on("aborted", () => stop(new Error("Mất kết nối giữa chừng")));
    body.on("error", () => stop(new Error("Nội dung trả về bị hỏng")));
    body.on("data", (c) => { size += c.length; if (size > 20 << 20) stop(new Error("Nội dung trả về quá lớn")); else parts.push(c); });
    body.on("end", () => { if (!over) { over = true; done(null, { status: res.statusCode, text: Buffer.concat(parts).toString("utf8"), url: final }); } });
  });
}

// ---------- Trạm chuyển tiếp video ----------
const pack = (o) => bytes(JSON.stringify(o)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unpack = (s) => JSON.parse(bytes(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));

/** Viết lại mọi link trong playlist để TV quay lại trạm này. */
function rewrite(body, base, head) {
  const via = (link) => {
    let u;
    try { u = new URL(link, base); } catch (e) { return link; }
    // Tên cuối giữ đúng đuôi, trình phát của TV dựa vào đó để đoán loại.
    const ext = (/\.(m3u8|ts|m4s|mp4|aac|m4a|vtt|key)$/i.exec(u.pathname) || [, "ts"])[1].toLowerCase();
    return agents[u.protocol] ? "/" + token + "/m/" + pack({ u: u.href, r: head.r, a: head.a, o: head.o }) + "/v." + ext : link;
  };
  return body.split(/\r?\n/).map((l) => {
    const t = l.trim();
    if (!t) return l;
    if (t[0] === "#") return l.replace(/URI="([^"]+)"/g, (_, x) => 'URI="' + (/^data:/.test(x) ? x : via(x)) + '"');
    return via(t);
  }).join("\n");
}

/** Loại nội dung theo các byte đầu, vì nhiều nguồn khai sai kiểu hoặc giấu video dưới đuôi ảnh. */
function kind(b) {
  if (b.slice(0, 200).toString("utf8").replace(/^\uFEFF/, "").trim().indexOf("#EXTM3U") === 0) return { type: "application/vnd.apple.mpegurl", list: true };
  if (b[0] === 0x47 && (b.length < 189 || b[188] === 0x47)) return { type: "video/mp2t" };
  if (b.length > 8 && /^(ftyp|styp|moof|moov|sidx|emsg)$/.test(b.toString("binary", 4, 8))) return { type: "video/mp4" };
  // Có phần đầu ảnh giả rồi mới tới video: tìm chỗ gói MPEG-TS bắt đầu.
  if (/^(\x89PNG|\xff\xd8\xff|GIF8|BM|RIFF)/.test(b.toString("binary", 0, 4)))
    for (let i = 1; i + 376 < b.length; i++) if (b[i] === 0x47 && b[i + 188] === 0x47 && b[i + 376] === 0x47) return { type: "video/mp2t", skip: i };
  return null;
}

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Expose-Headers": "Content-Length, Content-Range" };
function relay(req, res, o) {
  const h = { "User-Agent": clean(o.a) || DEFAULT_UA, Accept: "*/*" };
  if (o.r) h.Referer = clean(o.r);
  if (o.o) h.Origin = clean(o.o);
  if (req.headers.range) h.Range = req.headers.range;
  const cancel = get(o.u, h, (e, up, final) => {
    if (e) { res.writeHead(502, CORS); return res.end(e.message); }
    if (up.statusCode >= 400) { up.resume(); res.writeHead(up.statusCode, CORS); return res.end(); }
    const out = Object.assign({}, CORS, { "Cache-Control": "no-store" });
    let first = [], size = 0, going = false;
    const begin = () => {
      going = true;
      let b = Buffer.concat(first);
      first = null;
      const k = kind(b);
      if (k && k.list) {
        const parts = [b];
        let n = b.length;
        up.on("data", (c) => { n += c.length; if (n > 20 << 20) up.destroy(); else parts.push(c); });
        const finish = () => { const t = rewrite(Buffer.concat(parts).toString("utf8"), final, o); res.writeHead(200, Object.assign(out, { "Content-Type": k.type })); res.end(t); };
        return ended ? finish() : up.on("end", finish);
      }
      out["Content-Type"] = (k && k.type) || up.headers["content-type"] || "application/octet-stream";
      if (k && k.skip) { b = b.slice(k.skip); res.writeHead(200, out); } else {
        for (const n of ["content-length", "content-range", "accept-ranges"]) if (up.headers[n]) out[n] = up.headers[n];
        res.writeHead(up.statusCode, out);
      }
      res.write(b);
      if (ended) return res.end();
      up.pipe(res);
    };
    let ended = false;
    up.on("end", () => { ended = true; if (!going) begin(); });
    up.on("aborted", () => res.destroy());
    up.on("error", () => res.destroy());
    const collect = (c) => { first.push(c); size += c.length; if (size >= 4096) { up.removeListener("data", collect); up.pause(); begin(); if (!ended) up.resume(); } };
    up.on("data", collect);
  });
  res.on("close", cancel);
}

function image(res, o) {
  const cancel = get(o.u, { "User-Agent": clean(o.a) || DEFAULT_UA, Referer: clean(o.r), Accept: "image/*" }, (e, up) => {
    if (e || up.statusCode !== 200) { if (up) up.resume(); res.writeHead(404, CORS); return res.end(); }
    res.writeHead(200, { "Content-Type": up.headers["content-type"] || "image/jpeg", "Cache-Control": "max-age=604800" });
    up.pipe(res);
  });
  res.on("close", cancel);
}

function readBody(req, max, done) {
  const parts = [];
  let n = 0;
  req.on("data", (c) => { n += c.length; if (n > max) { req.destroy(); parts.length = 0; } else parts.push(c); });
  req.on("end", () => done(Buffer.concat(parts).toString("utf8")));
}
const json = (res, code, o) => { res.writeHead(code, Object.assign({ "Content-Type": "application/json; charset=utf-8" }, CORS)); res.end(JSON.stringify(o)); };

const local = http.createServer((req, res) => {
  if (req.method === "OPTIONS") { res.writeHead(204, CORS); return res.end(); }
  const p = req.url.split("?")[0].split("/");
  if (p[1] !== token) { res.writeHead(403); return res.end(); }
  try {
    if (p[2] === "m") return relay(req, res, unpack(p[3]));
    if (p[2] === "img") return image(res, unpack(p[3]));
    if (p[2] === "fetch") return readBody(req, 1 << 20, (b) => { let a; try { a = JSON.parse(b); } catch (e) { return json(res, 400, {}); } text(a, (e, r) => json(res, 200, e ? { error: e.message } : r)); });
    if (p[2] === "lan-open") return lanOpen((e, r) => json(res, 200, e ? { error: e.message } : r));
    if (p[2] === "lan-poll") { const got = inbox; inbox = []; return json(res, 200, { got }); }
    if (p[2] === "lan-close") { lanClose(); return json(res, 200, {}); }
  } catch (e) { /* tham số hỏng */ }
  res.writeHead(404, CORS); res.end();
});
local.on("clientError", (e, s) => s.destroy());

// ---------- Nhập từ điện thoại hoặc máy tính cùng mạng ----------
// Chỉ mở khi người dùng bật màn hình Nhập trên TV, đòi mã PIN hiện trên TV, sai 5 lần thì đóng.
let lan = null, inbox = [], pin = "", wrong = 0;
const address = () => { const all = os.networkInterfaces(); for (const k of Object.keys(all)) for (const a of all[k]) if (a.family === "IPv4" && !a.internal) return a.address; return ""; };
function lanClose() { if (lan) { lan.close(); lan = null; } pin = ""; inbox = []; }
function lanOpen(done) {
  lanClose(); wrong = 0;
  pin = ("00000" + (crypto.randomBytes(4).readUInt32BE(0) % 1000000)).slice(-6);
  const page = fs.readFileSync(path.join(__dirname, "lan.html"));
  const s = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); return res.end(page); }
    if (req.method !== "POST" || req.url !== "/send") { res.writeHead(404); return res.end(); }
    readBody(req, 20 << 20, (b) => {
      const reply = (code, m) => { res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8" }); res.end(m); };
      let a;
      try { a = JSON.parse(b); } catch (e) { return reply(400, "Nội dung hỏng"); }
      if (!lan || String(a.pin) !== pin) { if (++wrong >= 5) lanClose(); return reply(403, wrong >= 5 ? "Sai mã quá nhiều lần. Mở lại màn hình Nhập trên tivi." : "Sai mã PIN"); }
      inbox.push({ text: String(a.text || ""), as: a.as === "sources" ? "sources" : "auto" });
      reply(200, "Đã gửi sang tivi");
    });
  });
  s.on("error", (e) => done(new Error("Không mở được cổng nhập: " + e.code)));
  s.listen(8788, () => { lan = s; done(null, { ip: address(), port: 8788, pin }); });
}

// ---------- Luna ----------
const Service = require("webos-service");
const service = new Service(ID);
let ready = null, awake = null;
service.register("start", (message) => {
  // Giữ dịch vụ sống chừng nào app còn đăng ký.
  if (message.isSubscription && !awake) service.activityManager.create("keepAlive", (activity) => { awake = activity; });
  ready = ready || new Promise((ok, no) => { local.on("error", no); local.listen(0, "127.0.0.1", () => ok(local.address().port)); });
  ready.then((port) => message.respond({ returnValue: true, subscribed: message.isSubscription, port, token, node: process.version }), (e) => message.respond({ returnValue: false, errorText: e.message }));
}, () => {
  // App đã đóng: cho phép TV tắt dịch vụ.
  lanClose();
  if (awake) { service.activityManager.complete(awake); awake = null; }
});
