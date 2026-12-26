// node tests/site.test.js   (cần jsdom: npm install --no-save jsdom)
// Mỗi mẫu là một kiểu trang hay gặp. Gặp trang thật bị sai thì rút gọn HTML của nó thành một mẫu ở đây.
const A = require("node:assert"), { JSDOM } = require("jsdom");
global.DOMParser = new JSDOM("").window.DOMParser;
const { Site } = require("../ui/site.js");
const b = (s) => Buffer.from(s).toString("base64");
let bad = 0, n = 0;
const test = (name, f) => { n++; const no = (e) => { bad++; console.log("HỎNG", name, "\n   ", String(e.message).split("\n").slice(0, 12).join("\n    ")); }; try { const r = f(); if (r?.then) return r.catch(no); } catch (e) { no(e); } };

// ---------- Danh sách ----------
const U = "https://phim.test/phim-le/";
const page = (x, tail = "") => `<!doctype html><html><body><header><a href="/"><img src="/logo.png"></a><nav><a href="/the-loai/hai/">Hài</a></nav></header><main>${x}</main>${tail}</body></html>`;
const rep = (t, n = 8, from = 1) => Array.from({ length: n }, (_, i) => t.replaceAll("#", i + from)).join("");
const films = (html, opt, n = 8, from = 1) => {
  const r = Site.parseList(html, U, opt);
  A.deepEqual(r.movies.map((m) => m.name), Array.from({ length: n }, (_, i) => `Phim ${i + from}`));
  A.deepEqual(r.movies.map((m) => new URL(m.thumb).pathname.replace(/\D/g, "")), Array.from({ length: n }, (_, i) => String(i + from)));
  return r;
};
const LISTS = {
  "nền background-image": `<li class="list-top-movie-item"><a class="l" href="/phim-#.html" title="Phim # - Movie #"><div class="thumb" style="background-image: url('/i#.jpg')"></div><span class="list-top-movie-item-vn">Phim #</span><span class="list-top-movie-item-view">View: 636,958</span></a></li>`,
  "WordPress, ảnh tải chậm": `<article><a href="/phim-#/"><img src="data:image/gif;base64,R0" data-src="/i#.jpg" alt="Phim #"></a><h3><a href="/phim-#/">Phim #</a></h3></article>`,
  "ảnh chờ dùng chung": `<div class="it"><a href="/phim-#/"><img src="/loading.gif" data-original="/i#.jpg"></a><p class="name">Phim #</p></div>`,
  "ảnh nằm ngoài link": `<div class="movie"><div class="poster"><img src="/i#.jpg"></div><h3><a href="/phim-#/">Phim #</a></h3></div>`,
  "picture + srcset": `<div class="item"><a href="/phim-#/"><picture><source srcset="/i#.webp 1x, /i#.webp?2 2x"><img alt="Phim #"></picture></a></div>`,
  "data-srcset": `<div class="item"><a href="/phim-#/"><img data-srcset="/i#.jpg 300w" alt="Phim #"></a></div>`,
  "noscript": `<div class="item"><a href="/phim-#/" title="Phim #"><img class="lazy" src="/blank.gif"><noscript><img src="/i#.jpg"></noscript></a></div>`,
  "data-background": `<div class="item"><a href="/phim-#/" title="Phim #" data-background="/i#.jpg"></a></div>`,
  "link có www": `<div class="item"><a href="https://www.phim.test/phim-#/" title="Phim #"><img src="/i#.jpg"></a></div>`,
  "tên là chữ trơn": `<div class="col"><a href="/phim-#/"><img src="/i#.jpg"><p>Phim #</p></a></div>`,
  "Tailwind": `<div class="flex p-2"><a href="/phim-#/"><img src="/i#.jpg"></a><a class="text-sm" href="/phim-#/">Phim #</a></div>`,
  "thẻ div bấm được": `<div class="card" data-href="/phim-#/"><img src="/i#.jpg"><b>Phim #</b></div>`,
  "onclick": `<div class="card" onclick="location.href='/phim-#/'"><img src="/i#.jpg"><b>Phim #</b></div>`,
  "có link thể loại, năm, số tập": `<div class="card"><a href="/phim-#/"><img src="/i#.jpg"><span class="ep">Tập 12/24</span></a><div class="tags"><a href="/the-loai/hai/">Hài</a><a href="/nam/2024/">2024</a></div><h4><a href="/phim-#/">Phim #</a></h4></div>`,
  "icon chất lượng trong thẻ": `<div class="card"><img src="/icon-hd.png"><a href="/phim-#/"><img src="/i#.jpg"></a><h4>Phim #</h4></div>`,
};
for (const [k, t] of Object.entries(LISTS)) test("danh sách: " + k, () => films(page(rep(t))));
const card = LISTS["Tailwind"], side = `<li class="hot"><a href="/top-#/" title="Top #"><img src="/t#.jpg"></a></li>`;
test("bỏ quảng cáo và tin tức", () => films(page(rep(card), rep(`<div class="ad"><a href="/tin-tuc/#" title="Tin #"><img src="/n#.jpg"></a></div>`, 12) + `<a href="https://ads.test/x"><img src="/ads.jpg"></a>`)));
test("bỏ cột bên nhiều mục hơn", () => films(page(rep(card), `<aside><ul>${rep(side, 15)}</ul></aside>`)));
test("trang cuối ít phim vẫn lấy đúng khối", () => {
  const key = films(page(rep(card), `<ul>${rep(side, 6)}</ul>`)).key;
  films(page(rep(card, 2, 9), `<ul>${rep(side, 6)}</ul>`), { key }, 2, 9);
});
test("mẫu CSS: từng mục và khung bọc", () => {
  const h = page(`<div id="moi">${rep(card, 4)}</div>`, `<ul>${rep(side, 30)}</ul>`);
  films(h, { only: "#moi .flex" }, 4); films(h, { only: "#moi" }, 4);
});
const json = Array.from({ length: 8 }, (_, i) => ({ slug: `phim-${i + 1}`, title: `Phim ${i + 1}`, poster: `/i${i + 1}.jpg` }));
test("Next.js", () => { const r = films(`<html><body><div id="__next"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { data: { items: json } } } })}</script></body></html>`, { detail: "https://phim.test/xem/{slug}" }); A.equal(r.movies[0].slug, "/xem/phim-1"); });
test("JSON-LD", () => films(`<html><body><script type="application/ld+json">${JSON.stringify({ "@type": "ItemList", itemListElement: json.map((x, i) => ({ "@type": "ListItem", position: i, item: { "@type": "Movie", url: `https://phim.test/${x.slug}/`, name: x.title, image: { url: x.poster } } })) })}</script></body></html>`));
test("tên: chữ lặp trong title không thắng tên chính", () => A.equal(Site.parseList(page(rep(`<li class="m"><a href="/phim-web-#.html" title="Phim web # - Web #"><img src="/i#.jpg"><span class="m-vn">Phim web #</span></a></li>`)), U).movies[0].name, "Phim web 1"));
test("không phải trang phim", () => A.equal(Site.parseList("<html><body><h1>Just a moment...</h1></body></html>", U).found, false));
test("tên có dấu, nhiều chỗ ghi tên", () => {
  const r = Site.parseList(page(["Nhà Bà Nữ", "Mắt Biếc", "Bố Già"].map((x, i) => `<div class="i"><a href="/${["nha-ba-nu", "mat-biec", "bo-gia"][i]}.html" title="Xem phim ${x} vietsub"><img src="/${i}.jpg" alt="poster"><span>HD Vietsub</span><div>${x}</div><i>Movie ${i}</i></a></div>`).join("")), U);
  A.deepEqual(r.movies.map((m) => m.name), ["Nhà Bà Nữ", "Mắt Biếc", "Bố Già"]); A.match(r.movies[0].sub, /HD Vietsub/);
});

// ---------- Phân trang ----------
const next = (h, p = 1, u = U) => Site.parseList(page(rep(card), h), u, { page: p });
const PAGES = {
  "link rel=next": [`<link rel="next" href="/phim-le/page/2/">`, 1, "/phim-le/page/2/"],
  "?page=": [`<ul class="pagination"><li class="active"><span>1</span></li><li><a href="?page=2">2</a></li><li><a href="?page=9">»</a></li></ul>`, 1, "/phim-le/?page=2"],
  "/trang-2.html": [`<div class="phan-trang"><a href="/phim-le/trang-1.html">1</a><a href="/phim-le/trang-2.html">2</a></div>`, 1, "/phim-le/trang-2.html"],
  "WordPress page-numbers": [`<a class="page-numbers" href="/phim-le/page/3/">3</a><a class="next page-numbers" href="/phim-le/page/3/">Next »</a>`, 2, "/phim-le/page/3/"],
  "chỉ có nút Trang sau": [`<div class="nav-pager"><a href="/phim-le/?p=1">Trang trước</a><a href="/phim-le/?p=3">Trang sau</a></div>`, 2, "/phim-le/?p=3"],
  "class không gợi ý": [`<div class="x"><a href="/phim-le-page-2/">2</a><a href="/phim-le-page-3/">3</a></div>`, 1, "/phim-le-page-2/"],
};
for (const [k, [h, p, want]] of Object.entries(PAGES)) test("trang kế: " + k, () => { const r = next(h, p); A.equal(r.next && r.next.replace("https://phim.test", ""), want); A.equal(r.movies.length, 8); });
test("trang cuối: » không nhảy sai", () => { const r = next(`<ul class="pagination"><li><a href="?page=1">1</a></li><li class="active">2</li><li><a href="?page=1">«</a></li></ul>`, 2); A.equal(r.next, ""); A.equal(r.pager, true); });
test("trang kế: » tới trang cuối thì không dùng", () => A.equal(next(`<div class="pagination"><b>1</b><a href="?page=9">»</a></div>`).next, ""));
test("không có phân trang", () => A.equal(next("").pager, false));

// ---------- Trang phim ----------
const S = "https://cdn.test/a/master.m3u8", W = "https://phim.test/a.html", web = (x) => `<!doctype html><html><body>${x}</body></html>`;
const js = (x) => web(`<script>${x}</script>`);
const packed = `eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c.toString(a)+'\\\\b','g'),k[c]);return p}('0("1").2({3:"4://5.6/7/8.9"})',10,10,'jwplayer|v|setup|file|https|cdn|test|a|master|m3u8'.split('|'),0,{}))`;
const STREAMS = {
  "atob trong sources": js(`x={sources:[{file: window.atob("${b(S)}"),\nlabel: "Auto",\ntype: "application/vnd.apple.mpegurl"}]}`),
  "viết thẳng": js(`jwplayer().setup({file:'${S}'})`), "JSON \\/": js(`x={"file":"${S.replaceAll("/", "\\/")}"}`), "\\u002F": js(`x="${S.replaceAll("/", "\\u002F")}"`),
  "video > source": web(`<video><source src="${S}"></video>`), "biến rồi atob": js(`const u='${b(S)}';play(atob(u))`),
  "data-attribute base64": web(`<div id="p" data-url="${b(S)}"></div>`), "base64 hai lớp": js(`play(atob(atob('${b(b(S))}')))`),
  "base64 chứa JSON": js(`cfg("${b(JSON.stringify({ sources: [{ file: S }] }))}")`), "percent": js(`play(decodeURIComponent('${encodeURIComponent(S)}'))`),
  "eval packer": js(packed), "iframe ?url=": web(`<iframe src="https://player.test/?url=${S}"></iframe>`), "iframe ?url= mã hoá": web(`<iframe src="https://player.test/?url=${encodeURIComponent(S)}"></iframe>`),
  "iframe ?data=base64": web(`<iframe src="https://player.test/?data=${encodeURIComponent(b(S))}"></iframe>`), "og:video": web(`<meta property="og:video" content="${S}">`),
  "JSON-LD contentUrl": web(`<script type="application/ld+json">{"@type":"VideoObject","contentUrl":"${S}"}</script>`),
};
for (const [k, h] of Object.entries(STREAMS)) test("link: " + k, () => A.deepEqual(Site.parseWatch(h, W).streams.map((s) => s.url), [S]));
test("link: tương đối", () => A.equal(Site.parseWatch(js(`file='/hls/a.m3u8'`), W).streams[0].url, "https://phim.test/hls/a.m3u8"));
test("link: không đuôi, khai kiểu HLS", () => { for (const h of [`{file:"https://cdn.test/play/9",type:"application/x-mpegURL"}`, `{file:atob("${b("https://cdn.test/play/9")}"),type:"application/vnd.apple.mpegurl"}`]) A.equal(Site.parseWatch(js("x=" + h), W).streams[0]?.url, "https://cdn.test/play/9"); });
test("link: atob ra khung nhúng", () => { const r = Site.parseWatch(js(`$("#p").attr("src", atob("${b("https://player.test/e/1")}"))`), W); A.equal(r.streams.length, 0); A.deepEqual(r.frames, ["https://player.test/e/1"]); });
test("link: MP4 nhiều mức, ưu tiên m3u8", () => A.deepEqual(Site.parseWatch(js(`s=[{file:'https://c.test/720.mp4',label:'720p'},{file:'${S}'}]`), W).streams, [{ url: S, label: "" }, { url: "https://c.test/720.mp4", label: "720p" }]));
// Mã trang hay chứa link mẫu còn chỗ trống, chỉ được điền lúc chạy: không phải link thật.
for (const u of ["https://edge-hls.{cdnHost}/hls/{streamName}/master/{streamName}{suffix}.m3u8", "https://c.test/hls/{id}/a.m3u8", "https://c.test/%7BstreamName%7D.m3u8", "https://c.test/{{ slug }}/a.mp4", "https://c.test/${id}/a.m3u8", "https://c.test/a.m3u8?t={token}"]) {
  test("link mẫu: bỏ " + u, () => { for (const h of [js(`a={"url":"${u}"}`), web(`<script type="application/json">{"u":"${u}"}</script>`), js(`a="${encodeURIComponent(u)}"`)]) A.deepEqual(Site.parseWatch(h, W).streams, []); });
  test("link mẫu: vẫn lấy link thật bên cạnh " + u, () => A.deepEqual(Site.parseWatch(js(`a={"url":"${u}"};b="${S}"`), W).streams.map((x) => x.url), [S]));
}
test("link mẫu: không thử link đuôi lạ, khung nhúng", () => { const r = Site.parseWatch(web(`<script>a={file:"https://c.test/{id}/master.vl"}</script><iframe src="https://p.test/e/{id}"></iframe>`), W); A.deepEqual([r.maybe, r.frames], [[], []]); });
test("link mẫu: ngoặc nhọn thật trong link thì giữ", () => { for (const u of ["https://c.test/a.m3u8?k=%7B%22a%22%3A1%7D", "https://c.test/%7B3f2504e0-4f89-11d3-9a0c-0305e82c3301%7D/a.m3u8"]) A.ok(Site.parseWatch(js(`f="${u}"`), W).streams.some((x) => x.url === u)); });
test("phụ đề, bỏ ảnh xem trước", () => A.deepEqual(Site.parseWatch(js(`tracks:[{file:"/s/vi.vtt"},{file:"/thumbs/t.vtt",kind:"thumbnails"}]`), W).subs, ["https://phim.test/s/vi.vtt"]));
test("bỏ youtube, mạng xã hội", () => A.deepEqual(Site.parseWatch(web(`<iframe src="https://www.youtube.com/embed/x"></iframe><iframe src="//www.facebook.com/p"></iframe><iframe data-src="//player.test/e/1"></iframe>`), W).frames, ["https://player.test/e/1"]));
const E = (h) => Site.parseWatch(web(h), W).episodes;
const EPS = {
  "ul.halim-list-eps": `<ul class="halim-list-eps">${rep(`<li><a href="/a-tap-#.html"><span>#</span></a></li>`, 5)}</ul>`, "Tập 01": `<div id="list_episodes">${rep(`<a href="/a-tap-#.html">Tập 0#</a>`, 5)}</div>`,
  "class lạ": `<div class="svlist">${rep(`<a href="/a-tap-#.html">#</a>`, 5)}</div>`,
};
for (const [k, h] of Object.entries(EPS)) test("tập: " + k, () => { const g = E(h); A.equal(g.length, 1); A.deepEqual(g[0].list.map((x) => x.u), rep("https://phim.test/a-tap-#.html ", 5).trim().split(" ")); A.match(g[0].list[0].name, /^Tập 0?1$/); });
test("tập: nút data-link", () => { const r = Site.parseWatch(web(`<div>${rep(`<button data-link="https://player.test/e/#">Tập #</button>`, 5)}</div>`), W); A.equal(r.episodes[0].list.length, 5); A.equal(r.frames.length, 0); });
test("tập: nhiều máy chủ", () => { const g = E(["Vietsub", "Lồng tiếng"].map((s, i) => `<div class="server"><h3>${s}:</h3><ul>${rep(`<li><a href="/a-tap-#-sv${i}.html">#</a></li>`, 3)}</ul></div>`).join("")); A.deepEqual(g.map((x) => [x.server, x.list.length]), [["Vietsub", 3], ["Lồng tiếng", 3]]); });
test("tập: không nhầm phân trang, năm, sao đánh giá", () => A.deepEqual(E(`<div class="pagination">${rep(`<a href="/x/page/#/">#</a>`)}</div><div class="nam">${rep(`<a href="/nam/201#/">201#</a>`)}</div><div class="rating">${rep(`<a href="/vote?s=#">#</a>`, 5)}</div>`), []));

// ---------- Đi từ trang phim tới luồng ----------
const net = (pages) => { const log = []; return { log, get: async (u, r, b) => { if (b) u += " " + b; log.push([u, r]); if (!(u in pages)) throw new Error("Máy chủ trả về lỗi 404"); return pages[u]; } }; };
(async () => {
  await test("đi: giới thiệu > xem phim > iframe > iframe", async () => {
    const w = net({ [W]: web(`<a href="/xem/a.html">Xem phim</a>`), "https://phim.test/xem/a.html": web(`<iframe src="https://p1.test/e"></iframe>`), "https://p1.test/e": web(`<iframe src="https://p2.test/v"></iframe>`), "https://p2.test/v": STREAMS["eval packer"] });
    const r = await Site.resolve(W, w.get); A.equal(r.streams[0].url, S); A.equal(r.page, "https://p2.test/v"); A.equal(w.log.at(-1)[1], "https://p1.test/e");
  });
  await test("đi: nhiều tập thì dừng ở danh sách tập", async () => {
    const w = net({ [W]: web(`<a href="/xem/a-1.html">Xem ngay</a>`), "https://phim.test/xem/a-1.html": web(`<script>f="${S}"</script>${rep(`<a href="/xem/a-#.html">#</a>`, 4)}`) });
    const r = await Site.resolve(W, w.get); A.equal(r.episodes[0].list.length, 4); A.equal(r.here.url, "https://phim.test/xem/a-1.html"); A.equal(w.log.length, 2);
    A.equal((await Site.resolve("https://phim.test/xem/a-1.html", w.get, { eps: false })).streams[0].url, S);
  });
  await test("đi: khung hỏng thì thử khung sau, không lặp vô hạn", async () => {
    const w = net({ [W]: web(`<iframe src="https://player.x/1"></iframe><iframe src="https://player.y/2"></iframe>`), "https://player.y/2": web(`<iframe src="${W}"></iframe><iframe src="https://player.y/2"></iframe>`) });
    const r = await Site.resolve(W, w.get); A.equal(r.streams.length, 0); A.ok(w.log.length <= 3);
  });
  await test("đi: khung nhúng chính là m3u8 không đuôi", async () => { const w = net({ [W]: web(`<iframe src="https://p.test/v"></iframe>`), "https://p.test/v": "#EXTM3U\n#EXT-X-VERSION:3" }); A.equal((await Site.resolve(W, w.get)).streams[0].url, "https://p.test/v"); });
  const VL = "https://rr3.cdn.test/manifest-s1/03235.vl", HLS = "#EXTM3U\n#EXT-X-VERSION:3";
  for (const [k, h] of Object.entries({ "file:": `<script>jwplayer().setup({file:"${VL}"})</script>`, "JSON thoát dấu /": `<script>var d={"link":"${VL.replace(/\//g, "\\/")}"}</script>`, "đối số hàm": `<script>loadPlayer("${VL}", 1)</script>`, "atob": `<script>x({file: atob("${Buffer.from(VL).toString("base64")}")})</script>`, "tham số khung nhúng": `<iframe src="https://p.test/v"></iframe>` }))
    await test("đuôi lạ .vl: " + k, async () => { const w = net({ [W]: web(h), "https://p.test/v": web(`<script>const src = '${VL}';</script>`), [VL]: HLS }); const r = await Site.resolve(W, w.get); A.equal(r.streams[0]?.url, VL); A.equal(r.page, k.startsWith("tham") ? "https://p.test/v" : W); });
  await test("đuôi lạ: dán thẳng link .vl", async () => { const r = await Site.resolve(VL, net({ [VL]: HLS }).get); A.equal(r.streams[0].url, VL); });
  await test("đuôi lạ: không phải HLS thì bỏ qua, vẫn vào khung nhúng", async () => { const w = net({ [W]: web(`<script>a={url:"https://x.test/data.bin"}</script><iframe src="https://p.test/v"></iframe>`), "https://x.test/data.bin": "linh tinh", "https://p.test/v": web(`<script>f="${S}"</script>`) }); A.equal((await Site.resolve(W, w.get)).streams[0].url, S); });
  await test("đuôi lạ: có m3u8 thì không tải thử thêm", async () => { const w = net({ [W]: web(`<script>a={file:"${S}",link:"${VL}"}</script>`) }); A.equal((await Site.resolve(W, w.get)).streams[0].url, S); A.equal(w.log.length, 1); });
  const M = "https://phim.test/video/ten-phim/3235/", EM = "https://play.test/embed/6uX_M1L/s1", AJ = "https://phim.test/ajax.php vlxx_server=1&id=3235&server=1";
  const REPLY = `{"player":"<iframe src=\\"${EM.replace(/\//g, "\\/")}\\" allowfullscreen=\\"true\\"><\\/iframe>"}`, SRC = `<script>window.__SRC = [{"message":"OK","title":"03235","label":"Auto","type":"hls","file":"${VL}"}];</script>`;
  for (const [k, u, h] of [["trang không nhắc gì", M, `<div id="video"></div>`], ["có tên trong mã trang", M, `<script>$.post("/ajax.php",{vlxx_server:1})</script>`], ["số phim ở nút máy chủ", "https://phim.test/video/ten-phim", `<li onclick="server(1,3235)">#1</li>`], ["số phim ở khung phát", "https://phim.test/video/ten-phim", `<div id="video" class="x" data-id="3235"></div>`], ["link .html", "https://phim.test/ten-phim-3235.html", ""], ["có khung quảng cáo trước", M, `<iframe src="https://ads.test/a"></iframe><iframe src="https://ads.test/b"></iframe>`]])
    await test("POST ajax.php: " + k, async () => { const w = net({ [u]: web(h), [AJ]: REPLY, [EM]: SRC, [VL]: HLS }); const r = await Site.resolve(u, w.get); A.equal(r.streams[0]?.url, VL); A.equal(r.page, EM); A.equal(w.log.find((x) => x[0] === AJ)[1], u); A.equal(w.log.find((x) => x[0] === EM)[1], u); });
  await test("POST ajax.php: máy chủ 1 hỏng thì thử máy chủ 2", async () => { const w = net({ [M]: web(`<script>vlxx_server</script>`), [AJ]: `{"player":""}`, [AJ.replaceAll("server=1", "server=2")]: REPLY, [EM]: SRC, [VL]: HLS }); A.equal((await Site.resolve(M, w.get)).streams[0].url, VL); });
  await test("POST ajax.php: trang khác trả về trang chủ thì bỏ qua", async () => { const w = net({ [M]: web(""), [AJ]: web(`<iframe src="https://p.test/v"></iframe>`), "https://p.test/v": web(`f="${S}"`) }); A.equal((await Site.resolve(M, w.get)).streams.length, 0); });
  await test("POST ajax.php: không đụng tới trang đã có luồng hay admin-ajax.php", async () => { const w = net({ [M]: web(`<script>a="/wp-admin/admin-ajax.php";f="${S}"</script>`) }); A.equal((await Site.resolve(M, w.get)).streams[0].url, S); A.equal(w.log.length, 1); });
  await test("tốc độ: trang lớn dưới 3 giây", () => { const t = Date.now(); Site.parseList(page(rep(LISTS["có link thể loại, năm, số tập"], 600)), U); A.ok(Date.now() - t < 3000, `${Date.now() - t} ms`); });
  console.log(`${n - bad}/${n}`); process.exitCode = bad ? 1 : 0;
})();
