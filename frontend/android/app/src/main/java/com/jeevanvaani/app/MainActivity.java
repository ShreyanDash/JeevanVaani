package com.jeevanvaani.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.util.Map;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(DutyPlugin.class);
        registerPlugin(FamilyPlugin.class);
        super.onCreate(state);
    }

    @Override
    protected void load() {
        super.load();
        bridge.setWebViewClient(new PageClient(bridge));
        openCall(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openCall(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        DutyService.quiet(this);
    }

    /** Opens the screen of the call whose notification was pressed. Other apps can also send this, so check it. */
    private void openCall(Intent intent) {
        String page = intent == null ? null : intent.getStringExtra(DutyService.PAGE);
        if (page == null || !page.matches("/asha/|/console/\\?id=[A-Z0-9-]{1,20}")) return;
        intent.removeExtra(DutyService.PAGE);
        bridge.getWebView().post(() -> bridge.getWebView().loadUrl(bridge.getLocalUrl() + page));
    }

    /**
     * Capacitor answers every folder address, such as /demo/, with the first page. The first page then opens /demo/
     * again, without end. Each screen here is its own file, so ask for /demo/index.html instead.
     */
    private static class PageClient extends BridgeWebViewClient {

        private final String host;

        PageClient(Bridge bridge) {
            super(bridge);
            host = bridge.getHost();
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            String path = url.getPath();
            if (host.equals(url.getHost()) && path != null && path.length() > 1 && path.endsWith("/")) {
                Uri page = url.buildUpon().path(path + "index.html").build();
                return super.shouldInterceptRequest(view, new PageRequest(request, page));
            }
            return super.shouldInterceptRequest(view, request);
        }
    }

    /** The same request with another address. */
    private record PageRequest(WebResourceRequest original, Uri url) implements WebResourceRequest {
        @Override
        public Uri getUrl() {
            return url;
        }

        @Override
        public boolean isForMainFrame() {
            return original.isForMainFrame();
        }

        @Override
        public boolean isRedirect() {
            return original.isRedirect();
        }

        @Override
        public boolean hasGesture() {
            return original.hasGesture();
        }

        @Override
        public String getMethod() {
            return original.getMethod();
        }

        @Override
        public Map<String, String> getRequestHeaders() {
            return original.getRequestHeaders();
        }
    }
}
