// node tests/shared/core.test.js    chạy bộ ca chung trên ios/web-src/core.js
const A = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const C = new Function(fs.readFileSync(path.join(__dirname, "../../ios/web-src/core.js"), "utf8") + ";return Core")();
const cases = require("./cases.json");
let n = 0, bad = 0;
const eq = (got, want, name) => { n++; try { A.deepStrictEqual(got, want); } catch { bad++; console.log(`HỎNG ${name}\n  nhận ${JSON.stringify(got)}\n  cần  ${JSON.stringify(want)}`); } };
for (const [url, type, want] of cases.classify) eq(C.classify(url, type), want, `classify ${url} ${type}`);
for (const [url, want] of cases.isAd) eq(C.isAd(url), want, "isAd " + url);
for (const [url, want] of cases.isSubtitle) eq(C.isSubtitle(url), want, "isSubtitle " + url);
for (const t of cases.subtitlesIn) eq(C.subtitlesIn(t.html, t.base), t.out, "subtitlesIn " + t.html.slice(0, 40));
for (const [i, t] of cases.collector.entries()) {
  const c = C.collector();
  for (const [url, type, status, wait] of t.add) eq(c.add({ url }, type, status), wait, `collector ${i} add ${url}`);
  eq([c.take(false)?.url ?? null, c.take(true)?.url ?? null], t.take, `collector ${i} take`);
}
for (const t of cases.playlist) { eq(C.parse(t.text), t.out, "playlist " + t.text.slice(0, 40)); eq(C.parse(C.toM3u(t.out)), t.out, "playlist xuất rồi nhập lại " + t.text.slice(0, 40)); }
if (bad) { console.log(`HỎNG ${bad}/${n}`); process.exit(1); }
console.log("ok " + n);
