import AVFAudio
import Foundation

extension MusicOutputRoute {
  init(_ route: AVAudioSessionRouteDescription) {
    let ports = Set(route.outputs.map(\.portType))
    if !ports.isDisjoint(with: [.builtInSpeaker, .builtInReceiver]) {
      self = .speaker
    } else if !ports.isDisjoint(with: [.bluetoothA2DP, .bluetoothLE, .bluetoothHFP]) {
      self = .bluetooth
    } else if ports.contains(.headphones) {
      self = .headphones
    } else {
      self = .other
    }
  }
}

// The current output device. `id` tells one Bluetooth speaker from another of the same kind.
struct MusicOutput: Equatable {
  var route: MusicOutputRoute
  var name: String
  var id: String

  init(_ description: AVAudioSessionRouteDescription) {
    route = MusicOutputRoute(description)
    name = description.outputs.first?.portName ?? ""
    id = description.outputs.map(\.uid).joined(separator: "|")
  }
}

// Both instruments share one session. Stopping either must not silence the other.
enum MusicAudioSession {
  private static let lock = NSLock()
  private static var clients = Set<String>()
  private static var output: MusicOutput?
  private static var outputPrivate = false
  // A2DP plays through Bluetooth headphones at full quality. Without HFP they stay output-only,
  // so the phone's own microphone does the listening instead of a narrowband headset mic.
  private static let baseOptions: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetoothA2DP, .mixWithOthers]

  // `.measurement` turns off the microphone's processing, which the tuner needs, but may also
  // turn the built-in speaker down; the metronome and drone alone play in `.default`.
  private static func mode(for clients: Set<String>) -> AVAudioSession.Mode {
    clients.contains("tuner") ? .measurement : .default
  }

  static func acquire(_ client: String) throws {
    lock.lock()
    defer { lock.unlock() }
    let session = AVAudioSession.sharedInstance()
    var next = clients
    next.insert(client)
    let mode = mode(for: next)
    if clients.isEmpty {
      // The session is inactive, so the category can change without rebuilding a playing route.
      // Always mix: players practise along with Music or YouTube, and a non-mixing session would
      // be interrupted (and stop the click) the moment they press play there. The cost is that
      // iOS gives lock-screen controls only to non-mixing apps.
      var options = baseOptions
      options.insert(.mixWithOthers)
      if session.category != .playAndRecord || session.mode != mode || session.categoryOptions != options {
        try session.setCategory(.playAndRecord, mode: mode, options: options)
        try session.setAllowHapticsAndSystemSoundsDuringRecording(true)
        // A little more render headroom helps dense click patterns on busy phones.
        try? session.setPreferredIOBufferDuration(0.023)
      }
    } else if session.mode != mode {
      // Same category: the output route stays up and playing audio carries on.
      try session.setMode(mode)
    }
    try session.setActive(true)
    clients = next
    if client == "tuner", let microphone = session.availableInputs?.first(where: { $0.portType == .builtInMic }) {
      try? session.setPreferredInput(microphone)
    }
    refreshLocked()
  }

  static func release(_ client: String) {
    lock.lock()
    defer { lock.unlock() }
    guard clients.remove(client) != nil else { return }
    let session = AVAudioSession.sharedInstance()
    if clients.isEmpty {
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
    } else if session.mode != mode(for: clients) {
      try? session.setMode(mode(for: clients))
      refreshLocked()
    }
  }

  static var currentOutput: MusicOutput { MusicOutput(AVAudioSession.sharedInstance().currentRoute) }
  static var outputRoute: MusicOutputRoute { currentOutput.route }

  // The player says the current Bluetooth or other output is headphones. A new output device
  // forgets it.
  static func setOutputPrivate(_ isPrivate: Bool) {
    lock.lock()
    defer { lock.unlock() }
    refreshLocked()
    outputPrivate = isPrivate
    refreshLocked()
  }

  // Call on every route change: click gating only helps where the microphone hears the clicks,
  // and the click tail follows the route's latency.
  @discardableResult
  static func refreshRoute() -> MusicOutput {
    lock.lock()
    defer { lock.unlock() }
    return refreshLocked()
  }

  @discardableResult
  private static func refreshLocked() -> MusicOutput {
    let session = AVAudioSession.sharedInstance()
    let current = MusicOutput(session.currentRoute)
    if current.id != output?.id { outputPrivate = false }
    output = current
    ClickSchedule.shared.micHearsOutput = current.route.micHears(isPrivate: outputPrivate)
    // A click is scheduled at its render time, then crosses the output, the room and the mic.
    ClickSchedule.shared.clickTail = 0.06 + session.inputLatency + session.outputLatency
    return current
  }
}
