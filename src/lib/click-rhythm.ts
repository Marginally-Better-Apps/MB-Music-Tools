/** Clicks per beat. The beat itself always sounds; subdivisions fill between. */
export const CLICK_RHYTHMS = [
  { id: 'quarter', label: 'Beats only', rate: 1 },
  { id: 'eighth', label: 'Two per beat', rate: 2 },
  { id: 'triplet', label: 'Triplets', rate: 3 },
  { id: 'sixteenth', label: 'Four per beat', rate: 4 },
] as const;

export type ClickRhythm = (typeof CLICK_RHYTHMS)[number]['id'];

export const DEFAULT_CLICK_RHYTHM: ClickRhythm = 'quarter';

export function getClickRate(rhythm: ClickRhythm): number {
  return CLICK_RHYTHMS.find(({ id }) => id === rhythm)?.rate ?? 1;
}

export function getBeatPhaseCount(rhythm: ClickRhythm): number {
  return getClickRate(rhythm);
}

export function clickIntervalMs(beatIntervalMs: number, rhythm: ClickRhythm): number {
  return beatIntervalMs / getClickRate(rhythm);
}
