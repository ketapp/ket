// A pull request's page, as the desktop reads it from GitHub (1.43), put in
// the order and the words its screen draws: what was said, oldest first,
// each thread under the review it began in; how its checks stand in a line;
// how long ago, and how long something took.

import {
  CheckSummary_State,
  type PullRequestCheck,
  type PullRequestComment,
  type PullRequestPage,
  type PullRequestReview,
  PullRequestReview_Verdict,
  type PullRequestSummary,
  PullRequestSummary_Review,
  PullRequestSummary_State,
  type PullRequestThread,
} from '@ket/remote';

import { PROJECT_COLORS, t } from './theme';

/** One thing said on a pull request. A thread stands alone only when the
 * review it began in is not among those read. */
export type Said =
  | { kind: 'review'; at: number; review: PullRequestReview; threads: PullRequestThread[] }
  | { kind: 'comment'; at: number; comment: PullRequestComment }
  | { kind: 'thread'; at: number; thread: PullRequestThread };

/** Everything said on the page after its description, oldest first: each
 * review with the threads it began, and the comments under the pull request.
 * A reply in a thread is a review of its own on GitHub, with no words and
 * nothing begun; it is in its thread, and not here. */
export function timeline(page: PullRequestPage): Said[] {
  const known = new Set(page.reviews.map((review) => review.id));
  const begun = new Map<string, PullRequestThread[]>();
  const said: Said[] = [];
  for (const thread of page.threads) {
    if (thread.comments.length === 0) continue;
    if (known.has(thread.reviewId)) begun.set(thread.reviewId, [...(begun.get(thread.reviewId) ?? []), thread]);
    else said.push({ kind: 'thread', at: Number(thread.comments[0].atMs), thread });
  }
  for (const review of page.reviews) {
    const threads = begun.get(review.id) ?? [];
    const silent = review.verdict === PullRequestReview_Verdict.COMMENTED && !review.body.trim() && threads.length === 0;
    if (!silent) said.push({ kind: 'review', at: Number(review.atMs), review, threads });
  }
  for (const comment of page.comments) said.push({ kind: 'comment', at: Number(comment.atMs), comment });
  return said.sort((a, b) => a.at - b.at);
}

/** The threads still open on each file, by its path. */
export function openThreads(page: PullRequestPage | null): Map<string, number> {
  const open = new Map<string, number>();
  for (const thread of page?.threads ?? []) {
    if (!thread.resolved) open.set(thread.path, (open.get(thread.path) ?? 0) + 1);
  }
  return open;
}

/** How a review left the pull request, after its writer's name. */
export function verdictWords(verdict: PullRequestReview_Verdict): string {
  switch (verdict) {
    case PullRequestReview_Verdict.APPROVED:
      return 'approved';
    case PullRequestReview_Verdict.CHANGES_REQUESTED:
      return 'requested changes';
    case PullRequestReview_Verdict.DISMISSED:
      return 'review dismissed';
    default:
      return 'reviewed';
  }
}

/** What a fact about a pull request is about, which picks its glyph. */
export type FactKind = 'merged' | 'closed' | 'draft' | 'review' | 'passed' | 'failing' | 'running' | 'behind' | 'threads';

/** One fact about where a pull request stands: its words, and the colour
 * of its glyph when it signals something. */
export type Fact = { kind: FactKind; word: string; color?: string };

/** Where the pull request stands, as facts under its title: whether it is
 * open, its review, its checks, its base, and the threads still open — the
 * page's own count when it is read, the desktop's last count of comments
 * before. */
