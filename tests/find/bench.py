"""Đo hai chỉ số: tỷ lệ bắt đúng link và thời gian tìm link. Chạy giao diện thật trong Chromium, phần máy (Swift, Java, Rust) được giả lập.
    python3 tests/find/bench.py [thư mục mã nguồn] [--json file] [--only chữ] [--android]
Trang ngầm là một tab Chromium thật, mọi request của nó được báo về như WebView. Cần: pip install playwright."""
import asyncio, functools, http.client, http.server, json, os, statistics, sys, tempfile, shutil, threading, time
from urllib.parse import urljoin, urlparse
from playwright.async_api import async_playwright
here = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, here)
import scenes as S
args = [a for a in sys.argv[1:]]
def opt(n): return args.pop(args.index(n) + 1) if n in args else None
OUT, ONLY = opt("--json"), opt("--only"); args = [a for a in args if not a.startswith("--")]
ANDROID = "--android" in sys.argv # Chỉ biết link, không thấy nội dung và mã trả lời, như WebView của Android.
SRC = os.path.abspath(args[0] if args else os.path.join(here, "../.."))
LIMIT = 20
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"

def http_get(url, referer="", ua="", accept="*/*", body="", extra=None, limit=20 << 20, stop=None):
    for _ in range(6):
        p = urlparse(url); c = http.client.HTTPConnection("127.0.0.1", p.port, timeout=10)
        h = {"Host": p.netloc, "User-Agent": ua or UA, "Accept": accept, **{k: v for k, v in (extra or {}).items() if v}}
        if referer: h["Referer"] = referer
        if body: h.update({"Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest"})
        c.request("POST" if body else "GET", (p.path or "/") + ("?" + p.query if p.query else ""), body or None, h)
        r = c.getresponse()
        if r.status in (301, 302, 303, 307, 308): url = urljoin(url, r.getheader("Location")); c.close(); continue
        d = b""
        while len(d) < limit:
            x = r.read(16384)
            if not x: break
            d += x
            if stop and stop(d): break
        c.close(); return r, url, d
def peek_enough(d):
    t = d[:1024].lstrip(b"\xef\xbb\xbf \r\n\t")
    if len(d) < 4096: return False
    if t.startswith(b"#EXTM3U") or b"<MPD" in t: return False
    return len(d) >= (65536 if d[4:8] == b"ftyp" or d[:4] == b"\x1a\x45\xdf\xa3" else 4096)

def build():
    """Ghép giao diện như bản iOS/Android: ui + core.js + ios.js."""
    d = tempfile.mkdtemp(); shutil.copytree(os.path.join(SRC, "ui"), d, dirs_exist_ok=True)
    for f in ("core.js", "ios.js"): shutil.copy(os.path.join(SRC, "ios/web-src", f), d)
    p = os.path.join(d, "index.html"); h = open(p, encoding="utf-8").read(); t = '<script src="api.js"></script>'
    assert t in h; open(p, "w", encoding="utf-8").write(h.replace(t, '<script src="core.js"></script><script src="bridge.js"></script><script src="ios.js"></script>' + t))
    b = open(os.path.join(SRC, "android/web/bridge.js"), encoding="utf-8").read(); open(os.path.join(d, "bridge.js"), "w", encoding="utf-8").write(f"window.SNIFF_BODIES={str(not ANDROID).lower()};"+"window.AndroidNative={post:(n,s)=>pyPost(n,s)};\n" + b)
    return d

