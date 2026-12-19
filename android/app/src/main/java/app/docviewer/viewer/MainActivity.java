package app.docviewer.viewer;

import android.content.Intent;
import android.os.Bundle;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DocIntentPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        // 꺼졌다가 되살아날 때 예전에 넘겨받은 파일을 다시 열지 않는다
        if (savedInstanceState != null) setIntent(new Intent(Intent.ACTION_MAIN));
        super.onCreate(savedInstanceState);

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
