import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSharedValue, withTiming } from 'react-native-reanimated';

import { intervalAbove, midiToNote, NoteName, speakNote, transpositionOffset } from '@/lib/pitch';
import { LOCK_CENTS, nextLocked, PitchTracker } from '@/lib/pitch-filter';
import { getPreferences, usePreferences } from '@/lib/preferences';
import { NativeTuner, TunerStatus } from '@/native/tuner';
import { demoFrequency } from '@/lib/demo-pitch';

export type TunerPermission = 'undetermined' | 'granted' | 'denied';
/** How long the last note lingers (dimmed) after you stop playing. */
export const HOLD_MS = 6000;
/** Within ±3¢ on one note for this long counts as steady. */
export const STEADY_MS = 2000;
const TEXT_INTERVAL_MS = 120;
/** Without fresh evidence for this long, a note is released even if frames keep arriving. */
const STALE_MS = 400;
/** With no note for this long, the microphone rests (battery, and the recording dot). */
export const IDLE_MS = 90_000;

export type TunerReading = {
  /** Written note (after transposition). */
  note: NoteName;
  /** Sounding note, for the concert-pitch footnote. */
  concert: NoteName;
  /** Sounding MIDI number. */
  midi: number;
  /** Cents from the target: equal temperament, or the just interval above a drone. */
  cents: number;
  /** Set while playing against a drone. */
  interval?: { short: string; name: string; justOffset: number; just: boolean };
  frequency: number;
};

/** VoiceOver hears words, not a stream of numbers. */
export function spokenCloseness(cents: number, locked: boolean) {
  const amount = Math.abs(cents);
  if (locked) return 'in tune';
  const side = cents < 0 ? 'flat' : 'sharp';
  if (amount < 10) return `slightly ${side}`;
  if (amount < 25) return side;
  return `very ${side}`;
}

/**
 * Live pitch for the tuner. Continuous values (cents, mic level, presence)
 * are shared values so the drawing never waits for React;
 * the note name and printed cents update at a calm, readable rate.
 */
/** Played against a drone (headphones): cents are measured from the interval above it. */
export type TunerReference = { droneMidi: number; just: boolean } | null;

