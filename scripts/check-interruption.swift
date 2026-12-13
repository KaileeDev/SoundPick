// swiftc mobile/plugins/SoundPickInterruption.swift scripts/check-interruption.swift -o /tmp/check-interruption
import Foundation

@main struct InterruptionTests {
  static func main() {
    typealias Output = SoundPickInterruption.Output
    let bt = Output.wireless("headset")
    for outputs in [[Output.headphones], [bt]] {
      precondition(!SoundPickInterruption.shouldStopOnRemoval(previous: [bt], outputs: outputs))
    }
    for outputs: [Output] in [[], [.other], [.wireless("")], [.wireless("car")], [bt, .other], [.headphones, bt]] {
      precondition(SoundPickInterruption.shouldStopOnRemoval(previous: [bt], outputs: outputs))
    }
    for old: [Output] in [[], [.other], [.headphones], [.wireless("car")], [bt, .other]] {
      precondition(SoundPickInterruption.shouldStopOnRemoval(previous: old, outputs: [bt]))
    }
    precondition(SoundPickClock.interval(0.5, economy: false) == 0.5)
    precondition(SoundPickClock.interval(0.5, economy: true) == 2)
    precondition(SoundPickClock.interval(3, economy: true) == 3)
    print("PASS wired, same wireless, unknown, mixed, changed wireless, foreground/background observer periods")
    let state = SoundPickInterruption()
    var count = 0
    func resume() { count += 1 }
    precondition(!state.begin() && state.ticket == nil)
    state.request()
    precondition(state.begin())
    let permitted = state.ticket!
    state.finish(permitted, allowed: true, resume: resume)
    state.finish(permitted, allowed: true, resume: resume)
    precondition(count == 1 && state.ticket == nil)
    state.begin()
    let denied = state.ticket!
    state.finish(denied, allowed: false, resume: resume)
    state.finish(denied, allowed: true, resume: resume)
    precondition(count == 1 && !state.begin())
    for _ in 0..<10_000 {
      state.request()
      state.begin()
      let interrupted = state.ticket!
      state.cancel()
      state.finish(interrupted, allowed: true, resume: resume)
      precondition(count == 1)
      state.request()
      state.begin()
      let first = state.ticket!
      state.begin()
      let second = state.ticket!
      state.finish(first, allowed: true, resume: resume)
      precondition(state.ticket == second && count == 1)
      state.request()
      state.finish(second, allowed: true, resume: resume)
      precondition(count == 1)
    }
    print("PASS idle, resume once, denied, cancel, repeated interruption, replacement (10000 cycles)")
  }
}
