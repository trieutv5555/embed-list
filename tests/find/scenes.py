"""Các trang phim giả cho bài đo tìm link. Mỗi cảnh: (tên, link mở, link đúng hoặc None nếu không được chọn gì).
Tên máy chủ kiểu *.test đều trỏ về máy này. Mỗi lượt trả lời chậm LAG giây, như mạng thật."""
import base64, json, re, struct, threading, time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
LAG = 0.12
hits, scenes, routes = Counter(), [], {}
PORT = 0

def seg_list(minutes, name="s", live=False, key="", step=6):
    n = max(1, int(minutes * 60 / step))
    if live: n = 5
    return "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:%d\n%s%s" % (step, "#EXT-X-MEDIA-SEQUENCE:9000\n" if live else "", key) + "".join(f"#EXTINF:{step}.0,\n{name}{i}.ts\n" for i in range(n)) + ("" if live else "#EXT-X-ENDLIST\n")
def master(*names): return "#EXTM3U\n" + "".join(f"#EXT-X-STREAM-INF:BANDWIDTH={800000 * (i + 1)},RESOLUTION={640 * (i + 1)}x{360 * (i + 1)}\n{n}\n" for i, n in enumerate(names))
def mp4(seconds, size=300_000):
    mvhd = b"\0\0\0\0" + struct.pack(">IIII", 0, 0, 1000, int(seconds * 1000)) + bytes(80)
    box = lambda t, b: struct.pack(">I", len(b) + 8) + t + b
    d = box(b"ftyp", b"isomiso2mp41") + box(b"moov", box(b"mvhd", mvhd))
    return d + box(b"mdat", bytes(max(0, size - len(d) - 8)))
def mp4_tail(seconds):
    """File chưa sắp lại: phần dữ liệu đứng trước, độ dài nằm ở cuối."""
    d = mp4(seconds, 0); return d[:20] + struct.pack(">I", 6_000_008) + b"mdat" + bytes(6_000_000) + d[20:]
used = set()
def once(q): t = q.get("t", [""])[0]; first = t not in used; used.add(t); return first
def g_(host): return f"http://{host}.test:{PORT}/v/master.m3u8"
def mpd(iso): return f'<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="{iso}"><Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1"/></AdaptationSet></Period></MPD>'

def on(host, path, body, ct="text/html; charset=utf-8", code=200, lag=0.0, need=None):
    """`need`: phần đầu Referer bắt buộc. body là hàm thì nhận (query, form)."""
    routes[(host, path)] = (body, ct, code, lag, need)
def u(host, path): return f"http://{host}.test:{{P}}{path}"
HLS, OCT = "application/vnd.apple.mpegurl", "application/octet-stream"
# Trình phát của trang: tải danh sách, chọn một chất lượng rồi tải vài đoạn, giống hls.js.
PLAYER = """<script>async function hls(u){const g=async(x)=>{const r=await fetch(x);return [r.url,await r.text()]};let [b,t]=await g(u);const first=()=>new URL(t.split('\\n').find(l=>l.trim()&&l[0]!='#'),b).href;
if(/STREAM-INF/.test(t))[b,t]=await g(first());for(let i=0;i<2;i++)await fetch(first()).then(r=>r.arrayBuffer())}
const wait=(ms)=>new Promise(r=>setTimeout(r,ms));</script>"""
def page(body): return "<!doctype html><html><head><title>x</title></head><body style='margin:0'>" + PLAYER + body + "</body></html>"
def scene(name, start, good, **o): scenes.append(dict(name=name, start=start, good=good, **o))
def film(host, minutes=95, **o):
    """Phim chính: master hai chất lượng."""
    on(host, "/v/master.m3u8", master("a.m3u8", "b.m3u8"), HLS, **o)
    for x in "ab": on(host, f"/v/{x}.m3u8", seg_list(minutes, x), HLS, **o)
    return u(host, "/v/master.m3u8")

