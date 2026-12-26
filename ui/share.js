"use strict";
// Gói nguồn phim vào mã QR và đọc lại, dùng chung cho mọi bản kể cả tivi. Cần vendor/fflate.js.
//
// Mỗi mã là một dòng chữ: EL1.<thứ tự>.<tổng số>.<mã kiểm tra>.<dữ liệu>
// Dữ liệu là JSON nén deflate rồi viết bằng base45, để QR dùng được chế độ chữ và số (gọn hơn base64 khoảng một phần tư).
const Share = (() => {
  const ABC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
  // Những đoạn hay gặp trong link nguồn, cho sẵn để nén gọn hơn. Sửa dòng này là mã cũ không đọc được nữa: phải đổi EL1 thành EL2.
  const HINT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36.html.php/the-loai/quoc-gia/phim-bo/phim-le/category/{page}/page/{slug}?keyword={keyword}&limit=20/v1/api/tim-kiem?keyword=/api/films/api/phim/api/danh-sach/phim-moi-cap-nhat?page=1.net/.org/.vn/.com/","","https://www.","https://phim[["https://';
  const FIELDS = ["list", "name", "detail", "search", "item", "referer", "user_agent"];
  const MAX_PARTS = 40;
  const utf8 = (s) => fflate.strToU8(s), host = (u) => new URL(u).hostname.replace(/^www\./, "");

  function to45(b) {
    let s = "";
    for (let i = 0; i < b.length; i += 2) {
      const two = i + 1 < b.length;
      let n = two ? b[i] * 256 + b[i + 1] : b[i];
      for (let k = two ? 3 : 2; k--; n = Math.floor(n / 45)) s += ABC[n % 45];
    }
    return s;
  }
  function from45(s) {
    if (s.length % 3 === 1) throw new Error("Mã hỏng");
    const out = [];
    for (let i = 0; i < s.length; i += 3) {
      const d = [...s.slice(i, i + 3)].map((c) => ABC.indexOf(c));
      const n = d[0] + d[1] * 45 + (d[2] ?? 0) * 2025;
      if (d.includes(-1) || n > (d.length === 3 ? 65535 : 255)) throw new Error("Mã hỏng");
      if (d.length === 3) out.push(n >> 8);
      out.push(n & 255);
    }
    return new Uint8Array(out);
  }
  /** FNV-1a: phân biệt các bộ mã và phát hiện ghép nhầm. */
  function sum(b) {
    let h = 0x811c9dc5;
    for (const x of b) h = Math.imul(h ^ x, 0x01000193) >>> 0;
    return h.toString(16).toUpperCase().padStart(8, "0");
  }

  /** Các dòng chữ để vẽ thành mã, mỗi dòng dài không quá `max` ký tự. Dài hơn 540 (mã 65 ô) thì camera khó đọc khi ảnh nhiễu hoặc mờ. */
  function pack(sources, max = 540) {
    const rows = sources.map((s) => {
      const r = FIELDS.map((k) => s[k] || "");
      if (r[1] === host(r[0])) r[1] = "";
      while (!r.at(-1)) r.pop();
      return r;
    });
    const b = fflate.deflateSync(utf8(JSON.stringify(rows)), { level: 9, dictionary: utf8(HINT) }), id = sum(b);
    const size = Math.floor((max - 20) / 3) * 2, parts = Math.max(1, Math.ceil(b.length / size));
    if (parts > MAX_PARTS) throw new Error("Có quá nhiều nguồn để chia sẻ bằng mã QR");
    return Array.from({ length: parts }, (_, i) => `EL1.${i + 1}.${parts}.${id}.${to45(b.subarray(i * size, (i + 1) * size))}`);
  }

  const good = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };
  /** Mã QR có thể do người khác tạo: chỉ nhận đúng những gì một nguồn phim cần. */
  function clean(rows) {
    if (!Array.isArray(rows)) throw new Error("Mã hỏng");
    const out = [];
    for (const r of rows.slice(0, 500)) {
      if (!Array.isArray(r)) continue;
      const s = {};
      FIELDS.forEach((k, i) => { s[k] = typeof r[i] === "string" ? r[i].replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 4000) : ""; });
      if (!good(s.list)) continue;
      if (s.detail && !good(s.detail)) s.detail = "";
      if (s.search && !good(s.search)) s.search = "";
      if (s.item) try { document.createElement("i").querySelector(s.item); } catch { s.item = ""; }
      s.name = s.name.slice(0, 100) || host(s.list);
      out.push(s);
    }
    return out;
  }

  /** Gom các mã đã quét. `add` trả về null nếu không phải mã của app, { have, total } khi còn thiếu, thêm { sources } khi đủ. */
  function collector() {
    let id = "", parts = [];
    return {
      add(text) {
        const m = /^EL(\d+)\.(\d{1,2})\.(\d{1,2})\.([0-9A-F]{8})\.([\s\S]+)$/.exec(text);
        if (!m) return null;
        if (m[1] !== "1") throw new Error("Mã này tạo từ bản mới hơn. Hãy cập nhật app");
        const at = +m[2], total = +m[3];
        if (!at || at > total || total > MAX_PARTS) throw new Error("Mã hỏng");
        // Chuyển sang bộ mã khác thì gom lại từ đầu.
        if (m[4] + total !== id) { id = m[4] + total; parts = Array(total).fill(null); }
        parts[at - 1] = from45(m[5]);
        const have = parts.filter(Boolean).length;
        if (have < total) return { have, total };
        const b = join(parts);
        if (sum(b) !== m[4]) { id = ""; throw new Error("Mã hỏng"); }
        return { have, total, sources: clean(JSON.parse(fflate.strFromU8(fflate.inflateSync(b, { dictionary: utf8(HINT) })))) };
      },
    };
  }
  function join(list) {
    const b = new Uint8Array(list.reduce((n, x) => n + x.length, 0));
    let at = 0;
    for (const x of list) { b.set(x, at); at += x.length; }
    return b;
  }

  /** Mã đang hiện trên tivi: http://192.168.1.5:8788/#123456. Chỉ nhận địa chỉ trong mạng nhà, để mã lạ không lấy được nguồn. */
  function tvLink(text) {
    const m = /^http:\/\/(10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}):8788\/#(\d{6})$/.exec(text);
    return m && { url: `http://${m[1]}:8788/send`, pin: m[2] };
  }

  /** Thêm nguồn chưa có vào `to`. Trả về các nguồn vừa thêm. */
  function merge(to, sources) {
    const added = [];
    for (const s of sources) {
      if (to.some((x) => x.list === s.list)) continue;
      const n = { id: Math.max(0, ...to.map((x) => x.id)) + 1, ...s };
      to.push(n); added.push(n);
    }
    return added;
  }

  /** Vẽ một dòng thành mã QR trên canvas, mỗi ô `cell` điểm ảnh, viền trắng 4 ô. */
  function paint(canvas, text, cell) {
    const q = qrcode(0, "L");
    q.addData(text, "Alphanumeric"); q.make();
    const n = q.getModuleCount(), c = cell || Math.max(3, Math.ceil(1000 / (n + 8))), g = canvas.getContext("2d");
    canvas.width = canvas.height = (n + 8) * c;
    g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = "#000";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 4) * c, (y + 4) * c, c, c);
    return canvas;
  }
  return { pack, collector, tvLink, merge, paint };
})();
if (typeof module !== "undefined") module.exports = { Share };
