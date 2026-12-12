// One worktree: its tabs, what it has changed since its base, and how to
// land it — merged from here, or pushed and opened as a pull request —
// docked at the foot. The tabs come first, as the desktop's tab strip has
// them: each chat, each shell, each asleep tab, and a new session or shell.
// Once a pull request is open, where it stands sits over the changes and the
// foot hands its checks or comments to the agent. The other pull requests
// open in its project, those its account opened, follow in their own card,
// each opening its screen. What the agent is waiting
// on, when it is waiting, and the comments on its diff waiting to go to the
// agent, each have their card above. Everything else the worktree offers —
// pinning, deleting, the rest of the pull request's actions — waits in the
// bar's menu, as the desktop's worktree menu has it.

import {
  Activity,
  Answer_Choice,
  type Changes,
  CheckSummary_State,
  type PullRequestList,
  type PullRequestRow,
  type PullRequestSummary_State,
  type PullRequestSummary,
  type WorktreeSummary,
} from '@ket/remote';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View, type ViewInstance } from 'react-native';

import { ChangesCard } from '../../../components/ChangesCard';
import { ConnectionHelp } from '../../../components/ConnectionHelp';
import { FloatMenu, type MenuSection, type Place, placeOf } from '../../../components/FloatMenu';
import { PullRequestFoot, foot as footStyles, footLead, footShown, usePullRequest, useToChat } from '../../../components/PullRequestFoot';
import { PullRequestListRow, endedHere, pullRequestHref, pullRequestKey } from '../../../components/PullRequestList';
import { RiskBadge } from '../../../components/Risk';
import { worktreeMenu } from '../../../components/WorktreeMenu';
import { AgentMark, Close, Merge, More, Plus, TerminalWindow } from '../../../components/icons';
import {
  Banner,
  Bar,
  Button,
  Caption,
  Card,
  Heading,
  IconButton,
  IconCluster,
  MARK_GAP,
  MARK_SLOT,
  Prose,
  Pulse,
  ROW_INSET,
  Row,
  Screen,
  skeleton,
  useSkeletonBeat,
} from '../../../components/ui';
import {
  ASLEEP,
  WAKING,
  agentTerminal,
  asleepName,
  detail,
  everyWorktree,
  stateOf,
  terminalName,
} from '../../../lib/activity';
import { useReadOnArrival } from '../../../lib/arrival';
import { checkWord, checksInOrder, prLine } from '../../../lib/checks';
import type { HostConnection } from '../../../lib/connection';
import { useHost, useHostState } from '../../../lib/hosts';
import { confirmIdentity } from '../../../lib/lock';
import { commentsSaid, review, sendReview, useReview } from '../../../lib/review';
import { reasonOf, sentence } from '../../../lib/text';
import { agentLabel, font, scaled, size, t } from '../../../lib/theme';
import { PRESSED, surface } from '../../../components/ui/surface';
import { useNow } from '../../../lib/usage';

/** What the desktop sends for a time it doesn't have. Out here because the
 * React Compiler skips a component with a BigInt literal in it. */
const NEVER = 0n;

