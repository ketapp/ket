// The ways a pull request can be merged, as the merge menu offers them, and
// the one this phone remembers for a repository when asked to: the merge
// button then merges that way at one press. Remembered by repository, since
// each allows its own ways, and kept on the phone (lib/store.ts), read once.

import { PullRequestMergeMethod, type PullRequestSummary } from '@ket/remote';
import { useSyncExternalStore } from 'react';

import { mergeMethods } from './checks';
import { getMergeWays, saveMergeWays } from './store';

export type Way = 'merge' | 'squash' | 'rebase';

export interface MergeWay {
  way: Way;
  method: PullRequestMergeMethod;
  label: string;
  detail: string;
}

/** The ways `pr` can be merged, those its repository allows, in GitHub's
 * order. */
export function mergeWays(pr: PullRequestSummary): MergeWay[] {
  const base = pr.base || 'its base';
  return mergeMethods(pr).map(({ method }): MergeWay => {
    if (method === PullRequestMergeMethod.SQUASH) {
      return { way: 'squash', method, label: 'Squash and merge', detail: `One commit on ${base}` };
    }
    if (method === PullRequestMergeMethod.REBASE) {
      return { way: 'rebase', method, label: 'Rebase and merge', detail: `Every commit, replayed onto ${base}` };
    }
    return { way: 'merge', method, label: 'Merge commit', detail: 'Keeps every commit, adds a merge commit' };
  });
}

/** The repository a pull request is in, from its address: `owner/name` to
 * remember it by, and its name to say. */
export function repositoryOf(url: string): { key: string; name: string } | null {
  const found = /github\.com\/([^/]+)\/([^/]+)\/pull\//.exec(url);
  return found ? { key: `${found[1]}/${found[2]}`.toLowerCase(), name: found[2] } : null;
}

let held: Record<string, Way> = {};
let reading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  reading ??= Promise.resolve()
    .then(() => getMergeWays())
    .then((ways) => {
      held = ways as Record<string, Way>;
    })
    .catch(() => {})
    .then(() => listeners.forEach((l) => l()));
  return () => {
    listeners.delete(listener);
  };
}

/** The way remembered for `repo`, if any, and remembering one or, given
 * `null`, forgetting it. */
export function useRememberedWay(repo: string | null): [Way | null, (way: Way | null) => void] {
  const ways = useSyncExternalStore(subscribe, () => held);
  const remember = (way: Way | null) => {
    if (!repo || (ways[repo] ?? null) === way) return;
    const next = { ...held };
    if (way) next[repo] = way;
    else delete next[repo];
    held = next;
    listeners.forEach((l) => l());
    void saveMergeWays(next).catch(() => {});
  };
  return [repo ? (ways[repo] ?? null) : null, remember];
}
