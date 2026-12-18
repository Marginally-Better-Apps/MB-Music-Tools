import { act, renderHook } from '@testing-library/react-native';

import { beatClock, releaseBeats, resetMetronomeForTests, setVisibleTool, useMetronome } from '@/hooks/use-metronome';
import { defaults, getPreferences, savePreferences } from '@/lib/preferences';

jest.mock('@/native/metronome', () => ({
  NativeMetronome: {
    readPreferences: () => null,
    writePreferences: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    setTempo: jest.fn(),
    setAccents: jest.fn(),
    setClickRate: jest.fn(),
    setSound: jest.fn(),
    setHaptics: jest.fn(),
    setGap: jest.fn(),
    clock: jest.fn(() => 100),
    setTrainer: jest.fn(),
    setNowPlaying: jest.fn(),
    setVolume: jest.fn(),
    setDroneVolume: jest.fn(),
    gapLimitSeconds: () => 96,
    addListener: jest.fn(),
  },
}));

const native = jest.requireMock('@/native/metronome').NativeMetronome;
let listeners: Record<string, (event: object) => void>;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  resetMetronomeForTests();
  savePreferences(defaults);
  listeners = {};
  native.addListener.mockImplementation((name: string, listener: (event: object) => void) => {
    listeners[name] = listener;
    return { remove: jest.fn() };
  });
});
afterEach(() => jest.useRealTimers());

test('sends the saved sound, haptics and gap once, then starts with per-beat accents', async () => {
  const { result } = await renderHook(() => useMetronome());
  expect(native.setSound).toHaveBeenCalledWith('wood');
  expect(native.setHaptics).toHaveBeenCalledWith(false);
  expect(native.setGap).toHaveBeenCalledWith(0, 0);
  await act(async () => result.current.toggle());
  expect(native.start).toHaveBeenCalledWith(120, [3, 2, 2, 2], 1, 0);
  expect(result.current.playing).toBe(true);
  await act(async () => result.current.toggle());
  expect(native.stop).toHaveBeenCalledTimes(1);
  expect(result.current.playing).toBe(false);
});

test('6/8 is counted in two dotted quarters with eighth clicks, or in six eighths', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.setTempo(60));
  await act(async () => jest.advanceTimersByTime(60));
  await act(async () => result.current.selectTimeSignature('6/8'));
  expect(native.setAccents).toHaveBeenLastCalledWith([3, 2]);
  expect(native.setClickRate).toHaveBeenLastCalledWith(3);
  expect(result.current.view.dotted).toBe(true);
  expect(result.current.beatsPerMeasure).toBe(2);
  await act(async () => result.current.setCountDotted(false));
  // Counting in six keeps the music at the same speed: ♩. = 60 becomes ♪ = 180.
  expect(result.current.bpm).toBe(180);
  expect(native.setAccents).toHaveBeenLastCalledWith([3, 1, 1, 2, 1, 1]);
  expect(native.setClickRate).toHaveBeenLastCalledWith(1);
  expect(result.current.beatUnit).toBe(8);
  expect(result.current.accents).toEqual([3, 1, 1, 2, 1, 1]);
});

test('odd meters take a grouping, which becomes their accents', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.selectTimeSignature('7/8'));
  expect(result.current.accents).toEqual([3, 1, 2, 1, 2, 1, 1]);
  await act(async () => result.current.setGrouping([3, 2, 2]));
  expect(native.setAccents).toHaveBeenLastCalledWith([3, 1, 1, 2, 1, 2, 1]);
  expect(result.current.view.starts).toEqual([true, false, false, true, false, true, false]);
});

test('the speed trainer runs in the engine and never overwrites the saved tempo', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.setTrainer({ trainer: true, trainerStep: 4, trainerEvery: 2, trainerTarget: 126 }));
  expect(native.setTrainer).toHaveBeenLastCalledWith(true, 4, 2, 126);
  await act(async () => result.current.start());
  await act(async () => listeners.onTempo({ bpm: 124, reason: 'trainer' }));
  expect(result.current.bpm).toBe(124);
  expect(result.current.startBpm).toBe(120);
  expect(getPreferences().bpm).toBe(120);
  await act(async () => result.current.setTrainer({ trainer: false }));
  expect(result.current.bpm).toBe(124);
  expect(getPreferences().bpm).toBe(124);
  await act(async () => result.current.stop());
});

