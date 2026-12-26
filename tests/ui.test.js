// node tests/ui.test.js    (cần jsdom)
// Giao diện chia thành nhiều file dùng chung biến, nên sai thứ tự nạp là app không mở được. Nạp thật từng file như trình duyệt.
const A = require("node:assert"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm"), { JSDOM } = require("jsdom");
const ui = path.join(__dirname, "../ui"), html = fs.readFileSync(path.join(ui, "index.html"), "utf8");
const files = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
A.deepEqual(files.filter((f) => f.startsWith("app/")).map((f) => f.slice(4)).sort(), fs.readdirSync(path.join(ui, "app")).sort(), "mọi file trong ui/app phải có trong index.html");
A.equal(files.at(-1), "app.js");

const dom = new JSDOM(html.replace(/<script src=.*<\/script>/g, ""), { runScripts: "outside-only", pretendToBeVisual: true, url: "http://localhost/" }), w = dom.window, calls = [];
w.ResizeObserver = class { observe() {} };
w.HTMLCanvasElement.prototype.getContext = () => ({ putImageData() {} });
const saved = { items: [{ id: 4, name: "Phim cũ", url: "https://a.com/e/1", group: "Bộ", fav: false, mode: "auto" }], settings: { volume: 55 } };
w.__TAURI__ = { core: { invoke: async (c) => { calls.push(c); return c === "load_library" ? saved : null; } }, event: { listen: async (n) => { calls.push("nghe " + n); } } };
const errors = [];
w.addEventListener("error", (e) => errors.push(e.message)); process.on("unhandledRejection", (e) => errors.push(String(e)));
const page = dom.getInternalVMContext(); // Biến khai báo ở file trước, file sau thấy được, giống thẻ script.
for (const f of files) {
  try { new vm.Script(fs.readFileSync(path.join(ui, f), "utf8"), { filename: f }).runInContext(page); } catch (e) { A.fail(`${f}: ${e.message}`); }
}
setTimeout(() => {
  A.deepEqual(errors, []);
  A.ok(calls.includes("load_library"));
  A.deepEqual(calls.filter((c) => c.startsWith("nghe ")).map((c) => c.slice(5)).sort(), ["embed-error", "embed-fullscreen", "mpv", "scan", "stream-found", "sub-found", "tauri://drag-drop", "update", "video-input"]);
  A.equal(w.document.getElementById("volume").value, "55");
  console.log("ok " + files.length + " file"); process.exit(0);
}, 300);
