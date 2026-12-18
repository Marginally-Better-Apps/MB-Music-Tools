import AVFAudio
import ExpoModulesCore
import UIKit

public final class NativeTunerModule: Module {
  private let engine = AVAudioEngine()
  private let analysis = DispatchQueue(label: "com.marginallybetterapps.musictools.pitch", qos: .userInitiated)
  private var observers: [NSObjectProtocol] = []
  private var listening = false
  private var requested = false
  private var generation = 0

  public func definition() -> ModuleDefinition {
    Name("NativeTuner")
    Events("onPitch", "onStatus")
    // Reading the permission never prompts; only `start` asks for the microphone.
    Function("permission") { () -> String in
      switch NativeTunerModule.recordPermission {
      case .granted: return "granted"
      case .denied: return "denied"
      case .undetermined: return "undetermined"
      }
    }
    AsyncFunction("start") { (promise: Promise) in
      self.requested = true
      NativeTunerModule.requestRecordPermission { [weak self] allowed in
        DispatchQueue.main.async {
          guard let self else { promise.resolve("unavailable"); return }
          guard self.requested else { promise.resolve("idle"); return }
          guard allowed else {
            self.sendEvent("onStatus", ["status": "denied"])
            promise.resolve("denied")
            return
          }
          promise.resolve(self.begin())
        }
      }
    }.runOnQueue(.main)
    AsyncFunction("stop") { self.requested = false; self.stopListening() }.runOnQueue(.main)
    OnAppEntersBackground { self.stopListening() }
    OnAppEntersForeground { if self.requested { _ = self.begin() } }
    OnDestroy {
      self.requested = false
      self.stopListening()
      self.observers.forEach { NotificationCenter.default.removeObserver($0) }
    }
    OnCreate {
      self.observers = [
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] notification in self?.audioInterrupted(notification) },
        NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: self.engine, queue: .main) { [weak self] _ in self?.configurationChanged() },
        // Gating and the click tail follow the route.
        NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { _ in MusicAudioSession.refreshRoute() }
      ]
    }
  }

  private func audioInterrupted(_ notification: Notification) {
    DispatchQueue.main.async {
      let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
      if type == AVAudioSession.InterruptionType.began.rawValue {
        self.stopListening()
      } else if self.requested && UIApplication.shared.applicationState == .active {
        _ = self.begin()
      }
    }
  }

  private func configurationChanged() {
    DispatchQueue.main.async {
      guard self.listening && !self.engine.isRunning else { return }
      self.stopListening()
      if self.requested { _ = self.begin() }
    }
  }

  private enum RecordPermission { case undetermined, granted, denied }

  private static func requestRecordPermission(_ completion: @escaping (Bool) -> Void) {
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: completion)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(completion)
    }
  }

  private static var recordPermission: RecordPermission {
    if #available(iOS 17.0, *) {
      switch AVAudioApplication.shared.recordPermission {
      case .granted: return .granted
      case .denied: return .denied
      default: return .undetermined
      }
    }
    switch AVAudioSession.sharedInstance().recordPermission {
    case .granted: return .granted
    case .denied: return .denied
    default: return .undetermined
    }
  }

  private func begin() -> String {
    guard !listening else { return "listening" }
    guard NativeTunerModule.recordPermission == .granted else { return "denied" }
    do {
      try MusicAudioSession.acquire("tuner")
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0 && format.channelCount > 0 else { throw NSError(domain: "Microphone unavailable", code: 1) }
      generation += 1
      let token = generation
      // Clicks are gated on every output that may reach the microphone; only on wired headphones,
      // or an output the player marked private, is every window analysed whole. The click tail
      // is measured again on every route change.
      let tracker = PitchTracker(sampleRate: format.sampleRate) { start, end in
        ClickSchedule.shared.spans(start: start, end: end, before: 0.005)
      }
      input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(tracker.hop), format: format) { [weak self] buffer, time in
        guard let channel = buffer.floatChannelData?[0] else { return }
        let samples = Array(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
        let hostTime = time.isHostTimeValid ? AVAudioTime.seconds(forHostTime: time.hostTime) : nil
        self?.analysis.async { [weak self] in
          let readings = samples.withUnsafeBufferPointer { tracker.append($0, hostTime: hostTime) }
          guard !readings.isEmpty else { return }
          DispatchQueue.main.async { readings.forEach { self?.publish($0, generation: token) } }
        }
      }
      listening = true
      engine.prepare()
      try engine.start()
      sendEvent("onStatus", ["status": "listening"])
      return "listening"
    } catch {
      stopListening()
      sendEvent("onStatus", ["status": "unavailable"])
      return "unavailable"
    }
  }

  private func publish(_ reading: PitchReading, generation token: Int) {
    guard listening && token == generation else { return }
    sendEvent("onPitch", [
      "frequency": reading.frequency,
      "confidence": reading.confidence,
      "level": reading.level,
      "held": reading.held
    ])
  }

  private func stopListening() {
    generation += 1
    if listening { engine.inputNode.removeTap(onBus: 0) }
    listening = false
    engine.stop()
    MusicAudioSession.release("tuner")
    sendEvent("onPitch", ["frequency": 0, "confidence": 0, "level": 0, "held": false])
  }
}
