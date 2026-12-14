// Keep one successor in the same Media3 timeline. A one-item player otherwise
// publishes STATE_ENDED and gives up audio focus before JS starts the next URL.
module.exports = function patchMediaHandoff(files, replace) {
  let { moduleSource, player } = files;
  moduleSource = replace(moduleSource, '      Function("replace") { player: AudioPlayer, source: AudioSource? ->',
    `      Function("setSoundPickNext") { player: AudioPlayer, url: String?, token: String ->
        runOnMain {
          val source = url?.let { createMediaItem(AudioSource(it, null)) }
          player.setSoundPickNext(source, token)
        }
      }

      Function("replace") { player: AudioPlayer, source: AudioSource? ->`, 1, 'next source binding');
  player = replace(player, '  fun setMediaSource(source: MediaSource) {',
    `  private var nextToken: String? = null

  fun setSoundPickNext(source: MediaSource?, token: String): Boolean {
    if (source == null) {
      if (nextToken != token) return false
      nextToken = null
      if (ref.mediaItemCount == 2 && ref.currentMediaItemIndex == 0) ref.removeMediaItem(1)
      return true
    }
    if (!ref.isPlaying || ref.mediaItemCount != 1 || nextToken != null) return false
    nextToken = token
    ref.addMediaSource(source)
    return true
  }

  override fun onMediaItemChanged(mediaItem: androidx.media3.common.MediaItem?, reason: Int) {
    val token = nextToken
    if (token != null && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && ref.currentMediaItemIndex == 1) {
      nextToken = null
      sendStatusUpdate(mapOf("soundPickTransition" to token))
      // Avoid modifying the timeline inside Media3's listener dispatch.
      android.os.Handler(ref.applicationLooper).post {
        if (ref.mediaItemCount == 2 && ref.currentMediaItemIndex == 1) ref.removeMediaItem(0)
      }
    } else {
      super.onMediaItemChanged(mediaItem, reason)
    }
  }

  fun setMediaSource(source: MediaSource) {
    nextToken = null`, 1, 'Media3 queue transition');
  player = replace(player, '  fun clearMediaSource() {', '  fun clearMediaSource() {\n    nextToken = null', 1, 'queue reset');
  return { ...files, moduleSource, player };
};
