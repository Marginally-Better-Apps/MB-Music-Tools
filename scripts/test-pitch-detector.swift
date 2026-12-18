import Foundation

let rate = 48_000.0
func tone(_ hz: Double, amplitude: Double = 0.25, harmonics: Bool = false, count: Int = 4096, offset: Int = 0) -> [Float] {
  (0..<count).map { i in
    let x = 2 * Double.pi * hz * Double(i + offset) / rate
    return Float(amplitude * (sin(x) + (harmonics ? 0.6 * sin(2 * x) + 0.3 * sin(3 * x) : 0)))
  }
}
func cents(_ a: Double, _ b: Double) -> Double { abs(1200 * log2(a / b)) }

// Detector: the instrument range from a tuba's low E to a piccolo's top C8.
for hz in [41.203, 55, 65.406, 110, 233.082, 440, 452.893, 880, 1760, 2093.005, 2637.02, 3135.963, 3520, 3951.066, 4186.009] {
  for harmonic in [false, true] {
    guard let result = PitchDetector.analyze(tone(hz, harmonics: harmonic), sampleRate: rate) else {
      fatalError("Missing pitch at \(hz) harmonics=\(harmonic)")
    }
    precondition(cents(result.frequency, hz) < 3, "Inaccurate pitch \(result.frequency) expected \(hz)")
    precondition(result.confidence > 0.88 && result.confidence <= 1, "Low confidence \(result.confidence) at \(hz)")
  }
}
// The top octave at 48 and 44.1 kHz: a period of only 10-14 samples, read to a cent or two
// at every starting phase, exactly for a pure tone.
precondition(Int(rate / PitchDetector.maximumFrequency) == 11 && PitchDetector.maximumFrequency >= 4_186.009)
for sampleRate in [48_000.0, 44_100] {
  for hz in [3520.0, 3951.066, 4186.009] {
    for offset in stride(from: 0, to: 24, by: 3) {
      let samples = (0..<4096).map { i -> Float in
        let x = 2 * Double.pi * hz * Double(i + offset) / sampleRate
        return Float(0.25 * (sin(x) + 0.6 * sin(2 * x) + 0.3 * sin(3 * x)))
      }
      let pure = (0..<4096).map { Float(0.25 * sin(2 * Double.pi * hz * Double($0 + offset) / sampleRate)) }
      guard let rich = PitchDetector.analyze(samples, sampleRate: sampleRate), let plain = PitchDetector.analyze(pure, sampleRate: sampleRate) else {
        fatalError("Missing \(hz) Hz at \(sampleRate)")
      }
      precondition(cents(rich.frequency, hz) < 2.5 && rich.confidence > 0.88, "\(hz) Hz at \(sampleRate): \(rich)")
      precondition(cents(plain.frequency, hz) < 0.1, "\(hz) Hz pure tone at \(sampleRate): \(plain.frequency)")
    }
  }
}
// The same samples read at 44.1 kHz sound lower by 44.1/48.
precondition(cents(PitchDetector.analyze(tone(48, harmonics: true), sampleRate: 44_100)!.frequency, 48 * 44_100 / 48_000) < 3)
precondition(PitchDetector.frequency(tone(440), sampleRate: rate).map { cents($0, 440) < 3 } == true)
precondition(PitchDetector.analyze(Array(repeating: 0, count: 4096), sampleRate: rate) == nil)
precondition(PitchDetector.analyze(tone(440, amplitude: 0.0001), sampleRate: rate) == nil)
var seed: UInt64 = 42
func noise(_ count: Int, amplitude: Float = 1) -> [Float] {
  (0..<count).map { _ in
    seed = seed &* 6364136223846793005 &+ 1
    return amplitude * Float(Double(seed >> 33) / Double(UInt32.max) - 0.25)
  }
}
for _ in 0..<20 { precondition(PitchDetector.analyze(noise(4096), sampleRate: rate) == nil, "Noise produced a pitch") }

let lowest = tone(41.203, harmonics: true)
let began = Date()
for _ in 0..<200 { _ = PitchDetector.analyze(lowest, sampleRate: rate) }
let perWindow = Date().timeIntervalSince(began) / 200 * 1000
precondition(perWindow < 10, "Analysis is too slow for a 43 ms hop: \(perWindow) ms")
print(String(format: "Pitch detector: 41-4186 Hz (C8 at 44.1 and 48 kHz), harmonics, silence, low level and noise passed (%.2f ms / window)", perWindow))

