#!/usr/bin/env bash
set -euo pipefail

task_root=$(cd "$(dirname "$0")/.." && pwd -P)
source_dir="$task_root/mobile"
version=$(node -p 'require(process.argv[1]).expo.version' "$source_dir/app.json")
configured_build=$(node -p 'require(process.argv[1]).expo.ios.buildNumber' "$source_dir/app.json")
cache_key=$(printf '%s' "$task_root" | shasum -a 256 | cut -c1-12)
build_dir=${SOUNDPICK_MAC_BUILD_DIR:-"$HOME/Library/Caches/SoundPick/mac-catalyst-$cache_key"}
output_dir=${YINXINLE_BUILD_OUTPUT_DIR:-"$task_root/builds/SoundPick-$version-macos"}
install_dir=${SOUNDPICK_MAC_INSTALL_DIR:-/Applications}
if [[ -z "${SOUNDPICK_MAC_BUILD_DIR:-}" && -L "$build_dir" && ! -e "$build_dir" ]]; then
  unlink "$build_dir"
fi
mkdir -p "$build_dir" "$output_dir"
build_dir=$(cd "$build_dir" && pwd -P)
output_dir=$(cd "$output_dir" && pwd -P)
if [[ "$build_dir" == "$task_root" || "$build_dir" == "$source_dir" ]]; then
  echo 'Use a separate directory for the generated Mac project.' >&2
  exit 1
fi

# Keep the generated project in an ASCII cache for CocoaPods and Xcode.
rsync -a --exclude '/.expo/' --exclude '/android/' --exclude '/ios/' \
  --exclude '/dist/' --exclude '/node_modules/' --exclude '/playwright-report/' \
  --exclude '/test-results/' "$source_dir/" "$build_dir/"
for directory in assets locales plugins scripts src; do
  rsync -a --delete "$source_dir/$directory/" "$build_dir/$directory/"
done
cd "$build_dir"
if [[ ! -d node_modules ]] || ! cmp -s package-lock.json .mac-installed-lock.json; then
  npm ci
  cp package-lock.json .mac-installed-lock.json
fi
npm run build:source-runtime

native_key=$({
  shasum -a 256 app.json package.json package-lock.json assets/icon.png
  find plugins locales -type f -exec shasum -a 256 {} + | LC_ALL=C sort
} | shasum -a 256 | cut -d ' ' -f1)
if [[ ! -d ios/app.xcworkspace || ! -f ios/Pods/Manifest.lock || "$(cat .mac-native-key 2>/dev/null || true)" != "$native_key" ]]; then
  CI=1 SOUNDPICK_MAC_CATALYST=1 npx expo prebuild --no-install --platform ios
  (cd ios && LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 EXPO_USE_PRECOMPILED_MODULES=0 pod install)
  printf '%s\n' "$native_key" > .mac-native-key
fi

cd ios
deployment_target=$(node -p "require('./Podfile.properties.json')['ios.deploymentTarget'] || '16.4'")
build_log="$build_dir/xcode-mac.log"
echo "Compiling the Mac Catalyst app. Log at $build_log"
if ! xcodebuild -workspace app.xcworkspace -scheme app -configuration Release \
  -destination 'platform=macOS,variant=Mac Catalyst,arch=arm64' -derivedDataPath "$build_dir/derived" \
  SUPPORTS_MACCATALYST=YES IPHONEOS_DEPLOYMENT_TARGET="$deployment_target" ARCHS=arm64 ONLY_ACTIVE_ARCH=YES \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= -jobs 5 build > "$build_log" 2>&1; then
  tail -35 "$build_log" >&2
  exit 1
fi

stage=$(mktemp -d "$output_dir/.mac-stage.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
app="$stage/拾音.app"
ditto "$build_dir/derived/Build/Products/Release-maccatalyst/app.app" "$app"

# Some React Native archives ship copies where a Mac framework expects symlinks.
restore_framework_layout() {
  local name=$1 framework="$app/Contents/Frameworks/$1.framework"
  local current="$framework/Versions/Current" version_dir="$framework/Versions/A" resource
  [[ -d "$current" && ! -L "$current" ]] || return 0
  mv -f "$framework/$name" "$version_dir/$name"
  mv "$framework/Resources" "$stage/$name-resources"
  mv "$current" "$stage/$name-current"
  ln -s A "$current"
  ln -s "Versions/Current/$name" "$framework/$name"
  ln -s Versions/Current/Resources "$framework/Resources"
  for resource in "$framework"/*.bundle "$framework"/*.xcprivacy; do
    [[ -e "$resource" ]] || continue
    mv "$resource" "$version_dir/Resources/"
  done
}

restore_framework_layout React
restore_framework_layout ReactNativeDependencies
installed="$install_dir/拾音.app"
installed_build=0
if [[ -e "$installed" ]]; then
  installed_build=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$installed/Contents/Info.plist")
fi
if [[ ! "$configured_build" =~ ^(0|[1-9][0-9]*)$ || ! "$installed_build" =~ ^(0|[1-9][0-9]*)$ ]]; then
  echo 'Mac build numbers must be integers.' >&2
  exit 1
fi
build=$configured_build
if (( build <= installed_build )); then build=$((installed_build + 1)); fi
archive_prefix="SoundPick-$version-macos-arm64-build"
for published in "$output_dir/$archive_prefix"*.zip; do
  [[ -f "$published" ]] || continue
  published_build=${published##*/"$archive_prefix"}
  published_build=${published_build%.zip}
  if [[ "$published_build" =~ ^(0|[1-9][0-9]*)$ ]] && (( build <= published_build )); then
    build=$((published_build + 1))
  fi
done
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $build" "$app/Contents/Info.plist"
archive="$archive_prefix$build.zip"
codesign --force --deep --sign - "$app"
codesign --verify --deep --strict "$app"
executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")
xcrun lipo -verify_arch arm64 "$app/Contents/MacOS/$executable"
xcrun vtool -show-build "$app/Contents/MacOS/$executable" | awk '/platform MACCATALYST/ { found=1 } END { exit !found }'
ditto -c -k --sequesterRsrc --keepParent "$app" "$stage/$archive"
unzip -tq "$stage/$archive"
(cd "$stage" && shasum -a 256 "$archive" > "$archive.sha256")
# Publish a complete archive without overwriting a prior release of this build.
ln "$stage/$archive" "$output_dir/$archive"
mv "$stage/$archive.sha256" "$output_dir/$archive.sha256"
bash "$task_root/scripts/install-mac.sh" "$app"
