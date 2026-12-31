import XCTest

/// Every launch of the app under test goes through here (#4432).
/// In run 44874729460 the app main thread sat in XCTest's in-app query
/// evaluation, inside `_os_log_impl_mirror_to_stderr` -> `writev`, blocked in
/// the kernel, so queries hit their 31 s timeout. `OS_ACTIVITY_DT_MODE=NO` is a
/// candidate to stop mirroring os_log to stderr; it is not yet verified.
@MainActor func studioApp() -> XCUIApplication {
    let app = XCUIApplication()
    app.launchEnvironment["OS_ACTIVITY_DT_MODE"] = "NO"
    return app
}
import AVFoundation

/// Waits out a lock-screen poster re-draw on the simulator (#5271). A re-draw during a run can use up a case's time
/// budget and leave the previous app running. Environment preparation, like the shard warm-up: it never fails and
/// never skips. It returns the app to the home screen, then waits for the system UI to answer two quick
/// accessibility snapshots in a row, and stops at `limit` whether or not it settled. Only each UI test class's
/// `setUp` calls it (the contract's class parser reads `: XCTestCase` classes, so there is no shared base class);
/// test cases never do.
@MainActor func disableLockScreenPosterRedraw(limit: TimeInterval = 10) {
    let start = Date()
    XCUIDevice.shared.press(.home)
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    var quick = 0
    while quick < 2, Date().timeIntervalSince(start) < limit {
        let began = Date()
        let ok = (try? springboard.snapshot()) != nil
        quick = ok && Date().timeIntervalSince(began) < 0.5 ? quick + 1 : 0
    }
}

final class StudioShellTests: XCTestCase {
    @MainActor override func setUp() { super.setUp(); disableLockScreenPosterRedraw() }
    // TC-1097
    @MainActor func testFirstInstallExplainsAccountStorageWithoutASeparateForm() {
        let app = studioApp(); app.launchArguments = ["--verify-account-storage"]; app.launch()
        XCTAssertTrue(app.buttons["linkDesktop"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["accountStorageVerified"].exists, "The app must create, read, update and delete an isolated Keychain item before account readiness passes.")
        XCTAssertFalse(app.staticTexts["sharedError"].exists, "A storage failure must not pass as a ready sign-in screen.")
        XCTAssertTrue(app.buttons["linkDesktop"].isEnabled)
        XCTAssertTrue(app.staticTexts["firstQuestion"].exists)
        let input = editable("sharedInput", in: app)
        XCTAssertTrue(input.isEnabled && input.isHittable, "First use must allow a thought before account setup.")
        XCTAssertTrue(app.buttons["sharedDictate"].isEnabled)
        XCTAssertEqual(app.tabBars.count, 0, "Local storage must not compete with the conversation as a second product.")
        XCTAssertFalse(app.textFields["나이"].exists)
        // Account/AI storage disclosure is inline. This storage probe must not
        // start real authentication; the journeys below exercise that boundary
        // through the same production login continuation with fixture transport.
        XCTAssertFalse(app.buttons["같은 계정으로 연결"].exists)
        XCTAssertEqual(app.webViews.count, 0)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "first-use-question-and-composer"; shot.lifetime = .keepAlways; add(shot)
    }
    // TC-0726
    // TC-1098
    @MainActor func testContextStorageGuidanceUsesDeviceNeutralCopy() {
        continueAfterFailure = false
        let app = studioApp()
        app.launchArguments = ["--native-journey", "-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launchEnvironment["HP_NATIVE_JOURNEY"] = "first-answer"
        // Isolate both the conversation draft and all four context fields.
        app.launchEnvironment["HP_NATIVE_JOURNEY_ID"] = UUID().uuidString
        app.launch()
        let login = app.buttons["linkDesktop"]
        XCTAssertTrue(login.waitForExistence(timeout: 10))
        signInUntilGreeted(tapping: login, app)
        let guidance = "지금은 이 기기에 저장해요. ‘대화에 공유할 글 만들기’를 누른 뒤 직접 보내면 컴퓨터와 같은 대화에 남고 다음 질문의 맥락이 돼요."
        let bar = app.navigationBars["내 상황과 의도"]
        let settings = app.collectionViews["conversationSettingsList"]
        let form = app.collectionViews["conversationContextForm"]
        func reveal(_ element: XCUIElement, in container: XCUIElement,
                    file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(container.waitForExistence(timeout: 5), "Missing scroll container: \(container)", file: file, line: line)
            for _ in 0..<5 {
                if element.exists {
                    let frame = element.frame
                    let viewport = container.frame
                    if element.isHittable && viewport.contains(frame) { break }
                    if frame.minY < viewport.minY {
                        container.swipeDown()
                    } else if frame.maxY > viewport.maxY {
                        container.swipeUp()
                    } else if frame.midY < viewport.midY {
                        container.swipeDown()
                    } else {
                        container.swipeUp()
                    }
                } else {
                    container.swipeUp()
                }
            }
            if !element.exists || !element.isHittable || !container.frame.contains(element.frame) {
                let hierarchy = app.debugDescription
                let note = XCTAttachment(string: hierarchy)
                note.name = "context-journey-unreachable-element"; note.lifetime = .keepAlways; add(note)
                // Foundry forwards error lines, but not xcresult attachments. Keep
                // every hierarchy row in that output before diagnosing another fix.
                for row in hierarchy.components(separatedBy: "\n") {
                    print("error: context-journey-unreachable-element: \(row)")
                }
                // A missing lazy row has no snapshot or frame. Report the hierarchy
                // first, and let the assertions fail without querying that frame.
                let elementFrame = element.exists ? String(describing: element.frame) : "<absent>"
                print("error: context-journey-geometry: element=\(elementFrame), container=\(container.frame), app=\(app.frame)")
            }
            XCTAssertTrue(element.exists && element.isHittable, "Unreachable element: \(element)", file: file, line: line)
            XCTAssertTrue(element.exists && container.frame.contains(element.frame), "Element must be inside the active sheet's viewport.", file: file, line: line)
        }
        func assertGuidance() {
            let text = form.staticTexts[guidance]
            for _ in 0..<5 {
                if text.exists && text.isHittable && form.frame.contains(text.frame) { break }
                form.swipeDown()
            }
            XCTAssertTrue(text.waitForExistence(timeout: 5))
            XCTAssertEqual(text.label, guidance)
            XCTAssertTrue(text.isHittable)
            XCTAssertTrue(form.frame.contains(text.frame), "The complete local-storage and manual-send guidance must be visible inside the form.")
            XCTAssertTrue(app.frame.contains(text.frame), "The complete guidance must be visible on screen.")
            XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "iPhone")).count, 0)
        }
        func openContext() {
            app.buttons["conversationSettings"].tap()
            XCTAssertTrue(app.navigationBars["대화 설정"].waitForExistence(timeout: 5))
            let entry = settings.buttons["내 상황과 의도"]
            reveal(entry, in: settings); entry.tap()
            // Settings dismisses before presenting context; wait for both sides.
            XCTAssertTrue(settings.waitForNonExistence(timeout: 5))
            XCTAssertTrue(bar.waitForExistence(timeout: 5))
            XCTAssertTrue(form.waitForExistence(timeout: 5))
            XCTAssertTrue(form.isHittable)
            assertGuidance()
        }
        func closeContext() {
            bar.buttons["닫기"].tap()
            XCTAssertTrue(bar.waitForNonExistence(timeout: 5))
            XCTAssertTrue(form.waitForNonExistence(timeout: 5))
        }
        func contextField(_ key: String) -> XCUIElement {
            // Multiline SwiftUI fields may expose either editable AX type.
            form.descendants(matching: .any).matching(identifier: "context-" + key).firstMatch
        }
        func assertEmpty(_ field: XCUIElement) {
            XCTAssertTrue(field.waitForExistence(timeout: 5))
            let value = field.value as? String
            XCTAssertNotNil(value)
            XCTAssertTrue(value == "" || (field.placeholderValue != nil && value == field.placeholderValue),
                          "Expected an empty field, got: \(value ?? "<missing>")")
        }
        assertEmpty(editable("sharedInput", in: app))
        openContext()
        for key in ["goal", "audience", "experience", "style"] {
            let field = contextField(key)
            reveal(field, in: form)
            assertEmpty(field)
        }
        let share = form.buttons["대화에 공유할 글 만들기"]
        reveal(share, in: form); share.tap()
        let error = form.staticTexts["sharedError"]
        // Form creates offscreen rows lazily: scroll before querying existence.
        reveal(error, in: form)
        XCTAssertTrue(error.exists)
        XCTAssertEqual(error.label, "공유하고 싶은 내용 한 가지만 적어도 괜찮아요.")
        // Observe a successful periodic sync after the empty submission, then
        // verify that its completion did not remove the form's validation row.
        let refreshed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            (Int(form.value as? String ?? "") ?? 0) > 0
        }, object: nil)
        XCTAssertEqual(XCTWaiter.wait(for: [refreshed], timeout: 10), .completed)
        reveal(error, in: form)
        XCTAssertTrue(error.exists)
        XCTAssertEqual(error.label, "공유하고 싶은 내용 한 가지만 적어도 괜찮아요.")
        assertGuidance()
        let goal = contextField("goal")
        reveal(goal, in: form); goal.tap(); goal.typeText("분수 덧셈을 이해하고 싶어요")
        closeContext()
        // Closing is not cancellation: re-entry retains input and guidance.
        openContext()
        reveal(goal, in: form)
        XCTAssertEqual(goal.value as? String, "분수 덧셈을 이해하고 싶어요")
        // Return to the bottom before asserting absence; offscreen lazy rows
        // alone must not make a stale validation error look cleared.
        reveal(share, in: form)
        form.swipeUp()
        XCTAssertFalse(error.exists, "Editing a context field must clear the empty-input error.")
        assertGuidance()
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "context-device-neutral-storage-guidance"; shot.lifetime = .keepAlways; add(shot)
        closeContext()
        assertEmpty(editable("sharedInput", in: app))
        // The same settings path also exposes local-copy deletion on every device.
        app.buttons["conversationSettings"].tap()
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        let deleteCopy = settings.buttons["이 기기의 사본 삭제"]
        reveal(deleteCopy, in: settings); deleteCopy.tap()
        XCTAssertTrue(settings.waitForNonExistence(timeout: 5))
        let confirmation = app.staticTexts["이 기기의 사본만 삭제할까요?"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 5))
        XCTAssertTrue(confirmation.isHittable)
        XCTAssertEqual(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "iPhone")).count, 0)
    }

    // TC-0659
    @MainActor func testSavedNotebookDateIsKoreanAfterRelaunch() throws {
        continueAfterFailure = false
        let app = studioApp()
        app.launchArguments = ["-AppleLanguages", "(ko)", "-AppleLocale", "ko_KR"]
        app.launchEnvironment["TZ"] = "Asia/Seoul"
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_ID"] = UUID().uuidString
        let updatedAt = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-07T03:04:56Z"))
        let title = "날짜 확인"
        let content = "저장한 생각을 다시 읽어요."
        func record(_ id: String, _ title: String, _ content: String) -> [String: Any] {
            ["id": id, "title": title,
             "messages": [["id": id + "-message", "role": "user", "content": content]],
             "revisions": [], "draft": "", "intentDraft": "", "updatedAt": updatedAt.timeIntervalSince1970 * 1000]
        }
        let notebook: [String: Any] = ["version": 1, "projects": [
            record("date-display-record", title, content)
        ]]
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_JSON"] = String(
            decoding: try JSONSerialization.data(withJSONObject: notebook), as: UTF8.self)
        app.launch()
        XCTAssertTrue(app.buttons["conversationSettings"].waitForExistence(timeout: 10))
        openNotebook(app)
        let evidence = app.descendants(matching: .any).matching(identifier: "notebookStorageEvidence").firstMatch
        XCTAssertTrue(evidence.waitForExistence(timeout: 5))
        let before = try XCTUnwrap(JSONSerialization.jsonObject(with: Data((evidence.value as? String ?? "").utf8)) as? [String: Any])
        let savedBytes = try XCTUnwrap(before["disk_bytes"] as? String)
        app.terminate()
        // Relaunch through the normal disk decoder, without supplying a seed.
        app.launchEnvironment.removeValue(forKey: "HP_NOTEBOOK_FIXTURE_JSON")
        app.launch()
        XCTAssertTrue(app.buttons["conversationSettings"].waitForExistence(timeout: 10))
        openNotebook(app)
        XCTAssertTrue(evidence.waitForExistence(timeout: 5))
        let restored = try XCTUnwrap(JSONSerialization.jsonObject(with: Data((evidence.value as? String ?? "").utf8)) as? [String: Any])
        XCTAssertEqual(restored["disk_bytes"] as? String, savedBytes, "Opening existing records must preserve the saved file.")
        let disk = try XCTUnwrap(restored["disk"] as? [String: Any])
        let projects = try XCTUnwrap(disk["projects"] as? [[String: Any]])
        XCTAssertEqual(projects.count, 1)
        let project = try XCTUnwrap(projects.first { $0["id"] as? String == "date-display-record" })
        XCTAssertEqual(project["updatedAt"] as? Double, updatedAt.timeIntervalSince1970 * 1000)
        let projectTitle = app.staticTexts["projectTitle"]
        XCTAssertEqual(projectTitle.label, title)
        let history = app.buttons["나의 기록"]
        XCTAssertTrue(history.waitForExistence(timeout: 5)); history.tap()
        XCTAssertTrue(app.navigationBars["나의 기록"].waitForExistence(timeout: 5))
        let row = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertTrue(row.staticTexts["2026년 12월 7일"].exists, row.label)
        XCTAssertTrue(row.label.contains("2026년 12월 7일"), row.label)
        for forbidden in ["December", "12:04", "56", "오전", "오후", ":"] {
            XCTAssertFalse(row.label.contains(forbidden), row.label)
        }
        XCTAssertFalse(app.staticTexts["December 7, 2026"].exists)
        row.tap()
        let selected = NSPredicate(format: "label == %@", title)
        expectation(for: selected, evaluatedWith: projectTitle)
        waitForExpectations(timeout: 5)
        XCTAssertTrue(app.staticTexts[content].firstMatch.exists)
        history.tap()
        XCTAssertTrue(app.navigationBars["나의 기록"].waitForExistence(timeout: 5))
        app.buttons["닫기"].tap()
        expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: app.navigationBars["나의 기록"])
        waitForExpectations(timeout: 5)
        XCTAssertEqual(projectTitle.label, title)
        XCTAssertTrue(app.staticTexts[content].firstMatch.exists)
        let after = try XCTUnwrap(JSONSerialization.jsonObject(with: Data((evidence.value as? String ?? "").utf8)) as? [String: Any])
        XCTAssertEqual(after["disk_bytes"] as? String, savedBytes, "Selecting and closing must not rewrite dates or content.")
    }

    @MainActor private func openNotebook(_ app: XCUIApplication) {
        app.buttons["conversationSettings"].tap()
        app.buttons["localNotebook"].tap()
    }
    @MainActor private func notebookNavigationIsUsable(_ app: XCUIApplication) {
        let bar = app.navigationBars["기기 기록"]
        XCTAssertTrue(bar.waitForExistence(timeout: 5))
        let title = bar.staticTexts["기기 기록"]
        XCTAssertTrue(title.exists)
        let controls = [app.buttons["대화로 돌아가기"], app.buttons["나의 기록"], app.buttons["기록 메뉴"]]
        for control in controls {
            XCTAssertTrue(control.isHittable, "Notebook navigation must remain usable above the record.")
            XCTAssertFalse(control.frame.isEmpty)
            XCTAssertTrue(app.frame.contains(control.frame))
            XCTAssertFalse(control.frame.intersects(title.frame), "The return action must not cover the notebook title.")
        }
        for index in controls.indices {
            for other in controls.indices where other > index {
                XCTAssertFalse(controls[index].frame.intersects(controls[other].frame), "Navigation actions must not cover each other.")
            }
        }
        let scope = app.staticTexts["localNotebookScope"]
        XCTAssertTrue(scope.exists)
        XCTAssertGreaterThanOrEqual(scope.frame.minY, bar.frame.maxY, "Local-storage disclosure belongs below the navigation bar.")
    }
    @MainActor private func editable(_ id: String, in app: XCUIApplication) -> XCUIElement {
        // Resolve after the screen transition. An immediate `.exists` check can
        // choose the wrong SwiftUI accessibility type before either one appears.
        let field = app.textFields[id]
        if field.waitForExistence(timeout: 5) { return field }
        let view = app.textViews[id]
        XCTAssertTrue(view.waitForExistence(timeout: 5))
        return view
    }
    @MainActor private func openReflection(in app: XCUIApplication) {
        let timeline = app.scrollViews["thoughtTimeline"]
        let reflection = app.buttons["openReflection"]
        XCTAssertTrue(timeline.waitForExistence(timeout: 5))
        XCTAssertTrue(reflection.waitForExistence(timeout: 5))
        // XCTest can call clipped content behind a safe-area composer hittable.
        // Bound the target to the visible timeline instead of tapping its hidden AX frame.
        for _ in 0..<4 {
            let top = app.navigationBars.firstMatch.frame.maxY
            let bottom = app.buttons["dictateVoice"].frame.minY
            if reflection.frame.minY >= top && reflection.frame.maxY < bottom { break }
            if reflection.frame.minY < top { timeline.swipeDown() }
            else { timeline.swipeUp() }
        }
        XCTAssertLessThan(reflection.frame.maxY, app.buttons["dictateVoice"].frame.minY)
        XCTAssertGreaterThanOrEqual(reflection.frame.minY, app.navigationBars.firstMatch.frame.maxY)
        reflection.tap()
        XCTAssertTrue(app.navigationBars["생각 정리"].waitForExistence(timeout: 5))
    }
    @MainActor private func dragNotebookDown(_ app: XCUIApplication, phase: String) {
        let header = app.navigationBars["기기 기록"]
        guard header.isHittable else { XCTFail("The notebook header must be hittable before the single drag."); return }
        let window = app.windows.firstMatch, windowFrame = window.frame
        let start = header.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85))
        let startPoint = start.screenPoint, endPoint = end.screenPoint
        guard windowFrame.height > 0, windowFrame.contains(startPoint), windowFrame.contains(endPoint),
              endPoint.y - startPoint.y >= windowFrame.height * 0.5 else {
            XCTFail("The notebook drag must travel downward through at least half of the visible window without leaving it."); return
        }
        let geometry = XCTAttachment(string: "window=\(windowFrame); header=\(header.frame); start=\(startPoint); end=\(endPoint)")
        geometry.name = "notebook-\(phase)-drag-geometry"; geometry.lifetime = .keepAlways; add(geometry)
        let before = XCTAttachment(screenshot: app.screenshot())
        before.name = "notebook-\(phase)-before-drag"; before.lifetime = .keepAlways; add(before)
        start.press(forDuration: 0.1, thenDragTo: end)
        let after = XCTAttachment(screenshot: app.screenshot())
        after.name = "notebook-\(phase)-after-drag"; after.lifetime = .keepAlways; add(after)
    }
    // TC-0653
    @MainActor func testMyRecordsSearchFindsSavedThoughtsAndEarlierIntent() {
        continueAfterFailure = false
        let app = studioApp()
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_ID"] = UUID().uuidString
        app.launch()
        XCTAssertTrue(app.buttons["linkDesktop"].waitForExistence(timeout: 10))
        openNotebook(app)
        let start = app.buttons["startProject"]
        XCTAssertTrue(start.waitForExistence(timeout: 5)); start.tap()
        let title = String(repeating: "가", count: 32)
        for thought in [title + "망원경", "버스 정류장 안내판 글씨가 너무 작다"] {
            let input = editable("thoughtInput", in: app)
            input.tap(); input.typeText(thought)
            app.buttons["sendThought"].tap()
            XCTAssertTrue(app.staticTexts[thought].firstMatch.waitForExistence(timeout: 5))
        }
        for text in ["횡단보도 신호를 관찰한다", "도서관 좌석을 살핀다"] {
            let openIntent = app.buttons["openIntent"]
            XCTAssertTrue(openIntent.waitForExistence(timeout: 5))
            // Keep the action above the fixed composer after the saved thoughts grow.
            for _ in 0..<4 {
                if openIntent.isHittable && openIntent.frame.maxY < app.buttons["dictateVoice"].frame.minY { break }
                app.scrollViews["thoughtTimeline"].swipeUp()
            }
            XCTAssertTrue(openIntent.isHittable)
            XCTAssertLessThan(openIntent.frame.maxY, app.buttons["dictateVoice"].frame.minY)
            openIntent.tap()
            let intent = app.textViews["intentInput"]
            XCTAssertTrue(intent.waitForExistence(timeout: 5))
            XCTAssertEqual(intent.value as? String, "")
            intent.tap(); intent.typeText(text)
            app.buttons["confirmIntent"].tap()
            XCTAssertTrue(app.navigationBars["기기 기록"].waitForExistence(timeout: 5))
        }
        app.buttons["나의 기록"].tap()
        XCTAssertTrue(app.navigationBars["나의 기록"].waitForExistence(timeout: 5))
        app.buttons["새 생각 기록하기"].tap()
        let music = editable("thoughtInput", in: app)
        music.tap(); music.typeText("음악 수업")
        app.buttons["sendThought"].tap()
        XCTAssertTrue(app.staticTexts["음악 수업"].firstMatch.waitForExistence(timeout: 5))
        // Reopen the same isolated store so the search also covers persisted records.
        app.terminate(); app.launch()
        XCTAssertTrue(app.buttons["linkDesktop"].waitForExistence(timeout: 10))
        openNotebook(app)
        let restoredTitle = app.staticTexts["projectTitle"]
        XCTAssertTrue(restoredTitle.waitForExistence(timeout: 5))
        XCTAssertEqual(restoredTitle.label, "음악 수업")
        notebookNavigationIsUsable(app)
        let history = app.navigationBars["기기 기록"].buttons["localNotebookHistory"]
        let historyReady = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == true AND hittable == true"), object: history)
        XCTAssertEqual(XCTWaiter.wait(for: [historyReady], timeout: 5), .completed)
        history.tap()
        XCTAssertTrue(app.navigationBars["나의 기록"].waitForExistence(timeout: 5))
        let list = app.collectionViews.firstMatch
        XCTAssertTrue(list.waitForExistence(timeout: 5))
        let targetRow = list.cells.containing(.staticText, identifier: title).firstMatch
        let musicRow = list.cells.containing(.staticText, identifier: "음악 수업").firstMatch
        XCTAssertTrue(targetRow.exists)
        XCTAssertTrue(musicRow.exists)
        XCTAssertTrue(targetRow.staticTexts["도서관 좌석을 살핀다"].exists)
        XCTAssertFalse(targetRow.staticTexts["횡단보도 신호를 관찰한다"].exists)
        XCTAssertEqual(list.cells.count, 3) // Two records and the new-record action.
        let search = app.searchFields.firstMatch
        for _ in 0..<3 where !search.isHittable { list.swipeDown() }
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        XCTAssertTrue(search.isHittable)
        var previous = ""
        for query in ["안내판", "망원경", "횡단보도", "화산", ""] {
            search.tap()
            search.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: previous.count) + query)
            let expectedRecords = query.isEmpty ? 2 : (query == "화산" ? 0 : 1)
            let rows = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "count == %d", expectedRecords + 1), object: list.cells)
            XCTAssertEqual(XCTWaiter.wait(for: [rows], timeout: 5), .completed, "Search: \(query)")
            XCTAssertEqual(targetRow.exists, query != "화산", "Search: \(query)")
            XCTAssertEqual(musicRow.exists, query.isEmpty, "Search: \(query)")
            previous = query
        }
    }
    // TC-1033
    @MainActor func testLibrarySearchNoteReturnAndRelaunchRestoresNote() throws {
        continueAfterFailure = false
        let app = studioApp()
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_ID"] = UUID().uuidString
        let earlier = "버스 정류장 안내판 글씨가 너무 작다"
        // Two older v1 records; the newer one opens first, so the earlier thought must be found.
        func record(_ id: String, _ text: String) -> [String: Any] {
            ["id": id, "title": text, "messages": [["id": id + "-message", "role": "user", "content": text]],
             "revisions": [], "draft": "", "intentDraft": "", "updatedAt": 1_800_000_000_000]
        }
        let seed: [String: Any] = ["version": 1, "projects": [record("music-record", "음악 수업"), record("bus-record", earlier)]]
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_JSON"] = String(
            decoding: try JSONSerialization.data(withJSONObject: seed), as: UTF8.self)
        app.launch()
        XCTAssertTrue(app.buttons["linkDesktop"].waitForExistence(timeout: 10))
        openNotebook(app)
        let note = "Note kept across restart"
        func findEarlierThoughtAndOpenReflection(searching: Bool) {
            let history = app.navigationBars["기기 기록"].buttons["localNotebookHistory"]
            let ready = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "exists == true AND hittable == true"), object: history)
            XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 10), .completed)
            history.tap()
            XCTAssertTrue(app.navigationBars["나의 기록"].waitForExistence(timeout: 10))
            let list = app.collectionViews.firstMatch
            XCTAssertTrue(list.waitForExistence(timeout: 5))
            if searching {
                let search = app.searchFields.firstMatch
                for _ in 0..<3 where !search.isHittable { list.swipeDown() }
                XCTAssertTrue(search.waitForExistence(timeout: 5))
                search.tap(); search.typeText("안내판")
            }
            let row = list.cells.containing(.staticText, identifier: earlier).firstMatch
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            if searching { XCTAssertFalse(list.cells.containing(.staticText, identifier: "음악 수업").firstMatch.exists, "Search must not list the other record.") }
            row.tap()
            XCTAssertTrue(app.staticTexts["projectTitle"].waitForExistence(timeout: 5))
            XCTAssertEqual(app.staticTexts["projectTitle"].label, earlier)
            openReflection(in: app)
        }
        findEarlierThoughtAndOpenReflection(searching: true)
        let field = editable("reflection-observation", in: app)
        field.tap(); field.typeText(note)
        app.buttons["닫기"].tap()
        app.buttons["대화로 돌아가기"].tap()
        XCTAssertTrue(app.staticTexts["firstQuestion"].waitForExistence(timeout: 5))
        let accountDraft = editable("sharedInput", in: app).value as? String ?? ""
        XCTAssertFalse(accountDraft.contains(note), "The note must not enter the account conversation.")
        app.terminate(); app.launch()
        XCTAssertTrue(app.buttons["linkDesktop"].waitForExistence(timeout: 10))
        openNotebook(app)
        findEarlierThoughtAndOpenReflection(searching: false)
        XCTAssertEqual(editable("reflection-observation", in: app).value as? String, note)
    }
    // TC-1042
    @MainActor func testUnkeptNotebookEditShowsWarningWhileWritesFail() throws {
        continueAfterFailure = false
        let app = studioApp()
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_ID"] = UUID().uuidString
        // A directory sits at the pending-edit path, so the real pending writer cannot keep an edit.
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_BLOCK_PENDING"] = "1"
        let seed: [String: Any] = ["version": 1, "projects": [[
            "id": "bike-record", "title": "자전거 보관대가 부족하다",
            "messages": [["id": "bike-record-message", "role": "user", "content": "자전거 보관대가 부족하다"]],
            "revisions": [], "draft": "", "intentDraft": "", "updatedAt": 1_800_000_000_000]]]
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_JSON"] = String(
            decoding: try JSONSerialization.data(withJSONObject: seed), as: UTF8.self)
        app.launch()
        XCTAssertTrue(app.buttons["linkDesktop"].waitForExistence(timeout: 10))
        openNotebook(app)
        XCTAssertTrue(app.staticTexts["projectTitle"].waitForExistence(timeout: 10))
        let warning = "작성 중인 글을 임시로 보관하지 못했어요. 앱을 닫기 전에 저장하거나 내보내 주세요."
        let status = app.staticTexts["statusError"]
        XCTAssertFalse(status.exists, "Opening must not warn before anything was typed.")
        // The record save fails too, so only the screen's warning tells the student the edit is at risk.
        app.buttons["localNotebookMenu"].tap(); app.buttons["blockNotebookWrites"].tap()
        let field = editable("thoughtInput", in: app)
        field.tap(); field.typeText("보관대 위치 메모")
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertEqual(status.label, warning)
        // Typing on while both writes fail keeps the warning.
        field.typeText(" 추가")
        XCTAssertEqual(status.label, warning)
        XCTAssertEqual(field.value as? String, "보관대 위치 메모 추가", "The typed words stay on screen.")
        // Clearing after a later successful write is proven on the real ReflectionStore (TC-1040).
    }
    // TC-0361
    // TC-0362
    // TC-0363
    // TC-0595
    // TC-0596
    // TC-0681
    @MainActor func testNativeCaptureConfirmAndRelaunch() throws {
        // The journey takes about 210 s on a hosted runner, the system share sheet included (run 49571295752):
        // keep the 240 s hard cap that other long journeys use.
        executionTimeAllowance = 240
        continueAfterFailure = false
        let app = studioApp()
        app.launchEnvironment["HP_NOTEBOOK_FIXTURE_ID"] = UUID().uuidString
        app.launch()
        XCTAssertTrue(app.buttons["linkDesktop"].waitForExistence(timeout: 10))
        openNotebook(app)
        notebookNavigationIsUsable(app)
        let start = app.buttons["startProject"]
        XCTAssertTrue(start.waitForExistence(timeout: 10)); start.tap()
        let field = editable("thoughtInput", in: app)
        XCTAssertTrue(field.waitForExistence(timeout: 5)); field.tap(); field.typeText("A small change for local shops")
        // SwiftUI exposes the visible Text as the merged button's accessibility label.
        XCTAssertEqual(app.buttons["sendThought"].label, "기록만 저장")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label == %@", "생각 기록하기")).firstMatch.exists, "The old VoiceOver name must be absent before saving.")
        XCTAssertTrue(app.buttons["sendThought"].isEnabled, "The entered record must be ready to save.")
        XCTAssertTrue(app.buttons["sendThought"].isHittable, "The matching save button must be reachable with the keyboard open.")
        app.buttons["sendThought"].tap()
        XCTAssertTrue(app.staticTexts["A small change for local shops"].firstMatch.waitForExistence(timeout: 5))
        app.buttons["openIntent"].tap()
        let intent = app.textViews["intentInput"]; XCTAssertTrue(intent.waitForExistence(timeout: 5))
        XCTAssertEqual(intent.label, "지금 내가 원하는 변화", "VoiceOver must hear what the intent field asks for.")
        intent.tap(); intent.typeText("Observe one shop today")
        app.buttons["confirmIntent"].tap()
        XCTAssertTrue(app.staticTexts["Observe one shop today"].waitForExistence(timeout: 5))
        openReflection(in: app)
        let observation = editable("reflection-observation", in: app)
        XCTAssertTrue(observation.waitForExistence(timeout: 5))
        XCTAssertEqual(observation.label, "직접 본 것은 무엇인가요?")
        XCTAssertTrue(app.staticTexts["직접 본 것은 무엇인가요?"].exists)
        observation.tap(); observation.typeText("Two customers waited outside")
        app.buttons["닫기"].tap()
        app.terminate(); app.launch(); openNotebook(app)
        XCTAssertTrue(app.staticTexts["A small change for local shops"].firstMatch.waitForExistence(timeout: 5))
        XCTAssertEqual(app.buttons["sendThought"].label, "기록만 저장")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label == %@", "생각 기록하기")).firstMatch.exists, "The old VoiceOver name must stay absent after relaunch.")
        XCTAssertTrue(app.staticTexts["Observe one shop today"].waitForExistence(timeout: 5))
        openReflection(in: app)
        let restored = editable("reflection-observation", in: app)
        XCTAssertEqual(restored.value as? String, "Two customers waited outside")
        // Each of the five reflection fields keeps its question as its VoiceOver name and on screen.
        let questions = [("observation", "관찰", "직접 본 것은 무엇인가요?"), ("audience", "사람", "누구의 어떤 불편인가요?"),
                         ("change", "바라는 변화", "무엇이 달라지면 좋을까요?"), ("experiment", "작은 실천", "가장 작게 확인할 행동은 무엇인가요?"),
                         ("learning", "돌아보기", "해보니 무엇이 달랐나요?")]
        for (id, title, question) in questions {
            let cell = app.descendants(matching: .any).matching(identifier: "reflection-" + id).firstMatch
            for _ in 0..<6 where !(cell.exists && cell.isHittable) { app.collectionViews.firstMatch.swipeUp() }
            XCTAssertTrue(cell.waitForExistence(timeout: 5), "reflection-\(id) must be reachable in 생각 정리.")
            XCTAssertEqual(cell.label, question, "VoiceOver name of reflection-\(id) must stay its question.")
            XCTAssertTrue(app.staticTexts[question].exists, "The visible question of reflection-\(id) must stay unchanged.")
            XCTAssertTrue(app.staticTexts[title].exists, "The visible title of reflection-\(id) must stay unchanged.")
        }
        app.buttons["닫기"].tap()
        // This disconnected tab records locally; it must not imply an AI reply.
        XCTAssertEqual(app.buttons["sendThought"].label, "기록만 저장")
        XCTAssertTrue(app.staticTexts["이 기록은 이 기기에 보관돼요. 계정 대화는 ‘대화로 돌아가기’에서 이어갈 수 있어요."].exists)
        let draft = editable("thoughtInput", in: app)
        draft.tap(); draft.typeText("Keep this unfinished thought")
        XCTAssertTrue(app.navigationBars["기기 기록"].exists)
        XCTAssertFalse(app.buttons["voiceConversation"].exists, "Local records must not start a second AI conversation.")
        XCTAssertFalse(app.buttons["connectAI"].exists, "Account questions own the only AI entry.")
        XCTAssertTrue(app.buttons["dictateVoice"].exists)
        XCTAssertFalse(app.buttons["stopVoice"].exists)
        // The disposable namespace still uses the real atomic writer. Preserve
        // the last saved v1 bytes while a directory blocks the next write.
        let evidence = app.descendants(matching: .any).matching(identifier: "notebookStorageEvidence").firstMatch
        XCTAssertTrue(evidence.waitForExistence(timeout: 5))
        let beforeFailure = try XCTUnwrap(JSONSerialization.jsonObject(with: Data((evidence.value as? String ?? "").utf8)) as? [String: Any])
        app.buttons["localNotebookMenu"].tap(); app.buttons["blockNotebookWrites"].tap()
        openReflection(in: app)
        let failed = editable("reflection-audience", in: app)
        let pendingAudience = "Keep my unsaved audience note"
        failed.tap(); failed.typeText(pendingAudience)
        XCTAssertEqual(failed.value as? String, pendingAudience)
        app.buttons["닫기"].tap()
        app.buttons["대화로 돌아가기"].tap()
        XCTAssertTrue(app.navigationBars["기기 기록"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["retryNotebookSave"].exists)
        // A real sheet gesture must not discard the only in-memory copy either.
        dragNotebookDown(app, phase: "unsaved")
        XCTAssertTrue(app.navigationBars["기기 기록"].exists)
        XCTAssertEqual(app.buttons["sendThought"].label, "기록만 저장")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label == %@", "생각 기록하기")).firstMatch.exists, "The save name must stay consistent while unsaved edits are protected.")
        app.buttons["localNotebookMenu"].tap(); app.buttons["전체 기록 내보내기"].tap()
        let closeShare = app.buttons.matching(NSPredicate(format: "label == %@ OR label == %@", "Close", "닫기")).firstMatch
        // The share sheet is drawn by a system service: on a hosted simulator its content and close button
        // came 4-8 s after the sheet (run 49571295752).
        XCTAssertTrue(closeShare.waitForExistence(timeout: 30))
        // One tap can leave the system share sheet open; tap again until it is really gone.
        for _ in 0..<3 where closeShare.exists {
            if closeShare.isHittable { closeShare.tap() }
            if closeShare.waitForNonExistence(timeout: 3) { break }
        }
        XCTAssertFalse(closeShare.exists, "The share sheet must be closed before the storage evidence is read.")
        XCTAssertTrue(evidence.waitForExistence(timeout: 5))
        let bytes = Data((evidence.value as? String ?? "").utf8)
        let storage = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        XCTAssertEqual(storage["blocked"] as? Bool, true)
        XCTAssertEqual(try XCTUnwrap(storage["disk_bytes"] as? String), try XCTUnwrap(beforeFailure["disk_bytes"] as? String))
        let disk = try XCTUnwrap(storage["disk"] as? [String: Any])
        let exported = try XCTUnwrap(storage["export"] as? [String: Any])
        let savedProject = try XCTUnwrap((disk["projects"] as? [[String: Any]])?.first)
        let exportedProject = try XCTUnwrap((exported["projects"] as? [[String: Any]])?.first)
        XCTAssertEqual((savedProject["reflection"] as? [String: String])?["observation"], "Two customers waited outside")
        XCTAssertEqual((savedProject["reflection"] as? [String: String])?["audience"] ?? "", "")
        XCTAssertEqual((exportedProject["reflection"] as? [String: String])?["audience"], pendingAudience)
        XCTAssertEqual(exportedProject["draft"] as? String, "Keep this unfinished thought")
        XCTAssertEqual((exportedProject["revisions"] as? [[String: Any]])?.count, 1)
        app.buttons["localNotebookMenu"].tap()
        let restoreWrites = app.buttons["restoreNotebookWrites"]
        XCTAssertTrue(restoreWrites.waitForExistence(timeout: 5)); restoreWrites.tap()
        app.buttons["대화로 돌아가기"].tap()
        XCTAssertTrue(app.staticTexts["firstQuestion"].waitForExistence(timeout: 5))
        let accountDraft = editable("sharedInput", in: app).value as? String ?? ""
        XCTAssertFalse(accountDraft.contains("Keep this unfinished thought"), "Returning must not copy private notebook text into the account conversation.")
        openNotebook(app)
        XCTAssertEqual(editable("thoughtInput", in: app).value as? String, "Keep this unfinished thought")
        app.terminate(); app.launch(); openNotebook(app)
        XCTAssertEqual(editable("thoughtInput", in: app).value as? String, "Keep this unfinished thought")
        openReflection(in: app)
        XCTAssertEqual(editable("reflection-observation", in: app).value as? String, "Two customers waited outside")
        XCTAssertEqual(editable("reflection-audience", in: app).value as? String, pendingAudience)
        app.buttons["닫기"].tap()
        XCTAssertEqual(app.buttons["sendThought"].label, "기록만 저장")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label == %@", "생각 기록하기")).firstMatch.exists, "The old VoiceOver name must stay absent after storage recovery and relaunch.")
        XCTAssertFalse(app.buttons["stopVoice"].exists)
        XCTAssertEqual(app.webViews.count, 0)
        let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "native-iphone-intent"; shot.lifetime = .keepAlways; add(shot)
        dragNotebookDown(app, phase: "saved")
        XCTAssertTrue(app.staticTexts["firstQuestion"].waitForExistence(timeout: 5), "A saved notebook must still support ordinary sheet dismissal.")
    }
}

