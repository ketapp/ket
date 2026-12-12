// What a worktree has changed since its base: how many lines, split as
// GitHub draws it, and each file, which opens its diff. The worktree's own
// screen shows it, and so does its pull request's, where a file reviewers
// have left threads on says how many are still open. While it is asked
// for, its totals and a few files stand as blocks.

import { type Changes, FileChange_Status } from '@ket/remote';
import type { ReactNode } from 'react';
import { type DimensionValue, StyleSheet, Text, View } from 'react-native';

import { font, scaled, size, t } from '../lib/theme';
import { Comment } from './icons';
import { Card, Heading, Prose, Pulse, ROW_INSET, Row, skeleton, useSkeletonBeat } from './ui';
import { short } from './WorktreeRow';

export function ChangesCard({
  title,
  base,
  changes,
  ahead,
  figures,
  marks,
  onOpen,
  children,
}: {
  /** The card's heading, when not what changed since the base: a pull
   * request's own diff is "Changes in #12". */
  title?: string;
  /** The branch the changes are since; empty for a repository's own checkout. */
  base: string;
  /** What changed, or `null` while the desktop is still being asked: blocks
   * where the files will be, unless `children` says why not. */
  changes: Changes | null;
  /** Commits ahead of the base: with no file changed, whether anything is. */
  ahead: number;
  /** The quiet line under the totals: "3 commits ahead of main". */
  figures: string;
  /** Review threads still open on each file, by its path: a mark on its row. */
  marks?: Map<string, number>;
  onOpen: (path: string) => void;
  /** What the screen has to say about the changes, over the files: why a
   * merge was refused. */
  children?: ReactNode;
}) {
  const files = changes?.files ?? [];
  // The lines are the listed files' own: the worktree's figures count only
  // what is uncommitted, and the list is everything since the base.
  const added = files.reduce((n, file) => n + file.added, 0);
  const removed = files.reduce((n, file) => n + file.removed, 0);
  const clean = changes !== null && files.length === 0 && ahead === 0;

  return (
    <Card style={styles.list}>
      <Heading count={changes ? files.length : undefined}>{title ?? (base ? `Changes since ${base}` : 'Changes')}</Heading>
      {changes && !clean && base ? (
        <>
          <View style={styles.sum} accessible accessibilityLabel={`${added} lines added, ${removed} removed`}>
            <Text style={[styles.sumLines, { color: t.added }]}>+{added}</Text>
            <Text style={[styles.sumLines, { color: t.removed }]}>−{removed}</Text>
            <Blocks added={added} removed={removed} count={10} big />
          </View>
          <Text style={styles.figures}>{figures}</Text>
        </>
      ) : null}
      {changes?.error ? <Prose style={styles.note}>{changes.error}</Prose> : null}
      {children}
      {changes === null && !children ? <FilesSkeleton totals={base !== ''} /> : null}
      {clean ? <Prose style={styles.note}>{base ? `Nothing changed since ${base}.` : 'Nothing changed.'}</Prose> : null}
      {files.map((file) => {
        const threads = marks?.get(file.path) ?? 0;
        return (
          <Row
            key={file.path}
            small
            title={file.path.split('/').pop() ?? file.path}
            detail={file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : undefined}
            meta={
              <View style={styles.fileLines}>
                {threads > 0 ? (
                  <View
                    style={styles.threads}
                    accessible
                    accessibilityLabel={threads === 1 ? '1 thread still open' : `${threads} threads still open`}
                  >
                    <Comment size={14} color={t.attention} />
                    <Text style={styles.threadsText}>{threads}</Text>
                  </View>
                ) : null}
                {file.binary ? (
                  <Text style={styles.fileWord}>binary</Text>
                ) : (
                  <>
                    <Text style={styles.fileTotal} accessibilityLabel={`${file.added} lines added, ${file.removed} removed`}>
                      {short(file.added + file.removed)}
                    </Text>
                    <Blocks added={file.added} removed={file.removed} count={5} />
                  </>
                )}
                {file.status === FileChange_Status.ADDED ? <Text style={styles.fileWord}>new</Text> : null}
                {file.status === FileChange_Status.DELETED ? <Text style={styles.fileWord}>gone</Text> : null}
              </View>
            }
            chevron
            onPress={() => onOpen(file.path)}
          />
        );
      })}
    </Card>
  );
}

