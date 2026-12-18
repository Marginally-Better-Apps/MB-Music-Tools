import Accelerate
import Foundation

// YIN's cumulative normalized difference rejects noise and avoids harmonic octave jumps.
// Kept independent of AVAudioEngine so the exact shipping detector runs in CI.
enum PitchDetector {
  static let minimumFrequency = 40.0
  // Just above a piccolo's top C8 (4186 Hz): a period of about 11.4 samples at 48 kHz.
  static let maximumFrequency = 4_200.0
  private static let threshold = 0.12
  private static let minimumEnergy = 0.000025

  // The shortest window that still fits two periods of the lowest note.
  static func minimumWindow(sampleRate: Double, minFrequency: Double = minimumFrequency) -> Int {
    2 * (Int(sampleRate / minFrequency) + 2)
  }

  static func analyze(
    _ samples: UnsafeBufferPointer<Float>,
    sampleRate: Double,
    minFrequency: Double = minimumFrequency,
    maxFrequency: Double = maximumFrequency
  ) -> (frequency: Double, confidence: Double)? {
    guard let base = samples.baseAddress, sampleRate > 0, minFrequency > 0, maxFrequency > minFrequency else { return nil }
    let count = samples.count
    let minimumLag = max(2, Int(sampleRate / maxFrequency))
    let maximumLag = Int(sampleRate / minFrequency) + 1
    // Every lag compares the same span, so the window must hold the span plus the longest lag.
    let span = count - maximumLag - 1
    guard span >= maximumLag, maximumLag > minimumLag + 2 else { return nil }

    var energy: Float = 0
    vDSP_measqv(base, 1, &energy, vDSP_Length(count))
    guard Double(energy) > minimumEnergy else { return nil }

    return withUnsafeTemporaryAllocation(of: Float.self, capacity: maximumLag + 2) { raw in
      withUnsafeTemporaryAllocation(of: Double.self, capacity: maximumLag + 2) { normalized in
        raw[0] = 0
        normalized[0] = 1
        var sum = 0.0
        for lag in 1...(maximumLag + 1) {
          var value: Float = 0
          vDSP_distancesq(base, 1, base + lag, 1, &value, vDSP_Length(span))
          raw[lag] = value
          sum += Double(value)
          normalized[lag] = sum == 0 ? 1 : Double(value) * Double(lag) / sum
        }

        var lag = minimumLag
        while lag < maximumLag {
          if normalized[lag] < threshold {
            while lag + 1 < maximumLag && normalized[lag + 1] < normalized[lag] { lag += 1 }
            let period = refinedLag(lag, left: Double(raw[lag - 1]), center: Double(raw[lag]), right: Double(raw[lag + 1]), epsilon: 1e-12)
            let confidence = max(0, min(1, 1 - normalized[lag]))
            return (sampleRate / period, confidence)
          }
          lag += 1
        }
        return nil
      }
    }
  }

  static func analyze(
    _ samples: [Float],
    sampleRate: Double,
    minFrequency: Double = minimumFrequency,
    maxFrequency: Double = maximumFrequency
  ) -> (frequency: Double, confidence: Double)? {
    samples.withUnsafeBufferPointer {
      analyze($0, sampleRate: sampleRate, minFrequency: minFrequency, maxFrequency: maxFrequency)
    }
  }

  enum MaskedResult: Equatable {
    case pitch(frequency: Double, confidence: Double)
    case none
    // Too little clean audio to rule out a note low in the range.
    case inconclusive
  }

