# iOS 原生界面回归

这是独立的 XCUITest 测试宿主，不修改 Expo 生成工程。需要 Xcode 与 XcodeGen，以及一个已启动、已安装音心乐的离线专用模拟器。

测试会新建 `QA040` 歌单，加入两首原创试听曲，验证按钮／拖动排序、批量移出、撤销、重启保留，再删除该测试歌单。模拟器内需保留「海风来信」与「走进一片绿」。测试环境不配置私人同步服务；失败中断后可从音乐库清理同名测试歌单。

```sh
cd scripts/ios-ui-qa
xcodegen generate
# 将 SIMULATOR_UDID 换成专用模拟器的标识
xcodebuild -project YinxinleQA.xcodeproj -scheme YinxinleQA \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UDID' \
  CODE_SIGNING_ALLOWED=NO test
```

`testNativeLibraryManagement` 验证整理与重启；`testTabletLandscapeAndLargeText` 验证横屏与批量管理按钮的可点击范围。大字体回归前可记录原设置，再使用 `xcrun simctl ui SIMULATOR_UDID content_size accessibility-extra-extra-extra-large`，完成后恢复原值。测试截图留在 `.xcresult` 附件中。

## 0.5.0 Release 回归

`Tests/ReleaseTests.swift` 使用已安装的 `app.yinxinle.music`，不重置应用、不覆盖数据容器，也不构建 Expo 应用。已用于 0.5.0 最终安装包验收，实际结果见 [验证记录](../../docs/VERIFICATION.md)。运行前，由主线程完成 Release 包安装、覆盖升级数据核对与模拟器启动；同一安装包分别在 iPhone、iPad 上顺序运行，禁止并发使用同一个应用容器。

```sh
cd scripts/ios-ui-qa
xcodegen generate
xcodebuild -project YinxinleQA.xcodeproj -scheme YinxinleQA \
  -destination 'platform=iOS Simulator,id=SIMULATOR_UDID' \
  -parallel-testing-enabled NO \
  -only-testing:QATests/ReleaseTests \
  -resultBundlePath /tmp/QA050-release-DEVICE.xcresult \
  CODE_SIGNING_ALLOWED=NO test
```

这会构建独立测试宿主并运行 XCUITest。应用应保留「海风来信」「走进一片绿」，并使用未连接私人同步的 QA 设备。测试只读检查同步入口；发现已启用的同步连接会跳过，不会主动断开或修改密钥。建议先备份音乐库、播放与外观 Storage，并在全部验证结束后由主线程恢复基线可变状态。

五项用例覆盖：

- `testQA050FullPlayerOriginalCaptionsSeekAndLRCCancel`：真实播放内置音频后暂停，验证原创器乐提示，点击字幕由真实时钟更新当前行；打开并取消系统 LRC 选择器，原字幕保持。
- `testQA050QueueChangesAndClearStayPausedAfterRelaunch`：建立唯一的 `QA050-Release-…` 双曲歌单，验证显式下一首不受原播放模式影响、暂停时移除当前曲、清空与重启保持暂停，原歌单歌曲仍在。
- `testQA050ThemeAndExtraLargeTextPersistWithUsablePlayer`：读取原主题和文字大小，检查浅色、深色、特大文字与重启保留，验证完整播放器主要按钮在窗口内。结束时恢复原外观；无法读取原选中状态时先跳过。
- `testQA050RotationKeepsPlayerAndReadOnlyFileManagementReachable`：在竖屏和横屏验证歌词、进度及关闭按钮，本机文件管理刷新和下载队列切换均可操作；不启动下载或清理既有副本。
- `testNativeLocalImportAndLyricsFromFiles`：从下述 QA fixture 目录真实导入音频，核对标签并播放暂停；在未绑定本地歌词、偏移为零的原创试听上导入 LRC，点击 12 秒行，再移除本次歌词恢复器乐提示。

第五项需要先在系统「文件」准备专用目录：`On My iPhone/iPad → Downloads → QA050-Yinxinle`，内含 `QA050-local.wav`、`QA050-lyrics.lrc`。主线程本轮准备记录为 `/tmp/yinxinle-v050-fixtures-receipt.json`；音频标题为 `QA050 本地海风`、艺术家为 `QA050 原生导入`、专辑为 `原生离线验证`。LRC 使用自创测试字幕：

```lrc
[ti:QA050 原生歌词]
[00:00.00]QA050 第一行
[00:12.00]QA050 第二行
[00:30.00]QA050 最后一行
```

文件选择器支持中英文位置名，会优先复用上次打开的 QA 目录；无法找到目标时输出可访问性树供定位，不选择其他文件。iOS 27 的 Files 可暴露不可点击、且与 More 按钮重合的 Cancel 代理；脚本使用系统面板下拉关闭手势，并验证选择器消失、歌词导入按钮恢复可点击及原字幕／当前行保持。原生截图使用全屏 XCUIScreen 附件，并以 simctl 原图复核，避免横屏裁剪造成误判。若发现已有同名 QA 音乐、已有本地 LRC 或非零歌词偏移，相应测试会跳过以保留既有数据；跳过不能记为通过。

