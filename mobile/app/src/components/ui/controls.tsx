// What a person presses or sets: buttons, a segmented track, a row of tabs,
// a stat filter, toggles, choices, a meter, and a text field's well.

import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  TouchableOpacity,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  Keyframe,
  ReduceMotion,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { font, scaled, size, t, tint } from '../../lib/theme';
import { PRESSED, surface } from './surface';
import { Check, ChevronUp } from '../icons';
import { Dot, Spinner } from './marks';
import { shared } from './shared';

/** One answer in a segmented track. */
export interface Segment<K extends string> {
  key: K;
  label: string;
  count?: number;
  /** A mark before the label. */
  icon?: ReactNode;
  /** What a screen reader calls it, for a segment with no label of its own. */
  name?: string;
}

/**
 * A segmented track: a sunken well, the chosen segment raised. A filter
 * shares the width; a count rides in the label a step under it.
 */
export function Segmented<K extends string>({
  segments,
  value,
  onChange,
  disabled,
  tall,
  height,
  round,
  style,
}: {
  segments: Segment<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Kept in place at 55%, as a disabled button is. */
  disabled?: boolean;
  /** As tall as a field, for a track set among fields. */
  tall?: boolean;
  /** The segments' own height, to stand as tall as a button beside the
   * track: the track is 6 more. */
  height?: number;
  /** A capsule, track and segments, for a track beside a capsule button. */
  round?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const segmentHeight = height ?? (tall ? size.control - 6 : 30);
  return (
    <View style={[styles.track, round && { borderRadius: (segmentHeight + 6) / 2 }, disabled && { opacity: 0.55 }, style]}>
      {segments.map((segment) => {
        const on = segment.key === value;
        return (
          <Pressable
            key={segment.key}
            accessibilityRole="button"
            accessibilityLabel={segment.name}
            accessibilityState={{ selected: on, disabled }}
            disabled={disabled}
            onPress={() => onChange(segment.key)}
            style={[
              styles.segment,
              tall && styles.segmentTall,
              height !== undefined && { height },
              round && { borderRadius: segmentHeight / 2 },
              on && shared.segmentOn,
            ]}
          >
            {segment.icon}
            {segment.label ? (
              <Text style={[styles.segmentText, on && { color: t.text }]} numberOfLines={1}>
                {segment.label}
              </Text>
            ) : null}
            {segment.count !== undefined ? (
              <Text style={[styles.segmentCount, on && { color: t.dim }]}>{segment.count}</Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** One tab in a {@link Tabs} row. */
export interface Tab<K extends string> {
  key: K;
  label: string;
  count?: number;
  /** A state's own colour, which the tab wears chosen: its underline and its
   * count. A tab with no state of its own — "All" — wears the text's. */
  tone?: string;
  /** Its icon, drawn chosen or not: an icon fills while its tab is chosen. */
  icon?: (on: boolean) => ReactNode;
  /** What a screen reader calls it, count and all. */
  name?: string;
}

/** How far from the row's ends a tab is scrolled to, clear of the fade. */
const TAB_FADE = 28;

/**
 * A row of tabs over a hairline: each an icon, a word and a count, the chosen
 * one in the text's colour over a 2 pt underline in its tone. For a filter at
 * the top of a list, or a screen's own tabs under its bar, where a track's
 * well would be one more box. Tabs that outgrow the row scroll sideways, and
 * it fades at whichever end has more past it; the chosen tab is scrolled into
 * view, at once when the row first draws and gliding after.
 */
export function Tabs<K extends string>({
  tabs,
  value,
  onChange,
  label,
  style,
}: {
  tabs: Tab<K>[];
  value: K;
  onChange: (key: K) => void;
  /** What the row holds, for a screen reader: "Terminals in main". */
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const scroller = useRef<ScrollViewInstance>(null);
  // Where each tab sits in the scrolled row, and how much of the row shows.
  const spans = useRef(new Map<K, { x: number; width: number }>());
  const shown = useRef({ offset: 0, width: 0, content: 0 });
  // The tab last scrolled to: each choice is brought into view once, so the
  // row stays where a thumb left it while labels change under it.
  const revealed = useRef<K | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const measure = () => {
    const { offset, width, content } = shown.current;
    const start = offset > 1;
    const end = offset + width < content - 1;
    setEdges((was) => (was.start === start && was.end === end ? was : { start, end }));
  };

  const reveal = () => {
    const span = spans.current.get(value);
    const { offset, width } = shown.current;
    if (!span || !width || revealed.current === value) return;
    const animated = revealed.current !== null;
    revealed.current = value;
    const from = span.x - TAB_FADE;
    const to = span.x + span.width + TAB_FADE - width;
    if (offset > from) scroller.current?.scrollTo({ x: Math.max(0, from), animated });
    else if (offset < to) scroller.current?.scrollTo({ x: to, animated });
  };

  // A choice made elsewhere — the screen switching terminals — is revealed
  // here; one made before the tabs were laid out waits for their layout.
  useEffect(reveal);

  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={style}>
      {/* Under the tabs, so the chosen one's underline lies over it. */}
      <View style={styles.tabsRule} />
      <ScrollView
        ref={scroller}
        horizontal
        alwaysBounceHorizontal={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabRow}
        scrollEventThrottle={32}
        onScroll={(e) => {
          shown.current.offset = e.nativeEvent.contentOffset.x;
          measure();
        }}
        onLayout={(e) => {
          shown.current.width = e.nativeEvent.layout.width;
          measure();
          reveal();
        }}
        onContentSizeChange={(width) => {
          shown.current.content = width;
          measure();
        }}
      >
        {tabs.map((tab) => {
          const on = tab.key === value;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityLabel={tab.name}
              accessibilityState={{ selected: on }}
              onPress={() => onChange(tab.key)}
              onLayout={(e) => {
                spans.current.set(tab.key, { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width });
                if (on) reveal();
              }}
              hitSlop={{ left: 9, right: 9 }}
              style={({ pressed }) => [
                styles.tab,
                { borderBottomColor: on ? (tab.tone ?? t.text) : 'transparent' },
                pressed && !on && { opacity: 0.6 },
              ]}
            >
              {tab.icon?.(on)}
              <Text style={[styles.tabText, on && styles.tabTextOn]} numberOfLines={1}>
                {tab.label}
              </Text>
              {tab.count !== undefined ? (
                <Text style={[styles.tabCount, on && { fontFamily: font.chromeSemibold, color: tab.tone ?? t.dim }]}>
                  {tab.count}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      {edges.start ? <TabsFade side="start" /> : null}
      {edges.end ? <TabsFade side="end" /> : null}
    </View>
  );
}

/** A row of tabs' end, faded into the ground while there is more past it. It
 * stops short of the hairline, which runs on to the edge. */
function TabsFade({ side }: { side: 'start' | 'end' }) {
  const id = `tabs-fade-${side}`;
  return (
    <View pointerEvents="none" style={[styles.tabsFade, side === 'start' ? { left: 0 } : { right: 0 }]}>
      <Svg width="100%" height="100%">
        <Defs>
          <LinearGradient id={id} x1={side === 'start' ? 1 : 0} y1={0} x2={side === 'start' ? 0 : 1} y2={0}>
            <Stop offset={0} stopColor={t.backdrop} stopOpacity={0} />
            <Stop offset={1} stopColor={t.backdrop} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

/** One tile in a {@link StatFilter}: a count that is also a filter. */
export interface Stat<K extends string> {
  key: K;
  label: string;
  count: number;
  /** The dot beside the count, in the state's own colour. Left out for a
   * tile with no single state of its own, such as "All". */
  color?: string;
}

/**
 * A row of figures that doubles as a filter: the resting state already is
 * the summary, so a screen that would otherwise show the same count twice
 * — once as a figure, once as a filter's label — shows it once.
 */
export function StatFilter<K extends string>({
  stats,
  value,
  onChange,
  style,
}: {
  stats: Stat<K>[];
  value: K;
  onChange: (key: K) => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.statsRow, style]}>
      {stats.map((stat) => {
        const on = stat.key === value;
        const zero = stat.count === 0;
        return (
          <TouchableOpacity
            key={stat.key}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${stat.label}, ${stat.count}`}
            onPress={() => onChange(stat.key)}
            activeOpacity={on ? 1 : PRESSED}
            style={[styles.stat, on && styles.statOn]}
          >
            <Text style={styles.statLabel} numberOfLines={1}>
              {stat.label}
            </Text>
            <View style={styles.statValue}>
              {stat.color ? <Dot color={zero ? t.border : stat.color} size={7} /> : null}
              <Text style={[styles.statNum, zero && { color: t.dim }]}>{stat.count}</Text>
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/**
 * A small action beside a heading or in a bar: a capsule on the float's
 * fill, its glyph before its word. For what a surface offers but is not
 * there for — pairing another desktop from the list of them. Smaller than a
 * finger, so it takes touches from the room around it. `label` is what a
 * screen reader calls it when its word alone would not say.
 */
export function Pill({
  title,
  icon,
  iconAfter,
  label,
  tone,
  onPress,
}: {
  title: string;
  icon?: ReactNode;
  /** The icon after the word, where it says where a tap goes: GitHub ↗. */
  iconAfter?: boolean;
  label?: string;
  /** A signal's own action, in a row that carries it — Answer, on what
   * waits on you: 28 tall, on its colour at 18%, its word in it. */
  tone?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      onPress={onPress}
      hitSlop={tone ? 8 : 7}
      style={({ pressed }) =>
        tone
          ? [styles.pillToned, { backgroundColor: tint(tone, pressed ? 0.28 : 0.18) }]
          : [styles.pill, iconAfter && styles.pillIconAfter, pressed && { opacity: PRESSED }]
      }
    >
      {iconAfter ? null : icon}
      <Text style={[styles.pillText, tone ? [styles.pillTextToned, { color: tone }] : null]}>{title}</Text>
      {iconAfter ? icon : null}
    </Pressable>
  );
}

/** Ink on a `warn` button. */
export const ON_WARN = '#1b0f03';

/** A button's mark landing over its words: a little pop. Shared with
 * anything that lands a mark the way a button does. */
export const MARK_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.4 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: Easing.bezier(0.34, 1.56, 0.64, 1) },
})
  .duration(240)
  .reduceMotion(ReduceMotion.System);

export function Button({
  title,
  onPress,
  kind = 'secondary',
  icon,
  mark,
  disabled,
  capsule,
  more,
  style,
}: {
  title: string;
  onPress: () => void;
  /** `warn`: the call to action on a warm sheet — what to do now an agent
   * has stopped — in the quota's colour. */
  kind?: 'primary' | 'brand' | 'secondary' | 'ghost' | 'danger' | 'warn';
  icon?: ReactNode;
  /** Pressed, and what it did is done: its mark stands over its words, at
   * full strength, and it takes no more presses. */
  mark?: ReactNode;
  disabled?: boolean;
  /** The system's capsule, 40 tall, for a row of answers in a card: a
   * secondary one on the raised fill with its hairline, a danger one on its
   * colour at 14%. */
  capsule?: boolean;
  /** A second press at the button's end, past a hairline: a chevron for the
   * choices its own press skips. */
  more?: { label: string; onPress: () => void };
  style?: StyleProp<ViewStyle>;
}) {
  const marked = mark != null;
  const face = (
    <>
      {marked && icon ? <View style={styles.unseen}>{icon}</View> : icon}
      <Text
        style={[
          styles.buttonText,
          kind === 'primary' && { color: t.onAccent, fontFamily: font.proseSemibold },
          kind === 'brand' && styles.brandText,
          kind === 'ghost' && { color: t.dim },
          kind === 'danger' && { color: t.failed },
          capsule && kind === 'danger' && { fontFamily: font.proseSemibold },
          kind === 'warn' && styles.warnText,
          marked && styles.unseen,
        ]}
      >
        {title}
      </Text>
    </>
  );
  const look = [
    styles.button,
    kind === 'primary' && styles.primary,
    kind === 'brand' && styles.brand,
    kind === 'secondary' && styles.secondary,
    kind === 'danger' && styles.danger,
    kind === 'warn' && styles.warn,
    capsule && styles.capsule,
    capsule && kind === 'secondary' && surface.float,
    capsule && kind === 'danger' && styles.capsuleDanger,
  ];
  const pressedLook =
    kind === 'primary' ? { backgroundColor: t.accentPressed } : kind === 'brand' ? { backgroundColor: '#9aeaa4' } : { opacity: PRESSED };
  const dimmed = disabled && !marked && { opacity: 0.55 };
  const marking = marked ? (
    <Animated.View entering={MARK_IN} pointerEvents="none" style={styles.buttonMark}>
      {mark}
    </Animated.View>
  ) : null;
  // With a chevron, two presses side by side on the one fill. Nested in the
  // button's own press, VoiceOver never reached the chevron.
  if (more) {
    return (
      <View style={[...look, dimmed, styles.withMore, style]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={onPress}
          disabled={disabled || marked}
          style={({ pressed }) => [styles.moreFace, pressed && pressedLook]}
        >
          {face}
        </Pressable>
        <View style={[styles.moreRule, { backgroundColor: kind === 'primary' ? tint(t.onAccent, 0.2) : t.border }]} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={more.label}
          onPress={more.onPress}
          disabled={disabled}
          style={({ pressed }) => [styles.more, pressed && { opacity: PRESSED }]}
        >
          <ChevronUp size={16} color={kind === 'primary' ? t.onAccent : t.text} weight={2.4} />
        </Pressable>
        {marking}
      </View>
    );
  }
  return (
    <Pressable onPress={onPress} disabled={disabled || marked} style={({ pressed }) => [...look, pressed && pressedLook, dimmed, style]}>
      {face}
      {marking}
    </Pressable>
  );
}

/** What a primary button becomes while what it started runs, in its place
 * and at its size: a capsule of its fill, a spinner and the words for what
 * is happening. Once `done`, a toast on the float surface with a check,
 * lifted off what it stands on, saying what happened. Not a control: it
 * takes no presses, and a screen reader hears it change. */
export function ProgressToast({ words, done }: { words: string; done: boolean }) {
  // Rounding from the button's corners as it takes its place, and turning
  // toast once done.
  const round = useSharedValue(0);
  const toast = useSharedValue(done ? 1 : 0);
  useEffect(() => {
    round.set(withTiming(1, { duration: 260, easing: Easing.out(Easing.cubic) }));
  }, [round]);
  useEffect(() => {
    toast.set(done ? withTiming(1, { duration: 320, easing: Easing.bezier(0.2, 0.8, 0.2, 1) }) : 0);
  }, [done, toast]);
  const shape = useAnimatedStyle(() => {
    const k = toast.get();
    return {
      borderRadius: interpolate(round.get(), [0, 1], [size.radius, size.control / 2]),
      backgroundColor: interpolateColor(k, [0, 1], [t.accent, surface.float.backgroundColor]),
      borderColor: interpolateColor(k, [0, 1], [t.accent, surface.float.borderColor]),
      shadowOpacity: 0.55 * k,
      transform: [{ translateY: -10 * k }],
    };
  });
  const ink = useAnimatedStyle(() => ({ color: interpolateColor(toast.get(), [0, 1], [t.onAccent, t.text]) }));
  return (
    <Animated.View
      accessible
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      accessibilityLabel={words}
      style={[styles.progressToast, shape]}
    >
      {done ? (
        <Animated.View entering={MARK_IN}>
          <Check size={16} color={t.running} />
        </Animated.View>
      ) : (
        <Spinner size={16} color={t.onAccent} />
      )}
      <Animated.Text numberOfLines={1} style={[styles.progressToastText, ink]}>
        {words}
      </Animated.Text>
    </Animated.View>
  );
}

export function IconButton({
  label,
  onPress,
  children,
  well,
  style,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
  /** Set in a sunken well, for an icon button standing alone on a card. */
  well?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      activeOpacity={PRESSED}
      style={[styles.iconButton, well && { backgroundColor: t.sunken }, style]}
    >
      {children}
    </TouchableOpacity>
  );
}

/**
 * Related glyph buttons in one frame — the desktop's `icon_cluster`: the
 * mode pill's edge, fill and height, touching cells with a hairline between.
 * The cells are 34 tall; hit-slop makes up the rest of the touch target.
 * A cell with a `badge` wears a dot at its glyph's corner; the badge is what
 * the dot means, said after the label.
 */
export function IconCluster({
  actions,
}: {
  actions: { label: string; onPress: () => void; icon: ReactNode; badge?: string }[];
}) {
  return (
    <View style={styles.cluster}>
      {actions.map((action, index) => (
        <Fragment key={action.label}>
          {index > 0 ? <View style={styles.clusterRule} /> : null}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={action.badge ? `${action.label}, ${action.badge}` : action.label}
            onPress={action.onPress}
            hitSlop={{ top: 5, bottom: 5 }}
            activeOpacity={PRESSED}
            style={styles.clusterCell}
          >
            {action.icon}
            {action.badge ? <View style={styles.clusterBadge} /> : null}
          </TouchableOpacity>
        </Fragment>
      ))}
    </View>
  );
}

/**
 * A meter: how full something is, as a length on a rounded track — the
 * desktop's `ui::progress`. `fraction` is 0 to 1.
 */
export function Meter({
  fraction,
  color = t.accent,
  gradient,
  height = 6,
  style,
}: {
  fraction: number;
  color?: string;
  /** A fill of these stops (offset 0 to 1, colour) in place of `color`,
   * spread across the whole track rather than the fill, so the fill shows
   * only as much of it as it reaches. */
  gradient?: readonly (readonly [number, string])[];
  height?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const share = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  const fill = { width: `${share * 100}%`, minWidth: height, height, borderRadius: height / 2 } as const;
  return (
    <View style={[styles.meter, { height, borderRadius: height / 2 }, style]}>
      {share > 0 && gradient ? (
        <View style={[fill, { overflow: 'hidden' }]}>
          <View style={{ width: `${100 / share}%`, height }}>
            <Svg width="100%" height="100%">
              <Defs>
                <LinearGradient id="fill" x1="0" y1="0" x2="1" y2="0">
                  {gradient.map(([offset, stop]) => (
                    <Stop key={offset} offset={offset} stopColor={stop} />
                  ))}
                </LinearGradient>
              </Defs>
              <Rect width="100%" height="100%" fill="url(#fill)" />
            </Svg>
          </View>
        </View>
      ) : share > 0 ? (
        <View style={[fill, { backgroundColor: color }]} />
      ) : null}
    </View>
  );
}

/** A switch: on is the accent track, off a well with an edge. */
export function Toggle({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      onPress={() => onChange(!on)}
      hitSlop={6}
      style={[styles.toggle, on ? styles.toggleOn : null]}
    >
      <View style={[styles.knob, on ? styles.knobOn : null]} />
    </Pressable>
  );
}

/**
 * One option to pick: a round mark when only one can be, a square one when
 * any number can, then its label over what it means. Picked, the mark fills
 * with the accent and the row takes the selection fill.
 */
export function Choice({
  many,
  on,
  label,
  description,
  onPress,
  disabled,
}: {
  many?: boolean;
  on: boolean;
  label: string;
  description?: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <TouchableOpacity
      accessibilityRole={many ? 'checkbox' : 'radio'}
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled }}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={PRESSED}
      style={[styles.choice, on && { backgroundColor: t.selection }, disabled && { opacity: 0.55 }]}
    >
      <View
        style={[
          styles.choiceMark,
          many ? { borderRadius: size.radiusSm } : { borderRadius: 9 },
          on && { borderColor: t.accent, backgroundColor: many ? t.accent : 'transparent' },
        ]}
      >
        {on ? many ? <Check size={13} color={t.onAccent} weight={2.6} /> : <View style={styles.choiceDot} /> : null}
      </View>
      <View style={shared.rowText}>
        <Text style={styles.choiceLabel}>{label}</Text>
        {description ? <Text style={shared.detail}>{description}</Text> : null}
      </View>
    </TouchableOpacity>
  );
}

/**
 * For a one-line `TextInput` with a placeholder. React Native 0.88 hands a
 * field the native view of one that has gone, and one taken over from a
 * multiline field with a `lineHeight` (the chat's composer) keeps that line
 * height on its placeholder, which then sits low. A line-break mode gives
 * the placeholder a paragraph style of its own (react-native#59132, fixed
 * after 0.88.0).
 */
export const oneLine = { lineBreakModeIOS: 'tail' } as const;

/** A text field's well, for a `TextInput`. */
export const field: TextStyle = {
  height: size.control,
  borderRadius: size.radius,
  ...surface.well,
  paddingHorizontal: 12,
  color: t.text,
  fontFamily: font.prose,
  fontSize: size.body,
};

const styles = StyleSheet.create({
  meter: { backgroundColor: t.border, overflow: 'hidden' },
  track: { flexDirection: 'row', gap: 2, padding: 3, ...surface.well, borderRadius: size.radius },
  segment: {
    flex: 1,
    height: 30,
    borderRadius: size.radiusSm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 4,
  },
  segmentTall: { height: size.control - 6 },
  segmentText: { fontFamily: font.proseMedium, fontSize: size.label, color: t.dim },
  segmentCount: { fontFamily: font.chrome, fontSize: scaled(11), color: t.faint },
  statsRow: { flexDirection: 'row', gap: 4 },
  stat: { flex: 1, minWidth: 0, gap: 3, paddingVertical: 7, paddingHorizontal: 9, borderRadius: size.radiusRow },
  statOn: { backgroundColor: t.selection },
  statLabel: { fontFamily: font.prose, fontSize: scaled(12), color: t.dim },
  statValue: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  statNum: { fontFamily: font.chromeMedium, fontSize: size.value, color: t.text },
  button: {
    height: size.control,
    borderRadius: size.radius,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pill: {
    height: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingLeft: 9,
    paddingRight: 12,
    borderRadius: 15,
    ...surface.float,
  },
  pillIconAfter: { paddingLeft: 12, paddingRight: 10 },
  pillText: { fontFamily: font.proseMedium, fontSize: size.detail, color: t.text },
  pillToned: { height: 28, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, borderRadius: 14 },
  pillTextToned: { fontFamily: font.proseSemibold },
  // The tabs' hairline runs the screen's width along their foot; the tabs sit
  // on it, in from its edges, their underlines over its last point.
  tabsRule: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 1, backgroundColor: t.rule },
  tabRow: { flexDirection: 'row', gap: 18, paddingHorizontal: 16 },
  tab: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderBottomWidth: 2,
  },
  tabsFade: { position: 'absolute', top: 0, bottom: 1, width: TAB_FADE },
  // A long name gives way, so one tab never takes the row.
  tabText: { maxWidth: 160, fontFamily: font.chromeMedium, fontSize: size.body, color: t.faint },
  tabTextOn: { fontFamily: font.chromeSemibold, color: t.text },
  tabCount: { fontFamily: font.chromeMedium, fontSize: scaled(12), color: t.faint, fontVariant: ['tabular-nums'] },
  primary: { backgroundColor: t.accent },
  /** The one call to action on a screen that has nothing else yet: green, tall. */
  brand: {
    height: 54,
    gap: 10,
    backgroundColor: t.brand,
  },
  // The system's own sans, not a brand face: the one call to action reads
  // as the phone's.
  brandText: {
    color: t.onBrand,
    fontFamily: Platform.select({ ios: 'System', default: 'sans-serif' }),
    fontWeight: '600',
    fontSize: scaled(16),
  },
  secondary: { ...surface.outline },
  danger: { borderWidth: 1, borderColor: tint(t.failed, 0.45) },
  warn: { backgroundColor: t.quotaHot },
  capsule: { height: 40, borderRadius: 20 },
  capsuleDanger: { borderWidth: 0, backgroundColor: tint(t.failed, 0.14) },
  // Ink on the quota's colour, in either theme: it is orange in both.
  warnText: { color: ON_WARN, fontFamily: font.proseSemibold },
  buttonText: { fontFamily: font.proseMedium, fontSize: size.body, color: t.text },
  // A button's size and insets; its edge the float's once a toast, which
  // sits on a shadow.
  progressToast: {
    height: size.control,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowRadius: 14,
  },
  progressToastText: { flexShrink: 1, fontFamily: font.proseSemibold, fontSize: size.body },
  // Over the words it stands for, which keep the button its width.
  buttonMark: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  // A button with a chevron at its end: the words centred in what is left.
  withMore: { paddingHorizontal: 0, gap: 0 },
  moreFace: {
    flex: 1,
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingLeft: 16,
    borderTopLeftRadius: size.radius,
    borderBottomLeftRadius: size.radius,
  },
  moreRule: { width: 1, alignSelf: 'stretch', marginVertical: 10 },
  more: { width: size.control, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  unseen: { opacity: 0 },
  iconButton: { width: 40, height: 40, borderRadius: size.radius, alignItems: 'center', justifyContent: 'center' },
  cluster: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: 17,
    ...surface.float,
    overflow: 'hidden',
  },
  clusterRule: { width: 1, backgroundColor: t.border },
  clusterCell: { width: 40, alignItems: 'center', justifyContent: 'center' },
  // Over the 18 pt glyph's top-right corner, ringed in the cluster's fill so
  // it stands off the strokes under it.
  clusterBadge: {
    position: 'absolute',
    top: 5,
    right: 7,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
    borderColor: t.sunken,
    backgroundColor: t.modified,
  },
  toggle: {
    width: 44,
    height: 26,
    borderRadius: 13,
    padding: 2,
    ...surface.float,
    justifyContent: 'center',
  },
  toggleOn: { backgroundColor: t.accent, borderColor: t.accent, alignItems: 'flex-end' },
  choice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: size.radiusRow,
  },
  choiceMark: {
    width: 18,
    height: 18,
    marginTop: 1,
    borderWidth: 1.5,
    borderColor: t.dim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.accent },
  choiceLabel: { fontFamily: font.proseMedium, fontSize: size.body, color: t.text },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: t.dim },
  knobOn: { backgroundColor: t.onAccent },
});
