import Svg, { Path, Rect } from 'react-native-svg';

/** Engraved flat and sharp signs. System fonts draw them as a lowercase b and a hash. */
export function Accidental({ kind, color, height }: { kind: 'flat' | 'sharp'; color: string; height: number }) {
  if (kind === 'flat') {
    return (
      <Svg width={(height * 10) / 24} height={height} viewBox="0 0 10 24">
        <Rect x={1} y={0} width={1.7} height={24} fill={color} />
        <Path d="M2.7 14.4 C 5.8 11.6 9.6 12.4 8.9 15.9 C 8.3 18.9 5.2 21.3 2.7 23.8 L 2.7 21.5 C 4.6 19.7 6.7 17.8 6.9 16 C 7.1 14.1 5.1 13.6 2.7 15.9 Z" fill={color} />
      </Svg>
    );
  }
  return (
    <Svg width={(height * 12) / 24} height={height} viewBox="0 0 12 24">
      <Rect x={3.3} y={1.5} width={1.4} height={21} fill={color} />
      <Rect x={7.3} y={0.5} width={1.4} height={21} fill={color} />
      <Path d="M1 9.6 L11 7 L11 9.9 L1 12.5 Z" fill={color} />
      <Path d="M1 15.8 L11 13.2 L11 16.1 L1 18.7 Z" fill={color} />
    </Svg>
  );
}

/** Splits "B♭" into the letter and its accidental. */
export function splitNote(name: string): { letter: string; accidental: 'flat' | 'sharp' | null } {
  const accidental = name.includes('♭') ? 'flat' : name.includes('♯') ? 'sharp' : null;
  return { letter: name.replace(/[♭♯]/g, ''), accidental };
}
