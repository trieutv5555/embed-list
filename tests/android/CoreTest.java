package vn.embedlist;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.util.*;

/** Thử phần không cần Android. Chạy: tests/android/core.sh */
public class CoreTest {
    static int n;
    static void eq(Object a, Object b) { n++; if (!Objects.equals(a, b)) throw new AssertionError("nhận " + a + ", cần " + b); }
    static byte[] cat(byte[]... p) { ByteArrayOutputStream o = new ByteArrayOutputStream(); for (byte[] x : p) o.write(x, 0, x.length); return o.toByteArray(); }
    static byte[] ts(int k) { byte[] b = new byte[188 * k]; for (int i = 0; i < b.length; i++) b[i] = i % 188 == 0 ? 0x47 : (byte) (i % 63); return b; }
    static byte[] bmp() { byte[] b = new byte[58]; b[0] = 'B'; b[1] = 'M'; b[2] = 58; return b; }
    static String get(String u) throws IOException { return new String(Http.read(Http.body(Http.open(u, new HashMap<>(), null)), 1 << 20), "UTF-8"); }

    public static void main(String[] x) throws Exception {
        System.setProperty("sun.net.http.allowRestrictedHeaders", "true");
        eq(Http.url("https://a.vn/tiếng việt?q=đ%20a|b#z").toString(), "https://a.vn/ti%E1%BA%BFng%20vi%E1%BB%87t?q=%C4%91%20a%7Cb");
        eq(Http.url("https://phim.việt/").getHost(), "phim.xn--vit-5kz");
        for (String bad : new String[] { "file:///a", "http://", "javascript:1" }) try { Http.url(bad); throw new AssertionError(bad); } catch (IOException e) { n++; }
        eq(Relay.fakeImage(cat(bmp(), ts(5)), 58 + 188 * 5), 58);
        eq(Relay.fakeImage(ts(5), 188 * 5), 0); eq(Relay.fakeImage(bmp(), 58), 0); eq(Relay.fakeImage(new byte[0], 0), 0);

        HttpServer up = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        up.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
        List<String> log = Collections.synchronizedList(new ArrayList<>());
        byte[] video = ts(3000), big = cat(new byte[] { (byte) 0x89, 'P', 'N', 'G' }, new byte[9000], video);
        up.createContext("/", q -> {
            String p = q.getRequestURI().toString(), ref = q.getRequestHeaders().getFirst("Referer"), form = new String(q.getRequestBody().readAllBytes());
            log.add(q.getRequestMethod() + " " + p + " " + form + " | " + q.getRequestHeaders().getFirst("Cookie") + " | " + q.getRequestHeaders().getFirst("X-Requested-With"));
            byte[] b; int code = 200;
            if (p.equals("/phim.mp4")) { b = new byte[3 << 20]; System.arraycopy("ftypisom".getBytes(), 0, b, 4, 8); System.arraycopy("mvhd".getBytes(), 0, b, 20000, 4); q.sendResponseHeaders(200, b.length); try { q.getResponseBody().write(b); } catch (IOException e) { } q.close(); return; }
            if (p.equals("/go")) { q.getResponseHeaders().add("Location", "/a.vl"); q.getResponseHeaders().add("Set-Cookie", "k=1; path=/"); code = 302; b = new byte[0]; }
            else if (p.equals("/loop")) { q.getResponseHeaders().add("Location", "/loop"); code = 302; b = new byte[0]; }
            else if (p.equals("/ajax.php")) b = "{\"ok\":1}".getBytes();
            else if (!"https://goc.test/".equals(ref)) { code = 403; b = "cam".getBytes(); }
            else if (p.equals("/a.vl")) b = "\uFEFF#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nsub/b.vl?x=1&y=2\n".getBytes("UTF-8");
            else if (p.startsWith("/sub/b.vl?x=1&y=2")) b = "#EXTM3U\r\n#EXT-X-KEY:METHOD=NONE,URI=\"k\"\r\n#EXTINF:4,\r\n../anh\r\n#EXTINF:4,\r\n../lon\r\n#EXT-X-ENDLIST".getBytes();
            else if (p.equals("/anh")) b = cat(bmp(), video); else if (p.equals("/lon")) b = big;
            else if (p.equals("/thuong.m3u8")) b = "#EXTM3U\n#EXTINF:4,\nv.ts\n".getBytes(); else b = video;
            q.getResponseHeaders().add("Content-Type", "image/bmp");
            q.sendResponseHeaders(code, b.length == 0 ? -1 : b.length); if (b.length > 0) q.getResponseBody().write(b); q.close();
        });
        up.start();
        String U = "http://127.0.0.1:" + up.getAddress().getPort();
        Map<String, String> h = new HashMap<>(); h.put("Referer", "https://goc.test/");
        Map<String, String> jar = new HashMap<>();
        Http.jar = new Http.Jar() { public String get(String u) { return jar.get("c"); } public void set(String u, String c) { jar.put("c", c.split(";")[0]); } };

        eq(Relay.inspect(U + "/go", h), Relay.Kind.FAKE); eq(jar.get("c"), "k=1"); eq(log.get(1).contains("| k=1 |"), true);
        eq(Relay.inspect(U + "/thuong.m3u8", h), Relay.Kind.HLS); eq(Relay.inspect(U + "/a.vl", new HashMap<>()), Relay.Kind.OTHER); eq(Relay.inspect(U + "/v.ts", h), Relay.Kind.OTHER);
        Http.Head p = Http.peek(U + "/go", h); eq(p.status, 200); eq(p.url, U + "/a.vl"); eq(p.text.contains("#EXTM3U"), true); eq(Http.peek(U + "/a.vl", new HashMap<>()).status, 403);
        p = Http.peek(U + "/phim.mp4", h); eq(p.size, 3L << 20); eq(p.text.length() >= 20048 && p.text.length() <= 64 << 10, true); eq(p.text.indexOf("mvhd"), 20000);
        try { Http.open(U + "/loop", h, null); throw new AssertionError("loop"); } catch (IOException e) { n++; }
        eq(get(U + "/a.vl"), "cam");
        log.clear(); eq(new String(Http.read(Http.body(Http.open(U + "/ajax.php", h, "vlxx_server=1&id=3235&server=1")), 999)), "{\"ok\":1}"); eq(log.get(0), "POST /ajax.php vlxx_server=1&id=3235&server=1 | k=1 | XMLHttpRequest");
        eq(Relay.site("https://rr1.kho.com/a", h), "goc.test kho.com"); eq(Relay.site("http://10.0.0.1/a", new HashMap<>()), " 10.0.0.1");

        Relay r = new Relay(U + "/a.vl", h);
        String root = r.url.substring(0, r.url.indexOf('/', 8)), m = get(r.url), sub = m.trim().substring(m.trim().lastIndexOf('\n') + 1);
        eq(sub.endsWith(".m3u8"), true);
        String[] l = get(root + sub).split("\n");
        eq(Arrays.toString(Relay.within("bytes=5-", 10)), "[5, 9]"); eq(Relay.within("bytes=9-5", 10), null); eq(Relay.within("bytes=10-", 10).length, 0);
        eq(l[1].contains("URI=\"/") && l[1].endsWith(".key\""), true); eq(l[3].endsWith(".ts"), true);
        for (int i : new int[] { 3, 5 }) {
            HttpURLConnection c = Http.open(root + l[i], new HashMap<>(), null);
            eq(c.getContentType(), "video/mp2t"); eq(Arrays.equals(Http.read(c.getInputStream(), 1 << 24), video), true);
        }
        eq(Http.open(root + "/sai/0.m3u8", new HashMap<>(), null).getResponseCode(), 404);
        r.close(); try { get(r.url); throw new AssertionError("đóng"); } catch (IOException e) { n++; }

        Lan lan = new Lan("trang".getBytes(), s -> s.split("\\|"));
        String P = "http://127.0.0.1:" + Lan.PORT;
        eq(get(P + "/"), "trang"); eq(lan.pin.length(), 6);
        eq(Http.open(P + "/send", new HashMap<>(), "sai|x|auto").getResponseCode(), 403);
        eq(new String(Http.read(Http.body(Http.open(P + "/send", new HashMap<>(), lan.pin + "|https://phim/việt|sources")), 99), "UTF-8"), "Đã gửi sang tivi");
        eq(Arrays.toString(lan.take().get(0)), "[https://phim/việt, sources]"); eq(lan.take().size(), 0);
        for (int i = 0; i < 4; i++) Http.open(P + "/send", new HashMap<>(), "sai|x|auto").getResponseCode();
        Thread.sleep(100); try { Http.open(P + "/", new HashMap<>(), null); throw new AssertionError("phải đóng"); } catch (IOException e) { n++; }
        System.out.println("ok " + n); System.exit(0);
    }
}
