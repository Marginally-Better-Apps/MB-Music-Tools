import Foundation

public enum PitchReading: Equatable, Sendable {
    case unchanged
    case silent
    case frequency(Double)
}

public struct PitchSmoother: Sendable {
    private static let window = 3
    private static let silenceAfterMisses = 3
    private static let jumpCents = 80.0

    private var recent: [Double] = []
    private var misses = 0

    public init() {}

    public mutating func reset() {
        recent.removeAll()
        misses = 0
    }

    public mutating func add(_ frequency: Double?) -> PitchReading {
        guard let frequency else {
            misses += 1
            guard misses >= Self.silenceAfterMisses else { return .unchanged }
            recent.removeAll()
            return .silent
        }
        misses = 0
        if let previous = recent.last, abs(1200 * log2(frequency / previous)) > Self.jumpCents {
            recent.removeAll()
        }
        recent = Array((recent + [frequency]).suffix(Self.window))
        guard recent.count >= 2 else { return .unchanged }
        return .frequency(recent.sorted()[recent.count / 2])
    }
}
