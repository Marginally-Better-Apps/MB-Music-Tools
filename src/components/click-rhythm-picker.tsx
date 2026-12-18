import { Pressable, StyleSheet } from 'react-native';

import { NoteFigure, subdivisionFigure } from '@/components/note-figure';
import { Glass } from '@/components/glass';
import { useTheme } from '@/hooks/use-theme';
import { ClickRhythm, CLICK_RHYTHMS } from '@/lib/click-rhythm';

type ClickRhythmPickerProps = {
  onChange: (rhythm: ClickRhythm) => void;
  value: ClickRhythm;
  /** The meter's beat note, so the figures show what will really sound. */
  unit: number;
  /** Compound meter counted in dotted quarters: the choice is beats only or every eighth. */
  dotted?: { rate: 1 | 3; onChange: (rate: 1 | 3) => void };
  height?: number;
};

/** Clicks per beat, shown as the beamed figure a player would count, in the meter's own note values. */
export function ClickRhythmPicker({ onChange, value, unit, dotted, height = 52 }: ClickRhythmPickerProps) {
  const theme = useTheme();
  const options = dotted
    ? ([{ key: 1, label: 'Dotted quarters only', selected: dotted.rate === 1, press: () => dotted.onChange(1) }, { key: 3, label: 'Every eighth note', selected: dotted.rate === 3, press: () => dotted.onChange(3) }] as const)
    : CLICK_RHYTHMS.map(option => ({ key: option.rate, label: option.label, selected: option.id === value, press: () => onChange(option.id) }));
  return (
    <Glass style={styles.segments} testID="click-rhythm-picker">
      {options.map(option => (
        <Pressable
          key={option.key}
          accessibilityRole="button"
          accessibilityLabel={`${option.label} click rhythm`}
          accessibilityState={{ selected: option.selected }}
          onPress={option.press}
          style={[styles.segment, { minHeight: height }, option.selected && [styles.selected, { backgroundColor: theme.selected }]]}>
          <NoteFigure {...subdivisionFigure(unit, option.key, !!dotted)} color={option.selected ? theme.ink : theme.ink2} height={Math.round(height * 0.58)} />
        </Pressable>
      ))}
    </Glass>
  );
}

const styles = StyleSheet.create({
  segments: { flexDirection: 'row', borderRadius: 20, padding: 4, gap: 2, alignSelf: 'stretch' },
  segment: { flex: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  selected: { shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } },
});
