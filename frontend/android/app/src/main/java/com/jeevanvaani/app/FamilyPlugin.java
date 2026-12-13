package com.jeevanvaani.app;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.telephony.SmsManager;
import android.telephony.SubscriptionManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.json.JSONException;

/** Sends an SMS from this phone's own SIM to the people the caller chose. It never reads messages. */
@CapacitorPlugin(name = "Family", permissions = @Permission(alias = "sms", strings = { Manifest.permission.SEND_SMS }))
public class FamilyPlugin extends Plugin {

    private static final int MOST_PEOPLE = 5;
    private static final int MOST_LETTERS = 700;
    private static final int WAIT_MS = 25_000;

    @PluginMethod
    public void allow(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) allowed(call);
        else requestPermissionForAlias("sms", call, "allowed");
    }

    @PermissionCallback
    private void allowed(PluginCall call) {
        JSObject out = new JSObject();
        out.put("granted", getPermissionState("sms") == PermissionState.GRANTED);
        call.resolve(out);
    }

    @PluginMethod
    public void send(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) deliver(call);
        else requestPermissionForAlias("sms", call, "deliver");
    }

    /** Answers with the numbers whose SMS left this phone. That does not prove anybody has read it. */
    @PermissionCallback
    private void deliver(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("SMS is not allowed. Allow it for JeevanVaani in the phone's settings.");
            return;
        }
        Context context = getContext();
        if (!context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_TELEPHONY)) {
            call.reject("This device cannot send SMS.");
            return;
        }
        String text = call.getString("text", "");
        JSArray asked = call.getArray("numbers", new JSArray());
        List<String> numbers = new ArrayList<>();
        try {
            for (Object number : asked.toList()) if (String.valueOf(number).matches("\\+?[0-9]{10,13}")) numbers.add(String.valueOf(number));
        } catch (JSONException e) {
            call.reject("The numbers could not be read.");
            return;
        }
        if (numbers.isEmpty() || numbers.size() > MOST_PEOPLE || text.isEmpty() || text.length() > MOST_LETTERS) {
            call.reject("The SMS could not be made.");
            return;
        }

        SmsManager sms = manager(context);
        ArrayList<String> parts = sms.divideMessage(text);
        String action = context.getPackageName() + ".SMS." + UUID.randomUUID();
        Handler main = new Handler(Looper.getMainLooper());
        Set<String> failed = new HashSet<>();
        int[] left = { numbers.size() * parts.size() };
        int[] answers = new int[numbers.size()];
        boolean[] done = { false };

        BroadcastReceiver[] receiver = new BroadcastReceiver[1];
        Runnable finish = () -> {
            if (done[0]) return;
            done[0] = true;
            context.unregisterReceiver(receiver[0]);
            JSArray sent = new JSArray();
            for (int i = 0; i < numbers.size(); i++) {
                // No answer for a part means we do not know, and that is not "sent".
                if (answers[i] == parts.size() && !failed.contains(numbers.get(i))) sent.put(numbers.get(i));
            }
            JSObject out = new JSObject();
            out.put("sent", sent);
            call.resolve(out);
        };
        receiver[0] = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                int person = intent.getIntExtra("person", 0);
                answers[person]++;
                if (getResultCode() != Activity.RESULT_OK) failed.add(numbers.get(person));
                if (--left[0] == 0) finish.run();
            }
        };
        // All of this runs on the main thread, like the receiver, so the counters need no lock.
        main.post(() -> {
            ContextCompat.registerReceiver(context, receiver[0], new IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED);
            main.postDelayed(finish, WAIT_MS);
            for (int i = 0; i < numbers.size(); i++) {
                ArrayList<PendingIntent> reports = new ArrayList<>();
                for (int part = 0; part < parts.size(); part++) {
                    Intent report = new Intent(action).setPackage(context.getPackageName()).putExtra("person", i);
                    reports.add(PendingIntent.getBroadcast(context, i * 100 + part, report, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_ONE_SHOT));
                }
                try {
                    sms.sendMultipartTextMessage(numbers.get(i), null, parts, reports, null);
                } catch (RuntimeException e) {
                    failed.add(numbers.get(i));
                    left[0] -= parts.size();
                }
            }
            if (left[0] <= 0) finish.run();
        });
    }

    /** With two SIMs and "ask every time", Android has no SMS SIM, so use the one for calls. */
    @SuppressWarnings("deprecation")
    private static SmsManager manager(Context context) {
        int none = SubscriptionManager.INVALID_SUBSCRIPTION_ID;
        int sim = SubscriptionManager.getDefaultSmsSubscriptionId();
        if (sim == none) sim = SubscriptionManager.getDefaultVoiceSubscriptionId();
        if (sim == none) sim = SubscriptionManager.getDefaultSubscriptionId();
        if (Build.VERSION.SDK_INT >= 31) {
            SmsManager sms = context.getSystemService(SmsManager.class);
            return sim == none ? sms : sms.createForSubscriptionId(sim);
        }
        return sim == none ? SmsManager.getDefault() : SmsManager.getSmsManagerForSubscriptionId(sim);
    }
}
