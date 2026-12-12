import XCTest

/// For a fresh, dedicated simulator with the bundled demo queue.
/// Kept outside Tests so a regular run never changes someone's playback state.
final class BackgroundTests: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "app.yinxinle.music")

    func item(_ name: String) -> XCUIElement {
        app.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ OR label == %@", name, name)
        ).firstMatch
    }

    func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func openPlayer(_ title: String) {
        let settings = item("设置")
        XCTAssertTrue(settings.waitForExistence(timeout: 15))
        settings.tap()
        let bar = item("打开播放器，" + title)
        XCTAssertTrue(bar.waitForExistence(timeout: 10))
        bar.tap()
        XCTAssertTrue(item("swipe-artwork").waitForExistence(timeout: 10))
        XCTAssertTrue(item("swipe-artwork").label.contains(title))
    }

    func time() -> Int {
        let label = item("elapsed-time").label
        let parts = label.split(separator: ":").compactMap { Int($0) }
        XCTAssertEqual(parts.count, 2, "Unexpected clock " + label)
        return parts.count == 2 ? parts[0] * 60 + parts[1] : -1
    }

    func testBackgroundTransition() {
        continueAfterFailure = false
        app.launch()
        openPlayer("海风来信")
        XCTAssertTrue(item("播放模式：顺序循环").exists)
        item("开始播放").tap()
        XCTAssertTrue(item("暂停播放").waitForExistence(timeout: 12))
        let before = time()
        XCTAssertLessThan(before, 12)
        capture("before-background")
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 6))
        // The first demo lasts 48 seconds. Let the entire transition happen
        // while the app is backgrounded, without UI polling or seeking.
        Thread.sleep(forTimeInterval: TimeInterval(55 - before))
        app.activate()
        XCTAssertTrue(item("swipe-artwork").waitForExistence(timeout: 10))
        XCTAssertTrue(item("swipe-artwork").label.contains("日光落在窗边"))
        XCTAssertTrue(item("暂停播放").waitForExistence(timeout: 6))
        let after = time()
        print("BACKGROUND CHECK", before, after)
        XCTAssertGreaterThanOrEqual(after, 3)
        capture("after-background")
        item("暂停播放").tap()
        XCTAssertTrue(item("开始播放").waitForExistence(timeout: 5))
        let paused = time()
        for _ in 0..<2 {
            XCUIDevice.shared.press(.home)
            Thread.sleep(forTimeInterval: 2)
            app.activate()
            XCTAssertTrue(item("开始播放").waitForExistence(timeout: 6))
            XCTAssertLessThanOrEqual(abs(time() - paused), 1)
        }
        app.terminate()
        app.launch()
        openPlayer("日光落在窗边")
        XCTAssertTrue(item("开始播放").waitForExistence(timeout: 6))
        let restored = time()
        print("RESTORE CHECK", paused, restored)
        XCTAssertLessThanOrEqual(abs(restored - paused), 1)
        capture("restored")
        app.terminate()
    }
}
