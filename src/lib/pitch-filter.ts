import { frequencyToMidi, MAX_FREQUENCY, MIN_FREQUENCY } from '@/lib/pitch';

/** Enter the lock inside ±3¢, leave it only past ±5¢. */
export const LOCK_CENTS = 3;
export const RELEASE_CENTS = 5;
/** Readings below this confidence never move the display. */
export const MIN_CONFIDENCE = 0.72;
/** Past this distance from the shown note, switch notes at once. */
const SWITCH_NOW_CENTS = 55;
/** Otherwise a new nearest note must win this many frames in a row. */
const SWITCH_FRAMES = 3;

/**
 * One-Euro filter: heavy smoothing while a note is held still,
 * light smoothing while it moves, so the disc is calm and never laggy.
 */
export class OneEuro {
  private value: number | null = null;
  private derivative = 0;
  private lastTime = 0;
  constructor(private minCutoff = 1.0, private beta = 0.015, private derivativeCutoff = 1.0) {}

  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  reset() { this.value = null; this.derivative = 0; }

  filter(next: number, timeMs: number) {
    if (this.value === null) { this.value = next; this.lastTime = timeMs; return next; }
    const dt = Math.max(1e-3, (timeMs - this.lastTime) / 1000);
    this.lastTime = timeMs;
    const rawDerivative = (next - this.value) / dt;
    this.derivative += OneEuro.alpha(this.derivativeCutoff, dt) * (rawDerivative - this.derivative);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.derivative);
    this.value += OneEuro.alpha(cutoff, dt) * (next - this.value);
    return this.value;
  }
}

export type TrackedPitch = { midi: number; cents: number; frequency: number };

/** Turns raw detector frames into a stable note and smooth, honest cents. */
export class PitchTracker {
  private midi: number | null = null;
  private challenger: number | null = null;
  private challengerFrames = 0;
  private cents = new OneEuro();

  reset() { this.midi = null; this.challenger = null; this.challengerFrames = 0; this.cents.reset(); }

  /** Returns null when the frame should not move the display. */
  push(frequency: number, confidence: number, a4: number, timeMs: number): TrackedPitch | null {
    if (!(frequency >= MIN_FREQUENCY && frequency <= MAX_FREQUENCY) || confidence < MIN_CONFIDENCE) return null;
    const exact = frequencyToMidi(frequency, a4);
    const nearest = Math.round(exact);
    if (this.midi === null || Math.abs(exact - this.midi) * 100 > SWITCH_NOW_CENTS) {
      this.switchTo(nearest);
    } else if (nearest !== this.midi) {
      if (nearest === this.challenger) this.challengerFrames += 1;
      else { this.challenger = nearest; this.challengerFrames = 1; }
      if (this.challengerFrames >= SWITCH_FRAMES) this.switchTo(nearest);
    } else {
      this.challenger = null;
      this.challengerFrames = 0;
    }
    const midi = this.midi!;
    return { midi, cents: this.cents.filter((exact - midi) * 100, timeMs), frequency };
  }

  private switchTo(midi: number) {
    this.midi = midi;
    this.challenger = null;
    this.challengerFrames = 0;
    this.cents.reset();
  }
}

/** Lock hysteresis: easy to fall into, hard to wobble out of. */
export function nextLocked(locked: boolean, cents: number | null) {
  if (cents === null) return false;
  return locked ? Math.abs(cents) <= RELEASE_CENTS : Math.abs(cents) <= LOCK_CENTS;
}
