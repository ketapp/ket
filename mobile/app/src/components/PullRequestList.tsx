// The Worktrees list's PRs filter (desktop 1.44): the pull requests open in
// the projects the list shows, whether or not a worktree has their branch.
// The desktop reads them from GitHub when the filter is picked, as each
// project's own account, and they are never in the snapshot, so a phone not
// looking costs nothing. Open lists them all; Opened by me those the account
// opened; Closed (desktop 1.46) those it opened that were merged or closed in
// the last 30 days. A row opens the pull request's own screen: its worktree's, with its
// actions, when one has its branch, else one that only reads.

import {
  CheckSummary_State,
  type ProjectSummary,
  type PullRequestList,
  type PullRequestRow,
  PullRequestSummary_Review,
  PullRequestSummary_State,
} from '@ket/remote';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Check, Close, Loader, Merge, PullRequestGlyph } from './icons';
import { ListSkeleton } from './ListSkeleton';
import { ProjectHeading, Prose, Row, RuledCard, Segmented } from './ui';
import { projectColor } from '../lib/activity';
import { checksState, checksSummary } from '../lib/checks';
import { type HostConnection, endedKey } from '../lib/connection';
import { ago } from '../lib/pull-request';
import { reasonOf, sentence } from '../lib/text';
import { font, scaled, size, t } from '../lib/theme';
import { useNow } from '../lib/usage';

type Which = 'open' | 'mine' | 'closed';

/** A row with no number, which GitHub never sends. */
const NO_NUMBER = 0n;

/** What the list draws for the PRs filter. */
export type PullRequestListed = {
  /** The Open and Opened by me track, with whose "me" it is. */
  head: ReactNode;
  /** Each project's heading and card, as the scroll view's own children. */
  rows: ReactNode[];
  /** Which of `rows` are headings, to pin. */
  pinned: number[];
  /** How many are listed, once read. */
  count: number | undefined;
  /** Read again from GitHub, for pulling the list down. */
  refresh: () => void;
  refreshing: boolean;
};

