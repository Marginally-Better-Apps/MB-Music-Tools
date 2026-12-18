import AVFAudio
import Foundation
import os

// Everything the render thread plays is generated here, one render cycle at a time, so a
// tempo or pattern change takes effect at the next pulse without stopping or swapping buffers.

// Plain values only: the render thread copies these without allocating.
struct MetronomeSettings: Equatable {
  var bpm = 120
  var clickRate = 1
  var beats = MetronomeClickPattern.defaultAccents.count
  var accents = MetronomeSettings.pack(MetronomeClickPattern.defaultAccents)
  var barsOn = 0
  var barsOff = 0
  var voice = 0

  // Two bits per beat; 32 beats fill a UInt64 exactly.
  static func pack(_ accents: [Int]) -> UInt64 {
    accents.enumerated().reduce(UInt64(0)) { $0 | UInt64($1.element & 3) << UInt64(2 * $1.offset) }
  }

  func accent(ofBeat index: Int) -> Int { Int((accents >> UInt64(2 * index)) & 3) }

  mutating func setAccents(_ values: [Int]) {
    let normalized = MetronomeClickPattern.normalizedAccents(values)
    beats = normalized.count
    accents = MetronomeSettings.pack(normalized)
  }

  var pulsesPerBar: Int { beats * clickRate }
}

// The speed trainer, as plain values. The step lands on a bar line, so the render thread owns it.
struct TrainerSettings: Equatable {
  var enabled = false
  var step = 0
  var everyBars = 4
  var target = 120

  // `bpm` moved one step toward the target, never past it.
  func stepped(_ bpm: Int) -> Int {
    guard enabled, step > 0, target != bpm else { return bpm }
    return target > bpm ? min(target, bpm + step) : max(target, bpm - step)
  }
}

struct MusicControl {
  var metronome = MetronomeSettings()
  // A new value restarts the metronome on the first count-in bar.
  var run: UInt32 = 0
  var playing = false
  // Read when `run` changes: bars clicked before bar 0.
  var countInBars = 0
  // A new value applies `metronome.bpm`; other edits leave the playing tempo, which the
  // trainer may have moved, alone.
  var tempoEdits: UInt32 = 0
  // A new value starts the next pulse on the next downbeat.
  var barRestarts: UInt32 = 0
  // A new value starts the gap cycle on the bar of the next pulse.
  var gapRestarts: UInt32 = 0
  var trainer = TrainerSettings()
  var droneOn = false
  var droneFrequency = 440.0
  // 0...1 slider positions; both glide to a new value instead of stepping.
  var clickVolume = 1.0
  var droneVolume = 0.8
}

// A volume slider position as an amplitude: squared, so the slider's travel follows loudness.
enum MusicVolume {
  // A gain change glides over this long, so moving a slider never clicks.
  static let glide = 0.02

  static func gain(_ volume: Double) -> Float {
    let clamped = volume.isFinite ? min(1, max(0, volume)) : 1
    return Float(clamped * clamped)
  }

  // Moves `gain` toward `target` by at most `step` per sample, scaling `count` samples in place.
  static func ramp(_ out: UnsafeMutablePointer<Float>, count: Int, gain: inout Float, target: Float, step: Float) {
    if gain == target {
      guard gain != 1 else { return }
      for index in 0..<count { out[index] *= gain }
      return
    }
    for index in 0..<count {
      gain = gain < target ? min(target, gain + step) : max(target, gain - step)
      out[index] *= gain
    }
  }
}

struct MetronomeBeat: Equatable {
  var run: UInt32 = 0
  var frame: Int64 = 0
  // Host seconds at which the onset is rendered; it is heard one output latency later.
  var time = 0.0
  var pulse = MetronomePulse(beat: 1, phase: 1, phaseCount: 1, bar: 0, accent: 0, muted: true)
  var interval = 0.0
  var gapActive = false
  var gapRest = false
  var gapBarsLeft = 0
  // Count-in bars left, this one included; 0 once bar 0 begins.
  var countIn = 0
  // The tempo from this pulse on.
  var bpm = 0
  // The speed trainer moved the tempo on this downbeat.
  var trainerStep = false
  // Bars until the trainer's next step, this one included; 0 when it is off or at its target.
  var barsToStep = 0
}

