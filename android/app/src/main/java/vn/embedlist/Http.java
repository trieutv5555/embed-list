package vn.embedlist;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.IDN;
import java.net.URL;
import java.util.List;
import java.util.Map;

/** Gửi request có Referer, User-Agent, Cookie tuỳ ý. Không dùng gì của Android để thử được trên máy tính. */
final class Http {
    /** Nơi giữ cookie: trong app là kho cookie của WebView, để trang và trình phát dùng chung. */
    interface Jar {
        String get(String url);
        void set(String url, String cookie);
    }

    static Jar jar;

    private Http() {}

    static boolean isWeb(String u) {
        return u != null && u.regionMatches(true, 0, "http://", 0, 7) || u != null && u.regionMatches(true, 0, "https://", 0, 8);
    }

    /** Link có chữ tiếng Việt hoặc dấu cách phải mã hoá, máy chủ mới hiểu. */
    static URL url(String s) throws IOException {
        if (!isWeb(s)) throw new IOException("Chỉ mở được link http hoặc https");
        s = s.trim();
        int from = s.indexOf("//") + 2, to = from;
        while (to < s.length() && "/?#".indexOf(s.charAt(to)) < 0) to++;
        String host = s.substring(from, to), tail = s.substring(to);
        if (host.isEmpty()) throw new IOException("Link không hợp lệ");
        int cut = tail.indexOf('#');
        if (cut >= 0) tail = tail.substring(0, cut);
        for (int i = 0; i < host.length(); i++) if (host.charAt(i) > 127) { host = IDN.toASCII(host); break; }
        StringBuilder b = new StringBuilder(s.substring(0, from)).append(host);
        for (int i = 0; i < tail.length(); ) {
            int c = tail.codePointAt(i);
            i += Character.charCount(c);
            if (c > 32 && c < 127 && "\"<>^`{|}\\".indexOf(c) < 0) { b.append((char) c); continue; }
            for (byte x : new String(Character.toChars(c)).getBytes("UTF-8")) b.append(String.format("%%%02X", x & 255));
        }
        return new URL(b.toString());
    }

    static final class Head { int status; long size; String type = "", url = "", text = ""; }

    /** Tải phần đầu của một link. Danh sách phát thì lấy trọn, video thì chỉ tới chỗ ghi độ dài. */
    static Head peek(String link, Map<String, String> headers) throws IOException {
        HttpURLConnection c = open(link, headers, null, 8000);
        try {
            Head h = new Head();
            h.status = c.getResponseCode();
            h.type = c.getContentType() == null ? "" : c.getContentType();
            try { h.size = Long.parseLong(c.getHeaderField("Content-Length")); } catch (NumberFormatException e) { h.size = -1; }
            h.url = c.getURL().toString();
            if (h.status / 100 != 2) return h;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            long until = System.currentTimeMillis() + 8000;
            try (InputStream in = c.getInputStream()) {
                for (int n; (n = in.read(b)) >= 0; ) {
                    out.write(b, 0, n);
                    if (enough(out) || System.currentTimeMillis() > until) break;
                }
            }
            h.text = out.toString("ISO-8859-1");
            return h;
        } finally {
            c.disconnect();
        }
    }

    private static boolean enough(ByteArrayOutputStream out) throws IOException {
        int n = out.size();
        if (n < 4096) return false;
        // Danh sách dài tới rất nhiều lượt đọc: chỉ xem lại phần đầu.
        if (n >= 2 << 20) return true;
        String s = out.toString("ISO-8859-1"), start = s.substring(0, 2000);
        if (start.contains("#EXTM3U") || start.contains("<MPD")) return false;
        if (start.startsWith("ftyp", 4) || start.startsWith("moov", 4)) { int at = s.indexOf("mvhd"); return n >= 64 << 10 || at > 0 && n > at + 44; }
        return true;
    }

    static HttpURLConnection open(String link, Map<String, String> headers, String form) throws IOException { return open(link, headers, form, 0); }

    /** Mở kết nối, tự đi theo chuyển hướng, kể cả từ http sang https. */
    private static HttpURLConnection open(String link, Map<String, String> headers, String form, int wait) throws IOException {
        URL u = url(link);
        for (int hop = 0; ; hop++) {
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(wait > 0 ? wait : 15000);
            c.setReadTimeout(wait > 0 ? wait : 20000);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            for (Map.Entry<String, String> h : headers.entrySet())
                if (h.getValue() != null && !h.getValue().isEmpty()) c.setRequestProperty(h.getKey(), h.getValue());
            String cookie = jar == null || headers.containsKey("Cookie") ? null : jar.get(u.toString());
            if (cookie != null && !cookie.isEmpty()) c.setRequestProperty("Cookie", cookie);
            if (form != null) {
                // Giống lệnh gọi ngầm (AJAX) của trang.
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
                c.setRequestProperty("X-Requested-With", "XMLHttpRequest");
                c.setRequestProperty("Origin", u.getProtocol() + "://" + u.getAuthority());
                c.getOutputStream().write(form.getBytes("UTF-8"));
            }
            int code = c.getResponseCode();
            if (jar != null) {
                for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet())
                    if ("Set-Cookie".equalsIgnoreCase(h.getKey())) for (String v : h.getValue()) jar.set(u.toString(), v);
            }
            String to = c.getHeaderField("Location");
            if (code < 300 || code >= 400 || code == 304 || to == null) return c;
            c.disconnect();
            if (hop >= 8) throw new IOException("Chuyển hướng quá nhiều lần");
            u = url(new URL(u, to).toString());
            if (code != 307 && code != 308) form = null;
        }
    }

    static InputStream body(HttpURLConnection c) throws IOException {
        InputStream in = c.getResponseCode() >= 400 ? c.getErrorStream() : c.getInputStream();
        return in == null ? new java.io.ByteArrayInputStream(new byte[0]) : in;
    }

    static byte[] read(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[16384];
        for (int n; (n = in.read(b)) >= 0; ) {
            if (out.size() + n > max) throw new IOException("Nội dung trả về quá lớn");
            out.write(b, 0, n);
        }
        return out.toByteArray();
    }

    /** Lỗi mạng viết cho người dùng đọc. */
    static String explain(Throwable e) {
        if (e instanceof java.net.UnknownHostException) return "Không tìm thấy máy chủ, kiểm tra mạng hoặc tên miền";
        if (e instanceof java.net.SocketTimeoutException) return "Máy chủ không trả lời";
        if (e instanceof javax.net.ssl.SSLException) return "Kết nối bảo mật bị lỗi: " + e.getMessage();
        if (e instanceof java.net.ConnectException) return "Không kết nối được tới máy chủ";
        return e.getMessage() == null ? e.toString() : e.getMessage();
    }
}
