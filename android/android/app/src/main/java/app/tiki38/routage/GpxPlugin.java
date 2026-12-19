package app.tiki38.routage;

import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import androidx.activity.result.ActivityResult;
import android.app.Activity;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import android.util.Base64;
import android.content.ContentValues;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import java.io.OutputStream;

// « Ouvrir avec » : écrit le GPX dans le cache et propose Navionics, TZ iBoat, etc.
@CapacitorPlugin(name = "GpxOpen")
public class GpxPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String name = call.getString("name", "route.gpx");
        String data = call.getString("data", "");
        String mode = call.getString("mode", "view");
        try {
            File dir = new File(getContext().getCacheDir(), "gpx");
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File f = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
            try (FileOutputStream o = new FileOutputStream(f)) { o.write(data.getBytes(StandardCharsets.UTF_8)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i;
            if ("send".equals(mode)) {
                i = new Intent(Intent.ACTION_SEND);
                i.setType("application/gpx+xml");
                i.putExtra(Intent.EXTRA_STREAM, uri);
            } else {
                i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/gpx+xml");
            }
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent c = Intent.createChooser(i, "send".equals(mode) ? "Envoyer la route" : "Ouvrir la route avec");
            c.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(c);
            JSObject r = new JSObject(); r.put("ok", true); call.resolve(r);
        } catch (Exception e) {
            call.reject("Ouverture impossible : " + e.getMessage());
        }
    }

    // Fichier binaire (GRIB) : données en base64, « Ouvrir avec » ou « Envoyer »
    @PluginMethod
    public void openBin(PluginCall call) {
        String name = call.getString("name", "meteo.grb");
        String b64 = call.getString("b64", "");
        String mime = call.getString("mime", "application/octet-stream");
        String mode = call.getString("mode", "send");
        try {
            File dir = new File(getContext().getCacheDir(), "gpx");
            dir.mkdirs();
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) f.delete();
            File f = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
            try (FileOutputStream o = new FileOutputStream(f)) { o.write(Base64.decode(b64, Base64.DEFAULT)); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i;
            if ("view".equals(mode)) {
                i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, mime);
            } else {
                i = new Intent(Intent.ACTION_SEND);
                i.setType(mime);
                i.putExtra(Intent.EXTRA_STREAM, uri);
            }
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent c = Intent.createChooser(i, "Envoyer le GRIB");
            c.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(c);
            JSObject r = new JSObject(); r.put("ok", true); call.resolve(r);
        } catch (Exception e) {
            call.reject("Ouverture impossible : " + e.getMessage());
        }
    }

    // Fichier binaire (GRIB) enregistré dans Téléchargements (Android 10 et plus, sans autorisation)
    @PluginMethod
    public void saveDownload(PluginCall call) {
        String name = call.getString("name", "meteo.grb").replaceAll("[^A-Za-z0-9._-]", "_");
        String b64 = call.getString("b64", "");
        try {
            byte[] data = Base64.decode(b64, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT < 29) { call.reject("Android trop ancien"); return; }
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, "application/octet-stream");
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Routage");
            Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) { call.reject("Enregistrement impossible"); return; }
            try (OutputStream o = getContext().getContentResolver().openOutputStream(uri)) { o.write(data); }
            JSObject r = new JSObject(); r.put("ok", true); r.put("name", name); call.resolve(r);
        } catch (Exception e) {
            call.reject("Enregistrement impossible : " + e.getMessage());
        }
    }

    // Fenêtre « Enregistrer sous » d'Android : l'utilisateur choisit le dossier et le nom
    @PluginMethod
    public void saveAs(PluginCall call) {
        String name = call.getString("name", "meteo.grb");
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(call.getString("mime", "application/octet-stream"));
        i.putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, i, "saveAsResult");
    }

    @ActivityCallback
    private void saveAsResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject r = new JSObject(); r.put("cancelled", true); call.resolve(r); return;
        }
        try {
            byte[] data = Base64.decode(call.getString("b64", ""), Base64.DEFAULT);
            try (OutputStream o = getContext().getContentResolver().openOutputStream(result.getData().getData(), "wt")) { o.write(data); }
            JSObject r = new JSObject(); r.put("ok", true); call.resolve(r);
        } catch (Exception e) {
            call.reject("Enregistrement impossible : " + e.getMessage());
        }
    }

    // Appli installée ? (OpenCPN)
    @PluginMethod
    public void hasApp(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ok", getContext().getPackageManager().getLaunchIntentForPackage(call.getString("pkg", "")) != null);
        call.resolve(r);
    }

    // Ouvre une appli (OpenCPN)
    @PluginMethod
    public void openApp(PluginCall call) {
        Intent i = getContext().getPackageManager().getLaunchIntentForPackage(call.getString("pkg", ""));
        if (i == null) { call.reject("Appli absente"); return; }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }
}
