import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import Animated, { useAnimatedStyle, useDerivedValue, useReducedMotion, withSequence, withTiming } from 'react-native-reanimated';
import { Button, HStack, Host, Image, Menu, Text as SwiftText } from '@expo/ui/swift-ui';
import { font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';

import { Accidental, splitNote } from '@/components/accidental';
import { writtenDrone } from '@/components/drone-bar';
import { Glass } from '@/components/glass';
import { Fonts } from '@/constants/theme';
import { drone } from '@/hooks/use-drone';
import { beatClock, metronome } from '@/hooks/use-metronome';
import { useTheme } from '@/hooks/use-theme';
import { speakNote, TRANSPOSITIONS } from '@/lib/pitch';
import { savePreferences, usePreferences } from '@/lib/preferences';

/** Instrument names instead of key names: students know they play clarinet, not "B♭". */
export function InstrumentMenu() {
  const theme = useTheme();
  const { transposition, appearance } = usePreferences();
  const current = TRANSPOSITIONS.find(option => option.id === transposition) ?? TRANSPOSITIONS[0];
  const short = current.short;
  return (
    <Glass interactive style={styles.pill} accessibilityLabel={`Instrument transposition, ${short}`} testID="transposition-picker">
      <Host matchContents colorScheme={appearance === 'system' ? undefined : appearance}>
        <Menu
          label={
            <HStack spacing={6}>
              <SwiftText modifiers={[font({ size: 16, weight: 'semibold' }), foregroundStyle(theme.ink)]}>{short}</SwiftText>
              <Image systemName="chevron.up.chevron.down" size={12} color={theme.ink2} />
            </HStack>
          }>
          {TRANSPOSITIONS.map(option => (
            <Button
              key={option.id}
              label={option.id === 'concert' ? option.instruments : `${option.instruments} (${option.key})`}
              systemImage={option.id === transposition ? 'checkmark' : undefined}
              onPress={() => savePreferences({ transposition: option.id })}
            />
          ))}
        </Menu>
      </Host>
    </Glass>
  );
}

export function IconButton({ symbol, label, onPress, testID }: { symbol: 'gearshape' | 'xmark'; label: string; onPress: () => void; testID?: string }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} testID={testID} hitSlop={6}>
      <Glass interactive style={styles.icon}>
        <SymbolView name={symbol} tintColor={theme.ink} size={20} weight="medium" />
      </Glass>
    </Pressable>
  );
}

/** While the metronome plays behind the tuner: a beating dot and the tempo (opens the metronome), and a stop. */
export function RunningChip({ bpm, onOpen }: { bpm: number; onOpen: () => void }) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const pulse = useDerivedValue(() => {
    const count = beatClock.beats.value;
    return count === 0 || reduceMotion ? 0 : withSequence(withTiming(1, { duration: 40 }), withTiming(0, { duration: 260 }));
  });
  const dot = useAnimatedStyle(() => ({ transform: [{ scale: 1 + pulse.value * 0.6 }], opacity: 0.55 + pulse.value * 0.45 }));
  return (
    <Glass style={styles.chip} tint={`${theme.brass}33`}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Metronome playing at ${bpm} BPM. Show metronome`} onPress={onOpen} style={({ pressed }) => [styles.chipBody, { opacity: pressed ? 0.7 : 1 }]}>
        <Animated.View style={[styles.dot, { backgroundColor: theme.brass }, dot]} />
        <Text style={[styles.chipText, { color: theme.ink }]}>{bpm}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Stop metronome" onPress={() => metronome.stop()} style={({ pressed }) => [styles.chipStop, { opacity: pressed ? 0.6 : 1 }]}>
        <SymbolView name="stop.fill" size={13} tintColor={theme.ink} />
      </Pressable>
    </Glass>
  );
}

/** While a drone sounds behind the metronome: its note and a stop, so it never plays out of reach. */
export function DroneChip() {
  const theme = useTheme();
  const { droneMidi, transposition, spelling } = usePreferences();
  const note = writtenDrone(droneMidi, transposition, spelling);
  return (
    <Glass style={styles.chip} tint={`${theme.brass}33`}>
      <View style={styles.chipBody} accessible accessibilityLabel={`Drone playing, ${speakNote(note)}`}>
        <SymbolView name="waveform" size={14} tintColor={theme.brassText} />
        <Text style={[styles.chipText, { color: theme.ink }]}>{splitNote(note.name).letter}</Text>
        {splitNote(note.name).accidental && <View style={{ marginLeft: -6, marginTop: -6 }}><Accidental kind={splitNote(note.name).accidental!} color={theme.ink} height={11} /></View>}
        <Text style={[styles.chipText, { color: theme.ink, fontSize: 12, marginLeft: -6, marginTop: 6 }]}>{note.octave}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Stop drone" onPress={() => drone.stop()} style={({ pressed }) => [styles.chipStop, { opacity: pressed ? 0.6 : 1 }]}>
        <SymbolView name="stop.fill" size={13} tintColor={theme.ink} />
      </Pressable>
    </Glass>
  );
}

const styles = StyleSheet.create({
  pill: { height: 44, borderRadius: 22, paddingHorizontal: 16, justifyContent: 'center' },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  chip: { height: 44, borderRadius: 22, paddingLeft: 14, flexDirection: 'row', alignItems: 'center' },
  chipBody: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 4 },
  chipStop: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 9, height: 9, borderRadius: 4.5 },
  chipText: { fontFamily: Fonts.sans, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
