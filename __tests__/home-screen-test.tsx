import { act, fireEvent, render } from '@testing-library/react-native';

import Home from '@/app/index';
import { needleAngle, SWEEP_DEGREES, traceY } from '@/components/tuner-stage';
import { resetMetronomeForTests } from '@/hooks/use-metronome';
import { resetDroneForTests } from '@/hooks/use-drone';
import { defaults, getPreferences, savePreferences } from '@/lib/preferences';

jest.mock('@expo/ui/swift-ui', () => require('../__mocks__/expo-ui-swift'));
jest.mock('@expo/ui/swift-ui/modifiers', () => require('../__mocks__/expo-ui-modifiers'));
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}) }));
jest.mock('@/components/settings-sheet', () => ({ SettingsSheet: () => null }));
jest.mock('@/native/tuner', () => ({ NativeTuner: { permission: jest.fn(() => 'granted'), start: jest.fn(async () => 'listening'), stop: jest.fn(async () => {}), addListener: jest.fn(() => ({ remove: jest.fn() })) } }));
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
    clock: () => 0,
    gapLimitSeconds: () => 96,
    startDrone: jest.fn(),
    setTrainer: jest.fn(),
    outputRoute: jest.fn(() => 'speaker'),
    setDroneFrequency: jest.fn(),
    stopDrone: jest.fn(),
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  },
}));

const tuner = jest.requireMock('@/native/tuner').NativeTuner;
const metronomeNative = jest.requireMock('@/native/metronome').NativeMetronome;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: jest.fn() }));
const window = (width: number, height: number) =>
  jest.requireMock('react-native/Libraries/Utilities/useWindowDimensions').default.mockReturnValue({ width, height, scale: 3, fontScale: 1 });

beforeEach(() => {
  jest.clearAllMocks();
  resetMetronomeForTests();
  resetDroneForTests();
  savePreferences(defaults);
  tuner.permission.mockReturnValue('granted');
  window(402, 874);
});

test('a phone opens on the tuner, listening, with an instrument picker and no clutter', async () => {
  const screen = await render(<Home />);
  expect(screen.getByTestId('tuner-horizon')).toBeTruthy();
  expect(screen.getByText('Play a note')).toBeTruthy();
  expect(screen.getByText('A4 = 440 Hz')).toBeTruthy();
  expect(screen.getByLabelText('Instrument transposition, Concert')).toBeTruthy();
  expect(screen.queryByLabelText('Both')).toBeNull();
  expect(screen.getByLabelText('Tuner').props.accessibilityState).toMatchObject({ selected: true });
});

test('first launch asks before using the microphone', async () => {
  tuner.permission.mockReturnValue('undetermined');
  const screen = await render(<Home />);
  expect(tuner.start).not.toHaveBeenCalled();
  expect(screen.getByText('Listens with your microphone. Nothing is recorded.')).toBeTruthy();
  await act(async () => fireEvent.press(screen.getByLabelText('Start tuner')));
  expect(tuner.start).toHaveBeenCalled();
});

test('a denied microphone offers a way back to Settings', async () => {
  tuner.permission.mockReturnValue('denied');
  tuner.start.mockResolvedValueOnce('denied');
  const screen = await render(<Home />);
  expect(await screen.findByText('Microphone is off')).toBeTruthy();
  expect(screen.getByLabelText('Open microphone settings')).toBeTruthy();
});

