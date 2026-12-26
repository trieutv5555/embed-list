import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
const B = Buffer.alloc(65536, 71); let line;
const s = http.createServer(async (q, r) => { const l = line = { sent: 0 }; let on = true; r.on("close", () => { on = false; l.closed = true; }); r.writeHead(200, { "Content-Length": 400 << 20 });
  const slow = q.url === "/slow"; for (let i = 0; i < 6400 && on; i++) { l.sent += B.length; if (!r.write(B)) await new Promise((k) => { const g = () => { r.off("drain", g); r.off("close", g); k(); }; r.on("drain", g); r.on("close", g); }); if (slow && i % 4 === 3) await new Promise((k) => setTimeout(k, 20)); } });
await new Promise((k) => s.listen(0, "127.0.0.1", k));
for (const path of ["/fast", "/slow"]) for (const v of ["suspend1M", "suspend64K", "block", "bytes", "own"]) {
  const p = spawn("/tmp/x", [v, `http://127.0.0.1:${s.address().port}${path}`], { stdio: "inherit" }); let o = [];
  const rss = () => (+spawnSync("ps", ["-o", "rss=", "-p", String(p.pid)]).stdout.toString() / 1024) | 0;
  for (const t of [1000, 2000, 4000]) { await new Promise((k) => setTimeout(k, t)); o.push(`${line.sent >> 20}MB/ram${rss()}`); }
  console.log("KQ", path, v, o.join("  ")); p.kill(); await new Promise((k) => setTimeout(k, 300));
}
process.exit(0);