// Every click of every voice, in memory the render thread can read without reference counting.
final class ClickBank {
  private let pool: UnsafeMutablePointer<Float>
  private let ranges: UnsafeMutablePointer<(offset: Int, length: Int)>
  private let strengths: Int

  init(sampleRate: Double) {
    let clicks = MetronomeVoice.allCases.flatMap { MetronomeSounds(voice: $0, sampleRate: sampleRate).all }
    strengths = clicks.count / MetronomeVoice.allCases.count
    pool = .allocate(capacity: clicks.reduce(0) { $0 + $1.count })
    ranges = .allocate(capacity: clicks.count)
    var offset = 0
    for (index, click) in clicks.enumerated() {
      click.withUnsafeBufferPointer { (pool + offset).initialize(from: $0.baseAddress!, count: click.count) }
      ranges[index] = (offset, click.count)
      offset += click.count
    }
  }

  deinit {
    pool.deallocate()
    ranges.deallocate()
  }

  func voice(_ voice: Int, strength: Int) -> ClickVoice {
    let range = ranges[voice * strengths + strength]
    return ClickVoice(samples: UnsafePointer(pool + range.offset), length: range.length)
  }
}

struct ClickVoice {
  let samples: UnsafePointer<Float>
  let length: Int
  var position = 0
  // Frames left in the fade-out; 0 while the click plays in full.
  var fadeLeft = 0
}

// Pulses decided ahead of the render position, waiting for their frame. A muted pulse has no
// voice but still eases out the click before it.
final class PulseQueue {
  static let capacity = 16
  private let frames: UnsafeMutablePointer<Int64>
  private let voices: UnsafeMutablePointer<ClickVoice?>
  private var head = 0
  private(set) var count = 0

  init() {
    frames = .allocate(capacity: PulseQueue.capacity)
    frames.initialize(repeating: 0, count: PulseQueue.capacity)
    voices = .allocate(capacity: PulseQueue.capacity)
    voices.initialize(repeating: nil, count: PulseQueue.capacity)
  }

  deinit {
    frames.deallocate()
    voices.deinitialize(count: PulseQueue.capacity)
    voices.deallocate()
  }

  var isFull: Bool { count == PulseQueue.capacity }
  var firstFrame: Int64? { count > 0 ? frames[head] : nil }

  func push(frame: Int64, voice: ClickVoice?) {
    guard !isFull else { return }
    let slot = (head + count) % PulseQueue.capacity
    frames[slot] = frame
    voices[slot] = voice
    count += 1
  }

  func pop() -> ClickVoice? {
    let voice = voices[head]
    head = (head + 1) % PulseQueue.capacity
    count -= 1
    return voice
  }

  func clear() {
    head = 0
    count = 0
  }
}

struct MetronomeGenerator {
  static let startLead = 0.05
  // Each pulse is decided this long before it is rendered, so its beat event can reach the UI
  // 60 ms before the sound even on the built-in speaker, whose latency is only a few ms.
  // Edits land on the first pulse not yet decided.
  static let lookahead = 0.07
  // A ringing click eases out this fast when the next pulse arrives.
  static let fadeSeconds = 0.003

  let sampleRate: Double
  let lookaheadFrames: Int64
  private let bank: ClickBank
  private let queue = PulseQueue()
  private let fadeFrames: Int
  private(set) var frame: Int64 = 0
  private var settings = MetronomeSettings()
  // The playing tempo: `settings.bpm` as last set, then moved by the trainer.
  private(set) var bpm = 120
  private var run: UInt32 = 0
  private var playing = false
  private var tempoEdits: UInt32 = 0
  private var barRestarts: UInt32 = 0
  private var gapRestarts: UInt32 = 0
  private var trainer = TrainerSettings()
  private var trainerOrigin = 0
  private var interval: Int64 = 1
  // The next pulse not yet decided, and where it sits in the bar.
  private var nextPulse: Int64 = 0
  private var bar = 0
  private var beat = 0
  private var phase = 0
  // The last decided pulse.
  private var lastPulse: Int64 = -1
  // Every pulse before this frame has been decided.
  private var horizon: Int64 = 0
  private var gapOrigin = 0
  private var voice: ClickVoice?
  private var fading: ClickVoice?

