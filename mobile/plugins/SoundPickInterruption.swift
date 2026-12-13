import Foundation

/// A request may still be buffering, or AVFoundation may already have
/// silenced the player before posting the interruption notification.
final class SoundPickInterruption {
  private let lock = NSRecursiveLock()
  private enum Intent { case stopped, playing, interrupted(UUID) }
  private var intent = Intent.stopped

  func request() {
    lock.lock(); defer { lock.unlock() }
    intent = .playing
  }

  func cancel() {
    lock.lock(); defer { lock.unlock() }
    intent = .stopped
  }

  @discardableResult func begin() -> Bool {
    lock.lock(); defer { lock.unlock() }
    if case .stopped = intent { return false }
    intent = .interrupted(UUID())
    return true
  }

  var ticket: UUID? {
    lock.lock(); defer { lock.unlock() }
    guard case .interrupted(let value) = intent else { return nil }
    return value
  }

  // The session may reactivate asynchronously. Pause, route loss, replacing
  // a track or a second interruption must supersede a pending callback.
  func finish(_ token: UUID, allowed: Bool, resume: () -> Void) {
    lock.lock(); defer { lock.unlock() }
    guard case .interrupted(let current) = intent, current == token else { return }
    intent = allowed ? .playing : .stopped
    if allowed { resume() }
  }
}

/// Change the actual AVPlayer observer period. Completion, seek, pause and
/// item status notifications are independent of this progress-only observer.
enum SoundPickClock {
  static func interval(_ normal: Double, economy: Bool) -> Double {
    economy ? max(normal, 2) : normal
  }
}

extension SoundPickInterruption {
  enum Output: Equatable {
    case headphones, wireless(String), other
  }

  static func shouldStopOnRemoval(previous: [Output], outputs: [Output]) -> Bool {
    guard outputs.count == 1, let output = outputs.first else { return true }
    switch output {
    case .headphones: return false
    case .wireless(let id): return id.isEmpty || previous != [output]
    case .other: return true
    }
  }
}

#if os(iOS)
import AVFoundation

extension SoundPickInterruption {
  private static func output(_ port: AVAudioSessionPortDescription) -> Output {
    switch port.portType {
    case .headphones: return .headphones
    case .bluetoothA2DP, .bluetoothHFP, .bluetoothLE: return .wireless(port.uid)
    default: return .other
    }
  }

  // A2DP also includes cars and speakers. Compare only in memory, in this
  // notification. Never infer privacy from a device name or persist its UID.
  static func lostPrivateOutput(_ notification: Notification) -> Bool {
    let previous = notification.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
    return shouldStopOnRemoval(previous: previous?.outputs.map(output) ?? [],
      outputs: AVAudioSession.sharedInstance().currentRoute.outputs.map(output))
  }
}
#endif
