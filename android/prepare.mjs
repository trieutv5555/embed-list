// node android/prepare.mjs     gom giao diện vào android/app/src/main/assets
// Cần: npm install --no-save @babel/core @babel/preset-env
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
const req = createRequire(import.meta.url), { transformSync } = req("@babel/core");
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, ".."), out = path.join(here, "app/src/main/assets");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8"), write = (f, s) => { const p = path.join(out, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
// WebView trên máy cũ có thể vẫn là Chromium 53, giống tivi webOS 4.
const version = JSON.parse(read("src-tauri/tauri.conf.json")).version, label = (s) => s.replace(/Embed List \d+\.\d+\.\d+/g, "Embed List " + version);
const down = (code) => transformSync(code, { presets: [[req.resolve("@babel/preset-env"), { targets: { chrome: "53" } }]], sourceType: "script", configFile: false, babelrc: false, compact: false }).code;
const put = (to, from) => write(to, down(read(from)));
const swap = (s, a, b) => { if (!s.includes(a)) throw new Error("Không thấy chỗ cần thay: " + a); return s.replace(a, b); };
fs.rmSync(out, { recursive: true, force: true });

for (const d of ["ui", "tv"]) {
  put(`${d}/polyfill.js`, "webos/app/polyfill.js"); put(`${d}/api.js`, "ui/api.js"); put(`${d}/site.js`, "ui/site.js"); put(`${d}/finder.js`, "ui/finder.js"); put(`${d}/core.js`, "ios/web-src/core.js"); put(`${d}/bridge.js`, "android/web/bridge.js");
}
// Điện thoại: giao diện chung với Windows, iOS.
for (const f of fs.readdirSync(path.join(root, "ui/app"))) put(`ui/app/${f}`, `ui/app/${f}`);
for (const f of ["share", "update"]) { put(`ui/${f}.js`, `ui/${f}.js`); put(`tv/${f}.js`, `ui/${f}.js`); }
for (const f of fs.readdirSync(path.join(root, "ui/vendor"))) write(`ui/vendor/${f}`, read(`ui/vendor/${f}`)); // Đã chạy được trên máy cũ, giữ nguyên.
for (const f of ["fflate", "qrcode"]) write(`tv/${f}.js`, read(`ui/vendor/${f}.js`));
put("ui/app.js", "ui/app.js"); put("ui/ios.js", "ios/web-src/ios.js"); put("ui/phone.js", "android/web/phone.js");
write("ui/style.css", read("ui/style.css")); write("ui/ios.css", read("ios/web-src/ios.css"));
const tag = (n) => `<script src="${n}.js"></script>\n`;
write("ui/index.html", swap(swap(read("ui/index.html"), tag("api"), ["polyfill", "core", "bridge", "ios", "api"].map(tag).join("")), tag("app"), tag("app") + tag("phone")));
// Tivi: giao diện của bản webOS, thay phần nền bằng Java và ExoPlayer.
write("tv/tv.js", down(`(() => {${label(read("webos/app/tv.js"))}\n${process.env.TV_TEST ? "window.tvEval = (c) => eval(c);" : ""}})();`));
put("tv/tv-native.js", "android/web/tv-native.js");
write("tv/tv.css", read("webos/app/tv.css") + read("android/web/tv-native.css"));
let html = swap(read("webos/app/index.html"), '<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="viewport" content="width=1920">');
html = swap(html, "<script>\n// ES5", ["polyfill", "core", "bridge", "tv-native"].map(tag).join("") + "<script>\n// ES5");
html = swap(html, '["phần bổ sung", script("polyfill.js")], ', ""); html = swap(html, ', ["phụ đề", script("core.js")]', "");
html = swap(html, '["trình phát dự phòng", script("hls.js")], ', "");
write("tv/index.html", label(html));
write("autoplay.js", down(swap(read("src-tauri/src/autoplay.js"), "const CLICK = true;", "const CLICK = false;"))); // Đã có chạm thật từ Java. write("lan.html", read("webos/service/lan.html"));
write("ca.pem", [...tls.rootCertificates, ...read("webos/legacy-ca.pem").match(/-----BEGIN[\s\S]+?END CERTIFICATE-----/g)].join("\n") + "\n");
if (process.env.TV_TEST) for (const f of ["phone", "tv"]) write(`smoke-${f}.js`, down(read(`tests/android/smoke-${f}.js`)));
console.log("android assets xong");