  init(sampleRate: Double, bank: ClickBank) {
    self.sampleRate = sampleRate
    self.bank = bank
    lookaheadFrames = Int64(MetronomeGenerator.lookahead * sampleRate)
    fadeFrames = max(1, Int(sampleRate * MetronomeGenerator.fadeSeconds))
  }

  var isSilent: Bool { !playing && voice == nil && fading == nil }

  private func intervalFrames(clickRate: Int) -> Int64 {
    Int64(MetronomeClickPattern.intervalFrames(sampleRate: sampleRate, bpm: bpm, clickRate: clickRate))
  }

  // Edits take effect from here: nothing before it can change any more.
  private var editFrame: Int64 { max(horizon, lastPulse + 1, frame) }

  // The bar the next downbeat opens.
  private var nextBarStart: Int { beat == 0 && phase == 0 ? bar : bar + 1 }

  mutating func apply(_ control: MusicControl) {
    if control.run != run {
      run = control.run
      settings = control.metronome
      bpm = MetronomeClickPattern.normalizedBPM(settings.bpm)
      tempoEdits = control.tempoEdits
      barRestarts = control.barRestarts
      gapRestarts = control.gapRestarts
      trainer = control.trainer
      bar = -max(0, control.countInBars)
      beat = 0
      phase = 0
      gapOrigin = 0
      trainerOrigin = 0
      interval = intervalFrames(clickRate: settings.clickRate)
      lastPulse = -1
      horizon = frame
      nextPulse = frame + Int64(MetronomeGenerator.startLead * sampleRate)
      queue.clear()
      silence()
      playing = control.playing
      return
    }
    guard control.playing else {
      if playing {
        queue.clear()
        silence()
      }
      playing = false
      return
    }
    guard playing else { return }

    let tempoEdited = control.tempoEdits != tempoEdits
    tempoEdits = control.tempoEdits
    // A tempo the player picks while training restarts its count; JS echoing back the tempo the
    // trainer just stepped to is not a pick.
    let tempoPicked = tempoEdited && MetronomeClickPattern.normalizedBPM(control.metronome.bpm) != bpm
    if control.metronome != settings || tempoEdited {
      let oldRate = settings.clickRate
      settings = control.metronome
      if beat >= settings.beats {
        bar += 1
        beat = 0
        phase = 0
      }
      // The tempo moves on the old grid first, then the new subdivision lands on its beat lines.
      if tempoEdited { retime(bpm: settings.bpm, clickRate: oldRate) }
      if settings.clickRate != oldRate { regrid(from: oldRate) }
    }
    if control.barRestarts != barRestarts {
      barRestarts = control.barRestarts
      if beat != 0 || phase != 0 {
        bar += 1
        beat = 0
        phase = 0
      }
    }
    if control.gapRestarts != gapRestarts {
      gapRestarts = control.gapRestarts
      gapOrigin = max(0, bar)
    }
    if control.trainer != trainer {
      // Switching the trainer on, or a new step length, counts bars from the next bar line.
      if control.trainer.enabled && (!trainer.enabled || control.trainer.everyBars != trainer.everyBars) {
        trainerOrigin = max(0, nextBarStart)
      }
      trainer = control.trainer
    }
    if tempoPicked { trainerOrigin = max(0, nextBarStart) }
  }

  // The next step is on the first bar line after `origin` that is a whole number of
  // `everyBars` past it, and after the bar playing now.
  private var barsToStep: Int {
    guard trainer.stepped(bpm) != bpm else { return 0 }
    let every = max(1, trainer.everyBars)
    let next = bar < trainerOrigin ? trainerOrigin + every : bar + every - (bar - trainerOrigin) % every
    return next - bar
  }

