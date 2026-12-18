import AVFAudio
import Synchronization

final class MusicAudioSession: Sendable {
    enum Client: Hashable {
        case metronome
        case tuner
    }

    static let shared = MusicAudioSession()

    private let clients = Mutex<Set<Client>>([])

    func acquire(_ client: Client) throws {
        try clients.withLock { clients in
            let session = AVAudioSession.sharedInstance()
            if session.category != .playAndRecord {
                try session.setCategory(
                    .playAndRecord,
                    mode: .measurement,
                    options: [.defaultToSpeaker, .mixWithOthers, .allowBluetoothHFP]
                )
                try session.setAllowHapticsAndSystemSoundsDuringRecording(true)
                try? session.setPreferredIOBufferDuration(0.023)
            }
            try session.setActive(true)
            clients.insert(client)
        }
    }

    func release(_ client: Client) {
        clients.withLock { clients in
            clients.remove(client)
            guard clients.isEmpty else { return }
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
    }
}
