import ctypes, os, shutil, subprocess, sys, time
from ctypes import wintypes
import psutil, pyautogui
from PIL import ImageGrab

pyautogui.FAILSAFE = False
u = ctypes.windll.user32
d = os.path.join(os.environ["APPDATA"], "vn.embedlist.app"); os.makedirs(d, exist_ok=True)
shutil.copy("tests/smoke/library.json", os.path.join(d, "library.json"))
subprocess.Popen([sys.executable, "tests/smoke/server.py", "media"], stdout=open("shots/server.txt", "w", encoding="utf-8"), stderr=subprocess.STDOUT)
exe = next(os.path.join(r, "embed-list.exe") for r, _, f in os.walk("app") if "embed-list.exe" in f)
out = open("shots/state.txt", "w", encoding="utf-8")
def log(*a): print(*a, file=out, flush=True); print(*a, flush=True)
def procs():
    r = {}
    for p in psutil.process_iter(["name", "cmdline"]):
        n = (p.info["name"] or "").lower()
        if n in ("mpv.exe", "embed-list.exe", "msedgewebview2.exe"):
            c = " ".join(p.info["cmdline"] or [])
            t = next((x.split("=")[1] for x in c.split() if x.startswith("--type=")), "chinh" if n == "msedgewebview2.exe" else "")
            try: r[f"{n} {t}".strip()] = r.get(f"{n} {t}".strip(), 0) + p.memory_info().rss // 2**20
            except Exception: pass
    return r

class App:
    def __init__(self, name):
        self.name = name; self.p = subprocess.Popen([exe]); time.sleep(12)
        self.h = u.FindWindowW(None, "Embed List")
        u.SetWindowPos(self.h, 0, 0, 0, 0, 0, 1 | 4); u.SetForegroundWindow(self.h); time.sleep(1)
    def at(self, x, y):
        p = wintypes.POINT(x, y); u.ClientToScreen(self.h, ctypes.byref(p)); return p.x, p.y
    def click(self, x, y, wait=1, double=False):
        pyautogui.moveTo(*self.at(x, y)); time.sleep(.2)
        (pyautogui.doubleClick if double else pyautogui.click)(); time.sleep(wait)
    def key(self, k, wait=1): pyautogui.press(k); time.sleep(wait)
    def shot(self, label): ImageGrab.grab().save(f"shots/{self.name}-{label}.png"); log(self.name, label, "| RAM MB:", procs())

a = App("w1")
a.shot("01-kho")
a.click(120, 165, 3); a.shot("02-tap")
a.click(100, 183, 16); a.shot("03-phat")
for _ in range(4): a.key("right", .5)
time.sleep(3); a.shot("04-tua-40s")
a.click(750, 300, 2); a.shot("05-bam-video-tam-dung"); a.click(750, 300, 2)
a.click(750, 300, 4, True); a.shot("06-nhap-dup-full"); a.key("f", 3); a.shot("07-thoat-full")
a.key("n", 16); a.shot("08-tap-sau")
a.click(50, 64, 1); a.click(265, 67, 2); a.shot("09-hop-thoai"); a.key("esc", 2)
a.click(1075, 692, 10); a.shot("10-trang-web")
a.click(120, 165, 2); a.shot("10b-chon-phim-khac"); a.click(258, 22, 2); a.shot("11-dang-xem")
u.PostMessageW(a.h, 0x10, 0, 0); time.sleep(5); log("sau khi đóng app:", procs(), "mã thoát", a.p.poll())
b = App("w2")
b.click(258, 22, 1); b.shot("01-dang-xem")
b.click(120, 85, 18); b.shot("02-xem-tiep")
b.p.kill(); time.sleep(4); log("sau khi app bị tắt ngang:", procs())
