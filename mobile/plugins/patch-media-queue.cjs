// Expo Audio's MediaSession sees one ExoPlayer item. SoundPick owns the
// logical queue, including priority play, repeat, shuffle and online sources.
module.exports = function patchMediaQueue(files, replace) {
  let { player, controls } = files;
  player = replace(player, '  // Lock screen controls', `  override val supportsNextTrack get() = lockScreenOptions?.showNextTrack == true
  override val supportsPreviousTrack get() = lockScreenOptions?.showPreviousTrack == true

  override fun nextTrack() {
    if (isActiveForLockScreen && supportsNextTrack) sendStatusUpdate(mapOf("soundPickTrackCommand" to "next"))
  }

  override fun previousTrack() {
    if (isActiveForLockScreen && supportsPreviousTrack) sendStatusUpdate(mapOf("soundPickTrackCommand" to "previous"))
  }

  // Lock screen controls`, 1, 'queue commands');
  controls = replace(controls, '      override fun getAvailableCommands(): Player.Commands {',
    `      override fun seekToNext() = playable.nextTrack()
      override fun seekToNextMediaItem() = playable.nextTrack()
      override fun seekToPrevious() = playable.previousTrack()
      override fun seekToPreviousMediaItem() = playable.previousTrack()

      override fun isCommandAvailable(command: Int) = availableCommands.contains(command)

      override fun getAvailableCommands(): Player.Commands {`, 1, 'standard transport controls');
  controls = replace(controls, '        val commands = super.getAvailableCommands().buildUpon()',
    `        val commands = super.getAvailableCommands().buildUpon()
        if (playable.supportsNextTrack) {
          commands.add(Player.COMMAND_SEEK_TO_NEXT).add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
        }
        if (playable.supportsPreviousTrack) {
          commands.add(Player.COMMAND_SEEK_TO_PREVIOUS).add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
        }`, 1, 'supported transport commands');
  // Media3 1.9 removes ACTION_SKIP_TO_NEXT/PREVIOUS from the platform
  // session when custom buttons occupy these slots, even for player commands.
  // Let SystemUI use the standard actions for our logical queue. The explicit
  // notification PendingIntents for older Android versions stay in place.
  controls = replace(controls, '    val mediaButtons = mutableListOf<CommandButton>()',
    `    if (currentPlayable?.supportsNextTrack == true && currentPlayable?.supportsPreviousTrack == true) return
    val mediaButtons = mutableListOf<CommandButton>()`, 1, 'standard media layout');
  return { ...files, player, controls };
};