  // A tempo edit keeps the phase of the pulse in progress: the share of the old interval that
  // has passed is followed by the remaining share of the new one, so no interval is ever
  // shorter or longer than both tempos.
  private mutating func retime(bpm requested: Int, clickRate: Int) {
    bpm = MetronomeClickPattern.normalizedBPM(requested)
    let updated = intervalFrames(clickRate: clickRate)
    defer { interval = updated }
    guard updated != interval, lastPulse >= 0 else { return }
    let now = editFrame
    let progress = min(1, max(0, 1 - Double(nextPulse - now) / Double(interval)))
    nextPulse = now + Int64(((1 - progress) * Double(updated)).rounded())
  }

  // A new subdivision keeps the beat lines where they are: the next pulse becomes the next
  // subdivision of the beat playing now, or the next beat line.
  private mutating func regrid(from oldRate: Int) {
    let rate = settings.clickRate
    let updated = intervalFrames(clickRate: rate)
    defer { interval = updated }
    guard lastPulse >= 0 else {
      phase = 0
      return
    }
    let boundary = phase == 0 ? nextPulse : nextPulse + Int64(oldRate - phase) * interval
    let now = editFrame
    var ahead = rate - 1
    while ahead > 0 && boundary - Int64(ahead) * updated < now { ahead -= 1 }
    if ahead == 0 {
      if phase != 0 { advanceBeat() }
      phase = 0
      nextPulse = boundary
    } else {
      if phase == 0 {
        beat -= 1
        if beat < 0 {
          bar -= 1
          beat = settings.beats - 1
        }
      }
      phase = rate - ahead
      nextPulse = boundary - Int64(ahead) * updated
    }
  }

  private mutating func advanceBeat() {
    beat += 1
    if beat >= settings.beats {
      beat = 0
      bar += 1
    }
  }

  mutating func render(
    into out: UnsafeMutablePointer<Float>,
    frames: Int,
    hostTime: Double,
    emit: (MetronomeBeat) -> Void
  ) {
    if playing {
      let start = frame
      horizon = frame + Int64(frames) + lookaheadFrames
      while nextPulse < horizon && !queue.isFull {
        decide(at: hostTime + Double(nextPulse - start) / sampleRate, emit)
      }
    }
    var offset = 0
    while offset < frames {
      while let due = queue.firstFrame, due <= frame {
        silence()
        voice = queue.pop()
      }
      let end = queue.firstFrame.map { min(frames, offset + Int($0 - frame)) } ?? frames
      mix(into: out + offset, count: end - offset)
      frame += Int64(end - offset)
      offset = end
    }
  }

  private mutating func decide(at time: Double, _ emit: (MetronomeBeat) -> Void) {
    var trainerStep = false
    if beat == 0 && phase == 0 && bar > trainerOrigin && (bar - trainerOrigin) % max(1, trainer.everyBars) == 0 {
      let stepped = trainer.stepped(bpm)
      if stepped != bpm {
        bpm = stepped
        interval = intervalFrames(clickRate: settings.clickRate)
        trainerStep = true
      }
    }
    let countIn = bar < 0 ? -bar : 0
    var accent = settings.accent(ofBeat: beat)
    if countIn > 0 {
      // Count-in bars always click, with the downbeat accented, so the player hears the bar.
      accent = beat == 0 ? MetronomeAccent.strong : (accent == MetronomeAccent.mute ? MetronomeAccent.normal : accent)
    }
    let gapActive = countIn == 0 && MetronomeClickPattern.gapEnabled(barsOn: settings.barsOn, barsOff: settings.barsOff)
    let gap = gapActive
      ? MetronomeClickPattern.gapPhase(bar: bar, origin: gapOrigin, barsOn: settings.barsOn, barsOff: settings.barsOff)
      : (rest: false, barsLeft: 0)
    let pulse = MetronomePulse(
      beat: beat + 1,
      phase: phase + 1,
      phaseCount: settings.clickRate,
      bar: bar,
      accent: accent,
      muted: accent == MetronomeAccent.mute || gap.rest
    )

    queue.push(frame: nextPulse, voice: MetronomeSounds.strength(of: pulse).map { bank.voice(settings.voice, strength: $0) })
    emit(MetronomeBeat(
      run: run,
      frame: nextPulse,
      time: time,
      pulse: pulse,
      interval: Double(interval) / sampleRate,
      gapActive: gapActive,
      gapRest: gap.rest,
      gapBarsLeft: gap.barsLeft,
      countIn: countIn,
      bpm: bpm,
      trainerStep: trainerStep,
      barsToStep: barsToStep
    ))

    phase += 1
    if phase >= settings.clickRate {
      phase = 0
      advanceBeat()
    }
    lastPulse = nextPulse
    nextPulse += interval
  }

