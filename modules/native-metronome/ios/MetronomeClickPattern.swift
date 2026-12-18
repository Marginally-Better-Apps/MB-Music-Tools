import Foundation

// The musical model of the metronome: which pulse sounds and how. Kept free of
// AVAudioEngine so the exact samples the render thread plays can be checked on macOS.

enum MetronomeVoice: String, CaseIterable {
  case wood, click, beep
}

// Accent levels as sent from JS: 0 mutes the beat, 3 is the strongest.
enum MetronomeAccent {
  static let mute = 0
  static let soft = 1
  static let normal = 2
  static let strong = 3
}

struct MetronomePosition: Equatable {
  var bar: Int
  var pulseInBar: Int
}

struct MetronomePulse: Equatable {
  let beat: Int
  let phase: Int
  let phaseCount: Int
  let bar: Int
  let accent: Int
  let muted: Bool
}

struct MetronomeClickPattern {
  static let minimumBPM = 30
  static let maximumBPM = 300
  static let maximumBeats = 32
  static let maximumGapBars = 32
  // The live renderer has no buffer to outgrow, so a gap cycle of any length runs. JS still
  // reads a limit; this one is never reached.
  static let maximumSeconds = 1e9
  static let defaultAccents = [MetronomeAccent.strong, MetronomeAccent.normal, MetronomeAccent.normal, MetronomeAccent.normal]

  let sampleRate: Double
  let bpm: Int
  let accents: [Int]
  let clickRate: Int
  let barsOn: Int
  let barsOff: Int
  let gapOrigin: Int
  let start: MetronomePosition

  init(
    sampleRate: Double,
    bpm: Int,
    accents: [Int],
    clickRate: Int,
    barsOn: Int = 0,
    barsOff: Int = 0,
    gapOrigin: Int = 0,
    start: MetronomePosition = MetronomePosition(bar: 0, pulseInBar: 0)
  ) {
    self.sampleRate = sampleRate
    self.bpm = MetronomeClickPattern.normalizedBPM(bpm)
    self.accents = MetronomeClickPattern.normalizedAccents(accents)
    self.clickRate = MetronomeClickPattern.normalizedClickRate(Double(clickRate))
    self.barsOn = MetronomeClickPattern.normalizedGapBars(barsOn)
    self.barsOff = MetronomeClickPattern.normalizedGapBars(barsOff)
    self.gapOrigin = gapOrigin
    let pulsesPerBar = self.accents.count * self.clickRate
    self.start = start.pulseInBar < pulsesPerBar ? start : MetronomePosition(bar: start.bar + 1, pulseInBar: 0)
  }

  static func normalizedBPM(_ bpm: Int) -> Int { min(maximumBPM, max(minimumBPM, bpm)) }

  static func normalizedAccents(_ values: [Int]) -> [Int] {
    guard !values.isEmpty else { return defaultAccents }
    return values.prefix(maximumBeats).map { min(MetronomeAccent.strong, max(MetronomeAccent.mute, $0)) }
  }

  static func normalizedClickRate(_ value: Double) -> Int {
    [1.0, 2.0, 3.0, 4.0].contains(value) ? Int(value) : 1
  }

  static func normalizedGapBars(_ value: Int) -> Int { min(maximumGapBars, max(0, value)) }

  static func intervalFrames(sampleRate: Double, bpm: Int, clickRate: Int) -> Int {
    max(1, Int((sampleRate * 60.0 / Double(bpm) / Double(clickRate)).rounded()))
  }

  static func gapEnabled(barsOn: Int, barsOff: Int) -> Bool { barsOn > 0 && barsOff > 0 }

  // Whether `bar` is a silent bar and how many bars of its play or rest phase remain, itself included.
  static func gapPhase(bar: Int, origin: Int, barsOn: Int, barsOff: Int) -> (rest: Bool, barsLeft: Int) {
    let cycle = barsOn + barsOff
    let index = ((bar - origin) % cycle + cycle) % cycle
    return index >= barsOn ? (true, cycle - index) : (false, barsOn - index)
  }

