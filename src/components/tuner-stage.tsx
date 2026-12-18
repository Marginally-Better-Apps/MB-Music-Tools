import { useEffect } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  interpolateColor,
  SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Line, Path, Rect } from 'react-native-svg';

import { Accidental, splitNote } from '@/components/accidental';
import { Fonts, FollowSpring, LockedSpring } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { spokenCloseness, TunerPermission, TunerReading } from '@/hooks/use-tuner';
import { formatNote, NoteName, speakNote } from '@/lib/pitch';
import { LOCK_CENTS } from '@/lib/pitch-filter';
import { usePreferences } from '@/lib/preferences';
import { TunerStatus } from '@/native/tuner';

const AnimatedPath = Animated.createAnimatedComponent(Path);
/** Half the gauge's sweep, in degrees: −50¢ sits this far left of straight up, +50¢ this far right. */
export const SWEEP_DEGREES = 56;
/** Seconds of pitch history drawn under the gauge. */
const TRACE_SECONDS = 6;
/** Below this, frames are close enough together that another sample adds nothing. */
const TRACE_SAMPLE_MS = 12;

/**
 * Needle angle in degrees for a cents value. Slightly expanded around zero
 * (like a VU meter's scale), so the last few cents still move the needle visibly.
 */
export function needleAngle(cents: number) {
  'worklet';
  const amount = Math.min(Math.abs(cents), 50) / 50;
  return Math.sign(cents) * SWEEP_DEGREES * amount ** 0.75;
}

/**
 * Trace height for a cents value: linear inside ±10¢ (60% of the room, where tuning
 * happens), compressed beyond it up to ±50¢ so big misses still show their size.
 */
export function traceY(cents: number, height: number) {
  'worklet';
  const amount = Math.min(Math.abs(cents), 50);
  const share = amount <= 10 ? (amount / 10) * 0.6 : 0.6 + ((amount - 10) / 40) * 0.4;
  return height / 2 - Math.sign(cents) * share * (height / 2 - 3);
}

/** "+2.4¢" with a real minus sign. */
export function fineCents(cents: number) {
  const rounded = Math.round(cents * 10) / 10;
  return `${rounded < 0 ? '−' : '+'}${Math.abs(rounded).toFixed(1)}¢`;
}

function polar(cx: number, cy: number, r: number, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  return { x: cx + r * Math.sin(radians), y: cy - r * Math.cos(radians) };
}

