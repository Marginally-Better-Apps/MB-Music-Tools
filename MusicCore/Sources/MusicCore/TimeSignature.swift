public struct TimeSignature: Hashable, Sendable, CustomStringConvertible {
    public static let beatRange = 1...32
    public static let units = [1, 2, 4, 8, 16, 32]
    public static let presets = ["2/4", "3/4", "4/4", "6/8"].compactMap(TimeSignature.init)
    public static let common = TimeSignature(beats: 4, unit: 4)

    public let beats: Int
    public let unit: Int

    public init(beats: Int, unit: Int) {
        self.beats = min(Self.beatRange.upperBound, max(Self.beatRange.lowerBound, beats))
        self.unit = Self.units.contains(unit) ? unit : 4
    }

    public init?(_ text: String) {
        let parts = text.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 2, let beats = Int(parts[0]), let unit = Int(parts[1]),
              Self.beatRange.contains(beats), Self.units.contains(unit) else { return nil }
        self.init(beats: beats, unit: unit)
    }

    public var description: String { "\(beats)/\(unit)" }

    public var isPreset: Bool { Self.presets.contains(self) }

    public var unitName: String {
        switch unit {
        case 1: "whole note"
        case 2: "half note"
        case 4: "quarter note"
        case 8: "eighth note"
        case 16: "sixteenth note"
        default: "thirty-second note"
        }
    }
}