/// Required user journeys. The external Service/browser/speech transports are
/// synthetic; account adoption, persistence, view actions and VoiceTurn are real.
/// These cases are never physical authentication or microphone evidence.
final class StudioJourneyTests: XCTestCase {
    @MainActor override func setUp() { super.setUp(); disableLockScreenPosterRedraw() }
    @MainActor private func launch(_ scenario: String, arguments: [String] = [], classQuestions: [String]? = nil) -> XCUIApplication {
        continueAfterFailure = false
        let app = studioApp()
        app.launchArguments = ["--native-journey"] + arguments
        app.launchEnvironment["HP_NATIVE_JOURNEY"] = scenario
        app.launchEnvironment["HP_NATIVE_JOURNEY_ID"] = UUID().uuidString
        if let classQuestions {
            app.launchEnvironment["HP_NATIVE_JOURNEY_CLASS_QUESTIONS"] = String(decoding: try! JSONEncoder().encode(classQuestions), as: UTF8.self)
        }
        app.launch()
        return app
    }
    @MainActor private func field(_ app: XCUIApplication) -> XCUIElement {
        let field = app.textFields["sharedInput"]
        let text = app.textViews["sharedInput"]
        if field.exists { return field }
        if text.exists { return text }
        if field.waitForExistence(timeout: 2) { return field }
        XCTAssertTrue(text.waitForExistence(timeout: 5), "The personal conversation must be usable without a desktop.")
        return text
    }
    /// True when the composer is empty. typeText returns before a slow host has applied every Delete, so one read
    /// right after it can still show the end of the old draft. The vertical TextField can change its element type
    /// when emptied, so each check resolves the live composer.
    @MainActor private func composerEmptied(_ app: XCUIApplication, timeout: TimeInterval = 15) -> Bool {
        let empty = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let textField = app.textFields["sharedInput"]
            let current = textField.exists ? textField : app.textViews["sharedInput"]
            guard current.exists, let value = current.value as? String else { return false }
            if value.isEmpty { return true }
            guard let placeholder = current.placeholderValue, !placeholder.isEmpty else { return false }
            return value == placeholder
        }, object: app)
        return XCTWaiter.wait(for: [empty], timeout: timeout) == .completed
    }
    @MainActor private func enabled(_ element: XCUIElement, timeout: TimeInterval = 10, app: XCUIApplication? = nil) {
        let exists = element.waitForExistence(timeout: timeout)
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: element)
        let result = exists ? XCTWaiter.wait(for: [expectation], timeout: timeout) : .timedOut
        if !exists || result != .completed {
            // Keep the failed wait authoritative. One failure-time snapshot
            // distinguishes an actually disabled control from an unresolved
            // accessibility query without retrying the user's action.
            let details: String
            do {
                let snapshot = try element.snapshot()
                details = "exists=\(exists); wait=\(result.rawValue); enabled=\(snapshot.isEnabled); frame=\(snapshot.frame); identifier=\(snapshot.identifier)"
            } catch { details = "exists=\(exists); wait=\(result.rawValue); snapshot unavailable: \(error)" }
            let observation = XCTAttachment(string: details)
            observation.name = "enabled-wait-failure"; observation.lifetime = .keepAlways; add(observation)
            if let app {
                let screenshot = XCTAttachment(screenshot: app.screenshot())
                screenshot.name = "enabled-wait-failure-screen"; screenshot.lifetime = .keepAlways; add(screenshot)
            }
        }
        XCTAssertTrue(exists)
        XCTAssertEqual(result, .completed)
    }
    @MainActor private func tapComposerTargetOnce(_ id: String, app: XCUIApplication) {
        let button = app.buttons[id]
        enabled(button, app: app)
        // One snapshot for frame and enabled state, and one read each for
        // hittability and the window. Each live query took 2-30 s on hosted
        // runners in run 44860149508; fewer queries reduce that cost (#4432).
        let snapshot: XCUIElementSnapshot
        do { snapshot = try button.snapshot() } catch {
            XCTFail("\(id) passed its enabled wait but no snapshot was available: \(error)"); return
        }
        let frame = snapshot.frame, hittable = button.isHittable, window = app.frame
        let point = button.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.15))
        let observation = XCTAttachment(string: "id=\(id); frame=\(frame); enabled=\(snapshot.isEnabled); hittable=\(hittable); tap=\(point.screenPoint); window=\(window)")
        observation.name = id + "-single-edge-tap"; observation.lifetime = .keepAlways; add(observation)
        XCTAssertGreaterThanOrEqual(frame.width, 44)
        XCTAssertGreaterThanOrEqual(frame.height, 44)
        XCTAssertTrue(window.contains(frame), "The complete composer target must stay inside the app window.")
        XCTAssertTrue(hittable, "\(id) must be hittable; frame=\(frame); window=\(window)")
        // One real touch in the padded corner, outside the icon or text glyph.
        // The caller must still prove its original draft/reply/continuation result.
        point.tap()
    }
    @MainActor private func valueContains(_ element: XCUIElement, _ text: String) {
        let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value CONTAINS %@", text), object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [expectation], timeout: 10), .completed)
    }
    @MainActor private func signIn(_ app: XCUIApplication) {
        tapComposerTargetOnce("linkDesktop", app: app)
        // One app snapshot per evaluation instead of separate live queries.
        // The timeouts are the former ones: 7 s for the input (field()'s 2 + 5)
        // and 5 s for the opening reflection.
        var latest: XCUIElementSnapshot?
        func has(_ root: XCUIElementSnapshot, _ id: String, _ types: [XCUIElement.ElementType]) -> Bool {
            !snapshotNodes(root) { $0.identifier == id && types.contains($0.elementType) }.isEmpty
        }
        let input = waitForSnapshot(app, timeout: 7) { root in latest = root; return has(root, "sharedInput", [.textField, .textView]) }
        XCTAssertTrue(input, "The personal conversation must be usable without a desktop.")
        let opening = waitForSnapshot(app, timeout: 5) { root in latest = root; return has(root, "reflectionOpening", [.staticText]) }
        let trace = !input || !opening ? waitFailureEvidence(app, "sign-in-wait-failure") : nil
        XCTAssertTrue(opening, Self.openingFailure(trace: trace))
        XCTAssertFalse(latest.map { has($0, "accountCancel", [.button]) } ?? true, "Successful account adoption must finish the login state.")
    }
    /// Diagnostics only, after a wait has already failed: the screen and the
    /// full live trace, as "<name>-screen" and "<name>-full-trace". Snapshot
    /// values stop at about 512 characters and hid `paths` (whether POST
    /// /v1/auth/native/start was sent) in run 44866066162 (#4432). No wait,
    /// retry or assertion is added.
    /// Returns the trace text it attached.
    @discardableResult @MainActor private func waitFailureEvidence(_ app: XCUIApplication, _ name: String) -> String {
        let screen = XCTAttachment(screenshot: app.screenshot())
        screen.name = name + "-screen"; screen.lifetime = .keepAlways; add(screen)
        let node = app.descendants(matching: .any).matching(identifier: "nativeJourneyTrace").firstMatch
        let text = node.exists ? (node.value as? String ?? "trace value is not a string") : "trace element absent"
        let trace = XCTAttachment(string: text)
        trace.name = name + "-full-trace"; trace.lifetime = .keepAlways; add(trace)
        return text
    }
    /// The failure message when reflectionOpening did not appear (#4432). Runs 45780219172 and
    /// 45853481934: the app's own "signedIn" mark came 0.4 s and 4.6 s after the tap, but the
    /// screen and accessibility tree exposed the opening only after the 5 s wait. The message
    /// names which side failed. The wait, its 5 s and the failure itself do not change.
    nonisolated static func openingFailure(trace: String?) -> String {
        guard let data = trace?.data(using: .utf8),
              let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return "reflectionOpening did not appear after sign-in; sign-in state unknown: the trace was not readable (\(trace ?? "no trace"))."
        }
        let marks = (object["sign_in_timing"] as? [String: Any])?["marks"] as? String ?? ""
        if let signedIn = marks.split(separator: " ").first(where: { $0.hasPrefix("signedIn+") }) {
            return "app signed in at +\(signedIn.dropFirst("signedIn+".count)) ms; UI did not expose reflectionOpening within 5 s (marks: \(marks))."
        }
        return "app did not sign in; reflectionOpening did not appear (marks: \(marks.isEmpty ? "none" : marks))."
    }
    /// All nodes of one accessibility snapshot that satisfy `match`.
    @MainActor private func snapshotNodes(_ root: XCUIElementSnapshot, _ match: (XCUIElementSnapshot) -> Bool) -> [XCUIElementSnapshot] {
        var found: [XCUIElementSnapshot] = [], pending = [root]
        while let item = pending.popLast() {
            if match(item) { found.append(item) }
            pending.append(contentsOf: item.children.reversed())
        }
        return found
    }
    /// Polls one whole-app snapshot per evaluation until `condition` holds.
    /// The timeout is the caller's existing one; only the evaluation cost changes.
    @MainActor private func waitForSnapshot(_ app: XCUIApplication, timeout: TimeInterval, _ condition: (XCUIElementSnapshot) -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if let root = try? app.snapshot(), condition(root) { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        } while Date() < deadline
        return false
    }
    /// One round trip for a diagnostic row: identity, frame and value together.
    /// `diagnostic()` plus `.value` issued four live queries per read.
    @MainActor private func diagnosticSnapshot(_ id: String, in app: XCUIApplication, timeout: TimeInterval = 5) -> XCUIElementSnapshot? {
        let element = app.descendants(matching: .any).matching(identifier: id).firstMatch
        let deadline = Date().addingTimeInterval(timeout)
        repeat {
            if let snapshot = try? element.snapshot() { return snapshot }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        } while Date() < deadline
        return nil
    }
    @MainActor private func diagnosticValue(_ id: String, in app: XCUIApplication) -> String? {
        let snapshot = diagnosticSnapshot(id, in: app)
        XCTAssertNotNil(snapshot, "Diagnostic \(id) must exist.")
        guard let snapshot else { return nil }
        XCTAssertLessThanOrEqual(snapshot.frame.width, 2, "Diagnostics must not occupy transcript layout.")
        XCTAssertLessThanOrEqual(snapshot.frame.height, 2)
        // The value is read live. XCUIElementSnapshot truncates values to about
        // 512 characters, which cut the trace JSON in run 44857710643 (#4432).
        let value = app.descendants(matching: .any).matching(identifier: id).firstMatch.value as? String
        XCTAssertNotNil(value, "Diagnostic \(id) must expose a string value.")
        return value
    }
    /// The model's sync-progress state (`nativeJourneySyncProgress`). The conversation has drawn no
    /// progress since #4384 removed `sharedSyncing`, so queries for that identifier always passed.
    /// `settingsSyncing` and `retryConversationSync` both read this state.
    @MainActor private func syncProgressHidden(_ app: XCUIApplication, timeout: TimeInterval) -> Bool {
        let node = diagnostic("nativeJourneySyncProgress", in: app)
        let hidden = XCTNSPredicateExpectation(predicate: NSPredicate { object, _ in
            (object as? XCUIElement)?.value as? String == "hidden"
        }, object: node)
        return XCTWaiter.wait(for: [hidden], timeout: timeout) == .completed
    }
    /// The only progress that reads "대화 확인 중" is in Settings. With Settings closed, none may show.
    @MainActor private func conversationProgressCount(_ app: XCUIApplication) -> Int {
        app.activityIndicators.matching(NSPredicate(format: "label == %@", "대화 확인 중")).count
    }
    @MainActor private func diagnostic(_ id: String, in app: XCUIApplication) -> XCUIElement {
        let element = app.descendants(matching: .any).matching(identifier: id).firstMatch
        XCTAssertTrue(element.exists || element.waitForExistence(timeout: 5))
        XCTAssertLessThanOrEqual(element.frame.width, 2, "Diagnostics must not occupy transcript layout.")
        XCTAssertLessThanOrEqual(element.frame.height, 2)
        return element
    }
    @MainActor private func readinessFailure(_ name: String, app: XCUIApplication, queries: [(String, XCUIElement)]) {
        // Preserve the screen before diagnostics. One AX snapshot supplies all
        // fields; repeated live queries can consume the entire test allowance
        // after the original readiness wait has already failed.
        let screenshot = XCTAttachment(screenshot: app.screenshot())
        screenshot.name = name + "-screen"; screenshot.lifetime = .keepAlways; add(screenshot)
        var observations = ["failed queries: " + queries.map { $0.0 }.joined(separator: ", ")]
        var rawTrace = "trace absent from failure snapshot"
        do {
            let snapshot = try app.snapshot()
            var remaining = 2000
            func collect(_ item: XCUIElementSnapshot, depth: Int) {
                guard remaining > 0 else { return }; remaining -= 1
                observations.append("depth=\(depth); type=\(item.elementType.rawValue); id=\(item.identifier); frame=\(item.frame); enabled=\(item.isEnabled); label=\(item.label); value=\(String(describing: item.value))")
                if item.identifier == "nativeJourneyTrace" { rawTrace = item.value as? String ?? "trace value absent" }
                for child in item.children { collect(child, depth: depth + 1) }
            }
            collect(snapshot, depth: 0)
            if remaining == 0 { observations.append("snapshot truncated after 2000 nodes") }
        } catch { observations.append("single AX snapshot unavailable: \(error)") }
        let hierarchy = XCTAttachment(string: observations.joined(separator: "\n"))
        hierarchy.name = name + "-single-snapshot"; hierarchy.lifetime = .keepAlways; add(hierarchy)
        let trace = XCTAttachment(string: rawTrace); trace.name = name + "-synthetic-trace"; trace.lifetime = .keepAlways; add(trace)
    }
    @MainActor private func trace(_ app: XCUIApplication) throws -> [String: Any] {
        let value = try XCTUnwrap(diagnosticValue("nativeJourneyTrace", in: app))
        let data = try XCTUnwrap(value.data(using: .utf8))
        let result = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(result["physical_device"] as? String, "NOT_RUN")
        XCTAssertEqual(result["live_asr"] as? String, "NOT_RUN")
        XCTAssertEqual(result["desktop_requests"] as? Int, 0, "Personal questions must not dispatch desktop work.")
        return result
    }
    @MainActor private func answer(_ app: XCUIApplication) {
        let appeared = app.staticTexts["sharedReply"].firstMatch.waitForExistence(timeout: 10)
        if !appeared {
            // Preserve the first failed observation before XCTest stops the case.
            // No second tap, longer answer timeout or alternate success oracle.
            let traceElement = app.descendants(matching: .any).matching(identifier: "nativeJourneyTrace").firstMatch
            let observation = traceElement.exists ? (traceElement.value as? String ?? "native journey trace value absent") : "native journey trace absent"
            print("HP_NATIVE_JOURNEY_ANSWER_MISSING " + observation)
            let trace = XCTAttachment(string: observation); trace.name = "answer-missing-synthetic-trace"; trace.lifetime = .keepAlways; add(trace)
            let hierarchy = XCTAttachment(string: app.debugDescription); hierarchy.name = "answer-missing-hierarchy"; hierarchy.lifetime = .keepAlways; add(hierarchy)
            let screenshot = XCTAttachment(screenshot: app.screenshot()); screenshot.name = "answer-missing-screen"; screenshot.lifetime = .keepAlways; add(screenshot)
        }
        XCTAssertTrue(appeared, "A send action needs a visible answer or an actionable failure, not just a cleared composer.")
        XCTAssertEqual(app.staticTexts["sharedReply"].firstMatch.label, "HP Studio의 답변. What small change would make tomorrow better?")
    }
    @MainActor private func evidence(_ name: String, app: XCUIApplication, capturedTrace: [String: Any]? = nil) throws {
        let screenshot = XCTAttachment(screenshot: app.screenshot()); screenshot.name = name; screenshot.lifetime = .keepAlways; add(screenshot)
        // Reuse the observation already asserted at the end of a journey. A
        // second accessibility traversal can consume the remaining test budget
        // while collecting evidence, without observing another product action.
        let observed: [String: Any]
        if let capturedTrace { observed = capturedTrace } else { observed = try trace(app) }
        let observation = XCTAttachment(string: String(data: try JSONSerialization.data(withJSONObject: observed, options: [.sortedKeys]), encoding: .utf8)!)
        observation.name = name + "-synthetic-trace"; observation.lifetime = .keepAlways; add(observation)
    }
    /// Everything that can be pressed on the start page and in a conversation is at least 44 pt high and wide.
    /// Every button in view can be hit with a finger: 44 pt, with a hair of room for the arithmetic of the screen.
    @MainActor private func buttonsAreLargeEnough(_ screen: String, _ app: XCUIApplication) throws {
        let bounds = app.windows.firstMatch.frame
        let buttons = snapshotNodes(try app.snapshot()) { $0.elementType == .button && !$0.frame.isEmpty && bounds.contains(CGPoint(x: $0.frame.midX, y: $0.frame.midY)) }
        XCTAssertGreaterThanOrEqual(buttons.count, 4, "\(screen): the buttons of the screen were not found")
        let small = buttons.filter { $0.frame.width < 43.9 || $0.frame.height < 43.9 }.map { "\($0.identifier) \($0.label) \($0.frame)" }
        XCTAssertEqual(small, [], "\(screen): too small to press")
    }
    @MainActor func testOrdinaryAccountDoesNotShowMemberApprovalEntry() throws {
        let app = launch("first-answer"); signIn(app)
        let observed = app.descendants(matching: .any).matching(identifier: "nativeJourneyTrace").firstMatch
        expectation(for: NSPredicate(format: "value CONTAINS %@", "approval-inbox"), evaluatedWith: observed)
        waitForExpectations(timeout: 10)
        let paths = try XCTUnwrap(trace(app)["paths"] as? [String])
        XCTAssertEqual(paths.filter { $0 == "GET /v1/me/approval-inbox" }.count, 1)
        XCTAssertFalse(paths.contains { $0.contains("/decisions") })
        app.buttons["conversationSettings"].tap()
        XCTAssertFalse(app.buttons["memberApprovalInbox"].exists)
    }
    @MainActor func testSystemApprovalPushOpensMatchingReadOnlyCard() throws {
        guard ProcessInfo.processInfo.environment["HP_APPROVAL_PUSH_SIMULATOR"] == "1" ||
            ProcessInfo.processInfo.environment["TEST_RUNNER_HP_APPROVAL_PUSH_SIMULATOR"] == "1" else {
            throw XCTSkip("Run with verify-approval-push-simulator.py to inject an OS notification.")
        }
        let id = "SMK-11111111-1111-4111-8111-111111111111"
        let title = "테스트 · 승인 푸시"
        let app = launch("approval-push-test")
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let authorize = app.buttons["approvalPushFixtureAuthorize"]
        XCTAssertTrue(authorize.waitForExistence(timeout: 5))
        authorize.tap()
        let allow = springboard.alerts.buttons["Allow"]
        // The notification daemon may begin handling authorization late on a fresh simulator.
        XCTAssertTrue(allow.waitForExistence(timeout: 75), springboard.debugDescription)
        allow.tap()
        signIn(app)
        let register = app.buttons["approvalPushFixtureRegister"]
        XCTAssertTrue(register.waitForExistence(timeout: 5))
        register.tap()
        let registered = XCTNSPredicateExpectation(predicate: NSPredicate(
            format: "value CONTAINS %@", "push-devices"
        ), object: diagnostic("nativeJourneyTrace", in: app))
        let readiness = XCTWaiter.wait(for: [registered], timeout: 10)
        let diagnostics = try trace(app)
        let before = try XCTUnwrap(diagnostics["paths"] as? [String])
        XCTAssertEqual(readiness, .completed, before.joined(separator: "\n"))
        XCTAssertEqual(before.filter { $0.hasPrefix("PUT /v1/me/push-devices/") }.count, 1)
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
        let directory = URL.documentsDirectory
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data("ready".utf8).write(to: directory.appendingPathComponent("approval-push-ready"), options: .atomic)
        let alert = springboard.staticTexts[title].firstMatch
        // Stay on Home so a delayed hosted push still arrives as a tappable banner.
        XCTAssertTrue(alert.waitForExistence(timeout: 135), springboard.debugDescription)
        let received = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        received.name = "approval-push-system-notification"; received.lifetime = .keepAlways; add(received)
        alert.tap()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 20), "Tapping the iOS banner must foreground Studio.")
        let focus = app.staticTexts["approvalFromPush-" + id]
        XCTAssertTrue(focus.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertFalse(app.staticTexts["approvalChangeSummary-member-card"].exists)
        XCTAssertEqual(app.staticTexts["approvalChangeSummary-" + id].label, title)
        XCTAssertTrue(app.staticTexts["approvalPushTestReadOnly-" + id].exists)
        for action in ["approvalApprove-", "approvalHold-", "approvalQuestion-"] {
            XCTAssertFalse(app.buttons[action + id].exists, "The read-only card must hide " + action)
        }
        for label in ["승인", "보류", "설명 요청"] {
            XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label == %@", label)).firstMatch.exists)
        }
        let head = app.staticTexts["approvalExactHead-" + id]
        XCTAssertTrue(head.waitForExistence(timeout: 5))
        XCTAssertEqual(head.label, String(repeating: "a", count: 40))
        let detail = XCTAttachment(screenshot: app.screenshot())
        detail.name = "approval-push-matching-read-only-detail"; detail.lifetime = .keepAlways; add(detail)
        app.buttons["닫기"].tap()
        let paths = try XCTUnwrap(trace(app)["paths"] as? [String])
        XCTAssertEqual(paths.filter { $0.hasPrefix("POST /v1/me/push-devices/") && $0.hasSuffix("/opened") }.count, 1)
        XCTAssertFalse(paths.contains { $0.hasSuffix("/decisions") })
    }
    @MainActor func testMemberInboxKeepsDraftAndReconcilesUncertainChoiceWithoutResend() throws {
        let app = launch("member-inbox"); signIn(app)
        let draft = field(app); draft.tap(); draft.typeText("Keep my question draft")
        app.buttons["conversationSettings"].tap(); enabled(app.buttons["memberApprovalInbox"]); app.buttons["memberApprovalInbox"].tap()
        let summary = app.staticTexts["approvalChangeSummary-member-card"]
        XCTAssertTrue(summary.waitForExistence(timeout: 5)); XCTAssertTrue(summary.isHittable)
        XCTAssertEqual(summary.label, "Small synthetic change")
        XCTAssertFalse(app.staticTexts["Fixture evidence only"].exists, "evidence stays collapsed before the choice")
        for identifier in ["approvalApprove-member-card", "approvalHold-member-card", "approvalQuestion-member-card"] {
            let choice = app.buttons[identifier]; enabled(choice)
            XCTAssertTrue(choice.isHittable)
            XCTAssertGreaterThanOrEqual(choice.frame.height, 44)
            XCTAssertGreaterThanOrEqual(choice.frame.minY, summary.frame.maxY)
            XCTAssertLessThanOrEqual(choice.frame.maxY, app.frame.maxY, "choices must be visible without scrolling through technical evidence")
        }
        let disclosure = app.buttons["approvalEvidence-member-card"]
        XCTAssertTrue(disclosure.isHittable); disclosure.tap()
        // SwiftUI propagates the DisclosureGroup identifier to its expanded rows.
        // Match the exact visible revision inside this card, not a child ID that
        // the actual accessibility hierarchy replaces with the group ID.
        let expectedHead = String(repeating: "a", count: 40)
        let exactHead = app.staticTexts.matching(identifier: "approvalEvidence-member-card")
            .matching(NSPredicate(format: "label == %@", expectedHead)).firstMatch
        XCTAssertTrue(exactHead.waitForExistence(timeout: 5))
        XCTAssertEqual(exactHead.label, expectedHead)
        XCTAssertTrue(exactHead.isHittable, "The complete revision must be visible in this card's expanded evidence.")
        disclosure.tap()
        let beforeChoice = try XCTUnwrap(trace(app)["paths"] as? [String])
        XCTAssertFalse(beforeChoice.contains { $0.contains("/decisions") })
        let approve = app.buttons["approvalApprove-member-card"]; enabled(approve); approve.tap()
        let status = app.staticTexts["approvalInboxStatus"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        let uncertain = NSPredicate(format: "label CONTAINS %@", "자동으로 다시 보내지 않아요")
        expectation(for: uncertain, evaluatedWith: status); waitForExpectations(timeout: 10)
        app.buttons["닫기"].tap(); valueContains(field(app), "Keep my question draft")
        app.terminate(); app.launch(); _ = field(app)
        app.buttons["conversationSettings"].tap(); enabled(app.buttons["memberApprovalInbox"]); app.buttons["memberApprovalInbox"].tap()
        let cardStatus = app.staticTexts["approvalStatus-member-card"]
        XCTAssertTrue(cardStatus.waitForExistence(timeout: 10)); XCTAssertTrue(cardStatus.label.contains("처리 대기"))
        XCTAssertFalse(app.buttons["approvalApprove-member-card"].isEnabled)
        XCTAssertFalse(app.staticTexts["GitHub 승인 반영됨"].exists)
        app.buttons["닫기"].tap(); valueContains(field(app), "Keep my question draft")
        let finalTrace = try trace(app)
        let paths = try XCTUnwrap(finalTrace["paths"] as? [String])
        XCTAssertEqual(paths.filter { $0 == "POST /v1/me/approval-inbox/member-card/decisions" }.count, 1)
        XCTAssertTrue(paths.contains("GET /v1/me/approval-inbox/member-card"))
        try evidence("member-inbox-uncertain-choice", app: app, capturedTrace: finalTrace)
    }
    // TC-0704
    @MainActor func testEmptyStartClassChipsFillDraftWithoutSending() throws {
        let capability = "Studio로 무엇을 할 수 있나요"
        let question = "분수는 왜 필요한가요?"
        let second = "분수를 어떻게 더하나요?"
        let app = launch("first-answer", classQuestions: [question, second])
        let row = app.scrollViews["emptyStartQuestions"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertEqual(row.buttons.count, 2)
        XCTAssertEqual(row.buttons["emptyStartQuestion0"].label, capability)
        XCTAssertEqual(row.buttons["emptyStartQuestion1"].label, question)
        XCTAssertTrue(field(app).isHittable, "The empty start includes the composer.")
        app.terminate(); app.launch() // Same namespace and saved first-presentation state.
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertEqual(row.buttons.count, 2)
        let firstChip = row.buttons["emptyStartQuestion0"]
        let secondChip = row.buttons["emptyStartQuestion1"]
        XCTAssertEqual(firstChip.label, question)
        XCTAssertEqual(secondChip.label, second)
        XCTAssertLessThanOrEqual(firstChip.frame.maxY, field(app).frame.minY)
        XCTAssertLessThanOrEqual(secondChip.frame.maxY, field(app).frame.minY)
        // SwiftUI may expose a button's Text only as its label. Any separate
        // text must still be a question, never an additional explanation card.
        XCTAssertEqual(row.staticTexts.allElementsBoundByIndex.map(\.label).filter { ![question, second].contains($0) }, [])
        firstChip.tap()
        XCTAssertEqual(field(app).value as? String, question)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [])
        XCTAssertFalse(row.exists, "Chips must not overwrite an existing draft.")
        let input = field(app)
        input.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: question.count))
        XCTAssertTrue(composerEmptied(app), "The draft must be empty before the chips can return.")
        app.buttons["conversationSettings"].tap()
        app.buttons["닫기"].tap()
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()
        secondChip.tap()
        XCTAssertEqual(field(app).value as? String, second)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [])
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0)
        signIn(app)
        XCTAssertEqual(field(app).value as? String, second)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [])
        app.terminate(); app.launch()
        XCTAssertEqual(field(app).value as? String, second)
        XCTAssertFalse(row.exists)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [])
        tapComposerTargetOnce("sharedSend", app: app); answer(app)
        let sent = try trace(app)
        XCTAssertEqual(sent["accepted_turns"] as? Int, 1)
        XCTAssertEqual(sent["submitted_texts"] as? [String], [second])
        XCTAssertEqual((sent["paths"] as? [String] ?? []).filter { $0 == "POST /v1/me/reflection/turns" }.count, 1)
        XCTAssertFalse(row.exists)
        app.terminate(); app.launch()
        answer(app)
        XCTAssertFalse(row.exists, "Existing history never shows empty-start class chips.")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1)
        try evidence("journey-empty-start-class-chips", app: app)
        app.terminate()
        let noClass = launch("first-answer")
        let fallback = noClass.scrollViews["emptyStartQuestions"]
        XCTAssertTrue(fallback.waitForExistence(timeout: 5))
        XCTAssertEqual(fallback.buttons.count, 2)
        XCTAssertEqual(fallback.buttons["emptyStartQuestion0"].label, capability)
        XCTAssertEqual(fallback.buttons["emptyStartQuestion1"].label, "오늘 배운 내용을 정리해 주세요")
        XCTAssertLessThanOrEqual(fallback.frame.maxY, field(noClass).frame.minY)
        XCTAssertEqual(try trace(noClass)["submitted_texts"] as? [String], [])
    }
    @MainActor func testFirstInstallSignInToFirstAnswerWithoutDesktop() throws {
        let app = launch("first-answer")
        let input = field(app); input.tap(); input.typeText("I want to make time for learning")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0)
        XCTAssertTrue((try trace(app)["paths"] as? [String] ?? []).isEmpty, "Writing before login must stay local.")
        try evidence("journey-first-thought-before-login", app: app)
        signIn(app)
        XCTAssertEqual(field(app).value as? String, "I want to make time for learning")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0, "Account adoption must not send the preserved draft.")
        // The padded Send label must deliver the same single request as its center.
        tapComposerTargetOnce("sharedSend", app: app); answer(app)
        let result = try trace(app)
        let paths = try XCTUnwrap(result["paths"] as? [String])
        for route in ["POST /v1/auth/native/start", "POST /v1/auth/native/exchange", "GET /v1/me", "POST /v1/me/reflection/turns"] { XCTAssertTrue(paths.contains(route), route) }
        XCTAssertEqual(paths.filter { $0 == "POST /v1/me/reflection/turns" }.count, 1, "One real Send tap must dispatch exactly one request.")
        XCTAssertFalse(paths.contains(where: { $0.contains("/auth/device/") }), "The same phone must not poll a pairing-code flow.")
        XCTAssertEqual(result["browser_callbacks"] as? Int, 1)
        XCTAssertEqual(result["accepted_turns"] as? Int, 1)
        XCTAssertEqual(result["submitted_texts"] as? [String], ["I want to make time for learning"])
        try evidence("journey-first-answer", app: app)
    }
    // TC-0571
    // TC-1012
    // TC-1043
    // TC-1044
    @MainActor func testInlineQuestionCardInConversation() throws {
        let app = launch("inline-question")
        tapComposerTargetOnce("linkDesktop", app: app)
        let timeline = app.scrollViews["conversationTimeline"]
        XCTAssertTrue(timeline.waitForExistence(timeout: 10))
        XCTAssertTrue(timeline.staticTexts["sharedReply"].waitForExistence(timeout: 10))
        let card = timeline.otherElements["conversation-server-card"]
        // The first card arrives below the last message with no sheet and the Service's own copy.
        enabled(app.buttons["questionFixtureArrive"]); app.buttons["questionFixtureArrive"].tap()
        XCTAssertTrue(card.waitForExistence(timeout: 10), "The question card must be drawn in the conversation list.")
        XCTAssertFalse(app.navigationBars["도착한 질문"].exists, "The card must not open a sheet.")
        XCTAssertEqual(timeline.otherElements.matching(identifier: "conversation-server-card").count, 1)
        XCTAssertEqual(timeline.staticTexts["sharedReply"].label, "HP Studio의 답변. 두 번째 말")
        XCTAssertEqual(app.staticTexts["accountQuestionPrompt"].label, "다음에는 무엇을 해 볼까요?")
        XCTAssertEqual(app.staticTexts["questionOwnWords-0"].label, "“작게 시작하고 싶어요”")
        XCTAssertGreaterThanOrEqual(card.frame.minY, timeline.staticTexts["sharedReply"].frame.maxY)
        // One choice answers it and becomes the person's bubble in the card's place.
        enabled(app.buttons["questionChoice-small"]); app.buttons["questionChoice-small"].tap()
        let bubble = timeline.staticTexts["questionAnswer-q1"]
        XCTAssertTrue(bubble.waitForExistence(timeout: 10))
        XCTAssertEqual(bubble.label, "내 메시지. 작게 해 보기")
        XCTAssertFalse(card.exists)
        // A second card's skip link does the same.
        enabled(app.buttons["questionFixtureArrive"]); app.buttons["questionFixtureArrive"].tap()
        XCTAssertTrue(card.waitForExistence(timeout: 10))
        XCTAssertFalse(app.navigationBars["도착한 질문"].exists)
        XCTAssertEqual(app.staticTexts["questionOwnWords-0"].label, "“작게 시작하고 싶어요”")
        XCTAssertTrue(app.buttons["questionAction-save"].exists)
        // Revise and example are offered, but wait for a choice or words before they can be used.
        for id in ["questionAction-revise", "questionAction-example"] {
            XCTAssertTrue(app.buttons[id].exists, id)
            XCTAssertFalse(app.buttons[id].isEnabled, id + " needs an answer first")
        }
        XCTAssertEqual(app.buttons["questionAction-revise"].label, "수정하기")
        XCTAssertEqual(app.buttons["questionAction-example"].label, "예시 보기")
        let cardShot = XCTAttachment(screenshot: app.screenshot()); cardShot.name = "inline-question-card-iphone"; cardShot.lifetime = .keepAlways; add(cardShot)
        func sentActions() throws -> [String] {
            let text = diagnostic("inlineQuestionTrace", in: app).value as? String ?? "{}"
            let object = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
            return object?["sent_actions"] as? [String] ?? []
        }
        // The first card's tap was the only request so far (a tap card has no action id).
        XCTAssertEqual(try sentActions(), ["answer"], "Disabled buttons send nothing.")
        // Picking a choice only checks it: both buttons turn on and nothing is sent.
        enabled(app.buttons["questionChoice-small"]); app.buttons["questionChoice-small"].tap()
        for id in ["questionAction-revise", "questionAction-example"] {
            XCTAssertTrue(app.buttons[id].waitForExistence(timeout: 5), id)
            XCTAssertTrue(app.buttons[id].isEnabled, id + " turns on once a choice is picked")
        }
        XCTAssertTrue(card.exists, "A pick card stays after the choice is picked.")
        XCTAssertEqual(try sentActions(), ["answer"])
        // 수정하기 sends its own action id and the card becomes the person's bubble.
        app.buttons["questionAction-revise"].tap()
        let revised = timeline.staticTexts["questionAnswer-q2"]
        if !revised.waitForExistence(timeout: 10) { timeline.swipeUp() }
        XCTAssertTrue(revised.waitForExistence(timeout: 5), "수정하기 must leave a user bubble.")
        XCTAssertFalse(card.exists)
        XCTAssertEqual(try sentActions(), ["answer", "revise"])
        // An answered card cannot be answered again, so 예시 보기 is tapped on a new card.
        enabled(app.buttons["questionFixtureArrive"]); app.buttons["questionFixtureArrive"].tap()
        XCTAssertTrue(card.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["questionAction-example"].isEnabled)
        enabled(app.buttons["questionChoice-small"]); app.buttons["questionChoice-small"].tap()
        XCTAssertTrue(app.buttons["questionAction-example"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["questionAction-example"].isEnabled)
        app.buttons["questionAction-example"].tap()
        let example = timeline.staticTexts["questionAnswer-q3"]
        if !example.waitForExistence(timeout: 10) { timeline.swipeUp() }
        XCTAssertTrue(example.waitForExistence(timeout: 5), "예시 보기 must leave a user bubble.")
        XCTAssertFalse(card.exists)
        XCTAssertEqual(try sentActions(), ["answer", "revise", "example"])
        enabled(app.buttons["questionFixtureArrive"]); app.buttons["questionFixtureArrive"].tap()
        XCTAssertTrue(card.waitForExistence(timeout: 10))
        enabled(app.buttons["questionSkip"]); app.buttons["questionSkip"].tap()
        let skipped = timeline.staticTexts["questionAnswer-q4"]
        if !skipped.waitForExistence(timeout: 10) { timeline.swipeUp() }
        let trace = diagnostic("inlineQuestionTrace", in: app).value as? String ?? "no trace"
        XCTAssertTrue(skipped.waitForExistence(timeout: 5), "The skip must leave a user bubble. card=\(card.exists) error=\(app.staticTexts["inlineQuestionError"].exists) trace=\(trace) tree=\(app.debugDescription.prefix(3000))")
        XCTAssertEqual(skipped.label, "내 메시지. 이번에는 넘기기")
        XCTAssertFalse(card.exists)
        XCTAssertTrue(bubble.exists)
        // Without answering, the composer is still usable.
        let input = field(app)
        XCTAssertTrue(input.isEnabled)
        input.tap(); input.typeText("계속 쓸게요")
        XCTAssertEqual(input.value as? String, "계속 쓸게요")
        XCTAssertTrue(app.buttons["sharedSend"].isEnabled)
        app.terminate()
        // Without any message the page starts at its opening question. A card longer than the screen must still be followed to its end.
        let first = launch("inline-question", arguments: ["--journey-without-messages", "--journey-reduce-motion", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        tapComposerTargetOnce("linkDesktop", app: first)
        XCTAssertTrue(first.staticTexts["reflectionOpening"].waitForExistence(timeout: 10))
        XCTAssertFalse(first.staticTexts["sharedReply"].exists)
        enabled(first.buttons["questionFixtureArrive"]); first.buttons["questionFixtureArrive"].tap()
        // Before the first message only this entry and a notification look for a card.
        enabled(first.buttons["accountQuestionsEntry"]); first.buttons["accountQuestionsEntry"].tap()
        let skip = first.buttons["questionSkip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 10), "The end of the card must be drawn.")
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: skip)
        XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 5), .completed, "The end of the card must be in view above the message box.")
        XCTAssertLessThanOrEqual(skip.frame.maxY, field(first).frame.minY)
        XCTAssertFalse(first.scrollViews["emptyStartQuestions"].exists, "At this size the starter choices would push the card out of view.")
        let firstShot = XCTAttachment(screenshot: first.screenshot()); firstShot.name = "inline-question-card-without-messages"; firstShot.lifetime = .keepAlways; add(firstShot)
    }
    // TC-1092
    @MainActor func testObservationImportWithoutUploadServiceKeepsMaterialOnDeviceAndCancelKeepsDraft() throws {
        let app = launch("observation-import")
        let signIn = app.buttons["linkDesktop"]
        enabled(signIn); signIn.tap()
        // The message box moves when sign-in ends; a tap aimed at its old place lands on an answer choice.
        let entry = app.buttons["observationImportEntry"]
        XCTAssertTrue(entry.waitForExistence(timeout: 10))
        let input = field(app)
        input.tap(); input.typeText("삼각형 넓이")
        // On a slow machine the last letters arrive after typeText has returned.
        valueContains(input, "삼각형 넓이")
        let draftBefore = input.value as? String
        XCTAssertTrue(draftBefore?.hasSuffix("삼각형 넓이") == true)
        enabled(entry); entry.tap()
        XCTAssertTrue(app.navigationBars["관찰 가져오기"].waitForExistence(timeout: 10))
        // Nothing is chosen on its own, and this build has no upload service: no send control at all.
        XCTAssertFalse(app.buttons["observationSend"].exists)
        XCTAssertFalse(app.descendants(matching: .any)["observationPreview-original"].firstMatch.exists)
        let project = app.buttons["observationProject-P1"]
        enabled(project); project.tap()
        let material = app.buttons["observationMaterial-M2"]
        enabled(material); material.tap()
        XCTAssertFalse(app.buttons["observationSend"].exists)
        // The material stays on this device; nothing says it was or will be sent.
        let notice = app.descendants(matching: .any)["observationLocalNotice"].firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 5))
        XCTAssertEqual(notice.label, "고른 자료는 이 기기에 남아 있어요.")
        XCTAssertFalse(app.descendants(matching: .any)["observationPending"].firstMatch.exists)
        XCTAssertFalse(app.descendants(matching: .any)["observationWaiting"].firstMatch.exists)
        // Layers come from the picked file; missing extracted text and AI interpretation read as not available.
        let original = app.descendants(matching: .any)["observationPreview-original"].firstMatch
        let extracted = app.descendants(matching: .any)["observationPreview-extracted"].firstMatch
        let ai = app.descendants(matching: .any)["observationPreview-ai"].firstMatch
        XCTAssertTrue(original.waitForExistence(timeout: 5))
        XCTAssertEqual(original.label, "원본, 가져온 그대로. 사진2.jpg")
        XCTAssertEqual(extracted.label, "추출 텍스트, 내가 고칠 수 있음. 없음")
        if !ai.exists { app.collectionViews.firstMatch.swipeUp() }
        XCTAssertTrue(ai.waitForExistence(timeout: 5))
        XCTAssertEqual(ai.label, "AI 해석, 사람이 쓴 내용이 아님. 없음")
        XCTAssertFalse(app.staticTexts["삼각형 밑변 6 높이 4"].exists)
        // Cancelling returns to the conversation with the draft untouched.
        app.buttons["observationCancel"].tap()
        let back = field(app)
        XCTAssertTrue(back.waitForExistence(timeout: 10))
        XCTAssertEqual(back.value as? String, draftBefore)
    }
    // TC-1056
    // TC-1066
    // TC-1069
    // TC-1072
    // TC-1079
    // Scenario review:63962:TC-1066:1
    // Scenario review:63962:TC-1066:2
    @MainActor func testQuizTaskScreenChangeRequestShowsReturnedVersionOnSameTask() throws {
        let app = launch("quiz-change")
        let signIn = app.buttons["linkDesktop"]
        enabled(signIn); signIn.tap()
        // One entry point opens the quiz task screen with the open task and its shown version.
        let entry = app.buttons["quizTaskEntry"]
        enabled(entry); entry.tap()
        XCTAssertTrue(app.navigationBars["퀴즈 과제"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.staticTexts["quizTaskID"].label, "Q1")
        XCTAssertEqual(app.staticTexts["quizShownVersion"].label, "v1")
        XCTAssertFalse(app.staticTexts["quizChangeError"].exists)
        // The change-request button sends one request; the same screen then shows v2 with Q1 still open.
        let button = app.buttons["quizChangeRequestButton"]
        enabled(button); button.tap()
        let version = app.staticTexts["quizShownVersion"]
        let shown = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == 'v2'"), object: version)
        XCTAssertEqual(XCTWaiter.wait(for: [shown], timeout: 10), .completed, "The host's v2 must be shown.")
        XCTAssertEqual(app.staticTexts["quizTaskID"].label, "Q1")
        XCTAssertTrue(app.navigationBars["퀴즈 과제"].exists)
        XCTAssertFalse(app.staticTexts["quizChangeError"].exists)
        // The request went through save, check and done, and the three observation lines are separate.
        let status = app.staticTexts["quizRequestStatus"]
        XCTAssertEqual(status.label, "완료")
        XCTAssertEqual(app.staticTexts["quizRequestTrail"].label, "저장됨 → 확인 중 → 완료")
        XCTAssertFalse(app.staticTexts["quizUnreachableReason"].exists)
        XCTAssertEqual(app.staticTexts["quizObservationSource"].label, "소스: 통과")
        XCTAssertEqual(app.staticTexts["quizObservationIntegration"].label, "로컬 Service-host 통합: 관찰 없음")
        XCTAssertEqual(app.staticTexts["quizObservationInstalledHost"].label, "설치 호스트/모바일: 관찰 없음")
        // The fake host now rejects with the reason offline: the screen says so and keeps Q1 and its shown version.
        XCTAssertTrue(button.isEnabled)
        button.tap()
        let failed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == '실패: offline'"), object: status)
        XCTAssertEqual(XCTWaiter.wait(for: [failed], timeout: 10), .completed, "The rejection reason must be shown.")
        XCTAssertEqual(app.staticTexts["quizRequestTrail"].label, "저장됨 → 확인 중 → 실패: offline")
        XCTAssertEqual(app.staticTexts["quizUnreachableReason"].label, "도달 불가 이유: offline")
        XCTAssertEqual(app.staticTexts["quizObservationInstalledHost"].label, "설치 호스트/모바일: 관찰 없음")
        XCTAssertEqual(app.staticTexts["quizTaskID"].label, "Q1")
        XCTAssertEqual(app.staticTexts["quizShownVersion"].label, "v2")
        // The host accepts the next send but its re-check rejects with "stale": the re-check answer is what is shown.
        // The status, reason and observation rows push the button down the list: scroll until it is on screen.
        var scrolls = 0
        while !button.exists && scrolls < 4 { app.swipeUp(); scrolls += 1 }
        XCTAssertTrue(button.exists && button.isEnabled)
        button.tap()
        var back = 0
        while !app.staticTexts["quizTaskID"].exists && back < 4 { app.swipeDown(); back += 1 }
        let stale = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == '실패: stale'"), object: status)
        XCTAssertEqual(XCTWaiter.wait(for: [stale], timeout: 10), .completed, "The host re-check rejection must be shown.")
        XCTAssertEqual(app.staticTexts["quizRequestTrail"].label, "저장됨 → 확인 중 → 실패: stale")
        XCTAssertEqual(app.staticTexts["quizUnreachableReason"].label, "도달 불가 이유: stale")
        XCTAssertEqual(app.staticTexts["quizTaskID"].label, "Q1")
        XCTAssertEqual(app.staticTexts["quizShownVersion"].label, "v2")
        // Closing returns to the conversation; the existing question screen and composer still work.
        app.buttons["quizTaskClose"].tap()
        // The built app on the simulator keeps the conversation outbox apart: the quiz request left
        // no retry or send error there and the composer is still usable.
        let composer = field(app)
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        XCTAssertTrue(composer.isEnabled)
        XCTAssertFalse(app.buttons["sharedRetry"].exists)
        XCTAssertFalse(app.staticTexts["sharedError"].exists)
        let questions = app.buttons["accountQuestionsEntry"]
        enabled(questions); questions.tap()
        XCTAssertTrue(app.navigationBars["도착한 질문"].waitForExistence(timeout: 10))
    }
    // TC-0790
    @MainActor func testQuestionOpenInAnotherConversationOpensTheSheetFromThisOne() throws {
        let app = launch("inline-question")
        tapComposerTargetOnce("linkDesktop", app: app)
        let timeline = app.scrollViews["conversationTimeline"]
        XCTAssertTrue(timeline.waitForExistence(timeout: 10))
        XCTAssertTrue(timeline.staticTexts["sharedReply"].waitForExistence(timeout: 10))
        // A card is open in another conversation (B); this screen shows conversation A.
        enabled(app.buttons["questionFixtureArriveElsewhere"]); app.buttons["questionFixtureArriveElsewhere"].tap()
        XCTAssertFalse(timeline.otherElements["conversation-server-card"].exists, "B's card must not be drawn in A.")
        let entry = app.buttons["accountQuestionsEntry"]
        enabled(entry); entry.tap()
        XCTAssertTrue(app.navigationBars["도착한 질문"].waitForExistence(timeout: 10), "Tapping 도착한 질문 must open the question list sheet.")
        XCTAssertFalse(timeline.otherElements["conversation-server-card"].exists)
    }
    // TC-0490
    @MainActor func testEditLastMessageReplacesTurnBeforeNewReplyArrives() throws {
        let app = launch("edit-message")
        tapComposerTargetOnce("linkDesktop", app: app)
        XCTAssertTrue(app.staticTexts["HP Studio의 답변. 답변2"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.staticTexts.matching(identifier: "sharedMessage").allElementsBoundByIndex.map(\.label),
                       ["내 메시지. 질문1", "내 메시지. 질문2"])
        XCTAssertEqual(app.staticTexts.matching(identifier: "sharedReply").allElementsBoundByIndex.map(\.label),
                       ["HP Studio의 답변. 답변1", "HP Studio의 답변. 답변2"])
        let edit = app.buttons["editMessage"]
        enabled(edit)
        let editFrame = try edit.snapshot().frame
        XCTAssertGreaterThanOrEqual(editFrame.width, 44)
        XCTAssertGreaterThanOrEqual(editFrame.height, 44)
        XCTAssertTrue(edit.isHittable, "The last message's edit action must accept a real touch.")
        // A single center tap must enter editing; never retry a missed action.
        edit.tap()
        let input = field(app)
        XCTAssertEqual(input.value as? String, "질문2")
        XCTAssertTrue(app.staticTexts["보낸 메시지 수정 중"].exists)
        XCTAssertTrue(app.buttons["cancelMessageEdit"].exists)
        input.tap()
        input.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "질문2".count))
        input.typeText("수정질문")
        tapComposerTargetOnce("sharedSend", app: app)
        XCTAssertTrue(waitForSnapshot(app, timeout: 10) { root in
            let messages = self.snapshotNodes(root) {
                $0.elementType == .staticText && ["sharedMessage", "sharedReply"].contains($0.identifier)
            }
            guard let viewport = self.snapshotNodes(root, { $0.identifier == "conversationTimeline" }).first?.frame else { return false }
            return messages.map(\.label) == ["내 메시지. 질문1", "HP Studio의 답변. 답변1", "내 메시지. 수정질문"]
                && messages.allSatisfy { !$0.frame.isEmpty && viewport.intersects($0.frame) }
        })
        XCTAssertFalse(app.staticTexts["내 메시지. 질문2"].exists)
        XCTAssertFalse(app.staticTexts["HP Studio의 답변. 답변2"].exists)
        let observed = try trace(app)
        XCTAssertEqual(observed["submitted_texts"] as? [String], ["수정질문"])
        let ids = try XCTUnwrap(observed["submitted_ids"] as? [String])
        XCTAssertEqual(ids.count, 1)
        XCTAssertNotEqual(ids.first, "edit-question-2")
        XCTAssertEqual(observed["edit_reply_pending"] as? Bool, true)
    }
    @MainActor func testCoachReplyMarkdownInConversationAndSavedHistory() throws {
        let app = launch("markdown-reply"); signIn(app)
        let input = field(app); input.tap(); input.typeText("I want to learn")
        tapComposerTargetOnce("sharedSend", app: app)
        // The first POST fails. Only the person's retry may deliver the reply.
        let retry = app.buttons["sharedRetry"]; enabled(retry)
        XCTAssertFalse(app.staticTexts["sharedReply"].exists)
        let failed = try trace(app)
        let submitted = try XCTUnwrap(failed["submitted_ids"] as? [String])
        XCTAssertEqual(submitted.count, 1)
        XCTAssertEqual(failed["accepted_turns"] as? Int, 0)
        XCTAssertTrue(retry.isHittable)
        retry.tap()
        let reply = app.staticTexts["sharedReply"].firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 10))
        let expected = "HP Studio의 답변. • 아이디어 정리: 생각을 적어요\n중요와 코드\n• 사과\n\n1. 배\n2. 마무리\n# 제목\n"
        XCTAssertEqual(reply.label, expected)
        XCTAssertTrue(reply.isHittable)
        let recovered = try trace(app)
        XCTAssertEqual(recovered["submitted_ids"] as? [String], submitted + submitted)
        XCTAssertEqual(recovered["accepted_turns"] as? Int, 1)
        try evidence("journey-markdown-reply-after-retry", app: app, capturedTrace: recovered)
        app.terminate(); app.launch()
        let saved = app.staticTexts["sharedReply"].firstMatch
        XCTAssertTrue(saved.waitForExistence(timeout: 10))
        XCTAssertEqual(saved.label, expected)
        XCTAssertTrue(saved.isHittable)
        try evidence("journey-markdown-reply-restored", app: app)
    }
    // TC-0757
    // TC-0835
    // TC-0836
    @MainActor func testLongPressedCoachReplyReadsAloudWithoutMicrophoneDraftChangeOrRequest() throws {
        let app = launch("copy-reply"); signIn(app)
        let input = field(app); input.tap(); input.typeText("I want to make time for learning")
        tapComposerTargetOnce("sharedSend", app: app)
        let reply = app.staticTexts["sharedReply"].firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 10), "The coach reply must appear before it can be long-pressed.")
        let draft = field(app); draft.tap(); draft.typeText("내일 숙제")
        valueContains(draft, "내일 숙제")
        let sendBefore = app.buttons["sharedSend"].isEnabled
        let snapshot = try trace(app)
        let pathsBefore = try XCTUnwrap(snapshot["paths"] as? [String])
        let capturesBefore = try XCTUnwrap(snapshot["speech_captures"] as? Int)
        // The text VoiceController is reading is exposed under the journey launch arguments; empty before any reading.
        let reading = app.descendants(matching: .any).matching(identifier: "sharedReadingText").firstMatch
        XCTAssertTrue(reading.waitForExistence(timeout: 5), "The journey run must expose the text being read.")
        XCTAssertEqual((reading.value as? String) ?? "", "", "Nothing is read before 소리 내어 읽기.")
        let shownText = reply.label.replacingOccurrences(of: "HP Studio의 답변. ", with: "")
        XCTAssertEqual(shownText, "첫 줄\n둘째 줄")
        XCTAssertFalse(app.buttons["readAloudReply"].exists, "소리 내어 읽기 must not show before the long press.")
        reply.press(forDuration: 1.2)
        let read = app.buttons["readAloudReply"].firstMatch
        let choosable = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == 1 AND label == %@", "소리 내어 읽기"), object: read)
        XCTAssertEqual(XCTWaiter.wait(for: [choosable], timeout: 20), .completed, "The menu must offer 소리 내어 읽기.")
        tapInReplyMenu(read)
        let status = app.staticTexts["sharedVoiceStatus"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertEqual(status.label, "답변을 읽고 있어요. 마이크는 꺼져 있어요.")
        // The synthetic reading must outlast the fixture's 0.4 s playback so the notice can be read and 멈춤 tapped.
        RunLoop.current.run(until: Date().addingTimeInterval(1.5))
        XCTAssertEqual(status.label, "답변을 읽고 있어요. 마이크는 꺼져 있어요.")
        let stop = app.buttons["sharedVoiceStop"]
        XCTAssertTrue(stop.exists, "멈춤 must be offered while the reply is read.")
        let during = try trace(app)
        XCTAssertEqual(during["speech_captures"] as? Int, capturesBefore, "Reading must not start microphone capture.")
        XCTAssertEqual(reading.value as? String, shownText, "VoiceController must be reading exactly the pressed reply's text.")
        // The periodic reads (GET) continue by themselves; reading must add no request that writes.
        let writesBefore = pathsBefore.filter { !$0.hasPrefix("GET ") }
        XCTAssertEqual((during["paths"] as? [String] ?? []).filter { !$0.hasPrefix("GET ") }, writesBefore, "Reading must send no request.")
        stop.tap()
        XCTAssertTrue(stop.waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["답변을 읽고 있어요. 마이크는 꺼져 있어요."].exists, "The notice must go after 멈춤.")
        XCTAssertFalse(status.exists && status.label.contains("읽고 있어요"))
        XCTAssertEqual((reading.value as? String) ?? "", "", "No text is read after 멈춤.")
        let after = try trace(app)
        XCTAssertEqual(after["speech_captures"] as? Int, capturesBefore, "멈춤 must not restart capture.")
        XCTAssertEqual((after["paths"] as? [String] ?? []).filter { !$0.hasPrefix("GET ") }, writesBefore, "No request was sent.")
        valueContains(field(app), "내일 숙제")
        XCTAssertEqual(app.buttons["sharedSend"].isEnabled, sendBefore, "The send state must not change.")
    }
    // TC-0275
    @MainActor func testLongPressedCoachReplyShowsCopyInItsMenu() throws {
        let app = launch("copy-reply"); signIn(app)
        let input = field(app); input.tap(); input.typeText("I want to make time for learning")
        tapComposerTargetOnce("sharedSend", app: app)
        let reply = app.staticTexts["sharedReply"].firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 10), "The coach reply must appear before it can be long-pressed.")
        XCTAssertFalse(app.buttons["답변 복사"].exists, "답변 복사 must not show before the long press.")
        reply.press(forDuration: 1.2)
        // copyReply is the menu action. A label query also matched the system edit
        // menu's "복사", which existed before it could be chosen (runs 48290777159, 48299159646).
        let copy = app.buttons["copyReply"].firstMatch
        let choosable = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == 1 AND label == %@", "답변 복사"),
            object: copy)
        XCTAssertEqual(XCTWaiter.wait(for: [choosable], timeout: 5), .completed, "The menu must offer 답변 복사.")
        tapInReplyMenu(copy)
    }
    /// Taps a row of the reply menu once, when the menu stands still, and checks that the menu closed. In main run 52060387653 the
    /// menu took the touch but chose no row and stayed open; the case went on and failed at the paste instead.
    @MainActor private func tapInReplyMenu(_ copy: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        // The menu still moves when its rows appear, and `isHittable` can stay false for a row that takes a tap. So wait until
        // the row has kept its place between two looks.
        var place = CGRect.null, still = false
        for _ in 0..<20 where !still {
            let pause = XCTestExpectation(description: "menu moves"); pause.isInverted = true
            _ = XCTWaiter.wait(for: [pause], timeout: 0.25)
            let now = copy.exists ? copy.frame : .null
            still = !now.isEmpty && now == place
            place = now
        }
        XCTAssertTrue(still, "The reply menu did not come to rest, so its row was not tapped.", file: file, line: line)
        guard still else { return }
        // Touch the middle of the row on the screen, as a person does. Xcode 27.3 once refused to work out a tap point
        // for a menu row in plain view ("Activation point invalid", #5352); a touch in the middle worked until nightly run
        // 52740903722: the resting menu lit up under the 0.05 s touch of `tap()` but chose no row. One touch of 0.2 s is
        // closer to a finger; that this prevents the failure is reasoned, not proven (not reproduced in 12 runs with `tap()`).
        copy.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 0.2)
        XCTAssertTrue(copy.waitForNonExistence(timeout: 3), "The menu stayed open after the tap, so nothing was chosen.", file: file, line: line)
    }
    // TC-0276
    @MainActor func testLongPressedCoachReplyMenuOffersCopyAndPutsWholeMultilineTextOnClipboard() throws {
        let app = launch("copy-reply"); signIn(app)
        let input = field(app); input.tap(); input.typeText("I want to make time for learning")
        tapComposerTargetOnce("sharedSend", app: app)
        let reply = app.staticTexts["sharedReply"].firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 10), "The coach reply must appear before it can be long-pressed.")
        XCTAssertEqual(reply.label, "HP Studio의 답변. 첫 줄\n둘째 줄")
        reply.press(forDuration: 1.2)
        let copy = app.buttons["copyReply"].firstMatch
        XCTAssertTrue(copy.waitForExistence(timeout: 5), "Long-pressing a coach reply must show 답변 복사 in its menu.")
        XCTAssertEqual(copy.label, "답변 복사")
        tapInReplyMenu(copy)
        // The runner process may not read another app's pasteboard (Operation not authorized), so
        // paste what the app put on UIPasteboard.general into the composer and read it back.
        let composer = field(app)
        composer.tap(); composer.press(forDuration: 1.2)
        let paste = app.menuItems.matching(NSPredicate(format: "label IN {'붙여넣기', 'Paste'}")).firstMatch
        XCTAssertTrue(paste.waitForExistence(timeout: 5), "The copied reply must be pasteable.")
        paste.tap()
        XCTAssertEqual(field(app).value as? String, "첫 줄\n둘째 줄")
    }
    // Scenario review:49136:REQ-0745:1
    // Scenario review:49136:TC-0750:1
    // TC-0750
    // TC-0802
    // TC-0803
    // TC-0804
    // TC-0813
    // TC-0814
    // TC-0815
    @MainActor func testCoachReplyCopyKeepsWholeTextAndSendsNoRequestExceptCardSync() throws {
        let app = launch("copy-reply"); signIn(app)
        let original = "첫 줄\n둘째 줄"
        let input = field(app); input.tap(); input.typeText("One small experiment")
        tapComposerTargetOnce("sharedSend", app: app)
        let reply = app.staticTexts["sharedReply"].firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 10))
        // Start the copy only when no sync is still reading: the log must not change for 1.5 seconds. A list
        // read skipped because one was in flight leaves a SYNC without a read; with the log quiet, that SYNC can
        // no longer be mistaken for the owner of a list read the copy causes (counted below, one read per SYNC).
        var snapshot = try trace(app)
        var settled = false
        for _ in 0..<10 {
            let settle = XCTestExpectation(description: "log quiet"); settle.isInverted = true
            _ = XCTWaiter.wait(for: [settle], timeout: 1.5)
            let next = try trace(app)
            let stable = (next["sync_request_log"] as? [String]) == (snapshot["sync_request_log"] as? [String])
            snapshot = next
            if stable { settled = true; break }
        }
        guard settled else {
            XCTFail("sync_request_log did not settle: it still changed between two reads 1.5 seconds apart on each of 10 attempts, so the copy was not started.")
            return
        }
        let before = try XCTUnwrap(snapshot["paths"] as? [String])
        let logBefore = try XCTUnwrap(snapshot["sync_request_log"] as? [String])
        XCTAssertTrue(logBefore.contains("GET /v1/me/reflection"), "The log must already hold the reads that showed the reply.")
        reply.press(forDuration: 1.2)
        let copy = app.buttons["copyReply"].firstMatch
        let report = app.buttons["reportReply"].firstMatch
        for (item, label) in [(copy, "답변 복사"), (report, "이 답변 신고")] {
            let choosable = XCTNSPredicateExpectation(
                predicate: NSPredicate(format: "exists == 1 AND label == %@", label), object: item)
            XCTAssertEqual(XCTWaiter.wait(for: [choosable], timeout: 5), .completed, "The menu must offer \(label).")
        }
        tapInReplyMenu(copy)
        XCTAssertFalse(app.textViews["feedbackText"].exists)
        XCTAssertFalse(app.navigationBars["의견·문제 보내기"].exists)
        let composer = field(app)
        composer.tap(); composer.press(forDuration: 1.2)
        let paste = app.menuItems.matching(NSPredicate(format: "label IN {'붙여넣기', 'Paste'}")).firstMatch
        XCTAssertTrue(paste.waitForExistence(timeout: 5))
        paste.tap()
        XCTAssertEqual(field(app).value as? String, original, "Paste must equal the whole reply without the accessibility prefix.")
        XCTAssertFalse(app.textViews["feedbackText"].exists)
        let after = try trace(app)
        let afterPaths = try XCTUnwrap(after["paths"] as? [String])
        XCTAssertEqual(Array(afterPaths.prefix(before.count)), before)
        let log = try XCTUnwrap(after["sync_request_log"] as? [String])
        XCTAssertEqual(Array(log.prefix(logBefore.count)), logBefore)
        // Only GET /v1/me/cards (the periodic card sync) is ignored. Every answer read (GET /v1/me/reflection) and
        // list read (GET /v1/me/conversations) recorded during the copy must belong to a sync that started before
        // the long-press or to the visible screen's 4-second automatic sync. A read no sync sent (the copy reading
        // the answer again), a manual sync (the copy calling refresh), and any other request or POST all fail.
        let syncReads: Set<String> = ["GET /v1/me/reflection", "GET /v1/me/conversations"]
        // Each SYNC entry owns at most one answer read and one list read, and a read consumes its own SYNC
        // entry, so one SYNC cannot cover two reads. The log was quiet before the copy, so SYNC entries from
        // before it (including one whose list read was skipped) own nothing during the copy.
        var owners: [String: [String]] = [:]
        var causedByCopy: [String] = []
        for (index, entry) in log.enumerated() {
            let inCopy = index >= logBefore.count
            if index == logBefore.count { owners = [:] }
            if entry.hasPrefix("SYNC ") {
                let kind = String(entry.dropFirst(5))
                for read in syncReads { owners[read, default: []].append(kind) }
                if inCopy && kind != "automatic" { causedByCopy.append(entry) }
            } else if syncReads.contains(entry) {
                let sync = owners[entry]?.isEmpty == false ? owners[entry]!.removeFirst() : nil
                if inCopy, sync != "automatic" {
                    causedByCopy.append(entry + " (no automatic sync sent it)")
                }
            } else if inCopy && entry != "GET /v1/me/cards" {
                causedByCopy.append(entry)
            }
        }
        XCTAssertEqual(causedByCopy, [], "Copy must add no report, feedback, answer fetch, list fetch or POST request.")
    }
    @MainActor private func waitForTraceCount(_ key: String, atLeast count: Int, in app: XCUIApplication) throws -> [String: Any] {
        let node = diagnostic("nativeJourneyTrace", in: app)
        // Diagnostics only (#4432 F21): the time and the key's value of each `node.value` read that the
        // predicate already makes. No AX query is added, and the wait, limit and assertion are unchanged.
        let polls = RequestBoundaryPolls(key: key, count: count, limitMs: 10_000)
        let observed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            let begin = RequestBoundaryPolls.uptimeMs()
            let text = node.value as? String
            let end = RequestBoundaryPolls.uptimeMs()
            let value = text.flatMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }
            let seen = value.map { $0[key] as? Int ?? 0 }
            if let value { polls.keepBarrier(value) }
            polls.add(startMs: begin, durationMs: end - begin, value: seen)
            guard let seen else { return false }
            return seen >= count
        }, object: node)
        let result = XCTWaiter.wait(for: [observed], timeout: 10)
        if result != .completed {
            readinessFailure("request-boundary-" + key, app: app, queries: [("trace", node)])
            let record = XCTAttachment(string: polls.text(result: result.rawValue))
            record.name = "request-boundary-" + key + "-polls"; record.lifetime = .keepAlways; add(record)
            XCTFail("\(key) stayed below \(count). At the last read, held history reads: \(polls.barrierText()).")
        }
        XCTAssertEqual(result, .completed, "Observe the actual request boundary before judging readiness.")
        return try trace(app)
    }
    @MainActor func testPersonalQuestionReadyAndSendWhileDesktopListIsHeld() throws {
        let app = launch("desktop-list-held")
        let words = "One small next step"
        let input = field(app); input.tap(); input.typeText(words)
        signIn(app)
        let held = try waitForTraceCount("desktop_list_starts", atLeast: 1, in: app)
        XCTAssertEqual(held["held_desktop_lists"] as? Int, 1)
        XCTAssertEqual(held["desktop_list_cancellations"] as? Int, 0)
        XCTAssertTrue(syncProgressHidden(app, timeout: 5), "A held desktop list must not keep the personal conversation checking.")
        XCTAssertEqual(field(app).value as? String, words)
        let send = app.buttons["sharedSend"]; enabled(send)
        send.tap(); answer(app)
        let after = try trace(app)
        XCTAssertEqual(after["submitted_while_desktop_list_held"] as? Int, 1, "The actual POST must start before the unrelated GET settles.")
        XCTAssertFalse(app.staticTexts["같은 계정의 대화에 저장됨"].exists)
        XCTAssertFalse(app.staticTexts["같은 계정의 대화예요. 컴퓨터가 꺼져 있어도 질문을 받을 수 있어요."].exists)
        XCTAssertEqual(diagnosticValue("nativeJourneySyncProgress", in: app), "hidden")
        XCTAssertEqual(after["submitted_texts"] as? [String], [words])
        XCTAssertEqual((after["submitted_ids"] as? [String])?.count, 1)
        XCTAssertEqual(after["accepted_turns"] as? Int, 1)
        XCTAssertEqual((after["paths"] as? [String] ?? []).filter { $0 == "POST /v1/auth/native/exchange" }.count, 1)
        XCTAssertFalse(app.staticTexts["sharedError"].exists)
        XCTAssertFalse(app.buttons["linkDesktop"].exists)
        let next = "Keep this next draft"
        let followup = field(app); followup.tap(); followup.typeText(next)
        app.terminate(); app.launch()
        XCTAssertEqual(field(app).value as? String, next)
        XCTAssertFalse(app.buttons["linkDesktop"].exists)
        let restored = try trace(app)
        XCTAssertEqual(restored["submitted_texts"] as? [String], [words])
        XCTAssertEqual(restored["browser_callbacks"] as? Int, 1)
        try evidence("journey-personal-ready-desktop-list-held", app: app)
    }
    @MainActor func testHistoryTimeoutWaitsForExplicitRetryAndPreservesDraft() throws {
        let app = launch("history-timeout")
        let words = "Keep my question while offline"
        let input = field(app); input.tap(); input.typeText(words)
        let login = app.buttons["linkDesktop"]; enabled(login); login.tap()
        _ = try waitForTraceCount("history_timeout_failures", atLeast: 1, in: app)
        let error = app.staticTexts["sharedError"]
        XCTAssertTrue(error.waitForExistence(timeout: 5))
        XCTAssertFalse(error.label.contains("로그인 시간이 지났어요"))
        XCTAssertTrue(syncProgressHidden(app, timeout: 5), "A history timeout must end the checking state.")
        XCTAssertFalse(app.buttons["linkDesktop"].exists)
        XCTAssertEqual(field(app).value as? String, words)
        XCTAssertTrue(field(app).isEnabled)
        let retry = app.buttons["retryConversationSync"]; enabled(retry)
        let before = try trace(app)
        XCTAssertEqual(before["history_reads"] as? Int, 1)
        let node = diagnostic("nativeJourneyTrace", in: app)
        let repoll = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let text = node.value as? String,
                  let state = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] else { return false }
            return (state["history_reads"] as? Int ?? 0) > 1
        }, object: node)
        repoll.isInverted = true
        XCTAssertEqual(XCTWaiter.wait(for: [repoll], timeout: 5.5), .completed, "A real error remains idle across the existing four-second polling interval.")
        XCTAssertEqual(try trace(app)["history_reads"] as? Int, 1)
        retry.tap()
        _ = try waitForTraceCount("history_reads", atLeast: 2, in: app)
        XCTAssertTrue(error.waitForNonExistence(timeout: 5))
        XCTAssertTrue(syncProgressHidden(app, timeout: 5), "The explicit retry read must end the checking state.")
        XCTAssertEqual(field(app).value as? String, words)
        enabled(app.buttons["sharedSend"])
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
        app.terminate(); app.launch()
        XCTAssertEqual(field(app).value as? String, words)
        XCTAssertFalse(app.buttons["linkDesktop"].exists)
        let restored = try trace(app)
        XCTAssertEqual(restored["submitted_ids"] as? [String], [])
        XCTAssertEqual(restored["browser_callbacks"] as? Int, 1)
        XCTAssertEqual((restored["paths"] as? [String] ?? []).filter { $0 == "POST /v1/auth/native/exchange" }.count, 1)
        try evidence("journey-history-timeout-explicit-retry", app: app)
    }
    @MainActor func testCancelledHistoryStillAllowsTheNextOrdinaryPoll() throws {
        // Transport cancellation coverage, not a claim that this synthetic
        // request reproduces an actual scene background/foreground ordering.
        let app = launch("history-cancelled")
        let words = "Keep my thought through cancellation"
        let input = field(app); input.tap(); input.typeText(words)
        let login = app.buttons["linkDesktop"]; enabled(login); login.tap()
        _ = try waitForTraceCount("history_cancellation_failures", atLeast: 1, in: app)
        XCTAssertFalse(app.staticTexts["sharedError"].exists)
        XCTAssertFalse(app.buttons["linkDesktop"].exists)
        let result = try waitForTraceCount("history_reads", atLeast: 2, in: app)
        XCTAssertTrue(syncProgressHidden(app, timeout: 5), "A cancelled history read must end the checking state.")
        enabled(app.buttons["sharedSend"])
        XCTAssertEqual(field(app).value as? String, words)
        XCTAssertFalse(app.staticTexts["sharedError"].exists)
        XCTAssertEqual(result["history_cancellation_failures"] as? Int, 1)
        XCTAssertEqual(result["submitted_ids"] as? [String], [])
        XCTAssertEqual(result["browser_callbacks"] as? Int, 1)
        XCTAssertEqual((result["paths"] as? [String] ?? []).filter { $0 == "POST /v1/auth/native/exchange" }.count, 1)
        try evidence("journey-history-cancellation-auto-recovery", app: app)
    }
    /// App Store 5.1.2(i): the first send names the AI providers and sends nothing until the person agrees.
    @MainActor func testFirstSendAsksAIProviderConsentBeforeAnythingLeaves() throws {
        let app = launch("first-answer", arguments: ["--ai-consent-prompt"]); signIn(app)
        let input = field(app); input.tap(); input.typeText("My first thought")
        app.buttons["sharedSend"].tap()
        XCTAssertTrue(app.buttons["aiConsentAccept"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Anthropic (Claude)"].exists)
        app.buttons["aiConsentDecline"].tap()
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String] ?? [], [], "Declining must send nothing.")
        app.buttons["sharedSend"].tap()
        XCTAssertTrue(app.buttons["aiConsentAccept"].waitForExistence(timeout: 10))
        app.buttons["aiConsentAccept"].tap(); answer(app)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], ["My first thought"])
        try evidence("journey-ai-provider-consent", app: app)
    }
    // External environment/results are injected; the button, VoiceController and composer are real.
    /// The Voice V1 state the screen reports to the journey: what the device-facing parts really hold.
    @MainActor private func voiceV1State(_ app: XCUIApplication) -> [String: Any] {
        guard let value = diagnosticValue("nativeVoiceV1State", in: app), let data = value.data(using: .utf8),
              let state = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            print("error: nativeVoiceV1State is not readable"); return [:]
        }
        return state
    }
    /// Waits for the one phase label the screen shows; on failure prints the rows as `error:` lines.
    @MainActor private func expectVoicePhase(_ app: XCUIApplication, _ label: String, file: StaticString = #filePath, line: UInt = #line) {
        let phase = app.staticTexts["sharedVoicePhase"]
        let expected = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", label), object: phase)
        if XCTWaiter.wait(for: [expected], timeout: 10) != .completed {
            print("error: phase label is \(phase.exists ? phase.label : "absent"), wanted \(label); state \(voiceV1State(app))")
            for row in app.staticTexts.allElementsBoundByIndex.prefix(40) { print("error: row \(row.identifier) \(row.label)") }
            XCTFail("The voice phase must read \(label)", file: file, line: line)
        }
    }
    // TC-0834
    @MainActor func testVoiceV1SessionLifecycleAndCorrection() throws {
        let app = launch("voice-v1"); signIn(app)
        func event(_ id: String) { deliverVoiceFixture(app, id) }
        // Before an explicit start nothing is open or sent.
        XCTAssertFalse(app.staticTexts["sharedVoicePhase"].exists)
        XCTAssertEqual(voiceV1State(app)["capture"] as? Int, 0)
        XCTAssertEqual(voiceV1State(app)["sessions"] as? Int, 0)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [])

        let start = app.buttons["sharedVoice"]; enabled(start); start.tap()
        expectVoicePhase(app, "연결 중")
        XCTAssertEqual(voiceV1State(app)["capture"] as? Int, 0, "No capture before the connection is made")
        XCTAssertEqual(voiceV1State(app)["sessions"] as? Int, 1)
        XCTAssertFalse(app.buttons["sharedVoice"].exists, "A second start tap has nothing to press: one session")
        event("nativeVoiceV1Connect")
        expectVoicePhase(app, "듣는 중")
        XCTAssertEqual(voiceV1State(app)["capture"] as? Int, 1)
        XCTAssertEqual(voiceV1State(app)["maxCapture"] as? Int, 1)
        XCTAssertEqual(voiceV1State(app)["sessions"] as? Int, 1)

        // Silence, noise, background talk and echo are not commands. The question of an unknown speaker is held.
        event("nativeVoiceV1Question")
        let confirmation = app.staticTexts["sharedVoiceConfirmationText"]
        XCTAssertTrue(confirmation.waitForExistence(timeout: 5), "The held question must stay on the confirmation row")
        XCTAssertTrue(confirmation.label.contains("노션을 설명해 줘"), confirmation.label)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [], "Nothing is sent before the person confirms")
        XCTAssertEqual(voiceV1State(app)["capture"] as? Int, 0)
        let confirm = app.buttons["sharedVoiceConfirm"]; enabled(confirm); confirm.tap()
        XCTAssertTrue(confirmation.waitForNonExistence(timeout: 5))
        let afterConfirm = try XCTUnwrap(try trace(app)["submitted_texts"] as? [String])
        XCTAssertEqual(afterConfirm.count, 1)
        XCTAssertTrue(afterConfirm[0].contains("노션을 설명해 줘"))
        // The answer arrives and is prepared, then played sentence by sentence by the device port.
        XCTAssertTrue(app.staticTexts["sharedReply"].firstMatch.waitForExistence(timeout: 15))
        expectVoicePhase(app, "응답 준비")
        event("nativeVoiceV1Chunk"); event("nativeVoiceV1Chunk")
        expectVoicePhase(app, "말하는 중")

        // Speaking during sentence 2: the remainder stops and only sentence 1 is heard.
        event("nativeVoiceV1Correction")
        let sent = try XCTUnwrap(try trace(app)["submitted_texts"] as? [String])
        XCTAssertEqual(sent.count, 2)
        XCTAssertTrue(sent[1].contains("대상 표기를 Notion(으)로 정정했어요."), sent[1])
        XCTAssertFalse(sent[1].contains("Norton"))
        XCTAssertTrue(sent[1].contains("첫 번째 문장이에요."))
        XCTAssertFalse(sent[1].contains("두 번째 문장이에요."), "The cancelled remainder was never heard")
        XCTAssertEqual(voiceV1State(app)["cutQueued"] as? Int, 0, "The cancelled parts are not queued")
        XCTAssertEqual(voiceV1State(app)["heard"] as? String, "첫 번째 문장이에요.")
        expectVoicePhase(app, "응답 준비")

        // Mute releases capture and the queue and says so; the conversation can start again.
        let mute = app.buttons["sharedVoiceMute"]; enabled(mute); mute.tap()
        expectVoicePhase(app, "음소거")
        XCTAssertEqual(voiceV1State(app)["capture"] as? Int, 0)
        XCTAssertEqual(voiceV1State(app)["queued"] as? Int, 0)
        // Wait for the reply to the correction so the next start is allowed.
        enabled(app.buttons["sharedVoice"], timeout: 20); app.buttons["sharedVoice"].tap()
        expectVoicePhase(app, "연결 중")
        XCTAssertEqual(voiceV1State(app)["sessions"] as? Int, 1)
        event("nativeVoiceV1Connect"); expectVoicePhase(app, "듣는 중")

        // A refused send leaves the conversation recoverable: the words return, and a new send works.
        event("nativeVoiceV1RejectNext")
        event("nativeVoiceV1Question")
        XCTAssertTrue(confirmation.waitForExistence(timeout: 5))
        let before = try XCTUnwrap(try trace(app)["submitted_texts"] as? [String]).count
        enabled(app.buttons["sharedVoiceConfirm"]); app.buttons["sharedVoiceConfirm"].tap()
        expectVoicePhase(app, "오류")
        XCTAssertEqual(try XCTUnwrap(try trace(app)["submitted_texts"] as? [String]).count, before + 1, "The refused send reached the server once")
        valueContains(field(app), "노션을 설명해 줘")
        let send = app.buttons["sharedSend"]; enabled(send)
        XCTAssertEqual(voiceV1State(app)["capture"] as? Int, 0)
        XCTAssertEqual(voiceV1State(app)["sessions"] as? Int, 0, "The failed session released its resources")
        send.tap()
        let retried = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            ((try? self.trace(app))?["submitted_texts"] as? [String])?.count == before + 2
        }, object: app)
        XCTAssertEqual(XCTWaiter.wait(for: [retried], timeout: 10), .completed, "A new send after the refusal must succeed")

        // Stop ends the session and leaves nothing open.
        enabled(app.buttons["sharedVoice"], timeout: 20); app.buttons["sharedVoice"].tap()
        event("nativeVoiceV1Connect"); expectVoicePhase(app, "듣는 중")
        let stop = app.buttons["sharedVoiceStop"]; enabled(stop); stop.tap()
        expectVoicePhase(app, "종료")
        XCTAssertEqual(voiceV1State(app)["capture"] as? Int, 0)
        XCTAssertEqual(voiceV1State(app)["queued"] as? Int, 0)
        XCTAssertEqual(voiceV1State(app)["sessions"] as? Int, 0)
        XCTAssertEqual(try XCTUnwrap(try trace(app)["submitted_texts"] as? [String]).count, before + 2, "Stopping sends nothing")
    }
    // TC-0678
    @MainActor func testDictationFailureGuidanceAndRecovery() throws {
        let app = launch("dictation-failure"); signIn(app)
        let input = field(app); input.tap(); input.typeText("내 질문")
        valueContains(input, "내 질문")
        let status = app.staticTexts["sharedVoiceStatus"]
        let retained = "인식한 글은 입력창에 남겨 두었어요."
        let guidance = "음성 인식이 멈췄어요. 시스템 설정 > 키보드 > 받아쓰기에서 받아쓰기가 켜져 있는지 확인하고, 꺼져 있다면 켠 뒤 다시 시도해 주세요."
        func expectStatus(_ text: String) {
            let expected = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", text), object: status)
            XCTAssertEqual(XCTWaiter.wait(for: [expected], timeout: 5), .completed)
        }

        tapComposerTargetOnce("sharedDictate", app: app)
        deliverVoiceFixture(app, "nativeDictationResult") // empty error, followed by repeated/late callbacks
        expectStatus(guidance)
        XCTAssertFalse(status.label.contains(retained))
        XCTAssertEqual(field(app).value as? String, "내 질문")
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [])

        let preserved = field(app)
        // Refocusing after the fixture sheet can place the caret before the
        // retained text. Tap past this single-line draft before backspacing.
        preserved.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        preserved.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "내 질문".count))
        XCTAssertTrue(composerEmptied(app),
                      "Retry must start with an empty composer; actual value: \(String(describing: field(app).value))")
        XCTAssertFalse(app.buttons["sharedSend"].isEnabled, "Clearing the draft must also reach the composer model before retry.")
        tapComposerTargetOnce("sharedDictate", app: app)
        // Prior-turn/current-input and current-turn/prior-input callbacks arrive during retry.
        XCTAssertTrue(app.buttons["sharedVoiceStop"].exists)
        XCTAssertFalse(status.label.contains("멈췄어요"))
        let retryValue = field(app).value as? String
        XCTAssertTrue(retryValue == "" || retryValue == "메시지를 입력하세요")
        deliverVoiceFixture(app, "nativeDictationResult")
        valueContains(field(app), "분수가 궁금해요")
        expectStatus("입력창에 담았어요. 확인하고 직접 기록하거나 보내 주세요.")
        XCTAssertEqual(field(app).value as? String, "분수가 궁금해요")
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        XCTAssertFalse(app.staticTexts["sharedReply"].exists)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [])

        // A useful partial survives an empty final carrying an error, never normal completion.
        tapComposerTargetOnce("sharedDictate", app: app)
        valueContains(field(app), "분수가 궁금해요\n분수가 궁금해요")
        deliverVoiceFixture(app, "nativeDictationResult")
        expectStatus(guidance + " " + retained)
        XCTAssertEqual(field(app).value as? String, "분수가 궁금해요\n분수가 궁금해요")
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [])
        try evidence("journey-dictation-failure-recovery", app: app)
    }
    @MainActor func testDictationEditsDraftThenSendGetsReplyWithoutDesktop() throws {
        let app = launch("first-answer"); signIn(app)
        let input = field(app); input.tap(); input.typeText("My existing thought")
        tapComposerTargetOnce("sharedDictate", app: app)
        valueContains(field(app), "I want to understand my next step")
        enabled(app.buttons["sharedSend"])
        XCTAssertTrue((field(app).value as? String)?.contains("My existing thought") == true)
        XCTAssertFalse(app.staticTexts["sharedReply"].exists, "Dictation may edit a draft, never silently send it.")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0)
        app.buttons["sharedSend"].tap(); answer(app)
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], ["My existing thought\nI want to understand my next step"])
        try evidence("journey-dictation-send", app: app)
    }
    // TC-0254
    @MainActor func testHandsFreeReplyStartsNextTurnAndStopPreventsSecondSend() throws {
        let app = launch("voice-answer"); signIn(app)
        enabled(app.buttons["sharedVoice"]); app.buttons["sharedVoice"].tap()
        // No recurring consent sheet or manual end-of-speech button is pressed.
        XCTAssertFalse(app.buttons["linkedVoiceStart"].exists)
        answer(app)
        valueContains(field(app), "Keep this spoken draft without sending")
        // A late final of the earlier request reaches the real receiveTranscript after the next request started.
        let capturesBefore = try trace(app)["speech_captures"] as? Int
        deliverVoiceFixture(app, "nativeStaleFinal")
        waitForVoiceEvent("staleTranscriptRefused", in: app)
        XCTAssertTrue(app.buttons["sharedVoiceStop"].exists, "The current request must not be ended by a stale final.")
        XCTAssertFalse((field(app).value as? String)?.contains("Stale final from the earlier request") == true)
        XCTAssertTrue((field(app).value as? String)?.contains("Keep this spoken draft without sending") == true)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1, "A stale final must not send a message.")
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, capturesBefore)
        // Negative control for the request generation: loud input and a useful final of the earlier
        // request carry the current turn token, so only the request fence can refuse them.
        let staleCandidatesBefore = timelineLines(app, "staleCandidateRefused")
        deliverVoiceFixture(app, "nativePriorRequestCallbacks")
        waitForVoiceEvent("staleCandidateRefused", in: app, count: staleCandidatesBefore + 1)
        waitForVoiceEvent("staleTranscriptRefused", in: app, count: 2)
        XCTAssertTrue(app.buttons["sharedVoiceStop"].exists, "The current request must not be ended by the earlier request's final.")
        XCTAssertFalse((field(app).value as? String)?.contains("Late final from the earlier request") == true)
        XCTAssertTrue((field(app).value as? String)?.contains("Keep this spoken draft without sending") == true)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1, "The earlier request's final must not send a message.")
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, capturesBefore)
        let stop = app.buttons["sharedVoiceStop"]; enabled(stop); stop.tap()
        XCTAssertTrue(stop.waitForNonExistence(timeout: 5))
        let result = try trace(app)
        XCTAssertGreaterThanOrEqual(result["speech_captures"] as? Int ?? 0, 2)
        XCTAssertEqual(result["accepted_turns"] as? Int, 1)
        XCTAssertEqual((result["submitted_ids"] as? [String])?.count, 1)
        XCTAssertTrue((field(app).value as? String)?.contains("Keep this spoken draft without sending") == true)
        try evidence("journey-voice-stop", app: app)
    }
    @MainActor func testEmptyRecognitionPreservesWordsRecoversWithinBudgetAndStopCancelsRetry() throws {
        let app = launch("voice-empty-results"); signIn(app)
        tapComposerTargetOnce("sharedVoice", app: app)
        answer(app) // Old code clears the useful partial and never submits this first turn.
        waitForVoiceEvent("noSpeechPaused", in: app)
        let result = try trace(app)
        XCTAssertEqual(result["submitted_texts"] as? [String], ["들리니", "다음 생각도 이어갈게요"],
                       "Empty final callbacks must retain each useful partial and send it once; empty captures never send.")
        XCTAssertEqual(result["accepted_turns"] as? Int, 2)
        let ids = try XCTUnwrap(result["submitted_ids"] as? [String])
        XCTAssertEqual(ids.count, 2); XCTAssertEqual(Set(ids).count, 2)
        XCTAssertEqual(result["speech_captures"] as? Int, 6,
                       "The successful recovered turn resets the budget, then three empty captures pause without looping.")
        let timeline = diagnostic("nativeVoiceTimeline", in: app).value as? String ?? ""
        XCTAssertTrue(timeline.contains("partialRetained"))
        XCTAssertFalse(timeline.contains("speechPermissionRequested"))
        XCTAssertFalse(timeline.contains("microphonePermissionRequested"))
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        try evidence("journey-empty-voice-recovered-and-paused", app: app)

        // A deliberate new start resets the exhausted budget. The fixture then
        // calls the real controller Stop after an empty result schedules its
        //350ms retry; this is timer cancellation, not a simulated UI Stop tap.
        enabled(app.buttons["sharedVoice"]); app.buttons["sharedVoice"].tap()
        waitForVoiceEvent("noSpeechRetryScheduled", in: app, count: 4)
        let stopped = try trace(app)
        let boundary = try XCTUnwrap(stopped["empty_stop_boundary"] as? [String: Any])
        XCTAssertEqual(boundary["active"] as? Bool, true, "Stop must stay available while recovery is pending.")
        XCTAssertEqual(boundary["phase"] as? String, "authorizing")
        XCTAssertEqual(stopped["speech_captures"] as? Int, 7)
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        let traceNode = diagnostic("nativeJourneyTrace", in: app)
        let reopened = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let text = traceNode.value as? String,
                  let state = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] else { return false }
            return (state["speech_captures"] as? Int ?? 0) > 7 || (state["accepted_turns"] as? Int ?? 0) > 2
        }, object: traceNode)
        reopened.isInverted = true
        XCTAssertEqual(XCTWaiter.wait(for: [reopened], timeout: 1.2), .completed,
                       "Real elapsed time exceeds350ms; a cancelled retry must not capture or POST.")
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], ["들리니", "다음 생각도 이어갈게요"])
        try evidence("journey-empty-voice-stopped-before-retry", app: app)
    }
    @MainActor private func waitForVoiceEvent(_ event: String, in app: XCUIApplication, count: Int = 1, timeout: TimeInterval = 10) {
        let trace = diagnostic("nativeVoiceTimeline", in: app)
        // One live value read per evaluation; the timeout is unchanged. A snapshot
        // value is truncated at about 512 characters, so it cannot carry the timeline (#4432).
        let deadline = Date().addingTimeInterval(timeout)
        var reached = false
        repeat {
            let lines = ((trace.value as? String) ?? "").split(separator: "\n")
            reached = lines.filter { $0.split(separator: " ").dropFirst().first == Substring(event) }.count >= count
            if !reached { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        } while !reached && Date() < deadline
        let result: XCTWaiter.Result = reached ? .completed : .timedOut
        if result != .completed {
            let evidence = XCTAttachment(string: trace.value as? String ?? "voice timeline missing")
            evidence.name = "voice-handoff-incomplete"; evidence.lifetime = .keepAlways; add(evidence)
            let screen = XCTAttachment(screenshot: app.screenshot()); screen.lifetime = .keepAlways; add(screen)
        }
        XCTAssertEqual(result, .completed, "The requested real controller boundary must complete; no timed substitute is acceptance.")
    }
    @MainActor private func deliverPlaybackCompletion(_ app: XCUIApplication) {
        settingsFixture(app, "nativePlaybackFinish").tap()
    }
    // TC-0255
    @MainActor func testPlaybackDelegateResumesCaptureOnceAndLateCompletionCannotUndoStop() throws {
        // About 95 s on a normal hosted runner; a slow one took it past the 180 s default at its last step
        // (nightly 51778093720): keep the 240 s hard cap that other long journeys use.
        executionTimeAllowance = 240
        let app = launch("voice-playback-held"); signIn(app)
        enabled(app.buttons["sharedVoice"]); app.buttons["sharedVoice"].tap(); answer(app)
        waitForVoiceEvent("playbackStarted", in: app)
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, 1)
        // Inspecting settings, then closing or swiping it away, must not end
        // the live turn or invent a destination/action on dismissal.
        app.buttons["conversationSettings"].tap()
        let close = app.buttons["closeConversationSettings"]; enabled(close)
        let settingsScreen = XCTAttachment(screenshot: app.screenshot())
        settingsScreen.name = "journey-settings-open"; settingsScreen.lifetime = .keepAlways; add(settingsScreen)
        close.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 5))
        app.buttons["conversationSettings"].tap(); enabled(close)
        let header = app.navigationBars["대화 설정"]
        guard header.isHittable else { XCTFail("The Settings header must be hittable before the single dismissal drag."); return }
        let window = app.windows.firstMatch, windowFrame = window.frame
        let start = header.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = window.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85))
        let startPoint = start.screenPoint, endPoint = end.screenPoint
        guard windowFrame.height > 0, windowFrame.contains(startPoint), windowFrame.contains(endPoint),
              endPoint.y - startPoint.y >= windowFrame.height * 0.5 else {
            XCTFail("The dismissal drag must travel downward through at least half of the visible window without leaving it."); return
        }
        let geometry = XCTAttachment(string: "window=\(windowFrame); header=\(header.frame); start=\(startPoint); end=\(endPoint)")
        geometry.name = "journey-settings-dismiss-drag-geometry"; geometry.lifetime = .keepAlways; add(geometry)
        let beforeDrag = XCTAttachment(screenshot: app.screenshot())
        beforeDrag.name = "journey-settings-before-dismiss-drag"; beforeDrag.lifetime = .keepAlways; add(beforeDrag)
        start.press(forDuration: 0.1, thenDragTo: end)
        let dismissed = close.waitForNonExistence(timeout: 5)
        let afterDrag = XCTAttachment(screenshot: app.screenshot())
        afterDrag.name = "journey-settings-after-dismiss-drag"; afterDrag.lifetime = .keepAlways; add(afterDrag)
        XCTAssertTrue(dismissed)
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, 1)
        // While the answer plays, this request has no partial. An acoustic candidate, then an empty
        // and a backchannel recognition (each partial and final) reach the real receiveTranscript.
        let composerBefore = field(app).value as? String
        let emptyBefore = timelineLines(app, "emptyRecognition"), ignoredBefore = timelineLines(app, "backchannelIgnored")
        deliverVoiceFixture(app, "nativeEmptyCandidate")
        waitForVoiceEvent("playbackPausedForCandidate", in: app)
        waitForVoiceEvent("playbackResumed", in: app)
        waitForVoiceEvent("emptyRecognition", in: app, count: emptyBefore + 2)
        deliverVoiceFixture(app, "nativeBackchannelCandidate")
        waitForVoiceEvent("playbackPausedForCandidate", in: app, count: 2)
        waitForVoiceEvent("playbackResumed", in: app, count: 2)
        waitForVoiceEvent("backchannelIgnored", in: app, count: ignoredBefore + 2)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1, "An empty or backchannel final creates no message.")
        XCTAssertEqual((try trace(app)["submitted_ids"] as? [String])?.count, 1, "An empty or backchannel final creates no message.")
        XCTAssertEqual(field(app).value as? String, composerBefore, "Candidates must not write into the composer.")
        XCTAssertEqual(timelineLines(app, "playbackInterrupted"), 0, "Candidates must not cancel the answer.")
        XCTAssertEqual(timelineLines(app, "playbackFinished"), 0)
        XCTAssertTrue(app.buttons["sharedVoiceStop"].exists, "The answer continues after empty and backchannel finals.")
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, 1)
        // Each final ended its recognition request and a new one was started; the backchannel
        // candidate above was heard (paused the answer) on the request started after the empty final.
        XCTAssertEqual(timelineLines(app, "interruptionInputRestarted"), 2, "A final during the answer must start a new request.")
        // Negative control in the same turn: loud input and a useful final of the ended earlier request.
        let pausedBefore = timelineLines(app, "playbackPausedForCandidate")
        let staleBefore = timelineLines(app, "staleTranscriptRefused")
        deliverVoiceFixture(app, "nativePriorRequestCallbacks")
        waitForVoiceEvent("staleCandidateRefused", in: app)
        waitForVoiceEvent("staleTranscriptRefused", in: app, count: staleBefore + 1)
        XCTAssertEqual(try trace(app)["prior_request_same_turn"] as? [Bool], [true], "The earlier request must belong to this same turn.")
        XCTAssertEqual(timelineLines(app, "playbackPausedForCandidate"), pausedBefore, "A stale acoustic candidate must not pause the answer.")
        XCTAssertEqual(timelineLines(app, "playbackInterrupted"), 0, "The earlier request's final must not cancel the answer.")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1, "The earlier request's final must not send a message.")
        XCTAssertFalse((field(app).value as? String)?.contains("Late final from the earlier request") == true)
        XCTAssertTrue(app.buttons["sharedVoiceStop"].exists)
        // Recognition stopping with an error during the answer is shown, retried once, then reported.
        deliverVoiceFixture(app, "nativeRecognitionError")
        waitForVoiceEvent("interruptionInputFailed", in: app)
        waitForVoiceEvent("interruptionInputRestarted", in: app, count: 3)
        let status = app.staticTexts["sharedVoiceStatus"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertTrue(status.label.contains("음성 인식이 잠시 멈춰 다시 듣고 있어요"))
        deliverVoiceFixture(app, "nativeRecognitionError")
        waitForVoiceEvent("interruptionInputFailed", in: app, count: 2)
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertTrue(status.label.contains("말로 답변을 멈출 수 없게 됐어요"))
        XCTAssertEqual(timelineLines(app, "failed"), 0, "A recognition error must not end the answer through fail().")
        XCTAssertEqual(timelineLines(app, "playbackFinished"), 0)
        XCTAssertTrue(app.buttons["sharedVoiceStop"].exists, "Stop still ends the answer after recognition is unavailable.")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1)
        deliverPlaybackCompletion(app)
        waitForVoiceEvent("playbackFinished", in: app)
        waitForVoiceEvent("syntheticCaptureStarted", in: app, count: 2)
        valueContains(field(app), "Keep this spoken draft without sending")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1)
        app.buttons["sharedVoiceStop"].tap()
        deliverPlaybackCompletion(app)
        waitForVoiceEvent("stalePlaybackCallback", in: app)
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists, "A late playback callback must not revive listening after Stop.")
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, 2)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1)
        XCTAssertTrue((field(app).value as? String)?.contains("Keep this spoken draft without sending") == true)
        try evidence("journey-playback-delegate-stop", app: app)
    }
    // TC-0253
    @MainActor func testPlaybackEndPreservesTypedDraftAndExplainsWhyListeningStopped() throws {
        let app = launch("voice-playback-held"); signIn(app)
        enabled(app.buttons["sharedVoice"]); app.buttons["sharedVoice"].tap(); answer(app)
        waitForVoiceEvent("playbackStarted", in: app)
        // Synthesis EOF with no scheduled PCM buffer reaches the real controller while it speaks.
        let stoppedBefore = timelineLines(app, "stopped")
        deliverVoiceFixture(app, "nativeSynthesisEOF")
        waitForVoiceEvent("synthesisEOFWithoutPCM", in: app)
        XCTAssertEqual(timelineLines(app, "playbackFinished"), 0, "EOF alone must not complete playback.")
        XCTAssertEqual(timelineLines(app, "failed"), 0, "EOF must not go through fail().")
        XCTAssertEqual(timelineLines(app, "stopped"), stoppedBefore, "EOF must not stop the turn.")
        XCTAssertTrue(app.buttons["sharedVoiceStop"].exists, "The phase must not fall to idle.")
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, 1)
        // The turn is still speaking: the real playback completion below is still accepted once.
        let draft = field(app); draft.tap(); draft.typeText("Keep my next thought")
        deliverPlaybackCompletion(app)
        waitForVoiceEvent("draftPresent", in: app)
        let status = app.staticTexts["sharedVoiceStatus"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertTrue(status.label.contains("입력 중인 글을 남겨 두었어요"))
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        XCTAssertTrue((draft.value as? String)?.contains("Keep my next thought") == true)
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, 1)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1)
        try evidence("journey-playback-draft-preserved", app: app)
    }
    /// Delivers one external voice event to the real controller through its DEBUG settings entry.
    @MainActor private func deliverVoiceFixture(_ app: XCUIApplication, _ id: String) {
        settingsFixture(app, id).tap()
    }
    /// Opens the settings sheet and returns one DEBUG fixture row, enabled and on screen. The DEBUG voice rows sit
    /// below the account rows; since #4686 and #4728 (12-11) those fill the first screen, and a List does not
    /// create rows that are off screen. Bring the row on screen with real swipes, bounded.
    @MainActor private func settingsFixture(_ app: XCUIApplication, _ id: String) -> XCUIElement {
        app.buttons["conversationSettings"].tap()
        let button = app.buttons[id]
        var swipes = 0
        while !(button.exists && button.isHittable) && swipes < 4 { app.windows.firstMatch.swipeUp(); swipes += 1 }
        enabled(button, app: app)
        return button
    }
    @MainActor private func timelineLines(_ app: XCUIApplication, _ event: String) -> Int {
        ((diagnostic("nativeVoiceTimeline", in: app).value as? String) ?? "").split(separator: "\n")
            .filter { $0.split(separator: " ").dropFirst().first == Substring(event) }.count
    }
    @MainActor func testRealKoreanPlaybackCompletionReachesNextCaptureBoundary() throws {
        // This scenario opts into OS synthesis. Only Service and microphone
        // input are synthetic; absent Korean voice/callback is a failure, not a
        // fallback to the generic 400ms journey completion.
        let app = launch("voice-playback-real"); signIn(app)
        enabled(app.buttons["sharedVoice"]); app.buttons["sharedVoice"].tap()
        // One app snapshot per evaluation while real OS playback runs; live
        // queries took 9-30 s each in that window in run 44860149508 (#4432).
        var replyLabel: String?
        let replied = waitForSnapshot(app, timeout: 10) { root in
            replyLabel = self.snapshotNodes(root) { $0.identifier == "sharedReply" && $0.elementType == .staticText }.first?.label
            return replyLabel != nil
        }
        // Run 44907983994 shard 1: the screen stayed at "전송 대기" and the
        // 10 s wait ended after about 60 s, with no trace attached.
        if !replied { waitFailureEvidence(app, "real-playback-reply-wait-failure") }
        XCTAssertTrue(replied, "sharedReply must appear after the voice turn.")
        XCTAssertEqual(replyLabel, "HP Studio의 답변. 내일은 어떤 작은 일을 해 보고 싶나요?")
        waitForVoiceEvent("playbackStarted", in: app, timeout: 20)
        waitForVoiceEvent("playbackFinished", in: app, timeout: 20)
        // Completion came from owned PCM that the player node played, not from a bare synthesis EOF.
        XCTAssertEqual(timelineLines(app, "synthesisEOFWithoutPCM"), 0, "Real synthesis must schedule PCM before its EOF.")
        waitForVoiceEvent("syntheticCaptureStarted", in: app, count: 2)
        valueContains(field(app), "Keep this spoken draft without sending")
        app.buttons["sharedVoiceStop"].tap()
        // Save before assertions: a failure must retain the submitted words and
        // real playback events, not only a shallow XCTest snapshot.
        try evidence("journey-real-playback-before-count-assertions", app: app)
        let beforeAssertions = XCTAttachment(string: diagnostic("nativeVoiceTimeline", in: app).value as? String ?? "")
        beforeAssertions.name = "journey-real-playback-before-count-timeline"; beforeAssertions.lifetime = .keepAlways; add(beforeAssertions)
        XCTAssertEqual(try trace(app)["held_second_capture_endpoint_clock"] as? Bool, true)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1)
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, 2)
        let timeline = diagnostic("nativeVoiceTimeline", in: app).value as? String ?? ""
        XCTAssertFalse(timeline.contains("syntheticPlayback"))
        let playback = try XCTUnwrap(try trace(app)["requested_playback_voice"] as? [String: Any])
        let inventory = try XCTUnwrap(playback["inventory"] as? [[String: String]])
        let requested = try XCTUnwrap(playback["requested"] as? [String: String])
        let excludedTraits = UInt64(AVSpeechSynthesisVoice.Traits.isNoveltyVoice.rawValue)
            | UInt64(AVSpeechSynthesisVoice.Traits.isPersonalVoice.rawValue)
        let korean = try inventory.filter {
            let rawTraits = try XCTUnwrap(UInt64(try XCTUnwrap($0["platform_traits_raw"])))
            return $0["language"] == "ko-KR" && rawTraits & excludedTraits == 0
        }
        XCTAssertFalse(korean.isEmpty, "This actual OS playback journey requires an ordinary installed Korean voice.")
        // Read platform values directly, independently of the app's quality
        // bridge. Raw values identify cases; their numeric order is not a rank.
        let knownQualities: [AVSpeechSynthesisVoiceQuality] = [.premium, .enhanced, .default]
        let expected = knownQualities.compactMap { quality in
            korean.first { $0["platform_quality_raw"] == String(quality.rawValue) }
        }.first ?? korean.first
        XCTAssertEqual(requested, try XCTUnwrap(expected), "The actual utterance must request the best available Korean tier with stable ties.")
        XCTAssertEqual(playback["prefers_assistive_technology_settings"] as? Bool, true)
        XCTAssertEqual(playback["effective_voice"] as? String, "unobserved", "Accessibility may override the requested voice; callback completion is not an acoustic quality verdict.")
        let selection = XCTAttachment(string: String(data: try JSONSerialization.data(withJSONObject: playback, options: [.sortedKeys]), encoding: .utf8) ?? "")
        selection.name = "requested-korean-voice-inventory-not-effective-audio"; selection.lifetime = .keepAlways; add(selection)
        let observation = XCTAttachment(string: timeline); observation.name = "actual-os-korean-playback-synthetic-next-capture"; observation.lifetime = .keepAlways; add(observation)
        try evidence("journey-real-playback-handoff", app: app)
    }
    @MainActor func testSlowVoiceListEndsPlaybackKeepsReplyAndLateListCannotSpeak() throws {
        // The DEBUG voice list returns 13 s after the read starts, after the
        // controller's 10 s playback limit (#4432). Service and microphone
        // input are synthetic; the reply, deadline and fences are real.
        let app = launch("voice-inventory-slow"); signIn(app)
        enabled(app.buttons["sharedVoice"]); app.buttons["sharedVoice"].tap()
        let reply = app.staticTexts["sharedReply"]
        XCTAssertTrue(reply.waitForExistence(timeout: 10), "sharedReply must appear before the voice list returns.")
        waitForVoiceEvent("voiceInventoryTimedOut", in: app, timeout: 20)
        let status = app.staticTexts["sharedVoiceStatus"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertEqual(status.label, "한국어 읽기 음성을 사용할 수 없어요. 답변을 화면에서 확인해 주세요.")
        XCTAssertTrue(reply.exists, "The reply text stays on screen after voice playback ends.")
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        // The late list must arrive and must not start speech or fail again.
        waitForVoiceEvent("voiceInventoryLate", in: app, timeout: 10)
        let timeline = diagnostic("nativeVoiceTimeline", in: app).value as? String ?? ""
        let entries = timeline.split(separator: "\n").map { $0.split(separator: " ") }
        let timedOut = try XCTUnwrap(entries.first { $0.count == 3 && $0[1] == "voiceInventoryTimedOut" })
        XCTAssertEqual(timedOut[2], "speaking", "The limit ends a reply that is still in its speaking phase.")
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(Int(timedOut[0])), 10_000)
        XCTAssertFalse(entries.contains { $0.count == 3 && ["playbackQueued", "playbackStarted", "syntheticPlaybackQueued"].contains(String($0[1])) })
        XCTAssertEqual(entries.filter { $0.count == 3 && $0[1] == "failed" }.count, 1)
        XCTAssertEqual(status.label, "한국어 읽기 음성을 사용할 수 없어요. 답변을 화면에서 확인해 주세요.")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1)
        XCTAssertEqual(try trace(app)["speech_captures"] as? Int, 1)
        let observation = XCTAttachment(string: timeline); observation.name = "slow-voice-list-playback-limit"; observation.lifetime = .keepAlways; add(observation)
        try evidence("journey-slow-voice-list-fallback", app: app)
    }
    @MainActor private func waitForRegisteredResponse(in app: XCUIApplication) {
        let transport = diagnostic("nativeJourneyTrace", in: app)
        let registered = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let text = transport.value as? String, let bytes = text.data(using: .utf8),
                  let state = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any] else { return false }
            return (state["submitted_ids"] as? [String])?.count == 1
        }, object: transport)
        XCTAssertEqual(XCTWaiter.wait(for: [registered], timeout: 5), .completed)
    }
    @MainActor func testStopRacingAdmissionFailurePreservesTypedReasonAfterRelaunch() throws {
        let app = launch("response-stop-denied"); signIn(app)
        enabled(app.buttons["sharedVoice"]); app.buttons["sharedVoice"].tap()
        let stop = app.buttons["sharedResponseStop"]; enabled(stop)
        waitForRegisteredResponse(in: app); stop.tap()
        let reason = app.staticTexts["sharedError"]
        let denied = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS %@", "이 계정의 AI 이용 권한"), object: reason)
        XCTAssertEqual(XCTWaiter.wait(for: [denied], timeout: 10), .completed)
        XCTAssertFalse(app.staticTexts["sharedReply"].exists); XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        XCTAssertTrue(app.staticTexts["내 메시지. I want to understand my next step"].exists)
        let before = try trace(app), ids = try XCTUnwrap(before["submitted_ids"] as? [String])
        XCTAssertEqual(ids.count, 1); XCTAssertEqual(before["cancelled_requests"] as? [String], [])
        XCTAssertEqual(before["held_response_returns"] as? Int, 1)
        app.terminate(); app.launch(); _ = field(app)
        XCTAssertTrue(reason.waitForExistence(timeout: 5)); XCTAssertTrue(reason.label.contains("이 계정의 AI 이용 권한"))
        let reopened = try trace(app)
        XCTAssertEqual(reopened["submitted_ids"] as? [String], ids)
        XCTAssertEqual(reopened["speech_captures"] as? Int, 1); XCTAssertEqual(reopened["accepted_turns"] as? Int, 0)
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists); XCTAssertFalse(app.staticTexts["sharedReply"].exists)
        try evidence("journey-response-stop-denied", app: app)
    }
    @MainActor func testStopPendingVoiceResponseKeepsWordsAndDoesNotRestartAfterRelaunch() throws {
        let app = launch("response-stop"); signIn(app)
        enabled(app.buttons["sharedVoice"]); app.buttons["sharedVoice"].tap()
        let stop = app.buttons["sharedResponseStop"]; enabled(stop)
        XCTAssertTrue(stop.isHittable); XCTAssertGreaterThanOrEqual(stop.frame.height, 44)
        waitForRegisteredResponse(in: app)
        stop.tap()
        let cancelled = app.staticTexts["답변 받기를 중지했어요. 보낸 이야기는 남아 있어요."]
        XCTAssertTrue(cancelled.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        XCTAssertFalse(app.staticTexts["sharedReply"].exists)
        XCTAssertFalse(app.buttons["sharedResponseStop"].exists)
        let after = try trace(app), ids = try XCTUnwrap(after["submitted_ids"] as? [String])
        XCTAssertEqual(ids.count, 1)
        XCTAssertEqual(after["submitted_texts"] as? [String], ["I want to understand my next step"])
        XCTAssertEqual(after["cancelled_requests"] as? [String], ids)
        XCTAssertEqual(after["held_response_returns"] as? Int, 1, "The original POST transport delivers its error before cancel acknowledgement; actor callback order must not overwrite confirmation.")
        XCTAssertEqual(after["speech_captures"] as? Int, 1); XCTAssertEqual(after["accepted_turns"] as? Int, 0)
        XCTAssertTrue(app.staticTexts["내 메시지. I want to understand my next step"].exists)
        let expectedDraft = "Keep my separate draft"
        func exactDraft(_ stage: String) -> Bool {
            let input = field(app)
            let expectation = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", expectedDraft), object: input)
            let result = XCTWaiter.wait(for: [expectation], timeout: 10)
            let observation = XCTAttachment(string: "Observed value: " + (input.value as? String ?? "<non-string>") + "\n" + input.debugDescription)
            observation.name = "stop-voice-draft-" + stage; observation.lifetime = .keepAlways; add(observation)
            XCTAssertEqual(result, .completed, "Exact draft must be observed at " + stage + "; incomplete input must not be attributed to persistence.")
            return result == .completed
        }
        field(app).tap(); field(app).typeText(expectedDraft)
        guard exactDraft("before-termination") else { return }
        app.terminate(); app.launch(); _ = field(app)
        guard exactDraft("after-relaunch") else { return }
        XCTAssertTrue(cancelled.waitForExistence(timeout: 5))
        let reopened = try trace(app)
        XCTAssertEqual(reopened["submitted_ids"] as? [String], ids)
        XCTAssertEqual(reopened["cancelled_requests"] as? [String], ids)
        XCTAssertEqual(reopened["speech_captures"] as? Int, 1)
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists); XCTAssertFalse(app.staticTexts["sharedReply"].exists)
        try evidence("journey-response-stop", app: app)
    }
    @MainActor func testVoiceFinishingDuringHistorySyncSendsOnceAndResumesListening() throws {
        let app = launch("queued-voice"); signIn(app)
        app.buttons["conversationSettings"].tap()
        let refresh = app.buttons["새로 고침"]; enabled(refresh)
        XCTAssertTrue(refresh.isHittable); XCTAssertGreaterThanOrEqual(refresh.frame.height, 44)
        refresh.tap()
        _ = try waitForTraceCount("active_history_reads", atLeast: 1, in: app)
        // Refresh may overlap the sheet dismissal. A voice button behind an
        // open settings surface is not yet a usable touch target.
        XCTAssertTrue(app.buttons["새로 고침"].waitForNonExistence(timeout: 5), "Dismiss Settings before the single voice tap.")
        XCTAssertEqual(conversationProgressCount(app), 0, "The held history read must not restore the removed conversation spinner.")
        let voice = app.buttons["sharedVoice"]
        let ready = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            voice.exists && voice.isEnabled && voice.isHittable
                && !voice.frame.isEmpty && app.frame.contains(voice.frame)
        }, object: voice)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 5), .completed)
        XCTAssertEqual(conversationProgressCount(app), 0, "History activity is observed through the fixture barrier, not removed UI.")
        let before = try waitForTraceCount("active_history_reads", atLeast: 1, in: app)
        XCTAssertEqual(before["history_sync_automatic"] as? Bool, false, "This journey must hold the explicit Settings refresh, not an earlier quiet poll.")
        XCTAssertEqual(before["active_history_reads"] as? Int, 1)
        XCTAssertEqual(before["history_barrier_completions"] as? Int, 0)
        XCTAssertEqual(before["history_barrier_timeouts"] as? Int, 0)
        XCTAssertEqual(before["history_barrier_cancellations"] as? Int, 0)
        XCTAssertEqual(before["voice_start_attempts"] as? [String], [])
        XCTAssertEqual(before["speech_captures"] as? Int, 0)
        voice.tap()
        let transport = diagnostic("nativeJourneyTrace", in: app)
        let started = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let text = transport.value as? String, let bytes = text.data(using: .utf8),
                  let state = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any] else { return false }
            return (state["voice_start_attempts"] as? [String])?.first?.hasPrefix("mode=conversation;") == true
                && (state["speech_captures"] as? Int ?? 0) >= 1
        }, object: transport)
        XCTAssertEqual(XCTWaiter.wait(for: [started], timeout: 5), .completed, "One real tap must reach voice capture before waiting for its reply.")
        answer(app)
        valueContains(field(app), "Keep this spoken draft without sending")
        let stop = app.buttons["sharedVoiceStop"]; enabled(stop); stop.tap()
        let result = try trace(app)
        XCTAssertGreaterThanOrEqual(result["delayed_history_reads"] as? Int ?? 0, 1)
        XCTAssertGreaterThanOrEqual(result["speech_ended_during_history"] as? Int ?? 0, 1, "The fixture must actually overlap speech completion and history sync; merely delaying a request is insufficient evidence.")
        XCTAssertEqual(result["history_barrier_timeouts"] as? Int, 0, "The history response must be released by actual speech delivery, not a fixture timeout.")
        XCTAssertEqual(result["history_barrier_completions"] as? Int, 1, "The held history request must complete after actual speech delivery.")
        XCTAssertEqual(result["history_barrier_cancellations"] as? Int, 0, "A cancelled history request cannot prove speech and sync overlapped.")
        XCTAssertEqual(result["accepted_turns"] as? Int, 1)
        XCTAssertEqual((result["submitted_ids"] as? [String])?.count, 1)
        XCTAssertEqual(result["submitted_texts"] as? [String], ["I want to understand my next step"])
        XCTAssertGreaterThanOrEqual(result["speech_captures"] as? Int ?? 0, 2, "The queued request must retain its voice-reply continuation.")
        XCTAssertFalse(app.staticTexts["sharedError"].exists)
        try evidence("journey-queued-voice", app: app)
    }
    @MainActor func testSecondSpokenTurnSendsThroughQuietPeriodicHistoryAndStopKeepsTheNextDraft() throws {
        let app = launch("voice-periodic-poll"); signIn(app)
        let voice = app.buttons["sharedVoice"]; enabled(voice); voice.tap()
        let held = try waitForTraceCount("periodic_history_holds", atLeast: 1, in: app)
        XCTAssertEqual(held["history_sync_automatic"] as? Bool, true)
        XCTAssertEqual(held["active_history_reads"] as? Int, 1)
        XCTAssertEqual(held["speech_captures"] as? Int, 2)
        XCTAssertEqual(held["accepted_turns"] as? Int, 1)
        XCTAssertEqual(held["history_barrier_timeouts"] as? Int, 0)
        XCTAssertEqual(diagnosticValue("nativeJourneySyncProgress", in: app), "hidden", "A real periodic read must not insert progress into an already usable personal transcript.")
        XCTAssertEqual(conversationProgressCount(app), 0)
        XCTAssertTrue(app.buttons["sharedVoiceStop"].exists, "The second capture remains active during that read.")

        // Deliver only the external recognizer event after observing the held
        // read. This control never calls model.send or starts another capture.
        let finish = settingsFixture(app, "nativeSecondSpeechFinish")
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "settingsSyncing").firstMatch.exists)
        finish.tap()
        XCTAssertTrue(finish.waitForNonExistence(timeout: 5))
        _ = try waitForTraceCount("accepted_turns", atLeast: 2, in: app)
        waitForVoiceEvent("syntheticCaptureStarted", in: app, count: 3)
        let result = try trace(app)
        XCTAssertEqual(result["accepted_turns"] as? Int, 2)
        XCTAssertEqual(result["voice_endpoint_finishes"] as? Int, 0, "The second capture must end by its delivered final, not by endpoint silence.")
        XCTAssertEqual(result["voice_finalize_timeouts"] as? Int, 0, "No turn may be sent by the 4 s finalize timeout.")
        XCTAssertEqual(result["submitted_texts"] as? [String], ["I want to understand my next step", "I can send a second spoken thought"])
        let ids = result["submitted_ids"] as? [String] ?? []
        XCTAssertEqual(ids.count, 2); XCTAssertEqual(Set(ids).count, 2)
        XCTAssertEqual(result["periodic_history_holds"] as? Int, 1)
        XCTAssertEqual(result["second_speech_release_requests"] as? Int, 1)
        XCTAssertEqual(result["speech_ended_during_history"] as? Int, 1)
        XCTAssertEqual(result["history_barrier_completions"] as? Int, 1)
        XCTAssertEqual(result["history_barrier_timeouts"] as? Int, 0)
        XCTAssertEqual(result["history_barrier_cancellations"] as? Int, 0)
        XCTAssertFalse(app.staticTexts["sharedError"].exists)
        let timeline = diagnostic("nativeVoiceTimeline", in: app).value as? String ?? ""
        guard let firstStart = timeline.range(of: " start authorizing") else { XCTFail("Observe the actual voice start before judging continuity."); return }
        let activeTimeline = String(timeline[firstStart.lowerBound...])
        for event in [" stopped ", " background ", " scopeChanged ", " failed ", " interrupted ", " routeChanged "] {
            XCTAssertFalse(activeTimeline.contains(event), "No unrelated lifecycle action may silently end the two spoken turns.")
        }
        valueContains(field(app), "Keep this spoken draft without sending")
        app.buttons["sharedVoiceStop"].tap()
        XCTAssertTrue(app.buttons["sharedVoiceStop"].waitForNonExistence(timeout: 5))
        let traceNode = diagnostic("nativeJourneyTrace", in: app)
        let unexpected = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            guard let text = traceNode.value as? String,
                  let state = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any] else { return false }
            return (state["speech_captures"] as? Int ?? 0) > 3 || (state["accepted_turns"] as? Int ?? 0) > 2
        }, object: traceNode)
        unexpected.isInverted = true
        XCTAssertEqual(XCTWaiter.wait(for: [unexpected], timeout: 2), .completed)
        let stopped = try trace(app)
        XCTAssertEqual(stopped["speech_captures"] as? Int, 3)
        XCTAssertEqual(stopped["accepted_turns"] as? Int, 2)
        valueContains(field(app), "Keep this spoken draft without sending")
        try evidence("journey-second-voice-quiet-poll", app: app)
    }
    @MainActor func testBackgroundStopsCaptureAndPreservesUnsentDraftAcrossRelaunch() throws {
        let app = launch("voice-hold"); signIn(app)
        app.buttons["sharedDictate"].tap(); valueContains(field(app), "Keep this spoken draft without sending")
        XCUIDevice.shared.press(.home); app.activate()
        XCTAssertTrue(app.buttons["sharedVoiceStop"].waitForNonExistence(timeout: 5))
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0)
        app.terminate(); app.launch()
        valueContains(field(app), "Keep this spoken draft without sending")
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists, "A relaunch must not restart the microphone.")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0)
        app.buttons["sharedSend"].tap(); answer(app)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 1)
        try evidence("journey-background-draft", app: app)
    }
    @MainActor func testFailedSendRetainsOutboxAndRetriesSameRequestAfterRelaunch() throws {
        let app = launch("retry-once", arguments: ["--seed-retry-draft"])
        // This case passes every main screen of the conversation, so the sizes of their buttons are measured here.
        _ = field(app); try buttonsAreLargeEnough("signed out", app)
        signIn(app)
        // Runs 45828625133 and 45842954516: the typed characters arrived late; Send cleared the
        // field before they landed. This case tests the outbox, so the fixture seeds the unsent
        // account draft instead of typing it. Other gate cases cover typing into the composer.
        let input = field(app)
        XCTAssertEqual(input.value as? String, "Keep my unfinished question", "the unsent draft did not reach the field before Send")
        // Send is enabled only after the personal conversation arrives after sign-in
        // (canSend needs it). Typing used to cover that time; state it now.
        enabled(app.buttons["sharedSend"]); try buttonsAreLargeEnough("start page", app)
        app.buttons["sharedSend"].tap()
        enabled(app.buttons["sharedRetry"]); try buttonsAreLargeEnough("a send that failed", app)
        // What happened, then the way out, then the quieter actions; all on the edge of the message box.
        let failed = [app.staticTexts["sharedError"], app.buttons["sharedRetry"], app.buttons["sharedResponseStop"], app.buttons["retryConversationSync"]].map(\.frame)
        XCTAssertEqual(failed.map(\.minY), failed.map(\.minY).sorted(), "order of a failed send: \(failed)")
        // The notice holds the words and the one button, 14 pt inside its edge; the sign stands before the words.
        XCTAssertEqual(failed[1].minX, 30, accuracy: 1); XCTAssertGreaterThan(failed[0].minX, failed[1].minX)
        // Nothing runs here: the press gives the words back, so it does not promise to stop an answer.
        XCTAssertEqual(app.buttons["sharedResponseStop"].label, "입력란에 가져오기")
        let pendingWords = app.scrollViews["conversationTimeline"].staticTexts.matching(NSPredicate(
            format: "identifier == 'sharedMessage' AND label == %@", "내 메시지. Keep my unfinished question"
        )).firstMatch
        waitForTranscript(pendingWords, in: app)
        XCTAssertFalse(app.staticTexts["sharedReply"].exists)
        let before = try trace(app)
        let firstIDs = try XCTUnwrap(before["submitted_ids"] as? [String]); XCTAssertEqual(firstIDs.count, 1)
        XCTAssertEqual(before["accepted_turns"] as? Int, 0)
        app.terminate(); app.launch(); _ = field(app)
        let retry = app.buttons["sharedRetry"]; enabled(retry)
        waitForTranscript(pendingWords, in: app)
        XCTAssertTrue(retry.isHittable); XCTAssertGreaterThanOrEqual(retry.frame.width, 44); XCTAssertGreaterThanOrEqual(retry.frame.height, 44)
        let target = XCTAttachment(string: "Retry before single tap: frame=\(retry.frame), enabled=\(retry.isEnabled), hittable=\(retry.isHittable)")
        target.name = "retry-single-touch-target"; target.lifetime = .keepAlways; add(target)
        retry.tap(); answer(app); try buttonsAreLargeEnough("conversation", app)
        // The large question changes the look only: VoiceOver finds the reply once, with every word in order.
        let replies = snapshotNodes(try app.snapshot()) { $0.elementType == .staticText && $0.label.contains("What small change would make tomorrow better?") }
        XCTAssertEqual(replies.map(\.label), ["HP Studio의 답변. What small change would make tomorrow better?"])
        let after = try trace(app)
        XCTAssertEqual(after["retry_stages"] as? [String], ["touch", "attempt", "admitted", "post"])
        XCTAssertEqual(after["submitted_ids"] as? [String], [firstIDs[0], firstIDs[0]], "Retry must preserve the durable request ID.")
        XCTAssertEqual(after["submitted_texts"] as? [String], ["Keep my unfinished question", "Keep my unfinished question"])
        XCTAssertEqual(after["accepted_turns"] as? Int, 1)
        try evidence("journey-retry-outbox", app: app)
    }
    // TC-0777
    @MainActor func testOverlongDraftShowsLengthNoticeBlocksSendAndClearsWhenShortened() throws {
        let app = launch("retry-once", arguments: ["--seed-long-draft"]); signIn(app)
        let notice = app.staticTexts["draftLengthNotice"]
        let send = app.buttons["sharedSend"]
        XCTAssertTrue(notice.waitForExistence(timeout: 10), "A 4,001 unit draft must say why Send is unavailable.")
        XCTAssertTrue(notice.label.contains("4,000자"), notice.label)
        XCTAssertTrue(notice.label.contains("4,001"), notice.label)
        XCTAssertTrue(send.exists); XCTAssertFalse(send.isEnabled)
        var result = try trace(app)
        XCTAssertEqual(result["submitted_ids"] as? [String], [])
        XCTAssertEqual(result["accepted_turns"] as? Int, 0)
        // A relaunch restores the saved draft with the notice and no request.
        app.terminate(); app.launch(); _ = field(app)
        XCTAssertTrue(notice.waitForExistence(timeout: 10))
        XCTAssertFalse(send.isEnabled)
        result = try trace(app)
        XCTAssertEqual(result["submitted_ids"] as? [String], [])
        // One unit shorter: the notice goes and Send is on again.
        // Tap near the end of the text, so the caret is not at the start where Delete does nothing.
        let input = field(app); input.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.9)).tap()
        input.typeText(XCUIKeyboardKey.delete.rawValue)
        XCTAssertTrue(notice.waitForNonExistence(timeout: 10))
        enabled(send)
        // Over the limit again: the notice returns and Send is off.
        input.typeText("a")
        XCTAssertTrue(notice.waitForExistence(timeout: 10))
        XCTAssertFalse(send.isEnabled)
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
        input.typeText(XCUIKeyboardKey.delete.rawValue)
        XCTAssertTrue(notice.waitForNonExistence(timeout: 10))
        enabled(send); send.tap()
        let sent = try XCTUnwrap(try trace(app)["submitted_ids"] as? [String])
        XCTAssertEqual(sent.count, 1)
    }
    @MainActor func testSingleExplicitRetryQueuesBehindHeldPeriodicHistoryWithoutAutomaticReplay() throws {
        // The history fixture buttons sit in the first settings Section, so they stay on screen.
        let app = launch("retry-once", arguments: ["--hold-retry-history"]); signIn(app)
        let words = "Keep my unfinished question"
        field(app).tap(); field(app).typeText(words); app.buttons["sharedSend"].tap()
        enabled(app.buttons["sharedRetry"])
        let first = try trace(app), ids = try XCTUnwrap(first["submitted_ids"] as? [String])
        XCTAssertEqual(ids.count, 1); XCTAssertEqual(first["accepted_turns"] as? Int, 0)
        app.terminate(); app.launch(); _ = field(app)
        func armOrdinaryRead() throws {
            app.buttons["conversationSettings"].tap()
            let hold = app.buttons["nativeJourneyHoldHistory"]; enabled(hold); hold.tap()
            _ = try waitForTraceCount("active_history_reads", atLeast: 1, in: app)
            XCTAssertEqual(try trace(app)["history_sync_automatic"] as? Bool, true)
        }
        func releaseRead() {
            app.buttons["conversationSettings"].tap()
            let release = app.buttons["nativeJourneyReleaseHistory"]; enabled(release); release.tap()
        }
        // A read completing after restart without user intent must not replay the POST.
        // A tap on "대화 다시 확인" during that read is kept and done once after it (#5441); it sends nothing either.
        let check = app.buttons["retryConversationSync"]
        func reads(_ trace: [String: Any]) -> Int { (trace["paths"] as? [String] ?? []).filter { $0 == "GET /v1/me/reflection" }.count }
        try armOrdinaryRead()
        XCTAssertTrue(check.isEnabled, "A running read keeps the sync retry button on."); check.tap()
        XCTAssertTrue(check.waitForNonExistence(timeout: 5), "The press shows progress at once.")
        let waiting = try trace(app)
        XCTAssertEqual(waiting["active_history_reads"] as? Int, 1, "No second read beside the held one.")
        releaseRead()
        _ = try waitForTraceCount("history_barrier_completions", atLeast: 1, in: app)
        XCTAssertTrue(check.waitForExistence(timeout: 5))
        let checked = try trace(app)
        XCTAssertGreaterThan(reads(checked), reads(waiting), "The check runs after the held read.")
        XCTAssertEqual(checked["submitted_ids"] as? [String], ids)
        // #4456: a quiet periodic read keeps "대화 다시 확인" in place, so
        // "다시 보내기" does not move under the tap. Compare before and during the held read.
        let retry = app.buttons["sharedRetry"]
        let syncRetry = app.buttons["retryConversationSync"]
        XCTAssertTrue(retry.exists)
        let retryFrame = retry.frame, syncRetryShown = syncRetry.exists
        try armOrdinaryRead()
        XCTAssertEqual(syncRetry.exists, syncRetryShown, "A quiet read must not add or remove the sync retry button.")
        XCTAssertTrue(app.buttons["sharedResponseStop"].isEnabled, "A running read keeps the way back to the message box on.")
        assertSameFrame(retry.frame, retryFrame, "A quiet read must not move the retry button.")
        XCTAssertTrue(retry.isEnabled, "A background read must not swallow the user's explicit retry.")
        XCTAssertTrue(retry.isHittable)
        retry.tap() // Exactly one real tap; keep the original answer and receipt assertions.
        let node = diagnostic("nativeJourneyTrace", in: app)
        let touched = XCTNSPredicateExpectation(predicate: NSPredicate { object, _ in
            guard let raw = (object as? XCUIElement)?.value as? String,
                  let data = raw.data(using: .utf8),
                  let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
            return value["retry_stages"] as? [String] == ["touch"]
        }, object: node)
        XCTAssertEqual(XCTWaiter.wait(for: [touched], timeout: 5), .completed)
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], ids)
        // While the queued retry waits, the request is in flight and "다시 보내기" is hidden (#4799, 12-14:
        // SharedConversationView shows sharedRetry only while no send is in flight), so it cannot be tapped twice.
        // One snapshot shows the whole queued state (review g140): the person's exact words stay in the
        // conversation, the progress shows, and no retry is left. The trace read just before and just after that
        // snapshot shows the held read still holding the request back, so the snapshot is of the queued state.
        func stillHeld(_ phase: String) throws {
            let now = try trace(app)
            XCTAssertEqual(now["active_history_reads"] as? Int, 1, phase)
            XCTAssertEqual(now["retry_stages"] as? [String], ["touch"], phase)
            XCTAssertEqual(now["submitted_ids"] as? [String], ids, phase)
        }
        try stillHeld("before the queued snapshot")
        let window = app.frame
        var seen = "no snapshot"
        let queued = waitForSnapshot(app, timeout: 5) { root in
            let timelines = snapshotNodes(root) { $0.identifier == "conversationTimeline" }
            let lines = timelines.flatMap { timeline in snapshotNodes(timeline) { $0.elementType == .staticText && $0.label == "내 메시지. " + words } }
            let progress = snapshotNodes(root) { $0.identifier == "sharedResponseProgress" }
            let retries = snapshotNodes(root) { $0.identifier == "sharedRetry" }
            seen = "timelines=\(timelines.map(\.frame)) words=\(lines.map(\.frame)) progress=\(progress.map(\.frame)) retries=\(retries.count)"
            guard timelines.count == 1, progress.count == 1, retries.isEmpty else { return false }
            let visible = lines.contains { !$0.frame.isEmpty && timelines[0].frame.contains($0.frame) }
            return visible && !progress[0].frame.isEmpty && window.contains(progress[0].frame)
        }
        XCTAssertTrue(queued, "One queued intent must prevent a second retry tap, with the words and the progress in view: \(seen)")
        try stillHeld("after the queued snapshot")
        releaseRead(); answer(app)
        let after = try trace(app)
        XCTAssertEqual(after["retry_stages"] as? [String], ["touch", "attempt", "admitted", "post"])
        XCTAssertEqual(after["submitted_ids"] as? [String], [ids[0], ids[0]])
        XCTAssertEqual(after["submitted_texts"] as? [String], [words, words])
        XCTAssertEqual(after["accepted_turns"] as? Int, 1)
        XCTAssertEqual(after["history_barrier_timeouts"] as? Int, 0)
        XCTAssertEqual(after["history_barrier_completions"] as? Int, 2)
        try evidence("journey-explicit-retry-during-history", app: app)
    }
    @MainActor func testUnacknowledgedWordsStayVisibleWhenHistoryReusesIDWithDifferentText() throws {
        let app = launch("pending-text-mismatch"); signIn(app)
        let words = "Keep my original pending words"
        field(app).tap(); field(app).typeText(words); app.buttons["sharedSend"].tap()
        enabled(app.buttons["sharedRetry"])
        let timeline = app.scrollViews["conversationTimeline"]
        // The retained words are a sent message of this person, labelled as such since #4737 (12-11).
        let retained = timeline.staticTexts["내 메시지. " + words]
        let otherWords = timeline.staticTexts["내 메시지. Different words from history"]
        XCTAssertTrue(otherWords.waitForExistence(timeout: 5), "The mismatched snapshot must reach the real conversation view.")
        XCTAssertTrue(retained.exists, "A matching ID alone must not hide the retained original words.")
        waitForTranscript(otherWords, in: app); waitForTranscript(retained, in: app)
        let before = try trace(app), ids = try XCTUnwrap(before["submitted_ids"] as? [String])
        XCTAssertEqual(ids.count, 1); XCTAssertEqual(before["submitted_texts"] as? [String], [words])
        XCTAssertEqual(before["accepted_turns"] as? Int, 0)
        app.terminate(); app.launch(); _ = field(app)
        enabled(app.buttons["sharedRetry"])
        XCTAssertTrue(otherWords.waitForExistence(timeout: 5))
        XCTAssertTrue(retained.exists, "Relaunch must retain both the local request and its visible words.")
        waitForTranscript(otherWords, in: app); waitForTranscript(retained, in: app)
        let after = try trace(app)
        XCTAssertEqual(after["submitted_ids"] as? [String], ids, "Refreshing or reopening must not send another request.")
        XCTAssertEqual(after["accepted_turns"] as? Int, 0); XCTAssertEqual(after["speech_captures"] as? Int, 0)
        XCTAssertFalse(app.buttons["restoreFailedReflectionDraft"].exists, "An uncertain local request must not become a terminal failed turn.")
        try evidence("journey-pending-text-mismatch", app: app)
    }
    @MainActor private func historyReply(_ number: Int, account: Int = 1, in app: XCUIApplication) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "identifier == 'sharedReply' AND label BEGINSWITH %@", "HP Studio의 답변. Account \(account) answer \(number).")).firstMatch
    }
    @MainActor private func transcriptShows(_ element: XCUIElement, in app: XCUIApplication) -> Bool {
        guard element.exists else { return false }
        let frame = element.frame, viewport = app.scrollViews["conversationTimeline"].frame
        let intersection = frame.intersection(viewport)
        return frame.height > 0 && !intersection.isNull && intersection.height >= min(32, frame.height)
    }
    @MainActor private func waitForTranscript(_ element: XCUIElement, in app: XCUIApplication) {
        let visible = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in self.transcriptShows(element, in: app) }, object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [visible], timeout: 10), .completed, "The saved/latest reply must be inside the real transcript viewport, not merely in the accessibility tree.")
    }
    /// Reads one exact saved reply from a single accessibility snapshot.
    @MainActor private func snapshotShowsReply(_ root: XCUIElementSnapshot, number: Int, account: Int) -> Bool {
        let prefix = "HP Studio의 답변. Account \(account) answer \(number)."
        guard let viewport = snapshotNodes(root, { $0.identifier == "conversationTimeline" && $0.elementType == .scrollView }).first?.frame,
              let reply = snapshotNodes(root, { $0.identifier == "sharedReply" && $0.elementType == .staticText && $0.label.hasPrefix(prefix) }).first?.frame
        else { return false }
        let intersection = reply.intersection(viewport)
        return reply.height > 0 && !intersection.isNull && intersection.height >= min(32, reply.height)
    }
    @MainActor private func waitForReply(_ number: Int, account: Int = 1, in app: XCUIApplication) {
        let shown = waitForSnapshot(app, timeout: 10) { self.snapshotShowsReply($0, number: number, account: account) }
        XCTAssertTrue(shown, "The saved/latest reply \(number) must be inside the real transcript viewport, not merely in the accessibility tree.")
    }
    @MainActor private func signInToHistory(_ app: XCUIApplication, account: Int = 1) {
        let login = app.buttons["linkDesktop"]; enabled(login); login.tap()
        // One snapshot per evaluation. The former block issued four live
        // queries per evaluation; on hosted runners that allowed one or two
        // evaluations in 10s while the reply was already visible (#4432).
        // Every evaluation re-resolves the exact account/reply after adoption.
        let ready = waitForSnapshot(app, timeout: 10) { root in
            let blocking = self.snapshotNodes(root) { $0.elementType == .button && ["linkDesktop", "accountCancel"].contains($0.identifier) }
            return blocking.isEmpty && self.snapshotShowsReply(root, number: 40, account: account)
        }
        let result: XCTWaiter.Result = ready ? .completed : .timedOut
        if result != .completed {
            readinessFailure("history-account-\(account)-answer-40-not-ready", app: app, queries: [
                ("linkDesktop", app.buttons["linkDesktop"]), ("accountCancel", app.buttons["accountCancel"]),
                ("exact account \(account) answer 40", historyReply(40, account: account, in: app)),
                ("transcript viewport", app.scrollViews["conversationTimeline"])
            ])
        }
        XCTAssertEqual(result, .completed, "Completed account adoption must show the exact saved reply inside the real transcript viewport.")
        XCTAssertFalse(app.buttons["accountCancel"].exists)
    }
    @MainActor private func readOlderHistory(_ app: XCUIApplication) {
        let timeline = app.scrollViews["conversationTimeline"]
        timeline.swipeDown(); timeline.swipeDown()
        let latest = app.buttons["conversationLatest"]; enabled(latest)
        XCTAssertTrue(latest.isHittable)
        XCTAssertGreaterThanOrEqual(latest.frame.height, 44)
    }
    @MainActor private func advanceRemoteHistory(_ app: XCUIApplication, revision: Int) {
        // Advance only the isolated HTTP fixture; the real Refresh must apply it.
        app.buttons["conversationSettings"].tap()
        let close = app.buttons["closeConversationSettings"]
        XCTAssertTrue(close.waitForExistence(timeout: 5))
        let advance = app.buttons["nativeJourneyAdvanceHistory"]
        let settingsList = app.collectionViews.firstMatch
        XCTAssertTrue(settingsList.waitForExistence(timeout: 5))
        // SwiftUI List does not expose rows below its viewport. Reveal the fixture
        // control with real scrolling before one tap; never retry the action.
        for _ in 0..<4 {
            if advance.exists && advance.isHittable { break }
            settingsList.swipeUp()
        }
        enabled(advance)
        XCTAssertTrue(advance.isHittable)
        advance.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 5))
        app.buttons["conversationSettings"].tap()
        let refresh = app.buttons["새로 고침"]
        enabled(refresh)
        XCTAssertTrue(refresh.isHittable)
        refresh.tap()
        let applied = diagnostic("nativeJourneyLoadedRevision", in: app)
        let updated = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", String(revision)), object: applied)
        XCTAssertEqual(XCTWaiter.wait(for: [updated], timeout: 10), .completed)
    }
    @MainActor func testLogoutDuringHistorySyncWaitsOnceAndNeverSendsQueuedWords() throws {
        // Hosted accessibility traversal exceeded the 180s default; keep the existing 240s hard cap.
        executionTimeAllowance = 240
        // The history fixture buttons sit in the first settings Section, so they stay on screen.
        let app = launch("logout-sync"); signIn(app)
        let words = "Keep my queued thought"
        field(app).tap(); field(app).typeText(words)
        app.buttons["conversationSettings"].tap(); app.buttons["nativeJourneyHoldHistory"].tap()
        XCTAssertTrue(app.buttons["nativeJourneyHoldHistory"].waitForNonExistence(timeout: 5))
        // A periodic read may win the same real refresh slot. Usable history
        // deliberately hides its spinner; prove the held HTTP read itself.
        let transport = diagnostic("nativeJourneyTrace", in: app)
        // One live value read per evaluation. A failed run's trace already
        // showed the held read, but the four-query predicate was evaluated too
        // rarely inside 5s on a hosted runner. Snapshot values are truncated at
        // about 512 characters, so the value is read live (#4432).
        let deadline = Date().addingTimeInterval(5)
        var isHeld = false
        repeat {
            if let text = transport.value as? String, let bytes = text.data(using: .utf8),
               let value = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any] {
                isHeld = (value["delayed_history_reads"] as? Int) == 1
                    && (value["active_history_reads"] as? Int) == 1
                    && (value["history_barrier_completions"] as? Int) == 0
                    && (value["history_barrier_timeouts"] as? Int) == 0
                    && (value["history_barrier_cancellations"] as? Int) == 0
            }
            if !isHeld { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        } while !isHeld && Date() < deadline
        let holdResult: XCTWaiter.Result = isHeld ? .completed : .timedOut
        if holdResult != .completed {
            readinessFailure("logout-history-not-held", app: app, queries: [("transport", transport)])
        }
        XCTAssertEqual(holdResult, .completed, "Logout must overlap one genuinely held history response.")
        // Ordinary Send creates the durable local request during the held GET.
        // Logout must consume its scheduler intent without erasing those words.
        // The button is enabled only once the draft is registered and the conversation is ready.
        enabled(app.buttons["sharedSend"]); app.buttons["sharedSend"].tap()
        // The sent bubble is read aloud as "내 메시지. <words>".
        XCTAssertTrue(app.staticTexts["내 메시지. " + words].waitForExistence(timeout: 5))
        let requestID = try XCTUnwrap(diagnostic("nativeJourneyPendingRequestID", in: app).value as? String)
        XCTAssertFalse(requestID.isEmpty)
        app.buttons["conversationSettings"].tap()
        let logout = app.buttons["로그아웃"]
        XCTAssertTrue(logout.waitForExistence(timeout: 5))
        XCTAssertTrue(logout.isEnabled); XCTAssertTrue(logout.isHittable)
        logout.tap()
        let pending = app.descendants(matching: .any).matching(identifier: "sharedLoggingOut").firstMatch
        XCTAssertTrue(pending.waitForExistence(timeout: 5))
        XCTAssertTrue(logout.waitForNonExistence(timeout: 5), "The accepted action dismisses Settings while the read remains held.")
        XCTAssertFalse(app.buttons["linkDesktop"].exists, "Waiting is not confirmed logout.")
        XCTAssertFalse(app.buttons["sharedSend"].isEnabled)
        let waiting = try trace(app)
        // Barrier state first: if the held read already ended, say so instead
        // of reporting only its consequence (an early logout request).
        XCTAssertEqual(waiting["history_barrier_timeouts"] as? Int, 0, "The fixture hold must not expire before the explicit release.")
        XCTAssertEqual(waiting["history_barrier_cancellations"] as? Int, 0, "The app read budget must not cancel the held read before release.")
        XCTAssertEqual(waiting["history_barrier_completions"] as? Int, 0)
        XCTAssertEqual(waiting["active_history_reads"] as? Int, 1, "The same HTTP read must remain held after the one logout tap.")
        XCTAssertEqual(waiting["delayed_history_reads"] as? Int, 1)
        XCTAssertEqual(waiting["logout_requests"] as? Int, 0)
        XCTAssertEqual(waiting["submitted_ids"] as? [String], [])
        // Release only the synthetic HTTP response; never alter account/model state.
        app.buttons["conversationSettings"].tap()
        XCTAssertFalse(app.buttons["내 상황과 의도"].isEnabled)
        app.buttons["nativeJourneyReleaseHistory"].tap()
        enabled(app.buttons["linkDesktop"])
        let loggedOut = try trace(app)
        XCTAssertEqual(loggedOut["logout_requests"] as? Int, 1)
        XCTAssertEqual(loggedOut["logout_during_history"] as? Int, 0)
        XCTAssertEqual(loggedOut["history_barrier_completions"] as? Int, 1)
        XCTAssertEqual(loggedOut["history_barrier_cancellations"] as? Int, 0)
        XCTAssertEqual(loggedOut["submitted_ids"] as? [String], [])
        app.terminate(); app.launch(); signIn(app)
        XCTAssertEqual(try trace(app)["history_account"] as? Int, 2)
        XCTAssertFalse(app.staticTexts["내 메시지. " + words].exists)
        XCTAssertFalse((field(app).value as? String ?? "").contains(words))
        // A second explicit logout returns the fixture to account 1. Its actual
        // disk cache must retain the same local ID without sending it on login.
        app.buttons["conversationSettings"].tap(); enabled(app.buttons["로그아웃"]); app.buttons["로그아웃"].tap()
        signIn(app)
        XCTAssertTrue(app.staticTexts["내 메시지. " + words].waitForExistence(timeout: 5))
        XCTAssertEqual(diagnostic("nativeJourneyPendingRequestID", in: app).value as? String, requestID)
        let restored = try trace(app)
        XCTAssertEqual(restored["history_account"] as? Int, 1)
        XCTAssertEqual(restored["logout_requests"] as? Int, 2, "One revoke per explicit logout; restart must not retry it.")
        XCTAssertEqual(restored["submitted_ids"] as? [String], [])
        XCTAssertEqual(restored["accepted_turns"] as? Int, 0)
        try evidence("journey-logout-during-sync", app: app)
    }
    @MainActor func testLongHistoryRestoresLatestAcrossRelaunchConversationAndAccountSwitch() throws {
        let app = launch("long-history"); signInToHistory(app)
        XCTAssertEqual(try trace(app)["history_window_messages"] as? Int, 80)
        app.terminate(); app.launch()
        waitForReply(40, in: app)
        XCTAssertFalse(app.buttons["conversationLatest"].exists)
        // Warm a second 80-message cache, then leave it while reading old text.
        app.buttons["conversationHistory"].tap(); app.buttons["Saved desktop conversation"].tap()
        let peer = app.staticTexts.matching(NSPredicate(format: "identifier == 'sharedReply' AND label BEGINSWITH 'HP Studio의 답변. Desktop message 80.'")).firstMatch
        waitForTranscript(peer, in: app)
        readOlderHistory(app)
        XCTAssertFalse(transcriptShows(peer, in: app))
        app.buttons["conversationHistory"].tap(); app.buttons["나를 알아가는 대화"].tap()
        waitForReply(40, in: app)
        XCTAssertFalse(app.buttons["conversationLatest"].exists, "Equal message counts must not retain the other conversation's reading offset.")
        app.buttons["conversationSettings"].tap(); enabled(app.buttons["로그아웃"]); app.buttons["로그아웃"].tap()
        signInToHistory(app, account: 2)
        XCTAssertFalse(historyReply(40, account: 1, in: app).exists)
        let result = try trace(app)
        XCTAssertEqual(result["history_account"] as? Int, 2)
        XCTAssertTrue((result["submitted_ids"] as? [String] ?? []).isEmpty, "Opening, restoring and switching history must not send an AI request.")
        try evidence("journey-history-entry-and-switch", app: app)
    }
    // TC-0106
    @MainActor func testEightyMessageWindowFollowsNewTailWithoutInterruptingReading() throws {
        let app = launch("long-history", arguments: ["--journey-dark"]); signInToHistory(app)
        advanceRemoteHistory(app, revision: 82)
        waitForReply(41, in: app)
        XCTAssertEqual(try trace(app)["history_window_messages"] as? Int, 80, "The rollover changes identities, not message count.")
        readOlderHistory(app)
        let previouslyVisible = app.staticTexts.matching(identifier: "sharedReply").allElementsBoundByIndex.filter { transcriptShows($0, in: app) }.map(\.label)
        XCTAssertFalse(previouslyVisible.isEmpty, "The person must actually be reading an older answer.")
        advanceRemoteHistory(app, revision: 84)
        XCTAssertFalse(transcriptShows(historyReply(42, in: app), in: app), "A background history update must not force a reader to the newest answer.")
        XCTAssertTrue(previouslyVisible.contains { label in
            transcriptShows(app.staticTexts.matching(NSPredicate(format: "label == %@", label)).firstMatch, in: app)
        }, "An already-visible passage must remain in the reading viewport.")
        let latest = app.buttons["conversationLatest"]; enabled(latest)
        XCTAssertEqual(latest.label, "최신 메시지로", "The latest action needs an accessible label.")
        latest.tap()
        waitForReply(42, in: app)
        XCTAssertFalse(latest.exists)
        // A deliberate new send, unlike a background refresh, follows its reply.
        readOlderHistory(app)
        let input = field(app); input.tap(); input.typeText("My next question from this saved history")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        XCTAssertLessThanOrEqual(input.frame.maxY, app.keyboards.firstMatch.frame.minY)
        XCTAssertEqual(input.value as? String, "My next question from this saved history")
        enabled(app.buttons["sharedSend"]); app.buttons["sharedSend"].tap()
        waitForReply(43, in: app)
        let result = try trace(app)
        XCTAssertEqual(result["history_window_messages"] as? Int, 80)
        XCTAssertEqual(result["history_advances"] as? Int, 2)
        XCTAssertEqual((result["submitted_ids"] as? [String])?.count, 1)
        XCTAssertEqual(result["submitted_texts"] as? [String], ["My next question from this saved history"])
        try evidence("journey-history-rollover-and-reading", app: app)
    }
    // TC-0107
    // TC-1004
    @MainActor func testReducedMotionLargeTextAndKeyboardKeepLastMessageAndLatestActionReachable() throws {
        let app = launch("long-history", arguments: [
            "--journey-reduce-motion", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL"
        ])
        signInToHistory(app)
        readOlderHistory(app)
        let input = field(app); input.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        let latest = app.buttons["conversationLatest"]; enabled(latest)
        XCTAssertTrue(latest.isHittable, "The latest action must stay tappable with the keyboard and large text.")
        XCTAssertLessThanOrEqual(latest.frame.maxY, app.keyboards.firstMatch.frame.minY)
        let send = app.buttons["sharedSend"]
        XCTAssertTrue(input.isHittable, "The input must be tappable above the keyboard.")
        XCTAssertLessThanOrEqual(input.frame.maxY, app.keyboards.firstMatch.frame.minY)
        XCTAssertTrue(send.exists && send.isHittable, "Send must be tappable above the keyboard.")
        XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY)
        latest.tap()
        waitForReply(40, in: app)
        XCTAssertTrue(latest.waitForNonExistence(timeout: 5))
        XCTAssertTrue(historyReply(40, in: app).isHittable || transcriptShows(historyReply(40, in: app), in: app),
                      "The last message must be reachable above the keyboard.")
        XCTAssertTrue((try trace(app)["submitted_ids"] as? [String] ?? []).isEmpty)
    }
    // TC-0108
    @MainActor func testDiagnosticOverlayDoesNotChangeConversationFrameAndHelperReadsTrace() throws {
        let plain = launch("long-history", arguments: ["--journey-no-diagnostics"]); signInToHistory(plain)
        XCTAssertFalse(plain.descendants(matching: .any).matching(identifier: "nativeJourneyTrace").firstMatch.exists)
        let without = plain.scrollViews["conversationTimeline"].frame
        plain.terminate()
        let app = launch("long-history"); signInToHistory(app)
        let with = app.scrollViews["conversationTimeline"].frame
        assertSameFrame(with, without, "Diagnostics must not occupy conversation layout space.")
        XCTAssertEqual(try trace(app)["history_window_messages"] as? Int, 80)
    }
    @MainActor private func assertSingleRecordedQuestion(_ words: String, in app: XCUIApplication) {
        let question = app.scrollViews["conversationTimeline"].staticTexts.matching(NSPredicate(format: "label == %@ OR label == %@", words, "내 메시지. " + words))
        XCTAssertTrue(question.firstMatch.waitForExistence(timeout: 5))
        XCTAssertEqual(question.count, 1, "The recorded user bubble and request status must not repeat the question.")
    }
    @MainActor private func revealJourneySettingsControl(_ id: String, in app: XCUIApplication) -> XCUIElement {
        XCTAssertTrue(app.buttons["closeConversationSettings"].waitForExistence(timeout: 5))
        let control = app.buttons[id]
        // Settings uses a lazy list. Materialize offscreen fixture rows with
        // bounded real swipes before checking or tapping the requested control.
        for _ in 0..<4 where !(control.exists && control.isHittable) {
            app.windows.firstMatch.swipeUp()
        }
        return control
    }
    // TC-0526
    @MainActor func testSendShowsAnimatedProgressUntilReplyWithoutRetry() throws {
        let app = launch("pending-answer"); signIn(app)
        // This isolated journey has AI provider consent, as in the other signed-in
        // journeys. Only HTTP is held; typing, Send, queuing and rendering are real.
        let words = "분수를 설명해 줘"
        let input = field(app); input.tap(); input.typeText(words)
        XCTAssertEqual(input.value as? String, words)
        app.buttons["conversationSettings"].tap()
        let hold = revealJourneySettingsControl("nativeJourneyHoldHistory", in: app)
        enabled(hold); XCTAssertTrue(hold.isHittable); hold.tap()
        let held = try waitForTraceCount("active_history_reads", atLeast: 1, in: app)
        XCTAssertEqual(held["active_history_reads"] as? Int, 1)
        enabled(app.buttons["sharedSend"])
        app.buttons["sharedSend"].tap()

        func assertWaiting(_ phase: String) throws {
            // No wait-for-progress: the very first snapshot after Send must
            // already expose the indicator, including while POST is queued.
            let root = try app.snapshot()
            let indicators = snapshotNodes(root) { $0.identifier == "sharedResponseProgress" }
            XCTAssertEqual(indicators.count, 1, phase)
            let indicator = try XCTUnwrap(indicators.first)
            XCTAssertFalse(indicator.frame.isEmpty, phase)
            XCTAssertTrue(app.frame.contains(indicator.frame), phase)
            XCTAssertTrue(snapshotNodes(root) { $0.identifier == "sharedRetry" }.isEmpty, phase)
            XCTAssertTrue(snapshotNodes(root) { $0.identifier == "sharedReply" }.isEmpty, phase)
        }
        try assertWaiting("first update while queued behind history")
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
        app.buttons["conversationSettings"].tap()
        let releaseHistory = revealJourneySettingsControl("nativeJourneyReleaseHistory", in: app)
        enabled(releaseHistory); XCTAssertTrue(releaseHistory.isHittable); releaseHistory.tap()
        _ = try waitForTraceCount("pending_answer_posts", atLeast: 1, in: app)
        try assertWaiting("POST response is held")
        // Compare pixels of the visible spinner alone, not the keyboard, text,
        // a clock or a fixture counter. A static progress label cannot pass.
        let progress = app.descendants(matching: .any).matching(identifier: "sharedResponseProgress").firstMatch
        func pixels(_ screenshot: XCUIScreenshot) throws -> Data {
            let image = try XCTUnwrap(screenshot.image.cgImage)
            return try XCTUnwrap(image.dataProvider?.data) as Data
        }
        let first = progress.screenshot()
        let initialPixels = try pixels(first)
        let initialFrame = progress.frame
        let initialAttachment = XCTAttachment(screenshot: first)
        initialAttachment.name = "simulator-pending-spinner-first-frame"; initialAttachment.lifetime = .keepAlways; add(initialAttachment)
        var moved = false
        for _ in 0..<4 {
            RunLoop.current.run(until: Date().addingTimeInterval(0.17))
            try assertWaiting("still waiting for the same reply")
            let next = progress.screenshot()
            assertSameFrame(progress.frame, initialFrame, "Layout movement must not masquerade as spinner animation.")
            let nextPixels = try pixels(next)
            XCTAssertEqual(nextPixels.count, initialPixels.count)
            moved = moved || nextPixels != initialPixels
            let frame = XCTAttachment(screenshot: next)
            frame.name = "simulator-pending-spinner-frame"; frame.lifetime = .keepAlways; add(frame)
        }
        XCTAssertTrue(moved, "The rendered progress indicator must animate while the reply is held.")
        let before = try trace(app)
        XCTAssertEqual(before["submitted_texts"] as? [String], [words])
        XCTAssertEqual(before["accepted_turns"] as? Int, 0)
        XCTAssertEqual(before["history_barrier_completions"] as? Int, 1)
        XCTAssertEqual(before["history_barrier_timeouts"] as? Int, 0)
        XCTAssertEqual(before["history_barrier_cancellations"] as? Int, 0)
        app.buttons["conversationSettings"].tap()
        let releaseResponse = revealJourneySettingsControl("nativeJourneyReleaseResponse", in: app)
        enabled(releaseResponse); XCTAssertTrue(releaseResponse.isHittable); releaseResponse.tap()
        XCTAssertTrue(waitForSnapshot(app, timeout: 10) { root in
            guard !self.snapshotNodes(root, { $0.identifier == "sharedReply" }).isEmpty else { return false }
            XCTAssertTrue(self.snapshotNodes(root) { $0.identifier == "sharedResponseProgress" }.isEmpty,
                          "The first snapshot showing the answer must already remove progress.")
            XCTAssertTrue(self.snapshotNodes(root) { $0.identifier == "sharedRetry" }.isEmpty)
            return true
        })
        let after = try trace(app)
        XCTAssertEqual(after["submitted_texts"] as? [String], [words])
        XCTAssertEqual((after["submitted_ids"] as? [String])?.count, 1)
        XCTAssertEqual(after["accepted_turns"] as? Int, 1)
        XCTAssertEqual(after["pending_answer_releases"] as? Int, 1)
        try evidence("simulator-send-progress-to-reply", app: app)
    }
    /// An answer that the Service makes itself reads like any other answer: after sending, after a
    /// relaunch, and it gives way to the next message's answer.
    @MainActor func testServiceAnswerShowsAfterSendingAndRelaunchUntilTheNextMessage() throws {
        let app = launch("service-answer"); signIn(app)
        let words = "The first message", next = "The next message"
        func shown(_ root: XCUIElementSnapshot) -> Bool {
            self.snapshotNodes(root) { $0.elementType == .staticText && $0.identifier == "sharedReply" }.contains {
                $0.label.contains("이 내용은 AI에 보내지 않았어요") && $0.label.contains("자살예방상담전화 109") && $0.label.contains("청소년상담 1388")
            }
        }
        func assertNothingToRepair() {
            XCTAssertFalse(app.staticTexts["sharedError"].exists, "The message has its answer; nothing failed for the person.")
            XCTAssertFalse(app.buttons["sharedRetry"].exists)
            XCTAssertFalse(app.buttons["restoreFailedReflectionDraft"].exists)
        }
        field(app).tap(); field(app).typeText(words); tapComposerTargetOnce("sharedSend", app: app)
        XCTAssertTrue(waitForSnapshot(app, timeout: 10, shown), "The whole answer with both phone lines must be drawn.")
        assertSingleRecordedQuestion(words, in: app); assertNothingToRepair()
        try evidence("journey-service-answer-1-sent", app: app)

        app.terminate(); app.launch(); _ = field(app)
        XCTAssertTrue(waitForSnapshot(app, timeout: 10, shown), "The answer must be there after a relaunch.")
        assertSingleRecordedQuestion(words, in: app); assertNothingToRepair()
        try evidence("journey-service-answer-2-relaunched", app: app)

        field(app).tap(); field(app).typeText(next); tapComposerTargetOnce("sharedSend", app: app)
        XCTAssertTrue(waitForSnapshot(app, timeout: 10) { root in
            !self.snapshotNodes(root) { $0.identifier == "sharedReply" && $0.label.contains("What small change would make tomorrow better?") }.isEmpty
        }, "The next message gets its own answer.")
        XCTAssertFalse(shown(try app.snapshot()), "The Service no longer sends its own answer.")
        assertNothingToRepair()
        let after = try trace(app)
        XCTAssertEqual(after["submitted_texts"] as? [String], [words, next], "Each message goes out once.")
        try evidence("journey-service-answer-3-next-message", app: app)
    }
    // TC-0527
    @MainActor func testRecordedFailureRestoresDraftAcrossRelaunchAndExplicitlySendsNewID() throws {
        let app = launch("recorded-failure"); signIn(app)
        let words = "Keep this recorded failed question"
        field(app).tap(); field(app).typeText(words); app.buttons["sharedSend"].tap()
        enabled(app.buttons["restoreFailedReflectionDraft"])
        assertSingleRecordedQuestion(words, in: app)
        XCTAssertGreaterThanOrEqual(app.buttons["restoreFailedReflectionDraft"].frame.height, 44)
        XCTAssertTrue(app.buttons["restoreFailedReflectionDraft"].isHittable)
        enabled(app.buttons["sharedRetry"])
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "sharedResponseProgress").firstMatch.exists)
        let error = app.staticTexts["sharedError"]
        XCTAssertTrue(error.exists)
        XCTAssertEqual(error.label, "연결하지 못했어요. 인터넷 상태를 확인하고 다시 시도해 주세요. 작성한 글은 남아 있어요.")
        let before = try trace(app), ids = try XCTUnwrap(before["submitted_ids"] as? [String])
        XCTAssertEqual(ids.count, 1); XCTAssertEqual(before["failed_turns"] as? Int, 1)
        XCTAssertEqual(before["accepted_turns"] as? Int, 0)
        app.terminate(); app.launch(); _ = field(app)
        let restore = app.buttons["restoreFailedReflectionDraft"]; enabled(restore)
        enabled(app.buttons["sharedRetry"])
        XCTAssertTrue(error.exists)
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "sharedResponseProgress").firstMatch.exists)
        assertSingleRecordedQuestion(words, in: app)
        restore.tap()
        XCTAssertEqual(field(app).value as? String, words)
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], ids, "Restoring is local writing, not a new request.")
        XCTAssertFalse(app.buttons["sharedVoiceStop"].exists)
        app.terminate(); app.launch(); _ = field(app)
        XCTAssertEqual(field(app).value as? String, words)
        assertSingleRecordedQuestion(words, in: app)
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], ids, "Restart must not dispatch the restored draft.")
        enabled(app.buttons["sharedSend"]); app.buttons["sharedSend"].tap(); answer(app)
        let after = try trace(app), newIDs = try XCTUnwrap(after["submitted_ids"] as? [String])
        XCTAssertEqual(newIDs.count, 2); XCTAssertEqual(newIDs.first, ids.first)
        XCTAssertNotEqual(newIDs[1], ids[0], "Only the explicit Send creates a fresh request at the reconciled revision.")
        XCTAssertEqual(after["submitted_texts"] as? [String], [words, words])
        XCTAssertEqual(after["failed_turns"] as? Int, 1); XCTAssertEqual(after["accepted_turns"] as? Int, 1)
        try evidence("journey-recorded-failure-recovery", app: app)
    }
    @MainActor func testRecordedFailureCannotReplaceExistingDraft() throws {
        let app = launch("recorded-failure"); signIn(app)
        field(app).tap(); field(app).typeText("The recorded failed question"); app.buttons["sharedSend"].tap()
        enabled(app.buttons["restoreFailedReflectionDraft"])
        field(app).tap(); field(app).typeText("My different unfinished thought")
        XCTAssertFalse(app.buttons["restoreFailedReflectionDraft"].isEnabled)
        app.terminate(); app.launch(); _ = field(app)
        XCTAssertEqual(field(app).value as? String, "My different unfinished thought")
        XCTAssertTrue(app.buttons["restoreFailedReflectionDraft"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["restoreFailedReflectionDraft"].isEnabled)
        let result = try trace(app)
        XCTAssertEqual((result["submitted_ids"] as? [String])?.count, 1)
        XCTAssertEqual(result["failed_turns"] as? Int, 1); XCTAssertEqual(result["accepted_turns"] as? Int, 0)
        try evidence("journey-recorded-failure-collision", app: app)
    }
    /// The fixture answers the deletion with a server error, and the conversation is read again every 4 seconds.
    // TC-0984
    @MainActor func testWordsAfterAnUnconfirmedAccountDeletionStayUntilThePersonChecksAgain() {
        let app = launch("first-answer"); signIn(app)
        app.buttons["conversationSettings"].tap()
        let settings = app.collectionViews["conversationSettingsList"], entry = settings.buttons["deleteAccountEntry"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        for _ in 0..<6 where !(entry.exists && entry.isHittable) { settings.swipeUp() }
        entry.tap()
        let confirm = app.buttons["confirmAccountDeletion"].firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 10)); confirm.tap()
        let error = app.staticTexts["sharedError"]
        XCTAssertTrue(error.waitForExistence(timeout: 20))
        // Longer than two reads.
        XCTAssertFalse(error.waitForNonExistence(timeout: 10), "A read must not wipe how the deletion ended.")
        XCTAssertEqual(error.label, "계정이 삭제됐는지 확인하지 못했어요. 인터넷을 확인하고, 아직 로그인되어 있으면 다시 눌러 주세요.")
        let again = app.buttons["retryConversationSync"]
        enabled(again); again.tap()
        XCTAssertTrue(error.waitForNonExistence(timeout: 15))
    }
    // TC-0109
    // TC-0528
    @MainActor func testAIAdmissionDenialRemainsVisibleAfterHistoryRefreshAndRelaunch() throws {
        let app = launch("access-denied"); signIn(app)
        func leaveEmptyContextError() {
            func reveal(_ element: XCUIElement, in container: XCUIElement) {
                XCTAssertTrue(container.waitForExistence(timeout: 5))
                for _ in 0..<5 {
                    if element.exists && element.isHittable && container.frame.contains(element.frame) { break }
                    if element.exists && element.frame.minY < container.frame.minY { container.swipeDown() }
                    else { container.swipeUp() }
                }
                if !element.exists || !element.isHittable || !container.frame.contains(element.frame) {
                    let hierarchy = app.debugDescription
                    let attachment = XCTAttachment(string: hierarchy)
                    attachment.name = "context-before-admission-failure"; attachment.lifetime = .keepAlways; add(attachment)
                    for row in hierarchy.components(separatedBy: "\n") { print("error: context-before-admission-failure: \(row)") }
                }
                XCTAssertTrue(element.exists && element.isHittable)
                XCTAssertTrue(element.exists && container.frame.contains(element.frame))
            }
            app.buttons["conversationSettings"].tap()
            let settings = app.collectionViews["conversationSettingsList"]
            let entry = settings.buttons["내 상황과 의도"]
            reveal(entry, in: settings); entry.tap()
            XCTAssertTrue(settings.waitForNonExistence(timeout: 5))
            let form = app.collectionViews["conversationContextForm"]
            let share = form.buttons["대화에 공유할 글 만들기"]
            reveal(share, in: form); share.tap()
            let emptyError = form.staticTexts["sharedError"]
            reveal(emptyError, in: form)
            XCTAssertEqual(emptyError.label, "공유하고 싶은 내용 한 가지만 적어도 괜찮아요.")
            // Close without editing context: the next question must retire this error.
            app.navigationBars["내 상황과 의도"].buttons["닫기"].tap()
            XCTAssertTrue(form.waitForNonExistence(timeout: 5))
        }
        leaveEmptyContextError()
        let words = "Do not lose the reason this cannot send"
        let input = field(app); input.tap(); input.typeText(words)
        app.buttons["sharedSend"].tap()
        let error = app.staticTexts["sharedError"]
        let shown = error.waitForExistence(timeout: 10)
        if !shown {
            // #4432 F25: keep the state of the first miss before XCTest stops the case. Read after the wait; the
            // assertion below is unchanged. No second tap, longer wait or alternate oracle.
            let traceElement = app.descendants(matching: .any).matching(identifier: "nativeJourneyTrace").firstMatch
            let observation = traceElement.exists ? (traceElement.value as? String ?? "native journey trace value absent") : "native journey trace absent"
            let trace = XCTAttachment(string: observation); trace.name = "admission-error-missing-synthetic-trace"; trace.lifetime = .keepAlways; add(trace)
            let hierarchy = XCTAttachment(string: app.debugDescription); hierarchy.name = "admission-error-missing-hierarchy"; hierarchy.lifetime = .keepAlways; add(hierarchy)
        }
        XCTAssertTrue(shown); enabled(app.buttons["restoreFailedReflectionDraft"])
        XCTAssertTrue(error.label.contains("AI 이용 권한"))
        enabled(app.buttons["sharedRetry"])
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "sharedResponseProgress").firstMatch.exists)
        assertSingleRecordedQuestion(words, in: app)
        XCTAssertFalse(app.staticTexts["sharedReply"].exists)
        let before = try trace(app)
        let paths = try XCTUnwrap(before["paths"] as? [String]), ids = try XCTUnwrap(before["submitted_ids"] as? [String])
        let post = try XCTUnwrap(paths.lastIndex(of: "POST /v1/me/reflection/turns"))
        XCTAssertTrue(paths.dropFirst(post + 1).contains("GET /v1/me/reflection"), "A successful history refresh must not erase the failed turn's reason.")
        XCTAssertEqual(before["failed_turns"] as? Int, 1); XCTAssertEqual(ids.count, 1)
        app.terminate(); app.launch(); _ = field(app)
        enabled(app.buttons["restoreFailedReflectionDraft"])
        XCTAssertTrue(error.waitForExistence(timeout: 10)); XCTAssertTrue(error.label.contains("AI 이용 권한"))
        enabled(app.buttons["sharedRetry"])
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "sharedResponseProgress").firstMatch.exists)
        assertSingleRecordedQuestion(words, in: app)
        // Hold an actual ordinary periodic GET. The existing failed request is
        // local recovery data: reading history must not disable its restore.
        app.buttons["conversationSettings"].tap()
        let hold = revealJourneySettingsControl("nativeJourneyHoldHistory", in: app)
        XCTAssertTrue(hold.waitForExistence(timeout: 5)); XCTAssertTrue(hold.isHittable)
        hold.tap()
        let held = try waitForTraceCount("active_history_reads", atLeast: 1, in: app)
        XCTAssertEqual(held["active_history_reads"] as? Int, 1)
        XCTAssertEqual(held["delayed_history_reads"] as? Int, 1)
        XCTAssertEqual(held["history_sync_automatic"] as? Bool, true)
        XCTAssertEqual(held["history_barrier_completions"] as? Int, 0)
        XCTAssertEqual(held["history_barrier_timeouts"] as? Int, 0)
        XCTAssertEqual(held["history_barrier_cancellations"] as? Int, 0)
        let restore = app.buttons["restoreFailedReflectionDraft"]
        if !restore.isEnabled || !restore.isHittable {
            readinessFailure("failed-draft-held-history", app: app, queries: [("restore", restore), ("input", field(app))])
        }
        XCTAssertTrue(restore.isEnabled); XCTAssertTrue(restore.isHittable)
        restore.tap()
        let restoredInput = field(app)
        if restoredInput.value as? String != words {
            readinessFailure("failed-draft-after-tap", app: app, queries: [("restore", restore), ("input", restoredInput)])
        }
        XCTAssertEqual(restoredInput.value as? String, words)
        let released = try waitForTraceCount("failed_draft_history_applications", atLeast: 1, in: app)
        XCTAssertEqual(released["failed_draft_restore_attempts"] as? [Bool], [true])
        XCTAssertEqual(released["restored_failed_drafts"] as? Int, 1)
        XCTAssertEqual(released["history_barrier_completions"] as? Int, 1)
        XCTAssertEqual(released["active_history_reads"] as? Int, 0)
        XCTAssertEqual(released["history_barrier_timeouts"] as? Int, 0)
        XCTAssertEqual(released["history_barrier_cancellations"] as? Int, 0)
        XCTAssertEqual(field(app).value as? String, words, "The completed GET must keep the restored local draft.")
        app.terminate(); app.launch(); _ = field(app)
        XCTAssertEqual(field(app).value as? String, words)
        XCTAssertFalse(app.buttons["restoreFailedReflectionDraft"].isEnabled)
        XCTAssertTrue(app.buttons["sharedRetry"].exists)
        XCTAssertFalse(app.buttons["sharedRetry"].isEnabled, "Retry must preserve the already restored draft.")
        XCTAssertTrue(error.label.contains("AI 이용 권한"))
        XCTAssertFalse(app.descendants(matching: .any).matching(identifier: "sharedResponseProgress").firstMatch.exists)
        let after = try trace(app)
        XCTAssertEqual(after["accepted_turns"] as? Int, 0); XCTAssertEqual(after["failed_turns"] as? Int, 1)
        XCTAssertEqual(after["submitted_ids"] as? [String], ids, "Restore/relaunch cannot resend, replay or invent free access.")
        XCTAssertEqual(after["browser_callbacks"] as? Int, before["browser_callbacks"] as? Int)
        XCTAssertEqual((after["paths"] as? [String] ?? []).filter { $0 == "POST /v1/auth/native/exchange" }.count, 1, "A recorded admission failure must not trigger browser login again.")
        // Keep every original restore/relaunch assertion above. Then exercise a
        // second empty share followed by the visible Retry -> Send recovery path.
        let restored = field(app)
        // Relaunch does not preserve the caret. Tap past the final line before
        // backspacing so a center tap cannot leave the suffix of the saved draft.
        restored.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.95)).tap()
        restored.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: words.count))
        let emptied = composerEmptied(app)
        if !emptied {
            readinessFailure("admission-retry-composer-not-empty", app: app, queries: [("input", field(app))])
        }
        XCTAssertTrue(emptied, "The restored draft must be empty before Retry; actual: \(String(describing: field(app).value))")
        XCTAssertFalse(app.buttons["sharedSend"].isEnabled, "The empty draft must reach the model before Retry.")
        leaveEmptyContextError()
        enabled(app.buttons["sharedRetry"]); app.buttons["sharedRetry"].tap()
        XCTAssertEqual(field(app).value as? String, words)
        enabled(app.buttons["sharedSend"]); app.buttons["sharedSend"].tap()
        enabled(app.buttons["restoreFailedReflectionDraft"])
        XCTAssertTrue(error.waitForExistence(timeout: 10))
        XCTAssertTrue(error.label.contains("AI 이용 권한"))
        XCTAssertNotEqual(error.label, "공유하고 싶은 내용 한 가지만 적어도 괜찮아요.")
        let retried = try trace(app)
        let retriedPaths = try XCTUnwrap(retried["paths"] as? [String])
        let retriedPost = try XCTUnwrap(retriedPaths.lastIndex(of: "POST /v1/me/reflection/turns"))
        XCTAssertTrue(retriedPaths.dropFirst(retriedPost + 1).contains("GET /v1/me/reflection"))
        XCTAssertEqual(retried["failed_turns"] as? Int, 2)
        XCTAssertEqual(retried["accepted_turns"] as? Int, 0)
        let retriedIDs = try XCTUnwrap(retried["submitted_ids"] as? [String])
        XCTAssertEqual(retriedIDs.count, 2)
        XCTAssertEqual(retriedIDs.first, ids.first)
        XCTAssertNotEqual(retriedIDs.last, ids.first)
        try evidence("journey-admission-denied", app: app)
    }
    @MainActor func testExpiredSignInLeavesActionableFailureInsteadOfInfiniteChecking() throws {
        let app = launch("sign-in-expired", classQuestions: ["Keep this thought even when login fails"])
        let row = app.scrollViews["emptyStartQuestions"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()
        let chip = row.buttons["emptyStartQuestion1"]
        XCTAssertEqual(chip.label, "Keep this thought even when login fails")
        chip.tap()
        XCTAssertEqual(field(app).value as? String, "Keep this thought even when login fails")
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
        let start = app.buttons["linkDesktop"]; enabled(start); start.tap()
        XCTAssertTrue(app.staticTexts["sharedError"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.staticTexts["sharedError"].label, "로그인 시간이 지났어요. 다시 시작해 주세요.", "A state-validated expiry callback, not a generic network timeout, must exercise this branch.")
        enabled(start); XCTAssertFalse(app.buttons["accountCancel"].exists)
        XCTAssertEqual(field(app).value as? String, "Keep this thought even when login fails")
        XCTAssertTrue(field(app).isEnabled)
        let result = try trace(app)
        XCTAssertEqual(result["accepted_turns"] as? Int, 0)
        XCTAssertEqual(result["browser_callbacks"] as? Int, 1)
        XCTAssertFalse((result["paths"] as? [String] ?? []).contains("POST /v1/auth/native/exchange"))
        app.terminate(); app.launch()
        XCTAssertEqual(field(app).value as? String, "Keep this thought even when login fails")
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0)
        try evidence("journey-login-failure", app: app)
        app.terminate()
        app.launchEnvironment["HP_NATIVE_JOURNEY"] = "first-answer"
        app.launch()
        signIn(app)
        XCTAssertEqual(field(app).value as? String, "Keep this thought even when login fails")
        XCTAssertFalse(row.exists)
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
    }
    @MainActor func testSignInNetworkTimeoutIsNotPresentedAsExpiredLogin() throws {
        let app = launch("sign-in-network-failure")
        let words = "Keep this thought after a network failure"
        let input = field(app); input.tap(); input.typeText(words)
        let login = app.buttons["linkDesktop"]; enabled(login); login.tap()
        let error = app.staticTexts["sharedError"]
        XCTAssertTrue(error.waitForExistence(timeout: 10))
        XCTAssertFalse(error.label.contains("로그인 시간이 지났어요"))
        enabled(login); XCTAssertFalse(app.buttons["accountCancel"].exists)
        XCTAssertEqual(field(app).value as? String, words)
        let result = try trace(app)
        XCTAssertEqual(result["browser_callbacks"] as? Int, 0)
        XCTAssertEqual(result["submitted_ids"] as? [String], [])
        XCTAssertFalse((result["paths"] as? [String] ?? []).contains("POST /v1/auth/native/exchange"))
        app.terminate(); app.launch()
        XCTAssertEqual(field(app).value as? String, words)
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
        try evidence("journey-login-network-failure-not-expiry", app: app)
    }
    /// `input.isEnabled && input.isHittable`, read once in the same order (isHittable only when enabled). When it is
    /// false, the two values it was decided from are attached (#4432 F21: run 45338232297 failed here and the log
    /// could not tell which half was false). The returned value is the one recorded; nothing is read twice.
    /// Only after the value is decided, and only when it is false, the field's snapshot frame, the window, the centre
    /// point XCTest would use, whether a keyboard exists and the app hierarchy are attached (#4432: main runs 45828625133
    /// and 45860675447 recorded `isHittable=false` with the field drawn and uncovered). No wait, tap or retry is added.
    @MainActor private func composerReachable(_ input: XCUIElement, app: XCUIApplication) -> Bool {
        let enabled = input.isEnabled
        let hittable: Bool? = enabled ? input.isHittable : nil
        let reachable = enabled && hittable == true
        if !reachable {
            let field: String
            do {
                let snapshot = try input.snapshot()
                field = "frame=\(snapshot.frame) identifier=\(snapshot.identifier) type=\(snapshot.elementType.rawValue)"
            } catch { field = "snapshot unavailable: \(error)" }
            let centre = input.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).screenPoint
            let record = XCTAttachment(string: "isEnabled=\(enabled) isHittable=\(hittable.map { String($0) } ?? "not read (disabled)")"
                + "\n\(field) centre=\(centre) window=\(app.frame) keyboard=\(app.keyboards.firstMatch.exists)")
            record.name = "composer-reachability"; record.lifetime = .keepAlways; add(record)
            let hierarchy = XCTAttachment(string: app.debugDescription)
            hierarchy.name = "composer-reachability-hierarchy"; hierarchy.lifetime = .keepAlways; add(hierarchy)
        }
        return reachable
    }
    // Scenario review:60873:REQ-0974:1
    // Scenario review:60873:TC-1005:1
    // TC-1005
    @MainActor func testFirstUseLargeTextDarkAndKeyboardKeepComposerReachable() throws {
        let app = launch("first-answer", arguments: ["--journey-dark", "-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        XCTAssertTrue(app.staticTexts["firstQuestion"].waitForExistence(timeout: 5))
        let dark = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == 'dark'"), object: diagnostic("nativeJourneyAppearance", in: app))
        XCTAssertEqual(XCTWaiter.wait(for: [dark], timeout: 5), .completed, "Observe the actual view environment, not just a launch preference.")
        let input = field(app)
        XCTAssertTrue(composerReachable(input, app: app))
        try evidence("journey-first-use-dark-large-text", app: app)
        let thought = "This is my first thought\nI have more to say\nI want to understand it\nAnd keep these words\nBefore I sign in"
        input.tap(); input.typeText(thought)
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        let login = app.buttons["linkDesktop"]
        XCTAssertTrue(input.isHittable && login.isHittable)
        XCTAssertLessThanOrEqual(input.frame.maxY, app.keyboards.firstMatch.frame.minY)
        XCTAssertGreaterThanOrEqual(input.frame.minY, app.navigationBars.firstMatch.frame.maxY)
        XCTAssertLessThanOrEqual(login.frame.maxY, app.keyboards.firstMatch.frame.minY)
        XCTAssertGreaterThanOrEqual(login.frame.height, 44)
        XCTAssertFalse(app.buttons["conversationPrivacy"].exists, "The expanded disclosure must not crowd the editor while the keyboard is up; it remains in Settings.")
        XCTAssertEqual(field(app).value as? String, thought)
        XCTAssertTrue((try trace(app)["paths"] as? [String] ?? []).isEmpty)
        try evidence("journey-first-use-dark-large-text-keyboard", app: app)
        signIn(app)
        let send = app.buttons["sharedSend"]
        let signedInInput = field(app)
        XCTAssertTrue(composerReachable(signedInInput, app: app))
        if !app.keyboards.firstMatch.exists { signedInInput.tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        enabled(send)
        XCTAssertTrue(send.isHittable, "Send must be tappable above the keyboard in large text and dark mode.")
        XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY)
        XCTAssertLessThanOrEqual(signedInInput.frame.maxY, app.keyboards.firstMatch.frame.minY)
        XCTAssertGreaterThanOrEqual(send.frame.width, 44)
        XCTAssertGreaterThanOrEqual(send.frame.height, 44)
        send.tap()
        // The last message is the reply to this send: it must be drawn inside the conversation viewport and above
        // both the input and the keyboard, not merely present in the tree (the welcome ScrollView shares the
        // conversationTimeline identifier before the send).
        let reply = "HP Studio의 답변. What small change would make tomorrow better?"
        var seen = "no snapshot"
        let answered = waitForSnapshot(app, timeout: 10) { root in
            guard let viewport = self.snapshotNodes(root, { $0.identifier == "conversationTimeline" && $0.elementType == .scrollView }).first?.frame,
                  let answer = self.snapshotNodes(root, { $0.identifier == "sharedReply" && $0.elementType == .staticText && $0.label == reply }).first?.frame,
                  let composer = self.snapshotNodes(root, { $0.identifier == "sharedInput" && [.textField, .textView].contains($0.elementType) }).first?.frame
            else { seen = "reply, viewport or input missing"; return false }
            var bottom = min(viewport.maxY, composer.minY)
            if let keyboard = self.snapshotNodes(root, { $0.elementType == .keyboard }).first?.frame, keyboard.height > 0 { bottom = min(bottom, keyboard.minY) }
            let visible = CGRect(x: viewport.minX, y: viewport.minY, width: viewport.width, height: max(0, bottom - viewport.minY))
            let shown = answer.intersection(visible)
            seen = "reply=\(answer) viewport=\(viewport) input=\(composer) visibleBottom=\(bottom)"
            return answer.height > 0 && !shown.isNull && shown.height >= min(32, answer.height)
        }
        let geometry = XCTAttachment(string: seen); geometry.name = "last-message-visibility"; geometry.lifetime = .keepAlways; add(geometry)
        XCTAssertTrue(answered, "The reply to this send must be visible in the conversation above the input and keyboard: \(seen)")
        XCTAssertEqual(try trace(app)["submitted_texts"] as? [String], [thought], "The preserved draft must be sent exactly once.")
        let after = field(app)
        XCTAssertTrue(composerReachable(after, app: app))
        if !app.keyboards.firstMatch.exists { after.tap() }
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(send.exists && send.isHittable, "Send must stay reachable after the reply.")
        XCTAssertLessThanOrEqual(after.frame.maxY, app.keyboards.firstMatch.frame.minY)
        XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY)
    }
    @MainActor func testCancelLoginKeepsFirstThoughtWithoutExchangeOrSend() throws {
        let app = launch("sign-in-cancel", classQuestions: ["A thought I am not ready to share"])
        let row = app.scrollViews["emptyStartQuestions"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()
        let chip = row.buttons["emptyStartQuestion1"]
        XCTAssertEqual(chip.label, "A thought I am not ready to share")
        chip.tap()
        XCTAssertEqual(field(app).value as? String, "A thought I am not ready to share")
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
        app.buttons["linkDesktop"].tap()
        let cancel = app.buttons["accountCancel"]; enabled(cancel); cancel.tap()
        enabled(app.buttons["linkDesktop"])
        XCTAssertEqual(field(app).value as? String, "A thought I am not ready to share")
        app.terminate(); app.launch()
        XCTAssertEqual(field(app).value as? String, "A thought I am not ready to share")
        let result = try trace(app)
        XCTAssertEqual(result["accepted_turns"] as? Int, 0)
        XCTAssertEqual(result["browser_callbacks"] as? Int, 0)
        XCTAssertFalse((result["paths"] as? [String] ?? []).contains("POST /v1/auth/native/exchange"))
        try evidence("journey-cancel-first-thought", app: app)
        app.terminate()
        app.launchEnvironment["HP_NATIVE_JOURNEY"] = "first-answer"
        app.launch()
        signIn(app)
        XCTAssertEqual(field(app).value as? String, "A thought I am not ready to share")
        XCTAssertFalse(row.exists)
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
    }
    @MainActor func testLoginPreservesBothDraftsAndRestoresOnlyOnExplicitChoice() throws {
        // The history fixture buttons sit in the first settings Section, so they stay on screen.
        let app = launch("draft-collision", arguments: ["--hold-guest-history"], classQuestions: ["My thought before login"])
        let row = app.scrollViews["emptyStartQuestions"]
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        row.swipeLeft()
        let chip = row.buttons["emptyStartQuestion1"]
        XCTAssertEqual(chip.label, "My thought before login")
        chip.tap()
        XCTAssertEqual(field(app).value as? String, "My thought before login")
        XCTAssertEqual(try trace(app)["submitted_ids"] as? [String], [])
        signIn(app)
        XCTAssertEqual(field(app).value as? String, "Existing account draft")
        XCTAssertFalse(row.exists, "Existing account writing must not be replaced by starter chips.")
        let restore = app.buttons["restoreGuestDraft"]
        XCTAssertTrue(restore.exists); XCTAssertFalse(restore.isEnabled)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0)
        app.terminate(); app.launch()
        XCTAssertEqual(field(app).value as? String, "Existing account draft")
        XCTAssertFalse(row.exists, "Existing account writing must not be replaced by starter chips.")
        XCTAssertTrue(restore.exists); XCTAssertFalse(restore.isEnabled)
        let draft = field(app)
        // A center tap can put the caret at the beginning. Tap the trailing
        // edge of this single-line value before deleting, then verify the
        // prerequisite rather than treating a disabled restore as a timeout.
        draft.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        draft.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "Existing account draft".count))
        let cleared = composerEmptied(app)
        if !cleared {
            readinessFailure("collision-composer-not-empty", app: app, queries: [
                ("sharedInput textField", app.textFields["sharedInput"]),
                ("sharedInput textView", app.textViews["sharedInput"]), ("restoreGuestDraft", app.buttons["restoreGuestDraft"])
            ])
        }
        XCTAssertTrue(cleared, "The account draft must actually be cleared before restoring the separate guest draft.")
        app.buttons["conversationSettings"].tap()
        let hold = app.buttons["nativeJourneyHoldHistory"]; enabled(hold); hold.tap()
        let held = try waitForTraceCount("active_history_reads", atLeast: 1, in: app)
        XCTAssertEqual(held["history_sync_automatic"] as? Bool, true)
        XCTAssertEqual(held["accepted_turns"] as? Int, 0)
        XCTAssertTrue(restore.isEnabled, "An ordinary history GET must not consume or disable explicit guest draft restoration.")
        enabled(restore); restore.tap()
        XCTAssertEqual(field(app).value as? String, "My thought before login")
        XCTAssertFalse(restore.exists)
        XCTAssertEqual(try trace(app)["active_history_reads"] as? Int, 1, "The restore must finish while the same GET is still held.")
        app.buttons["conversationSettings"].tap()
        let release = app.buttons["nativeJourneyReleaseHistory"]; enabled(release); release.tap()
        let after = try waitForTraceCount("history_barrier_completions", atLeast: 1, in: app)
        XCTAssertEqual(after["history_barrier_timeouts"] as? Int, 0)
        XCTAssertEqual(after["accepted_turns"] as? Int, 0)
        XCTAssertEqual(after["submitted_ids"] as? [String], [])
        XCTAssertEqual(field(app).value as? String, "My thought before login", "The completing GET must preserve the locally restored words.")
        app.terminate(); app.launch()
        XCTAssertEqual(field(app).value as? String, "My thought before login")
        XCTAssertFalse(restore.exists)
        XCTAssertEqual(try trace(app)["accepted_turns"] as? Int, 0)
        try evidence("journey-first-thought-collision", app: app)
    }
}