async def main():
    S.serve(); d = build(); new = os.path.exists(os.path.join(SRC, "ui/finder.js"))
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory=d)); threading.Thread(target=web.serve_forever, daemon=True).start()
    auto = open(os.path.join(SRC, "src-tauri/src/autoplay.js"), encoding="utf-8").read(); rows = []
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--host-resolver-rules=MAP *.test 127.0.0.1", "--autoplay-policy=no-user-gesture-required"])
        for sc in S.scenes:
            if ONLY and ONLY not in sc["name"]: continue
            rows.append(await one(b, web.server_port, auto, sc, new)); r = rows[-1]
            print(f"{'ĐÚNG' if r['ok'] else 'SAI ':4} {r['time']:6.2f}s  {r['reqs']:3d} request  {r['name']}" + ("" if r["ok"] else f"\n       chọn: {r['got']}\n       cần:  {r['good']}") + (f"  LỖI {r['errors']}" if r["errors"] else ""), flush=True)
        await b.close()
    ok = [r for r in rows if r["ok"]]; t = [r["time"] for r in ok if r["good"]]
    print(f"\nTỷ lệ bắt đúng: {len(ok)}/{len(rows)} ({100 * len(ok) / len(rows):.0f}%)")
    if t: print(f"Thời gian tìm link: trung vị {statistics.median(t):.2f}s, trung bình {statistics.mean(t):.2f}s, chậm nhất {max(t):.2f}s")
    print(f"Request app tự gửi: trung bình {statistics.mean(r['reqs'] for r in rows):.1f} mỗi lần tìm, nhiều nhất {max(r['reqs'] for r in rows)}; dồn nhất {max(r['peak'] for r in rows)} request/giây vào một máy chủ")
    if OUT: json.dump(rows, open(OUT, "w"), ensure_ascii=False, indent=1)
    shutil.rmtree(d); return len(ok) == len(rows)

