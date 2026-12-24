"""Máy chủ HLS giả: chỉ trả luồng khi đúng Referer, Cookie và User-Agent. Dùng: python hls_server.py THU_MUC CONG"""
import http.server, sys, os
os.chdir(sys.argv[1])
class H(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/embed"):
            body = b"<!doctype html><body style='background:#234'><video controls muted></video><script>const subtitleUrl = `http://127.0.0.1:8765/open/subtitle.vtt`;fetch('/index.m3u8')</script>"
            self.send_response(200); self.send_header("Content-Type", "text/html"); self.end_headers(); self.wfile.write(body); return
        h = self.headers
        ok = h.get("Referer") == "https://goc.test/" and "k=1" in h.get("Cookie", "") and h.get("User-Agent") == "UA-Test"
        if not ok and not self.path.startswith("/open"): self.send_error(403); return
        super().do_GET()
    def translate_path(self, p): return super().translate_path(p.replace("/open/", "/"))
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[2])), H).serve_forever()
