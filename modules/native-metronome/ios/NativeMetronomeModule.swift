import AVFAudio
import ExpoModulesCore
import GameController
import MediaPlayer
import QuartzCore
import UIKit

private let sampleRate = 48_000.0
// Rendered beats are collected this often.
private let drainInterval = 0.008
// Each beat reaches JS this long before it is heard, so the UI can place its flash on `heardAt`.
// The renderer decides pulses 70 ms ahead, so even the speaker route has this much warning.
private let beatLead = 0.06

private func hostSeconds() -> Double { CACurrentMediaTime() }

// JS numbers arrive as doubles; NaN or huge values must not trap the conversion.
private func whole(_ value: Double) -> Int {
  value.isFinite ? Int(max(-100_000, min(100_000, value)).rounded()) : 0
}

private final class MetronomeClock {
  private let audioEngine = AVAudioEngine()
  private let renderer = MusicRenderer(sampleRate: sampleRate)
  private let source: AVAudioSourceNode
  private let clockQueue = DispatchQueue(
    label: "com.marginallybetterapps.musictools.metronome",
    qos: .userInteractive
  )

  var onPlayback: ((Bool, UInt32) -> Void)?
  var onDrone: ((Bool) -> Void)?
  var onTempo: ((Int) -> Void)?
  var onRoute: ((MusicOutput) -> Void)?
  var onRemote: ((String) -> Void)?
  // Called on the main queue, only while the beat's run is still playing.
  var onBeat: ((MetronomeBeat, Double) -> Void)?
  private var observers: [NSObjectProtocol] = []
  private var output: MusicOutput
  private var drainTimer: DispatchSourceTimer?
  private var isPlaying = false
  // A new value on every start; each beat carries the run it belongs to.
  private var run: UInt32 = 0
  // The run whose beats may still reach JS, read on the main queue as each beat is handed on.
  private let liveRunLock = NSLock()
  private var liveRun: UInt32 = 0
  private var nowPlayingTitle: String?
  private var nowPlayingSubtitle: String?
  // Host seconds from rendering a sample to hearing it on the current route.
  private var outputLatency = 0.0
  private var settings = MetronomeSettings()
  private var tempoEdits: UInt32 = 0
  private var hapticsEnabled = false
  private var droneOn = false
  // The drone keeps the engine and session until its release has faded out.
  private var droneSounding = false
  private var droneToken = 0
  private var downbeatHaptic: UIImpactFeedbackGenerator?
  private var beatHaptic: UIImpactFeedbackGenerator?
  private var subdivisionHaptic: UIImpactFeedbackGenerator?

