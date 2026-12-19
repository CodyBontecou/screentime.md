package md.screentime.usage

import android.Manifest
import android.app.AppOpsManager
import android.app.usage.UsageStatsManager
import android.app.usage.UsageEvents
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScreenTimeModule : Module() {
  private fun context(): Context = requireNotNull(appContext.reactContext)
  private fun authorized(): Boolean {
    val ctx = context()
    val ops = ctx.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode = ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
    return mode == AppOpsManager.MODE_ALLOWED ||
      (mode == AppOpsManager.MODE_DEFAULT && ctx.checkSelfPermission(Manifest.permission.PACKAGE_USAGE_STATS) == PackageManager.PERMISSION_GRANTED)
  }
  /** App names as the launcher shows them. Packages this app can't see (no launcher entry, see
   * <queries> in the manifest) are left out, and readers fall back to the package name. */
  private fun labels(packages: Set<String>): Map<String, String> {
    val pm = context().packageManager
    val out = mutableMapOf<String, String>()
    for (p in packages) {
      try {
        val info = pm.getApplicationInfo(p, 0)
        val label = pm.getApplicationLabel(info).toString().trim()
        if (label.isNotEmpty() && label != p) out[p] = label.take(80)
      } catch (_: PackageManager.NameNotFoundException) {}
    }
    return out
  }
  /** Home screen apps (launchers). Screen Time doesn't count time on the home screen as app use,
   * so neither does this: a phone left awake on the home screen would otherwise read as hours of
   * "launcher" time. */
  private fun launchers(): Set<String> {
    val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    return context().packageManager.queryIntentActivities(home, 0)
      .mapNotNull { it.activityInfo?.packageName }.toSet()
  }
  /** Apps with a launcher icon. Running time (foreground services) counts only these: system
   * components with no icon, such as Pixel's setup-wizard search selector, keep a foreground
   * service up all day and would otherwise top the Running list with the whole screen-on time. */
  private fun launchable(): Set<String> {
    val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
    return context().packageManager.queryIntentActivities(main, 0)
      .mapNotNull { it.activityInfo?.packageName }.toSet()
  }
  override fun definition() = ModuleDefinition {
    Name("ScreenTime")
    AsyncFunction("status") { if (authorized()) "authorized" else "denied" }
    AsyncFunction("authorize") {
      // Open this app's own Usage Access page where Settings supports it, else the full list.
      // Started from the app's activity (same task) so Back returns to the app.
      val ctx = context()
      val activity = appContext.currentActivity
      val own = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, Uri.parse("package:${ctx.packageName}"))
      val intent = if (own.resolveActivity(ctx.packageManager) != null) own
        else Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
      if (activity != null) activity.startActivity(intent)
      else ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      "settings-opened"
    }
    // Home screen widget (TodayWidgetProvider): the app stores today's numbers, the widget shows them.
    AsyncFunction("setWidget") { props: Map<String, String> ->
      TodayWidgetProvider.save(context(), props)
      true
    }
    AsyncFunction("readEvents") { start: Double, end: Double ->
      require(authorized()) { "Grant Usage Access in Android settings." }
      require(start.isFinite() && end.isFinite() && end > start && end - start <= 31 * 86400000.0) { "Invalid usage query." }
      val observedEnd = minOf(end.toLong(), System.currentTimeMillis())
      val manager = context().getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
      // One day of context recovers observed sessions crossing the requested start.
      val events = manager.queryEvents(maxOf(0L, start.toLong() - 86400000L), observedEnd)
        ?: throw IllegalStateException("Usage events unavailable while the device is locked.")
      val event = UsageEvents.Event()
      val rows = mutableListOf<Map<String, Any>>()
      val home = launchers()
      val launchable = launchable()
      while (events.hasNextEvent()) {
        events.getNextEvent(event)
        if (event.packageName in home && (event.eventType == UsageEvents.Event.ACTIVITY_RESUMED ||
            event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
            event.eventType == UsageEvents.Event.ACTIVITY_STOPPED)) continue
        val kind = when (event.eventType) {
          UsageEvents.Event.ACTIVITY_RESUMED -> "resume"
          UsageEvents.Event.ACTIVITY_PAUSED -> "pause"
          UsageEvents.Event.ACTIVITY_STOPPED -> "stop"
          UsageEvents.Event.SCREEN_NON_INTERACTIVE -> "screen-off"
          UsageEvents.Event.SCREEN_INTERACTIVE -> "screen-on"
          UsageEvents.Event.DEVICE_SHUTDOWN -> "shutdown"
          UsageEvents.Event.DEVICE_STARTUP -> "startup"
          // Foreground services (music, navigation, calls) keep an app running, focused or not.
          else -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
            event.eventType == UsageEvents.Event.KEYGUARD_HIDDEN) "unlock"
          else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            event.eventType == UsageEvents.Event.FOREGROUND_SERVICE_START) "service-start"
          else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            event.eventType == UsageEvents.Event.FOREGROUND_SERVICE_STOP) "service-stop"
          else null
        } ?: continue
        if ((kind == "service-start" || kind == "service-stop") && event.packageName !in launchable) continue
        val activity = event.className ?: ""
        rows.add(mapOf("kind" to kind, "timeMs" to event.timeStamp,
          "identifier" to (event.packageName ?: ""), "activity" to activity))
        require(rows.size <= 100000) { "Too many usage events. Select a shorter interval." }
      }
      val names = labels(rows.mapNotNull { it["identifier"] as? String }.filter { it.isNotEmpty() }.toSet())
      mapOf("events" to rows, "observedEndMs" to observedEnd, "names" to names)
    }
    AsyncFunction("read") { start: Double, end: Double, kind: String, offset: Int, limit: Int ->
      require(authorized()) { "Grant Usage Access in Android settings." }
      require(kind == "applications" && offset >= 0 && limit in 1..50 && end > start && end - start <= 31 * 86400000.0) { "Invalid usage query." }
      val manager = context().getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
      val home = launchers()
      val stats = manager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, start.toLong(), end.toLong())
        .filter { it.totalTimeInForeground > 0 && it.packageName !in home }
        .sortedWith(compareBy({ it.firstTimeStamp }, { it.packageName }))
      val page = stats.drop(offset).take(limit)
      val names = labels(page.map { it.packageName }.toSet())
      val rows = page.map { stat -> mapOf(
        "identifier" to stat.packageName,
        "displayName" to (names[stat.packageName] ?: stat.packageName),
        "startMs" to stat.firstTimeStamp, "endMs" to stat.lastTimeStamp,
        "lastTimeUsedMs" to stat.lastTimeUsed, "durationMs" to stat.totalTimeInForeground,
        "granularity" to "system-daily-aggregate"
      ) }
      mapOf("records" to rows, "nextOffset" to if (offset + limit < stats.size) offset + limit else null,
        "warnings" to listOf("Android daily buckets can extend outside the requested interval. These are foreground usage aggregates, not sessions or browser history.", "Retention and pagination depend on the system. Missing historical usage is not proof of zero usage."))
    }
  }
}
