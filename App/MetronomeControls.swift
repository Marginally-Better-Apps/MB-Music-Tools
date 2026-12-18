import Foundation
import MusicCore
import SwiftUI

struct TempoScrubber: View {
    private static let pointsPerStep = 18.0

    let bpm: Int
    let onChange: @MainActor (Int) -> Void
    @State private var startBPM: Int?
    @State private var drift = 0.0

    var body: some View {
        CountingText(value: Double(bpm))
            .font(.system(size: 96, weight: .semibold))
            .monospacedDigit()
            .kerning(-2)
            .frame(minWidth: 240, minHeight: 104)
            .contentShape(Rectangle())
            .scaleEffect(startBPM == nil ? 1 : 1.055)
            .shadow(color: .accentColor.opacity(startBPM == nil ? 0 : 0.56), radius: startBPM == nil ? 0 : 22)
            .offset(x: drift)
            .animation(.spring(response: 0.3, dampingFraction: 0.6), value: startBPM == nil)
            .gesture(scrub)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Tempo")
            .accessibilityValue("\(bpm) BPM")
            .accessibilityIdentifier("tempo")
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: onChange(bpm + 1)
                case .decrement: onChange(bpm - 1)
                @unknown default: break
                }
            }
    }

    private var scrub: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { drag in
                let start = startBPM ?? bpm
                startBPM = start
                drift = max(-18, min(18, drag.translation.width * 0.1))
                let next = Tempo.clamp(start + Int((drag.translation.width / Self.pointsPerStep).rounded()))
                if next != bpm { onChange(next) }
            }
            .onEnded { _ in
                startBPM = nil
                withAnimation(.spring(response: 0.35, dampingFraction: 0.5)) { drift = 0 }
            }
    }
}

struct CountingText: View, Animatable {
    var value: Double

    nonisolated var animatableData: Double {
        get { value }
        set { value = newValue }
    }

    var body: some View {
        Text(String(Int(value.rounded())))
    }
}

struct TempoRuler: View {
    private static let tickSpacing = 10.0
    private static let frictionPerSecond = 0.0300
    private static let restingSpeed = 4.0

    let bpm: Int
    let onChange: @MainActor (Int) -> Void
    @State private var center: Double?
    @State private var dragStart: Double?
    @State private var fling: Fling?

    var body: some View {
        let position = center ?? Double(bpm)
        Canvas { context, size in
            drawTicks(in: &context, size: size, center: position)
        }
        .frame(width: 240, height: 44)
        .overlay(alignment: .top) {
            Capsule().fill(Color.accentColor).frame(width: 2.5, height: 22)
        }
        .contentShape(Rectangle())
        .gesture(drag)
        .task(id: fling) { await coast() }
        .sensoryFeedback(trigger: bpm) { _, new in
            guard center != nil else { return nil }
            return new.isMultiple(of: 10) ? .impact(weight: .medium) : .selection
        }
        .accessibilityHidden(true)
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { value in
                fling = nil
                let start = dragStart ?? center ?? Double(bpm)
                dragStart = start
                move(to: start - value.translation.width / Self.tickSpacing)
            }
            .onEnded { value in
                dragStart = nil
                let velocity = -value.velocity.width / Self.tickSpacing
                if abs(velocity) < Self.restingSpeed * 4 {
                    settle()
                } else {
                    fling = Fling(start: center ?? Double(bpm), velocity: velocity, began: .now)
                }
            }
    }

    private func coast() async {
        guard let fling else { return }
        let decay = log(Self.frictionPerSecond)
        while !Task.isCancelled {
            let elapsed = Date.now.timeIntervalSince(fling.began)
            let speed = fling.velocity * pow(Self.frictionPerSecond, elapsed)
            let next = fling.start + fling.velocity * (pow(Self.frictionPerSecond, elapsed) - 1) / decay
            let clamped = min(Double(Tempo.range.upperBound), max(Double(Tempo.range.lowerBound), next))
            move(to: clamped)
            if abs(speed) < Self.restingSpeed || clamped != next {
                settle()
                self.fling = nil
                return
            }
            try? await Task.sleep(for: .milliseconds(16))
        }
    }

    private func move(to position: Double) {
        let clamped = min(Double(Tempo.range.upperBound), max(Double(Tempo.range.lowerBound), position))
        center = clamped
        let rounded = Tempo.clamp(clamped)
        if rounded != bpm { onChange(rounded) }
    }

    private func settle() {
        if let center { onChange(Tempo.clamp(center)) }
        center = nil
    }

    private func drawTicks(in context: inout GraphicsContext, size: CGSize, center: Double) {
        let half = size.width / 2
        let reach = Int((half / Self.tickSpacing).rounded(.up)) + 1
        let first = max(Tempo.range.lowerBound, Int(center.rounded(.down)) - reach)
        let last = min(Tempo.range.upperBound, Int(center.rounded(.up)) + reach)
        guard first <= last else { return }
        for value in first...last {
            let x = half + (Double(value) - center) * Self.tickSpacing
            let fade = max(0, 1 - pow(abs(x - half) / half, 1.6))
            let major = value.isMultiple(of: 10)
            let height = major ? 16.0 : value.isMultiple(of: 5) ? 11 : 7
            var tick = context
            tick.opacity = fade
            tick.fill(
                Path(roundedRect: CGRect(x: x - 0.75, y: 4, width: 1.5, height: height), cornerRadius: 1),
                with: .color(major ? .primary : .secondary)
            )
            if major {
                tick.draw(
                    Text(String(value)).font(.system(size: 10)).monospacedDigit().foregroundStyle(.secondary),
                    at: CGPoint(x: x, y: 30)
                )
            }
        }
    }

    private struct Fling: Equatable {
        let start: Double
        let velocity: Double
        let began: Date
    }
}

