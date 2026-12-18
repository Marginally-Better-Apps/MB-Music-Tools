import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import * as Haptics from 'expo-haptics';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import { SymbolView } from 'expo-symbols';

import { Glass } from '@/components/glass';
import { beatFigure, NoteFigure } from '@/components/note-figure';
import { Fonts } from '@/constants/theme';
import { beatClock, MeterView, releaseBeats } from '@/hooks/use-metronome';
import { useTheme } from '@/hooks/use-theme';
import { MAX_BPM, MIN_BPM, tempoMarking } from '@/lib/tempo';
import { Accent, ACCENT_NAMES } from '@/lib/time-signature';

/** Degrees of rotation around the ring per BPM: one full turn is 60 BPM. */
const DEGREES_PER_BPM = 6;

type MetronomeOrbitProps = {
  size: number;
  bpm: number;
  view: MeterView;
  playing: boolean;
  trainer: { start: number; target: number; step: number; inBars: number } | null;
  hideInRests: boolean;
  onTempo: (bpm: number) => void;
  onCycleAccent: (index: number, direction: 1 | -1) => Accent;
  onOpenKeypad: () => void;
  onInteract: (what: 'drag' | 'accent') => void;
};

function arc(cx: number, cy: number, r: number, from: number, to: number) {
  'worklet';
  const x0 = cx + r * Math.cos(from);
  const y0 = cy + r * Math.sin(from);
  const x1 = cx + r * Math.cos(to);
  const y1 = cy + r * Math.sin(to);
  const large = to - from > Math.PI ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/**
 * The bar is a ring. Beats are notches on it — bigger is louder, hollow is
 * silent — and a brass dot travels around at the exact speed of time, so
 * you see the next click coming. Drag around the ring to change tempo, tap a
 * notch to change its accent.
 */
export function MetronomeOrbit(props: MetronomeOrbitProps) {
  const { size, bpm, view, playing, trainer, hideInRests, onTempo, onCycleAccent, onOpenKeypad, onInteract } = props;
  const { accents, starts, rate: phaseCount } = view;
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const beats = accents.length;
  const k = size / 360;
  const center = size / 2;
  const notchMax = Math.max(9, Math.min(13, (Math.PI * size) / beats / 3.4)) * Math.min(1.5, Math.max(0.85, k));
  const radius = center - notchMax * 2 - 6;
  const step = (2 * Math.PI) / beats;
  const angleOf = (index: number) => -Math.PI / 2 + index * step;
  const grouped = starts.filter(Boolean).length > 1;
  const gap = Math.min(step * 0.5, 0.32);
  const inGap = (angle: number) =>
    grouped && starts.some((start, index) => {
      if (!start) return false;
      const edge = angleOf(index);
      let delta = (edge - angle) % (2 * Math.PI);
      if (delta < 0) delta += 2 * Math.PI;
      return delta > 0.02 && delta < gap + 0.1;
    });

  // Group gaps open just before each group's first beat, so subdivisions never float inside them.
  const ringPaths: string[] = [];
  if (!grouped) {
    ringPaths.push('full');
  } else {
    const firsts = starts.map((start, index) => (start ? index : -1)).filter(index => index >= 0);
    firsts.forEach((first, n) => {
      const next = firsts[(n + 1) % firsts.length] + (n + 1 === firsts.length ? beats : 0);
      ringPaths.push(arc(center, center, radius, angleOf(first) + notchMax / radius, angleOf(next) - gap));
    });
  }

  // Continuous beat progress from heard-click times, on the UI thread, only while playing.
  const progress = useSharedValue(0);
  const anchor = useSharedValue({ count: -1, time: 0, beat: 0 });
  const travel = useFrameCallback(frame => {
    // Release due beats first, so the comet and the counter agree within every frame.
    releaseBeats(frame.timestamp, Math.min(34, Math.max(8, frame.timeSincePreviousFrame ?? 16)));
    if (!beatClock.playing.value || beatClock.beat.value === 0) {
      progress.value = 0;
      anchor.value = { count: -1, time: 0, beat: 0 };
      return;
    }
    const now = frame.timestamp;
    if (anchor.value.count !== beatClock.beats.value) {
      anchor.value = { count: beatClock.beats.value, time: now - beatClock.late.value, beat: beatClock.beat.value - 1 };
    }
    const beatMs = Math.max(120, beatClock.beatSeconds.value * 1000);
    const moved = reduceMotion ? 0 : Math.min(1, (now - anchor.value.time) / beatMs);
    progress.value = anchor.value.beat + moved;
  }, false);
  useEffect(() => {
    travel.setActive(playing);
    if (!playing) progress.set(0);
  }, [playing, progress, travel]);

  const discSize = Math.round(notchMax * 2.3);
  // The downbeat is felt: the comet swells for a moment.
  const downbeat = useSharedValue(0);
  useAnimatedReaction(() => beatClock.beats.value, (count, before) => {
    if (count !== before && beatClock.beat.value === 1 && beatClock.playing.value && !beatClock.muted.value && !reduceMotion) {
      downbeat.value = 1;
      downbeat.value = withTiming(0, { duration: 260, easing: Easing.out(Easing.quad) });
    }
  });
  const nowStyle = useAnimatedStyle(() => {
    const angle = -Math.PI / 2 + (progress.value / beats) * 2 * Math.PI;
    // "Hide the beat in rests": the comet fades out during silent bars so time has to come from you.
    const hidden = hideInRests && beatClock.gapRest.value ? 0 : 1;
    return {
      opacity: beatClock.playing.value ? hidden : 0,
      transform: [
        { translateX: center + radius * Math.cos(angle) - discSize / 2 },
        { translateY: center + radius * Math.sin(angle) - discSize / 2 },
        { scale: 1 + downbeat.value * 0.3 },
      ],
    };
  });
  // Each subdivision click lights its dot.
  const sub = useSharedValue(0);
  useAnimatedReaction(() => beatClock.pulses.value, (count, before) => {
    if (count !== before && beatClock.phase.value > 1 && beatClock.playing.value) {
      sub.value = 1;
      sub.value = withTiming(0, { duration: Math.max(90, Math.min(220, (beatClock.beatSeconds.value * 1000) / beatClock.phaseCount.value)) });
    }
  });
  const subSize = Math.max(18, 16 * k);
  const subStyle = useAnimatedStyle(() => {
    const angle = -Math.PI / 2 + ((beatClock.beat.value - 1 + (beatClock.phase.value - 1) / Math.max(1, beatClock.phaseCount.value)) / beats) * 2 * Math.PI;
    return {
      opacity: beatClock.muted.value ? 0 : sub.value,
      transform: [
        { translateX: center + radius * Math.cos(angle) - subSize / 2 },
        { translateY: center + radius * Math.sin(angle) - subSize / 2 },
      ],
    };
  });
  const silentStyle = useAnimatedStyle(() => ({
    opacity: withTiming(beatClock.playing.value && beatClock.gapRest.value ? 0.5 : 1, { duration: 200 }),
  }));

  // Rotary tempo: angle change around the centre, a detent every BPM, a track that appears under the finger.
  const touching = useSharedValue(0);
  const trackStyle = useAnimatedStyle(() => ({ opacity: withTiming(touching.value, { duration: touching.value ? 120 : 400 }) }));
  /* eslint-disable react-hooks/refs */
  const drag = useRef({ last: 0, total: 0, start: bpm, current: bpm });
  const pan = Gesture.Pan()
    .runOnJS(true)
    .minDistance(10)
    .onStart(event => {
      touching.set(1);
      drag.current = { last: Math.atan2(event.y - center, event.x - center), total: 0, start: bpm, current: bpm };
      onInteract('drag');
    })
    .onUpdate(event => {
      const dx = event.x - center;
      const dy = event.y - center;
      if (dx * dx + dy * dy < 900) return;
      const angle = Math.atan2(dy, dx);
      let delta = angle - drag.current.last;
      if (delta > Math.PI) delta -= 2 * Math.PI;
      if (delta < -Math.PI) delta += 2 * Math.PI;
      drag.current.last = angle;
      drag.current.total += (delta * 180) / Math.PI;
      const next = Math.max(MIN_BPM, Math.min(MAX_BPM, drag.current.start + Math.round(drag.current.total / DEGREES_PER_BPM)));
      if (next !== drag.current.current) {
        drag.current.current = next;
        if (next % 10 === 0) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        else void Haptics.selectionAsync();
        onTempo(next);
      }
    })
    .onFinalize(() => { touching.set(0); });
  // Only a tap close to a notch changes it; empty ring is not a button.
  const tap = Gesture.Tap()
    .runOnJS(true)
    .maxDistance(8)
    .onEnd(event => {
      const dx = event.x - center;
      const dy = event.y - center;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (Math.abs(distance - radius) > Math.max(24, notchMax * 2)) return;
      let angle = Math.atan2(dy, dx) + Math.PI / 2;
      if (angle < 0) angle += 2 * Math.PI;
      const index = Math.round(angle / step) % beats;
      const off = Math.abs(angle - index * step);
      if (Math.min(off, 2 * Math.PI - off) * radius > Math.max(22, Math.min(step * radius * 0.42, 34))) return;
      onCycleAccent(index, 1);
      onInteract('accent');
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    });
  /* eslint-enable react-hooks/refs */

  const ticks = Array.from({ length: 60 }, (_, index) => {
    const angle = (index / 60) * 2 * Math.PI - Math.PI / 2;
    const r0 = radius + notchMax * 1.35;
    const r1 = r0 + (index % 10 === 0 ? 9 : 5);
    return `M ${center + r0 * Math.cos(angle)} ${center + r0 * Math.sin(angle)} L ${center + r1 * Math.cos(angle)} ${center + r1 * Math.sin(angle)}`;
  }).join(' ');

  return (
    <View style={{ width: size, height: size }}>
      <GestureDetector gesture={Gesture.Race(pan, tap)}>
        <Animated.View style={[StyleSheet.absoluteFill, silentStyle]} testID="metronome-orbit">
          <Animated.View style={[StyleSheet.absoluteFill, trackStyle]} pointerEvents="none">
            <Svg width={size} height={size}>
              <Path d={ticks} stroke={theme.ink3} strokeWidth={2} strokeLinecap="round" />
            </Svg>
          </Animated.View>
          <Svg width={size} height={size} pointerEvents="none">
            {ringPaths.map((d, index) =>
              d === 'full' ? (
                <Circle key={index} cx={center} cy={center} r={radius} stroke={theme.line} strokeWidth={2.5} fill="none" />
              ) : (
                <Path key={index} d={d} stroke={theme.line} strokeWidth={2.5} strokeLinecap="round" fill="none" />
              )
            )}
            {phaseCount > 1 &&
              accents.flatMap((_, index) =>
                Array.from({ length: phaseCount - 1 }, (__, sub) => {
                  const angle = angleOf(index) + (step * (sub + 1)) / phaseCount;
                  if (inGap(angle)) return null;
                  // Subdivisions are short ticks across the ring, so they never look like beats.
                  const inner = radius - Math.max(5, 5 * k);
                  const outer = radius + Math.max(5, 5 * k);
                  return <Path key={`${index}-${sub}`} d={`M ${center + inner * Math.cos(angle)} ${center + inner * Math.sin(angle)} L ${center + outer * Math.cos(angle)} ${center + outer * Math.sin(angle)}`} stroke={theme.ink3} strokeWidth={Math.max(2, 2 * k)} strokeLinecap="round" />;
                })
              )}
          </Svg>
          <Animated.View pointerEvents="none" style={[styles.now, { width: subSize, height: subSize, borderRadius: subSize / 2, backgroundColor: theme.brass }, subStyle]} />
          {accents.map((level, index) => (
            <Notch
              key={index}
              index={index}
              level={level}
              x={center + radius * Math.cos(angleOf(index))}
              y={center + radius * Math.sin(angleOf(index))}
              maxSize={notchMax * 2}
              hideInRests={hideInRests}
              onCycle={onCycleAccent}
            />
          ))}
          <Animated.View pointerEvents="none" style={[styles.now, { width: discSize, height: discSize, borderRadius: discSize / 2, backgroundColor: theme.brass }, nowStyle]} />
        </Animated.View>
      </GestureDetector>
      <TempoCenter radius={radius} bpm={bpm} view={view} playing={playing} trainer={trainer} hideInRests={hideInRests} onTempo={onTempo} onOpenKeypad={onOpenKeypad} />
    </View>
  );
}

type NotchProps = { index: number; level: Accent; x: number; y: number; maxSize: number; hideInRests: boolean; onCycle: (index: number, direction: 1 | -1) => Accent };

function Notch({ index, level, x, y, maxSize, hideInRests, onCycle }: NotchProps) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const flash = useSharedValue(0);
  /** The struck beat was silent (muted accent or a silent bar): no halo, only a shiver. */
  const silent = useSharedValue(0);
  useAnimatedReaction(() => beatClock.beats.value, (count, before) => {
    if (count !== before && beatClock.beat.value === index + 1 && beatClock.playing.value) {
      const beatMs = beatClock.beatSeconds.value * 1000;
      // While "hide the beat" rests, nothing on the ring marks time.
      if (hideInRests && beatClock.gapRest.value) return;
      silent.value = beatClock.muted.value;
      flash.value = 1;
      flash.value = withTiming(0, { duration: Math.max(160, Math.min(560, beatMs * 0.8)), easing: Easing.out(Easing.quad) });
    }
  });
  const dot = level === 3 ? 1 : level === 2 ? 0.72 : level === 1 ? 0.56 : 0.56;
  const dotSize = Math.round(maxSize * dot);
  const fill = level === 0 ? 'transparent' : level === 1 ? theme.ink2 : theme.ink;
  // The struck beat swells and gains a brass halo; its own colour never changes, so it can't be
  // mistaken for the travelling comet. A silent beat only shivers.
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + flash.value * (reduceMotion ? 0 : level === 0 || silent.value ? 0.12 : level === 3 ? 0.4 : 0.32) }],
  }));
  const haloStyle = useAnimatedStyle(() => ({
    opacity: level === 0 || silent.value ? 0 : flash.value,
    transform: [{ scale: 1 + (1 - flash.value) * (reduceMotion ? 0 : 0.35) }],
  }));
  const hit = Math.max(44, maxSize * 1.4);
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`Beat ${index + 1}`}
      accessibilityValue={{ text: ACCENT_NAMES[level] }}
      accessibilityHint="Swipe up or down to change the accent"
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={event => { onCycle(index, event.nativeEvent.actionName === 'decrement' ? -1 : 1); }}
      pointerEvents="none"
      testID={`beat-notch-${index + 1}`}
      style={[styles.notchSlot, { width: hit, height: hit, left: x - hit / 2, top: y - hit / 2 }]}>
      <Animated.View style={[styles.halo, { width: dotSize + 14, height: dotSize + 14, borderRadius: (dotSize + 14) / 2, borderColor: theme.halo }, haloStyle]} />
      <Animated.View style={[{ width: dotSize, height: dotSize, borderRadius: dotSize / 2, backgroundColor: fill, borderWidth: level === 0 ? 2 : 0, borderColor: theme.ink3 }, style]} />
    </View>
  );
}

