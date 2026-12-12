// A pull request, as its page on GitHub has it, read by the desktop: a
// worktree's (1.43), or since 1.44 a project's by number, opened from the
// Worktrees list's pull requests, which needs no worktree. Two tabs under the
// bar. Conversation is its page in the order
// things were said: a card of its title and where it stands — commits, the
// branch it goes into, its review and its checks, which unfold — then its
// description in a card of its own a size up, then what was said after as a
// chat: each review's verdict, its words and the threads it began, each on
// the lines it was written on, and the comments under it. Changes is what it
// changes, each file opening its diff, with a mark on the files reviewers
// have threads still open on: from a 1.44 desktop, the diff GitHub has, so
// nothing unpushed shows as if it were in it. The foot is the pull request's
// first thing to do, as on the worktree's screen. One opened by number does
// the same from a 1.45 desktop, less what hands work to a worktree's agent,
// and is read again once an action lands; from an older one it only reads.
// From a 1.48 desktop its menu has Address comments with agent, which goes
// to a worktree made on its branch when none has it.

import {
  type Changes,
  CheckSummarySchema,
  type PullRequestPage,
  PullRequestReview_Verdict,
  type PullRequestSummary,
  PullRequestSummary_State,
  PullRequestSummarySchema,
  type PullRequestThread,
  create,
} from '@ket/remote';
import * as Clipboard from 'expo-clipboard';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View, type ViewInstance } from 'react-native';

import { ChangesCard } from '../../../components/ChangesCard';
import { bubble } from '../../../components/ChatRows';
import { ConnectionHelp } from '../../../components/ConnectionHelp';
import { DiffLine, parseDiff } from '../../../components/DiffLines';
import { FloatMenu, type MenuItem, type MenuSection, type Place, placeOf } from '../../../components/FloatMenu';
import { Words } from '../../../components/Markdown';
import { PullRequestFoot, type PullRequestActions, foot, footLead, footShown, usePullRequest } from '../../../components/PullRequestFoot';
import { ConversationSkeleton } from '../../../components/PullRequestSkeleton';
import { pullRequestItems, worktreeMenu } from '../../../components/WorktreeMenu';
import {
  Branch,
  Check,
  CheckCircle,
  Chevron,
  ChevronDown,
  Close,
  Comment,
  Commit,
  External,
  Loader,
  Merge,
  More,
  Pencil,
  PullRequestGlyph,
  Refresh,
  Reviewer,
} from '../../../components/icons';
import { Badge, Bar, Card, Dot, IconCluster, Pill, Prose, ROW_INSET, Row, Screen, Tabs } from '../../../components/ui';
import { PRESSED, surface } from '../../../components/ui/surface';
import { agentTerminal, everyWorktree } from '../../../lib/activity';
import { checkWord } from '../../../lib/checks';
import type { HostConnection } from '../../../lib/connection';
import { copied } from '../../../lib/haptics';
import { useHost, useHostState } from '../../../lib/hosts';
import { prActions } from '../../../lib/pr-actions';
import {
  type Fact,
  ago,
  authorColor,
  checkDetail,
  checksOrdered,
  openThreads,
  stateFacts,
  timeline,
  verdictWords,
} from '../../../lib/pull-request';
import { type PullRequestFiles, pullRequestFiles } from '../../../lib/pull-request-diff';
import { reasonOf, sentence } from '../../../lib/text';
import { font, scaled, size, t, tint } from '../../../lib/theme';
import { useNow } from '../../../lib/usage';

type Tab = 'conversation' | 'changes';

/** The pull request's own actions, as the worktree menu keys them: what the
 * bar's menu here offers, less the one the foot leads with. */
const MENU_KEYS = ['fix', 'address', 'update', 'ready', 'reopen', 'merge', 'github'];