每项结束时恢复设备原方向，暂停播放并关闭应用。用例只删除本次创建的唯一 QA 歌单、音频记录和应用音频副本；只清除本次导入且文件名为 `QA050-lyrics.lrc` 的歌词。它不删除系统「文件」中的原件、不执行下载缓存清空、不调整喜欢或私人同步设置。失败截图及 `QA050-…` 阶段截图保存在结果附件中；若中途被杀进程，按创建名称和 fixture receipt 核对后，仅清理相应 QA 数据。主线程最终还需对照基线证明原有记录未改，并恢复队列、播放进度及历史等可变状态。

## 自然曲终与后台续播

仅选用新建、已安装本地测试包、保留内置队列且无用户数据的专用 iPhone 模拟器。独立场景会切到主屏幕，等待第一首自然结束，返回检查第二首已走时，暂停后往返前后台两次，最后重启比对暂停位置。此场景不会随日常歌单回归自动运行。先设置环境变量 SIMULATOR_UDID，再从项目根目录执行。

```sh
(
  set -eu
  : "${SIMULATOR_UDID:?请先指定专用模拟器}"
  work=$(mktemp -d /tmp/soundpick-bg-qa.XXXXXX)
  cp -R scripts/ios-ui-qa/Host scripts/ios-ui-qa/project.yml "$work/"
  mkdir "$work/Tests"
  cp scripts/ios-ui-qa/Scenarios/BackgroundTests.swift "$work/Tests/"
  cd "$work"
  xcodegen generate
  xcodebuild -project YinxinleQA.xcodeproj -scheme YinxinleQA \
    -destination "platform=iOS Simulator,id=$SIMULATOR_UDID" \
    -parallel-testing-enabled NO -resultBundlePath "$work/Background.xcresult" \
    CODE_SIGNING_ALLOWED=NO test
)
```

## 慢网跨曲及跳过迟到响应

下方场景需要本机构建的 Apple Silicon 模拟器应用、XcodeGen、Python 3 和支持 `-addext` 的 OpenSSL。默认使用 iPhone 17e 和 iOS 27.0 模拟器运行时，可用 `--model`、`--runtime` 指定本机可用的其他设备与运行时标识。

从项目根目录运行，结果保存在命令创建的独立目录中。

```sh
(
  set -eu
  work=$(mktemp -d /tmp/soundpick-test.XXXXXX)
  ditto -x -k builds/SoundPick-Stability-QA-2026-12-12/SoundPick-ios-simulator.zip "$work"
  echo "$work/Slow.xcresult"
  python3 scripts/ios-ui-qa/slow_transition.py "$work/Yinxinle.app" "$work/Slow.xcresult"
)
```

脚本新建一次性模拟器，在全新安装的存储目录创建测试队列。音频使用项目内置的 morning.wav。服务只绑定本机回环地址，临时证书只装在新建的模拟器中，结束时清理专用设备和临时文件。不会访问日常使用的模拟器数据或改动主机信任设置。

先从 33 秒播放「海风来信」，在后台等待曲终。第二首的较大分段请求延迟 4 秒后才开始传输，返回应用后检查走时。再点下一首，此次较大分段请求延迟 8 秒。加载期间继续切歌，等待迟到响应后确认最后选择的内置曲目仍在播放。确保两个延迟地址确实收到请求。

## 0.6.3 同一离线弹窗旋转

使用兼容工程的 **模拟器 Release** 包，XcodeGen 和 Xcode。原 0.5.0 综合用例仍保留在 Tests/ReleaseTests.swift。从底栏「音乐库」进入「查看全部歌曲」，再打开「本机文件」。当前「我的音乐库」是页面标题。新的独立场景只打开一次离线管理，在竖屏、两侧横屏、回到竖屏时分别刷新并双向切换，检查可点击范围、标签高度、列表切换与空状态。截图附在 xcresult 中。另有 testImportAfterClosingPanel 验证弹窗关闭后能打开和取消文件选择器。

已通过 `scripts/build-ios14.sh` 准备的兼容工程可复用依赖。将下方的 `legacy` 指向日志中的 Compatibility build directory，保留该目录直到回归结束。只传入本次构建生成的模拟器应用。实体设备用的 IPA 无法用于此回归。

```sh
legacy=$(cd /tmp/your-legacy-workspace && pwd -P) || exit 1
work=$(mktemp -d /tmp/soundpick-offline.XXXXXX)
(
  cd "$legacy/ios" || exit 1
  xcodebuild -workspace app.xcworkspace -scheme app -configuration Release \
    -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$work/derived" -jobs 4 CODE_SIGNING_ALLOWED=NO \
    ARCHS=arm64 ONLY_ACTIVE_ARCH=YES IPHONEOS_DEPLOYMENT_TARGET=14.0 \
    ENTRY_FILE="$legacy/index.ts" __DIAGNOSE_INVALID_DEPLOYMENT_TARGET_AS_ERROR=NO \
    'OTHER_CPLUSPLUSFLAGS=$(inherited) -Wno-error=#warnings' build
)
app="$work/derived/Build/Products/Release-iphonesimulator/app.app"
bash scripts/ios-ui-qa/check-offline-rotation.sh "$app" "$work/phone.xcresult" phone
bash scripts/ios-ui-qa/check-offline-rotation.sh "$app" "$work/tablet.xcresult" tablet-large
```

每次只使用脚本本轮创建的空白模拟器，结束后清理该设备。默认使用 iOS 27.0，可用 `SOUNDPICK_QA_RUNTIME` 指定已安装的运行时标识。平板模式设置系统辅助功能最大字号，测试只反映模拟器上实际呈现的布局，未覆盖 VoiceOver 朗读与实体机触控。
