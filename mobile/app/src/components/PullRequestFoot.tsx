// A pull request's actions from a screen's foot: its first thing to do —
// its failed checks or its review comments handed to the agent, or the merge,
// or for a draft, marking it ready for review where the merge would be.
// The worktree's screen docks it, and so does the pull request's own, opened
// by number too, which has no agent to hand work to. The rest of what a pull
// request allows, opening it on GitHub too, waits in the menu.
//
// The merge button asks how in a menu it grows up into, unless the phone
// remembers the repository's way, when one press merges. A merge plays out
// in the foot: the button rounds into a capsule that turns while it merges;
// merged, the capsule becomes a toast on the raised fill, lifts off the foot,
// and floats away as the foot goes. It never stands ready to merge again in
// between.

import { type PullRequestMergeMethod, type PullRequestSummary, PullRequestSummary_State } from '@ket/remote';
import { router, useIsFocused, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import Animated, { Easing, Keyframe, ReduceMotion } from 'react-native-reanimated';

import type { AddressedComments, HostConnection, PullRequestAt } from '../lib/connection';
import { landed as landedTap } from '../lib/haptics';
import { useHostState } from '../lib/hosts';
import { confirmIdentity } from '../lib/lock';
import { type MergeWay, mergeWays, repositoryOf, useRememberedWay, type Way } from '../lib/merge-ways';
import { type PrActions, prActions } from '../lib/pr-actions';
import { size, t } from '../lib/theme';
import { ButtonMenu, type Place, placeOf } from './FloatMenu';
import { Check, CheckCircle, Comment, Merge, Rebase, Squash } from './icons';
import { Button, ProgressToast } from './ui';

/** How long a merge made here shows landed before the foot may go, however
 * soon the desktop says it merged: long enough to read. */
const LANDED_HOLD_MS = 1400;
/** How long it shows landed at most: a pull request still open after this
 * (a merge queue took it) gets its foot back. */
const LANDED_SHOWN_MS = 15_000;

/** Opens the chat of `terminal` on `host`, or goes back to it when it is the
 * screen under this one: a chat's worktree button brings you here, and
 * opening the same chat again stacked a second copy of it on top, with the
 * first still running underneath. Each round from a chat to its worktree and
 * back added two more. `navigate` for a row that can be tapped twice before
 * the chat is up: the second tap finds the chat on top and opens nothing. */
export function useToChat(): (host: string, terminal: bigint, how?: 'push' | 'navigate') => void {
  const navigation = useNavigation();
  return (host, terminal, how = 'push') => {
    const stack = navigation.getState();
    const under = stack ? stack.routes[stack.index - 1] : undefined;
    const params = under?.params as { host?: string; terminal?: string } | undefined;
    if (under?.name === 'session/[host]/[terminal]' && params?.host === host && params.terminal === terminal.toString()) {
      router.back();
      return;
    }
    router[how](`/session/${host}/${terminal.toString()}`);
  };
}

/** What a pull request's actions are doing and have said: see
 * {@link usePullRequest}. */
export type PullRequestActions = ReturnType<typeof usePullRequest>;

/** A pull request's actions, as the foot offers them: what is being done,
 * what the last one said, and the doing. Idle with no pull request. `at`
 * names it, a worktree's or a project's by number, which has no agent to
 * hand work to; `done` runs once an action has landed. */
export function usePullRequest(
  pr: PullRequestSummary | undefined,
  conn: HostConnection | null,
  at: PullRequestAt,
  terminal: bigint | null,
  done?: () => void,
) {
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);
  // The pull request merged from here, by its number, and whether it is
  // still in its moment: see `LANDED_HOLD_MS`.
  const [landed, setLanded] = useState<bigint | null>(null);
  const [holding, setHolding] = useState(false);
  useEffect(() => {
    if (landed === null) return;
    const hold = setTimeout(() => setHolding(false), LANDED_HOLD_MS);
    const shown = setTimeout(() => setLanded(null), LANDED_SHOWN_MS);
    return () => {
      clearTimeout(hold);
      clearTimeout(shown);
    };
  }, [landed]);
  const merged = landed !== null && pr?.number === landed;
  const hostState = useHostState(conn, useIsFocused());
  const toChat = useToChat();
  const allowed: PrActions =
    pr && hostState ? prActions(pr, hostState.hostMinor) : { fix: false, address: false, merge: false, update: false, ready: false, reopen: false };
  const can = typeof at === 'string' ? allowed : { ...allowed, fix: false, address: false };

  // Handed to the agent: off to its conversation to watch it work — or, for
  // one by number, to the worktree it went to — or word of where the
  // handing stands when there is none to open.
  const handOver = async (kind: 'checks' | 'comments', run: () => Promise<AddressedComments>) => {
    if (!conn) return;
    setBusy(kind);
    setSaid(null);
    const handed = await run().catch((e: unknown) => ({ why: e instanceof Error ? e.message : String(e) }));
    setBusy(null);
    if ('why' in handed) {
      setSaid({ text: handed.why, failed: true });
      return;
    }
    const what = kind === 'checks' ? 'failed checks' : 'review comments';
    if (handed.starting) {
      setSaid({
        text: `ket on ${conn.state.host.name || 'your Mac'} is still starting the agent. It gets the ${what} once it's up.`,
        failed: false,
      });
      return;
    }
    if (handed.worktreeId) {
      router.push(`/worktree/${conn.id}/${encodeURIComponent(handed.worktreeId)}`);
      return;
    }
    if (terminal !== null) {
      toChat(conn.id, terminal);
      return;
    }
    setSaid({ text: `The agent on ${conn.state.host.name || 'your Mac'} has the ${what}.`, failed: false });
  };

  const act = async (label: string, run: () => Promise<string | null>) => {
    setBusy(label);
    setSaid(null);
    const why = await run().catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    setBusy(null);
    if (why) setSaid({ text: why, failed: true });
    else done?.();
  };

  // The merge's progress takes the foot at once, as the merge menu folds
  // into it, and gives it back if you aren't let through.
  const mergeWith = (method: PullRequestMergeMethod) => {
    if (!pr || !conn) return;
    setBusy('merge');
    setSaid(null);
    void (async () => {
      if (!(await confirmIdentity(`Merge #${pr.number.toString()}`))) {
        setBusy(null);
        return;
      }
      await act('merge', async () => {
        const why = await conn.mergePullRequest(at, method);
        if (!why) {
          setLanded(pr.number);
          setHolding(true);
          landedTap();
        }
        return why;
      });
    })();
  };
  return { can, busy, said, handOver, act, mergeWith, merged, landing: merged && holding };
}

