// A pull request's diff as GitHub has it (desktop 1.44), read once and kept
// a while, so its Changes tab and the diff of each file it lists share one
// read: the files it changes, with the lines each adds and removes, and each
// file's own part of the diff, which the diff screen draws.

import { type Changes, ChangesSchema, FileChangeSchema, FileChange_Status, create } from '@ket/remote';

import type { HostConnection } from './connection';

/** How long a read is taken as it stands before it is read again. */
const KEPT_MS = 60_000;

/** A pull request's diff, file by file. */
export type PullRequestFiles = {
  /** As the worktree's Changes are, for the same card. */
  changes: Changes;
  /** Each file's own part of the diff, by its path. */
  parts: Map<string, string>;
  /** Too long to carry whole: cut at a file's end. */
  cut: boolean;
};

const kept = new Map<string, { at: number; read: Promise<PullRequestFiles> }>();

/** Pull request `number`'s files — of `repo`, another of the project's
 * owner's, when named — from a read in the last minute unless `fresh`. A
 * read that fails is not kept. */
export function pullRequestFiles(
  conn: HostConnection,
  projectId: string,
  number: bigint,
  repo = '',
  fresh = false,
): Promise<PullRequestFiles> {
  const key = `${conn.id}:${projectId}:${repo}:${number.toString()}`;
  const known = kept.get(key);
  if (known && !fresh && Date.now() - known.at < KEPT_MS) return known.read;
  const read = conn.pullRequestDiff(projectId, number, repo).then((diff) => ({ ...splitDiff(diff.text), cut: diff.cut }));
  kept.set(key, { at: Date.now(), read });
  read.catch(() => {
    if (kept.get(key)?.read === read) kept.delete(key);
  });
  return read;
}

/** A unified diff of many files, split at each file's `diff --git` line. */
export function splitDiff(text: string): Omit<PullRequestFiles, 'cut'> {
  const files: Changes['files'] = [];
  const parts = new Map<string, string>();
  const starts = [...text.matchAll(/^diff --git /gm)].map((found) => found.index);
  starts.forEach((start, at) => {
    const part = text.slice(start, starts[at + 1] ?? text.length);
    const lines = part.split('\n');
    // `+++ b/path` names it, or `--- a/path` for one taken out; the header's
    // own `a/… b/…` only where neither is written (a binary file, a rename).
    const after = lines.find((line) => line.startsWith('+++ '))?.slice(4);
    const before = lines.find((line) => line.startsWith('--- '))?.slice(4);
    const header = /^diff --git a\/(.*) b\/(.*)$/.exec(lines[0] ?? '');
    const path =
      after && after !== '/dev/null'
        ? after.replace(/^b\//, '')
        : before && before !== '/dev/null'
          ? before.replace(/^a\//, '')
          : (header?.[2] ?? '');
    if (!path) return;
    let added = 0;
    let removed = 0;
    let inHunk = false;
    for (const line of lines) {
      if (line.startsWith('@@')) inHunk = true;
      else if (inHunk && line.startsWith('+')) added += 1;
      else if (inHunk && line.startsWith('-')) removed += 1;
    }
    const status = lines.some((line) => line.startsWith('new file mode'))
      ? FileChange_Status.ADDED
      : lines.some((line) => line.startsWith('deleted file mode'))
        ? FileChange_Status.DELETED
        : FileChange_Status.MODIFIED;
    const binary = lines.some((line) => line.startsWith('Binary files '));
    files.push(create(FileChangeSchema, { path, added, removed, status, binary }));
    parts.set(path, part);
  });
  return { changes: create(ChangesSchema, { files }), parts };
}
