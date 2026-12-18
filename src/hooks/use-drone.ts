import { useSyncExternalStore } from 'react';

import { midiToFrequency } from '@/lib/pitch';
import { getPreferences, savePreferences, subscribePreferences, usePreferences } from '@/lib/preferences';
import { NativeMetronome } from '@/native/metronome';

/** Lowest and highest drone notes: E1 to C7. */
export const MIN_DRONE_MIDI = 28;
export const MAX_DRONE_MIDI = 96;

export type OutputRoute = 'speaker' | 'headphones' | 'bluetooth' | 'other';

let playing = false;
let attached = false;
let route: OutputRoute = 'speaker';
let routeName = '';
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());

function attach() {
  if (attached) return;
  attached = true;
  route = (NativeMetronome.outputRoute?.() as OutputRoute | undefined) ?? 'speaker';
  routeName = NativeMetronome.outputName?.() ?? '';
  applyPrivate();
  // A sounding drone follows a changed reference pitch, wherever the change was made.
  let a4 = getPreferences().a4;
  subscribePreferences(() => {
    if (getPreferences().a4 !== a4) { a4 = getPreferences().a4; drone.retune(); }
  });
  NativeMetronome.addListener('onDrone', event => {
    playing = event.playing;
    emit();
  });
  NativeMetronome.addListener('onRoute', event => {
    route = event.output;
    routeName = event.name ?? '';
    applyPrivate();
    emit();
  });
}

/** Remembered Bluetooth/other outputs the player said are headphones get the private treatment again. */
function applyPrivate() {
  NativeMetronome.setOutputPrivate?.(route === 'headphones' || (routeName !== '' && getPreferences().privateOutputs.includes(routeName)));
}

const clampMidi = (midi: number) => Math.max(MIN_DRONE_MIDI, Math.min(MAX_DRONE_MIDI, Math.round(midi)));

const frequency = (midi: number) => midiToFrequency(midi, getPreferences().a4);

/** A sustained reference pitch to tune against by ear. Sounding (concert) MIDI note. */
export const drone = {
  start(requested = getPreferences().droneMidi) {
    attach();
    const midi = clampMidi(requested);
    savePreferences({ droneMidi: midi });
    playing = true;
    emit();
    NativeMetronome.startDrone(frequency(midi));
  },
  stop() {
    playing = false;
    emit();
    NativeMetronome.stopDrone();
  },
  step(semitones: number) {
    const midi = clampMidi(getPreferences().droneMidi + semitones);
    savePreferences({ droneMidi: midi });
    if (playing) NativeMetronome.setDroneFrequency(frequency(midi));
  },
  /** Choose the drone note without sounding it. */
  choose(midi: number) {
    savePreferences({ droneMidi: clampMidi(midi) });
  },
  setJust(droneJust: boolean) {
    savePreferences({ droneJust });
  },
  /** Follow a changed reference pitch while sounding. */
  retune() {
    if (playing) NativeMetronome.setDroneFrequency(frequency(getPreferences().droneMidi));
  },
};

function subscribe(listener: () => void) {
  attach();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useDronePlaying() {
  return useSyncExternalStore(subscribe, () => playing, () => playing);
}

/**
 * Whether the microphone can hear what plays: wired headphones never; a Bluetooth
 * or other output only once the player has said it is headphones (a Bluetooth
 * speaker would feed the drone straight back into the microphone).
 */
export function useOutputPrivacy() {
  const kind = useSyncExternalStore(subscribe, () => route, () => route);
  const name = useSyncExternalStore(subscribe, () => routeName, () => routeName);
  const { privateOutputs } = usePreferences();
  const confirmed = kind === 'headphones' || (name !== '' && privateOutputs.includes(name));
  return { kind, name, private: confirmed, askable: !confirmed && (kind === 'bluetooth' || kind === 'other') };
}

export function forgetPrivateOutput(name: string) {
  savePreferences({ privateOutputs: getPreferences().privateOutputs.filter(item => item !== name) });
  applyPrivate();
}

export function confirmPrivateOutput(name: string) {
  const { privateOutputs } = getPreferences();
  if (name && !privateOutputs.includes(name)) savePreferences({ privateOutputs: [...privateOutputs, name].slice(-12) });
  applyPrivate();
}

export function resetDroneForTests() {
  playing = false;
  attached = false;
  route = 'speaker';
  routeName = '';
}