/// The one case that leaves the synthetic transport: real Service sign-in start, then the
/// real system browser session opens the real Lab sign-in URL. It stops at the furthest hop a
/// hosted runner can truthfully reach without an account. It never authenticates, so the Lab
/// form POST through the proxy, the callback from Lab and the code exchange are NOT verified
/// here; scripts/collect-signin-journey.py records them as NOT_RUN.
final class StudioSignInBoundaryTests: XCTestCase {
    @MainActor override func setUp() { super.setUp(); disableLockScreenPosterRedraw() }
    @MainActor private func attach(_ name: String, _ app: XCUIApplication) {
        let hierarchy = XCTAttachment(string: app.debugDescription); hierarchy.name = name + "-hierarchy"; hierarchy.lifetime = .keepAlways; add(hierarchy)
        let screenshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot()); screenshot.name = name + "-screen"; screenshot.lifetime = .keepAlways; add(screenshot)
    }
    @MainActor func testSystemBrowserOpensLiveSignInPageAndCancelReturnsToApp() throws {
        continueAfterFailure = false
        let app = studioApp()
        app.launchArguments = ["--native-journey"]
        app.launchEnvironment["HP_NATIVE_JOURNEY"] = "sign-in-live-boundary"
        app.launchEnvironment["HP_NATIVE_JOURNEY_ID"] = UUID().uuidString
        app.launch()
        let start = app.buttons["linkDesktop"]
        XCTAssertTrue(start.waitForExistence(timeout: 15)); start.tap()
        // The system asks once before sharing sign-in state with the website.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let consent = springboard.alerts.buttons["Continue"]
        let consentStarted = ProcessInfo.processInfo.systemUptime
        let consentDeadline = consentStarted + 30
        var sawConsent = false
        var stableFrame: CGRect?
        var stableSince: TimeInterval?
        var observations: [String] = []
        let ready = NSPredicate { _, _ in
            let now = ProcessInfo.processInfo.systemUptime
            guard now < consentDeadline else { return false }
            let exists = consent.exists
            sawConsent = sawConsent || exists
            let enabled = exists && consent.isEnabled
            let hittable = enabled && consent.isHittable
            let frame = exists ? consent.frame : .zero
            let window = app.windows.firstMatch.frame
            let inWindow = !frame.isEmpty && !frame.isInfinite && !frame.isNull
                && !window.isEmpty && window.contains(frame)
            let sampledAt = ProcessInfo.processInfo.systemUptime
            if observations.count < 32 {
                observations.append("elapsed=\(sampledAt - consentStarted) exists=\(exists) enabled=\(enabled) hittable=\(hittable) frame=\(frame) window=\(window)")
            }
            guard sampledAt < consentDeadline, hittable, inWindow else {
                stableFrame = nil; stableSince = nil
                return false
            }
            if stableFrame != frame {
                stableFrame = frame; stableSince = sampledAt
                return false
            }
            return sampledAt - (stableSince ?? sampledAt) >= 0.25
        }
        let consentReady = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: ready, object: consent)],
                                         timeout: max(0, consentDeadline - ProcessInfo.processInfo.systemUptime))
        let readiness = XCTAttachment(string: observations.joined(separator: "\n"))
        readiness.name = "live-sign-in-consent-readiness"; readiness.lifetime = .keepAlways; add(readiness)
        if sawConsent {
            attach(consentReady == .completed ? "live-sign-in-consent-before-tap" : "live-sign-in-consent-not-ready", springboard)
            XCTAssertEqual(consentReady, .completed, "The system consent must become enabled, hittable and stable within the original observation budget.")
            // Diagnostics and AX reads must not reset the budget or authorize a stale frame.
            let currentFrame = consent.frame
            let currentReady = consent.exists && consent.isEnabled && consent.isHittable
                && currentFrame == stableFrame && app.windows.firstMatch.frame.contains(currentFrame)
                && ProcessInfo.processInfo.systemUptime < consentDeadline
            if !currentReady { attach("live-sign-in-consent-changed-before-tap", springboard) }
            XCTAssertTrue(currentReady, "The observed system consent must still be ready for the single tap.")
            consent.tap()
        }
        let browser = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
        let presented = browser.wait(for: .runningForeground, timeout: 60)
        attach("live-sign-in-browser", browser)
        if !presented {
            attach("live-sign-in-consent-after-browser-failure", springboard)
            // Late transition or late report (#4432 F26: run 45324940623 found the page loaded after the wait).
            let states = XCTAttachment(string: "browser.state=\(browser.state.rawValue) app.state=\(app.state.rawValue)")
            states.name = "live-sign-in-browser-state"; states.lifetime = .keepAlways; add(states)
        }
        XCTAssertTrue(presented, "The real system sign-in browser session must open after the live Service start.")
        let page = NSPredicate(format: "label CONTAINS[c] 'hypeproof' OR value CONTAINS[c] 'hypeproof' OR label CONTAINS[c] 'google' OR label CONTAINS[c] 'sign in' OR label CONTAINS[c] '로그인'")
        let loaded = browser.descendants(matching: .any).matching(page).firstMatch.waitForExistence(timeout: 45)
        attach("live-sign-in-page", browser)
        XCTAssertTrue(loaded, "The sign-in page served for the Service-issued URL must load in the system browser.")
        var closed = false
        for label in ["Cancel", "Close", "Done", "취소", "닫기"] where browser.buttons[label].exists {
            browser.buttons[label].tap(); closed = true; break
        }
        XCTAssertTrue(closed, "The system browser needs a visible way back to the app.")
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 30))
        let again = app.buttons["linkDesktop"]
        XCTAssertTrue(again.waitForExistence(timeout: 15))
        XCTAssertTrue(again.isEnabled, "Cancelling the system browser must end waiting and allow another attempt.")
        XCTAssertFalse(app.buttons["accountCancel"].exists)
    }
}

