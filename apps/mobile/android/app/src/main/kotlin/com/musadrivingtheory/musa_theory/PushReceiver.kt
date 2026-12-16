package com.musadrivingtheory.musa_theory

import android.app.ActivityManager
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Every push Firebase delivers to this phone, next to the Firebase plugin's own receiver.
 *
 * With the app in front the plugin hands the push to Dart, which shows the in-app banner, and
 * this stays quiet. Otherwise this draws the notification. "In front" is decided exactly as the
 * plugin decides it, so each push shows once: in the app or on the phone, never both or neither.
 */
class PushReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val extras = intent.extras ?: return
        // Firebase uses the same broadcast for other things (deleted messages, dismissals).
        val kind = extras.getString("message_type")
        if (kind != null && kind != "gcm") return
        if (extras.containsKey("wrapped_intent")) return
        // Android draws pushes with a notification block by itself.
        if (extras.keySet().any { it.startsWith("gcm.n") }) return
        if (isInFront(context)) return

        val push = extras.keySet()
            .filterNot { it.startsWith("google.") || it.startsWith("gcm.") || it == "from" }
            .mapNotNull { key -> extras.getString(key)?.let { key to it } }
            .toMap()
        ClassNotifications.show(context.applicationContext, push)
    }

    private fun isInFront(context: Context): Boolean {
        val keyguard = context.getSystemService(KeyguardManager::class.java)
        if (keyguard?.isKeyguardLocked == true) return false
        val processes = context.getSystemService(ActivityManager::class.java)
            ?.runningAppProcesses ?: return false
        return processes.any {
            it.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND &&
                it.processName == context.packageName
        }
    }
}
