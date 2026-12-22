package app.docviewer.viewer;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import androidx.core.content.IntentCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 다른 앱(파일 관리자, 카카오톡 등)에서 "연결 프로그램 / 공유"로 넘어온 파일을
 * 앱 캐시 폴더에 복사한 뒤, 웹 화면에 "open" 이벤트로 알려 준다. 큰 파일은 오래 걸리므로 시작할 때 "opening" 을 먼저 보낸다.
 * 웹 화면은 Capacitor.convertFileSrc(path) 로 그 파일을 읽어서 연다.
 */
@CapacitorPlugin(name = "DocIntent")
public class DocIntentPlugin extends Plugin {

    private static final String OPENED_DIR = "opened";
    private final AtomicInteger latest = new AtomicInteger();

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
        final List<Uri> sources = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(action)) {
            sources.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            sources.add(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class));
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> list = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (list != null) sources.addAll(list);
        }
        while (sources.remove(null)) { /* 비어 있는 것은 뺀다 */ }
        if (sources.isEmpty()) return;
        final String mimeType = intent.getType();

        // 화면 회전 등으로 다시 만들어질 때 같은 파일을 또 열지 않도록 표시를 지운다.
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(Intent.EXTRA_STREAM);

        final int turn = latest.incrementAndGet();
        notifyListeners("opening", new JSObject(), true);
        new Thread(() -> copyAndNotify(sources, mimeType, turn)).start();
    }

    private File openedDir() {
        return new File(getContext().getCacheDir(), OPENED_DIR);
    }

    /** 넘겨받아 둔 파일을 모두 지운다 (최근 파일 "모두 지우기"). */
    @PluginMethod
    public void clear(PluginCall call) {
        File[] all = openedDir().listFiles();
        if (all != null) for (File f : all) deleteAll(f);
        call.resolve();
    }

    private static void deleteAll(File f) {
        File[] inside = f.listFiles();
        if (inside != null) for (File x : inside) deleteAll(x);
        f.delete();
    }

    private void copyAndNotify(List<Uri> uris, String mimeType, int turn) {
        // 연달아 넘어온 파일이 서로 지우지 않게 받을 때마다 폴더를 따로 쓴다
        File dir = new File(openedDir(), System.currentTimeMillis() + "-" + turn);
        try {
            dir.mkdirs();
            JSArray files = new JSArray();
            for (int i = 0; i < uris.size(); i++) {
                String name = displayName(uris.get(i), uris.size() == 1 ? mimeType : getContext().getContentResolver().getType(uris.get(i)));
                File out = copy(uris.get(i), name, dir, i);
                if (turn != latest.get()) { // 받는 사이 더 새로운 파일이 넘어왔다
                    deleteAll(dir);
                    return;
                }
                JSObject file = new JSObject();
                file.put("path", out.getAbsolutePath());
                file.put("name", name);
                file.put("size", out.length());
                files.put(file);
            }
            File[] all = openedDir().listFiles();
            if (all != null) for (File f : all) if (!f.equals(dir) && turn == latest.get()) deleteAll(f);
            JSObject data = new JSObject();
            data.put("files", files);
            notifyListeners("open", data, true);
        } catch (Exception e) {
            deleteAll(dir);
            if (turn != latest.get()) return;
            JSObject data = new JSObject();
            data.put("message", String.valueOf(e.getMessage()));
            notifyListeners("error", data, true);
        }
    }

    private File copy(Uri uri, String name, File dir, int index) throws Exception {
        // 저장하는 이름은 영문·숫자만 쓴다 (#, % 가 든 이름은 주소로 바꿀 때 깨지고, 긴 한글 이름은 저장이 안 된다)
        int dot = name.lastIndexOf('.');
        String ext = dot < 0 ? "" : name.substring(dot + 1).replaceAll("[^A-Za-z0-9]", "");
        File out = new File(dir, index + (ext.isEmpty() || ext.length() > 10 ? "" : "." + ext));
        try (InputStream in = getContext().getContentResolver().openInputStream(uri);
             OutputStream os = new FileOutputStream(out)) {
            if (in == null) throw new IllegalStateException("cannot open input stream");
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        }
        return out;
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
