import AVFAudio
import Foundation

let sampleRate = 48_000.0
let format = AVAudioFormat(
  commonFormat: .pcmFormatFloat32,
  sampleRate: sampleRate,
  channels: 1,
  interleaved: false
)!

// Drives the exact render code the audio thread runs, in the 1,024-frame cycles iOS uses.
final class Session {
  let renderer = MusicRenderer(sampleRate: sampleRate)
  var audio: [Float] = []
  // Every beat handed to the clock, decided up to the lookahead before it sounds.
  var published: [MetronomeBeat] = []
  // The first frame of the render cycle that published each beat.
  var publishedAt: [Int] = []
  // The pulses rendered so far.
  var beats: [MetronomeBeat] { published.filter { Int($0.frame) < audio.count } }
  var run: UInt32 = 0

  func start(_ settings: MetronomeSettings, countIn: Int = 0, trainer: TrainerSettings = TrainerSettings()) {
    run += 1
    let run = self.run
    renderer.update {
      $0.metronome = settings
      $0.run = run
      $0.playing = true
      $0.countInBars = countIn
      $0.trainer = trainer
    }
  }

  func edit(_ change: (inout MusicControl) -> Void) { renderer.update(change) }

  // As `setTempo` does: every call applies, even a value equal to the last one sent.
  func tempo(_ bpm: Int) {
    edit {
      $0.metronome.bpm = bpm
      $0.tempoEdits &+= 1
    }
  }

  func render(seconds: Double, chunk: Int = 1024) { render(frames: Int(seconds * sampleRate), chunk: chunk) }

  func render(frames: Int, chunk: Int = 1024) {
    var left = frames
    var buffer = [Float](repeating: 0, count: chunk)
    while left > 0 {
      let count = min(chunk, left)
      buffer.withUnsafeMutableBufferPointer { _ = renderer.render($0.baseAddress!, frames: count, hostTime: nil) }
      let drained = renderer.drain()
      publishedAt += Array(repeating: audio.count, count: drained.count)
      audio += buffer[..<count]
      published += drained
      left -= count
    }
  }

  // Peak of each pulse; a muted one skips the 3 ms fade of the click before it.
  func peaks() -> [Float] {
    beats.indices.map { index in
      let start = Int(beats[index].frame) + (beats[index].pulse.muted ? 145 : 0)
      let end = index + 1 < beats.count ? Int(beats[index + 1].frame) : audio.count
      return start < end ? audio[start..<end].reduce(0) { max($0, abs($1)) } : 0
    }
  }
}

func settings(bpm: Int = 120, accents: [Int] = [3, 2, 2, 2], clickRate: Int = 1, barsOn: Int = 0, barsOff: Int = 0, voice: MetronomeVoice = .wood) -> MetronomeSettings {
  var value = MetronomeSettings()
  value.bpm = bpm
  value.setAccents(accents)
  value.clickRate = clickRate
  value.barsOn = barsOn
  value.barsOff = barsOff
  value.voice = MetronomeVoice.allCases.firstIndex(of: voice)!
  return value
}

func play(_ value: MetronomeSettings, seconds: Double) -> Session {
  let session = Session()
  session.start(value)
  session.render(seconds: seconds)
  return session
}

// Renderer beats must match the reference model pulse for pulse.
func matchesModel(_ session: Session, _ pattern: MetronomeClickPattern, first: Int64) {
  for (index, beat) in session.beats.enumerated() {
    precondition(beat.pulse == pattern.pulse(at: index), "Pulse \(index): \(beat.pulse) expected \(pattern.pulse(at: index))")
    precondition(beat.frame == first + Int64(index * pattern.intervalFrames), "Pulse \(index) is off the grid")
    precondition(abs(beat.time - Double(beat.frame) / sampleRate) < 1e-9, "Beat time must follow the render clock")
    precondition(beat.interval == pattern.intervalSeconds)
    precondition(beat.gapActive == pattern.gapEnabled)
    precondition(beat.gapRest == pattern.isSilentBar(beat.pulse.bar))
    precondition(beat.gapBarsLeft == pattern.gapBarsLeft(beat.pulse.bar))
  }
}
let lead = Int64(MetronomeGenerator.startLead * sampleRate)

// Every voice: safe peaks, audible for every accent, beats louder than subdivisions, no edge clicks.
for voice in [MetronomeVoice.wood, .click, .beep] {
  let sounds = MetronomeSounds(voice: voice, sampleRate: sampleRate)
  let all = [sounds.accent, sounds.normal, sounds.soft, sounds.subdivision]
  let peaks = all.map { $0.reduce(0) { max($0, abs($1)) } }
  precondition(peaks.allSatisfy { $0 <= 0.95 && $0 > 0.2 }, "\(voice) peaks \(peaks)")
  precondition(peaks[0] > peaks[1] && peaks[1] > peaks[2] && peaks[2] > peaks[3], "\(voice) strengths must step down \(peaks)")
  let loudness = all.map { sqrt($0.reduce(0) { $0 + Double($1 * $1) } / Double($0.count)) }
  precondition(zip(loudness, loudness.dropFirst()).allSatisfy { $0 > $1 * 1.15 }, "\(voice) loudness must step down \(loudness)")
  precondition(all.allSatisfy { abs($0.first!) < 0.01 && abs($0.last!) < 0.001 }, "\(voice) must start and end at silence")
  for (index, accent) in [1, 2, 3].enumerated() {
    let pulse = MetronomePulse(beat: 1, phase: 1, phaseCount: 1, bar: 0, accent: accent, muted: false)
    precondition(sounds.samples(for: pulse) == all[2 - index], "\(voice) accent \(accent) uses the wrong click")
  }
  let duration = Double(sounds.accent.count) / sampleRate
  switch voice {
  case .click: precondition(duration >= 0.006 && duration <= 0.01, "Click should be a short tick")
  case .wood: precondition(duration <= 0.15)
  case .beep: precondition(duration <= 0.03)
  }
}

