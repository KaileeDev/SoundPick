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

/// The periodic observer only updates progress. State changes and end-of-item
/// notifications take separate paths and must always be delivered immediately.
final class SoundPickClock {
  private var last: Double?
  var economy = false { didSet { last = nil } }

  func shouldPublish(_ seconds: Double, playing: Bool) -> Bool {
    guard economy, playing, seconds.isFinite else { last = nil; return true }
    if let last, seconds > last, seconds - last < 1.45 { return false }
    last = seconds
    return true
  }
}

extension SoundPickInterruption {
  static func shouldStopOnRemoval(outputs: [String], privatePorts: Set<String>) -> Bool {
    outputs.isEmpty || !outputs.allSatisfy { privatePorts.contains($0) }
  }
}

#if os(iOS)
import AVFoundation

extension SoundPickInterruption {
  // Only keep the current intent for a verified headphone-to-headphone change.
  // Adding a new device never calls play(). Unknown or mixed routes fail closed.
  static func lostPrivateOutput() -> Bool {
    let ports: [AVAudioSession.Port] = [.headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE]
    return shouldStopOnRemoval(
      outputs: AVAudioSession.sharedInstance().currentRoute.outputs.map { $0.portType.rawValue },
      privatePorts: Set(ports.map { $0.rawValue })
    )
  }
}
#endif
