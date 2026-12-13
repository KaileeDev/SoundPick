#!/usr/bin/env bash
# Build a temporary foreground activity without permissions or audio output.
# Usage: ANDROID_HOME=... JAVA_HOME=... bash scripts/qa-android-focus.sh emulator-5586
set -euo pipefail
: "${ANDROID_HOME:?Android SDK required}" "${JAVA_HOME:?JDK required}"
tools="$ANDROID_HOME/build-tools/${ANDROID_BUILD_TOOLS:-36.0.0}"
api="$ANDROID_HOME/platforms/android-36/android.jar"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$PATH"
serial=${1:-}
if [[ ! $serial =~ ^emulator-[0-9]+$ ]] || [[ $(adb -s "$serial" shell getprop ro.kernel.qemu) != 1 ]]; then
  echo "Use a dedicated emulator with a playing SoundPick demo queue." >&2
  exit 2
fi
package=app.soundpick.qa.focus
if adb -s "$serial" shell pm path "$package" | grep -q '^package:'; then
  echo "Test package already exists on this device. Use an empty test device." >&2
  exit 2
fi
here=$(cd "$(dirname "$0")" && pwd -P)
work=$(mktemp -d)
installed=0
cleanup() {
  if [[ "$installed" = 1 ]]; then
    adb -s "$serial" uninstall "$package" >/dev/null || echo 'Focus test cleanup failed.' >&2
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
cd "$work"
cat > AndroidManifest.xml <<'XML'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="app.soundpick.qa.focus">
  <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35" />
  <application android:label="Focus QA" android:allowBackup="false">
    <activity android:name=".FocusActivity" android:exported="true" />
  </application>
</manifest>
XML
cat > FocusActivity.java <<'JAVA'
package app.soundpick.qa.focus;
import android.app.Activity;
import android.media.AudioManager;
import android.media.AudioFocusRequest;
import android.media.AudioAttributes;
public final class FocusActivity extends Activity {
  private AudioFocusRequest request;
  @Override public void onResume() {
    super.onResume();
    if (request != null) return;
    int gain = getIntent().getBooleanExtra("permanent", false)
      ? AudioManager.AUDIOFOCUS_GAIN : AudioManager.AUDIOFOCUS_GAIN_TRANSIENT;
    request = new AudioFocusRequest.Builder(gain)
      .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
      .setOnAudioFocusChangeListener(change -> {}).build();
    if (getSystemService(AudioManager.class).requestAudioFocus(request)
        != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) finish();
  }
  @Override public void onPause() {
    if (request != null) getSystemService(AudioManager.class).abandonAudioFocusRequest(request);
    request = null;
    super.onPause();
    finish();
  }
}
JAVA
javac --release 11 -classpath "$api" -d classes FocusActivity.java
"$tools/d8" --lib "$api" --min-api 26 classes/app/soundpick/qa/focus/FocusActivity.class
"$tools/aapt" package -f -M AndroidManifest.xml -I "$api" -F app.apk
"$tools/aapt" add app.apk classes.dex >/dev/null
"$tools/zipalign" -f 4 app.apk aligned.apk
# A one-use signing key, unrelated to SoundPick's install certificate.
export QA_PASS=$(openssl rand -hex 16)
keytool -genkeypair -alias qa -storepass:env QA_PASS -keypass:env QA_PASS -keystore qa.p12 \
  -keyalg RSA -keysize 2048 -validity 2 -dname CN=FocusQA >/dev/null
"$tools/apksigner" sign --ks qa.p12 --ks-pass env:QA_PASS --out qa.apk aligned.apk
unset QA_PASS
adb -s "$serial" install qa.apk
installed=1
python3 "$here/qa-android-interruption.py" "$serial" --focus