// Accents: mute is silent, soft < normal < strong, in every voice.
for voice in [MetronomeVoice.wood, .click, .beep] {
  let session = play(settings(accents: [3, 0, 1, 2], voice: voice), seconds: 2.1)
  precondition(session.beats.count == 5 && session.beats[0].frame == lead, "\(voice) beats \(session.beats.count)")
  let peaks = session.peaks()
  precondition(peaks[1] == 0, "A muted beat must be silent")
  precondition(peaks[0] > peaks[3] && peaks[3] > peaks[2] && peaks[2] > 0.2, "\(voice) accent peaks \(peaks)")
  precondition(session.beats[1].pulse.muted && !session.beats[2].pulse.muted)
}

// Six accents make a six-beat bar.
let sixEight = MetronomeClickPattern(sampleRate: sampleRate, bpm: 90, accents: [3, 1, 1, 2, 1, 1], clickRate: 1)
precondition(sixEight.pulsesPerBar == 6 && sixEight.beatsPerBar == 6)
precondition((0..<12).map { sixEight.pulse(at: $0).beat } == [1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6])
precondition((0..<12).map { sixEight.pulse(at: $0).bar } == [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1])
let sixEightPlayed = play(settings(bpm: 90, accents: [3, 1, 1, 2, 1, 1]), seconds: 8)
precondition(sixEightPlayed.beats.count == 12)
matchesModel(sixEightPlayed, sixEight, first: lead)
precondition(sixEightPlayed.peaks().allSatisfy { $0 > 0.2 })
let resumed = MetronomeClickPattern(
  sampleRate: sampleRate, bpm: 90, accents: [3, 1, 1, 2, 1, 1], clickRate: 1,
  start: MetronomePosition(bar: 7, pulseInBar: 4)
)
precondition(resumed.pulse(at: 0) == MetronomePulse(beat: 5, phase: 1, phaseCount: 1, bar: 7, accent: 1, muted: false))
precondition(resumed.pulse(at: 2).beat == 1 && resumed.pulse(at: 2).bar == 8)
precondition(resumed.position(afterPulses: 3) == MetronomePosition(bar: 8, pulseInBar: 1))
let shrunk = MetronomeClickPattern(
  sampleRate: sampleRate, bpm: 90, accents: [3, 2, 2], clickRate: 1,
  start: MetronomePosition(bar: 2, pulseInBar: 4)
)
precondition(shrunk.pulse(at: 0).beat == 1 && shrunk.pulse(at: 0).bar == 3)

// Triplets: three pulses per beat, subdivisions quieter than every beat.
let triplets = MetronomeClickPattern(sampleRate: sampleRate, bpm: 100, accents: [3, 2, 1], clickRate: 3)
precondition(triplets.pulsesPerBar == 9 && triplets.pulse(at: 0).phaseCount == 3)
precondition((0..<9).map { triplets.pulse(at: $0).phase } == [1, 2, 3, 1, 2, 3, 1, 2, 3])
precondition(abs(triplets.intervalSeconds - 0.2) < 0.0001)
for voice in [MetronomeVoice.wood, .click, .beep] {
  let session = play(settings(bpm: 100, accents: [3, 2, 1], clickRate: 3, voice: voice), seconds: 1.8)
  precondition(session.beats.count == 9)
  matchesModel(session, triplets, first: lead)
  let peaks = session.peaks()
  precondition(peaks.allSatisfy { $0 > 0.2 })
  precondition([1, 2, 4, 5, 7, 8].map { peaks[$0] }.allSatisfy { $0 < peaks[6] }, "\(voice) subdivisions must sit under the soft beat")
}
// A muted beat silences its subdivisions too.
let mutedTriplet = play(settings(bpm: 100, accents: [3, 0], clickRate: 3), seconds: 1.2)
precondition(mutedTriplet.peaks()[3..<6].allSatisfy { $0 == 0 })
for rate in [0.25, 0.5, 5, 2.5, -1] { precondition(MetronomeClickPattern.normalizedClickRate(rate) == 1) }
precondition(MetronomeClickPattern.normalizedAccents([]) == [3, 2, 2, 2])
precondition(MetronomeClickPattern.normalizedAccents(Array(repeating: 9, count: 40)) == Array(repeating: 3, count: 32))
var everyAccent = MetronomeSettings()
everyAccent.setAccents((0..<32).map { $0 % 4 })
precondition(everyAccent.beats == 32 && (0..<32).allSatisfy { everyAccent.accent(ofBeat: $0) == $0 % 4 })

