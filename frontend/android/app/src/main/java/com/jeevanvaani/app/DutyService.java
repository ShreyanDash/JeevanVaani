package com.jeevanvaani.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Iterator;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * While someone is on duty, keeps one line open to the team's list of alerts and rings for the ones meant for their
 * role. Android needs a small fixed notification for this. No push service is used, so no paid server is needed.
 */
public class DutyService extends Service {

    static final String PAGE = "com.jeevanvaani.app.PAGE";
    private static final String TAG = "JeevanDuty";
    private static final String STOP = "stop";
    private static final String RING = "ring";
    private static final int FIXED = 1;
    private static final long HOUR = 3_600_000;
    private static final long CHECK_EVERY = 10 * 60_000;
    private static final long RING_FOR = 60_000;
    private static final int SILENCE = 75_000; // the server says something every 30 seconds
    private static final int REMEMBER = 300;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Object pause = new Object();
    private volatile boolean running;
    private volatile HttpURLConnection line;
    private volatile long heard;
    private volatile String connectedTo = "";
    private Thread worker;
    private PowerManager.WakeLock awake;
    private ConnectivityManager.NetworkCallback network;

    static SharedPreferences saved(Context context) {
        return context.getSharedPreferences("duty", MODE_PRIVATE);
    }

    static void start(Context context) {
        ContextCompat.startForegroundService(context, new Intent(context, DutyService.class));
    }

    static void stop(Context context) {
        saved(context).edit().clear().commit();
        ((AlarmManager) context.getSystemService(ALARM_SERVICE)).cancel(check(context));
        context.stopService(new Intent(context, DutyService.class));
        quiet(context);
    }

    /** Takes away the ringing notifications once the app is open. */
    static void quiet(Context context) {
        NotificationManager all = (NotificationManager) context.getSystemService(NOTIFICATION_SERVICE);
        for (StatusBarNotification n : all.getActiveNotifications()) if (RING.equals(n.getTag())) all.cancel(RING, n.getId());
    }

