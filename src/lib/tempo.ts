export const DEFAULT_BPM = 120;
export const MIN_BPM = 30;
export const MAX_BPM = 300;
export const TAP_RESET_MS = 2000;
const TAP_WINDOW = 8;

export function clampBpm(bpm: number): number {
  return Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));
}

export function bpmToIntervalMs(bpm: number): number {
  return 60_000 / clampBpm(bpm);
}

/**
 * Average of the latest taps (up to eight). Answers from the second tap so
 * tapping feels alive at once; a tap far off the running pace starts over.
 */
export function calculateTapTempo(timestamps: readonly number[]): number | null {
  if (timestamps.length < 2) return null;
  const recent = timestamps.slice(-TAP_WINDOW);
  const intervals = recent.slice(1).map((timestamp, index) => timestamp - recent[index]);
  if (intervals.some((interval) => interval <= 0)) return null;
  const average = intervals.reduce((sum, interval) => sum + interval, 0) / intervals.length;
  return clampBpm(60_000 / average);
}

/** Keeps the taps that belong to the current pace. */
export function nextTaps(taps: readonly number[], timestamp: number): number[] {
  const previous = taps.at(-1);
  if (previous === undefined || timestamp - previous > TAP_RESET_MS) return [timestamp];
  const interval = timestamp - previous;
  if (taps.length >= 2) {
    const last = previous - taps[taps.length - 2];
    if (interval > last * 1.6 || interval < last / 1.6) return [previous, timestamp];
  }
  return [...taps, timestamp].slice(-TAP_WINDOW);
}

export function interpolateTempoEaseOut(start: number, end: number, progress: number): number {
  const boundedProgress = Math.min(1, Math.max(0, progress));
  const easedProgress = 1 - (1 - boundedProgress) ** 2;
  return Math.round(start + (end - start) * easedProgress);
}

const MARKINGS: readonly [number, string][] = [
  [45, 'Grave'],
  [60, 'Largo'],
  [66, 'Larghetto'],
  [76, 'Adagio'],
  [108, 'Andante'],
  [120, 'Moderato'],
  [156, 'Allegro'],
  [176, 'Vivace'],
  [200, 'Presto'],
  [Infinity, 'Prestissimo'],
];

/**
 * The Italian tempo word a player would see printed above the staff. Markings
 * describe the felt beat: a cut-time march at 𝅗𝅥 = 120 is Allegro, 6/8 at ♩. = 100
 * is Andante. Eighth-note pulses (7/8 at ♪ = 210) have no single felt beat, so no word.
 */
export function tempoMarking(bpm: number, unit = 4, dotted = false): string {
  if (!dotted && unit >= 8) return '';
  return MARKINGS.find(([below]) => bpm < below)![1];
}
