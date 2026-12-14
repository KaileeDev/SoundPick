const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

function patch(text, before, after) {
  if (text.includes(after)) return text;
  if (text.split(before).length !== 2) throw new Error('Review Expo Audio iOS interruption integration at ' + before);
  return text.replace(before, after);
}

// SDK 58 keeps interrupted players by id. The same player can be paused or
// reused for a new song before AVAudioSession returns focus.
module.exports = config => withDangerousMod(config, ['ios', async config => {
  const ios = path.join(config.modRequest.projectRoot, 'node_modules/expo-audio/ios');
  const moduleFile = path.join(ios, 'AudioModule.swift');
  const playerFile = path.join(ios, 'AudioPlayer.swift');
  let moduleText = await fs.readFile(moduleFile, 'utf8');
  let player = await fs.readFile(playerFile, 'utf8');
  player = patch(player, '  var wasPlaying = false', '  let soundPickIntent = SoundPickInterruption()\n  private var soundPickEconomy = false\n  var wasPlaying = false');
  player = patch(player, '  func play(at rate: Float) {', '  func play(at rate: Float) {\n    soundPickIntent.request(outputs: SoundPickInterruption.currentOutputs())');
  for (const declaration of ['func pause()', 'func replaceWithPreloadedItem(_ item: AVPlayerItem?)',
    'func replaceCurrentSource(source: AudioSource?)', 'public override func sharedObjectWillRelease()']) {
    player = patch(player, '  ' + declaration + ' {', '  ' + declaration + ' {\n    soundPickIntent.cancel()');
  }
  player = patch(player, '        let currentTime = finishedItem.duration.seconds',
    '        self.soundPickIntent.cancel()\n        let currentTime = finishedItem.duration.seconds');
  moduleText = patch(moduleText, '      Function("pause") { player in\n        player.ref.pause()',
    '      Function("pause") { player in\n        player.pause()');
  moduleText = patch(moduleText, '      if playable.isPlaying {\n        interruptedPlayers.insert(playable.id)',
    `      if let player = playable as? AudioPlayer, interruptionMode == .doNotMix {
        if player.soundPickIntent.begin(outputs: SoundPickInterruption.currentOutputs()) {
          player.ref.pause()
          player.updateStatus(with: ["soundPickInterrupted": true, "playing": false])
        }
        return
      }
      if playable.isPlaying {
        interruptedPlayers.insert(playable.id)`);
  moduleText = patch(moduleText, '  private func handleInterruptionEnded(with options: AVAudioSession.InterruptionOptions) {',
    `  private func handleInterruptionEnded(with options: AVAudioSession.InterruptionOptions) {
    let pending = registry.allPlayers.values.compactMap { player in
      player.soundPickIntent.ticket.map { (player.id, $0) }
    }`);
  moduleText = patch(moduleText,
    '      guard let self, self.audioEnabled.withLock({ $0 }), self.applySessionActive(true) else {\n        return\n      }\n      if options.contains(.shouldResume) {',
    `      guard let self else { return }
      let active = self.audioEnabled.withLock({ $0 }) && self.applySessionActive(true)
      for (id, token) in pending {
        guard let player = self.registry.allPlayers[id] else { continue }
        let permitted = active && options.contains(.shouldResume) && player.ref.currentItem?.status == .readyToPlay
        player.soundPickIntent.finish(token, allowed: permitted, outputs: SoundPickInterruption.currentOutputs()) { player.resumePlayback() }
      }
      if active && options.contains(.shouldResume) {`);
  moduleText = patch(moduleText, '    case .oldDeviceUnavailable:\n      pauseAllPlayers()',
    `    case .oldDeviceUnavailable:
      guard SoundPickInterruption.lostPrivateOutput(notification) else { return }
      for player in registry.allPlayers.values {
        player.wasPlaying = false
        player.pause()
        player.updateStatus(with: ["soundPickInterrupted": true, "soundPickRouteLost": true, "playing": false])
      }
      pauseAllPlayers()`);
  player = patch(player, '  private func registerTimeObserver() {',
    `  func setClockEconomy(_ enabled: Bool) {
    guard soundPickEconomy != enabled else { return }
    soundPickEconomy = enabled
    guard timeToken != nil else { return }
    registerTimeObserver()
    if !enabled { updateStatus(with: [:]) }
  }

  private func registerTimeObserver() {`);
  player = patch(player, '    let updateInterval = interval / 1000',
    '    let updateInterval = SoundPickClock.interval(interval / 1000, economy: soundPickEconomy)');
  moduleText = patch(moduleText, '      Function("pause") { player in\n        player.pause()',
    `      Function("setSoundPickEconomy") { (player: AudioPlayer, enabled: Bool) in
        player.setClockEconomy(enabled)
      }

      Function("pause") { player in
        player.pause()`);
  await fs.copyFile(path.join(__dirname, 'SoundPickInterruption.swift'), path.join(ios, 'SoundPickInterruption.swift'));
  await fs.writeFile(moduleFile, moduleText);
  await fs.writeFile(playerFile, player);
  return config;
}]);