/// The authenticated half of the signed-in journey (hops browser_form_post_through_lab_proxy,
/// callback_returns_to_app_from_lab, token_exchange_and_account_load): the real Service start, the
/// real system browser, the live Lab sign-in with the single App Review account, the callback into
/// the app, the token exchange and the account load. The credentials come only from the runner
/// environment (TEST_RUNNER_HP_REVIEW_EMAIL / _PASSWORD, CI job `ios-signin`); without them the case skips.
final class StudioReviewAccountSignInTests: XCTestCase {
    @MainActor override func setUp() { super.setUp(); disableLockScreenPosterRedraw() }
    @MainActor func testReviewAccountSignsInThroughLabAndLoadsAccount() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let email = environment["HP_REVIEW_EMAIL"], !email.isEmpty,
              let password = environment["HP_REVIEW_PASSWORD"], !password.isEmpty else {
            throw XCTSkip("No App Review account in this runner")
        }
        continueAfterFailure = false
        let app = studioApp()
        app.launchArguments = ["--native-journey"]
        app.launchEnvironment["HP_NATIVE_JOURNEY"] = "sign-in-live-boundary"
        app.launchEnvironment["HP_NATIVE_JOURNEY_ID"] = UUID().uuidString
        app.launch()
        let start = app.buttons["linkDesktop"]
        XCTAssertTrue(start.waitForExistence(timeout: 15)); start.tap()
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        // The web-authentication consent can take about 95 s under load; its button is "Continue" or "계속".
        // Plain subscripts only: a predicate query over SpringBoard timed out while being evaluated.
        let browser = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
        let consentDeadline = Date().addingTimeInterval(120)
        // SafariViewService reports foreground while the alert still covers it, so only the tapped consent
        // or the Lab page itself ends the wait.
        let labPage = browser.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "심사·테스트 계정으로 로그인")).firstMatch
        consentLoop: while Date() < consentDeadline {
            for label in ["계속", "Continue"] {
                let button = springboard.alerts.buttons[label]
                if button.exists { button.tap(); break consentLoop }
            }
            if labPage.exists { break }
            Thread.sleep(forTimeInterval: 2)
        }
        XCTAssertTrue(browser.wait(for: .runningForeground, timeout: 60), "The system sign-in browser must open.")
        // The Lab cookie banner can cover the form: keep essential cookies only when it shows.
        let essentialOnly = browser.buttons.matching(NSPredicate(format: "label IN %@", ["필수만", "Essential only"])).firstMatch
        if essentialOnly.waitForExistence(timeout: 10) { essentialOnly.tap() }
        // A <summary> is exposed as a button (disclosure), not static text: match any element by its label.
        let reviewEntry = browser.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@", "심사·테스트 계정으로 로그인")).firstMatch
        XCTAssertTrue(reviewEntry.waitForExistence(timeout: 45), "The Lab sign-in page must offer the review sign-in.")
        reviewEntry.tap()
        // Keystrokes into the web view can be dropped on a loaded host: focus, wait for the keyboard, type,
        // read the field back and retry once. Failure messages never include the typed value.
        func fill(_ field: XCUIElement, with text: String, filled: (String) -> Bool, _ name: String) {
            XCTAssertTrue(field.waitForExistence(timeout: 15), "The \(name) field must exist.")
            for _ in 0..<3 {
                field.tap()
                _ = browser.keyboards.firstMatch.waitForExistence(timeout: 10)
                field.typeText(text)
                if filled((field.value as? String) ?? "") { return }
                field.doubleTap()
                if browser.menuItems["모두 선택"].waitForExistence(timeout: 2) { browser.menuItems["모두 선택"].tap() }
                field.typeText(XCUIKeyboardKey.delete.rawValue)
            }
            XCTFail("The \(name) field stayed empty after typing.")
        }
        fill(browser.textFields.firstMatch, with: email, filled: { $0.contains("@") }, "email")
        fill(browser.secureTextFields.firstMatch, with: password, filled: { $0.count >= password.count }, "password")
        let submit = browser.buttons.matching(NSPredicate(format: "label == '로그인'")).firstMatch
        XCTAssertTrue(submit.waitForExistence(timeout: 10)); submit.tap()
        // Lab signs in, approves the pending native request and redirects to the app's callback. The sign-in
        // browser is presented over the app, which stays in the foreground, so wait for the signed-in composer.
        XCTAssertTrue(app.buttons["sharedSend"].waitForExistence(timeout: 150),
                      "The Lab callback and token exchange must finish with the app signed in.")
        let status = app.staticTexts["accountSignInStatus"]
        let signedIn = NSPredicate(format: "label == '로그인됨'")
        let settings = app.buttons["conversationSettings"]
        if settings.waitForExistence(timeout: 30) { settings.tap() }
        XCTAssertTrue(status.waitForExistence(timeout: 30))
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: signedIn, object: status)], timeout: 60), .completed,
                       "The token exchange and account load must finish signed in.")
        XCTAssertTrue(app.staticTexts["currentAccountID"].exists, "The loaded account must show its ID.")
    }
}

