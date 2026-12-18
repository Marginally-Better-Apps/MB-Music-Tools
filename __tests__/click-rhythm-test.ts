import { CLICK_RHYTHMS, clickIntervalMs, getBeatPhaseCount, getClickRate } from '@/lib/click-rhythm';

test('offers beats, twos, triplets and fours', () => {
  expect(CLICK_RHYTHMS.map(option => option.rate)).toEqual([1, 2, 3, 4]);
});

test.each(CLICK_RHYTHMS.map(option => [option.id, option.rate] as const))('%s clicks %d times per beat', (id, rate) => {
  expect(getClickRate(id)).toBe(rate);
  expect(getBeatPhaseCount(id)).toBe(rate);
  expect(clickIntervalMs(600, id)).toBeCloseTo(600 / rate);
});
