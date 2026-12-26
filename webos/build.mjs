// node webos/build.mjs            tạo webos/dist (app + service)
// Cần: npm install --no-save @babel/core @babel/preset-env hls.js @webos-tools/cli
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
const { transformSync } = createRequire(import.meta.url)("@babel/core");
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, ".."), out = path.join(here, "dist"), req = createRequire(import.meta.url);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "app"), { recursive: true });
fs.cpSync(path.join(here, "service"), path.join(out, "service"), { recursive: true });
const legacy = fs.readFileSync(path.join(here, "legacy-ca.pem"), "utf8").match(/-----BEGIN[\s\S]+?END CERTIFICATE-----/g);
fs.writeFileSync(path.join(out, "service/ca.json"), JSON.stringify([...tls.rootCertificates, ...legacy]));
// Hạ cú pháp: giao diện xuống Chromium 53, dịch vụ xuống Node 0.12 (webOS 4). Chạy được cả trên webOS 5 trở lên.
const down = (code, targets) => transformSync(code, { presets: [[req.resolve("@babel/preset-env"), { targets }]], assumptions: { iterableIsArray: targets.node !== undefined }, sourceType: "script", configFile: false, babelrc: false, compact: false }).code;
const service = path.join(out, "service/service.js");
fs.writeFileSync(service, down(fs.readFileSync(service, "utf8"), { node: "0.12" }));
for (const f of ["appinfo.json", "index.html", "tv.css", "icon.png", "largeIcon.png"]) fs.copyFileSync(path.join(here, "app", f), path.join(out, "app", f));
const js = { "polyfill.js": "webos/app/polyfill.js", "tv.js": "webos/app/tv.js", "api.js": "ui/api.js", "site.js": "ui/site.js", "finder.js": "ui/finder.js", "share.js": "ui/share.js", "update.js": "ui/update.js", "core.js": "ios/web-src/core.js" };
for (const [name, from] of Object.entries(js)) {
  let code = fs.readFileSync(path.join(root, from), "utf8");
  // Bọc lại để các tên như top, open, focus không đụng với của trình duyệt.
  if (name === "tv.js") code = `(() => {${code}\n${process.env.TV_TEST ? "window.tvEval = (c) => eval(c);" : ""}})();`;
  fs.writeFileSync(path.join(out, "app", name), down(code, { chrome: "53" }));
}
const hls = process.env.HLS_JS || path.join(path.dirname(req.resolve("hls.js")), "hls.light.min.js");
fs.copyFileSync(hls, path.join(out, "app/hls.js"));
for (const f of ["qrcode.js", "fflate.js"]) fs.copyFileSync(path.join(root, "ui/vendor", f), path.join(out, "app", f));
console.log("webos/dist xong");
