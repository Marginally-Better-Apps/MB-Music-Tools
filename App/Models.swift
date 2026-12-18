import Foundation
import MusicCore
import Observation
import UIKit

@MainActor
@Observable
final class TunerModel {
    private(set) var status = TunerStatus.idle
    private(set) var frequency: Double?
    private(set) var lock = TuningLock()

    @ObservationIgnored private let preferences: PreferenceStore
    @ObservationIgnored private let source: any PitchSource

    init(preferences: PreferenceStore, source: any PitchSource) {
        self.preferences = preferences
        self.source = source
    }

    var pitch: Pitch? {
        frequency.flatMap { Pitch(frequency: $0, transposition: preferences.value.transposition) }
    }

    var isMicrophoneBlocked: Bool { status == .denied || status == .unavailable }

    func listen() async {
        while !Task.isCancelled {
            let (status, readings) = await source.start()
            self.status = status
            if status == .denied { return }
            var smoother = PitchSmoother()
            for await reading in readings {
                switch smoother.add(reading) {
                case .unchanged: break
                case .silent: show(nil)
                case let .frequency(frequency): show(frequency)
                }
            }
            source.stop()
            show(nil)
            try? await Task.sleep(for: .milliseconds(500))
        }
        source.stop()
        show(nil)
        status = .idle
    }

    private func show(_ frequency: Double?) {
        self.frequency = frequency
        lock.update(pitch)
    }
}

@MainActor
@Observable
final class MetronomeModel {
    private(set) var isPlaying = false
    private(set) var position = BeatPosition.stopped
    private(set) var pulsesPerBeat = 1
    private(set) var pulseCount = 0
    private(set) var pulseInterval: TimeInterval = 0.5

    @ObservationIgnored private let preferences: PreferenceStore
    @ObservationIgnored private let clock = MetronomeClock()
    @ObservationIgnored private let haptics = MetronomeHaptics()
    @ObservationIgnored private var tapTempo = TapTempo()
    @ObservationIgnored private let commands: AsyncStream<MetronomeClock.Command>
    @ObservationIgnored private let send: AsyncStream<MetronomeClock.Command>.Continuation

    init(preferences: PreferenceStore) {
        self.preferences = preferences
        (commands, send) = AsyncStream.makeStream(of: MetronomeClock.Command.self)
    }

    var bpm: Int { preferences.value.bpm }
    var meter: TimeSignature { preferences.value.timeSignature }
    var rhythm: ClickRhythm { preferences.value.clickRhythm }

    func run() async {
        await withDiscardingTaskGroup { group in
            group.addTask { [clock, commands] in
                for await command in commands { await clock.perform(command) }
            }
            for await event in clock.events { handle(event) }
        }
    }

    private func handle(_ event: MetronomeClock.Event) {
        switch event {
        case let .playing(playing):
            isPlaying = playing
            if !playing { position = .stopped }
        case let .pulse(position, pulsesPerBeat, interval):
            self.position = position
            self.pulsesPerBeat = pulsesPerBeat
            pulseInterval = interval
            pulseCount += 1
            haptics.play(position, interval: interval)
        }
    }

    func toggle() {
        if isPlaying {
            isPlaying = false
            position = .stopped
            send.yield(.stop)
        } else {
            isPlaying = true
            position = .stopped
            send.yield(.start(settings))
        }
    }

    func setTempo(_ bpm: Int) {
        tapTempo.reset()
        commit(bpm)
    }

    func tap(at time: TimeInterval) {
        guard let measured = tapTempo.tap(at: time) else { return }
        commit(measured)
    }

    func select(_ meter: TimeSignature) {
        preferences.value.timeSignature = meter
        resetPosition()
    }

    func select(_ rhythm: ClickRhythm) {
        preferences.value.clickRhythm = rhythm
        resetPosition()
    }

    private var settings: MetronomeClock.Settings {
        MetronomeClock.Settings(bpm: bpm, beatsPerMeasure: meter.beats, clicksPerBeat: rhythm.clicksPerBeat)
    }

    private func commit(_ bpm: Int) {
        let clamped = Tempo.clamp(bpm)
        guard clamped != preferences.value.bpm else { return }
        preferences.value.bpm = clamped
        syncClock()
    }

    private func resetPosition() {
        position = .stopped
        pulsesPerBeat = rhythm.pulsesPerBeat
        syncClock()
    }

    private func syncClock() {
        send.yield(.update(settings))
    }
}

@MainActor
final class MetronomeHaptics {
    private static let fastestSubdivision: TimeInterval = 0.09

    private let downbeat = UIImpactFeedbackGenerator(style: .heavy)
    private let beat = UIImpactFeedbackGenerator(style: .soft)
    private let subdivision = UIImpactFeedbackGenerator(style: .light)

    func play(_ position: BeatPosition, interval: TimeInterval) {
        if position.isDownbeat {
            downbeat.impactOccurred()
        } else if position.isBeatStart {
            beat.impactOccurred()
        } else if interval >= Self.fastestSubdivision {
            subdivision.impactOccurred()
        }
    }
}
