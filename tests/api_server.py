"""API phim giả để thử: python api_server.py CONG [POSTER.jpg]"""
import http.server, json, sys, urllib.parse as U
P = int(sys.argv[1]); LOG = []
IMG = open(sys.argv[2], "rb").read() if len(sys.argv) > 2 else b""
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        u = U.urlparse(self.path); q = dict(U.parse_qsl(u.query)); LOG.append(self.path)
        code, body, ct = 200, None, "application/json"
        if u.path == "/img.jpg": body, ct = IMG, "image/jpeg"
        elif u.path == "/log": body = LOG
        elif u.path == "/api/phim-moi":
            n = int(q.get("page", 1)); kw = q.get("keyword", "")
            ids = [i for i in range(1, 61) if kw in f"Phim số {i}"]
            body = {"status": True, "items": [{"_id": str(i), "country": "", "episode_current": "Tập 3", "modified": {"time": ""}, "name": f"Phim số {i}", "origin_name": f"Movie {i}", "poster_url": f"http://127.0.0.1:{P}/img.jpg", "slug": f"phim-{i}", "thumb_url": ""} for i in ids[(n-1)*20:n*20]],
                    "pagination": {"totalItems": len(ids), "totalItemsPerPage": 20, "currentPage": n, "totalPages": -(-len(ids)//20)}}
        elif u.path.startswith("/api/phim/"):
            s = u.path.split("/")[-1]
            ep = lambda k: {"name": str(k), "slug": f"tap-{k}", "filename": "", "link_embed": f"http://127.0.0.1:8765/embed/{s}-{k}", **({"link_m3u8": "http://127.0.0.1:8765/open/index.m3u8"} if s != "phim-2" else {})}
            body = {"status": True, "movie": {"name": s, "slug": s}, "episodes": [{"server_name": "Vietsub", "server_data": [ep(1), ep(2), ep(3)]}, {"server_name": "Lồng tiếng", "server_data": [ep(1)]}]}
        else: code, body = 404, {}
        b = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code); self.send_header("Content-Type", ct); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", P), H).serve_forever()