// Tracker: one reading per 2048-sample hop, smoothed, with silence and click handling.
precondition(PitchTracker.windowSize(sampleRate: 48_000) == 4096)
precondition(PitchTracker.windowSize(sampleRate: 44_100) == 4096)
precondition(PitchTracker.windowSize(sampleRate: 96_000) == 8192)
for rate in [8_000.0, 16_000, 44_100, 48_000, 96_000] {
  precondition(PitchTracker.windowSize(sampleRate: rate) / 2 > Int(rate / 40), "No room for 40 Hz at \(rate)")
}

func feed(_ tracker: PitchTracker, _ signal: [Float], from start: Double, chunk: Int = 1024) -> [PitchReading] {
  var readings: [PitchReading] = []
  var index = 0
  while index < signal.count {
    let end = min(signal.count, index + chunk)
    readings += signal[index..<end].withUnsafeBufferPointer {
      tracker.append($0, hostTime: start + Double(index) / rate)
    }
    index = end
  }
  return readings
}

let tracker = PitchTracker(sampleRate: rate)
let a440 = tone(440, harmonics: true, count: 48_000)
let held = feed(tracker, a440, from: 100)
precondition(held.count == (48_000 - 4096) / 2048 + 1, "Expected one reading per hop, got \(held.count)")
precondition(held[0].frequency == 0, "A single frame must not be shown before a second agrees")
precondition(held.dropFirst().allSatisfy { cents($0.frequency, 440) < 2 && $0.confidence > 0.88 })
precondition(held.allSatisfy { $0.level > 0.6 && $0.level <= 1 }, "Loud tone should read a high level")
let silence = feed(tracker, Array(repeating: 0, count: 2048 * 12), from: 101)
precondition(silence.count == 12)
// The tracker still holds the tail of the tone; find the first window that is all silence.
let toneLeft = 48_000 - held.count * 2048
let quiet = (toneLeft + 2047) / 2048
precondition(silence[..<(quiet + 2)].allSatisfy { cents($0.frequency, 440) < 2 }, "Two misses should hold the note")
precondition(silence[(quiet + 2)...].allSatisfy { $0.frequency == 0 && $0.confidence == 0 }, "Three misses should clear the note")
precondition(zip(silence, silence.dropFirst()).allSatisfy { $0.level >= $1.level }, "Level should fall in silence")
precondition(silence[2].level > 0.3, "Level should release gradually, not instantly")
precondition(silence.last!.level < 0.05)

// A jump of more than 80 cents resets the median and waits for agreement on the new note.
let jumpTracker = PitchTracker(sampleRate: rate)
_ = feed(jumpTracker, tone(440, count: 24_000), from: 200)
let jump = feed(jumpTracker, tone(523.251, count: 24_000), from: 200.5)
let firstNew = jump.firstIndex { cents($0.frequency, 523.251) < 3 }!
precondition(jump[..<firstNew].allSatisfy { cents($0.frequency, 440) < 3 }, "No in-between pitch should be shown")
precondition(firstNew <= 3, "The new note should appear quickly")

// Masked analysis: a click inside the window is ignored, the clean rest still gives the pitch.
func masked(_ signal: [Float], cleanRanges: [Range<Int>]) -> (samples: [Float], mask: [Float]) {
  var mask = [Float](repeating: 0, count: signal.count)
  for range in cleanRanges { for index in range { mask[index] = 1 } }
  // Whatever lies under the mask must not matter, so make it a loud burst.
  let burst = noise(signal.count, amplitude: 1.6)
  return (zip(signal, zip(mask, burst)).map { $1.0 == 1 ? $0 : $1.1 }, mask)
}
func maskedPitch(_ signal: [Float], cleanRanges: [Range<Int>]) -> PitchDetector.MaskedResult {
  let (samples, mask) = masked(signal, cleanRanges: cleanRanges)
  return samples.withUnsafeBufferPointer { s in mask.withUnsafeBufferPointer { PitchDetector.analyze(s, mask: $0, sampleRate: rate) } }
}
for hz in [41.203, 55, 110, 233.082, 440, 880, 2093.005, 3520, 4186.009] {
  let signal = tone(hz, harmonics: true)
  // The click at the start, at the end, and two clicks around a clean middle.
  for clean in [[1_400..<4096], [0..<2_600], [300..<2_000, 2_600..<4096], [0..<4096]] {
    let result = maskedPitch(signal, cleanRanges: clean)
    switch result {
    case let .pitch(frequency, confidence):
      precondition(cents(frequency, hz) < 3, "Masked pitch \(frequency) expected \(hz) clean \(clean)")
      precondition(confidence > 0.85, "Masked confidence \(confidence) at \(hz)")
    case .inconclusive:
      // Split clean audio may be too short for the longest periods, never for higher notes.
      precondition(clean.count > 1 && hz < 60, "Unexpected inconclusive at \(hz) clean \(clean)")
    case .none:
      fatalError("Masked analysis lost \(hz) clean \(clean)")
    }
  }
}
for _ in 0..<10 {
  let result = maskedPitch(noise(4096), cleanRanges: [1_000..<4096])
  if case .pitch = result { fatalError("Masked noise produced a pitch") }
}
let maskedBegan = Date()
let (worstSamples, worstMask) = masked(tone(41.203, harmonics: true), cleanRanges: [1_400..<4096])
for _ in 0..<50 {
  _ = worstSamples.withUnsafeBufferPointer { s in worstMask.withUnsafeBufferPointer { PitchDetector.analyze(s, mask: $0, sampleRate: rate) } }
}
let maskedPerWindow = Date().timeIntervalSince(maskedBegan) / 50 * 1000
precondition(maskedPerWindow < 15, "Masked analysis is too slow for a 43 ms hop: \(maskedPerWindow) ms")

