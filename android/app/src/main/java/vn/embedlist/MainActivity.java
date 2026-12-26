package vn.embedlist;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.app.UiModeManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.util.Rational;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Khung của app: giao diện là trang web nằm trong app, phần này lo mạng, trình phát, remote. */
public final class MainActivity extends Activity {
    /** Tên miền Google dành riêng cho nội dung nằm trong app, không bao giờ có thật trên mạng. */
    private static final String HOME = "https://appassets.androidplatform.net/";
    private static final int PICK = 1, SAVE = 2, IMAGES = 3, CAMERA = 4;

    final ExecutorService io = Executors.newCachedThreadPool();
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    FrameLayout root;
    String userAgent = "";

    private WebView ui;
    private PlayerBox player;
    private EmbedBox embed;
    private Lan lan;
    private SharedPreferences prefs;
    private boolean tv, debug, asked, held;
    private int waiting;
    private String saving = "";
    private final Updater updater = new Updater(this);
    private PermissionRequest camera;
    private ValueCallback<Uri[]> images;

    @SuppressLint({ "SetJavaScriptEnabled", "AddJavascriptInterface" })
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        prefs = getSharedPreferences("app", MODE_PRIVATE);
        tv = isTv();
        Tls.install(this);
        Http.jar = new Http.Jar() {
            @Override public String get(String u) { return CookieManager.getInstance().getCookie(u); }
            @Override public void set(String u, String c) { CookieManager.getInstance().setCookie(u, c); }
        };

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        ui = new WebView(this);
        WebSettings s = ui.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        // Bỏ dấu hiệu "wv" để trang phim đối xử như trình duyệt thường.
        userAgent = s.getUserAgentString().replace("; wv)", ")").replaceFirst("Version/[\\d.]+ ", "");
        s.setUserAgentString(userAgent);
        // Trên tivi, video nằm dưới giao diện nên giao diện phải trong suốt được.
        ui.setBackgroundColor(tv ? Color.TRANSPARENT : 0xFF14171A);
        ui.setOverScrollMode(View.OVER_SCROLL_NEVER);
        ui.setVerticalScrollBarEnabled(false);
        ui.setHorizontalScrollBarEnabled(false);
        ui.addJavascriptInterface(new Bridge(), "AndroidNative");
        ui.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return local(r.getUrl()); }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !r.getUrl().toString().startsWith(HOME); }

            @Override public void onPageFinished(WebView v, String u) {
                String js = debug ? getIntent().getStringExtra("smoke") : null;
                // Kịch bản của tests/android, chỉ có trong bản chạy thử.
                if (js != null) v.evaluateJavascript(asset(js), null);
            }

            // Android có thể tắt tiến trình giao diện khi thiếu bộ nhớ.
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
        });
        ui.setWebChromeClient(new WebChromeClient() {
            // Chỉ giao diện của app mở được camera; trang phim chạy ở WebView khác, không có quyền này.
            @Override public void onPermissionRequest(PermissionRequest r) {
                boolean video = java.util.Arrays.asList(r.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
                if (!video || !HOME.startsWith(r.getOrigin().toString())) { r.deny(); return; }
                if (checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) { r.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE }); return; }
                if (camera != null) camera.deny();
                camera = r;
                requestPermissions(new String[] { android.Manifest.permission.CAMERA }, CAMERA);
            }

            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
                if (images != null) images.onReceiveValue(null);
                images = done;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), IMAGES);
                } catch (RuntimeException e) {
                    images = null;
                    return false;
                }
                return true;
            }

            @Override public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i("EmbedList", m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }
        });
        if (debug) WebView.setWebContentsDebuggingEnabled(true);

        player = new PlayerBox(this, tv);
        embed = new EmbedBox(this, tv);
        String up = debug ? getIntent().getStringExtra("update") : null;
        if (up != null) {
            String[] u = up.split(",");
            io.execute(() -> { try { updater.install(u[0], Long.parseLong(u[1]), u[2], true); } catch (Exception e) { Log.i("EmbedList", "SMOKE HỎNG cập nhật: " + e); } });
        }
        root.addView(player.view, new FrameLayout.LayoutParams(-1, -1));
        root.addView(ui, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        if (tv) immersive(true);
        ui.requestFocus();
        ui.loadUrl(HOME + (tv ? "tv/" : "ui/") + "index.html");
    }

    private boolean isTv() {
        String want = debug ? getIntent().getStringExtra("ui") : null;
        if (want == null) want = prefs.getString("ui", "");
        if (!want.isEmpty()) return want.equals("tv");
        UiModeManager m = (UiModeManager) getSystemService(UI_MODE_SERVICE);
        PackageManager p = getPackageManager();
        return m != null && m.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION
            || p.hasSystemFeature(PackageManager.FEATURE_LEANBACK) || !p.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN);
    }

    private void switchUi(boolean toTv) {
        prefs.edit().putString("ui", toTv ? "tv" : "phone").apply();
        recreate();
    }

    // ---------- Tiện ích ----------

    int px(float dp) { return Math.round(dp * getResources().getDisplayMetrics().density); }

    /** Khung tính theo đơn vị của trang, null khi giao diện muốn ẩn. */
    Rect rect(JSONObject b) {
        if (b == null) return null;
        int x = px((float) b.optDouble("x")), y = px((float) b.optDouble("y"));
        return new Rect(x, y, x + px((float) b.optDouble("w")), y + px((float) b.optDouble("h")));
    }

    JSONObject json(Object... kv) {
        JSONObject o = new JSONObject();
        try { for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]); } catch (JSONException e) { throw new IllegalArgumentException(e); }
        return o;
    }

    private static String js(Object v) {
        // Hai ký tự này làm hỏng chuỗi JavaScript trên WebView cũ.
        String s = v == null ? "null" : v instanceof String ? JSONObject.quote((String) v) : v.toString();
        return s.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    /** Gửi sự kiện sang giao diện, gọi từ luồng nào cũng được. */
    void emit(String name, JSONObject payload) {
        String code = "window.__native&&__native(\"" + name + "\"," + js(payload) + ")";
        runOnUiThread(() -> { if (ui != null) ui.evaluateJavascript(code, null); });
    }

    String asset(String name) {
        try (InputStream in = getAssets().open(name)) {
            return new String(Http.read(in, 8 << 20), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return "";
        }
    }

    /** File giao diện nằm trong app, và ảnh bìa tải hộ kèm Referer cho giao diện tivi. */
    private WebResourceResponse local(Uri u) {
        if (!u.toString().startsWith(HOME)) return null;
        String p = u.getPath() == null ? "" : u.getPath().substring(1);
        Map<String, String> h = new HashMap<>();
        try {
            if (p.startsWith("tv/img/")) {
                JSONObject a = new JSONObject(new String(Base64.decode(p.substring(7), Base64.URL_SAFE), StandardCharsets.UTF_8));
                HttpURLConnection c = Http.open(a.optString("u"), headers(a.optString("r"), a.optString("a"), "image/*"), null);
                if (c.getResponseCode() == 200) {
                    h.put("Cache-Control", "max-age=604800");
                    String type = c.getContentType() == null ? "image/jpeg" : c.getContentType().split(";")[0].trim();
                    return new WebResourceResponse(type, null, 200, "OK", h, c.getInputStream());
                }
            } else {
                String ext = p.substring(p.lastIndexOf('.') + 1);
                String type = ext.equals("html") ? "text/html" : ext.equals("js") ? "text/javascript" : ext.equals("css") ? "text/css" : "application/octet-stream";
                return new WebResourceResponse(type, "utf-8", 200, "OK", h, getAssets().open(p));
            }
        } catch (IOException | JSONException | RuntimeException e) { /* Không có thì trả về 404. */ }
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", h, new ByteArrayInputStream(new byte[0]));
    }

    private Map<String, String> headers(String referer, String ua, String accept) {
        Map<String, String> h = new HashMap<>();
        h.put("Accept", accept);
        h.put("Referer", referer);
        h.put("User-Agent", ua.isEmpty() ? userAgent : ua);
        return h;
    }

    // ---------- Lệnh từ giao diện ----------

    private final class Bridge {
        @JavascriptInterface public void post(int id, String s) {
            // Lệnh cho trình phát và lệnh ghi file phải giữ đúng thứ tự gửi; chỉ phần tải mạng mới chạy song song.
            try {
                JSONObject o = new JSONObject(s), args = o.optJSONObject("args"), a = args == null ? new JSONObject() : args;
                String cmd = o.getString("cmd");
                if (cmd.equals("http") || cmd.equals("poster") || cmd.equals("update_install")) io.execute(() -> guard(id, cmd, a));
                else if (cmd.equals("load") || cmd.equals("save") || cmd.startsWith("lan_")) disk.execute(() -> guard(id, cmd, a));
                else guard(id, cmd, a);
            } catch (JSONException | RuntimeException e) {
                reply(id, false, Http.explain(e));
            }
        }
    }

    private void guard(int id, String cmd, JSONObject a) {
        try { run(id, cmd, a); } catch (Throwable e) { reply(id, false, Http.explain(e)); }
    }

    private void reply(int id, boolean ok, Object v) {
        String code = "window.__reply(" + id + "," + ok + "," + js(v) + ")";
        runOnUiThread(() -> { if (ui != null) ui.evaluateJavascript(code, null); });
    }

    private void onMain(int id, Runnable f) {
        runOnUiThread(() -> {
            try { f.run(); reply(id, true, null); } catch (RuntimeException e) { reply(id, false, Http.explain(e)); }
        });
    }

    private void run(int id, String cmd, JSONObject a) throws Exception {
        switch (cmd) {
            case "load": reply(id, true, load()); break;
            case "save": save(a.optString("text")); reply(id, true, null); break;
            case "http": reply(id, true, http(a)); break;
            case "peek": reply(id, true, peek(a)); break;
            case "poster": reply(id, true, poster(a)); break;
            case "pick": runOnUiThread(() -> pick(id)); break;
            case "share": runOnUiThread(() -> create(id, a.optString("name", "embed-list.m3u"), a.optString("text"))); break;
            case "embed_open": onMain(id, () -> embed.open(a)); break;
            case "embed_place": onMain(id, () -> embed.place(rect(a.optJSONObject("bounds")))); break;
            case "embed_close": onMain(id, () -> embed.close()); break;
            case "player_open": runOnUiThread(() -> player.open(a, e -> reply(id, e == null, e))); break;
            case "player_place": onMain(id, () -> player.place(rect(a.optJSONObject("bounds")))); break;
            case "player_close": onMain(id, () -> { if (player.full) setFull(false); player.close(); }); break;
            case "player_toggle": onMain(id, () -> player.toggle()); break;
            case "player_play": onMain(id, () -> player.play()); break;
            case "player_pause": onMain(id, () -> player.pause()); break;
            case "player_seek": onMain(id, () -> player.seek(a.optDouble("t"), a.optBoolean("absolute"))); break;
            case "player_quality": onMain(id, () -> player.quality(a.optInt("h"), a.optInt("rate"))); break;
            case "player_subs": onMain(id, () -> player.setCues(a.optJSONArray("cues"))); break;
            case "keyboard": onMain(id, () -> { ui.requestFocus(); ((InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).showSoftInput(ui, 0); }); break;
            case "switch_ui": onMain(id, () -> switchUi(!tv)); break;
            case "exit": onMain(id, this::askExit); break;
            case "app_info": {
                boolean can = debug || Updater.official(this);
                reply(id, true, json("version", getPackageManager().getPackageInfo(getPackageName(), 0).versionName, "kind", can ? "apk" : "", "note", can ? "" : "Bản thử (Beta) không tự cập nhật."));
                break;
            }
            case "update_install": updater.install(a.optString("url"), a.optLong("size"), a.optString("sha256"), debug); reply(id, true, null); break;
            case "lan_open": reply(id, true, lanOpen()); break;
            case "lan_poll": reply(id, true, lanPoll()); break;
            case "lan_close": lanClose(); reply(id, true, null); break;
            default: reply(id, false, "Không có lệnh " + cmd);
        }
    }

    private JSONObject http(JSONObject a) throws Exception {
        String accept = a.optString("accept", "*/*"), form = a.optString("body");
        HttpURLConnection c = Http.open(a.optString("url"), headers(a.optString("referer"), a.optString("userAgent"), accept), form.isEmpty() ? null : form);
        try {
            String text = a.optBoolean("probe") ? "" : new String(Http.read(Http.body(c), 20 << 20), StandardCharsets.UTF_8);
            return json("status", c.getResponseCode(), "url", c.getURL().toString(), "text", text);
        } finally {
            c.disconnect();
        }
    }

    /** Phần đầu của một link, mỗi byte một ký tự, để bộ tìm link biết nó là gì. */
    private JSONObject peek(JSONObject a) throws Exception {
        Map<String, String> h = headers(a.optString("referer"), a.optString("userAgent"), "*/*");
        h.put("Origin", a.optString("origin"));
        Http.Head r = Http.peek(a.optString("url"), h);
        return json("status", r.status, "type", r.type, "size", r.size, "url", r.url, "head", r.text);
    }

    private final Object file = new Object();

    private String load() throws IOException {
        synchronized (file) {
            File f = new File(getFilesDir(), "library.json");
            if (!f.exists()) return null;
            try (InputStream in = new FileInputStream(f)) { return new String(Http.read(in, 64 << 20), StandardCharsets.UTF_8); }
        }
    }

    private void save(String text) throws IOException {
        synchronized (file) {
            File f = new File(getFilesDir(), "library.json"), t = new File(getFilesDir(), "library.tmp");
            try (FileOutputStream out = new FileOutputStream(t)) { out.write(text.getBytes(StandardCharsets.UTF_8)); out.getFD().sync(); }
            if (!t.renameTo(f)) throw new IOException("Không ghi được danh sách");
        }
    }

    /** Ảnh nhỏ dạng RGBA mã hoá base64. Android tự dọn thư mục cache khi thiếu chỗ. */
    private String poster(JSONObject a) throws Exception {
        int w = Math.max(1, Math.min(600, a.optInt("w"))), h = Math.max(1, Math.min(900, a.optInt("h")));
        String url = a.optString("url");
        long k = 0xcbf29ce484222325L;
        for (byte x : (w + "x" + h + " " + url).getBytes(StandardCharsets.UTF_8)) k = (k ^ (x & 255)) * 0x100000001b3L;
        File dir = new File(getCacheDir(), "posters"), f = new File(dir, Long.toHexString(k));
        if (f.length() == (long) w * h * 4) try (InputStream in = new FileInputStream(f)) { return Base64.encodeToString(Http.read(in, w * h * 4), Base64.NO_WRAP); }
        HttpURLConnection c = Http.open(url, headers(a.optString("referer"), a.optString("userAgent"), "image/*"), null);
        byte[] raw;
        try {
            if (c.getResponseCode() != 200) throw new IOException("Ảnh không tải được");
            raw = Http.read(c.getInputStream(), 20 << 20);
        } finally {
            c.disconnect();
        }
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
        o.inSampleSize = 1;
        // Giải nén thẳng ra cỡ nhỏ, không giữ ảnh gốc trong bộ nhớ.
        while (o.outWidth / (o.inSampleSize * 2) >= w && o.outHeight / (o.inSampleSize * 2) >= h) o.inSampleSize *= 2;
        o.inJustDecodeBounds = false;
        Bitmap src = BitmapFactory.decodeByteArray(raw, 0, raw.length, o);
        if (src == null) throw new IOException("Ảnh không đọc được");
        Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        float z = Math.max((float) w / src.getWidth(), (float) h / src.getHeight()), iw = src.getWidth() * z, ih = src.getHeight() * z;
        new Canvas(out).drawBitmap(src, null, new RectF((w - iw) / 2, (h - ih) / 2, (w + iw) / 2, (h + ih) / 2), new Paint(Paint.FILTER_BITMAP_FLAG));
        ByteBuffer b = ByteBuffer.allocate(w * h * 4);
        out.copyPixelsToBuffer(b);
        src.recycle();
        out.recycle();
        if (dir.isDirectory() || dir.mkdirs()) try (OutputStream to = new FileOutputStream(f)) { to.write(b.array()); } catch (IOException e) { /* Chỉ là bộ nhớ đệm. */ }
        return Base64.encodeToString(b.array(), Base64.NO_WRAP);
    }

    // ---------- Nhập từ máy khác ----------

    private synchronized JSONObject lanOpen() throws IOException {
        lanClose();
        String ip = Lan.address();
        lan = new Lan(asset("lan.html").getBytes(StandardCharsets.UTF_8), s -> {
            JSONObject o = new JSONObject(s);
            return new String[] { o.optString("pin"), o.optString("text"), "sources".equals(o.optString("as")) ? "sources" : "auto" };
        });
        return json("ip", ip, "port", Lan.PORT, "pin", lan.pin);
    }

    private synchronized JSONObject lanPoll() {
        JSONArray got = new JSONArray();
        if (lan != null) for (String[] x : lan.take()) got.put(json("text", x[0], "as", x[1]));
        return json("got", got);
    }

    private synchronized void lanClose() {
        if (lan != null) lan.close();
        lan = null;
    }

    // ---------- Nhập và xuất file ----------

    private void pick(int id) {
        if (waiting != 0) reply(waiting, true, null);
        waiting = id;
        try {
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK);
        } catch (RuntimeException e) {
            waiting = 0;
            reply(id, false, "Máy này không có trình chọn file");
        }
    }

    private void create(int id, String name, String text) {
        if (waiting != 0) reply(waiting, true, null);
        waiting = id;
        saving = text;
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name), SAVE);
        } catch (RuntimeException e) {
            waiting = 0;
            reply(id, false, "Máy này không có trình lưu file");
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        PermissionRequest r = camera;
        if (code != CAMERA || r == null) return;
        camera = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) r.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE }); else r.deny();
    }

    private static Uri[] uris(Intent data) {
        if (data == null) return null;
        if (data.getClipData() == null) return data.getData() == null ? null : new Uri[] { data.getData() };
        Uri[] r = new Uri[data.getClipData().getItemCount()];
        for (int i = 0; i < r.length; i++) r[i] = data.getClipData().getItemAt(i).getUri();
        return r;
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code == IMAGES) {
            if (images != null) images.onReceiveValue(result == RESULT_OK ? uris(data) : null);
            images = null;
            return;
        }
        int id = waiting;
        if (id == 0) return;
        waiting = 0;
        Uri u = result == RESULT_OK && data != null ? data.getData() : null;
        String text = saving;
        saving = "";
        io.execute(() -> {
            try {
                if (code == PICK) {
                    if (u == null) { reply(id, true, null); return; }
                    try (InputStream in = getContentResolver().openInputStream(u)) { reply(id, true, new String(Http.read(in, 20 << 20), StandardCharsets.UTF_8)); }
                } else {
                    if (u != null) try (OutputStream out = getContentResolver().openOutputStream(u)) { out.write(text.getBytes(StandardCharsets.UTF_8)); }
                    reply(id, true, u != null);
                }
            } catch (Exception e) {
                reply(id, false, Http.explain(e));
            }
        });
    }

    // ---------- Màn hình ----------

    void setFull(boolean on) {
        if (tv || player.full == on) return;
        player.setFull(on);
        immersive(on);
        setRequestedOrientation(on ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }

    @SuppressWarnings("deprecation")
    void immersive(boolean on) {
        root.setSystemUiVisibility(on || tv ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION : 0);
    }

    @Override public void onWindowFocusChanged(boolean on) {
        super.onWindowFocusChanged(on);
        if (on && (tv || player.full)) immersive(true);
    }

    /** Rời app khi đang xem trên điện thoại: thu video thành khung nhỏ. */
    @Override protected void onUserLeaveHint() {
        if (tv || Build.VERSION.SDK_INT < 26 || !player.playing() || player.view.getVisibility() != View.VISIBLE
            || !getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return;
        try { enterPictureInPictureMode(new PictureInPictureParams.Builder().setAspectRatio(new Rational(16, 9)).build()); } catch (RuntimeException e) { /* Người dùng đã tắt quyền này. */ }
    }

    private boolean pipFull;

    @Override public void onPictureInPictureModeChanged(boolean on, Configuration c) {
        super.onPictureInPictureModeChanged(on, c);
        player.controller(!on);
        if (on) { pipFull = player.full; if (!pipFull) player.setFull(true); }
        else if (!pipFull) player.setFull(false);
    }

    @Override protected void onStop() {
        super.onStop();
        player.pause();
        ui.onPause();
        embed.pause(true);
        CookieManager.getInstance().flush();
    }

    @Override protected void onStart() {
        super.onStart();
        ui.onResume();
        embed.pause(false);
    }

    @Override protected void onDestroy() {
        embed.close();
        player.release();
        lanClose();
        io.shutdownNow();
        disk.shutdown();
        WebView w = ui;
        ui = null;
        root.removeView(w);
        w.destroy();
        if (exit != null) exit.dismiss();
        updater.close();
        super.onDestroy();
    }

    // ---------- Phím ----------

    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (embed.leaveFull()) return;
        if (player.full) { setFull(false); return; }
        ui.evaluateJavascript("window.__back?__back():false", v -> { if (!"true".equals(v)) askExit(); });
    }

    private AlertDialog exit;

    /** Hỏi trước khi đóng app. Bấm Back trong hộp này là ở lại. */
    private void askExit() {
        if (isFinishing() || (exit != null && exit.isShowing())) return;
        exit = new AlertDialog.Builder(this).setMessage("Đóng Embed List?")
            .setPositiveButton("Đóng app", (x, y) -> finish())
            .setNegativeButton("Ở lại", null).show();
        // Remote: bấm OK là đóng luôn, khỏi phải dò nút.
        if (tv) exit.getButton(AlertDialog.BUTTON_POSITIVE).requestFocus();
    }

    /** Phím của remote đổi sang mã phím mà giao diện tivi đang dùng. */
    private static int code(int k) {
        switch (k) {
            case KeyEvent.KEYCODE_DPAD_LEFT: return 37;
            case KeyEvent.KEYCODE_DPAD_UP: return 38;
            case KeyEvent.KEYCODE_DPAD_RIGHT: return 39;
            case KeyEvent.KEYCODE_DPAD_DOWN: return 40;
            case KeyEvent.KEYCODE_BACK: case KeyEvent.KEYCODE_BUTTON_B: return 461;
            case KeyEvent.KEYCODE_MEDIA_PLAY: return 415;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: return 19;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return 179;
            case KeyEvent.KEYCODE_MEDIA_STOP: return 413;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return 417;
            case KeyEvent.KEYCODE_MEDIA_REWIND: return 412;
            case KeyEvent.KEYCODE_CHANNEL_UP: case KeyEvent.KEYCODE_PAGE_UP: case KeyEvent.KEYCODE_MEDIA_NEXT: return 33;
            case KeyEvent.KEYCODE_CHANNEL_DOWN: case KeyEvent.KEYCODE_PAGE_DOWN: case KeyEvent.KEYCODE_MEDIA_PREVIOUS: return 34;
            case KeyEvent.KEYCODE_PROG_RED: return 403;
            case KeyEvent.KEYCODE_PROG_GREEN: case KeyEvent.KEYCODE_INFO: return 404;
            case KeyEvent.KEYCODE_PROG_YELLOW: return 405;
            case KeyEvent.KEYCODE_PROG_BLUE: case KeyEvent.KEYCODE_MENU: return 406;
            default: return 0;
        }
    }

    private static boolean ok(int k) { return k == KeyEvent.KEYCODE_DPAD_CENTER || k == KeyEvent.KEYCODE_ENTER || k == KeyEvent.KEYCODE_NUMPAD_ENTER || k == KeyEvent.KEYCODE_BUTTON_A; }

    private void press(int code, boolean repeat) { ui.evaluateJavascript("window.__key&&__key(" + code + "," + repeat + ")", null); }

    @Override public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
        if (!tv) {
            if (down && !asked && k >= KeyEvent.KEYCODE_DPAD_UP && k <= KeyEvent.KEYCODE_DPAD_CENTER) askTv(e);
            return super.dispatchKeyEvent(e);
        }
        if (embed.visible() && embed.key(e)) return true;
        if (ok(k)) {
            // Bấm thả là chọn, giữ lâu là nút đỏ vì nhiều remote Android không có nút màu.
            if (down && e.getRepeatCount() == 0) held = false;
            else if (down && !held && e.getRepeatCount() >= 8) { held = true; press(403, false); }
            else if (!down && !held) press(13, false);
            return true;
        }
        int c = code(k);
        if (c == 0) return super.dispatchKeyEvent(e);
        if (down) press(c, e.getRepeatCount() > 0);
        return true;
    }

    /** Hộp tivi rẻ tiền hay tự nhận là máy tính bảng: thấy bấm bằng remote thì hỏi một lần. */
    private void askTv(KeyEvent e) {
        InputDevice d = e.getDevice();
        if (d != null && d.getKeyboardType() == InputDevice.KEYBOARD_TYPE_ALPHABETIC && !d.isVirtual()) return;
        asked = true;
        if (prefs.contains("ui")) return;
        new AlertDialog.Builder(this).setMessage("Bạn đang dùng remote? Giao diện tivi sẽ dễ bấm hơn.")
            .setPositiveButton("Dùng giao diện tivi", (x, y) -> switchUi(true))
            .setNegativeButton("Giữ nguyên", (x, y) -> prefs.edit().putString("ui", "phone").apply()).show();
    }
}
