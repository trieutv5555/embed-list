// node webos/build.mjs            tạo webos/dist (app + service)
// Cần: npm install --no-save esbuild hls.js qrcode-generator @webos-tools/cli
import { transform } from "esbuild";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, ".."), out = path.join(here, "dist"), req = createRequire(import.meta.url);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "app"), { recursive: true });
fs.cpSync(path.join(here, "service"), path.join(out, "service"), { recursive: true });
fs.writeFileSync(path.join(out, "service/ca.json"), JSON.stringify(tls.rootCertificates));
for (const f of ["appinfo.json", "index.html", "tv.css", "icon.png", "largeIcon.png"]) fs.copyFileSync(path.join(here, "app", f), path.join(out, "app", f));
// Hạ cú pháp xuống mức Chromium 68 của webOS 5 hiểu được.
const js = { "boot.js": "webos/app/boot.js", "polyfill.js": "webos/app/polyfill.js", "tv.js": "webos/app/tv.js", "api.js": "ui/api.js", "site.js": "ui/site.js", "core.js": "ios/web-src/core.js" };
for (const [name, from] of Object.entries(js)) {
  let code = fs.readFileSync(path.join(root, from), "utf8");
  // Bọc lại để các tên như top, open, focus không đụng với của trình duyệt.
  if (name === "tv.js") code = `(() => {${code}\n${process.env.TV_TEST ? "window.tvEval = (c) => eval(c);" : ""}})();`;
  fs.writeFileSync(path.join(out, "app", name), (await transform(code, { target: "chrome68" })).code);
}
const hls = process.env.HLS_JS || path.join(path.dirname(req.resolve("hls.js")), "hls.light.min.js");
fs.copyFileSync(hls, path.join(out, "app/hls.js"));
const qr = fs.readFileSync(req.resolve("qrcode-generator"), "utf8");
fs.writeFileSync(path.join(out, "app/qr.js"), "/* qrcode-generator, (c) Kazuhiko Arase, MIT */\n" + (await transform(qr, { target: "chrome68", minify: true, legalComments: "inline" })).code);
console.log("webos/dist xong");
