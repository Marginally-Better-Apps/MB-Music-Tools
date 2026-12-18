import { frequencyToMidi, midiToFrequency } from '@/lib/pitch';
import { nextLocked, OneEuro, PitchTracker } from '@/lib/pitch-filter';

const at = (midi: number, cents: number) => midiToFrequency(midi + cents / 100);

test('One-Euro filter calms jitter on a held note', () => {
  const filter = new OneEuro();
  const values = Array.from({ length: 40 }, (_, index) => filter.filter(index % 2 ? 4 : -4, index * 43));
  expect(Math.max(...values.slice(20).map(Math.abs))).toBeLessThan(2);
});

test('a note on the boundary does not flip until the new note wins three frames', () => {
  const tracker = new PitchTracker();
  expect(tracker.push(at(69, 40), 0.95, 440, 0)?.midi).toBe(69);
  expect(tracker.push(at(69, 52), 0.95, 440, 43)?.midi).toBe(69);
  expect(tracker.push(at(69, 53), 0.95, 440, 86)?.midi).toBe(69);
  const reading = tracker.push(at(69, 54), 0.95, 440, 129);
  expect(reading?.midi).toBe(70);
});

test('a real jump switches notes at once', () => {
  const tracker = new PitchTracker();
  tracker.push(440, 0.95, 440, 0);
  expect(tracker.push(midiToFrequency(76), 0.95, 440, 43)?.midi).toBe(76);
});

test('low-confidence frames never move the display', () => {
  const tracker = new PitchTracker();
  expect(tracker.push(440, 0.4, 440, 0)).toBeNull();
  expect(tracker.push(0, 0, 440, 0)).toBeNull();
});

test('cents follow the reference pitch', () => {
  const tracker = new PitchTracker();
  const reading = tracker.push(442, 0.95, 442, 0)!;
  expect(reading.midi).toBe(69);
  expect(Math.abs(reading.cents)).toBeLessThan(0.01);
  expect(frequencyToMidi(442, 442)).toBe(69);
});

test('lock enters at 3 cents and only releases past 5', () => {
  expect(nextLocked(false, 3.5)).toBe(false);
  expect(nextLocked(false, -2.9)).toBe(true);
  expect(nextLocked(true, 4.5)).toBe(true);
  expect(nextLocked(true, -5.5)).toBe(false);
  expect(nextLocked(true, null)).toBe(false);
});