/** Whether a screen docks the foot for `pr`: while it is open, and while a
 * merge made here is still in its moment, however soon it reads merged. */
export function footShown(pr: PullRequestSummary, actions: PullRequestActions): boolean {
  return pr.state === PullRequestSummary_State.OPEN || actions.landing;
}

/** What the foot leads with for a pull request that allows `can`, by the
 * key the menu has it under: the menu beside the foot leaves that one out. */
export function footLead(can: PrActions): 'fix' | 'address' | 'merge' | 'ready' | null {
  return can.fix ? 'fix' : can.address ? 'address' : can.merge ? 'merge' : can.ready ? 'ready' : null;
}

/** The foot of a screen showing an open pull request. */
export function PullRequestFoot({
  pr,
  conn,
  at,
  actions,
}: {
  pr: PullRequestSummary;
  conn: HostConnection;
  at: PullRequestAt;
  actions: PullRequestActions;
}) {
  const { can, busy, handOver, act, mergeWith, merged } = actions;
  const phase = merged ? 'merged' : busy === 'merge' ? 'merging' : 'idle';

  // How to merge: asked in a menu the button grows into, unless the phone
  // remembers this repository's way, when one press merges and the chevron
  // beside it asks again.
  const ways = mergeWays(pr);
  const repo = repositoryOf(pr.url);
  const [remembered, remember] = useRememberedWay(repo?.key ?? null);
  const usual = ways.find((w) => w.way === remembered) ?? null;
  // Where the button is while it is its menu: the whole foot's width.
  const [menu, setMenu] = useState<Place | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [keep, setKeep] = useState(false);
  const leadRef = useRef<ViewInstance>(null);
  const askHow = () =>
    placeOf(leadRef.current, (button) => {
      setKeep(usual !== null);
      setMenu(button);
      setMenuOpen(true);
    });
  const pick = (way: MergeWay) => {
    setMenuOpen(false);
    remember(keep ? way.way : null);
    mergeWith(way.method);
  };

  // Only a worktree's hands work to an agent: `can` says none for one by number.
  const worktreeId = typeof at === 'string' ? at : '';
  const key = footLead(can);
  const lead =
    key === 'fix'
      ? {
          title: busy === 'checks' ? 'Reading the checks…' : 'Fix checks with agent',
          icon: <CheckCircle size={16} color={t.onAccent} />,
          onPress: () => void handOver('checks', () => conn.fixChecks(worktreeId)),
        }
      : key === 'address'
        ? {
            title: busy === 'comments' ? 'Reading the comments…' : 'Address comments with agent',
            icon: <Comment size={16} color={t.onAccent} />,
            onPress: () => void handOver('comments', () => conn.addressComments(worktreeId)),
          }
        : key === 'ready'
          ? {
              title: busy === 'ready' ? 'Marking ready…' : 'Ready for review',
              icon: <Check size={16} color={t.onAccent} />,
              onPress: () => void act('ready', () => conn.readyPullRequest(at)),
            }
          : null;
  // The merge, named for the way it goes when the phone remembers one.
  const mergeTitle = usual ? usual.label : 'Merge pull request';
  const mergeIcon = usual ? <WayIcon way={usual.way} size={16} color={t.onAccent} /> : <Merge size={16} color={t.onAccent} />;
  const into = pr.base ? ` into ${pr.base}` : '';
  const words = phase === 'merged' ? `Merged${into}` : `Merging #${pr.number.toString()}${into}…`;
  // Nothing to do here: what the pull request allows is all in the menu.
  if (phase === 'idle' && !lead && key !== 'merge') return null;
  return (
    <Animated.View style={foot.dock} exiting={phase === 'merged' ? TOAST_AWAY : undefined}>
      {phase !== 'idle' ? (
        <View style={foot.grow}>
          <ProgressToast words={words} done={phase === 'merged'} />
        </View>
      ) : key === 'merge' ? (
        <View ref={leadRef} collapsable={false} style={[foot.grow, menu !== null && styles.hidden]}>
          <Button
            kind="primary"
            title={mergeTitle}
            icon={mergeIcon}
            more={usual ? { label: 'Other ways to merge', onPress: () => askHow() } : undefined}
            disabled={busy !== null}
            onPress={() => (usual ? mergeWith(usual.method) : askHow())}
          />
        </View>
      ) : lead ? (
        <Button kind="primary" title={lead.title} icon={lead.icon} disabled={busy !== null} style={foot.grow} onPress={lead.onPress} />
      ) : null}
      {menu && key === 'merge' ? (
        <ButtonMenu
          open={menuOpen}
          onClose={() => setMenuOpen(false)}
          onGone={() => setMenu(null)}
          anchor={menu}
          landing={menu}
          label={`Merge #${pr.number.toString()}`}
          face={{ title: mergeTitle, icon: mergeIcon, more: usual !== null }}
          sections={[
            {
              title: `Merge #${pr.number.toString()}${into}`,
              items: ways.map((w) => ({
                key: w.way,
                label: w.label,
                detail: w.detail,
                mark: <WayIcon way={w.way} size={20} color={t.text} />,
                selected: w.way === usual?.way,
                icon: w.way === usual?.way ? <Check size={16} color={t.text} /> : undefined,
                onPress: () => pick(w),
              })),
            },
          ]}
          setting={repo ? { label: `Remember for ${repo.name}`, detail: 'Next time, one press merges', on: keep, onChange: setKeep } : undefined}
        />
      ) : null}
    </Animated.View>
  );
}

/** A way to merge's glyph. */
function WayIcon({ way, size: px, color }: { way: Way; size: number; color: string }) {
  const Glyph = way === 'squash' ? Squash : way === 'rebase' ? Rebase : Merge;
  return <Glyph size={px} color={color} />;
}

/** The toast going with the foot: up and out. */
const TOAST_AWAY = new Keyframe({
  0: { opacity: 1, transform: [{ translateY: 0 }] },
  100: { opacity: 0, transform: [{ translateY: -24 }], easing: Easing.in(Easing.quad) },
})
  .duration(320)
  .reduceMotion(ReduceMotion.System);

/** The gap between what a foot holds side by side. */
const FOOT_GAP = 8;

const styles = StyleSheet.create({
  // The button while it is its menu, drawn over the screen in its place.
  hidden: { opacity: 0 },
});

/** A screen's foot: its buttons docked under the list, clear of the home
 * indicator. */
export const foot = StyleSheet.create({
  dock: { flexDirection: 'row', gap: FOOT_GAP, paddingHorizontal: size.gutter, paddingTop: size.gutter, paddingBottom: 34 },
  grow: { flex: 1 },
});
