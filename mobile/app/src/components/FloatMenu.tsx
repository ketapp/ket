// The app's one menu: the desktop's `ui::menu`, sized for a thumb. Every
// menu on the phone is drawn here — the same card, the same rows, the same
// way in and out — in one of two places:
//
// - **Over the screen**, for a menu opened from a row or a button: the rest
//   of the app dims behind it and a tap there shuts it. It hangs under what
//   opened it, or over it when there is no room below, and never past the
//   screen's edges. `lifted` is drawn where the thing held was, above the
//   dimming — a held row stays in sight while its menu is open.
// - **In place** (`inline`), for the composer's + and / menus: hung from the
//   top edge of what holds it, over what is above, with nothing dimmed; a
//   tap anywhere else shuts it. A menu over the screen is a modal, and a
//   modal takes the keyboard away; in place, the field keeps it.
//
// Either way it grows from the corner nearest what opened it, past the mark
// and back, its rows coming up a beat apart, and drops away faster. Every
// duration follows Reduce Motion.
//
// A third way in, `ButtonMenu`, for a foot's button whose press needs a
// choice first: over the screen, the button itself grows up into the card.

import { createContext, type ReactNode, useContext, useEffect, useEffectEvent, useState } from 'react';
import {
  type LayoutChangeEvent,
  Modal,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  interpolateColor,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCovered } from '../lib/blackout';
import { font, scaled, size, t, tint } from '../lib/theme';
import { Check, ChevronUp } from './icons';
import { Toggle } from './ui/controls';
import { PRESSED, surface } from './ui/surface';

