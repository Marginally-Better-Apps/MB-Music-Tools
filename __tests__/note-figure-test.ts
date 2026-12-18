import { beatFigure, subdivisionFigure } from '@/components/note-figure';

test('subdivisions are written in the meter’s own note values', () => {
  expect(subdivisionFigure(4, 1, false)).toEqual({ value: 4 });
  expect(subdivisionFigure(4, 2, false)).toEqual({ value: 8, count: 2 });
  expect(subdivisionFigure(4, 3, false)).toEqual({ value: 8, count: 3, tuplet: true });
  expect(subdivisionFigure(4, 4, false)).toEqual({ value: 16, count: 4 });
  // In 7/8 the beat is an eighth, so two clicks per beat are sixteenths.
  expect(subdivisionFigure(8, 2, false)).toEqual({ value: 16, count: 2 });
  expect(subdivisionFigure(2, 2, false)).toEqual({ value: 4, count: 2 });
});

test('compound meters counted in two show dotted quarters and eighths', () => {
  expect(beatFigure(8, true)).toEqual({ value: 4, dotted: true });
  expect(beatFigure(8, false)).toEqual({ value: 8 });
  expect(subdivisionFigure(8, 1, true)).toEqual({ value: 4, dotted: true });
  expect(subdivisionFigure(8, 3, true)).toEqual({ value: 8, count: 3 });
});