// Gap trainer: two bars on, one silent bar, with beat positions and the phase counted natively.
let gap = MetronomeClickPattern(sampleRate: sampleRate, bpm: 120, accents: [3, 2, 2, 2], clickRate: 2, barsOn: 2, barsOff: 1)
precondition(gap.gapEnabled && gap.barsPerCycle == 3 && gap.pulseCount == 24)
let gapPlayed = play(settings(bpm: 120, clickRate: 2, barsOn: 2, barsOff: 1), seconds: 12)
precondition(gapPlayed.beats.count == 48)
matchesModel(gapPlayed, gap, first: lead)
let gapPeaks = gapPlayed.peaks()
precondition(gapPeaks[0..<16].allSatisfy { $0 > 0.2 }, "Clicking bars must sound")
precondition(gapPeaks[16..<24].allSatisfy { $0 == 0 }, "The gap bar must be silent")
precondition(gapPeaks[24..<40].allSatisfy { $0 > 0.2 } && gapPeaks[40..<48].allSatisfy { $0 == 0 }, "The cycle repeats")
let downbeats = gapPlayed.beats.filter { $0.pulse.phase == 1 && $0.pulse.beat == 1 }
precondition(downbeats.map { $0.gapBarsLeft } == [2, 1, 1, 2, 1, 1])
precondition(downbeats.map { $0.gapRest } == [false, false, true, false, false, true])
precondition(gapPlayed.beats.allSatisfy { $0.gapActive })
// The gap counts from the bar it was enabled on.
let shifted = MetronomeClickPattern(sampleRate: sampleRate, bpm: 120, accents: [2], clickRate: 1, barsOn: 1, barsOff: 2, gapOrigin: 5)
precondition([5, 6, 7, 8].map(shifted.isSilentBar) == [false, true, true, false])
precondition([5, 6, 7, 8].map(shifted.gapBarsLeft) == [1, 2, 1, 1])
precondition(!shifted.isSilentBar(2) && shifted.isSilentBar(3))
// A disabled gap clicks every bar and says so.
let disabled = MetronomeClickPattern(sampleRate: sampleRate, bpm: 120, accents: [2], clickRate: 1, barsOn: 0, barsOff: 2)
precondition(!disabled.gapEnabled && disabled.gapBarsLeft(0) == 0)
// No cycle is too long: 32 + 32 bars of 32 beats at 30 BPM is 68 minutes and still runs.
let huge = MetronomeClickPattern(sampleRate: sampleRate, bpm: 30, accents: Array(repeating: 2, count: 32), clickRate: 1, barsOn: 32, barsOff: 32)
precondition(huge.gapEnabled && huge.gapBarsLeft(0) == 32 && huge.isSilentBar(32) && !huge.isSilentBar(64))
precondition(MetronomeClickPattern.maximumSeconds >= 1e9)
let hugePlayed = play(settings(bpm: 30, accents: Array(repeating: 2, count: 32), barsOn: 32, barsOff: 32), seconds: 3)
precondition(hugePlayed.beats.allSatisfy { $0.gapActive && !$0.gapRest && $0.gapBarsLeft == 32 && !$0.pulse.muted })

// Live edits land on the next pulse that has not sounded.
let edits = Session()
edits.start(settings(bpm: 120, accents: [3, 2, 2, 2]))
edits.render(seconds: 0.8)  // beats 1 and 2 of bar 0 have played
edits.edit { $0.metronome.barsOn = 1; $0.metronome.barsOff = 1; $0.gapRestarts &+= 1 }
edits.render(seconds: 4.8)
precondition(edits.beats.map { $0.pulse.bar } == [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2])
// The bar being played becomes the first clicking bar, the next one rests.
precondition(edits.beats.map { $0.gapRest } == [false, false, false, false, true, true, true, true, false, false, false, false])
precondition(edits.beats[2].gapBarsLeft == 1 && edits.beats[4].gapBarsLeft == 1)
precondition(!edits.beats[1].gapActive && edits.beats[2].gapActive)
// A new beat count starts the next pulse on beat 1 of the next bar.
let recount = Session()
recount.start(settings(bpm: 120, accents: [3, 2, 2, 2]))
recount.render(seconds: 0.8)
recount.edit { $0.metronome.setAccents([3, 2, 2]); $0.barRestarts &+= 1 }
recount.render(seconds: 1)
precondition(recount.beats.map { $0.pulse.beat } == [1, 2, 1, 2])
precondition(recount.beats.map { $0.pulse.bar } == [0, 0, 1, 1])
precondition(recount.beats[2].frame - recount.beats[1].frame == 24_000, "A bar restart keeps the pulse grid")
// A sound change switches voice on the next click without moving it.
let resound = Session()
resound.start(settings(bpm: 120, voice: .wood))
resound.render(seconds: 0.3)
resound.edit { $0.metronome.voice = MetronomeVoice.allCases.firstIndex(of: .beep)! }
resound.render(seconds: 0.5)
let beepStart = Int(resound.beats[1].frame)
let beep = MetronomeSounds(voice: .beep, sampleRate: sampleRate).normal
precondition(zip(resound.audio[(beepStart + 200)..<(beepStart + beep.count)], beep[200...]).allSatisfy { abs($0 - $1) < 1e-6 }, "The new voice must play")

