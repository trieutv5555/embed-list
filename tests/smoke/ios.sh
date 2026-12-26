#!/bin/bash
# Chạy app trên máy ảo iPhone theo một kịch bản, cần bash tests/smoke/media.sh trước.
mkdir -p shots
python3 tests/smoke/server.py media > shots/server.txt 2>&1 &
APP=build/Build/Products/Debug-iphonesimulator/EmbedList.app; ID=vn.embedlist.ios
UDID=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
print([x['udid'] for k in sorted(d) if 'iOS' in k for x in d[k] if x['name'].startswith('iPhone')][-1])")
xcrun simctl bootstatus $UDID -b >/dev/null; xcrun simctl install $UDID $APP
D=$(xcrun simctl get_app_container $UDID $ID data); mkdir -p "$D/Library/Application Support"; cp tests/smoke/library.json "$D/Library/Application Support/library.json"
shot(){ xcrun simctl io $UDID screenshot shots/$1.png >/dev/null 2>&1; }
ls -R $APP | head -40 > shots/bundle.txt
STATE="window.report=(l)=>window.webkit.messageHandlers.native.postMessage(JSON.stringify({cmd:'http',args:{url:'http://127.0.0.1:8790/state?'+encodeURIComponent(l+' '+JSON.stringify({mode:mode(),stage:play&&play.stage,time:play&&play.time,duration:play&&play.duration,resume:play&&play.resume,ref:play&&play.stream&&play.stream.referer,vid:[...document.getElementById('vid').options].map(o=>o.text+(o.selected?'*':'')),sid:[...document.getElementById('sid').options].map(o=>o.text+(o.selected?'*':'')),msg:document.getElementById('message').textContent,note:document.getElementById('noticeText').textContent,db:watched.list().length})),accept:'*/*'}}));window.onerror=(m)=>report('LOI '+m);const at=(s,l,f)=>setTimeout(()=>{try{f&&f()}catch(e){report('LOI '+e)};setTimeout(()=>report(l),900)},s*1000);const row=(n)=>document.querySelectorAll('.row')[n].click();"
run(){ xcrun simctl terminate $UDID $ID 2>/dev/null; SIMCTL_CHILD_SMOKE_JS="$STATE$1" xcrun simctl launch --console-pty $UDID $ID >> shots/console.txt 2>&1 & }
run "at(4,'phim',()=>row(0));at(8,'phat',()=>row(0));at(28,'dang phat');at(29,'tua',()=>mpv('seek',60,'absolute'));at(40,'sau tua');at(41,'tap sau',()=>go(1));at(58,'dang phat 2');at(60,'web',()=>openWeb());at(70,'hop thoai',()=>document.getElementById('add').click())"
sleep 14; shot 1; sleep 4; shot 2; sleep 14; shot 3; sleep 16; shot 4; sleep 14; shot 5; sleep 10; shot 6; sleep 8; shot 7
run "at(4,'dang xem',()=>setTab('recent'));at(7,'xem tiep',()=>row(0));at(26,'cuoi')"
sleep 14; shot 8; sleep 20; shot 9
run "at(3,'bmp',()=>start({id:'t1',name:'Ảnh giả',url:'http://127.0.0.1:8790/bmp.vl',referer:'',user_agent:''},0));at(18,'bmp dang phat');at(19,'bmp tua',()=>mpv('seek',2,'absolute'));at(24,'bmp sau tua')"
sleep 14; shot 10; sleep 18
for i in 2 3 9 10; do sips -Z 480 -s format jpeg -s formatOptions 45 shots/$i.png --out shots/$i.jpg >/dev/null; echo "ẢNH $i"; base64 -i shots/$i.jpg | tr -d '\n'; echo; done
echo "===== KẾT QUẢ"
python3 - <<'P'
import json, sys, urllib.parse
seen, bad = {}, 0
for l in open("shots/server.txt", encoding="utf-8"):
    if not l.startswith("/state?"): continue
    t = urllib.parse.unquote(l.split(" |")[0][7:]); print(t)
    name, _, state = t.partition(" {")
    if name.startswith("LOI"): bad += 1
    seen[name] = json.loads("{" + state)
def check(name, ok, what):
    global bad
    s = seen.get(name); good = bool(s and ok(s)); bad += not good
    print("SMOKE", "ĐƯỢC" if good else "HỎNG", what)
playing = lambda s: s["stage"] == "mpv" and (s["time"] or 0) > 1
check("phim", lambda s: s["mode"] == "eps", "giao diện mở được, vào phim thấy các tập")
check("dang phat", playing, "bắt luồng từ trang ngầm rồi phát")
check("sau tua", lambda s: s["time"] > 60, "tua")
check("dang phat 2", playing, "chuyển tập")
check("cuoi", lambda s: playing(s) and s["resume"] >= 0, "mở lại từ thẻ Đang xem")
check("bmp dang phat", playing, "ảnh giả BMP, đuôi .vl, qua trạm chuyển tiếp")
check("bmp sau tua", lambda s: s["stage"] is None or playing(s), "tua trong luồng qua trạm")
print("SMOKE XONG"); sys.exit(1 if bad else 0)
P
