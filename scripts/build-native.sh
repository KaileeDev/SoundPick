#!/usr/bin/env bash
set -euo pipefail
task_root=$(cd "$(dirname "$0")/.." && pwd)
task_platform=${1:-ios}
task_output=${YINXINLE_BUILD_OUTPUT_DIR:-"$task_root/builds"}
if [[ "$task_platform" != ios && "$task_platform" != ios-ipa && "$task_platform" != android ]]; then
  echo 'Usage: bash scripts/build-native.sh ios|ios-ipa|android' >&2
  exit 1
fi
if [[ ! -d "$task_root/mobile/node_modules" ]]; then
  npm --prefix "$task_root/mobile" ci
fi
npm --prefix "$task_root/mobile" run build:source-runtime
# CocoaPods and some React Native native scripts fail on non-ASCII paths.
# Build a disposable copy; keep the user's working checkout in its own folder.
task_build=$(mktemp -d /tmp/yinxinle-build.XXXXXX)
echo "Native build directory: $task_build"
rsync -a --exclude '/.expo/' --exclude '/.git/' --exclude '/ios/' --exclude '/android/' --exclude '/dist/' --exclude '/test-results/' --exclude '/node_modules/.cache/' "$task_root/mobile/" "$task_build/"
cd "$task_build"
task_native_platform=$task_platform
if [[ "$task_platform" == ios-ipa ]]; then task_native_platform=ios; fi
npx expo prebuild --no-install --platform "$task_native_platform"
mkdir -p "$task_output"
if [[ "$task_native_platform" == ios ]]; then
  cd ios
  LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install
  if [[ "$task_platform" == ios-ipa ]]; then
    xcodebuild -workspace app.xcworkspace -scheme app -configuration Release -sdk iphoneos -destination 'generic/platform=iOS' -archivePath "$task_build/Yinxinle.xcarchive" -derivedDataPath "$task_build/derived-device" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= ARCHS=arm64 ONLY_ACTIVE_ARCH=YES -jobs 4 archive
    python3 "$task_root/scripts/package-ipa.py" "$task_build/Yinxinle.xcarchive/Products/Applications/app.app" "$task_output/yinxinle-ios-arm64-trollstore.ipa" --minimum-os 16.4 --report "$task_output/ios-ipa-validation.json"
  else
    xcodebuild -workspace app.xcworkspace -scheme app -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath "$task_build/derived" CODE_SIGNING_ALLOWED=NO ARCHS=arm64 ONLY_ACTIVE_ARCH=YES -jobs 4 build
    ditto "$task_build/derived/Build/Products/Release-iphonesimulator/app.app" "$task_output/Yinxinle.app"
    ditto -c -k --keepParent "$task_output/Yinxinle.app" "$task_output/yinxinle-ios-simulator.zip"
  fi
else
  if [[ -z "${JAVA_HOME:-}" && -d '/Applications/Android Studio.app/Contents/jbr/Contents/Home' ]]; then
    export JAVA_HOME='/Applications/Android Studio.app/Contents/jbr/Contents/Home'
  fi
  if [[ -z "${ANDROID_HOME:-}" && -d /opt/homebrew/share/android-commandlinetools ]]; then
    export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
  fi
  cd android
  ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --console=plain --max-workers=2
  cp app/build/outputs/apk/release/app-release.apk "$task_output/yinxinle-android-arm64.apk"
fi
echo "Build output: $task_output"
echo "Temporary build retained at: $task_build"