// The click schedule reports the heard parts of a window, merged.
let spans = ClickSchedule()
for click in [10.0, 10.05, 10.5] { spans.record(click) }
func same(_ a: [ClosedRange<Double>], _ b: [ClosedRange<Double>]) -> Bool {
  a.count == b.count && zip(a, b).allSatisfy { abs($0.lowerBound - $1.lowerBound) < 1e-9 && abs($0.upperBound - $1.upperBound) < 1e-9 }
}
precondition(same(spans.spans(start: 9.9, end: 10.2, before: 0.005, after: 0.06), [9.995...10.11]))
precondition(spans.spans(start: 10.2, end: 10.45, before: 0.005, after: 0.06).isEmpty)
precondition(same(spans.spans(start: 10.3, end: 10.52, before: 0.005, after: 0.06), [10.495...10.52]))
precondition(spans.overlaps(start: 10.54, end: 10.6, before: 0.005, after: 0.06))
precondition(!spans.overlaps(start: 10.6, end: 10.7, before: 0.005, after: 0.06))
// Through headphones the microphone cannot hear a click, so nothing is gated.
spans.micHearsOutput = false
precondition(spans.spans(start: 9.9, end: 10.6, before: 0.005, after: 0.06).isEmpty)
spans.micHearsOutput = true
precondition(spans.overlaps(start: 9.9, end: 10.2, before: 0.005, after: 0.06))
// The tail after each click follows the route's latency; the default covers the speaker.
precondition(spans.clickTail == 0.08)
precondition(same(spans.spans(start: 9.9, end: 10.2, before: 0.005), [9.995...10.13]))
spans.clickTail = 0.25
precondition(same(spans.spans(start: 9.9, end: 10.2, before: 0.005), [9.995...10.2]))
spans.clickTail = .nan
precondition(spans.clickTail == 0.08)
// Every output may reach the microphone except wired headphones and outputs marked private;
// the built-in speaker always does.
precondition(MusicOutputRoute.speaker.micHears(isPrivate: false) && MusicOutputRoute.speaker.micHears(isPrivate: true))
precondition(!MusicOutputRoute.headphones.micHears(isPrivate: false))
precondition(MusicOutputRoute.bluetooth.micHears(isPrivate: false) && !MusicOutputRoute.bluetooth.micHears(isPrivate: true))
precondition(MusicOutputRoute.other.micHears(isPrivate: false) && !MusicOutputRoute.other.micHears(isPrivate: true))
// A stop cancels clicks published ahead of their sound.
spans.forget(after: 10.2)
precondition(spans.overlaps(start: 9.9, end: 10.2, before: 0.005, after: 0.06) && !spans.overlaps(start: 10.3, end: 10.7, before: 0.005, after: 0.06))

// The microphone hears the tone plus each click a little after it was rendered.
func withClicks(_ signal: [Float], from start: Double, clicks: [Double]) -> [Float] {
  var heard = signal
  let burst = noise(480, amplitude: 1.2)
  for click in clicks {
    let first = Int(((click + 0.01 - start) * rate).rounded())
    for (offset, value) in burst.enumerated() where first + offset >= 0 && first + offset < heard.count {
      heard[first + offset] += value * Float(exp(-Double(offset) / 120))
    }
  }
  return heard
}
func gatedTracker(_ schedule: ClickSchedule) -> PitchTracker {
  PitchTracker(sampleRate: rate) { start, end in schedule.spans(start: start, end: end, before: 0.005, after: 0.08) }
}
let hopSeconds = 2048 / rate
// The longest run of readings that repeat a note on the strength of a click hiding it.
func longestConfidentHold(_ readings: [PitchReading]) -> Double {
  var longest = 0, run = 0
  for reading in readings {
    run = reading.held && reading.frequency > 0 && reading.confidence >= 0.5 ? run + 1 : 0
    longest = max(longest, run)
  }
  return Double(longest) * hopSeconds
}

