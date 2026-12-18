import { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleProp, View, ViewProps, ViewStyle } from 'react-native';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';

import { useTheme } from '@/hooks/use-theme';
import { usePreferences } from '@/lib/preferences';

const glassSupported = (() => {
  try {
    return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
})();

/** Reduce Transparency asks for solid surfaces instead of glass. */
function useReduceTransparency() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceTransparencyEnabled().then(setReduce);
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduce);
    return () => subscription.remove();
  }, []);
  return reduce;
}

type GlassProps = ViewProps & {
  style?: StyleProp<ViewStyle>;
  /** Responds to touch with the system's glass press effect. */
  interactive?: boolean;
  /** Tints the glass (the brass Play button, a drone that is sounding). */
  tint?: string;
};

/**
 * A control surface: Liquid Glass on iOS 26, a plain system fill elsewhere or
 * with Reduce Transparency on.
 */
export function Glass({ style, interactive = false, tint, children, ...rest }: GlassProps) {
  const theme = useTheme();
  const { appearance } = usePreferences();
  const reduce = useReduceTransparency();
  if (!glassSupported || reduce) {
    return <View style={[{ backgroundColor: tint ?? theme.surface }, style]} {...rest}>{children}</View>;
  }
  return (
    <GlassView
      style={style}
      isInteractive={interactive}
      tintColor={tint}
      colorScheme={appearance === 'system' ? 'auto' : appearance}
      {...rest}>
      {children}
    </GlassView>
  );
}
