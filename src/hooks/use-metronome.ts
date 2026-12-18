import { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import { makeMutable, useFrameCallback } from 'react-native-reanimated';

import { calculateTapTempo, clampBpm, nextTaps, TAP_RESET_MS } from '@/lib/tempo';
import {
  Accent,
  accentsFromGroups,
  cycleAccent,
  defaultAccents,
  getBeatsPerMeasure,
  getBeatUnit,
  groupStarts,
  isCompound,
  TimeSignature,
} from '@/lib/time-signature';
import { ClickRhythm, getClickRate } from '@/lib/click-rhythm';
import { ClickSound, getPreferences, Preferences, Preset, savePreferences, usePreferences } from '@/lib/preferences';
import { MetronomeBeatEvent, NativeMetronome } from '@/native/metronome';

/**
 * The beat lives on the UI thread. Native beat events (timed to when the
 * click is heard) land here, and the drawings read them every frame without
 * re-rendering React.
 */
export const beatClock = {
  playing: makeMutable(0),
  /** Increments on every beat (not subdivision). */
  beats: makeMutable(0),
  /** Increments on every click, subdivisions included. */
  pulses: makeMutable(0),
  /** 1-based beat in the bar; 0 before the first click. */
  beat: makeMutable(0),
  phase: makeMutable(0),
  phaseCount: makeMutable(1),
  /** Seconds per beat. */
  beatSeconds: makeMutable(0.5),
  /** How late (ms) the latest beat event reached JavaScript after its click was heard. */
  late: makeMutable(0),
  muted: makeMutable(0),
  bar: makeMutable(0),
  gapActive: makeMutable(0),
  gapRest: makeMutable(0),
  gapBarsLeft: makeMutable(0),
  /** Count-in bars left, including the current one; 0 once the music starts. */
  countIn: makeMutable(0),
  /** Beats waiting to be shown, each due at its heard time on the UI clock. */
  queue: makeMutable<QueuedBeat[]>([]),
  /** The UI thread's latest frame time, so JavaScript can map the audio clock onto it. */
  uiNow: makeMutable(0),
};

type QueuedBeat = { due: number; beat: number; phase: number; phaseCount: number; muted: number; bar: number; gapActive: number; gapRest: number; gapBarsLeft: number; countIn: number; beatSeconds: number };

/** Shows every queued beat whose heard time has come (runs on the UI thread each frame). */
export function releaseBeats(now: number, frameMs = 16) {
  'worklet';
  // A frame drawn now reaches the glass about one frame later, so release one frame early.
  const horizon = now + frameMs;
  const queue = beatClock.queue.value;
  if (!queue.length || queue[0].due > horizon) return;
  let index = 0;
  while (index < queue.length && queue[index].due <= horizon) {
    const next = queue[index];
    // Only a beat (not a subdivision) re-anchors the comet, so a late batch can't drag it.
    if (next.phase === 1) beatClock.late.value = Math.max(0, Math.min(250, now + frameMs - next.due));
    beatClock.phase.value = next.phase;
    beatClock.phaseCount.value = next.phaseCount;
    beatClock.muted.value = next.muted;
    beatClock.bar.value = next.bar;
    beatClock.gapActive.value = next.gapActive;
    beatClock.gapRest.value = next.gapRest;
    beatClock.gapBarsLeft.value = next.gapBarsLeft;
    beatClock.countIn.value = next.countIn;
    beatClock.beatSeconds.value = next.beatSeconds;
    if (next.phase === 1) {
      beatClock.beat.value = next.beat;
      beatClock.beats.value += 1;
    }
    beatClock.pulses.value += 1;
    index += 1;
  }
  beatClock.queue.value = queue.slice(index);
}

/** Runs on the UI thread every frame while playing: shows each beat at the moment it is heard. */
export function useBeatRelease(playing: boolean) {
  const loop = useFrameCallback(frame => {
    beatClock.uiNow.value = frame.timestamp;
    releaseBeats(frame.timestamp, Math.min(34, Math.max(8, frame.timeSincePreviousFrame ?? 16)));
  }, false);
  useEffect(() => {
    loop.setActive(playing);
    if (!playing) beatClock.queue.set([]);
  }, [loop, playing]);
}

/** Audio clock (ms) minus UI clock (ms), from the lowest recent sample (the UI value lags at most a frame). */
const offsets: number[] = [];
function clockOffset() {
  if (!NativeMetronome.clock) return null;
  const ui = beatClock.uiNow.value;
  if (!ui) return null;
  offsets.push(NativeMetronome.clock() * 1000 - ui);
  if (offsets.length > 12) offsets.shift();
  return Math.min(...offsets);
}

/** How the bar is drawn and played: notches, their accents and the clicks per notch. */
export type MeterView = {
  /** Number of beats on the ring. */
  notches: number;
  accents: Accent[];
  /** Where custom accents for this view are stored. */
  accentKey: string;
  /** Clicks per notch. */
  rate: number;
  /** Counting a compound meter in dotted quarters. */
  dotted: boolean;
  unit: number;
  starts: boolean[];
};

export function meterView(prefs: Preferences): MeterView {
  const signature = prefs.timeSignature;
  const dotted = prefs.countDotted && isCompound(signature);
  const beats = getBeatsPerMeasure(signature);
  const notches = dotted ? beats / 3 : beats;
  const accentKey = dotted ? `${signature}:dotted` : signature;
  const accents = prefs.accents[accentKey] ?? (dotted ? accentsFromGroups(Array.from({ length: notches }, () => 1)) : defaultAccents(signature));
  return {
    notches,
    accents,
    accentKey,
    rate: dotted ? prefs.dottedRate : getClickRate(prefs.clickRhythm),
    dotted,
    unit: getBeatUnit(signature),
    starts: dotted ? accents.map((_, index) => index === 0) : groupStarts(signature, accents),
  };
}

/** Native numbers each run; beats from runs before `minRun` are stale. */
let minRun = 0;
let lastRun = 0;

type RuntimeState = {
  playing: boolean;
  taps: number;
  /** Tempo the speed trainer has reached; the saved tempo stays the starting point. */
  liveBpm: number | null;
  /** Bars until the trainer's next step. */
  trainerIn: number;
};
let runtime: RuntimeState = { playing: false, taps: 0, liveBpm: null, trainerIn: 0 };
let screenReader = false;
void AccessibilityInfo.isScreenReaderEnabled().then(enabled => { screenReader = enabled; });
AccessibilityInfo.addEventListener('screenReaderChanged', enabled => { screenReader = enabled; });
let visibleTool: 'tuner' | 'metronome' | 'both' = 'tuner';
let lastGapRest = -1;
let lastCountIn = 0;
/** The last in-2/in-6 switch, so switching straight back restores the original tempo. */
let countSwitch: { from: number; to: boolean; bpm: number } | null = null;

let keySuspensions = 0;
/**
 * A sheet, keypad or text field that handles keys itself pauses the metronome's shortcuts.
 * Counted, so one closing doesn't re-enable keys another still owns.
 */
export function suspendKeys(suspended: boolean) {
  keySuspensions = Math.max(0, keySuspensions + (suspended ? 1 : -1));
}

/** The shell tells the engine what is on screen, so tempo keys only act when the metronome is visible. */
export function setVisibleTool(tool: 'tuner' | 'metronome' | 'both') {
  visibleTool = tool;
}

function speak(text: string) {
  void AccessibilityInfo.isScreenReaderEnabled().then(enabled => { if (enabled) AccessibilityInfo.announceForAccessibility(text); });
}
const listeners = new Set<() => void>();
let taps: number[] = [];
let tapReset: ReturnType<typeof setTimeout> | null = null;
let attached = false;
let lastTempoSend = 0;
let tempoTimer: ReturnType<typeof setTimeout> | null = null;
const TEMPO_SEND_MS = 50;

function setRuntime(update: Partial<RuntimeState>) {
  runtime = { ...runtime, ...update };
  listeners.forEach(listener => listener());
}

const currentView = () => meterView(getPreferences());

function sendTrainer() {
  const prefs = getPreferences();
  NativeMetronome.setTrainer?.(prefs.trainer, prefs.trainerStep, prefs.trainerEvery, prefs.trainerTarget);
}

/** Beats arrive about 60 ms early; they are queued for the UI thread to show when heard. */
function queueBeat(event: MetronomeBeatEvent) {
  const offset = event.heardAt ? clockOffset() : null;
  const due = offset === null ? 0 : event.heardAt * 1000 - offset;
  const beat: QueuedBeat = {
    due,
    beat: event.beat,
    phase: event.phase,
    phaseCount: event.phaseCount,
    muted: event.muted ? 1 : 0,
    bar: event.bar ?? 0,
    gapActive: event.gapActive ? 1 : 0,
    gapRest: event.gapRest ? 1 : 0,
    gapBarsLeft: event.gapBarsLeft ?? 0,
    countIn: event.countIn ?? 0,
    beatSeconds: event.interval ? event.interval * event.phaseCount : beatClock.beatSeconds.value,
  };
  beatClock.queue.modify(queue => {
    'worklet';
    // While the screen is off nothing releases beats; keep only the recent few.
    const fresh = queue.length > 48 ? queue.slice(queue.length - 48) : queue;
    fresh.push(beat);
    return fresh;
  });
}

function onBar(event: MetronomeBeatEvent) {
  const countIn = event.countIn ?? 0;
  if (countIn !== lastCountIn) {
    if (countIn > 0 && lastCountIn <= 0) speak(`Count-in, ${countIn} ${countIn === 1 ? 'bar' : 'bars'}`);
    else if (countIn === 0 && lastCountIn > 0) speak('Play');
    lastCountIn = countIn;
  }
  if (event.gapActive) {
    const rest = event.gapRest ? 1 : 0;
    if (rest !== lastGapRest) speak(rest ? `Silent, ${event.gapBarsLeft} bars` : 'Play');
    lastGapRest = rest;
  }
  if (getPreferences().trainer && (event.countIn ?? 0) === 0) setRuntime({ trainerIn: event.barsToStep ?? 0 });
}

function attach() {
  if (attached) return;
  attached = true;
  const prefs = getPreferences();
  NativeMetronome.setSound?.(prefs.sound);
  NativeMetronome.setHaptics?.(prefs.haptics);
  NativeMetronome.setGap?.(prefs.gapOn, prefs.gapOff);
  NativeMetronome.setVolume?.(prefs.volume);
  NativeMetronome.setDroneVolume?.(prefs.droneVolume);
  NativeMetronome.addListener('onPlayback', event => {
    // Native numbering is the source of truth for runs; a fresh run starts from the saved tempo.
    if (event.playing && typeof event.run === 'number' && event.run !== lastRun) { minRun = event.run; if (runtime.liveBpm !== null) setRuntime({ liveBpm: null }); }
    beatClock.playing.value = event.playing ? 1 : 0;
    if (!event.playing) { beatClock.beat.value = 0; beatClock.phase.value = 0; }
    setRuntime({ playing: event.playing });
  });
  NativeMetronome.addListener('onBeat', event => {
    if (typeof event.run === 'number') {
      if (event.run < minRun) return;
      lastRun = Math.max(lastRun, event.run);
    }
    queueBeat(event);
    if (event.phase === 1 && event.beat === 1) onBar(event);
  });
  NativeMetronome.addListener('onRemote', () => {
    // Native already started or stopped itself; onPlayback brings the screen along.
  });
  NativeMetronome.addListener('onTempo', event => {
    setRuntime({ liveBpm: event.bpm });
    beatClock.beatSeconds.value = 60 / event.bpm;
    updateNowPlaying();
    speak(`Tempo ${event.bpm}`);
  });
  // Hardware keyboards and Bluetooth page-turner pedals.
  NativeMetronome.addListener('onKey', event => {
    if (keySuspensions > 0) return;
    const big = event.shift ? 10 : 1;
    const { pedalArrows } = getPreferences();
    const shown = visibleTool !== 'tuner';
    if (pedalArrows && (event.key === 'right' || event.key === 'left')) {
      if (event.key === 'right') metronome.toggle(); else if (shown) metronome.tap();
      return;
    }
    // With VoiceOver or Full Keyboard Access, Space and Return belong to the focused control.
    if ((event.key === 'space' || event.key === 'return') && screenReader) return;
    if (event.key === 'space' || event.key === 'return' || event.key === 'pageDown') metronome.toggle();
    else if (event.key === 'escape') metronome.stop();
    else if (!shown) return;
    else if (event.key === 'left' || event.key === 'down') metronome.nudge(-big);
    else if (event.key === 'right' || event.key === 'up') metronome.nudge(big);
    else if (event.key === 't' || event.key === 'pageUp') metronome.tap();
  });
}

/** The lock screen and AirPods show what is playing. */
function updateNowPlaying() {
  const prefs = getPreferences();
  NativeMetronome.setNowPlaying?.('Metronome', `${runtime.liveBpm ?? prefs.bpm} BPM · ${prefs.timeSignature}`);
}

function resetPosition() {
  beatClock.beat.value = 0;
  beatClock.phase.value = 0;
}

/** Tempo changes reach the screen at once and the engine at most every 50 ms. */
function sendTempo() {
  lastTempoSend = Date.now();
  tempoTimer = null;
  NativeMetronome.setTempo(getPreferences().bpm);
  if (runtime.playing) updateNowPlaying();
}

function setBpm(next: number) {
  const bpm = clampBpm(next);
  if (runtime.liveBpm !== null) setRuntime({ liveBpm: null });
  if (bpm === getPreferences().bpm) { if (runtime.playing) NativeMetronome.setTempo(bpm); return; }
  savePreferences({ bpm });
  beatClock.beatSeconds.value = 60 / bpm;
  if (tempoTimer) return;
  const wait = TEMPO_SEND_MS - (Date.now() - lastTempoSend);
  if (wait <= 0) sendTempo();
  else tempoTimer = setTimeout(sendTempo, wait);
}

function applyMeter() {
  const view = currentView();
  NativeMetronome.setAccents(view.accents);
  NativeMetronome.setClickRate(view.rate);
}

export const metronome = {
  start() {
    attach();
    const prefs = getPreferences();
    const view = meterView(prefs);
    resetPosition();
    lastGapRest = -1;
    lastCountIn = 0;
    beatClock.beatSeconds.value = 60 / prefs.bpm;
    beatClock.playing.value = 1;
    beatClock.countIn.value = prefs.countIn;
    beatClock.queue.set([]);
    // Anything from the previous run that is still in flight is dropped.
    minRun = lastRun + 1;
    setRuntime({ playing: true, liveBpm: null, trainerIn: prefs.trainer ? prefs.trainerEvery : 0 });
    sendTrainer();
    updateNowPlaying();
    NativeMetronome.start(prefs.bpm, view.accents, view.rate, prefs.countIn);
  },
  stop() {
    beatClock.playing.value = 0;
    beatClock.countIn.value = 0;
    beatClock.queue.set([]);
    resetPosition();
    setRuntime({ playing: false, liveBpm: null });
    NativeMetronome.stop();
  },
  toggle() {
    if (runtime.playing) metronome.stop(); else metronome.start();
  },
  setTempo(bpm: number) {
    taps = [];
    setRuntime({ taps: 0 });
    setBpm(bpm);
  },
  nudge(delta: number) {
    metronome.setTempo((runtime.liveBpm ?? getPreferences().bpm) + delta);
  },
  tap(timestamp = Date.now()) {
    taps = nextTaps(taps, timestamp);
    const measured = calculateTapTempo(taps);
    if (measured !== null) setBpm(measured);
    setRuntime({ taps: taps.length });
    if (tapReset) clearTimeout(tapReset);
    tapReset = setTimeout(() => { taps = []; setRuntime({ taps: 0 }); }, TAP_RESET_MS);
  },
  selectTimeSignature(signature: TimeSignature) {
    savePreferences({ timeSignature: signature });
    resetPosition();
    applyMeter();
  },
  /** For 6/8, 9/8, 12/8: count in dotted quarters or in eighths, keeping the music at the same speed. */
  setCountDotted(countDotted: boolean) {
    const prefs = getPreferences();
    if (prefs.countDotted !== countDotted && isCompound(prefs.timeSignature)) {
      const sounding = runtime.liveBpm ?? prefs.bpm;
      // Remember the exact tempo of the counting we leave, so switching back restores it
      // even when the other counting had to clamp or round.
      const remembered = countSwitch && countSwitch.to === !countDotted && countSwitch.bpm === sounding ? countSwitch.from : null;
      const next = remembered ?? clampBpm(countDotted ? sounding / 3 : sounding * 3);
      countSwitch = { from: sounding, to: countDotted, bpm: next };
      setBpm(next);
      // The trainer's goal and step are tempos too: they move to the new beat unit with it.
      if (prefs.trainer) {
        const factor = countDotted ? 1 / 3 : 3;
        savePreferences({ trainerTarget: clampBpm(prefs.trainerTarget * factor), trainerStep: Math.max(1, Math.min(20, Math.round(prefs.trainerStep * factor))) });
        sendTrainer();
      }
    }
    savePreferences({ countDotted });
    resetPosition();
    applyMeter();
  },
  selectClickRhythm(rhythm: ClickRhythm) {
    savePreferences({ clickRhythm: rhythm });
    NativeMetronome.setClickRate(currentView().rate);
  },
  selectDottedRate(rate: 1 | 3) {
    savePreferences({ dottedRate: rate });
    NativeMetronome.setClickRate(currentView().rate);
  },
  setAccent(index: number, level: Accent) {
    const prefs = getPreferences();
    const view = meterView(prefs);
    const next = [...view.accents];
    next[index] = level;
    savePreferences({ accents: { ...prefs.accents, [view.accentKey]: next } });
    NativeMetronome.setAccents(next);
  },
  cycleAccent(index: number, direction: 1 | -1 = 1) {
    const level = currentView().accents[index];
    let next = cycleAccent(level);
    if (direction === -1) next = cycleAccent(cycleAccent(cycleAccent(level)));
    metronome.setAccent(index, next);
    return next;
  },
  setGrouping(groups: readonly number[]) {
    const prefs = getPreferences();
    const view = meterView(prefs);
    const next = accentsFromGroups(groups);
    savePreferences({ accents: { ...prefs.accents, [view.accentKey]: next } });
    NativeMetronome.setAccents(next);
  },
  resetAccents() {
    const prefs = getPreferences();
    const rest = { ...prefs.accents };
    delete rest[meterView(prefs).accentKey];
    savePreferences({ accents: rest });
    NativeMetronome.setAccents(currentView().accents);
  },
  setSound(sound: ClickSound) {
    savePreferences({ sound });
    NativeMetronome.setSound?.(sound);
  },
  setHaptics(haptics: boolean) {
    savePreferences({ haptics });
    NativeMetronome.setHaptics?.(haptics);
  },
  setGap(gapOn: number, gapOff: number) {
    savePreferences({ gapOn, gapOff });
    NativeMetronome.setGap?.(gapOn, gapOff);
  },
  setTrainer(update: Partial<Pick<Preferences, 'trainer' | 'trainerStep' | 'trainerEvery' | 'trainerTarget'>>) {
    // Turning the trainer off keeps the tempo it reached: what you hear is what you see.
    const reached = update.trainer === false && runtime.playing ? runtime.liveBpm : null;
    savePreferences(update);
    sendTrainer();
    if (update.trainer === false) {
      setRuntime({ liveBpm: null, trainerIn: 0 });
      if (reached !== null) setBpm(reached);
    }
  },
  setVolume(volume: number) {
    savePreferences({ volume });
    NativeMetronome.setVolume?.(volume);
  },
  setDroneVolume(droneVolume: number) {
    savePreferences({ droneVolume });
    NativeMetronome.setDroneVolume?.(droneVolume);
  },
  setCountIn(countIn: number) {
    savePreferences({ countIn });
  },
  loadPreset(preset: Preset) {
    const prefs = getPreferences();
    const dotted = preset.countDotted && isCompound(preset.timeSignature);
    const key = dotted ? `${preset.timeSignature}:dotted` : preset.timeSignature;
    const accents = { ...prefs.accents };
    if (preset.accents) accents[key] = preset.accents; else delete accents[key];
    savePreferences({ timeSignature: preset.timeSignature, clickRhythm: preset.clickRhythm, countDotted: preset.countDotted, dottedRate: preset.dottedRate, accents, countIn: preset.countIn ?? prefs.countIn });
    resetPosition();
    applyMeter();
    metronome.setTempo(preset.bpm);
    if (preset.sound) metronome.setSound(preset.sound);
    if (preset.gapOn !== undefined) metronome.setGap(preset.gapOn, preset.gapOff ?? 0);
    if (preset.trainer !== undefined) {
      metronome.setTrainer(preset.trainer ? { trainer: true, trainerStep: preset.trainer.step, trainerEvery: preset.trainer.every, trainerTarget: preset.trainer.target } : { trainer: false });
    }
  },
  /** Everything a practice setup needs, under a name. */
  presetFromCurrent(name: string): Preset {
    const prefs = getPreferences();
    const view = meterView(prefs);
    return {
      name,
      bpm: prefs.bpm,
      timeSignature: prefs.timeSignature,
      clickRhythm: prefs.clickRhythm,
      countDotted: prefs.countDotted,
      dottedRate: prefs.dottedRate,
      accents: prefs.accents[view.accentKey] ?? null,
      sound: prefs.sound,
      countIn: prefs.countIn,
      gapOn: prefs.gapOn,
      gapOff: prefs.gapOff,
      trainer: prefs.trainer ? { step: prefs.trainerStep, every: prefs.trainerEvery, target: prefs.trainerTarget } : null,
    };
  },
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const getRuntime = () => runtime;

/** Seconds one play-and-rest cycle of silent bars lasts at the current settings. */
export function gapCycleSeconds(prefs: Preferences) {
  return ((prefs.gapOn + prefs.gapOff) * meterView(prefs).notches * 60) / prefs.bpm;
}

export function useMetronome() {
  attach();
  const prefs = usePreferences();
  const state = useSyncExternalStore(subscribe, getRuntime, getRuntime);
  const view = meterView(prefs);
  return {
    ...metronome,
    playing: state.playing,
    tapCount: state.taps,
    /** What is sounding: the trainer's tempo while it runs, otherwise the saved tempo. */
    bpm: state.playing && state.liveBpm !== null ? state.liveBpm : prefs.bpm,
    startBpm: prefs.bpm,
    trainerIn: state.trainerIn,
    countInBars: prefs.countIn,
    volume: prefs.volume,
    hideInRests: prefs.hideInRests,
    timeSignature: prefs.timeSignature,
    view,
    accents: view.accents,
    beatsPerMeasure: view.notches,
    beatUnit: view.unit,
    compound: isCompound(prefs.timeSignature),
    clickRhythm: prefs.clickRhythm,
    dottedRate: prefs.dottedRate,
    customAccents: prefs.accents[view.accentKey] !== undefined,
    sound: prefs.sound,
    haptics: prefs.haptics,
    gapOn: prefs.gapOn,
    gapOff: prefs.gapOff,
    trainer: prefs.trainer,
    trainerStep: prefs.trainerStep,
    trainerEvery: prefs.trainerEvery,
    trainerTarget: prefs.trainerTarget,
  };
}

/** For tests: forget runtime state between cases. */
export function resetMetronomeForTests() {
  runtime = { playing: false, taps: 0, liveBpm: null, trainerIn: 0 };
  minRun = 0;
  lastRun = 0;
  taps = [];
  attached = false;
  offsets.length = 0;
  lastGapRest = -1;
  visibleTool = 'tuner';
  lastTempoSend = 0;
  if (tempoTimer) clearTimeout(tempoTimer);
  tempoTimer = null;
}
