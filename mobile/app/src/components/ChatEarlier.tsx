// The top of a chat the desktop has sent only the recent end of (1.49):
// skeleton rows, a message of yours and the agent's reply, where what came
// before is on its way, and Try again where it couldn't be read. Once the
// session's first message is in, the chat's start time takes their place
// (ChatStart).

import { StyleSheet, View } from 'react-native';

import { Pill, Prose, Pulse, useSkeletonBeat } from './ui';
import { size, t } from '../lib/theme';

/** The agent's reply, as three lines of it. */
const LINES = ['94%', '86%', '52%'] as const;

/** Earlier messages on their way. */
export function EarlierSkeleton() {
  const beat = useSkeletonBeat();
  return (
    <View style={styles.rows} accessible accessibilityRole="progressbar" accessibilityLabel="Loading earlier messages">
      <Pulse beat={beat} index={0} style={styles.you} />
      <View style={styles.agent}>
        <Pulse beat={beat} index={1} style={styles.mark} />
        <View style={styles.lines}>
          {LINES.map((width, at) => (
            <Pulse key={width} beat={beat} index={at + 1} style={[styles.line, { width }]} />
          ))}
        </View>
      </View>
    </View>
  );
}

/** Earlier messages the desktop couldn't send, and a way to ask again. */
export function EarlierFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <View style={styles.failed}>
      <Prose style={styles.failedText}>Couldn&apos;t load earlier messages.</Prose>
      <Pill title="Try again" onPress={onRetry} />
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: 12, paddingBottom: 12 },
  // A message of yours: the bubble's shape, on the well's fill.
  you: { alignSelf: 'flex-end', width: 210, height: 38, borderRadius: 18, borderBottomRightRadius: 6, backgroundColor: t.sunken },
  agent: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  mark: { width: 16, height: 16, borderRadius: 8, marginTop: 3, backgroundColor: t.sunken },
  lines: { flex: 1, gap: 11, paddingTop: 6 },
  line: { height: 10, borderRadius: 5, backgroundColor: t.sunken },
  failed: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingBottom: 12 },
  failedText: { fontSize: size.detail, lineHeight: 17, color: t.dim },
});
