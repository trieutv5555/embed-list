package vn.embedlist;

import android.annotation.SuppressLint;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** Mở trang embed và báo về các link mà trang tải. */
final class EmbedBox {
    private final MainActivity host;
    private final boolean tv;
    private final Handler main = new Handler(Looper.getMainLooper());
    private FrameLayout box;
    private WebView web;
    private Cursor cursor;
    private View custom;
    private WebChromeClient.CustomViewCallback customDone;
    private int id;
    private boolean hidden;

    EmbedBox(MainActivity host, boolean tv) {
        this.host = host;
        this.tv = tv;
    }

    boolean visible() { return web != null && !hidden; }

    @SuppressLint("SetJavaScriptEnabled")
    void open(JSONObject a) {
        close();
        final int mine = id = a.optInt("id");
        hidden = a.optBoolean("hidden");
        String url = a.optString("url"), referer = a.optString("referer");
        Set<String> ads = new HashSet<>();
        JSONArray list = a.optJSONArray("ads");
        if (list != null) for (int i = 0; i < list.length(); i++) ads.add(list.optString(i));

        box = new FrameLayout(host);
        box.setBackgroundColor(Color.BLACK);
        web = new WebView(host);
        web.setBackgroundColor(Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        // Phải bật nhiều cửa sổ rồi từ chối ở onCreateWindow thì cửa sổ quảng cáo mới bị chặn hẳn.
        s.setSupportMultipleWindows(true);
        s.setUserAgentString(a.optString("userAgent").isEmpty() ? host.userAgent : a.optString("userAgent"));
        final String ua = s.getUserAgentString();
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setDownloadListener((u, x, d, m, n) -> { });
        String auto = host.asset("autoplay.js");
        boolean early = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
        if (early) WebViewCompat.addDocumentStartJavaScript(web, auto, Collections.singleton("*"));
        if (hidden && WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO)) WebViewCompat.setAudioMuted(web, true);

        final Set<String> hosts = new HashSet<>();
        final boolean[] loaded = { false };
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                String link = u.toString(), h = u.getHost();
                if (!Http.isWeb(link) || h == null) return null;
                for (String p = h; ; p = p.substring(p.indexOf('.') + 1)) {
                    if (ads.contains(p)) return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
                    if (p.indexOf('.') < 0) break;
                }
                if (!"GET".equalsIgnoreCase(r.getMethod())) return null;
                Map<String, String> q = r.getRequestHeaders();
                String ref = pick(q, "Referer"), origin = pick(q, "Origin");
                String accept = pick(q, "Accept");
                String kind = r.isForMainFrame() || accept.contains("text/html") ? "doc" : accept.startsWith("image/") ? "img" : "xhr";
                if (!"img".equals(kind)) host.emit("request", host.json("id", mine, "url", link, "kind", kind, "type", "", "status", 0, "referer", ref, "origin", origin, "ua", ua));
                return null;
            }

            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (!r.isForMainFrame()) return !Http.isWeb(r.getUrl().toString()) && !"about".equals(r.getUrl().getScheme());
                // Không mở chợ ứng dụng hay app khác.
                if (!Http.isWeb(r.getUrl().toString())) return true;
                String h = r.getUrl().getHost();
                // Trang đã tải xong mà còn nhảy sang tên miền khác thường là quảng cáo.
                if (loaded[0] && !hosts.contains(h)) return true;
                hosts.add(h);
                return false;
            }

            @Override public void onPageStarted(WebView v, String u, Bitmap icon) {
                String h = Uri.parse(u).getHost();
                if (h != null && !loaded[0]) hosts.add(h);
            }

            @Override public void onPageFinished(WebView v, String u) {
                if (!early) v.evaluateJavascript(auto, null);
                if (!loaded[0]) {
                    loaded[0] = true;
                    host.emit("embed-loaded", host.json("id", mine));
                    // Nhiều trang phải bấm vào giữa khung mới tạo trình phát. Lần đầu hay bị quảng cáo ăn mất.
                    if (hidden) for (int ms : new int[] { 2500, 5000 }) main.postDelayed(() -> { if (mine == id && hidden && web != null) tap(web.getWidth() / 2f, web.getHeight() / 2f); }, ms);
                }
            }

            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame() && !loaded[0]) host.emit("embed-error", host.json("id", mine, "message", String.valueOf(e.getDescription())));
            }

            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                if (mine == id) { close(); host.emit("embed-error", host.json("id", mine, "message", "Trang dùng quá nhiều bộ nhớ")); }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean gesture, Message m) { return false; }

            @Override public void onShowCustomView(View v, CustomViewCallback c) {
                if (custom != null) { c.onCustomViewHidden(); return; }
                custom = v;
                customDone = c;
                v.setBackgroundColor(Color.BLACK);
                host.root.addView(v, new FrameLayout.LayoutParams(-1, -1));
                if (cursor != null) { box.removeView(cursor); host.root.addView(cursor, new FrameLayout.LayoutParams(-1, -1)); }
                host.immersive(true);
            }

            @Override public void onHideCustomView() { leaveFull(); }

            @Override public Bitmap getDefaultVideoPoster() { return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888); }
        });

        box.addView(web, new FrameLayout.LayoutParams(-1, -1));
        // Nằm dưới giao diện khi dò ngầm: vẫn được coi là đang hiển thị nên trang không bị tạm dừng.
        host.root.addView(box, 0, new FrameLayout.LayoutParams(-1, -1));
        if (!hidden) reveal(host.rect(a.optJSONObject("bounds")));
        Map<String, String> h = new HashMap<>();
        if (!referer.isEmpty()) h.put("Referer", referer);
        web.loadUrl(url, h);
    }

    private static String pick(Map<String, String> q, String name) {
        for (Map.Entry<String, String> e : q.entrySet()) if (name.equalsIgnoreCase(e.getKey())) return e.getValue();
        return "";
    }

    /** Điện thoại: đặt vào khung của giao diện, null là đưa xuống dưới. Tivi: luôn toàn màn hình kèm con trỏ. */
    void place(Rect r) {
        if (web == null) return;
        if (r == null) {
            hidden = true;
            host.root.removeView(box);
            host.root.addView(box, 0, new FrameLayout.LayoutParams(-1, -1));
        } else reveal(r);
    }

    private void reveal(Rect r) {
        hidden = false;
        FrameLayout.LayoutParams l = new FrameLayout.LayoutParams(-1, -1);
        if (!tv && r != null) {
            l = new FrameLayout.LayoutParams(r.width(), r.height());
            l.leftMargin = r.left;
            l.topMargin = r.top;
        }
        box.setLayoutParams(l);
        box.bringToFront();
        if (WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO)) WebViewCompat.setAudioMuted(web, false);
        if (tv && cursor == null) {
            cursor = new Cursor();
            box.addView(cursor, new FrameLayout.LayoutParams(-1, -1));
        }
    }

    boolean leaveFull() {
        if (custom == null) return false;
        host.root.removeView(custom);
        if (cursor != null) { host.root.removeView(cursor); box.addView(cursor, new FrameLayout.LayoutParams(-1, -1)); }
        custom = null;
        if (customDone != null) customDone.onCustomViewHidden();
        customDone = null;
        host.immersive(false);
        return true;
    }

    void close() {
        id = 0;
        main.removeCallbacksAndMessages(null);
        if (web == null) return;
        leaveFull();
        WebView w = web;
        web = null;
        cursor = null;
        host.root.removeView(box);
        box.removeAllViews();
        w.stopLoading();
        w.loadUrl("about:blank");
        w.destroy();
    }

    void pause(boolean on) {
        if (web != null) { if (on) web.onPause(); else web.onResume(); }
    }

    // ---------- Con trỏ cho remote ----------

    private void tap(float x, float y) {
        View to = custom != null ? custom : web;
        if (to == null) return;
        long t = SystemClock.uptimeMillis();
        touch(to, t, t, MotionEvent.ACTION_DOWN, x, y);
        main.postDelayed(() -> { if (to == custom || to == web) touch(to, t, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, x, y); }, 70);
    }

    private static void touch(View v, long down, long at, int action, float x, float y) {
        MotionEvent e = MotionEvent.obtain(down, at, action, x, y, 0);
        e.setSource(android.view.InputDevice.SOURCE_TOUCHSCREEN);
        v.dispatchTouchEvent(e);
        e.recycle();
    }

    /** Trả về true nếu đã dùng phím này. */
    boolean key(KeyEvent e) {
        if (cursor == null || web == null) return false;
        boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_DPAD_LEFT: if (down) cursor.move(-1, 0, e.getRepeatCount()); return true;
            case KeyEvent.KEYCODE_DPAD_RIGHT: if (down) cursor.move(1, 0, e.getRepeatCount()); return true;
            case KeyEvent.KEYCODE_DPAD_UP: if (down) cursor.move(0, -1, e.getRepeatCount()); return true;
            case KeyEvent.KEYCODE_DPAD_DOWN: if (down) cursor.move(0, 1, e.getRepeatCount()); return true;
            case KeyEvent.KEYCODE_DPAD_CENTER: case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_BUTTON_A:
                if (down && e.getRepeatCount() == 0) tap(cursor.x, cursor.y);
                return true;
            case KeyEvent.KEYCODE_BACK: case KeyEvent.KEYCODE_BUTTON_B:
                if (!down && !leaveFull()) { int was = id; close(); host.emit("embed-closed", host.json("id", was)); }
                return true;
            default: return false;
        }
    }

    private final class Cursor extends View {
        float x = -1, y = -1;
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG), ring = new Paint(Paint.ANTI_ALIAS_FLAG);

        Cursor() {
            super(host);
            fill.setColor(0xCCFFFFFF);
            ring.setColor(0xFF3FB39A);
            ring.setStyle(Paint.Style.STROKE);
            ring.setStrokeWidth(host.px(2));
        }

        @Override protected void onSizeChanged(int w, int h, int ow, int oh) { x = w / 2f; y = h / 2f; }

        @Override protected void onDraw(Canvas c) {
            c.drawCircle(x, y, host.px(6), fill);
            c.drawCircle(x, y, host.px(9), ring);
        }

        /** Giữ nút thì nhanh dần; chạm mép trên hoặc dưới thì cuộn trang. */
        void move(int dx, int dy, int held) {
            float step = host.px(Math.min(10 + held * 3, 44));
            x = Math.max(0, Math.min(getWidth(), x + dx * step));
            float to = y + dy * step;
            if (custom == null && (to < 0 || to > getHeight())) web.scrollBy(0, (int) (dy * step * 2));
            y = Math.max(0, Math.min(getHeight(), to));
            invalidate();
        }
    }
}
