import { decodePreferences, defaults, getPreferences, Preferences, savePreferences } from '@/lib/preferences';
jest.mock('@/native/metronome', () => ({ NativeMetronome: { readPreferences: () => null, writePreferences: jest.fn() } }));

test('fresh and corrupt installs recover safe defaults', () => {
  for (const raw of [null, '', '{', 'null', '[]', '42']) expect(decodePreferences(raw)).toEqual(defaults);
});

test('restores the entire practice setup', () => {
  const saved: Preferences = {
    ...defaults,
    bpm: 72,
    timeSignature: '7/8',
    clickRhythm: 'triplet',
    accents: { '7/8': [3, 1, 1, 2, 1, 2, 0] },
    sound: 'click',
    haptics: true,
    gapOn: 2,
    gapOff: 1,
    transposition: 'bb8',
    a4: 442,
    spelling: 'sharps',
    appearance: 'dark',
    tool: 'both',
  };
  expect(decodePreferences(JSON.stringify(saved))).toEqual(saved);
  savePreferences(saved);
  expect(getPreferences()).toEqual(saved);
  const stored = jest.requireMock('@/native/metronome').NativeMetronome.writePreferences.mock.calls.at(-1)[0];
  expect(decodePreferences(stored)).toEqual(saved);
});

test('validates each field without losing other preferences', () => {
  expect(decodePreferences(JSON.stringify({ bpm: -4, timeSignature: '33/3', clickRhythm: 'bad', transposition: 'x', appearance: 'pink', a4: 500, sound: 'gong', tool: 'drum' }))).toEqual(defaults);
  expect(decodePreferences(JSON.stringify({ bpm: 82, timeSignature: '5/8' }))).toEqual({ ...defaults, bpm: 82, timeSignature: '5/8' });
  expect(decodePreferences(JSON.stringify({ accents: { '4/4': [3, 2], '3/4': [3, 0, 9], '2/4': [1, 0] } })).accents).toEqual({ '2/4': [1, 0] });
});

test('1.0 preferences carry over', () => {
  const legacy = { bpm: 90, timeSignature: '6/8', clickRhythm: 'half', transposition: 'eb', appearance: 'light' };
  expect(decodePreferences(JSON.stringify(legacy))).toEqual({ ...defaults, bpm: 90, timeSignature: '6/8', transposition: 'eb', appearance: 'light' });
});
