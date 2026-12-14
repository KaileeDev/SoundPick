// Applied to the disposable SDK 58 prebuild. Media3 may be buffering (not
// isPlaying) when focus changes, and its session can pause an already paused
// player without producing a new ExoPlayer state transition.
module.exports = function patchAudioFocus(files, replace) {
  let { moduleSource, base, player, controls } = files;
  for (const indent of [12, 14]) {
    const spaces = ' '.repeat(indent);
    const pause = '\n' + spaces + '  playable.isPaused = true\n' + spaces + '  playable.pause()';
    moduleSource = replace(moduleSource, spaces + 'if (playable.isPlaying) {' + pause,
      spaces + 'if (playable.hasActivePlaybackIntent()) {' + pause, 1, 'transient audio focus');
  }
  moduleSource = replace(moduleSource,
    '      playable.isPaused = true\n      return\n    }\n    playable.play()',
    '      playable.isPaused = true\n      (playable as? BaseAudioPlayer)?.notifyInterruption()\n      return\n    }\n    playable.isPaused = false\n    playable.play()',
    1, 'delayed focus');
  base = replace(base, '  protected fun installPlayerListeners() {',
    `  fun notifyInterruption(routeLost: Boolean = false) {
    sendStatusUpdate(mapOf("soundPickInterrupted" to true, "soundPickRouteLost" to routeLost, "playing" to false))
  }

  protected fun installPlayerListeners() {`, 1, 'interruption signal');
  base = replace(base, '      override fun onIsPlayingChanged(isPlaying: Boolean) {',
    `      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        updateClockJob()
        if (!playWhenReady && (isPaused || reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY)) {
          notifyInterruption()
        } else if (ref.playbackState == Player.STATE_BUFFERING) {
          sendStatusUpdate()
        }
      }

      override fun onIsPlayingChanged(isPlaying: Boolean) {`, 1, 'buffering intent');
  // Stop scheduling callbacks entirely while paused. State changes still
  // publish synchronously. Only steady background playback uses a slower clock.
  if (!base.includes('private fun updateClockJob()')) {
    const start = base.indexOf('  protected fun startUpdating() {');
    const end = base.indexOf('  protected fun sendStatusUpdate(', start);
    if (start < 0 || end < start || !base.slice(start, end).includes('delay(updateInterval.toLong())')) {
      throw new Error('Review Expo Audio periodic updates');
    }
    base = base.slice(0, start) + `  private var economy = false

  fun setClockEconomy(enabled: Boolean) {
    if (economy == enabled) return
    economy = enabled
    if (!enabled && ref.isPlaying) sendStatusUpdate()
    updateClockJob()
  }

  private fun needsClock() = ref.isPlaying ||
    (ref.playWhenReady && ref.playbackState == Player.STATE_BUFFERING)

  private fun updateClockJob() {
    updateJob?.cancel()
    updateJob = null
    if (!needsClock()) return
    updateJob = playerScope.launch {
      while (needsClock()) {
        val period = updateInterval.toLong().coerceAtLeast(1L)
        delay(if (economy && ref.isPlaying) maxOf(period, 2000L) else period)
        if (needsClock()) sendStatusUpdate()
      }
    }
  }

  protected fun startUpdating() {
    sendStatusUpdate()
    updateClockJob()
  }

` + base.slice(end);
  }
  base = replace(base, '        playing = isPlaying', '        playing = isPlaying\n        updateClockJob()', 1, 'playing clock');
  base = replace(base, '        previousPlaybackState = playbackState',
    '        previousPlaybackState = playbackState\n        updateClockJob()', 1, 'clock transitions');
  moduleSource = replace(moduleSource, '      Function("pause") { player: AudioPlayer ->',
    `      Function("setSoundPickEconomy") { player: AudioPlayer, enabled: Boolean ->
        runOnMain { player.setClockEconomy(enabled) }
      }

      Function("pause") { player: AudioPlayer ->`, 1, 'background clock mode');
  // Media3 handles noisy outputs during playback. A paused player waiting
  // for focus or a still-resolving source has no active Media3 receiver.
  moduleSource = replace(moduleSource, '  private val ringerModeReceiver = RingerModeReceiver {',
    `  private fun stopForRouteLoss() {
    players.values.forEach { player ->
      player.isPaused = false
      player.pause()
      player.notifyInterruption(routeLost = true)
    }
    releaseAudioFocusIfUnused()
  }

  private val soundPickNoisyReceiver = object : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context, intent: android.content.Intent) {
      if (intent.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) stopForRouteLoss()
    }
  }

  private var lastMediaOutput: SoundPickRoute? = null

  private fun classify(device: android.media.AudioDeviceInfo): SoundPickRoute {
    val headset = when (device.type) {
      android.media.AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET,
      android.media.AudioDeviceInfo.TYPE_USB_HEADSET,
      android.media.AudioDeviceInfo.TYPE_HEARING_AID,
      android.media.AudioDeviceInfo.TYPE_BLE_HEADSET -> true
      else -> false
    }
    val wireless = when (device.type) {
      android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
      android.media.AudioDeviceInfo.TYPE_BLE_SPEAKER,
      android.media.AudioDeviceInfo.TYPE_BLE_BROADCAST -> true
      else -> false
    }
    return SoundPickRoute(device.id, headset, wireless)
  }

  private fun mediaOutput(): SoundPickRoute? {
    if (Build.VERSION.SDK_INT < 33) return null
    val music = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
      .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    return runCatching {
      audioManager.getAudioDevicesForAttributes(music).singleOrNull()?.let { classify(it) }
    }.getOrNull()
  }

  private fun canResumeOutput(): Boolean {
    return SoundPickRoute.mayResume(lastMediaOutput, mediaOutput(), Build.VERSION.SDK_INT >= 33)
  }

  private fun monitoredOutput(device: android.media.AudioDeviceInfo) =
    device.isSink && classify(device).let { it.headset || it.wireless }

  private val soundPickDevices = object : android.media.AudioDeviceCallback() {
    override fun onAudioDevicesAdded(added: Array<out android.media.AudioDeviceInfo>) {
      // Do not replace the pre-interruption route while a resume is pending.
      if (added.any { monitoredOutput(it) } && players.values.none { it.isPaused }) {
        val previous = lastMediaOutput
        if (previous == null || (!previous.wireless && !previous.headset)) {
          mediaOutput()?.let { lastMediaOutput = it }
        }
      }
    }

    override fun onAudioDevicesRemoved(removed: Array<out android.media.AudioDeviceInfo>) {
      if (removed.none { monitoredOutput(it) }) return
      val previous = lastMediaOutput
      val next = mediaOutput()
      val removedPrevious = previous != null && removed.any { it.isSink && it.id == previous.id }
      val remaining = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { monitoredOutput(it) }
      if (SoundPickRoute.stopOnRemoval(previous, next, removedPrevious,
          players.values.any { it.isPlaying }, remaining)) {
        stopForRouteLoss()
      }
      lastMediaOutput = next
    }
  }

  private val ringerModeReceiver = RingerModeReceiver {`, 1, 'audio route loss');
  moduleSource = replace(moduleSource, '\n    val focusResult = requestAudioFocus()',
    '\n    lastMediaOutput = mediaOutput()\n    val focusResult = requestAudioFocus()', 1, 'capture media output');
  moduleSource = replace(moduleSource, '      when (focusChange) {',
    `      if ((focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT ||
          focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) &&
          players.values.none { it.isPaused } && players.values.any { it.hasActivePlaybackIntent() }) {
        lastMediaOutput = SoundPickRoute.atInterruption(lastMediaOutput, mediaOutput())
      }
      when (focusChange) {`, 1, 'snapshot on transient loss');
  moduleSource = replace(moduleSource, `        AudioManager.AUDIOFOCUS_LOSS -> {
          releaseAudioFocus()
          allPlayables.forEach { playable ->
            playable.isPaused = false
            playable.pause()
          }`, `        AudioManager.AUDIOFOCUS_LOSS -> {
          releaseAudioFocus()
          allPlayables.forEach { playable ->
            val interrupted = playable.shouldResumeAfterFocus()
            playable.isPaused = false
            playable.pause()
            if (interrupted) (playable as? BaseAudioPlayer)?.notifyInterruption()
          }`, 1, 'permanent focus loss cancels pending startup');
  moduleSource = replace(moduleSource, '        AudioManager.AUDIOFOCUS_GAIN -> {',
    `        AudioManager.AUDIOFOCUS_GAIN -> {
          if (players.values.any { it.isPaused } && !canResumeOutput()) {
            stopForRouteLoss()
            return@launch
          }`, 1, 'recheck interrupted route');
  moduleSource = replace(moduleSource,
    '      context.registerReceiver(ringerModeReceiver, IntentFilter(AudioManager.RINGER_MODE_CHANGED_ACTION))',
    `      context.registerReceiver(ringerModeReceiver, IntentFilter(AudioManager.RINGER_MODE_CHANGED_ACTION))
      context.registerReceiver(soundPickNoisyReceiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY))
      audioManager.registerAudioDeviceCallback(soundPickDevices, android.os.Handler(android.os.Looper.getMainLooper()))`, 1, 'route listener');
  moduleSource = replace(moduleSource, '      context.unregisterReceiver(ringerModeReceiver)',
    `      context.unregisterReceiver(ringerModeReceiver)
      context.unregisterReceiver(soundPickNoisyReceiver)
      audioManager.unregisterAudioDeviceCallback(soundPickDevices)`, 1, 'route cleanup');
  player = replace(player, '    val playingStatus = if (isBuffering) {\n      intendedPlayingState',
    '    val playingStatus = if (isBuffering) {\n      ref.playWhenReady', 1, 'actual play intent');
  controls = replace(controls, '        ACTION_PAUSE -> currentPlayer.pause()',
    '        ACTION_PAUSE -> pauseFromControls(playable)', 1, 'notification pause');
  controls = replace(controls, '          if (currentPlayer.isPlaying) {\n            currentPlayer.pause()',
    '          if (currentPlayer.playWhenReady) {\n            pauseFromControls(playable)', 1, 'notification toggle');
  controls = replace(controls, '  private fun resolveSessionPlayer(',
    `  private fun pauseFromControls(playable: LockScreenPlayable) {
    val pending = playable.isPaused
    playable.isPaused = false
    playable.player.pause()
    if (pending) playable.onPlaybackStateChange?.invoke(false)
    (playable as? expo.modules.audio.BaseAudioPlayer)?.notifyInterruption()
  }

  private fun resolveSessionPlayer(`, 1, 'explicit media pause');
  controls = replace(controls, '      override fun getSeekForwardIncrement(): Long = forwardMs',
    `      override fun pause() = pauseFromControls(playable)

      override fun setPlayWhenReady(playWhenReady: Boolean) {
        if (playWhenReady) super.setPlayWhenReady(true) else pause()
      }

      override fun getSeekForwardIncrement(): Long = forwardMs`, 1, 'media controller pause');
  return { moduleSource, base, player, controls };
};
