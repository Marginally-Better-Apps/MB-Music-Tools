import Svg, { Circle, Ellipse, G, Path, Rect, Text as SvgText } from 'react-native-svg';

/** A note value: 2 = half, 4 = quarter, 8 = eighth, 16, 32. */
export type NoteValue = 2 | 4 | 8 | 16 | 32;
export type Figure = { value: NoteValue; count?: number; tuplet?: boolean; dotted?: boolean };

type NoteFigureProps = Figure & { color: string; height?: number };

const beamsOf = (value: NoteValue) => (value >= 8 ? Math.log2(value) - 2 : 0);

/**
 * Engraved-looking note values drawn as vectors, so they tint with the theme
 * and stay sharp at any size. Beamed groups show "how many clicks per beat"
 * the way a musician already reads it, in the meter's own note values.
 */
export function NoteFigure({ value, count = 1, tuplet = false, dotted = false, color, height = 28 }: NoteFigureProps) {
  const beams = beamsOf(value);
  const spacing = 11;
  const headWidth = 8.4;
  const single = count === 1;
  const viewWidth = (single ? (beams ? 16 : 12) : headWidth + spacing * (count - 1) + 2) + (dotted ? 5 : 0);
  const viewHeight = 30;
  const width = (height * viewWidth) / viewHeight;
  const stemTop = tuplet ? 8 : 4;
  const heads = Array.from({ length: count }, (_, index) => 4.6 + index * spacing);
  const hollow = value === 2;
  const last = heads[count - 1];

  return (
    <Svg width={width} height={height} viewBox={`0 0 ${viewWidth} ${viewHeight}`}>
      {heads.map((cx, index) => (
        <G key={index}>
          <Ellipse cx={cx} cy={25.2} rx={4.2} ry={2.9} fill={hollow ? 'none' : color} stroke={color} strokeWidth={hollow ? 1.4 : 0} transform={`rotate(-20 ${cx} 25.2)`} />
          <Rect x={cx + 3.1} y={stemTop} width={1.25} height={25 - stemTop} fill={color} />
        </G>
      ))}
      {!single &&
        Array.from({ length: beams }, (_, beam) => (
          <Rect key={beam} x={heads[0] + 3.1} y={stemTop + beam * 4.4} width={last - heads[0] + 1.25} height={2.6} fill={color} />
        ))}
      {single &&
        Array.from({ length: beams }, (_, flag) => (
          <Path key={flag} d={`M ${heads[0] + 4.3} ${stemTop + flag * 4.6} c 0.5 3.6 5.8 4.6 4.5 10.6 c 0.1 -4 -2.3 -5.8 -4.5 -6.4 z`} fill={color} />
        ))}
      {dotted && <Circle cx={last + 8.2} cy={24} r={1.5} fill={color} />}
      {tuplet && (
        <SvgText x={(heads[0] + last) / 2 + 3.7} y={5.6} fontSize={7} fontWeight="700" fontStyle="italic" fill={color} textAnchor="middle">
          3
        </SvgText>
      )}
    </Svg>
  );
}

/** What one beat is counted in: ♩ for x/4, ♪ for x/8, ♩. for compound meters counted in two. */
export function beatFigure(unit: number, dotted: boolean): Figure {
  if (dotted) return { value: 4, dotted: true };
  return { value: (unit <= 2 ? 2 : unit >= 32 ? 32 : unit) as NoteValue };
}

/** The clicks inside one beat, written in the meter's note values. */
export function subdivisionFigure(unit: number, rate: number, dotted: boolean): Figure {
  if (dotted) return rate === 1 ? { value: 4, dotted: true } : { value: 8, count: 3 };
  const base = Math.min(32, Math.max(2, unit)) as NoteValue;
  const half = Math.min(32, base * 2) as NoteValue;
  const quarter = Math.min(32, base * 4) as NoteValue;
  if (rate === 1) return { value: base };
  if (rate === 2) return { value: half, count: 2 };
  if (rate === 3) return { value: half, count: 3, tuplet: true };
  return { value: quarter, count: 4 };
}
