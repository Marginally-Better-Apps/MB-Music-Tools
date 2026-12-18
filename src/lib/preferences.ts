import { useSyncExternalStore } from 'react';
import { NativeMetronome } from '@/native/metronome';
import { ClickRhythm, CLICK_RHYTHMS } from '@/lib/click-rhythm';
import { Accent, BEAT_UNITS, getBeatsPerMeasure, getBeatUnit, isValidAccents, MAX_BEATS_PER_MEASURE, TimeSignature } from '@/lib/time-signature';
import { MAX_A4, MIN_A4, Spelling, Transposition, TRANSPOSITIONS } from '@/lib/pitch';

export type ClickSound = 'wood' | 'click' | 'beep';
export type Tool = 'tuner' | 'metronome' | 'both';
export type Preset = {
  name: string;
  bpm: number;
  timeSignature: TimeSignature;
  clickRhythm: ClickRhythm;
  countDotted: boolean;
  dottedRate: 1 | 3;
  accents: Accent[] | null;
  sound?: ClickSound;
  countIn?: number;
  gapOn?: number;
  gapOff?: number;
  trainer?: { step: number; every: number; target: number } | null;
};

export type Preferences = {
  bpm: number;
  timeSignature: TimeSignature;
  clickRhythm: ClickRhythm;
  /** Custom accents per meter, e.g. { '7/8': [3,1,1,2,1,2,1] }. */
  accents: Record<string, Accent[]>;
  sound: ClickSound;
  haptics: boolean;
  gapOn: number;
  gapOff: number;
  transposition: Transposition;
  a4: number;
  spelling: Spelling;
  appearance: 'system' | 'light' | 'dark';
  tool: Tool | null;
  /** Sounding MIDI note of the reference drone. */
  droneMidi: number;
  /** Hints already learned, e.g. 'orbit'. */
  learned: string[];
  /** Count 6/8, 9/8 and 12/8 in dotted quarters (two, three, four beats a bar). */
  countDotted: boolean;
  /** Clicks per dotted-quarter beat: 1 (beats only) or 3 (every eighth). */
  dottedRate: 1 | 3;
  /** Speed trainer: add `trainerStep` BPM every `trainerEvery` bars up to `trainerTarget`. */
  trainer: boolean;
  trainerStep: number;
  trainerEvery: number;
  trainerTarget: number;
  /** Against a drone, aim for just intervals (true) or equal temperament. */
  droneJust: boolean;
  /** Count-in bars before the first bar: 0, 1 or 2. */
  countIn: number;
  /** Pedals that send arrows: ← taps tempo and → starts or stops. */
  pedalArrows: boolean;
  /** Last single tool, for when Both no longer fits. */
  lastSingle: 'tuner' | 'metronome';
  /** Saved metronome setups. */
  presets: Preset[];
  /** Click and drone loudness, 0–1. */
  volume: number;
  droneVolume: number;
  /** During silent bars, hide the moving beat too, to practise keeping time inside. */
  hideInRests: boolean;
  /** App launches, to retire first-use hints. */
  launches: number;
  /** Bluetooth or other outputs the player has confirmed are headphones. */
  privateOutputs: string[];
};

export const defaults: Preferences = {
  bpm: 120,
  timeSignature: '4/4',
  clickRhythm: 'quarter',
  accents: {},
  sound: 'wood',
  haptics: false,
  gapOn: 0,
  gapOff: 0,
  transposition: 'concert',
  a4: 440,
  spelling: 'flats',
  appearance: 'system',
  tool: null,
  droneMidi: 58,
  learned: [],
  countDotted: true,
  dottedRate: 3,
  trainer: false,
  trainerStep: 4,
  trainerEvery: 4,
  trainerTarget: 140,
  droneJust: true,
  countIn: 0,
  pedalArrows: false,
  lastSingle: 'tuner',
  presets: [],
  volume: 1,
  droneVolume: 0.8,
  hideInRests: false,
  launches: 0,
  privateOutputs: [],
};

const oneOf = <T,>(value: unknown, options: readonly T[], fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);
const intIn = (value: unknown, min: number, max: number, fallback: number) => (Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : fallback);

function decodePresets(value: unknown): Preset[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Preset[] => {
    if (!item || typeof item !== 'object') return [];
    const preset = item as Partial<Preset>;
    const meter = typeof preset.timeSignature === 'string' && /^(\d+)\/(\d+)$/.test(preset.timeSignature) ? preset.timeSignature : null;
    if (typeof preset.name !== 'string' || !preset.name.trim() || !meter || !BEAT_UNITS.some(unit => unit === getBeatUnit(meter))) return [];
    const beats = getBeatsPerMeasure(meter);
    if (beats < 1 || beats > MAX_BEATS_PER_MEASURE) return [];
    return [{
      name: preset.name.trim().slice(0, 40),
      bpm: intIn(preset.bpm, 30, 300, 120),
      timeSignature: meter,
      clickRhythm: oneOf(preset.clickRhythm, CLICK_RHYTHMS.map(option => option.id), 'quarter'),
      countDotted: preset.countDotted !== false,
      dottedRate: preset.dottedRate === 1 ? 1 : 3,
      accents: Array.isArray(preset.accents) && preset.accents.every(level => [0, 1, 2, 3].includes(level)) && preset.accents.length >= 1 && preset.accents.length <= beats ? preset.accents : null,
      sound: oneOf<ClickSound>(preset.sound, ['wood', 'click', 'beep'], 'wood'),
      countIn: intIn(preset.countIn, 0, 2, 0),
      gapOn: intIn(preset.gapOn, 0, 16, 0),
      gapOff: intIn(preset.gapOff, 0, 16, 0),
      trainer: preset.trainer && typeof preset.trainer === 'object' ? { step: intIn(preset.trainer.step, 1, 20, 4), every: intIn(preset.trainer.every, 1, 16, 4), target: intIn(preset.trainer.target, 30, 300, 140) } : null,
    }];
  }).slice(0, 24);
}