export default function PullRequestScreen() {
  const params = useLocalSearchParams<{ host: string; worktree?: string; project?: string; number?: string; repo?: string }>();
  const hostId = params.host;
  const id = params.worktree ? decodeURIComponent(params.worktree) : '';
  // Opened from a list by project and number, with no worktree to speak for
  // it — in `repo`, another of the project's owner's, when it is not the
  // project's own.
  const byNumber =
    !id && params.project && params.number
      ? { projectId: decodeURIComponent(params.project), number: BigInt(params.number), repo: params.repo ?? '' }
      : null;
  const numberMode = byNumber !== null;
  const conn = useHost(hostId);
  // Held while another screen is on top: see `useHostState`.
  const focused = useIsFocused();
  const hostState = useHostState(conn, focused);
  const [tab, setTab] = useState<Tab>('conversation');
  const [page, setPage] = useState<PullRequestPage | null>(null);
  const [why, setWhy] = useState('');
  const [changes, setChanges] = useState<Changes | null>(null);
  // What GitHub's diff changes, from a 1.44 desktop, or why it could not be read.
  const [files, setFiles] = useState<PullRequestFiles | null>(null);
  const [filesWhy, setFilesWhy] = useState('');
  // The bar's menu, hung under its button while it is open.
  const [menu, setMenu] = useState<Place | null>(null);
  const more = useRef<ViewInstance>(null);
  const found = id ? everyWorktree(hostState?.snapshot ?? null).find((l) => l.worktree.id === id) : undefined;
  // One opened by number stands as its page says, once it is read: as a
  // 1.45 desktop sends it with the page, merge methods and all, to act on.
  const pr = byNumber ? (page ? (page.summary ?? summaryOf(page)) : undefined) : found?.worktree.pullRequest;
  // Bumped once an action on one opened by number lands, to read it again.
  const [again, setAgain] = useState(0);
  const actions = usePullRequest(
    byNumber ? page?.summary : pr,
    conn,
    byNumber ?? id,
    found ? (agentTerminal(found.worktree)?.id ?? null) : null,
    () => setAgain((n) => n + 1),
  );
  // Whose diff the Changes tab reads from GitHub: a 1.44 desktop's.
  const github = hostState !== null && hostState.hostMinor >= 44;
  // A review of an open one, posted on GitHub from a 1.47 desktop: its sheet
  // needs who the page was read as, and who opened it.
  const review: MenuItem | null =
    conn && hostState !== null && hostState.hostMinor >= 47 && page?.state === PullRequestSummary_State.OPEN
      ? {
          key: 'review',
          label: 'Start a review',
          icon: <Pencil size={17} color={t.dim} />,
          onPress: () =>
            router.push(
              `/review/${hostId}?number=${page.number.toString()}&viewer=${encodeURIComponent(page.viewer)}&author=${encodeURIComponent(page.author)}${
                byNumber
                  ? `&project=${encodeURIComponent(byNumber.projectId)}${byNumber.repo ? `&repo=${encodeURIComponent(byNumber.repo)}` : ''}`
                  : `&worktree=${encodeURIComponent(id)}`
              }`,
            ),
        }
      : null;
  // Address comments with agent for one by number, from a 1.48 desktop: the
  // agent of a worktree made on its branch takes them when none has it. Its
  // project's own repository's only, as a fork's has no summary to allow it.
  const own = byNumber && !byNumber.repo ? page?.summary : undefined;
  const address: MenuItem | null =
    conn && byNumber && own && hostState !== null && hostState.hostMinor >= 48 && prActions(own, hostState.hostMinor).address
      ? {
          key: 'address',
          label: 'Address comments with agent',
          icon: <Comment size={17} color={t.dim} />,
          onPress: () =>
            void actions.handOver('comments', () => conn.addressPullRequestComments(byNumber.projectId, byNumber.number)),
        }
      : null;
  const target = byNumber ?? (found && pr ? { projectId: found.project.id, number: pr.number, repo: '' } : null);
  const targetKey = target ? `${target.projectId}:${target.repo}:${target.number.toString()}` : '';

  // Its page, read again whenever what the desktop last saw of it moves — a
  // check finishing, a review arriving — and each time this screen is come
  // back to. Never out of sight: each read is GitHub asked twice.
  const seen = pr
    ? `${pr.number}:${pr.state}:${pr.draft}:${pr.review}:${pr.unresolvedComments}:${pr.checks.map((check) => check.state).join('')}`
    : '';
  useEffect(() => {
    if (!conn || !seen || !focused || numberMode) return;
    let stopped = false;
    conn
      .pullRequest(id)
      .then((read) => {
        if (stopped) return;
        setPage(read);
        setWhy('');
      })
      .catch((e: unknown) => {
        if (!stopped) setWhy(reasonOf(e));
      });
    return () => {
      stopped = true;
    };
  }, [conn, id, seen, focused, numberMode]);

  // One opened by number has no summary to watch: it is read each time the
  // screen is come back to.
  const numbered = numberMode ? targetKey : '';
  useEffect(() => {
    if (!conn || !numbered || !focused || !target) return;
    let stopped = false;
    conn
      .pullRequestByNumber(target.projectId, target.number, target.repo)
      .then((read) => {
        if (stopped) return;
        setPage(read);
        setWhy('');
      })
      .catch((e: unknown) => {
        if (!stopped) setWhy(reasonOf(e));
      });
    return () => {
      stopped = true;
    };
    // `target` is `numbered` spelled out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn, numbered, focused, again]);

  // GitHub's diff, from a 1.44 desktop: read with the page, and again as
  // what the desktop saw of the pull request moves.
  useEffect(() => {
    if (!conn || !github || !targetKey || !focused || !target) return;
    let stopped = false;
    pullRequestFiles(conn, target.projectId, target.number, target.repo)
      .then((read) => {
        if (stopped) return;
        setFiles(read);
        setFilesWhy('');
      })
      .catch((e: unknown) => {
        if (!stopped) setFilesWhy(reasonOf(e));
      });
    return () => {
      stopped = true;
    };
    // `target` is `targetKey` spelled out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn, github, targetKey, focused, seen]);

  // What it changes — its tab counts the files — and again as the figures
  // move.
  const figures = found
    ? `${found.worktree.filesChanged}:${found.worktree.linesAdded}:${found.worktree.linesRemoved}:${found.worktree.commitsAhead}`
    : '';
  useEffect(() => {
    if (!conn || !figures || !focused || github) return;
    let stopped = false;
    void conn
      .changes(id)
      .then((reply) => {
        if (!stopped) setChanges(reply);
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [conn, id, figures, focused, github]);

  if (byNumber && conn && hostState) {
    return (
      <Opened
        conn={conn}
        at={byNumber}
        actions={actions}
        onDone={() => setAgain((n) => n + 1)}
        address={address}
        review={review}
        hostName={hostState.host.name}
        projectName={
          byNumber.repo
            ? byNumber.repo.slice(byNumber.repo.indexOf('/') + 1)
            : (hostState.snapshot?.projects.find((p) => p.id === byNumber.projectId)?.name ?? '')
        }
        number={byNumber.number}
        pr={pr ?? null}
        page={page}
        why={why}
        files={files}
        filesWhy={filesWhy}
        tab={tab}
        onTab={setTab}
        onOpen={(path, line) =>
          router.push(
            `/diff/${hostId}/${encodeURIComponent(byNumber.projectId)}/${byNumber.number.toString()}?path=${encodeURIComponent(path)}${line ? `&line=${line.toString()}` : ''}${byNumber.repo ? `&repo=${encodeURIComponent(byNumber.repo)}` : ''}`,
          )
        }
      />
    );
  }

  if (!found || !pr || !conn || !hostState) {
    return (
      <Screen>
        <Bar back title={hostState?.host.name ?? ''} />
        <View style={styles.changes}>
          {hostState?.snapshot && !byNumber ? (
            <Card style={styles.pad}>
              <Prose>{found ? 'This worktree has no pull request any more.' : 'This worktree is no longer on the desktop.'}</Prose>
            </Card>
          ) : conn ? (
            <ConnectionHelp conn={conn} />
          ) : null}
        </View>
      </Screen>
    );
  }

  const { project, worktree } = found;
  // A file's diff: GitHub's, from a 1.44 desktop, else the worktree's own.
  const toDiff = (path: string, line?: number) =>
    router.push(
      `/diff/${hostId}/${github ? `${encodeURIComponent(project.id)}/${pr.number.toString()}` : encodeURIComponent(id)}?path=${encodeURIComponent(path)}${line ? `&line=${line.toString()}` : ''}`,
    );

  // The bar's menu: the rest of what the pull request allows.
  const lead = footLead(actions.can);
  const sections: MenuSection[] = [];
  for (const section of worktreeMenu(conn, hostState, worktree, (href) => router.push(href), () => {})) {
    const items = section.items.filter((item) => MENU_KEYS.includes(item.key) && item.key !== lead);
    if (items.length > 0) sections.push({ ...section, items });
  }
  // Start a review under Address comments with agent, as the two ways to answer
  // what reviewers said; else first.
  if (review) {
    const addressing = sections.find((section) => section.items.some((item) => item.key === 'address'));
    if (addressing) addressing.items.splice(addressing.items.findIndex((item) => item.key === 'address') + 1, 0, review);
    else if (sections.length > 0) sections[0].items.unshift(review);
    else sections.push({ items: [review] });
  }

  const commits = page ? (page.commits === 1 ? '1 commit' : `${page.commits} commits`) : '';
  const into = page?.base || pr.base || worktree.base;
  const ahead = worktree.commitsAhead === 1 ? '1 commit' : `${worktree.commitsAhead} commits`;

  return (
    <Screen>
      <Bar
        back
        detail={`${project.name} · ${worktree.name}`}
        title={`Pull request #${pr.number.toString()}`}
        right={
          sections.length > 0 ? (
            <View ref={more} collapsable={false}>
              <IconCluster
                actions={[{ label: 'More', icon: <More size={18} color={t.text} />, onPress: () => placeOf(more.current, setMenu) }]}
              />
            </View>
          ) : null
        }
      />
      <Tabs<Tab>
        label={`Pull request ${pr.number.toString()}`}
        tabs={[
          { key: 'conversation', label: 'Conversation', count: page ? timeline(page).length : undefined },
          {
            key: 'changes',
            label: 'Changes',
            count: github ? files?.changes.files.length : changes ? changes.files.length : undefined,
          },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'conversation' ? (
        <ScrollView contentContainerStyle={styles.conversation}>
          <Conversation pr={pr} page={page} why={why} commits={commits} into={into} onOpen={toDiff} />
        </ScrollView>
      ) : github ? (
        <ScrollView contentContainerStyle={styles.changes}>
          <GitHubChanges number={pr.number} into={into} page={page} files={files} why={filesWhy} onOpen={toDiff} />
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.changes}>
          <ChangesCard
            base={worktree.base}
            changes={changes}
            ahead={worktree.commitsAhead}
            figures={commits ? `${commits} into ${into}` : `${ahead} ahead of ${worktree.base}`}
            marks={openThreads(page)}
            onOpen={(path) => toDiff(path)}
          />
        </ScrollView>
      )}
      {actions.said ? (
        <Prose color={actions.said.failed ? t.failed : undefined} style={styles.said}>
          {actions.said.text}
        </Prose>
      ) : null}
      {footShown(pr, actions) ? (
        <PullRequestFoot pr={pr} conn={conn} at={id} actions={actions} />
      ) : null}
      <FloatMenu
        open={menu !== null}
        onClose={() => setMenu(null)}
        anchor={menu}
        label={`Pull request ${pr.number.toString()} actions`}
        sections={sections}
      />
    </Screen>
  );
}

/** Where a pull request opened by number stands, as its page says: what a
 * worktree's summary would. */
function summaryOf(page: PullRequestPage): PullRequestSummary {
  return create(PullRequestSummarySchema, {
    number: page.number,
    url: page.url,
    draft: page.draft,
    review: page.review,
    state: page.state,
    base: page.base,
    checks: page.checks.map((check) => create(CheckSummarySchema, { name: check.name, state: check.state, url: check.url })),
  });
}

/** A pull request opened by number, with no worktree here: the same two
 * tabs, and from a 1.45 desktop the same foot and menu, less what hands work
 * to a worktree's agent but Address comments with agent from a 1.48 one.
 * From an older desktop, or for a fork's, which it does not read that way,
 * a foot that says it only reads, beside its page on GitHub. */
function Opened({
  conn,
  at,
  actions,
  onDone,
  address,
  review,
  hostName,
  projectName,
  number,
  pr,
  page,
  why,
  files,
  filesWhy,
  tab,
  onTab,
  onOpen,
}: {
  conn: HostConnection;
  at: { projectId: string; number: bigint };
  actions: PullRequestActions;
  onDone: () => void;
  /** Address comments with agent, from a 1.48 desktop when it allows it. */
  address: MenuItem | null;
  /** Start a review, from a 1.47 desktop while it is open. */
  review: MenuItem | null;
  hostName: string;
  projectName: string;
  number: bigint;
  pr: PullRequestSummary | null;
  page: PullRequestPage | null;
  why: string;
  files: PullRequestFiles | null;
  filesWhy: string;
  tab: Tab;
  onTab: (tab: Tab) => void;
  onOpen: (path: string, line?: number) => void;
}) {
  // The bar's menu, hung under its button while it is open.
  const [menu, setMenu] = useState<Place | null>(null);
  const more = useRef<ViewInstance>(null);
  const commits = page ? (page.commits === 1 ? '1 commit' : `${page.commits} commits`) : '';
  const into = page?.base ?? '';
  const url = page?.url ?? '';
  // What a 1.45 desktop sends with the page to act on it by.
  const acting = page?.summary;
  const lead = footLead(actions.can);
  const items = [
    ...(address ? [address] : []),
    ...(review ? [review] : []),
    ...(acting ? pullRequestItems(conn, acting, actions.can, at, onDone).filter((item) => item.key !== lead) : []),
  ];
  return (
    <Screen>
      <Bar
        back
        detail={[projectName, page?.head].filter(Boolean).join(' · ')}
        title={`Pull request #${number.toString()}`}
        right={
          items.length > 0 ? (
            <View ref={more} collapsable={false}>
              <IconCluster
                actions={[{ label: 'More', icon: <More size={18} color={t.text} />, onPress: () => placeOf(more.current, setMenu) }]}
              />
            </View>
          ) : null
        }
      />
      <Tabs<Tab>
        label={`Pull request ${number.toString()}`}
        tabs={[
          { key: 'conversation', label: 'Conversation', count: page ? timeline(page).length : undefined },
          { key: 'changes', label: 'Changes', count: files?.changes.files.length },
        ]}
        value={tab}
        onChange={onTab}
      />
      {tab === 'conversation' ? (
        <ScrollView contentContainerStyle={styles.conversation}>
          <Conversation pr={pr} page={page} why={why} commits={commits} into={into} onOpen={onOpen} />
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.changes}>
          <GitHubChanges number={number} into={into} page={page} files={files} why={filesWhy} onOpen={onOpen} />
        </ScrollView>
      )}
      {actions.said ? (
        <Prose color={actions.said.failed ? t.failed : undefined} style={styles.said}>
          {actions.said.text}
        </Prose>
      ) : null}
      {acting ? (
        footShown(acting, actions) ? (
          <PullRequestFoot pr={acting} conn={conn} at={at} actions={actions} />
        ) : null
      ) : page ? (
        <View style={foot.dock}>
          <Card style={[styles.readOnly, foot.grow]}>
            <Prose style={[styles.readOnlyText, foot.grow]}>
              {`Not checked out on ${hostName || 'this desktop'}, so this reads only. Merge and fixes need a worktree.`}
            </Prose>
            {url ? (
              <Pill
                title="GitHub"
                icon={<External size={13} color={t.text} />}
                iconAfter
                label="Open on GitHub"
                onPress={() => void Linking.openURL(url)}
              />
            ) : null}
          </Card>
        </View>
      ) : null}
      <FloatMenu
        open={menu !== null}
        onClose={() => setMenu(null)}
        anchor={menu}
        label={`Pull request ${number.toString()} actions`}
        sections={items.length > 0 ? [{ title: `Pull request #${number.toString()}`, items }] : []}
      />
    </Screen>
  );
}

/** What a pull request changes, as GitHub's diff has it: the worktree's
 * Changes card over that diff, saying where it would merge, or why it could
 * not be read, or that it was too long to carry whole. */
function GitHubChanges({
  number,
  into,
  page,
  files,
  why,
  onOpen,
}: {
  number: bigint;
  into: string;
  page: PullRequestPage | null;
  files: PullRequestFiles | null;
  why: string;
  onOpen: (path: string, line?: number) => void;
}) {
  return (
    <ChangesCard
      title={`Changes in #${number.toString()}`}
      base={into}
      changes={files?.changes ?? null}
      ahead={page?.commits ?? 1}
      figures={into ? `Into ${into}, as GitHub has it` : 'As GitHub has it'}
      marks={openThreads(page)}
      onOpen={(path) => onOpen(path)}
    >
      {why ? (
        <Prose color={t.failed}>{sentence(why)}</Prose>
      ) : files?.cut ? (
        <Prose>Too long to show whole. The rest is on GitHub.</Prose>
      ) : null}
    </ChangesCard>
  );
}

/** The page in the order things were said: the card of its title and where
 * it stands, the card of its description, then what was said after it, as a
 * chat. Until it is read, blocks where it will be, around where the pull
 * request stands when the desktop already knows it — or why it could not be
 * read. */
function Conversation({
  pr,
  page,
  why,
  commits,
  into,
  onOpen,
}: {
  /** Unknown, for one opened by number, until its page is read. */
  pr: PullRequestSummary | null | undefined;
  page: PullRequestPage | null;
  why: string;
  commits: string;
  into: string;
  onOpen: (path: string, line?: number) => void;
}) {
  const now = useNow();
  const [everyCheck, setEveryCheck] = useState(false);
  const copy = (text: string) => {
    void Clipboard.setStringAsync(text);
    copied();
  };
  const facts = pr ? (
    <Facts
      commits={commits}
      into={into}
      facts={stateFacts(pr, page)}
      checks={(page?.checks.length ?? 0) > 0}
      open={everyCheck}
      onChecks={() => setEveryCheck(!everyCheck)}
    />
  ) : null;
  if (!page && !why) return <ConversationSkeleton facts={facts} />;
  return (
    <>
      <Card style={styles.top}>
        {page ? (
          <Text accessibilityRole="header" style={styles.title}>
            {page.title}
          </Text>
        ) : null}
        {facts}
        {page && everyCheck ? (
          <View style={styles.checks}>
            {checksOrdered(page.checks).map((check, at) => (
              <Row
                key={`${at}:${check.name}`}
                small
                title={check.name}
                detail={checkDetail(check, now) || undefined}
                state={checkWord(check.state)}
                onPress={check.url ? () => void Linking.openURL(check.url) : undefined}
              />
            ))}
          </View>
        ) : null}
      </Card>
      {why ? <Prose color={t.failed}>{sentence(why)}</Prose> : null}
      {page ? (
        <>
          <Card>
            <View style={styles.opener}>
              <Badge name={page.author || 'someone'} color={authorColor(page.author || 'someone')} />
              <Text style={styles.openerName} numberOfLines={1}>
                {page.author || 'someone'}
              </Text>
              <Text style={styles.factText} numberOfLines={1}>
                {`opened this · ${ago(Number(page.openedMs), now)}`}
              </Text>
            </View>
            <View style={styles.description}>
              {page.body.trim() ? <Words text={page.body} onCopy={copy} large /> : <Prose>No description.</Prose>}
            </View>
          </Card>
          {timeline(page).map((said) => {
            switch (said.kind) {
              case 'comment':
                return (
                  <Remark key={`c:${said.at}:${said.comment.author}`} who={said.comment.author} what={ago(said.at, now)}>
                    <Words text={said.comment.body} onCopy={copy} />
                  </Remark>
                );
              case 'thread':
                return <Thread key={threadKey(said.thread)} thread={said.thread} now={now} onOpen={onOpen} onCopy={copy} />;
              default:
                return (
                  <View key={said.review.id} style={styles.review}>
                    <Verdict who={said.review.author} verdict={said.review.verdict} when={ago(said.at, now)} />
                    {said.review.body.trim() ? (
                      <Remark who={said.review.author} what={ago(said.at, now)}>
                        <Words text={said.review.body} onCopy={copy} />
                      </Remark>
                    ) : null}
                    {said.threads.map((thread) => (
                      <Thread key={threadKey(thread)} thread={thread} now={now} onOpen={onOpen} onCopy={copy} />
                    ))}
                  </View>
                );
            }
          })}
          {page.state === PullRequestSummary_State.MERGED ? (
            <Happened
              color={t.merging}
              glyph={<Merge size={12} color={t.merging} weight={2.6} />}
              who={page.mergedBy}
              what={`merged this into ${page.base}`}
              when={ago(Number(page.endedMs), now)}
            />
          ) : page.state === PullRequestSummary_State.CLOSED ? (
            <Happened
              color={t.failed}
              glyph={<Close size={12} color={t.failed} weight={3} />}
              who=""
              what="Closed"
              when={ago(Number(page.endedMs), now)}
            />
          ) : null}
          {page.cut ? <Prose>Some of this was too long to show here. The rest is on GitHub.</Prose> : null}
        </>
      ) : null}
    </>
  );
}

/** Under the title, at one size, each led by its glyph: how many commits,
 * the branch it goes into, then where it stands — open or not, its review,
 * its checks, its base, its open threads. Only a glyph takes a state's
 * colour. The checks' fact unfolds every check under the facts. */
function Facts({
  commits,
  into,
  facts,
  checks,
  open,
  onChecks,
}: {
  commits: string;
  into: string;
  facts: Fact[];
  /** The page has its checks to unfold. */
  checks: boolean;
  open: boolean;
  onChecks: () => void;
}) {
  return (
    <View style={styles.facts}>
      {commits ? <FactLine icon={<Commit size={14} color={t.faint} weight={2.2} />} words={commits} /> : null}
      {into ? <FactLine icon={<Branch size={14} color={t.faint} weight={2.2} />} words={`into ${into}`} /> : null}
      {facts.map((fact) =>
        checks && (fact.kind === 'passed' || fact.kind === 'failing' || fact.kind === 'running') ? (
          <TouchableOpacity
            key={fact.kind}
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            accessibilityHint={open ? 'Hides every check' : 'Shows every check'}
            onPress={onChecks}
            activeOpacity={PRESSED}
            hitSlop={8}
            style={styles.fact}
          >
            <FactGlyph fact={fact} />
            <Text style={styles.factText} numberOfLines={1}>
              {fact.word}
            </Text>
            {open ? <ChevronDown size={12} color={t.faint} weight={2.4} /> : <Chevron size={12} color={t.faint} weight={2.4} />}
          </TouchableOpacity>
        ) : (
          <FactLine key={fact.kind} icon={<FactGlyph fact={fact} />} words={fact.word} />
        ),
      )}
    </View>
  );
}

function FactLine({ icon, words }: { icon: ReactNode; words: string }) {
  return (
    <View style={styles.fact}>
      {icon}
      <Text style={styles.factText} numberOfLines={1}>
        {words}
      </Text>
    </View>
  );
}

/** A fact's glyph, in its colour when it signals something. */
function FactGlyph({ fact }: { fact: Fact }) {
  const glyph = { size: 14, color: fact.color ?? t.faint, weight: 2.2 };
  switch (fact.kind) {
    case 'merged':
      return <Merge {...glyph} />;
    case 'closed':
    case 'failing':
      return <Close {...glyph} />;
    case 'draft':
      return <PullRequestGlyph {...glyph} />;
    case 'review':
      return <Reviewer {...glyph} />;
    case 'passed':
      return <CheckCircle {...glyph} />;
    case 'running':
      return <Loader {...glyph} />;
    case 'behind':
      return <Refresh {...glyph} />;
    case 'threads':
      return <Comment {...glyph} />;
  }
}

/** A thread's own key: where it is and when it began, which stay as others
 * arrive, so one folded or unfolded stays so. */
function threadKey(thread: PullRequestThread): string {
  return `t:${thread.path}:${String(thread.comments[0]?.atMs ?? '')}`;
}

/** Something said after the description, as a chat has it: its writer's
 * tile, their name and when over a bubble of what they said. */
function Remark({ who, what, children }: { who: string; what: string; children: ReactNode }) {
  const name = who || 'someone';
  return (
    <View style={styles.remark}>
      <Badge name={name} color={authorColor(name)} size={26} />
      <View style={styles.remarkWords}>
        <View style={styles.remarkHead}>
          <Text style={styles.remarkName} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.factText} numberOfLines={1}>
            {what}
          </Text>
        </View>
        <View style={styles.bubble}>{children}</View>
      </View>
    </View>
  );
}

/** How a review left the pull request, as a line between what was said:
 * its mark on a disc of its colour, then who and what. A review that only
 * commented has none: its words say it. */
function Verdict({ who, verdict, when }: { who: string; verdict: PullRequestReview_Verdict; when: string }) {
  if (verdict === PullRequestReview_Verdict.COMMENTED) return null;
  const color =
    verdict === PullRequestReview_Verdict.APPROVED ? t.running : verdict === PullRequestReview_Verdict.CHANGES_REQUESTED ? t.failed : t.faint;
  return (
    <Happened
      color={color}
      glyph={
        verdict === PullRequestReview_Verdict.APPROVED ? (
          <Check size={12} color={color} weight={3} />
        ) : verdict === PullRequestReview_Verdict.CHANGES_REQUESTED ? (
          <Close size={12} color={color} weight={3} />
        ) : (
          <Comment size={12} color={color} weight={2.4} />
        )
      }
      who={who || 'someone'}
      what={verdictWords(verdict)}
      when={when}
    />
  );
}

/** Something that happened to the pull request, on a line of its own: its
 * glyph on a tinted disc, who did it, what and when. A review's verdict, its
 * merge, its closing. */
function Happened({ color, glyph, who, what, when }: { color: string; glyph: ReactNode; who: string; what: string; when: string }) {
  const rest = [what, when].filter(Boolean).join(' · ');
  return (
    <View style={styles.verdict}>
      <View style={[styles.verdictMark, { backgroundColor: tint(color, 0.14) }]}>{glyph}</View>
      <Text style={styles.factText} numberOfLines={1}>
        {who ? <Text style={styles.verdictWho}>{who}</Text> : null}
        {who ? ` ${rest}` : rest}
      </Text>
    </View>
  );
}

/** A thread on the pull request's lines, as the chat has it: its first
 * comment's bubble holds where it is and whether it is still open — a tap
 * folds it — the lines it was written on, which open that file's diff, and
 * what was said; each reply is a bubble of its own. One marked resolved
 * starts folded to where it is. */
function Thread({
  thread,
  now,
  onOpen,
  onCopy,
}: {
  thread: PullRequestThread;
  now: number;
  onOpen: (path: string, line?: number) => void;
  onCopy: (text: string) => void;
}) {
  const [open, setOpen] = useState(!thread.resolved);
  const lines = parseDiff(thread.hunk).filter((line) => line.kind !== 'hunk');
  const [first, ...replies] = thread.comments;
  const state = thread.resolved ? { word: 'resolved', color: t.faint } : { word: 'unresolved', color: t.attention };
  return (
    <>
      <Remark who={first.author} what={`on a line · ${ago(Number(first.atMs), now)}`}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          activeOpacity={PRESSED}
          style={styles.threadHead}
        >
          <Text style={styles.place} numberOfLines={1} ellipsizeMode="head">
            {thread.line ? `${thread.path} · ${thread.line.toString()}` : thread.path}
          </Text>
          <View style={styles.state}>
            <Dot color={state.color} size={6} />
            <Text style={[styles.stateText, { color: state.color }]}>{state.word}</Text>
          </View>
          {open ? <ChevronDown size={14} color={t.faint} /> : <Chevron size={14} color={t.faint} />}
        </TouchableOpacity>
        {open ? (
          <>
            {lines.length > 0 ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Open ${thread.path} in the diff`}
                onPress={() => onOpen(thread.path, thread.line || undefined)}
                activeOpacity={PRESSED}
                style={styles.code}
              >
                {lines.map((line, at) => (
                  <DiffLine key={at} line={line} />
                ))}
              </TouchableOpacity>
            ) : null}
            <Words text={first.body} onCopy={onCopy} />
          </>
        ) : null}
      </Remark>
      {open
        ? replies.map((reply, at) => (
            <Remark key={at} who={reply.author} what={`replied · ${ago(Number(reply.atMs), now)}`}>
              <Words text={reply.body} onCopy={onCopy} />
            </Remark>
          ))
        : null}
    </>
  );
}

const styles = StyleSheet.create({
  // The conversation stands on the desk, as a chat does, in from its edge.
  conversation: { paddingHorizontal: 14, paddingTop: 14, paddingBottom: 32, gap: 14 },
  changes: { padding: size.gutter, paddingBottom: 32, gap: size.gutter },
  pad: { padding: 14 },
  // The title and where it stands, in a card of their own.
  top: { paddingVertical: 14, paddingHorizontal: 16, gap: 10 },
  title: { fontFamily: font.proseSemibold, fontSize: scaled(19), lineHeight: scaled(25), letterSpacing: -0.15, color: t.text },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6 },
  fact: { minHeight: 20, maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 6 },
  // Every fact, and every name and time around what was said, at one size.
  factText: { flexShrink: 1, fontFamily: font.chrome, fontSize: size.detail, color: t.dim },
  // Each check a row, its words where the facts' start, under a rule.
  checks: { marginHorizontal: -ROW_INSET, paddingTop: 4, borderTopWidth: 1, borderTopColor: t.rule },
  // The description's head: who opened it and when, on the raised fill.
  opener: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: t.sunken,
    borderBottomWidth: 1,
    borderBottomColor: t.rule,
  },
  openerName: { flexShrink: 1, marginLeft: 2, fontFamily: font.proseMedium, fontSize: size.detail, color: t.text },
  description: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16, gap: 10 },
  // What was said after it: a tile beside a name over a bubble.
  remark: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  remarkWords: { flex: 1, minWidth: 0, gap: 4 },
  remarkHead: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 18, paddingLeft: 2 },
  remarkName: { flexShrink: 1, fontFamily: font.proseMedium, fontSize: size.detail, color: t.text },
  // The chat's bubble on the raised fill, its tight corner by the tile.
  bubble: { ...bubble, backgroundColor: t.elevated, borderBottomRightRadius: bubble.borderRadius, borderTopLeftRadius: 6 },
  review: { gap: 14 },
  verdict: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 2 },
  verdictMark: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  verdictWho: { fontFamily: font.proseMedium, color: t.text },
  threadHead: { minHeight: 22, flexDirection: 'row', alignItems: 'center', gap: 8 },
  place: { flex: 1, minWidth: 0, fontFamily: font.code, fontSize: scaled(11.5), color: t.dim },
  state: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stateText: { fontFamily: font.chrome, fontSize: scaled(11.5) },
  code: { ...surface.well, borderRadius: size.radius, paddingVertical: 6, overflow: 'hidden' },
  said: { paddingHorizontal: size.gutter + 4, paddingTop: 8 },
  // Across the foot: what it can't do, then GitHub's link, as the design has it.
  readOnly: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 14 },
  readOnlyText: { fontSize: size.detail, lineHeight: scaled(17) },
});