/** Where something is on the screen, as `measureInWindow` reports it. */
export interface Place {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where `view` is on the screen, handed to `then` once it is known. */
export function placeOf(view: ViewInstance | null | undefined, then: (place: Place) => void): void {
  view?.measureInWindow((x, y, width, height) => then({ x, y, width, height }));
}

export interface MenuItem {
  key: string;
  label: string;
  /** Set for a label you would quote — a Mac's name — drawn in mono. */
  mono?: boolean;
  /** A glyph before the label. */
  mark?: ReactNode;
  /** At the row's end, in dim ink — or the danger colour on a danger row. */
  icon?: ReactNode;
  danger?: boolean;
  /** The row that is in force now: drawn on a raised fill. */
  selected?: boolean;
  /** A line under the label on what the item does. */
  detail?: string;
  /** A dot in this colour before the detail: the item's state. */
  dot?: string;
  onPress: () => void;
}

export interface MenuSection {
  /** A dim heading over the section, when it needs a name. */
  title?: string;
  /** A sentence in place of choices — why there are none — in a row's room. */
  message?: { mark?: ReactNode; text: ReactNode };
  items: MenuItem[];
  /** A sunken line of mono under the items: where to go, what to type. */
  note?: string;
}

/** Room kept between the menu and the screen's edges, and what opened it. */
const EDGE = 12;
const GAP = 8;
/** How wide a menu over the screen is, unless it says otherwise. */
const WIDTH = 280;
/** How tall a menu in place grows before its rows scroll. */
const INLINE_HEIGHT = 248;

/** The one curve: out fast, settling slow. */
const OUT = Easing.bezier(0.2, 0.8, 0.2, 1);
/** Out with a little past the mark, for what opens. */
const OVER = Easing.bezier(0.34, 1.35, 0.64, 1);
const timing = (ms: number, easing = OUT) => ({ duration: ms, easing, reduceMotion: ReduceMotion.System });
const CLOSE_MS = 140;
/** How long after opening a row that mounts still comes in. */
const FRESH_MS = 400;

/** Whether the menu has just opened, for its rows to come in after it, and
 * whether its card has been placed, for them to start. */
const Opened = createContext({ fresh: false, ready: true });

/** The card every menu is: it grows from the corner on the side of what
 * opened it — `from` says which — and shrinks away when it closes. `ready`
 * holds the growing back until the card has been placed. */
export function MenuCard({
  open,
  from,
  ready = true,
  label,
  style,
  onLayout,
  children,
}: {
  open: boolean;
  /** Where what opened it is: the card grows away from there. */
  from: 'above' | 'below';
  ready?: boolean;
  label: string;
  style?: StyleProp<ViewStyle>;
  onLayout?: (e: LayoutChangeEvent) => void;
  children: ReactNode;
}) {
  const [fresh, setFresh] = useState(open);
  // Opening: fresh before this render draws it, for its rows to come in.
  const [was, setWas] = useState(open);
  if (open !== was) {
    setWas(open);
    if (open) setFresh(true);
  }
  const strength = useSharedValue(0);
  const rise = useSharedValue(0);
  useEffect(() => {
    if (open && ready) {
      strength.set(withTiming(1, timing(140)));
      rise.set(withTiming(1, timing(280, OVER)));
      const timer = setTimeout(() => setFresh(false), FRESH_MS);
      return () => clearTimeout(timer);
    }
    if (!open) {
      strength.set(withTiming(0, timing(110)));
      rise.set(withTiming(0, timing(CLOSE_MS)));
    }
  }, [open, ready, strength, rise]);
  const away = from === 'above' ? -16 : 16;
  const floating = useAnimatedStyle(() => {
    const r = rise.get();
    return { opacity: strength.get(), transform: [{ translateY: away * (1 - r) }, { scale: 0.7 + 0.3 * r }] };
  });
  return (
    <Opened.Provider value={{ fresh, ready }}>
      <Animated.View
        accessibilityRole="menu"
        accessibilityLabel={label}
        pointerEvents={open ? 'auto' : 'none'}
        onLayout={onLayout}
        style={[styles.menu, { transformOrigin: from === 'above' ? 'top left' : 'bottom left' }, style, floating]}
      >
        {children}
      </Animated.View>
    </Opened.Provider>
  );
}

/** A row of a menu's, coming up from under the card a beat after the one
 * before it when the menu has just opened; a row that comes later — the /
 * menu narrowing as you type — is simply there. */
function Stagger({ index, children }: { index: number; children: ReactNode }) {
  const { fresh, ready } = useContext(Opened);
  const up = useSharedValue(fresh ? 0 : 1);
  // Only on the way in, and not before the card it comes up in has been
  // placed — see MenuCard's `ready`. Run again as `fresh` settles or the row
  // moves, it aims a row already up at where it is.
  useEffect(() => {
    if (!fresh || !ready) return;
    up.set(withDelay(index * 40, withTiming(1, timing(300, OVER))));
  }, [fresh, ready, index, up]);
  const coming = useAnimatedStyle(() => ({ opacity: up.get(), transform: [{ translateY: 14 * (1 - up.get()) }] }));
  return <Animated.View style={coming}>{children}</Animated.View>;
}

/** Where each section's rows start, counted down the whole menu: the order
 * they come up in. Worked out here rather than counted while drawing, which
 * the React Compiler can't follow. */
function firstRows(sections: MenuSection[]): number[] {
  let row = 0;
  return sections.map((section) => {
    const first = row;
    row += section.items.length;
    return first;
  });
}

/** A menu's sections and rows, scrolling past `maxHeight`. `onChoose` is
 * what a row's press does — the caller's, so a menu can shut first. */
export function MenuList({
  sections,
  onChoose,
  maxHeight,
}: {
  sections: MenuSection[];
  onChoose: (item: MenuItem) => void;
  maxHeight?: number;
}) {
  const first = firstRows(sections);
  const body = sections.map((section, at) => (
    <View key={section.title ?? at}>
      {at > 0 ? <View style={styles.rule} /> : null}
      {section.title ? <Text style={styles.title}>{section.title}</Text> : null}
      {section.message ? (
        <View style={styles.item}>
          {section.message.mark}
          <Text style={[styles.words, styles.message]}>{section.message.text}</Text>
        </View>
      ) : null}
      {section.items.map((item, i) => (
        <Stagger key={item.key} index={first[at] + i}>
          <TouchableOpacity
            accessibilityRole="menuitem"
            accessibilityState={item.selected ? { selected: true } : undefined}
            accessibilityLabel={item.label}
            onPress={() => onChoose(item)}
            activeOpacity={PRESSED}
            style={[styles.item, item.selected && surface.chosen]}
          >
            {item.mark}
            <View style={styles.words}>
              <Text style={[styles.label, item.mono && styles.mono, item.danger && { color: t.failed }]} numberOfLines={1}>
                {item.label}
              </Text>
              {item.detail ? (
                <View style={styles.detailRow}>
                  {item.dot ? <View style={[styles.dot, { backgroundColor: item.dot }]} /> : null}
                  <Text style={styles.detail} numberOfLines={2}>
                    {item.detail}
                  </Text>
                </View>
              ) : null}
            </View>
            {item.icon}
          </TouchableOpacity>
        </Stagger>
      ))}
      {section.note ? <Text style={styles.note}>{section.note}</Text> : null}
    </View>
  ));
  if (maxHeight === undefined) return <View style={styles.list}>{body}</View>;
  return (
    <ScrollView
      style={{ flexGrow: 0, maxHeight }}
      contentContainerStyle={styles.list}
      bounces={false}
      keyboardShouldPersistTaps="handled"
    >
      {body}
    </ScrollView>
  );
}

interface Props {
  open: boolean;
  onClose: () => void;
  sections: MenuSection[];
  /** What the menu is, for a screen reader. */
  label: string;
  /** What opened it, on the screen — for a menu over the screen. */
  anchor?: Place | null;
  /** For a menu over the screen: drawn where the held thing was, on no
   * ground of its own — a held row brings its card's colour with it, and a
   * project's heading has none. */
  lifted?: ReactNode;
  width?: number;
  /** In place rather than over the screen: where along the top edge of what
   * holds it the menu hangs — its `left`, `right` and `maxWidth`. */
  inline?: ViewStyle;
}

/** A menu: over the screen, or in place when `inline` says where. Each row
 * shuts the menu before it does its own thing, so what it opens is not drawn
 * under it. */
export function FloatMenu(props: Props) {
  return props.inline ? <InPlace {...props} hang={props.inline} /> : <OverScreen {...props} />;
}

function InPlace({ open, onClose, sections, label, hang }: Props & { hang: ViewStyle }) {
  const window = useWindowDimensions();
  // Kept in the tree while its close plays, and out of it after, so nothing
  // under a closed menu loses a tap to it.
  const [shown, setShown] = useState(open);
  // Whether the card has been laid out since it went into the tree. Its
  // opening waits for that, as a menu over the screen's does: started on
  // the frame the card went in, the growing in sometimes never reached the
  // screen, and the menu was open — + turned to × — with nothing drawn.
  const [placed, setPlaced] = useState(false);
  const [was, setWas] = useState(open);
  if (open !== was) {
    setWas(open);
    if (open) setShown(true);
  }
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => {
      setShown(false);
      setPlaced(false);
    }, CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open]);
  if (!shown) return null;
  const choose = (item: MenuItem) => {
    onClose();
    item.onPress();
  };
  return (
    <>
      {/* Clear, and a screen past what holds the menu every way, so a tap
          anywhere but the menu shuts it. Gone as the close starts, so that
          tap is the only one it takes. */}
      {open ? (
        <Pressable
          accessibilityLabel="Close menu"
          onPress={onClose}
          style={[styles.catcher, { top: -window.height, bottom: -window.height, left: -window.width, right: -window.width }]}
        />
      ) : null}
      <MenuCard
        open={open}
        from="below"
        ready={placed}
        label={label}
        style={[styles.inline, hang]}
        onLayout={() => setPlaced(true)}
      >
        <MenuList sections={sections} onChoose={choose} maxHeight={INLINE_HEIGHT} />
      </MenuCard>
    </>
  );
}