export default function Worktree() {
  const { host: hostId, worktree: raw } = useLocalSearchParams<{ host: string; worktree: string }>();
  const id = decodeURIComponent(raw);
  const conn = useHost(hostId);
  // Held while another screen is on top: see `useHostState`.
  const focused = useIsFocused();
  const hostState = useHostState(conn, focused);
  const toChat = useToChat();
  // The permission just answered, by its id: its buttons go on the tap and
  // stay gone until the desktop's next snapshot takes the question away.
  // Back only if the desktop would not take the answer, with its reason.
  const [answered, setAnswered] = useState<bigint | null>(null);
  const [refusal, setRefusal] = useState('');
  // The asleep tab the desktop is waking for this phone, by its key.
  const [waking, setWaking] = useState('');
  // The bar's menu, hung under its button while it is open.
  const [menu, setMenu] = useState<Place | null>(null);
  const more = useRef<ViewInstance>(null);
  const found = everyWorktree(hostState?.snapshot ?? null).find((l) => l.worktree.id === id);
  // Marked unread from its menu: read as its screen is come to (1.35).
  useReadOnArrival(conn, found?.worktree);

  // What a merge would bring, asked for again whenever the figures move —
  // while this screen is the one showing. A terminal opened from here sits
  // on top of it, and figures move with every edit an agent makes; asked for
  // out of sight, each one spent the desktop's budget for costly requests,
  // and the terminal's own subscribe was refused.
  const [changes, setChanges] = useState<Changes | null>(null);
  const [merging, setMerging] = useState(false);
  // Why the desktop would not merge from here, under the changes.
  const [mergeWhy, setMergeWhy] = useState('');
  const figures = found
    ? `${found.worktree.filesChanged}:${found.worktree.linesAdded}:${found.worktree.linesRemoved}:${found.worktree.commitsAhead}`
    : '';
  useEffect(() => {
    if (!conn || !figures || !focused) return;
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
  }, [conn, id, figures, focused]);

  const pr = found?.worktree.pullRequest;
  const agentTerm = found ? agentTerminal(found.worktree) : undefined;
  const actions = usePullRequest(pr, conn, id, agentTerm?.id ?? null);

  if (!found) {
    return (
      <Screen>
        <Bar back title={hostState?.host.name ?? ''} />
        <View style={styles.page}>
          {hostState?.snapshot ? (
            <Card style={styles.pad}>
              <Prose>This worktree is no longer running anything on the desktop.</Prose>
            </Card>
          ) : conn ? (
            <ConnectionHelp conn={conn} />
          ) : null}
        </View>
      </Screen>
    );
  }

  const { project, worktree } = found;
  const open = (terminal: bigint) => router.navigate(`/terminal/${hostId}/${terminal.toString()}`);
  // Wakes an asleep tab on the desktop and opens its chat once its terminal
  // is there. The desktop says why when it won't.
  const wake = async (key: string) => {
    if (!conn || waking) return;
    setWaking(key);
    const woke = await conn
      .wakeTerminal(id, key)
      .catch((e: unknown) => ({ why: e instanceof Error ? e.message : String(e) }));
    setWaking('');
    if ('why' in woke) {
      Alert.alert('Couldn’t wake the agent', woke.why);
      return;
    }
    await conn.awaitTerminal(woke.terminalId);
    toChat(hostId, woke.terminalId);
  };
  const agentName = worktree.agent ? agentLabel(worktree.agent) : 'The agent';
  const blocked = worktree.activity === Activity.BLOCKED;
  const failed = worktree.activity === Activity.FAILED;
  // The newest prompt; the list since 1.13, the single field from older desktops.
  const question = blocked ? (worktree.questions[0] ?? worktree.question) : undefined;

  const answer = async (choice: Answer_Choice) => {
    // The prompt's own terminal and id, from the host — never a terminal
    // this screen picks, which could be a different prompt in the same
    // worktree.
    if (!conn || !question) return;
    // "Always" outlives this prompt: with the app lock on, it is you first.
    if (choice === Answer_Choice.ALLOW_ALWAYS && !(await confirmIdentity(`Always allow ${question.tool}`))) return;
    // Gone on the tap: a second tap on buttons still up was a second key.
    setAnswered(question.id);
    setRefusal('');
    const why = await conn.answer(question, choice).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    if (why) {
      setAnswered(null);
      setRefusal(why);
    }
  };

  const mergeHere = () =>
    Alert.alert(
      `Merge ${worktree.name} into ${changes?.base}?`,
      'Uncommitted changes are committed first, as Merge does on your Mac.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Merge',
          onPress: async () => {
            if (!conn) return;
            if (!(await confirmIdentity(`Merge ${worktree.name} into ${changes?.base}`))) return;
            setMerging(true);
            setMergeWhy('');
            void conn
              .merge(id)
              .catch((e: unknown) => (e instanceof Error ? e.message : String(e)))
              .then((why) => {
                setMerging(false);
                if (why) setMergeWhy(why);
              });
          },
        },
      ],
    );

  // The foot: with a pull request open, its first thing to do;
  // without one — or with one closed, whose branch can still land from
  // here — merging from here and opening one. Nothing while there is nothing
  // to land. The keys are what the menu leaves out, being here.
  const base = changes?.base ?? '';
  const files = changes?.files ?? [];
  const landable = base !== '' && (files.length > 0 || worktree.commitsAhead > 0);
  const inFoot: string[] = [];
  let foot: React.ReactNode = null;
  if (pr && conn && footShown(pr, actions)) {
    const lead = footLead(actions.can);
    if (lead) inFoot.push(lead);
    foot = <PullRequestFoot pr={pr} conn={conn} at={id} actions={actions} />;
  } else if (landable) {
    // Pushed for review instead: the other way out, as the desktop's merge
    // dialog offers it. Not before 1.16, which opens them, and not for a
    // branch already open as one and closed: the menu offers reopening.
    const opens = hostState !== null && hostState.hostMinor >= 16 && !pr;
    inFoot.push('merge-here');
    if (opens) inFoot.push('open-pr');
    foot = (
      <View style={footStyles.dock}>
        <Button
          kind="primary"
          title={merging ? 'Merging…' : `Merge into ${base}`}
          icon={<Merge size={16} color={t.onAccent} />}
          disabled={merging}
          style={styles.grow}
          onPress={mergeHere}
        />
        {opens ? (
          <Button
            title="Pull request…"
            disabled={merging}
            style={styles.grow}
            onPress={() => router.push(`/pull-request/${hostId}/${encodeURIComponent(id)}`)}
          />
        ) : null}
      </View>
    );
  }

  // The bar's menu: what holding its row on Worktrees offers, less what the
  // foot already has. Its tabs and a new one are in their card.
  const sections: MenuSection[] = [];
  if (conn && hostState) {
    // Deleted from here: this screen has nothing left to show, so it goes
    // back at once; a refusal is said in its alert wherever that lands.
    const going = (_id: string, away: boolean) => {
      if (away && router.canGoBack()) router.back();
    };
    for (const section of worktreeMenu(conn, hostState, worktree, (href) => router.push(href), going)) {
      const items = section.items.filter((item) => !inFoot.includes(item.key));
      if (items.length > 0) sections.push({ ...section, items });
    }
  }

  const ahead = worktree.commitsAhead === 1 ? '1 commit' : `${worktree.commitsAhead} commits`;
  // Its pull request's own screen, from a desktop that can read one (1.43).
  const toPullRequest =
    pr && hostState !== null && hostState.hostMinor >= 43
      ? () => router.push(`/pr/${hostId}/${encodeURIComponent(id)}`)
      : undefined;

  return (
    <Screen>
      <Bar
        back
        detail={project.name}
        title={worktree.name}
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
      <ScrollView contentContainerStyle={styles.page}>
        {blocked || failed ? (
          <Banner tone={blocked ? t.attention : t.failed}>
            <View style={styles.askHead}>
              {worktree.agent ? <AgentMark agent={worktree.agent} size={16} session={worktree.agentColor || undefined} well /> : null}
              <Text style={styles.askTitle}>
                {question ? asking(agentName, question.tool) : blocked ? `${agentName} is waiting on you` : `${agentName} failed`}
              </Text>
            </View>
            {question ? <RiskBadge risk={question.risk} /> : null}
            {question?.subject ? (
              <View style={styles.well}>
                <Text style={styles.wellText} numberOfLines={12}>
                  {question.tool === 'Bash' ? <Text style={{ color: t.faint }}>$ </Text> : null}
                  {question.subject}
                </Text>
              </View>
            ) : !question && worktree.agentState ? (
              <View style={styles.well}>
                <Caption text={detail(worktree)} color={t.text} style={styles.wellText} numberOfLines={12} />
              </View>
            ) : null}
            {refusal ? <Prose color={t.failed}>{refusal}</Prose> : null}
            {question?.answerable && (question.asks.length > 0 || question.plan) ? (
              // A question or a plan has its card in the conversation.
              <>
                <Button
                  kind="primary"
                  title={question.plan ? 'Review the plan' : 'Answer'}
                  onPress={() => toChat(hostId, question.terminalId)}
                />
                <Button kind="ghost" title="Open the terminal" onPress={() => open(question.terminalId)} />
              </>
            ) : question?.answerable ? (
              <>
                {question.id !== answered ? (
                  <>
                    <Button kind="primary" title="Allow once" onPress={() => void answer(Answer_Choice.ALLOW_ONCE)} />
                    <View style={styles.choices}>
                      {question.always ? (
                        <Button title="Always allow" onPress={() => void answer(Answer_Choice.ALLOW_ALWAYS)} style={styles.grow} />
                      ) : null}
                      <Button kind="danger" title="Deny" onPress={() => void answer(Answer_Choice.DENY)} style={styles.grow} />
                    </View>
                  </>
                ) : null}
                <Button kind="ghost" title="Open the terminal" onPress={() => open(question.terminalId)} />
              </>
            ) : question?.terminalId || agentTerm ? (
              <Button
                kind="primary"
                title={blocked ? 'Answer in the terminal' : 'Open the terminal'}
                onPress={() => open(question?.terminalId || agentTerm!.id)}
              />
            ) : null}
          </Banner>
        ) : null}

        {conn ? <Tabs conn={conn} worktree={worktree} waking={waking} onWake={(key) => void wake(key)} /> : null}

        {pr ? <PullRequest pr={pr} said={actions.said} onOpen={toPullRequest} /> : null}

        {conn && hostState && hostState.hostMinor >= 44 ? (
          <ProjectPullRequests
            conn={conn}
            hostId={hostId}
            projectId={project.id}
            projectName={project.name}
            worktreeId={id}
            focused={focused}
            acted={hostState.pullRequestsActed}
            ended={hostState.pullRequestsEnded}
          />
        ) : null}

        {conn && hostState && hostState.hostMinor >= 14 ? <Review conn={conn} hostId={hostId} worktreeId={id} /> : null}

        <ChangesCard
          base={worktree.base}
          changes={changes}
          ahead={worktree.commitsAhead}
          figures={`${ahead} ahead of ${worktree.base}`}
          onOpen={(path) => router.push(`/diff/${hostId}/${encodeURIComponent(id)}?path=${encodeURIComponent(path)}`)}
        >
          {mergeWhy ? (
            <Prose color={t.failed} style={styles.changesNote}>
              {mergeWhy}
            </Prose>
          ) : null}
        </ChangesCard>
      </ScrollView>
      {foot}
      <FloatMenu
        open={menu !== null}
        onClose={() => setMenu(null)}
        anchor={menu}
        label={`${worktree.name} actions`}
        sections={sections}
      />
    </Screen>
  );
}

