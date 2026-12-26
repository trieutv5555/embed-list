"""API phim, trang embed và luồng HLS giả. Luồng chỉ mở khi có Referer của trang embed.
Dùng: python server.py THU_MUC_MEDIA"""
import base64, http.server, json, os, sys, urllib.parse as U
P, DIR = 8790, sys.argv[1]
A, B = f"http://localhost:{P}", f"http://127.0.0.1:{P}"
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def out(self, body, ct="application/json", code=200):
        b = body if isinstance(body, bytes) else body.encode() if isinstance(body, str) else json.dumps(body).encode()
        rng = self.headers.get("Range", "")
        if code == 200 and rng.startswith("bytes="):
            s, e = rng[6:].split("-"); s = int(s or 0); e = min(int(e or len(b) - 1), len(b) - 1)
            self.send_response(206); self.send_header("Content-Range", f"bytes {s}-{e}/{len(b)}"); b = b[s:e + 1]
        else: self.send_response(code)
        self.send_header("Content-Type", ct); self.send_header("Content-Length", str(len(b))); self.send_header("Accept-Ranges", "bytes"); self.end_headers()
        self.wfile.write(b)
    do_HEAD = lambda self: self.do_GET()
    def do_GET(self):
        p = U.urlparse(self.path).path
        ref = self.headers.get("Referer", "")
        print(self.path, "| ref:", ref or "-", "| ua:", self.headers.get("User-Agent", "-")[:90], flush=True)
        if p == "/state": return self.out({})
        if p == "/api/phim-moi":
            return self.out({"items": [{"name": f"Phim thử {i}", "origin_name": f"Movie {i}", "slug": f"phim-{i}", "episode_current": "Tập 3", "poster_url": f"{B}/poster.jpg"} for i in range(1, 21)], "pagination": {"totalPages": 1, "totalItems": 20}})
        if p.startswith("/api/phim/"):
            return self.out({"episodes": [{"server_name": "Vietsub", "server_data": [{"name": str(k), "link_embed": f"{A}/embed/{k}"} for k in (1, 2, 3)]}]})
        # Trang web phim: danh sách phân trang kiểu /page/2/, link m3u8 giấu trong atob().
        if p == "/web/" or p.startswith("/web/page/"):
            n = int(p.split("/")[3]) if "/page/" in p else 1
            if n > 3: return self.out("<html>404</html>", "text/html", 404)
            li = lambda i, c="list-top-movie-item": f"""<li class="{c}">
                <a class="list-top-movie-link" href="/phim-web-{i}.html" title="Phim web {i} - Web {i}">
                    <div class="list-top-movie-item-thumb" style="background-image: url('/poster.jpg?{i}')"></div>
                    <div class="list-top-movie-item-info"><span class="list-top-movie-item-vn">Phim web {i}</span><span class="list-top-movie-item-view">View: 636,958</span></div>
                </a></li>"""
            return self.out("<!doctype html><html><body><a href='/'><img src='/logo.png'></a><ul>" + "".join(li(i) for i in range(n * 12 - 11, n * 12 + 1)) + "</ul><ul id=hot>" + li(1) + "</ul><a href='/web/page/2/'>2</a></body></html>", "text/html")
        # Kiểu khó hơn: class không gợi ý, ?trang=2, trang giới thiệu > trang xem > iframe khác tên miền có mã nén.
        q = dict(U.parse_qsl(U.urlparse(self.path).query))
        if p == "/kho":
            n = int(q.get("trang", 1))
            it = lambda i: f"""<div class="flex p-2"><a href="/kho-phim/{i}"><img src="/loading.gif" data-src="/poster.jpg?k{i}"><span>Tập 3/3</span></a><div><a href="/the-loai/hai">Hài</a><a class="text-sm" href="/kho-phim/{i}">Phim khó {i}</a></div></div>"""
            hot = "".join(f"<li><a href='/kho-phim/9{i}' title='Hot {i}'><img src='/poster.jpg?h{i}'></a></li>" for i in range(20))
            pg = "".join(f"<a href='/kho?trang={i}'>{i}</a>" for i in range(1, 4) if i != n) + (f"<a href='/kho?trang={n + 1}'>›</a>" if n < 3 else "")
            return self.out("<!doctype html><html><body><div class='grid'>" + "".join(it(i) for i in range(n * 12 - 11, n * 12 + (1 if n < 3 else -8))) + f"</div><aside><ul>{hot}</ul></aside><div class='pagination'>{pg}</div></body></html>", "text/html")
        if p.startswith("/kho-phim/"): return self.out(f"<html><body><h1>Phim</h1><a href='/kho-xem/{p[10:]}/tap-1'>Xem phim</a></body></html>", "text/html")
        if p.startswith("/kho-xem/"):
            b = p.rsplit("/", 1)[0]
            return self.out("<html><body><iframe src='//localhost:" + str(P) + "/kho-player?v=1' allowfullscreen></iframe><h4>Vietsub</h4><div class='sv'>" + "".join(f"<a href='{b}/tap-{k}'>{k}</a>" for k in (1, 2, 3)) + "</div></body></html>", "text/html")
        # Video giấu sau ảnh BMP giả 58 byte, danh sách phát đổi đuôi.
        if p == "/bmp.vl": return self.out("#EXTM3U\n#EXT-X-TARGETDURATION:9\n#EXT-X-MEDIA-SEQUENCE:0\n" + "".join(f"#EXTINF:4.0,\n{B}/bmp-seg/{i}\n" for i in range(3)) + "#EXT-X-ENDLIST\n", "application/octet-stream")
        if p.startswith("/bmp-seg/"): return self.out(b"BM:" + bytes(55) + open(os.path.join(DIR, f"v0_{os.path.basename(p)}.ts"), "rb").read(), "image/bmp")
        # Trang ngầm: luồng không đuôi, gọi bằng fetch sau khi bấm vào giữa khung.
        if p == "/bam-play": return self.out("<html><body style='margin:0'><div style='height:100vh;background:#234' onclick=\"fetch('/api-luong/abc')\">Bấm để xem</div><script>setTimeout(()=>fetch('/state?khung '+[innerWidth,innerHeight,document.body.scrollHeight,navigator.userActivation&&navigator.userActivation.hasBeenActive].join(' ')),900)</script></body></html>", "text/html")
        if p == "/api-luong/abc": return self.out(open(os.path.join(DIR, "master.m3u8"), "rb").read().replace(b"v0.m3u8", b"/hls/v0.m3u8").replace(b"v1.m3u8", b"/hls/v1.m3u8"), "text/plain")
        # Đọc mã trang không thấy gì, phải bắt request thật: quảng cáo 28 giây rồi mới tới phim, và trang chỉ có video 88 giây.
        short = {"/qc.m3u8": 7, "/ngan.m3u8": 22}.get(p)
        if short: return self.out("#EXTM3U\n#EXT-X-TARGETDURATION:9\n" + "".join(f"#EXTINF:4.0,\n{B}/hls/v0_{i}.ts\n" for i in range(short)) + "#EXT-X-ENDLIST\n", "application/vnd.apple.mpegurl")
        if p in ("/qc-phim", "/ngan"): return self.out(f"<html><body>Trang phim<script src='/js{p}.js'></script></body></html>", "text/html")
        if p == "/js/qc-phim.js": return self.out("fetch('/qc.m3u8').then(r=>r.text());setTimeout(()=>fetch('/hls/master.m3u8').then(r=>r.text()),1200)", "text/javascript")
        if p == "/js/ngan.js": return self.out("fetch('/ngan.m3u8').then(r=>r.text())", "text/javascript")
        # Trang chỉ đưa trình phát ra khi POST /ajax.php.
        if p == "/ajax-phim": return self.out("<html><body><div class='ds'>" + "".join(f"<div class='video-item'><a title='Phim ajax {i}' href='/video/phim-ajax-{i}/{3234 + i}/'><img src='/poster.jpg?a{i}'></a></div>" for i in range(1, 13)) + "</div></body></html>", "text/html")
        if p.startswith("/video/"): return self.out("<html><body><div id='video'></div><script src='/js/a.js'></script></body></html>", "text/html")
        if p.startswith("/embed-ajax/"): return self.out(f"""<script>window.__SRC = [{{"message":"OK","label":"Auto","type":"hls","file":"{os.environ.get('AJAX_FILE', B + '/manifest-s1/03235.vl')}"}}];</script>""", "text/html")
        # HLS đổi đuôi thành .vl, kiểu nội dung cũng khai sai.
        if p == "/vl": return self.out(f"<html><body><script>player.load({{link: '{B}/manifest-s1/03235.vl'}})</script></body></html>", "text/html")
        if p == "/manifest-s1/03235.vl": return self.out(open(os.path.join(DIR, "master.m3u8"), "rb").read(), "application/octet-stream") if ref.startswith((A, B)) else self.out("", "text/plain", 403)
        if p == "/kho-player":
            if not ref.startswith(B): return self.out("", "text/html", 403)
            return self.out(f"""<html><body><script>eval(function(p,a,c,k,e,d){{return p}}('0.1({{2:"3://4.0.0.5:{P}/6/7.8"}})',9,9,'0|setup|file|http|127|1|hls|master|m3u8'.split('|'),0,{{}}))</script></body></html>""", "text/html")
        if p.startswith("/phim-web-"):
            b64 = base64.b64encode(f"{B}/hls/master.m3u8".encode()).decode()
            src = f'file: window.atob("{b64}")' if p != "/phim-web-2.html" else "file: giaiMa()"
            return self.out(f"""<!doctype html><html><body><video muted></video><script>const giaiMa = () => ["/hls", "master" + ".m3u" + "8"].join("/");
                var cfg = {{ sources: [{{ {src},
                    label: "Auto",
                    type: "application/vnd.apple.mpegurl" }}], tracks: [{{file: "/subtitle.vtt"}}] }};
                fetch(cfg.sources[0].file);</script></body></html>""", "text/html")
        # Trang ngoài và trình phát nằm ở hai tên miền khác nhau.
        if p.startswith("/embed/"): return self.out(f"<!doctype html><title>e</title><body style='margin:0'><iframe src='{B}/player' width=100% height=400 allow=autoplay></iframe>", "text/html")
        if p == "/player": return self.out("<!doctype html><meta charset=utf-8><body style='background:#234;color:#fff'>Trình phát của trang<br><video controls muted playsinline></video><script>const subtitleUrl = `" + B + "/subtitle.vtt`;const v=document.querySelector('video');if(v.canPlayType('application/vnd.apple.mpegurl'))v.src='/hls/master.m3u8';else fetch('/hls/master.m3u8').then(r=>r.text())</script>", "text/html")
        f = os.path.join(DIR, os.path.basename(p))
        if p == "/hls/app.apk": return self.out(open(f, "rb").read(), "application/octet-stream")
        if p.startswith("/hls/") and not ref.startswith((A, B)): return self.out("thiếu referer", "text/plain", 403)
        if not os.path.isfile(f): return self.out("", "text/plain", 404)
        ct = {"m3u8": "application/vnd.apple.mpegurl", "ts": "video/mp2t", "vtt": "text/vtt", "jpg": "image/jpeg"}.get(p.rsplit(".", 1)[-1], "application/octet-stream")
        self.out(open(f, "rb").read(), ct)
    def do_POST(self):
        form = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        print("POST", self.path, form, "| ref:", self.headers.get("Referer"), "|", self.headers.get("Content-Type"), self.headers.get("X-Requested-With"), self.headers.get("Origin"), flush=True)
        ok = self.path == "/ajax.php" and form == "vlxx_server=1&id=3235&server=1" and self.headers.get("X-Requested-With") == "XMLHttpRequest"
        self.out({"player": f'<iframe src="{A}/embed-ajax/6uX/s1" allowfullscreen="true"></iframe>'} if ok else {"player": ""})
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("", P), H).serve_forever()
