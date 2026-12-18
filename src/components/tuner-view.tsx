import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';

import { DroneBar, writtenDrone } from '@/components/drone-bar';
import { TunerStage } from '@/components/tuner-stage';
import { useDronePlaying, useOutputPrivacy } from '@/hooks/use-drone';
import { useTuner } from '@/hooks/use-tuner';
import { midiToFrequency, midiToNote } from '@/lib/pitch';
import { usePreferences } from '@/lib/preferences';

const BAR_SPACE = 64;

/**
 * Listening — or, while a reference drone sounds through the speaker, showing
 * the drone's note (the microphone would only hear the drone). On headphones
 * the tuner keeps listening and measures you against the drone, aiming for
 * just intervals: a third sits low, a fifth a hair high.
 */
export function TunerView({ width, height, active = true }: { width: number; height: number; active?: boolean }) {
  const droning = useDronePlaying();
  const output = useOutputPrivacy();
  const { droneMidi, transposition, spelling, a4, droneJust } = usePreferences();
  const against = droning && output.private;
  const tuner = useTuner(active && (!droning || against), against ? { droneMidi, just: droneJust } : null);
  const listening = tuner.status === 'listening' && !tuner.paused;
  useEffect(() => {
    if (!listening && !droning) return;
    void activateKeepAwakeAsync('tuner').catch(() => {});
    return () => { void deactivateKeepAwake('tuner').catch(() => {}); };
  }, [listening, droning]);
  // The drone offers the last note you played — and keeps offering it after you stop.
  const [lastMidi, setLastMidi] = useState<number | null>(null);
  const heardMidi = tuner.reading?.midi ?? null;
  if (heardMidi !== null && heardMidi !== lastMidi) setLastMidi(heardMidi);
  const narrow = width < 440;
  // A second row only when it has something in it, so the Stop button never moves under your finger.
  const secondRow = droning && narrow && (against || output.askable);
  const barSpace = secondRow ? BAR_SPACE + 56 : BAR_SPACE;
  const droneNote = writtenDrone(droneMidi, transposition, spelling);
  const face = droning && !against
    ? { note: droneNote, concert: midiToNote(droneMidi, spelling), frequency: midiToFrequency(droneMidi, a4) }
    : null;
  return (
    <View style={{ width, height }}>
      <TunerStage
        width={width}
        height={height - barSpace}
        status={tuner.status}
        permission={tuner.permission}
        reading={face ? null : tuner.reading}
        live={tuner.live}
        locked={tuner.locked}
        steady={tuner.steady}
        cents={tuner.cents}
        level={tuner.level}
        presence={tuner.presence}
        lockedValue={tuner.lockedValue}
        drone={face}
        paused={tuner.paused}
        onResume={tuner.resume}
        against={against ? droneNote : null}
        onRequestAccess={() => { void tuner.requestAccess(); }}
      />
      <View style={[styles.bar, { height: barSpace, justifyContent: 'flex-end', paddingBottom: 12 }]}>
        <DroneBar detectedMidi={lastMidi} listeningAgainst={against} stacked={narrow} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { height: BAR_SPACE, alignItems: 'center', justifyContent: 'flex-start' },
});
