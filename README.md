# Embed List

App Windows để lưu và xem một danh sách link embed như danh sách m3u8. Viết bằng Rust (Tauri 2), phát bằng mpv.

## Cách app phát video

1. Link `.m3u8`, `.mpd`, `.mp4` phát thẳng bằng mpv.
2. Link embed được mở trong một WebView nằm ngoài vùng nhìn thấy, tắt tiếng. App bắt link luồng mà trang tải, đóng WebView rồi phát bằng mpv.
3. Sau 8 giây chưa thấy luồng, app hiện trang ra để bạn bấm Play.
4. Nếu mpv không phát được (ví dụ video có DRM), app xem bằng chính trang web.

Luồng bị ngắt giữa chừng vì link hết hạn thì app tự lấy link mới và phát tiếp từ chỗ cũ.

Ô tìm kiếm gọi `/api/tim-kiem?keyword=...&limit=20` cùng tên miền và gợi ý phim khi gõ từ 2 ký tự. API dùng đường dẫn khác thì điền vào ô **Link tìm kiếm** khi sửa API.

Danh sách phim đã tải được lưu 3 ngày. Bấm **↻** để làm mới ngay.

## Xem tiếp

App nhớ vị trí từng tập và tự phát tiếp từ chỗ cũ. Xem quá 95% thì tính là đã xem. Thẻ **Đang xem** liệt kê các phim gần đây; phim từ API được lấy lại danh sách tập mỗi lần mở nên luôn có tập mới. Kênh trực tiếp không được nhớ.

## Nguồn là trang web

Dán thẳng link trang danh sách phim vào **Thêm nguồn**. App tải HTML bằng GET thường, không chạy script của trang.

- **Danh sách:** tìm khối lặp lại có ảnh, tên và link, không phụ thuộc tên class. Không có thì đọc dữ liệu JSON trong trang (JSON-LD, `__NEXT_DATA__`).
- **Trang kế tiếp:** theo link phân trang trong HTML. Không thấy thì thử `/page/2/`. Viết `{page}` vào link để tự chỉ định.
- **Link phim:** đi qua nút Xem phim và iframe (tối đa 6 lượt GET), giải base64 nhiều lớp, mã hoá `%2F` và mã nén `eval(p,a,c,k,e,d)`. Không thấy thì mới mở trang ngầm để bắt luồng.
- **Mẫu mục phim:** bộ chọn CSS, ví dụ `li.list-top-movie-item`, chỉ cần khi app nhận sai khối.
- **Kiểm tra nguồn:** nút trong hộp sửa nguồn, cho biết nhận được gì và hỏng ở bước nào.

Phần nhận dạng nằm ở `ui/site.js`. Gặp trang bị sai thì thêm HTML rút gọn của nó vào `tests/site.test.js` rồi mới sửa:

    npm install --no-save jsdom && node tests/site.test.js

## Phụ đề

App tìm link `.vtt`, `.srt`, `.ass` trong mã trang embed (ví dụ `const subtitleUrl = "..."`) và nạp vào mpv. Có nhiều phụ đề thì ưu tiên tiếng Việt, đổi hoặc tắt ở ô chọn phụ đề trên thanh điều khiển.

## Build bằng GitHub Actions

Đưa toàn bộ mã nguồn lên một repo, kể cả thư mục `.github`. Đẩy mã lên không tự build. Vào tab **Actions**, chọn **Build Windows**, bấm **Run workflow**, xong thì tải `EmbedList`:

- `EmbedList-setup.exe`: bản cài đặt
- `EmbedList-portable.zip`: giải nén là chạy

Muốn đăng lên trang Releases thì chạy workflow **Phát hành**. Commit đó đã build rồi thì nó gắn file luôn, chưa có thì tự build Windows và iOS trước. Bản Android cần secret `ANDROID_SIGNING`, xem [android/README.md](android/README.md). Nhớ tăng số phiên bản trong `tauri.conf.json`, `Cargo.toml` và `ios/project.yml`.

## Bản iOS (iPhone, iPad từ iOS 15)

Dùng chung giao diện trong `ui/` với bản Windows. Thư mục `ios/` có phần Swift cho trình phát (AVPlayer), trang embed và lưu file.

