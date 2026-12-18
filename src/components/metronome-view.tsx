import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { SymbolView } from 'expo-symbols';

import { ClickRhythmPicker } from '@/components/click-rhythm-picker';
import { Glass } from '@/components/glass';
import { NoteFigure } from '@/components/note-figure';
import { MeterPicker } from '@/components/meter-picker';
import { MetronomeOrbit } from '@/components/metronome-orbit';
import { MetronomeTransport, PracticeForm } from '@/components/metronome-transport';
import { TempoKeypad } from '@/components/tempo-keypad';
import { Fonts } from '@/constants/theme';
import { useMetronome } from '@/hooks/use-metronome';
import { useTheme } from '@/hooks/use-theme';
import { getPreferences, savePreferences, usePreferences } from '@/lib/preferences';
import { Accent, ACCENT_NAMES, groupingOptions, groupsFromAccents } from '@/lib/time-signature';

const CONTROLS_WIDTH = 440;
const HINT = 'orbit';

function speak(text: string) {
  void AccessibilityInfo.isScreenReaderEnabled().then(enabled => { if (enabled) AccessibilityInfo.announceForAccessibility(text); });
}

/** Ring on top, the choices under it, the transport at the thumb. Side by side when the pane is wide. */
export function MetronomeView({ width, height }: { width: number; height: number }) {
  const theme = useTheme();
  const metronome = useMetronome();
  const { learned, launches } = usePreferences();
  const { view } = metronome;
  const [keypad, setKeypad] = useState(false);
  const [toast, setToast] = useState<{ index: number; level: Accent; previous: Accent; key: string } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const horizontal = width > 700 && width > height * 1.2;
  // A big landscape iPad has room to keep the practice options on screen.
  const inlinePracticeHeight = height - (30 + 56 * 2 + 20 + 44 + 10 + 112 + 32) - 80;
  const inlinePractice = horizontal && inlinePracticeHeight >= 240;
  const scale = width >= 600 && height >= 600 ? Math.max(1, Math.min(1.35, Math.min(width, height) / 700)) : 1;
  const compact = height < 640 && scale === 1;
  const segment = Math.round((compact ? 46 : 52) * scale);
  const groupings = view.dotted ? [] : groupingOptions(metronome.timeSignature);
  const current = groupsFromAccents(view.accents).join('+');
  // The tip teaches three gestures; any of them (or a few launches) retires it.
  const showHint = !learned.includes(HINT) && launches <= 3;
  const controlsHeight = 30 + segment * 2 + 20 + (groupings.length || metronome.compound ? 48 * scale + 10 : 0) + Math.round((compact ? 96 : 112) * scale) + (compact ? 16 : 32);
  const ringSize = horizontal
    ? Math.min(height - 48, width - CONTROLS_WIDTH * scale - 96, 760)
    : Math.max(200, Math.min(width - 24, height - controlsHeight - 30, 720));

  const learn = () => { if (!getPreferences().learned.includes(HINT)) savePreferences({ learned: [...getPreferences().learned, HINT] }); };
  const cycle = (index: number, direction: 1 | -1) => {
    const previous = view.accents[index];
    const level = metronome.cycleAccent(index, direction);
    setToast({ index, level, previous, key: view.accentKey });
    speak(`Beat ${index + 1}, ${ACCENT_NAMES[level]}. Undo available.`);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
    return level;
  };

  // Undo only applies to the meter it was made in.
  const undoable = toast && toast.key === view.accentKey ? toast : null;
  const orbit = (
    <View style={styles.orbitColumn}>
      <MetronomeOrbit
        size={ringSize}
        bpm={metronome.bpm}
        view={view}
        playing={metronome.playing}
        trainer={metronome.trainer ? { start: metronome.startBpm, target: metronome.trainerTarget, step: metronome.trainerStep, inBars: metronome.trainerIn } : null}
        onTempo={metronome.setTempo}
        onCycleAccent={cycle}
        hideInRests={metronome.hideInRests}
        onOpenKeypad={() => { setKeypad(true); learn(); }}
        onInteract={learn}
      />
      {undoable ? (
        <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(200)} style={[styles.toast, { backgroundColor: theme.ink }]}>
          <Text style={[styles.toastText, { color: theme.bg }]}>Beat {undoable.index + 1} · {ACCENT_NAMES[undoable.level]}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Undo accent change"
            hitSlop={10}
            onPress={() => { metronome.setAccent(undoable.index, undoable.previous); setToast(null); }}
            style={styles.toastButton}>
            <Text style={[styles.toastAction, { color: theme.bg }]}>Undo</Text>
          </Pressable>
        </Animated.View>
      ) : showHint ? (
        <View style={styles.hint}>
          <Text style={[styles.hintText, { color: theme.ink2 }]} maxFontSizeMultiplier={1.6}>Drag the ring · tap a beat · tap the number to type</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss tip" onPress={learn} style={styles.hintClose}>
            <SymbolView name="xmark" size={12} tintColor={theme.ink3} weight="bold" />
          </Pressable>
        </View>
      ) : (
        <View style={styles.feedbackSpace} />
      )}
    </View>
  );
  const controls = (
    <View style={[styles.controls, { width: Math.min(CONTROLS_WIDTH * scale, width - 32), gap: compact ? 8 : 12 }]}>
      <MeterPicker onChange={metronome.selectTimeSignature} value={metronome.timeSignature} height={segment} />
      {metronome.compound && (
        <Glass style={styles.groupings} accessibilityRole="radiogroup" accessibilityLabel="Count this meter">
          {([true, false] as const).map(dotted => {
            const selected = view.dotted === dotted;
            const beats = metronome.timeSignature.split('/')[0];
            return (
              <Pressable
                key={String(dotted)}
                accessibilityRole="radio"
                accessibilityLabel={dotted ? `Count in ${Number(beats) / 3}, dotted quarters` : `Count in ${beats}, eighth notes`}
                accessibilityState={{ selected }}
                onPress={() => metronome.setCountDotted(dotted)}
                style={[styles.grouping, styles.countChoice, { height: 40 * scale }, selected && [styles.selected, { backgroundColor: theme.selected }]]}>
                <Text style={[styles.groupingText, { color: selected ? theme.ink : theme.ink2, fontSize: 15 * scale }]} maxFontSizeMultiplier={1.3}>
                  {`in ${dotted ? Number(beats) / 3 : beats}`}
                </Text>
                <NoteFigure {...(dotted ? { value: 4 as const, dotted: true } : { value: 8 as const })} color={selected ? theme.ink : theme.ink2} height={20 * scale} />
              </Pressable>
            );
          })}
        </Glass>
      )}
      {groupings.length > 0 && (
        <Glass style={styles.groupings} accessibilityRole="radiogroup" accessibilityLabel="Grouping">
          {groupings.map(groups => {
            const label = groups.join('+');
            const selected = label === current;
            return (
              <Pressable
                key={label}
                accessibilityRole="radio"
                accessibilityLabel={`Group as ${groups.join(' plus ')}`}
                accessibilityState={{ selected }}
                onPress={() => metronome.setGrouping(groups)}
                style={[styles.grouping, { height: 40 * scale }, selected && [styles.selected, { backgroundColor: theme.selected }]]}>
                <Text style={[styles.groupingText, { color: selected ? theme.ink : theme.ink2, fontSize: 15 * scale }]} maxFontSizeMultiplier={1.2}>{label}</Text>
              </Pressable>
            );
          })}
        </Glass>
      )}
      <ClickRhythmPicker
        onChange={metronome.selectClickRhythm}
        value={metronome.clickRhythm}
        unit={view.unit}
        dotted={view.dotted ? { rate: metronome.dottedRate, onChange: metronome.selectDottedRate } : undefined}
        height={segment}
      />
      <View style={{ height: compact ? 4 : 12 }} />
      <MetronomeTransport compact={compact} scale={scale} practiceInline={inlinePractice} />
      {inlinePractice && <PracticeForm width={Math.min(CONTROLS_WIDTH * scale, width - 32)} height={height - controlsHeight - 80} />}
    </View>
  );

  return (
    <View style={[styles.root, { width, height, flexDirection: horizontal ? 'row' : 'column' }]} testID="metronome-view">
      {orbit}
      {controls}
      <TempoKeypad visible={keypad} bpm={metronome.bpm} unit={view.unit} dotted={view.dotted} onClose={() => setKeypad(false)} onSet={metronome.setTempo} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'center', justifyContent: 'space-evenly' },
  orbitColumn: { alignItems: 'center' },
  hintClose: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -8 },
  toastButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderColor: 'transparent' },
  controls: { alignItems: 'center' },
  hint: { minHeight: 30, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12 },
  hintText: { fontSize: 14, fontWeight: '500', textAlign: 'center', flexShrink: 1 },
  toast: { height: 40, marginTop: -5, marginBottom: -5, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 18, borderRadius: 20 },
  toastText: { fontFamily: Fonts.sans, fontSize: 15, fontWeight: '700' },
  toastAction: { fontFamily: Fonts.sans, fontSize: 15, fontWeight: '700', textDecorationLine: 'underline' },
  feedbackSpace: { height: 30 },
  groupings: { flexDirection: 'row', gap: 2, padding: 4, borderRadius: 24, alignSelf: 'stretch', justifyContent: 'center' },
  selected: { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } },
  countChoice: { maxWidth: undefined, flexDirection: 'row', gap: 8 },
  grouping: { flex: 1, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  groupingText: { fontFamily: Fonts.sans, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
