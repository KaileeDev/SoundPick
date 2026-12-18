import AVFoundation

/// One timeline per active AVPlayerItem. All access is on the main queue.
final class SoundPickLyrics {
  private let times: [Double]
  private let lines: [String]
  private weak var item: AVPlayerItem?
  private let player: AVPlayer
  private var boundary: Any?
  private var jump: NSObjectProtocol?

  init?(player: AVPlayer, times: [Double], lines: [String], changed: @escaping () -> Void) {
    guard let current = player.currentItem, !times.isEmpty,
          times.count == lines.count, times.count <= 2000,
          times.allSatisfy({ $0.isFinite && $0 >= 0 && $0 <= 86430 }),
          zip(times, times.dropFirst()).allSatisfy({ $0 < $1 }) else { return nil }
    self.player = player
    self.item = current
    self.times = times
    self.lines = lines
    let points = times.filter { $0 > 0 }.map { NSValue(time: CMTime(seconds: $0, preferredTimescale: 1000)) }
    if !points.isEmpty {
      boundary = player.addBoundaryTimeObserver(forTimes: points, queue: .main) { [weak self] in
        if self != nil { changed() }
      }
    }
    // AVPlayer may skip boundaries when seeking or replaying a segment.
    jump = NotificationCenter.default.addObserver(forName: AVPlayerItem.timeJumpedNotification,
      object: current, queue: .main) { [weak self] _ in
      if self != nil { changed() }
    }
  }

  func line(for source: AVPlayer) -> String? {
    guard player === source, let item, source.currentItem === item else { return nil }
    let seconds = source.currentTime().seconds
    guard seconds.isFinite else { return nil }
    var low = 0, high = times.count
    while low < high {
      let mid = (low + high) / 2
      if times[mid] <= seconds { low = mid + 1 } else { high = mid }
    }
    guard low > 0, !lines[low - 1].isEmpty else { return nil }
    return lines[low - 1]
  }

  deinit {
    if let boundary { player.removeTimeObserver(boundary) }
    if let jump { NotificationCenter.default.removeObserver(jump) }
  }
}
