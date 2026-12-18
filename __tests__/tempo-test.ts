import { calculateTapTempo, clampBpm, nextTaps, tempoMarking } from '@/lib/tempo';

test('clamps to the supported range', () => {
  expect(clampBpm(10)).toBe(30);
  expect(clampBpm(999)).toBe(300);
  expect(clampBpm(72.4)).toBe(72);
});

test('answers from the second tap and averages the rest', () => {
  expect(calculateTapTempo([0])).toBeNull();
  expect(calculateTapTempo([0, 500])).toBe(120);
  expect(calculateTapTempo([0, 500, 1000, 1500, 2000])).toBe(120);
});

test('a tap far off the running pace starts a new measurement', () => {
  let taps: number[] = [];
  for (const time of [0, 500, 1000, 1500]) taps = nextTaps(taps, time);
  expect(taps).toHaveLength(4);
  taps = nextTaps(taps, 1750);
  expect(taps).toEqual([1500, 1750]);
  taps = nextTaps(taps, 5000);
  expect(taps).toEqual([5000]);
});

test('keeps at most eight taps', () => {
  let taps: number[] = [];
  for (let index = 0; index < 12; index += 1) taps = nextTaps(taps, index * 600);
  expect(taps).toHaveLength(8);
  expect(calculateTapTempo(taps)).toBe(100);
});

test('names the tempo the way a score would', () => {
  expect(tempoMarking(40)).toBe('Grave');
  expect(tempoMarking(72)).toBe('Adagio');
  expect(tempoMarking(96)).toBe('Andante');
  expect(tempoMarking(120)).toBe('Allegro');
  expect(tempoMarking(184)).toBe('Presto');
  expect(tempoMarking(240)).toBe('Prestissimo');
});

test('tempo words follow the felt beat', () => {
  expect(tempoMarking(120, 2)).toBe('Allegro');
  expect(tempoMarking(100, 8, true)).toBe('Andante');
  expect(tempoMarking(210, 8)).toBe('');
});
