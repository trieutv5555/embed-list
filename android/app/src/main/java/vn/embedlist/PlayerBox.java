package vn.embedlist;

import android.content.Context;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Trình phát của Android, nói chuyện với giao diện bằng đúng các sự kiện mà mpv gửi trên Windows. */
@OptIn(markerClass = UnstableApi.class)
final class PlayerBox implements Player.Listener {
    interface Done { void accept(String problem); }

    final PlayerView view;
    boolean full;

    private final MainActivity host;
    private final boolean tv;
    private final ExoPlayer player;
    private final TextView label;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Map<String, Relay.Kind> kinds = new HashMap<>();
    private Rect box;
    private Relay relay;
    private String site = "";
    private int id;
    private boolean loaded;
    private double start;
    private long lastSent = Long.MIN_VALUE;
    private JSONArray cues = new JSONArray();

    PlayerBox(MainActivity host, boolean tv) {
        this.host = host;
        this.tv = tv;
        player = new ExoPlayer.Builder(host, new DefaultRenderersFactory(host).setEnableDecoderFallback(true))
            .setSeekBackIncrementMs(10000).setSeekForwardIncrementMs(10000)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .build();
        player.addListener(this);
        view = new PlayerView(host);
        view.setPlayer(player);
        view.setBackgroundColor(Color.BLACK);
        // Trên tivi, giao diện tự vẽ thanh điều khiển ở lớp trên.
        view.setUseController(!tv);
        view.setKeepScreenOn(false);
        view.setShowBuffering(tv ? PlayerView.SHOW_BUFFERING_NEVER : PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        label = new TextView(host);
        if (!tv) {
            view.setShowNextButton(false);
            view.setShowPreviousButton(false);
            view.setFullscreenButtonClickListener(on -> host.setFull(on));
            label.setTextColor(Color.WHITE);
            label.setBackgroundColor(0x8C000000);
            label.setGravity(Gravity.CENTER);
            int p = host.px(8);
            label.setPadding(p, p / 4, p, p / 4);
            label.setVisibility(View.GONE);
            FrameLayout over = view.getOverlayFrameLayout();
            if (over != null) {
                FrameLayout.LayoutParams l = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
                l.setMargins(p * 2, 0, p * 2, p * 2);
                over.addView(label, l);
            }
        }
        view.setVisibility(View.GONE);
    }

    private void send(JSONObject o) {
        try { host.emit("mpv", o.put("id", id)); } catch (JSONException e) { /* Không xảy ra. */ }
    }

    private void property(String name, Object v) {
        send(host.json("event", "property-change", "name", name, "data", v));
    }

    /** Gọi trên luồng chính. `done` nhận null khi đã giao cho trình phát, hoặc câu báo lỗi. */
    void open(JSONObject a, Done done) {
        String url = a.optString("url");
        close();
        final int mine = id = a.optInt("id");
        start = a.optDouble("start", 0);
        Map<String, String> h = new HashMap<>();
        JSONObject given = a.optJSONObject("headers");
        if (given != null) for (java.util.Iterator<String> i = given.keys(); i.hasNext(); ) { String k = i.next(); h.put(k, given.optString(k)); }
        if (!h.containsKey("User-Agent") || h.get("User-Agent").isEmpty()) h.put("User-Agent", host.userAgent);
        String cookie = CookieManager.getInstance().getCookie(url);
        if (cookie != null) h.put("Cookie", cookie);
        host.io.execute(() -> {
            String error = null, link = url, mime = null;
            Relay r = null;
            String at = "";
            try {
                link = Http.url(url).toString();
                String path = Uri.parse(link).getPath(), low = path == null ? "" : path.toLowerCase(java.util.Locale.ROOT);
                if (low.endsWith(".mpd")) mime = MimeTypes.APPLICATION_MPD;
                else if (!low.matches(".*\\.(mp4|mkv|webm|flv|ts|mov|m4v)")) {
                    // Nhớ theo trang để các phim sau khỏi kiểm tra lại; phát lỗi thì quên đi (xem `ended`).
                    at = Relay.site(link, h);
                    Relay.Kind k;
                    synchronized (kinds) { k = kinds.get(at); }
                    if (k == null) {
                        k = Relay.inspect(link, h);
                        if (k != Relay.Kind.OTHER) synchronized (kinds) { kinds.put(at, k); }
                    }
                    if (k == Relay.Kind.FAKE) { r = new Relay(link, h); link = r.url; }
                    if (k != Relay.Kind.OTHER || low.contains(".m3u8")) mime = MimeTypes.APPLICATION_M3U8;
                }
            } catch (Exception e) {
                error = Http.explain(e);
            }
            final String problem = error, source = link, type = mime, where = at;
            final Relay via = r;
            main.post(() -> {
                if (mine != id) { if (via != null) via.close(); done.accept(null); return; }
                if (problem != null) { done.accept(problem); return; }
                relay = via;
                site = where;
                Map<String, String> send = new HashMap<>(via == null ? h : new HashMap<>());
                DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                    .setUserAgent(h.get("User-Agent")).setAllowCrossProtocolRedirects(true).setConnectTimeoutMs(15000).setReadTimeoutMs(20000);
                send.remove("User-Agent");
                http.setDefaultRequestProperties(send);
                MediaItem item = new MediaItem.Builder().setUri(source).setMimeType(type).build();
                player.setMediaSource(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(host, http)).createMediaSource(item),
                    start > 0 ? (long) (start * 1000) : C.TIME_UNSET);
                view.setKeepScreenOn(true);
                if (tv) view.setVisibility(View.VISIBLE);
                player.prepare();
                player.play();
                main.post(tick);
                done.accept(null);
            });
        });
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            main.removeCallbacks(this);
            if (id == 0) return;
            if (loaded) report(false);
            main.postDelayed(this, 250);
        }
    };

    private void report(boolean now) {
        long t = player.getCurrentPosition();
        if (now || Math.abs(t - lastSent) >= (tv ? 200 : 1000)) { lastSent = t; property("time-pos", t / 1000.0); }
        if (tv) return;
        String s = "";
        for (int i = 0; i < cues.length(); i++) {
            JSONArray c = cues.optJSONArray(i);
            if (c != null && c.optDouble(0) * 1000 <= t && t < c.optDouble(1) * 1000) s = c.optString(2);
        }
        if (!s.contentEquals(label.getText())) {
            label.setText(s);
            // Chữ to theo khung hình, cả khi toàn màn hình.
            label.setTextSize(TypedValue.COMPLEX_UNIT_PX, Math.max(host.px(13), Math.min(host.px(28), view.getHeight() * 0.055f)));
        }
        label.setVisibility(s.isEmpty() ? View.GONE : View.VISIBLE);
    }

    // ---------- Sự kiện ----------

    @Override public void onPlaybackStateChanged(int state) {
        if (id == 0) return;
        property("buffering", state == Player.STATE_BUFFERING);
        if (state == Player.STATE_READY && !loaded) {
            loaded = true;
            long d = player.getDuration();
            boolean vod = d != C.TIME_UNSET && d > 0 && !player.isCurrentMediaItemLive();
            double s = vod ? d / 1000.0 : 0;
            Format f = player.getVideoFormat();
            send(host.json("event", "file-loaded", "duration", s, "w", f == null ? 0 : f.width, "h", f == null ? 0 : f.height));
            property("seekable", vod);
            property("duration", s);
            report(true);
        }
        if (state == Player.STATE_ENDED) { report(true); ended("eof"); }
    }

    @Override public void onPlayWhenReadyChanged(boolean on, int reason) {
        if (id != 0) property("pause", !on);
        view.setKeepScreenOn(on);
    }

    @Override public void onPlayerError(PlaybackException e) {
        if (e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
            player.seekToDefaultPosition();
            player.prepare();
            return;
        }
        android.util.Log.w("EmbedList", "Lỗi phát " + e.getErrorCodeName(), e);
        ended("error");
    }

    @Override public void onTracksChanged(Tracks tracks) {
        if (id == 0) return;
        List<JSONObject> out = new ArrayList<>();
        for (Tracks.Group g : tracks.getGroups()) {
            if (g.getType() != C.TRACK_TYPE_VIDEO) continue;
            for (int i = 0; i < g.length; i++) {
                Format f = g.getTrackFormat(i);
                if (f.height > 0) out.add(host.json("h", f.height, "rate", Math.max(f.bitrate, 0)));
            }
        }
        host.emit("levels", host.json("id", id, "levels", new JSONArray(out)));
    }

    private void ended(String reason) {
        if (id == 0) return;
        if (reason.equals("error")) synchronized (kinds) { kinds.remove(site); }
        send(host.json("event", "end-file", "reason", reason));
    }

    // ---------- Lệnh ----------

    /** null: ẩn đi. Đang toàn màn hình thì chỉ nhớ lại chỗ cũ. */
    void place(Rect r) {
        box = r;
        if (full || tv) return;
        if (r == null || r.width() < 2 || r.height() < 2) { view.setVisibility(View.GONE); return; }
        FrameLayout.LayoutParams l = new FrameLayout.LayoutParams(r.width(), r.height());
        l.leftMargin = r.left;
        l.topMargin = r.top;
        view.setLayoutParams(l);
        view.setVisibility(View.VISIBLE);
        view.bringToFront();
    }

    void setFull(boolean on) {
        full = on;
        view.setFullscreenButtonState(on);
        if (on) {
            view.setLayoutParams(new FrameLayout.LayoutParams(-1, -1));
            view.setVisibility(View.VISIBLE);
            view.bringToFront();
        } else place(box);
    }

    boolean playing() { return id != 0 && loaded && player.getPlayWhenReady(); }
    void play() { player.play(); }
    void pause() { player.pause(); }
    void toggle() { if (player.getPlayWhenReady()) player.pause(); else player.play(); }
    void controller(boolean on) { view.setUseController(on && !tv); }

    void seek(double t, boolean absolute) {
        double to = absolute ? t : player.getCurrentPosition() / 1000.0 + t;
        if (Double.isNaN(to)) return;
        player.seekTo((long) (Math.max(0, to) * 1000));
    }

    /** 0 nghĩa là để trình phát tự chọn theo tốc độ mạng. */
    void quality(int h, int rate) {
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
            .setMaxVideoSize(Integer.MAX_VALUE, h > 0 ? h : Integer.MAX_VALUE).setMinVideoSize(0, h)
            .setMaxVideoBitrate(h > 0 && rate > 0 ? (int) Math.min(Integer.MAX_VALUE, rate * 1.05) : Integer.MAX_VALUE).build());
    }

    void setCues(JSONArray c) {
        cues = c == null ? new JSONArray() : c;
        if (loaded) report(false);
    }

    void close() {
        id = 0;
        site = "";
        loaded = false;
        lastSent = Long.MIN_VALUE;
        cues = new JSONArray();
        label.setText("");
        label.setVisibility(View.GONE);
        player.stop();
        player.clearMediaItems();
        view.setKeepScreenOn(false);
        if (tv) view.setVisibility(View.GONE);
        if (relay != null) { relay.close(); relay = null; }
    }

    void release() {
        close();
        player.release();
    }
}