export function usePullRequestList({
  conn,
  projects,
  on,
  closable,
  acted,
  ended,
  open,
}: {
  conn: HostConnection | null;
  /** The projects the list shows, in its order. */
  projects: ProjectSummary[];
  /** The filter is picked and the list is in view: read. */
  on: boolean;
  /** The desktop lists closed ones too: 1.46. */
  closable: boolean;
  /** See `ConnectionState.pullRequestsActed`. */
  acted: number;
  /** See `ConnectionState.pullRequestsEnded`. */
  ended: ReadonlyMap<string, PullRequestSummary_State>;
  open: (href: string) => void;
}): PullRequestListed {
  const now = useNow();
  const [picked, setWhich] = useState<Which>('mine');
  // Closed, picked on a desktop that has it, stands as Opened by me on one
  // that has not.
  const which: Which = picked === 'closed' && !closable ? 'mine' : picked;
  const [list, setList] = useState<PullRequestList | null>(null);
  const [why, setWhy] = useState('');
  // Bumped by a pull down, whose read alone goes past the desktop's
  // half-minute keep: the reads after it take the desktop's again.
  const [asked, setAsked] = useState(0);
  const fresh = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const ids = projects.map((project) => project.id).filter((id) => id !== '');
  const idsKey = ids.join('\n');
  // Read again each minute in view, and once a pull request changes from
  // here: one merged, by an agent or on GitHub, is listed so.
  const minute = Math.floor(now / 60_000);

  useEffect(() => {
    if (!conn || !on || !idsKey) return;
    let stopped = false;
    const again = fresh.current;
    fresh.current = false;
    conn
      .pullRequests(idsKey.split('\n'), which !== 'open', again, which === 'closed')
      .then((read) => {
        if (stopped) return;
        setList(read);
        setWhy('');
      })
      .catch((e: unknown) => {
        if (!stopped) setWhy(reasonOf(e));
      })
      .finally(() => {
        if (!stopped) setRefreshing(false);
      });
    return () => {
      stopped = true;
    };
  }, [conn, on, idsKey, which, asked, acted, minute]);

  // Only a read of what is asked for now: switching filters shows the
  // other's last read, or nothing, while it is read.
  const mine = which !== 'open';
  const closedAsked = which === 'closed';
  const shown =
    list && list.mine === mine && list.closed === closedAsked
      ? list
      : (conn?.pullRequestsKept(ids, mine, closedAsked) ?? null);
  const sections = shown?.projects.filter((section) => !section.notOnGithub) ?? [];
  const logins = [...new Set(sections.map((section) => section.login).filter(Boolean))];
  const count = shown ? sections.reduce((n, section) => n + section.rows.length, 0) : undefined;

  const head = (
    <View style={styles.head}>
      <Segmented<Which>
        segments={[
          { key: 'open', label: 'Open' },
          { key: 'mine', label: 'Opened by me' },
          ...(closable ? [{ key: 'closed' as const, label: 'Closed' }] : []),
        ]}
        value={which}
        onChange={setWhich}
      />
      {logins.length === 1 ? (
        <Text style={styles.as} numberOfLines={1}>
          as {logins[0]}
        </Text>
      ) : null}
    </View>
  );

  const rows: ReactNode[] = [];
  const pinned: number[] = [];
  for (const section of sections) {
    const project = projects.find((p) => p.id === section.projectId);
    if (!project || (section.rows.length === 0 && !section.error)) continue;
    pinned.push(rows.length);
    rows.push(
      <View key={`${section.projectId}:head`} style={[styles.headGround, rows.length > 0 ? styles.section : null]}>
        <ProjectHeading
          name={project.name || 'Elsewhere'}
          color={projectColor(project)}
          icon={project.icon}
          detail={logins.length > 1 && section.login ? `as ${section.login}` : undefined}
        />
      </View>,
    );
    rows.push(
      <RuledCard key={section.projectId} style={styles.cardGap}>
        {section.error ? <Prose style={styles.note}>{sentence(section.error)}</Prose> : null}
        {section.rows.map((row) => (
          <PullRequestListRow
            key={pullRequestKey(row)}
            row={endedHere(row, section.projectId, ended)}
            now={now}
            ruled
            onPress={() => open(pullRequestHref(conn?.id ?? '', section.projectId, row))}
          />
        ))}
      </RuledCard>,
    );
    if (section.partial) {
      rows.push(
        <Prose key={`${section.projectId}:more`} style={styles.more}>
          The 100 most lately changed. The rest are on GitHub.
        </Prose>,
      );
    }
  }
  if (why) {
    rows.push(
      <Prose key="why" color={t.failed} style={styles.note}>
        {sentence(why)}
      </Prose>,
    );
  } else if (on && !idsKey) {
    rows.push(
      <Prose key="nothing" style={styles.note}>
        No projects to list. Hidden ones are left out.
      </Prose>,
    );
  } else if (!shown && on) {
    rows.push(<ListSkeleton key="reading" label="Loading pull requests" />);
  } else if (shown && count === 0 && !sections.some((section) => section.error)) {
    rows.push(
      <Prose key="none" style={styles.note}>
        {which === 'closed'
          ? 'None you opened closed in the last 30 days.'
          : which === 'mine'
            ? 'You have no pull requests open.'
            : 'No pull requests are open.'}
      </Prose>,
    );
  }

  return {
    head,
    rows,
    pinned,
    count,
    refresh: () => {
      // Nothing to read, and nothing to stop the spinner.
      if (!conn || !idsKey) return;
      fresh.current = true;
      setRefreshing(true);
      setAsked((n) => n + 1);
    },
    refreshing,
  };
}

/** Where a listed pull request opens: its worktree's screen, with the
 * worktree's actions, when one has its branch, else its own by number. */
export function pullRequestHref(hostId: string, projectId: string, row: PullRequestRow): string {
  const number = row.summary?.number ?? NO_NUMBER;
  const repo = row.repo ? `?repo=${encodeURIComponent(row.repo)}` : '';
  return row.worktreeId
    ? `/pr/${hostId}/${encodeURIComponent(row.worktreeId)}`
    : `/pr/${hostId}/${encodeURIComponent(projectId)}/${number.toString()}${repo}`;
}