  init() {
    output = MusicAudioSession.refreshRoute()
    let format = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sampleRate, channels: 1, interleaved: false)!
    source = renderer.makeSourceNode(format: format)
    audioEngine.attach(source)
    audioEngine.connect(source, to: audioEngine.mainMixerNode, format: format)
    audioEngine.prepare()
    observers = [
      NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self] note in
        if note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
          self?.clockQueue.async { self?.stopEverything() }
        }
      },
      NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) { [weak self] note in
        let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
        self?.clockQueue.async {
          guard let self else { return }
          // Pulled headphones must not suddenly play out loud.
          if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
            self.stopEverything()
          } else {
            self.refreshLatency()
          }
          self.refreshRoute()
        }
      },
      NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: audioEngine, queue: nil) { [weak self] _ in
        // The engine stops when its I/O changes, which a session mode change for the tuner may
        // also cause. The renderer keeps its place, so restarting the engine is enough; the new
        // route may have a different latency.
        self?.clockQueue.async { [weak self] in
          guard let self, self.isPlaying || self.droneSounding, !self.audioEngine.isRunning else { return }
          do {
            try self.startEngine()
          } catch {
            self.stopEverything()
          }
        }
      }
    ]
  }

  deinit { observers.forEach { NotificationCenter.default.removeObserver($0) } }

  var outputRoute: MusicOutputRoute { MusicAudioSession.outputRoute }
  var outputName: String { MusicAudioSession.currentOutput.name }

  func start(bpm: Int, accents: [Int], clickRate: Double, countInBars: Int) {
    clockQueue.async { [weak self] in
      guard let self else { return }
      self.settings.bpm = MetronomeClickPattern.normalizedBPM(bpm)
      self.settings.setAccents(accents)
      self.settings.clickRate = MetronomeClickPattern.normalizedClickRate(clickRate)
      self.startLocked(countInBars: countInBars)
    }
  }

  // Starts from `settings`: the last start's tempo, accents and rate with every edit since.
  private func startLocked(countInBars: Int) {
    run &+= 1
    isPlaying = true
    setLiveRun(run)
    _ = renderer.drain()
    let run = self.run, settings = self.settings, countIn = min(2, max(0, countInBars))
    renderer.update {
      $0.metronome = settings
      $0.run = run
      $0.playing = true
      $0.countInBars = countIn
    }
    do {
      try MusicAudioSession.acquire("metronome")
      try startEngine()
      startDraining()
      onPlayback?(true, run)
      updateNowPlaying()
    } catch {
      stopLocked()
    }
  }

  private func setLiveRun(_ value: UInt32) {
    liveRunLock.lock()
    liveRun = value
    liveRunLock.unlock()
  }

  private func isLive(_ value: UInt32) -> Bool {
    liveRunLock.lock()
    defer { liveRunLock.unlock() }
    return liveRun == value
  }

  // Lock screen, Control Center and AirPods. Pause and stop silence the metronome and the drone;
  // play restarts the metronome as it was last set, without a count-in.
  func remote(_ command: String) {
    clockQueue.async { [weak self] in
      guard let self else { return }
      self.onRemote?(command)
      let sounding = self.isPlaying || self.droneOn
      switch command {
      case "play":
        if !self.isPlaying { self.startLocked(countInBars: 0) }
      case "toggle":
        if sounding { self.stopAll() } else { self.startLocked(countInBars: 0) }
      default:
        self.stopAll()
      }
    }
  }

  private func stopAll() {
    if droneOn { stopDroneLocked(immediately: false) }
    if isPlaying { stopLocked() }
  }

  func setNowPlaying(title: String, subtitle: String) {
    clockQueue.async { [weak self] in
      guard let self else { return }
      self.nowPlayingTitle = title
      self.nowPlayingSubtitle = subtitle
      self.updateNowPlaying()
    }
  }

  // Shown while the metronome or the drone sounds, cleared when neither does.
  private func updateNowPlaying() {
    let sounding = isPlaying || droneOn
    let info: [String: Any]? = sounding ? [
      MPMediaItemPropertyTitle: nowPlayingTitle ?? (isPlaying ? "Metronome" : "Drone"),
      MPMediaItemPropertyArtist: nowPlayingSubtitle ?? (isPlaying ? "\(settings.bpm) BPM" : ""),
      MPNowPlayingInfoPropertyIsLiveStream: true,
      MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
      MPNowPlayingInfoPropertyPlaybackRate: 1.0
    ] : nil
    DispatchQueue.main.async {
      let center = MPNowPlayingInfoCenter.default()
      center.nowPlayingInfo = info
      center.playbackState = sounding ? .playing : .stopped
    }
  }

  // 0...1; the clicks glide to it, the drone is left alone.
  func setVolume(_ volume: Double) {
    renderer.update { $0.clickVolume = volume }
  }

  func setDroneVolume(_ volume: Double) {
    renderer.update { $0.droneVolume = volume }
  }

  // The player confirmed the current output is headphones: clicks no longer hide pitch readings.
  func setOutputPrivate(_ isPrivate: Bool) {
    clockQueue.async { [weak self] in
      MusicAudioSession.setOutputPrivate(isPrivate)
      self?.refreshRoute()
    }
  }

  func stop() {
    clockQueue.async { [weak self] in self?.stopLocked() }
  }

  // Applied to the next pulse not yet decided, keeping the phase of the one in progress; the
  // latest value always wins. Always applied, since the trainer may have moved the tempo away
  // from the last value sent.
  func setTempo(_ bpm: Int) {
    clockQueue.async { [weak self] in
      guard let self else { return }
      self.settings.bpm = MetronomeClickPattern.normalizedBPM(bpm)
      self.tempoEdits &+= 1
      let next = self.settings, edits = self.tempoEdits
      self.renderer.update {
        $0.metronome = next
        $0.tempoEdits = edits
      }
    }
  }

  // Steps the tempo on bar lines, every `everyBars` bars from the first bar after the count-in
  // (or from the next bar line when switched on while playing).
  func setTrainer(enabled: Bool, step: Int, everyBars: Int, target: Int) {
    let trainer = TrainerSettings(
      enabled: enabled,
      step: max(0, step),
      everyBars: max(1, everyBars),
      target: MetronomeClickPattern.normalizedBPM(target)
    )
    renderer.update { $0.trainer = trainer }
  }

  // Same beat count keeps the place in the bar; a new count starts the next pulse on beat 1.
  func setAccents(_ accents: [Int]) {
    clockQueue.async { [weak self] in
      guard let self else { return }
      var next = self.settings
      next.setAccents(accents)
      guard next != self.settings else { return }
      let restart = next.beats != self.settings.beats
      self.settings = next
      self.renderer.update {
        $0.metronome = next
        if restart { $0.barRestarts &+= 1 }
      }
    }
  }

  // Keeps the beat and its lines: the next pulse is the next subdivision of the current beat.
  func setClickRate(_ clickRate: Double) {
    let rate = MetronomeClickPattern.normalizedClickRate(clickRate)
    change { $0.clickRate = rate }
  }

  func setSound(_ name: String) {
    let voice = MetronomeVoice.allCases.firstIndex(of: MetronomeVoice(rawValue: name) ?? .wood) ?? 0
    change { $0.voice = voice }
  }

  func setHaptics(_ enabled: Bool) {
    clockQueue.async { [weak self] in self?.hapticsEnabled = enabled }
  }

  // The bar about to play becomes the first clicking bar of the new cycle.
  func setGap(barsOn: Int, barsOff: Int) {
    clockQueue.async { [weak self] in
      guard let self else { return }
      let on = MetronomeClickPattern.normalizedGapBars(barsOn)
      let off = MetronomeClickPattern.normalizedGapBars(barsOff)
      guard on != self.settings.barsOn || off != self.settings.barsOff else { return }
      self.settings.barsOn = on
      self.settings.barsOff = off
      let next = self.settings
      self.renderer.update {
        $0.metronome = next
        $0.gapRestarts &+= 1
      }
    }
  }

  func startDrone(_ frequency: Double) {
    clockQueue.async { [weak self] in
      guard let self else { return }
      let hz = DroneVoice.clamp(frequency)
      self.droneToken += 1
      self.renderer.update {
        $0.droneOn = true
        $0.droneFrequency = hz
      }
      do {
        try MusicAudioSession.acquire("drone")
        self.droneOn = true
        self.droneSounding = true
        try self.startEngine()
        self.onDrone?(true)
        self.updateNowPlaying()
      } catch {
        self.stopDroneLocked(immediately: true)
        // JS turned the drone on optimistically; say plainly that it isn't sounding.
        self.onDrone?(false)
      }
    }
  }

  func setDroneFrequency(_ frequency: Double) {
    let hz = DroneVoice.clamp(frequency)
    renderer.update { $0.droneFrequency = hz }
  }

  func stopDrone() {
    clockQueue.async { [weak self] in self?.stopDroneLocked(immediately: false) }
  }

  private func change(_ edit: @escaping (inout MetronomeSettings) -> Void) {
    clockQueue.async { [weak self] in
      guard let self else { return }
      var next = self.settings
      edit(&next)
      guard next != self.settings else { return }
      self.settings = next
      self.renderer.update { $0.metronome = next }
    }
  }

  private func startEngine() throws {
    refreshLatency()
    if !audioEngine.isRunning { try audioEngine.start() }
  }

  private func refreshLatency() {
    outputLatency = AVAudioSession.sharedInstance().outputLatency
  }

  private func refreshRoute() {
    let current = MusicAudioSession.refreshRoute()
    guard current != output else { return }
    output = current
    onRoute?(current)
  }

  private func startDraining() {
    drainTimer?.cancel()
    let timer = DispatchSource.makeTimerSource(queue: clockQueue)
    timer.schedule(deadline: .now(), repeating: drainInterval, leeway: .milliseconds(2))
    timer.setEventHandler { [weak self] in self?.drain() }
    drainTimer = timer
    timer.resume()
  }

  private func drain() {
    let token = run
    for beat in renderer.drain() where beat.run == token && isPlaying {
      if !beat.pulse.muted { ClickSchedule.shared.record(beat.time) }
      let heardAt = beat.time + outputLatency
      // Beats arrive 50-100 ms ahead on the speaker and far earlier on Bluetooth; hand each on
      // `beatLead` before it is heard, or at once if that moment has passed.
      at(heardAt - beatLead, token) { $0.deliver(beat, heardAt: heardAt) }
      // A haptic is felt, and a trainer step is announced, the moment the click is heard.
      at(heardAt, token) { $0.sense(beat) }
    }
  }

  private func at(_ time: Double, _ token: UInt32, _ work: @escaping (MetronomeClock) -> Void) {
    let wait = time - hostSeconds()
    guard wait > 0.002 else { return work(self) }
    clockQueue.asyncAfter(deadline: .now() + wait) { [weak self] in
      guard let self, self.isPlaying, self.run == token else { return }
      work(self)
    }
  }

  private func deliver(_ beat: MetronomeBeat, heardAt: Double) {
    DispatchQueue.main.async { [weak self] in
      guard let self, self.isLive(beat.run) else { return }
      self.onBeat?(beat, heardAt)
    }
  }

  private func sense(_ beat: MetronomeBeat) {
    if beat.trainerStep { onTempo?(beat.bpm) }
    // Spare the Taptic Engine the 15-20 impacts per second of a fast subdivision pattern.
    let pulse = beat.pulse
    guard hapticsEnabled && !pulse.muted && (pulse.phase == 1 || beat.interval >= 0.09) else { return }
    DispatchQueue.main.async { [weak self] in self?.impact(for: pulse) }
  }

  private func impact(for pulse: MetronomePulse) {
    if pulse.phase > 1 {
      if subdivisionHaptic == nil { subdivisionHaptic = UIImpactFeedbackGenerator(style: .light) }
      subdivisionHaptic?.impactOccurred()
    } else if pulse.beat == 1 {
      if downbeatHaptic == nil { downbeatHaptic = UIImpactFeedbackGenerator(style: .heavy) }
      downbeatHaptic?.impactOccurred()
    } else {
      if beatHaptic == nil { beatHaptic = UIImpactFeedbackGenerator(style: .soft) }
      beatHaptic?.impactOccurred()
    }
  }

  private func stopLocked() {
    isPlaying = false
    setLiveRun(0)
    renderer.update { $0.playing = false }
    ClickSchedule.shared.forget(after: hostSeconds())
    onPlayback?(false, run)
    drainTimer?.cancel()
    drainTimer = nil
    if !droneSounding { audioEngine.pause() }
    MusicAudioSession.release("metronome")
    updateNowPlaying()
  }

  private func stopDroneLocked(immediately: Bool) {
    let wasOn = droneOn
    droneOn = false
    droneToken += 1
    let token = droneToken
    renderer.update { $0.droneOn = false }
    if wasOn {
      onDrone?(false)
      updateNowPlaying()
    }
    let finish = { [weak self] in
      guard let self, self.droneToken == token, !self.droneOn else { return }
      self.droneSounding = false
      if !self.isPlaying { self.audioEngine.pause() }
      MusicAudioSession.release("drone")
    }
    if immediately {
      finish()
    } else {
      // Let the release fade out before the engine pauses.
      clockQueue.asyncAfter(deadline: .now() + DroneVoice.release + 0.07, execute: finish)
    }
  }

  private func stopEverything() {
    stopDroneLocked(immediately: true)
    stopLocked()
  }
}

