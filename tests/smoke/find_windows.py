"""Mở bản debug trên Windows với tests/smoke/windows.js rồi đọc kết quả từ server.py. Chạy ở thư mục gốc, cần media/ và mpv cạnh app."""
import os, subprocess, sys, time, urllib.parse as U
sys.stdout.reconfigure(encoding="utf-8")
os.environ["PYTHONUTF8"] = "1"; os.makedirs("shots", exist_ok=True); log = "shots/server.txt"
srv = subprocess.Popen([sys.executable, "tests/smoke/server.py", "media"], stdout=open(log, "w", encoding="utf-8"), stderr=subprocess.STDOUT)
app = subprocess.Popen(["src-tauri/target/debug/embed-list.exe"], env={**os.environ, "SMOKE_JS": os.path.abspath("tests/smoke/windows.js")})
seen, until, ok = 0, time.time() + 420, False
while time.time() < until and not ok:
    time.sleep(2)
    says = [U.unquote(l.split(" ")[0][7:]) for l in open(log, encoding="utf-8") if l.startswith("/state?")]
    for s in says[seen:]: print(s, flush=True)
    seen = len(says); ok = "XONG" in says
    if app.poll() is not None: print("app đã thoát, mã", app.returncode); break
app.kill(); srv.kill(); subprocess.run(["taskkill", "/f", "/im", "mpv.exe"], capture_output=True)
if not ok or any(s.startswith("HỎNG") for s in says):
    print("---- nhật ký máy chủ"); print("\n".join(open(log, encoding="utf-8").read().splitlines()[-120:])); sys.exit(1)
