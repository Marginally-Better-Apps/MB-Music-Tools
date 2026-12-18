import Accelerate
import Foundation

struct PitchReading: Equatable {
  let frequency: Double
  let confidence: Double
  let level: Double
  // True when a metronome click hid this window and the pitch is the last one heard.
  let held: Bool
}

// Turns a stream of microphone buffers into one smoothed reading per analysis hop.
// Owned by a single queue; independent of AVAudioEngine so CI can drive it directly.
final class PitchTracker {
  let sampleRate: Double
  let window: Int
  let hop: Int
  private let heardClicks: (_ start: Double, _ end: Double) -> [ClosedRange<Double>]
  private let release: Double
  private var pending: [Float] = []
  private var pendingStart: Double?
  private var history: [Double] = []
  private var misses = 0
  private var frequency = 0.0
  private var confidence = 0.0
  private var level = 0.0
  private var heldFrames = 0
  private var mask: [Float]

  // A window needs this much click-free audio to be analysed around the clicks.
  static let minimumCleanFraction = 0.6
  // Clicks may hide the note this long before it is treated as gone.
  static let maximumHold = 0.25

  // `heardClicks` receives the host-time span of each analysis window and returns the parts
  // of it in which the microphone may hear the metronome.
  init(
    sampleRate: Double,
    heardClicks: @escaping (_ start: Double, _ end: Double) -> [ClosedRange<Double>] = { _, _ in [] }
  ) {
    self.sampleRate = sampleRate
    window = PitchTracker.windowSize(sampleRate: sampleRate)
    hop = window / 2
    self.heardClicks = heardClicks
    release = exp(-Double(window / 2) / sampleRate / 0.15)
    mask = [Float](repeating: 1, count: window)
    pending.reserveCapacity(window * 4)
  }

  // About 85 ms at 48 kHz, and always long enough for YIN to reach the lowest note.
  static func windowSize(sampleRate: Double) -> Int {
    let target = max(Double(PitchDetector.minimumWindow(sampleRate: sampleRate)), sampleRate * 4096 / 48_000)
    var size = 2048
    while Double(size) < target { size *= 2 }
    return size
  }

  func append(_ samples: UnsafeBufferPointer<Float>, hostTime: Double?) -> [PitchReading] {
    if let hostTime {
      let expected = pendingStart.map { $0 + Double(pending.count) / sampleRate }
      if expected == nil || abs(hostTime - expected!) > 0.05 {
        // A dropped or reordered buffer would blend unrelated audio into one window.
        pending.removeAll(keepingCapacity: true)
        pendingStart = hostTime
      }
    }
    pending.append(contentsOf: samples)

    var readings: [PitchReading] = []
    while pending.count >= window {
      readings.append(analyzeWindow())
      pending.removeFirst(hop)
      pendingStart = pendingStart.map { $0 + Double(hop) / sampleRate }
    }
    return readings
  }

  private func analyzeWindow() -> PitchReading {
    pending.withUnsafeBufferPointer { buffer in
      var rms: Float = 0
      vDSP_rmsqv(buffer.baseAddress! + (window - hop), 1, &rms, vDSP_Length(hop))
      let target = max(0, min(1, (20 * log10(max(Double(rms), 1e-9)) + 60) / 60))
      level = target > level ? target : target + (level - target) * release

      let samples = UnsafeBufferPointer(rebasing: buffer[0..<window])
      let clicks = pendingStart.map { heardClicks($0, $0 + Double(window) / sampleRate) } ?? []
      guard !clicks.isEmpty else {
        heldFrames = 0
        track(PitchDetector.analyze(samples, sampleRate: sampleRate))
        return reading(held: false)
      }

      if cleanFraction(around: clicks, from: pendingStart!) >= PitchTracker.minimumCleanFraction {
        let result = mask.withUnsafeBufferPointer { PitchDetector.analyze(samples, mask: $0, sampleRate: sampleRate) }
        switch result {
        case let .pitch(frequency, confidence):
          heldFrames = 0
          track((frequency, confidence))
          return reading(held: false)
        case .none:
          heldFrames = 0
          track(nil)
          return reading(held: false)
        case .inconclusive:
          break
        }
      }
      return hold()
    }
  }

  private func reading(held: Bool) -> PitchReading {
    PitchReading(frequency: frequency, confidence: confidence, level: level, held: held)
  }

  // The metronome hid this window. Briefly keep the last note, then let it fade like silence
  // so dense clicks cannot freeze a stale pitch on screen.
  private func hold() -> PitchReading {
    heldFrames += hop
    if Double(heldFrames) / sampleRate > PitchTracker.maximumHold {
      track(nil)
      confidence = min(confidence * 0.5, 0.45)
    }
    return reading(held: true)
  }

  // Marks the samples that may hear a click with 0 and returns the share left clean.
  private func cleanFraction(around clicks: [ClosedRange<Double>], from start: Double) -> Double {
    for index in mask.indices { mask[index] = 1 }
    var tainted = 0
    for click in clicks {
      let low = max(0, Int(((click.lowerBound - start) * sampleRate).rounded(.down)))
      let high = min(window, Int(((click.upperBound - start) * sampleRate).rounded(.up)))
      guard high > low else { continue }
      for index in low..<high where mask[index] != 0 {
        mask[index] = 0
        tainted += 1
      }
    }
    return 1 - Double(tainted) / Double(window)
  }

  private func track(_ result: (frequency: Double, confidence: Double)?) {
    guard let result else {
      misses += 1
      if misses >= 3 {
        history.removeAll()
        frequency = 0
        confidence = 0
      }
      return
    }
    misses = 0
    if let previous = history.last, abs(1200 * log2(result.frequency / previous)) > 80 { history.removeAll() }
    history.append(result.frequency)
    if history.count > 5 { history.removeFirst(history.count - 5) }
    // A lone frame after a jump could be a transient; wait for a second one to agree.
    guard history.count >= 2 else { return }
    let sorted = history.sorted()
    let middle = sorted.count / 2
    frequency = sorted.count % 2 == 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
    confidence = result.confidence
  }
}
