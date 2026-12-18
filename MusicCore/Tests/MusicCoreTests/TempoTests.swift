import MusicCore
import Testing

struct TempoTests {
    @Test(arguments: [(29, 30), (30, 30), (120, 120), (300, 300), (301, 300)])
    func clampsToSupportedRange(input: Int, expected: Int) {
        #expect(Tempo.clamp(input) == expected)
    }

    @Test func roundsFractionalTempo() {
        #expect(Tempo.clamp(119.6) == 120)
    }

    @Test func needsFourTapsBeforeCommitting() {
        var tapTempo = TapTempo()
        #expect(tapTempo.tap(at: 0) == nil)
        #expect(tapTempo.tap(at: 0.5) == nil)
        #expect(tapTempo.tap(at: 1) == nil)
        #expect(tapTempo.tap(at: 1.5) == 120)
    }

    @Test func averagesTheLastFourTaps() {
        var tapTempo = TapTempo()
        for time in [0, 1, 2, 3, 3.5, 4, 4.5] {
            _ = tapTempo.tap(at: time)
        }
        #expect(tapTempo.tap(at: 5) == 120)
    }

    @Test func clampsMeasuredTempo() {
        var fast = TapTempo()
        var slow = TapTempo()
        var fastResult: Int?
        var slowResult: Int?
        for index in 0..<4 {
            fastResult = fast.tap(at: Double(index) * 0.05)
            slowResult = slow.tap(at: Double(index) * 1.9)
        }
        #expect(fastResult == 300)
        #expect(slowResult == 32)
    }

    @Test func pauseStartsANewMeasurement() {
        var tapTempo = TapTempo()
        for time in [0, 0.5, 1] {
            _ = tapTempo.tap(at: time)
        }
        #expect(tapTempo.tap(at: 3.5) == nil)
        #expect(tapTempo.tap(at: 4) == nil)
    }
}