export function decodePreferences(raw: string | null | undefined): Preferences {
  let data: Partial<Preferences>;
  try { data = JSON.parse(raw ?? '{}'); } catch { return { ...defaults }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { ...defaults };
  const meter = typeof data.timeSignature === 'string' ? data.timeSignature.match(/^(\d+)\/(\d+)$/) : null;
  const validMeter = meter && +meter[1] >= 1 && +meter[1] <= MAX_BEATS_PER_MEASURE && BEAT_UNITS.some(unit => unit === +meter[2]);
  const accents: Record<string, Accent[]> = {};
  if (data.accents && typeof data.accents === 'object' && !Array.isArray(data.accents)) {
    for (const [signature, levels] of Object.entries(data.accents)) {
      const match = signature.match(/^(\d+\/\d+)(:dotted)?$/);
      if (!match) continue;
      const beats = getBeatsPerMeasure(match[1] as TimeSignature) / (match[2] ? 3 : 1);
      if (Number.isInteger(beats) && isValidAccents(levels, beats)) accents[signature] = levels;
    }
  }
  return {
    bpm: intIn(data.bpm, 30, 300, defaults.bpm),
    timeSignature: validMeter ? data.timeSignature! : defaults.timeSignature,
    clickRhythm: oneOf(data.clickRhythm, CLICK_RHYTHMS.map(option => option.id), defaults.clickRhythm),
    accents,
    sound: oneOf<ClickSound>(data.sound, ['wood', 'click', 'beep'], defaults.sound),
    haptics: typeof data.haptics === 'boolean' ? data.haptics : defaults.haptics,
    gapOn: intIn(data.gapOn, 0, 16, defaults.gapOn),
    gapOff: intIn(data.gapOff, 0, 16, defaults.gapOff),
    transposition: oneOf(data.transposition, TRANSPOSITIONS.map(option => option.id), defaults.transposition),
    a4: intIn(data.a4, MIN_A4, MAX_A4, defaults.a4),
    spelling: oneOf<Spelling>(data.spelling, ['flats', 'sharps'], defaults.spelling),
    appearance: oneOf(data.appearance, ['system', 'light', 'dark'] as const, defaults.appearance),
    tool: oneOf<Tool | null>(data.tool, ['tuner', 'metronome', 'both'], null),
    droneMidi: intIn(data.droneMidi, 28, 96, defaults.droneMidi),
    countDotted: typeof data.countDotted === 'boolean' ? data.countDotted : defaults.countDotted,
    dottedRate: data.dottedRate === 1 ? 1 : 3,
    trainer: typeof data.trainer === 'boolean' ? data.trainer : defaults.trainer,
    trainerStep: intIn(data.trainerStep, 1, 20, defaults.trainerStep),
    trainerEvery: intIn(data.trainerEvery, 1, 16, defaults.trainerEvery),
    trainerTarget: intIn(data.trainerTarget, 30, 300, defaults.trainerTarget),
    droneJust: typeof data.droneJust === 'boolean' ? data.droneJust : defaults.droneJust,
    countIn: intIn(data.countIn, 0, 2, defaults.countIn),
    pedalArrows: typeof data.pedalArrows === 'boolean' ? data.pedalArrows : defaults.pedalArrows,
    lastSingle: data.lastSingle === 'metronome' ? 'metronome' : 'tuner',
    presets: decodePresets(data.presets),
    volume: typeof data.volume === 'number' && data.volume >= 0 && data.volume <= 1 ? data.volume : defaults.volume,
    droneVolume: typeof data.droneVolume === 'number' && data.droneVolume >= 0 && data.droneVolume <= 1 ? data.droneVolume : defaults.droneVolume,
    hideInRests: typeof data.hideInRests === 'boolean' ? data.hideInRests : defaults.hideInRests,
    launches: intIn(data.launches, 0, 1_000_000, 0),
    privateOutputs: Array.isArray(data.privateOutputs) ? data.privateOutputs.filter((item): item is string => typeof item === 'string').slice(0, 12) : [],
    learned: Array.isArray(data.learned) ? data.learned.filter((item): item is string => typeof item === 'string').slice(0, 20) : [],
  };
}
let current = decodePreferences(NativeMetronome.readPreferences?.());
const listeners = new Set<() => void>();
export function getPreferences() { return current; }
let lastWrite = 0;
let pendingWrite: ReturnType<typeof setTimeout> | null = null;
const WRITE_INTERVAL_MS = 300;
function write() {
  lastWrite = Date.now();
  pendingWrite = null;
  NativeMetronome.writePreferences?.(JSON.stringify(current));
}
/** Memory updates at once; disk at most every 300 ms (a tempo drag saves dozens of times a second). */
export function savePreferences(update: Partial<Preferences>) {
  current = decodePreferences(JSON.stringify({ ...current, ...update }));
  if (pendingWrite) { /* the trailing write will carry this change */ }
  else if (Date.now() - lastWrite >= WRITE_INTERVAL_MS) write();
  else pendingWrite = setTimeout(write, WRITE_INTERVAL_MS - (Date.now() - lastWrite));
  listeners.forEach(listener => listener());
}
/** For stores outside React that follow a preference (e.g. the drone follows A4). */
export function subscribePreferences(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function usePreferences() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, getPreferences, getPreferences);
}
