package app.soundpick.source

import android.view.ViewGroup
import android.webkit.WebView
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

class SoundPickSourceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SoundPickSource")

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