# ---------- Đọc được bằng GET ----------
g = film("a1"); on("w1", "/e", page(f"<script>var p={{file:'{g}'}};hls(p.file)</script>")); scene("m3u8 viết thẳng trong trang", u("w1", "/e"), g)
g = film("a2"); on("w2", "/e", page("<iframe src='" + u("w2b", "/i") + "'></iframe>")); on("w2b", "/i", page("<iframe src='" + u("w2c", "/p") + "'></iframe>")); on("w2c", "/p", page(f"<script>hls('{g}')</script>")); scene("iframe ba lớp", u("w2", "/e"), g)
g = film("a3"); on("w3", "/e", page("<script>const s=atob('" + "{B64:" + g + "}" + "');hls(s)</script>")); scene("link mã hoá Base64", u("w3", "/e"), g)
g = film("a4"); on("w4", "/e", page("<script>var h='http://a4.test:{P}',d='/v/';hls(h+d+'master'+'.m3u8')</script>")); scene("link ghép từ nhiều mảnh", u("w4", "/e"), g)
g = film("a5"); on("w5", "/e", page("<script>fetch('/api/source/77').then(r=>r.json()).then(j=>hls(j.data.sources[0].file))</script>")); on("w5", "/api/source/77", '{"data":{"sources":[{"file":"' + g.replace("/", "\\/") + '","type":"hls"}]}}', "application/json"); scene("API JSON trả về link", u("w5", "/e"), g)
# Khung đầu là quảng cáo rất chậm, khung sau là trình phát.
g = film("a6"); on("w6", "/e", page("<iframe src='" + u("w6s", "/slow") + "'></iframe><iframe src='" + u("w6p", "/embed/9") + "'></iframe>")); on("w6s", "/slow", page("quảng cáo"), lag=3.0); on("w6p", "/embed/9", page(f"<script>hls('{g}')</script>")); scene("khung quảng cáo chậm đứng trước", u("w6", "/e"), g)
# ---------- Chọn nhầm ----------
g = film("b1"); on("ad1", "/x/pre.m3u8", seg_list(0.5), HLS); on("v1", "/e", page(f"<script>const A='{u('ad1', '/x/pre.m3u8')}';hls(A).then(()=>hls('{g}'))</script>")); scene("quảng cáo HLS 30 giây chạy trước", u("v1", "/e"), g)
g = film("b2"); on("ad2", "/clip.mp4", mp4(25), "video/mp4"); on("v2", "/e", page(f"<script>(async()=>{{await fetch('{u('ad2', '/clip.mp4')}');await wait(1500);const x=['{g[:12]}','{g[12:]}'].join('');hls(x)}})()</script>")); scene("quảng cáo mp4 25 giây, phim tới sau 1,5 giây", u("v2", "/e"), g)
g = film("b3"); on("v3", "/fake.m3u8", "<html>404</html>", "text/html"); on("v3", "/e", page(f"<script>fetch('/fake.m3u8');hls('{g}')</script>")); scene("đuôi .m3u8 nhưng trả về HTML", u("v3", "/e"), g)
g = film("b4"); on("v4", "/dead.m3u8", "", "text/plain", 403); on("v4", "/e", page(f"<script>var a='/dead.m3u8',b='{g}';hls(b);fetch(a)</script>")); scene("có một link chết 403", u("v4", "/e"), g)
g = film("b5"); on("v5", "/preview/thumb.mp4", mp4(12), "video/mp4"); on("v5", "/e", page(f"<video muted src='/preview/thumb.mp4'></video><script>hls('{g}')</script>")); scene("video xem trước 12 giây", u("v5", "/e"), g)
g = film("b6"); on("b6", "/v/trailer.m3u8", seg_list(4), HLS); on("v6", "/e", page(f"<script>var list=[{{file:'{u('b6', '/v/trailer.m3u8')}'}},{{file:'{g}'}}];hls(list[0].file);hls(list[1].file)</script>")); scene("trailer 4 phút đứng trước phim", u("v6", "/e"), g)
g = film("b7"); on("v7", "/hit.m3u8", "ok", "text/plain"); on("v7", "/e", page(f"<script>fetch('/hit.m3u8?track=1');setTimeout(()=>hls('{g[:9]}'+'{g[9:]}'),900)</script>")); scene("link theo dõi giả đuôi m3u8", u("v7", "/e"), g)
on("c1", "/s.m3u8", seg_list(1.5), HLS); on("v8", "/e", page(f"<script>hls('{u('c1', '/s.m3u8')}')</script>")); scene("chỉ có video 90 giây: không được chọn", u("v8", "/e"), None)
g = film("b9"); on("b9", "/v/sub.m3u8", "#EXTM3U\n#EXT-X-TARGETDURATION:600\n#EXTINF:3000,\nsub.vtt\n#EXT-X-ENDLIST\n", HLS); on("v9", "/e", page(f"<script>var a='{u('b9', '/v/sub.m3u8')}',b='{g}';fetch(a);hls(b)</script>")); scene("danh sách phụ đề đứng trước", u("v9", "/e"), g)
# ---------- Phải nhìn request thật ----------
JS = lambda s: page(f"<script src='/p.js'></script>")
def script(host, code): on(host, "/p.js", code, "text/javascript"); on(host, "/e", page("<script src='/p.js'></script>"))
on("d1", "/play/8f3a", master("/v/a.m3u8", "/v/b.m3u8"), "text/plain"); film("d1"); script("x1", "hls('http://d1.test:{P}/play/8f3a')"); scene("danh sách phát không đuôi, khai là text/plain", u("x1", "/e"), u("d1", "/play/8f3a"))
on("d2", "/m/77.vl", master("/v/a.m3u8", "/v/b.m3u8"), OCT); film("d2"); script("x2", "hls('http://d2.test:{P}/m/77.vl')"); scene("đuôi lạ .vl", u("x2", "/e"), u("d2", "/m/77.vl"))
on("d3", "/get", mpd("PT1H32M10S"), "application/dash+xml"); script("x3", "fetch('http://d3.test:{P}/get?id=5')"); scene("DASH không đuôi", u("x3", "/e"), u("d3", "/get?id=5"))
on("d4", "/f/film", mp4(5400), "video/mp4"); script("x4", "fetch('http://d4.test:{P}/f/film')"); scene("mp4 không đuôi dài 90 phút", u("x4", "/e"), u("d4", "/f/film"))
g = film("d5"); script("x5", f"document.addEventListener('click',()=>hls('{g}'))"); on("x5", "/e", page("<div style='height:100vh'>Bấm để xem</div><script src='/p.js'></script>")); scene("phải bấm Play giữa khung", u("x5", "/e"), g)
on("d6", "/live.m3u8", seg_list(0, live=True), HLS); script("x6", "hls('http://d6.test:{P}/live.m3u8')"); scene("kênh trực tiếp", u("x6", "/e"), u("d6", "/live.m3u8"))
g = film("d7", need="http://x7.test"); script("x7", f"hls('{g}')"); scene("máy chủ đòi Referer", u("x7", "/e"), g)
# ---------- AJAX ----------
g = film("e1"); on("y1", "/e", page("<ul><li class='dooplay_player_option' data-type='movie' data-post='812' data-nume='1'>Server 1</li></ul><script src='/p.js'></script>"))
on("y1", "/p.js", "const b=new URLSearchParams({action:'doo_player_ajax',post:812,nume:1,type:'movie'});fetch('/wp-admin/admin-ajax.php',{method:'POST',body:b}).then(r=>r.json()).then(j=>{const f=document.createElement('iframe');f.src=j.embed_url;document.body.append(f)})", "text/javascript")
on("y1", "/wp-admin/admin-ajax.php", lambda q, f: json.dumps({"embed_url": u("y1p", "/p"), "type": "iframe"}) if f.get("action") == ["doo_player_ajax"] and f.get("post") == ["812"] else "0", "application/json"); on("y1p", "/p", page(f"<script>hls('{g}')</script>")); scene("AJAX kiểu DooPlay rồi iframe", u("y1", "/e"), g)
g = film("e2"); on("y2", "/e", page("<div data-id='55'></div><script>$={post:(u,d,f)=>fetch(u,{method:'POST',body:new URLSearchParams(d)}).then(r=>r.json()).then(f)};var movie=55;$.post('/ajax/player',{id:movie,sv:1},function(r){const i=document.createElement('iframe');i.src=r.link;document.body.append(i)})</script>"))
on("y2", "/ajax/player", lambda q, f: json.dumps({"link": u("y2p", "/p")}) if f.get("id") == ["55"] and f.get("sv") == ["1"] else "{}", "application/json"); on("y2p", "/p", page("<script>eval(function(p,a,c,k,e,d){{while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c.toString(a)+'\\\\b','g'),k[c]);return p}}('0(\\'1://e2.2:{P}/v/3.4\\')',5,5,'hls|http|test|master|m3u8'.split('|')))</script>")); scene("AJAX POST tới API riêng, iframe có mã nén", u("y2", "/e"), g)

