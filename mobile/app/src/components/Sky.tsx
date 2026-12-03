// The sky a blackout draws — see components/Blackout: the planet's stars
// (components/Horizon) with no planet under them, made a place rather than a
// picture.
//
// It has depth: the stars sit at three distances, and the near ones slide
// further than the far ones as the phone tilts. It turns, slowly, round the
// middle of the screen, so it moves even when the phone lies still. And it
// answers a finger: a tap sends a ring of colour out across it, lighting each
// star it crosses and leaving an old tube's green afterglow behind it, and
// a swipe throws a shooting star the way of the swipe.
//
// The tilt and the turn move whole layers on the UI thread and draw nothing
// again. The ring and the shooting star are glyphs like the rest, drawn
// fifteen times a second, and only while one is in the sky. Under Reduce
// Motion there is none of it: the sky is flat and still, and no sensor is
// read.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import Animated, {
  Easing,
  SensorType,
  useAnimatedReaction,
  useAnimatedSensor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import { t, tint } from '../lib/theme';
import { CELL, FlatSky, FLICKER, hash, ROW, Row, runs, signature, star, useMotion, type Cell } from './Horizon';

/** How far each depth slides, far to near, when the phone is tilted all the
 * way. */
const SLIDE = [12, 30, 58];

/** One full turn of the sky. */
const TURN_MS = 480_000;

/** The pull of gravity along the screen, in m/s², that counts as tilted all
 * the way: about twenty degrees off how the phone was being held. */
const FULL_TILT = 3.3;

/** The share of the way the sky moves toward the tilt on each reading, and
 * the far smaller share by which "how the phone is held" follows it: a
 * phone kept at a new angle has its sky settle back to rest in a few
 * seconds. */
const EASE = 0.15;
const SETTLE = 0.004;

/** How often a ring or a shooting star is drawn again. */
const BEAT_MS = 1000 / 15;

/** A finger that moved less than this tapped; one that moved more than
 * `SWIPE` swiped. */
const TAP = 10;
const SWIPE = 24;

/** The ring: how fast it spreads, in points a second; how deep the band of
 * glyphs behind its leading edge is, and how much of that is the white
 * edge; how long until the band has thinned out; how long a star it crossed
 * stays a bright `*`, then a `+`; and how long the whole thing lasts, its
 * afterglow included. */
const RING_SPEED = 620;
const BAND = 64;
const EDGE = 4;
const RING_FADE = 1.6;
const FLARE = [0.5, 1.1];
const RING_MS = 2700;

/** The shooting star: the steps it takes a second and their length, how
 * many it runs for, the length of its tail, how long the flash under the
 * finger lasts, and how long until its last spark is out. */
const SHOT_RATE = 40;
const SHOT_STEP = 6.6;
const SHOT_RUN = 78;
const SHOT_TAIL = 18;
const FLASH = 0.4;
const SHOT_MS = 3400;

/** The inks after the three every field has: the ring's colours, in the
 * order a prism would lay them. */
const PRISM = 3;
const HUES = 5;

/** The inks after those: phosphor green, bright to faint, for the glow the
 * ring leaves behind it; and how long that glow takes to go dark. */
const GLOW = PRISM + HUES;
const AFTERGLOW = 0.9;

/** A ring where a finger tapped, or with `way` a shooting star thrown from
 * where it swiped. */
type Touch = { id: number; at: number; x: number; y: number; way: { x: number; y: number } | null };

/** A star's place in the sky: its cell in its layer, the cell of the screen
 * it would lie over with the sky at rest, how far it is from the layer's
 * middle, its depth and the colour it flares. */
type Star = { col: number; row: number; overCol: number; overRow: number; dx: number; dy: number; depth: number; hue: number };

/** The sky's layers: where they lie against the screen, their middle on
 * it, and their stars. */
type Chart = { left: number; top: number; width: number; height: number; midX: number; midY: number; stars: Star[] };

type Line = { row: number; line: [string, number | null][] };

/** The sky, filling the view it is given, in `ink`. */
export function StarField({ ink = t.text }: { ink?: string }) {
  return useReducedMotion() ? <FlatSky ink={ink} /> : <DeepSky ink={ink} />;
}