/** The worktree's tabs, in the desktop's order: each chat opens its
 * conversation, each shell its terminal, and an asleep tab is woken first.
 * Then a new session or shell. What each is doing is said from desktop
 * 1.29; before that, only what it is. */
function Tabs({
  conn,
  worktree,
  waking,
  onWake,
}: {
  conn: HostConnection;
  worktree: WorktreeSummary;
  waking: string;
  onWake: (key: string) => void;
}) {
  const now = useNow();
  const hostState = useHostState(conn, useIsFocused());
  const toChat = useToChat();
  const hostId = conn.id;
  const live = worktree.terminals.filter((x) => !x.closed);
  const knows = hostState.hostMinor >= 29;
  const canWake = hostState.hostMinor >= 23;
  const adds = hostState.hostMinor >= 15;
  const count = live.length + worktree.asleep.length;
  if (count === 0 && !adds) return null;

  return (
    <Card style={styles.list}>
      <Heading count={count > 0 ? count : undefined}>Tabs</Heading>
      {live.map((terminal) => {
        const state = knows ? stateOf(terminal.activity) : undefined;
        // Claude's agent view typed into a shell is Claude's all the same:
        // its sessions are in the chat.
        if (terminal.agent || terminal.agentView) {
          const agent = terminal.agent || 'claude';
          return (
            <Row
              key={terminal.id.toString()}
              mark={<AgentMark agent={agent} size={16} />}
              title={terminalName(terminal)}
              detail={knows && !state ? `${agentLabel(agent)} · ready` : agentLabel(agent)}
              state={state}
              chevron
              onPress={() => toChat(hostId, terminal.id, 'navigate')}
            />
          );
        }
        const since = terminal.runningSinceMs > NEVER ? ` for ${runningFor(terminal.runningSinceMs, now)}` : '';
        return (
          <Row
            key={terminal.id.toString()}
            mark={<TerminalWindow size={17} color={t.dim} />}
            title={terminal.running || terminalName(terminal)}
            detail={terminal.running ? `Terminal · running${since}` : 'Terminal'}
            state={state}
            chevron
            onPress={() => router.navigate(`/terminal/${hostId}/${terminal.id.toString()}`)}
          />
        );
      })}
      {worktree.asleep.map((tab) => (
        <Row
          key={tab.key}
          faded
          mark={tab.agent ? <AgentMark agent={tab.agent} size={16} /> : null}
          title={asleepName(tab)}
          detail={
            waking === tab.key
              ? 'Waking on your Mac…'
              : tab.sinceMs > NEVER
                ? `Asleep since ${new Date(Number(tab.sinceMs)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${Math.round(Number(tab.freedBytes) / 1_048_576)} MB freed`
                : 'Stopped with ket’s host · tap to start it again'
          }
          detailColor={t.faint}
          state={waking === tab.key ? WAKING : ASLEEP}
          chevron={canWake}
          onPress={canWake ? () => onWake(tab.key) : undefined}
        />
      ))}
      {adds ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => router.push(`/new/${hostId}?worktree=${encodeURIComponent(worktree.id)}`)}
          activeOpacity={PRESSED}
          style={styles.add}
        >
          <View style={styles.addMark}>
            <Plus size={16} color={t.dim} />
          </View>
          <Text style={styles.addText}>New session or shell</Text>
        </TouchableOpacity>
      ) : null}
    </Card>
  );
}