  // Pulses are whole frames apart, so clocks must use the rounded interval too.
  var intervalFrames: Int {
    MetronomeClickPattern.intervalFrames(sampleRate: sampleRate, bpm: bpm, clickRate: clickRate)
  }

  var intervalSeconds: Double { Double(intervalFrames) / sampleRate }
  var beatsPerBar: Int { accents.count }
  var pulsesPerBar: Int { beatsPerBar * clickRate }

  var gapEnabled: Bool { MetronomeClickPattern.gapEnabled(barsOn: barsOn, barsOff: barsOff) }

  var barsPerCycle: Int { gapEnabled ? barsOn + barsOff : 1 }
  var pulseCount: Int { pulsesPerBar * barsPerCycle }

  func position(afterPulses count: Int) -> MetronomePosition {
    let total = start.pulseInBar + count
    return MetronomePosition(bar: start.bar + total / pulsesPerBar, pulseInBar: total % pulsesPerBar)
  }

  func isSilentBar(_ bar: Int) -> Bool {
    gapEnabled && MetronomeClickPattern.gapPhase(bar: bar, origin: gapOrigin, barsOn: barsOn, barsOff: barsOff).rest
  }

  func gapBarsLeft(_ bar: Int) -> Int {
    gapEnabled ? MetronomeClickPattern.gapPhase(bar: bar, origin: gapOrigin, barsOn: barsOn, barsOff: barsOff).barsLeft : 0
  }

  // Pulse `index` counts from `start`.
  func pulse(at index: Int) -> MetronomePulse {
    let position = position(afterPulses: index)
    let beatIndex = position.pulseInBar / clickRate
    let accent = accents[beatIndex]
    return MetronomePulse(
      beat: beatIndex + 1,
      phase: position.pulseInBar % clickRate + 1,
      phaseCount: clickRate,
      bar: position.bar,
      accent: accent,
      muted: accent == MetronomeAccent.mute || isSilentBar(position.bar)
    )
  }
}

// One rendered click per strength. Each is peak-normalized, so loudness is a
// deliberate choice and never clips.
struct MetronomeSounds {
  let accent: [Float]
  let normal: [Float]
  let soft: [Float]
  let subdivision: [Float]

  static let peaks = (accent: 0.92, normal: 0.7, soft: 0.45, subdivision: 0.34)

  init(voice: MetronomeVoice, sampleRate: Double) {
    let peaks = MetronomeSounds.peaks
    switch voice {
    case .wood:
      accent = MetronomeSounds.wood(sampleRate, pitch: 1.22, brightness: 0.8, decay: 1.15, peak: peaks.accent)
      normal = MetronomeSounds.wood(sampleRate, pitch: 1, brightness: 0.5, decay: 0.85, peak: peaks.normal)
      soft = MetronomeSounds.wood(sampleRate, pitch: 1, brightness: 0.35, decay: 0.75, peak: peaks.soft)
      subdivision = MetronomeSounds.wood(sampleRate, pitch: 1.1, brightness: 0.4, decay: 0.7, peak: peaks.subdivision)
    case .click:
      accent = MetronomeSounds.tick(sampleRate, transient: 4_200, body: 0.5, peak: peaks.accent)
      normal = MetronomeSounds.tick(sampleRate, transient: 3_400, body: 0, peak: peaks.normal)
      soft = MetronomeSounds.tick(sampleRate, transient: 3_400, body: 0, peak: peaks.soft)
      subdivision = MetronomeSounds.tick(sampleRate, transient: 3_000, body: 0, peak: peaks.subdivision)
    case .beep:
      accent = MetronomeSounds.beep(sampleRate, frequency: 2_100, peak: peaks.accent)
      normal = MetronomeSounds.beep(sampleRate, frequency: 1_600, peak: peaks.normal)
      soft = MetronomeSounds.beep(sampleRate, frequency: 1_600, peak: peaks.soft)
      subdivision = MetronomeSounds.beep(sampleRate, frequency: 1_320, peak: peaks.subdivision)
    }
  }

