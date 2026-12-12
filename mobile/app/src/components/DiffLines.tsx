// A unified diff's lines, as the phone draws them: each numbered in the old
// file and the new, added in green and taken out in red, a hunk's header
// where it starts. The diff screen is made of them, and a pull request's
// thread shows the few it was written on.

import { Pressable, StyleSheet, Text, View } from 'react-native';

import { font, scaled, size, t, tint } from '../lib/theme';
import { surface } from './ui/surface';

/** A line of code: as the diff has it, as it is drawn, its number in the old
 * file and the new — a line added has no old one, a line taken out no new
 * one — and which hunk it is in. */
export type Code = {
  kind: 'add' | 'remove' | 'same';
  text: string;
  shown: string;
  old: number | null;
  now: number | null;
  hunk: number;
};
export type Line = Code | { kind: 'hunk'; text: string; hunk: number };

/** One line of a diff, or a hunk's header. `onPress` makes it a line that can
 * be picked, and `picked` draws it so. */
export function DiffLine({ line, picked, onPress }: { line: Line; picked?: boolean; onPress?: () => void }) {
  if (line.kind === 'hunk') {
    return (
      <View style={styles.hunk}>
        <Text style={styles.hunkText} numberOfLines={1}>
          {line.text}
        </Text>
      </View>
    );
  }
  const color = line.kind === 'add' ? t.added : line.kind === 'remove' ? t.removed : undefined;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityState={onPress ? { selected: picked } : undefined}
      style={[styles.line, color ? { backgroundColor: tint(color, 0.1) } : null, picked && styles.picked]}
    >
      <Text style={[styles.number, color ? { color } : null]}>{line.now ?? line.old}</Text>
      <Text style={[styles.sign, color ? { color } : null]}>
        {line.kind === 'add' ? '+' : line.kind === 'remove' ? '−' : ' '}
      </Text>
      <Text style={styles.text}>{line.shown || ' '}</Text>
    </Pressable>
  );
}

/** A unified diff as lines to draw: the file's headers dropped, each hunk
 * marked where it starts, each line numbered in the old file and the new. */
export function parseDiff(diff: string): Line[] {
  const lines: Line[] = [];
  let old = 0;
  let now = 0;
  let hunks = 0;
  let inHunk = false;
  for (const raw of diff.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(raw);
    if (hunk) {
      old = Number(hunk[1]);
      now = Number(hunk[2]);
      hunks += 1;
      inHunk = true;
      lines.push({ kind: 'hunk', text: hunk[3] ? `Line ${now} · ${hunk[3]}` : `Line ${now}`, hunk: hunks });
      continue;
    }
    if (!inHunk || raw.startsWith('\\')) continue;
    if (raw.startsWith('diff --git')) {
      inHunk = false;
      continue;
    }
    const text = raw.slice(1);
    const shown = text.replace(/\t/g, '  ');
    if (raw.startsWith('+')) lines.push({ kind: 'add', text, shown, old: null, now: now++, hunk: hunks });
    else if (raw.startsWith('-')) lines.push({ kind: 'remove', text, shown, old: old++, now: null, hunk: hunks });
    else if (raw.startsWith(' ')) lines.push({ kind: 'same', text, shown, old: old++, now: now++, hunk: hunks });
  }
  return lines;
}

const styles = StyleSheet.create({
  hunk: {
    marginTop: 10,
    paddingHorizontal: size.gutter + 4,
    paddingVertical: 6,
    ...surface.well,
  },
  hunkText: { fontFamily: font.chrome, fontSize: size.caption, color: t.dim },
  line: { flexDirection: 'row', paddingHorizontal: 6 },
  picked: { backgroundColor: t.selection },
  number: {
    width: 36,
    textAlign: 'right',
    fontFamily: font.code,
    fontSize: scaled(11),
    lineHeight: scaled(18),
    color: t.faint,
  },
  sign: { width: 16, textAlign: 'center', fontFamily: font.code, fontSize: scaled(12), lineHeight: scaled(18), color: t.faint },
  text: { flex: 1, minWidth: 0, fontFamily: font.code, fontSize: scaled(12), lineHeight: scaled(18), color: t.text },
});
