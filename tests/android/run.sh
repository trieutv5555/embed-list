#!/bin/bash
# Chạy trong máy ảo Android. Dùng: run.sh phone|tv ĐƯỜNG_DẪN_APK
KIND=$1 APK=$2 P=vn.embedlist.app.debug
# Máy ảo đôi khi kẹt hẳn một lệnh: báo hỏng còn hơn chờ hết giờ.
adb() { if [ "$1" = logcat ]; then command adb "$@"; else timeout -k 5 90 adb "$@"; local r=$?; [ $r = 124 ] && echo "adb quá 90 giây: $*" >&2; return $r; fi; }
python3 tests/smoke/server.py media > server.log 2>&1 &
adb reverse tcp:8790 tcp:8790
adb install -r -g "$APK" || exit 1 # -g cho sẵn quyền camera
adb shell settings put global window_animation_scale 0
adb logcat -c; : > log.txt
adb logcat -v raw EmbedList:V AndroidRuntime:E ActivityManager:E '*:S' >> log.txt &
adb shell am start -W -n $P/vn.embedlist.MainActivity --es ui $KIND --es smoke smoke-$KIND.js
shot() {
  adb exec-out screencap -p > s.png && convert s.png -resize 480x480 -quality 45 s.jpg && { echo "ẢNH $1"; base64 -w0 s.jpg; echo; }
}
# Chỉ tính lúc chính app sập: uiautomator của máy ảo đôi khi cũng tự sập.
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
  grep -q "^Process: $P" log.txt && { sleep 2; break; }
done
echo "===== Phần trong app, sau $SECONDS giây"; grep "^SMOKE" log.txt | sed 's/ (https:.*//'
if [ $KIND = phone ]; then adb shell input keyevent KEYCODE_HOME; sleep 3; shot "thu nhỏ"; fi
# Nút Back ở màn hình chính phải hỏi trước khi đóng.
ACT=$P/vn.embedlist.MainActivity
asking() { adb shell rm -f /sdcard/u.xml; adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb shell cat /sdcard/u.xml 2>/dev/null | tr '>' '\n' > u.txt; grep -q 'Đóng Embed List?' u.txt; }
alive() { adb shell dumpsys activity activities | grep -E 'mResumedActivity|topResumedActivity|ResumedActivity:' | grep -q "$P"; }
until_ask() { for i in 1 2 3 4 5 6 7 8; do asking && return 0; alive || return 1; adb shell input keyevent KEYCODE_BACK; sleep 2; done; asking; }
check() { if eval "$2"; then echo "SMOKE ĐƯỢC $1"; else echo "SMOKE HỎNG $1"; fi | tee -a log.txt; }
adb shell am start -W -n $ACT >/dev/null; sleep 3
check "Back hỏi trước khi đóng" until_ask
shot "hỏi đóng app"
adb shell input keyevent KEYCODE_BACK; sleep 2
check "Back trong hộp hỏi là ở lại" "alive && ! asking"
until_ask
if [ $KIND = tv ]; then adb shell input keyevent KEYCODE_DPAD_CENTER
else
  asking; adb shell input tap $(grep -i 'text="Đóng app"' u.txt | sed -E 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/' | awk '{print int(($1+$3)/2), int(($2+$4)/2)}')
fi
sleep 3
check "chọn Đóng app thì đóng" "! alive"
adb shell am start -W -n $ACT >/dev/null; sleep 6
check "mở lại sau khi đóng" alive
shot "mở lại"
# Tự cập nhật: tải chính APK này từ máy chủ thử rồi cài đè.
cp "$APK" media/app.apk; SUM=$(sha256sum "$APK" | cut -d' ' -f1); SIZE=$(stat -c %s "$APK")
stamp() { adb shell dumpsys package $P | grep -m1 lastUpdateTime | tr -d '\r'; }
OLD=$(stamp)
[ $KIND = phone ] && sleep 8
adb shell appops set $P REQUEST_INSTALL_PACKAGES allow
adb shell am force-stop $P; sleep 1
adb shell am start -n $ACT --es update "http://127.0.0.1:8790/hls/app.apk,$SIZE,$SUM" >/dev/null
tap() { adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb shell cat /sdcard/u.xml | tr '>' '\n' | grep -iE 'text="(Update|Install|Cập nhật|Cài đặt)"' | grep -i 'button' | tail -1 | sed -E 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/' | awk 'NF==4{print int(($1+$3)/2), int(($2+$4)/2)}'; }
for i in $(seq 25); do sleep 2; xy=$(tap); [ -n "$xy" ] && break; done
shot "hỏi cài bản mới"
[ -n "$xy" ] && adb shell input tap $xy; sleep 15
check "tự cập nhật: tải, hỏi, cài đè" '[ -n "$xy" ] && [ "$(stamp)" != "$OLD" ]'
echo "===== KẾT QUẢ"; sed 's/ (https:.*//' log.txt | tail -80
grep -aE '^POST' server.log | head -5
grep -q "^Process: $P" log.txt && exit 1
grep -q "^ANR in $P" log.txt && exit 1
grep -q '^SMOKE XONG' log.txt && ! grep -q '^SMOKE HỎNG' log.txt