function OverScreen({ open, onClose, anchor, sections, lifted, label, width = WIDTH }: Props) {
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Measured afresh for each opening: the next menu may hold more, or less.
  const [sized, setSized] = useState<{ anchor: Place; height: number } | null>(null);
  // Over the screen is over a blackout's cover too: the menu shuts as the
  // cover goes up — see `useCovered`.
  const covered = useCovered();
  const taken = useEffectEvent(() => {
    if (open) onClose();
  });
  useEffect(() => {
    if (covered) taken();
  }, [covered, open]);
  if (!anchor) return null;
  const height = sized?.anchor === anchor ? sized.height : 0;

  const top = insets.top + EDGE;
  const bottom = screen.height - insets.bottom - EDGE;
  const below = anchor.y + anchor.height + GAP;
  const above = anchor.y - GAP - height;
  const fitsBelow = below + height <= bottom;
  const y = fitsBelow ? below : above >= top ? above : Math.max(top, bottom - height);
  const left = Math.max(EDGE, Math.min(anchor.x, screen.width - EDGE - width));

  const choose = (item: MenuItem) => {
    onClose();
    item.onPress();
  };

  return (
    <Modal transparent visible={open && !covered} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityLabel="Close menu" onPress={onClose} style={styles.scrim} />
      {lifted ? (
        <View
          pointerEvents="none"
          style={[styles.lifted, { left: anchor.x, top: anchor.y, width: anchor.width, minHeight: anchor.height }]}
        >
          {lifted}
        </View>
      ) : null}
      <View style={{ position: 'absolute', left, top: y, width, opacity: height > 0 ? 1 : 0 }}>
        <MenuCard
          open={open}
          from={fitsBelow ? 'above' : 'below'}
          ready={height > 0}
          label={label}
          onLayout={(e) => setSized({ anchor, height: e.nativeEvent.layout.height })}
        >
          <MenuList sections={sections} onChoose={choose} maxHeight={bottom - top} />
        </MenuCard>
      </View>
    </Modal>
  );
}

