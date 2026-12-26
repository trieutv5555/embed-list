// Thử trạm chuyển tiếp từ bên ngoài, cùng một bộ ca cho mọi nền tảng.
//   node tests/shared/relay.test.mjs <lệnh mở trạm>
// Lệnh nhận link qua biến RELAY_URL, RELAY_REFERER, in ra dòng "RELAY http://127.0.0.1:..." rồi chờ tới khi bị tắt.
import http from "node:http";
import { spawn } from "node:child_process";

// ---------- Nội dung mẫu ----------
const ts = (n, seed = 0) => Buffer.from(Uint8Array.from({ length: 188 * n }, (_, i) => (i % 188 ? (i * 7 + (i >> 8) + seed) % 63 : 0x47)));
const bmp = Buffer.alloc(58); bmp.write("BM:"); bmp[10] = 0x36; bmp[14] = 0x28; bmp[18] = bmp[22] = bmp[26] = 1; bmp[28] = 0x18;
const png = Buffer.concat([Buffer.from("\x89PNG", "latin1"), Buffer.alloc(9000)]);
const a = ts(3000), b = ts(2000, 5), c = ts(900, 11);
const files = { bmp: [bmp, a], png: [png, b], ts: [c] }; // [ảnh giả, video] hoặc chỉ video
const joined = Buffer.concat([bmp, a, png, b, c]);

// ---------- Máy chủ gốc ----------
// range: làm đúng Range; plain: lờ Range đi, luôn trả cả file; chunked: như plain mà không báo độ dài.
const log = [];
const origin = http.createServer((q, r) => {
  const url = new URL(q.url, "http://x"), [, mode, name] = url.pathname.split("/"), range = q.headers.range ?? "";
  const line = { path: q.url, range, sent: 0 }; log.push(line);
  if (q.headers.referer !== "https://goc.test/") return r.writeHead(403).end("cam");
  if (mode === "list.vl") { const t = Buffer.from(list); return r.writeHead(200, { "Content-Type": "text/plain", "Content-Length": t.length }).end(t); }
  if (mode === "gone") return r.writeHead(410).end("het");
  const all = name === "joined" ? joined : files[name] && Buffer.concat(files[name]);
  if (!all) return r.writeHead(404).end();
  const m = mode === "range" && /^bytes=(\d+)-(\d*)$/.exec(range);
  let from = 0, to = all.length - 1;
  if (m) {
    from = +m[1]; if (m[2]) to = Math.min(+m[2], to);
    if (from > to) return r.writeHead(416, { "Content-Range": `bytes */${all.length}` }).end();
    r.writeHead(206, { "Content-Type": "image/bmp", "Content-Length": to - from + 1, "Content-Range": `bytes ${from}-${to}/${all.length}` });
  } else r.writeHead(200, { "Content-Type": "image/bmp", ...(mode !== "chunked" && { "Content-Length": all.length }) });
  line.sent = to - from + 1;
  r.end(all.subarray(from, to + 1));
});

// ---------- Danh sách phát: mỗi mục là một đoạn phim, thứ tự khớp với `want` ----------
const want = [];
let list = '#EXTM3U\r\n#EXT-X-TARGETDURATION:4\r\n#EXT-X-KEY:METHOD=NONE,URI="range/ts?key"\r\n';
const add = (link, body, o = {}) => { want.push({ link, body, ...o }); list += `#EXTINF:4,\r\n${o.tag ? `#EXT-X-BYTERANGE:${o.tag}\r\n` : ""}${link}\r\n`; };
for (const mode of ["range", "plain", "chunked"])
  for (const f of ["bmp", "png", "ts"]) {
    add(`${mode}/${f}`, files[f].at(-1), { mode, fake: files[f].length > 1 });
    // Cùng nội dung nhưng link khác: lần đầu trạm gặp nó là một yêu cầu xin khúc giữa.
    add(`/${mode}/${f}?moi=1&x=a%20b`, files[f].at(-1), { mode, fake: files[f].length > 1, first: "bytes=1000-1999" });
  }
// Nhiều đoạn chung một file: vị trí trong danh sách tính cả phần ảnh giả của file gốc.
for (const mode of ["range", "plain"]) {
  const A = bmp.length + a.length, B = png.length + b.length;
  add(`${mode}/joined`, a, { mode, fake: true, tag: `${A}@0`, part: true });
  add(`${mode}/joined`, b, { mode, fake: true, tag: `${B}`, part: true }); // Không ghi vị trí: nối tiếp đoạn trước.
  add(`${mode}/joined`, c, { mode, tag: `${c.length}@${A + B}`, part: true, first: "bytes=500-" });
}
add("gone/x", null, { code: 410 });
add("range/khong-co", null, { code: 404 });
list += "#EXT-X-ENDLIST";

// ---------- So kết quả ----------
let bad = 0, n = 0;
const check = (ok, name, why = "") => { n++; if (!ok) { bad++; console.log(`  HỎNG ${name}${why && ": " + why}`); } };
const get = (url, range, method = "GET") => new Promise((ok, no) => {
  const q = http.request(url, { method, headers: range ? { Range: range } : {}, agent: false, timeout: 15000 }, (r) => {
    const d = []; r.on("data", (x) => d.push(x)); r.on("end", () => ok({ code: r.statusCode, h: r.headers, body: Buffer.concat(d), whole: r.complete })); r.on("error", no);
  });
  q.on("timeout", () => q.destroy(new Error("quá 15 giây"))); q.on("error", no); q.end();
});
/** Khúc đúng theo RFC 9110: [đầu, cuối], "sai" nếu ngoài file, null nếu Range không hợp lệ và phải bỏ qua. */
function slice(range, len) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(range ?? "");
  if (!m || (!m[1] && !m[2]) || (m[1] && m[2] && +m[2] < +m[1])) return null;
  if (!m[1]) return +m[2] ? [Math.max(0, len - m[2]), len - 1] : "sai";
  return +m[1] >= len ? "sai" : [+m[1], Math.min(m[2] ? +m[2] : len - 1, len - 1)];
}
async function one(url, w, range) {
  const name = `${w.link}${w.tag ? " [" + w.tag + "]" : ""} Range=${range ?? "không"}`, len = w.body.length;
  let r; try { r = await get(url, range); } catch (e) { return check(false, name, e.message); }
  const s = slice(range, len);
  if (r.code === 200 && (!s || w.mode === "chunked")) { // Không biết độ dài thì được phép trả cả file.
    if (r.h["content-length"]) check(+r.h["content-length"] === len, name, `Content-Length ${r.h["content-length"]}, cần ${len}`);
    check(r.whole && r.body.equals(w.body), name, `200 mà nhận ${r.body.length} byte, cần ${len}`);
  } else if (s === "sai") {
    check(r.code === 416, name, `mã ${r.code}, cần 416`);
    check(r.h["content-range"] === `bytes */${len}`, name, `Content-Range ${r.h["content-range"]}`);
  } else if (!s) check(false, name, `mã ${r.code}, cần 200`);
  else {
    const part = w.body.subarray(s[0], s[1] + 1);
    check(r.code === 206, name, `mã ${r.code}, cần 206`);
    check(r.h["content-range"] === `bytes ${s[0]}-${s[1]}/${len}`, name, `Content-Range "${r.h["content-range"]}", cần ${s[0]}-${s[1]}/${len}`);
    check(+r.h["content-length"] === part.length, name, `Content-Length ${r.h["content-length"]}, cần ${part.length}`);
    check(r.body.equals(part), name, `sai nội dung (${r.body.length} byte, cần ${part.length})`);
  }
  check(r.h["content-type"] === (w.fake ? "video/mp2t" : "image/bmp") || r.code === 416, name, `Content-Type ${r.h["content-type"]}`);
}

