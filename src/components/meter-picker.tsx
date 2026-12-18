import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { BottomSheet, Button, HStack, Host, Picker, Spacer, Text as SwiftText, VStack, ZStack } from '@expo/ui/swift-ui';
import { font, frame, padding, pickerStyle, presentationDetents, presentationDragIndicator, tag, tint } from '@expo/ui/swift-ui/modifiers';

import { Fonts } from '@/constants/theme';
import { Glass } from '@/components/glass';
import { useTheme } from '@/hooks/use-theme';
import { usePreferences } from '@/lib/preferences';
import { suspendKeys } from '@/hooks/use-metronome';
import {
  BEAT_UNITS,
  getBeatsPerMeasure,
  getBeatUnit,
  MAX_BEATS_PER_MEASURE,
  METER_PRESETS,
  MIN_BEATS_PER_MEASURE,
  TimeSignature,
} from '@/lib/time-signature';

const BEAT_COUNTS = Array.from({ length: MAX_BEATS_PER_MEASURE - MIN_BEATS_PER_MEASURE + 1 }, (_, index) => index + MIN_BEATS_PER_MEASURE);

/** A time signature engraved the way it sits on a staff: one number over the other. */
export function StackedMeter({ signature, color, size = 17 }: { signature: TimeSignature; color: string; size?: number }) {
  return (
    <View style={styles.stack}>
      <Text style={[styles.digit, { color, fontSize: size, lineHeight: size * 0.98 }]} maxFontSizeMultiplier={1.2}>{getBeatsPerMeasure(signature)}</Text>
      <Text style={[styles.digit, { color, fontSize: size, lineHeight: size * 0.98 }]} maxFontSizeMultiplier={1.2}>{getBeatUnit(signature)}</Text>
    </View>
  );
}

type MeterPickerProps = { onChange: (signature: TimeSignature) => void; value: TimeSignature; height?: number };

export function MeterPicker({ onChange, value, height = 52 }: MeterPickerProps) {
  const theme = useTheme();
  const { appearance } = usePreferences();
  const isCustom = !METER_PRESETS.includes(value);
  const [editing, setEditing] = useState(false);
  // The wheels spin through many values; only the one you stop on is applied.
  const [draft, setDraft] = useState<TimeSignature | null>(null);
  const shown = draft ?? value;
  const beats = getBeatsPerMeasure(shown);
  const unit = getBeatUnit(shown);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const propose = (next: TimeSignature) => {
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { onChange(next); setDraft(null); }, 450);
  };
  const finish = (open: boolean) => {
    if (open !== editing) suspendKeys(open);
    setEditing(open);
    if (!open && draft) {
      if (timer.current) clearTimeout(timer.current);
      onChange(draft);
      setDraft(null);
    }
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const digit = Math.round(height * 0.33);

  return (
    <Glass style={styles.segments} testID="meter-picker">
      {METER_PRESETS.map((preset) => {
        const selected = preset === value;
        return (
          <Pressable
            key={preset}
            accessibilityLabel={`${preset} time`}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(preset)}
            style={[styles.segment, { minHeight: height }, selected && [styles.selected, { backgroundColor: theme.selected }]]}>
            <StackedMeter signature={preset} color={selected ? theme.ink : theme.ink2} size={digit} />
          </Pressable>
        );
      })}
      <Pressable
        accessibilityHint="Choose any time signature"
        accessibilityLabel={isCustom ? `Custom time, ${value}` : 'Custom time'}
        accessibilityRole="button"
        accessibilityState={{ selected: isCustom }}
        onPress={() => finish(true)}
        style={[styles.segment, { minHeight: height }, isCustom && [styles.selected, { backgroundColor: theme.selected }]]}>
        {isCustom ? <StackedMeter signature={value} color={theme.ink} size={digit} /> : <Text style={[styles.more, { color: theme.ink2 }]}>•••</Text>}
      </Pressable>

      <Host matchContents style={styles.sheetHost} colorScheme={appearance === 'system' ? undefined : appearance}>
        <BottomSheet isPresented={editing} onIsPresentedChange={finish}>
          <VStack modifiers={[presentationDetents([{ height: 310 }]), presentationDragIndicator('visible'), padding({ top: 16 }), tint(theme.brassText)]} spacing={4}>
            <ZStack modifiers={[padding({ horizontal: 20 })]}>
              <SwiftText modifiers={[font({ size: 17, weight: 'semibold' })]}>Time Signature</SwiftText>
              <HStack>
                <Spacer />
                <Button label="Done" modifiers={[font({ size: 17, weight: 'semibold' })]} onPress={() => finish(false)} />
              </HStack>
            </ZStack>
            <HStack spacing={0}>
              <Picker
                label="Beats per measure"
                modifiers={[pickerStyle('wheel'), frame({ width: 110 })]}
                onSelectionChange={(next: number) => propose(`${next}/${unit}`)}
                selection={beats}
                testID="meter-beats-wheel">
                {BEAT_COUNTS.map((count) => (
                  <SwiftText key={count} modifiers={[tag(count), font({ size: 26, weight: 'semibold' })]}>
                    {String(count)}
                  </SwiftText>
                ))}
              </Picker>
              <SwiftText modifiers={[font({ size: 34, weight: 'light' })]}>/</SwiftText>
              <Picker
                label="Note type"
                modifiers={[pickerStyle('wheel'), frame({ width: 110 })]}
                onSelectionChange={(next: number) => propose(`${beats}/${next}`)}
                selection={unit}
                testID="meter-unit-wheel">
                {BEAT_UNITS.map((option) => (
                  <SwiftText key={option} modifiers={[tag(option), font({ size: 26, weight: 'semibold' })]}>
                    {String(option)}
                  </SwiftText>
                ))}
              </Picker>
            </HStack>
            <SwiftText modifiers={[font({ size: 13 }), padding({ horizontal: 24 })]}>
              Eighth-note meters group in threes and twos; pick a grouping under the meter. Tap a beat on the ring to change its accent.
            </SwiftText>
          </VStack>
        </BottomSheet>
      </Host>
    </Glass>
  );
}

const styles = StyleSheet.create({
  segments: { flexDirection: 'row', borderRadius: 20, padding: 4, gap: 2, alignSelf: 'stretch' },
  segment: { flex: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  selected: { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } },
  stack: { alignItems: 'center' },
  digit: { fontFamily: Fonts.sans, fontWeight: '700', letterSpacing: -0.3, fontVariant: ['tabular-nums'] },
  more: { fontSize: 16, fontWeight: '700', letterSpacing: 1 },
  sheetHost: { position: 'absolute', width: 0, height: 0 },
});