test('the metronome ring shows one notch per beat and 6/8 groups in threes', async () => {
  const screen = await render(<Home />);
  await fireEvent.press(screen.getByLabelText('Metronome'));
  expect(getPreferences().tool).toBe('metronome');
  expect(screen.getByLabelText('Tempo, 120 BPM')).toBeTruthy();
  expect(screen.getByText('Allegro')).toBeTruthy();
  expect(screen.getByLabelText('4/4 time').props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.getAllByLabelText(/^Beat \d+$/)).toHaveLength(4);

  await fireEvent.press(screen.getByLabelText('6/8 time'));
  expect(screen.getAllByLabelText(/^Beat \d+$/)).toHaveLength(2);
  expect(screen.getByLabelText('Every eighth note click rhythm').props.accessibilityState).toMatchObject({ selected: true });
  await fireEvent.press(screen.getByLabelText('Count in 6, eighth notes'));
  const notches = screen.getAllByLabelText(/^Beat \d+$/);
  expect(notches).toHaveLength(6);
  expect(notches.map(notch => notch.props.accessibilityValue.text)).toEqual(['accented', 'soft', 'soft', 'normal', 'soft', 'soft']);
});

test('7/8 offers its groupings and the tempo can be typed', async () => {
  savePreferences({ tool: 'metronome' });
  const screen = await render(<Home />);
  await fireEvent.press(screen.getByLabelText('7/8 time'));
  await fireEvent.press(screen.getByLabelText('Group as 3 plus 2 plus 2'));
  expect(screen.getByLabelText('Group as 3 plus 2 plus 2').props.accessibilityState).toMatchObject({ selected: true });
  expect(metronomeNative.setAccents).toHaveBeenLastCalledWith([3, 1, 1, 2, 1, 2, 1]);
  await fireEvent.press(screen.getByTestId('tempo-number'));
  expect(screen.getByLabelText('Set tempo').props.accessibilityState).toMatchObject({ disabled: false });
  for (const digit of ['9', '6']) await fireEvent.press(screen.getByLabelText(digit));
  await fireEvent.press(screen.getByLabelText('Set tempo'));
  expect(screen.getByLabelText('Tempo, 96 BPM')).toBeTruthy();
});