test('saved setups capture the whole practice and load it back', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.selectTimeSignature('7/8'));
  await act(async () => result.current.setGap(2, 1));
  await act(async () => result.current.setSound('click'));
  const preset = result.current.presetFromCurrent('Odd one');
  expect(preset).toMatchObject({ timeSignature: '7/8', gapOn: 2, gapOff: 1, sound: 'click' });
  await act(async () => result.current.selectTimeSignature('4/4'));
  await act(async () => result.current.setGap(0, 0));
  await act(async () => result.current.loadPreset(preset));
  expect(getPreferences()).toMatchObject({ timeSignature: '7/8', gapOn: 2, gapOff: 1, sound: 'click' });
});

test('count-in is passed to the engine', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.setCountIn(2));
  await act(async () => result.current.start());
  expect(native.start).toHaveBeenLastCalledWith(120, [3, 2, 2, 2], 1, 2);
});

test('keyboard and pedal keys drive the metronome', async () => {
  const { result } = await renderHook(() => useMetronome());
  setVisibleTool('metronome');
  await act(async () => listeners.onKey({ key: 'space', shift: false }));
  expect(result.current.playing).toBe(true);
  await act(async () => listeners.onKey({ key: 'right', shift: true }));
  expect(result.current.bpm).toBe(130);
  await act(async () => listeners.onKey({ key: 'left', shift: false }));
  expect(result.current.bpm).toBe(129);
  await act(async () => listeners.onKey({ key: 'pageDown', shift: false }));
  expect(result.current.playing).toBe(false);
  setVisibleTool('tuner');
  await act(async () => listeners.onKey({ key: 'right', shift: false }));
  expect(result.current.bpm).toBe(129);
  savePreferences({ pedalArrows: true });
  await act(async () => listeners.onKey({ key: 'right', shift: false }));
  expect(result.current.playing).toBe(true);
  await act(async () => listeners.onKey({ key: 'left', shift: false }));
  expect(result.current.tapCount).toBe(0);
});

test('tapping a beat cycles its accent, remembers it per meter, and resets', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => { result.current.cycleAccent(1); });
  await act(async () => { result.current.cycleAccent(1); });
  expect(result.current.accents).toEqual([3, 0, 2, 2]);
  await act(async () => { result.current.cycleAccent(1, -1); });
  expect(result.current.accents).toEqual([3, 1, 2, 2]);
  await act(async () => { result.current.cycleAccent(1); });
  expect(native.setAccents).toHaveBeenLastCalledWith([3, 0, 2, 2]);
  expect(result.current.customAccents).toBe(true);
  await act(async () => result.current.selectTimeSignature('3/4'));
  expect(result.current.accents).toEqual([3, 2, 2]);
  await act(async () => result.current.selectTimeSignature('4/4'));
  expect(result.current.accents).toEqual([3, 0, 2, 2]);
  await act(async () => result.current.resetAccents());
  expect(result.current.accents).toEqual([3, 2, 2, 2]);
  expect(getPreferences().accents).toEqual({});
});

test('tempo changes reach the engine at most every 50 ms, always ending on the latest', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.setTempo(87));
  expect(native.setTempo).toHaveBeenLastCalledWith(87);
  await act(async () => result.current.nudge(5));
  expect(result.current.bpm).toBe(92);
  await act(async () => result.current.nudge(1));
  expect(native.setTempo).toHaveBeenCalledTimes(1);
  await act(async () => jest.advanceTimersByTime(60));
  expect(native.setTempo).toHaveBeenCalledTimes(2);
  expect(native.setTempo).toHaveBeenLastCalledWith(93);
  await act(async () => result.current.setTempo(999));
  expect(result.current.bpm).toBe(300);
});

test('an early beat event waits in the queue until its click is heard', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.start());
  beatClock.uiNow.value = 5000;
  native.clock.mockReturnValue(105);
  const before = beatClock.beats.value;
  await act(async () => listeners.onBeat({ run: 1, beat: 2, phase: 1, phaseCount: 1, bar: 0, muted: false, interval: 0.5, heardAt: 105.06, gapActive: false, gapRest: false, gapBarsLeft: 0, countIn: 0, barsToStep: 0 }));
  expect(beatClock.queue.value).toHaveLength(1);
  expect(beatClock.queue.value[0].due).toBeCloseTo(5060);
  releaseBeats(5040);
  expect(beatClock.beats.value).toBe(before);
  releaseBeats(5058);
  expect(beatClock.beats.value).toBe(before + 1);
  expect(beatClock.beat.value).toBe(2);
});