// Dragging the tempo: 30 edits 30 ms apart never leave a hole, and no click is cut off.
// Every click must start at its first sample and end only by running out or by the 3 ms fade.
func expectedAudio(_ session: Session, voice: MetronomeVoice = .wood) -> [Float] {
  let sounds = MetronomeSounds(voice: voice, sampleRate: sampleRate)
  let fade = Int(sampleRate * MetronomeGenerator.fadeSeconds)
  var expected = [Float](repeating: 0, count: session.audio.count)
  for (index, beat) in session.beats.enumerated() {
    guard let click = sounds.samples(for: beat.pulse) else { continue }
    let start = Int(beat.frame)
    let cut = index + 1 < session.beats.count ? Int(session.beats[index + 1].frame) - start : click.count
    for frame in 0..<min(click.count, cut + fade) where start + frame < expected.count {
      let gain = frame < cut ? Float(1) : Float(fade - (frame - cut)) / Float(fade)
      expected[start + frame] += click[frame] * gain
    }
  }
  return expected
}
let lookahead = Int(MetronomeGenerator.lookahead * sampleRate)
func pulseSeconds(_ bpm: Int, _ clickRate: Int) -> Double {
  MetronomeClickPattern(sampleRate: sampleRate, bpm: bpm, accents: [2], clickRate: clickRate).intervalSeconds
}
// Each edit with the frame it takes effect from: everything before the lookahead is decided.
func drag(from: Int, to: Int, clickRate: Int, jitter: Bool = false) -> (session: Session, edits: [(frame: Int, bpm: Int)]) {
  let session = Session()
  session.start(settings(bpm: from, clickRate: clickRate))
  session.render(seconds: 0.5)
  var seed: UInt64 = 7
  var edits: [(frame: Int, bpm: Int)] = []
  for step in 1...30 {
    var bpm = from + (to - from) * step / 30
    if jitter {
      seed = seed &* 6_364_136_223_846_793_005 &+ 1
      bpm += Int(seed >> 60) - 8
    }
    let next = MetronomeClickPattern.normalizedBPM(bpm)
    session.tempo(next)
    edits.append((session.audio.count + lookahead, next))
    // Render the next 30 ms in device-sized cycles, as the audio thread would.
    session.render(frames: 1_440, chunk: 480)
  }
  session.render(seconds: 1)
  return (session, edits)
}
for (from, to, rate, jitter) in [(60, 240, 1, false), (240, 60, 1, false), (60, 300, 4, false), (300, 30, 2, false), (120, 140, 4, true)] {
  let (session, edits) = drag(from: from, to: to, clickRate: rate, jitter: jitter)
  let beats = session.beats
  precondition(beats.count >= 6, "\(from)->\(to): only \(beats.count) pulses")
  // Phase-preserving: an interval is a blend of the tempos in effect while it ran, so it is
  // never shorter or longer than all of them.
  for (previous, beat) in zip(beats, beats.dropFirst()) {
    let gap = Double(beat.frame - previous.frame) / sampleRate
    let during = edits.filter { $0.frame > previous.frame && $0.frame <= beat.frame }.map { pulseSeconds($0.bpm, rate) }
    let candidates = [previous.interval] + during
    precondition(gap >= 0.9 * candidates.min()!, "\(from)->\(to): \(gap) s interval, shorter than every tempo \(candidates)")
    precondition(gap <= 1.1 * candidates.max()!, "\(from)->\(to): \(gap) s interval, longer than every tempo \(candidates)")
  }
  precondition(beats.last!.interval == MetronomeClickPattern(sampleRate: sampleRate, bpm: to, accents: [2], clickRate: rate).intervalSeconds || jitter)
  // Above the soft-clip knee the accent is rounded off on purpose.
  let mismatch = zip(session.audio, expectedAudio(session)).reduce(Float(0)) { abs($1.1) > MusicRenderer.knee ? $0 : max($0, abs($1.0 - $1.1)) }
  precondition(mismatch < 1e-5, "\(from)->\(to): a click was cut off or misplaced (\(mismatch))")
  precondition(session.audio.allSatisfy { $0.isFinite && abs($0) <= 0.95 })
}

// One tempo edit, exactly: the share of the old interval already played is kept and the rest
// follows at the new tempo, from the first frame not yet decided.
func singleEdit(from: Int, to: Int, afterFrames: Int) -> (session: Session, edit: Int) {
  let session = Session()
  session.start(settings(bpm: from))
  session.render(frames: afterFrames)
  let edit = session.audio.count + lookahead
  session.tempo(to)
  session.render(seconds: 3)
  return (session, edit)
}
for (from, to, after) in [(120, 60, 30_720), (60, 120, 20_480), (120, 240, 15_360), (240, 120, 7_168)] {
  let (session, edit) = singleEdit(from: from, to: to, afterFrames: after)
  let old = Int64(pulseSeconds(from, 1) * sampleRate), new = Int64(pulseSeconds(to, 1) * sampleRate)
  let index = session.beats.firstIndex { $0.frame >= edit }!
  let last = session.beats[index - 1].frame, planned = last + old
  let expected = Int64(edit) + Int64((Double(planned - Int64(edit)) / Double(old) * Double(new)).rounded())
  precondition(session.beats[index].frame == expected, "\(from)->\(to): next pulse at \(session.beats[index].frame), expected \(expected)")
  let gap = session.beats[index].frame - last
  precondition(gap >= min(old, new) && gap <= max(old, new), "\(from)->\(to): a \(gap)-frame interval at the edit")
  precondition(session.beats[(index + 1)...].enumerated().allSatisfy { $0.element.frame == expected + Int64($0.offset + 1) * new })
  precondition(session.beats[index - 1].interval == Double(old) / sampleRate && session.beats[index].interval == Double(new) / sampleRate)
  precondition(session.beats.map { $0.pulse.beat } == (0..<session.beats.count).map { $0 % 4 + 1 }, "A tempo edit keeps the count")
}
// Beats published to the clock are decided the lookahead before they sound, and no earlier;
// the first one as soon as playback starts.
let ahead = play(settings(bpm: 300, clickRate: 4), seconds: 2)
let leads = zip(ahead.published, ahead.publishedAt).map { Int($0.frame) - $1 }
precondition(ahead.published.count > ahead.beats.count && leads[0] == Int(lead) && ahead.publishedAt[0] == 0)
precondition(leads.dropFirst().allSatisfy { $0 >= lookahead && $0 <= lookahead + 1024 }, "\(leads)")