function DeepSky({ ink }: { ink: string }) {
  const { seconds, area, onLayout } = useMotion(true);
  const lean = useLean();
  const { turn, since } = useTurn();
  const { touches, now, responder } = useTouches();
  const inks = [
    ink,
    tint(ink, 0.62),
    tint(ink, 0.3),
    ...[t.unread, t.modified, t.brand, t.attention, t.merging],
    ...[t.running, tint(t.running, 0.62), tint(t.running, 0.3)],
  ];
  const sky = useMemo(() => (area.width > 0 ? chart(area.width, area.height) : null), [area]);

  const flicker = Math.floor(seconds / FLICKER);
  const rings = touches.filter((touch) => !touch.way);
  const angle = ((now - since) / TURN_MS) * 2 * Math.PI;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel="A starry sky"
      style={styles.field}
      onLayout={onLayout}
      {...responder}
    >
      {sky &&
        SLIDE.map((slide, depth) => (
          <Layer
            key={depth}
            sky={sky}
            lines={layer(sky, depth, flicker, rings, now, angle)}
            inks={inks}
            slide={slide}
            lean={lean}
            turn={turn}
          />
        ))}
      {touches.length > 0 && (
        <View style={styles.over} pointerEvents="none">
          {effects(area.width, area.height, touches, now).map(({ row, line }) => (
            <Row key={row} top={row * ROW} signature={signature(line)} line={line} inks={inks} />
          ))}
        </View>
      )}
    </View>
  );
}

/** One depth of the sky, moved by the tilt and the turn without drawing
 * anything again. */
function Layer({
  sky,
  lines,
  inks,
  slide,
  lean,
  turn,
}: {
  sky: Chart;
  lines: Line[];
  inks: string[];
  slide: number;
  lean: SharedValue<{ x: number; y: number }>;
  turn: SharedValue<number>;
}) {
  const moved = useAnimatedStyle(() => ({
    transform: [
      { translateX: -lean.get().x * slide },
      { translateY: -lean.get().y * slide },
      { rotate: `${turn.get()}deg` },
    ],
  }));
  return (
    <Animated.View
      style={[styles.layer, { left: sky.left, top: sky.top, width: sky.width, height: sky.height }, moved]}
      pointerEvents="none"
    >
      {lines.map(({ row, line }) => (
        <Row key={row} top={row * ROW} signature={signature(line)} line={line} inks={inks} />
      ))}
    </Animated.View>
  );
}

/** How far the phone leans from the way it is being held, -1 to 1 each way
 * across and down the screen. Zero where there is no motion sensor. */
function useLean(): SharedValue<{ x: number; y: number }> {
  const gravity = useAnimatedSensor(SensorType.GRAVITY);
  const rest = useSharedValue<{ x: number; y: number } | null>(null);
  const lean = useSharedValue({ x: 0, y: 0 });
  // Android reports the push back against gravity, iOS gravity itself.
  const sign = Platform.OS === 'android' ? -1 : 1;
  useAnimatedReaction(
    () => gravity.sensor.get(),
    (reading) => {
      // All zeros is no reading yet.
      if (reading.x === 0 && reading.y === 0 && reading.z === 0) return;
      const x = reading.x * sign;
      const y = reading.y * sign;
      const held = rest.get() ?? { x, y };
      rest.set({ x: held.x + (x - held.x) * SETTLE, y: held.y + (y - held.y) * SETTLE });
      const toX = Math.max(-1, Math.min(1, (x - held.x) / FULL_TILT));
      const toY = Math.max(-1, Math.min(1, (y - held.y) / FULL_TILT));
      const was = lean.get();
      lean.set({ x: was.x + (toX - was.x) * EASE, y: was.y + (toY - was.y) * EASE });
    },
  );
  return lean;
}

/** The sky's turn, in degrees, and the moment it began: what tells where a
 * star has got to without asking the UI thread. */
function useTurn(): { turn: SharedValue<number>; since: number } {
  const turn = useSharedValue(0);
  const [since] = useState(() => Date.now());
  useEffect(() => {
    turn.set(withRepeat(withTiming(360, { duration: TURN_MS, easing: Easing.linear }), -1));
  }, [turn]);
  return { turn, since };
}

/** The rings and shooting stars in the sky, the moment they were last drawn
 * at, and what the sky's view needs to hear a finger. The clock runs only
 * while there is one to draw. */
