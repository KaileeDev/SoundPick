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

从 0.6.1 起，原生应用启动时向 GitHub 查询公开发布列表。只在有更高版本的对应平台安装包时提示，允许稍后再说。不会上传曲库或播放历史。GitHub 可见常规网络请求信息。下载与安装由用户决定。

## 本地开发

安装 Node.js 与 npm，在项目根目录执行 `npm run setup` 和 `npm run dev`。客户端位于 mobile，个人同步服务见 [server](server/README.md)，兼容方案见 [compat](compat/ios14/README.md)，[素材来源](docs/ASSETS.md)。

验证可执行 `npm run typecheck`、`npm run lint`、`npm test` 和 `npm run test:ios14`。本地构建使用 scripts 下的脚本。Mac 构建会安装应用，测试时将 SOUNDPICK_MAC_INSTALL_DIR 指向单独的空目录。

## 发布流程

递增 mobile/app.json 的版本号与原生构建号，同步各 package.json 与锁文件。重新构建，按上表命名，上传到同一仓库对应的正式 Release，标签使用 v主版本.次版本.补丁号。只发布源码或预发布版本不会触发提示。
