import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

import { Accidental, splitNote } from '@/components/accidental';
import { Glass } from '@/components/glass';
import { Fonts } from '@/constants/theme';
import { confirmPrivateOutput, drone, MAX_DRONE_MIDI, MIN_DRONE_MIDI, useDronePlaying, useOutputPrivacy } from '@/hooks/use-drone';
import { useTheme } from '@/hooks/use-theme';
import { midiToNote, speakNote, Transposition, transpositionOffset } from '@/lib/pitch';
import { usePreferences } from '@/lib/preferences';

/** The note a player reads for a sounding MIDI number, in their instrument's key. */
export function writtenDrone(midi: number, transposition: Transposition, spelling: 'flats' | 'sharps') {
  return midiToNote(midi + transpositionOffset(transposition), spelling);
}

type DroneBarProps = {
  /** The note being played right now, if any: an idle drone offers to sound it. */
  detectedMidi: number | null;
  /** Headphones: the tuner listens against the drone. */
  listeningAgainst: boolean;
  /** Narrow panes put the extra choices on a second line. */
  stacked?: boolean;
};

/**
 * Under the tuner: pick a note, sound it, stop it — always in the same place.
 * Idle, the note follows what you play, so one tap gives you a drone on your
 * own note. Hold an arrow to jump an octave.
 */
export function DroneBar({ detectedMidi, listeningAgainst, stacked = false }: DroneBarProps) {
  const theme = useTheme();
  const playing = useDronePlaying();
  const { droneMidi, transposition, spelling, droneJust } = usePreferences();
  const [manual, setManual] = useState(false);
  const output = useOutputPrivacy();
  const midi = playing || manual || detectedMidi === null ? droneMidi : Math.max(MIN_DRONE_MIDI, Math.min(MAX_DRONE_MIDI, detectedMidi));
  const note = writtenDrone(midi, transposition, spelling);
  const { letter, accidental } = splitNote(note.name);
  const step = (semitones: number) => {
    void Haptics.selectionAsync();
    if (playing) drone.step(semitones);
    else { drone.choose(midi + semitones); setManual(true); }
  };

  return (
    <View style={[styles.wrap, stacked && styles.wrapStacked]}>
      <Glass style={styles.row} tint={playing ? `${theme.brass}33` : undefined} accessibilityLabel="Reference drone">
        <Step symbol="chevron.left" label="Drone note down" hint="Hold to go down an octave" disabled={midi <= MIN_DRONE_MIDI} onPress={() => step(-1)} onLong={() => step(-12)} />
        <View style={styles.note} accessible accessibilityLabel={`Drone note, ${speakNote(note)}`}>
          <View style={styles.caption}>
            <SymbolView name="waveform" size={12} tintColor={playing ? theme.brassText : theme.ink2} />
            <Text style={[styles.captionText, { color: playing ? theme.brassText : theme.ink2 }]} maxFontSizeMultiplier={1.3}>Drone</Text>
          </View>
          <Text style={[styles.noteText, { color: theme.ink }]}>{letter}</Text>
          {accidental && <View style={styles.accidental}><Accidental kind={accidental} color={theme.ink} height={14} /></View>}
          <Text style={[styles.octave, { color: theme.ink }]}>{note.octave}</Text>
        </View>
        <Step symbol="chevron.right" label="Drone note up" hint="Hold to go up an octave" disabled={midi >= MAX_DRONE_MIDI} onPress={() => step(1)} onLong={() => step(12)} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Stop drone' : `Play drone on ${speakNote(note)}`}
          accessibilityHint={playing ? undefined : 'Sounds a steady note to tune against'}
          onPress={() => {
            void Haptics.selectionAsync();
            if (playing) drone.stop();
            else { drone.start(midi); setManual(false); }
          }}
          testID={playing ? 'drone-stop' : 'drone-start'}
          style={({ pressed }) => [styles.play, { backgroundColor: theme.brass, opacity: pressed ? 0.8 : 1 }]}>
          <SymbolView name={playing ? 'stop.fill' : 'play.fill'} size={15} tintColor={theme.brassInk} />
        </Pressable>
      </Glass>
      {playing && listeningAgainst && (
        <Glass style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel="Tune intervals">
          {([true, false] as const).map(just => (
            <Pressable
              key={String(just)}
              accessibilityRole="radio"
              accessibilityLabel={just ? 'Just intonation' : 'Equal temperament'}
              accessibilityState={{ selected: droneJust === just }}
              onPress={() => drone.setJust(just)}
              style={[styles.segment, droneJust === just && { backgroundColor: theme.selected }]}>
              <Text style={[styles.segmentText, { color: droneJust === just ? theme.ink : theme.ink2 }]} maxFontSizeMultiplier={1.4}>{just ? 'Just' : 'Equal'}</Text>
            </Pressable>
          ))}
        </Glass>
      )}
      {playing && !listeningAgainst && output.askable && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${output.name || 'This output'} is headphones`}
          accessibilityHint="The tuner keeps listening and measures you against the drone"
          onPress={() => confirmPrivateOutput(output.name)}
          style={[styles.ask, { borderColor: theme.line }]}>
          <SymbolView name="headphones" size={16} tintColor={theme.ink} />
          <Text style={[styles.segmentText, { color: theme.ink }]} maxFontSizeMultiplier={1.4}>Headphones?</Text>
        </Pressable>
      )}
    </View>
  );
}

function Step({ symbol, label, hint, onPress, onLong, disabled }: { symbol: 'chevron.left' | 'chevron.right'; label: string; hint: string; onPress: () => void; onLong: () => void; disabled: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLong}
      delayLongPress={350}
      style={({ pressed }) => [styles.step, { opacity: disabled ? 0.35 : pressed ? 0.6 : 1 }]}>
      <SymbolView name={symbol} size={16} tintColor={theme.ink} weight="semibold" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // The extra row goes above, so the main row (and its Stop button) never moves.
  wrapStacked: { flexDirection: 'column-reverse', gap: 8 },
  row: { minHeight: 52, borderRadius: 26, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center' },
  step: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  note: { minWidth: 112, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center' },
  caption: { flexDirection: 'row', alignItems: 'center', gap: 3, marginRight: 8, marginBottom: 5 },
  captionText: { fontFamily: Fonts.sans, fontSize: 13, fontWeight: '700' },
  segments: { flexDirection: 'row', borderRadius: 22, padding: 3 },
  segment: { minHeight: 44, minWidth: 64, paddingHorizontal: 12, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  segmentText: { fontFamily: Fonts.sans, fontSize: 15, fontWeight: '700' },
  ask: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center', gap: 6 },
  noteText: { fontFamily: Fonts.sans, fontSize: 22, lineHeight: 26, fontWeight: '700' },
  accidental: { alignSelf: 'flex-start', marginTop: 2, marginLeft: 1 },
  octave: { fontFamily: Fonts.sans, fontSize: 13, fontWeight: '700', marginBottom: 2, marginLeft: 1 },
  play: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginLeft: 2 },
});
