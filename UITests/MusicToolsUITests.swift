import XCTest

@MainActor
final class MusicToolsUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testTunerShowsTheWrittenNoteForTheChosenInstrument() {
        let app = launch(["MBMT_FAKE_PITCH": "233.08188"])
        let note = app.otherElements["tuner-note"]
        XCTAssertTrue(note.waitForExistence(timeout: 5))
        XCTAssertTrue(wait(for: note, label: "B♭3"))
        XCTAssertEqual(note.value as? String, "In tune")
        capture(app, "tuner-concert")

        app.buttons["transposition-picker"].tap()
        app.buttons["B♭"].tap()
        XCTAssertTrue(wait(for: note, label: "C4"))
        capture(app, "tuner-b-flat")
    }

    func testDeniedMicrophoneOffersSettings() {
        let app = launch(["MBMT_DENY_MICROPHONE": "1"])
        XCTAssertTrue(app.buttons["Open microphone settings"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Microphone access is off"].exists)
        capture(app, "tuner-microphone-denied")
    }

    func testMetronomePlaysInTheChosenMeterAndTempo() {
        let app = launch()
        app.buttons["Metronome"].tap()

        let tempo = app.otherElements["tempo"]
        XCTAssertTrue(tempo.waitForExistence(timeout: 5))
        XCTAssertEqual(tempo.value as? String, "120 BPM")
        tempo.swipeRight()
        XCTAssertNotEqual(tempo.value as? String, "120 BPM")

        app.buttons["3/4 time"].tap()
        XCTAssertTrue(app.buttons["3/4 time"].isSelected)
        app.buttons["Eighth click rhythm"].tap()

        app.buttons["Start metronome"].tap()
        let beat = app.otherElements["metronome-beat"]
        XCTAssertTrue(wait(for: beat, valueContaining: "of 3, pulse"))
        capture(app, "metronome-playing")
        app.buttons["Stop metronome"].tap()
        XCTAssertTrue(wait(for: beat, valueContaining: "Stopped, 3/4"))
    }

    func testCustomTimeSignature() {
        let app = launch()
        app.buttons["Metronome"].tap()
        app.buttons["Custom time"].tap()
        let wheels = app.pickerWheels
        XCTAssertTrue(wheels.element(boundBy: 0).waitForExistence(timeout: 5))
        wheels.element(boundBy: 0).adjust(toPickerWheelValue: "7")
        wheels.element(boundBy: 1).adjust(toPickerWheelValue: "8")
        capture(app, "metronome-custom-meter")
        app.buttons["Done"].tap()
        XCTAssertTrue(app.buttons["Custom time, 7/8"].waitForExistence(timeout: 5))
    }

    func testSettingsPersistAcrossLaunches() {
        let app = launch()
        app.buttons["Metronome"].tap()
        app.buttons["6/8 time"].tap()
        app.buttons["Settings"].firstMatch.tap()
        app.buttons["Dark"].tap()
        XCTAssertTrue(app.buttons["Dark"].isSelected)
        app.buttons["Open Source Licenses"].tap()
        app.buttons["Bravura"].tap()
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Steinberg'")).firstMatch.waitForExistence(timeout: 5))
        capture(app, "settings-license")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["Close settings"].tap()

        app.terminate()
        let relaunched = launch(resetting: false)
        relaunched.buttons["Metronome"].tap()
        XCTAssertTrue(relaunched.buttons["6/8 time"].waitForExistence(timeout: 5))
        XCTAssertTrue(relaunched.buttons["6/8 time"].isSelected)
        capture(relaunched, "metronome-restored-dark")
    }

    private func launch(_ environment: [String: String] = [:], resetting: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = environment.merging(["MBMT_RESET_STATE": resetting ? "1" : "0"]) { $1 }
        if environment["MBMT_FAKE_PITCH"] == nil, environment["MBMT_DENY_MICROPHONE"] == nil {
            app.launchEnvironment["MBMT_DENY_MICROPHONE"] = "1"
        }
        app.launch()
        return app
    }

    private func wait(for element: XCUIElement, label: String) -> Bool {
        let predicate = NSPredicate(format: "label == %@", label)
        return XCTWaiter().wait(for: [expectation(for: predicate, evaluatedWith: element)], timeout: 5) == .completed
    }

    private func wait(for element: XCUIElement, valueContaining text: String) -> Bool {
        let predicate = NSPredicate(format: "value CONTAINS %@", text)
        return XCTWaiter().wait(for: [expectation(for: predicate, evaluatedWith: element)], timeout: 5) == .completed
    }

    private func capture(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
