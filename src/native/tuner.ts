import { NativeModule, requireOptionalNativeModule } from 'expo-modules-core';
export type TunerStatus = 'idle' | 'listening' | 'denied' | 'unavailable';
export type TunerPermission = 'undetermined' | 'granted' | 'denied';
// One reading per analysis hop (~43 ms), even in silence. `frequency` is 0 when there is no pitch;
// otherwise 40-4200 Hz (up to a piccolo's C8). Always the built-in microphone.
// `held` is true when a metronome click hid the window and the reading repeats the last note;
// after 250 ms of that, held readings drop below 0.5 confidence and then clear like silence.
// Clicks are hidden on every output that may reach the microphone (speaker, Bluetooth, AirPlay,
// car, USB, HDMI); only through wired headphones, or an output confirmed private with
// `NativeMetronome.setOutputPrivate(true)`, is every window analysed whole. The session runs in
// measurement mode only while the tuner listens.
export type TunerPitchEvent = { frequency: number; confidence: number; level: number; held: boolean };
declare class TunerModule extends NativeModule<{
  onPitch: (event: TunerPitchEvent) => void;
  onStatus: (event: { status: TunerStatus }) => void;
}> {
  // Reads the microphone permission without prompting.
  permission(): TunerPermission;
  start(): Promise<TunerStatus>;
  stop(): Promise<void>;
}
export const NativeTuner = requireOptionalNativeModule<TunerModule>('NativeTuner');
