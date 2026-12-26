package vn.embedlist;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Trạm chuyển tiếp trong máy (127.0.0.1) cho luồng HLS giấu video sau phần đầu của một file ảnh.
 * Trình phát thấy ảnh thì không phát, nên app tải hộ và cắt bỏ phần ảnh. Làm giống src-tauri/src/relay.rs.
 */
final class Relay implements Closeable {
    enum Kind { OTHER, HLS, FAKE }

    private static final int HEAD = 4096, HEAD_MAX = 256 << 10, LIST_MAX = 20 << 20;

    private final Map<String, String> headers;
    private final ServerSocket server;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final String token = UUID.randomUUID().toString().replace("-", "");
    private final List<Link> links = new ArrayList<>();
    private final Map<String, Integer> index = new HashMap<>();

    /** Một link gốc. `at`, `size` là khúc trong file gốc khi nhiều đoạn phim nằm chung một file, `size` âm là cả file. */
    private static final class Link {
        final String url;
        final long at, size;
        /** Biết sau lần tải đầu: ảnh giả dài bao nhiêu, phần còn lại dài bao nhiêu. */
        volatile Info info;
        Link(String url, long at, long size) { this.url = url; this.at = at; this.size = size; }
    }

    private static final class Info {
        final long skip, len;
        final String type;
        Info(long skip, long len, String type) { this.skip = skip; this.len = len; this.type = type; }
    }

    // ---------- Nhận dạng ----------

    static boolean isImage(byte[] b, int n) {
        return starts(b, n, 0x89, 'P', 'N', 'G') || starts(b, n, 0xFF, 0xD8, 0xFF) || starts(b, n, 'G', 'I', 'F', '8')
            || starts(b, n, 'B', 'M') || starts(b, n, 'R', 'I', 'F', 'F');
    }

    private static boolean starts(byte[] b, int n, int... m) {
        if (n < m.length) return false;
        for (int i = 0; i < m.length; i++) if ((b[i] & 255) != m[i]) return false;
        return true;
    }

    /** Số byte ảnh giả đứng trước video MPEG-TS, 0 nếu không phải. Gói TS dài 188 byte, gói nào cũng mở đầu bằng 0x47. */
    static int fakeImage(byte[] b, int n) {
        if (!isImage(b, n)) return 0;
        for (int i = 1; i + 376 < n; i++) if (b[i] == 0x47 && b[i + 188] == 0x47 && b[i + 376] == 0x47) return i;
        return 0;
    }

    static boolean isHls(byte[] b, int n) {
        String s = new String(b, 0, Math.min(n, 64), java.nio.charset.StandardCharsets.UTF_8);
        if (s.startsWith("\uFEFF")) s = s.substring(1);
        return s.trim().startsWith("#EXTM3U");
    }

    /** Phần đầu của nội dung, đủ để biết đây là gì. */
    private static final class Head {
        byte[] b = new byte[16384];
        int n;

        Head(InputStream in) throws IOException {
            while (n < HEAD || (n < HEAD_MAX && isImage(b, n) && fakeImage(b, n) == 0)) {
                if (n == b.length) b = java.util.Arrays.copyOf(b, n * 2);
                int k = in.read(b, n, b.length - n);
                if (k < 0) break;
                n += k;
            }
        }
    }

    private static byte[] rest(Head h, InputStream in) throws IOException {
        byte[] more = Http.read(in, LIST_MAX), all = java.util.Arrays.copyOf(h.b, h.n + more.length);
        System.arraycopy(more, 0, all, h.n, more.length);
        return all;
    }

    /** Xem luồng là gì trong một lượt: danh sách phát rồi vài KB của đoạn đầu tiên. */
    static Kind inspect(String url, Map<String, String> headers) {
        Kind kind = Kind.OTHER;
        long until = System.currentTimeMillis() + 12000;
        try {
            for (int i = 0; i < 3 && System.currentTimeMillis() < until; i++) {
                HttpURLConnection c = Http.open(url, headers, null);
                try {
                    if (c.getResponseCode() / 100 != 2) return kind;
                    InputStream in = c.getInputStream();
                    Head h = new Head(in);
                    if (!isHls(h.b, h.n)) return kind == Kind.HLS && fakeImage(h.b, h.n) > 0 ? Kind.FAKE : kind;
                    kind = Kind.HLS;
                    String first = null;
                    for (String l : new String(rest(h, in), "UTF-8").split("\r?\n")) {
                        l = l.trim();
                        if (!l.isEmpty() && !l.startsWith("#") && !l.startsWith("\uFEFF")) { first = l; break; }
                    }
                    if (first == null) return kind;
                    url = new URL(c.getURL(), first).toString();
                } finally {
                    c.disconnect();
                }
            }
        } catch (IOException e) {
            return kind;
        }
        return kind;
    }

