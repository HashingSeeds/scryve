package expo.modules.scryvequickactions

import android.app.Activity
import android.app.Application
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

private const val QUICK_ACTION_EVENT = "onQuickAction"
private const val ACTION_QUICK_ACTION = "app.scryve.action.QUICK_ACTION"
private const val EXTRA_ACTION_ID = "scryve_quick_action_id"

class QuickActionRecord : Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var icon: String? = null
}

class QuickActionsModule : Module() {
  private val lock = Any()
  private val mainHandler = Handler(Looper.getMainLooper())
  private val startedActivities = mutableSetOf<Activity>()
  private var observing = false
  private var pendingId: String? = null
  private var lastItems: List<QuickActionRecord>? = null
  private var lastLauncherComponent: ComponentName? = null

  private val lifecycleCallbacks = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityStarted(activity: Activity) {
      startedActivities.add(activity)
    }

    override fun onActivityStopped(activity: Activity) {
      startedActivities.remove(activity)
      // why: ExpoAlternateAppIconsModule switches the enabled launcher alias in its own onActivityStopped callback, so posting to the main looper runs right after that switch and rebinds dynamic shortcuts to the new icon before the player next opens the app.
      if (startedActivities.isEmpty() && !activity.isChangingConfigurations) {
        mainHandler.post {
          val context = appContext.reactContext ?: return@post
          val items = synchronized(lock) { lastItems } ?: return@post
          try {
            publishItems(context, items, onlyIfLauncherChanged = true)
          } catch (_: Throwable) {
            // why: Android can reject background shortcut updates; QuickActionsSync retries on the next foreground.
          }
        }
      }
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityResumed(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
  }

  private fun application(): Application? =
    appContext.reactContext?.applicationContext as? Application

  private fun extractActionId(intent: Intent?): String? {
    if (intent?.action != ACTION_QUICK_ACTION) return null
    val id = intent.getStringExtra(EXTRA_ACTION_ID)?.takeIf { it.isNotEmpty() }
    intent.action = null
    intent.removeExtra(EXTRA_ACTION_ID)
    return id
  }

  private fun deliverOrQueue(id: String) {
    val shouldEmit = synchronized(lock) {
      if (observing) {
        true
      } else {
        pendingId = id
        false
      }
    }
    if (shouldEmit) {
      sendEvent(QUICK_ACTION_EVENT, mapOf("id" to id))
    }
  }

  private fun consumePending(): String? = synchronized(lock) {
    val id = pendingId ?: extractActionId(appContext.currentActivity?.intent)
    pendingId = null
    id
  }

  private fun publishItems(
    context: Context,
    items: List<QuickActionRecord>,
    onlyIfLauncherChanged: Boolean,
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N_MR1) return
    val shortcutManager = context.getSystemService(ShortcutManager::class.java) ?: return
    // why: Scryve disables MainActivity when an alternate app icon alias is active, so shortcuts must target whichever launcher component is enabled.
    val launcherComponent = context.packageManager
      .getLaunchIntentForPackage(context.packageName)
      ?.component ?: return
    val unchanged = synchronized(lock) {
      onlyIfLauncherChanged && launcherComponent == lastLauncherComponent
    }
    if (unchanged) return

    val shortcuts = items.map { item ->
      val intent = Intent(ACTION_QUICK_ACTION).apply {
        component = launcherComponent
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        putExtra(EXTRA_ACTION_ID, item.id)
      }
      val builder = ShortcutInfo.Builder(context, item.id)
        .setActivity(launcherComponent)
        .setShortLabel(item.title)
        .setLongLabel(item.title)
        .setIntent(intent)

      val iconRes = item.icon?.takeIf { it.isNotEmpty() }?.let { name ->
        context.resources.getIdentifier(name, "drawable", context.packageName)
      } ?: 0
      if (iconRes != 0) {
        builder.setIcon(Icon.createWithResource(context, iconRes))
      }
      builder.build()
    }
    if (shortcutManager.setDynamicShortcuts(shortcuts)) {
      synchronized(lock) { lastLauncherComponent = launcherComponent }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("ScryveQuickActions")

    Events(QUICK_ACTION_EVENT)

    OnCreate {
      application()?.registerActivityLifecycleCallbacks(lifecycleCallbacks)
      appContext.currentActivity?.let { startedActivities.add(it) }
      extractActionId(appContext.currentActivity?.intent)?.let { id ->
        synchronized(lock) { pendingId = id }
      }
    }

    OnDestroy {
      mainHandler.removeCallbacksAndMessages(null)
      application()?.unregisterActivityLifecycleCallbacks(lifecycleCallbacks)
      startedActivities.clear()
    }

    OnNewIntent { intent ->
      extractActionId(intent)?.let(::deliverOrQueue)
    }

    OnStartObserving {
      val id = synchronized(lock) {
        observing = true
        val queued = pendingId ?: extractActionId(appContext.currentActivity?.intent)
        pendingId = null
        queued
      }
      if (id != null) {
        sendEvent(QUICK_ACTION_EVENT, mapOf("id" to id))
      }
    }

    OnStopObserving {
      synchronized(lock) { observing = false }
    }

    Function("consumeInitialAction") {
      consumePending()
    }

    AsyncFunction("setItems") { items: List<QuickActionRecord> ->
      synchronized(lock) { lastItems = items }
      val context = appContext.reactContext ?: return@AsyncFunction
      publishItems(context, items, onlyIfLauncherChanged = false)
    }
  }
}
