#!/bin/bash
# Chạy app trên máy ảo iPhone theo tests/smoke/ios.js. Cần bản Debug trong build/ và phim thử trong media/ (tests/smoke/media.sh).
mkdir -p shots; LOG=shots/server.txt
python3 tests/smoke/server.py media > $LOG 2>&1 &
APP=build/Build/Products/Debug-iphonesimulator/EmbedList.app; ID=vn.embedlist.ios
UDID=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']
print([x['udid'] for k in sorted(d) if 'iOS' in k for x in d[k] if x['name'].startswith('iPhone')][-1])")
xcrun simctl bootstatus $UDID -b >/dev/null; xcrun simctl install $UDID $APP || exit 1
D=$(xcrun simctl get_app_container $UDID $ID data); mkdir -p "$D/Library/Application Support"; cp tests/smoke/library.json "$D/Library/Application Support/library.json"
SIMCTL_CHILD_SMOKE_JS="$(cat tests/smoke/ios.js)" xcrun simctl launch --console-pty $UDID $ID > shots/console.txt 2>&1 &
state() { python3 -c "
import urllib.parse
for l in open('$LOG', encoding='utf-8'):
    if l.startswith('/state?'): print('SMOKE', urllib.parse.unquote(l.split(' |')[0][7:]))"; }
seen=0
for i in $(seq 420); do
  sleep 1; state > shots/state.txt
  n=$(grep -c 'SMOKE CHỤP' shots/state.txt)
  if [ "$n" -gt $seen ]; then
    seen=$((seen + 1)); xcrun simctl io $UDID screenshot shots/s.png >/dev/null 2>&1
    sips -Z 480 -s format jpeg -s formatOptions 45 shots/s.png --out shots/s.jpg >/dev/null
    grep 'SMOKE CHỤP' shots/state.txt | sed -n "${seen}s/^SMOKE/ẢNH/p"; base64 -i shots/s.jpg | tr -d '\n'; echo
  fi
  grep -q 'SMOKE XONG' shots/state.txt && break
done
echo "===== KẾT QUẢ"; cat shots/state.txt
grep -q 'SMOKE XONG' shots/state.txt && ! grep -q 'SMOKE HỎNG' shots/state.txt
OK=$?
[ $OK = 0 ] || { echo "===== NHẬT KÝ MÁY CHỦ"; grep -v '^/state\|\.ts ' $LOG | cut -c1-160 | tail -120; }
exit $OK
