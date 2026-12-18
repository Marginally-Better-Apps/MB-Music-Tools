import {
  accentsFromGroups,
  changeBeatCount,
  groupingOptions,
  groupsFromAccents,
  isCompound,
  changeBeatUnit,
  cycleAccent,
  defaultAccents,
  defaultGroups,
  groupStarts,
  isValidAccents,
  makeTimeSignature,
  nextBeat,
} from '@/lib/time-signature';

test('simple meters accent only the downbeat', () => {
  expect(defaultAccents('4/4')).toEqual([3, 2, 2, 2]);
  expect(defaultAccents('3/4')).toEqual([3, 2, 2]);
  expect(defaultAccents('2/2')).toEqual([3, 2]);
});

test('compound meters are felt in threes', () => {
  expect(defaultGroups('6/8')).toEqual([3, 3]);
  expect(defaultAccents('6/8')).toEqual([3, 1, 1, 2, 1, 1]);
  expect(defaultGroups('9/8')).toEqual([3, 3, 3]);
  expect(defaultGroups('12/8')).toEqual([3, 3, 3, 3]);
});

test('odd meters group in twos and threes', () => {
  expect(defaultGroups('5/8')).toEqual([3, 2]);
  expect(defaultGroups('7/8')).toEqual([2, 2, 3]);
  expect(defaultAccents('7/8')).toEqual([3, 1, 2, 1, 2, 1, 1]);
  expect(defaultGroups('11/8').reduce((sum, size) => sum + size, 0)).toBe(11);
  expect(defaultGroups('3/8')).toEqual([3]);
});

test('the ring opens a gap before each loud beat in eighth-note meters only', () => {
  expect(groupStarts('6/8', defaultAccents('6/8'))).toEqual([true, false, false, true, false, false]);
  expect(groupStarts('4/4', [3, 3, 2, 2])).toEqual([true, false, false, false]);
});

test('tapping a beat cycles strong, normal, soft, muted', () => {
  expect([3, 2, 1, 0].map(level => cycleAccent(level as 0 | 1 | 2 | 3))).toEqual([2, 1, 0, 3]);
  expect(isValidAccents([3, 0, 1], 3)).toBe(true);
  expect(isValidAccents([3, 4], 2)).toBe(false);
  expect(isValidAccents([3, 2], 3)).toBe(false);
});

test('meters stay inside their bounds', () => {
  expect(makeTimeSignature(40, 4)).toBe('32/4');
  expect(changeBeatCount('1/4', -1)).toBe('1/4');
  expect(changeBeatUnit('4/4', 1)).toBe('4/8');
  expect(changeBeatUnit('4/16', 1)).toBe('4/16');
  expect(changeBeatUnit('4/2', -1)).toBe('4/2');
  expect(nextBeat(4, '4/4')).toBe(1);
});

test('odd eighth meters offer their common groupings', () => {
  expect(groupingOptions('7/8')).toEqual([[2, 2, 3], [3, 2, 2], [2, 3, 2]]);
  expect(groupingOptions('5/8')).toEqual([[3, 2], [2, 3]]);
  expect(groupingOptions('8/8')).toContainEqual([3, 3, 2]);
  expect(groupingOptions('8/8')).toContainEqual([2, 2, 2, 2]);
  expect(groupingOptions('4/4')).toEqual([]);
  expect(groupingOptions('6/8')).toEqual([]);
});

test('groupings and accents convert both ways', () => {
  expect(accentsFromGroups([3, 2, 2])).toEqual([3, 1, 1, 2, 1, 2, 1]);
  expect(groupsFromAccents([3, 1, 1, 2, 1, 2, 1])).toEqual([3, 2, 2]);
  expect(isCompound('6/8')).toBe(true);
  expect(isCompound('12/8')).toBe(true);
  expect(isCompound('3/8')).toBe(false);
  expect(isCompound('6/4')).toBe(false);
});

test('odd quarter-note bars group too, and draw their groups', () => {
  expect(groupingOptions('5/4')).toEqual([[3, 2], [2, 3]]);
  expect(groupingOptions('7/4')).toContainEqual([4, 3]);
  expect(groupingOptions('4/4')).toEqual([]);
  expect(groupStarts('5/4', accentsFromGroups([3, 2]))).toEqual([true, false, false, true, false]);
  expect(groupStarts('5/4', [3, 2, 2, 2, 2])).toEqual([true, false, false, false, false]);
});