type TempoCenterProps = {
  radius: number;
  bpm: number;
  view: MeterView;
  playing: boolean;
  trainer: { start: number; target: number; step: number; inBars: number } | null;
  hideInRests: boolean;
  onTempo: (bpm: number) => void;
  onOpenKeypad: () => void;
};

function TempoCenter({ radius, bpm, view, playing, trainer, hideInRests, onTempo, onOpenKeypad }: TempoCenterProps) {
  const theme = useTheme();
  const inner = radius * 1.72;
  const button = Math.max(44, Math.min(60, radius * 0.3));
  const fullSize = Math.round(Math.min(radius * 0.52, (inner - 2 * button - 12) / 1.72));
  // While playing, the beat is what you read from the stand; the tempo steps back.
  const numberSize = playing ? Math.round(fullSize * 0.62) : fullSize;
  const figure = beatFigure(view.unit, view.dotted);
  const unitLabel = view.dotted ? 'dotted quarter' : figure.value === 2 ? 'half note' : figure.value === 4 ? 'quarter note' : figure.value === 8 ? 'eighth note' : 'sixteenth note';
  const marking = tempoMarking(bpm, view.unit, view.dotted) || groupLabel(view.starts);
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.center]}>
      {/* The beat note only needs saying when it isn't the usual quarter. */}
      {view.unit !== 4 || view.dotted ? (
        <View pointerEvents="none" style={styles.unitRow} accessible accessibilityLabel={`Beat is a ${unitLabel}`}>
          <NoteFigure {...figure} color={theme.ink2} height={Math.max(20, numberSize * 0.3)} />
          <Text style={[styles.equals, { color: theme.ink2, fontSize: Math.max(15, numberSize * 0.2) }]}>=</Text>
        </View>
      ) : (
        <View style={styles.unitRow} />
      )}
      <View style={[styles.tempoRow, { width: inner }]} pointerEvents="box-none">
        <RepeatButton symbol="minus" label="Slower" onStep={() => onTempo(bpm - 1)} size={button} />
        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel={`Tempo, ${bpm} BPM`}
          accessibilityHint="Double-tap to type a tempo"
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
          onAccessibilityAction={event => {
            if (event.nativeEvent.actionName === 'increment') onTempo(bpm + 1);
            else if (event.nativeEvent.actionName === 'decrement') onTempo(bpm - 1);
            else onOpenKeypad();
          }}
          onPress={onOpenKeypad}
          testID="tempo-number">
          <Text style={[styles.bpm, { color: theme.ink, fontSize: numberSize, lineHeight: numberSize * 1.08, letterSpacing: -numberSize * 0.04 }]} maxFontSizeMultiplier={1}>{bpm}</Text>
        </Pressable>
        <RepeatButton symbol="plus" label="Faster" onStep={() => onTempo(bpm + 1)} size={button} />
      </View>
      {playing ? (
        <PlayingFocus starts={view.starts} fullSize={fullSize} radius={radius} inner={inner} trainer={trainer} bpm={bpm} hideInRests={hideInRests} />
      ) : (
        <>
          <Text pointerEvents="none" style={[styles.marking, { color: theme.ink2, fontSize: Math.max(16, numberSize * 0.24) }]} maxFontSizeMultiplier={1.3}>{marking}</Text>
          <View style={styles.statusSpace} />
        </>
      )}
    </View>
  );
}

