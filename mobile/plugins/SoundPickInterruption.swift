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