// A new subdivision mid-bar keeps every beat line; downbeats stay exactly one bar apart.
// `editAt` is the first frame the edit can change: pulses before it are already decided.
func resubdivide(from: Int, to: Int, editAt: Int) -> Session {
  let session = Session()
  session.start(settings(bpm: 60, clickRate: from))
  session.render(frames: editAt - lookahead)
  session.edit { $0.metronome.clickRate = to }
  session.render(seconds: 9)
  return session
}
let beatFrames: Int64 = 48_000
func positions(_ session: Session) -> [String] { session.beats.map { "\($0.pulse.bar).\($0.pulse.beat).\($0.pulse.phase)" } }
for (from, to, editAt, expected) in [
  // Just before halfway through beat 2: the new eighth on beat 2's "and" is still ahead.
  (1, 2, 74_080, [(2_400, "0.1.1"), (50_400, "0.2.1"), (74_400, "0.2.2"), (98_400, "0.3.1"), (122_400, "0.3.2")]),
  // Already past it: the next pulse is beat 3.
  (1, 2, 76_128, [(2_400, "0.1.1"), (50_400, "0.2.1"), (98_400, "0.3.1"), (122_400, "0.3.2")]),
  (4, 3, 63_840, [(50_400, "0.2.1"), (62_400, "0.2.2"), (66_400, "0.2.2"), (82_400, "0.2.3"), (98_400, "0.3.1"), (114_400, "0.3.2")]),
  // The "and" of beat 2 was not decided yet, so quarters resume on beat 3.
  (2, 1, 63_840, [(50_400, "0.2.1"), (98_400, "0.3.1"), (146_400, "0.4.1")]),
  (2, 1, 76_128, [(50_400, "0.2.1"), (74_400, "0.2.2"), (98_400, "0.3.1")]),
  // Halfway through beat 4, while the next pulse would be bar 1's downbeat.
  (1, 2, 166_240, [(146_400, "0.4.1"), (170_400, "0.4.2"), (194_400, "1.1.1"), (218_400, "1.1.2")]),
] as [(Int, Int, Int, [(Int64, String)])] {
  let session = resubdivide(from: from, to: to, editAt: editAt)
  let labels = Dictionary(uniqueKeysWithValues: zip(session.beats.map { $0.frame }, positions(session)))
  for (frame, label) in expected {
    precondition(labels[frame] == label, "\(from)->\(to) from \(editAt): \(labels[frame] ?? "nothing") at \(frame), expected \(label)")
  }
  let frames = session.beats.map { $0.frame }
  precondition(zip(frames, frames.dropFirst()).allSatisfy { $0 < $1 }, "Pulses must stay in order")
  let lines = session.beats.filter { $0.pulse.phase == 1 }
  precondition(lines.enumerated().allSatisfy { $0.element.frame == lead + Int64($0.offset) * beatFrames }, "\(from)->\(to): a beat line moved")
  precondition(lines.enumerated().allSatisfy { $0.element.pulse.beat == $0.offset % 4 + 1 && $0.element.pulse.bar == $0.offset / 4 })
  let bars = session.beats.filter { $0.pulse.phase == 1 && $0.pulse.beat == 1 }.map { $0.frame }
  precondition(bars.count >= 2 && zip(bars, bars.dropFirst()).allSatisfy { $1 - $0 == 4 * beatFrames }, "\(from)->\(to): downbeats \(bars)")
  precondition(session.beats.last!.pulse.phaseCount == to && session.beats.last!.interval == Double(beatFrames / Int64(to)) / sampleRate)
}

// Count-in: two full bars that always click, accented on 1, then bar 0 with mutes and the gap.
let counted = Session()
counted.start(settings(bpm: 120, accents: [3, 0, 1, 2], clickRate: 2, barsOn: 1, barsOff: 1), countIn: 2)
counted.render(seconds: 10)
precondition(counted.beats.count == 40)
let countBeats = Array(counted.beats[..<16]), realBeats = Array(counted.beats[16...])
precondition(countBeats.map { $0.countIn } == Array(repeating: 2, count: 8) + Array(repeating: 1, count: 8))
precondition(countBeats.map { $0.pulse.bar } == Array(repeating: -2, count: 8) + Array(repeating: -1, count: 8))
precondition(countBeats.allSatisfy { !$0.pulse.muted && !$0.gapActive && !$0.gapRest && $0.gapBarsLeft == 0 })
precondition(countBeats.filter { $0.pulse.phase == 1 }.map { $0.pulse.accent } == [3, 2, 1, 2, 3, 2, 1, 2], "Count-in accents")
let countPeaks = counted.peaks()
precondition(countPeaks[..<16].allSatisfy { $0 > 0.2 } && countPeaks[0] > countPeaks[4] && countPeaks[8] > countPeaks[12], "Count-in must click, 1 loudest")
precondition(realBeats.allSatisfy { $0.countIn == 0 } && realBeats.map { $0.pulse.bar } == [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2])
precondition(realBeats[0].pulse.beat == 1 && realBeats[0].pulse.phase == 1)
precondition(realBeats.allSatisfy { $0.gapActive } && realBeats[0].gapBarsLeft == 1)
precondition(realBeats.map { $0.pulse.muted } == [false, false, true, true, false, false, false, false] + Array(repeating: true, count: 8) + [false, false, true, true, false, false, false, false])
precondition(zip(counted.beats, counted.beats.dropFirst()).allSatisfy { $1.frame - $0.frame == 12_000 }, "Count-in keeps the grid")
// A count-in at the edit: a gap switched on during the count-in still starts on bar 0.
let countGap = Session()
countGap.start(settings(bpm: 120, accents: [2, 2]), countIn: 1)
countGap.render(seconds: 0.3)
countGap.edit { $0.metronome.barsOn = 1; $0.metronome.barsOff = 1; $0.gapRestarts &+= 1 }
countGap.render(seconds: 3)
precondition(countGap.beats.map { $0.pulse.bar } == [-1, -1, 0, 0, 1, 1, 2])
precondition(countGap.beats.map { $0.pulse.muted } == [false, false, false, false, true, true, false])