/** `row`, of `projectId`'s, as this phone saw it end — merged from here —
 * while what was read of it still has it open. */
export function endedHere(
  row: PullRequestRow,
  projectId: string,
  ended: ReadonlyMap<string, PullRequestSummary_State>,
): PullRequestRow {
  const pr = row.summary;
  if (!pr || pr.state !== PullRequestSummary_State.OPEN) return row;
  const state = ended.get(endedKey(projectId, row.repo, pr.number));
  return state === undefined ? row : { ...row, summary: { ...pr, state } };
}

/** A row's key among its project's: its number, in the repository it is
 * in, as two repositories' numbers can meet. */
export function pullRequestKey(row: PullRequestRow): string {
  return `${row.repo}#${(row.summary?.number ?? NO_NUMBER).toString()}`;
}

/** One listed pull request: how its checks stand, its title, then its number
 * leading where it stands and when it last moved. Ruled in the PRs filter's
 * cards; a plain row with a chevron in a card of others. */
export function PullRequestListRow({
  row,
  now,
  ruled,
  onPress,
}: {
  row: PullRequestRow;
  now: number;
  ruled?: boolean;
  onPress: () => void;
}) {
  const standing = standingOf(row);
  const number = (row.summary?.number ?? NO_NUMBER).toString();
  return (
    <Row
      ruled={ruled}
      chevron={!ruled}
      mark={markOf(row)}
      title={row.title || `#${number}`}
      lead={{ word: row.repo ? `${row.repo.slice(row.repo.indexOf('/') + 1)} #${number}` : `#${number}`, color: t.dim }}
      detail={[standing.word, ago(Number(row.endedMs || row.updatedMs), now)].filter(Boolean).join(' · ')}
      detailColor={standing.color}
      onPress={onPress}
    />
  );
}

/** What a row says of where it stands, led by what most wants a look: a
 * failing check, checks still running, then its review. */
function standingOf(row: PullRequestRow): { word: string; color?: string } {
  const pr = row.summary;
  if (!pr) return { word: '' };
  if (pr.state === PullRequestSummary_State.MERGED) return { word: 'Merged', color: t.merging };
  if (pr.state === PullRequestSummary_State.CLOSED) return { word: 'Closed', color: t.failed };
  const checks = checksState(pr);
  if (checks === 'failed') return { word: checksSummary(pr), color: t.failed };
  if (checks === 'pending') return { word: checksSummary(pr) };
  if (pr.draft) return { word: 'Draft' };
  if (pr.review === PullRequestSummary_Review.APPROVED) return { word: 'Approved', color: t.running };
  if (pr.review === PullRequestSummary_Review.CHANGES_REQUESTED) return { word: 'Changes requested', color: t.failed };
  if (pr.review === PullRequestSummary_Review.REVIEW_REQUIRED) return { word: 'Review required' };
  return { word: checks === 'passed' ? 'Checks passed' : '' };
}

/** A row's mark: how its checks stand together. */
function markOf(row: PullRequestRow): ReactNode {
  const pr = row.summary;
  if (pr?.state === PullRequestSummary_State.MERGED) return <Merge size={16} color={t.merging} />;
  if (pr?.state === PullRequestSummary_State.CLOSED) return <PullRequestGlyph size={16} color={t.failed} />;
  const checks = pr ? checksState(pr) : null;
  if (checks === 'failed') return <Close size={16} color={t.failed} />;
  if (checks === 'pending') return <Loader size={16} color={t.modified} />;
  if (checks === 'passed') return <Check size={16} color={t.running} />;
  // No checks, or only skipped ones.
  const skipped = pr?.checks.some((check) => check.state === CheckSummary_State.SKIPPED) ?? false;
  return <PullRequestGlyph size={16} color={skipped ? t.faint : t.dim} />;
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 12 },
  as: { flexShrink: 1, marginLeft: 'auto', fontFamily: font.chrome, fontSize: scaled(12), color: t.faint },
  section: { marginTop: 18 },
  cardGap: { marginTop: 6 },
  headGround: { backgroundColor: t.backdrop },
  note: { padding: 8 },
  more: { paddingHorizontal: 8, paddingTop: 8, fontSize: size.detail },
});