# ---------- Cảnh viết sau khi thuật toán đã xong, để kiểm tra nó không chỉ hợp với các cảnh trên ----------
g = film("f1"); on("z1", "/e", page("<div id='halim-player' data-nonce='ab12'></div><script>var halim_cfg={\"post_id\":\"431\",\"episode\":\"tap-2\",\"server\":\"1\",\"ajax_url\":\"\\/wp-admin\\/admin-ajax.php\"}</script><script src='/p.js'></script>"))
on("z1", "/p.js", "fetch('/wp-admin/admin-ajax.php',{method:'POST',body:new URLSearchParams({action:'halim_ajax_player',nonce:'ab12',episode:2,server:1,postid:431})}).then(r=>r.json()).then(j=>hls(j.data.file))", "text/javascript")
on("z1", "/wp-admin/admin-ajax.php", lambda q, f: json.dumps({"data": {"file": g_("f1")}}) if f.get("postid") == ["431"] and f.get("nonce") == ["ab12"] else "0", "application/json"); scene("AJAX kiểu HaLim", u("z1", "/e"), g)
g = film("f2"); on("f2x", "/v/master.m3u8", "", HLS, 404); on("z2", "/e", page(f"<script>var s=[{{file:'{u('f2x', '/v/master.m3u8')}'}},{{file:'{g}'}}];hls(s[1].file)</script>")); scene("máy chủ thứ nhất chết, máy chủ thứ hai sống", u("z2", "/e"), g)
on("f3", "/luong", lambda q, f: master("/v/a.m3u8", "/v/b.m3u8") if once(q) else "het han", HLS); film("f3"); script("z3", "hls('http://f3.test:{P}/luong?t='+Math.random().toString(36).slice(2))"); scene("link chỉ cho tải một lần", u("z3", "/e"), ("f3.test", "/luong", "/v/a.m3u8")) # Danh sách gốc hoặc bản con đều xem được.
g = film("f4"); on("z4", "/e", lambda q, f: page("<script src='/p.js'></script>")); on("z4", "/p.js", f"setTimeout(()=>hls('{g}'),2600)", "text/javascript"); scene("trang đếm ngược 2,6 giây mới tải phim", u("z4", "/e"), g)
on("f5", "/v/phim.mp4", mp4_tail(6000), "video/mp4"); on("z5", "/e", page(f"<video muted src='{u('f5', '/v/phim.mp4')}'></video>")); scene("mp4 ghi độ dài ở cuối file", u("z5", "/e"), u("f5", "/v/phim.mp4"))
on("f6", "/v/tap.m3u8", seg_list(4), HLS); script("z6", "hls('http://f6.test:{P}/v/tap.m3u8')"); scene("tập ngắn 4 phút, không có gì khác", u("z6", "/e"), u("f6", "/v/tap.m3u8"))
g = film("f7"); on("ad7", "/vast/loop.m3u8", seg_list(0, live=True), HLS); script("z7", f"hls('{u('ad7', '/vast/loop.m3u8')}');setTimeout(()=>hls('{g}'),600)"); scene("quảng cáo giả dạng kênh trực tiếp", u("z7", "/e"), g)
g = film("f8"); on("z8", "/e", page("<script>const r='" + "{REV:" + g + "}" + "';hls(r.split('').reverse().join(''))</script>")); scene("link viết ngược", u("z8", "/e"), g)
g = film("g1"); on("q1", "/e", page("<script src='/p.js'></script>")); on("q1", "/p.js", f"for(let i=0;i<60;i++)fetch('http://g1.test:{{P}}/api/tin/'+i).catch(()=>0);for(let i=0;i<30;i++)fetch('http://g1.test:{{P}}/v/chet'+i+'.m3u8').catch(()=>0);setTimeout(()=>hls('{g}'),1500)", "text/javascript"); scene("trang gọi dồn 90 link rác", u("q1", "/e"), g)
g = film("g2"); on("q2", "/e", page("".join(f"<iframe src='{u('q2f', f'/k{i}')}'></iframe>" for i in range(12)) + "<script>setTimeout(()=>hls(['" + g[:12] + "','" + g[12:] + "'].map(x=>x).join('')),1200)</script>")); [on("q2f", f"/k{i}", page("<iframe src='" + u("q2f", f"/n{i}") + "'></iframe>")) for i in range(12)]; scene("12 khung lồng nhau không có phim", u("q2", "/e"), g)

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def do_POST(self): self.answer(parse_qs(self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()))
    def do_GET(self): self.answer({})
    def answer(self, form):
        p = urlparse(self.path); host = (self.headers.get("Host") or "").split(".")[0]; hits[f"{host}{self.path}"] += 1
        body, ct, code, lag, need = routes.get((host, p.path), ("", "text/plain", 404, 0, None))
        if re.search(r"/[ab]?s?\d+\.ts$", p.path): body, ct, code = b"\x47" + bytes(187) * 1 + b"\x47" + bytes(187), "video/mp2t", 200
        time.sleep(LAG + lag)
        if need and not (self.headers.get("Referer") or "").startswith(need): body, code = "", 403
        if callable(body): body = body(parse_qs(p.query), form)
        if isinstance(body, str): body = fill(body).encode()
        rng = re.match(r"bytes=(\d+)-(\d*)", self.headers.get("Range") or "")
        self.send_response(206 if rng and code == 200 else code)
        total = len(body)
        if rng and code == 200:
            a = int(rng[1]); b = min(int(rng[2] or total - 1), total - 1); body = body[a:b + 1]; self.send_header("Content-Range", f"bytes {a}-{b}/{total}")
        for k, v in (("Content-Type", ct), ("Content-Length", len(body)), ("Access-Control-Allow-Origin", "*"), ("Cache-Control", "no-store"), ("Accept-Ranges", "bytes")): self.send_header(k, str(v))
        self.end_headers()
        try: self.wfile.write(body)
        except OSError: pass
def fill(s):
    s = s.replace("{P}", str(PORT))
    s = re.sub(r"\{REV:([^}]+)\}", lambda m: m[1][::-1], s)
    return re.sub(r"\{B64:([^}]+)\}", lambda m: base64.b64encode(m[1].encode()).decode(), s)
class Quiet(ThreadingHTTPServer):
    daemon_threads = True
    def handle_error(self, *a): pass # Trang ngầm đóng giữa chừng là bình thường.
def serve():
    global PORT
    s = Quiet(("127.0.0.1", 0), H); PORT = s.server_port
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return PORT
