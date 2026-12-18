import Foundation

public enum PitchDetector {
    static let threshold = 0.12
    static let minimumEnergy = 0.000025

    public static func frequency(_ samples: [Float], sampleRate: Double) -> Double? {
        guard samples.count >= 2048, sampleRate > 0 else { return nil }
        let count = samples.count / 2
        let energy = samples.reduce(0.0) { $0 + Double($1 * $1) } / Double(samples.count)
        guard energy > minimumEnergy else { return nil }
        let minimumLag = max(2, Int(sampleRate / Pitch.audibleRange.upperBound))
        let maximumLag = min(count - 1, Int(sampleRate / Pitch.audibleRange.lowerBound))
        guard maximumLag > minimumLag else { return nil }

        var difference = [Double](repeating: 0, count: maximumLag + 1)
        var runningSum = 0.0
        for lag in 1...maximumLag {
            var value = 0.0
            for index in 0..<count {
                let delta = Double(samples[index] - samples[index + lag])
                value += delta * delta
            }
            runningSum += value
            difference[lag] = runningSum == 0 ? 1 : value * Double(lag) / runningSum
        }

        var lag = minimumLag
        while lag < maximumLag - 1 {
            if difference[lag] < threshold {
                while lag + 1 < maximumLag && difference[lag + 1] < difference[lag] { lag += 1 }
                let left = difference[lag - 1]
                let center = difference[lag]
                let right = difference[lag + 1]
                let denominator = left - 2 * center + right
                let correction = abs(denominator) < 1e-12 ? 0 : 0.5 * (left - right) / denominator
                return sampleRate / (Double(lag) + correction)
            }
            lag += 1
        }
        return nil
    }
}
