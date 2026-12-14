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
    precondition(!state.begin(outputs: [.speaker]) && state.ticket == nil)
    state.request(outputs: [.speaker])
    precondition(state.begin(outputs: [.speaker]))
    let permitted = state.ticket!
    state.finish(permitted, allowed: true, outputs: [.speaker], resume: resume)
    state.finish(permitted, allowed: true, outputs: [.speaker], resume: resume)
    precondition(count == 1 && state.ticket == nil)
    state.begin(outputs: [.speaker])
    let denied = state.ticket!
    state.finish(denied, allowed: false, outputs: [.speaker], resume: resume)
    state.finish(denied, allowed: true, outputs: [.speaker], resume: resume)
    precondition(count == 1 && !state.begin(outputs: [.speaker]))
    for _ in 0..<10_000 {
      state.request(outputs: [.speaker])
      state.begin(outputs: [.speaker])
      let interrupted = state.ticket!
      state.cancel()
      state.finish(interrupted, allowed: true, outputs: [.speaker], resume: resume)
      precondition(count == 1)
      state.request(outputs: [.speaker])
      state.begin(outputs: [.speaker])
      let first = state.ticket!
      state.begin(outputs: [.speaker])
      let second = state.ticket!
      state.finish(first, allowed: true, outputs: [.speaker], resume: resume)
      precondition(state.ticket == second && count == 1)
      state.request(outputs: [.speaker])
      state.finish(second, allowed: true, outputs: [.speaker], resume: resume)
      precondition(count == 1)
    }
    // No route notification arrives during the call. A system resume grant
    // must still be checked against the actual output at completion.
    for end: [Output] in [[], [.other], [.speaker], [.wireless("car")], [bt, .speaker]] {
      state.request(outputs: [bt])
      state.begin(outputs: [.speaker])
      state.begin(outputs: [.speaker])
      state.finish(state.ticket!, allowed: true, outputs: end, resume: resume)
      precondition(count == 1 && state.ticket == nil)
    }
    state.request(outputs: [.speaker])
    state.begin(outputs: [bt])
    state.finish(state.ticket!, allowed: true, outputs: [.speaker], resume: resume)
    precondition(count == 1)
    for end: [Output] in [[bt], [.headphones]] {
      state.request(outputs: [bt])
      state.begin(outputs: [])
      state.finish(state.ticket!, allowed: true, outputs: end, resume: resume)
    }
    state.request(outputs: [.speaker])
    state.begin(outputs: [])
    state.finish(state.ticket!, allowed: true, outputs: [.speaker], resume: resume)
    precondition(count == 4)
    print("PASS route recheck at resume, silent substitution, overlapping interruption and stable headphones")
    print("PASS idle, resume once, denied, cancel, repeated interruption, replacement (10000 cycles)")
  }
}
