import Foundation

public enum Transposition: String, CaseIterable, Sendable {
    case concert
    case bb
    case eb
    case f

    public var label: String {
        switch self {
        case .concert: "Concert"
        case .bb: "B♭"
        case .eb: "E♭"
        case .f: "F"
        }
    }

    var semitones: Int {
        switch self {
        case .concert: 0
        case .bb: 2
        case .eb: 9
        case .f: 7
        }
    }
}

public struct Pitch: Equatable, Sendable {
    public static let audibleRange = 55.0...2000.0
    private static let names = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"]

    public let note: String
    public let cents: Int

    public init(note: String, cents: Int) {
        self.note = note
        self.cents = cents
    }

    public init?(frequency: Double, transposition: Transposition = .concert) {
        guard frequency.isFinite, Self.audibleRange.contains(frequency) else { return nil }
        let exact = 69 + 12 * log2(frequency / 440)
        let sounding = exact.rounded()
        let written = Int(sounding) + transposition.semitones
        let octave = Int((Double(written) / 12).rounded(.down)) - 1
        note = "\(Self.names[((written % 12) + 12) % 12])\(octave)"
        cents = Int(((exact - sounding) * 100).rounded())
    }

    public var spokenOffset: String {
        cents == 0 ? "In tune" : "\(abs(cents)) cents \(cents < 0 ? "flat" : "sharp")"
    }

    public var signedCents: String {
        cents == 0 ? "" : "\(cents > 0 ? "+" : "−")\(abs(cents))"
    }
}

public struct TuningLock: Sendable {
    public static let lockCents = 3
    public static let releaseCents = 6

    public private(set) var isLocked = false

    public init() {}

    public mutating func update(_ pitch: Pitch?) {
        guard let pitch else {
            isLocked = false
            return
        }
        let offset = abs(pitch.cents)
        isLocked = offset <= Self.lockCents || (isLocked && offset <= Self.releaseCents)
    }
}

public enum TunerLens {
    public static let maximumShift = 0.5

    public static func offset(cents: Int, diameter: Double) -> Double {
        let amount = Double(min(abs(cents), 50)) / 50
        let direction: Double = cents == 0 ? 0 : cents < 0 ? -1 : 1
        return direction * diameter * maximumShift * pow(amount, 0.7)
    }
}
