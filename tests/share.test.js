// node tests/share.test.js    (cần jsdom)    nguồn phim > chữ > ảnh QR > chữ > nguồn phim
const A = require("node:assert"), path = require("node:path"), { JSDOM } = require("jsdom");
const ui = (f) => path.join(__dirname, "../ui", f);
global.fflate = require(ui("vendor/fflate.js")); global.qrcode = require(ui("vendor/qrcode.js")); global.document = new JSDOM("").window.document;
const jsQR = require(ui("vendor/jsqr.js")), { Share } = require(ui("share.js"));
const src = (i, o = {}) => ({ id: i, list: `https://phim${i}.example.com/api/danh-sach/phim-moi-cap-nhat?page=1`, name: `Kho phim số ${i}`, detail: `https://phim${i}.example.com/api/phim/{slug}`, search: "", item: "", referer: "", user_agent: "", ...o });
const bare = ({ id, ...s }) => s;
const read = (codes) => { const c = Share.collector(); let r; for (const t of codes) r = c.add(t); return r; };

/** Vẽ mã thật rồi đọc lại bằng jsQR, như máy quét. */
function scan(text) {
  let w = 0, px;
  const canvas = { getContext: () => ({ set fillStyle(v) { this.v = v === "#fff" ? 255 : 0; }, fillRect(x, y, dx, dy) { if (!px || this.v === 255) { w = canvas.width; px = new Uint8ClampedArray(w * w * 4).fill(255); } for (let j = y; j < y + dy; j++) for (let i = x; i < x + dx; i++) px.fill(this.v, (j * w + i) * 4, (j * w + i) * 4 + 3); } }) };
  Share.paint(canvas, text, 4);
  return { text: jsQR(px, w, w)?.data, size: w / 4 - 8 };
}

const one = [src(1), src(2, { search: "https://phim2.example.com/tim?keyword={keyword}", referer: "https://goc.test/", user_agent: "Mozilla/5.0 (X)" }), src(3, { list: "https://www.trang-phim.vn/phim-lẻ/trang-{page}", name: "trang-phim.vn", detail: "", item: "li.item > a[href]" })];
let codes = Share.pack(one);
A.equal(codes.length, 1); A.match(codes[0], /^[0-9A-Z $%*+\-./:]+$/);
A.deepEqual(read(codes).sources, one.map(bare));
A.deepEqual(read([scan(codes[0]).text]).sources, one.map(bare));

// Kích thước: 10 nguồn thường gặp phải nằm gọn trong một mã dễ quét.
const ten = Share.pack(Array.from({ length: 10 }, (_, i) => src(i + 1))); A.equal(ten.length, 1);
console.log(`10 nguồn: ${ten[0].length} ký tự, mã ${scan(ten[0]).size} ô`);

// Nhiều nguồn: tách thành nhiều mã, quét thứ tự nào cũng được, quét trùng không sao.
const rnd = (n) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i * i * 7 + n * i + (i >> 3)) % 26)).join("");
const many = Array.from({ length: 90 }, (_, i) => src(i, { name: rnd(20 + (i % 70)), search: `https://s${i}.test/${rnd(60 + i)}` }));
codes = Share.pack(many); A.ok(codes.length > 1); A.ok(codes.every((c) => c.length <= 540));
const c = Share.collector(); A.deepEqual(c.add(codes[1]), { have: 1, total: codes.length }); A.deepEqual(c.add(codes[1]), { have: 1, total: codes.length });
A.deepEqual(c.add(codes[0]).have, 2); A.deepEqual(read([...codes].reverse().map((t) => scan(t).text)).sources, many.map(bare));
const mix = Share.collector(); mix.add(codes[0]); A.equal(mix.add(ten[0]).sources.length, 10, "đang gom dở mà gặp bộ khác thì nhận bộ mới");
A.throws(() => Share.pack(Array.from({ length: 900 }, (_, i) => src(i, { name: require("node:crypto").createHash("sha512").update("" + i).digest("base64") }))), /quá nhiều nguồn/);

// Mã lạ, mã hỏng, dữ liệu xấu.
for (const t of ["https://a.com", "", "EL1.1.1.AB", "WIFI:S:nha;;"]) A.equal(Share.collector().add(t), null);
A.throws(() => Share.collector().add(ten[0].replace("EL1", "EL2")), /cập nhật app/);
A.throws(() => Share.collector().add(ten[0].slice(0, -3))); A.throws(() => Share.collector().add("EL1.3.2.00000000.AAA")); A.throws(() => Share.collector().add("EL1.1.1.00000000.:::"));
const evil = Share.pack([src(1, { detail: "javascript:alert(1)", item: "((", referer: "https://a/\r\nX: 1" }), src(2)]);
let r = read(evil).sources; A.deepEqual([r[0].detail, r[0].item, r[0].referer], ["", "", "https://a/X: 1"]);
A.equal(read(Share.pack([src(1, { list: "file://may/a", name: "x" }), src(2)])).sources.length, 1);

// Gộp: giữ nguyên nguồn đang có, không đụng id.
const mine = [{ ...src(1), id: 4, name: "Tên tôi đặt" }], added = Share.merge(mine, one.map(bare));
A.deepEqual([added.length, mine.map((s) => s.id), mine[0].name], [2, [4, 5, 6], "Tên tôi đặt"]); A.equal(Share.merge(mine, one.map(bare)).length, 0);

// Mã trên tivi: chỉ địa chỉ trong mạng nhà.
A.deepEqual(Share.tvLink("http://192.168.1.5:8788/#012345"), { url: "http://192.168.1.5:8788/send", pin: "012345" });
A.ok(Share.tvLink("http://10.0.2.16:8788/#123456") && Share.tvLink("http://172.20.0.2:8788/#123456"));
for (const t of ["http://8.8.8.8:8788/#123456", "http://192.168.1.5.xau.com:8788/#123456", "http://192.168.1.5:80/#123456", "http://172.40.0.1:8788/#123456", "https://192.168.1.5:8788/#123456", "http://192.168.1.5:8788/#12345"]) A.equal(Share.tvLink(t), null, t);
console.log("ok");
