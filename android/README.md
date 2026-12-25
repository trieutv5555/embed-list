# Embed List cho điện thoại và tivi Android

Một APK dùng cho cả hai, cần Android 6 trở lên và Android System WebView từ bản 53.

- Điện thoại dùng `ui/` chung với Windows, iOS. Tivi dùng `webos/app/`, điều khiển bằng remote.
- `app/src/main/java`: ExoPlayer, trang ngầm bắt link, trạm cắt ảnh giả, nhập từ máy khác.
- `web/`: phần nối giao diện với Java. `prepare.mjs` gom tất cả vào `assets`.

## Build

```
npm install --no-save @babel/core @babel/preset-env qrcode-generator
node android/prepare.mjs
gradle -p android assembleRelease
```

Trên nhánh `android`, commit có chữ `[build]` thì GitHub tự build và chạy thử trên ba máy ảo. Thử riêng phần lõi: `sh tests/android/core.sh`.

`beta.keystore` là khoá thử nghiệm công khai, chỉ ký bản Beta. Bản chính thức phải dùng khoá riêng cất trong GitHub Secrets.
