import MusicCore
import SwiftUI

struct MetronomeScreen: View {
    @Binding var showingSettings: Bool
    @Environment(MetronomeModel.self) private var metronome
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var taps = 0

    var body: some View {
        NavigationStack {
            ViewThatFits(in: .vertical) {
                controls(spacing: nil)
                ScrollView { controls(spacing: 24) }
            }
            .safeAreaInset(edge: .bottom) { transport }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    SettingsButton(isPresented: $showingSettings)
                }
            }
        }
    }

    private func controls(spacing: CGFloat?) -> some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                TempoScrubber(bpm: metronome.bpm, onChange: metronome.setTempo)
                TempoRuler(bpm: metronome.bpm, onChange: metronome.setTempo)
            }
            gap(spacing)
            BeatDots(
                meter: metronome.meter,
                position: metronome.position,
                isPlaying: metronome.isPlaying,
                pulsesPerBeat: metronome.pulsesPerBeat,
                pulseCount: metronome.pulseCount,
                pulseInterval: metronome.pulseInterval
            )
            gap(spacing)
            section("Time signature") {
                MeterPicker(meter: metronome.meter, onChange: metronome.select)
            }
            gap(spacing)
            section("Clicks") {
                ClickRhythmPicker(rhythm: metronome.rhythm, onChange: metronome.select)
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 36)
        .padding(.bottom, 16)
        .frame(maxWidth: 420)
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder
    private func gap(_ spacing: CGFloat?) -> some View {
        if let spacing { Spacer().frame(height: spacing) } else { Spacer(minLength: 16) }
    }

    private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 4)
            content()
        }
    }

    private var transport: some View {
        HStack(spacing: 16) {
            Button {
                taps += 1
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) {
                    metronome.tap(at: ProcessInfo.processInfo.systemUptime)
                }
            } label: {
                Label("Tap", systemImage: "hand.tap.fill")
                    .frame(width: 96, height: 44)
            }
            .glassButton()
            .accessibilityLabel("Tap tempo")
            .accessibilityHint("Tap along with the music to set the tempo")
            .sensoryFeedback(.impact(weight: .light), trigger: taps)

            Button(action: metronome.toggle) {
                Label(metronome.isPlaying ? "Stop" : "Start", systemImage: metronome.isPlaying ? "stop.fill" : "play.fill")
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .glassButton(prominent: !metronome.isPlaying)
            .accessibilityLabel(metronome.isPlaying ? "Stop metronome" : "Start metronome")
        }
        .font(.title3.weight(.semibold))
        .controlSize(.large)
        .buttonBorderShape(.capsule)
        .frame(maxWidth: 420)
        .padding(.horizontal, 24)
        .padding(.top, 8)
        .padding(.bottom, 16)
    }
}