/// Each trace read of one request-boundary wait: start (system uptime ms, the clock of the app's stall
/// lines), how long the `node.value` read took and the key's value (-1 when the trace could not be read).
/// At most `capacity` reads are kept; later ones are counted as dropped. `ios-sim-observe.py
/// boundary-verdict` reads the text. Integers only: the trace text itself is never copied (#4432 F21).
final class RequestBoundaryPolls: @unchecked Sendable {
    static let capacity = 64
    static func uptimeMs() -> Int { Int(ProcessInfo.processInfo.systemUptime * 1000) }
    private let lock = NSLock()
    private let key: String, count: Int, startMs: Int, limitMs: Int
    private var rows: [(start: Int, duration: Int, value: Int)] = []
    private var dropped = 0
    private var barrier = "never readable"
    init(key: String, count: Int, limitMs: Int) {
        self.key = key; self.count = count; self.limitMs = limitMs; startMs = Self.uptimeMs()
    }
    func add(startMs: Int, durationMs: Int, value: Int?) {
        lock.lock(); defer { lock.unlock() }
        if rows.count < Self.capacity { rows.append((startMs, durationMs, value ?? -1)) } else { dropped += 1 }
    }
    /// The attached trace is cut before these counters. They tell a held read that gave up from one that was
    /// cancelled and from a release that never arrived. Taken from the poll's own read, so no AX query is added.
    func keepBarrier(_ trace: [String: Any]) {
        lock.lock(); defer { lock.unlock() }
        barrier = [("gave up", "history_barrier_timeouts"), ("cancelled", "history_barrier_cancellations"),
                   ("finished", "history_barrier_completions"), ("active", "active_history_reads")]
            .map { "\($0.0) \((trace[$0.1] as? Int).map(String.init) ?? "missing")" }.joined(separator: ", ")
    }
    func barrierText() -> String { lock.lock(); defer { lock.unlock() }; return barrier }
    func text(result: Int) -> String {
        lock.lock(); defer { lock.unlock() }
        var lines = ["request-boundary polls v1",
                     "key \(key); count \(count); wait start \(startMs); deadline \(startMs + limitMs); result \(result); ended \(Self.uptimeMs())"]
        lines += rows.map { "poll \($0.start) \($0.duration) \($0.value)" }
        lines.append("dropped \(dropped)")
        return lines.joined(separator: "\n") + "\n"
    }
}

