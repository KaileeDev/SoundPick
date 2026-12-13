package expo.modules.audio;

/** One predicted media output, never a list of paired/connected devices.
 * Port IDs only live in memory for this audio session. */
final class SoundPickRoute {
  final int id;
  final boolean headset;
  final boolean wireless;

  SoundPickRoute(int id, boolean headset, boolean wireless) {
    this.id = id;
    this.headset = headset;
    this.wireless = wireless;
  }

  // A new A2DP endpoint might be a car or a loudspeaker. Only an unchanged
  // output or a dedicated headphone port can preserve a pending resume.
  static boolean safeSwitch(SoundPickRoute previous, SoundPickRoute next) {
    if (next == null) return false;
    if (next.headset) return true;
    return previous != null && previous.id == next.id && previous.wireless == next.wireless
      && previous.headset == next.headset;
  }

  static boolean stopOnRemoval(SoundPickRoute previous, SoundPickRoute next,
      boolean removedPrevious, boolean playing, boolean anyHeadphonesLeft) {
    if (removedPrevious) return next == null || !next.headset || next.id == previous.id;
    if (safeSwitch(previous, next)) return false;
    if (previous != null && (previous.headset || previous.wireless)) return true;
    // Older Android versions cannot predict media routing. Revoke delayed
    // starts on uncertain output. Media3 also observes BECOMING_NOISY.
    return !playing || !anyHeadphonesLeft;
  }
}
