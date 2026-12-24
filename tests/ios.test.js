// node tests/ios.test.js  (cùng bộ mẫu với test của playlist.rs và sniff.rs)
const A = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const C = new Function(fs.readFileSync(path.join(__dirname, "../ios/web-src/core.js"), "utf8") + ";return Core")();
let v = C.parse('\uFEFF#EXTM3U\r\n#EXTINF:-1 tvg-id="a" group-title="Phim, bộ",Tập 1, phần 2\r\n#EXTVLCOPT:http-referrer=https://goc.com/\r\n#EXTVLCOPT:http-user-agent=Mozilla/5.0 (X; Y)\r\nhttps://a.com/embed/1?x=1&y=2\r\n#EXTINF:-1,Kênh 2\nhttps://b.com/live.m3u8\n');
A.deepEqual(v, [{ name: "Tập 1, phần 2", url: "https://a.com/embed/1?x=1&y=2", group: "Phim, bộ", referer: "https://goc.com/", user_agent: "Mozilla/5.0 (X; Y)" }, { name: "Kênh 2", url: "https://b.com/live.m3u8", group: "", referer: "", user_agent: "" }]);
A.deepEqual(C.parse(C.toM3u(v)), v);
v = C.parse("Phim A | https://x.com/e/1\nhttps://x.com/e/2 | Phim B\nhttps://x.com/e/3|Phim-C\nPhim D\n<iframe width=\"1\"\n data-src=\"no\" src=\"//y.com/v?a=1&amp;b=2\" allowfullscreen></iframe>\n<iframe src='https://z.com/q'></iframe><iframe src=https://z.com/w></iframe>\nhttps://k.com/s.m3u8|Referer=https%3A%2F%2Fr.com%2F&User-Agent=x\nchỉ là chữ");
A.deepEqual(v.map((e) => [e.name, e.url]).slice(0, 6), [["Phim A", "https://x.com/e/1"], ["Phim B", "https://x.com/e/2"], ["Phim-C", "https://x.com/e/3"], ["Phim D", "https://y.com/v?a=1&b=2"], ["z.com · q", "https://z.com/q"], ["z.com · w", "https://z.com/w"]]);
A.deepEqual([v[6].referer, v[6].user_agent, v.length], ["https://r.com/", "x", 7]);

A.equal(C.classify("https://c.com/a/master.m3u8?t=1"), "manifest"); A.equal(C.classify("https://c.com/x", "application/vnd.apple.mpegurl"), "manifest");
A.equal(C.classify("https://c.com/v.mp4?token=1"), "file"); A.equal(C.classify("https://c.com/a/seg-1.ts", "video/mp2t"), null);
A.equal(C.classify("https://c.com/player.js?f=a.m3u8", "text/javascript"), null); A.equal(C.classify("https://r1.googlevideo.com/videoplayback", "video/mp4"), null);
A.equal(C.classify("https://ads.popads.net/v.mp4"), null); A.equal(C.isAd("https://notpopads.net/"), false);
let c = C.collector(); const s = (url) => ({ url });
c.add(s("https://c.com/ad.mp4"), "", 200); c.add(s("https://c.com/1.m3u8"), "", 0); c.add(s("https://c.com/1.m3u8"), "", 403); c.add(s("https://c.com/2.m3u8"), "", 0); c.add(s("https://c.com/2.m3u8"), "", 200);
A.equal(c.take(false).url, "https://c.com/2.m3u8"); A.equal(c.take(true), null);
c = C.collector(); A.equal(c.add(s("https://c.com/v.mp4"), "", 206), 2500); A.equal(c.take(false), null); A.ok(c.take(true));
A.deepEqual(C.subtitlesIn('<script>const subtitleUrl = `https://c.com/a/subtitle.vtt`; var o={"file":"https:\\/\\/c.com\\/en.srt?x=1"}; const t = "/thumbs/1.vtt"; const z = `${base}/x.vtt`; const e = "";</script><track src=\'/sub/vi.vtt\'><a href="https://c.com/a/subtitle.vtt">', "https://p.com/e/1"),
  ["https://c.com/a/subtitle.vtt", "https://c.com/en.srt?x=1", "https://p.com/sub/vi.vtt"]);
A.ok(C.isSubtitle("https://c.com/subtitle.vtt?t=1")); A.ok(!C.isSubtitle("https://c.com/hls/sub-0001.vtt"));
A.deepEqual(C.cues("WEBVTT\n\nNOTE x\n\n1\n00:01.500 --> 00:03.000 align:start\n<c.x>Xin</c> chào\ndòng 2\n\n01:00:00.000 --> 01:00:01.000\nHết"), [[1.5, 3, "Xin chào\ndòng 2"], [3600, 3601, "Hết"]]);
A.deepEqual(C.cues("1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>A</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nB"), [[1, 2.5, "A"], [3, 4, "B"]]);
A.deepEqual(C.cues("[Events]\nFormat: x\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}Chào, bạn\\Nnhé"), [[1, 2, "Chào, bạn\nnhé"]]);
console.log("ok");
