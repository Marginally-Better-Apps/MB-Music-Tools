export type Transposition = 'concert' | 'bb' | 'bb8' | 'eb' | 'eb8' | 'f';
export type Spelling = 'flats' | 'sharps';

/** Semitones added to the sounding pitch to get the written note. */
export const TRANSPOSITIONS: readonly { id: Transposition; key: string; short: string; instruments: string; offset: number }[] = [
  { id: 'concert', key: 'C', short: 'Concert', instruments: 'Concert pitch: piano, flute, oboe, strings, trombone', offset: 0 },
  { id: 'bb', key: 'B-flat', short: 'Clarinet', instruments: 'Clarinet, trumpet, soprano sax', offset: 2 },
  { id: 'bb8', key: 'B-flat', short: 'Tenor sax', instruments: 'Tenor sax, bass clarinet', offset: 14 },
  { id: 'eb', key: 'E-flat', short: 'Alto sax', instruments: 'Alto sax, E-flat clarinet', offset: 9 },
  { id: 'eb8', key: 'E-flat', short: 'Bari sax', instruments: 'Baritone sax', offset: 21 },
  { id: 'f', key: 'F', short: 'Horn', instruments: 'Horn, English horn', offset: 7 },
];

const FLATS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const SHARPS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

export const MIN_FREQUENCY = 40;
export const MAX_FREQUENCY = 4200;
export const MIN_A4 = 430;
export const MAX_A4 = 450;

export function transpositionOffset(transposition: Transposition) {
  return TRANSPOSITIONS.find(option => option.id === transposition)?.offset ?? 0;
}

/** Fractional MIDI number for a frequency, relative to the chosen A4. */
export function frequencyToMidi(frequency: number, a4 = 440) {
  return 69 + 12 * Math.log2(frequency / a4);
}

export function midiToFrequency(midi: number, a4 = 440) {
  return a4 * 2 ** ((midi - 69) / 12);
}

export type NoteName = { name: string; octave: number };

export function midiToNote(midi: number, spelling: Spelling = 'flats'): NoteName {
  const names = spelling === 'sharps' ? SHARPS : FLATS;
  const index = ((midi % 12) + 12) % 12;
  return { name: names[index], octave: Math.floor(midi / 12) - 1 };
}

export function formatNote(note: NoteName) {
  return `${note.name}${note.octave}`;
}

export type PitchOptions = { transposition?: Transposition; a4?: number; spelling?: Spelling };

/** The written note and the honest (sounding) cents for a frequency. */
export function frequencyToPitch(frequency: number, { transposition = 'concert', a4 = 440, spelling = 'flats' }: PitchOptions = {}): { note: string; cents: number } | null {
  if (!Number.isFinite(frequency) || frequency < MIN_FREQUENCY || frequency > MAX_FREQUENCY) return null;
  const exact = frequencyToMidi(frequency, a4);
  const sounding = Math.round(exact);
  const written = midiToNote(sounding + transpositionOffset(transposition), spelling);
  return { note: formatNote(written), cents: Math.round((exact - sounding) * 100) || 0 };
}

/** Plain words a beginner can act on. */
export function describeCents(cents: number, inTune: boolean) {
  if (inTune) return 'in tune';
  const amount = Math.abs(Math.round(cents));
  return `${amount}¢ ${cents < 0 ? 'flat' : 'sharp'}`;
}

/** Spoken form, e.g. "B flat 4". */
export function speakNote(note: NoteName) {
  return `${note.name.replace('♭', ' flat').replace('♯', ' sharp')} ${note.octave}`;
}

/** How far each just interval sits from equal temperament, in cents, by semitones above the drone. */
export const JUST_OFFSETS = [0, 11.73, 3.91, 15.64, -13.69, -1.96, -9.78, 1.96, 13.69, -15.64, 17.6, -11.73] as const;
export const INTERVAL_NAMES = ['unison', 'minor 2nd', 'major 2nd', 'minor 3rd', 'major 3rd', 'perfect 4th', 'tritone', 'perfect 5th', 'minor 6th', 'major 6th', 'minor 7th', 'major 7th'] as const;
export const INTERVAL_SHORT = ['unison', 'm2', 'M2', 'm3', 'M3', 'P4', 'TT', 'P5', 'm6', 'M6', 'm7', 'M7'] as const;

/** The interval from a drone to a played note, and where a just version of it sits. */
export function intervalAbove(droneMidi: number, midi: number) {
  const semitones = (((midi - droneMidi) % 12) + 12) % 12;
  return { semitones, name: INTERVAL_NAMES[semitones], short: INTERVAL_SHORT[semitones], justOffset: JUST_OFFSETS[semitones] };
}
