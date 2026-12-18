import Foundation

// Where the instruments are heard.
enum MusicOutputRoute: String {
  case speaker, headphones, bluetooth, other

  // Only wired headphones are known not to reach the microphone. A Bluetooth speaker, AirPlay,
  // a car or a USB/HDMI device may be in the room, unless the player has said it is private.
  func micHears(isPrivate: Bool) -> Bool {
    switch self {
    case .headphones: return false
    case .speaker: return true
    case .bluetooth, .other: return !isPrivate
    }
  }
}

// The metronome publishes each audible click as it is rendered so the tuner can ignore
// the parts of a microphone window that heard one. Times are host seconds (mach clock).
final class ClickSchedule {
  static let shared = ClickSchedule()
  private static let capacity = 512

  private let lock = NSLock()
  private var clicks: [Double] = []
  private var heard = true
  private var tail = 0.08

  // False while the output cannot reach the microphone (wired headphones, or an output the
  // player has marked private): the tuner then analyses every window whole, clicks or not.
  var micHearsOutput: Bool {
    get {
      lock.lock()
      defer { lock.unlock() }
      return heard
    }
    set {
      lock.lock()
      defer { lock.unlock() }
      heard = newValue
    }
  }

  // How long after its render time a click may still reach the microphone; it follows the
  // route's latency, so it is set again on every route change.
  var clickTail: Double {
    get {
      lock.lock()
      defer { lock.unlock() }
      return tail
    }
    set {
      lock.lock()
      defer { lock.unlock() }
      tail = newValue.isFinite ? max(0, newValue) : 0.08
    }
  }

  func record(_ time: Double) {
    lock.lock()
    defer { lock.unlock() }
    clicks.append(time)
    if clicks.count > ClickSchedule.capacity { clicks.removeFirst(clicks.count - ClickSchedule.capacity) }
  }

  // Clicks are published before they play; a stop cancels the ones still to come.
  func forget(after time: Double) {
    lock.lock()
    defer { lock.unlock() }
    clicks.removeAll { $0 > time }
  }

  // The parts of [start, end] within [click - before, click + after] of any click, merged and in order.
  func spans(start: Double, end: Double, before: Double, after: Double) -> [ClosedRange<Double>] {
    lock.lock()
    defer { lock.unlock() }
    var spans: [ClosedRange<Double>] = []
    guard heard else { return spans }
    for click in clicks where click + after >= start && click - before <= end {
      let low = max(start, click - before), high = min(end, click + after)
      if let last = spans.last, low <= last.upperBound {
        spans[spans.count - 1] = last.lowerBound...max(last.upperBound, high)
      } else {
        spans.append(low...high)
      }
    }
    return spans
  }

  // Around each click, from `before` ahead of it to the current `clickTail` after.
  func spans(start: Double, end: Double, before: Double) -> [ClosedRange<Double>] {
    spans(start: start, end: end, before: before, after: clickTail)
  }

  func overlaps(start: Double, end: Double, before: Double, after: Double) -> Bool {
    !spans(start: start, end: end, before: before, after: after).isEmpty
  }
}