1. Trong tab **Actions**, chạy **Build iOS** rồi tải `EmbedList-iOS` để lấy `EmbedList.ipa`.
2. File này chưa ký. Cài bằng Sideloadly hoặc AltStore với Apple ID của bạn. Tài khoản miễn phí phải ký lại sau 7 ngày.
3. Trên iPhone, vào Cài đặt > Cài đặt chung > VPN và Quản lý thiết bị để tin cậy tài khoản, và bật Chế độ nhà phát triển nếu máy yêu cầu.

Việc chọn link phát nằm ở `ui/finder.js`, dùng chung mọi bản. Sửa `playlist.rs` hoặc phần phụ đề trong `sniff.rs` thì sửa cả `ios/web-src/core.js`. Kiểm tra bằng `node tests/ios.test.js`.

Khác bản Windows: iOS chỉ phát được định dạng mà AVPlayer hỗ trợ (HLS, MP4), không có MKV và DASH. Luồng HLS đặt sai đuôi file có thể phải xem bằng trang web.

## Build trên máy

Cần Rust từ 1.94, Node.js và Visual Studio Build Tools (C++). Đặt `mpv.exe` và `vulkan-1.dll` vào `src-tauri/target/release/mpv/`, rồi chạy:

    npx @tauri-apps/cli@2 build --no-bundle

## Dạng danh sách nhận được

    Tập 1 | https://trang-a.com/embed/abc
    https://trang-a.com/embed/xyz
    <iframe src="https://trang-b.com/v/123"></iframe>

    #EXTINF:-1 group-title="Phim bộ",Tập 2
    #EXTVLCOPT:http-referrer=https://trang-goc.com/
    #EXTVLCOPT:http-user-agent=Mozilla/5.0 ...
    https://trang-a.com/embed/def

Khi xuất file, `group-title` là tên miền của link.

## Referer và User-Agent

Các hộp Thêm link, Nhập file, Sửa mục và Thêm API đều có ô tích **Gửi Referer riêng** và **Gửi User-Agent riêng**. Không tích thì app gửi User-Agent của trình duyệt. Với link embed, hai giá trị này dùng để mở trang; luồng bắt được giữ referer của chính trang đó.

## Kho phim từ API

Vào thẻ **Kho phim**, bấm **Thêm API** và dán link danh sách, ví dụ `https://ten-mien/api/danh-sach?page=1`. App cần:

- Danh sách: một mảng (thường là `items`) mà mỗi phim có `name` và `slug`. `poster_url`, `thumb_url`, `origin_name`, `episode_current` nếu có sẽ được hiện.
- Chi tiết: `/api/phim/{slug}` trả về các tập có `link_embed`, `link_m3u8` hoặc cả hai. Có `link_m3u8` thì app phát thẳng, lỗi mới quay về `link_embed`.

Kéo gần cuối danh sách thì app tự tải trang tiếp bằng cách tăng `page`. Nếu số trang nằm trong đường dẫn, viết `{page}` vào chỗ đó, ví dụ `https://ten-mien/phim-moi/{page}`.

## Phím tắt

| Phím | Tác dụng |
| --- | --- |
| Space | Phát / tạm dừng |
| ← → | Lùi / tới 10 giây |
| ↑ ↓ | Âm lượng |
| M | Tắt / bật tiếng |
| P / N | Tập trước / tập sau |
| F, nhấp đúp | Toàn màn hình |
| Esc | Thoát toàn màn hình |

Khi danh sách đang được chọn, ↑ ↓ dùng để di chuyển và Enter để phát.

## Dữ liệu

Mọi thứ nằm trong thư mục `data` cạnh file chạy: bản cài là `%LOCALAPPDATA%\Embed List\data`, bản portable là ngay trong thư mục đã giải nén. Danh sách và nguồn ở `library.json`, bản lưu trước đó ở `library.bak`.

- Cập nhật bản portable: giải nén đè lên thư mục cũ, hoặc chép thư mục `data` sang bản mới.
- Gỡ bản cài: dữ liệu được giữ lại, trừ khi tích ô xoá dữ liệu lúc gỡ.
- Dữ liệu của bản 0.7.3 trở về trước ở `%APPDATA%\vn.embedlist.app` được chuyển sang ở lần mở đầu tiên. File cũ đổi tên thành `library.moved.json`.
- Không ghi được vào thư mục cạnh file chạy thì app dùng lại `%APPDATA%` như trước.

mpv là phần mềm riêng, có giấy phép riêng: <https://mpv.io>.
