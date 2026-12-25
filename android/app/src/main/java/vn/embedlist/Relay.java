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
    private final List<String> links = new ArrayList<>();
    private final Map<String, Integer> index = new HashMap<>();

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
        url = "http://127.0.0.1:" + server.getLocalPort() + path(source, "m3u8");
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

    private synchronized String path(String u, String ext) {
        Integer n = index.get(u);
        if (n == null) { n = links.size(); links.add(u); index.put(u, n); }
        return "/" + token + "/" + n + "." + ext;
    }

    private synchronized String link(String path) {
        String[] p = path.split("/");
        if (p.length != 3 || !p[1].equals(token)) return null;
        try {
            int n = Integer.parseInt(p[2].split("\\.")[0]);
            return n >= 0 && n < links.size() ? links.get(n) : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    /** Viết lại mọi link trong danh sách phát để trình phát quay lại trạm này. */
    private String rewrite(String text, URL base) {
        StringBuilder out = new StringBuilder(text.length() * 2);
        boolean list = false;
        for (String l : text.split("\r?\n", -1)) {
            String t = l.trim();
            if (t.startsWith("#EXT-X-STREAM-INF")) list = true;
            if (t.isEmpty() || t.startsWith("#") || t.startsWith("\uFEFF")) {
                int a = t.indexOf("URI=\""), b = a < 0 ? -1 : t.indexOf('"', a + 5);
                if (b > 0) l = t.substring(0, a + 5) + via(base, t.substring(a + 5, b), t.startsWith("#EXT-X-KEY") ? "key" : t.startsWith("#EXT-X-MAP") ? "mp4" : "m3u8") + t.substring(b);
                out.append(l);
            } else {
                out.append(via(base, t, list ? "m3u8" : "ts"));
                list = false;
            }
            out.append('\n');
        }
        return out.toString();
    }

    private String via(URL base, String link, String ext) {
        try {
            String u = new URL(base, link).toString();
            return Http.isWeb(u) ? path(u, ext) : link;
        } catch (IOException e) {
            return link;
        }
    }

    private void serve(Socket s) {
        HttpURLConnection c = null;
        try (Socket sock = s) {
            sock.setSoTimeout(15000);
            Map<String, String> req = new LinkedHashMap<>();
            String first = head(sock.getInputStream(), req);
            String[] p = first.split(" ");
            OutputStream out = sock.getOutputStream();
            String u = p.length > 1 && p[0].equals("GET") ? link(p[1]) : null;
            if (u == null) { reply(out, "404 Not Found", "", new byte[0], 0, 0); return; }
            Map<String, String> h = new LinkedHashMap<>(headers);
            // `bytes=0-` là xin cả file; chỉ chuyển tiếp khi xin một khúc.
            String range = req.get("range");
            if (range != null && !range.equals("bytes=0-")) h.put("Range", range);
            try {
                c = Http.open(u, h, null);
            } catch (IOException e) {
                reply(out, "502 Bad Gateway", "", new byte[0], 0, 0);
                return;
            }
            int code = c.getResponseCode();
            if (code / 100 != 2) { reply(out, code + " Error", "", new byte[0], 0, 0); return; }
            InputStream in = c.getInputStream();
            Head b = new Head(in);
            if (isHls(b.b, b.n)) {
                byte[] t = rewrite(new String(rest(b, in), "UTF-8"), c.getURL()).getBytes("UTF-8");
                reply(out, "200 OK", "Content-Type: application/vnd.apple.mpegurl\r\n", t, 0, t.length);
                return;
            }
            int skip = fakeImage(b.b, b.n);
            String type = skip > 0 ? "video/mp2t" : c.getContentType() == null ? "application/octet-stream" : c.getContentType();
            StringBuilder o = new StringBuilder("HTTP/1.1 ").append(code == 206 ? "206 Partial Content" : "200 OK").append("\r\nContent-Type: ").append(type).append("\r\n");
            String len = c.getHeaderField("Content-Length"), part = c.getHeaderField("Content-Range");
            // Nội dung nén được giải ra dài hơn con số máy chủ báo.
            if (len != null && c.getContentEncoding() == null) o.append("Content-Length: ").append(Long.parseLong(len.trim()) - skip).append("\r\n");
            if (part != null) o.append("Content-Range: ").append(part).append("\r\n");
            out.write(o.append("Connection: close\r\n\r\n").toString().getBytes("UTF-8"));
            out.write(b.b, skip, b.n - skip);
            byte[] buf = new byte[65536];
            for (int n; (n = in.read(buf)) >= 0; ) out.write(buf, 0, n);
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
