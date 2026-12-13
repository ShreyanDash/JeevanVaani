package com.jeevanvaani.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Lets the screens turn ringing on and off. The work is in DutyService. */
@CapacitorPlugin(name = "Duty", permissions = @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }))
public class DutyPlugin extends Plugin {

    @PluginMethod
    public void status(PluginCall call) {
        SharedPreferences saved = DutyService.saved(getContext());
        JSObject out = new JSObject();
        out.put("on", saved.getBoolean("on", false));
        out.put("role", saved.getString("role", null));
        out.put("code", saved.getString("code", null));
        PowerManager power = (PowerManager) getContext().getSystemService(android.content.Context.POWER_SERVICE);
        out.put("battery_ok", power.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        call.resolve(out);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "answered");
        } else {
            begin(call);
        }
    }

    @PermissionCallback
    private void answered(PluginCall call) {
        begin(call);
    }

    private void begin(PluginCall call) {
        if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
            call.reject("Notifications are off for JeevanVaani. Turn them on in the phone's settings, then try again.");
            return;
        }
        String server = call.getString("server", "");
        String code = call.getString("code", "");
        if (!server.startsWith("https://") || !code.matches("[A-Z2-9]{8}")) {
            call.reject("Join a team first");
            return;
        }
        DutyService.saved(getContext())
            .edit()
            .clear()
            .putBoolean("on", true)
            .putString("server", server)
            .putString("code", code)
            .putString("role", call.getString("role"))
            .putString("device", call.getString("device"))
            .putLong("since", System.currentTimeMillis())
            .commit();
        DutyService.start(getContext());
        status(call);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        DutyService.stop(getContext());
        status(call);
    }

    /** Android asks the person itself. Without this, a phone lying still may stop hearing new calls. */
    @SuppressLint("BatteryLife")
    @PluginMethod
    public void askBattery(PluginCall call) {
        Uri app = Uri.parse("package:" + getContext().getPackageName());
        startActivityForResult(call, new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, app), "batteryAnswered");
    }

    @ActivityCallback
    private void batteryAnswered(PluginCall call, ActivityResult result) {
        if (call != null) status(call);
    }
}
