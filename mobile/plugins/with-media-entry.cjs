const { withDangerousMod, withMainActivity } = require('@expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

// Expo Audio 58 owns the Android MediaSession but doesn't expose these
// notification and Activity options. Apply the changes during native prebuild.
function replaceExactly(source, before, after, count, description) {
  if (source.split(after).length - 1 === count) return source;
  if (source.split(before).length - 1 !== count) {
    throw new Error(`Expo Audio changed its ${description}; update with-media-entry.cjs before building.`);
  }
  return source.replaceAll(before, after);
}

const withAudioSession = config => withDangerousMod(config, ['android', async config => {
  const scheme = config.scheme;
  if (typeof scheme !== 'string' || !/^[a-z][a-z0-9+.-]*$/.test(scheme)) {
    throw new Error('The media entry requires the app’s Expo URL scheme.');
  }
  const project = config.modRequest.projectRoot;
  const android = path.join(project, 'node_modules/expo-audio/android/src/main');
  const service = path.join(android, 'java/expo/modules/audio/service');
  const controlsPath = path.join(service, 'AudioControlsService.kt');
  const metadataPath = path.join(service, 'MetadataInjectingPlayer.kt');
  const recordsPath = path.join(android, 'java/expo/modules/audio/AudioRecords.kt');
  let controls = await fs.readFile(controlsPath, 'utf8');
  let metadata = await fs.readFile(metadataPath, 'utf8');
  const records = replaceExactly(await fs.readFile(recordsPath, 'utf8'),
    '  @Field val albumTitle: String?,\n  @Field val artworkUrl: URL?\n) : Record',
    '  @Field val albumTitle: String?,\n  @Field val artworkUrl: URL?,\n  @Field val lyricInfo: String? = null\n) : Record', 1, 'media metadata record');
  controls = replaceExactly(controls, 'import androidx.core.app.NotificationCompat',
    'import androidx.core.app.NotificationCompat\nimport androidx.core.graphics.drawable.toBitmap\nimport expo.modules.audio.R\nimport java.io.ByteArrayOutputStream', 1, 'service imports');
  controls = replaceExactly(controls, '  private var artworkLoadJob: Job? = null', `  private var artworkLoadJob: Job? = null
  private val appArtwork by lazy { applicationInfo.loadIcon(packageManager).toBitmap(128, 128) }
  private val appArtworkData by lazy {
    ByteArrayOutputStream().use { stream ->
      appArtwork.compress(Bitmap.CompressFormat.PNG, 100, stream)
      stream.toByteArray()
    }
  }`, 1, 'artwork storage');
  controls = replaceExactly(controls, '.setSmallIcon(androidx.media3.session.R.drawable.media3_icon_circular_play)',
    '.setSmallIcon(R.drawable.soundpick_media_icon)', 2, 'notification icons');
  controls = replaceExactly(controls, '    val appIntent = packageManager.getLaunchIntentForPackage(packageName) ?: return null', `    val appIntent = packageManager.getLaunchIntentForPackage(packageName) ?: return null
    appIntent.action = Intent.ACTION_VIEW
    appIntent.data = android.net.Uri.parse("${scheme}:///?player=lyrics")`, 1, 'content intent');
  controls = replaceExactly(controls, '.setLargeIcon(currentArtwork)', '.setLargeIcon(currentArtwork ?: appArtwork)', 1, 'notification artwork');
  controls = replaceExactly(controls,
    '          .setCallback(AudioMediaSessionCallback(this@AudioControlsService))\n          .build()',
    '          .setCallback(AudioMediaSessionCallback(this@AudioControlsService))\n          .apply { buildContentIntent()?.let { setSessionActivity(it) } }\n          .build()', 2, 'media session builders');
  controls = replaceExactly(controls,
    'MetadataInjectingPlayer(resolveSessionPlayer(playable, options))',
    'MetadataInjectingPlayer(resolveSessionPlayer(playable, options), appArtworkData)', 2, 'metadata players');
  controls = replaceExactly(controls, '          val bitmap = url.openConnection().getInputStream().use {', `          val connection = url.openConnection().apply {
            connectTimeout = 4000
            readTimeout = 5000
          }
          val bitmap = connection.getInputStream().use {`, 1, 'artwork loader');
  controls = replaceExactly(controls, '    loadArtworkFromUrl(artworkUrl) { bitmap ->',
    '    if (artworkUrl != currentArtworkUrl) currentArtwork = null\n    loadArtworkFromUrl(artworkUrl) { bitmap ->', 1, 'artwork update');
  metadata = replaceExactly(metadata, '  player: Player\n) : ForwardingPlayer(player)',
    '  player: Player,\n  private val appArtworkData: ByteArray\n) : ForwardingPlayer(player)', 1, 'metadata constructor');
  metadata = replaceExactly(metadata, '      .setArtworkData(null, null)',
    '      .setArtworkData(if (metadata != null && metadata.artworkUrl == null) appArtworkData else null, MediaMetadata.PICTURE_TYPE_FRONT_COVER)', 1, 'metadata artwork');
  metadata = replaceExactly(metadata, 'import android.os.Handler',
    'import android.os.Bundle\nimport android.os.Handler', 1, 'metadata imports');
  metadata = replaceExactly(metadata, '  private var injectedMetadata: Metadata? = null',
    '  private var injectedMetadata: Metadata? = null\n  private var suppressMetadataExtras = false', 1, 'metadata state');
  metadata = replaceExactly(metadata, '    return super.getMediaMetadata()\n      .buildUpon()', `    val base = super.getMediaMetadata()
    val lyricInfo = metadata?.lyricInfo
    val extras = if (lyricInfo.isNullOrEmpty()) base.extras else Bundle(base.extras ?: Bundle.EMPTY).apply {
      putString("lyricInfo", lyricInfo)
    }
    return base.buildUpon()
      .setExtras(if (suppressMetadataExtras) null else extras)`, 1, 'media session lyrics');
  metadata = replaceExactly(metadata, '    val previousMetadata = mediaMetadata\n    injectedMetadata = metadata',
    '    val previousMetadata = mediaMetadata\n    val previousLyricInfo = injectedMetadata?.lyricInfo\n    injectedMetadata = metadata', 1, 'lyric update state');
  metadata = replaceExactly(metadata, `    if (previousMetadata == newMetadata) {
      return
    }

    val events = Player.Events(`, `    if (previousMetadata == newMetadata) {
      if (previousLyricInfo == metadata?.lyricInfo) return
      // Media3 compares the presence of extras but not their contents. Republish when
      // the same track's lyrics are replaced or their manual offset changes.
      suppressMetadataExtras = true
      try {
        dispatchMetadataChanged(mediaMetadata)
      } finally {
        suppressMetadataExtras = false
      }
    }
    dispatchMetadataChanged(newMetadata)
  }

  private fun dispatchMetadataChanged(newMetadata: MediaMetadata) {
    val events = Player.Events(`, 1, 'lyric update dispatch');

  // Kotlin's interface delegation skips the Java default methods on Player.Listener.
  // Media3 needs these individual callbacks to update the platform session even
  // when the item is fully buffered and there are no further progress updates.
  metadata = replaceExactly(metadata, '  ) : Player.Listener by listener {',
    `  ) : Player.Listener {
    override fun onPlaybackStateChanged(playbackState: Int) = listener.onPlaybackStateChanged(playbackState)
    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) =
      listener.onPlayWhenReadyChanged(playWhenReady, reason)
    override fun onIsPlayingChanged(isPlaying: Boolean) = listener.onIsPlayingChanged(isPlaying)
    override fun onPlaybackSuppressionReasonChanged(reason: Int) = listener.onPlaybackSuppressionReasonChanged(reason)
    override fun onIsLoadingChanged(isLoading: Boolean) = listener.onIsLoadingChanged(isLoading)
    override fun onPlayerError(error: androidx.media3.common.PlaybackException) = listener.onPlayerError(error)
    override fun onMediaItemTransition(mediaItem: androidx.media3.common.MediaItem?, reason: Int) =
      listener.onMediaItemTransition(mediaItem, reason)
    override fun onTimelineChanged(timeline: androidx.media3.common.Timeline, reason: Int) =
      listener.onTimelineChanged(timeline, reason)
    override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) =
      listener.onPositionDiscontinuity(oldPosition, newPosition, reason)
    override fun onPlaybackParametersChanged(playbackParameters: androidx.media3.common.PlaybackParameters) =
      listener.onPlaybackParametersChanged(playbackParameters)
    override fun onAvailableCommandsChanged(availableCommands: Player.Commands) =
      listener.onAvailableCommandsChanged(this@MetadataInjectingPlayer.availableCommands)
`, 1, 'media session listener callbacks');

  const modulePath = path.join(service, '../AudioModule.kt');
  const basePath = path.join(service, '../BaseAudioPlayer.kt');
  const playerPath = path.join(service, '../AudioPlayer.kt');
  const audio = require('./patch-audio-focus.cjs')({
    moduleSource: await fs.readFile(modulePath, 'utf8'),
    base: await fs.readFile(basePath, 'utf8'),
    player: await fs.readFile(playerPath, 'utf8'),
    controls,
  }, replaceExactly);
  const queue = require('./patch-media-queue.cjs')(audio, replaceExactly);
  const focus = require('./patch-media-handoff.cjs')(queue, replaceExactly);
  controls = focus.controls;
  await fs.copyFile(path.join(__dirname, 'SoundPickRoute.java'), path.join(service, '../SoundPickRoute.java'));
  await Promise.all([fs.writeFile(modulePath, focus.moduleSource), fs.writeFile(basePath, focus.base), fs.writeFile(playerPath, focus.player)]);

  const drawable = path.join(android, 'res/drawable');
  await fs.mkdir(drawable, { recursive: true });
  await fs.copyFile(path.join(__dirname, 'soundpick_media_icon.xml'), path.join(drawable, 'soundpick_media_icon.xml'));
  await Promise.all([fs.writeFile(controlsPath, controls), fs.writeFile(metadataPath, metadata), fs.writeFile(recordsPath, records)]);
  return config;
}]);

module.exports = config => withMainActivity(withAudioSession(config), config => {
  // The expanded ColorOS music card uses a launcher intent from SystemUI,
  // even when the media session supplies a lyrics PendingIntent.
  const classLine = 'class MainActivity : ReactActivity() {';
  const activity = `${classLine}
  override fun onNewIntent(intent: android.content.Intent) {
    super.onNewIntent(colorOsMediaEntry(intent) ?: intent)
  }

  private fun colorOsMediaEntry(intent: android.content.Intent): android.content.Intent? {
    if (!Build.MANUFACTURER.equals("OPPO", ignoreCase = true) ||
      intent.action != android.content.Intent.ACTION_MAIN ||
      !intent.hasCategory(android.content.Intent.CATEGORY_LAUNCHER) || intent.data != null) return null

    // The referrer is only a navigation hint. It never starts playback or
    // grants access to data.
    val previousIntent = this.intent
    val sender = try {
      setIntent(intent)
      referrer?.authority
    } finally {
      setIntent(previousIntent)
    }
    if (sender != "com.android.systemui") return null
    return android.content.Intent(intent)
      .setAction(android.content.Intent.ACTION_VIEW)
      .setData(android.net.Uri.parse("${config.scheme}:///?player=system-media"))
  }
`;
  config.modResults.contents = replaceExactly(config.modResults.contents, classLine, activity, 1, 'main activity');
  return config;
});
