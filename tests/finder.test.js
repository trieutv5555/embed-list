// node tests/finder.test.js    bộ chấm điểm và chọn link (ui/finder.js), máy chủ giả trong bộ nhớ
const A = require("node:assert"), { Finder: F } = require("../ui/finder.js"), { Site } = require("../ui/site.js");
const B = "https://phim.test/", wait = (ms) => new Promise((r) => setTimeout(r, ms));
const vod = (s, n = 10, p = "s") => "#EXTM3U\n#EXT-X-TARGETDURATION:10\n" + Array.from({ length: Math.ceil(s / n) }, (_, i) => `#EXTINF:${n},\n${p}${i}.ts\n`).join("") + "#EXT-X-ENDLIST\n";
const master = (u) => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n${u}\n`, u32 = (n) => String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const mp4 = (s) => u32(32) + "ftypisom" + "\0".repeat(20) + u32(116) + "moov" + u32(108) + "mvhd" + "\0".repeat(12) + u32(1000) + u32(s * 1000) + "\0".repeat(90);
let n = 0; const tests = []; const test = (name, f) => tests.push([name, f]);
/** Mạng giả: { link: nội dung | [mã, nội dung, trễ ms] }. */
function net(map) {
  const asked = [];
  return { asked, peek: async (url, h) => { asked.push(url); const v = map[url]; if (v === undefined) return { status: 404, type: "", size: 0, url, head: "" }; const [status, head, ms, need] = Array.isArray(v) ? v : [200, v]; if (ms) await wait(ms); return need && h.referer !== need ? { status: 403, type: "", size: 0, url, head: "" } : { status, type: "", size: head.length > 4000 ? head.length : 9e6, url, head }; } };
}
function open(map, o = {}) {
  const w = net(map), t0 = Date.now(); let done; const found = new Promise((r) => (done = r)), subs = [];
  const s = F.session({ page: B + "xem", peek: w.peek, dig: Site.links, onSub: (u) => subs.push(u), onFound: (x) => done({ ...x, ms: Date.now() - t0 }), ...o });
  return { s, subs, asked: w.asked, found, req: (url, x = {}) => s.request({ url, kind: "xhr", referer: B, type: "", status: 0, ...x }), result: (ms = 8000) => Promise.race([found, wait(ms).then(() => null)]) };
}
const seconds = (h) => F.read(h, "https://a.test/x").seconds;

test("độ dài đọc từ nội dung", () => {
  A.equal(seconds(vod(600)), 600); A.equal(seconds("\u00ef\u00bb\u00bf" + vod(60)), 60); A.equal(seconds(mp4(5400)), 5400);
  A.equal(seconds('<?xml version="1.0"?><MPD type="static" mediaPresentationDuration="PT1H2M3.5S">'), 3723.5);
  A.equal(F.read("#EXTM3U\n#EXTINF:4,\na.ts\n", B).live, true);
});
test("nội dung không dùng được", () => {
  for (const [h, want] of [["<!doctype html><p>", "trang web"], ["#EXTM3U\n#EXTINF:9,\na.vtt\n#EXT-X-ENDLIST", "phụ đề"], ["#EXTM3U\n#EXT-X-ENDLIST", "rỗng"], ['#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:9,\na.ts', "khoá"], ["\0\0\0\x18styp", "đoạn"]]) A.match(F.read(h, B).bad, new RegExp(want), h.slice(0, 20));
});
test("đúng 3 phút thì giữ, 2 phút 59 thì bỏ, kênh trực tiếp luôn giữ", () => {
  const s = (info) => F.score({ url: "https://a.test/v", info: { kind: "hls", ...info } });
  A.ok(s({ seconds: 180 }) > 0); A.equal(s({ seconds: 179 }), -1); A.ok(s({ live: true, seconds: null }) > 0);
});
test("quảng cáo ngắn tới trước, phim tới sau", async () => {
  const t = open({ "https://a.test/qc.m3u8": vod(30), "https://c.test/phim.m3u8": master("v.m3u8"), "https://c.test/v.m3u8": vod(5400) });
  t.req("https://a.test/qc.m3u8"); await wait(200); t.req("https://c.test/phim.m3u8");
  const r = await t.result(); A.equal(r.url, "https://c.test/phim.m3u8"); A.ok(r.ms < 450, "đủ chắc thì không đợi thêm: " + r.ms);
});
test("chỉ có video ngắn: không chọn, nói lý do", async () => { const t = open({ "https://a.test/a.mp4": mp4(90) }); t.req("https://a.test/a.mp4"); A.equal(await t.result(3000), null); A.match(t.s.why(), /90 giây/); });
test("chưa chắc thì đợi trang yên ắng rồi mới chốt", async () => {
  const t = open({ "https://a.test/trailer/1.m3u8": vod(240), "https://c.test/phim.m3u8": vod(5400) });
  t.req("https://a.test/trailer/1.m3u8"); await wait(700); t.req("https://c.test/phim.m3u8");
  A.equal((await t.result()).url, "https://c.test/phim.m3u8");
});
test("tập ngắn 4 phút vẫn xem được khi không có gì hơn", async () => { const t = open({ "https://c.test/a.m3u8": vod(240) }); t.req("https://c.test/a.m3u8"); const r = await t.result(); A.equal(r.url, "https://c.test/a.m3u8"); A.ok(r.ms >= 800 && r.ms < 2000, String(r.ms)); });
test("link không đuôi, đuôi lạ, không tải file tĩnh", async () => {
  const t = open({ "https://c.test/api/luong": vod(3000) }); t.req("https://c.test/a.js"); t.req("https://c.test/font.woff2"); t.req("https://c.test/anh", { kind: "img" }); t.req("https://c.test/api/luong");
  A.equal((await t.result()).url, "https://c.test/api/luong"); A.deepEqual(t.asked, ["https://c.test/api/luong"]);
});
test("một link gọi nhiều lần chỉ tải thử một lần", async () => { const t = open({ "https://c.test/a.m3u8": [200, vod(3000), 100] }); for (let i = 0; i < 5; i++) t.req("https://c.test/a.m3u8"); await t.result(); A.equal(t.asked.length, 1); });
test("dùng luôn nội dung trang đã tải, không hỏi máy chủ", async () => { const t = open({}, { bodies: true }); t.req("https://c.test/x?1"); t.req("https://c.test/x?1", { status: 200, type: "text/plain", body: vod(3000) }); A.equal((await t.result()).url, "https://c.test/x?1"); A.deepEqual(t.asked, []); });
test("link nằm trong JSON của API", async () => { const t = open({ "https://c.test/m.m3u8": vod(3000) }, { bodies: true }); t.req("https://phim.test/api", { status: 200, type: "application/json", body: '{"data":{"link":"https:\\/\\/c.test\\/m.m3u8"}}' }); A.equal((await t.result()).url, "https://c.test/m.m3u8"); });
test("máy chủ đòi Referer, Origin và cookie được giữ lại", async () => { const t = open({ "https://c.test/a.m3u8": [200, vod(3000), 0, B] }); t.req("https://c.test/a.m3u8", { origin: "https://phim.test", cookie: "a=1", user_agent: "UA" }); const { ms, ...r } = await t.result(); A.deepEqual(r, { url: "https://c.test/a.m3u8", referer: B, origin: "https://phim.test", cookie: "a=1", user_agent: "UA" }); });
test("link dùng một lần: trang tải được, app bị từ chối", async () => { const t = open({ "https://c.test/a.m3u8": [403, ""] }); t.req("https://c.test/a.m3u8", { status: 200, type: "application/vnd.apple.mpegurl" }); A.equal((await t.result())?.url, "https://c.test/a.m3u8"); });
test("link hỏng khi phát: đưa link kế tiếp", async () => {
  const t = open({ "https://c.test/1.m3u8": vod(3000), "https://c.test/2.m3u8": vod(3000) }); t.req("https://c.test/1.m3u8"); t.req("https://c.test/2.m3u8");
  const a = await t.result(); await wait(50); const b = t.s.next(a.url); A.ok(b && b.url !== a.url); A.equal(t.s.next(b.url), null);
});
test("danh sách gốc chỉ cho tải một lần: thử bản con", async () => { const t = open({ "https://c.test/v.m3u8": vod(3000) }, { bodies: true }); t.req("https://c.test/m?1", { status: 200, body: master("v.m3u8") }); const r = await t.result(); A.equal(r.url, "https://c.test/m?1"); A.equal(t.s.next(r.url).url, "https://c.test/v.m3u8"); A.equal(t.s.next("https://c.test/v.m3u8"), null); });
test("phụ đề báo riêng, tên miền quảng cáo bỏ qua", async () => { const t = open({}); t.req("https://c.test/vi.vtt"); t.req("https://s.exoclick.com/a.m3u8"); A.deepEqual(t.subs, ["https://c.test/vi.vtt"]); A.deepEqual(t.asked, []); });
test("check: giữ thứ tự chất lượng, bỏ link giả", async () => {
  const w = net({ "https://c.test/1080.mp4": mp4(5000), "https://c.test/720.mp4": mp4(5000), "https://c.test/x.m3u8": "<html>" }), look = F.looker(w.peek, {});
  A.deepEqual((await F.check(["x.m3u8", "1080.mp4", "720.mp4"].map((u) => ({ url: "https://c.test/" + u })), look, { all: true })).map((s) => s.url), ["https://c.test/1080.mp4", "https://c.test/720.mp4"]);
});
const burst = (at, span) => Math.max(...at.map((t) => at.filter((x) => x >= t && x < t + span).length));
test("cổng: không dồn dập vào một máy chủ, xếp hàng chứ không bỏ", async () => {
  const g = F.gate({ span: 400, burst: 3, all: 5 }), at = [], by = {}; let busy = 0, top = 0;
  const go = (h) => g.run(`https://${h}.test/x`, async () => { at.push(Date.now()); (by[h] ||= []).push(Date.now()); top = Math.max(top, ++busy); await wait(20); busy--; });
  await Promise.all([..."aaaaaaabbbbbbccc"].map(go));
  A.equal(at.length, 16); A.ok(top <= 4, "cùng lúc " + top); A.ok(burst(at, 380) <= 5, "tổng " + burst(at, 380)); A.ok(burst(by.a, 380) <= 3);
});
test("cổng: 429 thì ngừng gửi tới máy chủ đó, máy khác vẫn chạy", async () => {
  const g = F.gate(); let n = 0; const ask = (h, r) => g.run(`https://${h}.test/`, async () => { n++; return r; });
  await ask("a", { status: 429 }); await A.rejects(ask("a", {}), (e) => /quá nhiều request/.test(e)); await ask("b", {}); A.equal(n, 2);
  await A.rejects(g.run("https://c.test/", async () => { throw "Máy chủ trả về lỗi 429"; })); await A.rejects(ask("c", {}), (e) => /quá nhiều/.test(e)); A.equal(n, 2);
});
test("cổng: hết cần thì bỏ, lần tìm sau vẫn hỏi được", async () => {
  const g = F.gate({ host: 1 }), asked = [], p = F.polite(async (u) => { asked.push(u); await wait(60); return { status: 200 }; }, g); let live = true;
  const a = p("https://a.test/1"), b = p("https://a.test/2", {}, () => live), c = p("https://a.test/2"); b.catch(() => {}); live = false;
  await a; await A.rejects(b); await c; await p("https://a.test/1"); A.deepEqual(asked, ["https://a.test/1", "https://a.test/2"]);
});
test("trang gọi 60 link lạ: chỉ thử tối đa 16", async () => { const t = open({}); for (let i = 0; i < 60; i++) t.req("https://c.test/api/" + i); await wait(300); A.ok(t.asked.length <= 16, String(t.asked.length)); });
(async () => {
  let bad = 0;
  await Promise.all(tests.map(async ([name, f]) => { try { await f(); n++; } catch (e) { bad++; console.log(`HỎNG ${name}: ${String(e?.message ?? e).split("\n").slice(0, 6).join(" ")}`); } }));
  console.log(`${n}/${tests.length}`); process.exit(bad ? 1 : 0);
})();
