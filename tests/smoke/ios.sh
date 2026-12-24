#!/bin/bash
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
python3 - <<'P'
import urllib.parse
for l in open("shots/server.txt", encoding="utf-8"):
    if l.startswith("/state?"): print(urllib.parse.unquote(l.split(" |")[0][7:]))
P
