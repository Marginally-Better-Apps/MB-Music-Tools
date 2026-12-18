import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';

// 0 = mute, 1 = soft, 2 = normal, 3 = accent.
export type MetronomeAccent = 0 | 1 | 2 | 3;
// Pulses per beat: quarters, eighths, triplets, sixteenths.
export type MetronomeClickRate = 1 | 2 | 3 | 4;
export type MetronomeSound = 'wood' | 'click' | 'beep';
// Where the output is heard. Only 'headphones' (wired) is known not to reach the microphone;
// 'bluetooth' and 'other' (AirPlay, car, USB, HDMI) may be speakers in the room, so clicks are
// gated for the tuner there unless `setOutputPrivate(true)` says the output is headphones.
export type MetronomeOutputRoute = 'speaker' | 'headphones' | 'bluetooth' | 'other';

export type MetronomeRouteEvent = {
  output: MetronomeOutputRoute;
  // The output's port name, e.g. "AirPods Pro"; '' when iOS reports none.
  name: string;
};

// Lock screen, Control Center, AirPods and other remote controls. Native has already acted:
// 'pause' and 'stop' (and 'toggle' while anything sounds) stop the metronome and the drone;
// 'play' (and 'toggle' while silent) restarts the metronome with its last tempo, accents and
// rate, without a count-in. `onPlayback` and `onDrone` follow as usual.
export type MetronomeRemoteEvent = { command: 'play' | 'pause' | 'toggle' | 'stop' };

// Delivered about 60 ms before `heardAt` (never more than ~120 ms); schedule the visual
// against `clock()` so it lands on `heardAt`.
export type MetronomeBeatEvent = {
  // A new number on every start, increasing; drop events whose run is older than the latest.
  run: number;
  beat: number;
  phase: number;
  phaseCount: number;
  // Count-in bars are negative (-2, -1); the first real bar is 0.
  bar: number;
  muted: boolean;
  interval: number;
  // `clock()` seconds at which this click is heard, output latency included.
  heardAt: number;
  // Count-in bars left, this one included; 0 from the first real bar on.
  countIn: number;
  // The gap trainer is running: both gap lengths are above 0 and the count-in is over.
  gapActive: boolean;
  // This bar is a silent rest bar.
  gapRest: boolean;
  // Bars left in the current play or rest phase, this one included; 0 when the gap is inactive.
  gapBarsLeft: number;
  // Bars until the speed trainer's next step, this one included (1 = it steps on the next bar
  // line); 0 when the trainer is off or has reached its target.
  barsToStep: number;
};

// Keys from a hardware keyboard or a Bluetooth page-turner pedal; key-down only.
export type MetronomeKey =
  | 'space'
  | 'return'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'pageUp'
  | 'pageDown'
  | 't'
  | 'escape'
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'delete'
  | 'tab';

export type MetronomeKeyEvent = { key: MetronomeKey; shift: boolean };

// The speed trainer changed the tempo; delivered as that bar's downbeat is heard.
export type MetronomeTempoEvent = { bpm: number; reason: 'trainer' };

type NativeMetronomeEvents = {
  // `run` is the run that started or stopped, the same number its beats carry.
  onPlayback(event: { playing: boolean; run: number }): void;
  onBeat(event: MetronomeBeatEvent): void;
  onDrone(event: { playing: boolean }): void;
  onKey(event: MetronomeKeyEvent): void;
  onTempo(event: MetronomeTempoEvent): void;
  // On every new output device (also between two devices of the same kind) or route kind.
  onRoute(event: MetronomeRouteEvent): void;
  onRemote(event: MetronomeRemoteEvent): void;
};

declare class NativeMetronomeModule extends NativeModule<NativeMetronomeEvents> {
  readPreferences(): string | null;
  writePreferences(value: string): void;
  // `countInBars` (0, 1 or 2) bars click before bar 0, always audible with beat 1 accented.
  start(bpm: number, accents: number[], clickRate: number, countInBars?: number): void;
  stop(): void;
  // Phase-preserving: the pulse in progress keeps its progress, the rest follows the new tempo.
  setTempo(bpm: number): void;
  // On every `everyBars`-th bar line after the count-in, the tempo moves `stepBpm` toward
  // `targetBpm`, never past it. Switched on mid-play, it counts from the next bar line.
  setTrainer(enabled: boolean, stepBpm: number, everyBars: number, targetBpm: number): void;
  setAccents(accents: number[]): void;
  // Keeps the beat lines: the next pulse is the next subdivision of the current beat.
  setClickRate(clickRate: number): void;
  setSound(sound: MetronomeSound): void;
  setHaptics(enabled: boolean): void;
  setGap(barsOn: number, barsOff: number): void;
  // Seconds on the same clock as `heardAt`.
  clock(): number;
  // The longest one on+off gap cycle may last, in seconds; 1e9, so effectively unlimited.
  gapLimitSeconds(): number;
  outputRoute(): MetronomeOutputRoute;
  // The current output's port name, e.g. "AirPods Pro"; '' when iOS reports none.
  outputName(): string;
  // The player confirmed the current 'bluetooth' or 'other' output is headphones, so clicks
  // stop hiding tuner readings. Reset to false on every new output device (an `onRoute`);
  // re-apply it there if the name is remembered. Ignored for 'speaker'.
  setOutputPrivate(isPrivate: boolean): void;
  // The lock screen's title and subtitle while the metronome or drone sounds, e.g.
  // 'Metronome' and '120 BPM · 4/4'. Cleared natively when nothing sounds.
  setNowPlaying(title: string, subtitle: string): void;
  // 0-1, default 1. Click volume only; glides over 20 ms. Amplitude is the value squared.
  setVolume(volume: number): void;
  // 0-1, default 0.8. Drone volume only; glides over 20 ms. Amplitude is the value squared.
  setDroneVolume(volume: number): void;
  // A sustained reference tone; frequency in Hz, clamped to 25-2500.
  startDrone(frequency: number): void;
  setDroneFrequency(frequency: number): void;
  stopDrone(): void;
}

const iosMetronome = requireOptionalNativeModule<NativeMetronomeModule>('NativeMetronome');

const unavailableMetronome = {
  readPreferences: () => null,
  writePreferences(_value: string) {},
  start(_bpm: number, _accents: number[], _clickRate: number, _countInBars?: number) {},
  stop() {},
  setTempo(_bpm: number) {},
  setTrainer(_enabled: boolean, _stepBpm: number, _everyBars: number, _targetBpm: number) {},
  setAccents(_accents: number[]) {},
  setClickRate(_clickRate: number) {},
  setSound(_sound: MetronomeSound) {},
  setHaptics(_enabled: boolean) {},
  setGap(_barsOn: number, _barsOff: number) {},
  clock: () => Date.now() / 1000,
  gapLimitSeconds: () => 1e9,
  outputRoute: (): MetronomeOutputRoute => 'speaker',
  outputName: () => '',
  setOutputPrivate(_isPrivate: boolean) {},
  setNowPlaying(_title: string, _subtitle: string) {},
  setVolume(_volume: number) {},
  setDroneVolume(_volume: number) {},
  startDrone(_frequency: number) {},
  setDroneFrequency(_frequency: number) {},
  stopDrone() {},
  addListener() {
    return { remove() {} };
  },
};

export const NativeMetronome = iosMetronome ?? unavailableMetronome;
