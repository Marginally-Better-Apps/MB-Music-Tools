import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { BottomSheet, Button, Form, Host, HStack, Picker, Section, Slider, Spacer, Stepper, Text as SwiftText, TextField, Toggle } from '@expo/ui/swift-ui';
import { accessibilityLabel, background, font, listRowBackground, pickerStyle, presentationDetents, presentationDragIndicator, scrollContentBackground, tag, tint } from '@expo/ui/swift-ui/modifiers';

import { Glass } from '@/components/glass';
import { Fonts } from '@/constants/theme';
import { suspendKeys, useMetronome } from '@/hooks/use-metronome';
import { useTheme } from '@/hooks/use-theme';
import { ClickSound, getPreferences, Preset, savePreferences, usePreferences } from '@/lib/preferences';

const MAX_PRESETS = 24;

const SOUNDS: { value: ClickSound; label: string }[] = [
  { value: 'wood', label: 'Woodblock' },
  { value: 'click', label: 'Click' },
  { value: 'beep', label: 'Beep' },
];

/** Tap · Play · Practice. Play is a brass disc; while playing it opens into a ring. */
export function MetronomeTransport({ scale = 1, compact = false, practiceInline = false }: { scale?: number; compact?: boolean; practiceInline?: boolean }) {
  const theme = useTheme();
  const metronome = useMetronome();
  const [practiceOpen, setPracticeOpen] = useState(false);
  const play = Math.round((compact ? 72 : 84) * scale);
  const side = Math.round((compact ? 56 : 62) * scale);
  const tapScale = useSharedValue(1);
  const tapStyle = useAnimatedStyle(() => ({ transform: [{ scale: tapScale.value }] }));
  const practicing = (metronome.gapOn > 0 && metronome.gapOff > 0) || metronome.trainer;
  const reduceMotion = useReducedMotion();
  const tap = () => {
    if (!reduceMotion) tapScale.set(withSequence(withTiming(0.9, { duration: 50 }), withSpring(1, { stiffness: 500, damping: 18 })));
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    metronome.tap();
  };

  return (
    <View style={[styles.row, { gap: 36 * scale }]}>
      <View style={[styles.cell, { marginTop: (play - side) / 2 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Tap tempo" accessibilityHint="Tap along with the music to set the tempo" onAccessibilityTap={tap} onPressIn={tap} testID="tap-tempo">
          <Animated.View style={tapStyle}>
            <Glass interactive style={[styles.round, { width: side, height: side, borderRadius: side / 2 }]}>
              <SymbolView name="hand.tap.fill" tintColor={theme.ink} size={side * 0.4} />
            </Glass>
          </Animated.View>
        </Pressable>
        <View style={styles.labelRow}>
          {metronome.tapCount > 0 ? (
            Array.from({ length: Math.min(8, metronome.tapCount) }, (_, index) => <View key={index} style={[styles.pip, { backgroundColor: theme.brass }]} />)
          ) : (
            <Text style={[styles.label, { color: theme.ink2 }]} maxFontSizeMultiplier={1.6}>Tap</Text>
          )}
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={metronome.playing ? 'Stop metronome' : 'Start metronome'}
        onPress={() => { void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); metronome.toggle(); }}
        testID="playback"
        style={({ pressed }) => [
          styles.round,
          {
            width: play,
            height: play,
            borderRadius: play / 2,
            backgroundColor: metronome.playing ? 'transparent' : theme.brass,
            borderWidth: metronome.playing ? 4 : 0,
            borderColor: theme.brass,
            transform: [{ scale: pressed ? 0.94 : 1 }],
          },
        ]}>
        <SymbolView
          name={metronome.playing ? 'stop.fill' : 'play.fill'}
          tintColor={metronome.playing ? theme.brassText : theme.brassInk}
          size={play * 0.36}
          style={metronome.playing ? undefined : { marginLeft: play * 0.05 }}
        />
      </Pressable>

      {practiceInline ? null : <View style={[styles.cell, { marginTop: (play - side) / 2 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Practice"
          accessibilityHint="Click sound, silent bars and the speed trainer"
          onPress={() => setPracticeOpen(true)}
          testID="practice-options"
          style={{ width: side, height: side }}>
          <Glass interactive tint={practicing ? `${theme.brass}33` : undefined} style={[styles.round, { width: side, height: side, borderRadius: side / 2 }]}>
            <SymbolView name="slider.horizontal.3" tintColor={practicing ? theme.brassText : theme.ink} size={side * 0.4} />
          </Glass>
        </Pressable>
        <View style={styles.labelRow}>
          <Text style={[styles.label, { color: theme.ink2 }]} maxFontSizeMultiplier={1.6}>Practice</Text>
        </View>
      </View>}
      <PracticeSheet open={practiceOpen} onOpenChange={setPracticeOpen} />
    </View>
  );
}

function PracticeSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { appearance } = usePreferences();
  return (
    <Host matchContents style={styles.sheetHost} colorScheme={appearance === 'system' ? undefined : appearance}>
      <BottomSheet isPresented={open} onIsPresentedChange={next => { if (!next) suspendKeys(false); onOpenChange(next); }}>
        <PracticeSections sheet />
      </BottomSheet>
    </Host>
  );
}

/** The practice options laid out on screen (large iPad landscape), instead of in a sheet. */
export function PracticeForm({ height, width }: { height: number; width: number }) {
  const { appearance } = usePreferences();
  if (height < 240) return null;
  return (
    <Host style={{ width, height, marginTop: 16 }} colorScheme={appearance === 'system' ? undefined : appearance}>
      <PracticeSections />
    </Host>
  );
}

function PracticeSections({ sheet = false }: { sheet?: boolean }) {
  const theme = useTheme();
  const prefs = usePreferences();
  const metronome = useMetronome();
  const [name, setName] = useState('');
  const [field, setField] = useState(0);
  const gap = metronome.gapOn > 0 && metronome.gapOff > 0;
  const bars = (count: number) => `${count} ${count === 1 ? 'bar' : 'bars'}`;
  const row = [listRowBackground(theme.surface)];
  const unitWord = metronome.view.dotted ? '♩. =' : metronome.beatUnit === 8 ? '♪ =' : metronome.beatUnit === 16 ? '𝅘𝅥𝅯 =' : metronome.beatUnit === 2 ? '𝅗𝅥 =' : '♩ =';
  const [removed, setRemoved] = useState<Preset | null>(null);
  const full = prefs.presets.length >= MAX_PRESETS;
  const save = () => {
    if (full) return;
    const presets = getPreferences().presets;
    const taken = new Set(presets.map(item => item.name));
    const numbers = presets.map(item => Number(item.name.match(/^Setup (\d+)$/)?.[1] ?? 0));
    const base = name.trim().slice(0, 34);
    let label = base || `Setup ${Math.max(0, ...numbers) + 1}`;
    // Never overwrite silently: a repeated name gets a number (and stays under the 40-character limit).
    for (let copy = 2; taken.has(label); copy += 1) label = `${base} (${copy})`;
    savePreferences({ presets: [metronome.presetFromCurrent(label), ...presets] });
    setName('');
    setField(key => key + 1);
  };
  const remove = (preset: Preset) => {
    setRemoved(preset);
    savePreferences({ presets: getPreferences().presets.filter(item => item.name !== preset.name) });
  };
  const describe = (preset: Preset) => `${preset.timeSignature} · ${preset.bpm}${preset.trainer ? ` → ${preset.trainer.target}` : ''}${preset.gapOn ? ' · silent bars' : ''}`;
  return (
    <Form modifiers={[...(sheet ? [presentationDetents(['medium', 'large']), presentationDragIndicator('visible')] : []), tint(theme.brassText), scrollContentBackground('hidden'), background(theme.bg)]}>
      {sheet && (
        <Section>
          <SwiftText modifiers={[font({ size: 28, weight: 'bold', design: 'rounded' }), listRowBackground('clear')]}>Practice</SwiftText>
        </Section>
      )}
      <Section title="Start">
        <Picker label="Count-in" selection={metronome.countInBars} onSelectionChange={(value: number) => metronome.setCountIn(value)} modifiers={row} testID="count-in-picker">
          <SwiftText modifiers={[tag(0)]}>None</SwiftText>
          <SwiftText modifiers={[tag(1)]}>1 bar</SwiftText>
          <SwiftText modifiers={[tag(2)]}>2 bars</SwiftText>
        </Picker>
      </Section>
      <Section title="Sound">
        <Picker label="Click sound" modifiers={[pickerStyle('segmented'), ...row]} selection={metronome.sound} onSelectionChange={(value: ClickSound) => metronome.setSound(value)} testID="sound-picker">
          {SOUNDS.map(option => <SwiftText key={option.value} modifiers={[tag(option.value)]}>{option.label}</SwiftText>)}
        </Picker>
        <HStack spacing={12} modifiers={row}>
          <SwiftText>Click</SwiftText>
          <Slider value={metronome.volume} min={0} max={1} onValueChange={value => metronome.setVolume(value)} modifiers={[accessibilityLabel('Click volume')]} />
        </HStack>
        <HStack spacing={12} modifiers={row}>
          <SwiftText>Drone</SwiftText>
          <Slider value={prefs.droneVolume} min={0} max={1} onValueChange={value => metronome.setDroneVolume(value)} modifiers={[accessibilityLabel('Drone volume')]} />
        </HStack>
        <Toggle label="Vibrate on each beat" isOn={metronome.haptics} onIsOnChange={value => metronome.setHaptics(value)} modifiers={row} />
      </Section>
      <Section title="Silent bars" footer={<SwiftText>The click drops out so you can check that you keep time on your own. The centre counts the silent bars down.</SwiftText>}>
        <Toggle label="Practice with silent bars" isOn={gap} onIsOnChange={value => metronome.setGap(value ? 2 : 0, value ? 2 : 0)} modifiers={row} />
        {gap && <Stepper label={`Play ${bars(metronome.gapOn)}`} value={metronome.gapOn} min={1} max={16} onValueChange={value => metronome.setGap(value, metronome.gapOff)} modifiers={row} />}
        {gap && <Stepper label={`Then rest ${bars(metronome.gapOff)}`} value={metronome.gapOff} min={1} max={16} onValueChange={value => metronome.setGap(metronome.gapOn, value)} modifiers={row} />}
        {gap && <Toggle label="Hide the moving beat while silent" isOn={metronome.hideInRests} onIsOnChange={value => savePreferences({ hideInRests: value })} modifiers={row} />}
      </Section>
      <Section title="Speed trainer" footer={<SwiftText>{`Each run starts at ${unitWord} ${metronome.startBpm} and moves toward the goal while you play. Your saved tempo stays ${metronome.startBpm}.`}</SwiftText>}>
        <Toggle
          label="Change tempo as I play"
          isOn={metronome.trainer}
          onIsOnChange={value => metronome.setTrainer({ trainer: value, trainerTarget: value && prefs.trainerTarget === prefs.bpm ? Math.min(300, prefs.bpm + 20) : prefs.trainerTarget })}
          modifiers={row}
        />
        {metronome.trainer && <Stepper label={`Goal ${unitWord} ${metronome.trainerTarget}`} value={metronome.trainerTarget} min={30} max={300} step={2} onValueChange={value => metronome.setTrainer({ trainerTarget: value })} modifiers={row} />}
        {metronome.trainer && <Stepper label={`${metronome.trainerTarget >= metronome.startBpm ? 'Add' : 'Remove'} ${metronome.trainerStep} each step`} value={metronome.trainerStep} min={1} max={20} onValueChange={value => metronome.setTrainer({ trainerStep: value })} modifiers={row} />}
        {metronome.trainer && <Stepper label={`Every ${bars(metronome.trainerEvery)}`} value={metronome.trainerEvery} min={1} max={16} onValueChange={value => metronome.setTrainer({ trainerEvery: value })} modifiers={row} />}
      </Section>
      <Section title="Saved setups" footer={<SwiftText>{full ? `You have ${MAX_PRESETS} setups. Delete one to save another.` : 'Saves tempo, meter, counting, clicks, accents, sound, count-in, silent bars and the speed trainer.'}</SwiftText>}>
        {removed && (
          <Button
            label={full ? `Delete a setup to restore ${removed.name}` : `Restore ${removed.name}`}
            systemImage="arrow.uturn.backward"
            onPress={() => {
              const presets = getPreferences().presets;
              if (presets.length >= MAX_PRESETS) return;
              setRemoved(null);
              // A setup saved under the same name since then keeps it; the restored one gets a number.
              let name = removed.name;
              for (let copy = 2; presets.some(item => item.name === name); copy += 1) name = `${removed.name.slice(0, 34)} (${copy})`;
              savePreferences({ presets: [{ ...removed, name }, ...presets] });
            }}
            modifiers={row}
          />
        )}
        {prefs.presets.map(preset => (
          <HStack key={preset.name} modifiers={row}>
            <Button label={`${preset.name} — ${describe(preset)}`} onPress={() => metronome.loadPreset(preset)} />
            <Spacer />
            <Button systemImage="trash" role="destructive" modifiers={[accessibilityLabel(`Delete ${preset.name}`)]} onPress={() => remove(preset)} />
          </HStack>
        ))}
        <HStack modifiers={row}>
          <TextField key={field} placeholder={`Name, e.g. ${metronome.timeSignature} march`} onTextChange={setName} onFocusChange={focused => suspendKeys(focused)} maxLength={40} />
          <Button label="Save" onPress={save} modifiers={full ? [tint(theme.ink3)] : []} />
        </HStack>
      </Section>
      <Section title="Accents" footer={<SwiftText>Tap a beat on the ring to cycle strong, normal, soft and silent. Drag around the ring to change tempo.</SwiftText>}>
        <Button label={`Reset ${metronome.timeSignature} accents`} onPress={() => metronome.resetAccents()} modifiers={[...row, ...(metronome.customAccents ? [] : [tint(theme.ink3)])]} />
      </Section>
    </Form>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center' },
  cell: { alignItems: 'center', gap: 6 },
  round: { alignItems: 'center', justifyContent: 'center' },
  labelRow: { minHeight: 18, flexDirection: 'row', alignItems: 'center', gap: 4 },
  label: { fontFamily: Fonts.sans, fontSize: 14, fontWeight: '600' },
  pip: { width: 6, height: 6, borderRadius: 3 },
  sheetHost: { position: 'absolute', width: 0, height: 0 },
});
