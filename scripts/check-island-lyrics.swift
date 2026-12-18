import Foundation
import AVFoundation

@main
struct IslandChecks {
  static func wait(_ label: String, until condition: () -> Bool) {
    let end = Date().addingTimeInterval(6)
    while !condition() && Date() < end {
      RunLoop.main.run(until: Date().addingTimeInterval(0.01))
    }
    guard condition() else {
      FileHandle.standardError.write(Data("FAIL \(label)\n".utf8))
      exit(1)
    }
    print("PASS", label)
  }

  static func main() {
    let url = URL(fileURLWithPath: CommandLine.arguments[1])
    let player = AVPlayer(url: url)
    player.isMuted = true
    wait("local AVPlayer ready") { player.currentItem?.status == .readyToPlay }
    let original = "Artist"
    var card = original, events = 0
    var timeline: SoundPickLyrics?
    func refresh() {
      card = timeline?.line(for: player) ?? original
      events += 1
    }
    func seek(_ value: Double) {
      var done = false
      let previous = events
      player.seek(to: CMTime(seconds: value, preferredTimescale: 1000),
                  toleranceBefore: .zero, toleranceAfter: .zero) { ok in done = ok }
      wait("seek event at \(value)") { done && events > previous }
    }
    precondition(SoundPickLyrics(player: player, times: [], lines: [], changed: refresh) == nil)
    precondition(SoundPickLyrics(player: player, times: [0,0], lines: ["a","b"], changed: refresh) == nil)
    precondition(SoundPickLyrics(player: player, times: [1], lines: [], changed: refresh) == nil)
    timeline = SoundPickLyrics(player: player, times: [0.4,1.2,2,3,6], lines: ["A","B","","C","D"], changed: refresh)
    precondition(timeline != nil && timeline?.line(for: player) == nil)
    player.play()
    wait("boundary A") { card == "A" }
    player.pause()
    RunLoop.main.run(until: Date().addingTimeInterval(1.0))
    precondition(card == "A" && timeline?.line(for: player) == "A")
    print("PASS pause holds lyric")
    player.play()
    wait("resume reaches B") { card == "B" }
    wait("empty cue restores artist") { card == original }
    player.pause()
    seek(4.0)
    precondition(card == "C")
    seek(0.7)
    precondition(card == "A")
    seek(0.1)
    precondition(card == original)
    seek(3.8)
    precondition(card == "C")
    player.replaceCurrentItem(with: AVPlayerItem(url: url))
    precondition(timeline?.line(for: player) == nil)
    print("PASS replaced item cannot show stale lyrics")
    wait("replacement loaded") { player.currentItem?.status == .readyToPlay }
    timeline = SoundPickLyrics(player: player, times: [0,0.2], lines: ["start","next"], changed: refresh)
    refresh()
    precondition(card == "start")
    weak var old = timeline
    timeline = nil
    refresh()
    precondition(old == nil && card == original)
    let count = events
    player.play()
    wait("disabled, crossed next cue") { player.currentTime().seconds > 0.45 }
    player.pause()
    precondition(events == count && card == original)
    print("PASS disabled removes observers, restores artist")
  }
}
