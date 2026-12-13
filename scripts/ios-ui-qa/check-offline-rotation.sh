#!/usr/bin/env bash
# Run only on a new, empty simulator. Never install over a user's existing library.
set -euo pipefail
if [[ $# != 2 && $# != 3 ]]; then
  echo 'Usage: bash check-offline-rotation.sh /path/to/app.app new.xcresult [phone|tablet-large]' >&2
  exit 2
fi
case "${3:-phone}" in
  phone) model=iPhone-17 ;;
  tablet-large) model=iPad-Air-11-inch-M4 ;;
  *) echo "Choose phone or tablet-large." >&2; exit 2 ;;
esac
here=$(cd "$(dirname "$0")" && pwd -P)
app=$(cd "$1" && pwd -P)
result=$(cd "$(dirname "$2")" && pwd -P)/$(basename "$2")
if [[ -e "$result" || -L "$result" || "$result" != *.xcresult ]]; then
  echo 'Choose an unused .xcresult destination.' >&2
  exit 2
fi
if [[ ! -f "$app/Info.plist" ||
      $(plutil -extract CFBundleIdentifier raw "$app/Info.plist") != app.yinxinle.music ||
      $(plutil -extract DTPlatformName raw "$app/Info.plist") != iphonesimulator ]]; then
  echo "Expected a SoundPick simulator application." >&2
  exit 2
fi
scratch=$(mktemp -d "${TMPDIR:-/tmp}/soundpick-rotation.XXXXXX")
device=
cleanup() {
  if [[ -n "$device" ]]; then
    xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
    xcrun simctl delete "$device" || echo "Simulator cleanup failed for $device" >&2
  fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
cp -R "$here/Host" "$here/project.yml" "$scratch/"
mkdir "$scratch/Tests"
cp "$here/Scenarios/OfflineRotationTests.swift" "$scratch/Tests/"
cd "$scratch"
xcodegen generate
device=$(xcrun simctl create "SoundPick-$model-${scratch##*.}" "com.apple.CoreSimulator.SimDeviceType.$model" "${SOUNDPICK_QA_RUNTIME:-com.apple.CoreSimulator.SimRuntime.iOS-27-0}")
echo "Disposable simulator $device"
xcrun simctl bootstatus "$device" -b
if [[ $model == iPad-* ]]; then
  xcrun simctl ui "$device" content_size accessibility-extra-extra-extra-large
  size=$(xcrun simctl ui "$device" content_size)
  echo "Content size: $size"
  [[ $size == accessibility-extra-extra-extra-large ]]
fi
xcrun simctl install "$device" "$app"
xcodebuild -project YinxinleQA.xcodeproj -scheme YinxinleQA \
  -destination "platform=iOS Simulator,id=$device" -derivedDataPath "$scratch/derived" \
  -resultBundlePath "$result" -only-testing:QATests/OfflineRotationTests/testSwitchPanelsWithoutReopening \
  -parallel-testing-enabled NO CODE_SIGNING_ALLOWED=NO -jobs 2 test
