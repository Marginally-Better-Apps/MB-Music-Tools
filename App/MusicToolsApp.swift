import MusicCore
import SwiftUI

@main
struct MusicToolsApp: App {
    @State private var preferences: PreferenceStore
    @State private var metronome: MetronomeModel
    @State private var tuner: TunerModel

    init() {
        let launch = LaunchOptions.current
        let preferences = PreferenceStore(resetting: launch.resetsState)
        _preferences = State(initialValue: preferences)
        _metronome = State(initialValue: MetronomeModel(preferences: preferences))
        _tuner = State(initialValue: TunerModel(preferences: preferences, source: launch.pitchSource()))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(preferences)
                .environment(metronome)
                .environment(tuner)
                .preferredColorScheme(preferences.value.appearance.colorScheme)
        }
    }
}

struct LaunchOptions {
    static let current = LaunchOptions(environment: ProcessInfo.processInfo.environment)

    let resetsState: Bool
    private let fakePitch: Double?
    private let deniesMicrophone: Bool

    init(environment: [String: String]) {
        #if DEBUG
        resetsState = environment["MBMT_RESET_STATE"] == "1"
        fakePitch = environment["MBMT_FAKE_PITCH"].flatMap(Double.init)
        deniesMicrophone = environment["MBMT_DENY_MICROPHONE"] == "1"
        #else
        resetsState = false
        fakePitch = nil
        deniesMicrophone = false
        #endif
    }

    @MainActor
    func pitchSource() -> any PitchSource {
        if deniesMicrophone { return FixedPitchSource(status: .denied, frequency: nil) }
        if let fakePitch { return FixedPitchSource(status: .listening, frequency: fakePitch) }
        return TunerEngine()
    }
}

extension Appearance {
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}
