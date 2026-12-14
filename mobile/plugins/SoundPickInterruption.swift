import Foundation

/// A request may still be buffering, or AVFoundation may already have
/// silenced the player before posting the interruption notification.
final class SoundPickInterruption {
  private let lock = NSRecursiveLock()
  private enum Intent { case stopped, playing, interrupted(UUID) }
  private var intent = Intent.stopped

  private var mediaOutputs: [Output] = []

  func request(outputs: [Output]) {
    lock.lock(); defer { lock.unlock() }
    mediaOutputs = outputs
    intent = .playing
  }

  func cancel() {
    lock.lock(); defer { lock.unlock() }
    mediaOutputs.removeAll()
    intent = .stopped
  }

  @discardableResult func begin(outputs: [Output]) -> Bool {
    lock.lock(); defer { lock.unlock() }
    if case .stopped = intent { return false }
    // The call may already have taken the route. A temporary speaker or a
    // second interruption must not replace the earlier headphone snapshot.
    if case .playing = intent, mediaOutputs == [.speaker], !outputs.isEmpty {
      mediaOutputs = outputs
    }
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
  func finish(_ token: UUID, allowed: Bool, outputs: [Output], resume: () -> Void) {
    lock.lock(); defer { lock.unlock() }
    guard case .interrupted(let current) = intent, current == token else { return }
    let unchangedSpeaker = mediaOutputs == [.speaker] && outputs == [.speaker]
    guard allowed && (unchangedSpeaker || !Self.shouldStopOnRemoval(previous: mediaOutputs, outputs: outputs)) else {
      mediaOutputs.removeAll()
      intent = .stopped
      return
    }
    mediaOutputs = outputs
    intent = .playing
    resume()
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
    case headphones, wireless(String), speaker, other
  }

  static func shouldStopOnRemoval(previous: [Output], outputs: [Output]) -> Bool {
    guard outputs.count == 1, let output = outputs.first else { return true }
    switch output {
    case .headphones: return false
    case .wireless(let id): return id.isEmpty || previous != [output]
    case .speaker, .other: return true
    }
  }
}

#if os(iOS)
import AVFoundation

extension SoundPickInterruption {
  private static func output(_ port: AVAudioSessionPortDescription) -> Output {
    switch port.portType {
    case .builtInSpeaker: return .speaker
    case .headphones: return .headphones
    case .bluetoothA2DP, .bluetoothHFP, .bluetoothLE: return .wireless(port.uid)
    default: return .other
    }
  }

  // Compare wireless identifiers in memory only for the current play intent.
  static func currentOutputs() -> [Output] {
    AVAudioSession.sharedInstance().currentRoute.outputs.map(output)
  }
  static func lostPrivateOutput(_ notification: Notification) -> Bool {
    let previous = notification.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
    return shouldStopOnRemoval(previous: previous?.outputs.map(output) ?? [],
      outputs: currentOutputs())
  }
}
#endif