function useTouches() {
  const [touches, setTouches] = useState<Touch[]>([]);
  const [now, setNow] = useState(0);
  const down = useRef({ x: 0, y: 0 });
  const live = touches.length > 0;

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      const at = Date.now();
      setNow(at);
      setTouches((was) => {
        const left = was.filter((touch) => at - touch.at < (touch.way ? SHOT_MS : RING_MS));
        return left.length === was.length ? was : left;
      });
    }, BEAT_MS);
    return () => clearInterval(timer);
  }, [live]);

  const responder = {
    onStartShouldSetResponder: () => true,
    onResponderGrant: (event: GestureResponderEvent) => {
      down.current = { x: event.nativeEvent.locationX, y: event.nativeEvent.locationY };
    },
    onResponderRelease: (event: GestureResponderEvent) => {
      const { x, y } = down.current;
      const dx = event.nativeEvent.locationX - x;
      const dy = event.nativeEvent.locationY - y;
      const far = Math.hypot(dx, dy);
      if (far >= TAP && far <= SWIPE) return;
      const at = Date.now();
      const way = far < TAP ? null : { x: dx / far, y: dy / far };
      setNow(at);
      // A sky holds the last eight; a ninth lets the oldest go.
      setTouches((was) => [...was.slice(-7), { id: at % 100_000, at, x, y, way }]);
    },
  };
  return { touches, now, responder };
}

/** The layers for a screen: a square wide enough to turn and slide without
 * showing an edge, set so its cells lie over the screen's, with the stars
 * the planet's sky has in the same cells. */
function chart(width: number, height: number): Chart {
  const side = Math.hypot(width, height) + 2 * SLIDE[SLIDE.length - 1];
  const cols = Math.ceil(side / CELL);
  const rows = Math.ceil(side / ROW);
  const leftCols = Math.round((cols * CELL - width) / 2 / CELL);
  const topRows = Math.round((rows * ROW - height) / 2 / ROW);
  const stars: Star[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const overCol = col - leftCols;
      const overRow = row - topRows;
      const dx = col * CELL + CELL / 2 - (cols * CELL) / 2;
      const dy = row * ROW + ROW / 2 - (rows * ROW) / 2;
      // A star outside the circle never turns into view.
      if (Math.hypot(dx, dy) > side / 2 || !star(overCol, overRow, 0)) continue;
      const far = hash(overCol, overRow, 9);
      stars.push({
        col,
        row,
        overCol,
        overRow,
        dx,
        dy,
        depth: far < 0.55 ? 0 : far < 0.85 ? 1 : 2,
        hue: PRISM + Math.floor(hash(overCol, overRow, 17) * HUES),
      });
    }
  }
  const left = -leftCols * CELL;
  const top = -topRows * ROW;
  return { left, top, width: cols * CELL, height: rows * ROW, midX: left + (cols * CELL) / 2, midY: top + (rows * ROW) / 2, stars };
}

/** The rows of one depth that hold a star, each star twinkling as it does
 * under the planet, or flaring in its colour where a ring has just crossed
 * it. `angle` is how far the sky has turned. */
function layer(sky: Chart, depth: number, flicker: number, rings: Touch[], now: number, angle: number): Line[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const rows = new Map<number, Cell[]>();
  for (const one of sky.stars) {
    if (one.depth !== depth) continue;
    let cell = star(one.overCol, one.overRow, flicker);
    if (rings.length > 0) {
      const x = sky.midX + one.dx * cos - one.dy * sin;
      const y = sky.midY + one.dx * sin + one.dy * cos;
      let crossed = Infinity;
      for (const ring of rings) {
        const ago = (now - ring.at) / 1000 - Math.hypot(x - ring.x, y - ring.y) / RING_SPEED;
        if (ago >= 0 && ago < crossed) crossed = ago;
      }
      if (crossed < FLARE[0]) cell = ['*', one.hue];
      else if (crossed < FLARE[1]) cell = ['+', one.hue];
    }
    const cells = rows.get(one.row) ?? [];
    cells[one.col] = cell;
    rows.set(one.row, cells);
  }
  return [...rows].map(([row, cells]) => ({ row, line: runs(Array.from(cells, (cell) => cell ?? null)) }));
}

/** What the touches draw over the sky at `now`, as the rows that hold any
 * of it: each ring's band of glyphs, and each shooting star's flash, tail
 * and sparks. */
