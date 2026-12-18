import Foundation
import MusicCore
import Testing

struct PitchTests {
    @Test func keepsHonestSoundingCents() {
        #expect(Pitch(frequency: 440) == Pitch(note: "A4", cents: 0))
        #expect(Pitch(frequency: 440 * pow(2, 49 / 1200))?.cents == 49)
        #expect(Pitch(frequency: 440 * pow(2, 51 / 1200))?.note == "B♭4")
        #expect(Pitch(frequency: 440 * pow(2, -12 / 1200))?.cents == -12)
    }

    @Test func transposesWrittenNotesOnly() {
        #expect(Pitch(frequency: 233.08188, transposition: .bb) == Pitch(note: "C4", cents: 0))
        #expect(Pitch(frequency: 311.12698, transposition: .eb) == Pitch(note: "C5", cents: 0))
        #expect(Pitch(frequency: 174.61412, transposition: .f) == Pitch(note: "C4", cents: 0))
        #expect(Pitch(frequency: 442, transposition: .bb)?.cents == Pitch(frequency: 442)?.cents)
    }

    @Test(arguments: [0, -440, .nan, .infinity, 30, 3000])
    func rejectsUnplayableFrequencies(frequency: Double) {
        #expect(Pitch(frequency: frequency) == nil)
    }

    @Test func formatsTheOffset() {
        #expect(Pitch(note: "A4", cents: -8).signedCents == "−8")
        #expect(Pitch(note: "A4", cents: 12).spokenOffset == "12 cents sharp")
        #expect(Pitch(note: "A4", cents: 0).signedCents.isEmpty)
    }

    @Test func locksWithHysteresis() {
        var lock = TuningLock()
        lock.update(Pitch(note: "A4", cents: 5))
        #expect(!lock.isLocked)
        lock.update(Pitch(note: "A4", cents: 3))
        #expect(lock.isLocked)
        lock.update(Pitch(note: "A4", cents: 6))
        #expect(lock.isLocked)
        lock.update(Pitch(note: "A4", cents: 7))
        #expect(!lock.isLocked)
        lock.update(Pitch(note: "A4", cents: 2))
        lock.update(nil)
        #expect(!lock.isLocked)
    }

    @Test func lensMovesFurtherForBiggerOffsets() {
        #expect(TunerLens.offset(cents: 0, diameter: 300) == 0)
        #expect(TunerLens.offset(cents: -50, diameter: 300) == -150)
        #expect(TunerLens.offset(cents: 80, diameter: 300) == 150)
        #expect(TunerLens.offset(cents: 5, diameter: 300) > 15 * 1.5)
    }

    @Test func smootherTakesTheMedianAndReportsSilence() {
        var smoother = PitchSmoother()
        #expect(smoother.add(440) == .unchanged)
        #expect(smoother.add(442) == .frequency(442))
        #expect(smoother.add(441) == .frequency(441))
        #expect(smoother.add(nil) == .unchanged)
        #expect(smoother.add(nil) == .unchanged)
        #expect(smoother.add(nil) == .silent)
    }

    @Test func smootherDropsHistoryOnLargeJumps() {
        var smoother = PitchSmoother()
        _ = smoother.add(440)
        _ = smoother.add(440)
        #expect(smoother.add(880) == .unchanged)
        #expect(smoother.add(880) == .frequency(880))
    }
}
