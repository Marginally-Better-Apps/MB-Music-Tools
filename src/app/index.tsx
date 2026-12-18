import { useEffect, useState } from 'react';
import { AppState, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeIn } from 'react-native-reanimated';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams } from 'expo-router';

import { MetronomeView } from '@/components/metronome-view';
import { SettingsSheet } from '@/components/settings-sheet';
import { ToolDock } from '@/components/tool-dock';
import { DroneChip, IconButton, InstrumentMenu, RunningChip } from '@/components/top-bar';
import { TunerView } from '@/components/tuner-view';
import { setVisibleTool, useBeatRelease, useMetronome } from '@/hooks/use-metronome';
import { drone, useDronePlaying } from '@/hooks/use-drone';
import { useTheme } from '@/hooks/use-theme';
import { setDemoFrequency } from '@/lib/demo-pitch';
import { getPreferences, savePreferences, Tool, usePreferences } from '@/lib/preferences';

const BAR_HEIGHT = 56;
const DOCK_HEIGHT = 56;

/** Room for both tools at once: iPad, or a wide Split View pane. */
function canShowBoth(width: number, height: number) {
  return width >= 700 && height >= 600;
}

export default function Home() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { tool: savedTool, lastSingle } = usePreferences();
  const metronome = useMetronome();
  useBeatRelease(metronome.playing);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { demoHz, demoTool } = useLocalSearchParams<{ demoHz?: string; demoTool?: string }>();
  useEffect(() => { if (__DEV__) setDemoFrequency(Number(demoHz)); }, [demoHz]);
  useEffect(() => {
    if (__DEV__ && (demoTool === 'tuner' || demoTool === 'metronome' || demoTool === 'both')) savePreferences({ tool: demoTool });
  }, [demoTool]);
  const allowBoth = canShowBoth(width, height);
  const preferred: Tool = savedTool ?? (allowBoth ? 'both' : 'tuner');
  const tool: Tool = preferred === 'both' && !allowBoth ? lastSingle : preferred;
  const droning = useDronePlaying();
  setVisibleTool(tool);

  // A drone left sounding behind a locked phone is a surprise; stop it unless the metronome is also playing.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'background' && !metronome.playing) drone.stop();
    });
    return () => subscription.remove();
  }, [metronome.playing]);

  // Count launches once, to retire first-use hints after a few sessions.
  useEffect(() => { savePreferences({ launches: getPreferences().launches + 1 }); }, []);

  useEffect(() => {
    if (!metronome.playing) return;
    void activateKeepAwakeAsync('metronome').catch(() => {});
    return () => { void deactivateKeepAwake('metronome').catch(() => {}); };
  }, [metronome.playing]);

  const contentWidth = width - insets.left - insets.right;
  const contentHeight = height - insets.top - insets.bottom - BAR_HEIGHT - DOCK_HEIGHT - 16;
  const row = width > height;
  // Both: the metronome needs its controls, the tuner needs its disc — split unevenly.
  const paneWidth = tool === 'both' && row ? contentWidth * 0.5 : contentWidth;
  const tunerHeight = tool === 'both' && !row ? contentHeight * 0.52 : contentHeight;
  const metronomeHeight = tool === 'both' && !row ? contentHeight - tunerHeight : contentHeight;

  return (
    <View style={[styles.screen, { backgroundColor: theme.bg, paddingTop: insets.top, paddingBottom: insets.bottom + 8, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={styles.bar}>
        <View style={styles.barSide}>{tool !== 'metronome' && <InstrumentMenu />}</View>
        <View style={styles.barCenter}>
          {tool === 'tuner' && metronome.playing && <RunningChip bpm={metronome.bpm} onOpen={() => savePreferences({ tool: 'metronome', lastSingle: 'metronome' })} />}
          {tool === 'metronome' && droning && <DroneChip />}
        </View>
        <View style={[styles.barSide, styles.barRight]}>
          <IconButton symbol="gearshape" label="Settings" onPress={() => setSettingsOpen(true)} testID="settings-button" />
        </View>
      </View>

      <View style={[styles.content, { flexDirection: row ? 'row' : 'column' }]}>
        {tool !== 'metronome' && (
          <Animated.View key="tuner" entering={FadeIn.duration(220)} style={{ width: paneWidth, height: tunerHeight, overflow: 'hidden' }}>
            <TunerView width={paneWidth} height={tunerHeight} />
          </Animated.View>
        )}
        {tool === 'both' && <View style={[row ? styles.dividerV : styles.dividerH, { backgroundColor: theme.hairline }]} />}
        {tool !== 'tuner' && (
          <Animated.View key={`metronome-${tool}`} entering={FadeIn.duration(220)} style={{ width: paneWidth, height: metronomeHeight }}>
            <MetronomeView width={paneWidth} height={metronomeHeight} />
          </Animated.View>
        )}
      </View>

      <ToolDock value={tool} allowBoth={allowBoth} metronomePlaying={metronome.playing} onChange={next => savePreferences(next === 'both' ? { tool: next } : { tool: next, lastSingle: next })} />
      <SettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  bar: { height: BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 },
  barSide: { flex: 1, flexDirection: 'row' },
  barRight: { justifyContent: 'flex-end' },
  barCenter: { alignItems: 'center' },
  content: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  dividerV: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', marginVertical: 48 },
  dividerH: { height: StyleSheet.hairlineWidth, alignSelf: 'stretch', marginHorizontal: 48 },
});