/** "3+2+2" for eighth-note bars, where an Italian tempo word wouldn't mean much. */
function groupLabel(starts: readonly boolean[]) {
  const groups: number[] = [];
  starts.forEach((start, index) => { if (index === 0 || start) groups.push(1); else groups[groups.length - 1] += 1; });
  return groups.length > 1 ? groups.join('+') : '';
}

type Focus = { countIn: number; beat: number; rest: boolean; gapActive: boolean; left: number };

/**
 * While playing, the centre says the one thing you need: the beat — or, during
 * count-in, the beats left before you play, and during silent bars, the bars left.
 */
function PlayingFocus({ starts, fullSize, radius, inner, trainer, bpm, hideInRests }: { starts: readonly boolean[]; fullSize: number; radius: number; inner: number; trainer: TempoCenterProps['trainer']; bpm: number; hideInRests: boolean }) {
  const theme = useTheme();
  const beats = starts.length;
  const [focus, setFocus] = useState<Focus>({ countIn: 0, beat: 0, rest: false, gapActive: false, left: 0 });
  useAnimatedReaction(
    () => {
      const countIn = beatClock.countIn.value;
      return `${countIn}:${countIn > 0 ? beatClock.beat.value : 0}:${beatClock.gapRest.value}:${beatClock.gapActive.value}:${beatClock.gapBarsLeft.value}`;
    },
    (now, before) => {
      if (now === before) return;
      const [countIn, beat, rest, gapActive, left] = now.split(':').map(Number);
      runOnJS(setFocus)({ countIn, beat, rest: rest === 1, gapActive: gapActive === 1, left });
    }
  );
  const big = Math.round(Math.min(fullSize * 0.8, radius * 0.5));
  if (focus.countIn > 0) {
    const remaining = (focus.countIn - 1) * beats + (beats - Math.max(1, focus.beat) + 1);
    return (
      <View style={styles.focus} pointerEvents="none">
        <Text style={[styles.focusNumber, { color: theme.brassText, fontSize: big, lineHeight: big * 1.05 }]} maxFontSizeMultiplier={1}>{focus.beat ? remaining : beats * focus.countIn}</Text>
        <Text style={[styles.focusCaption, { color: theme.brassText }]} maxFontSizeMultiplier={1.4}>count-in</Text>
      </View>
    );
  }
  if (focus.gapActive && focus.rest) {
    return (
      <View style={styles.focus} pointerEvents="none">
        <Text style={[styles.focusNumber, { color: theme.brassText, fontSize: big, lineHeight: big * 1.05 }]} maxFontSizeMultiplier={1}>{focus.left}</Text>
        <Text style={[styles.focusCaption, { color: theme.brassText }]} maxFontSizeMultiplier={1.4}>{focus.left === 1 ? 'silent bar' : 'silent bars'}</Text>
      </View>
    );
  }
  const reached = trainer !== null && bpm === trainer.target;
  return (
    <>
      <BeatCounter starts={starts} size={beats <= 9 ? Math.max(radius * 0.22, Math.min(fullSize * 0.46, (inner * 0.9) / (beats * 0.75 + 0.6))) : radius * 0.2} longSize={Math.min(64, radius * 0.35)} dim={hideInRests && focus.rest} />
      <View style={styles.statusRow} pointerEvents="none">
        {focus.gapActive && <Text style={[styles.status, { color: theme.ink2 }]} maxFontSizeMultiplier={1.4}>play · {focus.left}</Text>}
        {trainer && (
          <Text style={[styles.status, { color: reached ? theme.brassText : theme.ink2 }]} maxFontSizeMultiplier={1.4}>
            {reached ? `goal ${trainer.target} reached` : `${trainer.start} → ${trainer.target}${trainer.inBars ? ` · ${trainer.target > bpm ? '+' : '−'}${trainer.step} in ${trainer.inBars}` : ''}`}
          </Text>
        )}
      </View>
    </>
  );
}