// Speed trainer: +5 BPM every 2 bars toward 112, on the downbeat exactly, after a count-in.
func trainerSession(bpm: Int, countIn: Int, trainer: TrainerSettings, seconds: Double) -> Session {
  let session = Session()
  session.start(settings(bpm: bpm), countIn: countIn, trainer: trainer)
  session.render(seconds: seconds)
  return session
}
let climb = TrainerSettings(enabled: true, step: 5, everyBars: 2, target: 112)
let trained = trainerSession(bpm: 100, countIn: 1, trainer: climb, seconds: 24)
let trainedBars = trained.beats.filter { $0.pulse.beat == 1 }
precondition(trainedBars.map { $0.pulse.bar }.prefix(10) == [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8])
precondition(trainedBars.map { $0.bpm }.prefix(10) == [100, 100, 100, 105, 105, 110, 110, 112, 112, 112], "\(trainedBars.map { $0.bpm })")
precondition(trainedBars.map { $0.trainerStep }.prefix(10) == [false, false, false, true, false, true, false, true, false, false])
precondition(trained.beats.filter { $0.trainerStep }.allSatisfy { $0.pulse.beat == 1 && $0.pulse.phase == 1 })
for (index, beat) in trained.beats.enumerated().dropFirst() where beat.trainerStep {
  let before = trained.beats[index - 1], after = trained.beats[index + 1]
  precondition(beat.frame - before.frame == Int64(before.interval * sampleRate), "The step must not move its downbeat")
  precondition(after.frame - beat.frame == Int64(pulseSeconds(beat.bpm, 1) * sampleRate), "The new tempo starts on the downbeat")
  precondition(beat.interval == pulseSeconds(beat.bpm, 1))
}
precondition(trained.beats.allSatisfy { $0.bpm <= 112 })
// The countdown to the next step: bars left, this one included, the same on every beat of a bar,
// and 0 once the target is reached.
precondition(trainedBars.map { $0.barsToStep }.prefix(10) == [3, 2, 1, 2, 1, 2, 1, 0, 0, 0], "\(trainedBars.map { $0.barsToStep })")
precondition(trained.beats.allSatisfy { beat in beat.barsToStep == trainedBars.first { $0.pulse.bar == beat.pulse.bar }!.barsToStep })
precondition(trained.beats.filter { $0.trainerStep }.allSatisfy { $0.bpm == 112 || $0.barsToStep == 2 })
// Downward too, and never past the target.
let descend = trainerSession(bpm: 100, countIn: 0, trainer: TrainerSettings(enabled: true, step: 7, everyBars: 1, target: 88), seconds: 14)
precondition(descend.beats.filter { $0.pulse.beat == 1 }.map { $0.bpm }.prefix(5) == [100, 93, 88, 88, 88])
// A tempo set from JS sticks, even to the value the trainer moved away from, and the trainer
// carries on from it.
let steered = Session()
steered.start(settings(bpm: 100), trainer: climb)
steered.render(seconds: 5.4)  // bar 2 began at 105 BPM
precondition(steered.beats.last!.bpm == 105 && steered.beats.last!.pulse.bar == 2)
steered.tempo(100)
steered.edit { $0.metronome.voice = 1 }  // an unrelated edit must not undo the trainer's tempo
steered.render(seconds: 7)
let steeredBars = steered.beats.filter { $0.pulse.beat == 1 }
// The tempo picked in bar 2 restarts the count from bar 3, so the next step is two bars later.
precondition(steeredBars.map { $0.bpm }.prefix(6) == [100, 100, 105, 100, 100, 105], "\(steeredBars.map { $0.bpm })")
precondition(steeredBars.map { $0.barsToStep }.prefix(6) == [2, 1, 2, 2, 1, 2], "\(steeredBars.map { $0.barsToStep })")
precondition(steered.beats.filter { $0.pulse.bar == 2 }.map { $0.barsToStep } == [2, 2, 3, 3], "The countdown restarts at the edit")
// JS echoing the tempo the trainer just stepped to is not a new pick: the count carries on.
let echoed = Session()
echoed.start(settings(bpm: 100), trainer: climb)
echoed.render(seconds: 5.4)
echoed.tempo(105)
echoed.render(seconds: 7)
let echoedBars = echoed.beats.filter { $0.pulse.beat == 1 }
precondition(echoedBars.map { $0.bpm }.prefix(6) == [100, 100, 105, 105, 110, 110], "\(echoedBars.map { $0.bpm })")
precondition(echoedBars.map { $0.barsToStep }.prefix(6) == [2, 1, 2, 1, 2, 1])
let unrelated = Session()
unrelated.start(settings(bpm: 100), trainer: climb)
unrelated.render(seconds: 5.4)
unrelated.edit { $0.metronome.voice = 1 }
unrelated.render(seconds: 1)
precondition(unrelated.beats.last!.bpm == 105, "Only a tempo edit sets the tempo")
// Switched on mid-play, the trainer counts from the next bar line.
let lateTrainer = Session()
lateTrainer.start(settings(bpm: 120))
lateTrainer.render(seconds: 2.3)  // in bar 1
lateTrainer.edit { $0.trainer = TrainerSettings(enabled: true, step: 10, everyBars: 2, target: 200) }
lateTrainer.render(seconds: 8)
let lateBars = lateTrainer.beats.filter { $0.pulse.beat == 1 }
precondition(lateBars.map { $0.bpm }.prefix(6) == [120, 120, 120, 120, 130, 130], "\(lateBars.map { $0.bpm })")
precondition(lateBars.map { $0.barsToStep }.prefix(6) == [0, 0, 2, 1, 2, 1], "\(lateBars.map { $0.barsToStep })")
// A new step length restarts the count from the next bar line too.
let regrouped = Session()
regrouped.start(settings(bpm: 120), trainer: TrainerSettings(enabled: true, step: 10, everyBars: 4, target: 200))
regrouped.render(seconds: 2.3)  // in bar 1
regrouped.edit { $0.trainer.everyBars = 2 }
regrouped.render(seconds: 8)
let regroupedBars = regrouped.beats.filter { $0.pulse.beat == 1 }
precondition(regroupedBars.map { $0.bpm }.prefix(6) == [120, 120, 120, 120, 130, 130], "\(regroupedBars.map { $0.bpm })")
precondition(regroupedBars.map { $0.barsToStep }.prefix(6) == [4, 3, 2, 1, 2, 1], "\(regroupedBars.map { $0.barsToStep })")
// With the trainer off, or no step, there is nothing to count down.
precondition(lateTrainer.beats.filter { $0.pulse.bar < 1 }.allSatisfy { $0.barsToStep == 0 })
let still = trainerSession(bpm: 100, countIn: 0, trainer: TrainerSettings(enabled: true, step: 0, everyBars: 2, target: 140), seconds: 3)
precondition(still.beats.allSatisfy { $0.barsToStep == 0 })

