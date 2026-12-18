import { useEffect, useState } from 'react';
import { Image as ReactNativeImage, Modal, StyleSheet } from 'react-native';
import Constants from 'expo-constants';
import {
  Button,
  Form,
  Host,
  HStack,
  Image,
  LabeledContent,
  Link,
  List,
  NavigationDestination,
  NavigationLink,
  NavigationStack,
  Picker,
  ScrollView,
  Section,
  Spacer,
  Slider,
  Stepper,
  Text,
  Toggle,
  Toolbar,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  clipShape,
  font,
  frame,
  foregroundStyle,
  labelsHidden,
  listRowBackground,
  navigationTitle,
  padding,
  pickerStyle,
  resizable,
  tag,
  textSelection,
  tint,
  scrollContentBackground,
  background,
} from '@expo/ui/swift-ui/modifiers';

import { useTheme } from '@/hooks/use-theme';
import { Preferences, savePreferences, usePreferences } from '@/lib/preferences';
import licenses from '@/constants/licenses.json';
import { MAX_A4, MIN_A4, Spelling } from '@/lib/pitch';
import { NativeMetronome } from '@/native/metronome';
import { forgetPrivateOutput } from '@/hooks/use-drone';
import { suspendKeys } from '@/hooks/use-metronome';

const REPOSITORY_URL = 'https://github.com/Marginally-Better-Apps/MB-Music-Tools';
const APPEARANCES: { value: Preferences['appearance']; label: string; accessibility: string }[] = [
  { value: 'system', label: 'Automatic', accessibility: 'System appearance' },
  { value: 'light', label: 'Light', accessibility: 'Light appearance' },
  { value: 'dark', label: 'Dark', accessibility: 'Dark appearance' },
];

