# Bài thử

| Lệnh | Thử gì |
| --- | --- |
| `cargo test --locked` (trong `src-tauri`) | phần Rust, gồm bộ ca chung |
| `node tests/ios.test.js` | phần JavaScript của iOS và Android, gồm bộ ca chung |
| `bash tests/shared/relay.sh rust` (hoặc `android`, `ios`) | trạm chuyển tiếp, thử từ bên ngoài như một trình phát thật |
| `node tests/ui.test.js` | thứ tự nạp các file trong `ui/app` |
| `node tests/share.test.js` | gói nguồn vào mã QR, vẽ ra ảnh rồi đọc lại |
| `node tests/api.test.js`, `node tests/site.test.js` | đọc API và trang phim |
| `sh tests/android/core.sh` | phần Java không cần Android |
| tab Actions, **Build iOS** hoặc **Build Android**, tích ô chạy thử | app thật trên máy ảo iPhone, điện thoại và tivi Android |

## Bộ ca chung (`tests/shared`)

- `cases.json`: phân loại link, quảng cáo, phụ đề, đọc danh sách, nhận HLS và ảnh giả. Rust, JavaScript và Swift cùng đọc file này, nên sửa quy tắc ở một nơi mà quên nơi khác thì bài thử báo ngay.
- `relay.test.mjs`: dựng một máy chủ giả rồi xin đủ kiểu Range qua trạm của từng nền tảng. Bản `ios` cần máy Mac, GitHub chạy khi build iOS.

Gặp lỗi mới thì thêm ca vào đây trước, rồi mới sửa mã.