function effects(width: number, height: number, touches: Touch[], now: number): Line[] {
  const cols = Math.ceil(width / CELL);
  const count = Math.ceil(height / ROW);
  const beat = Math.floor(now / BEAT_MS);
  const rows = new Map<number, Cell[]>();
  const put = (col: number, row: number, cell: Cell) => {
    if (col < 0 || col >= cols || row < 0 || row >= count) return;
    const cells = rows.get(row) ?? [];
    cells[col] = cell;
    rows.set(row, cells);
  };
  const colAt = (x: number) => Math.round((x - CELL / 2) / CELL);
  const rowAt = (y: number) => Math.round((y - ROW / 2) / ROW);

  for (const touch of touches) {
    const age = (now - touch.at) / 1000;
    if (!touch.way) {
      // The ring: glyph dust in a band behind its leading edge, white at
      // the edge and through the prism behind it, thinning as it goes. And
      // behind the band its afterglow, as on an old tube: some of the dust
      // stays where it was drawn, cooling to phosphor green and going dark.
      const radius = age * RING_SPEED;
      const fade = Math.max(0, 1 - age / RING_FADE);
      const first = Math.max(0, Math.floor((touch.y - radius) / ROW));
      const last = Math.min(count - 1, Math.ceil((touch.y + radius) / ROW));
      for (let row = first; row <= last; row++) {
        const dy = row * ROW + ROW / 2 - touch.y;
        for (let col = 0; col < cols; col++) {
          const gap = radius - Math.hypot(col * CELL + CELL / 2 - touch.x, dy);
          if (gap < 0) continue;
          if (gap >= BAND) {
            const ago = (gap - BAND) / RING_SPEED;
            if (ago > AFTERGLOW || hash(col, row, touch.id + 3) > 0.5 * (1 - ago / AFTERGLOW)) continue;
            if (ago < 0.12) put(col, row, ['+', PRISM + HUES - 1]);
            else if (ago < 0.3) put(col, row, ['+', GLOW]);
            else put(col, row, ago < 0.6 ? ['.', GLOW + 1] : ['·', GLOW + 2]);
            continue;
          }
          const roll = hash(col, row, beat);
          if (roll > (0.3 + 0.6 * (1 - gap / BAND)) * (0.35 + 0.65 * fade)) continue;
          const hue = PRISM + Math.min(HUES - 1, Math.floor(((gap - EDGE) / (BAND - EDGE)) * HUES));
          if (gap < EDGE) put(col, row, [roll < 0.2 ? '@' : '#', 0]);
          else if (gap < 40) put(col, row, [roll < 0.25 ? '*' : '+', hue]);
          else put(col, row, [roll < 0.2 ? ':' : '.', hue]);
        }
      }
      continue;
    }

    const { way } = touch;
    const head = Math.floor(age * SHOT_RATE);
    // A step along its path, or one cell to the side of it.
    const at = (step: number, aside: number): [number, number] => [
      colAt(touch.x + way.x * step * SHOT_STEP - way.y * aside * CELL),
      rowAt(touch.y + way.y * step * SHOT_STEP + way.x * aside * ROW),
    ];
    // The flash under the finger.
    if (age < FLASH) {
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          const far = Math.hypot(dx * CELL, dy * ROW) / 34;
          if (far > 1 || hash(dx + 9, dy + 9, beat + touch.id) > (1 - far) * (1 - age / FLASH) * 1.4) continue;
          put(colAt(touch.x) + dx, rowAt(touch.y) + dy, [far < 0.35 ? '#' : '*', far < 0.6 ? 0 : 1]);
        }
      }
    }
    // Sparks left hanging where it has been.
    for (let step = Math.max(0, head - 60); step < Math.min(head - SHOT_TAIL, SHOT_RUN); step++) {
      if (hash(step, touch.id, 51) < 0.3 && hash(step, touch.id, beat >> 2) < 0.75) {
        put(...at(step, hash(step, touch.id, 53) < 0.5 ? -1 : 1), [head - step > 40 ? '·' : '.', 2]);
      }
    }
    // The tail, faintest first so the head is drawn last, two glyphs thick
    // behind the head.
    for (let back = SHOT_TAIL - 1; back >= 0; back--) {
      const step = head - back;
      if (step < 0 || step > SHOT_RUN) continue;
      if (back > 0 && back < 8) put(...at(step, 1), [back < 4 ? '*' : '+', 1]);
      const glyph = back === 0 ? '@' : back < 3 ? '#' : back < 7 ? '*' : back < 11 ? '+' : back < 15 ? '=' : '.';
      put(...at(step, 0), [glyph, back < 7 ? 0 : back < 13 ? 1 : 2]);
    }
  }
  return [...rows].map(([row, cells]) => ({ row, line: runs(Array.from(cells, (cell) => cell ?? null)) }));
}

const styles = StyleSheet.create({
  field: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  layer: { position: 'absolute' },
  over: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});