function arcPath(cx: number, cy: number, r: number, from: number, to: number) {
  const a = polar(cx, cy, r, from);
  const b = polar(cx, cy, r, to);
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 0 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

type TunerStageProps = {
  width: number;
  height: number;
  status: TunerStatus;
  permission: TunerPermission;
  reading: TunerReading | null;
  live: boolean;
  locked: boolean;
  steady: boolean;
  cents: SharedValue<number>;
  level: SharedValue<number>;
  presence: SharedValue<number>;
  lockedValue: SharedValue<number>;
  /** Listening against a sounding drone (headphones). */
  against?: NoteName | null;
  /** The microphone is resting after a long silence. */
  paused?: boolean;
  onResume?: () => void;
  /** A reference drone is sounding: show the target instead of listening. */
  drone?: { note: NoteName; concert: NoteName; frequency: number } | null;
  onRequestAccess: () => void;
};

/**
 * A classic tuner gauge: the note on top, a needle that swings over a scale from
 * flat to sharp, and the in-tune zone at the top of the arc. In tune, the needle,
 * the zone and the note turn brass. Under it, the last six seconds of pitch.
 */
export function TunerStage(props: TunerStageProps) {
  const { width, height, status, permission, reading, live, locked, steady, cents, level, presence, lockedValue, drone, against, paused, onResume, onRequestAccess } = props;
  const theme = useTheme();
  const { a4, transposition } = usePreferences();
  const reduceMotion = useReducedMotion();

  const blocked = permission === 'denied' || status === 'denied' || status === 'unavailable';
  const waiting = permission === 'undetermined';
  const listening = status === 'listening' && !paused && !blocked && !waiting && !drone;

  // Sizes: the note and the gauge come first; the history only when there is room for it.
  const noteSize = Math.round(Math.max(56, Math.min(132, height * 0.15, width * 0.26)));
  const cueSize = Math.round(Math.max(20, Math.min(30, height * 0.04)));
  const fixed = noteSize * 1.15 + cueSize * 1.3 + 22 + 44;
  const sweepWidth = 2 * Math.sin((SWEEP_DEGREES * Math.PI) / 180);
  const radiusFor = (trace: number) => Math.round(Math.max(90, Math.min((width - 64) / sweepWidth, (height - fixed - trace) / 1.08, 300)));
  const wantedTrace = Math.round(Math.min(96, Math.max(56, height * 0.1))) + 18;
  const traceRoom = radiusFor(wantedTrace) >= 130 && radiusFor(wantedTrace) >= radiusFor(0) * 0.8 ? wantedTrace : 0;
  const traceHeight = traceRoom ? traceRoom - 18 : 0;
  const radius = radiusFor(traceRoom);
  const gaugeWidth = Math.round(radius * sweepWidth + 56);
  const gaugeHeight = Math.round(radius + 34);
  const cx = gaugeWidth / 2;
  const cy = radius + 16;
  const traceWidth = Math.min(width - 56, 520);

  const side = live && reading && !locked ? (reading.cents < 0 ? 'flat' : 'sharp') : null;

  // The needle follows the voice with a physical spring; in tune it settles more softly.
  // With no note at all it rests at zero.
  const resting = useSharedValue(1);
  useEffect(() => { resting.set(reading || drone ? 0 : 1); }, [reading, drone, resting]);
  const needle = useDerivedValue(() => {
    const target = resting.value ? 0 : needleAngle(cents.value);
    if (reduceMotion) return target;
    return withSpring(target, lockedValue.value ? LockedSpring : FollowSpring);
  });
  const lockMix = useDerivedValue(() => withTiming(lockedValue.value, { duration: lockedValue.value ? 140 : 260 }));
  const needleLength = radius - 14;
  const needleStyle = useAnimatedStyle(() => ({
    opacity: drone ? 0 : 0.2 + presence.value * 0.8,
    backgroundColor: interpolateColor(lockMix.value, [0, 1], [theme.ink, theme.brass]),
    transform: [{ rotate: `${needle.value}deg` }],
  }));
  const zoneStyle = useAnimatedStyle(() => ({ opacity: 0.3 + lockMix.value * 0.7 }));
  const noteStyle = useAnimatedStyle(() => ({ color: interpolateColor(lockMix.value, [0, 1], [theme.ink, theme.brassText]) }));
  // The pivot breathes with the room while it waits, so silence never looks broken.
  const breath = useDerivedValue(() => withTiming(level.value, { duration: 90 }));
  const pivotStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(lockMix.value, [0, 1], [theme.ink, theme.brass]),
    transform: [{ scale: reduceMotion ? 1 : 1 + breath.value * (1 - presence.value) * 0.6 }],
  }));

  // Pitch history, sampled every frame from the needle itself, so it moves exactly like the needle.
  const liveValue = useSharedValue(0);
  useEffect(() => { liveValue.set(live ? 1 : 0); }, [live, liveValue]);
  const clock = useSharedValue(0);
  const samples = useSharedValue<{ t: number[]; c: number[] }>({ t: [], c: [] });
  const traceLoop = useFrameCallback(frame => {
    const now = frame.timestamp;
    const history = samples.value;
    const last = history.t.length ? history.t[history.t.length - 1] : 0;
    if (now - last >= TRACE_SAMPLE_MS) {
      // Back from angle to cents, so the history uses its own (finer) scale.
      const angle = needle.value;
      const value = liveValue.value ? Math.sign(angle) * 50 * (Math.abs(angle) / SWEEP_DEGREES) ** (1 / 0.75) : NaN;
      samples.modify(s => {
        'worklet';
        s.t.push(now);
        s.c.push(value);
        while (s.t.length && now - s.t[0] > TRACE_SECONDS * 1000 + 100) { s.t.shift(); s.c.shift(); }
        return s;
      });
    }
    clock.value = now;
  }, false);
  useEffect(() => {
    const on = listening && traceHeight > 0;
    traceLoop.setActive(on);
    if (!on) samples.set({ t: [], c: [] });
  }, [listening, traceHeight, traceLoop, samples]);
  const tracePath = useAnimatedProps(() => {
    const { t, c } = samples.value;
    const now = clock.value;
    let d = '';
    let pen = false;
    for (let index = 0; index < t.length; index += 1) {
      const value = c[index];
      if (!Number.isFinite(value)) { pen = false; continue; }
      const x = traceWidth - ((now - t[index]) / (TRACE_SECONDS * 1000)) * traceWidth;
      if (x < -2) continue;
      d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${traceY(value, traceHeight).toFixed(1)} `;
      pen = true;
    }
    return { d: d || 'M0 0' };
  });

  const shown = drone ? drone.note : reading?.note ?? null;
  const accidental = shown ? splitNote(shown.name) : null;
  const cue = drone
    ? 'Drone'
    : !reading
      ? ''
      : !live
        ? 'Last note'
        : locked
          ? 'In tune'
          : `${Math.abs(Math.round(reading.cents))}¢ ${reading.cents < 0 ? 'flat' : 'sharp'}`;
  const cueColor = drone || (live && locked) ? theme.brassText : live ? theme.ink : theme.ink2;
  const calibration = a4 === 440 ? '' : `A4 = ${a4} Hz`;
  const interval = reading?.interval && against
    ? `${reading.interval.just ? 'Just' : 'Equal'} ${reading.interval.short} above ${formatNote(against)}`
    : '';
  const footnote = drone
    ? [transposition === 'concert' ? '' : `Concert ${formatNote(drone.concert)}`, `${drone.frequency.toFixed(1)} Hz`, calibration].filter(Boolean).join(' · ')
    : reading
      ? [interval, live && locked ? fineCents(reading.cents) : '', transposition === 'concert' ? '' : `Concert ${formatNote(reading.concert)}`, `${reading.frequency.toFixed(1)} Hz`, calibration].filter(Boolean).join(' · ')
      : calibration || 'A4 = 440 Hz';
  const description = blocked
    ? 'Microphone off'
    : waiting
      ? 'Tuner not started'
      : !reading
        ? 'Listening for a note'
        : `${speakNote(reading.note)}${reading.interval ? `, ${reading.interval.name} above the drone` : ''}, ${steady ? 'in tune, held' : spokenCloseness(reading.cents, locked)}${live && locked ? `, ${fineCents(reading.cents).replace('−', 'minus ').replace('+', 'plus ').replace('¢', ' cents')}` : ''}${live ? '' : ', last note'}`;

  // Scale: a tick every 5¢, longer every 10¢, longest at zero.
  const ticks = Array.from({ length: 21 }, (_, index) => {
    const value = index * 5 - 50;
    const angle = needleAngle(value);
    const length = value === 0 ? 18 : value % 10 === 0 ? 12 : 7;
    const outer = polar(cx, cy, radius, angle);
    const inner = polar(cx, cy, radius - length, angle);
    return { key: value, d: `M ${inner.x.toFixed(2)} ${inner.y.toFixed(2)} L ${outer.x.toFixed(2)} ${outer.y.toFixed(2)}`, major: value % 10 === 0 };
  });
  const zone = arcPath(cx, cy, radius + 7, needleAngle(-LOCK_CENTS), needleAngle(LOCK_CENTS));
  // Just inside the scale's two ends, where the needle points when you're far off.
  const markerSize = Math.round(Math.max(18, Math.min(28, radius * 0.11)));
  const flatAt = polar(cx, cy, radius - 30 - markerSize / 2, -SWEEP_DEGREES + 4);
  const sharpAt = polar(cx, cy, radius - 30 - markerSize / 2, SWEEP_DEGREES - 4);

  return (
    <View style={[styles.root, { width, height }]} testID="tuner-horizon">
      {/* The note, or what to do next. */}
      <View style={[styles.noteBlock, { height: noteSize * 1.15 }]}>
        {shown && accidental ? (
          <View style={styles.noteRow} testID={drone ? 'drone-note' : 'tuner-note'} accessible={!!drone} accessibilityLabel={drone ? `Drone, ${formatNote(drone.note)}` : formatNote(shown)}>
            <Animated.Text style={[styles.note, { fontSize: noteSize, lineHeight: noteSize * 1.12, letterSpacing: -noteSize * 0.02, color: theme.ink }, !drone && noteStyle]} maxFontSizeMultiplier={1}>
              {accidental.letter}
            </Animated.Text>
            {accidental.accidental && (
              <View style={{ alignSelf: 'flex-start', marginTop: noteSize * 0.16, marginLeft: noteSize * 0.03 }}>
                <Accidental kind={accidental.accidental} color={live && locked && !drone ? theme.brassText : theme.ink} height={noteSize * 0.46} />
              </View>
            )}
            <Animated.Text style={[styles.octave, { fontSize: noteSize * 0.36, lineHeight: noteSize * 0.42, marginBottom: noteSize * 0.14, color: theme.ink2 }]} maxFontSizeMultiplier={1}>
              {shown.octave}
            </Animated.Text>
          </View>
        ) : paused ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Listen again"
            accessibilityHint="The microphone rested after a long silence"
            onPress={onResume}
            testID="tuner-resume"
            style={({ pressed }) => [styles.primary, { backgroundColor: theme.brass, opacity: pressed ? 0.8 : 1 }]}>
            <Text style={[styles.primaryLabel, { color: theme.brassInk }]}>Listen again</Text>
          </Pressable>
        ) : waiting ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Start tuner"
            accessibilityHint="Asks to use the microphone"
            onPress={onRequestAccess}
            style={({ pressed }) => [styles.primary, { backgroundColor: theme.brass, opacity: pressed ? 0.8 : 1 }]}>
            <Text style={[styles.primaryLabel, { color: theme.brassInk }]}>Start tuner</Text>
          </Pressable>
        ) : blocked ? (
          <Text style={[styles.idle, { color: theme.ink2 }]}>{status === 'unavailable' ? 'Microphone unavailable' : 'Microphone is off'}</Text>
        ) : (
          <Text style={[styles.idle, { color: theme.ink2, fontSize: Math.max(20, cueSize) }]} testID="tuner-idle">Play a note</Text>
        )}
      </View>

      <View
        style={{ width: gaugeWidth, height: gaugeHeight }}
        accessible={!!reading}
        accessibilityElementsHidden={!reading}
        accessibilityLabel="Tuner reading"
        accessibilityValue={{ text: description }}
        testID="tuner-gauge">
        <Svg width={gaugeWidth} height={gaugeHeight} pointerEvents="none">
          <Path d={arcPath(cx, cy, radius, -SWEEP_DEGREES, SWEEP_DEGREES)} stroke={theme.line} strokeWidth={1.5} fill="none" />
          {ticks.map(tick => (
            <Path key={tick.key} d={tick.d} stroke={tick.key === 0 ? theme.ink2 : theme.ink3} strokeWidth={tick.major ? 2 : 1.25} strokeLinecap="round" opacity={drone ? 0.4 : tick.major ? 1 : 0.7} />
          ))}
        </Svg>
        <Animated.View style={[StyleSheet.absoluteFill, zoneStyle]} pointerEvents="none">
          <Svg width={gaugeWidth} height={gaugeHeight}>
            <Path d={zone} stroke={theme.brass} strokeWidth={6} strokeLinecap="round" fill="none" />
          </Svg>
        </Animated.View>
        <View style={[styles.marker, { left: flatAt.x - markerSize / 2, top: flatAt.y - markerSize / 2, width: markerSize }]} accessibilityElementsHidden importantForAccessibility="no">
          <Accidental kind="flat" color={side === 'flat' ? theme.ink : theme.ink3} height={markerSize} />
        </View>
        <View style={[styles.marker, { left: sharpAt.x - markerSize / 2, top: sharpAt.y - markerSize / 2, width: markerSize }]} accessibilityElementsHidden importantForAccessibility="no">
          <Accidental kind="sharp" color={side === 'sharp' ? theme.ink : theme.ink3} height={markerSize} />
        </View>
        <Animated.View
          testID="tuner-needle"
          pointerEvents="none"
          style={[styles.needle, { left: cx - 1.5, top: cy - needleLength, height: needleLength, transformOrigin: 'bottom' }, needleStyle]}
        />
        <Animated.View pointerEvents="none" style={[styles.pivot, { left: cx - 7, top: cy - 7 }, pivotStyle]} />
      </View>

      <View style={styles.cueBlock} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        <Text style={[styles.cue, { color: cueColor, fontSize: cueSize, lineHeight: cueSize * 1.25, minHeight: cueSize * 1.25 }]} testID="tuner-cents" maxFontSizeMultiplier={1.3}>
          {cue}
        </Text>
      </View>

      {blocked ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={status === 'unavailable' ? 'Try the microphone again' : 'Open microphone settings'}
          onPress={() => { if (status === 'unavailable') onRequestAccess(); else void Linking.openSettings(); }}
          style={({ pressed }) => [styles.secondary, { backgroundColor: theme.surface, opacity: pressed ? 0.7 : 1 }]}>
          <Text style={[styles.secondaryLabel, { color: theme.ink }]}>{status === 'unavailable' ? 'Try again' : 'Open Settings'}</Text>
        </Pressable>
      ) : paused ? (
        <Text style={[styles.footnote, { color: theme.ink2 }]}>The microphone rests after 90 seconds without a note.</Text>
      ) : waiting ? (
        <Text style={[styles.footnote, { color: theme.ink2 }]}>Listens with your microphone. Nothing is recorded.</Text>
      ) : (
        <Text style={[styles.footnote, { color: theme.ink2 }]} testID="tuner-footnote" maxFontSizeMultiplier={2}>{footnote}</Text>
      )}

      {traceHeight > 0 && listening && (
        <View style={{ marginTop: 18 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="tuner-trace">
          <Svg width={traceWidth} height={traceHeight}>
            <Rect x={0} y={traceY(LOCK_CENTS, traceHeight)} width={traceWidth} height={traceY(-LOCK_CENTS, traceHeight) - traceY(LOCK_CENTS, traceHeight)} fill={theme.brass} opacity={0.18} rx={3} />
            <Line x1={0} x2={traceWidth} y1={traceHeight / 2} y2={traceHeight / 2} stroke={theme.line} strokeWidth={1} />
            <AnimatedPath animatedProps={tracePath} stroke={theme.ink2} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" fill="none" />
          </Svg>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'center', justifyContent: 'center' },
  noteBlock: { alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  noteRow: { flexDirection: 'row', alignItems: 'flex-end' },
  note: { fontFamily: Fonts.sans, fontWeight: '600' },
  octave: { fontFamily: Fonts.sans, fontWeight: '500', marginLeft: 2 },
  marker: { position: 'absolute', alignItems: 'center' },
  needle: { position: 'absolute', width: 3, borderRadius: 1.5 },
  pivot: { position: 'absolute', width: 14, height: 14, borderRadius: 7 },
  cueBlock: { alignItems: 'center', marginTop: 2 },
  cue: { fontFamily: Fonts.sans, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'center' },
  idle: { fontFamily: Fonts.sans, fontSize: 20, fontWeight: '500' },
  primary: { minHeight: 52, paddingHorizontal: 28, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  primaryLabel: { fontFamily: Fonts.sans, fontSize: 18, fontWeight: '600' },
  secondary: { minHeight: 48, paddingHorizontal: 24, borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  secondaryLabel: { fontSize: 17, fontWeight: '600' },
  footnote: { fontSize: 15, fontWeight: '500', fontVariant: ['tabular-nums'], marginTop: 4, textAlign: 'center', paddingHorizontal: 24 },
});