  // YIN over only the samples where `mask` is 1: a lag compares a pair only when both
  // samples are clean, so a metronome click inside the window cannot fake or hide a period.
  static func analyze(
    _ samples: UnsafeBufferPointer<Float>,
    mask: UnsafeBufferPointer<Float>,
    sampleRate: Double,
    minFrequency: Double = minimumFrequency,
    maxFrequency: Double = maximumFrequency
  ) -> MaskedResult {
    guard let base = samples.baseAddress, let maskBase = mask.baseAddress, mask.count == samples.count,
      sampleRate > 0, minFrequency > 0, maxFrequency > minFrequency else { return .none }
    let count = samples.count
    let minimumLag = max(2, Int(sampleRate / maxFrequency))
    let maximumLag = min(count / 2, Int(sampleRate / minFrequency) + 1)
    guard maximumLag > minimumLag + 2 else { return .none }

    return withUnsafeTemporaryAllocation(of: Float.self, capacity: count * 2) { scratch in
      let clean = scratch.baseAddress!, cleanSquared = clean + count
      vDSP_vmul(base, 1, maskBase, 1, clean, 1, vDSP_Length(count))
      vDSP_vsq(clean, 1, cleanSquared, 1, vDSP_Length(count))
      var cleanCount: Float = 0, energy: Float = 0
      vDSP_sve(maskBase, 1, &cleanCount, vDSP_Length(count))
      vDSP_sve(cleanSquared, 1, &energy, vDSP_Length(count))
      guard cleanCount > 0, Double(energy / cleanCount) > minimumEnergy else { return .none }

      return withUnsafeTemporaryAllocation(of: Double.self, capacity: (maximumLag + 2) * 2) { table in
        let raw = table.baseAddress!, normalized = raw + maximumLag + 2
        raw[0] = 0
        normalized[0] = 1
        var sum = 0.0
        // Lags beyond this lack enough clean pairs to judge, so the lowest notes may be out of reach.
        var usable = maximumLag
        for lag in 1...(maximumLag + 1) {
          let length = vDSP_Length(count - lag)
          var pairs: Float = 0, left: Float = 0, right: Float = 0, cross: Float = 0
          vDSP_dotpr(maskBase, 1, maskBase + lag, 1, &pairs, length)
          if Int(pairs) < max(lag, Int(sampleRate * 0.01)) { usable = min(maximumLag, lag - 1); break }
          vDSP_dotpr(cleanSquared, 1, maskBase + lag, 1, &left, length)
          vDSP_dotpr(maskBase, 1, cleanSquared + lag, 1, &right, length)
          vDSP_dotpr(clean, 1, clean + lag, 1, &cross, length)
          // Σ m[j]·m[j+lag]·(x[j] − x[j+lag])², as a mean so lags with fewer pairs compare fairly.
          let value = max(0, Double(left) + Double(right) - 2 * Double(cross)) / Double(pairs)
          raw[lag] = value
          sum += value
          normalized[lag] = sum == 0 ? 1 : value * Double(lag) / sum
        }

        var lag = minimumLag
        while lag < usable {
          if normalized[lag] < threshold {
            while lag + 1 < usable && normalized[lag + 1] < normalized[lag] { lag += 1 }
            let period = refinedLag(lag, left: raw[lag - 1], center: raw[lag], right: raw[lag + 1], epsilon: 1e-15)
            let confidence = max(0, min(1, 1 - normalized[lag]))
            return .pitch(frequency: sampleRate / period, confidence: confidence)
          }
          lag += 1
        }
        return usable < maximumLag ? .inconclusive : .none
      }
    }
  }

  // The fractional lag where the dip around `lag` bottoms out, from the raw difference at its
  // neighbours. A parabola fits the dip of a long period. A short one (high notes) spans few
  // samples and the dip is visibly a cosine of the period itself, which a parabola misplaces
  // by up to 2 cents near C8, so fit that cosine instead.
  static func refinedLag(_ lag: Int, left: Double, center: Double, right: Double, epsilon: Double) -> Double {
    let denominator = left - 2 * center + right
    let parabola = Double(lag) + (abs(denominator) < epsilon ? 0 : max(-0.5, min(0.5, 0.5 * (left - right) / denominator)))
    guard lag < 64 else { return parabola }
    var period = parabola
    for _ in 0..<4 {
      let angle = 2 * Double.pi / period
      let level = (left + right - 2 * cos(angle) * center) / (2 * (1 - cos(angle)))
      let offset = atan2((right - left) / (2 * sin(angle)), level - center) / angle
      guard offset.isFinite, abs(offset) <= 0.5 else { return parabola }
      period = Double(lag) - offset
    }
    return period
  }

  static func frequency(_ samples: [Float], sampleRate: Double) -> Double? {
    analyze(samples, sampleRate: sampleRate)?.frequency
  }
}
