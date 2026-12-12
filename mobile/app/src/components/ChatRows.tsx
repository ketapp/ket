// The rows of a chat that are not turns read from the transcript: a message
// of yours that the conversation has not shown yet, the agent's working
// row, and the line above the composer while it compacts. Drawn by the
// session's chat, and by the chat that stands in for one while the desktop
// is still making its worktree — see app/starting.

import { useIsFocused } from 'expo-router';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { Pressable, type StyleProp, StyleSheet, Text, TextInput, type TextInputProps, type TextStyle, TouchableOpacity, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeInDown,
  ReduceMotion,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';

import { fileName, type Attachment } from '../lib/attach';
import { agentLabel, blend, font, scaled, size, t } from '../lib/theme';
import { PRESSED, surface } from './ui/surface';
import { FileChip, SentFiles } from './Attachments';
import { AgentMark, Bubble, Changes, Collapse, Erase, Gauge, Info, Retry, Shield, Sliders, Sparkle, TerminalGlyph, TerminalWindow } from './icons';
import { commandsFor } from '../lib/commands';
import { StatusMark, type Tone, toneOf } from './StatusMark';
import { Slide } from './Swap';
import { Prose } from './ui';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedGradient = Animated.createAnimatedComponent(LinearGradient);
const AnimatedInput = Animated.createAnimatedComponent(TextInput);
/** The ring's circumference, in its 22pt view box. */
const ORBIT_LENGTH = 2 * Math.PI * 10;
const BEAT_MS = 850;
const SHINE = blend(t.accent, t.accentPressed, 0.35);
const motion = { reduceMotion: ReduceMotion.System };
/** The details fall four points into place, below the working words. */
const DETAILS_IN = FadeInDown.duration(200)
  .easing(Easing.bezier(0.2, 0.8, 0.2, 1))
  .withInitialValues({ opacity: 0, transform: [{ translateY: -4 }] })
  .reduceMotion(ReduceMotion.System);

/** Where a message of yours stands. `held`: the desktop has it, and the
 * agent it is for is not running yet. */
export type OutgoingStatus = 'sending' | 'queued' | 'unseen' | 'held';

/** A message of yours on its way. */
const GLYPHS: Record<string, typeof Erase> = {
  '/compact': Collapse,
  '/clear': Erase,
  '/context': Gauge,
  '/model': Sliders,
  '/effort': Sparkle,
  '/approvals': Shield,
  '/permissions': Shield,
  '/diff': Changes,
  '/status': Info,
};

/** A message that starts with one of `agent`'s own commands: the command as
 * a code chip with its glyph, then any words after it. `null` for anything
 * else, which stays plain words. */
export function commandWords(text: string, agent: string): ReactNode {
  const match = /^(\/[\w-]+)\s*([\s\S]*)$/.exec(text.trim());
  if (!match || !commandsFor(agent).some((command) => command.name === match[1])) return null;
  const Glyph = GLYPHS[match[1]] ?? TerminalGlyph;
  return (
    <View style={styles.commandWords}>
      <View style={styles.command}>
        <Glyph size={12} color={t.text} />
        <Text style={styles.commandName}>{match[1]}</Text>
      </View>
      {match[2] ? <Text style={styles.youText}>{match[2]}</Text> : null}
    </View>
  );
}

export function Outgoing({
  text,
  agent = '',
  files = [],
  named = [],
  status,
  from,
  onCopy,
  onDismiss,
}: {
  text: string;
  /** Whose commands a leading `/word` is read against. */
  agent?: string;
  /** Photos and files sent with it, drawn above its words. */
  files?: Attachment[];
  /** The paths of files the desktop listed under it, for one this phone
   * holds no files for. */
  named?: string[];
  status: OutgoingStatus;
  /** What it showed before this row was drawn: a message the agent's queue
   * took while it was still sending. */
  from?: Tone;
  onCopy: (text: string) => void;
  onDismiss?: () => void;
}) {
  const said =
    status === 'queued'
      ? 'Queued, read when the agent finishes this step'
      : status === 'unseen'
        ? 'Not in the conversation, check the terminal'
        : status === 'held'
          ? 'Waiting on your Mac'
          : 'Sending';
  const faded = status === 'sending' || status === 'held';
  const words = (
    <Ink faded={faded} from={from}>
      {commandWords(text, agent) ?? <Text style={styles.youText}>{text}</Text>}
    </Ink>
  );
  const fill = <Fill tone={toneOf(status)} from={from} />;
  const mark = <StatusMark status={status} from={from} />;
  const names = files.length > 0 ? files.map((file) => file.name) : named.map(fileName);
  const what = text || (names.length === 1 ? names[0] : `${names.length} files`);
  return (
    <Pressable
      onPress={status === 'unseen' ? onDismiss : undefined}
      delayLongPress={350}
      onLongPress={() => onCopy(text)}
      accessibilityLabel={`${what}. ${said}.`}
      accessibilityHint={status === 'unseen' ? 'Tap to clear, hold to copy' : 'Hold to copy'}
      style={({ pressed }) => [
        names.length > 0 ? styles.yours : styles.you,
        pressed && styles.held,
      ]}
    >
      {names.length > 0 ? (
        <>
          {files.length > 0 ? <SentFiles files={files} sending={faded} /> : named.map((path) => <FileChip key={path} name={fileName(path)} faded={faded} />)}
          {text ? (
            <View style={styles.bubble}>
              {fill}
              {mark}
              {words}
            </View>
          ) : (
            mark
          )}
        </>
      ) : (
        <>
          {fill}
          {mark}
          {words}
        </>
      )}
    </Pressable>
  );
}

/** A bubble's fill: a touch of its mark's colour, fading to the next as the
 * mark changes — from `from`, for a message on screen as something else just
 * before this bubble was drawn. Laid under the bubble's words, at its size
 * and corners. */
export function Fill({ tone, from }: { tone: Tone; from?: Tone }) {
  const fill = useSharedValue(FILLS[from ?? tone]);
  useEffect(() => {
    fill.set(withTiming(FILLS[tone], { duration: 320, easing: Easing.inOut(Easing.quad), ...motion }));
  }, [tone, fill]);
  const style = useAnimatedStyle(() => ({ backgroundColor: fill.get() }));
  return <Animated.View pointerEvents="none" style={[styles.fill, style]} />;
}

const FILLS: Record<Tone, string> = {
  // Faded over the desk while it is sent, as one solid colour.
  sending: blend(t.backdrop, t.selection, 0.7),
  queued: blend(t.selection, t.quotaWarm, 0.12),
  held: blend(t.selection, t.quotaWarm, 0.12),
  unseen: blend(t.selection, t.failed, 0.14),
  plain: t.selection,
};
const FADED = 0.7;
const dim = (tone: Tone) => tone === 'sending' || tone === 'held';

/** Words of yours: faded while they are sent or held, and fading to full as
 * they go on — from `from`, as for `Fill`. */
export function Ink({ faded = false, from, children }: { faded?: boolean; from?: Tone; children: ReactNode }) {
  const ink = useSharedValue((from ? dim(from) : faded) ? FADED : 1);
  useEffect(() => {
    ink.set(withTiming(faded ? FADED : 1, { duration: 220, easing: Easing.out(Easing.quad), ...motion }));
  }, [faded, ink]);
  const style = useAnimatedStyle(() => ({ opacity: ink.get() }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** The agent at work: a ring orbiting its mark, and what it is doing — or what
 * the desktop is doing to get it running. Only the chat opens details. */
export function Working({ agent, what, details = false }: { agent: string; what: string; details?: boolean }) {
  const still = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  // Kept as the words change, from this phone's first sight of the turn.
  const [began] = useState(Date.now);
  const beat = useSharedValue(0);
  const arc = useSharedValue(0.14);
  const shine = useSharedValue(0);
  const words = what || 'Waiting for the agent';
  const name = agent ? agentLabel(agent) : 'Agent';
  // Still while another screen is over the chat: a chat under it stays
  // mounted, and its ring went on turning out of sight, a frame at a time.
  const shown = useIsFocused();

  useEffect(() => {
    beat.set(0);
    arc.set(0.14);
    shine.set(0);
    if (still || !shown) return;
    beat.set(withRepeat(withTiming(1, { duration: BEAT_MS, easing: Easing.linear, ...motion }), -1));
    arc.set(withRepeat(withTiming(0.46, { duration: BEAT_MS, easing: Easing.bezier(0.42, 0, 0.58, 1), ...motion }), -1, true));
    shine.set(withRepeat(withTiming(1, { duration: 1500, easing: Easing.linear, ...motion }), -1));
    return () => {
      cancelAnimation(beat);
      cancelAnimation(arc);
      cancelAnimation(shine);
    };
  }, [still, shown, beat, arc, shine]);
  const orbit = useAnimatedStyle(() => ({ transform: [{ rotate: `${beat.get() * 360}deg` }] }));
  const breathing = useAnimatedProps(() => ({
    strokeDasharray: [ORBIT_LENGTH * arc.get(), ORBIT_LENGTH * (1 - arc.get())],
  }));
  const row = (
    <View
      style={styles.working}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.orbit}>
        <Animated.View style={[StyleSheet.absoluteFill, orbit]}>
          <Svg width={22} height={22} viewBox="0 0 22 22">
            <Circle cx={11} cy={11} r={10} fill="none" stroke={t.border} strokeWidth={1.6} />
            <AnimatedCircle
              cx={11} cy={11} r={10} fill="none" stroke={t.running} strokeWidth={1.6}
              strokeLinecap="round" animatedProps={breathing}
            />
          </Svg>
        </Animated.View>
        {agent ? <AgentMark agent={agent} size={11} /> : null}
      </View>
      <Slide token={words} item={words} style={styles.workingWords}>
        {(text) => still ? (
          <Text style={styles.workingText} numberOfLines={1}>{text}</Text>
        ) : (
          <WorkingWords what={text} shine={shine} />
        )}
      </Slide>
    </View>
  );
  if (!details) return <View accessible accessibilityLabel={`${name} is working: ${words}`}>{row}</View>;
  return (
    <View>
      <Pressable
        onPress={() => setExpanded((open) => !open)}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${name} is working: ${words}. ${expanded ? 'Hide' : 'Show'} details`}
        hitSlop={{ top: 11, bottom: 11 }}
        style={({ pressed }) => pressed && styles.held}
      >
        {row}
      </Pressable>
      {expanded ? (
        <Animated.View entering={still ? undefined : DETAILS_IN} style={styles.workingDetails}>
          <Text style={styles.workingDetailText}>{words}</Text>
          <WorkingElapsed began={began} />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** A clock read on the UI thread, including time spent away from the app.
 * Only mounted while the details are open; Reduce Motion still tells time. */
function WorkingElapsed({ began }: { began: number }) {
  const { fontScale } = useWindowDimensions();
  const [first] = useState(() => Math.max(0, Math.floor((Date.now() - began) / 1000)));
  const seconds = useSharedValue(first);
  useFrameCallback(() => {
    const next = Math.max(0, Math.floor((Date.now() - began) / 1000));
    if (next !== seconds.get()) seconds.set(next);
  });
  const clock = useAnimatedProps<TextInputProps & { text: string }>(() => {
    const value = seconds.get();
    const text = `${Math.floor(value / 60)}m ${String(value % 60).padStart(2, '0')}s`;
    return { text, defaultValue: text, accessibilityLabel: `Elapsed time: ${text}` };
  });
  return (
    <AnimatedInput
      editable={false}
      caretHidden
      pointerEvents="none"
      accessibilityRole="text"
      underlineColorAndroid="transparent"
      animatedProps={clock}
      style={[styles.workingElapsed, { width: scaled(82) * fontScale }]}
    />
  );
}

/** SVG gives the words a moving band of ink, with no native masking module. */
function WorkingWords({ what, shine }: { what: string; shine: SharedValue<number> }) {
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  return (
    <View style={styles.workingWords} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 ? <FittedWorkingWords key={`${width}:${fontScale}:${what}`} what={what} width={width} fontScale={fontScale} shine={shine} /> : null}
    </View>
  );
}

/** Native text measures the actual font, including wide glyphs. Long words
 * are shortened by whole characters until their ellipsis fits the column.
 * Measurement happens only when the words or the column's width change;
 * the gradient's movement stays on the UI thread. */
function FittedWorkingWords({ what, width, fontScale, shine }: { what: string; width: number; fontScale: number; shine: SharedValue<number> }) {
  const id = useId();
  const letters = Array.from(what.replace(/\s+/g, ' '));
  const [fit, setFit] = useState({ low: 0, high: letters.length, at: letters.length });
  const [measured, setMeasured] = useState<{ words: string; baseline: number } | null>(null);
  const candidate = letters.slice(0, fit.at).join('') + (fit.at < letters.length ? '…' : '');
  const gradient = useAnimatedProps(() => ({
    x1: width * (shine.get() * 2 - 1),
    x2: width * shine.get() * 2,
  }));
  return (
    <View style={styles.workingWords}>
      {measured ? (
        <Svg width={width} height={22} accessible={false}>
          <Defs>
            <AnimatedGradient id={id} gradientUnits="userSpaceOnUse" y1={0} y2={0} animatedProps={gradient}>
              <Stop offset="0" stopColor={t.dim} />
              <Stop offset="0.38" stopColor={t.dim} />
              <Stop offset="0.5" stopColor={SHINE} />
              <Stop offset="0.62" stopColor={t.dim} />
              <Stop offset="1" stopColor={t.dim} />
            </AnimatedGradient>
          </Defs>
          <SvgText x={0} y={measured.baseline} fontFamily={font.chrome} fontSize={size.detail * fontScale} fill={`url(#${id})`}>
            {measured.words}
          </SvgText>
        </Svg>
      ) : (
        <Text style={styles.workingText} numberOfLines={1}>{what}</Text>
      )}
      {!measured ? (
        <View pointerEvents="none" accessible={false} style={styles.workingMeasure}>
          <Text
            style={styles.workingText}
            onTextLayout={({ nativeEvent: { lines } }) => {
              const line = lines[0];
              if (!line) return;
              const fits = line.width <= width;
              const low = fits ? fit.at : fit.low;
              const high = fits ? fit.high : fit.at - 1;
              if (low >= high) {
                setMeasured({
                  words: letters.slice(0, low).join('') + (low < letters.length ? '…' : ''),
                  baseline: line.y + line.ascender,
                });
              } else {
                setFit({ low, high, at: Math.ceil((low + high) / 2) });
              }
            }}
          >
            {candidate}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** How far the compacting mark's chevrons travel each way: 1.5 of its 24
 * units, drawn at 14pt. */
const NUDGE = (1.5 * 14) / 24;
const COMPACTING = 'Compacting conversation';
/** Room past the measured words for SVG's wider setting of them; under the
 * row's 10pt gap, so it never reaches the rule. */
const SLACK = 8;

/**
 * The agent compacting its conversation, as a line above the composer: its
 * words lit by a moving band, between two rules that fade out to the sides.
 * It is not in the conversation, and a message sent meanwhile waits in the
 * agent's queue. Reduce Motion stills the band and the mark.
 */
export function Compacting({ style }: { style?: ViewStyle }) {
  const still = useReducedMotion();
  // Still while another screen is over the chat, as the working ring is.
  const shown = useIsFocused();
  const shine = useSharedValue(0);
  const press = useSharedValue(0);
  useEffect(() => {
    shine.set(0);
    press.set(0);
    if (still || !shown) return;
    shine.set(withRepeat(withTiming(1, { duration: 2400, easing: Easing.linear, ...motion }), -1));
    press.set(withRepeat(withTiming(1, { duration: 800, easing: Easing.inOut(Easing.ease), ...motion }), -1, true));
    return () => {
      cancelAnimation(shine);
      cancelAnimation(press);
    };
  }, [still, shown, shine, press]);
  // The chevrons close on the line and open again, out of step.
  const down = useAnimatedStyle(() => ({ transform: [{ translateY: (press.get() * 2 - 1) * NUDGE }] }));
  const up = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - press.get() * 2) * NUDGE }] }));
  const chevron = (d: string) => (
    <Svg width={14} height={14} viewBox="0 0 24 24">
      <Path d={d} fill="none" stroke={t.dim} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
  return (
    <View accessible accessibilityLabel={COMPACTING} accessibilityLiveRegion="polite" style={[styles.compacting, style]}>
      <CompactingRule fade="left" />
      <View style={styles.compactingMark}>
        <Svg width={14} height={14} viewBox="0 0 24 24" style={StyleSheet.absoluteFill}>
          <Path d="M5 12h14" fill="none" stroke={t.accent} strokeWidth={2.4} strokeLinecap="round" />
        </Svg>
        <Animated.View style={[StyleSheet.absoluteFill, down]}>{chevron('M8 4l4 4 4-4')}</Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, up]}>{chevron('M8 20l4-4 4 4')}</Animated.View>
      </View>
      {still ? <Text style={styles.compactingText}>{COMPACTING}</Text> : <CompactingWords shine={shine} />}
      <CompactingRule fade="right" />
    </View>
  );
}

