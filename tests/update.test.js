// node tests/update.test.js
const A = require("node:assert"), { Update: U } = require("../ui/update.js");
for (const [a, b, r] of [["v0.9.1", "0.9.0", true], ["v0.10.0", "0.9.9", true], ["v1.0.0", "0.99.99", true], ["v0.9.0", "0.9.0", false], ["v0.8.9", "0.9.0", false], ["v0.9.0-beta", "0.8.0", false], ["", "0.8.0", false]]) A.equal(U.newer(a, b), r, a + " > " + b);
const sha = "a".repeat(64), rel = (o = {}) => JSON.stringify({ tag_name: "v0.9.1", assets: ["EmbedList-setup.exe", "EmbedList-portable.zip", "EmbedList-Android.apk"].map((name) => ({ name, size: 5, digest: "sha256:" + sha, browser_download_url: "https://github.com/x/" + name })), ...o });
for (const [kind, name] of [["setup", "EmbedList-setup.exe"], ["portable", "EmbedList-portable.zip"], ["apk", "EmbedList-Android.apk"]]) A.deepEqual(U.pick(rel(), { version: "0.9.0", kind }), { version: "0.9.1", url: "https://github.com/x/" + name, size: 5, sha256: sha });
A.equal(U.pick(rel(), { version: "0.9.1", kind: "apk" }), null);
A.throws(() => U.pick(rel({ assets: [] }), { version: "0.9.0", kind: "apk" }), /chưa có file/); A.throws(() => U.pick("<html>", { version: "0.9.0", kind: "apk" })); A.throws(() => U.pick("{}", { version: "0.9.0", kind: "apk" }));
A.match(U.why("Máy chủ trả về lỗi 403"), /giới hạn/); A.match(U.why("Máy chủ trả về lỗi 404"), /riêng tư/); A.equal(U.why("Mất mạng"), "Mất mạng");
console.log("ok");
