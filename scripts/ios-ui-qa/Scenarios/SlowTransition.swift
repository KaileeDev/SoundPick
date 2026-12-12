import XCTest

// Added to the temporary test target by slow_transition.py only.
extension BackgroundTests {
    func testSlowTransition() {
        continueAfterFailure = false
        app.launch()
        openPlayer("海风来信")
        XCTAssertEqual(time(), 33)
        item("开始播放").tap()
        XCTAssertTrue(item("暂停播放").waitForExistence(timeout: 8))
        let first = time()
        capture("start")
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 5))
        Thread.sleep(forTimeInterval: TimeInterval(48 - first + 15))
        app.activate()
        XCTAssertTrue(item("swipe-artwork").waitForExistence(timeout: 6))
        XCTAssertTrue(item("swipe-artwork").label.contains("晚到的日光"))
        let now = time()
        print("SLOW CHECK", first, now)
        XCTAssertGreaterThanOrEqual(now, 4)
        XCTAssertTrue(item("暂停播放").exists)
        capture("slow-after")
        item("下一首").tap()
        XCTAssertTrue(item("取消加载").waitForExistence(timeout: 4))
        XCTAssertTrue(item("swipe-artwork").label.contains("等待夜色"))
        capture("slow-delay")
        item("下一首").tap()
        XCTAssertTrue(item("暂停播放").waitForExistence(timeout: 8))
        Thread.sleep(forTimeInterval: 10)
        capture("slow-skip")
        XCTAssertTrue(item("swipe-artwork").label.contains("走进一片绿"))
        print("SKIP CHECK", time())
        XCTAssertGreaterThanOrEqual(time(), 9)
        item("暂停播放").tap()
        app.terminate()
    }
}
