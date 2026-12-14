package expo.modules.audio;

final class CheckSoundPickRoute {
  static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  public static void main(String[] args) {
    SoundPickRoute bt = new SoundPickRoute(10, false, true);
    SoundPickRoute car = new SoundPickRoute(11, false, true);
    SoundPickRoute wired = new SoundPickRoute(12, true, false);
    SoundPickRoute speaker = new SoundPickRoute(13, false, false);
    for (int i = 0; i < 10000; i++) {
      for (SoundPickRoute output : new SoundPickRoute[]{car, speaker, null}) {
        check(!SoundPickRoute.safeSwitch(bt, output));
        check(SoundPickRoute.stopOnRemoval(bt, output, true, false, true));
        check(SoundPickRoute.stopOnRemoval(bt, output, true, true, true));
        check(SoundPickRoute.stopOnRemoval(wired, output, true, false, true));
      }
      check(SoundPickRoute.atInterruption(speaker, bt) == bt);
      check(SoundPickRoute.atInterruption(bt, speaker) == bt);
      check(SoundPickRoute.atInterruption(bt, car) == bt);
      check(SoundPickRoute.atInterruption(null, wired) == wired);
      check(SoundPickRoute.mayResume(bt, bt, true));
      check(SoundPickRoute.mayResume(bt, wired, true));
      check(SoundPickRoute.mayResume(speaker, speaker, true));
      check(!SoundPickRoute.mayResume(speaker, car, true));
      check(!SoundPickRoute.mayResume(null, speaker, true));
      check(!SoundPickRoute.mayResume(bt, null, true));
      check(!SoundPickRoute.mayResume(bt, car, true));
      check(SoundPickRoute.mayResume(null, null, false));
      check(SoundPickRoute.safeSwitch(bt, bt));
      check(SoundPickRoute.safeSwitch(bt, wired));
      check(!SoundPickRoute.stopOnRemoval(bt, wired, true, true, true));
      check(!SoundPickRoute.stopOnRemoval(bt, bt, false, false, true));
      check(SoundPickRoute.stopOnRemoval(bt, bt, true, false, true));
      check(!SoundPickRoute.stopOnRemoval(speaker, speaker, false, true, false));
      check(SoundPickRoute.stopOnRemoval(null, null, false, false, true));
      check(SoundPickRoute.stopOnRemoval(null, null, false, true, false));
      check(!SoundPickRoute.stopOnRemoval(null, null, false, true, true));
    }
    System.out.println("PASS Android predicted output, pending resume, stale route and unavailable route (10000 cycles)");
  }
}
