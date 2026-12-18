import { act, renderHook } from '@testing-library/react-native';
import { AppState, AppStateStatus } from 'react-native';
import * as Haptics from 'expo-haptics';

import { HOLD_MS, IDLE_MS, useTuner } from '@/hooks/use-tuner';
import { defaults, savePreferences } from '@/lib/preferences';

jest.mock('@/native/tuner', () => ({ NativeTuner: { permission: jest.fn(() => 'granted'), start: jest.fn(async () => 'listening'), stop: jest.fn(async () => {}), addListener: jest.fn() } }));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(async () => {}),
  ImpactFeedbackStyle: { Rigid: 'rigid' },
  NotificationFeedbackType: { Success: 'success' },
}));
const native = jest.requireMock('@/native/tuner').NativeTuner;
let listeners: Record<string, (event: object) => void>;
const hear = async (frequency: number, times = 1) => {
  for (let index = 0; index < times; index += 1) {
    await act(async () => listeners.onPitch({ frequency, confidence: frequency ? 0.95 : 0, level: frequency ? 0.7 : 0.05 }));
  }
};

beforeEach(() => {
  jest.useFakeTimers({ now: 1_000_000 });
  jest.clearAllMocks();
  savePreferences(defaults);
  listeners = {};
  native.permission.mockReturnValue('granted');
  native.start.mockResolvedValue('listening');
  native.addListener.mockImplementation((name: string, listener: (event: object) => void) => { listeners[name] = listener; return { remove: jest.fn() }; });
});
afterEach(() => jest.useRealTimers());

test('names the note, transposes it, and ticks once on lock', async () => {
  const { result } = await renderHook(() => useTuner(true));
  await hear(440, 2);
  expect(result.current.reading?.note).toEqual({ name: 'A', octave: 4 });
  expect(result.current.locked).toBe(true);
  expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
  await act(async () => savePreferences({ transposition: 'bb' }));
  jest.advanceTimersByTime(200);
  await hear(440.2);
  expect(result.current.reading?.note).toEqual({ name: 'B', octave: 4 });
  expect(result.current.reading?.concert).toEqual({ name: 'A', octave: 4 });
  expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
});

test('a held lock becomes steady after two seconds', async () => {
  const { result } = await renderHook(() => useTuner(true));
  await hear(440);
  expect(result.current.steady).toBe(false);
  for (let step = 0; step < 21; step += 1) {
    jest.setSystemTime(Date.now() + 100);
    await hear(440);
  }
  expect(result.current.steady).toBe(true);
  expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
});

test('a gap in the evidence breaks steadiness, and a stalled stream releases the note', async () => {
  const { result } = await renderHook(() => useTuner(true));
  await hear(440);
  jest.setSystemTime(Date.now() + 2100);
  await hear(440);
  expect(result.current.steady).toBe(false);
  await act(async () => { jest.advanceTimersByTime(600); });
  expect(result.current.live).toBe(false);
});

test('against a drone, a major third aims 14 cents low', async () => {
  const { result } = await renderHook(() => useTuner(true, { droneMidi: 57, just: true }));
  // C♯5 is a major third above A4; a just third is 13.7 cents below the piano's.
  await hear(554.37 * 2 ** (-13.7 / 1200), 2);
  expect(result.current.reading?.interval?.short).toBe('M3');
  expect(Math.abs(result.current.reading!.cents)).toBeLessThan(1);
  expect(result.current.locked).toBe(true);
});

test('the last note lingers after you stop, then clears', async () => {
  const { result } = await renderHook(() => useTuner(true));
  await hear(392);
  jest.setSystemTime(Date.now() + 300);
  await hear(0);
  expect(result.current.live).toBe(false);
  expect(result.current.reading?.note.name).toBe('G');
  await act(async () => { jest.advanceTimersByTime(HOLD_MS + 700); });
  expect(result.current.reading).toBeNull();
});

test('never prompts for the microphone until asked', async () => {
  native.permission.mockReturnValue('undetermined');
  const { result } = await renderHook(() => useTuner(true));
  expect(native.start).not.toHaveBeenCalled();
  expect(result.current.permission).toBe('undetermined');
  await act(async () => result.current.requestAccess());
  expect(native.start).toHaveBeenCalled();
  expect(result.current.permission).toBe('granted');
});

test('denial recovers after returning from Settings and stops when hidden', async () => {
  let onAppState: ((state: AppStateStatus) => void) | undefined;
  const subscription = jest.spyOn(AppState, 'addEventListener').mockImplementation((_name, listener) => { onAppState = listener; return { remove: jest.fn() }; });
  native.start.mockResolvedValueOnce('denied');
  const { result, rerender } = await renderHook(({ active }: { active: boolean }) => useTuner(active), { initialProps: { active: true } });
  expect(result.current.status).toBe('denied');
  await act(async () => onAppState?.('active'));
  expect(result.current.status).toBe('listening');
  await rerender({ active: false });
  expect(native.stop).toHaveBeenCalled();
  subscription.mockRestore();
});

test('the microphone rests after a long silence and listens again on request', async () => {
  const { result } = await renderHook(() => useTuner(true));
  await act(async () => { jest.setSystemTime(Date.now() + IDLE_MS + 500); jest.advanceTimersByTime(200); });
  expect(result.current.paused).toBe(true);
  expect(native.stop).toHaveBeenCalled();
  native.start.mockClear();
  await act(async () => result.current.resume());
  expect(native.start).toHaveBeenCalled();
});
