// A pull request's Conversation while the desktop reads its page from
// GitHub: its two cards, as blocks where their words will be, on the page's
// own insets — the title and the facts under it, then who opened it over
// their description. The facts show as themselves when the desktop already
// knows where it stands.

import type { ReactNode } from 'react';
import { type DimensionValue, StyleSheet, View } from 'react-native';

import { Card, Pulse, skeleton, useSkeletonBeat } from './ui';
import { size, t } from '../lib/theme';

/** How wide each line of the description runs: two paragraphs. */
const WORDS: DimensionValue[][] = [
  ['96%', '100%', '91%', '64%'],
  ['94%', '78%'],
];

/** Where the description's lines start in the pulse, after the title, the
 * facts and who opened it. Worked out here rather than counted while
 * drawing, which the React Compiler can't follow. */
const FIRST_WORDS = WORDS.map((_, p) => 3 + WORDS.slice(0, p).reduce((lines, q) => lines + q.length, 0));

/** How wide each fact's words run, after its glyph. */
const FACTS = [64, 150, 70];

export function ConversationSkeleton({ facts }: { facts: ReactNode }) {
  const beat = useSkeletonBeat();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading the pull request" style={styles.page}>
      <Card style={styles.top}>
        <Pulse beat={beat} index={0}>
          <View style={[skeleton.bar, styles.title, { width: '88%' }]} />
          <View style={[skeleton.bar, styles.title, { width: '52%' }]} />
        </Pulse>
        {facts ?? (
          <Pulse beat={beat} index={1} style={styles.facts}>
            {FACTS.map((width, at) => (
              <View key={at} style={styles.fact}>
                <View style={styles.glyph} />
                <View style={[skeleton.bar, skeleton.detail, { width }]} />
              </View>
            ))}
          </Pulse>
        )}
      </Card>
      <Card>
        <Pulse beat={beat} index={2} style={styles.opener}>
          <View style={styles.badge} />
          <View style={[skeleton.bar, skeleton.name, { width: 84 }]} />
          <View style={[skeleton.bar, skeleton.detail, { width: 96 }]} />
        </Pulse>
        <View style={styles.description}>
          {WORDS.map((lines, p) => (
            <View key={p}>
              {lines.map((width, at) => (
                <Pulse key={at} beat={beat} index={FIRST_WORDS[p] + at}>
                  <View style={[skeleton.bar, styles.line, { width }]} />
                </Pulse>
              ))}
            </View>
          ))}
        </View>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  // The page's own gaps and the cards' insets, as the Conversation has them.
  page: { gap: 14 },
  top: { paddingVertical: 14, paddingHorizontal: 16, gap: 10 },
  // A 19 pt title's 25 pt lines.
  title: { height: 14, marginVertical: 5.5 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6 },
  fact: { minHeight: 20, flexDirection: 'row', alignItems: 'center', gap: 6 },
  glyph: { width: 14, height: 14, borderRadius: 7, backgroundColor: t.selection },
  // Who opened it, on the raised fill under the card's edge.
  opener: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: t.sunken,
    borderBottomWidth: 1,
    borderBottomColor: t.rule,
  },
  badge: { width: 22, height: 22, borderRadius: size.radiusSm, backgroundColor: t.selection },
  description: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16, gap: 12 },
  // The description's 15.5 pt prose on its 24 pt lines.
  line: { height: 11, marginVertical: 6.5 },
});
