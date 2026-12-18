import MusicCore
import SwiftUI

struct TunerScreen: View {
    let isActive: Bool
    @Binding var showingSettings: Bool
    @Environment(TunerModel.self) private var tuner
    @Environment(PreferenceStore.self) private var preferences

    var body: some View {
        @Bindable var preferences = preferences
        NavigationStack {
            GeometryReader { proxy in
                let diameter = min(proxy.size.width - 128, 300)
                ZStack {
                    TunerLensView(
                        pitch: tuner.isMicrophoneBlocked ? nil : tuner.pitch,
                        locked: tuner.lock.isLocked && !tuner.isMicrophoneBlocked,
                        diameter: diameter
                    )
                    if tuner.isMicrophoneBlocked {
                        MicrophoneButton(status: tuner.status)
                            .offset(y: diameter / 2 + 62)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Picker("Instrument transposition", selection: $preferences.value.transposition) {
                        ForEach(Transposition.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.menu)
                    .accessibilityIdentifier("transposition-picker")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    SettingsButton(isPresented: $showingSettings)
                }
            }
        }
        .task(id: isActive) {
            if isActive { await tuner.listen() }
        }
        .sensoryFeedback(.selection, trigger: tuner.lock.isLocked) { _, locked in locked }
    }
}

struct TunerLensView: View {
    let pitch: Pitch?
    let locked: Bool
    let diameter: Double
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let shift = pitch.map { locked ? 0 : TunerLens.offset(cents: $0.cents, diameter: diameter) } ?? 0
        ZStack {
            Circle()
                .strokeBorder(pitch == nil ? Palette.ringIdle : Palette.ringActive, lineWidth: 2.5)
            readout(note: .primary, cents: .secondary)
            if pitch != nil {
                ZStack {
                    locked ? Palette.inTune : Color.primary
                    readout(note: Color(uiColor: .systemBackground), cents: Color(uiColor: .systemBackground))
                }
                .frame(width: diameter * 2, height: diameter)
                .clipShape(Circle().offset(x: shift))
                .animation(reduceMotion ? nil : .interpolatingSpring(stiffness: 140, damping: 22), value: shift)
                .accessibilityHidden(true)
            }
        }
        .frame(width: diameter, height: diameter)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(pitch?.note ?? "No pitch")
        .accessibilityValue(description)
        .accessibilityIdentifier("tuner-note")
    }

    private var description: String {
        guard let pitch else { return "Listening for a note" }
        return locked ? "In tune" : pitch.spokenOffset
    }

    private func readout(note: Color, cents: Color) -> some View {
        let size = (diameter * 0.36).rounded()
        return VStack(spacing: 0) {
            Text(pitch?.note ?? " ")
                .font(.system(size: size, weight: .semibold))
                .monospacedDigit()
                .kerning(-size * 0.04)
                .foregroundStyle(note)
            Text(locked ? " " : pitch?.signedCents ?? " ")
                .font(.system(size: 22, weight: .medium))
                .monospacedDigit()
                .foregroundStyle(cents)
                .frame(minHeight: 28)
        }
        .padding(.top, 28)
        .frame(width: diameter, height: diameter)
    }
}

struct MicrophoneButton: View {
    let status: TunerStatus
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button {
            if let url = AppLinks.systemSettings { openURL(url) }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "mic.slash").foregroundStyle(.secondary)
                Text(status == .denied ? "Microphone access is off" : "Microphone unavailable")
                Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(.secondary)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(Palette.elevated, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Open microphone settings")
    }
}