/** How long a program has been running, in a few characters. */
function runningFor(since: bigint, now: number): string {
  const seconds = Math.max(0, Math.floor((now - Number(since)) / 1000));
  if (seconds < 60) return 'under a minute';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h`;
  return `${Math.floor(seconds / 86400)} d`;
}

/** The pull request a worktree's branch is open as: where it stands — a row
 * that opens its own screen, from a desktop that can read one — its checks,
 * what failed first and what passed folded away, and what its last action
 * from the foot said. */
function PullRequest({
  pr,
  said,
  onOpen,
}: {
  pr: PullRequestSummary;
  said: { text: string; failed: boolean } | null;
  /** Opens its own screen: what was said on it, and what it changes. */
  onOpen?: () => void;
}) {
  const [everyCheck, setEveryCheck] = useState(false);
  const line = prLine(pr);
  const ordered = checksInOrder(pr);
  const settled = (state: CheckSummary_State) => state !== CheckSummary_State.FAILED && state !== CheckSummary_State.PENDING;
  const folded = everyCheck ? [] : ordered.filter((check) => settled(check.state));
  const shown = everyCheck ? ordered : ordered.filter((check) => !settled(check.state));

  return (
    <Card style={styles.list}>
      <Heading count={`#${pr.number.toString()}`}>Pull request</Heading>
      {onOpen ? (
        <Row small title="Conversation and changes" detail={line || undefined} chevron onPress={onOpen} />
      ) : line ? (
        <Prose style={styles.changesNote}>{line}</Prose>
      ) : null}
      {shown.map((check, at) => (
        <Row
          key={`${at}:${check.name}`}
          small
          title={check.name}
          state={checkWord(check.state)}
          onPress={check.url ? () => void Linking.openURL(check.url) : undefined}
        />
      ))}
      {folded.length > 0 ? (
        <TouchableOpacity
          accessibilityRole="button"
          onPress={() => setEveryCheck(true)}
          activeOpacity={PRESSED}
          style={styles.more}
        >
          <Text style={styles.moreText}>
            {folded.length === 1 ? 'Show 1 more check' : `Show ${folded.length} more checks`}
          </Text>
        </TouchableOpacity>
      ) : null}
      {said ? (
        <Prose color={said.failed ? t.failed : undefined} style={styles.changesNote}>
          {said.text}
        </Prose>
      ) : null}
    </Card>
  );
}

