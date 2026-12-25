#!/bin/bash
# Chạy trong máy ảo Android. Dùng: run.sh phone|tv ĐƯỜNG_DẪN_APK
KIND=$1 APK=$2 P=vn.embedlist.app.debug
python3 tests/smoke/server.py media > server.log 2>&1 &
adb reverse tcp:8790 tcp:8790
adb install -r -g "$APK" || exit 1
adb shell settings put global window_animation_scale 0
adb logcat -c
adb logcat -v raw EmbedList:V AndroidRuntime:E '*:S' > log.txt &
adb shell am start -W -n $P/vn.embedlist.MainActivity --es ui $KIND --es smoke smoke-$KIND.js
shot() {
  adb exec-out screencap -p > s.png && convert s.png -resize 480x480 -quality 45 s.jpg && { echo "ẢNH $1"; base64 -w0 s.jpg; echo; }
}
seen=0
for i in $(seq 420); do
  sleep 1
  n=$(grep -c '^SMOKE CHỤP' log.txt)
  if [ "$n" -gt $seen ]; then
    seen=$((seen + 1)); name=$(grep '^SMOKE CHỤP' log.txt | sed -n ${seen}p); sleep 1; shot "$name"
    case "$name" in
      *kho*) for k in DPAD_DOWN DPAD_DOWN DPAD_RIGHT DPAD_CENTER; do adb shell input keyevent KEYCODE_$k; sleep 0.7; done; sleep 2; adb shell input keyevent KEYCODE_DPAD_CENTER ;;
      *"trang web"*) adb shell input keyevent KEYCODE_DPAD_RIGHT; adb shell input keyevent KEYCODE_DPAD_CENTER ;;
      *phát*) [ $KIND = phone ] && { sleep 5; } ;;
    esac
  fi
  grep -q '^SMOKE XONG' log.txt && break
  grep -q 'FATAL EXCEPTION' log.txt && { sleep 2; break; }
done
if [ $KIND = phone ]; then adb shell input keyevent KEYCODE_HOME; sleep 3; shot "thu nhỏ"; fi
echo "===== KẾT QUẢ"; sed 's/ (https:.*//' log.txt | tail -80
grep -aE '^POST' server.log | head -5
grep -q 'FATAL EXCEPTION' log.txt && exit 1
grep -q '^SMOKE XONG' log.txt && ! grep -q '^SMOKE HỎNG' log.txt
