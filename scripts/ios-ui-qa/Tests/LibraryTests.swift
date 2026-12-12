import XCTest

final class LibraryTests: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "app.yinxinle.music")
  func element(_ label: String) -> XCUIElement {
    let button = app.buttons[label].firstMatch
    return button.exists ? button : app.descendants(matching: .any).matching(identifier: label).firstMatch
  }
  func tap(_ label: String, file: StaticString = #filePath, line: UInt = #line) {
    let target = element(label)
    XCTAssertTrue(target.waitForExistence(timeout: 15), "Missing \(label)\n\(app.debugDescription)", file: file, line: line)
    for _ in 0..<7 {
      if target.isHittable { break }
      if target.frame.maxY < app.frame.midY { app.swipeDown() } else { app.swipeUp() }
    }
    target.tap()
  }
  func screenshot(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name; attachment.lifetime = .keepAlways; add(attachment)
  }
  func testNativeLibraryManagement() {
    continueAfterFailure = false
    app.launch()
    tap("我的音乐库")
    tap("添加 海风来信 到歌单")
    tap("新建歌单")
    let name = app.textFields["歌单名称"].firstMatch
    XCTAssertTrue(name.waitForExistence(timeout: 10)); name.tap()
    for character in "QA040" { name.typeText(String(character)) }
    XCTAssertEqual(name.value as? String, "QA040")
    tap("创建歌单")
    tap("添加 走进一片绿 到歌单")
    tap("加入QA040")
    tap("我的歌单")
    tap("打开我的歌单 QA040")
    tap("调整顺序")
    tap("上移 走进一片绿")
    let coast = element("拖动排序 海风来信"), forest = element("拖动排序 走进一片绿")
    XCTAssertLessThan(forest.frame.minY, coast.frame.minY)
    coast.press(forDuration: 0.2, thenDragTo: forest)
    XCTAssertLessThan(coast.frame.minY, forest.frame.minY)
    screenshot("native-sort")
    tap("完成排序")
    tap("批量管理")
    tap("选择 海风来信")
    tap("移出当前歌单")
    XCTAssertFalse(element("选择 海风来信").exists)
    tap("撤销删除")
    XCTAssertTrue(element("选择 海风来信").waitForExistence(timeout: 5))
    tap("完成管理")
    screenshot("native-playlist")
    app.terminate(); app.launch()
    tap("我的音乐库"); tap("我的歌单"); tap("打开我的歌单 QA040")
    XCTAssertTrue(element("播放 海风来信").exists)
    XCTAssertTrue(element("播放 走进一片绿").exists)
    screenshot("native-relaunch")
    tap("编辑歌单"); tap("删除歌单"); tap("确认删除")
    tap("关闭撤销提示")
    app.terminate()
  }
  func testTabletLandscapeAndLargeText() {
    continueAfterFailure = false
    app.launch(); tap("我的音乐库")
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(element("导入歌单").waitForExistence(timeout: 10))
    screenshot("native-landscape")
    tap("批量管理")
    XCTAssertTrue(element("全选当前结果").exists)
    let finish = element("完成管理")
    XCTAssertTrue(finish.isHittable)
    XCTAssertLessThanOrEqual(finish.frame.maxX, app.frame.maxX + 1)
    XCTAssertGreaterThanOrEqual(finish.frame.minX, app.frame.minX - 1)
    screenshot("native-batch-landscape")
    tap("完成管理")
    XCUIDevice.shared.orientation = .portrait
    app.terminate()
  }
}