struct BeatDots: View {
    let meter: TimeSignature
    let position: BeatPosition
    let isPlaying: Bool
    let pulsesPerBeat: Int
    let pulseCount: Int
    let pulseInterval: TimeInterval

    var body: some View {
        let compact = meter.beats > 8
        let dot = compact ? 20.0 : 36
        let slot = compact ? 28.0 : 48
        let gap = compact ? 8.0 : 10
        let perRow = max(1, Int((360 + gap) / (slot + gap)))
        let rows = stride(from: 1, through: meter.beats, by: perRow).map { start in
            Array(start...min(meter.beats, start + perRow - 1))
        }
        VStack(spacing: gap) {
            ForEach(rows, id: \.first) { row in
                HStack(spacing: gap) {
                    ForEach(row, id: \.self) { beat in
                        BeatDot(
                            isFirst: beat == 1,
                            isActive: isPlaying && position.beat == beat,
                            size: dot,
                            pulseCount: pulseCount,
                            rippleDuration: max(0.09, min(0.32, pulseInterval * 0.85))
                        )
                        .frame(width: slot, height: slot)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity)
        .frame(height: 140)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Metronome beat")
        .accessibilityValue(BeatDescription.spoken(playing: isPlaying, position: position, pulsesPerBeat: pulsesPerBeat, meter: meter))
        .accessibilityIdentifier("metronome-beat")
    }
}

private struct BeatDot: View {
    let isFirst: Bool
    let isActive: Bool
    let size: Double
    let pulseCount: Int
    let rippleDuration: TimeInterval

    var body: some View {
        ZStack {
            if isFirst {
                Circle().strokeBorder(Color.accentColor, lineWidth: 2).frame(width: size + 8, height: size + 8)
            }
            Circle()
                .fill(Color.accentColor)
                .frame(width: size, height: size)
                .keyframeAnimator(initialValue: Ripple.resting, trigger: pulseCount) { content, ripple in
                    content.scaleEffect(ripple.scale).opacity(isActive ? ripple.opacity : 0)
                } keyframes: { _ in
                    KeyframeTrack(\.scale) {
                        MoveKeyframe(1)
                        CubicKeyframe(isFirst ? 1.9 : 1.6, duration: rippleDuration)
                    }
                    KeyframeTrack(\.opacity) {
                        MoveKeyframe(isFirst ? 0.5 : 0.35)
                        CubicKeyframe(0, duration: rippleDuration)
                    }
                }
            Circle()
                .fill(isActive ? Color.accentColor : Palette.beatRest)
                .frame(width: size, height: size)
        }
    }

    private struct Ripple {
        static let resting = Ripple(scale: 1, opacity: 0)

        var scale: Double
        var opacity: Double
    }
}

struct MeterPicker: View {
    let meter: TimeSignature
    let onChange: @MainActor (TimeSignature) -> Void
    @State private var editing = false

    var body: some View {
        HStack(spacing: 2) {
            ForEach(TimeSignature.presets, id: \.self) { preset in
                segment(preset.description, selected: preset == meter) { onChange(preset) }
                    .accessibilityLabel("\(preset.description) time")
            }
            segment(meter.isPreset ? "•••" : meter.description, selected: !meter.isPreset) { editing = true }
                .layoutPriority(1)
                .accessibilityLabel(meter.isPreset ? "Custom time" : "Custom time, \(meter.description)")
                .accessibilityHint("Choose any time signature")
        }
        .padding(3)
        .background(Palette.elevated, in: RoundedRectangle(cornerRadius: 14))
        .sheet(isPresented: $editing) { editor }
    }

    private func segment(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(selected ? .primary : .secondary)
                .frame(maxWidth: .infinity, minHeight: 42)
                .background {
                    if selected {
                        RoundedRectangle(cornerRadius: 11)
                            .fill(Palette.selected)
                            .shadow(color: .black.opacity(0.12), radius: 4, y: 1)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var editor: some View {
        NavigationStack {
            HStack(spacing: 0) {
                Picker("Beats per measure", selection: binding(\.beats) { TimeSignature(beats: $0, unit: meter.unit) }) {
                    ForEach(TimeSignature.beatRange, id: \.self) { Text(String($0)).tag($0) }
                }
                .frame(width: 110)
                Text("/").font(.system(size: 34, weight: .light))
                Picker("Note type", selection: binding(\.unit) { TimeSignature(beats: meter.beats, unit: $0) }) {
                    ForEach(TimeSignature.units, id: \.self) { Text(String($0)).tag($0) }
                }
                .frame(width: 110)
            }
            .pickerStyle(.wheel)
            .font(.system(size: 26, weight: .medium))
            .navigationTitle("Time Signature")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { editing = false }
                }
            }
        }
        .presentationDetents([.height(300)])
        .presentationDragIndicator(.visible)
    }

    private func binding(_ keyPath: KeyPath<TimeSignature, Int>, make: @escaping @MainActor (Int) -> TimeSignature) -> Binding<Int> {
        Binding(get: { meter[keyPath: keyPath] }, set: { onChange(make($0)) })
    }
}

struct ClickRhythmPicker: View {
    let rhythm: ClickRhythm
    let onChange: @MainActor (ClickRhythm) -> Void

    var body: some View {
        Picker("Click rhythm", selection: Binding(get: { rhythm }, set: { onChange($0) })) {
            ForEach(ClickRhythm.allCases, id: \.self) { option in
                Image("note-\(option.rawValue)")
                    .accessibilityLabel("\(option.label) click rhythm")
                    .tag(option)
            }
        }
        .pickerStyle(.segmented)
        .controlSize(.large)
        .frame(width: 300)
        .frame(maxWidth: .infinity)
    }
}
