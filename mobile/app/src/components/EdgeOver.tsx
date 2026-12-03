// What lies over the top of the chat — its header — with the conversation
// running on under it. On iOS a blur behind it, darkened towards the desk,
// fades out below it, all drawn natively (modules/ket-text, EdgeOver.swift);
// on Android, and in a build made before the module, the desk's colour alone
// fades out under it instead. It reaches up behind the status bar too, so the
// two are one colour, as iOS's own bars are.

import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { type ComponentType, type ReactNode, useId } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { size, t } from '../lib/theme';

const Native: ComponentType<{ style?: StyleProp<ViewStyle>; pointerEvents?: 'box-none'; children: ReactNode }> | null =
  Platform.OS === 'ios' && requireOptionalNativeModule('KetEdge') ? requireNativeView('KetEdge') : null;

/** How far under the bar the fade reaches: `fade` in EdgeOver.swift. */
const FADE = 36;

export function EdgeOver({ children }: { children: ReactNode }) {
  const id = useId();
  const top = useSafeAreaInsets().top;
  const Over = Native ?? View;
  const height = top + size.bar + FADE;
  return (
    <Over pointerEvents="box-none" style={[styles.over, { top: -top, paddingTop: top }]}>
      {Native ? null : (
        <Svg pointerEvents="none" width="100%" height={height} style={styles.fade}>
          <Defs>
            <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <Stop offset={(top + size.bar - 8) / height} stopColor={t.backdrop} />
              <Stop offset="1" stopColor={t.backdrop} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${id})`} />
        </Svg>
      )}
      {children}
    </Over>
  );
}

const styles = StyleSheet.create({
  over: { position: 'absolute', left: 0, right: 0, zIndex: 3 },
  fade: { position: 'absolute', top: 0, left: 0, right: 0 },
});