/** How wide each file's name and its folder run while the files are read. */
const FILES: { name: DimensionValue; folder: DimensionValue }[] = [
  { name: '38%', folder: '62%' },
  { name: '52%', folder: '44%' },
  { name: '30%', folder: '56%' },
  { name: '46%', folder: '70%' },
];
const SQUARES = [0, 1, 2, 3, 4];

/** The card while its changes are read: the totals, where it has a base to
 * count from, then a few files, each a name over its folder and its squares. */
function FilesSkeleton({ totals }: { totals: boolean }) {
  const beat = useSkeletonBeat();
  const first = totals ? 2 : 0;
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading the changes" style={styles.skeleton}>
      {totals ? (
        <>
          <Pulse beat={beat} index={0} style={styles.sum}>
            <View style={[skeleton.bar, styles.sumBar]} />
          </Pulse>
          <Pulse beat={beat} index={1} style={styles.figuresBar}>
            <View style={[skeleton.bar, skeleton.detail, { width: 150 }]} />
          </Pulse>
        </>
      ) : null}
      {FILES.map((file, at) => (
        <Pulse key={at} beat={beat} index={first + at} style={styles.fileSkeleton}>
          <View style={styles.fileText}>
            <View style={[skeleton.bar, skeleton.name, { width: file.name }]} />
            <View style={[skeleton.bar, skeleton.detail, { width: file.folder }]} />
          </View>
          <View style={styles.blocks}>
            {SQUARES.map((square) => (
              <View key={square} style={[styles.block, styles.blockBlank]} />
            ))}
          </View>
        </Pulse>
      ))}
    </View>
  );
}

/** How a change is split, as GitHub draws it: `count` square blocks shared
 * out between the lines added and the lines removed, green then red, grey
 * for the rest. Under `count` lines, each block is one line. */
function Blocks({ added, removed, count, big }: { added: number; removed: number; count: number; big?: boolean }) {
  const total = added + removed;
  let green = added;
  let red = removed;
  if (total >= count) {
    green = Math.round((added / total) * count);
    // Each side with lines keeps a block of its own.
    if (added > 0 && green === 0) green = 1;
    if (removed > 0 && green === count) green = count - 1;
    red = count - green;
  }
  return (
    <View style={[styles.blocks, big && styles.blocksBig]}>
      {Array.from({ length: count }, (_, at) => (
        <View
          key={at}
          style={[
            styles.block,
            big && styles.blockBig,
            { backgroundColor: at < green ? t.added : at < green + red ? t.removed : t.selection },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: 8, gap: 2 },
  // Under the heading, on its left edge: the lines, and the commits ahead.
  sum: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingTop: 2, paddingBottom: 4 },
  sumLines: { fontFamily: font.chromeSemibold, fontSize: size.value },
  figures: { fontFamily: font.chrome, fontSize: size.detail, color: t.faint, paddingHorizontal: 6, paddingBottom: 6 },
  // Squares, corners and all: a rounded one read as a dot.
  blocks: { flexDirection: 'row', gap: 2 },
  blocksBig: { gap: 2.5, marginLeft: 4 },
  block: { width: 7, height: 7 },
  blockBig: { width: 9, height: 9 },
  note: { padding: 8 },
  fileLines: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 8 },
  fileTotal: { fontFamily: font.chrome, fontSize: scaled(12), color: t.faint, minWidth: 20, textAlign: 'right', fontVariant: ['tabular-nums'] },
  fileWord: { fontFamily: font.chrome, fontSize: scaled(12), color: t.dim },
  threads: { flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: 4 },
  skeleton: { gap: 2 },
  sumBar: { width: 120, height: 12, marginVertical: 4 },
  figuresBar: { paddingHorizontal: 6, paddingTop: 4, paddingBottom: 8 },
  // A small row's height and insets.
  fileSkeleton: { minHeight: size.rowSm, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: ROW_INSET },
  fileText: { flex: 1, minWidth: 0, gap: 7 },
  blockBlank: { backgroundColor: t.selection },
  threadsText: { fontFamily: font.chrome, fontSize: scaled(12), color: t.attention, fontVariant: ['tabular-nums'] },
});
