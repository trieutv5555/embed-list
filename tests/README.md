# Bài thử

| Lệnh | Thử gì |
| --- | --- |
| `cargo test --locked` (trong `src-tauri`) | phần Rust, gồm bộ ca chung |
| `node tests/ios.test.js` | phần JavaScript của iOS và Android, gồm bộ ca chung |
| `bash tests/shared/relay.sh rust` (hoặc `android`, `ios`) | trạm chuyển tiếp, thử từ bên ngoài như một trình phát thật |
| `node tests/finder.test.js` | chấm điểm và chọn link phát (`ui/finder.js`) |
| `python3 tests/find/bench.py` | đo tỷ lệ bắt đúng và thời gian tìm link, xem mục dưới |
| `node tests/ui.test.js` | thứ tự nạp các file trong `ui/app` |
| `node tests/share.test.js` | gói nguồn vào mã QR, vẽ ra ảnh rồi đọc lại |
| `node tests/api.test.js`, `node tests/site.test.js` | đọc API và trang phim |
| `sh tests/android/core.sh` | phần Java không cần Android |
| tab Actions, **Build iOS** hoặc **Build Android**, tích ô chạy thử | app thật trên máy ảo iPhone, điện thoại và tivi Android |

## Bộ ca chung (`tests/shared`)

- `cases.json`: phân loại link, quảng cáo, phụ đề, đọc danh sách, nhận HLS và ảnh giả. Mỗi nền tảng đọc các nhóm mà nó có mã riêng, nên sửa quy tắc ở một nơi mà quên nơi khác thì bài thử báo ngay.
- `relay.test.mjs`: dựng một máy chủ giả rồi xin đủ kiểu Range qua trạm của từng nền tảng. Bản `ios` cần máy Mac, GitHub chạy khi build iOS.

Gặp lỗi mới thì thêm ca vào đây trước, rồi mới sửa mã.

## Đo việc tìm link (`tests/find`)

`bench.py` chạy giao diện thật trong Chromium với 34 trang phim giả (`scenes.py`), mỗi lượt mạng trễ 0,12 giây. Thêm `--android` để giả lập WebView không cho xem nội dung trả lời. Đưa đường dẫn một bản mã khác để so sánh. Chuẩn bị: `pip install playwright`.

| | Bắt đúng | Trung vị | Trung bình | Chậm nhất | App tự gửi mỗi lần | Dồn nhất vào một máy chủ |
| --- | --- | --- | --- | --- | --- | --- |
| 0.9.0 | 25/34 (74%) | 1,06 giây | 1,50 giây | 3,66 giây | 1,6 (nhiều nhất 13) | 12 request/giây |
| 0.10.0 | 34/34 (100%) | 0,65 giây | 0,89 giây | 3,32 giây | 3,4 (nhiều nhất 8) | 6 request/giây |
| 0.10.0, `--android` | 34/34 (100%) | 0,61 giây | 0,95 giây | 6,43 giây | 3,9 (nhiều nhất 13) | 6 request/giây |

Mọi request app tự gửi khi tìm link đi qua `Finder.net`: mỗi máy chủ tối đa 2 cùng lúc và 6 trong 5 giây, gặp 429 thì nghỉ 30 giây.

24 cảnh đầu có trước khi viết thuật toán, 10 cảnh sau viết khi đã xong để kiểm tra chéo. Đây là trang giả, tỷ lệ ngoài đời sẽ thấp hơn. Gặp trang thật bị sai thì thêm cảnh rút gọn của nó vào `scenes.py` trước rồi mới sửa.
