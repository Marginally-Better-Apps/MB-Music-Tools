import { describeCents, frequencyToPitch, midiToNote, speakNote } from '@/lib/pitch';

test('concert A and half-step boundaries retain honest sounding cents', () => {
  expect(frequencyToPitch(440)).toEqual({ note: 'A4', cents: 0 });
  expect(frequencyToPitch(440 * 2 ** (49 / 1200))?.cents).toBe(49);
  expect(frequencyToPitch(440 * 2 ** (51 / 1200))?.note).toBe('B♭4');
  expect(frequencyToPitch(440 * 2 ** (-12 / 1200))?.cents).toBe(-12);
});

test('written notes transpose without changing sounding cents', () => {
  expect(frequencyToPitch(233.08188, { transposition: 'bb' })).toEqual({ note: 'C4', cents: 0 });
  expect(frequencyToPitch(311.12698, { transposition: 'eb' })).toEqual({ note: 'C5', cents: 0 });
  expect(frequencyToPitch(174.61412, { transposition: 'f' })).toEqual({ note: 'C4', cents: 0 });
  expect(frequencyToPitch(442, { transposition: 'bb' })?.cents).toBe(frequencyToPitch(442)?.cents);
});

test('tenor and baritone sax read in the right octave', () => {
  // Concert B♭3 is a written C5 on tenor sax (a major ninth above).
  expect(frequencyToPitch(233.08188, { transposition: 'bb8' })?.note).toBe('C5');
  // Concert E♭3 is a written C5 on baritone sax (an octave and a sixth above).
  expect(frequencyToPitch(155.56349, { transposition: 'eb8' })?.note).toBe('C5');
});

test('reference pitch moves every note and spelling follows the setting', () => {
  expect(frequencyToPitch(442, { a4: 442 })).toEqual({ note: 'A4', cents: 0 });
  expect(frequencyToPitch(440, { a4: 442 })?.cents).toBe(-8);
  expect(frequencyToPitch(466.16376, { spelling: 'sharps' })?.note).toBe('A♯4');
  expect(midiToNote(61, 'flats')).toEqual({ name: 'D♭', octave: 4 });
});

test('reaches tuba and bass lows and piccolo highs', () => {
  expect(frequencyToPitch(41.2034)?.note).toBe('E1');
  expect(frequencyToPitch(2093.005)?.note).toBe('C7');
});

test.each([0, -440, NaN, Infinity, 30, 5000])('rejects invalid or out-of-range frequency %s', frequency => {
  expect(frequencyToPitch(frequency)).toBeNull();
});

test('describes the cents in words a beginner can act on', () => {
  expect(describeCents(-12.4, false)).toBe('12¢ flat');
  expect(describeCents(7.6, false)).toBe('8¢ sharp');
  expect(describeCents(2, true)).toBe('in tune');
  expect(speakNote({ name: 'B♭', octave: 3 })).toBe('B flat 3');
});
