import AVFAudio
import Dispatch
import MusicCore

enum TunerStatus: Equatable, Sendable {
    case idle
    case listening
    case denied
    case unavailable
}

@MainActor
protocol PitchSource: AnyObject {
    func start() async -> (TunerStatus, AsyncStream<Double?>)
    func stop()
}

@MainActor
final class TunerEngine: PitchSource {
    private let engine = AVAudioEngine()
    private var continuation: AsyncStream<Double?>.Continuation?
    private var observers: [any NSObjectProtocol] = []
    private var isTapped = false

    func start() async -> (TunerStatus, AsyncStream<Double?>) {
        guard await AVAudioApplication.requestRecordPermission() else { return (.denied, Self.finished) }
        if continuation != nil { stop() }
        do {
            try MusicAudioSession.shared.acquire(.tuner)
            let input = engine.inputNode
            let format = input.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { throw TunerEngineError.noInput }
            let (stream, continuation) = AsyncStream.makeStream(of: Double?.self, bufferingPolicy: .bufferingNewest(4))
            input.installTap(onBus: 0, bufferSize: 4096, format: format, block: Self.detector(yieldingTo: continuation))
            isTapped = true
            self.continuation = continuation
            engine.prepare()
            try engine.start()
            observeSystemAudio()
            return (.listening, stream)
        } catch {
            stop()
            return (.unavailable, Self.finished)
        }
    }

    func stop() {
        if isTapped { engine.inputNode.removeTap(onBus: 0) }
        isTapped = false
        engine.stop()
        continuation?.finish()
        continuation = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
        MusicAudioSession.shared.release(.tuner)
    }

    private static var finished: AsyncStream<Double?> {
        AsyncStream { $0.finish() }
    }

    nonisolated private static func detector(yieldingTo continuation: AsyncStream<Double?>.Continuation) -> AVAudioNodeTapBlock {
        let analysis = DispatchQueue(label: "com.marginallybetterapps.musictools.pitch", qos: .userInitiated)
        return { buffer, _ in
            guard let channel = buffer.floatChannelData?[0] else { return }
            let samples = Array(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
            let sampleRate = buffer.format.sampleRate
            analysis.async {
                continuation.yield(PitchDetector.frequency(samples, sampleRate: sampleRate))
            }
        }
    }

    private func observeSystemAudio() {
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
                let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                guard type == AVAudioSession.InterruptionType.began.rawValue else { return }
                MainActor.assumeIsolated { self?.stop() }
            },
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.stop() }
            },
        ]
    }
}

enum TunerEngineError: Error {
    case noInput
}

@MainActor
final class FixedPitchSource: PitchSource {
    private let status: TunerStatus
    private let frequency: Double?
    private var task: Task<Void, Never>?

    init(status: TunerStatus, frequency: Double?) {
        self.status = status
        self.frequency = frequency
    }

    func start() async -> (TunerStatus, AsyncStream<Double?>) {
        let (stream, continuation) = AsyncStream.makeStream(of: Double?.self)
        guard status == .listening else {
            continuation.finish()
            return (status, stream)
        }
        let frequency = frequency
        task = Task {
            while !Task.isCancelled {
                continuation.yield(frequency)
                try? await Task.sleep(for: .milliseconds(50))
            }
            continuation.finish()
        }
        return (status, stream)
    }

    func stop() {
        task?.cancel()
        task = nil
    }
}