/** A menu over a sheet, in the sheet's `overlay`: its foot `bottom` points
 * over the foot of the sheet's room, following the sheet's `rise` as it
 * scrolls and lifts — see `SheetMeasure`. In the sheet's own modal, so it
 * never asks iOS for a second one over it. */
export function SheetMenu({
  rise,
  bottom,
  left,
  width,
  maxHeight,
  sections,
  label = 'Choices',
}: {
  rise: SharedValue<number>;
  /** Over the foot of the sheet's room, with the body where it lays out. */
  bottom: number;
  left: number;
  width: number;
  maxHeight: number;
  sections: MenuSection[];
  label?: string;
}) {
  // `bottom`, not a transform: a transform moves where an item is drawn but
  // not where its press is judged, and a tap there could be dropped (see
  // KeyboardLift).
  const held = useAnimatedStyle(() => ({ bottom: bottom + rise.get() }), [bottom]);
  return (
    <Animated.View style={[styles.sheetMenu, { left, width }, held]}>
      <MenuCard open from="below" label={label}>
        {/* The card's own edge is two points of the room. */}
        <MenuList sections={sections} onChoose={(item) => item.onPress()} maxHeight={maxHeight - 2} />
      </MenuCard>
    </Animated.View>
  );
}

/** A button grown into its menu: out a little past the mark and back. */
const GROW = Easing.bezier(0.2, 0.9, 0.3, 1.04);
const GROW_MS = 420;
/** The rows wait for the card to be most of the way there. */
const ROWS_AFTER_MS = 170;
/** Folding back into the button, or into the capsule a choice starts. */
const FOLD_MS = 300;
/** How long a choice shows chosen before the card folds. */
const CHOSEN_MS = 180;
/** A grown card's corners, a step rounder than a menu's. */
const GROWN_RADIUS = 14;

/**
 * A menu that grows out of the button that opens it, over the screen: the
 * button rises into the card across `landing`'s width, its fill turning into
 * the card's, and the rows come up as other menus' do. Shut, it folds back
 * into the button. A choice shows chosen, then folds the card into a capsule
 * across `landing`, where what the choice starts takes the button's place,
 * running the item's own press as it goes. Drawn while its caller keeps it
 * mounted, from an opening until `onGone`: the button hides meanwhile.
 */
