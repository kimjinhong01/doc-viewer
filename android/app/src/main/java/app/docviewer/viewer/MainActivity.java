package app.docviewer.viewer;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(DocIntentPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
