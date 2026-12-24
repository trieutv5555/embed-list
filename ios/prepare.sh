#!/bin/sh
# Gom giao diện dùng chung và phần riêng của iOS vào ios/web.
set -e
cd "$(dirname "$0")"
rm -rf web && mkdir web
cp ../ui/index.html ../ui/style.css ../ui/app.js ../ui/api.js ../src-tauri/src/autoplay.js web-src/* web/
