import Foundation

public enum Appearance: String, CaseIterable, Sendable {
    case system
    case light
    case dark

    public var label: String {
        switch self {
        case .system: "Automatic"
        case .light: "Light"
        case .dark: "Dark"
        }
    }
}

public struct Preferences: Equatable, Sendable {
    public static let storageKey = "music.preferences.v1"

    public var bpm = Tempo.defaultBPM
    public var timeSignature = TimeSignature.common
    public var clickRhythm = ClickRhythm.quarter
    public var transposition = Transposition.concert
    public var appearance = Appearance.system

    public init() {}

    public init(json: String?) {
        guard let data = json?.data(using: .utf8),
              let raw = try? JSONDecoder().decode(Stored.self, from: data) else { return }
        if let bpm = raw.bpm, Tempo.range.contains(bpm) { self.bpm = bpm }
        if let meter = raw.timeSignature.flatMap(TimeSignature.init) { timeSignature = meter }
        if let rhythm = raw.clickRhythm.flatMap(ClickRhythm.init) { clickRhythm = rhythm }
        if let transposition = raw.transposition.flatMap(Transposition.init) { self.transposition = transposition }
        if let appearance = raw.appearance.flatMap(Appearance.init) { self.appearance = appearance }
    }

    public var json: String {
        let stored = Stored(
            bpm: bpm,
            timeSignature: timeSignature.description,
            clickRhythm: clickRhythm.rawValue,
            transposition: transposition.rawValue,
            appearance: appearance.rawValue
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        guard let data = try? encoder.encode(stored), let json = String(bytes: data, encoding: .utf8) else { return "{}" }
        return json
    }

    private struct Stored: Codable {
        var bpm: Int?
        var timeSignature: String?
        var clickRhythm: String?
        var transposition: String?
        var appearance: String?

        init(bpm: Int?, timeSignature: String?, clickRhythm: String?, transposition: String?, appearance: String?) {
            self.bpm = bpm
            self.timeSignature = timeSignature
            self.clickRhythm = clickRhythm
            self.transposition = transposition
            self.appearance = appearance
        }

        init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            bpm = try? container.decode(Int.self, forKey: .bpm)
            timeSignature = try? container.decode(String.self, forKey: .timeSignature)
            clickRhythm = try? container.decode(String.self, forKey: .clickRhythm)
            transposition = try? container.decode(String.self, forKey: .transposition)
            appearance = try? container.decode(String.self, forKey: .appearance)
        }
    }
}
