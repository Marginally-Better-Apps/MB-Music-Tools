public enum ClickRhythm: String, CaseIterable, Sendable {
    case whole
    case half
    case quarter
    case eighth
    case triplet
    case sixteenth

    public var label: String {
        switch self {
        case .whole: "Whole"
        case .half: "Half"
        case .quarter: "Quarter"
        case .eighth: "Eighth"
        case .triplet: "Triplet"
        case .sixteenth: "16th"
        }
    }

    public var clicksPerBeat: Double {
        switch self {
        case .whole: 0.25
        case .half: 0.5
        case .quarter: 1
        case .eighth: 2
        case .triplet: 3
        case .sixteenth: 4
        }
    }

    public var pulsesPerBeat: Int { max(1, Int(clicksPerBeat.rounded())) }
}
