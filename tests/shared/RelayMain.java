package vn.embedlist;

/** Mở trạm Android để tests/shared/relay.test.mjs thử từ bên ngoài. */
public class RelayMain {
    public static void main(String[] x) throws Exception {
        System.setProperty("sun.net.http.allowRestrictedHeaders", "true");
        java.util.Map<String, String> h = new java.util.HashMap<>();
        h.put("Referer", System.getenv("RELAY_REFERER"));
        System.out.println("RELAY " + new Relay(System.getenv("RELAY_URL"), h).url);
        Thread.sleep(Long.MAX_VALUE);
    }
}
