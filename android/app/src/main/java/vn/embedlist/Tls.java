package vn.embedlist;

import android.content.Context;
import android.os.Build;
import java.io.InputStream;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.util.Collections;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;

/** Android 7.1 trở xuống có bộ chứng chỉ gốc cũ, nhiều trang https mới sẽ báo lỗi. Bổ sung thêm gốc, vẫn kiểm tra đầy đủ. */
final class Tls {
    private Tls() {}

    static void install(Context c) {
        if (Build.VERSION.SDK_INT > 25) return;
        try {
            KeyStore all = KeyStore.getInstance(KeyStore.getDefaultType()), system = KeyStore.getInstance("AndroidCAStore");
            all.load(null, null);
            system.load(null, null);
            for (String a : Collections.list(system.aliases())) all.setCertificateEntry(a, system.getCertificate(a));
            try (InputStream in = c.getAssets().open("ca.pem")) {
                int n = 0;
                for (Certificate x : CertificateFactory.getInstance("X.509").generateCertificates(in)) all.setCertificateEntry("app-" + n++, x);
            }
            TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            f.init(all);
            SSLContext s = SSLContext.getInstance("TLS");
            s.init(null, f.getTrustManagers(), null);
            HttpsURLConnection.setDefaultSSLSocketFactory(s.getSocketFactory());
        } catch (Exception e) {
            android.util.Log.w("EmbedList", "Không bổ sung được chứng chỉ", e);
        }
    }
}
