export const MIN_BEATS_PER_MEASURE = 1;
export const MAX_BEATS_PER_MEASURE = 32;
export const BEAT_UNITS = [2, 4, 8, 16] as const;

const NOTE_TYPE_NAMES: Record<number, string> = {
  1: 'whole note',
  2: 'half note',
  4: 'quarter note',
  8: 'eighth note',
  16: 'sixteenth note',
  32: 'thirty-second note',
};

export type TimeSignature = `${number}/${number}`;

export const DEFAULT_TIME_SIGNATURE: TimeSignature = '4/4';
export const METER_PRESETS: readonly TimeSignature[] = ['2/4', '3/4', '4/4', '6/8', '7/8'];

/** 0 silent, 1 soft, 2 normal, 3 strong. */
export type Accent = 0 | 1 | 2 | 3;
export const ACCENT_NAMES = ['muted', 'soft', 'normal', 'accented'] as const;

export function getBeatsPerMeasure(signature: TimeSignature): number {
  return Number(signature.split('/')[0]);
}

export function getBeatUnit(signature: TimeSignature): number {
  return Number(signature.split('/')[1]);
}

export function getNoteTypeName(unit: number): string {
  return NOTE_TYPE_NAMES[unit] ?? `${unit}th note`;
}

export function makeTimeSignature(beats: number, unit: number): TimeSignature {
  const count = Math.min(MAX_BEATS_PER_MEASURE, Math.max(MIN_BEATS_PER_MEASURE, Math.round(beats)));
  return `${count}/${unit}`;
}

/**
 * How the beats of a bar are felt. Eighth and sixteenth meters group in
 * threes (6/8 = 3+3) with a two where the count doesn't divide (7/8 = 2+2+3).
 * Quarter and half meters count every beat on its own.
 */
export function defaultGroups(signature: TimeSignature): number[] {
  const beats = getBeatsPerMeasure(signature);
  const unit = getBeatUnit(signature);
  if (unit < 8 || beats < 5) return [beats];
  if (beats % 3 === 0) return Array.from({ length: beats / 3 }, () => 3);
  if (beats === 5) return [3, 2];
  if (beats === 7) return [2, 2, 3];
  // As many threes as leave an even remainder, then twos: 8 = 3+3+2, 11 = 3+3+3+2.
  let threes = Math.floor(beats / 3);
  while (threes > 0 && (beats - threes * 3) % 2 !== 0) threes -= 1;
  return [...Array.from({ length: threes }, () => 3), ...Array.from({ length: (beats - threes * 3) / 2 }, () => 2)];
}

export function defaultAccents(signature: TimeSignature): Accent[] {
  const beats = getBeatsPerMeasure(signature);
  const groups = defaultGroups(signature);
  if (groups.length === 1 && groups[0] === beats && getBeatUnit(signature) < 8) {
    return Array.from({ length: beats }, (_, index) => (index === 0 ? 3 : 2));
  }
  const accents: Accent[] = Array.from({ length: beats }, () => 1);
  let start = 0;
  for (const size of groups) {
    accents[start] = 2;
    start += size;
  }
  accents[0] = 3;
  return accents;
}

export function isValidAccents(value: unknown, beats: number): value is Accent[] {
  return Array.isArray(value) && value.length === beats && value.every(level => level === 0 || level === 1 || level === 2 || level === 3);
}

/** Tap cycles: strong → normal → soft → muted → strong. */
export function cycleAccent(level: Accent): Accent {
  return level === 3 ? 2 : level === 2 ? 1 : level === 1 ? 0 : 3;
}

/**
 * Beats that start a visible group on the ring. Only eighth-note style meters
 * draw gaps; a gap opens before every beat louder than soft.
 */
export function groupStarts(signature: TimeSignature, accents: readonly Accent[]): boolean[] {
  const grouped = accents.length >= 5 && (getBeatUnit(signature) >= 8 || accents.some(level => level === 1));
  return accents.map((level, index) => index === 0 || (grouped && level >= 2));
}

/** 6/8, 9/8, 12/8: felt in dotted-quarter beats. */
export function isCompound(signature: TimeSignature) {
  const beats = getBeatsPerMeasure(signature);
  return getBeatUnit(signature) === 8 && beats >= 6 && beats % 3 === 0;
}

/** Accents for a grouping: strong first beat, normal group starts, soft inside. */
export function accentsFromGroups(groups: readonly number[]): Accent[] {
  const accents: Accent[] = [];
  groups.forEach((size, group) => {
    for (let index = 0; index < size; index += 1) accents.push(index === 0 ? (group === 0 ? 3 : 2) : 1);
  });
  return accents;
}

/** Groups read back from accents (a group starts at each beat louder than soft). */
export function groupsFromAccents(accents: readonly Accent[]): number[] {
  const groups: number[] = [];
  accents.forEach((level, index) => {
    if (index === 0 || level >= 2) groups.push(1);
    else groups[groups.length - 1] += 1;
  });
  return groups;
}

/**
 * The common ways to group an odd eighth-note bar, e.g. 7/8 as 2+2+3,
 * 2+3+2 or 3+2+2. Empty when there is only one sensible grouping.
 */
export function groupingOptions(signature: TimeSignature): number[][] {
  const beats = getBeatsPerMeasure(signature);
  const unit = getBeatUnit(signature);
  if (unit < 4 || beats < 5 || beats > 13 || isCompound(signature)) return [];
  // Quarter-note bars only group when odd: 5/4 as 3+2, 7/4 as 4+3.
  const base = unit === 4 ? (beats === 5 ? [3, 2] : beats === 7 ? [4, 3] : null) : defaultGroups(signature);
  if (!base) return [];
  const seen = new Set<string>();
  const options: number[][] = [];
  const rotate = (groups: number[]) => {
    for (let shift = 0; shift < groups.length; shift += 1) {
      const next = [...groups.slice(groups.length - shift), ...groups.slice(0, groups.length - shift)];
      const key = next.join('+');
      if (!seen.has(key)) { seen.add(key); options.push(next); }
    }
  };
  rotate(base);
  if (beats === 8 && unit >= 8) rotate([2, 2, 2, 2]);
  if (beats === 7 && unit === 4) rotate([2, 2, 3]);
  return options.slice(0, 4);
}

export function changeBeatCount(signature: TimeSignature, direction: -1 | 1): TimeSignature {
  return makeTimeSignature(getBeatsPerMeasure(signature) + direction, getBeatUnit(signature));
}

export function changeBeatUnit(signature: TimeSignature, direction: -1 | 1): TimeSignature {
  const currentIndex = Math.max(0, BEAT_UNITS.findIndex((unit) => unit === getBeatUnit(signature)));
  const nextIndex = Math.min(BEAT_UNITS.length - 1, Math.max(0, currentIndex + direction));
  return `${getBeatsPerMeasure(signature)}/${BEAT_UNITS[nextIndex]}`;
}

export function nextBeat(currentBeat: number, signature: TimeSignature): number {
  return (currentBeat % getBeatsPerMeasure(signature)) + 1;
}
