import Foundation
import MusicCore
import Observation

@MainActor
@Observable
final class PreferenceStore {
    @ObservationIgnored private let defaults: UserDefaults

    var value: Preferences {
        didSet { defaults.set(value.json, forKey: Preferences.storageKey) }
    }

    init(defaults: UserDefaults = .standard, resetting: Bool = false) {
        if resetting { defaults.removeObject(forKey: Preferences.storageKey) }
        self.defaults = defaults
        value = Preferences(json: defaults.string(forKey: Preferences.storageKey))
    }
}