    private static PendingIntent check(Context context) {
        Intent intent = new Intent(context, DutyService.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return Build.VERSION.SDK_INT >= 26 ? PendingIntent.getForegroundService(context, 0, intent, flags) : PendingIntent.getService(context, 0, intent, flags);
    }

    // ---- life ----

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        awake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "JeevanVaani:duty");
        awake.setReferenceCounted(false);
        channels();
        network = new ConnectivityManager.NetworkCallback() {
            private Network last;

            @Override
            public void onAvailable(Network n) {
                if (last != null && !last.equals(n)) reconnect(); // the old line belonged to the old network
                else wake();
                last = n;
            }
        };
        ConnectivityManager networks = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        networks.registerNetworkCallback(
            new android.net.NetworkRequest.Builder().addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),
            network
        );
    }

    /** Runs when duty starts, when its settings change, and every few minutes to check that the line is alive. */
    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        int type = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE : 0;
        ServiceCompat.startForeground(this, FIXED, fixed(), type);
        if ((intent != null && STOP.equals(intent.getAction())) || !saved(this).getBoolean("on", false)) {
            stop(this);
            return START_NOT_STICKY;
        }
        ((AlarmManager) getSystemService(ALARM_SERVICE)).setAndAllowWhileIdle(
            AlarmManager.ELAPSED_REALTIME_WAKEUP,
            SystemClock.elapsedRealtime() + CHECK_EVERY,
            check(this)
        );
        if (worker == null) {
            running = true;
            worker = new Thread(this::listen, "duty");
            worker.start();
        } else if (SystemClock.elapsedRealtime() - heard > SILENCE || !connectedTo.equals(saved(this).getString("code", ""))) {
            awake.acquire(20_000);
            reconnect();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        reconnect();
        main.removeCallbacksAndMessages(null);
        ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(network);
        if (awake.isHeld()) awake.release();
        super.onDestroy();
    }

    // ---- the line to the server ----

    private void wake() {
        synchronized (pause) {
            pause.notifyAll();
        }
    }

    private void reconnect() {
        HttpURLConnection old = line;
        if (old != null) new Thread(old::disconnect).start(); // network work is not allowed on the main thread
        wake();
    }

    private void listen() {
        long wait = 1000;
        while (running) {
            long began = SystemClock.elapsedRealtime();
            try {
                read();
            } catch (IOException | RuntimeException e) {
                Log.i(TAG, "Line closed: " + e.getClass().getSimpleName());
            }
            if (!running) return;
            wait = SystemClock.elapsedRealtime() - began > 30_000 ? 1000 : Math.min(wait * 2, 60_000);
            try {
                synchronized (pause) {
                    pause.wait(wait);
                }
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    private void read() throws IOException {
        SharedPreferences saved = saved(this);
        String code = saved.getString("code", "");
        // Ids grow with time. Look one hour back, for calls missed without internet and for clocks that are a little wrong.
        long from = (System.currentTimeMillis() - HOUR) * 4096;
        URL url = new URL(saved.getString("server", "") + "/teams/" + code + "/alerts.json?orderBy=%22%24key%22&startAt=%22" + from + "%22");
        HttpURLConnection c = (HttpURLConnection) url.openConnection();
        line = c;
        connectedTo = code;
        try {
            c.setRequestProperty("Accept", "text/event-stream");
            c.setConnectTimeout(20_000);
            c.setReadTimeout(SILENCE);
            if (c.getResponseCode() != 200) throw new IOException("Status " + c.getResponseCode());
            Log.i(TAG, "Listening");
            try (BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                String event = "";
                for (String text = in.readLine(); text != null && running; text = in.readLine()) {
                    heard = SystemClock.elapsedRealtime();
                    if (text.startsWith("event: ")) {
                        event = text.substring(7);
                        if (event.equals("cancel") || event.equals("auth_revoked")) return;
                    } else if (text.startsWith("data: ") && (event.equals("put") || event.equals("patch"))) {
                        awake.acquire(20_000);
                        hear(text.substring(6));
                    }
                }
            }
        } finally {
            line = null;
            c.disconnect();
        }
    }

    private void hear(String text) {
        try {
            JSONObject message = new JSONObject(text);
            String path = message.getString("path").replace("/", "");
            if (!path.isEmpty()) {
                one(path, message.opt("data"));
                return;
            }
            JSONObject rows = message.optJSONObject("data");
            if (rows == null) return;
            for (Iterator<String> ids = rows.keys(); ids.hasNext(); ) {
                String id = ids.next();
                one(id, rows.opt(id));
            }
        } catch (JSONException e) {
            Log.w(TAG, "A message could not be read");
        }
    }

    private void one(String id, Object row) {
        if (!(row instanceof String) || !id.matches("[0-9]{1,18}")) return;
        SharedPreferences saved = saved(this);
        List<String> seen = new ArrayList<>(Arrays.asList(saved.getString("seen", "").split(",")));
        if (!saved.getBoolean("on", false) || seen.contains(id) || Long.parseLong(id) / 4096 < saved.getLong("since", 0)) return;
        seen.add(id);
        if (seen.size() > REMEMBER) seen = seen.subList(seen.size() - REMEMBER, seen.size());
        saved.edit().putString("seen", String.join(",", seen)).commit();
        try {
            JSONObject alert = new JSONObject((String) row);
            if (!alert.optString("to_role").equals(saved.getString("role", "")) || alert.optString("from").equals(saved.getString("device", ""))) return;
            main.post(() -> ring(id.hashCode(), alert, false));
        } catch (JSONException e) {
            Log.w(TAG, "An alert could not be read");
        }
    }

    // ---- notifications ----

    private NotificationManager notes() {
        return (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
    }

    private void channels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel duty = new NotificationChannel("duty", "On duty", NotificationManager.IMPORTANCE_LOW);
        NotificationChannel calls = new NotificationChannel("calls", "New calls", NotificationManager.IMPORTANCE_HIGH);
        calls.enableVibration(true);
        NotificationChannel urgent = new NotificationChannel("urgent", "Urgent calls", NotificationManager.IMPORTANCE_HIGH);
        AudioAttributes loud = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        urgent.setSound(Settings.System.DEFAULT_RINGTONE_URI, loud); // at alarm volume, so it also rings on silent
        urgent.enableVibration(true);
        urgent.setVibrationPattern(new long[] { 0, 800, 400, 800, 400 });
        notes().createNotificationChannels(Arrays.asList(duty, calls, urgent));
    }

    private PendingIntent open(String page, int id) {
        Intent intent = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (page != null) intent.putExtra(PAGE, page);
        return PendingIntent.getActivity(this, id, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification fixed() {
        PendingIntent off = PendingIntent.getService(this, 0, new Intent(this, DutyService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, "duty")
            .setSmallIcon(R.drawable.ic_duty)
            .setColor(0xFF2DCB77)
            .setContentTitle("You are on duty")
            .setContentText("This phone rings for new calls.")
            .setOngoing(true)
            .setContentIntent(open(null, 0))
            .addAction(0, "Go off duty", off)
            .build();
    }

    private void ring(int id, JSONObject alert, boolean silent) {
        String level = alert.isNull("level") ? "" : alert.optString("level");
        boolean red = level.equals("RED") || alert.optString("title").contains("needs help");
        String place = alert.optString("place");
        String page = alert.optString("to_role").equals("asha") ? "/asha/" : "/console/?id=" + alert.optString("incident_id");
        NotificationCompat.Builder n = new NotificationCompat.Builder(this, red ? "urgent" : "calls")
            .setSmallIcon(R.drawable.ic_duty)
            .setColor(red ? 0xFFD92D3A : 0xFFB86E00)
            .setContentTitle((level.isEmpty() ? "New" : level) + ": " + alert.optString("title"))
            .setContentText((place.isEmpty() ? "Place not known yet" : place) + ". Press to open. Demo call.")
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setSilent(silent)
            .setAutoCancel(true)
            .setContentIntent(open(page, id));
        if (Build.VERSION.SDK_INT < 26 && !silent) {
            n.setSound(Settings.System.DEFAULT_RINGTONE_URI, AudioManager.STREAM_ALARM).setVibrate(new long[] { 0, 800, 400, 800, 400 });
        }
        Notification out = n.build();
        if (red && !silent) out.flags |= Notification.FLAG_INSISTENT; // repeats until someone looks
        notes().notify(RING, id, out);
        Log.i(TAG, silent ? "Quiet again" : "Ringing: " + level);
        if (!red || silent) return;
        awake.acquire(RING_FOR + 5000);
        main.postDelayed(() -> {
            for (StatusBarNotification s : notes().getActiveNotifications()) {
                if (!RING.equals(s.getTag()) || s.getId() != id) continue;
                notes().cancel(RING, id); // stops the sound, then leaves a quiet note that the call is there
                ring(id, alert, true);
            }
        }, RING_FOR);
    }
}
