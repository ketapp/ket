// The mark beside a message of yours, and how it moves from one state to the
// next. Drawn by a message still on its way (Outgoing, in ChatRows.tsx) and by
// one the conversation has (ChatTurns.tsx).

import { useIsFocused } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import Animated, {
  type AnimatedStyle,
  cancelAnimation,
  Easing,
  type EntryExitAnimationFunction,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { t } from '../lib/theme';
import type { OutgoingStatus } from './ChatRows';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const motion = { reduceMotion: ReduceMotion.System };
const SHRINK = Easing.bezier(0.4, 0, 0.6, 1);
const DRAW = Easing.bezier(0.3, 0.7, 0.2, 1);
const TICK = 'M3.5 7.3 5.9 9.6 10.5 4.6';
/** A touch over the tick's length, so one not yet drawn shows no cap. */
const TICK_LENGTH = 10.2;

/** Where a message of yours stands, as its mark shows it. `none`: a message
 * the conversation has whose tick has moved on to a newer one. */
export type MarkStatus = OutgoingStatus | 'delivered' | 'none';

/** A mark's colour, which the bubble beside it takes a touch of: the
 * sending ring's, the clock's amber, the !'s red, or none once it is in.
 * `held` is the clock's amber over words still faded. */
export type Tone = 'sending' | 'queued' | 'held' | 'unseen' | 'plain';

export function toneOf(status: MarkStatus): Tone {
  return status === 'delivered' || status === 'none' ? 'plain' : status;
}

/**
 * Where a message of yours stands, as a mark in the gutter to the left of its
 * bubble: a dashed ring while it is sent, an amber clock while the agent — or
 * the desktop, for a message to an agent not running yet — holds it, a red !
 * when it never arrived, a faint tick once it is in.
 *
 * Centred on the bubble's first line, however many lines the message runs to,
 * and drawn outside the bubble's box: it never shifts the text, never changes
 * where a long message wraps, and changing from one mark to the next — or the
 * tick moving on to the next message — moves nothing else. Shape as well as
 * colour tells the marks apart.
 *
 * It moves as it changes. The ring turns while the message is sent; the
 * clock flashes, its hands still, while the message waits; the !
 * pops in with a shake; the mark before the tick closes and shrinks away as
 * the tick draws itself, and the tick shrinks away in turn when the next
 * message goes. `from`: what the message showed before this mark was drawn,
 * when it was on screen as something else. A mark drawn as it already was —
 * a chat just opened — arrives still, and Reduce Motion stills them all.
 */
export function StatusMark({ status, from }: { status: MarkStatus; from?: Tone }) {
  const still = useReducedMotion();
  // Still while another screen is over the chat, as the working row is.
  const shown = useIsFocused();
  const [first] = useState(status);
  const [moved, setMoved] = useState(false);
  if (!moved && status !== first) setMoved(true);
  const enter = !still && (moved || from !== undefined);
  const loop = !still && shown;
  const arrived = enter && from !== undefined && from !== 'plain' && (status === 'delivered' || status === 'none');
  return (
    <View pointerEvents="none" style={styles.mark}>
      {arrived ? <Ghost from={from} /> : null}
      {status === 'sending' ? (
        <Sending loop={loop} />
      ) : status === 'queued' || status === 'held' ? (
        <Clock enter={enter} loop={loop} />
      ) : status === 'unseen' ? (
        <Alarm enter={enter} />
      ) : status === 'delivered' ? (
        <Tick enter={enter} leaves={!still} />
      ) : null}
    </View>
  );
}

/** One drawing over the mark's box, moved as a whole about its middle. */
function Layer({
  style,
  exiting,
  children,
}: {
  style?: StyleProp<AnimatedStyle<StyleProp<ViewStyle>>>;
  exiting?: EntryExitAnimationFunction;
  children: ReactNode;
}) {
  return (
    <Animated.View exiting={exiting} style={[StyleSheet.absoluteFill, style]}>
      <Svg width={14} height={14} viewBox="0 0 14 14">
        {children}
      </Svg>
    </Animated.View>
  );
}

const ring = (color: string, dashed = false) => (
  <Circle cx={7} cy={7} r={5.25} fill="none" stroke={color} strokeWidth={1.5} strokeDasharray={dashed ? '3 2.5' : undefined} />
);
const hand = (d: string) => <Path d={d} fill="none" stroke={t.quotaWarm} strokeWidth={1.5} strokeLinecap="round" />;
const alarm = (
  <>
    <Circle cx={7} cy={7} r={6} fill={t.failed} />
    <Path d="M7 3.8v3.8" stroke={t.backdrop} strokeWidth={1.6} strokeLinecap="round" />
    <Circle cx={7} cy={9.9} r={0.95} fill={t.backdrop} />
  </>
);

/** The dashed ring, turning once every 1.7 seconds. */
function Sending({ loop }: { loop: boolean }) {
  const shown = useSharedValue(0);
  const turn = useSharedValue(0);
  useEffect(() => {
    shown.set(withTiming(1, { duration: 160, easing: Easing.out(Easing.quad), ...motion }));
  }, [shown]);
  useEffect(() => {
    turn.set(0);
    if (!loop) return;
    turn.set(withRepeat(withTiming(1, { duration: 1700, easing: Easing.linear, ...motion }), -1));
    return () => cancelAnimation(turn);
  }, [loop, turn]);
  const style = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ rotate: `${turn.get() * 360}deg` }] }));
  return <Layer style={style}>{ring(t.faint, true)}</Layer>;
}

