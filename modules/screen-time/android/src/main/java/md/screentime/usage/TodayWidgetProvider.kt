package md.screentime.usage

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.view.View
import android.widget.RemoteViews

/** Home screen widget: today's screen time and the top category. The app writes the numbers
 * (client/widget.js → ScreenTime.setWidget); the widget only shows the last ones it was given. */
class TodayWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
    for (id in ids) manager.updateAppWidget(id, views(context))
  }

  companion object {
    private const val PREFS = "screentime.widget"
    private val keys = listOf("total", "topCategory", "scope", "updated")

    fun save(context: Context, props: Map<String, String>) {
      val edit = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      for (k in keys) edit.putString(k, (props[k] ?: "").take(120))
      edit.apply()
      val manager = AppWidgetManager.getInstance(context)
      val ids = manager.getAppWidgetIds(ComponentName(context, TodayWidgetProvider::class.java))
      for (id in ids) manager.updateAppWidget(id, views(context))
    }

    private fun views(context: Context): RemoteViews {
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val total = prefs.getString("total", null)
      val views = RemoteViews(context.packageName, R.layout.screentime_today_widget)
      views.setTextViewText(R.id.screentime_widget_scope,
        "Today · ${prefs.getString("scope", null)?.ifEmpty { null } ?: "This phone"}")
      views.setTextViewText(R.id.screentime_widget_total, total?.ifEmpty { null } ?: "—")
      val category = prefs.getString("topCategory", "") ?: ""
      views.setTextViewText(R.id.screentime_widget_category, category)
      views.setViewVisibility(R.id.screentime_widget_category, if (category.isEmpty()) View.GONE else View.VISIBLE)
      val updated = prefs.getString("updated", "") ?: ""
      views.setTextViewText(R.id.screentime_widget_updated,
        if (updated.isEmpty()) "Open the app to load today" else "Updated $updated")
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { launch ->
        val pending = PendingIntent.getActivity(context, 0, launch,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        views.setOnClickPendingIntent(R.id.screentime_widget_root, pending)
      }
      return views
    }
  }
}