test('a beat can be muted from VoiceOver as well as by touch', async () => {
  savePreferences({ tool: 'metronome' });
  const screen = await render(<Home />);
  const second = () => screen.getByLabelText('Beat 2');
  await fireEvent(second(), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  expect(second().props.accessibilityValue.text).toBe('soft');
  await fireEvent(second(), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  expect(second().props.accessibilityValue.text).toBe('muted');
  await fireEvent(second(), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
  expect(second().props.accessibilityValue.text).toBe('soft');
  await fireEvent.press(screen.getByLabelText('Undo accent change'));
  expect(second().props.accessibilityValue.text).toBe('muted');
  expect(metronomeNative.setAccents).toHaveBeenLastCalledWith([3, 0, 2, 2]);
});

test('tempo steps with − and + and adjusts from VoiceOver', async () => {
  savePreferences({ tool: 'metronome' });
  const screen = await render(<Home />);
  await fireEvent(screen.getByLabelText('Faster'), 'pressIn');
  await fireEvent(screen.getByLabelText('Faster'), 'pressOut');
  expect(screen.getByLabelText('Tempo, 121 BPM')).toBeTruthy();
  await fireEvent(screen.getByLabelText('Tempo, 121 BPM'), 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
  expect(screen.getByLabelText('Tempo, 120 BPM')).toBeTruthy();
});

test('the metronome keeps playing behind the tuner, with a chip to stop it', async () => {
  savePreferences({ tool: 'metronome' });
  const screen = await render(<Home />);
  await fireEvent.press(screen.getByLabelText('Start metronome'));
  expect(metronomeNative.start).toHaveBeenCalledWith(120, [3, 2, 2, 2], 1, 0);
  await fireEvent.press(screen.getByLabelText('Tuner'));
  await fireEvent.press(screen.getByLabelText('Stop metronome'));
  expect(metronomeNative.stop).toHaveBeenCalled();
  expect(screen.queryByLabelText(/Metronome playing/)).toBeNull();
});

test('an iPad shows both tools side by side by default', async () => {
  window(1366, 1024);
  const screen = await render(<Home />);
  expect(screen.getByLabelText('Both').props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.getByTestId('tuner-horizon')).toBeTruthy();
  expect(screen.getByTestId('metronome-view')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Metronome'));
  expect(screen.queryByTestId('tuner-horizon')).toBeNull();
});

test('a narrow Split View pane falls back to the last single tool', async () => {
  savePreferences({ tool: 'both', lastSingle: 'tuner' });
  window(507, 1024);
  const screen = await render(<Home />);
  expect(screen.queryByLabelText('Both')).toBeNull();
  expect(screen.getByTestId('tuner-horizon')).toBeTruthy();
  expect(screen.queryByTestId('metronome-view')).toBeNull();
});

test('a reference drone pauses listening on the speaker and shows its note', async () => {
  const screen = await render(<Home />);
  await fireEvent.press(screen.getByLabelText('Play drone on B flat 3'));
  expect(metronomeNative.startDrone).toHaveBeenCalledWith(expect.closeTo(233.08, 1));
  expect(screen.getByLabelText('Drone, B♭3')).toBeTruthy();
  expect(tuner.stop).toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Drone note up'));
  expect(metronomeNative.setDroneFrequency).toHaveBeenLastCalledWith(expect.closeTo(246.94, 1));
  await fireEvent(screen.getByLabelText('Drone note down'), 'longPress');
  expect(metronomeNative.setDroneFrequency).toHaveBeenLastCalledWith(expect.closeTo(123.47, 1));
  await fireEvent.press(screen.getByLabelText('Metronome'));
  expect(screen.getByLabelText('Drone playing, B 2')).toBeTruthy();
  // A changed reference pitch retunes a sounding drone even with the tuner hidden.
  await act(async () => savePreferences({ a4: 442 }));
  expect(metronomeNative.setDroneFrequency).toHaveBeenLastCalledWith(expect.closeTo(124.03, 1));
  await fireEvent.press(screen.getByLabelText('Stop drone'));
  expect(metronomeNative.stopDrone).toHaveBeenCalled();
});

test('a metronome running behind the tuner opens from its chip', async () => {
  savePreferences({ tool: 'metronome' });
  const screen = await render(<Home />);
  await fireEvent.press(screen.getByLabelText('Start metronome'));
  await fireEvent.press(screen.getByLabelText('Tuner'));
  await fireEvent.press(screen.getByLabelText('Metronome playing at 120 BPM. Show metronome'));
  expect(screen.getByTestId('metronome-view')).toBeTruthy();
});

test('the needle swings left for flat and right for sharp, and still moves for the last cents', () => {
  expect(needleAngle(0)).toBe(0);
  expect(needleAngle(-12)).toBeLessThan(0);
  expect(needleAngle(20)).toBeGreaterThan(needleAngle(5));
  expect(needleAngle(80)).toBe(SWEEP_DEGREES);
  expect(needleAngle(-50)).toBe(-SWEEP_DEGREES);
  // 2¢ moves the needle further than a linear scale would (about 2.2°).
  expect(needleAngle(2)).toBeGreaterThan(5);
  expect(traceY(0, 60)).toBe(30);
  expect(traceY(3, 60)).toBeLessThan(26);
  expect(traceY(10, 60)).toBeCloseTo(30 - 0.6 * 27);
  expect(traceY(-50, 60)).toBe(57);
});

test('the keypad’s Clear empties the entry instead of re-setting the old tempo', async () => {
  savePreferences({ tool: 'metronome' });
  const screen = await render(<Home />);
  await fireEvent.press(screen.getByTestId('tempo-number'));
  await fireEvent.press(screen.getByLabelText('Clear'));
  expect(screen.getByLabelText('Set tempo').props.accessibilityState).toMatchObject({ disabled: true });
});

test('the needle moves continuously and monotonically through the in-tune zone', () => {
  for (let cents = -8; cents < 8; cents += 0.25) expect(needleAngle(cents + 0.25)).toBeGreaterThan(needleAngle(cents));
  expect(Math.abs(needleAngle(3.01) - needleAngle(2.99))).toBeLessThan(0.2);
});