export function SettingsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const theme = useTheme();
  const { appearance, a4, spelling, pedalArrows, droneJust, droneVolume, privateOutputs } = usePreferences();
  const row = [listRowBackground(theme.surface)];
  const [path, setPath] = useState<string[]>([]);
  const close = () => {
    onClose();
    setPath([]);
  };
  // The metronome's keyboard shortcuts wait while Settings is open.
  useEffect(() => {
    if (!visible) return;
    suspendKeys(true);
    return () => suspendKeys(false);
  }, [visible]);

  return (
    <>
      <Modal animationType="slide" onRequestClose={close} presentationStyle="pageSheet" visible={visible}>
        <Host colorScheme={appearance === 'system' ? undefined : appearance} style={styles.host}>
          <NavigationStack onPathChange={setPath} path={path}>
            <Toolbar>
              <Form modifiers={[navigationTitle('Settings'), tint(theme.brassText), scrollContentBackground('hidden'), background(theme.bg)]}>
                <Section title="Tuner" footer={<Text>Most bands tune to A = 440 Hz; some orchestras use 441 or 442. With headphones, the tuner keeps listening while a drone plays and measures you against it: just intervals sit where a choir tunes them (a major third 14¢ below the piano).</Text>}>
                  <Stepper modifiers={row} label={`Reference pitch  A = ${a4} Hz`} value={a4} min={MIN_A4} max={MAX_A4} onValueChange={(value) => savePreferences({ a4: value })} testID="a4-stepper" />
                  <Picker
                    modifiers={row}
                    label="Note names"
                    onSelectionChange={(value: Spelling) => savePreferences({ spelling: value })}
                    selection={spelling}
                    testID="spelling-picker">
                    <Text modifiers={[tag('flats')]}>Flats (B-flat, E-flat)</Text>
                    <Text modifiers={[tag('sharps')]}>Sharps (A-sharp, D-sharp)</Text>
                  </Picker>
                  <Picker modifiers={row} label="Against a drone" selection={droneJust ? 'just' : 'equal'} onSelectionChange={(value: string) => savePreferences({ droneJust: value === 'just' })} testID="drone-tuning-picker">
                    <Text modifiers={[tag('just')]}>Just intervals</Text>
                    <Text modifiers={[tag('equal')]}>Equal temperament</Text>
                  </Picker>
                  <HStack spacing={12} modifiers={row}>
                    <Text>Drone volume</Text>
                    <Slider value={droneVolume} min={0} max={1} onValueChange={(value) => { savePreferences({ droneVolume: value }); NativeMetronome.setDroneVolume?.(value); }} modifiers={[accessibilityLabel('Drone volume')]} />
                  </HStack>
                </Section>
                {privateOutputs.length > 0 && (
                  <Section title="Headphones" footer={<Text>The tuner keeps listening during a drone on these outputs. Forget one that is really a speaker.</Text>}>
                    {privateOutputs.map((name) => (
                      <HStack key={name} modifiers={row}>
                        <Text>{name}</Text>
                        <Spacer />
                        <Button label="Forget" role="destructive" onPress={() => forgetPrivateOutput(name)} />
                      </HStack>
                    ))}
                  </Section>
                )}
                <Section title="Appearance">
                  <Picker
                    label="Appearance"
                    modifiers={[pickerStyle('segmented'), labelsHidden(), ...row]}
                    onSelectionChange={(mode: Preferences['appearance']) => savePreferences({ appearance: mode })}
                    selection={appearance}
                    testID="appearance-picker">
                    {APPEARANCES.map((option) => (
                      <Text key={option.value} modifiers={[tag(option.value), accessibilityLabel(option.accessibility)]}>
                        {option.label}
                      </Text>
                    ))}
                  </Picker>
                </Section>
                <Section title="Keyboard and pedals" footer={<Text>Works with a hardware keyboard or a Bluetooth page-turner pedal. Many pedals send arrow keys; turn on pedal arrows for those.</Text>}>
                  <LabeledContent modifiers={row} label="Start or stop"><Text>Space · Page Down</Text></LabeledContent>
                  <LabeledContent modifiers={row} label="Tempo ±1 (±10 with Shift)"><Text>← →</Text></LabeledContent>
                  <LabeledContent modifiers={row} label="Tap tempo"><Text>T · Page Up</Text></LabeledContent>
                  <Toggle modifiers={row} label="Pedal arrows: → start or stop, ← tap" isOn={pedalArrows} onIsOnChange={(value) => savePreferences({ pedalArrows: value })} />
                </Section>
                <Section>
                  <HStack spacing={14} modifiers={[listRowBackground(theme.surface), padding({ vertical: 4 })]}>
                    <Image
                      uiImage={ReactNativeImage.resolveAssetSource(require('../../assets/images/icon.png')).uri}
                      modifiers={[resizable(), frame({ width: 56, height: 56 }), clipShape('roundedRectangle', 13)]}
                    />
                    <VStack alignment="leading" spacing={2}>
                      <Text modifiers={[font({ size: 18, weight: 'bold', design: 'rounded' })]}>MB Music Tools</Text>
                      <Text modifiers={[foregroundStyle({ type: 'hierarchical', style: 'secondary' })]}>Tuner and metronome for band practice</Text>
                    </VStack>
                    <Spacer />
                  </HStack>
                </Section>
                <Section footer={<Text>Free and open source, made for musicians.</Text>} title="About">
                  <LabeledContent modifiers={row} label="Version">
                      <Text>{Constants.expoConfig?.version ?? '1.0.0'}</Text>
                  </LabeledContent>
                  <LabeledContent modifiers={row} label="Build">
                      <Text>{Constants.platform?.ios?.buildNumber ?? Constants.expoConfig?.ios?.buildNumber ?? '1'}</Text>
                  </LabeledContent>
                  <Link modifiers={row} destination={REPOSITORY_URL} label="View on GitHub" />
                  <NavigationLink modifiers={row} value="licenses">
                      <Text>Open Source Licenses</Text>
                  </NavigationLink>
                  <NavigationLink modifiers={row} value="privacy">
                      <Text>Privacy Policy</Text>
                  </NavigationLink>
                  <Link modifiers={row} destination={`${REPOSITORY_URL}/issues`} label="Help and Feedback" />
                </Section>
              </Form>
              <Toolbar.Content>
                <Button modifiers={[accessibilityLabel('Close settings')]} onPress={close} role="close" />
              </Toolbar.Content>
            </Toolbar>
            <NavigationDestination value="licenses">
              <List modifiers={[navigationTitle('Open Source Licenses')]}>
                {licenses.map((license, index) => (
                  <NavigationLink key={`${license.name}-${index}`} value={`license-${index}`}>
                      <Text>{license.name}</Text>
                  </NavigationLink>
                ))}
              </List>
            </NavigationDestination>
            <NavigationDestination value="privacy">
              <ScrollView modifiers={[navigationTitle('Privacy Policy')]}>
                <Text modifiers={[padding({ all: 20 }), textSelection(true)]}>
                  {'The tuner processes microphone audio on your device to measure pitch. Audio is not recorded, saved, or uploaded. Microphone access stops when you leave the tuner or put the app in the background.\n\nTempo, time signature, click rhythm, transposition, and appearance preferences are saved on your device. Delete the app to remove these preferences. Device backups may retain app settings under your Apple backup settings.\n\nMB Music Tools has no accounts, ads, purchases, analytics SDKs, or tracking. We do not collect your microphone audio or practice activity.\n\nOpening GitHub links connects to GitHub, which has its own privacy policy. Feedback posted to GitHub issues is public. Apple may share diagnostic reports according to your device settings. TestFlight beta testing is covered by Apple\'s TestFlight privacy policy.\n\nFor privacy questions, use Help and Feedback. Do not post sensitive information in public issues.\n\nUpdated October 9, 2026.'}
                </Text>
              </ScrollView>
            </NavigationDestination>
            {path
              .filter((value) => value.startsWith('license-'))
              .map((value) => {
                const license = licenses[Number(value.slice('license-'.length))];
                return (
                  <NavigationDestination key={value} value={value}>
                    <ScrollView modifiers={[navigationTitle(license?.name ?? '')]}>
                      <Text
                        modifiers={[
                          font({ size: 13, design: 'monospaced' }),
                          foregroundStyle({ type: 'hierarchical', style: 'secondary' }),
                          textSelection(true),
                          padding({ all: 20 }),
                        ]}>
                        {license?.text ?? ''}
                      </Text>
                    </ScrollView>
                  </NavigationDestination>
                );
              })}
          </NavigationStack>
        </Host>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
});
