import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { beatFigure, NoteFigure } from '@/components/note-figure';
import { Fonts } from '@/constants/theme';
import { suspendKeys } from '@/hooks/use-metronome';
import { NativeMetronome } from '@/native/metronome';
import { useTheme } from '@/hooks/use-theme';
import { MAX_BPM, MIN_BPM, tempoMarking } from '@/lib/tempo';

type TempoKeypadProps = { visible: boolean; bpm: number; unit: number; dotted: boolean; onClose: () => void; onSet: (bpm: number) => void };

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'] as const;

/** Type a tempo: a big readout that names the tempo as you type, and a range that never surprises. */
export function TempoKeypad({ visible, bpm, unit, dotted, onClose, onSet }: TempoKeypadProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const short = height < 720;
  // On iPad the keypad is a centred card, not a sheet from the bottom edge.
  const card = width >= 700 && height >= 700;
  const [entry, setEntry] = useState('');
  // Opening shows the current tempo (valid); the first digit replaces it; Clear leaves it empty.
  const [cleared, setCleared] = useState(false);
  const value = entry ? Number.parseInt(entry, 10) : cleared ? NaN : bpm;
  const valid = Number.isFinite(value) && value >= MIN_BPM && value <= MAX_BPM;
  const shown = entry || (cleared ? '–' : String(bpm));
  const close = () => { setEntry(''); setCleared(false); onClose(); };
  const press = (key: (typeof KEYS)[number]) => {
    void Haptics.selectionAsync();
    if (key === 'clear') { setEntry(''); setCleared(true); }
    else if (key === 'back') { setEntry(current => current.slice(0, -1)); setCleared(true); }
    else setEntry(current => (current.length >= 3 ? current : `${current}${key}`.replace(/^0+/, '')));
  };
  const confirm = () => {
    if (!valid) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    onSet(value);
    close();
  };

  // While open, Return sets and Escape cancels; the metronome's own shortcuts wait.
  const keyHandler = useRef<(key: string) => void>(() => {});
  useEffect(() => {
    keyHandler.current = key => {
      if (key === 'return') confirm();
      else if (key === 'escape') close();
      else if (key === 'delete') press('back');
      else if (/^[0-9]$/.test(key)) press(key as (typeof KEYS)[number]);
    };
  });
  useEffect(() => {
    if (!visible) return;
    suspendKeys(true);
    const keys = NativeMetronome.addListener('onKey', event => keyHandler.current(event.key));
    return () => { suspendKeys(false); keys.remove(); };
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close} supportedOrientations={['portrait', 'landscape']}>
      <Pressable style={styles.scrim} onPress={close} accessibilityLabel="Cancel" accessibilityRole="button" />
      <View style={[styles.sheet, card ? styles.card : null, { backgroundColor: theme.bg, borderColor: theme.hairline, paddingBottom: card ? 20 : insets.bottom + 16 }]} accessibilityViewIsModal>
        <View style={styles.readout} accessible accessibilityLabel={`Tempo ${shown} BPM`}>
          <View style={styles.numberRow}>
            <NoteFigure {...beatFigure(unit, dotted)} color={theme.ink2} height={short ? 26 : 32} />
            <Text style={[styles.equals, { color: theme.ink2 }]}>=</Text>
            <Text style={[styles.number, short && styles.numberShort, { color: entry && !valid ? theme.ink3 : theme.ink }]} maxFontSizeMultiplier={1}>{shown}</Text>
          </View>
          <Text style={[styles.hint, { color: theme.ink2 }]}>
            {entry && !valid ? `${MIN_BPM}–${MAX_BPM} BPM` : tempoMarking(Number.parseInt(shown, 10) || bpm, unit, dotted)}
          </Text>
        </View>
        <View style={styles.grid}>
          {KEYS.map(key => (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={key === 'clear' ? 'Clear' : key === 'back' ? 'Delete' : key}
              onPress={() => press(key)}
              style={({ pressed }) => [styles.key, short && styles.keyShort, { backgroundColor: pressed ? theme.surface2 : theme.surface, opacity: key.length > 1 ? 0.85 : 1 }]}>
              {key === 'back' ? (
                <SymbolView name="delete.left" size={24} tintColor={theme.ink} />
              ) : (
                <Text style={[key === 'clear' ? styles.clear : styles.digit, { color: theme.ink }]}>{key === 'clear' ? 'Clear' : key}</Text>
              )}
            </Pressable>
          ))}
        </View>
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={close} style={({ pressed }) => [styles.action, { backgroundColor: theme.surface, opacity: pressed ? 0.7 : 1 }]}>
            <Text style={[styles.actionLabel, { color: theme.ink }]}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Set tempo"
            accessibilityState={{ disabled: !valid }}
            disabled={!valid}
            onPress={confirm}
            testID="keypad-set"
            style={({ pressed }) => [styles.action, { backgroundColor: theme.brass, opacity: !valid ? 0.4 : pressed ? 0.8 : 1 }]}>
            <Text style={[styles.actionLabel, { color: theme.brassInk }]}>Set tempo</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(10,9,7,0.45)' },
  card: { bottom: undefined, top: '22%', borderRadius: 28, maxWidth: 420 },
  sheet: { position: 'absolute', bottom: 0, alignSelf: 'center', width: '100%', maxWidth: 440, borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: StyleSheet.hairlineWidth, paddingTop: 20, paddingHorizontal: 20, gap: 14 },
  readout: { alignItems: 'center' },
  numberRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  equals: { fontFamily: Fonts.sans, fontSize: 24, fontWeight: '500' },
  number: { fontFamily: Fonts.sans, fontSize: 72, lineHeight: 80, fontWeight: '700', fontVariant: ['tabular-nums'] },
  numberShort: { fontSize: 54, lineHeight: 60 },
  keyShort: { height: 46 },
  hint: { fontFamily: Fonts.sans, fontSize: 17, fontWeight: '500' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 10 },
  key: { width: '31.5%', height: 58, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  digit: { fontFamily: Fonts.sans, fontSize: 28, fontWeight: '600' },
  clear: { fontFamily: Fonts.sans, fontSize: 17, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 12 },
  action: { flex: 1, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { fontFamily: Fonts.sans, fontSize: 18, fontWeight: '700' },
});