// Hardware keyboards and Bluetooth page-turner pedals, which send arrow, space and page keys;
// digits, delete and tab let a keyboard type a tempo.
private enum KeyboardKey {
  private static let digits: [GCKeyCode: String] = [
    .zero: "0", .one: "1", .two: "2", .three: "3", .four: "4",
    .five: "5", .six: "6", .seven: "7", .eight: "8", .nine: "9",
    .keypad0: "0", .keypad1: "1", .keypad2: "2", .keypad3: "3", .keypad4: "4",
    .keypad5: "5", .keypad6: "6", .keypad7: "7", .keypad8: "8", .keypad9: "9"
  ]

  static func name(_ code: GCKeyCode) -> String? {
    switch code {
    case .spacebar: return "space"
    case .returnOrEnter, .keypadEnter: return "return"
    case .leftArrow: return "left"
    case .rightArrow: return "right"
    case .upArrow: return "up"
    case .downArrow: return "down"
    case .pageUp: return "pageUp"
    case .pageDown: return "pageDown"
    case .keyT: return "t"
    case .escape: return "escape"
    case .deleteOrBackspace, .deleteForward: return "delete"
    case .tab: return "tab"
    default: return digits[code]
    }
  }
}

public final class NativeMetronomeModule: Module {
  private let clock = MetronomeClock()
  private var keyboardObservers: [NSObjectProtocol] = []
  private var remoteTargets: [(MPRemoteCommand, Any)] = []

