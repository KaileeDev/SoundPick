import ExpoModulesCore
import UIKit

public final class SoundPickMacModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SoundPickMac")

    View(GlassSurface.self) {
      Prop("radius") { (view: GlassSurface, radius: Double) in
        view.setRadius(CGFloat(radius))
      }
    }
  }
}

final class GlassSurface: ExpoView {
  private let material = UIVisualEffectView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    material.isUserInteractionEnabled = false
    if #available(iOS 26, *) {
      material.effect = UIGlassEffect(style: .regular)
    } else {
      material.effect = UIBlurEffect(style: .systemChromeMaterialDark)
    }
    addSubview(material)
  }

  func setRadius(_ radius: CGFloat) {
    if #available(iOS 26, *) {
      material.cornerConfiguration = .uniformCorners(radius: .fixed(radius))
    } else {
      material.layer.cornerRadius = radius
      material.clipsToBounds = true
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    material.frame = bounds
  }
}