async def one(b, port, auto, sc, new):
    ctx = await b.new_context(viewport=dict(width=900, height=600), user_agent=UA); g = await ctx.new_page(); errors = []; done = asyncio.get_event_loop().create_future(); st = dict(id=0, page=None, own=0); sent = []
    def mark(u): st["own"] += 1; sent.append((time.time(), urlparse(u).hostname))
    g.on("pageerror", lambda e: errors.append(str(e)[:200])); fire = lambda n, x: g.evaluate("([n,x])=>window.__native(n,x)", [n, x])
    async def emit(n, x):
        try: await fire(n, x)
        except Exception: pass
    async def reply(n, good, v):
        try: await g.evaluate("([n,g,v])=>window.__reply(n,g,v)", [n, good, v])
        except Exception: pass
    async def close():
        q, st["page"] = st["page"], None
        if q:
            try: await q.close()
            except Exception: pass
    async def embed(a):
        await close(); mine = st["id"] = a["id"]; q = st["page"] = await ctx.new_page(); await q.add_init_script(auto)
        if a["referer"]: await q.set_extra_http_headers({})
        probed = set(); body_ok = lambda ct: not any(x in ct for x in ("image/", "font/", "css", "javascript", "video/mp2t"))
        async def req(r):
            if st["id"] != mine or r.method != "GET": return
            h = r.headers; k = r.resource_type
            await emit("request", dict(id=mine, url=r.url, type="", status=0, referer=h.get("referer", ""), origin=h.get("origin", ""), ua=UA, kind={"document": "doc", "image": "img", "stylesheet": "asset", "font": "asset", "script": "asset", "media": "media"}.get(k, "xhr")))
            # Bản cũ trên Android tải thử link không có đuôi quen.
            path = urlparse(r.url).path.lower(); ext = path.rsplit(".", 1)[-1] if "." in path.rsplit("/", 1)[-1] else ""
            if not new and k not in ("document", "image", "stylesheet", "script", "font") and ".m3u8" not in path and ext not in ("ts", "js", "css", "vtt", "json") and r.url not in probed and len(probed) < 12:
                probed.add(r.url); mark(r.url); x, _, dd = await asyncio.to_thread(http_get, r.url, h.get("referer", ""), limit=64)
                if x.status // 100 == 2 and dd.startswith(b"#EXTM3U"): await emit("request", dict(id=mine, url=r.url, type="application/vnd.apple.mpegurl", status=200, referer=h.get("referer", ""), origin=h.get("origin", ""), ua=UA))
        async def res(r):
            if ANDROID or st["id"] != mine or r.request.method != "GET" or 300 <= r.status < 400: return
            h, ct = r.request.headers, r.headers.get("content-type", ""); text = ""
            if new and r.status == 200 and body_ok(ct) and r.request.resource_type in ("fetch", "xhr", "other"):
                try: raw = await r.body(); s = raw[:200000].decode("latin1"); text = s if s.lstrip("\ufeff \r\n\t").startswith(("#EXTM3U", "<?xml", "<MPD", "{", "[")) else ""
                except Exception: pass
            await emit("request", dict(id=mine, url=r.url, type=ct, status=r.status, referer=h.get("referer", ""), origin=h.get("origin", ""), ua=UA, body=text, kind={"document": "doc", "image": "img", "stylesheet": "asset", "font": "asset", "script": "asset", "media": "media"}.get(r.request.resource_type, "xhr")))
        q.on("request", lambda r: asyncio.ensure_future(req(r))); q.on("response", lambda r: asyncio.ensure_future(res(r)))
        try: await q.goto(a["url"], referer=a["referer"] or None, wait_until="load")
        except Exception: pass
        if st["id"] == mine: await emit("embed-loaded", dict(id=mine))
        for ms in (2.5, 2.5): # Như bản Android: bấm giữa khung.
            await asyncio.sleep(ms)
            if st["page"] is q and not done.done():
                try: await q.mouse.click(450, 300)
                except Exception: pass
    async def post(_, n, s):
        m = json.loads(s); cmd, a = m["cmd"], m["args"]
        try:
            if cmd == "http": mark(a["url"]); r, _, x = await asyncio.to_thread(http_get, a["url"], a.get("referer", ""), a.get("userAgent", ""), a.get("accept", "*/*"), a.get("body", "")); return await reply(n, True, dict(status=r.status, text=x.decode("utf-8", "replace")))
            if cmd == "peek": mark(a["url"]); r, url, x = await asyncio.to_thread(http_get, a["url"], a.get("referer", ""), a.get("userAgent", ""), "*/*", "", {"Origin": a.get("origin", ""), "Cookie": a.get("cookie", "")}, 2 << 20, peek_enough); return await reply(n, True, dict(status=r.status, type=r.getheader("Content-Type") or "", size=int(r.getheader("Content-Length") or -1), url=url, head=x.decode("latin1")))
            if cmd == "embed_open": asyncio.ensure_future(embed(a))
            if cmd == "embed_close": st["id"] = 0; await close()
            if cmd == "player_open" and not done.done(): done.set_result((time.time(), a["url"]))
            await reply(n, True, None)
        except Exception as e: await reply(n, False, str(e))
    await g.expose_binding("pyPost", lambda s, n, x: asyncio.ensure_future(post(s, n, x)) and None)
    await g.goto(f"http://127.0.0.1:{port}/index.html"); await g.wait_for_timeout(300); st["own"] = 0
    start, good = S.fill(sc["start"]), sc["good"] if isinstance(sc["good"], tuple) else sc["good"] and S.fill(sc["good"]); t = time.time()
    await g.evaluate("(u)=>start({id:'t',name:'t',url:u,referer:'',user_agent:'',mode:'auto'},0)", start)
    try: at, got = await asyncio.wait_for(asyncio.shield(done), LIMIT if good else 12)
    except asyncio.TimeoutError: at, got = time.time(), None
    st["id"] = 0; await close(); await ctx.close()
    if isinstance(good, tuple) and got and urlparse(got).hostname == good[0] and urlparse(got).path in good[1:]: good = got
    peak = max((sum(1 for y in sent if x[1] == y[1] and 0 <= y[0] - x[0] < 1) for x in sent), default=0)
    return dict(peak=peak, name=sc["name"], ok=got == good, time=at - t, got=got, good=good, reqs=st["own"], errors=errors)
if __name__ == "__main__": sys.exit(0 if asyncio.run(main()) else 1)
