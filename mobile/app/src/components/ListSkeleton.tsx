// The worktree list while it fills, and its PRs filter while GitHub is asked:
// two projects' headings on the desk, each
// over a ruled card of a few rows, drawn as blocks where the badge, the tile,
// the name and the line under it will be, on the list's own insets so
// nothing moves when the real rows land. A slow pulse runs down the rows, top to bottom; under
// Reduce Motion they hold still.

import { type DimensionValue, StyleSheet, View } from 'react-native';

import { Pulse, ROW_INSET, RuledCard, TILE, TILE_GAP, skeleton, useSkeletonBeat } from './ui';
import { size, t } from '../lib/theme';

/** Each project's rows: how wide the name and the line under it run. */
const PROJECTS: { name: number; rows: { title: DimensionValue; detail: DimensionValue }[] }[] = [
  {
    name: 92,
    rows: [
      { title: '44%', detail: '74%' },
      { title: '58%', detail: '62%' },
      { title: '36%', detail: '80%' },
    ],
  },
  {
    name: 70,
    rows: [
      { title: '52%', detail: '68%' },
      { title: '40%', detail: '58%' },
    ],
  },
];

/** Where each project's lines start in the pulse, its own and then its
 * rows'. Worked out here rather than counted while drawing, which the React
 * Compiler can't follow. */
const FIRST_LINE = PROJECTS.map((_, p) => PROJECTS.slice(0, p).reduce((lines, q) => lines + 1 + q.rows.length, 0));

export function ListSkeleton({ label = 'Loading worktrees' }: { label?: string }) {
  const beat = useSkeletonBeat();

  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.list}>
      {PROJECTS.map((project, p) => (
        <View key={p}>
          <Pulse beat={beat} index={FIRST_LINE[p]} style={styles.project}>
            <View style={styles.badge} />
            <View style={[skeleton.bar, skeleton.name, { width: project.name }]} />
          </Pulse>
          <RuledCard style={styles.card}>
            {project.rows.map((row, r) => (
              <Pulse key={r} beat={beat} index={FIRST_LINE[p] + 1 + r} style={styles.row}>
                <View style={styles.tile} />
                <View style={styles.text}>
                  <View style={[skeleton.bar, skeleton.name, { width: row.title }]} />
                  <View style={[skeleton.bar, skeleton.detail, { width: row.detail }]} />
                </View>
              </Pulse>
            ))}
          </RuledCard>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Each project 18 under the one above, as the list spaces them.
  list: { gap: 18 },
  // The project heading's: 56 tall on the desk, in 4 from the card's edge.
  project: { height: 40, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4 },
  badge: { width: 20, height: 20, borderRadius: size.radiusSm, backgroundColor: t.selection },
  card: { marginTop: 6 },
  // A ruled row's: its height, insets and columns.
  row: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: TILE_GAP,
    paddingVertical: 9,
    paddingHorizontal: ROW_INSET,
  },
  tile: { width: TILE, height: TILE, borderRadius: size.radius, backgroundColor: t.selection },
  text: { flex: 1, minWidth: 0, gap: 8 },
});
