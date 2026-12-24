import json, os, shutil, subprocess, sys, time
import psutil
from PIL import ImageGrab
from playwright.sync_api import sync_playwright

d = os.path.join(os.environ["APPDATA"], "vn.embedlist.app"); os.makedirs(d, exist_ok=True)
shutil.copy("tests/smoke/library.json", os.path.join(d, "library.json"))
subprocess.Popen([sys.executable, "tests/smoke/server.py", "media"], stdout=open("shots/server.txt", "w", encoding="utf-8"), stderr=subprocess.STDOUT, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
exe = next(os.path.join(r, "embed-list.exe") for r, _, f in os.walk("app") if "embed-list.exe" in f)
env = {**os.environ, "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": "--remote-debugging-port=9222"}
out = open("shots/state.txt", "w", encoding="utf-8")
def log(*a): print(*a, file=out, flush=True); print(*a, flush=True)
STATE = """JSON.stringify({mode:mode(),stage:play&&play.stage,item:play&&play.item.name,time:play&&play.time,duration:play&&play.duration,resume:play&&play.resume,referer:play&&play.stream&&play.stream.referer,
 vid:[...document.getElementById('vid').options].map(o=>o.text+(o.selected?'*':'')),sid:[...document.getElementById('sid').options].map(o=>o.text+(o.selected?'*':'')),message:document.getElementById('message').textContent,notice:document.getElementById('noticeText').textContent,status:document.getElementById('statusText').textContent})"""
def mem():
    r = {}
    for p in psutil.process_iter(["name", "cmdline"]):
        n = (p.info["name"] or "").lower()
        if n in ("mpv.exe", "embed-list.exe", "msedgewebview2.exe"):
            c = " ".join(p.info["cmdline"] or []); t = next((x.split("=")[1] for x in c.split() if x.startswith("--type=")), "")
            try: r[f"{n} {t}"] = r.get(f"{n} {t}", 0) + p.memory_info().rss // 2**20
            except Exception: pass
    return r

def run(p, name, steps):
    app = subprocess.Popen([exe], env=env)
    for _ in range(40):
        time.sleep(1)
        try: b = p.chromium.connect_over_cdp("http://127.0.0.1:9222"); break
        except Exception: b = None
    if not b: ImageGrab.grab().save(f"shots/{name}-fail.png"); log(name, "không mở được giao diện", app.poll()); sys.exit(1)
    g = next(x for c in b.contexts for x in c.pages if "tauri" in x.url)
    g.on("pageerror", lambda e: log("LỖI JS", e))
    time.sleep(4)
    for label, js, wait in steps:
        if js: g.evaluate(js)
        time.sleep(wait); ImageGrab.grab().save(f"shots/{name}-{label}.png"); log(name, label, g.evaluate(STATE)); log("  RAM MB", mem())
    app.terminate(); time.sleep(3); log(name, "sau khi tắt", mem())

with sync_playwright() as p:
    run(p, "win1", [("1-kho", "", 1), ("2-phim", "document.querySelectorAll('.row')[0].click()", 2), ("3-phat", "document.querySelectorAll('.row')[0].click()", 14),
        ("4-tua", "mpv('seek',60,'absolute')", 6), ("5-360p", "(()=>{const v=document.getElementById('vid');v.selectedIndex=v.options.length-1;v.onchange({target:v})})()", 8),
        ("6-full", "setFull(true)", 5), ("7-hop-thoai", "setFull(false).then(()=>document.getElementById('srcAdd').click()),document.querySelector('#back').click()", 3),
        ("8-tap-sau", "document.querySelector('dialog[open]').close(),go(1)", 14), ("9-tap-truoc", "go(-1)", 14), ("10-web", "openWeb()", 8), ("11-dung", "stop()", 2)])
    run(p, "win2", [("1-dang-xem", "setTab('recent')", 1), ("2-xem-tiep", "document.querySelector('.row').click()", 16)])
