package app.docviewer.viewer;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import androidx.core.content.IntentCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * 다른 앱(파일 관리자, 카카오톡 등)에서 "연결 프로그램 / 공유"로 넘어온 파일을
 * 앱 캐시 폴더에 복사한 뒤, 웹 화면에 "open" 이벤트로 알려 준다.
 * 웹 화면은 Capacitor.convertFileSrc(path) 로 그 파일을 읽어서 연다.
 */
@CapacitorPlugin(name = "DocIntent")
public class DocIntentPlugin extends Plugin {

    private static final String OPENED_DIR = "opened";

    @Override
    public void load() {
        handleIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        }
        if (uri == null) return;
        final String mimeType = intent.getType();

        // 화면 회전 등으로 다시 만들어질 때 같은 파일을 또 열지 않도록 표시를 지운다.
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(Intent.EXTRA_STREAM);

        final Uri source = uri;
        new Thread(() -> copyAndNotify(source, mimeType)).start();
    }

    private void copyAndNotify(Uri uri, String mimeType) {
        try {
            String name = displayName(uri, mimeType);
            File dir = new File(getContext().getCacheDir(), OPENED_DIR);
            if (dir.exists()) {
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
            } else {
                dir.mkdirs();
            }
            // 저장하는 이름은 영문·숫자만 쓴다 (#, % 가 든 이름은 주소로 바꿀 때 깨지고, 긴 한글 이름은 저장이 안 된다)
            int dot = name.lastIndexOf('.');
            String ext = dot < 0 ? "" : name.substring(dot + 1).replaceAll("[^A-Za-z0-9]", "");
            File out = new File(dir, System.currentTimeMillis() + (ext.isEmpty() || ext.length() > 10 ? "" : "." + ext));
            try (InputStream in = getContext().getContentResolver().openInputStream(uri);
                 OutputStream os = new FileOutputStream(out)) {
                if (in == null) throw new IllegalStateException("cannot open input stream");
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
            }
            JSObject data = new JSObject();
            data.put("path", out.getAbsolutePath());
            data.put("name", name);
            data.put("size", out.length());
            notifyListeners("open", data, true);
        } catch (Exception e) {
            JSObject data = new JSObject();
            data.put("message", String.valueOf(e.getMessage()));
            notifyListeners("error", data, true);
        }
    }

    private String displayName(Uri uri, String mimeType) {
        String name = null;
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (idx >= 0) name = c.getString(idx);
                }
            } catch (Exception ignored) {}
        }
        if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "document";
        // 확장자가 없으면 MIME 형식으로 추정 (뷰어는 파일 내용으로도 형식을 판별한다)
        if (!name.contains(".") && mimeType != null) {
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType);
            if (ext == null && mimeType.contains("hwp")) ext = mimeType.contains("zip") || mimeType.endsWith("x") ? "hwpx" : "hwp";
            if (ext != null) name = name + "." + ext;
        }
        return name;
    }
}