  // A dense pattern cuts the ringing tail short; ease it out instead of stepping to zero.
  private mutating func silence() {
    if var ringing = voice {
      ringing.fadeLeft = fadeFrames
      fading = ringing
    }
    voice = nil
  }

  private mutating func mix(into out: UnsafeMutablePointer<Float>, count: Int) {
    if var playing = voice {
      let frames = min(count, playing.length - playing.position)
      for index in 0..<frames { out[index] += playing.samples[playing.position + index] }
      playing.position += frames
      voice = playing.position < playing.length ? playing : nil
    }
    if var ending = fading {
      let frames = min(count, ending.length - ending.position, ending.fadeLeft)
      let scale = 1 / Float(fadeFrames)
      for index in 0..<frames {
        out[index] += ending.samples[ending.position + index] * Float(ending.fadeLeft - index) * scale
      }
      ending.position += frames
      ending.fadeLeft -= frames
      fading = ending.fadeLeft > 0 && ending.position < ending.length ? ending : nil
    }
  }
}

// A sustained tuning reference: exact pitch, warm low harmonics and a slow breath of level.
struct DroneVoice {
  static let minimumFrequency = 25.0
  static let maximumFrequency = 2_500.0
  static let attack = 0.08
  static let release = 0.18
  static let glide = 0.06
  static let peak = 0.45
  static let harmonics = (second: 0.35, third: 0.12)
  static let shimmer = (depth: 0.03, rate: 0.3)

  static func clamp(_ frequency: Double) -> Double {
    frequency.isFinite ? min(maximumFrequency, max(minimumFrequency, frequency)) : 440
  }

  static func tone(_ angle: Double) -> Double {
    let first = sin(angle), cosine = cos(angle)
    // sin 2x and sin 3x from sin x and cos x: one pair of trig calls per sample.
    return first + harmonics.second * 2 * first * cosine + harmonics.third * first * (3 - 4 * first * first)
  }

  private static let tonePeak = (0..<8_192).reduce(0.0) { max($0, abs(tone(2 * .pi * Double($1) / 8_192))) }

  let sampleRate: Double
  private let gain: Double
  private let glideFrames: Int
  private(set) var on = false
  // Exactly the requested frequency except during a glide.
  private(set) var frequency = 440.0
  private var target = 440.0
  private var glideFrom = 0.0
  private var glideLeft = 0
  private var phase = 0.0
  private var shimmerPhase = 0.0
  private var envelope = 0.0
  private var volume = MusicVolume.gain(MusicControl().droneVolume)
  private var targetVolume = MusicVolume.gain(MusicControl().droneVolume)
  private let volumeStep: Float

  init(sampleRate: Double) {
    self.sampleRate = sampleRate
    gain = DroneVoice.peak / ((1 + DroneVoice.shimmer.depth) * DroneVoice.tonePeak)
    glideFrames = max(1, Int(sampleRate * DroneVoice.glide))
    volumeStep = Float(1 / (sampleRate * MusicVolume.glide))
  }

  var isSilent: Bool { !on && envelope == 0 }

