# iOS 14–17 兼容构建

业务界面、音乐库、歌词、音源和同步代码来自 `mobile/src`。构建脚本在独立临时目录使用 Expo SDK 51 / React Native 0.74.5 / React 18.2，并通过适配层提供旧系统可用的原生服务；不改变主工程的 Expo 58 依赖。

- 音频：AVPlayer、后台播放会话、系统锁屏播放／暂停／跳转和进度；替换、结束及异常事件带代际标记。
- 文件：应用容器内同步文件接口、原子写入、移动、目录和空间检查，保留现代业务代码的提交／回滚顺序。
- 图片：SDK 51 的原生 `manipulateAsync` 提供裁剪、压缩和内嵌封面，临时文件随引用释放。
- 下载：URLSession 分块接收、实际进度、取消、120 秒超时、拒绝重定向与会话 Cookie，限制 50 MiB；长度及音频签名验证完成后才提交副本。
- 导航：Expo Router 3 的自定义 TabRouter 保留手机底栏、平板侧栏及已访问页面。
- 编码与生命周期：补全 UTF-8／UTF-16 编码能力，并将 React 窗口连接到 UIKit scene；scene API 在 iOS 14 上可用。

构建：

```sh
npm run build:ios14-ipa
```

输出 `builds/yinxinle-ios14-17-arm64-trollstore.ipa`，真实编译目标为 iOS 14.0、ARM64、iPhoneOS。`scripts/package-ipa.py` 检查 App 的 plist 及每个嵌入 Mach-O 的平台、架构和最低系统版本，拒绝夹带模拟器或更高最低系统要求的二进制。

新版 Xcode 会把低于其提交支持范围的目标诊断为错误。脚本使用 `__DIAGNOSE_INVALID_DEPLOYMENT_TARGET_AS_ERROR=NO` 降为警告，并仅对 libc++ 的 `#warnings` 关闭错误升级；保留真实 `-target ...ios14.0` 和严格 API availability。没有修改系统 SDK、最终产物最低版本或禁用 API availability。相关行为可核对 [Swift Build 的目标校验源码](https://github.com/swiftlang/swift-build/blob/main/Sources/SWBCore/Settings/Settings.swift)。这不代表 Apple 官方承诺 Xcode 27 的 iOS 14 部署支持，也不用于 App Store 提交。

依赖版本依据 [Expo SDK 51 官方分支](https://github.com/expo/expo/tree/sdk-51)，在本目录锁定。音频适配层的竞态测试可运行 `npm run test:ios14`。实际运行检查和设备范围见 [IPA 说明](../../docs/IPA.md)，包含尚未通过的 iOS 27 模拟器弹窗旋转用例及关闭后重开的已验证绕行方法；没有将该问题归为纯测试故障。
