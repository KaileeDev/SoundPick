import XCTest
import UIKit
import Darwin

/// Runs against the already installed Release app. Never resets or replaces its data container.
final class ReleaseTests: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "app.yinxinle.music")
  private var originalOrientation: UIDeviceOrientation = .portrait
  private var appearanceToRestore: (theme: String, text: String)?
  private var playlistToDelete: String?
  private var pickerMayBeOpen = false
  private var fixtureImportAttempted = false
  private var ownDemoLyricsMayExist = false

  override func setUpWithError() throws {
    try super.setUpWithError()
    continueAfterFailure = false
    originalOrientation = XCUIDevice.shared.orientation
    // App strings remain Chinese; RN's checked/unchecked accessibility values become predictable.
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    app.launch()
    rotate(.portrait)
    XCTAssertTrue(control("我的音乐库").waitForExistence(timeout: 15))
    XCTAssertTrue(navigate("设置"))
    XCTAssertTrue(app.staticTexts["外观与阅读"].waitForExistence(timeout: 10))
    if control("立即同步").exists || control("断开连接").exists {
      throw XCTSkip("此设备已连接同步；不在私人同步库中创建 QA 数据。")
    }
  }

  override func tearDownWithError() throws {
    if (testRun?.failureCount ?? 0) > 0 { capture("QA050-failure") }
    var cleanupErrors: [String] = []
    if app.state != .runningForeground { app.launch() }
    if pickerMayBeOpen { _ = cancelFileChooser() }
    dismissOverlays()
    if ownDemoLyricsMayExist, !removeOwnDemoLyrics() { cleanupErrors.append("请检查并移除本次 QA050-lyrics.lrc，保留其他本地歌词") }
    if fixtureImportAttempted, !deleteOwnImportedTrack() { cleanupErrors.append("请仅清理本次 QA050 音频的应用副本和歌曲记录") }
    dismissOverlays()
    if let previous = appearanceToRestore {
      if navigate("设置") {
        if !safeTap(previous.text) { cleanupErrors.append("未恢复原文字大小") }
        if !safeTap(previous.theme) { cleanupErrors.append("未恢复原主题") }
      } else { cleanupErrors.append("无法打开设置恢复外观") }
    }
    if let name = playlistToDelete, !deleteOwnPlaylist(name) {
      cleanupErrors.append("请仅清理本次测试歌单：\(name)")
    }
    // Tests deliberately leave playback paused. The runner may restore its saved QA checkpoint.
    pauseIfNeeded()
    switch originalOrientation {
    case .portrait, .portraitUpsideDown, .landscapeLeft, .landscapeRight:
      XCUIDevice.shared.orientation = originalOrientation
    default: XCUIDevice.shared.orientation = .portrait
    }
    app.terminate()
    XCTAssertTrue(cleanupErrors.isEmpty, cleanupErrors.joined(separator: "；"))
    try super.tearDownWithError()
  }

  private func actionQuery(_ token: String, within root: XCUIElement? = nil) -> XCUIElementQuery {
    (root ?? app).descendants(matching: .any).matching(NSPredicate(
      format: "(identifier == %@ OR label == %@) AND elementType != %d",
      token, token, XCUIElement.ElementType.staticText.rawValue
    ))
  }

  private func control(_ token: String, within root: XCUIElement? = nil) -> XCUIElement {
    let query = actionQuery(token, within: root)
    return query.allElementsBoundByIndex.first(where: { $0.isHittable }) ?? query.firstMatch
  }

  private func identified(_ id: String) -> XCUIElement {
    app.descendants(matching: .any).matching(identifier: id).firstMatch
  }

  @discardableResult
  private func reveal(_ target: XCUIElement) -> Bool {
    if !target.exists { _ = target.waitForExistence(timeout: 3) }
    for attempt in 0..<9 {
      if target.exists && target.isHittable { return true }
      if target.exists && !target.frame.isEmpty && target.frame.maxY < app.frame.midY {
        app.swipeDown()
      } else if !target.exists && attempt >= 6 {
        app.swipeDown()
      } else { app.swipeUp() }
    }
    return target.exists && target.isHittable
  }

  @discardableResult
  private func safeTap(_ token: String, within root: XCUIElement? = nil) -> Bool {
    let target = control(token, within: root)
    guard reveal(target) else { return false }
    target.tap(); return true
  }

  private func tap(_ token: String, within root: XCUIElement? = nil,
                   file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertTrue(safeTap(token, within: root), "无法点击 \(token)\n\(app.debugDescription)", file: file, line: line)
  }

  @discardableResult
  private func navigate(_ label: String) -> Bool {
    let candidates = actionQuery(label).allElementsBoundByIndex.filter { $0.isHittable }
    // Distinguish a playlist's same-named back button from the phone tab / tablet sidebar.
    let target = app.frame.width >= 768
      ? candidates.min(by: { $0.frame.minX < $1.frame.minX })
      : candidates.max(by: { $0.frame.maxY < $1.frame.maxY })
    guard let target else { return false }
    target.tap(); return true
  }

  private func library() {
    XCTAssertTrue(navigate("我的音乐库"))
    if control("清空搜索").exists { _ = safeTap("清空搜索") }
  }

  private func waitUntil(_ description: String, timeout: TimeInterval = 10,
                         file: StaticString = #filePath, line: UInt = #line,
                         _ predicate: @escaping () -> Bool) {
    let expectation = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in predicate() }, object: nil)
    XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: timeout), .completed,
                   description, file: file, line: line)
  }

  private func capture(_ name: String) {
    print("QA050_CAPTURE_READY:\(name)")
    fflush(stdout)
    Thread.sleep(forTimeInterval: 1.5) // Allow a settled full-display simctl capture alongside XCTest.
    let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
  }

  private func assertInside(_ target: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertTrue(target.exists && target.isHittable, "控件不可点击：\(target)", file: file, line: line)
    XCTAssertFalse(target.frame.isEmpty, file: file, line: line)
    XCTAssertTrue(app.frame.insetBy(dx: -1, dy: -1).contains(target.frame),
                  "控件超出可见窗口：\(target.frame)，窗口：\(app.frame)", file: file, line: line)
  }

  private func assertPlayerSafeArea(file: StaticString = #filePath, line: UInt = #line) {
    guard app.frame.height > app.frame.width, app.frame.width < 600 else { return }
    let close = control("关闭播放器")
    XCTAssertGreaterThanOrEqual(close.frame.minY, app.frame.minY + 50,
                                "手机竖屏的关闭按钮进入状态栏安全区域", file: file, line: line)
    let play = control("开始播放").exists ? control("开始播放") : control("暂停播放")
    if play.exists {
      XCTAssertLessThanOrEqual(play.frame.maxY, app.frame.maxY - 20,
                               "播放器底部按钮进入 Home 指示器安全区域", file: file, line: line)
    }
  }

  private func assertPhoneModalHeader(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
    guard app.frame.height > app.frame.width, app.frame.width < 600 else { return }
    XCTAssertGreaterThanOrEqual(control(label).frame.minY, app.frame.minY + 50,
                                "全屏弹窗顶部控件进入状态栏安全区域", file: file, line: line)
  }

  private func rotate(_ orientation: UIDeviceOrientation) {
    XCUIDevice.shared.orientation = orientation
    let landscape = orientation == .landscapeLeft || orientation == .landscapeRight
    waitUntil("窗口未完成旋转") { landscape ? self.app.frame.width > self.app.frame.height : self.app.frame.height > self.app.frame.width }
  }

  private func pauseIfNeeded() {
    let pause = control("暂停播放")
    if pause.exists && pause.isHittable { pause.tap() }
    let cancel = control("取消加载")
    if cancel.exists && cancel.isHittable { cancel.tap() }
  }

  private func playAndPause(_ action: String) {
    tap(action)
    let pause = control("暂停播放")
    XCTAssertTrue(pause.waitForExistence(timeout: 15), "内置音频未进入播放状态")
    XCTAssertTrue(reveal(pause)); pause.tap()
    XCTAssertTrue(control("开始播放").waitForExistence(timeout: 5))
  }

  private func startDemoPaused() {
    library(); playAndPause("播放 海风来信")
  }

  private func openPlayer(_ title: String = "海风来信") {
    tap("打开播放器，\(title)")
    XCTAssertTrue(identified("full-player").waitForExistence(timeout: 10))
    assertInside(control("关闭播放器"))
    assertPlayerSafeArea()
  }

  private func showLyrics() {
    if control("播放器歌词").exists { tap("播放器歌词") }
    XCTAssertTrue(identified("lyrics-panel").waitForExistence(timeout: 10))
  }

  private func dismissOverlays() {
    if control("取消剩余导入").exists && control("取消剩余导入").isHittable {
      control("取消剩余导入").tap(); _ = control("关闭导入结果").waitForExistence(timeout: 10)
    }
    if control("关闭导入结果").exists && control("关闭导入结果").isHittable { control("关闭导入结果").tap() }
    for _ in 0..<3 {
      if control("关闭").exists && control("关闭").isHittable { control("关闭").tap() }
      else if control("关闭播放器").exists && control("关闭播放器").isHittable { control("关闭播放器").tap() }
      else if control("关闭离线管理").exists && control("关闭离线管理").isHittable { control("关闭离线管理").tap() }
      else { break }
    }
  }

  private func cancelFileChooser() -> Bool {
    // Never ask a RemoteOther Cancel proxy for hittability: iPad may report an invalid activation point.
    let query = app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "取消"]))
    let presented = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      self.fileChooserVisible() || query.firstMatch.exists
    }, object: nil)
    guard XCTWaiter.wait(for: [presented], timeout: 10) == .completed else { return false }
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      query.allElementsBoundByIndex.contains { $0.exists && $0.frame.width > 1 && $0.frame.height > 1 && $0.isHittable }
    }, object: nil)
    _ = XCTWaiter.wait(for: [ready], timeout: 3)
    if let cancel = query.allElementsBoundByIndex.first(where: { $0.exists && $0.frame.width > 1 && $0.frame.height > 1 && $0.isHittable }) {
      cancel.tap()
    } else {
      // Files can retain a hidden Cancel proxy where the visible More button actually is.
      // Use the real page sheet's drag-to-dismiss gesture; never tap that phantom proxy.
      let sheet = app.otherElements.matching(NSPredicate(format: "identifier BEGINSWITH %@", "DOC.browsingRoot")).firstMatch
      guard sheet.exists, !sheet.frame.isEmpty, app.frame.contains(sheet.frame) else { return false }
      let frame = sheet.frame
      print("QA050_NATIVE_SHEET_DISMISS frame=\(frame)")
      capture("QA050-picker-before-cancel")
      let origin = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
      let start = origin.withOffset(CGVector(dx: frame.midX - app.frame.minX, dy: frame.minY + 8 - app.frame.minY))
      let end = origin.withOffset(CGVector(dx: frame.midX - app.frame.minX, dy: frame.maxY - 70 - app.frame.minY))
      start.press(forDuration: 0.1, thenDragTo: end)
    }
    let dismissed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      !self.fileChooserVisible() && (!self.identified("lyrics-panel").exists || self.control("导入 LRC").isHittable)
    }, object: nil)
    guard XCTWaiter.wait(for: [dismissed], timeout: 8) == .completed else { return false }
    pickerMayBeOpen = false; return true
  }

  private func fileChooserVisible() -> Bool {
    app.otherElements.matching(NSPredicate(format: "identifier CONTAINS %@ OR identifier BEGINSWITH %@", "Picker", "DOC.browsingRoot")).firstMatch.exists
  }

  private func nativeItem(_ labels: [String]) -> XCUIElement {
    let query = app.descendants(matching: .any).matching(NSPredicate(format: "label IN %@", labels))
    return query.allElementsBoundByIndex.first(where: { $0.exists && $0.frame.width > 1 && $0.frame.height > 1 && $0.isHittable }) ?? query.firstMatch
  }

  private func nativeFolder(_ labels: [String]) -> XCUIElement {
    let folders = app.cells.matching(NSPredicate(format: "identifier IN %@", labels.map { $0 + ", Folder" }))
    return folders.firstMatch.exists ? folders.firstMatch : nativeItem(labels)
  }

  private func nativeIsHittable(_ labels: [String]) -> Bool {
    let item = nativeItem(labels)
    return item.exists && item.isHittable
  }

  @discardableResult
  private func tapNativeIfPresent(_ labels: [String]) -> Bool {
    let target = nativeItem(labels)
    guard target.exists && target.isHittable else { return false }
    target.tap(); return true
  }

  private func fixtureFile(_ name: String) -> XCUIElement {
    let stem = (name as NSString).deletingPathExtension
    let predicate = NSPredicate(format: "label == %@ OR label BEGINSWITH %@ OR label == %@ OR label BEGINSWITH %@", name, name + ",", stem, stem + ",")
    // Files may expose a cell containing a descriptive label, or a separate filename text node.
    let cells = app.cells.matching(predicate)
    if cells.firstMatch.exists { return cells.firstMatch }
    return app.descendants(matching: .any).matching(predicate).firstMatch
  }

  private func chooseFixtureFile(_ name: String, multiple: Bool) {
    let folder = "QA050-Yinxinle"
    waitUntil("系统文件选择器未打开\n\(app.debugDescription)", timeout: 12) {
      self.fileChooserVisible() || self.fixtureFile(name).exists
    }
    _ = fixtureFile(name).waitForExistence(timeout: 2)
    let qaContentsVisible = fixtureFile("QA050-local.wav").exists && fixtureFile("QA050-lyrics.lrc").exists
    let folderIsOpen = app.otherElements.matching(NSPredicate(format: "identifier ENDSWITH %@", "Title: " + folder)).firstMatch.exists
      || app.navigationBars.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", folder + ",")).firstMatch.exists
      || app.navigationBars.staticTexts[folder].exists
      || qaContentsVisible
    if !folderIsOpen {
      if !nativeIsHittable([folder]) {
        _ = tapNativeIfPresent(["Browse", "浏览"])
        if !nativeIsHittable([folder]) && !nativeIsHittable(["Downloads", "下载"]) {
          let locations = ["On My iPhone", "On My iPad", "我的 iPhone", "我的 iPad"]
          if !nativeIsHittable(locations) { _ = tapNativeIfPresent(["Browse", "浏览"]) }
          let local = nativeItem(locations)
          XCTAssertTrue(local.waitForExistence(timeout: 8), "找不到本机文件位置\n\(app.debugDescription)")
          XCTAssertTrue(reveal(local)); local.tap()
        }
        if !nativeIsHittable([folder]) {
          let downloads = nativeFolder(["Downloads", "下载"])
          XCTAssertTrue(downloads.waitForExistence(timeout: 8), "找不到 Downloads\n\(app.debugDescription)")
          XCTAssertTrue(reveal(downloads)); downloads.tap()
        }
      }
      let directory = nativeFolder([folder])
      XCTAssertTrue(directory.waitForExistence(timeout: 8), "请先按 receipt 准备 QA050 专用 fixture\n\(app.debugDescription)")
      XCTAssertTrue(reveal(directory)); directory.tap()
    }
    let file = fixtureFile(name)
    XCTAssertTrue(file.waitForExistence(timeout: 8), "找不到 \(name)\n\(app.debugDescription)")
    XCTAssertTrue(reveal(file)); file.tap()
    if multiple {
      let open = nativeItem(["Open", "打开"])
      // Some provider versions immediately return the file; others require an explicit Open.
      if open.waitForExistence(timeout: 2), open.isHittable { open.tap() }
    }
  }

  private func removeOwnDemoLyrics() -> Bool {
    dismissOverlays()
    guard navigate("我的音乐库"), safeTap("播放 海风来信") else { return false }
    _ = control("暂停播放").waitForExistence(timeout: 10); pauseIfNeeded()
    guard safeTap("打开播放器，海风来信") else { return false }
    if control("播放器歌词").exists && !safeTap("播放器歌词") { return false }
    guard safeTap("歌词设置") else { return false }
    if app.staticTexts["已导入：QA050-lyrics.lrc"].waitForExistence(timeout: 3) {
      guard safeTap("移除本地歌词，恢复自动获取") else { return false }
    } else if control("移除本地歌词，恢复自动获取").exists {
      return false // Never clear a different file's lyrics.
    } else { _ = safeTap("关闭") }
    ownDemoLyricsMayExist = false
    return safeTap("关闭播放器")
  }

  private func deleteOwnImportedTrack() -> Bool {
    dismissOverlays()
    guard navigate("我的音乐库") else { return false }
    for title in ["QA050 本地海风", "QA050-local"] {
      let more = control("更多操作 \(title)")
      if !more.waitForExistence(timeout: 2) { continue }
      guard reveal(more) else { return false }; more.tap()
      guard safeTap("从音乐库删除"), safeTap("同时删除此设备的音频副本"), safeTap("确认从音乐库删除") else { return false }
      let closed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in !self.control("确认从音乐库删除").exists }, object: nil)
      guard XCTWaiter.wait(for: [closed], timeout: 15) == .completed else { return false }
      if control("关闭撤销提示").exists { _ = safeTap("关闭撤销提示") }
    }
    fixtureImportAttempted = false
    return true
  }

  private func isChecked(_ target: XCUIElement) -> Bool {
    guard target.exists else { return false }
    if target.isSelected { return true }
    let value = (target.value as? String ?? "").lowercased()
    return value == "1" || value.components(separatedBy: ",").contains { $0.trimmingCharacters(in: .whitespacesAndNewlines) == "checked" }
  }

  private func selectedChoice(_ labels: [String]) -> String? {
    labels.first(where: { isChecked(control($0)) })
  }

  private func choose(_ label: String) {
    tap(label)
    waitUntil("单选状态未更新：\(label)") { self.isChecked(self.control(label)) }
  }

  private func createOwnPlaylist() -> String {
    let name = "QA050-Release-\(UUID().uuidString.prefix(6))"
    library(); tap("添加 海风来信 到歌单"); tap("新建歌单")
    let field = app.textFields["歌单名称"].firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10)); field.tap()
    for character in name { field.typeText(String(character)) }
    XCTAssertEqual(field.value as? String, name)
    field.typeText("\n") // Submit the single-line field before scrolling past the software keyboard.
    playlistToDelete = name
    tap("创建歌单")
    library(); tap("添加 走进一片绿 到歌单"); tap("加入\(name)")
    library(); tap("我的歌单"); tap("打开我的歌单 \(name)")
    return name
  }

  private func deleteOwnPlaylist(_ name: String) -> Bool {
    guard name.hasPrefix("QA050-Release-") else { return false }
    dismissOverlays()
    guard navigate("我的音乐库"), safeTap("我的歌单") else { return false }
    let open = control("打开我的歌单 \(name)")
    if !open.waitForExistence(timeout: 5) { return false }
    guard reveal(open) else { return false }; open.tap()
    guard safeTap("编辑歌单") else { return false }
    let field = app.textFields["歌单名称"].firstMatch
    if field.exists && app.keyboards.firstMatch.exists { field.typeText("\n") }
    guard safeTap("删除歌单"), safeTap("确认删除") else { return false }
    if control("关闭撤销提示").exists { _ = safeTap("关闭撤销提示") }
    return true
  }

  func testQA050FullPlayerOriginalCaptionsSeekAndLRCCancel() throws {
    startDemoPaused(); openPlayer(); showLyrics()
    if app.staticTexts["本地 LRC"].exists {
      throw XCTSkip("此原创试听已有本地歌词；保留已有内容，不覆盖或移除。")
    }
    let description = app.staticTexts.matching(NSPredicate(format: "label IN %@", [
      "原创器乐提示", "原创试听字幕 · 器乐提示，非演唱歌词"
    ])).firstMatch
    XCTAssertTrue(description.waitForExistence(timeout: 10), "原创器乐字幕必须明确标注其来源")

    // Pick an interior timestamp so this works with an existing ±30s per-song offset as well.
    var seekLine: XCUIElement?
    for index in [2, 1, 3, 4, 0] {
      let candidate = identified("lyric-line-\(index)")
      guard candidate.exists else { continue }
      let label = candidate.label
      guard let range = label.range(of: "跳转歌词 [0-9]+:[0-9]{2}", options: .regularExpression),
            let timestamp = label[range].split(separator: " ").last else { continue }
      let parts = timestamp.split(separator: ":").compactMap { Int($0) }
      if parts.count == 2, (5...35).contains(parts[0] * 60 + parts[1]) { seekLine = candidate; break }
    }
    guard let seekLine else { return XCTFail("未找到可点击的有界字幕时间点") }
    XCTAssertTrue(reveal(seekLine)); seekLine.tap()
    waitUntil("点击字幕未更新真实播放时钟") { seekLine.label.hasPrefix("当前歌词，跳转歌词") }
    XCTAssertTrue(control("开始播放").exists, "点击歌词跳转不能自动开始已暂停的音频")
    tap("歌词设置"); assertInside(control("提前 0.5 秒")); assertInside(control("延后 0.5 秒")); tap("关闭")
    capture("QA050-caption-seek")

    pickerMayBeOpen = true; tap("导入 LRC")
    XCTAssertTrue(cancelFileChooser(), "系统文件选择器必须可取消")
    XCTAssertTrue(identified("lyrics-panel").waitForExistence(timeout: 10))
    XCTAssertTrue(description.exists, "取消导入必须保留原有原创字幕")
    XCTAssertTrue(seekLine.label.hasPrefix("当前歌词，跳转歌词"))
    tap("关闭播放器")
  }

  func testQA050QueueChangesAndClearStayPausedAfterRelaunch() {
    let name = createOwnPlaylist()
    playAndPause("播放全部"); tap("播放队列")
    XCTAssertTrue(control("播放队列中的 海风来信").exists)
    XCTAssertTrue(control("播放队列中的 走进一片绿").exists)
    tap("队列操作 走进一片绿"); tap("下一首播放"); tap("关闭播放器")
    openPlayer(); tap("下一首")
    XCTAssertTrue(control("暂停播放").waitForExistence(timeout: 15)); tap("暂停播放"); tap("关闭播放器")
    XCTAssertTrue(control("打开播放器，走进一片绿").waitForExistence(timeout: 5), "显式下一首必须尊重优先项，不能受原播放模式影响")

    tap("播放队列"); tap("队列操作 走进一片绿"); tap("从播放队列移除")
    XCTAssertFalse(control("播放队列中的 走进一片绿").exists)
    XCTAssertTrue(control("开始播放").exists, "移除暂停的当前曲不能自动播放后继")
    tap("关闭播放器")
    XCTAssertTrue(control("打开播放器，海风来信").waitForExistence(timeout: 5), "移除当前曲应选择剩余后继")
    tap("播放队列")
    capture("QA050-queue-current-removed")
    tap("清空播放队列"); tap("确认清空队列")
    XCTAssertTrue(app.staticTexts["队列是空的"].waitForExistence(timeout: 5))
    XCTAssertTrue(control("开始播放").exists); tap("关闭播放器")

    app.terminate(); app.launch(); tap("播放队列")
    XCTAssertTrue(app.staticTexts["队列是空的"].waitForExistence(timeout: 10))
    XCTAssertTrue(control("开始播放").exists)
    XCTAssertFalse(control("暂停播放").waitForExistence(timeout: 2), "清空与重启后不能晚到恢复播放")
    capture("QA050-empty-queue-after-relaunch"); tap("关闭播放器")
    library(); tap("我的歌单"); tap("打开我的歌单 \(name)")
    XCTAssertTrue(control("播放 海风来信").exists); XCTAssertTrue(control("播放 走进一片绿").exists)
  }

  func testQA050ThemeAndExtraLargeTextPersistWithUsablePlayer() throws {
    XCTAssertTrue(navigate("设置")); XCTAssertTrue(reveal(control("主题：浅色")))
    guard let oldTheme = selectedChoice(["主题：跟随系统", "主题：浅色", "主题：深色"]),
          let oldText = selectedChoice(["文字大小：跟随系统", "文字大小：较大", "文字大小：特大"]) else {
      throw XCTSkip("无法可靠读取原外观单选状态，保留原设置。")
    }
    appearanceToRestore = (oldTheme, oldText)
    choose("主题：浅色"); XCTAssertTrue(control("切换到深色模式").exists); capture("QA050-theme-light")
    choose("主题：深色"); XCTAssertTrue(control("切换到浅色模式").exists)
    choose("文字大小：特大"); capture("QA050-theme-dark-extra-large")
    app.terminate(); app.launch(); XCTAssertTrue(navigate("设置"))
    waitUntil("深色与特大文字没有持久保留") { self.isChecked(self.control("主题：深色")) && self.isChecked(self.control("文字大小：特大")) }
    startDemoPaused(); openPlayer(); showLyrics()
    assertInside(control("关闭播放器")); assertInside(control("导入 LRC")); assertInside(control("歌词设置")); assertInside(control("开始播放"))
    capture("QA050-extra-large-player"); tap("关闭播放器")
  }

  func testQA050RotationKeepsPlayerAndReadOnlyFileManagementReachable() {
    startDemoPaused(); openPlayer()
    for orientation in [UIDeviceOrientation.portrait, .landscapeLeft, .portrait] {
      rotate(orientation); showLyrics()
      assertInside(control("关闭播放器")); assertInside(control("导入 LRC")); assertInside(control("歌词设置")); assertInside(control("播放进度"))
      assertPlayerSafeArea()
      capture(orientation == .landscapeLeft ? "QA050-player-landscape" : "QA050-player-portrait")
    }
    tap("关闭播放器"); library(); tap("本机文件")
    let manager = identified("offline-manager")
    XCTAssertTrue(manager.waitForExistence(timeout: 10))
    for orientation in [UIDeviceOrientation.portrait, .landscapeLeft] {
      rotate(orientation)
      assertInside(control("关闭离线管理", within: manager)); assertInside(control("重新检查本机文件", within: manager))
      assertPhoneModalHeader("关闭离线管理")
      tap("重新检查本机文件", within: manager)
      tap("下载队列", within: manager); XCTAssertTrue(identified("download-queue").waitForExistence(timeout: 5))
      tap("本机文件", within: manager); XCTAssertTrue(identified("offline-files").waitForExistence(timeout: 5))
      capture(orientation == .landscapeLeft ? "QA050-files-landscape" : "QA050-files-portrait")
    }
    tap("关闭离线管理", within: manager)
  }

  func testNativeLocalImportAndLyricsFromFiles() throws {
    library()
    guard !control("播放 QA050 本地海风").exists && !control("播放 QA050-local").exists else {
      throw XCTSkip("QA050 音频已存在；不把既有记录当成本次创建的数据删除。")
    }
    fixtureImportAttempted = true; pickerMayBeOpen = true
    tap("导入音乐"); chooseFixtureFile("QA050-local.wav", multiple: true)
    XCTAssertTrue(identified("audio-import-report").waitForExistence(timeout: 20))
    pickerMayBeOpen = false
    XCTAssertTrue(control("完成导入").waitForExistence(timeout: 20))
    assertPhoneModalHeader("关闭导入结果")
    XCTAssertLessThanOrEqual(control("完成导入").frame.maxY, app.frame.maxY - 20)
    XCTAssertTrue(app.staticTexts["新增 1"].exists); XCTAssertTrue(app.staticTexts["失败 0"].exists)
    capture("QA050-real-native-import"); tap("完成导入")
    library(); playAndPause("播放 QA050 本地海风"); openPlayer("QA050 本地海风")
    if control("播放器封面").exists { tap("播放器封面") }
    XCTAssertTrue(app.staticTexts["QA050 原生导入 · 原生离线验证"].waitForExistence(timeout: 10))
    XCTAssertTrue(identified("playing-source").label.contains("本地音乐"))
    capture("QA050-local-tags-and-playback"); tap("关闭播放器")

    startDemoPaused(); openPlayer(); showLyrics()
    if app.staticTexts["本地 LRC"].exists {
      throw XCTSkip("海风来信已有本地 LRC；保留原文件，不覆盖。")
    }
    tap("歌词设置")
    guard app.staticTexts["同步偏移：0.0 秒"].exists else {
      tap("关闭"); throw XCTSkip("当前曲目有既有偏移；保留设置，不强行重置为 fixture 的 12 秒断言。")
    }
    tap("关闭")
    ownDemoLyricsMayExist = true; pickerMayBeOpen = true
    tap("导入 LRC"); chooseFixtureFile("QA050-lyrics.lrc", multiple: false)
    XCTAssertTrue(app.staticTexts["本地 LRC"].waitForExistence(timeout: 15)); pickerMayBeOpen = false
    let second = identified("lyric-line-1")
    XCTAssertTrue(second.waitForExistence(timeout: 10)); XCTAssertTrue(second.label.contains("跳转歌词 0:12 QA050 第二行"))
    XCTAssertTrue(reveal(second)); second.tap()
    waitUntil("本地 LRC 的 12 秒行未跳转到真实时钟") { second.label.hasPrefix("当前歌词，跳转歌词 0:12") }
    XCTAssertTrue(control("开始播放").exists)
    capture("QA050-local-lrc-seek-12s")
    tap("歌词设置"); XCTAssertTrue(app.staticTexts["已导入：QA050-lyrics.lrc"].exists)
    tap("移除本地歌词，恢复自动获取"); ownDemoLyricsMayExist = false
    XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label IN %@", ["原创器乐提示", "原创试听字幕 · 器乐提示，非演唱歌词"])).firstMatch.waitForExistence(timeout: 10))
    tap("关闭播放器")
  }
}
