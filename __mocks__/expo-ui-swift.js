// A light stand-in for @expo/ui SwiftUI views: every view renders its children,
// controls expose their props so tests can drive them.
const React = require('react');
const { Pressable, Text, View } = require('react-native');

const container = ({ children, testID }) => React.createElement(View, { testID }, children);
const labelOf = (modifiers = []) => modifiers.find(({ $type }) => $type === 'accessibilityLabel')?.args?.[0];

module.exports = new Proxy(
  {
    Text: ({ children, modifiers }) => React.createElement(Text, { accessibilityLabel: labelOf(modifiers) }, children),
    Button: ({ label, onPress, modifiers, children }) =>
      React.createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: label ?? labelOf(modifiers), onPress }, label ? React.createElement(Text, null, label) : children),
    Picker: ({ children, ...props }) => React.createElement(View, props, children),
    Toggle: ({ label, isOn, onIsOnChange }) => React.createElement(Pressable, { accessibilityRole: 'switch', accessibilityLabel: label, accessibilityState: { checked: !!isOn }, onPress: () => onIsOnChange?.(!isOn) }),
    Stepper: ({ label, value, onValueChange, testID }) => React.createElement(View, { testID, accessibilityLabel: label, value, onValueChange }, React.createElement(Text, null, label)),
    BottomSheet: ({ children, isPresented }) => (isPresented ? React.createElement(View, { testID: 'bottom-sheet' }, children) : null),
    Menu: ({ label, children }) => React.createElement(View, { testID: 'menu' }, typeof label === 'string' ? React.createElement(Text, null, label) : label, children),
    Section: ({ title, children, footer }) => React.createElement(View, null, title ? React.createElement(Text, null, title) : null, children, footer ?? null),
    LabeledContent: ({ label, children }) => React.createElement(View, null, React.createElement(Text, null, label), children),
    Link: ({ destination, label }) => React.createElement(Text, { accessibilityRole: 'link', href: destination }, label),
    NavigationStack: ({ children, onPathChange, path }) => React.createElement(View, { onPathChange, path, testID: 'settings-stack' }, children),
    NavigationLink: ({ children, value }) => React.createElement(Pressable, { testID: `link-${value}` }, children),
    NavigationDestination: ({ children, value }) => React.createElement(View, { testID: `destination-${value}` }, children),
    Toolbar: Object.assign(container, { Content: container }),
  },
  { get: (target, name) => (name in target ? target[name] : name === '__esModule' ? false : container) }
);
