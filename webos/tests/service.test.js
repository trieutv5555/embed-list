// Thử dịch vụ đã đóng gói (webos/dist) bằng đúng Node của TV, cả 0.12 lẫn 8:
//   node webos/tests/old.mjs webos/tests/service.test.js /tmp/t.js && SERVICE=$PWD/webos/dist/service/service.js node0.12 /tmp/t.js
const assert = require("assert"), http = require("http"), Module = require("module"), path = require("path"), zlib = require("zlib");
let start;
const load = Module._load;
Module._load = function (n) { return n === "webos-service" ? class { constructor() { this.activityManager = { create() {} }; } register(_, f) { start = f; } } : load.apply(this, arguments); };
if (parseInt(process.version.slice(1), 10) < 6) { String.prototype.startsWith = function (x) { return this.indexOf(x) === 0; }; String.prototype.endsWith = function (x) { return this.slice(-x.length) === x; }; Buffer.from = (x, e) => new Buffer(x, e); Buffer.alloc = (n, v) => { const b = new Buffer(n); b.fill(v || 0); return b; }; }
require(process.env.SERVICE || path.join(__dirname, "../dist/service/service.js"));
const same = assert.deepStrictEqual || assert.deepEqual;
const TS = Buffer.alloc(188 * 40, 1); for (let i = 0; i < TS.length; i += 188) TS[i] = 0x47;
const PNG = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n0123456789", "binary"), TS]), seen = [];
const up = http.createServer((q, r) => {
  seen.push([q.url, q.headers.referer, q.headers["user-agent"], q.headers.range]);
  if (q.url === "/go") { r.writeHead(302, { Location: "/x/list.m3u8" }); return r.end(); }
  if (q.url === "/loop") { r.writeHead(302, { Location: "/loop" }); return r.end(); }
  if (/^\/phim-/.test(q.url)) { r.writeHead(200); return r.end(q.url); }
  if (q.url === "/page") { r.writeHead(200, { "Content-Encoding": "gzip" }); return r.end(zlib.gzipSync("<p>Tiếng Việt</p>")); }
  if (q.headers.referer !== "https://goc.test/") { r.writeHead(403); return r.end(); }
  if (q.url === "/x/list.m3u8") { r.writeHead(200, { "Content-Type": "text/plain" }); return r.end('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k.key"\n#EXTINF:4,\nseg1.jpg\n#EXTINF:4,\n//' + q.headers.host + "/seg2.ts?a=1&b=2\n"); }
  if (q.url === "/x/seg1.jpg") { r.writeHead(200, { "Content-Type": "image/png" }); return r.end(PNG); }
  if (q.url === "/big") { const m = /bytes=(\d+)-(\d+)/.exec(q.headers.range), b = TS.slice(+m[1], +m[2] + 1); r.writeHead(206, { "Content-Range": `bytes ${m[1]}-${m[2]}/${TS.length}`, "Content-Length": b.length, "Content-Type": "text/html" }); return r.end(b); }
  r.writeHead(200, { "Content-Type": "text/html" }); r.end(TS);
}).listen(0, "127.0.0.1", () => run().catch((e) => { console.error(e.stack || e); process.exit(1); }));
async function run() {
  const U = "http://127.0.0.1:" + up.address().port, { port, token } = await new Promise((ok) => start({ isSubscription: true, respond: ok }));
  const ask = (p, o = {}) => new Promise((ok, no) => { const q = http.request({ host: "127.0.0.1", port: o.port || port, path: p, method: o.body ? "POST" : "GET", headers: o.headers }, (r) => { const b = []; r.on("data", (c) => b.push(c)); r.on("end", () => ok({ code: r.statusCode, h: r.headers, body: Buffer.concat(b) })); }); q.on("error", no); q.end(o.body); });
  const pack = (o) => Buffer.from(JSON.stringify(o)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const m = (u, h) => ask(`/${token}/m/${pack(Object.assign({ u: U + u, r: "https://goc.test/", a: "UA-Test" }, h))}/v.m3u8`);
  const fetch = async (a) => JSON.parse((await ask(`/${token}/fetch`, { body: JSON.stringify(a) })).body);

  assert.strictEqual((await ask("/sai/fetch", { body: "{}" })).code, 403);
  same(await fetch({ url: U + "/page", referer: "https://a/" }), { status: 200, text: "<p>Tiếng Việt</p>", url: U + "/page" });
  assert.strictEqual((await fetch({ url: U + "/phim-tiếng việt?q=đẹp&a=%20" })).text, "/phim-ti%E1%BA%BFng%20vi%E1%BB%87t?q=%C4%91%E1%BA%B9p&a=%20");
  assert.ok(/không hợp lệ/i.test((await fetch({ url: "http://" })).error));
  assert.ok(/quá nhiều/.test((await fetch({ url: U + "/loop" })).error)); assert.ok(/http/.test((await fetch({ url: "file:///etc/passwd" })).error));
  assert.strictEqual((await fetch({ url: U + "/x/list.m3u8", probe: true })).status, 403);
  const l = await m("/go"); assert.strictEqual(l.code, 200); assert.strictEqual(l.h["content-type"], "application/vnd.apple.mpegurl");
  const lines = l.body.toString().split("\n"), segs = lines.filter((x) => x && x[0] !== "#");
  assert.ok(segs.every((x) => x.startsWith(`/${token}/m/`) && x.endsWith("/v.ts"))); assert.ok(/URI="\/\w+\/m\/.*v\.key"/.test(lines[1]));
  const s1 = await ask(segs[0]); assert.strictEqual(s1.h["content-type"], "video/mp2t"); assert.ok(s1.body.equals(TS), "bỏ phần đầu ảnh giả");
  const s2 = await ask(segs[1]); assert.strictEqual(s2.h["content-type"], "video/mp2t"); assert.ok(s2.body.equals(TS)); assert.strictEqual(seen[seen.length - 1][0], "/seg2.ts?a=1&b=2"); assert.strictEqual(seen[seen.length - 1][2], "UA-Test");
  const r = await ask(`/${token}/m/${pack({ u: U + "/big", r: "https://goc.test/" })}/v.mp4`, { headers: { Range: "bytes=0-375" } }); assert.strictEqual(r.code, 206); assert.strictEqual(r.body.length, 376); assert.ok(/\/7520$/.test(r.h["content-range"]));
  assert.strictEqual((await m("/x/list.m3u8", { r: "" })).code, 403);
  // Nhập từ máy khác
  const lan = JSON.parse((await ask(`/${token}/lan-open`)).body); assert.ok(/^\d{6}$/.test(lan.pin));
  const send = (pin) => ask("/send", { port: lan.port, body: JSON.stringify({ pin, text: "https://a.vn/", as: "sources" }) });
  assert.strictEqual((await send("x")).code, 403); assert.strictEqual((await send(lan.pin)).code, 200);
  same(JSON.parse((await ask(`/${token}/lan-poll`)).body).got, [{ text: "https://a.vn/", as: "sources" }]);
  for (let i = 0; i < 4; i++) await send("x");
  let closed = false; try { await send(lan.pin); } catch (e) { closed = true; } assert.ok(closed || (await send(lan.pin).catch(() => ({ code: 403 }))).code === 403, "sai 5 lần phải đóng");
  console.log("ok", process.version); process.exit(0);
}
