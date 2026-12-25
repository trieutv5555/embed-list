// Chuyển một file thử về ES5 để chạy trên Node 0.12: node webos/tests/old.mjs vào.js ra.js [node|chrome] [phiên bản]
import { createRequire } from "node:module";
import fs from "node:fs";
const req = createRequire(import.meta.url), [, , from, to, what = "node", v = "0.12"] = process.argv;
fs.writeFileSync(to, req("@babel/core").transformSync(fs.readFileSync(from, "utf8"), { presets: [[req.resolve("@babel/preset-env"), { targets: { [what]: v } }]], sourceType: "script", configFile: false, babelrc: false }).code);