/** The amber clock, its hands still: it fades in, then flashes, dimming and
 * coming back every 1.4 seconds while the message waits. */
function Clock({ enter, loop }: { enter: boolean; loop: boolean }) {
  const shown = useSharedValue(enter ? 0 : 1);
  useEffect(() => {
    const arrive = withTiming(1, { duration: 200, easing: Easing.out(Easing.quad), ...motion });
    if (!loop) {
      shown.set(arrive);
      return;
    }
    const flash = { duration: 700, easing: Easing.inOut(Easing.quad), ...motion };
    shown.set(withSequence(arrive, withRepeat(withSequence(withTiming(0.35, flash), withTiming(1, flash)), -1)));
    return () => cancelAnimation(shown);
  }, [loop, shown]);
  const style = useAnimatedStyle(() => ({ opacity: shown.get() }));
  return (
    <Layer style={style}>
      {ring(t.quotaWarm)}
      {hand('M7 4.2V7l2 1.3')}
    </Layer>
  );
}

/** The red !: it pops in past its size, settles, and shakes once. */
function Alarm({ enter }: { enter: boolean }) {
  const shown = useSharedValue(enter ? 0 : 1);
  const scale = useSharedValue(enter ? 0.5 : 1);
  const shake = useSharedValue(0);
  useEffect(() => {
    if (!enter) return;
    shown.set(withTiming(1, { duration: 245, ...motion }));
    scale.set(
      withSequence(
        withTiming(1.12, { duration: 245, easing: Easing.out(Easing.quad), ...motion }),
        withTiming(1, { duration: 105, easing: Easing.inOut(Easing.quad), ...motion }),
      ),
    );
    shake.set(
      withDelay(350, withSequence(...[-1.1, 1.1, -0.6, 0].map((x) => withTiming(x, { duration: 84, easing: Easing.inOut(Easing.quad), ...motion })))),
    );
  }, [enter, shown, scale, shake]);
  const style = useAnimatedStyle(() => ({ opacity: shown.get(), transform: [{ translateX: shake.get() }, { scale: scale.get() }] }));
  return <Layer style={style}>{alarm}</Layer>;
}

/** The tick shrinking away as the next message goes. */
const TICK_OUT: EntryExitAnimationFunction = () => {
  'worklet';
  const leave = { duration: 220, easing: Easing.in(Easing.quad) };
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: { opacity: withTiming(0, leave), transform: [{ scale: withTiming(0.6, leave) }] },
  };
};

/** The faint tick, drawn from its foot as the mark before it shrinks away. */
function Tick({ enter, leaves }: { enter: boolean; leaves: boolean }) {
  const drawn = useSharedValue(enter ? 0 : 1);
  useEffect(() => {
    drawn.set(withDelay(180, withTiming(1, { duration: 260, easing: DRAW, ...motion })));
  }, [drawn]);
  const stroke = useAnimatedProps(() => ({ strokeDashoffset: (TICK_LENGTH + 1) * (1 - drawn.get()) }));
  return (
    <Layer exiting={leaves ? TICK_OUT : undefined}>
      <AnimatedPath
        d={TICK}
        fill="none"
        stroke={t.faint}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={[TICK_LENGTH, TICK_LENGTH + 2]}
        animatedProps={stroke}
      />
    </Layer>
  );
}

/** The mark a message showed before it reached the conversation, going: the
 * sending ring's dashes close up first, then it shrinks away. */
function Ghost({ from }: { from: Tone }) {
  const closed = useSharedValue(0);
  const gone = useSharedValue(0);
  useEffect(() => {
    if (from === 'sending') {
      closed.set(withTiming(1, { duration: 144, easing: SHRINK, ...motion }));
      gone.set(withDelay(144, withTiming(1, { duration: 216, easing: SHRINK, ...motion })));
    } else {
      gone.set(withTiming(1, { duration: 300, easing: SHRINK, ...motion }));
    }
  }, [from, closed, gone]);
  const style = useAnimatedStyle(() => ({ opacity: 1 - gone.get(), transform: [{ scale: 1 - 0.6 * gone.get() }] }));
  const dashes = useAnimatedProps(() => ({
    strokeDasharray: [3 + 2.5 * closed.get(), Math.max(0.01, 2.5 * (1 - closed.get()))],
  }));
  return (
    <Layer style={style}>
      {from === 'sending' ? (
        <AnimatedCircle cx={7} cy={7} r={5.25} fill="none" stroke={t.faint} strokeWidth={1.5} animatedProps={dashes} />
      ) : from === 'queued' || from === 'held' ? (
        <>
          {ring(t.quotaWarm)}
          {hand('M7 4.2V7l2 1.3')}
        </>
      ) : (
        alarm
      )}
    </Layer>
  );
}

const styles = StyleSheet.create({
  // In the gutter left of the bubble, centred on the first line: the bubble's
  // top padding, then half of a 20pt line less half the 14pt mark.
  mark: { position: 'absolute', left: -20, top: 12, width: 14, height: 14 },
});