export function ButtonMenu({
  open,
  onClose,
  onGone,
  anchor,
  landing,
  label,
  face,
  sections,
  setting,
}: {
  open: boolean;
  onClose: () => void;
  /** It has folded away: unmount it, and show the button again. */
  onGone: () => void;
  /** The button, on the screen. */
  anchor: Place;
  /** The button's row, the whole width it grows across. */
  landing: Place;
  label: string;
  /** What the button says, drawn on its fill as it starts to grow. `more`
   * when it has a chevron at its end — see Button. */
  face: { title: string; icon?: ReactNode; more?: boolean };
  sections: MenuSection[];
  /** A switch under the rows, past a rule, for how a choice is taken. */
  setting?: { label: string; detail?: string; on: boolean; onChange: (on: boolean) => void };
}) {
  const insets = useSafeAreaInsets();
  const covered = useCovered();
  const [height, setHeight] = useState(0);
  const [ready, setReady] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const grow = useSharedValue(0);
  const land = useSharedValue(0);
  const dim = useSharedValue(0);
  const words = useSharedValue(0);

  const measured = height > 0;
  useEffect(() => {
    if (!open || !measured) return;
    grow.set(withTiming(1, timing(GROW_MS, GROW)));
    dim.set(withTiming(1, timing(220)));
    words.set(withDelay(ROWS_AFTER_MS, withTiming(1, timing(160))));
    const rows = setTimeout(() => setReady(true), ROWS_AFTER_MS);
    return () => clearTimeout(rows);
  }, [open, measured, grow, dim, words]);
  const gone = useEffectEvent(onGone);
  useEffect(() => {
    if (open) return;
    words.set(withTiming(0, timing(90)));
    dim.set(withTiming(0, timing(FOLD_MS)));
    if (chosen) land.set(withTiming(1, timing(FOLD_MS)));
    else grow.set(withTiming(0, timing(FOLD_MS)));
    const away = setTimeout(() => gone(), FOLD_MS);
    return () => clearTimeout(away);
  }, [open, chosen, grow, land, dim, words]);
  // Over the screen is over a blackout's cover too, as OverScreen's.
  const taken = useEffectEvent(() => {
    if (open) onClose();
  });
  useEffect(() => {
    if (covered) taken();
  }, [covered, open]);

  // Grown, it stands on the button's foot; never past the top of the screen.
  const foot = anchor.y + anchor.height;
  const tall = Math.min(height + 2, foot - insets.top - EDGE);
  const card = { x: landing.x, y: foot - tall, width: landing.width, height: tall };
  const capsule = { x: landing.x, y: anchor.y, width: landing.width, height: anchor.height };
  const shape = useAnimatedStyle(() => {
    const g = grow.get();
    const l = land.get();
    // One helper that reads `g` and `l`: a helper that read nothing of the
    // worklet's was lifted out of it by the React Compiler, into a function
    // the UI thread can't call, and the release build crashed on Merge.
    const at = (a: number, b: number, c: number) => {
      const grown = a + (b - a) * g;
      return grown + (c - grown) * l;
    };
    const fill = l > 0 ? [surface.float.backgroundColor, t.accent] : [t.accent, surface.float.backgroundColor];
    const edge = l > 0 ? [surface.float.borderColor, t.accent] : [t.accent, surface.float.borderColor];
    return {
      left: at(anchor.x, card.x, capsule.x),
      top: at(anchor.y, card.y, capsule.y),
      width: at(anchor.width, card.width, capsule.width),
      height: at(anchor.height, card.height, capsule.height),
      borderRadius: at(size.radius, GROWN_RADIUS, size.control / 2),
      backgroundColor: interpolateColor(l > 0 ? l : g, [0, 1], fill),
      borderColor: interpolateColor(l > 0 ? l : g, [0, 1], edge),
      shadowOpacity: 0.55 * g * (1 - l),
    };
  });
  // The button's words go first; a choice's capsule is left bare for what
  // takes its place.
  const faceShown = useAnimatedStyle(() => ({ opacity: land.get() > 0 ? 0 : Math.max(0, 1 - grow.get() * 4) }));
  const shown = useAnimatedStyle(() => ({ opacity: words.get() }));
  const scrim = useAnimatedStyle(() => ({ opacity: dim.get() }));

  const choose = (item: MenuItem) => {
    if (chosen) return;
    setChosen(item.key);
    setTimeout(() => item.onPress(), CHOSEN_MS);
  };
  const marked = sections.map((section) => ({
    ...section,
    items: section.items.map((item) =>
      chosen === null ? item : { ...item, selected: item.key === chosen, icon: item.key === chosen ? <Check size={16} color={t.text} /> : undefined },
    ),
  }));
  const rows = sections.reduce((sum, section) => sum + section.items.length, 0);

  return (
    <Modal transparent visible={!covered} animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View style={[styles.scrim, scrim]}>
        <Pressable accessibilityLabel="Close menu" onPress={onClose} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View accessibilityRole="menu" accessibilityLabel={label} style={[styles.grown, shape]}>
        <Animated.View pointerEvents="none" style={[styles.face, { height: anchor.height }, faceShown]}>
          <View style={styles.faceWords}>
            {face.icon}
            <Text style={styles.faceText} numberOfLines={1}>
              {face.title}
            </Text>
          </View>
          {face.more ? (
            <>
              <View style={styles.faceRule} />
              <View style={styles.faceMore}>
                <ChevronUp size={16} color={t.onAccent} weight={2.4} />
              </View>
            </>
          ) : null}
        </Animated.View>
        <Animated.View
          pointerEvents={open && ready ? 'auto' : 'none'}
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          style={[styles.grownBody, { width: card.width - 2 }, shown]}
        >
          <Opened.Provider value={{ fresh: true, ready }}>
            <MenuList sections={marked} onChoose={choose} maxHeight={foot - insets.top - EDGE - (setting ? scaled(72) : 0)} />
            {setting ? (
              <View style={styles.setting}>
                <View style={styles.rule} />
                <Stagger index={rows}>
                  <View style={styles.item}>
                    <View style={styles.words}>
                      <Text style={styles.label} numberOfLines={1}>
                        {setting.label}
                      </Text>
                      {setting.detail ? <Text style={styles.detail}>{setting.detail}</Text> : null}
                    </View>
                    <Toggle on={setting.on} onChange={setting.onChange} label={setting.label} />
                  </View>
                </Stagger>
              </View>
            ) : null}
          </Opened.Provider>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheetMenu: { position: 'absolute' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: tint(t.backdrop, 0.72) },
  // No edge: it sits exactly on the row's measured frame, and a border
  // inside that frame moved everything in it a pixel as the menu opened.
  lifted: {
    position: 'absolute',
    borderRadius: size.radiusLg,
    overflow: 'hidden',
  },
  // The desktop's menu: a 6px frame, rows with their own corners inside it,
  // a hairline inset from the edges between sections. The shadow lifts it
  // off a chat that is not dimmed under it.
  menu: {
    borderRadius: size.radiusLg,
    ...surface.float,
    shadowColor: '#000',
    shadowOpacity: 0.55,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 12 },
  },
  // A button grown into its menu: the card's edge and shadow, placed and
  // filled frame by frame; what it holds stands on its foot.
  grown: {
    position: 'absolute',
    overflow: 'hidden',
    borderWidth: 1,
    shadowColor: '#000',
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 12 },
  },
  grownBody: { position: 'absolute', left: 0, bottom: 0 },
  face: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center' },
  faceWords: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  faceText: { fontFamily: font.proseSemibold, fontSize: size.body, color: t.onAccent },
  faceRule: { width: 1, alignSelf: 'stretch', marginVertical: 10, backgroundColor: tint(t.onAccent, 0.2) },
  faceMore: { width: size.control, alignItems: 'center', justifyContent: 'center' },
  setting: { paddingHorizontal: 6, paddingBottom: 6, marginTop: -6 },
  // Hung off the top of what holds it, over everything above.
  inline: { position: 'absolute', bottom: '100%', marginBottom: GAP, zIndex: 2 },
  catcher: { position: 'absolute', zIndex: 2 },
  list: { padding: 6 },
  rule: { height: 1, marginVertical: 6, marginHorizontal: 4, backgroundColor: t.border },
  title: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 6, fontFamily: font.chromeMedium, fontSize: scaled(11.5), color: t.dim },
  // A row grows with its detail line; it never clips it.
  item: {
    minHeight: size.control,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: size.radius,
  },
  words: { flex: 1, gap: 3 },
  label: { fontFamily: font.prose, fontSize: scaled(15), color: t.text },
  mono: { fontFamily: font.chrome, fontVariant: ['tabular-nums'] },
  message: { fontFamily: font.prose, fontSize: size.label, lineHeight: scaled(19), color: t.dim },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  detail: { flexShrink: 1, fontFamily: font.prose, fontSize: size.detail, lineHeight: scaled(17), color: t.dim },
  note: {
    marginTop: 6,
    marginHorizontal: 4,
    marginBottom: 4,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: size.radius,
    // On the menu's raised fill, a well is the card's grey.
    backgroundColor: t.card,
    fontFamily: font.chrome,
    fontSize: size.caption,
    lineHeight: scaled(16.5),
    color: t.dim,
  },
});
