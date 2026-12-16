package com.musadrivingtheory.musa_theory

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Draws the pushes that arrive while the app isn't in front.
 *
 * The API sends data only (push-provider.ts), so nothing shows unless it is drawn here. A class
 * that has started, or is about to, gets the class card: road artwork, a running timer and a
 * button that goes straight to joining. Everything else (a changed time, an announcement) is a
 * normal notification.
 *
 * There is one notification per class: "started" replaces its reminder, "cancelled" replaces
 * both, and it goes away by itself when the class is over.
 */
object ClassNotifications {
    private const val CHANNEL = "classes"
    private const val ID = 1
    private const val STARTED = "meeting.started"
    private const val REMINDER = "meeting.reminder"

    /** What the tapped notification said, for the app to open (MainActivity reads it). */
    const val EXTRA_PUSH = "musa_push"
    const val EXTRA_TAG = "musa_push_tag"

    /**
     * High importance, so class news pops up over other apps. Creating it again does nothing,
     * and people can still change it in the phone's settings.
     */
    fun createChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            CHANNEL,
            "Classes and announcements",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Class reminders, changes and news from the school"
        }
        manager(context).createNotificationChannel(channel)
    }

    fun show(context: Context, push: Map<String, String>) {
        val title = push["title"] ?: return
        val type = push["type"]
        val startsAt = time(push["startsAt"])
        val endsAt = time(push["endsAt"])
        val now = System.currentTimeMillis()
        val isClassCard = (type == STARTED || type == REMINDER) &&
            push["meetingId"] != null && startsAt != null && endsAt != null
        // It took too long to arrive (the phone was off): there is nothing to join.
        if (isClassCard && endsAt!! <= now) return

        createChannel(context)
        val tag = tagFor(push)
        val builder = builder(context)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.notification_accent))
            .setContentTitle(title)
            .setContentText(push["body"])
            .setContentIntent(open(context, push, tag, join = false))
            .setAutoCancel(true)
            .setShowWhen(true)
        if (isClassCard) {
            card(context, builder, push, tag, started = type == STARTED, startsAt!!, endsAt!!)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                builder.setTimeoutAfter(endsAt!! - now)
            }
        } else {
            builder.setStyle(Notification.BigTextStyle().bigText(push["body"]))
        }
        try {
            manager(context).notify(tag, ID, builder.build())
        } catch (_: SecurityException) {
            // Notifications are switched off for this app.
        }
    }

    /** They're in the class, or opened the notification: it has done its job. */
    fun dismiss(context: Context, tag: String) = manager(context).cancel(tag, ID)

    fun classTag(meetingId: String) = "class-$meetingId"

    private fun tagFor(push: Map<String, String>): String =
        push["meetingId"]?.let(::classTag) ?: "push-${push["notificationId"]}"

    private fun card(
        context: Context,
        builder: Notification.Builder,
        push: Map<String, String>,
        tag: String,
        started: Boolean,
        startsAt: Long,
        endsAt: Long,
    ) {
        val open = open(context, push, tag, join = false)
        val join = open(context, push, tag, join = true)
        fun fill(layout: Int, button: String) = RemoteViews(context.packageName, layout).apply {
            setTextViewText(R.id.card_title, push["meetingTitle"] ?: push["title"])
            if (layout != R.layout.notification_class_small) {
                val until = if (started) "until ${ukTime(endsAt)}" else null
                setTextViewText(
                    R.id.card_group,
                    listOfNotNull(push["groupName"], until).joinToString(" · "),
                )
            }
            if (started) {
                val elapsed = System.currentTimeMillis() - startsAt
                setChronometer(
                    R.id.card_timer,
                    SystemClock.elapsedRealtime() - elapsed.coerceAtLeast(0),
                    "Live now · %s",
                    true,
                )
            } else {
                // "Today at 18:00 (UK time) · Evenings": the group has its own line.
                setViewVisibility(R.id.card_dot, View.GONE)
                setViewVisibility(R.id.card_timer, View.GONE)
                setViewVisibility(R.id.card_when, View.VISIBLE)
                setTextViewText(R.id.card_when, push["body"]?.substringBefore(" · "))
            }
            setTextViewText(R.id.card_button, button)
            setOnClickPendingIntent(R.id.card_button, if (started) join else open)
            limitText(context, this, layout)
        }
        builder
            .setStyle(Notification.DecoratedCustomViewStyle())
            .setCustomContentView(
                fill(R.layout.notification_class_small, if (started) "Join" else "Open"),
            )
            .setCustomHeadsUpContentView(
                fill(R.layout.notification_class_popup, if (started) "Join" else "Open"),
            )
            .setCustomBigContentView(
                fill(
                    R.layout.notification_class_large,
                    if (started) "Join class" else "Open class",
                ),
            )
            .setCategory(if (started) Notification.CATEGORY_EVENT else Notification.CATEGORY_REMINDER)
            // Android writes this as "in 15m" before the class and "2m" after it starts.
            .setWhen(startsAt)
    }

    /**
     * Android fixes how tall the card may be, so beyond 1.3x the phone's text size would push
     * the last line out of it. Larger than that, it stops growing.
     */
    private fun limitText(context: Context, views: RemoteViews, layout: Int) {
        val scale = context.resources.configuration.fontScale
        if (scale <= MAX_FONT_SCALE) return
        val (title, small, button) = when (layout) {
            R.layout.notification_class_small -> Triple(14f, 12f, 13f)
            R.layout.notification_class_popup -> Triple(17f, 12f, 14f)
            else -> Triple(21f, 13f, 15f)
        }
        fun size(id: Int, sp: Float) =
            views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, sp * MAX_FONT_SCALE)
        size(R.id.card_title, title)
        size(R.id.card_timer, small)
        size(R.id.card_when, small)
        size(R.id.card_button, button)
        if (layout != R.layout.notification_class_small) size(R.id.card_group, small)
    }

    private const val MAX_FONT_SCALE = 1.3f

    private fun open(
        context: Context,
        push: Map<String, String>,
        tag: String,
        join: Boolean,
    ): PendingIntent {
        val said = JSONObject(push)
        if (join) said.put("join", "true")
        val intent = Intent(context, MainActivity::class.java)
            .setAction(Intent.ACTION_VIEW)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_PUSH, said.toString())
            .putExtra(EXTRA_TAG, tag)
        return PendingIntent.getActivity(
            context,
            // Different for each notification and button, or Android would reuse one for all.
            "${push["notificationId"]}-$tag-$join".hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun builder(context: Context): Notification.Builder =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(context)
                .setPriority(Notification.PRIORITY_HIGH)
                .setDefaults(Notification.DEFAULT_ALL)
        }

    private fun manager(context: Context): NotificationManager =
        context.getSystemService(NotificationManager::class.java)

    /** Every class time in the app is UK time, wherever the phone is. */
    private fun ukTime(at: Long): String = SimpleDateFormat("HH:mm", Locale.UK)
        .apply { timeZone = TimeZone.getTimeZone("Europe/London") }
        .format(Date(at))

    /** "2026-12-09T18:00:00.000Z", as the API writes every time. */
    private fun time(iso: String?): Long? = try {
        iso?.let {
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT)
                .apply { timeZone = TimeZone.getTimeZone("UTC") }
                .parse(it)?.time
        }
    } catch (_: ParseException) {
        null
    }
}
