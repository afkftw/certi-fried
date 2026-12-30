package app.tansu.notes;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Iterator;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/** WebDAV needs HTTP methods the web view cannot send, and passwords belong in the Android keystore. */
@CapacitorPlugin(name = "TansuNative")
public class TansuNative extends Plugin {

    private static final String ALIAS = "tansu-secrets";
    private final OkHttpClient client = new OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).callTimeout(90, TimeUnit.SECONDS).build();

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
            client.newCall(b.build()).enqueue(new Callback() {
                @Override
                public void onFailure(Call c, IOException e) {
                    call.reject("Could not reach " + c.request().url().host() + " (" + e.getMessage() + ").");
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
