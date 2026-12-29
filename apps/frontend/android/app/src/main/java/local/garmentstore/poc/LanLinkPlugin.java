package local.garmentstore.poc;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayDeque;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The phone's only path to the shop PC. Trust is one exact certificate, learned from the pairing QR
 * or from a security number the user compared; there is no trust-all mode and no cleartext.
 */
@CapacitorPlugin(name = "LanLink")
public class LanLinkPlugin extends Plugin {

    private static final String KEY_ALIAS = "lan-link";
    private static final int MAX_BODY = 5 * 1024 * 1024;
    private final ExecutorService executor = Executors.newFixedThreadPool(4);

    private static final class PinTrust implements X509TrustManager {

        private final String pin;
        String seen;

        PinTrust(String pin) {
            this.pin = pin;
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            try {
                seen = hex(MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded()));
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new CertificateException(e);
            }
            // pin == null is probe(): the handshake is refused too, only the fingerprint is kept.
            if (pin == null || !pin.equals(seen)) throw new CertificateException("CERTIFICATE_NOT_TRUSTED");
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            throw new CertificateException("unused");
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }

    private static final class Reply {

        final int status;
        final String body;

        Reply(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    private interface Work {
        void run() throws Exception;
    }

    private void async(PluginCall call, Work work) {
        executor.execute(() -> {
            try {
                work.run();
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? e.toString() : e.getMessage());
            }
        });
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private static SSLContext context(PinTrust trust) throws Exception {
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(null, new TrustManager[] { trust }, null);
        return ctx;
    }

    private static void requirePrivate(String host) throws Exception {
        if (!host.matches("\\d{1,3}(\\.\\d{1,3}){3}") || !InetAddress.getByName(host).isSiteLocalAddress()) {
            throw new IllegalArgumentException("Only private network addresses are allowed");
        }
    }

    private Reply send(String host, int port, String pin, String method, String path, String body, String token, String session)
        throws Exception {
        requirePrivate(host);
        if (pin == null || !pin.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("Missing pin");
        if (!path.startsWith("/api/v1/")) throw new IllegalArgumentException("Bad path");
        HttpsURLConnection c = (HttpsURLConnection) new URL("https", host, port, path).openConnection();
        try {
            c.setSSLSocketFactory(context(new PinTrust(pin)).getSocketFactory());
            // The exact certificate is already pinned, so its name adds nothing: the PC's IP can change.
            c.setHostnameVerifier((h, s) -> true);
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(3000);
            c.setReadTimeout(10000);
            c.setUseCaches(false);
            c.setRequestMethod(method);
            if (token != null) c.setRequestProperty("Authorization", "Bearer " + token);
            if (token != null && session != null && !session.isEmpty()) c.setRequestProperty("X-Session", session);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream out = c.getOutputStream()) {
                    out.write(body.getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = c.getResponseCode();
            try (InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream()) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                for (int n; in != null && (n = in.read(chunk)) > 0;) {
                    buf.write(chunk, 0, n);
                    if (buf.size() > MAX_BODY) throw new IllegalStateException("Response too large");
                }
                return new Reply(status, buf.toString("UTF-8"));
            }
        } finally {
            c.disconnect();
        }
    }

    @PluginMethod
    public void probe(PluginCall call) {
        async(call, () -> {
            String host = call.getString("host", "");
            requirePrivate(host);
            PinTrust trust = new PinTrust(null);
            try (SSLSocket s = (SSLSocket) context(trust).getSocketFactory().createSocket()) {
                s.connect(new java.net.InetSocketAddress(host, call.getInt("port", 0)), 3000);
                s.setSoTimeout(5000);
                s.startHandshake();
            } catch (javax.net.ssl.SSLException expected) {
                if (trust.seen == null) throw expected;
            }
            call.resolve(new JSObject().put("fingerprint", trust.seen));
        });
    }

    @PluginMethod
    public void request(PluginCall call) {
        async(call, () -> {
            String host = call.getString("host");
            int port = call.getInt("port", 0);
            String pin = call.getString("fingerprint");
            String token = null;
            if (Boolean.TRUE.equals(call.getBoolean("auth", false))) {
                JSONObject saved = load();
                // The token only ever goes to the certificate it was issued by.
                if (saved == null || !saved.getString("fingerprint").equals(pin)) {
                    throw new IllegalStateException("Not paired");
                }
                token = saved.getString("token");
            }
            Reply r = send(host, port, pin, call.getString("method"), call.getString("path"), call.getString("body"), token, call.getString("session"));
            call.resolve(new JSObject().put("status", r.status).put("body", r.body));
        });
    }

    @PluginMethod
    public void redeem(PluginCall call) {
        async(call, () -> {
            String pin = call.getString("fingerprint");
            JSArray hosts = call.getArray("hosts");
            JSONObject body = new JSONObject()
                .put("requestId", call.getString("requestId"))
                .put("secret", call.getString("secret"));
            Exception last = new IllegalStateException("No address");
            for (int i = 0; i < hosts.length(); i++) {
                Reply r;
                try {
                    r = send(hosts.getString(i), call.getInt("port", 0), pin, "POST", "/api/v1/pairing/redeem", body.toString(), null, null);
                } catch (java.io.IOException e) {
                    last = e;
                    continue;
                }
                JSONObject answer = new JSONObject(r.body);
                if (r.status != 200) throw new IllegalStateException(answer.optString("message", "Pairing failed"));
                if ("approved".equals(answer.getString("state"))) {
                    save(new JSONObject()
                        .put("serverId", call.getString("serverId"))
                        .put("hosts", hosts)
                        .put("port", call.getInt("port", 0))
                        .put("fingerprint", pin)
                        .put("token", answer.getString("token")));
                }
                call.resolve(new JSObject().put("state", answer.getString("state")));
                return;
            }
            throw last;
        });
    }

    @PluginMethod
    public void connection(PluginCall call) {
        async(call, () -> {
            JSObject out = new JSObject();
            JSONObject saved = load();
            if (saved != null) {
                saved.remove("token");
                out.put("connection", saved);
            }
            call.resolve(out);
        });
    }

    @PluginMethod
    public void forget(PluginCall call) {
        prefs().edit().clear().apply();
        call.resolve();
    }

    /** Finds candidate addresses only. Whoever answers must still present the pinned certificate. */
    @PluginMethod
    public void discover(PluginCall call) {
        Handler main = new Handler(Looper.getMainLooper());
        main.post(() -> {
            NsdManager nsd = (NsdManager) getContext().getSystemService(Context.NSD_SERVICE);
            WifiManager wifi = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            WifiManager.MulticastLock lock = wifi.createMulticastLock("garment-discovery");
            lock.setReferenceCounted(false);
            JSONArray found = new JSONArray();
            ArrayDeque<NsdServiceInfo> waiting = new ArrayDeque<>();
            boolean[] resolving = { false };
            Runnable[] next = new Runnable[1];
            next[0] = () -> {
                NsdServiceInfo info = resolving[0] ? null : waiting.poll();
                if (info == null) return;
                resolving[0] = true; // older Android resolves one service at a time
                nsd.resolveService(info, new NsdManager.ResolveListener() {
                    @Override
                    public void onResolveFailed(NsdServiceInfo s, int code) {
                        main.post(this::done);
                    }

                    @Override
                    public void onServiceResolved(NsdServiceInfo s) {
                        main.post(() -> {
                            byte[] id = s.getAttributes().get("id");
                            if (id != null && s.getHost() != null) {
                                found.put(new JSObject()
                                    .put("id", new String(id, StandardCharsets.UTF_8))
                                    .put("host", s.getHost().getHostAddress())
                                    .put("port", s.getPort()));
                            }
                            done();
                        });
                    }

                    private void done() {
                        resolving[0] = false;
                        next[0].run();
                    }
                });
            };
            NsdManager.DiscoveryListener listener = new NsdManager.DiscoveryListener() {
                @Override
                public void onServiceFound(NsdServiceInfo s) {
                    main.post(() -> {
                        waiting.add(s);
                        next[0].run();
                    });
                }

                @Override
                public void onServiceLost(NsdServiceInfo s) {}

                @Override
                public void onDiscoveryStarted(String type) {}

                @Override
                public void onDiscoveryStopped(String type) {}

                @Override
                public void onStartDiscoveryFailed(String type, int code) {}

                @Override
                public void onStopDiscoveryFailed(String type, int code) {}
            };
            lock.acquire();
            nsd.discoverServices("_garmentstore._tcp", NsdManager.PROTOCOL_DNS_SD, listener);
            main.postDelayed(() -> {
                try {
                    nsd.stopServiceDiscovery(listener);
                } catch (IllegalArgumentException notStarted) {
                    // Discovery never started; report an empty list.
                }
                lock.release();
                call.resolve(new JSObject().put("services", found));
            }, Math.min(call.getInt("timeoutMs", 3000), 10000));
        });
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("lan-link", Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey existing = (SecretKey) ks.getKey(KEY_ALIAS, null);
        if (existing != null) return existing;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return g.generateKey();
    }

    private synchronized void save(JSONObject value) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] data = c.doFinal(value.toString().getBytes(StandardCharsets.UTF_8));
        boolean ok = prefs().edit()
            .putString("iv", Base64.encodeToString(c.getIV(), Base64.NO_WRAP))
            .putString("data", Base64.encodeToString(data, Base64.NO_WRAP))
            .commit();
        if (!ok) throw new IllegalStateException("Could not store pairing");
    }

    private synchronized JSONObject load() throws Exception {
        String iv = prefs().getString("iv", null);
        String data = prefs().getString("data", null);
        if (iv == null || data == null) return null;
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
        return new JSONObject(new String(c.doFinal(Base64.decode(data, Base64.NO_WRAP)), StandardCharsets.UTF_8));
    }
}