  mutating func apply(on requested: Bool, frequency requestedFrequency: Double, volume: Double) {
    targetVolume = MusicVolume.gain(volume)
    // A drone starting from silence begins at its volume; only a sounding one glides.
    if isSilent { self.volume = targetVolume }
    let next = DroneVoice.clamp(requestedFrequency)
    if requested && isSilent {
      frequency = next
      target = next
      glideLeft = 0
      phase = 0
    }
    on = requested
    guard next != target else { return }
    target = next
    if isSilent {
      frequency = next
      glideLeft = 0
    } else {
      glideFrom = log(frequency)
      glideLeft = glideFrames
    }
  }

  mutating func render(into out: UnsafeMutablePointer<Float>, frames: Int) {
    guard !isSilent else { return }
    let attackStep = 1 / (DroneVoice.attack * sampleRate)
    let releaseStep = 1 / (DroneVoice.release * sampleRate)
    let shimmerStep = DroneVoice.shimmer.rate / sampleRate
    let logTarget = log(target)
    for index in 0..<frames {
      envelope = on ? min(1, envelope + attackStep) : max(0, envelope - releaseStep)
      if glideLeft > 0 {
        glideLeft -= 1
        let progress = 1 - Double(glideLeft) / Double(glideFrames)
        let eased = progress * progress * (3 - 2 * progress)
        frequency = glideLeft == 0 ? target : exp(glideFrom + (logTarget - glideFrom) * eased)
      }
      if volume != targetVolume {
        volume = volume < targetVolume ? min(targetVolume, volume + volumeStep) : max(targetVolume, volume - volumeStep)
      }
      let level = envelope * envelope * (3 - 2 * envelope) * Double(volume)
      let breath = 1 + DroneVoice.shimmer.depth * sin(2 * .pi * shimmerPhase)
      out[index] += Float(gain * level * breath * DroneVoice.tone(2 * .pi * phase))
      phase += frequency / sampleRate
      if phase >= 1 { phase -= 1 }
      shimmerPhase += shimmerStep
      if shimmerPhase >= 1 { shimmerPhase -= 1 }
    }
    if !on && envelope == 0 { phase = 0 }
  }
}

// The click and the drone share one render callback. The JS-facing clock writes `MusicControl`
// and drains rendered beats; the render thread only ever try-locks, so it never waits on them.
final class MusicRenderer {
  static let mailboxCapacity = 512
  private static let stagingCapacity = 64
  // Clicks over the drone are rounded off above this level instead of clipping.
  static let knee: Float = 0.9

  let sampleRate: Double
  private let lock: UnsafeMutablePointer<os_unfair_lock>
  private var control = MusicControl()
  private let mailbox: UnsafeMutablePointer<MetronomeBeat>
  private var mailboxCount = 0

  // Render thread only.
  private var metronome: MetronomeGenerator
  private var drone: DroneVoice
  private let staging: UnsafeMutablePointer<MetronomeBeat>
  private var stagedCount = 0
  private var nextHostTime = 0.0
  private let secondsPerTick: Double
  private var clickGain: Float = 1
  private var clickTarget: Float = 1
  private let gainStep: Float

  init(sampleRate: Double) {
    self.sampleRate = sampleRate
    lock = .allocate(capacity: 1)
    lock.initialize(to: os_unfair_lock())
    mailbox = .allocate(capacity: MusicRenderer.mailboxCapacity)
    mailbox.initialize(repeating: MetronomeBeat(), count: MusicRenderer.mailboxCapacity)
    staging = .allocate(capacity: MusicRenderer.stagingCapacity)
    staging.initialize(repeating: MetronomeBeat(), count: MusicRenderer.stagingCapacity)
    metronome = MetronomeGenerator(sampleRate: sampleRate, bank: ClickBank(sampleRate: sampleRate))
    drone = DroneVoice(sampleRate: sampleRate)
    gainStep = Float(1 / (sampleRate * MusicVolume.glide))
    var timebase = mach_timebase_info_data_t()
    mach_timebase_info(&timebase)
    secondsPerTick = Double(timebase.numer) / Double(timebase.denom) / 1_000_000_000
  }

