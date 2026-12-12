// What a list or a page shows while it is read: blocks where its words will
// be, on its own insets, so little moves when they land. A slow pulse runs
// down the blocks, top to bottom; under Reduce Motion they hold still.

import { type ReactNode, useEffect } from 'react';
import { type StyleProp, StyleSheet, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { t } from '../../lib/theme';

/** One pulse, through every line. */
const PULSE_MS = 1600;
/** How far behind the one above each line's pulse runs, as a share of it. */
const STAGGER = 0.09;
/** The dimmest a block gets, and where it rests under Reduce Motion. */
const LOW = 0.4;
const STILL = 0.7;

/** One skeleton's pulse, which each of its lines keeps time with. */
export type SkeletonBeat = { clock: SharedValue<number>; still: boolean };

export function useSkeletonBeat(): SkeletonBeat {
  const still = useReducedMotion();
  const clock = useSharedValue(0);
  useEffect(() => {
    if (still) return;
    clock.set(0);
    clock.set(withRepeat(withTiming(1, { duration: PULSE_MS, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(clock);
  }, [still, clock]);
  return { clock, still };
}

/** One line of a skeleton, the `index`th from the top, brightening and
 * dimming a beat after the one above it. */
export function Pulse({
  beat,
  index,
  style,
  children,
}: {
  beat: SkeletonBeat;
  index: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const { clock, still } = beat;
  const pulse = useAnimatedStyle(() => {
    if (still) return { opacity: STILL };
    const lift = 0.5 - 0.5 * Math.cos(2 * Math.PI * (clock.get() - index * STAGGER));
    return { opacity: LOW + (1 - LOW) * lift };
  });
  return <Animated.View style={[style, pulse]}>{children}</Animated.View>;
}

export const skeleton = StyleSheet.create({
  bar: { borderRadius: 4, backgroundColor: t.selection },
  // A name is brighter than the line under it, as the words are.
  name: { height: 10, backgroundColor: t.border },
  detail: { height: 8 },
});
