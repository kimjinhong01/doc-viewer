package app.docviewer.viewer;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DocIntentPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        // 꺼졌다가 되살아날 때 예전에 넘겨받은 파일을 다시 열지 않는다
        if (savedInstanceState != null) setIntent(new Intent(Intent.ACTION_MAIN));
        super.onCreate(savedInstanceState);

        // 아주 큰 문서로 메모리가 모자라 웹 화면만 죽으면 앱이 꺼지지 않게 화면을 새로 만든다.
        if (bridge != null) {
            bridge.addWebViewListener(new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    recreate();
                    return true;
                }
            });
        }

        // 뒤로 가기: 열린 메뉴·찾기·문서를 먼저 닫고, 더 닫을 것이 없을 때만 앱을 나간다.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge == null || bridge.getWebView() == null) {
                    moveTaskToBack(true);
                    return;
                }
                bridge.getWebView().evaluateJavascript("!!(window.__back && window.__back())", (used) -> {
                    if (!"true".equals(used)) moveTaskToBack(true);
                });
            }
        });
    }
}
