// swiftc mobile/plugins/SoundPickInterruption.swift scripts/check-interruption.swift -o /tmp/check-interruption
import Foundation

@main struct InterruptionTests {
  static func main() {
    let allowedPorts: Set<String> = ["wired", "bt"]
    for outputs in [["wired"], ["bt"], ["wired", "bt"]] {
      precondition(!SoundPickInterruption.shouldStopOnRemoval(outputs: outputs, privatePorts: allowedPorts))
    }
    for outputs in [[], ["speaker"], ["other"], ["bt", "speaker"]] {
      precondition(SoundPickInterruption.shouldStopOnRemoval(outputs: outputs, privatePorts: allowedPorts))
    }
    let clock = SoundPickClock()
    let ticks = (0..<120).map { Double($0) * 0.5 }
    precondition(ticks.filter { clock.shouldPublish($0, playing: true) }.count == 120)
    clock.economy = true
    precondition(ticks.filter { clock.shouldPublish($0, playing: true) }.count == 40)
    precondition(clock.shouldPublish(3, playing: true))
    precondition(clock.shouldPublish(3, playing: false))
    print("PASS output selection and 120 foreground / 40 background updates in 60 simulated seconds")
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
