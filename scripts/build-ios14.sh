#!/usr/bin/env bash
set -euo pipefail
task_root=$(cd "$(dirname "$0")/.." && pwd)
task_output=${YINXINLE_BUILD_OUTPUT_DIR:-"$task_root/builds"}
npm --prefix "$task_root/mobile" run build:source-runtime
task_build=$(node "$task_root/scripts/prepare-ios14.mjs")
echo "Compatibility build directory: $task_build"
cd "$task_build"
npm ci
npm run typecheck
npx expo install --check
npx expo prebuild --no-install --platform ios
cd ios
LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install
# Preserve the real compiler target and strict API availability checks. New Xcode
# diagnoses its supported submission range separately from compiler back-deployment.
xcodebuild -workspace app.xcworkspace -scheme app -configuration Release \
  -sdk iphoneos -destination 'generic/platform=iOS' \
  -archivePath "$task_build/Yinxinle.xcarchive" -derivedDataPath "$task_build/derived-device" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= \
  ARCHS=arm64 ONLY_ACTIVE_ARCH=YES IPHONEOS_DEPLOYMENT_TARGET=14.0 \
  ENTRY_FILE="$task_build/index.ts" \
  __DIAGNOSE_INVALID_DEPLOYMENT_TARGET_AS_ERROR=NO \
  'OTHER_CPLUSPLUSFLAGS=$(inherited) -Wno-error=#warnings' -jobs 4 archive
mkdir -p "$task_output"
python3 "$task_root/scripts/package-ipa.py" "$task_build/Yinxinle.xcarchive/Products/Applications/app.app" \
  "$task_output/yinxinle-ios14-17-arm64-trollstore.ipa" --minimum-os 14.0 \
  --report "$task_output/ios14-ipa-validation.json"
