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
    `  fun notifyInterruption() {
    sendStatusUpdate(mapOf("soundPickInterrupted" to true, "playing" to false))
  }

  protected fun installPlayerListeners() {`, 1, 'interruption signal');
  base = replace(base, '      override fun onIsPlayingChanged(isPlaying: Boolean) {',
    `      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
        if (!playWhenReady && (isPaused || reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY)) {
          notifyInterruption()
        } else if (ref.playbackState == Player.STATE_BUFFERING) {
          sendStatusUpdate()
        }
      }

      override fun onIsPlayingChanged(isPlaying: Boolean) {`, 1, 'buffering intent');
  // Keep the existing 500 ms native heartbeat during a stalled rebuffer.
  // JS timers may be suspended while the audio service is in the background.
  base = replace(base, '        if (playing) {',
    '        if (playing || (ref.playWhenReady && ref.playbackState == Player.STATE_BUFFERING)) {', 1, 'buffering heartbeat');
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