/// "Studio가 기억하는 나" (QE1-S05) through the real settings sheet against the synthetic Service.
final class PersonMemoryUITests: XCTestCase {
    @MainActor override func setUp() { super.setUp(); disableLockScreenPosterRedraw() }
    private let erased = "지웠어요. 이 내용은 질문에 다시 쓰지 않아요"
    @MainActor private func openMemory(mode: String) -> XCUIApplication {
        let app = studioApp(); app.launchArguments = ["--native-journey"]
        app.launchEnvironment["HP_NATIVE_JOURNEY"] = "member-inbox"; app.launchEnvironment["HP_NATIVE_JOURNEY_ID"] = UUID().uuidString
        app.launchEnvironment["HP_TEAM_ENTRY"] = "1"; app.launchEnvironment["HP_MEMORY"] = mode
        app.launch()
        let login = app.buttons["linkDesktop"]; XCTAssertTrue(login.waitForExistence(timeout: 10)); signInUntilGreeted(tapping: login, app)
        let settings = app.buttons["conversationSettings"]; XCTAssertTrue(settings.waitForExistence(timeout: 10)); settings.tap()
        let entry = app.buttons["personMemoryEntry"]
        for _ in 0..<6 where !(entry.exists && entry.isHittable) { app.swipeUp() }
        XCTAssertTrue(entry.waitForExistence(timeout: 5)); entry.tap()
        XCTAssertTrue(app.navigationBars["Studio가 기억하는 나"].waitForExistence(timeout: 5))
        return app
    }
    @MainActor private func waitGone(_ element: XCUIElement) {
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element)], timeout: 10), .completed)
    }
    @MainActor func testMemoryScreenShowsOwnWordsApartFromInterpretationAndDeletingOneShowsTheNotice() throws {
        continueAfterFailure = false
        let app = openMemory(mode: "1")
        let own = app.staticTexts["personMemoryOwnWords-mem-a"], reading = app.staticTexts["personMemoryInterpretation-mem-a"]
        XCTAssertTrue(own.waitForExistence(timeout: 10)); XCTAssertTrue(reading.exists)
        XCTAssertEqual(own.label, "저는 발표 전에 자주 떨려요"); XCTAssertEqual(reading.label, "발표 불안을 다루는 방법에 관심이 있어 보여요")
        XCTAssertTrue(app.staticTexts["내가 한 말"].firstMatch.exists); XCTAssertTrue(app.staticTexts["Studio의 해석"].firstMatch.exists)
        XCTAssertTrue(app.staticTexts["personMemoryOwnWords-mem-b"].exists)
        app.buttons["personMemoryDelete-mem-a"].tap()
        waitGone(own)
        let status = app.staticTexts["personMemoryStatus"]; XCTAssertTrue(status.waitForExistence(timeout: 5)); XCTAssertEqual(status.label, erased)
        XCTAssertTrue(app.staticTexts["personMemoryOwnWords-mem-b"].exists)
        XCTAssertFalse(app.staticTexts["personMemoryError"].exists)
        // Reopening reads the Service again: the erased item stays gone.
        app.buttons["personMemoryClose"].tap()
        app.buttons["conversationSettings"].tap()
        let entry = app.buttons["personMemoryEntry"]
        for _ in 0..<6 where !(entry.exists && entry.isHittable) { app.swipeUp() }
        entry.tap()
        XCTAssertTrue(app.staticTexts["personMemoryOwnWords-mem-b"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["personMemoryOwnWords-mem-a"].exists)
    }
    @MainActor func testFailedMemoryDeleteKeepsTheItemShowsTheErrorAndRetryRemovesIt() throws {
        continueAfterFailure = false
        let app = openMemory(mode: "fail-once")
        let own = app.staticTexts["personMemoryOwnWords-mem-a"]; XCTAssertTrue(own.waitForExistence(timeout: 10))
        app.buttons["personMemoryDelete-mem-a"].tap()
        let error = app.staticTexts["personMemoryError"]; XCTAssertTrue(error.waitForExistence(timeout: 10))
        XCTAssertEqual(error.label, "지우지 못했어요. 항목은 그대로 남아 있어요. 다시 시도해 주세요.")
        XCTAssertTrue(own.exists); XCTAssertFalse(app.staticTexts["personMemoryStatus"].exists)
        let retry = app.buttons["personMemoryDelete-mem-a"]
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "isEnabled == true"), object: retry)], timeout: 5), .completed)
        retry.tap(); waitGone(own)
        let status = app.staticTexts["personMemoryStatus"]; XCTAssertTrue(status.waitForExistence(timeout: 5)); XCTAssertEqual(status.label, erased)
        XCTAssertFalse(app.staticTexts["personMemoryError"].exists)
    }
    @MainActor func testDeleteEverythingAndStopRememberingAreExplicitActions() throws {
        continueAfterFailure = false
        let app = openMemory(mode: "1")
        XCTAssertTrue(app.staticTexts["personMemoryOwnWords-mem-a"].waitForExistence(timeout: 10))
        app.buttons["personMemoryStop"].tap()
        let stopped = app.staticTexts["personMemoryStopped"]; XCTAssertTrue(stopped.waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["personMemoryOwnWords-mem-a"].exists, "Stopping does not erase what was already remembered.")
        app.buttons["personMemoryDeleteAll"].tap()
        XCTAssertTrue(app.staticTexts["personMemoryOwnWords-mem-a"].exists, "Nothing is erased before the confirmation.")
        app.buttons["모두 지우기"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["personMemoryEmpty"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["personMemoryOwnWords-mem-a"].exists); XCTAssertFalse(app.staticTexts["personMemoryOwnWords-mem-b"].exists)
        XCTAssertEqual(app.staticTexts["personMemoryStatus"].label, "모두 " + erased)
    }
}
/// Studio가 배운 나의 대화 방식: synthetic Service fixture, real settings entry and sheet.
final class StudioTendenciesTests: XCTestCase {
    @MainActor override func setUp() { super.setUp(); disableLockScreenPosterRedraw() }
    @MainActor private func openTendencies(_ mode: String) -> XCUIApplication {
        let app = studioApp(); app.launchArguments = ["--native-journey"]
        app.launchEnvironment["HP_NATIVE_JOURNEY"] = "member-inbox"; app.launchEnvironment["HP_NATIVE_JOURNEY_ID"] = UUID().uuidString
        app.launchEnvironment["HP_TEAM_ENTRY"] = "1"; app.launchEnvironment["HP_TENDENCIES"] = mode
        app.launch()
        let login = app.buttons["linkDesktop"]; XCTAssertTrue(login.waitForExistence(timeout: 10)); login.tap()
        enterTendencies(app)
        return app
    }
    /// 대화 설정 > Studio가 배운 나의 대화 방식: the member action that opens the sheet.
    @MainActor private func enterTendencies(_ app: XCUIApplication) {
        let settings = app.buttons["conversationSettings"]; XCTAssertTrue(settings.waitForExistence(timeout: 10)); settings.tap()
        let entry = app.buttons["tendenciesSettings"]; XCTAssertTrue(entry.waitForExistence(timeout: 10))
        for _ in 0..<6 where !entry.isHittable { app.swipeUp() }
        XCTAssertEqual(entry.label, "Studio가 배운 나의 대화 방식"); entry.tap()
    }
    /// Waits until the synthetic Service has counted `count` tendency reads (at most 10 s), then asserts it.
    @MainActor private func waitReads(_ app: XCUIApplication, _ count: Int, line: UInt = #line) throws {
        let end = Date().addingTimeInterval(10)
        while (try trace(app)["tendencyReads"] as? Int) != count, Date() < end { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertEqual(try trace(app)["tendencyReads"] as? Int, count, line: line)
    }
    @MainActor private func rows(_ app: XCUIApplication) -> Int {
        app.staticTexts.matching(NSPredicate(format: "identifier BEGINSWITH 'tendencyRow.'")).count
    }
    @MainActor private func trace(_ app: XCUIApplication) throws -> [String: Any] {
        let node = app.staticTexts["teamEntryTrace"]; XCTAssertTrue(node.waitForExistence(timeout: 5))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(try XCTUnwrap(node.value as? String).utf8)) as? [String: Any])
    }
    @MainActor private func wait(_ element: XCUIElement, line: UInt = #line) { XCTAssertTrue(element.waitForExistence(timeout: 10), line: line) }
    /// A Form row's switch spans the whole row; the UISwitch itself is the row's one inner Switch, at the trailing
    /// edge. A tap at a fixed fraction of the row (0.92) reached the row but not the UISwitch in nightly run
    /// 49611595532: the recording shows the switch never moving. Tap the inner switch itself, at its centre.
    @MainActor private func stopSwitch(_ row: XCUIElement, line: UInt = #line) -> XCUIElement {
        let control = row.switches.firstMatch
        XCTAssertTrue(control.waitForExistence(timeout: 5), "The row has no inner switch.", line: line)
        XCTAssertTrue(control.isHittable, line: line)
        return control
    }
    /// Toggles the stop-learning switch through its inner UISwitch (`stopSwitch`), retrying a dropped tap once.
    @MainActor private func toggleStop(_ row: XCUIElement, _ app: XCUIApplication, line: UInt = #line) {
        let control = stopSwitch(row, line: line)
        tapUntilChanged(control, read: { control.value as? String ?? "" }, name: "switch", app, trace: "teamEntryTrace", line: line)
    }
    /// Picks one segment of a segmented Picker by tapping the segment button itself, never a coordinate, retrying a
    /// dropped tap once.
    @MainActor private func pickSegment(_ picker: XCUIElement, _ label: String, _ app: XCUIApplication, line: UInt = #line) {
        let segment = picker.buttons[label]
        XCTAssertTrue(segment.waitForExistence(timeout: 10), "The picker has no segment '\(label)'.", line: line)
        tapUntilChanged(segment, read: { segment.isSelected ? "selected" : "not selected" }, name: "picker", app, trace: "teamEntryTrace", line: line)
    }
    /// The switch is disabled while the screen is busy, and a tap then changes nothing: wait until it can be used.
    @MainActor private func waitEnabled(_ element: XCUIElement, line: UInt = #line) {
        wait(element, line: line)
        let usable = XCTNSPredicateExpectation(predicate: NSPredicate(format: "enabled == true"), object: element)
        XCTAssertEqual(XCTWaiter.wait(for: [usable], timeout: 10), .completed, "The control stayed disabled.", line: line)
    }

    @MainActor func testTendenciesShowThreeItemsStopLearningAndDeleteAfterConfirmation() throws {
        continueAfterFailure = false
        let app = openTendencies("seeded")
        // The delete control appears once the first GET has loaded.
        wait(app.buttons["tendencyDeleteAll"])
        wait(app.staticTexts["tendencyRow.length"])
        XCTAssertEqual(app.staticTexts["tendencyRow.length"].label, "답 길이: 짧게")
        XCTAssertEqual(app.staticTexts["tendencyRow.tone"].label, "말투: 편하게")
        XCTAssertEqual(app.staticTexts["tendencyRow.question_ratio"].label, "질문 비율: 30%")
        XCTAssertEqual(rows(app), 3, "A code the app does not know must stay hidden.")
        XCTAssertFalse(app.staticTexts["배우기를 멈췄어요"].exists)
        let stop = app.switches["tendencyStopLearning"]; waitEnabled(stop)
        toggleStop(stop, app)
        wait(app.staticTexts["배우기를 멈췄어요"])
        XCTAssertEqual(try trace(app)["tendencyPatches"] as? [String], ["learning:off"])
        app.buttons["tendencyDeleteAll"].tap()
        wait(app.buttons["tendencyConfirmDelete"].firstMatch)
        XCTAssertEqual(try trace(app)["tendencyDeletes"] as? Int, 0, "Nothing is deleted before the confirmation.")
        XCTAssertEqual(rows(app), 3)
        app.buttons["tendencyConfirmDelete"].firstMatch.tap()
        wait(app.staticTexts["아직 배운 것이 없어요"])
        XCTAssertEqual(rows(app), 0); XCTAssertEqual(try trace(app)["tendencyDeletes"] as? Int, 1)
    }

    @MainActor func testTendenciesNotReadyShowsNothingLearnedYet() throws {
        continueAfterFailure = false
        let app = openTendencies("not_ready")
        wait(app.buttons["tendencyDeleteAll"])
        wait(app.staticTexts["아직 배운 것이 없어요"])
        XCTAssertEqual(rows(app), 0); XCTAssertFalse(app.staticTexts["tendencyError"].exists)
    }

    @MainActor func testFailedDeleteKeepsItemsAndShowsErrorNotDeleted() throws {
        continueAfterFailure = false
        let app = openTendencies("delete_fail")
        XCTAssertEqual(try trace(app)["tendencyDeletes"] as? Int, 0)
        wait(app.staticTexts["tendencyRow.tone"]); XCTAssertEqual(rows(app), 3)
        app.buttons["tendencyDeleteAll"].tap()
        wait(app.buttons["tendencyConfirmDelete"].firstMatch); app.buttons["tendencyConfirmDelete"].firstMatch.tap()
        wait(app.staticTexts["tendencyError"])
        XCTAssertEqual(rows(app), 3); XCTAssertFalse(app.staticTexts["모두 지웠어요"].exists)
        XCTAssertFalse(app.staticTexts["아직 배운 것이 없어요"].exists)
        XCTAssertEqual(try trace(app)["tendencyDeletes"] as? Int, 1)
    }

    @MainActor private func waitLabel(_ element: XCUIElement, _ label: String, line: UInt = #line) {
        let found = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", label), object: element)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: 10), .completed, "expected '\(label)', saw '\(element.label)'", line: line)
    }

    // REQ-0441
    // TC-0783
    // TC-0784
    @MainActor func testCorrectingLearnedLengthAndToneSendsChosenCodeAndShowsIt() throws {
        continueAfterFailure = false
        let app = openTendencies("seeded")
        XCTAssertEqual(try trace(app)["tendencyPatches"] as? [String], [])
        let length = app.staticTexts["tendencyRow.length"], tone = app.staticTexts["tendencyRow.tone"]
        wait(length); XCTAssertEqual(length.label, "답 길이: 짧게"); XCTAssertEqual(tone.label, "말투: 편하게")
        let lengthEdit = app.segmentedControls["tendencyEdit.length"]; wait(lengthEdit)
        XCTAssertEqual(try trace(app)["tendencyReads"] as? Int, 1)
        // Loaded and idle: every control is usable and no status or error line appeared on its own.
        waitEnabled(lengthEdit)
        XCTAssertTrue(app.segmentedControls["tendencyEdit.tone"].isEnabled)
        XCTAssertTrue(app.switches["tendencyStopLearning"].isEnabled); XCTAssertTrue(app.buttons["tendencyDeleteAll"].isEnabled)
        XCTAssertFalse(app.staticTexts["tendencyStatus"].exists); XCTAssertFalse(app.staticTexts["tendencyError"].exists)
        XCTAssertEqual(try trace(app)["tendencyReads"] as? Int, 1)
        pickSegment(lengthEdit, "길게", app)
        waitLabel(length, "답 길이: 길게")
        wait(app.staticTexts["답 길이를 고쳤어요: 길게"])
        XCTAssertEqual(try trace(app)["tendencyPatches"] as? [String], ["length:long"])
        XCTAssertEqual(try trace(app)["tendencyReads"] as? Int, 1, "no unprompted reload after the tap")
        XCTAssertTrue(lengthEdit.isEnabled); XCTAssertFalse(app.staticTexts["tendencyError"].exists)
        let toneEdit = app.segmentedControls["tendencyEdit.tone"]; wait(toneEdit)
        XCTAssertTrue(toneEdit.isEnabled)
        for _ in 0..<3 where !toneEdit.isHittable { app.swipeUp() }
        pickSegment(toneEdit, "정중하게", app)
        waitLabel(tone, "말투: 정중하게")
        XCTAssertEqual(try trace(app)["tendencyPatches"] as? [String], ["length:long", "tone:polite"])
        XCTAssertEqual(length.label, "답 길이: 길게"); XCTAssertEqual(rows(app), 3)
        XCTAssertEqual(try trace(app)["tendencyReads"] as? Int, 1)
        // A fresh read from the Service returns the corrected codes.
        app.buttons["다시 불러오기"].tap()
        waitLabel(tone, "말투: 정중하게"); XCTAssertEqual(length.label, "답 길이: 길게")
        try waitReads(app, 2)
        // Closing the sheet and choosing the entry again is one more opening: exactly one more read.
        app.buttons["닫기"].firstMatch.tap()
        XCTAssertTrue(length.waitForNonExistence(timeout: 10))
        enterTendencies(app)
        try waitReads(app, 3)
        waitEnabled(lengthEdit)
        waitLabel(length, "답 길이: 길게"); XCTAssertEqual(tone.label, "말투: 정중하게")
        XCTAssertFalse(app.staticTexts["tendencyError"].exists)
        XCTAssertEqual(try trace(app)["tendencyReads"] as? Int, 3)
    }

    // TC-0482
    @MainActor func testSecondDeleteFailureShowsErrorWithoutEarlierDeletedMessage() throws {
        continueAfterFailure = false
        let app = openTendencies("delete_fail_second")
        wait(app.staticTexts["tendencyRow.tone"]); XCTAssertEqual(rows(app), 3)
        XCTAssertEqual(app.staticTexts["tendencyRow.length"].label, "답 길이: 짧게")
        XCTAssertEqual(app.staticTexts["tendencyRow.tone"].label, "말투: 편하게")
        XCTAssertEqual(app.staticTexts["tendencyRow.question_ratio"].label, "질문 비율: 30%")
        pickSegment(app.segmentedControls["tendencyEdit.length"], "길게", app)
        waitLabel(app.staticTexts["tendencyRow.length"], "답 길이: 길게")
        let stop = app.switches["tendencyStopLearning"]; waitEnabled(stop)
        toggleStop(stop, app)
        wait(app.staticTexts["배우기를 멈췄어요"])
        XCTAssertEqual(try trace(app)["tendencyPatches"] as? [String], ["length:long", "learning:off"])
        app.buttons["tendencyDeleteAll"].tap()
        wait(app.buttons["tendencyConfirmDelete"].firstMatch)
        XCTAssertEqual(try trace(app)["tendencyDeletes"] as? Int, 0)
        XCTAssertEqual(rows(app), 3)
        app.buttons["tendencyConfirmDelete"].firstMatch.tap()
        wait(app.staticTexts["모두 지웠어요"]); XCTAssertEqual(rows(app), 0)
        XCTAssertEqual(try trace(app)["tendencyDeletes"] as? Int, 1)
        app.buttons["다시 불러오기"].tap()
        wait(app.staticTexts["tendencyRow.tone"]); XCTAssertEqual(rows(app), 3)
        app.buttons["tendencyDeleteAll"].tap()
        wait(app.buttons["tendencyConfirmDelete"].firstMatch); app.buttons["tendencyConfirmDelete"].firstMatch.tap()
        wait(app.staticTexts["tendencyError"])
        XCTAssertEqual(rows(app), 3)
        XCTAssertFalse(app.staticTexts["모두 지웠어요"].exists, "The earlier success must not sit beside the new failure.")
        XCTAssertEqual(try trace(app)["tendencyDeletes"] as? Int, 2)
    }
}

