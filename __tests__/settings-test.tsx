import { fireEvent, render } from '@testing-library/react-native';
import { SettingsSheet } from '@/components/settings-sheet';
import { defaults, getPreferences, savePreferences } from '@/lib/preferences';

jest.mock('@expo/ui/swift-ui', () => require('../__mocks__/expo-ui-swift'));
jest.mock('@expo/ui/swift-ui/modifiers', () => require('../__mocks__/expo-ui-modifiers'));
beforeEach(() => savePreferences(defaults));

test('tunes the reference pitch and note names, changes appearance, and links source and licenses', async () => {
  const screen = await render(<SettingsSheet visible onClose={jest.fn()} />);
  expect(screen.getByText('Tuner')).toBeTruthy();
  await fireEvent(screen.getByTestId('a4-stepper'), 'valueChange', 442);
  expect(getPreferences().a4).toBe(442);
  await fireEvent(screen.getByTestId('spelling-picker'), 'selectionChange', 'sharps');
  expect(getPreferences().spelling).toBe('sharps');

  expect(screen.getByLabelText('Dark appearance')).toBeTruthy();
  await fireEvent(screen.getByTestId('appearance-picker'), 'selectionChange', 'dark');
  expect(getPreferences().appearance).toBe('dark');

  expect(screen.queryByText('Name')).toBeNull();
  expect(screen.getByText('Version')).toBeTruthy();
  expect(screen.getByText('View on GitHub').props.href).toBe('https://github.com/Marginally-Better-Apps/MB-Music-Tools');
  expect(screen.getByTestId('link-licenses')).toBeTruthy();
  expect(screen.getByText('Bravura')).toBeTruthy();
  expect(screen.queryByText('Phosphor Icons')).toBeNull();
});

test('builds a license page only when it is pushed, and closes', async () => {
  const onClose = jest.fn();
  const screen = await render(<SettingsSheet visible onClose={onClose} />);
  expect(screen.queryByTestId('destination-license-0')).toBeNull();
  await fireEvent(screen.getByTestId('settings-stack'), 'pathChange', ['licenses', 'license-0']);
  expect(screen.getByTestId('destination-license-0')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Close settings'));
  expect(onClose).toHaveBeenCalled();
});
