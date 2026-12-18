import Foundation

public enum Tempo {
    public static let range = 30...300
    public static let defaultBPM = 120

    public static func clamp(_ bpm: Int) -> Int {
        min(range.upperBound, max(range.lowerBound, bpm))
    }

    public static func clamp(_ bpm: Double) -> Int {
        clamp(Int(bpm.rounded()))
    }
}

public struct TapTempo: Sendable {
    public static let resetInterval: TimeInterval = 2
    private static let window = 4

    private var taps: [TimeInterval] = []

    public init() {}

    public mutating func reset() {
        taps.removeAll()
    }

    public mutating func tap(at time: TimeInterval) -> Int? {
        if let last = taps.last, time - last > Self.resetInterval {
            taps = [time]
        } else {
            taps = Array((taps + [time]).suffix(Self.window))
        }
        guard taps.count == Self.window else { return nil }
        let intervals = zip(taps.dropFirst(), taps).map { $0 - $1 }
        guard intervals.allSatisfy({ $0 > 0 }) else { return nil }
        let average = intervals.reduce(0, +) / Double(intervals.count)
        return Tempo.clamp(60 / average)
    }
}
