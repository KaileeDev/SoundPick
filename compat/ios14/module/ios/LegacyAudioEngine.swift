import AVFoundation
import Foundation
import MediaPlayer
import UIKit

/// AVPlayer implementation using only APIs available on iOS 14.
/// All state, AVFoundation mutation, and event delivery are confined to the main queue.
final class LegacyAudioEngine: NSObject {
  private final class Playback {
    let id: String
    let interval: Double
    var player = AVPlayer()
    var generation = 0
    var volume: Float = 1
    let interruption = SoundPickInterruption()
    var economy = false
    var wantsPlayback = false
    var didJustFinish = false
    var error: String?
    var seekSequence = 0
    var observations: [NSKeyValueObservation] = []
    var notifications: [NSObjectProtocol] = []
    var timeObserver: Any?
    var metadata: [String: Any] = [:]

    init(id: String, intervalMillis: Double) {
      self.id = id
      self.interval = intervalMillis.isFinite ? min(10, max(0.1, intervalMillis / 1000)) : 0.5
    }

    func clear() {
      interruption.cancel()
      wantsPlayback = false
      seekSequence += 1
      observations.forEach { $0.invalidate() }
      observations.removeAll()
      notifications.forEach { NotificationCenter.default.removeObserver($0) }
      notifications.removeAll()
      if let token = timeObserver { player.removeTimeObserver(token) }
      timeObserver = nil
      player.pause()
      player.currentItem?.cancelPendingSeeks()
      player.replaceCurrentItem(with: nil)
    }
  }

  private let send: ([String: Any]) -> Void
  private var players: [String: Playback] = [:]
  private var sessionObservers: [NSObjectProtocol] = []
  private var remoteTargets: [(MPRemoteCommand, Any)] = []
  private var lockScreenID: String?

