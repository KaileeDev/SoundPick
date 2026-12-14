package app.soundpick.source

import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.WebView
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

class SoundPickSourceModule : Module() {
  private val handler = Handler(Looper.getMainLooper())
  private val deadlines = mutableMapOf<Int, Pair<Runnable, Promise>>()

  override fun definition() = ModuleDefinition {
    Name("SoundPickSource")

    // A paused React Choreographer must not suspend network timeouts.
    AsyncFunction("waitForDeadline") { id: Int, delay: Int, promise: Promise ->
      val task = Runnable { deadlines.remove(id)?.second?.resolve(true) }
      deadlines[id] = task to promise
      handler.postDelayed(task, delay.toLong())
      Unit
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancelDeadline") { id: Int ->
      deadlines.remove(id)?.let { (task, promise) ->
        handler.removeCallbacks(task)
        promise.resolve(false)
      }
      Unit
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      handler.post {
        handler.removeCallbacksAndMessages(null)
        deadlines.clear()
      }
    }

    // Fabric queues view commands until its next frame, which can be after
    // the user unlocks the device. Deliver data on the main looper instead.
    AsyncFunction("post") { tag: Int, json: String ->
      val wrapper = appContext.findView<ViewGroup>(tag)
      val web = wrapper?.getChildAt(0) as? WebView
      if (web == null || !web.isAttachedToWindow || web.url != "about:blank") {
        return@AsyncFunction false
      }
      // Only call the existing sandbox dispatcher. Never evaluate source
      // messages in the application JS context or interpret them as code.
      web.evaluateJavascript("globalThis.__lxDispatch(JSON.parse(${JSONObject.quote(json)}));true;", null)
      true
    }.runOnQueue(Queues.MAIN)
  }
}
