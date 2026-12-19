import AVKit
import ExpoModulesCore
import UIKit

public final class SoundPickAirPlayModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SoundPickAirPlay")

    View(SoundPickRoutePicker.self) {
      Prop("iconColor") { (view: SoundPickRoutePicker, color: UIColor) in
        view.picker.tintColor = color
      }
    }
  }
}

final class SoundPickRoutePicker: ExpoView {
  let picker = AVRoutePickerView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    // Route the existing audio session. AVKit owns selection and accessibility.
    picker.prioritizesVideoDevices = false
    picker.activeTintColor = .systemBlue
    picker.backgroundColor = .clear
    addSubview(picker)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    picker.frame = bounds
  }
}