export function useTuner(active: boolean, reference: TunerReference = null) {
  const { transposition, spelling } = usePreferences();
  const [status, setStatus] = useState<TunerStatus>('idle');
  const [permission, setPermission] = useState<TunerPermission>(() => (NativeTuner?.permission?.() as TunerPermission | undefined) ?? 'granted');
  const [reading, setReading] = useState<TunerReading | null>(null);
  const [live, setLive] = useState(false);
  const [locked, setLocked] = useState(false);
  const [steady, setSteady] = useState(false);
  const [paused, setPaused] = useState(false);
  const ready = permission !== 'undetermined' && !paused;
  const cents = useSharedValue(0);
  const level = useSharedValue(0);
  const presence = useSharedValue(0);
  const lockedValue = useSharedValue(0);
  /** When the current run inside ±3¢ began (ms, Date.now), or 0. Drives the hold arc. */
  const steadyStart = useSharedValue(0);

  const tracker = useRef(new PitchTracker());
  const state = useRef({ locked: false, lastHeard: 0, lastText: 0, steadyStart: 0, steady: false, shownSteady: false, live: false, midi: -1, spoken: 0, spokenText: '' });
  const referenceRef = useRef(reference);
  const referenceMidi = reference?.droneMidi ?? -1;
  const referenceJust = reference?.just ?? false;
  useEffect(() => {
    referenceRef.current = referenceMidi >= 0 ? { droneMidi: referenceMidi, just: referenceJust } : null;
    tracker.current.reset();
  }, [referenceMidi, referenceJust]);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transpositionRef = useRef(transposition);
  const spellingRef = useRef(spelling);
  useEffect(() => {
    transpositionRef.current = transposition;
    spellingRef.current = spelling;
  }, [transposition, spelling]);

  const clear = useCallback(() => {
    tracker.current.reset();
    steadyStart.set(0);
    Object.assign(state.current, { locked: false, steady: false, shownSteady: false, live: false, midi: -1, steadyStart: 0 });
    lockedValue.set(0);
    presence.set(withTiming(0, { duration: 300 }));
    level.set(0);
    setLocked(false);
    setSteady(false);
    setLive(false);
    setReading(null);
  }, [level, lockedValue, presence, steadyStart]);

  useEffect(() => {
    if (!active || !NativeTuner || !ready) return;
    let alive = true;
    const start = () => {
      void NativeTuner!.start().then(next => {
        if (!alive) return;
        setStatus(next);
        if (next === 'denied') setPermission('denied');
        else if (next === 'listening') setPermission('granted');
      }).catch(() => { if (alive) setStatus('unavailable'); });
    };
    const release = () => {
      const s = state.current;
      s.live = false;
      s.locked = false;
      s.steady = false;
      s.shownSteady = false;
      s.steadyStart = 0;
      s.spokenText = '';
      steadyStart.set(0);
      lockedValue.set(0);
      presence.set(withTiming(0.35, { duration: 500 }));
      setLive(false);
      setLocked(false);
      setSteady(false);
      if (holdTimer.current) clearTimeout(holdTimer.current);
      holdTimer.current = setTimeout(() => {
        presence.set(withTiming(0, { duration: 600 }));
        tracker.current.reset();
        holdTimer.current = setTimeout(() => { if (!state.current.live) setReading(null); }, 600);
      }, HOLD_MS);
    };
    // If the stream itself stalls, a note must still be released.
    let startedAt = Date.now();
    const watchdog = setInterval(() => {
      const s = state.current;
      const now = Date.now();
      if (!s.live && now - Math.max(startedAt, s.lastHeard) > IDLE_MS) { setPaused(true); return; }
      if (s.live && now - s.lastHeard > STALE_MS) release();
    }, 150);
    const onPitch = NativeTuner.addListener('onPitch', heard => {
      if (!alive) return;
      const now = Date.now();
      const demo = demoFrequency();
      const event = demo ? { frequency: demo * 2 ** ((Math.random() - 0.5) * 0.6 / 1200), confidence: 0.95, level: 0.7, held: false } : heard;
      const s = state.current;
      level.set(event.level ?? (event.frequency > 0 ? 0.6 : 0));
      // A frame the metronome's click covered carries no new evidence.
      const tracked = event.held ? null : tracker.current.push(event.frequency, event.confidence ?? 1, getPreferences().a4, now);
      if (!tracked) {
        if (s.live && now - s.lastHeard > (event.frequency > 0 ? STALE_MS : 160)) release();
        return;
      }
      if (holdTimer.current) { clearTimeout(holdTimer.current); holdTimer.current = null; }
      const gapped = now - s.lastHeard > STALE_MS;
      s.lastHeard = now;
      const ref = referenceRef.current;
      const interval = ref ? intervalAbove(ref.droneMidi, tracked.midi) : null;
      const offset = interval && ref?.just ? interval.justOffset : 0;
      const measured = tracked.cents - offset;
      cents.set(measured);
      if (!s.live) { s.live = true; presence.set(withTiming(1, { duration: 120 })); setLive(true); }

      const noteChanged = tracked.midi !== s.midi || gapped;
      const wasLocked = s.locked;
      s.locked = nextLocked(noteChanged ? false : s.locked, measured);
      if (s.locked && !wasLocked) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
      lockedValue.set(s.locked ? 1 : 0);
      // Steady means one note, inside ±3¢, without a break, for two seconds.
      const inside = Math.abs(measured) <= LOCK_CENTS;
      if (noteChanged || !inside) { s.steadyStart = inside ? now : 0; s.steady = false; }
      else if (!s.steadyStart) s.steadyStart = now;
      if (steadyStart.value !== s.steadyStart) steadyStart.set(s.steadyStart);
      if (s.steadyStart && !s.steady && now - s.steadyStart >= STEADY_MS) {
        s.steady = true;
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }

      if (s.locked !== wasLocked || noteChanged || s.steady !== s.shownSteady || now - s.lastText >= TEXT_INTERVAL_MS) {
        s.lastText = now;
        s.midi = tracked.midi;
        s.shownSteady = s.steady;
        const note = midiToNote(tracked.midi + transpositionOffset(transpositionRef.current), spellingRef.current);
        setReading({
          note,
          concert: midiToNote(tracked.midi, spellingRef.current),
          midi: tracked.midi,
          cents: measured,
          frequency: tracked.frequency,
          interval: interval && ref ? { short: interval.short, name: interval.name, justOffset: interval.justOffset, just: ref.just } : undefined,
        });
        setLocked(s.locked);
        setSteady(s.steady);
        announce(s, `${speakNote(note)}${interval ? `, ${interval.name}` : ''}, ${s.steady ? 'in tune, held' : spokenCloseness(measured, s.locked)}`, now, noteChanged || s.steady);
      }
    });
    const onStatus = NativeTuner.addListener('onStatus', event => {
      if (!alive) return;
      setStatus(event.status);
      if (event.status === 'listening') setPermission('granted');
    });
    // A Control Center peek only makes the app inactive: keep listening and keep the reading.
    const app = AppState.addEventListener('change', next => {
      if (next === 'active') { startedAt = Date.now(); start(); }
      else if (next === 'background') { void NativeTuner?.stop(); clear(); }
    });
    start();
    return () => {
      alive = false;
      clearInterval(watchdog);
      onPitch.remove();
      onStatus.remove();
      app?.remove();
      if (holdTimer.current) clearTimeout(holdTimer.current);
      void NativeTuner?.stop();
      clear();
      setStatus('idle');
    };
  }, [active, ready, cents, level, lockedValue, presence, steadyStart, clear]);

  const requestAccess = useCallback(async () => {
    if (!NativeTuner) return;
    const next = await NativeTuner.start();
    setStatus(next);
    setPermission(next === 'denied' ? 'denied' : 'granted');
  }, []);

  const resume = useCallback(() => setPaused(false), []);
  // Coming back to the app wakes a resting microphone.
  useEffect(() => {
    if (!paused) return;
    const subscription = AppState.addEventListener('change', next => { if (next === 'active') setPaused(false); });
    return () => subscription?.remove();
  }, [paused]);

  return { status: NativeTuner ? status : ('unavailable' as TunerStatus), paused, resume, permission, reading, live, locked, steady, cents, level, presence, lockedValue, steadyStart, requestAccess };
}

/**
 * VoiceOver hears a calm summary: a new note or "steady" right away,
 * otherwise at most every three seconds and only when the words change.
 */
function announce(s: { spoken: number; spokenText: string }, text: string, now: number, urgent: boolean) {
  if (text === s.spokenText || (!urgent && now - s.spoken < 3000) || now - s.spoken < 900) return;
  s.spoken = now;
  s.spokenText = text;
  void AccessibilityInfo.isScreenReaderEnabled().then(enabled => { if (enabled) AccessibilityInfo.announceForAccessibility(text); });
}
