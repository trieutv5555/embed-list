"use strict";
// Tìm bản mới trên GitHub, dùng chung cho mọi bản. Phần tải và cài nằm ở Rust (update.rs) và Java (Updater.java).
const Update = (() => {
  const API = "https://api.github.com/repos/trieutv5555/embed-list/releases/latest";
  /** File ứng với từng kiểu cài. */
  const FILES = { setup: "EmbedList-setup.exe", portable: "EmbedList-portable.zip", apk: "EmbedList-Android.apk" };
  const parts = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
  function newer(a, b) {
    const x = parts(a), y = parts(b);
    if (!x || !y) return false;
    const i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i] > y[i];
  }
  /** `info`: { version, kind } của bản đang chạy. Trả về null nếu đang là bản mới nhất. */
  function pick(text, info) {
    let r;
    try { r = JSON.parse(text); } catch { throw new Error("GitHub trả lời không đúng, thử lại sau"); }
    if (!parts(r.tag_name ?? "")) throw new Error("Không đọc được bản mới nhất");
    if (!newer(r.tag_name, info.version)) return null;
    const f = r.assets?.find((x) => x.name === FILES[info.kind]), sha = /^sha256:([0-9a-f]{64})$/.exec(f?.digest ?? "")?.[1];
    if (!f || !sha) throw new Error(`Bản ${r.tag_name} chưa có file cho máy này`);
    return { version: r.tag_name.replace(/^v/, ""), url: f.browser_download_url, size: f.size, sha256: sha };
  }
  const why = (e) => {
    const s = String(e?.message ?? e);
    return /40[34]|429/.test(s) ? (/404/.test(s) ? "Không thấy bản phát hành nào (kho mã có thể đang để riêng tư)" : "GitHub đang giới hạn lượt hỏi, thử lại sau ít phút") : s;
  };
  return { API, pick, newer, why };
})();
if (typeof module !== "undefined") module.exports = { Update };
