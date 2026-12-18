import Foundation
import MusicCore
import Testing

struct PitchDetectorTests {
    private func tone(_ hertz: Double, amplitude: Double = 0.25, harmonics: Bool = false) -> [Float] {
        (0..<4096).map { index in
            let phase = 2 * Double.pi * hertz * Double(index) / 48_000
            let overtones = harmonics ? 0.6 * sin(2 * phase) + 0.3 * sin(3 * phase) : 0
            return Float(amplitude * (sin(phase) + overtones))
        }
    }

    @Test(arguments: [65.406, 110, 233.082, 440, 452.893, 880, 1760], [false, true])
    func findsTheFundamental(hertz: Double, harmonics: Bool) throws {
        let detected = try #require(PitchDetector.frequency(tone(hertz, harmonics: harmonics), sampleRate: 48_000))
        #expect(abs(1200 * log2(detected / hertz)) < 3)
    }

    @Test func ignoresSilenceQuietSignalsAndNoise() {
        var seed: UInt64 = 42
        let noise: [Float] = (0..<4096).map { _ in
            seed = seed &* 6_364_136_223_846_793_005 &+ 1
            return Float(Double(seed >> 33) / Double(UInt32.max) - 0.25)
        }
        #expect(PitchDetector.frequency([Float](repeating: 0, count: 4096), sampleRate: 48_000) == nil)
        #expect(PitchDetector.frequency(tone(440, amplitude: 0.0001), sampleRate: 48_000) == nil)
        #expect(PitchDetector.frequency(noise, sampleRate: 48_000) == nil)
    }
}

struct ClickPatternTests {
    private func render(_ pattern: MetronomeClickPattern) -> [Float] {
        var samples = [Float](repeating: 1, count: pattern.frameCount)
        samples.withUnsafeMutableBufferPointer { buffer in
            if let base = buffer.baseAddress { pattern.write(to: base) }
        }
        return samples
    }

    private func pulseEnergy(_ samples: [Float], pattern: MetronomeClickPattern) -> [Double] {
        stride(from: 0, to: samples.count, by: pattern.intervalFrames).map { start in
            samples[start..<min(samples.count, start + pattern.intervalFrames)].reduce(0) { $0 + Double($1 * $1) }
        }
    }

    @Test func accentsDownbeatsAndBeatsAtTheFastestSetting() {
        let pattern = MetronomeClickPattern(
            sampleRate: 48_000, bpm: 300, beatsPerMeasure: 4, clicksPerBeat: 4, start: .stopped
        )
        let samples = render(pattern)
        #expect(samples.allSatisfy { $0.isFinite && abs($0) <= 1 })
        let energy = pulseEnergy(samples, pattern: pattern)
        #expect(energy.count == 16)
        #expect(energy.allSatisfy { sqrt($0 / Double(pattern.intervalFrames)) >= 0.085 })
        #expect(energy[0] > energy[4])
        #expect(energy[4] > energy[5])
    }

    @Test func slowRhythmsSkipBeatsAcrossMeasures() {
        let pattern = MetronomeClickPattern(
            sampleRate: 48_000, bpm: 120, beatsPerMeasure: 3, clicksPerBeat: 0.5, start: .stopped
        )
        #expect(pattern.pulseCount == 3)
        var position = BeatPosition.stopped
        var beats: [Int] = []
        for _ in 0..<4 {
            position = pattern.position(after: position)
            beats.append(position.beat)
        }
        #expect(beats == [1, 3, 2, 1])
    }

    @Test func subdivisionsCountPhases() {
        let pattern = MetronomeClickPattern(
            sampleRate: 48_000, bpm: 120, beatsPerMeasure: 2, clicksPerBeat: 3, start: .stopped
        )
        var position = BeatPosition.stopped
        var positions: [BeatPosition] = []
        for _ in 0..<7 {
            position = pattern.position(after: position)
            positions.append(position)
        }
        #expect(positions.map(\.beat) == [1, 1, 1, 2, 2, 2, 1])
        #expect(positions.map(\.phase) == [1, 2, 3, 1, 2, 3, 1])
    }
}

struct PreferencesTests {
    @Test(arguments: [nil, "", "{", "null", "[]", "42"])
    func recoversDefaultsFromCorruptStorage(json: String?) {
        #expect(Preferences(json: json) == Preferences())
    }

    @Test func restoresTheWholePracticeSetup() {
        var saved = Preferences()
        saved.bpm = 72
        saved.timeSignature = TimeSignature(beats: 7, unit: 8)
        saved.clickRhythm = .triplet
        saved.transposition = .bb
        saved.appearance = .dark
        #expect(Preferences(json: saved.json) == saved)
    }

    @Test func readsVersionOneStorage() {
        let stored = #"{"bpm":72,"timeSignature":"7/8","clickRhythm":"triplet","transposition":"bb","appearance":"dark"}"#
        let preferences = Preferences(json: stored)
        #expect(preferences.bpm == 72)
        #expect(preferences.timeSignature.description == "7/8")
        #expect(preferences.appearance == .dark)
    }

    @Test func validatesEachFieldIndependently() {
        let invalid = #"{"bpm":-4,"timeSignature":"33/3","clickRhythm":"bad","transposition":"x","appearance":"pink"}"#
        #expect(Preferences(json: invalid) == Preferences())
        let partial = Preferences(json: #"{"bpm":82,"timeSignature":"1/32","clickRhythm":7}"#)
        #expect(partial.bpm == 82)
        #expect(partial.timeSignature.description == "1/32")
        #expect(partial.clickRhythm == .quarter)
    }
}
