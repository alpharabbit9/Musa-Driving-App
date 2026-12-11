package com.musadrivingtheory.musa_theory

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createNotificationChannel()
    }

    /**
     * The channel every push uses (the API sends `channel_id: "classes"`).
     * High importance so class reminders and cancellations show as banners.
     * Creating it again is a no-op, and people can still change it in the
     * phone's settings.
     */
    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            "classes",
            "Classes and announcements",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Class reminders, changes and news from the school"
        }
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(channel)
    }
}
