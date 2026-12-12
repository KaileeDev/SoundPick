import UIKit
internal import Expo
import OSLog

@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
#if targetEnvironment(macCatalyst)
  private let sizingKey = "SoundPickDesktopWindowSizeApplied"
  private let minimumSize = CGSize(width: 760, height: 500)
  private let preferredSize = CGSize(width: 1120, height: 720)
  private let windowLog = Logger(subsystem: "app.yinxinle.music.mac", category: "Window")

  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    let windowScene = scene as? UIWindowScene
    windowScene?.sizeRestrictions?.minimumSize = minimumSize
    if let windowScene, !UserDefaults.standard.bool(forKey: sizingKey) {
      var frame = windowScene.effectiveGeometry.systemFrame
      frame.size = preferredSize
      windowScene.requestGeometryUpdate(.Mac(systemFrame: frame)) { [windowLog] error in
        windowLog.error("Desktop window size was declined: \(error.localizedDescription, privacy: .public)")
      }
    }
    super.scene(scene, willConnectTo: session, options: connectionOptions)
    windowScene?.titlebar?.titleVisibility = .hidden
    windowScene?.titlebar?.separatorStyle = .none
    window?.overrideUserInterfaceStyle = .dark
    window?.tintColor = UIColor(red: 0.12, green: 0.84, blue: 0.38, alpha: 1)
  }

  override func sceneDidBecomeActive(_ scene: UIScene) {
    super.sceneDidBecomeActive(scene)
    // This also applies the new default to the previously shipped iPad-sized window.
    guard let scene = scene as? UIWindowScene, !scene.isFullScreen, let restrictions = scene.sizeRestrictions,
          !UserDefaults.standard.bool(forKey: sizingKey) else { return }
    UserDefaults.standard.set(true, forKey: sizingKey)
    if window?.bounds.size != preferredSize {
      // A frame restored by macOS can take priority over the launch-time request.
      // Clamp that restored frame once, then return the window to normal resizing.
      let maximumSize = restrictions.maximumSize
      restrictions.maximumSize = preferredSize
      restrictions.minimumSize = preferredSize
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [minimumSize] in
        restrictions.minimumSize = minimumSize
        restrictions.maximumSize = maximumSize
      }
    }
  }
#endif
}
