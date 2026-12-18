// The Live Activity: one per paired Mac, on the Lock Screen, in the Dynamic
// Island and in CarPlay, with how many of its agents are waiting on you,
// failed, running or unread, and the one that needs you. targets/live-activity
// draws it; modules/ket-activity starts, updates and ends it.
//
// The app starts a Mac's activity, while ket is in front, the one time iOS
// lets it, and from then on the Mac alone keeps it current, with pushes
// through Apple's tokens for it, which lib/push.ts gives the Mac with the
// phone's registration. Connected or not: a locked phone can keep its
// connection while iOS has stopped the app, so the app can't be the one to
// update it. When none is showing, the Mac starts one itself. So the phone
// keeps one only where the Mac can carry it: a Mac from 1.50, with notices
// on, and ends it otherwise. iOS has a switch of its own for an app's Live
// Activities, so ket has none.

import { Activity, type HostSnapshot, type WorktreeSummary } from '@ket/remote';
import { NativeModule, requireOptionalNativeModule } from 'expo';
import { AppState, Platform } from 'react-native';

import { everyWorktree, isUnread } from './activity';
import type { HostConnection } from './connection';

type Events = {
  onStartToken(event: { token: string }): void;
  onToken(event: { id: string; host: string; token: string }): void;
  onState(event: { id: string; host: string; state: string }): void;
};

declare class KetActivity extends NativeModule<Events> {
  enabled(): boolean;
  startToken(): string;
  list(): { id: string; host: string; token: string }[];
  start(host: string, view: string): Promise<string>;
  update(id: string, view: string): Promise<void>;
  end(id: string, view: string, dismissAfterSeconds: number): Promise<void>;
}

/** Missing from a build made before the module was, from Expo Go, and off
 * iOS: there is no activity then. */
const native: KetActivity | null = Platform.OS === 'ios' ? requireOptionalNativeModule<KetActivity>('KetActivity') : null;

/** The first desktop protocol minor that carries the activity on. */
const ACTIVITY_MINOR = 50;


/** The most of a prompt's subject shown, "…" included, as the Mac cuts it. */
const MOST_CODE = 60;

/** What the activity shows of one Mac. The Mac counts the same, by the same
 * rules, and seals it into its pushes, so the activity reads the same
 * whichever of them last set it. */
export interface ActivityView {
  v: 1;
  waiting: number;
  failed: number;
  running: number;
  unread: number;
  /** The first worktree waiting, else the first that failed. */
  needs: { worktree: string; says: string; code?: string } | null;
}

/** Each worktree counted once, by the first of waiting, failed, running and
 * unread that it is. A program at work, a dev server, is not running. */
export function viewOf(snapshot: HostSnapshot | null): ActivityView {
  const view: ActivityView = { v: 1, waiting: 0, failed: 0, running: 0, unread: 0, needs: null };
  let waiting: WorktreeSummary | undefined;
  let failed: WorktreeSummary | undefined;
  for (const { worktree } of everyWorktree(snapshot)) {
    if (worktree.activity === Activity.BLOCKED) {
      view.waiting += 1;
      waiting ??= worktree;
    } else if (worktree.activity === Activity.FAILED) {
      view.failed += 1;
      failed ??= worktree;
    } else if (worktree.activity === Activity.WORKING || worktree.activity === Activity.MERGING) {
      view.running += 1;
    } else if (isUnread(worktree)) {
      view.unread += 1;
    }
  }
  if (waiting) view.needs = { worktree: waiting.name, ...asking(waiting) };
  else if (failed) view.needs = { worktree: failed.name, says: 'failed' };
  return view;
}

/** What a waiting worktree says, for the prompt its waiting notice names
 * on the Mac (`asking` in crates/ket-core/src/host/phones/live_activity.rs). */
function asking(worktree: WorktreeSummary): { says: string; code?: string } {
  const prompt = worktree.question;
  if (!prompt) return { says: 'is waiting on you' };
  if (prompt.plan) return { says: 'has a plan for you' };
  if (prompt.asks.length > 0) return { says: 'has a question' };
  if (prompt.tool === 'Bash') return { says: 'wants to run', code: cut(prompt.subject.split('\n')[0]?.replace(/\r$/, '') ?? '') };
  return { says: `wants to use ${prompt.tool}`, code: cut(prompt.subject) };
}

/** `text` cut to MOST_CODE characters, "…" included; none when empty. */
function cut(text: string): string | undefined {
  const chars = [...text];
  if (chars.length === 0) return undefined;
  return chars.length <= MOST_CODE ? text : `${chars.slice(0, MOST_CODE - 1).join('')}…`;
}

/** Whether the activity is wanted at all: notices are on. */
let wanted: () => boolean = () => false;
/** The Macs whose activity is being started or ended. */
const moving = new Set<string>();

/** Starts `conn`'s Mac's activity when one of its agents is at work or
 * waiting and none is showing, and ends one nothing would keep current: the
 * notices turned off, or a Mac from before 1.50. Everything between is the
 * Mac's. */
export function showActivity(conn: HostConnection): void {
  if (!native || moving.has(conn.id)) return;
  const { status, snapshot, hostMinor, upSince } = conn.state;
  const shown = native.list().find((activity) => activity.host === conn.id);
  let move: (() => Promise<unknown>) | undefined;
  if (shown) {
    const kept = wanted() && (status !== 'connected' || hostMinor >= ACTIVITY_MINOR);
    if (!kept) move = () => native.end(shown.id, JSON.stringify(viewOf(null)), 0);
  } else if (status === 'connected' && snapshot && upSince !== null && wanted() && hostMinor >= ACTIVITY_MINOR) {
    const view = viewOf(snapshot);
    if (view.waiting + view.running > 0 && AppState.currentState === 'active' && native.enabled()) {
      move = () => native.start(conn.id, JSON.stringify(view));
    }
  }
  if (!move) return;
  moving.add(conn.id);
  void move()
    .catch(() => {
      // Ended meanwhile, or refused: tried again on the next look.
    })
    .then(() => moving.delete(conn.id));
}

/** Ends the activities of Macs no longer paired: nothing would keep them
 * current. */
export function endUnpaired(hosts: readonly string[]): void {
  for (const shown of native?.list() ?? []) {
    if (!hosts.includes(shown.host)) void native?.end(shown.id, JSON.stringify(viewOf(null)), 0).catch(() => {});
  }
}

/** Whether a Mac is to be asked for the activity: iOS's switch for ket's is on. */
export function activitiesEnabled(): boolean {
  return native?.enabled() ?? false;
}

/** What a Mac is given with this phone's registration, in hex: the token
 * that starts an activity, for every Mac, and the update token of the one
 * that follows this Mac. Empty when there is none. */
export function activityTokens(host: string): { start: string; token: string } {
  if (!native) return { start: '', token: '' };
  return { start: native.startToken(), token: native.list().find((activity) => activity.host === host)?.token ?? '' };
}

/** Follows the activities, called once when the app starts. `changed` tells
 * the Macs again: a new token, or an activity ended, which takes its token
 * with it. `on` says whether notices are on. */
export function startLiveActivity(follow: {
  connections: () => readonly HostConnection[];
  on: () => boolean;
  changed: () => void;
}): void {
  if (!native) return;
  wanted = follow.on;
  native.addListener('onStartToken', follow.changed);
  native.addListener('onToken', follow.changed);
  native.addListener('onState', follow.changed);
  // One held back while ket was away starts as it comes back to the front.
  AppState.addEventListener('change', (next) => {
    if (next === 'active') for (const conn of follow.connections()) showActivity(conn);
  });
}
