import AVFAudio
import Dispatch
import MusicCore

actor MetronomeClock {
    struct Settings: Equatable, Sendable {
        var bpm: Int
        var beatsPerMeasure: Int
        var clicksPerBeat: Double
    }

    enum Command: Sendable {
        case start(Settings)
        case stop
        case update(Settings)
    }

    enum Event: Sendable {
        case playing(Bool)
        case pulse(BeatPosition, pulsesPerBeat: Int, interval: TimeInterval)
    }

    private static let sampleRate = 48_000.0
    private static let leadTime = 0.08

    nonisolated let events: AsyncStream<Event>
    nonisolated var unownedExecutor: UnownedSerialExecutor { queue.asUnownedSerialExecutor() }

    private let queue = DispatchSerialQueue(label: "com.marginallybetterapps.musictools.metronome", qos: .userInteractive)
    private let continuation: AsyncStream<Event>.Continuation
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1)
    private var timer: (any DispatchSourceTimer)?
    private var observers: [any NSObjectProtocol] = []
    private var settings = Settings(bpm: Tempo.defaultBPM, beatsPerMeasure: 4, clicksPerBeat: 1)
    private var position = BeatPosition.stopped
    private var nextPulse: DispatchTime?
    private var isPlaying = false

    init() {
        (events, continuation) = AsyncStream.makeStream(of: Event.self, bufferingPolicy: .bufferingNewest(8))
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: format)
        engine.prepare()
    }

    func perform(_ command: Command) {
        switch command {
        case let .start(settings): start(settings)
        case .stop: stop()
        case let .update(settings): update(settings)
        }
    }

    private func start(_ settings: Settings) {
        self.settings = settings
        position = .stopped
        isPlaying = true
        observeSystemAudio()
        do {
            try MusicAudioSession.shared.acquire(.metronome)
            if !engine.isRunning { try engine.start() }
            schedule(after: Self.leadTime)
            continuation.yield(.playing(true))
        } catch {
            stop()
        }
    }

    private func stop() {
        isPlaying = false
        nextPulse = nil
        timer?.cancel()
        timer = nil
        player.stop()
        engine.pause()
        continuation.yield(.playing(false))
        MusicAudioSession.shared.release(.metronome)
    }

    private func update(_ next: Settings) {
        let meterChanged = next.beatsPerMeasure != settings.beatsPerMeasure || next.clicksPerBeat != settings.clicksPerBeat
        settings = next
        if meterChanged { position = .stopped }
        guard isPlaying else { return }
        let now = DispatchTime.now().uptimeNanoseconds
        let scheduled = nextPulse?.uptimeNanoseconds ?? now
        let remaining = Double(scheduled > now ? scheduled - now : 0) / 1_000_000_000
        schedule(after: max(Self.leadTime, remaining))
    }

    private var pattern: MetronomeClickPattern {
        MetronomeClickPattern(
            sampleRate: Self.sampleRate,
            bpm: Tempo.clamp(settings.bpm),
            beatsPerMeasure: settings.beatsPerMeasure,
            clicksPerBeat: settings.clicksPerBeat,
            start: position
        )
    }

    private func schedule(after delay: TimeInterval) {
        let pattern = pattern
        guard let format, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(pattern.frameCount)),
              let samples = buffer.floatChannelData?[0] else { return }
        buffer.frameLength = AVAudioFrameCount(pattern.frameCount)
        pattern.write(to: samples)

        timer?.cancel()
        player.stop()
        player.scheduleBuffer(buffer, at: nil, options: .loops)
        player.prepare(withFrameCount: min(buffer.frameLength, 8192))
        player.play(at: AVAudioTime(hostTime: mach_absolute_time() + AVAudioTime.hostTime(forSeconds: delay)))

        let interval = DispatchTimeInterval.nanoseconds(Int(pattern.pulseInterval * 1_000_000_000))
        let firstPulse = DispatchTime.now() + delay
        nextPulse = firstPulse
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: firstPulse, repeating: interval, leeway: .milliseconds(1))
        timer.setEventHandler { [weak self] in
            self?.assumeIsolated { $0.pulse(interval: interval) }
        }
        self.timer = timer
        timer.resume()
    }

    private func pulse(interval: DispatchTimeInterval) {
        guard isPlaying else { return }
        let pattern = pattern
        position = pattern.position(after: position)
        nextPulse = nextPulse?.advanced(by: interval)
        continuation.yield(.pulse(position, pulsesPerBeat: pattern.pulsesPerBeat, interval: pattern.pulseInterval))
    }

    private func restartAfterConfigurationChange() {
        guard isPlaying, !engine.isRunning || !player.isPlaying else { return }
        do {
            try MusicAudioSession.shared.acquire(.metronome)
            if !engine.isRunning { try engine.start() }
            schedule(after: Self.leadTime)
        } catch {
            stop()
        }
    }

    private func observeSystemAudio() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self] note in
                let type = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                guard type == AVAudioSession.InterruptionType.began.rawValue else { return }
                Task { await self?.stop() }
            },
            center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) { [weak self] note in
                let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
                guard reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
                Task { await self?.stop() }
            },
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
                Task { await self?.restartAfterConfigurationChange() }
            },
        ]
    }
}