/** How many of the project's pull requests show before the rest are asked for. */
const FIRST_PULL_REQUESTS = 3;

/** The pull requests open in the worktree's project that its account opened
 * (desktop 1.44), as the Worktrees list's PRs filter has them: an agent
 * often opens its pull requests from checkouts of its own, on branches no
 * worktree is on. Each opens its own screen, with its actions. The
 * worktree's own, in its card above, is left out. Read while this screen is
 * the one showing, so a merge made on a pull request's screen is gone on the
 * way back; the desktop keeps a read half a minute. Nothing for a project
 * not on GitHub. */
function ProjectPullRequests({
  conn,
  hostId,
  projectId,
  projectName,
  worktreeId,
  focused,
  acted,
  ended,
}: {
  conn: HostConnection;
  hostId: string;
  projectId: string;
  projectName: string;
  worktreeId: string;
  focused: boolean;
  /** See `ConnectionState.pullRequestsActed`. */
  acted: number;
  /** See `ConnectionState.pullRequestsEnded`. */
  ended: ReadonlyMap<string, PullRequestSummary_State>;
}) {
  const now = useNow();
  // Read again each minute in view, and once a pull request changes from
  // here: one merged, by an agent or on GitHub, is listed so.
  const minute = Math.floor(now / 60_000);
  // The last read, if any, while GitHub is asked again; `null` while it is
  // first asked; `false` for a project not on it.
  const [read, setRead] = useState(() => {
    const kept = conn.pullRequestsKept([projectId], true);
    return kept ? cardRead(kept, projectId, worktreeId) : null;
  });
  const [all, setAll] = useState(false);

  useEffect(() => {
    if (!focused) return;
    let stopped = false;
    conn
      .pullRequests([projectId], true, false)
      .then((list) => {
        if (!stopped) setRead(cardRead(list, projectId, worktreeId));
      })
      .catch((e: unknown) => {
        if (!stopped) setRead({ rows: [], own: false, error: reasonOf(e) });
      });
    return () => {
      stopped = true;
    };
  }, [conn, projectId, worktreeId, focused, acted, minute]);

  if (read === false) return null;
  const rows = read?.rows ?? [];
  const shown = all ? rows : rows.slice(0, FIRST_PULL_REQUESTS);
  const rest = rows.length - shown.length;

  return (
    <Card style={styles.list}>
      <Heading count={read && rows.length > 0 ? rows.length : undefined}>Pull requests</Heading>
      {read === null ? <PullRequestsSkeleton /> : null}
      {read?.error ? (
        <Prose color={t.failed} style={styles.changesNote}>
          {sentence(read.error)}
        </Prose>
      ) : read && rows.length === 0 ? (
        <Prose style={styles.changesNote}>
          {read.own ? `You have no others open in ${projectName}.` : `You have none open in ${projectName}.`}
        </Prose>
      ) : null}
      {shown.map((row) => (
        <PullRequestListRow
          key={pullRequestKey(row)}
          row={endedHere(row, projectId, ended)}
          now={now}
          onPress={() => router.push(pullRequestHref(hostId, projectId, row))}
        />
      ))}
      {rest > 0 ? (
        <TouchableOpacity accessibilityRole="button" onPress={() => setAll(true)} activeOpacity={PRESSED} style={styles.more}>
          <Text style={styles.moreText}>{`Show ${rest} more`}</Text>
        </TouchableOpacity>
      ) : null}
    </Card>
  );
}