/** A hairline in the border's colour, fading out towards `fade`. */
function CompactingRule({ fade }: { fade: 'left' | 'right' }) {
  const id = useId();
  return (
    <View style={styles.compactingRule}>
      <Svg width="100%" height={1}>
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={t.border} stopOpacity={fade === 'left' ? 0 : 1} />
            <Stop offset="1" stopColor={t.border} stopOpacity={fade === 'left' ? 1 : 0} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width="100%" height={1} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

/** The words at their own width, measured once, with a band of the text's
 * colour crossing them left to right. */
function CompactingWords({ shine }: { shine: SharedValue<number> }) {
  const id = useId();
  const { fontScale } = useWindowDimensions();
  const [measured, setMeasured] = useState<{ width: number; baseline: number } | null>(null);
  // Two and a half widths of gradient, slid from one side clear to the other.
  const gradient = useAnimatedProps(() => {
    const width = measured?.width ?? 0;
    const x1 = -1.5 * width * (1 - shine.get());
    return { x1, x2: x1 + 2.5 * width };
  });
  if (!measured) {
    return (
      <Text
        key={fontScale}
        style={styles.compactingText}
        onTextLayout={({ nativeEvent: { lines } }) => {
          const line = lines[0];
          if (line) setMeasured({ width: Math.ceil(line.width), baseline: line.y + line.ascender });
        }}
      >
        {COMPACTING}
      </Text>
    );
  }
  // SVG sets the words a touch wider than native text measured them, which
  // clipped the last letter: the canvas runs on into the gap before the rule
  // without taking up any more of the line.
  return (
    <Svg width={measured.width + SLACK} height={24} accessible={false} style={{ marginRight: -SLACK }}>
      <Defs>
        <AnimatedGradient id={id} gradientUnits="userSpaceOnUse" y1={0} y2={0} animatedProps={gradient}>
          <Stop offset="0" stopColor={t.dim} />
          <Stop offset="0.4" stopColor={t.dim} />
          <Stop offset="0.5" stopColor={t.text} />
          <Stop offset="0.6" stopColor={t.dim} />
          <Stop offset="1" stopColor={t.dim} />
        </AnimatedGradient>
      </Defs>
      <SvgText x={0} y={measured.baseline} fontFamily={font.chrome} fontSize={size.detail * fontScale} fill={`url(#${id})`}>
        {COMPACTING}
      </SvgText>
    </Svg>
  );
}

/** A message of yours: a bubble on the right, its tail at the foot — round
 * all over but the corner nearest the composer, which is tighter, a hint of
 * where the message came from. An images chip read back sits over its
 * words. */
export const bubble: ViewStyle = {
  backgroundColor: t.selection,
  borderRadius: 18,
  borderBottomRightRadius: 6,
  paddingHorizontal: 12,
  paddingVertical: 9,
  gap: 6,
};

/** How long Try again says it is looking, whatever the answer: long enough
 * to read, where the answer itself comes in a moment. */
const LOOKING_MS = 1200;

/**
 * The agent's conversation, not found on the Mac: said in the middle of the
 * chat, with how long the phone has looked, Try again beside Open terminal,
 * and an (i) that says why. The phone looks again every couple of seconds
 * anyway; Try again looks now, and says so.
 */
export function CantFind({ agent, onRetry, onTerminal }: { agent: string; onRetry: () => void; onTerminal: () => void }) {
  const still = useReducedMotion();
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  const [why, setWhy] = useState(false);
  const [looking, setLooking] = useState(false);
  const turn = useSharedValue(0);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    if (!looking) return;
    const done = setTimeout(() => setLooking(false), LOOKING_MS);
    if (!still) turn.set(withRepeat(withTiming(1, { duration: 800, easing: Easing.linear, ...motion }), -1));
    return () => {
      clearTimeout(done);
      cancelAnimation(turn);
      turn.set(0);
    };
  }, [looking, still, turn]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() * 360}deg` }] }));
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const ago = seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`;

  return (
    <View style={styles.lost}>
      <View style={styles.lostMark}>
        <Bubble dots size={24} color={t.dim} weight={1.8} />
      </View>
      <View style={styles.lostLine}>
        <Text style={styles.lostTitle}>Can’t show this chat yet</Text>
        <View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Why can’t I see this chat?"
            accessibilityState={{ expanded: why }}
            onPress={() => setWhy(!why)}
            style={styles.lostInfo}
          >
            <View style={[styles.lostInfoRing, why && { backgroundColor: t.dim }]}>
              <Text style={[styles.lostInfoText, why && { color: t.card }]}>i</Text>
            </View>
          </Pressable>
          {why ? (
            <View accessibilityRole="summary" style={styles.why}>
              <Text style={styles.whyTitle}>Why this chat is empty</Text>
              <Text style={styles.whyText}>
                Your phone is connected to your Mac. What’s missing is the conversation: {agent} keeps each session in a
                file there, and ket hasn’t found this one.
              </Text>
              <Text style={[styles.whyText, styles.whyMore]}>
                That’s usual for a session nothing’s been said in yet, and for a moment after /clear or a move to another
                folder.
              </Text>
              <Text style={styles.whyNote}>ket looks again every couple of seconds</Text>
              <View style={styles.whyArrow} />
            </View>
          ) : null}
        </View>
      </View>
      <Text style={styles.lostSince}>looking for {ago}</Text>
      <Text style={styles.lostText}>
        ket on your Mac can’t find the file this session is kept in. It shows here as soon as it can.
      </Text>
      <View style={styles.lostActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={looking ? 'Looking' : 'Try again'}
          onPress={() => {
            if (looking) return;
            setLooking(true);
            onRetry();
          }}
          style={({ pressed }) => [styles.lostAction, styles.retry, pressed && { opacity: 0.85 }]}
        >
          <Animated.View style={spin}>
            <Retry size={17} color={t.onBrand} weight={2.2} />
          </Animated.View>
          <Text style={styles.retryText}>{looking ? 'Looking…' : 'Try again'}</Text>
        </Pressable>
        <TouchableOpacity
          accessibilityRole="button"
          onPress={onTerminal}
          activeOpacity={PRESSED}
          style={[styles.lostAction, styles.terminal]}
        >
          <TerminalWindow size={17} color={t.dim} weight={2} />
          <Text style={styles.terminalText}>Open terminal</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

export function Status({
  text,
  onCopy,
  style,
  color,
}: {
  text: string;
  onCopy: (text: string) => void;
  style?: StyleProp<TextStyle>;
  color?: string;
}) {
  return (
    <Pressable
      accessibilityHint="Hold to copy"
      delayLongPress={350}
      onLongPress={() => onCopy(text)}
      style={({ pressed }) => (pressed ? styles.held : null)}
    >
      <Prose style={style} color={color}>
        {text}
      </Prose>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  you: { ...bubble, alignSelf: 'flex-end', maxWidth: '86%' },
  // A message of yours with photos or files: them, then its bubble.
  yours: { alignSelf: 'flex-end', maxWidth: '86%', alignItems: 'flex-end', gap: 4 },
  bubble,
  // Under the words, at the bubble's size and corners.
  fill: {
    ...StyleSheet.absoluteFill,
    borderRadius: bubble.borderRadius,
    borderBottomRightRadius: bubble.borderBottomRightRadius,
  },
  youText: { fontFamily: font.prose, fontSize: size.body, lineHeight: scaled(20), color: t.text },
  commandWords: { gap: 6 },
  command: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, backgroundColor: t.sunken, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  commandName: { fontFamily: font.code, fontSize: size.detail, color: t.text },
  held: { opacity: 0.7 },
  working: { height: 22, flexDirection: 'row', alignItems: 'center', gap: 10 },
  // A 22pt ring in the reply's 14pt mark column: words still start at 24pt.
  orbit: { width: 22, height: 22, marginHorizontal: -4, alignItems: 'center', justifyContent: 'center' },
  workingWords: { flex: 1, minWidth: 0, height: 22, overflow: 'hidden' },
  workingText: { fontFamily: font.chrome, fontSize: size.detail, lineHeight: scaled(22), color: t.dim, includeFontPadding: false },
  // Wide enough to measure a single line, outside the visible row's layout.
  workingMeasure: { position: 'absolute', width: 100_000, opacity: 0 },
  workingDetails: { marginTop: 4, marginLeft: 24, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  workingDetailText: { flex: 1, minWidth: 0, fontFamily: font.chrome, fontSize: scaled(12), lineHeight: scaled(18), color: t.faint },
  workingElapsed: { padding: 0, fontFamily: font.chrome, fontSize: scaled(12), lineHeight: scaled(18), color: t.faint, textAlign: 'right', includeFontPadding: false },
  compacting: { height: 24, flexDirection: 'row', alignItems: 'center', gap: 10 },
  compactingRule: { flex: 1, height: 1 },
  compactingMark: { width: 14, height: 14 },
  compactingText: { fontFamily: font.chrome, fontSize: size.detail, lineHeight: scaled(24), color: t.dim, includeFontPadding: false },
  lost: { alignItems: 'center', paddingHorizontal: 10 },
  lostMark: {
    width: 52,
    height: 52,
    borderRadius: 26,
    ...surface.panel,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lostLine: { marginTop: 16, flexDirection: 'row', alignItems: 'center' },
  lostTitle: { flexShrink: 1, fontFamily: font.proseSemibold, fontSize: scaled(19), lineHeight: scaled(26), color: t.text },
  // 44 to the finger, 22 to the eye.
  lostInfo: {
    width: 44,
    height: 44,
    marginVertical: -9,
    marginLeft: -4,
    marginRight: -10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lostInfoRing: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: t.dim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lostInfoText: { fontFamily: font.chromeSemibold, fontSize: scaled(12), lineHeight: scaled(14), color: t.dim, includeFontPadding: false },
  lostSince: { marginTop: 6, fontFamily: font.chrome, fontSize: scaled(12), color: t.faint },
  lostText: { marginTop: 12, maxWidth: 300, fontFamily: font.prose, fontSize: scaled(13), lineHeight: scaled(19), color: t.dim, textAlign: 'center' },
  lostActions: { marginTop: 24, alignSelf: 'stretch', flexDirection: 'row', gap: 8 },
  lostAction: { flex: 1, height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 12 },
  retry: { backgroundColor: t.brand },
  retryText: { fontFamily: font.proseSemibold, fontSize: scaled(15), color: t.onBrand },
  terminal: { ...surface.float },
  terminalText: { fontFamily: font.proseMedium, fontSize: scaled(15), color: t.text },
  // Over the title, from the (i), its arrow at the (i).
  why: {
    position: 'absolute',
    bottom: 44,
    right: -36,
    width: 318,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 13,
    borderRadius: size.radiusCard,
    ...surface.float,
    shadowColor: '#000',
    shadowOpacity: 0.55,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 14 },
    zIndex: 5,
  },
  whyTitle: { fontFamily: font.proseSemibold, fontSize: scaled(14), lineHeight: scaled(20), color: t.text },
  whyText: { marginTop: 6, fontFamily: font.prose, fontSize: scaled(13), lineHeight: scaled(19), color: t.dim },
  whyMore: { marginTop: 8 },
  whyNote: {
    marginTop: 10,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: t.rule,
    fontFamily: font.chrome,
    fontSize: scaled(11.5),
    color: t.dim,
  },
  // Under the (i)'s middle: 12 in from the right of what holds it (half its
  // 44, less the 10 it hangs out by), which is 36 in from the why's right,
  // less the why's edge and half the arrow.
  whyArrow: {
    position: 'absolute',
    bottom: -7,
    right: 36 + 12 - 1 - 6,
    width: 12,
    height: 12,
    ...surface.float,
    borderWidth: 0,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    transform: [{ rotate: '45deg' }],
  },
});
