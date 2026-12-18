/**
 * Apple's own neutrals (system backgrounds, labels and fills) with one accent:
 * brass, for the single moment that matters — in tune, on the beat. Controls
 * float on Liquid Glass; content sits on the plain background.
 */

import '@/global.css';

import { Platform } from 'react-native';

export const Colors = {
  light: {
    bg: '#FFFFFF',
    surface: '#EEEEF0',
    surface2: '#E3E3E8',
    /** The raised pill that marks a selected segment. */
    selected: '#FFFFFF',
    /** A translucent system fill, for the selected item in a glass bar. */
    fill: 'rgba(120,120,128,0.16)',
    ink: '#000000',
    ink2: '#5B5B60',
    ink3: '#6E6E73',
    line: '#C7C7CC',
    hairline: '#D8D8DC',
    brass: '#A86F0B',
    brassInk: '#000000',
    brassText: '#7A5004',
    brassSoft: '#F6E7C8',
    corona: '#E8A93A',
    halo: '#A86F0B',
  },
  dark: {
    bg: '#000000',
    surface: '#1C1C1E',
    surface2: '#2C2C2E',
    selected: '#636366',
    fill: 'rgba(120,120,128,0.32)',
    ink: '#FFFFFF',
    ink2: '#AEAEB2',
    ink3: '#98989D',
    line: '#48484A',
    hairline: '#2C2C2E',
    brass: '#F2B544',
    brassInk: '#1B1408',
    brassText: '#F2B544',
    brassSoft: '#3A2C12',
    corona: '#FFD27A',
    halo: '#FFD27A',
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;
export type Palette = { [K in ThemeColor]: string };

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    serif: 'ui-serif',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

/** Physical spring for anything a hand or a voice drives. */
export const FollowSpring = { stiffness: 170, damping: 22, mass: 1 } as const;
/** Soft spring while locked, so tiny residual jitter barely moves the disc. */
export const LockedSpring = { stiffness: 140, damping: 24, mass: 1 } as const;
/** Snappier spring for the lock moment. */
export const SnapSpring = { stiffness: 420, damping: 32, mass: 1 } as const;
