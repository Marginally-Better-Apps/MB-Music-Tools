import { Pressable, StyleSheet, Text, useWindowDimensions } from 'react-native';
import { SymbolView } from 'expo-symbols';
import Animated, { useAnimatedStyle, useDerivedValue, useReducedMotion, withSequence, withTiming } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';

import { Glass } from '@/components/glass';
import { Fonts } from '@/constants/theme';
import { beatClock } from '@/hooks/use-metronome';
import { useTheme } from '@/hooks/use-theme';
import { Tool } from '@/lib/preferences';

const TOOLS: { id: Tool; label: string; symbol: 'tuningfork' | 'metronome.fill' | 'rectangle.split.2x1' }[] = [
  { id: 'tuner', label: 'Tuner', symbol: 'tuningfork' },
  { id: 'both', label: 'Both', symbol: 'rectangle.split.2x1' },
  { id: 'metronome', label: 'Metronome', symbol: 'metronome.fill' },
];

type ToolDockProps = { value: Tool; onChange: (tool: Tool) => void; allowBoth: boolean; metronomePlaying: boolean };

/** Two tools, one switch. On a big screen a third choice shows them side by side. */
export function ToolDock({ value, onChange, allowBoth, metronomePlaying }: ToolDockProps) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  // At large text sizes the label moves under its icon instead of disappearing.
  const stacked = fontScale > 1.3;
  const tools = allowBoth ? TOOLS : TOOLS.filter(tool => tool.id !== 'both');
  return (
    <Glass style={styles.dock} accessibilityRole="tablist">
      {tools.map(tool => {
        const selected = tool.id === value;
        return (
          <Pressable
            key={tool.id}
            accessibilityRole="tab"
            accessibilityLabel={tool.label}
            accessibilityState={{ selected }}
            onPress={() => {
              if (!selected) void Haptics.selectionAsync();
              onChange(tool.id);
            }}
            testID={`tool-${tool.id}`}
            style={[styles.item, stacked && styles.stacked, selected && { backgroundColor: theme.fill }]}>
            <SymbolView name={tool.symbol} size={18} tintColor={selected ? theme.brassText : theme.ink} />
            <Text style={[styles.label, stacked && styles.labelStacked, { color: selected ? theme.brassText : theme.ink }]} maxFontSizeMultiplier={2} numberOfLines={1}>{tool.label}</Text>
            {tool.id === 'metronome' && metronomePlaying && !selected && value !== 'both' && <BeatDot />}
          </Pressable>
        );
      })}
    </Glass>
  );
}

function BeatDot() {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const pulse = useDerivedValue(() => {
    const count = beatClock.beats.value;
    return count === 0 || reduceMotion ? 0 : withSequence(withTiming(1, { duration: 40 }), withTiming(0, { duration: 260 }));
  });
  const style = useAnimatedStyle(() => ({ opacity: 0.5 + pulse.value * 0.5, transform: [{ scale: 1 + pulse.value * 0.5 }] }));
  return <Animated.View style={[styles.beat, { backgroundColor: theme.brass }, style]} />;
}

const styles = StyleSheet.create({
  dock: { flexDirection: 'row', borderRadius: 30, padding: 4, gap: 2, alignSelf: 'center' },
  item: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 8 },
  label: { fontFamily: Fonts.sans, fontSize: 15, fontWeight: '600' },
  stacked: { flexDirection: 'column', gap: 2, paddingVertical: 6, paddingHorizontal: 12 },
  labelStacked: { fontSize: 12 },
  beat: { width: 8, height: 8, borderRadius: 4, marginLeft: -2 },
});