    /** Trang dẫn tới + hai phần cuối tên miền: kho phim hay đổi tên máy con nhưng cách giấu thì như nhau. */
    static String site(String url, Map<String, String> headers) {
        return host(headers.get("Referer")) + " " + tail(host(url));
    }

    private static String host(String u) {
        try { return u == null || u.isEmpty() ? "" : new URL(u).getHost(); } catch (IOException e) { return ""; }
    }

    private static String tail(String h) {
        if (h.matches("[0-9.]+")) return h;
        String[] p = h.split("\\.");
        return p.length < 3 ? h : p[p.length - 2] + "." + p[p.length - 1];
    }

    // ---------- Chạy ----------

    /** Địa chỉ thay cho link gốc. */
    final String url;

    Relay(String source, Map<String, String> headers) throws IOException {
        this.headers = headers;
        server = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        url = "http://127.0.0.1:" + server.getLocalPort() + path(source, 0, -1, "m3u8");
        Thread t = new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    Socket s = server.accept();
                    pool.execute(() -> serve(s));
                } catch (IOException | java.util.concurrent.RejectedExecutionException e) {
                    if (server.isClosed()) return;
                }
            }
        }, "relay");
        t.setDaemon(true);
        t.start();
    }

    @Override public void close() {
        try { server.close(); } catch (IOException e) { /* Đã đóng. */ }
        pool.shutdownNow();
    }

    private synchronized String path(String u, long at, long size, String ext) {
        String key = at + " " + size + " " + u;
        Integer n = index.get(key);
        if (n == null) { n = links.size(); links.add(new Link(u, at, size)); index.put(key, n); }
        return "/" + token + "/" + n + "." + ext;
    }

    private synchronized Link link(String path) {
        String[] p = path.split("/");
        if (p.length != 3 || !p[1].equals(token)) return null;
        try {
            int n = Integer.parseInt(p[2].split("\\.")[0]);
            return n >= 0 && n < links.size() ? links.get(n) : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** Đọc `dài@vị trí` của EXT-X-BYTERANGE. Vị trí -1: không ghi, nối tiếp khúc trước của cùng file. */
    private static long[] byteRange(String v) {
        String[] p = v.trim().split("@", 2);
        Long n = number(p[0]), at = p.length > 1 ? number(p[1]) : Long.valueOf(-1);
        return n == null || n == 0 || at == null ? null : new long[] { n, at };
    }

    private static Long number(String s) {
        if (s.isEmpty() || s.length() > 18) return null;
        for (int i = 0; i < s.length(); i++) if (s.charAt(i) < '0' || s.charAt(i) > '9') return null;
        return Long.parseLong(s);
    }

    /**
     * Viết lại mọi link trong danh sách phát để trình phát quay lại trạm này.
     * Đoạn có BYTERANGE được tách thành địa chỉ riêng: vị trí ghi trong danh sách tính cả ảnh giả, còn trạm thì đã cắt ảnh.
     */
    private String rewrite(String text, URL base) {
        StringBuilder out = new StringBuilder(text.length() * 2);
        Map<String, Long> ends = new HashMap<>();
        boolean list = false;
        long[] range = null;
        for (String l : text.split("\r?\n", -1)) {
            String t = l.trim();
            if (t.startsWith("#EXT-X-STREAM-INF")) list = true;
            if (t.startsWith("#EXT-X-BYTERANGE:")) {
                long[] v = byteRange(t.substring(17));
                if (v != null) { range = v; continue; }
            }
            if (t.isEmpty() || t.startsWith("#") || t.startsWith("\uFEFF")) {
                if (t.contains("URI=\"")) {
                    long[] own = null;
                    int x = t.indexOf(",BYTERANGE=\""), y = x < 0 ? -1 : t.indexOf('"', x + 12);
                    if (y > 0 && (own = byteRange(t.substring(x + 12, y))) != null) t = t.substring(0, x) + t.substring(y + 1);
                    int a = t.indexOf("URI=\""), b = a < 0 ? -1 : t.indexOf('"', a + 5);
                    if (b > 0) l = t.substring(0, a + 5) + via(base, t.substring(a + 5, b), own, ends, t.startsWith("#EXT-X-KEY") ? "key" : t.startsWith("#EXT-X-MAP") ? "mp4" : "m3u8") + t.substring(b);
                }
                out.append(l);
            } else {
                out.append(via(base, t, range, ends, list ? "m3u8" : "ts"));
                list = false;
                range = null;
            }
            out.append('\n');
        }
        return out.toString();
    }

    private String via(URL base, String link, long[] range, Map<String, Long> ends, String ext) {
        try {
            String u = new URL(base, link).toString();
            if (!Http.isWeb(u)) return link;
            if (range == null) return path(u, 0, -1, ext);
            long at = range[1] >= 0 ? range[1] : ends.containsKey(u) ? ends.get(u) : 0;
            ends.put(u, at + range[0]);
            return path(u, at, range[0], ext);
        } catch (IOException e) {
            return link;
        }
    }

    /**
     * Range mà trình phát xin, thành {byte đầu, byte cuối} trong nội dung dài `len`. Rỗng nếu nằm ngoài.
     * Kiểu lạ (nhiều khúc, ngược đầu đuôi) thì trả null, coi như không có, đúng theo RFC 9110.
     */
    static long[] within(String range, long len) {
        if (range == null || !range.trim().startsWith("bytes=")) return null;
        String v = range.trim().substring(6);
        int at = v.indexOf('-');
        if (at < 0) return null;
        Long a = number(v.substring(0, at)), b = number(v.substring(at + 1));
        if (at == 0) return b == null ? null : b == 0 || len == 0 ? new long[0] : new long[] { Math.max(0, len - b), len - 1 };
        if (a == null || (b == null && at + 1 < v.length()) || (b != null && b < a)) return null;
        return a >= len ? new long[0] : new long[] { a, b == null ? len - 1 : Math.min(b, len - 1) };
    }

    /** Đọc `Content-Range: bytes 5-9/100` thành {5, 9}. */
    private static long[] contentRange(HttpURLConnection c) {
        String v = c.getHeaderField("Content-Range");
        java.util.regex.Matcher m = v == null ? null : java.util.regex.Pattern.compile("^\\s*bytes\\s+(\\d{1,18})-(\\d{1,18})/").matcher(v);
        return m != null && m.find() ? new long[] { Long.parseLong(m.group(1)), Long.parseLong(m.group(2)) } : null;
    }

    private static void drop(InputStream in, long n) throws IOException {
        byte[] b = new byte[16384];
        while (n > 0) {
            int k = in.read(b, 0, (int) Math.min(b.length, n));
            if (k < 0) throw new IOException("Hết sớm");
            n -= k;
        }
    }

    /** Gửi tiếp đúng `left` byte, âm là tới hết. */
    private static void send(InputStream in, OutputStream out, long left) throws IOException {
        byte[] b = new byte[65536];
        while (left != 0) {
            int k = in.read(b, 0, left < 0 ? b.length : (int) Math.min(b.length, left));
            if (k < 0) return;
            out.write(b, 0, k);
            if (left > 0) left -= k;
        }
    }

    private static void outside(OutputStream out, long len) throws IOException {
        reply(out, "416 Range Not Satisfiable", "Content-Range: bytes */" + len + "\r\n", new byte[0], 0, 0);
    }

    private static void start(OutputStream out, String status, String type, String headers) throws IOException {
        out.write(("HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\n" + headers + "Connection: close\r\n\r\n").getBytes("UTF-8"));
    }

    private void serve(Socket s) {
        HttpURLConnection c = null;
        try (Socket sock = s) {
            sock.setSoTimeout(15000);
            Map<String, String> req = new LinkedHashMap<>();
            String first = head(sock.getInputStream(), req);
            String[] p = first.split(" ");
            OutputStream out = sock.getOutputStream();
            Link u = p.length > 1 && p[0].equals("GET") ? link(p[1]) : null;
            if (u == null) { reply(out, "404 Not Found", "", new byte[0], 0, 0); return; }
            String want = req.get("range");
            // Vị trí trong file gốc cần tải. Đã biết ảnh giả dài bao nhiêu thì xin đúng khúc, chưa biết thì phải đọc từ đầu.
            long from = u.at, to = u.size < 0 ? -1 : u.at + u.size - 1;
            Info info = u.info;
            long[] jump = info == null ? null : within(want, info.len);
            if (jump != null && jump.length == 0) { outside(out, info.len); return; }
            if (jump != null && jump[0] == 0) jump = null;
            if (jump != null) { from = u.at + info.skip + jump[0]; to = u.at + info.skip + jump[1]; }
            Map<String, String> h = new LinkedHashMap<>(headers);
            if (to >= 0) h.put("Range", "bytes=" + from + "-" + to);
            int code;
            try {
                c = Http.open(u.url, h, null);
                code = c.getResponseCode();
            } catch (IOException e) {
                reply(out, "502 Bad Gateway", "", new byte[0], 0, 0);
                return;
            }
            if (code / 100 != 2) { reply(out, code + " Error", "", new byte[0], 0, 0); return; }
            InputStream in = c.getInputStream();
            long[] got = code != 206 ? null : contentRange(c);
            if (code == 206 && got == null) got = new long[] { from, to };
            // Máy chủ lờ Range đi thì trả cả file từ đầu: tự bỏ phần thừa.
            long extra = from - (got == null ? 0 : got[0]);
            if (extra < 0) { reply(out, "502 Bad Gateway", "", new byte[0], 0, 0); return; }
            drop(in, extra);
            if (jump != null) {
                long n = jump[1] - jump[0] + 1;
                start(out, "206 Partial Content", info.type, "Content-Length: " + n + "\r\nContent-Range: bytes " + jump[0] + "-" + jump[1] + "/" + info.len + "\r\n");
                send(in, out, n);
                return;
            }
            Head b = new Head(in);
            if (u.size < 0 && isHls(b.b, b.n)) {
                byte[] t = rewrite(new String(rest(b, in), "UTF-8"), c.getURL()).getBytes("UTF-8");
                reply(out, "200 OK", "Content-Type: application/vnd.apple.mpegurl\r\n", t, 0, t.length);
                return;
            }
            int skip = fakeImage(b.b, b.n);
            String type = skip > 0 ? "video/mp2t" : c.getContentType() == null ? "application/octet-stream" : c.getContentType();
            in = new java.io.SequenceInputStream(new java.io.ByteArrayInputStream(b.b, 0, b.n), in);
            // Phần xem được dài bao nhiêu, nếu máy chủ có cho biết. Nội dung nén được giải ra dài hơn con số máy chủ báo.
            Long size = c.getHeaderField("Content-Length") == null || c.getContentEncoding() != null ? null : number(c.getHeaderField("Content-Length").trim());
            long len = got != null && got[1] >= got[0] ? got[1] - got[0] + 1 - extra : size != null ? size - extra : -1;
            if (len >= 0) len = Math.max(0, (u.size < 0 ? len : Math.min(len, u.size)) - skip);
            if (len < 0) {
                // Không biết độ dài thì không trả lời được một khúc: gửi tất cả, RFC 9110 cho phép.
                start(out, "200 OK", type, "");
                drop(in, skip);
                send(in, out, u.size < 0 ? -1 : Math.max(0, u.size - skip));
                return;
            }
            u.info = new Info(skip, len, type);
            long[] part = within(want, len);
            if (part != null && part.length == 0) { outside(out, len); return; }
            if (part == null) {
                start(out, "200 OK", type, "Accept-Ranges: bytes\r\nContent-Length: " + len + "\r\n");
                part = new long[] { 0, len - 1 };
            } else {
                start(out, "206 Partial Content", type, "Content-Length: " + (part[1] - part[0] + 1) + "\r\nContent-Range: bytes " + part[0] + "-" + part[1] + "/" + len + "\r\n");
            }
            drop(in, skip + part[0]);
            send(in, out, part[1] - part[0] + 1);
        } catch (IOException | RuntimeException e) {
            // Trình phát bỏ dở khi tua, hoặc nguồn đứt giữa chừng: trình phát tự xin lại.
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Đọc phần đầu của request. Trả về dòng đầu, các dòng sau cho vào `to` với tên viết thường. */
    static String head(InputStream in, Map<String, String> to) throws IOException {
        String first = null;
        StringBuilder l = new StringBuilder();
        for (int n = 0, c; n < 16384 && (c = in.read()) >= 0; n++) {
            if (c != '\n') { if (c != '\r') l.append((char) c); continue; }
            if (l.length() == 0) { if (first != null) return first; continue; }
            if (first == null) first = l.toString();
            else { int at = l.indexOf(":"); if (at > 0) to.put(l.substring(0, at).trim().toLowerCase(java.util.Locale.ROOT), l.substring(at + 1).trim()); }
            l.setLength(0);
        }
        throw new IOException("Request dở dang");
    }

    static void reply(OutputStream out, String status, String headers, byte[] b, int from, int n) throws IOException {
        out.write(("HTTP/1.1 " + status + "\r\n" + headers + "Content-Length: " + n + "\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
        out.write(b, from, n);
        out.flush();
    }
}
