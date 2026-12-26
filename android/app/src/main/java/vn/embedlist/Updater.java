package vn.embedlist;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.os.Build;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Map;

/** Tự cập nhật: tải APK từ trang phát hành rồi nhờ Android cài đè. Android tự kiểm tra chữ ký, khác khoá là từ chối. */
final class Updater {
    private static final String FROM = "https://github.com/trieutv5555/embed-list/releases/download/", DONE = "vn.embedlist.UPDATE";

    private final MainActivity host;
    private BroadcastReceiver receiver;

    Updater(MainActivity host) { this.host = host; }

    /** Bản Beta có khoá và tên gói riêng, cài bản chính thức vào sẽ thành app thứ hai. */
    static boolean official(Context c) { return c.getPackageName().equals("vn.embedlist.app"); }

    /** Chạy ở luồng nền. `any`: bản chạy thử được phép lấy file từ máy chủ thử. */
    void install(String url, long size, String sha256, boolean any) throws Exception {
        if (!any && (!url.startsWith(FROM) || url.contains("..") || size > 300L << 20)) throw new IOException("Link cập nhật không hợp lệ");
        Map<String, String> h = new HashMap<>();
        h.put("User-Agent", "EmbedList");
        PackageInstaller pi = host.getPackageManager().getPackageInstaller();
        // Dọn các lần cập nhật bỏ dở để khỏi chiếm chỗ.
        for (PackageInstaller.SessionInfo s : pi.getMySessions()) try { pi.abandonSession(s.getSessionId()); } catch (RuntimeException e) { /* Đã xong. */ }
        PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(host.getPackageName());
        p.setSize(size);
        int id = pi.createSession(p);
        HttpURLConnection c = null;
        try (PackageInstaller.Session s = pi.openSession(id)) {
            c = Http.open(url, h, null);
            if (c.getResponseCode() != 200) throw new IOException("Máy chủ trả về lỗi " + c.getResponseCode());
            MessageDigest d = MessageDigest.getInstance("SHA-256");
            long done = 0, told = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = s.openWrite("app", 0, size)) {
                byte[] b = new byte[65536];
                for (int n; (n = in.read(b)) >= 0; ) {
                    out.write(b, 0, n);
                    d.update(b, 0, n);
                    done += n;
                    if (done > size) break;
                    if (done - told > 512 << 10) { told = done; host.emit("update", host.json("done", done, "total", size)); }
                }
                s.fsync(out);
            }
            StringBuilder hex = new StringBuilder();
            for (byte x : d.digest()) hex.append(String.format("%02x", x & 255));
            if (done != size || !hex.toString().equals(sha256)) throw new IOException("File tải về bị hỏng, thử lại sau");
            listen();
            Intent i = new Intent(DONE).setPackage(host.getPackageName());
            // Android điền kết quả vào Intent này nên nó phải sửa được.
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(host, id, i, flags).getIntentSender());
        } catch (Exception e) {
            try { pi.abandonSession(id); } catch (RuntimeException x) { /* Đã huỷ. */ }
            throw e;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    @SuppressLint("UnspecifiedRegisterReceiverFlag")
    @SuppressWarnings("deprecation")
    private synchronized void listen() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
                    try { host.startActivity(ask); } catch (RuntimeException e) { say("Máy này không cho cài app từ trong app. Hãy tải file APK bằng trình duyệt."); }
                } else if (st == PackageInstaller.STATUS_FAILURE_ABORTED) say("Bạn chưa đồng ý cài bản mới.");
                else if (st == PackageInstaller.STATUS_FAILURE_STORAGE) say("Máy không đủ chỗ trống để cài bản mới.");
                else if (st != PackageInstaller.STATUS_SUCCESS) say("Android không cài được: " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
            }
        };
        IntentFilter f = new IntentFilter(DONE);
        if (Build.VERSION.SDK_INT >= 33) host.registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED); else host.registerReceiver(receiver, f);
    }

    private void say(String t) { host.emit("update", host.json("error", t)); }

    synchronized void close() {
        if (receiver != null) host.unregisterReceiver(receiver);
        receiver = null;
    }
}