extension XCTestCase {
    /// One tap on a system control that must change what `read` returns. On a loaded simulator the system control has
    /// dropped a synthesized tap: the stop-learning switch tapped by coordinate (nightly 49611595532), a segment of the
    /// length Picker (49659202758, probe 49683590975), the switch tapped at its centre (49696373911, shard 4) and the
    /// Lab segment of the team request product Picker (49724908988, shard 3). Each time the control did not change and
    /// its binding never ran. If `read` has not changed 2 s after the tap, "<name>-tap-retry" (the screen hierarchy and
    /// the trace in the static text `trace`) is attached and the element is tapped once more; a second miss fails.
    /// Callers keep asserting what the tap must cause (the exact PATCH lists, the status, the chosen product), so a first
    /// tap that registered late (the retry then changes it again, or sends twice) still fails.
    /// Returns whether the first tap alone changed it, for callers that record that as evidence.
    @MainActor @discardableResult
    func tapUntilChanged(_ element: XCUIElement, read: @escaping @MainActor () -> String, name: String,
                         _ app: XCUIApplication, trace: String, line: UInt = #line) -> Bool {
        let before = read()
        func changed(within seconds: TimeInterval) -> Bool {
            let end = Date().addingTimeInterval(seconds)
            while read() == before { if Date() >= end { return false }; Thread.sleep(forTimeInterval: 0.2) }
            return true
        }
        element.tap()
        if changed(within: 2) { return true }
        let note = XCTAttachment(string: "before=\(before)\ntrace=\(app.staticTexts[trace].value as? String ?? "-")\n\(app.debugDescription)")
        note.name = "\(name)-tap-retry"; note.lifetime = .keepAlways; add(note)
        element.tap()
        XCTAssertTrue(changed(within: 5), "'\(name)' did not change after a second tap.", line: line)
        return false
    }

