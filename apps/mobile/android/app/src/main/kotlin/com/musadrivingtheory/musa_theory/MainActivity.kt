package com.musadrivingtheory.musa_theory

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var pushes: MethodChannel? = null
    private var openedPush: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ClassNotifications.createChannel(this)
        openedPush = readPush(intent) ?: openedPush
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openedPush = readPush(intent) ?: return
        // Dart collects it with `takeOpened`: now, or when it has finished starting.
        pushes?.invokeMethod("opened", null)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "musa/phone_settings")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "openNotificationSettings" -> result.success(openNotificationSettings())
                    "openAppSettings" -> result.success(openAppSettings())
                    else -> result.notImplemented()
                }
            }
        // Notifications this app draws itself (ClassNotifications.kt).
        pushes = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "musa/push").apply {
            setMethodCallHandler { call, result ->
                when (call.method) {
                    "takeOpened" -> {
                        result.success(openedPush)
                        openedPush = null
                    }
                    "dismissClass" -> {
                        (call.arguments as? String)?.let {
                            ClassNotifications.dismiss(
                                this@MainActivity,
                                ClassNotifications.classTag(it),
                            )
                        }
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    /**
     * Opens this app's info page, where camera and microphone permissions are
     * switched back on (the class room's recovery path). False if it couldn't.
     */
    private fun openAppSettings(): Boolean {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(Uri.fromParts("package", packageName, null))
        return try {
            startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Opens this app's notification settings (Android 8+), or its app info
     * page on Android 7, where notifications are switched on and off.
     * Returns false if no Settings screen could be opened.
     */
    private fun openNotificationSettings(): Boolean {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
        } else {
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                .setData(Uri.fromParts("package", packageName, null))
        }
        return try {
            startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    /**
     * The notification that opened the app, once. Reopening the app from the recents list
     * repeats the old intent, so that doesn't count as a tap.
     */
    private fun readPush(intent: Intent?): String? {
        val push = intent?.getStringExtra(ClassNotifications.EXTRA_PUSH) ?: return null
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        intent.removeExtra(ClassNotifications.EXTRA_PUSH)
        // The Join button doesn't clear its notification the way tapping the card does.
        intent.getStringExtra(ClassNotifications.EXTRA_TAG)
            ?.let { ClassNotifications.dismiss(this, it) }
        return push
    }
}
