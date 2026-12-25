# Embed List cho tivi LG webOS 4 trở lên

Dùng chung phần đọc nguồn (`ui/api.js`, `ui/site.js`) và phụ đề (`ios/web-src/core.js`) với các bản khác.

- `app/`: giao diện tivi, điều khiển bằng remote. Phát bằng trình phát phần cứng của TV, không được thì chuyển sang hls.js.
- `service/`: dịch vụ nền trên TV (Node 0.12 của webOS 4, Node 8 của webOS 5). Tải trang và chuyển tiếp video kèm Referer, User-Agent. Chỉ nghe ở 127.0.0.1. Cổng 8788 cho mạng LAN chỉ mở khi đang ở màn hình Nhập và đòi mã PIN. Mã QR trên màn hình đó mở trang gửi và điền sẵn PIN.

## Đóng gói

```
npm install --no-save @babel/core @babel/preset-env hls.js qrcode-generator @webos-tools/cli
node webos/build.mjs
npx ares-package -n webos/dist/app webos/dist/service
```

Thử dịch vụ: xem đầu file `webos/tests/service.test.js` (chạy bằng Node 0.12 và Node 8).

## Cài lên tivi

1. Trên TV, cài app **Developer Mode** từ LG Content Store, đăng nhập tài khoản LG Developer, bật Dev Mode và Key Server.
2. Trên máy tính cùng mạng, mở **webOS Dev Manager**, thêm TV bằng IP và mã passphrase hiện trên TV.
3. Chọn Install rồi chọn file `.ipk`.

Dev Mode có thời hạn, cần gia hạn trong app Developer Mode. Hết hạn thì TV gỡ các app cài kiểu này.

## Remote

| Nút | Khi xem | Ở danh sách |
|---|---|---|
| Trái, Phải | Tua (giữ để tua nhanh) | Di chuyển |
| OK | Tạm dừng, phát | Chọn |
| Lên, Xuống | Hiện nút điều khiển | Di chuyển |
| CH+, CH- | Tập sau, tập trước | Lên, xuống một trang |
| Đỏ | | Xoá mục (Đang xem, Danh sách) |
| Xanh dương | | Làm mới kho phim |
| Xanh lá | Hiện thông số kỹ thuật | |
