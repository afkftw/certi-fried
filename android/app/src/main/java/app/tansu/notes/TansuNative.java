package app.tansu.notes;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.text.SimpleDateFormat;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.internal.tls.OkHostnameVerifier;

/** WebDAV needs HTTP methods the web view cannot send, and passwords belong in the Android keystore. */
@CapacitorPlugin(name = "TansuNative")
public class TansuNative extends Plugin {

    private static final String ALIAS = "tansu-secrets";
    private final OkHttpClient plain = new OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).callTimeout(90, TimeUnit.SECONDS).build();

    @PluginMethod
    public void http(PluginCall call) {
        try {
            String method = call.getString("method", "GET");
            String body = call.getString("body");
            byte[] data = body == null ? null : Base64.decode(body, Base64.DEFAULT);
            if (data == null && ("PUT".equals(method) || "POST".equals(method))) data = new byte[0];
            Request.Builder b = new Request.Builder().url(call.getString("url", ""));
            JSObject headers = call.getObject("headers", new JSObject());
            for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                String k = it.next();
                b.header(k, headers.getString(k, ""));
            }
            b.method(method, data == null ? null : RequestBody.create(data, null));
            Request request = b.build();
            String host = request.url().host();
            seen.remove(host);
            clientFor(host).newCall(request).enqueue(new Callback() {
                @Override
                public void onFailure(Call c, IOException e) {
                    JSObject cert = seen.get(host);
                    if (cert != null) call.reject("The security certificate of " + host + " is not trusted by this phone.", "CERTIFICATE", cert);
                    else call.reject("Could not reach " + host + " (" + e.getMessage() + ").");
                }

                @Override
                public void onResponse(Call c, Response r) {
                    try (Response res = r) {
                        JSObject h = new JSObject();
                        for (String n : res.headers().names()) h.put(n.toLowerCase(java.util.Locale.ROOT), res.header(n));
                        JSObject out = new JSObject();
                        out.put("status", res.code());
                        out.put("headers", h);
                        out.put("body", Base64.encodeToString(res.body().bytes(), Base64.NO_WRAP));
                        call.resolve(out);
                    } catch (IOException e) {
                        call.reject("The connection was interrupted (" + e.getMessage() + ").");
                    }
                }
            });
        } catch (IllegalArgumentException e) {
            call.reject("That address is not valid: " + e.getMessage());
        }
    }

    // --- certificates --------------------------------------------------------
    // Most NAS boxes make their own certificate. The user may approve one exact certificate for one host;
    // everything else still needs one that Android trusts.

    private final Map<String, JSObject> seen = new ConcurrentHashMap<>();
    private final Map<String, OkHttpClient> clients = new ConcurrentHashMap<>();

    private SharedPreferences pins() {
        return getContext().getSharedPreferences("certificates", Context.MODE_PRIVATE);
    }

    private static String fingerprint(X509Certificate c) throws CertificateException {
        try {
            StringBuilder out = new StringBuilder();
            for (byte x : MessageDigest.getInstance("SHA-256").digest(c.getEncoded())) out.append(out.length() == 0 ? "" : ":").append(String.format("%02X", x));
            return out.toString();
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new CertificateException(e);
        }
    }

    private boolean approved(String host, X509Certificate c) throws CertificateException {
        String saved = pins().getString(host, null);
        String fp = fingerprint(c);
        try {
            if (saved != null && new JSObject(saved).getString("fingerprint", "").equals(fp)) return true;
        } catch (org.json.JSONException ignored) { /* treat as not approved */ }
        SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT);
        iso.setTimeZone(TimeZone.getTimeZone("UTC"));
        JSObject info = new JSObject();
        info.put("host", host);
        info.put("fingerprint", fp);
        Matcher cn = Pattern.compile("CN=([^,]+)").matcher(c.getSubjectX500Principal().getName());
        info.put("name", cn.find() ? cn.group(1) : c.getSubjectX500Principal().getName());
        info.put("expires", iso.format(c.getNotAfter()));
        info.put("changed", saved != null);
        seen.put(host, info);
        return false;
    }

    private OkHttpClient clientFor(String host) {
        return clients.computeIfAbsent(host, (h) -> {
            try {
                TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
                f.init((KeyStore) null);
                X509TrustManager system = (X509TrustManager) f.getTrustManagers()[0];
                X509TrustManager tm = new X509TrustManager() {
                    @Override
                    public void checkClientTrusted(X509Certificate[] chain, String type) throws CertificateException {
                        system.checkClientTrusted(chain, type);
                    }

                    @Override
                    public void checkServerTrusted(X509Certificate[] chain, String type) throws CertificateException {
                        try {
                            system.checkServerTrusted(chain, type);
                        } catch (CertificateException e) {
                            if (!approved(h, chain[0])) throw e;
                        }
                    }

                    @Override
                    public X509Certificate[] getAcceptedIssuers() {
                        return system.getAcceptedIssuers();
                    }
                };
                SSLContext ssl = SSLContext.getInstance("TLS");
                ssl.init(null, new TrustManager[] { tm }, null);
                return plain.newBuilder().sslSocketFactory(ssl.getSocketFactory(), tm).hostnameVerifier((name, s) -> {
                    if (OkHostnameVerifier.INSTANCE.verify(name, s)) return true;
                    try {
                        // A certificate made by the NAS rarely names its address; the exact match replaces that check.
                        return name.equals(h) && approved(h, (X509Certificate) s.getPeerCertificates()[0]);
                    } catch (Exception e) {
                        return false;
                    }
                }).build();
            } catch (java.security.GeneralSecurityException e) {
                return plain; // system rules only
            }
        });
    }

    /** Only a certificate this app itself just met can be approved, and only by the fingerprint that was shown. */
    @PluginMethod
    public void trustAccept(PluginCall call) {
        String host = call.getString("host", "");
        JSObject c = seen.get(host);
        boolean ok = c != null && c.getString("fingerprint", "").equals(call.getString("fingerprint"));
        if (ok) {
            c.remove("changed");
            pins().edit().putString(host, c.toString()).apply();
            seen.remove(host);
            clients.remove(host);
        }
        JSObject out = new JSObject();
        out.put("ok", ok);
        call.resolve(out);
    }

    @PluginMethod
    public void trustList(PluginCall call) {
        JSArray list = new JSArray();
        for (Object v : pins().getAll().values()) {
            try {
                list.put(new JSObject(String.valueOf(v)));
            } catch (org.json.JSONException ignored) { /* skip */ }
        }
        JSObject out = new JSObject();
        out.put("list", list);
        call.resolve(out);
    }

    @PluginMethod
    public void trustForget(PluginCall call) {
        String host = call.getString("host", "");
        pins().edit().remove(host).apply();
        OkHttpClient old = clients.remove(host);
        if (old != null) old.connectionPool().evictAll();
        call.resolve();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("secrets", Context.MODE_PRIVATE);
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey k = (SecretKey) ks.getKey(ALIAS, null);
        if (k != null) return k;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return g.generateKey();
    }

    @PluginMethod
    public void setSecret(PluginCall call) {
        String name = call.getString("key", "");
        String value = call.getString("value", "");
        try {
            if (value.isEmpty()) {
                prefs().edit().remove(name).apply();
            } else {
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.ENCRYPT_MODE, key());
                byte[] enc = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
                prefs().edit().putString(name, Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(enc, Base64.NO_WRAP)).apply();
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("The password could not be stored safely: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getSecret(PluginCall call) {
        String value = "";
        String saved = prefs().getString(call.getString("key", ""), null);
        if (saved != null) {
            try {
                String[] p = saved.split(":", 2);
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
                value = new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
            } catch (Exception e) {
                value = ""; // unreadable, for example after a restore to another phone: ask again
            }
        }
        JSObject out = new JSObject();
        out.put("value", value);
        call.resolve(out);
    }
}