/** `projectId`'s section of `list` as the card draws it: the pull requests
 * but `worktreeId`'s own, which its screen shows above, and whether it had
 * one — or `false` for a project not on GitHub. */
function cardRead(
  list: PullRequestList,
  projectId: string,
  worktreeId: string,
): { rows: PullRequestRow[]; own: boolean; error: string } | false {
  const section = list.projects.find((s) => s.projectId === projectId);
  if (!section || section.notOnGithub) return false;
  const rows = section.rows.filter((row) => row.worktreeId !== worktreeId);
  return { rows, own: rows.length < section.rows.length, error: section.error };
}

/** How wide each pull request's title and the line under it run while they
 * are read. */
const PULL_REQUEST_LINES = [
  { title: '72%', detail: '46%' },
  { title: '58%', detail: '38%' },
  { title: '66%', detail: '52%' },
] as const;

/** The card's rows while GitHub is asked: a mark, a title and a line under
 * it, on a row's own insets. */
function PullRequestsSkeleton() {
  const beat = useSkeletonBeat();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading pull requests">
      {PULL_REQUEST_LINES.map((line, at) => (
        <Pulse key={at} beat={beat} index={at} style={styles.prSkeleton}>
          <View style={styles.addMark}>
            <View style={styles.prSkeletonMark} />
          </View>
          <View style={styles.prSkeletonText}>
            <View style={[skeleton.bar, skeleton.name, { width: line.title }]} />
            <View style={[skeleton.bar, skeleton.detail, { width: line.detail }]} />
          </View>
        </Pulse>
      ))}
    </View>
  );
}