test('beats from an earlier run are ignored', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.start());
  await act(async () => listeners.onBeat({ run: 1, beat: 1, phase: 1, phaseCount: 1, bar: 0, muted: false, interval: 0.5 }));
  beatClock.queue.set([]);
  await act(async () => result.current.stop());
  await act(async () => result.current.start());
  await act(async () => listeners.onBeat({ run: 1, beat: 3, phase: 1, phaseCount: 1, bar: 0, muted: false, interval: 0.5, heardAt: 0, gapActive: false, gapRest: false, gapBarsLeft: 0, countIn: 0, barsToStep: 0 }));
  expect(beatClock.queue.value).toHaveLength(0);
});

test('beat events carry how late they arrived, and the engine’s silent-bar state', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.start());
  beatClock.uiNow.value = 1000;
  native.clock.mockReturnValue(100);
  await act(async () => listeners.onBeat({ run: 1, beat: 1, phase: 1, phaseCount: 1, bar: 3, muted: true, interval: 0.5, heardAt: 99.96, gapActive: true, gapRest: true, gapBarsLeft: 2, countIn: 0, barsToStep: 0 }));
  releaseBeats(1000);
  expect(beatClock.late.value).toBeCloseTo(56);
  expect(beatClock.gapRest.value).toBe(1);
  expect(beatClock.gapBarsLeft.value).toBe(2);
});

test('tap tempo answers from the second tap and counts taps for feedback', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.tap(1000));
  expect(result.current.tapCount).toBe(1);
  expect(result.current.bpm).toBe(120);
  await act(async () => result.current.tap(1600));
  expect(result.current.bpm).toBe(100);
  expect(result.current.tapCount).toBe(2);
  await act(async () => jest.advanceTimersByTime(2500));
  expect(result.current.tapCount).toBe(0);
});

test('subdivision, sound, haptics and silent bars are saved and sent', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.selectClickRhythm('triplet'));
  expect(native.setClickRate).toHaveBeenLastCalledWith(3);
  await act(async () => result.current.setSound('beep'));
  await act(async () => result.current.setHaptics(true));
  await act(async () => result.current.setGap(2, 1));
  expect(native.setSound).toHaveBeenLastCalledWith('beep');
  expect(native.setHaptics).toHaveBeenLastCalledWith(true);
  expect(native.setGap).toHaveBeenLastCalledWith(2, 1);
  expect(getPreferences()).toMatchObject({ clickRhythm: 'triplet', sound: 'beep', haptics: true, gapOn: 2, gapOff: 1 });
});

test('beat events move the UI-thread clock without React state', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.start());
  const before = beatClock.beats.value;
  await act(async () => listeners.onBeat({ run: 1, beat: 2, phase: 1, phaseCount: 2, bar: 0, muted: false, interval: 0.25 }));
  releaseBeats(Number.MAX_SAFE_INTEGER);
  expect(beatClock.beat.value).toBe(2);
  expect(beatClock.beats.value).toBe(before + 1);
  expect(beatClock.beatSeconds.value).toBeCloseTo(0.5);
  await act(async () => listeners.onBeat({ run: 1, beat: 2, phase: 2, phaseCount: 2, bar: 0, muted: false, interval: 0.25 }));
  releaseBeats(Number.MAX_SAFE_INTEGER);
  expect(beatClock.beats.value).toBe(before + 1);
  await act(async () => listeners.onPlayback({ playing: false }));
  expect(result.current.playing).toBe(false);
});

test('a late batch of clicks anchors the comet on the beat, not the last subdivision', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.start());
  beatClock.queue.set([
    { due: 900, beat: 1, phase: 1, phaseCount: 2, muted: 0, bar: 0, gapActive: 0, gapRest: 0, gapBarsLeft: 0, countIn: 0, beatSeconds: 0.5 },
    { due: 980, beat: 1, phase: 2, phaseCount: 2, muted: 0, bar: 0, gapActive: 0, gapRest: 0, gapBarsLeft: 0, countIn: 0, beatSeconds: 0.5 },
  ]);
  releaseBeats(1000, 16);
  expect(beatClock.late.value).toBe(116);
  expect(beatClock.phase.value).toBe(2);
});

test('switching in 2 → in 6 → in 2 restores the exact tempo, even past the eighth-note limit', async () => {
  const { result } = await renderHook(() => useMetronome());
  await act(async () => result.current.selectTimeSignature('6/8'));
  await act(async () => result.current.setTempo(108));
  await act(async () => result.current.setCountDotted(false));
  expect(result.current.bpm).toBe(300);
  await act(async () => result.current.setCountDotted(true));
  expect(result.current.bpm).toBe(108);
});