// 300 BPM sixteenths: every window hears a click. The note may hold for 250 ms, then fades.
let dense = ClickSchedule()
let denseTracker = gatedTracker(dense)
_ = feed(denseTracker, a440, from: 300)
let denseClicks = (0..<40).map { 301 + Double($0) * 0.05 }
denseClicks.forEach(dense.record)
let denseReadings = feed(denseTracker, withClicks(tone(440, harmonics: true, count: 144_000, offset: 48_000), from: 301, clicks: denseClicks), from: 301)
let firstHidden = denseReadings.firstIndex { $0.held }!
precondition(firstHidden <= 1, "Dense clicks should hide every window after the first")
let hidden = Array(denseReadings[firstHidden...].prefix { $0.held })
precondition(hidden.count >= 15, "Dense clicks should hide every window")
precondition(longestConfidentHold(denseReadings) <= PitchTracker.maximumHold, "Held \(longestConfidentHold(denseReadings)) s under dense clicks")
let firstUnsure = hidden.firstIndex { $0.confidence < 0.5 }!
precondition(Double(firstUnsure + 1) * hopSeconds > PitchTracker.maximumHold - hopSeconds, "The note should hold briefly")
precondition(hidden[..<firstUnsure].allSatisfy { cents($0.frequency, 440) < 2 })
let cleared = hidden.firstIndex { $0.frequency == 0 }!
precondition(cleared - firstUnsure <= 2, "A hidden note should clear after the normal miss count")
precondition(hidden[cleared...].allSatisfy { $0.frequency == 0 && $0.confidence == 0 })
// Once the clicks stop the note returns as fresh evidence.
let afterDense = denseReadings[(firstHidden + hidden.count)...]
precondition(afterDense.contains { !$0.held && cents($0.frequency, 440) < 2 && $0.confidence > 0.88 }, "The note should return after the clicks")

// On headphones the same dense clicks hide nothing: every window is analysed whole.
let unheard = ClickSchedule()
unheard.micHearsOutput = false
let unheardTracker = gatedTracker(unheard)
_ = feed(unheardTracker, a440, from: 300)
denseClicks.forEach(unheard.record)
let unheardReadings = feed(unheardTracker, tone(440, harmonics: true, count: 144_000, offset: 48_000), from: 301)
precondition(unheardReadings.allSatisfy { !$0.held && cents($0.frequency, 440) < 2 && $0.confidence > 0.88 }, "Headphone clicks must not gate the tuner")

// Level keeps tracking the room while windows are hidden.
let quietClicks = ClickSchedule()
let quietTracker = gatedTracker(quietClicks)
_ = feed(quietTracker, a440, from: 400)
(0..<10).map { 401 + Double($0) * 0.05 }.forEach(quietClicks.record)
let quietReadings = feed(quietTracker, Array(repeating: 0, count: 24_000), from: 401)
let quietHeld = quietReadings.filter { $0.held }
precondition(quietHeld.count >= 6 && quietHeld.last!.level < quietHeld.first!.level * 0.5, "Level keeps updating while gated")

// 120 BPM quarters: the clean part of most windows still reads the note, so it stays live.
for hz in [110.0, 440, 880] {
  let sparse = ClickSchedule()
  let sparseTracker = gatedTracker(sparse)
  _ = feed(sparseTracker, tone(hz, harmonics: true, count: 24_000), from: 500)
  let clicks = (0..<8).map { 500.5 + Double($0) * 0.5 }
  clicks.forEach(sparse.record)
  let readings = feed(sparseTracker, withClicks(tone(hz, harmonics: true, count: 192_000, offset: 24_000), from: 500.5, clicks: clicks), from: 500.5)
  let fresh = readings.filter { !$0.held }
  precondition(Double(fresh.count) >= Double(readings.count) * 0.75, "\(hz) Hz: only \(fresh.count) of \(readings.count) readings were fresh")
  precondition(readings.allSatisfy { cents($0.frequency, hz) < 3 }, "\(hz) Hz: clicks disturbed the reading")
  precondition(fresh.allSatisfy { $0.confidence > 0.85 })
  precondition(longestConfidentHold(readings) <= 0.13, "\(hz) Hz: sparse clicks held too long")
}
print(String(format: "Pitch tracker: hop cadence, median smoothing, misses, level release, masked click windows (%.2f ms / window), route-dependent click tail and gating, and the 250 ms hold cap passed", maskedPerWindow))