/** The comments written on the worktree's diff, waiting to go to its agent
 * as one review (desktop 1.14): each opens its file's diff, and Send to agent
 * sends them all — see lib/review.ts. Nothing while there are none. */
function Review({ conn, hostId, worktreeId }: { conn: HostConnection; hostId: string; worktreeId: string }) {
  const comments = useReview(hostId, worktreeId);
  const [sending, setSending] = useState(false);
  // How the last send went, said only until the review changes again.
  const [sent, setSent] = useState<{ text: string; failed: boolean; after: typeof comments } | null>(null);
  const said = sent && sent.after === comments ? sent : null;
  if (comments.length === 0 && !said) return null;

  const send = async () => {
    setSending(true);
    setSent(null);
    const result = await sendReview(conn, hostId, worktreeId);
    setSent({ ...result, after: review.list(hostId, worktreeId) });
    setSending(false);
  };
  const clear = () =>
    Alert.alert(`Clear ${commentsSaid(comments.length)}?`, 'They are not sent to the agent.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: () => review.remove(hostId, worktreeId),
      },
    ]);

  return (
    <Card style={styles.list}>
      <Heading count={comments.length > 0 ? comments.length : undefined}>Review</Heading>
      {comments.map((comment) => (
        <Row
          key={comment.id}
          small
          title={comment.path.split('/').pop() ?? comment.path}
          detail={[comment.lines, comment.comment.split('\n')[0]].filter(Boolean).join(' · ')}
          meta={
            <IconButton label="Remove from the review" onPress={() => review.remove(hostId, worktreeId, [comment.id])}>
              <Close size={16} color={t.faint} />
            </IconButton>
          }
          onPress={() =>
            router.push(`/diff/${hostId}/${encodeURIComponent(worktreeId)}?path=${encodeURIComponent(comment.path)}`)
          }
        />
      ))}
      {said ? (
        <Prose color={said.failed ? t.failed : undefined} style={styles.changesNote}>
          {said.text}
        </Prose>
      ) : null}
      {comments.length > 0 ? (
        <View style={styles.actions}>
          <Button
            kind="primary"
            title={sending ? 'Sending…' : 'Send to agent'}
            disabled={sending}
            style={styles.grow}
            onPress={() => void send()}
          />
          <Button kind="ghost" title="Clear" disabled={sending} onPress={clear} />
        </View>
      ) : null}
    </Card>
  );
}

