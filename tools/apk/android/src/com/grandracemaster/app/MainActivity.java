package com.grandracemaster.app;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * Grand Race Master: oyunun internetsiz kopyası (APK içindeki assets/www) tam ekran WebView'da.
 * Dosyalar https://appassets.androidplatform.net/ adresinden sunulur (ES modülleri ve fetch file:// ile çalışmaz).
 * Başka adreslere giden bağlantılar (rekor tabloları) telefonun tarayıcısında açılır.
 * Geri tuşu = oyunda ESC (menü); uygulama arka plana geçince oyun duraklar (js/touch.js __appBack / __appPause).
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/index.html";
    private static final Map<String, String> MIME = new HashMap<>();
    static {
        MIME.put("html", "text/html"); MIME.put("js", "text/javascript"); MIME.put("mjs", "text/javascript");
        MIME.put("css", "text/css"); MIME.put("json", "application/json"); MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg"); MIME.put("jpeg", "image/jpeg"); MIME.put("svg", "image/svg+xml");
        MIME.put("pak", "application/octet-stream"); MIME.put("bin", "application/octet-stream");
    }
    private WebView web;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        Window w = getWindow();
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);
        // kamera deliği / çentik tarafı da kullanılsın (yoksa yatayda solda siyah şerit kalıyordu; düğmeler CSS safe-area ile içeride)
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
        // hata ayıklama: telefon USB ile bağlıyken bilgisayardaki Chrome'da chrome://inspect; konsol mesajları logcat'e (etiket GDM)
        WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                Log.i("GDM", m.messageLevel() + " " + m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return true;
            }
        });
        web.setBackgroundColor(0xFF0D0618);
        setContentView(web);
        hideBars();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);   // target=_blank aynı WebView'a gelir, aşağıda tarayıcıya yönlenir
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Net(), "GDMNet");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String path = u.getPath();
                if (path == null || path.equals("/")) path = "/index.html";
                if (path.contains("..")) return notFound();
                try {
                    InputStream in = getAssets().open("www" + path);
                    String ext = path.substring(path.lastIndexOf('.') + 1).toLowerCase();
                    String mime = MIME.containsKey(ext) ? MIME.get(ext) : "application/octet-stream";
                    String enc = mime.startsWith("text/") || mime.equals("application/json") ? "utf-8" : null;
                    WebResourceResponse r = new WebResourceResponse(mime, enc, in);
                    Map<String, String> h = new HashMap<>();
                    h.put("Access-Control-Allow-Origin", "*");
                    h.put("Cache-Control", "no-cache");
                    r.setResponseHeaders(h);
                    return r;
                } catch (IOException e) {
                    return notFound();
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception e) { /* tarayıcı yok */ }
                return true;
            }
        });
        if (saved != null) web.restoreState(saved);
        else web.loadUrl(START);
    }

    /**
     * Sunucu köprüsü (js/league.js): sayfa https://appassets… adresinde, site http → fetch karışık içerik + CORS'a takılır.
     * İstek burada yapılır; oturum çerez yerine X-App-Token başlığıyla (lig.php). Sonuç window.__netDone(id, status, text).
     * Yalnız http(s) ve lig.php adreslerine gider.
     */
    private class Net {
        @JavascriptInterface
        public void req(final String id, final String method, final String url, final String body, final String token) {
            new Thread(() -> {
                int status = 0; String text = "";
                HttpURLConnection c = null;
                try {
                    URL u = new URL(url);
                    String p = u.getProtocol();
                    if (!(p.equals("http") || p.equals("https")) || !u.getPath().endsWith("/lig.php")) throw new IOException("adres");
                    c = (HttpURLConnection) u.openConnection();
                    c.setConnectTimeout(10000); c.setReadTimeout(20000);
                    c.setUseCaches(false);
                    c.setRequestProperty("Accept", "application/json");
                    if (token != null && !token.isEmpty()) c.setRequestProperty("X-App-Token", token);
                    if ("POST".equals(method)) {
                        c.setRequestMethod("POST");
                        c.setDoOutput(true);
                        c.setRequestProperty("Content-Type", "application/json");
                        byte[] b = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
                        try (OutputStream o = c.getOutputStream()) { o.write(b); }
                    }
                    status = c.getResponseCode();
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    if (in != null) {
                        ByteArrayOutputStream buf = new ByteArrayOutputStream();
                        byte[] t = new byte[8192]; int n;
                        while ((n = in.read(t)) > 0) buf.write(t, 0, n);
                        in.close();
                        text = new String(buf.toByteArray(), StandardCharsets.UTF_8);
                    }
                } catch (Exception e) {
                    status = 0; text = "";
                    Log.i("GDM", "net " + e);
                } finally {
                    if (c != null) c.disconnect();
                }
                final String js = "window.__netDone && window.__netDone(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(text) + ")";
                runOnUiThread(() -> { if (web != null) web.evaluateJavascript(js, null); });
            }).start();
        }
    }

    private static WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", null);
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    private void hideBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideBars();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.__appBack && window.__appBack()", null);
    }

    @Override
    protected void onPause() {
        web.evaluateJavascript("window.__appPause && window.__appPause()", null);
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        hideBars();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
