package com.jeevanvaani.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Goes back on duty after the phone restarts or the app is updated. */
public class DutyRestart extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (DutyService.saved(context).getBoolean("on", false)) DutyService.start(context);
    }
}
