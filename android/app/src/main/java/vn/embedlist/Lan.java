package vn.embedlist;

import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Nhận nội dung gửi từ điện thoại hoặc máy tính cùng mạng.
 * Chỉ mở khi người dùng bật màn hình Nhập trên tivi, đòi mã PIN hiện trên tivi, sai 5 lần thì đóng.
 */
final class Lan implements Closeable {
    static final int PORT = 8788;

    /** Đọc JSON {pin, text, as}; tách ra để phần này không cần thư viện của Android. */
    interface Reader { String[] read(String json) throws Exception; }

    final String pin = String.format(Locale.ROOT, "%06d", new SecureRandom().nextInt(1000000));
    private final ServerSocket server;
    private final byte[] page;
    private final Reader reader;
    private final List<String[]> inbox = new ArrayList<>();
    private int wrong;

    Lan(byte[] page, Reader reader) throws IOException {
        this.page = page;
        this.reader = reader;
        server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new java.net.InetSocketAddress(PORT));
        Thread t = new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    Socket s = server.accept();
                    new Thread(() -> serve(s), "lan-client").start();
                } catch (IOException e) {
                    if (server.isClosed()) return;
                }
            }
        }, "lan");
        t.setDaemon(true);
        t.start();
    }

    static String address() {
        String other = "";
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback()) continue;
                for (InetAddress a : Collections.list(n.getInetAddresses())) {
                    if (!(a instanceof Inet4Address) || a.isLinkLocalAddress()) continue;
                    if (n.getName().startsWith("wlan") || n.getName().startsWith("eth")) return a.getHostAddress();
                    other = a.getHostAddress();
                }
            }
        } catch (IOException e) { /* Chưa có mạng. */ }
        return other;
    }

    /** Lấy và xoá những gì đã nhận: mỗi mục là {nội dung, loại}. */
    synchronized List<String[]> take() {
        List<String[]> r = new ArrayList<>(inbox);
        inbox.clear();
        return r;
    }

    @Override public void close() {
        try { server.close(); } catch (IOException e) { /* Đã đóng. */ }
    }

    private void serve(Socket s) {
        try (Socket sock = s) {
            sock.setSoTimeout(20000);
            Map<String, String> h = new HashMap<>();
            InputStream in = sock.getInputStream();
            OutputStream out = sock.getOutputStream();
            String first = Relay.head(in, h);
            if (first.startsWith("GET / ")) { Relay.reply(out, "200 OK", "Content-Type: text/html; charset=utf-8\r\n", page, 0, page.length); return; }
            if (!first.startsWith("POST /send ")) { say(out, "404 Not Found", ""); return; }
            int n;
            try { n = Integer.parseInt(h.get("content-length")); } catch (NumberFormatException e) { n = -1; }
            if (n < 0 || n > 20 << 20) { say(out, "400 Bad Request", "Nội dung quá lớn"); return; }
            byte[] b = new byte[n];
            for (int at = 0, k; at < n; at += k) if ((k = in.read(b, at, n - at)) < 0) return;
            String[] a;
            try { a = reader.read(new String(b, "UTF-8")); } catch (Exception e) { say(out, "400 Bad Request", "Nội dung hỏng"); return; }
            boolean ok, shut;
            synchronized (this) {
                ok = !server.isClosed() && pin.equals(a[0]);
                if (ok) inbox.add(new String[] { a[1], a[2] }); else wrong++;
                shut = wrong >= 5;
            }
            if (shut) close();
            if (ok) say(out, "200 OK", "Đã gửi sang tivi");
            else say(out, "403 Forbidden", shut ? "Sai mã quá nhiều lần. Mở lại màn hình Nhập trên tivi." : "Sai mã PIN");
        } catch (IOException e) { /* Máy gửi ngắt giữa chừng. */ }
    }

    private static void say(OutputStream out, String status, String t) throws IOException {
        byte[] b = t.getBytes("UTF-8");
        Relay.reply(out, status, "Content-Type: text/plain; charset=utf-8\r\n", b, 0, b.length);
    }
}