/** The prompt's title, in the words for what the tool does. */
function asking(agent: string, tool: string): string {
  switch (tool) {
    case 'Bash':
      return `${agent} wants to run a command`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `${agent} wants to edit a file`;
    case 'Write':
      return `${agent} wants to write a file`;
    case 'Read':
      return `${agent} wants to read a file`;
    case 'WebFetch':
      return `${agent} wants to open a page`;
    case 'WebSearch':
      return `${agent} wants to search the web`;
    case 'AskUserQuestion':
    case 'request_user_input':
    case 'Dialog':
      return `${agent} has a question`;
    case 'ExitPlanMode':
      return `${agent} has a plan ready`;
    // OpenCode's own permissions, which have no tool of Claude's to be named
    // for: a path outside the worktree, and the same call made again and again.
    case 'external_directory':
      return `${agent} wants to work outside the project`;
    case 'doom_loop':
      return `${agent} wants to repeat the same call`;
    default:
      return `${agent} wants to use ${tool}`;
  }
}

const styles = StyleSheet.create({
  page: { padding: size.gutter, paddingTop: 0, gap: size.gutter, paddingBottom: 32 },
  pad: { padding: 14 },
  grow: { flex: 1 },
  askHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  askTitle: { fontFamily: font.proseSemibold, fontSize: size.body, color: t.text },
  well: { ...surface.well, borderRadius: size.radius, paddingHorizontal: 12, paddingVertical: 11 },
  wellText: { fontFamily: font.chrome, fontSize: scaled(13), lineHeight: scaled(20), color: t.text },
  list: { padding: 8, gap: 2 },
  actions: { flexDirection: 'row', gap: 8, padding: 4, paddingTop: 8 },
  choices: { flexDirection: 'row', gap: 8 },
  changesNote: { padding: 8 },
  // In from the edge a row's name starts at.
  more: { minHeight: size.rowSm, justifyContent: 'center', paddingHorizontal: 14, borderRadius: size.radiusRow },
  moreText: { fontFamily: font.prose, fontSize: size.detail, color: t.dim },
  // A row's mark and name, a little shorter: an action, not a tab.
  add: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: MARK_GAP,
    paddingLeft: ROW_INSET,
    paddingRight: 12,
    borderRadius: size.radiusRow,
  },
  addMark: { width: MARK_SLOT, alignItems: 'center' },
  // A row's height, insets and mark, as `Row` has them.
  prSkeleton: { minHeight: size.row, flexDirection: 'row', alignItems: 'center', gap: MARK_GAP, paddingHorizontal: ROW_INSET },
  prSkeletonMark: { width: 16, height: 16, borderRadius: 8, backgroundColor: t.selection },
  prSkeletonText: { flex: 1, minWidth: 0, gap: 7 },
  addText: { fontFamily: font.prose, fontSize: size.body, color: t.dim },
});