await new Promise((ok) => origin.listen(0, "127.0.0.1", ok));
const [cmd, ...args] = process.argv.slice(2);
const relay = spawn(cmd, args, { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, RELAY_URL: `http://127.0.0.1:${origin.address().port}/list.vl`, RELAY_REFERER: "https://goc.test/" } });
const root = await new Promise((ok, no) => {
  let t = ""; relay.stdout.on("data", (x) => { t += x; const m = /RELAY (http\S+)/.exec(t); if (m) ok(m[1]); });
  relay.on("exit", (code) => no(new Error("Trạm tắt sớm, mã " + code + "\n" + t))); relay.on("error", no);
});
relay.removeAllListeners("exit");
try {
  const text = (await get(root)).body.toString(), at = (p) => new URL(p, root).href;
  const urls = text.split(/\r?\n/).filter((l) => l && !l.startsWith("#")).map(at);
  check(urls.length === want.length, "số đoạn trong danh sách", `${urls.length}, cần ${want.length}`);
  check(text.startsWith("#EXTM3U") && text.trimEnd().endsWith("#EXT-X-ENDLIST"), "đầu và cuối danh sách");
  check(new Set(urls).size === urls.length, "đoạn chung một file phải có địa chỉ riêng");
  check(!text.includes("#EXT-X-BYTERANGE"), "đoạn đã tách riêng thì không còn BYTERANGE");
  const key = /URI="([^"]+)"/.exec(text)?.[1] ?? "";
  check(key.endsWith(".key"), "link khoá đi qua trạm", key);
  check((await get(at(key))).body.equals(c), "nội dung khoá");
  const again = (await get(root, "bytes=0-")).body.toString();
  check(again === text, "tải lại danh sách ra cùng địa chỉ, kể cả khi xin bytes=0-");

  for (const [k, w] of want.entries()) {
    if (w.code) { check((await get(urls[k])).code === w.code, w.link, "phải trả lại mã " + w.code); continue; }
    const len = w.body.length;
    for (const r of [...(w.first ? [w.first] : []), undefined, "bytes=0-", "bytes=0-0", "bytes=0-99", "bytes=188-375", "bytes=1000-", "bytes=100-999999999", `bytes=${len - 1}-`, "bytes=-500", "bytes=-999999999",
      `bytes=${len}-`, "bytes=-0", "bytes=500-100", "bytes=0-1,5-6", "items=0-5", "bytes=abc"]) await one(urls[k], w, r);
    // Đã biết phần ảnh dài bao nhiêu thì chỉ tải đúng khúc cần, không tải lại cả file.
    if (w.mode === "range") {
      log.length = 0; await get(urls[k], "bytes=1000-1999");
      check(log.length === 1 && log[0].sent === 1000, `${w.link} chỉ tải khúc cần`, JSON.stringify(log));
    }
  }
  // Nhiều yêu cầu cùng lúc, và trình phát bỏ dở giữa chừng.
  await Promise.all(Array.from({ length: 12 }, (_, i) => one(urls[0], want[0], `bytes=${i * 5000}-${i * 5000 + 4999}`)));
  await new Promise((ok) => { const q = http.get(urls[0], { agent: false }, (r) => r.once("data", () => { q.destroy(); ok(); })); q.on("error", () => {}); });
  await one(urls[0], want[0], "bytes=200-");
  check((await get(at("/sai/0.m3u8"))).code === 404, "sai mã trong địa chỉ");
  check((await get(urls[0], undefined, "POST")).code === 404, "chỉ nhận GET");
} finally { relay.kill(); origin.close(); origin.closeAllConnections(); }
console.log(bad ? `HỎNG ${bad}/${n}` : `ok ${n}`);
process.exit(bad ? 1 : 0);
