package com.umrn.phonerecovery.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.umrn.phonerecovery.UmrnApplication

/**
 * Resumes background periodic heartbeat & live monitor after phone reboot or app update.
 */
class UmrnBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }
        val app = context.applicationContext as? UmrnApplication ?: return
        if (app.sessionStore.getAccessToken().isNullOrBlank() ||
            app.sessionStore.getEnrolledDeviceId().isNullOrBlank()
        ) {
            return
        }
        PeriodicHeartbeatWorker.schedule(context.applicationContext)
        UmrnLiveMonitorService.startIfReady(context.applicationContext)
    }
}