/** "1 2 3 · 1 2 · 1 2" spacing follows the grouping; the current beat is large and brass. */
function BeatCounter({ starts, size, longSize, dim }: { starts: readonly boolean[]; size: number; longSize: number; dim: boolean }) {
  const theme = useTheme();
  const beats = starts.length;
  const grouped = starts.filter(Boolean).length > 1;
  if (beats > 9) return <LongCounter beats={beats} size={longSize} />;
  return (
    <View style={[styles.counter, dim && { opacity: 0.15 }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {starts.map((start, index) => (
        <View key={index} style={{ marginLeft: index === 0 ? 0 : start && grouped ? size * 0.5 : size * 0.22 }}>
          <CountDigit index={index} size={size} color={theme.ink3} active={theme.brassText} />
        </View>
      ))}
    </View>
  );
}

function CountDigit({ index, size, color, active }: { index: number; size: number; color: string; active: string }) {
  const reduceMotion = useReducedMotion();
  const style = useAnimatedStyle(() => {
    const on = beatClock.playing.value && beatClock.beat.value === index + 1;
    return { color: on ? active : color, transform: [{ scale: on && !reduceMotion ? 1.4 : 1 }] };
  });
  // With Reduce Motion the current beat keeps a bar under it instead of growing.
  const bar = useAnimatedStyle(() => ({ opacity: reduceMotion && beatClock.playing.value && beatClock.beat.value === index + 1 ? 1 : 0 }));
  return (
    <View style={styles.digit}>
      <Animated.Text style={[styles.count, { fontSize: size, lineHeight: size * 1.3 }, style]} maxFontSizeMultiplier={1}>{index + 1}</Animated.Text>
      <Animated.View style={[styles.digitBar, { backgroundColor: active }, bar]} />
    </View>
  );
}

function LongCounter({ beats, size }: { beats: number; size: number }) {
  const theme = useTheme();
  const [beat, setBeat] = useState(0);
  useAnimatedReaction(() => beatClock.beat.value, (now, before) => { if (now !== before) runOnJS(setBeat)(now); });
  return <Text style={[styles.count, { fontSize: size, color: theme.brassText }]} pointerEvents="none" maxFontSizeMultiplier={1}>{beat || '–'}<Text style={{ color: theme.ink3, fontSize: size * 0.5 }}> / {beats}</Text></Text>;
}

/** Tap for one step; hold to keep stepping, faster the longer you hold. */
function RepeatButton({ symbol, label, onStep, size }: { symbol: 'minus' | 'plus'; label: string; onStep: () => void; size: number }) {
  const theme = useTheme();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stepRef = useRef(onStep);
  useEffect(() => { stepRef.current = onStep; }, [onStep]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  const run = (delay: number, count: number) => {
    timer.current = setTimeout(() => {
      stepRef.current();
      void Haptics.selectionAsync();
      run(count > 12 ? 45 : 90, count + 1);
    }, delay);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onAccessibilityTap={() => stepRef.current()}
      onPressIn={() => { stepRef.current(); void Haptics.selectionAsync(); run(380, 0); }}
      onPressOut={stop}
      style={{ width: size, height: size }}>
      <Glass interactive style={[styles.step, { width: size, height: size, borderRadius: size / 2 }]}>
        <SymbolView name={symbol} size={size * 0.38} tintColor={theme.ink} weight="semibold" />
      </Glass>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  notchSlot: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', borderWidth: 2.5 },
  now: { position: 'absolute', left: 0, top: 0 },
  center: { alignItems: 'center', justifyContent: 'center' },
  unitRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginBottom: 2, minHeight: 30 },
  equals: { fontFamily: Fonts.sans, fontWeight: '500' },
  tempoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bpm: { fontFamily: Fonts.sans, fontWeight: '700', fontVariant: ['tabular-nums'], textAlign: 'center', minWidth: 60 },
  marking: { fontFamily: Fonts.sans, fontWeight: '500', marginTop: 2 },
  counter: { flexDirection: 'row', marginTop: 2, alignItems: 'center' },
  count: { fontFamily: Fonts.sans, fontWeight: '700', fontVariant: ['tabular-nums'], textAlign: 'center' },
  statusRow: { flexDirection: 'row', gap: 12, marginTop: 4, minHeight: 22 },
  focus: { alignItems: 'center', marginTop: -2 },
  focusNumber: { fontFamily: Fonts.sans, fontWeight: '700', fontVariant: ['tabular-nums'] },
  focusCaption: { fontFamily: Fonts.sans, fontSize: 16, fontWeight: '700', marginTop: -4 },
  digit: { alignItems: 'center' },
  digitBar: { width: '70%', height: 3, borderRadius: 1.5, marginTop: -2 },
  statusBig: { fontFamily: Fonts.sans, fontSize: 22, lineHeight: 28, fontWeight: '700', marginTop: 2 },
  statusSpace: { height: 26 },
  status: { fontFamily: Fonts.sans, fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  step: { alignItems: 'center', justifyContent: 'center' },
});