    /// Taps `login` (the sign-in start: `linkDesktop` or `settingsLogin`) and waits for the signed-in greeting.
    /// In 17 passing nightly sign-ins the synthetic sign-in (token exchange, account read, Keychain save, load) showed
    /// the greeting at most 7.6 s after the tap (nightlies 49696373911 to 49742292397). On a host saturated at cold start
    /// (nightly 49755552134, shard 4: `top` and `sample` did not return, automation setup 24 s instead of 9.5 s) the app
    /// still said "로그인을 마무리하고 있어요." 19 s after the tap, while the same path took 1-2 s later in that shard.
    /// So one limit, `signInGreetingLimit`, serves every caller. A pass attaches "sign-in-elapsed" (milliseconds from the
    /// tap to the greeting), so a real slowdown shows as a trend before it fails (#4873). A failure attaches
    /// "sign-in-wait-failure-screen" and "sign-in-wait-failure-full-trace" (the full live `nativeJourneyTrace`, whose
    /// `sign_in_timing` marks name the step that was slow) and names the marks in its message, at the caller's file
    /// and line (probe 49792708620 first reported a TeamEntryUITests line against this file).
    @MainActor
    func signInUntilGreeted(tapping login: XCUIElement, _ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let start = Date()
        login.tap()
        let greeted = app.staticTexts["accountGreeting"].waitForExistence(timeout: signInGreetingLimit)
        let elapsed = Int(Date().timeIntervalSince(start) * 1000)
        if greeted {
            let note = XCTAttachment(string: "elapsed_ms=\(elapsed); limit_ms=\(Int(signInGreetingLimit * 1000))")
            note.name = "sign-in-elapsed"; note.lifetime = .keepAlways; add(note)
            return
        }
        let screen = XCTAttachment(screenshot: app.screenshot())
        screen.name = "sign-in-wait-failure-screen"; screen.lifetime = .keepAlways; add(screen)
        // A live read: snapshot values stop at about 512 characters (#4432).
        let node = app.descendants(matching: .any).matching(identifier: "nativeJourneyTrace").firstMatch
        let text = node.exists ? (node.value as? String ?? "trace value is not a string") : "trace element absent"
        let trace = XCTAttachment(string: "elapsed_ms=\(elapsed)\n\(text)")
        trace.name = "sign-in-wait-failure-full-trace"; trace.lifetime = .keepAlways; add(trace)
        XCTFail("accountGreeting did not appear \(elapsed) ms after the sign-in tap (limit \(Int(signInGreetingLimit)) s); " +
                "sign-in marks: \(signInMarks(text))", file: file, line: line)
    }
}

/// The greeting limit of `signInUntilGreeted`, one value for every caller.
let signInGreetingLimit: TimeInterval = 30

/// The `sign_in_timing.marks` of a `nativeJourneyTrace` value ("busy+0 started+.. callback+.. signedIn+.."), or why
/// they could not be read.
func signInMarks(_ trace: String) -> String {
    guard let data = trace.data(using: .utf8),
          let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return "trace not readable" }
    let marks = (object["sign_in_timing"] as? [String: Any])?["marks"] as? String ?? ""
    return marks.isEmpty ? "none" : marks
}

/// True when every edge of two frames agrees within 0.01 point. XCTest can report the same layout as
/// 873.9999999999991 once and 874.0 the next time (run 52709174368, shard 3). One pixel at 3x is 0.33 point and still counts as moved.
func sameFrame(_ one: CGRect, _ other: CGRect) -> Bool {
    let edges = [(one.minX, other.minX), (one.minY, other.minY), (one.maxX, other.maxX), (one.maxY, other.maxY)]
    return edges.allSatisfy { abs($0 - $1) <= 0.01 }
}

func assertSameFrame(_ actual: CGRect, _ expected: CGRect, _ message: String,
                     file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertTrue(sameFrame(actual, expected), "\(message) actual=\(actual) expected=\(expected)", file: file, line: line)
}