  init(send: @escaping ([String: Any]) -> Void) {
    self.send = send
    super.init()
    let center = NotificationCenter.default
    sessionObservers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
      guard let raw = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue,
        let kind = AVAudioSession.InterruptionType(rawValue: raw), let self = self else { return }
      if kind == .began {
        for state in self.players.values where state.interruption.begin(outputs: SoundPickInterruption.currentOutputs()) {
          state.wantsPlayback = false
          state.player.pause()
          self.emit(state, interrupted: true)
        }
      } else if kind == .ended {
        let flags = (note.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
        let allowed = AVAudioSession.InterruptionOptions(rawValue: flags).contains(.shouldResume)
        for state in self.players.values {
          guard let ticket = state.interruption.ticket else { continue }
          state.interruption.finish(ticket, allowed: allowed && state.error == nil && !state.didJustFinish &&
            state.player.currentItem?.status == .readyToPlay, outputs: SoundPickInterruption.currentOutputs()) { self.play(id: state.id) }
        }
      }
    })
    sessionObservers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
      guard let raw = (note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue,
        AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable,
        SoundPickInterruption.lostPrivateOutput(note) else { return }
      self?.pauseAll(routeLost: true)
    })
    sessionObservers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { [weak self] _ in
      guard let self = self else { return }
      self.pauseAll()
      for state in self.players.values {
        state.error = "系统音频服务已重置，请重试播放。"
        self.emit(state)
      }
    })
    onMain { [weak self] in self?.installRemoteCommands() }
  }

  deinit {
    sessionObservers.forEach { NotificationCenter.default.removeObserver($0) }
    let oldPlayers = Array(players.values)
    let targets = remoteTargets
    let hadLockScreen = lockScreenID != nil
    let cleanup = {
      oldPlayers.forEach { $0.clear() }
      targets.forEach { $0.0.removeTarget($0.1) }
      if hadLockScreen {
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        MPNowPlayingInfoCenter.default().playbackState = .stopped
        UIApplication.shared.endReceivingRemoteControlEvents()
      }
    }
    if Thread.isMainThread { cleanup() } else { DispatchQueue.main.async(execute: cleanup) }
  }

  private func onMain(_ block: @escaping () -> Void) {
    if Thread.isMainThread { block() } else { DispatchQueue.main.async(execute: block) }
  }

  private func mainValue<T>(_ block: () -> T) -> T {
    if Thread.isMainThread { return block() }
    return DispatchQueue.main.sync(execute: block)
  }

  func activateSession() throws {
    let configure = {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .default, options: [])
      // The JS mode effect runs at app launch. Activate only for a play intent,
      // so merely opening the library does not interrupt another app's audio.
      if self.players.values.contains(where: { $0.wantsPlayback }) { try session.setActive(true) }
    }
    if Thread.isMainThread { try configure() } else { try DispatchQueue.main.sync(execute: configure) }
  }

  func create(id: String, interval: Double) {
    onMain { [weak self] in
      guard let self = self else { return }
      self.players[id]?.clear()
      if self.lockScreenID == id { self.clearLockScreen() }
      let state = Playback(id: id, intervalMillis: interval)
      self.players[id] = state
      self.emit(state)
    }
  }

  func replace(id: String, uri: String, generation: Int) {
    onMain { [weak self] in
      guard let self = self, let state = self.players[id], generation >= state.generation else { return }
      state.clear()
      state.generation = generation
      state.didJustFinish = false
      state.error = nil
      state.player = AVPlayer()
      state.player.volume = state.volume
      state.player.automaticallyWaitsToMinimizeStalling = true
      if self.lockScreenID == id { self.clearLockScreen() }
      state.metadata = [:]
      guard !uri.isEmpty else { self.emit(state); return }
      let url: URL?
      if uri.hasPrefix("/") { url = URL(fileURLWithPath: uri) } else { url = URL(string: uri) }
      guard let target = url, ["file", "https", "http"].contains(target.scheme?.lowercased() ?? "") else {
        state.error = "音频地址无效，无法播放。"
        self.emit(state)
        return
      }
      let item = AVPlayerItem(url: target)
      state.player.replaceCurrentItem(with: item)
      self.observe(state, item: item)
      self.emit(state)
    }
  }

  func play(id: String) {
    onMain { [weak self] in
      guard let self = self, let state = self.players[id], state.player.currentItem != nil else { return }
      state.wantsPlayback = true
      do { try self.activateSession() }
      catch { state.wantsPlayback = false; state.error = error.localizedDescription; self.emit(state); return }
      state.interruption.request(outputs: SoundPickInterruption.currentOutputs())
      let wasFinished = state.didJustFinish
      state.didJustFinish = false
      if wasFinished {
        self.seek(id: id, seconds: 0) { [weak self, weak state] finished in
          guard let self = self, let state = state, finished, state.wantsPlayback else { return }
          state.player.play()
          self.emit(state)
        }
      } else {
        state.player.play()
        self.emit(state)
      }
    }
  }

  func pause(id: String) {
    onMain { [weak self] in
      guard let self = self, let state = self.players[id] else { return }
      state.interruption.cancel()
      state.wantsPlayback = false
      state.player.pause()
      self.emit(state)
    }
  }

  func setEconomy(id: String, enabled: Bool) {
    onMain { [weak self] in
      guard let self = self, let state = self.players[id], state.economy != enabled else { return }
      state.economy = enabled
      guard let item = state.player.currentItem else { return }
      self.observeProgress(state, item: item)
      if !enabled { self.emit(state) }
    }
  }

  private func pauseAll(routeLost: Bool = false) {
    for state in players.values {
      state.interruption.cancel()
      state.wantsPlayback = false
      state.player.pause()
      emit(state, interrupted: true, routeLost: routeLost)
    }
  }

  func setVolume(id: String, volume: Double) {
    onMain { [weak self] in
      guard volume.isFinite, let state = self?.players[id] else { return }
      state.volume = Float(min(1, max(0, volume)))
      state.player.volume = state.volume
    }
  }

  func seek(id: String, seconds: Double, beforeMs: Double = 0, afterMs: Double = 0, completion: @escaping (Bool) -> Void) {
    onMain { [weak self] in
      guard let self = self, seconds.isFinite, let state = self.players[id],
        let item = state.player.currentItem, item.status == .readyToPlay else { completion(false); return }
      let generation = state.generation
      state.seekSequence += 1
      let request = state.seekSequence
      let duration = self.finite(item.duration.seconds)
      let target = duration > 0 ? min(duration, max(0, seconds)) : max(0, seconds)
      state.didJustFinish = false
      let before = CMTime(seconds: self.finite(beforeMs) / 1000, preferredTimescale: 1000)
      let after = CMTime(seconds: self.finite(afterMs) / 1000, preferredTimescale: 1000)
      state.player.seek(to: CMTime(seconds: target, preferredTimescale: 1000), toleranceBefore: before, toleranceAfter: after) { [weak self, weak state, weak item] finished in
        guard let self = self else { completion(false); return }
        self.onMain {
          guard let state = state, let item = item, self.players[id] === state,
            state.generation == generation, state.seekSequence == request, state.player.currentItem === item else { completion(false); return }
          self.emit(state)
          completion(finished)
        }
      }
    }
  }

  func setLockScreen(id: String, active: Bool, metadata: [String: Any]) {
    onMain { [weak self] in
      guard let self = self, let state = self.players[id] else { return }
      guard active else { if self.lockScreenID == id { self.clearLockScreen() }; return }
      if self.lockScreenID == nil { UIApplication.shared.beginReceivingRemoteControlEvents() }
      self.lockScreenID = id
      state.metadata = metadata
      self.updateLockScreen(state)
    }
  }

  func dispose(id: String) {
    onMain { [weak self] in
      guard let self = self else { return }
      self.players.removeValue(forKey: id)?.clear()
      if self.lockScreenID == id { self.clearLockScreen() }
      if self.players.isEmpty { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
    }
  }

  private func observeProgress(_ state: Playback, item: AVPlayerItem) {
    let player = state.player, generation = state.generation
    if let token = state.timeObserver { player.removeTimeObserver(token) }
    let seconds = SoundPickClock.interval(state.interval, economy: state.economy)
    state.timeObserver = player.addPeriodicTimeObserver(
      forInterval: CMTime(seconds: seconds, preferredTimescale: 1000), queue: .main
    ) { [weak self, weak state, weak player, weak item] _ in
      guard let self = self, let state = state, let player = player, let item = item,
        self.players[state.id] === state, state.generation == generation,
        state.player === player, player.currentItem === item else { return }
      self.emit(state)
    }
  }

  private func observe(_ state: Playback, item: AVPlayerItem) {
    let player = state.player
    let generation = state.generation
    let update = { [weak self, weak state, weak player, weak item] in
      guard let self = self else { return }
      self.onMain {
        guard let state = state, let player = player, let item = item,
          self.players[state.id] === state, state.generation == generation,
          state.player === player, player.currentItem === item else { return }
        if item.status == .failed || player.status == .failed {
          state.error = item.error?.localizedDescription ?? player.error?.localizedDescription ?? "音频加载失败，请重试。"
          let shouldPause = state.wantsPlayback || player.rate != 0
          state.wantsPlayback = false
          if shouldPause { player.pause() }
        }
        self.emit(state)
      }
    }
    state.observations = [
      item.observe(\.status, options: [.initial, .new]) { _, _ in update() },
      item.observe(\.duration, options: [.new]) { _, _ in update() },
      item.observe(\.isPlaybackBufferEmpty, options: [.new]) { _, _ in update() },
      item.observe(\.isPlaybackLikelyToKeepUp, options: [.new]) { _, _ in update() },
      player.observe(\.timeControlStatus, options: [.new]) { _, _ in update() },
      player.observe(\.status, options: [.new]) { _, _ in update() },
    ]
    observeProgress(state, item: item)
    state.notifications.append(NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self, weak state, weak item] _ in
      guard let self = self, let state = state, let item = item, self.players[state.id] === state,
        state.generation == generation, state.player.currentItem === item else { return }
      state.wantsPlayback = false
      state.interruption.cancel()
      state.didJustFinish = true
      state.player.pause()
      self.emit(state)
    })
    state.notifications.append(NotificationCenter.default.addObserver(forName: .AVPlayerItemFailedToPlayToEndTime, object: item, queue: .main) { [weak self, weak state, weak item] note in
      guard let self = self, let state = state, let item = item, self.players[state.id] === state,
        state.generation == generation, state.player.currentItem === item else { return }
      state.error = (note.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? NSError)?.localizedDescription ?? "音频播放中断，请重试。"
      state.wantsPlayback = false
      state.player.pause()
      self.emit(state)
    })
  }

  private func finite(_ value: Double) -> Double { value.isFinite ? max(0, value) : 0 }

  private func emit(_ state: Playback, interrupted: Bool = false, routeLost: Bool = false) {
    if state.error != nil { state.interruption.cancel() }
    let item = state.player.currentItem
    let loaded = item?.status == .readyToPlay && state.error == nil
    let playing = loaded && state.player.timeControlStatus == .playing && !state.didJustFinish
    let control: String
    switch state.player.timeControlStatus {
    case .waitingToPlayAtSpecifiedRate: control = "waitingToPlayAtSpecifiedRate"
    case .playing: control = "playing"
    case .paused: control = "paused"
    @unknown default: control = state.wantsPlayback ? "waitingToPlayAtSpecifiedRate" : "paused"
    }
    send([
      "timeControlStatus": control, "soundPickInterrupted": interrupted, "soundPickRouteLost": routeLost,
      "id": state.id, "generation": state.generation,
      "currentTime": finite(state.player.currentTime().seconds), "duration": finite(item?.duration.seconds ?? 0),
      "isLoaded": loaded, "playing": playing, "didJustFinish": state.didJustFinish,
      "isBuffering": state.wantsPlayback && !state.didJustFinish && state.error == nil &&
        (!loaded || state.player.timeControlStatus == .waitingToPlayAtSpecifiedRate || item?.isPlaybackBufferEmpty == true),
      "error": state.error.map { String($0.prefix(1024)) } as Any? ?? NSNull(),
    ])
    if lockScreenID == state.id { updateLockScreen(state) }
  }

  private func updateLockScreen(_ state: Playback) {
    guard lockScreenID == state.id else { return }
    var info: [String: Any] = [:]
    for (input, output) in [("title", MPMediaItemPropertyTitle), ("artist", MPMediaItemPropertyArtist), ("albumTitle", MPMediaItemPropertyAlbumTitle)] {
      if let value = state.metadata[input] as? String { info[output] = String(value.prefix(512)) }
    }
    let playing = state.player.timeControlStatus == .playing && !state.didJustFinish
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = finite(state.player.currentTime().seconds)
    info[MPMediaItemPropertyPlaybackDuration] = finite(state.player.currentItem?.duration.seconds ?? 0)
    info[MPNowPlayingInfoPropertyPlaybackRate] = playing ? 1.0 : 0.0
    info[MPNowPlayingInfoPropertyDefaultPlaybackRate] = 1.0
    MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    MPNowPlayingInfoCenter.default().playbackState = playing ? .playing : .paused
    let enabled = state.player.currentItem?.status == .readyToPlay && state.error == nil
    let commands = MPRemoteCommandCenter.shared()
    commands.playCommand.isEnabled = enabled
    commands.pauseCommand.isEnabled = enabled
    commands.togglePlayPauseCommand.isEnabled = enabled
    commands.changePlaybackPositionCommand.isEnabled = enabled
  }

  private func clearLockScreen() {
    lockScreenID = nil
    MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    MPNowPlayingInfoCenter.default().playbackState = .stopped
    UIApplication.shared.endReceivingRemoteControlEvents()
    let commands = MPRemoteCommandCenter.shared()
    commands.playCommand.isEnabled = false
    commands.pauseCommand.isEnabled = false
    commands.togglePlayPauseCommand.isEnabled = false
    commands.changePlaybackPositionCommand.isEnabled = false
  }

  private func installRemoteCommands() {
    guard remoteTargets.isEmpty else { return }
    let commands = MPRemoteCommandCenter.shared()
    let bind: (MPRemoteCommand, @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus) -> Void = { [weak self] command, handler in
      self?.remoteTargets.append((command, command.addTarget(handler: handler)))
    }
    bind(commands.playCommand) { [weak self] _ in self?.remote { self?.play(id: $0.id) } ?? .commandFailed }
    bind(commands.pauseCommand) { [weak self] _ in self?.remote { self?.pause(id: $0.id) } ?? .commandFailed }
    bind(commands.togglePlayPauseCommand) { [weak self] _ in
      self?.remote { state in
        if state.wantsPlayback { self?.pause(id: state.id) } else { self?.play(id: state.id) }
      } ?? .commandFailed
    }
    bind(commands.changePlaybackPositionCommand) { [weak self] event in
      guard let event = event as? MPChangePlaybackPositionCommandEvent, event.positionTime.isFinite else { return .commandFailed }
      return self?.remote { self?.seek(id: $0.id, seconds: event.positionTime) { _ in } } ?? .commandFailed
    }
    commands.nextTrackCommand.isEnabled = false
    commands.previousTrackCommand.isEnabled = false
    commands.skipForwardCommand.isEnabled = false
    commands.skipBackwardCommand.isEnabled = false
    if lockScreenID == nil { clearLockScreen() }
  }

  private func remote(_ action: (Playback) -> Void) -> MPRemoteCommandHandlerStatus {
    return mainValue {
      guard let id = lockScreenID, let state = players[id], state.player.currentItem?.status == .readyToPlay,
        state.error == nil else { return .noSuchContent }
      action(state)
      return .success
    }
  }
}
