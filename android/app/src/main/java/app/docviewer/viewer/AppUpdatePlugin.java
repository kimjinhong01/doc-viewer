package app.docviewer.viewer;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 앱 안에서 새 버전 APK 를 내려받아 안드로이드 설치 화면을 띄운다.
 * (설치 자체는 안드로이드가 사용자에게 한 번 확인받는다 — 몰래 설치하는 방법은 없다)
 * 받을 수 있는 주소는 이 프로젝트의 GitHub 릴리스로만 제한한다.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String ALLOWED_PREFIX = "https://github.com/kimjinhong01/doc-viewer/releases/download/";
    private static final String UPDATE_DIR = "update";

    private volatile boolean busy = false;

    @Override
    public void load() {
        // 이미 깔린 버전의 설치 파일은 지운다. 아직 안 깐 새 버전은 다시 받지 않게 남겨 둔다.
        File dir = new File(getContext().getCacheDir(), UPDATE_DIR);
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) if (f.getName().endsWith(".apk") && isNewer(f)) return;
        deleteDir(dir);
    }

    private boolean isNewer(File apk) {
        try {
            PackageManager pm = getContext().getPackageManager();
            PackageInfo got = pm.getPackageArchiveInfo(apk.getAbsolutePath(), 0);
            PackageInfo mine = pm.getPackageInfo(getContext().getPackageName(), 0);
            return got != null && got.versionCode > mine.versionCode;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        try {
            PackageManager pm = getContext().getPackageManager();
            PackageInfo info = pm.getPackageInfo(getContext().getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("version", info.versionName);
            ret.put("build", Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    /** { url } → 내려받은 뒤 설치 화면을 연다. 결과 status: "installing" | "permission" */
    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || !url.startsWith(ALLOWED_PREFIX) || !url.endsWith(".apk") || url.contains("..")) {
            call.reject("허용되지 않은 주소예요");
            return;
        }
        if (busy) {
            call.reject("이미 내려받는 중이에요");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            // 처음 한 번: 내려받기 전에 "이 출처의 앱 설치 허용" 설정 화면으로 보낸다.
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())));
                JSObject ret = new JSObject();
                ret.put("status", "permission");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
            return;
        }
        busy = true;
        new Thread(() -> {
            try {
                File apk = download(url);
                getActivity().runOnUiThread(() -> {
                    try {
                        JSObject ret = new JSObject();
                        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                        Intent intent = new Intent(Intent.ACTION_VIEW);
                        intent.setDataAndType(uri, "application/vnd.android.package-archive");
                        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                        getActivity().startActivity(intent);
                        ret.put("status", "installing");
                        call.resolve(ret);
                    } catch (Exception e) {
                        call.reject(String.valueOf(e.getMessage()));
                    } finally {
                        busy = false;
                    }
                });
            } catch (Exception e) {
                busy = false;
                call.reject(String.valueOf(e.getMessage()));
            }
        }).start();
    }

    /** 같은 주소를 이미 끝까지 받아 두었으면 다시 받지 않는다 (권한 허용 후 다시 누를 때). */
    private File download(String url) throws Exception {
        File dir = new File(getContext().getCacheDir(), UPDATE_DIR);
        if (!dir.exists()) dir.mkdirs();
        String name = url.substring(url.lastIndexOf('/') + 1).replaceAll("[^A-Za-z0-9._-]", "_");
        File apk = new File(dir, name);
        File done = new File(dir, name + ".ok");
        if (apk.exists() && done.exists() && apk.length() > 0) return apk;
        apk.delete();
        done.delete();

        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setInstanceFollowRedirects(true); // github.com → objects.githubusercontent.com (둘 다 https)
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        try {
            int code = conn.getResponseCode();
            if (code != 200) throw new IllegalStateException("HTTP " + code);
            long total = conn.getContentLengthLong();
            long got = 0;
            int lastPercent = -1;
            try (InputStream in = conn.getInputStream(); OutputStream os = new FileOutputStream(apk)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    os.write(buf, 0, n);
                    got += n;
                    if (total > 0) {
                        int percent = (int) (got * 100 / total);
                        if (percent != lastPercent) {
                            lastPercent = percent;
                            JSObject p = new JSObject();
                            p.put("percent", percent);
                            notifyListeners("progress", p);
                        }
                    }
                }
            }
            if (total > 0 && got != total) throw new IllegalStateException("다운로드가 중간에 끊겼어요");
            done.createNewFile();
            return apk;
        } catch (Exception e) {
            apk.delete();
            throw e;
        } finally {
            conn.disconnect();
        }
    }

    private static void deleteDir(File dir) {
        File[] files = dir.listFiles();
        if (files != null) for (File f : files) f.delete();
        dir.delete();
    }
}