  public func definition() -> ModuleDefinition {
    Name("NativeMetronome")

    Events("onBeat", "onPlayback", "onDrone", "onKey", "onTempo", "onRoute", "onRemote")
    OnCreate {
      self.clock.onTempo = { [weak self] bpm in
        DispatchQueue.main.async { self?.sendEvent("onTempo", ["bpm": bpm, "reason": "trainer"]) }
      }
      self.clock.onRoute = { [weak self] output in
        DispatchQueue.main.async { self?.sendEvent("onRoute", ["output": output.route.rawValue, "name": output.name]) }
      }
      self.clock.onPlayback = { [weak self] playing, run in
        DispatchQueue.main.async { self?.sendEvent("onPlayback", ["playing": playing, "run": Int(run)]) }
      }
      self.clock.onDrone = { [weak self] playing in
        DispatchQueue.main.async { self?.sendEvent("onDrone", ["playing": playing]) }
      }
      self.clock.onRemote = { [weak self] command in
        DispatchQueue.main.async { self?.sendEvent("onRemote", ["command": command]) }
      }
      self.clock.onBeat = { [weak self] beat, heardAt in
        let pulse = beat.pulse
        self?.sendEvent("onBeat", [
          "run": Int(beat.run),
          "beat": pulse.beat,
          "phase": pulse.phase,
          "phaseCount": pulse.phaseCount,
          "bar": pulse.bar,
          "muted": pulse.muted,
          "interval": beat.interval,
          "heardAt": heardAt,
          "gapActive": beat.gapActive,
          "gapRest": beat.gapRest,
          "gapBarsLeft": beat.gapBarsLeft,
          "countIn": beat.countIn,
          "barsToStep": beat.barsToStep
        ])
      }
      DispatchQueue.main.async {
        self.listenToKeyboards()
        self.listenToRemoteCommands()
      }
    }

    // The time base of `heardAt`, so JS can place animation on the moment a click is heard.
    Function("clock") { () -> Double in
      CACurrentMediaTime()
    }

    Function("gapLimitSeconds") { () -> Double in
      MetronomeClickPattern.maximumSeconds
    }

    Function("outputRoute") { () -> String in
      self.clock.outputRoute.rawValue
    }

    Function("outputName") { () -> String in
      self.clock.outputName
    }

    Function("setOutputPrivate") { (isPrivate: Bool) in
      self.clock.setOutputPrivate(isPrivate)
    }

    Function("setNowPlaying") { (title: String, subtitle: String) in
      self.clock.setNowPlaying(title: title, subtitle: subtitle)
    }

    Function("setVolume") { (volume: Double) in
      self.clock.setVolume(volume)
    }

    Function("setDroneVolume") { (volume: Double) in
      self.clock.setDroneVolume(volume)
    }

    Function("start") { (bpm: Double, accents: [Double], clickRate: Double, countInBars: Double?) in
      self.clock.start(
        bpm: whole(bpm),
        accents: accents.map(whole),
        clickRate: clickRate,
        countInBars: whole(countInBars ?? 0)
      )
    }

    Function("stop") {
      self.clock.stop()
    }

    Function("setTempo") { (bpm: Double) in
      self.clock.setTempo(whole(bpm))
    }

    Function("setTrainer") { (enabled: Bool, stepBpm: Double, everyBars: Double, targetBpm: Double) in
      self.clock.setTrainer(enabled: enabled, step: whole(stepBpm), everyBars: whole(everyBars), target: whole(targetBpm))
    }

    Function("setAccents") { (accents: [Double]) in
      self.clock.setAccents(accents.map(whole))
    }

    Function("setClickRate") { (clickRate: Double) in
      self.clock.setClickRate(clickRate)
    }

    Function("setSound") { (sound: String) in
      self.clock.setSound(sound)
    }

    Function("setHaptics") { (enabled: Bool) in
      self.clock.setHaptics(enabled)
    }

    Function("setGap") { (barsOn: Double, barsOff: Double) in
      self.clock.setGap(barsOn: whole(barsOn), barsOff: whole(barsOff))
    }

    Function("startDrone") { (frequency: Double) in
      self.clock.startDrone(frequency)
    }

    Function("setDroneFrequency") { (frequency: Double) in
      self.clock.setDroneFrequency(frequency)
    }

    Function("stopDrone") {
      self.clock.stopDrone()
    }

    Function("readPreferences") { () -> String? in
      UserDefaults.standard.string(forKey: "music.preferences.v1")
    }

    Function("writePreferences") { (value: String) in
      UserDefaults.standard.set(value, forKey: "music.preferences.v1")
    }

    OnDestroy {
      self.clock.stop()
      self.clock.stopDrone()
      DispatchQueue.main.async {
        self.keyboardObservers.forEach { NotificationCenter.default.removeObserver($0) }
        self.keyboardObservers = []
        GCKeyboard.coalesced?.keyboardInput?.keyChangedHandler = nil
        self.remoteTargets.forEach { $0.0.removeTarget($0.1) }
        self.remoteTargets = []
      }
    }
  }