  // Strongest first; `strength(of:)` indexes into this.
  var all: [[Float]] { [accent, normal, soft, subdivision] }

  static func strength(of pulse: MetronomePulse) -> Int? {
    if pulse.muted { return nil }
    if pulse.phase > 1 { return 3 }
    switch pulse.accent {
    case MetronomeAccent.soft: return 2
    case MetronomeAccent.strong: return 0
    default: return 1
    }
  }

  func samples(for pulse: MetronomePulse) -> [Float]? {
    MetronomeSounds.strength(of: pulse).map { all[$0] }
  }

  // A struck hardwood bar: a breath of noise, then two inharmonic modes ringing down.
  private static func wood(_ rate: Double, pitch: Double, brightness: Double, decay: Double, peak: Double) -> [Float] {
    var noise = Noise(seed: 0x5EED)
    var previous = 0.0
    return shaped(rate, seconds: 0.14, fadeOut: 0.015, peak: peak) { time in
      let white = noise.next()
      let edge = white - previous
      previous = white
      let strike = time < 0.0015 ? edge * exp(-time / 0.0005) * 0.6 : 0
      let low = sin(2 * .pi * 880 * pitch * time) * exp(-time / (0.034 * decay))
      let high = sin(2 * .pi * 2_380 * pitch * time) * exp(-time / (0.016 * decay)) * brightness
      return strike + low + high
    }
  }

  // A dry mechanical tick: high-passed noise with a tiny metallic edge.
  private static func tick(_ rate: Double, transient: Double, body: Double, peak: Double) -> [Float] {
    var noise = Noise(seed: 0x71C4)
    let smoothing = 1 / (1 + 2 * .pi * 1_500 / rate)
    var lastInput = 0.0
    var highPassed = 0.0
    return shaped(rate, seconds: 0.009, fadeOut: 0.002, peak: peak) { time in
      let white = noise.next()
      highPassed = smoothing * (highPassed + white - lastInput)
      lastInput = white
      let rattle = highPassed * exp(-time / 0.0018)
      let edge = sin(2 * .pi * transient * time) * exp(-time / 0.0012) * 0.8
      let knock = sin(2 * .pi * 1_500 * time) * exp(-time / 0.003) * body
      return rattle + edge + knock
    }
  }

  private static func beep(_ rate: Double, frequency: Double, peak: Double) -> [Float] {
    shaped(rate, seconds: 0.024, fadeOut: 0.004, peak: peak) { time in
      sin(2 * .pi * frequency * time) * exp(-time * 180)
    }
  }

  // Renders, eases in over 0.3 ms and out at the end, then scales to `peak`.
  private static func shaped(
    _ rate: Double,
    seconds: Double,
    fadeOut: Double,
    peak: Double,
    _ sample: (Double) -> Double
  ) -> [Float] {
    let count = max(1, Int(rate * seconds))
    let fadeInFrames = max(1, Int(rate * 0.0003))
    let fadeOutFrames = max(1, Int(rate * fadeOut))
    var values = (0..<count).map { sample(Double($0) / rate) }
    for index in 0..<count {
      if index < fadeInFrames { values[index] *= 0.5 - 0.5 * cos(.pi * Double(index) / Double(fadeInFrames)) }
      let remaining = count - 1 - index
      if remaining < fadeOutFrames { values[index] *= 0.5 - 0.5 * cos(.pi * Double(remaining) / Double(fadeOutFrames)) }
    }
    let loudest = values.reduce(0) { max($0, abs($1)) }
    let gain = loudest > 0 ? peak / loudest : 0
    return values.map { Float($0 * gain) }
  }

  // Deterministic, so every launch renders identical clicks.
  private struct Noise {
    var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> Double {
      state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
      return Double(state >> 11) / Double(1 << 53) * 2 - 1
    }
  }
}