export function stateFacts(pr: PullRequestSummary, page: PullRequestPage | null): Fact[] {
  const facts: Fact[] = [];
  if (pr.state === PullRequestSummary_State.MERGED) facts.push({ kind: 'merged', word: 'Merged', color: t.merging });
  else if (pr.state === PullRequestSummary_State.CLOSED) facts.push({ kind: 'closed', word: 'Closed', color: t.failed });
  else if (pr.draft) facts.push({ kind: 'draft', word: 'Draft' });
  if (pr.review === PullRequestSummary_Review.APPROVED) facts.push({ kind: 'review', word: 'Approved', color: t.running });
  else if (pr.review === PullRequestSummary_Review.CHANGES_REQUESTED) facts.push({ kind: 'review', word: 'Changes requested', color: t.failed });
  else if (pr.review === PullRequestSummary_Review.REVIEW_REQUIRED) facts.push({ kind: 'review', word: 'Review required' });

  const counted = pr.checks.filter((check) => check.state !== CheckSummary_State.SKIPPED);
  const count = (state: CheckSummary_State) => counted.filter((check) => check.state === state).length;
  const failed = count(CheckSummary_State.FAILED);
  const pending = count(CheckSummary_State.PENDING);
  if (failed > 0) {
    const word = failed === counted.length ? `${failed} failing` : `${failed} of ${counted.length} failing`;
    facts.push({ kind: 'failing', word, color: t.failed });
  } else if (pending > 0) {
    facts.push({ kind: 'running', word: pending === 1 ? '1 check running' : `${pending} checks running`, color: t.modified });
  } else if (counted.length > 0) {
    facts.push({ kind: 'passed', word: counted.length === 1 ? '1 check passed' : `${counted.length} checks passed`, color: t.running });
  }

  if (pr.behind) facts.push({ kind: 'behind', word: `Behind ${pr.base || 'its base'}` });
  const open = page ? page.threads.filter((thread) => !thread.resolved).length : pr.unresolvedComments;
  if (open > 0) facts.push({ kind: 'threads', word: `${open} unresolved`, color: t.attention });
  return facts;
}

/** The page's checks in the order a person wants them: what failed, what is
 * still running, what passed, what said nothing. */
export function checksOrdered(checks: PullRequestCheck[]): PullRequestCheck[] {
  const order = [CheckSummary_State.FAILED, CheckSummary_State.PENDING, CheckSummary_State.PASSED];
  const rank = (state: CheckSummary_State) => {
    const at = order.indexOf(state);
    return at === -1 ? order.length : at;
  };
  return [...checks].sort((a, b) => rank(a.state) - rank(b.state));
}

/** What a check's row says under its name: its workflow, and how long it
 * took or has been running. */
export function checkDetail(check: PullRequestCheck, now: number): string {
  return [check.workflow, checkTiming(check, now)].filter(Boolean).join(' · ');
}

function checkTiming(check: PullRequestCheck, now: number): string {
  const started = Number(check.startedMs);
  const done = Number(check.completedMs);
  if (!started) return '';
  switch (check.state) {
    case CheckSummary_State.FAILED:
      return done ? `failed after ${took(done - started)}` : '';
    case CheckSummary_State.PENDING: {
      const minutes = Math.floor(Math.max(0, now - started) / 60_000);
      return minutes < 1 ? 'running for under a minute' : minutes < 60 ? `running for ${minutes} min` : `running for ${Math.floor(minutes / 60)} h`;
    }
    case CheckSummary_State.PASSED:
      return done ? took(done - started) : '';
    default:
      return '';
  }
}

/** How long something ran: "48s", "6m 12s", "1h 4m". */
export function took(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

/** How long ago `at` was: "just now", "38 min ago", "2 h ago", "3 d ago",
 * and past a week the day. Empty when GitHub did not say when. */
export function ago(at: number, now: number): string {
  if (!at) return '';
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  if (seconds < 7 * 86_400) return `${Math.floor(seconds / 86_400)} d ago`;
  return new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** A person's colour, for the tile their initial stands in: one of ket's
 * project colours, always the same for the same login. Nothing is fetched
 * from GitHub to draw them. */
export function authorColor(login: string): string {
  let sum = 0;
  for (const letter of login) sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9973;
  return PROJECT_COLORS[1 + (sum % (PROJECT_COLORS.length - 1))];
}