// Stop lets the ringing click ease out; a restart begins again on bar 0.
let restart = Session()
restart.start(settings(bpm: 200))
restart.render(seconds: 0.4)
restart.edit { $0.playing = false }
restart.render(seconds: 0.2)
let afterStop = restart.beats.count
precondition(restart.audio.suffix(9_000).allSatisfy { $0 == 0 }, "Stop must silence the click")
restart.start(settings(bpm: 200))
restart.render(seconds: 0.4)
precondition(restart.beats[afterStop].pulse.bar == 0 && restart.beats[afterStop].pulse.beat == 1 && restart.beats[afterStop].run == 2)

// The reference drone: exact pitch, warm harmonics, gentle envelope, never clipping with the click.
func droneSession(_ frequency: Double, volume: Double = 1) -> Session {
  let session = Session()
  session.edit { $0.droneOn = true; $0.droneFrequency = frequency; $0.droneVolume = volume }
  return session
}
// Upward zero crossings: the tone has exactly two per period, one rising.
func measuredFrequency(_ samples: ArraySlice<Float>) -> Double {
  var crossings: [Double] = []
  var previous = samples.first!
  for (index, value) in zip(samples.indices, samples).dropFirst() {
    if previous < 0 && value >= 0 { crossings.append(Double(index - 1) + Double(previous / (previous - value))) }
    previous = value
  }
  return Double(crossings.count - 1) * sampleRate / (crossings.last! - crossings.first!)
}
for hz in [27.5, 110, 233.082, 440, 466.164, 1_046.502, 2_093.005] {
  let session = droneSession(hz)
  session.render(seconds: 2)
  let measured = measuredFrequency(session.audio[9_600...])
  precondition(abs(1200 * log2(measured / hz)) < 0.05, "Drone at \(hz) Hz measured \(measured)")
  let peak = session.audio.reduce(0) { max($0, abs($1)) }
  precondition(peak > 0.43 && peak <= 0.4501, "Drone peak \(peak)")
}
let drone = droneSession(440)
drone.render(seconds: 4.5)
let attackPeak = drone.audio[1_700..<2_200].reduce(0) { max($0, abs($1)) }
precondition(attackPeak > 0.15 && attackPeak < 0.35, "Halfway through the attack, level \(attackPeak)")
precondition(drone.audio[0..<100].allSatisfy { abs($0) < 0.001 }, "The drone must fade in")
// A slow shimmer of about ±3 %, no faster than a few tenths of a hertz.
let blocks = stride(from: 9_600, to: drone.audio.count - 2_400, by: 2_400).map { drone.audio[$0..<($0 + 2_400)].reduce(0) { max($0, abs($1)) } }
let breath = blocks.max()! / blocks.min()!
precondition(breath > 1.04 && breath < 1.08, "Shimmer depth \(breath)")
let droneStep = zip(drone.audio, drone.audio.dropFirst()).reduce(Float(0)) { max($0, abs($1.1 - $1.0)) }
precondition(droneStep < Float(2 * Double.pi * 440 / sampleRate * 0.45 * 2.2), "The drone must be smooth")
// A new note glides for 60 ms, then is exact.
drone.edit { $0.droneFrequency = 523.251 }
drone.render(seconds: 1)
let glideStart = drone.audio.count - 48_000
precondition(abs(1200 * log2(measuredFrequency(drone.audio[(glideStart + 3_000)...]) / 523.251)) < 0.05, "Drone after glide")
let glideStep = zip(drone.audio[glideStart...], drone.audio[(glideStart + 1)...]).reduce(Float(0)) { max($0, abs($1.1 - $1.0)) }
precondition(glideStep < Float(2 * Double.pi * 523.251 / sampleRate * 0.45 * 2.2), "The glide must be smooth")
// Release over 180 ms, then silence.
drone.edit { $0.droneOn = false }
drone.render(seconds: 0.4)
let releaseStart = drone.audio.count - 19_200
precondition(drone.audio[(releaseStart + 8_700)...].allSatisfy { $0 == 0 }, "The drone must be silent after its release")
precondition(drone.audio[(releaseStart + 6_000)..<(releaseStart + 6_600)].contains { abs($0) > 0.05 }, "The release must be gradual")
precondition(DroneVoice.clamp(10) == 25 && DroneVoice.clamp(9_000) == 2_500 && DroneVoice.clamp(.nan) == 440)
// Under a full-strength click the mix stays below full scale.
let together = droneSession(440)
together.start(settings(bpm: 300, accents: [3], clickRate: 4))
together.render(seconds: 3)
precondition(together.audio.allSatisfy { abs($0) < 1 }, "Drone plus click must not clip")
precondition(zip(together.beats, together.peaks()).allSatisfy { $0.pulse.phase > 1 || $1 > 0.9 }, "The click must stand above the drone")

