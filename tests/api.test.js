// node tests/api.test.js
const assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const A = new Function(fs.readFileSync(path.join(__dirname, "../ui/api.js"), "utf8") + ";return MovieApi")();
assert.equal(A.pageUrl("https://a.com/x?page=1&limit=5", 2), "https://a.com/x?page=2&limit=5");
assert.equal(A.pageUrl("https://a.com/x/{page}", 3), "https://a.com/x/3");
let r = A.parseList({ items: [{ slug: "a", name: "A", poster_url: "up/a.jpg" }], pathImage: "https://img.com/", pagination: { totalItems: 41, totalItemsPerPage: 20 } }, "https://a.com/x");
assert.deepEqual([r.movies[0].thumb, r.pages, r.total], ["https://img.com/up/a.jpg", 3, 41]);
r = A.parseList({ data: { items: [{ slug: "a", name: "A", thumb_url: "a.jpg", category: [{ slug: "x", name: "X" }] }], params: { pagination: { totalItems: 5, totalItemsPerPage: 24 } }, APP_DOMAIN_CDN_IMAGE: "https://cdn.com" } }, "https://a.com/x");
assert.deepEqual([r.movies.length, r.movies[0].thumb, r.pages], [1, "https://cdn.com/uploads/movies/a.jpg", 1]);
r = A.parseList({ items: [{ slug: "a", name: "A" }] }, "https://a.com/x"); assert.equal(r.pages, 0);
assert.equal(A.parseList({ error: 1 }, "https://a.com/x").found, false);
assert.deepEqual(A.parseDetail({ episodes: [{ server_name: "S", server_data: [{ name: "1", link_embed: "//e.com/1" }, { name: "Full", link_embed: "", link_m3u8: "https://m/x.m3u8" }, { name: "2", link_embed: "" }] }] }),
  [{ server: "S", name: "Tập 1", embed: "https://e.com/1", stream: "" }, { server: "S", name: "Full", embed: "", stream: "https://m/x.m3u8" }]);
assert.equal(A.parseDetail({ link_embed: "https://e/1", name: "P" })[0].embed, "https://e/1");
assert.deepEqual(A.detailUrls({ list: "https://a.com/x?page=1", detail: "" }, "p")[0], "https://a.com/api/phim/p");
assert.equal(A.searchUrl({ list: "https://a.com/x?page=1", search: "" }, "đảo & biển", 1), "https://a.com/api/tim-kiem?keyword=%C4%91%E1%BA%A3o+%26+bi%E1%BB%83n&limit=20&page=1");
assert.equal(A.searchUrl({ list: "https://a.com/x", search: "https://b.com/s?keyword=.....&limit=20" }, "ab", 2), "https://b.com/s?keyword=ab&limit=20&page=2");
assert.equal(A.searchOk("https://b.com/s?limit=20"), false);
console.log("ok");
// Lọc phim đã tải khi nguồn không có API tìm kiếm.
{
  const l = [["Đấu Phá Thương Khung", "Battle 2023"], ["Phim Hài Tết", "Tập 3"], ["Người Nhện", "Spider-Man"]].map(([name, sub]) => ({ name, sub })), f = (q) => A.filter(l, q).map((m) => m.name);
  const eq = require("node:assert").deepEqual;
  eq(f("dau pha"), ["Đấu Phá Thương Khung"]); eq(f("KHUNG đấu"), ["Đấu Phá Thương Khung"]); eq(f("spider"), ["Người Nhện"]); eq(f("  "), l.map((m) => m.name)); eq(f("không có"), []);
  eq(["Máy chủ trả về lỗi 404", "Link này không trả về JSON hay trang web"].map(A.noSearch), [true, true]); eq(["Máy chủ trả về lỗi 503", "Máy chủ không trả lời sau 20 giây"].map(A.noSearch), [false, false]);
}