  // The clock acts on these itself, so they work with the app in the background; JS hears
  // `onRemote` and the usual `onPlayback` and `onDrone`.
  private func listenToRemoteCommands() {
    let center = MPRemoteCommandCenter.shared()
    let commands: [(MPRemoteCommand, String)] = [
      (center.playCommand, "play"),
      (center.pauseCommand, "pause"),
      (center.togglePlayPauseCommand, "toggle"),
      (center.stopCommand, "stop")
    ]
    remoteTargets = commands.map { command, name in
      command.isEnabled = true
      let target = command.addTarget { [weak self] _ in
        guard let self else { return .commandFailed }
        self.clock.remote(name)
        return .success
      }
      return (command, target)
    }
  }

  // GameController delivers keys without a first responder, so a pedal works whichever
  // view has focus. With no keyboard connected this only waits for the connect notification.
  private func listenToKeyboards() {
    attach(GCKeyboard.coalesced)
    keyboardObservers = [
      NotificationCenter.default.addObserver(forName: .GCKeyboardDidConnect, object: nil, queue: .main) { [weak self] note in
        self?.attach(note.object as? GCKeyboard ?? GCKeyboard.coalesced)
      }
    ]
  }

  private func attach(_ keyboard: GCKeyboard?) {
    keyboard?.keyboardInput?.keyChangedHandler = { [weak self] input, _, code, pressed in
      guard pressed, let key = KeyboardKey.name(code) else { return }
      let shift = input.button(forKeyCode: .leftShift)?.isPressed == true
        || input.button(forKeyCode: .rightShift)?.isPressed == true
      self?.sendEvent("onKey", ["key": key, "shift": shift])
    }
  }
}