// Volumes: the slider position squared, so 0.5 is a quarter of the amplitude.
precondition(MusicVolume.gain(1) == 1 && MusicVolume.gain(0.5) == 0.25 && MusicVolume.gain(0) == 0)
precondition(MusicVolume.gain(-1) == 0 && MusicVolume.gain(3) == 1 && MusicVolume.gain(.nan) == 1)
// The drone defaults to 0.8, and its volume glides without touching its pitch.
precondition(MusicControl().droneVolume == 0.8 && MusicControl().clickVolume == 1)
let defaultDrone = Session()
defaultDrone.edit { $0.droneOn = true }
defaultDrone.render(seconds: 1)
let defaultPeak = defaultDrone.audio.reduce(0) { max($0, abs($1)) }
precondition(abs(defaultPeak - 0.45 * 0.64) < 0.01, "Default drone peak \(defaultPeak)")
let fadingDrone = droneSession(440)
fadingDrone.render(seconds: 1)
fadingDrone.edit { $0.droneVolume = 0.5 }
fadingDrone.render(seconds: 1)
let fadedPeak = fadingDrone.audio.suffix(24_000).reduce(0) { max($0, abs($1)) }
precondition(abs(fadedPeak - 0.45 * 0.25) < 0.005, "Drone at half volume peaks \(fadedPeak)")
let fadeStep = zip(fadingDrone.audio, fadingDrone.audio.dropFirst()).reduce(Float(0)) { max($0, abs($1.1 - $1.0)) }
precondition(fadeStep < Float(2 * Double.pi * 440 / sampleRate * 0.45 * 2.2), "A drone volume change must be smooth")
precondition(abs(1200 * log2(measuredFrequency(fadingDrone.audio.suffix(24_000)) / 440)) < 0.05)
// Click volume scales the clicks only, from the first click on.
let clickSettings = settings(bpm: 240, accents: [2, 2, 2, 2], clickRate: 4)
let fullClicks = play(clickSettings, seconds: 2)
let quietClicks = Session()
quietClicks.edit { $0.clickVolume = 0.5 }
quietClicks.start(clickSettings)
quietClicks.render(seconds: 2)
precondition(zip(fullClicks.audio, quietClicks.audio).dropFirst(1_000).allSatisfy { abs($0.0 * 0.25 - $0.1) < 1e-5 }, "Clicks at half volume")
precondition(quietClicks.beats.count == fullClicks.beats.count && quietClicks.beats.allSatisfy { !$0.pulse.muted })
// A change mid-click glides over 20 ms from the next render cycle.
let gliding = Session()
gliding.start(clickSettings)
gliding.render(frames: 3_072)
gliding.edit { $0.clickVolume = 0 }
gliding.render(seconds: 1)
let glideFrames = Int(sampleRate * MusicVolume.glide)
precondition(fullClicks.audio[3_072..<3_272].contains { abs($0) > 0.01 }, "The glide test needs a ringing click")
for k in 0..<1_200 {
  let gain = Float(max(0, 1 - Double(k + 1) / Double(glideFrames)))
  precondition(abs(gliding.audio[3_072 + k] - fullClicks.audio[3_072 + k] * gain) < 1e-4, "Click volume glide at \(k)")
}
precondition(gliding.audio[4_300...].allSatisfy { $0 == 0 } && gliding.beats.count > 15, "Volume 0 is silent but keeps time")
// The drone ignores the click volume.
let droneUnderSilentClicks = droneSession(440)
droneUnderSilentClicks.edit { $0.clickVolume = 0 }
droneUnderSilentClicks.start(clickSettings)
droneUnderSilentClicks.render(seconds: 2)
let bareDrone = droneSession(440)
bareDrone.render(seconds: 2)
precondition(zip(bareDrone.audio, droneUnderSilentClicks.audio).dropFirst(1_000).allSatisfy { abs($0.0 - $0.1) < 1e-6 }, "Click volume must leave the drone alone")

// The real AVAudioSourceNode through AVAudioEngine, as on device: 300 BPM sixteenths.
let renderer = MusicRenderer(sampleRate: sampleRate)
var fast = settings(bpm: 300, accents: [3, 2, 2, 2], clickRate: 4)
renderer.update { $0.metronome = fast; $0.run = 1; $0.playing = true }
let engine = AVAudioEngine()
let source = renderer.makeSourceNode(format: format)
engine.attach(source)
engine.connect(source, to: engine.mainMixerNode, format: format)
try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 1024)
try engine.start()

let interval = MetronomeClickPattern(sampleRate: sampleRate, bpm: 300, accents: [3, 2, 2, 2], clickRate: 4).intervalFrames
let measureCount = 100
let totalFrames = Int(lead) + measureCount * 16 * interval
let output = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 1024)!
var energies = [Double](repeating: 0, count: measureCount * 16)
var renderedFrames = 0
var engineBeats: [MetronomeBeat] = []
while renderedFrames < totalFrames {
  let frames = min(1024, totalFrames - renderedFrames)
  guard try engine.renderOffline(AVAudioFrameCount(frames), to: output) == .success else {
    fatalError("AVAudioEngine could not render the metronome")
  }
  engineBeats += renderer.drain()
  let samples = output.floatChannelData![0]
  for frame in 0..<frames where renderedFrames + frame >= Int(lead) {
    let value = Double(samples[frame])
    precondition(value.isFinite && abs(value) <= 0.95, "Click samples must remain safe for playback")
    energies[(renderedFrames + frame - Int(lead)) / interval] += value * value
  }
  renderedFrames += frames
}
// Pulses are reported up to the lookahead ahead of their audio; 1,601 are due by the last frame.
engineBeats = engineBeats.filter { $0.frame <= Int64(totalFrames) }
precondition(engineBeats.count == 1601 && engineBeats.enumerated().allSatisfy { $0.element.frame == lead + Int64($0.offset * interval) })
let rms = energies.map { sqrt($0 / Double(interval)) }
precondition(rms.allSatisfy { $0 >= 0.04 }, "A fast sixteenth-note pulse is too weak or absent")
for measure in 0..<measureCount {
  let first = measure * 16
  precondition(rms[first] > rms[first + 4], "The accented downbeat must stand out")
  precondition(rms[first + 4] > rms[first + 5], "Each new beat must stand out from its subdivisions")
}
print("Metronome audio passed: 3 voices, accents and mutes, 6-beat bars, triplets, unlimited gap bars and native gap state, live edits, click and drone volume glides, 5 phase-preserving tempo drags of 30 edits with no short/long intervals or cut clicks, exact single tempo edits, 70 ms decision lookahead, mid-bar subdivision changes on fixed beat lines, count-in, speed trainer on the bar line with its countdown and restarts, drone pitch/envelope/glide/shimmer, 1,600 pulses at 300 BPM / 16th notes through AVAudioSourceNode")
