import XCTest
import UIKit

// Run only on a fresh simulator. The demo library has no local copies or downloads.
final class OfflineRotationTests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "app.yinxinle.music")
    private var originalOrientation = UIDeviceOrientation.portrait

    private func item(_ name: String, in root: XCUIElement) -> XCUIElement {
        root.descendants(matching: .any).matching(
            NSPredicate(format: "identifier == %@ OR label == %@", name, name)
        ).firstMatch
    }

    private func press(_ name: String, in root: XCUIElement,
                       file: StaticString = #filePath, line: UInt = #line) {
        // Resolve a fresh element after rotation. The library underneath has a
        // button with the same label as the first tab in the modal.
        let element = item(name, in: root)
        XCTAssertTrue(element.waitForExistence(timeout: 10), "Missing \(name)", file: file, line: line)
        XCTAssertTrue(element.wait(for: \.isHittable, toEqual: true, timeout: 5),
                      "Cannot tap \(name) at \(element.frame)", file: file, line: line)
        XCTAssertTrue(app.frame.insetBy(dx: -1, dy: -1).contains(element.frame),
                      "Clipped \(name) at \(element.frame) in \(app.frame)", file: file, line: line)
        element.tap()
    }

    private func capture(_ label: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = label
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func rotate(_ orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        let landscape = orientation.isLandscape
        let settled = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let frame = self.app.frame
            return !frame.isEmpty && (frame.width > frame.height) == landscape
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [settled], timeout: 8), .completed)
    }

    override func setUpWithError() throws {
        continueAfterFailure = false
        originalOrientation = XCUIDevice.shared.orientation
        app.launch()
        rotate(.portrait)
    }

    override func tearDownWithError() throws {
        if (testRun?.failureCount ?? 0) > 0 { capture("failure") }
        app.terminate()
        XCUIDevice.shared.orientation = originalOrientation.isValidInterfaceOrientation ? originalOrientation : .portrait
    }

    private func openManager() -> XCUIElement {
        press("音乐库", in: app)
        press("查看全部歌曲", in: app)
        press("本机文件", in: app)
        let manager = item("offline-manager", in: app)
        XCTAssertTrue(manager.waitForExistence(timeout: 10))
        return manager
    }

    func testImportAfterClosingPanel() {
        let manager = openManager()
        press("导入音乐", in: manager)
        XCTAssertTrue(manager.waitForNonExistence(timeout: 5))
        let cancel = app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "取消"])).firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 12))
        capture("import-picker")
        cancel.tap()
        XCTAssertTrue(cancel.waitForNonExistence(timeout: 5))
        press("本机文件", in: app)
        XCTAssertTrue(manager.waitForExistence(timeout: 5))
        press("关闭离线管理", in: manager)
        XCTAssertTrue(manager.waitForNonExistence(timeout: 5))
    }

    func testSwitchPanelsWithoutReopening() {
        let manager = openManager()
        let files = item("offline-files", in: manager)
        let queue = item("download-queue", in: manager)
        for (angle, label) in [(UIDeviceOrientation.portrait, "portrait"), (.landscapeLeft, "left"),
                               (.landscapeRight, "right"), (.portrait, "restored")] {
            rotate(angle)
            XCTAssertTrue(files.waitForExistence(timeout: 5))
            let tabHeight = item("下载队列", in: manager).frame.height
            print("OFFLINE TAB", label, "height", tabHeight)
            XCTAssertGreaterThanOrEqual(tabHeight, 48)
            if UIDevice.current.userInterfaceIdiom == .pad &&
                UITraitCollection.current.preferredContentSizeCategory.isAccessibilityCategory {
                XCTAssertGreaterThan(tabHeight, 48, "Large text clipped by a fixed-height tab")
            }
            press("重新检查本机文件", in: manager)
            press("下载队列", in: manager)
            XCTAssertTrue(queue.waitForExistence(timeout: 5), "Queue missing after \(label)")
            XCTAssertFalse(files.exists)
            XCTAssertTrue(item("下载队列是空的", in: manager).waitForExistence(timeout: 5))
            capture(label + "-queue")
            press("本机文件", in: manager)
            XCTAssertTrue(files.waitForExistence(timeout: 5), "Files missing after \(label)")
            XCTAssertFalse(queue.exists)
            XCTAssertTrue(item("还没有保存的音频副本", in: manager).waitForExistence(timeout: 5))
            capture(label + "-files")
        }
        press("关闭离线管理", in: manager)
        XCTAssertTrue(manager.waitForNonExistence(timeout: 5))
    }
}
