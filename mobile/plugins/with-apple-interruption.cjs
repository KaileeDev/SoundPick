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
  // A media services reset creates a new AVPlayer with external playback on by default.
  player = patch(player, '    ref = AudioUtils.createAVPlayer(from: source)',
    `    let allowExternal = ref.allowsExternalPlayback
    ref = AudioUtils.createAVPlayer(from: source)
    ref.allowsExternalPlayback = allowExternal`);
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
  // Updating metadata through refreshActivePlayable would briefly clear the
  // system card and its controls on every lyric. Keep the session intact.
  const mediaFile = path.join(ios, 'MediaController.swift');
  let media = await fs.readFile(mediaFile, 'utf8');
  moduleText = patch(moduleText, '      Function("setSoundPickEconomy")',
    `      Function("setSoundPickLyrics") { (player: AudioPlayer, times: [Double], lines: [String]) in
        MediaController.shared.setSoundPickLyrics(player, times: times, lines: lines)
      }

      Function("setSoundPickEconomy")`);
  media = patch(media, '  private var isLiveStream = false',
    `  private var isLiveStream = false
  private var soundPickLyrics: SoundPickLyrics?

  func setSoundPickLyrics(_ player: AudioPlayer, times: [Double], lines: [String]) {
    performOnMain { [self, player] in
      guard self.activePlayable === player else { return }
      self.soundPickLyrics = SoundPickLyrics(player: player.lockScreenPlayer, times: times, lines: lines) { [weak self, weak player] in
        guard let player else { return }
        self?.updateNowPlayingInfoOnMain(for: player)
      }
      self.updateNowPlayingInfoOnMain(for: player)
    }
  }`);
  media = patch(media, '    activePlayable = playable', '    soundPickLyrics = nil\n    activePlayable = playable');
  media = patch(media, '    activePlayable = nil', '    soundPickLyrics = nil\n    activePlayable = nil');
  media = patch(media, '      applyUserMetadata(&nowPlayingInfo, from: userMetadata)',
    `      applyUserMetadata(&nowPlayingInfo, from: userMetadata)
      if let line = soundPickLyrics?.line(for: playable.lockScreenPlayer) {
        nowPlayingInfo[MPMediaItemPropertyArtist] = line
      }`);
  // A late album URL must keep the lyric observer and remote controls alive.
  moduleText = patch(moduleText,
    '          MediaController.shared.refreshActivePlayable(player, options: player.lockScreenOptions)',
    '          MediaController.shared.updateNowPlayingInfo(for: player)');
  media = patch(media, '  private var currentArtworkUrl: URL?',
    '  private var soundPickRetryAt: Date?\n  private var currentArtworkUrl: URL?');
  media = patch(media, '      currentArtworkUrl = artworkUrl',
    '      soundPickRetryAt = nil\n      currentArtworkUrl = artworkUrl');
  media = patch(media, '    guard artworkLoadToken == nil else {',
    `    // Do not leave the previous album in the system card while fetching.
    info.removeValue(forKey: MPMediaItemPropertyArtwork)
    if let retry = soundPickRetryAt, retry > Date() { return }
    guard artworkLoadToken == nil else {`);
  media = patch(media, '      guard let artwork else {\n        return',
    '      guard let artwork else {\n        self.soundPickRetryAt = Date().addingTimeInterval(20)\n        return');
  media = patch(media, '    URLSession.shared.dataTask(with: url) { data, _, error in',
    `    if url.isFileURL || url.scheme == "data" {
      DispatchQueue.global(qos: .utility).async {
        let image = (try? Data(contentsOf: url)).flatMap { UIImage(data: $0) }
        self.performOnMain {
          completion(image.map { picture in MPMediaItemArtwork(boundsSize: picture.size) { _ in picture } })
        }
      }
      return
    }
    var request = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 10)
    request.httpShouldHandleCookies = false
    URLSession.shared.dataTask(with: request) { data, response, error in`);
  media = patch(media, '      guard let data, let image = UIImage(data: data) else {',
    `      guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
            let data, data.count <= 8 * 1024 * 1024,
            let source = CGImageSourceCreateWithData(data as CFData, nil),
            let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
              kCGImageSourceCreateThumbnailFromImageAlways: true,
              kCGImageSourceCreateThumbnailWithTransform: true,
              kCGImageSourceThumbnailMaxPixelSize: 600,
              kCGImageSourceShouldCacheImmediately: true
            ] as CFDictionary) else {`);
  media = patch(media, '      let artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }',
    '      let image = UIImage(cgImage: thumbnail)\n      let artwork = MPMediaItemArtwork(boundsSize: image.size) { _ in image }');
  media = patch(media, 'import MediaPlayer', 'import ImageIO\nimport MediaPlayer');
  await fs.copyFile(path.join(__dirname, 'SoundPickLyrics.swift'), path.join(ios, 'SoundPickLyrics.swift'));
  await fs.writeFile(mediaFile, media);
  await fs.copyFile(path.join(__dirname, 'SoundPickInterruption.swift'), path.join(ios, 'SoundPickInterruption.swift'));
  await fs.writeFile(moduleFile, moduleText);
  await fs.writeFile(playerFile, player);
  return config;
}]);