  deinit {
    lock.deinitialize(count: 1)
    lock.deallocate()
    mailbox.deallocate()
    staging.deallocate()
  }

  func update(_ change: (inout MusicControl) -> Void) {
    os_unfair_lock_lock(lock)
    change(&control)
    os_unfair_lock_unlock(lock)
  }

  // Beats rendered since the last drain, oldest first.
  func drain() -> [MetronomeBeat] {
    os_unfair_lock_lock(lock)
    let beats = Array(UnsafeBufferPointer(start: mailbox, count: mailboxCount))
    mailboxCount = 0
    os_unfair_lock_unlock(lock)
    return beats
  }

  // Runs on the audio render thread: it never blocks and never allocates.
  // Returns true when the buffer is pure silence.
  @discardableResult
  func render(_ out: UnsafeMutablePointer<Float>, frames: Int, hostTime: Double?) -> Bool {
    out.update(repeating: 0, count: frames)
    if os_unfair_lock_trylock(lock) {
      let current = control
      os_unfair_lock_unlock(lock)
      metronome.apply(current)
      drone.apply(on: current.droneOn, frequency: current.droneFrequency, volume: current.droneVolume)
      clickTarget = MusicVolume.gain(current.clickVolume)
    }
    let time = hostTime ?? nextHostTime
    nextHostTime = time + Double(frames) / sampleRate

    let silent = metronome.isSilent && drone.isSilent
    metronome.render(into: out, frames: frames, hostTime: time) { stage($0) }
    if !silent {
      // Only clicks are in the buffer yet, so the click volume touches nothing else.
      MusicVolume.ramp(out, count: frames, gain: &clickGain, target: clickTarget, step: gainStep)
      drone.render(into: out, frames: frames)
      softClip(out, frames: frames)
    } else {
      clickGain = clickTarget
    }
    publishStaged()
    return silent
  }

  func render(_ out: UnsafeMutablePointer<Float>, frames: Int, hostTicks: UInt64?) -> Bool {
    render(out, frames: frames, hostTime: hostTicks.map { Double($0) * secondsPerTick })
  }

  func makeSourceNode(format: AVAudioFormat) -> AVAudioSourceNode {
    AVAudioSourceNode(format: format) { [self] isSilence, timestamp, frameCount, bufferList in
      let buffers = UnsafeMutableAudioBufferListPointer(bufferList)
      guard let first = buffers.first, let data = first.mData?.assumingMemoryBound(to: Float.self) else { return noErr }
      let stamp = timestamp.pointee
      let ticks = stamp.mFlags.contains(.hostTimeValid) ? stamp.mHostTime : nil
      let silent = self.render(data, frames: Int(frameCount), hostTicks: ticks)
      for index in 1..<max(1, buffers.count) {
        buffers[index].mData?.copyMemory(from: data, byteCount: Int(frameCount) * MemoryLayout<Float>.size)
      }
      isSilence.pointee = ObjCBool(silent)
      return noErr
    }
  }

  private func stage(_ beat: MetronomeBeat) {
    guard stagedCount < MusicRenderer.stagingCapacity else { return }
    staging[stagedCount] = beat
    stagedCount += 1
  }

  // If the clock is draining right now, the beats wait for the next render cycle.
  private func publishStaged() {
    guard stagedCount > 0, os_unfair_lock_trylock(lock) else { return }
    let count = min(stagedCount, MusicRenderer.mailboxCapacity - mailboxCount)
    (mailbox + mailboxCount).update(from: staging, count: count)
    mailboxCount += count
    os_unfair_lock_unlock(lock)
    stagedCount = 0
  }

  private func softClip(_ out: UnsafeMutablePointer<Float>, frames: Int) {
    let knee = MusicRenderer.knee, room = 1 - MusicRenderer.knee
    for index in 0..<frames {
      let value = out[index]
      let size = abs(value)
      if size > knee { out[index] = copysign(knee + room * tanh((size - knee) / room), value) }
    }
  }
}
