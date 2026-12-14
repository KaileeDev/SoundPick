# 拾音 SoundPick

跨平台私人音乐播放器。支持本机导入、离线歌单、歌词与片段复听、睡眠定时、后台播放和可选的个人同步。自备合法音源，仓库不附带第三方音源脚本。

## 安装与更新

从 [GitHub Releases](https://github.com/KaileeDev/SoundPick/releases) 选择适合设备的文件。更新前建议导出曲库备份。若签名不匹配，请保留原安装，避免丢失本机数据。

| 平台 | 文件 |
| --- | --- |
| Android ARM64 | yinxinle-android-arm64.apk |
| iOS 标准版，需支持 TrollStore | yinxinle-ios-arm64-trollstore.ipa |
| iOS 14 起的兼容版，需支持 TrollStore | yinxinle-ios14-17-arm64-trollstore.ipa |
| Mac Apple Silicon | SoundPick-macos-arm64.zip |

以每个版本实际提供的文件为准。Android 为开发测试签名，Mac 为本地签名，Apple 平台包未经 App Store 分发。

从 0.6.1 起，原生应用启动时向 GitHub 查询公开发布列表。只在有更高版本的对应平台安装包时提示，允许稍后再说。不会上传曲库或播放历史。GitHub 可见常规网络请求信息。从 0.6.2 起，点击「立即更新」可在应用内下载，并核对大小和 SHA-256。从 0.6.3 起改用原生文件校验，再次打开安装包前也会重新校验。Android 打开系统安装器，首次可能需要允许拾音安装应用。iOS 在分享面板选择 TrollStore 或保存文件，Mac 保存 ZIP 后解压替换。0.6.1 用户需先从版本页更新一次。

## 本地开发

安装 Node.js 与 npm，在项目根目录执行 `npm run setup` 和 `npm run dev`。客户端位于 mobile，个人同步服务见 [server](server/README.md)，兼容方案见 [compat](compat/ios14/README.md)，[素材来源](docs/ASSETS.md)。

验证可执行 `npm run typecheck`、`npm run lint`、`npm test` 和 `npm run test:ios14`。本地构建使用 scripts 下的脚本。Mac 构建会安装应用，测试时将 SOUNDPICK_MAC_INSTALL_DIR 指向单独的空目录。

0.6.4 改进了弱网下的下一首地址刷新、音频中断后的条件恢复与熄屏播放。Android 使用独立测试模拟器，先打开内置试听队列。运行 `python3 scripts/qa-android-interruption.py emulator-5586 --calls` 模拟来电，或用 `bash scripts/qa-android-focus.sh emulator-5586` 临时安装无声应用测试音频焦点。序列号需替换为测试设备的实际值。熄屏检查用同一 Python 脚本的 `--minutes 12` 选项，按界面实际顺序传入 `--order` 与六首歌名。

0.6.5 支持播放时钟停滞后按原位置恢复，耳机断开时取消等待中的恢复请求，暂停时减少无用的周期更新。高负载测试使用专用双核 AVD。打开内置试听队列，运行 `python3 scripts/qa-android-load.py emulator-5588 --minutes 15 --order 海风来信 风经过的地方 晚安，月亮 日光落在窗边 远山与回声 走进一片绿`，按实际设备和曲序替换参数。加 `--quiet` 时不运行额外负载。测试读数只用于模拟器对照。

0.6.6 复核音频中断前后的输出，切到陌生蓝牙端口时优先暂停。锁屏后减少逐字歌词和倒计时刷新。两端的策略检查分别见 scripts/CheckSoundPickRoute.java 和 scripts/check-interruption.swift。专用模拟器可用上面的命令加 `--quiet --minutes 122` 做长时播放检查，替换原时长参数。用例要求每曲在 65 秒内观测到按序切换，未通过时保留采样信息。实机音量与电量须单独验证。

0.6.7 的启动检查会等待应用进入前台。如果请求期间切到后台，回到前台再显示更新提示。遇到临时断网或服务异常时，最多重试两次。已安装 0.6.7 后，后续升级才会使用这套检查逻辑。

通话结束时会复核媒体输出，避免切到陌生蓝牙设备后自动播放。锁屏定时播放时降低进度刷新频率，在最后 12 秒恢复常规刷新。原生应用进入后台后暂停周期性曲库同步，回前台刷新。

0.6.8 减少弱网等待时的重复状态读取，修复暂停时播放位置跳动可能被误判为已经起播的问题。原生播放器在后台暂停全尺寸封面渲染、下一张封面预载和取色，锁屏媒体信息仍会更新。

播放队列保留原有的完整存档。对于较大的原生队列，播放期间只需定期保存一小条与当前队列版本匹配的进度。暂停、换歌和队列变更时保存完整记录。损坏或过时的进度不会覆盖另一份队列。

## 0.6.9 Android 后台播放

自定义音源在后台也能收发解析消息，控制中心、信息岛和耳机的切歌指令共用应用内队列。切歌和暂停时主动把新状态同步到系统媒体卡片。Android 使用本地模块 mobile/modules/soundpick-source，原生构建需包含该目录并执行预构建。使用四首不同的 48 秒测试曲顺序播放，在第一首播放时运行 `python3 scripts/qa-android-queue.py emulator-5588 曲名一 曲名二 曲名三 曲名四`，按实际专用模拟器和曲序替换参数。脚本检查熄屏后连续两次自然换曲、媒体按键和暂停保持。

## 0.7.0 自定义音源

Android 支持保存 50 个音源。打开「设置 → 自定义音源 → 导入 ZIP」，选择可信的洛雪 .js 脚本压缩包。批量导入按内容和名称去重，优先保留已有音源，同包内保留第一份，不改变启用状态。单独导入 .js 仍会自动启用。单文件限 2 MB，ZIP 与解压后的脚本总量分别限 12 MB，最多处理 128 个候选脚本。超过 10 个音源后旧版无法读取列表，请勿降级。

## 发布流程

在项目根目录运行 `node scripts/next-version.mjs 0.7.1`，参数为下一补丁版本。每轮只执行一次，脚本会同步版本与原生构建号。重新构建，按上表命名，上传到同一仓库对应的正式 Release，标签使用 v主版本.次版本.补丁号。只发布源码或预发布版本不会触发提示。
