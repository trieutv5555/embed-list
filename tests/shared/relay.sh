#!/bin/bash
# Thử trạm chuyển tiếp của một nền tảng bằng bộ ca chung: tests/shared/relay.sh rust|android|ios
set -e
cd "$(dirname "$0")/../.."
o=$(mktemp -d)
case $1 in
  rust)
    exe=$(cd src-tauri && cargo test --locked --no-run --message-format=json 2>/dev/null | node -e '
      const l = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean).map(JSON.parse);
      console.log(l.filter((x) => x.executable && x.profile.test).pop().executable)')
    set -- "$exe" --ignored --nocapture relay_for_test ;;
  android)
    javac -encoding UTF-8 -d "$o" android/app/src/main/java/vn/embedlist/{Http,Relay}.java tests/shared/RelayMain.java 2>&1 | grep -v '^Picked up' || true
    set -- java -cp "$o" vn.embedlist.RelayMain ;;
  ios)
    swiftc -o "$o/relay" ios/Sources/Relay.swift ios/Sources/Download.swift tests/shared/main.swift
    "$o/relay" cases tests/shared/cases.json
    export RELAY_CANCEL_EARLY=1
    set -- "$o/relay" ;;
esac
node tests/shared/relay.test.mjs "$@"
