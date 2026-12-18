import Foundation

public struct BeatPosition: Equatable, Sendable {
    public static let stopped = BeatPosition(beat: 0, phase: 0)

    public let beat: Int
    public let phase: Int

    public init(beat: Int, phase: Int) {
        self.beat = beat
        self.phase = phase
    }

    public var isDownbeat: Bool { beat == 1 && phase == 1 }
    public var isBeatStart: Bool { phase == 1 }
}

public struct MetronomeClickPattern: Sendable {
    public let sampleRate: Double
    public let bpm: Int
    public let beatsPerMeasure: Int
    public let clicksPerBeat: Double
    public let start: BeatPosition

    public init(sampleRate: Double, bpm: Int, beatsPerMeasure: Int, clicksPerBeat: Double, start: BeatPosition) {
        self.sampleRate = sampleRate
        self.bpm = bpm
        self.beatsPerMeasure = beatsPerMeasure
        self.clicksPerBeat = clicksPerBeat
        self.start = start
    }

    public var pulseInterval: TimeInterval { 60 / Double(bpm) / clicksPerBeat }

    public var intervalFrames: Int {
        max(1, Int((sampleRate * pulseInterval).rounded()))
    }

    public var pulsesPerBeat: Int { max(1, Int(clicksPerBeat.rounded())) }

    var beatStride: Int { clicksPerBeat < 1 ? Int((1 / clicksPerBeat).rounded()) : 1 }

    public var pulseCount: Int {
        if beatStride == 1 { return beatsPerMeasure * pulsesPerBeat }
        return beatsPerMeasure / greatestCommonDivisor(beatsPerMeasure, beatStride)
    }

    public var frameCount: Int { intervalFrames * pulseCount }

    public func position(after current: BeatPosition) -> BeatPosition {
        if current.beat == 0 { return BeatPosition(beat: 1, phase: 1) }
        if beatStride > 1 {
            return BeatPosition(beat: ((current.beat - 1 + beatStride) % beatsPerMeasure) + 1, phase: 1)
        }
        if current.phase >= pulsesPerBeat {
            return BeatPosition(beat: (current.beat % beatsPerMeasure) + 1, phase: 1)
        }
        return BeatPosition(beat: current.beat, phase: current.phase + 1)
    }

    public func write(to samples: UnsafeMutablePointer<Float>) {
        samples.initialize(repeating: 0, count: frameCount)
        let clickFrames = min(intervalFrames, Int(sampleRate * 0.024))
        var position = start
        for pulse in 0..<pulseCount {
            position = self.position(after: position)
            let frequency = position.isDownbeat ? 2_100.0 : position.isBeatStart ? 1_600.0 : 1_320.0
            let amplitude = position.isDownbeat ? 0.95 : position.isBeatStart ? 0.8 : 0.58
            let offset = pulse * intervalFrames
            for frame in 0..<clickFrames {
                let time = Double(frame) / sampleRate
                samples[offset + frame] = Float(sin(2 * .pi * frequency * time) * exp(-time * 180) * amplitude)
            }
        }
    }

    private func greatestCommonDivisor(_ lhs: Int, _ rhs: Int) -> Int {
        var (a, b) = (lhs, rhs)
        while b != 0 { (a, b) = (b, a % b) }
        return a
    }
}

public enum BeatDescription {
    public static func spoken(playing: Bool, position: BeatPosition, pulsesPerBeat: Int, meter: TimeSignature) -> String {
        guard playing else { return "Stopped, \(meter)" }
        guard position.beat > 0 else { return "Waiting for beat 1, \(meter)" }
        let beat = "Beat \(position.beat) of \(meter.beats)"
        guard pulsesPerBeat > 1 else { return "\(beat), \(meter)" }
        return "\(beat), pulse \(position.phase) of \(pulsesPerBeat), \(meter)"
    }
}
