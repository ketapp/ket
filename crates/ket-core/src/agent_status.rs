//! What each pane's agent last said about itself — the one store of it.
//!
//! The process that runs an agent owns what is known about it, and
//! everything that shows it reads a [`AgentStatusSnapshot`] of that. With
//! the ket host enabled that process is the host, for the terminals it runs;
//! otherwise it is the window. Either way it is this type, so both modes mean
//! the same thing by a status.
//!
//! Keyed by pane — the `KET_PANE_KEY` a terminal hands its agent — rather
//! than by worktree. A worktree holds several panes, and two agents side by
//! side used to overwrite each other's reports: a `Ctrl-C` in one could not
//! even find its own turn to stop. The worktree is an attribute, which
//! [`crate::activity::Tracker`] rolls panes up by.
//!
//! Agent-agnostic. Claude Code and Codex share one [`HookEvent`] vocabulary,
//! so the only per-agent parts are Codex's worktree repair ([`Self::route`])
//! and which cancel sources an agent has: Codex reports `Interrupt` itself,
//! Claude Code reports nothing at all when a turn is cancelled.
//!
//! # Cancellation
//!
//! A cancel is a verdict on the lead agent, latched: the store holds it
//! against the same turn's restatements that arrive after it — a
//! `PostToolUse` delivered late would otherwise turn a cancelled pane
//! straight back to thinking. Hook times are when ket *received* a report,
//! not when the agent sent it, so ordering cannot come from timestamps; the
//! latch is what does it.
//!
//! A verdict comes from a Codex `Interrupt`, a `Ctrl-C` typed at a working
//! lead, or a phone's interrupt. A bare Escape is not one — it also dismisses
//! menus and clears input — so it stays an unlatched guess that the next
//! real report replaces outright. See [`StatusStore::escape`].

use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::activity::{MIN_TOOL_VISIBLE_MS, REPORT_LINGERS_MS};
use crate::agent_hooks::{HookEvent, HookReport, PROMPT_TOOLS, PermissionQuestion};
use crate::event::AgentState;
use crate::subagents::{Roster, Subagent};

/// The pane a report with no pane of its own is filed under, followed by its
/// worktree: an agent ket did not launch, placed by its working directory.
const UNPLACED: &str = "worktree:";

/// How long after a permission prompt goes up a call starting beside it is
/// still one dispatched *with* the call that asked, rather than after the
/// prompt was answered — see [`StatusStore::report`].
///
/// An agent runs a batch's calls side by side: every `PreToolUse` fires at
/// once, and one call's `PermissionRequest` follows its own within the time
/// its hook takes to return. Blocked on the prompt, the agent starts nothing
/// more. So a call starting this long after the prompt went up is the next
/// one the model asked for, which it could only do once the prompt was
/// answered. Generous against the hooks' own run time; a prompt is up for
/// seconds at the least.
pub(crate) const PROMPT_SIBLINGS_MS: u64 = 2_000;

/// The most sessions a pane keeps to hand back to — see
/// [`PaneAgentStatus::holds`]. Runs nest a level or two; this only bounds a
/// pane whose runs keep being killed before they say they ended.
const NESTED_MAX: usize = 8;

/// Who decided a turn was cancelled.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CancelSource {
    /// The agent said so itself: Codex's `Interrupt`.
    Provider,
    /// `Ctrl-C` typed into the pane while its lead was working.
    CtrlC,
    /// A paired phone's interrupt, which the host types as `Ctrl-C`.
    Phone,
}

/// A cancelled turn, held against that turn's late reports — see the module
/// docs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelVerdict {
    /// Who cancelled it.
    pub source: CancelSource,
    /// When.
    pub at_ms: u64,
}

/// The tool call a lead last started, kept so a call that finishes between
/// two redraws is still seen — see [`MIN_TOOL_VISIBLE_MS`].
///
/// In the store rather than decided on the way in, because a snapshot may
/// carry a call's start and its end at once: a reader that only ever sees the
/// state after both would otherwise never show the call at all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    /// What the agent said it was running.
    pub note: Option<String>,
    /// Whether it was `git` rewriting the worktree.
    pub mutating_git: bool,
    /// When it started.
    pub started_at_ms: u64,
    /// When it came back, once it has.
    pub ended_at_ms: Option<u64>,
}

/// One pane's agent, as its own hooks describe it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaneAgentStatus {
    /// The pane's stable key.
    pub pane: String,
    /// The worktree its rows roll up under.
    pub worktree: String,
    /// Which agent.
    pub agent: String,
    /// The agent's own session id, when it has sent one.
    pub session: Option<String>,
    /// Where the lead is in its lifecycle.
    pub state: AgentState,
    /// What the lead said about that state, if anything.
    pub note: Option<String>,
    /// Whether the lead's tool in flight is `git` rewriting the worktree.
    pub mutating_git: bool,
    /// When the lead was last heard from. Never refreshed by a snapshot being
    /// passed on — only by the agent.
    pub at_ms: u64,
    /// The lead's latest turn milestone, for ordering worktrees without
    /// moving them on every tool call. Updated on a prompt, a turn ending,
    /// or entering a wait for input. Zero in snapshots from older hosts.
    #[serde(default)]
    pub recency_at_ms: u64,
    /// A cancelled turn, while it is held.
    pub cancel: Option<CancelVerdict>,
    /// See [`ToolCall`].
    pub last_tool: Option<ToolCall>,
    /// What the lead is waiting on a person to allow, while it waits and its
    /// hook said. See [`crate::agent_hooks::PermissionQuestion`].
    #[serde(default)]
    pub question: Option<PermissionQuestion>,
    /// The last permission prompt a person answered, and how — what the
    /// window offers to remember as a rule. See [`Answered`].
    #[serde(default)]
    pub answered: Option<Answered>,
    /// The prompt a screen-read dialog is covering, kept to put back when
    /// the dialog goes — see [`StatusStore::screen_dialog`]. The host's
    /// own; never sent on.
    #[serde(skip)]
    pub(crate) covered: Option<PermissionQuestion>,
    /// Whether the screen-read dialog was drawn over an idle pane rather
    /// than a waiting one — Codex's "Implement this plan?", after its
    /// `Stop` — so the pane is idle again when the dialog goes.
    #[serde(skip)]
    pub(crate) covered_idle: bool,
    /// Whether the lead is compacting its conversation: it said it started
    /// one, and has said nothing since. Claude follows a compaction with
    /// `PostCompact` and a `SessionStart`; Codex, Grok and OpenCode with
    /// `PostCompact`.
    #[serde(default)]
    pub compacting: bool,
    /// Whether the lead has finished a turn nobody has looked at since: set
    /// when its turn ends, cleared by [`StatusStore::seen`] when a window or
    /// a phone shows the pane. A prompt sent to it leaves this alone.
    #[serde(default)]
    pub unread: bool,
    /// The limit this pane's session is stopped at: its last turn was
    /// refused because the plan, or one model's share of it, ran out. Set
    /// from the host's ledger — see [`crate::limits::Ledger`] — rather than
    /// by any report, and still set after the window has reset: whether the
    /// session can go on is read from the limit's own reset time.
    #[serde(default)]
    pub limit: Option<crate::limits::Limit>,
    /// What the lead left running in the background, and what of that ended
    /// a moment ago. Set by the host from the pane's process tree — see
    /// [`crate::jobs`] — rather than by any report.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub jobs: Vec<crate::jobs::Job>,
    /// A Codex subagent's prompt standing as this pane's — see
    /// [`crate::codex_subagent_prompt`]. The host's own; never sent on.
    #[serde(skip)]
    pub(crate) codex_asker: Option<crate::codex_subagent_prompt::Asker>,
    /// The sessions this pane was lent away from, each to a run started
    /// inside its turn: oldest first, each with its agent — see
    /// [`Self::holds`]. The host's own; never sent on.
    #[serde(skip)]
    pub(crate) displaced: Vec<(String, String)>,
    /// Whether the session holding the pane has said it ended, so that the
    /// next one to start in it displaces nothing.
    #[serde(skip)]
    pub(crate) ended: bool,
    pub(crate) roster: Roster,
}

/// A permission prompt that has been answered: allowed when the call it
/// held went ahead, refused when the agent said it was denied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Answered {
    /// The prompt, as it was asked.
    pub question: PermissionQuestion,
    /// Whether it was allowed.
    pub allowed: bool,
    /// When the answer was seen.
    pub at_ms: u64,
}

/// A new prompt's id: never `0`, never the same twice in a run, and not the
/// same run to run — a phone that answers across a host restart must not
/// match a prompt it never saw.
pub(crate) fn next_question_id() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let _ = NEXT.compare_exchange(
        0,
        // Nanoseconds since the epoch, shifted clear of the count below.
        (std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(1, |since| since.as_nanos() as u64))
            | 1,
        Ordering::AcqRel,
        Ordering::Acquire,
    );
    NEXT.fetch_add(1, Ordering::AcqRel)
}

impl PaneAgentStatus {
    fn new(pane: String, worktree: String, agent: String, at_ms: u64) -> Self {
        Self {
            pane,
            worktree,
            agent,
            session: None,
            state: AgentState::Idle,
            note: None,
            mutating_git: false,
            at_ms,
            recency_at_ms: at_ms,
            cancel: None,
            last_tool: None,
            question: None,
            answered: None,
            limit: None,
            jobs: Vec::new(),
            covered: None,
            covered_idle: false,
            compacting: false,
            unread: false,
            codex_asker: None,
            displaced: Vec::new(),
            ended: false,
            roster: Roster::default(),
        }
    }

    /// The lead's state as it should read at `now_ms`: the last tool call
    /// in place of "thinking" until it has been on screen for
    /// [`MIN_TOOL_VISIBLE_MS`], and otherwise exactly what was reported.
    ///
    /// Returns the state, its note, the git flag and when it began.
    pub fn shown(&self, now_ms: u64) -> (AgentState, Option<String>, bool, u64) {
        match &self.last_tool {
            Some(tool)
                if self.state == AgentState::Thinking
                    && now_ms.saturating_sub(tool.started_at_ms) < MIN_TOOL_VISIBLE_MS =>
            {
                (
                    AgentState::ExecutingTool,
                    tool.note.clone(),
                    tool.mutating_git,
                    tool.started_at_ms,
                )
            }
            _ => (self.state, self.note.clone(), self.mutating_git, self.at_ms),
        }
    }

    /// When anything in the pane — the lead or one of its subagents — was
    /// last heard from.
    pub fn heard_at_ms(&self) -> u64 {
        self.roster
            .heard_at_ms()
            .map_or(self.at_ms, |child| child.max(self.at_ms))
    }

    /// The subagents the lead has running.
    pub fn subagents(&self) -> Vec<Subagent> {
        self.roster.rows(&self.pane).collect()
    }

    /// Whether a report at `at_ms` finds this lead still believable without
    /// help — fresh, or in a state it leaves only by saying so.
    fn stands_at(&self, at_ms: u64) -> bool {
        at_ms.saturating_sub(self.heard_at_ms()) < REPORT_LINGERS_MS || settled(self.state)
    }

    /// Applies a cancel verdict: the lead stops, and so does everything the
    /// turn had running that sends no stop of its own.
    fn cancel_now(&mut self, source: CancelSource, at_ms: u64) {
        self.stop(at_ms, "the turn was cancelled");
        self.cancel = Some(CancelVerdict { source, at_ms });
    }

    /// Stops the lead without latching anything — the shared half of a
    /// verdict and of Escape's guess. `why` names the caller for the log,
    /// should this take a prompt down with it — see [`prompt_left`].
    fn stop(&mut self, at_ms: u64, why: &'static str) {
        if let Some(asked) = self.question.as_ref() {
            prompt_left(&self.pane, &self.agent, asked, why);
        }
        self.state = AgentState::Idle;
        self.note = None;
        self.question = None;
        self.covered = None;
        self.covered_idle = false;
        self.mutating_git = false;
        self.at_ms = at_ms;
        self.recency_at_ms = self.recency_at_ms.max(at_ms);
        // Whatever it was running belonged to the turn that has just ended,
        // and showing it for the rest of its minimum would undo this.
        self.last_tool = None;
        // So did its subagents, which send no stop when cancelled. One
        // running in the background that survived comes back with its next
        // event.
        self.roster.clear();
    }

    /// Whether a lead's `report` is from the session holding this pane,
    /// once the pane has moved to whichever session the report says should
    /// hold it. A report that is gives the pane its agent and session.
    ///
    /// Only a new session's `SessionStart` moves an occupied pane to it. An
    /// initial prompt still establishes an empty pane, but every agent ket
    /// installs hooks for announces its session start; accepting a prompt as
    /// a later handoff would let a delayed prompt from the old session take
    /// the pane back. Anything else from another session is the old one
    /// still talking after a `/clear`, a resume or a new agent, and would
    /// overwrite the new one.
    ///
    /// Not so for a run started inside the holder's turn: an agent that the
    /// tab's agent ran from its shell — Codex asking `claude -p` for a
    /// review — inherits the tab's environment, and so names its pane. Its
    /// `SessionStart` moved the tab for good, and every prompt the tab's own
    /// agent raised after it was dropped as the old session's, with no
    /// notice and no change of status. So a session that starts while the
    /// holder is mid-turn is lent the pane, the holder is kept in
    /// [`Self::displaced`], and the run's `SessionEnd` hands the pane back.
    /// One that starts after the holder ended or between its turns — a
    /// `/clear`, a resume, the next agent in a tab whose last one quit —
    /// displaces nothing. A run killed before its `SessionEnd` keeps the
    /// pane until it no longer stands: then the next report from the
    /// session it took the pane from takes it back.
    fn holds(&mut self, report: &HookReport) -> bool {
        let held = self.session.clone().filter(|id| !id.is_empty());
        let from = report.session.as_deref().filter(|id| !id.is_empty());
        let Some((held, from)) = held.zip(from) else {
            self.take(report);
            return true;
        };
        if held == from {
            match report.event {
                HookEvent::SessionStart => self.ended = false,
                HookEvent::SessionEnd => match self.displaced.pop() {
                    Some((session, agent)) => {
                        tracing::info!(
                            pane = %self.pane,
                            ended = from,
                            back = %session,
                            "the session lent a pane ended: it goes back"
                        );
                        // The end itself still applies: the run is over,
                        // and the next word from the session it goes back
                        // to says what that one is doing.
                        self.session = Some(session);
                        self.agent = agent;
                        return true;
                    }
                    None => self.ended = true,
                },
                _ => {}
            }
            self.take(report);
            return true;
        }
        if report.event == HookEvent::SessionStart {
            self.displaced.retain(|(id, _)| id != from);
            if !self.ended
                && (working(self.state) || self.state == AgentState::AwaitingPermission)
                && self.displaced.len() < NESTED_MAX
            {
                tracing::info!(
                    pane = %self.pane,
                    held = %held,
                    started = from,
                    "a session started inside the holder's turn: the pane is lent to it"
                );
                self.displaced.push((held, self.agent.clone()));
            }
            self.ended = false;
            self.take(report);
            return true;
        }
        let Some(at) = self.displaced.iter().position(|(id, _)| id == from) else {
            return false;
        };
        // A session the pane was taken from has ended under the run that
        // holds it: one of two runs side by side, or the tab's own agent
        // quitting while its run carries on. Nothing to hand back to.
        if report.event == HookEvent::SessionEnd {
            self.displaced.remove(at);
            return false;
        }
        if self.stands_at(report.at_ms) {
            return false;
        }
        tracing::info!(
            pane = %self.pane,
            held = %held,
            back = from,
            "the session lent a pane went quiet mid-turn: it goes back"
        );
        self.displaced.truncate(at);
        // A verdict on the run's turn, not this one's.
        self.cancel = None;
        self.take(report);
        true
    }

    /// Gives the pane the agent and session `report` is from.
    fn take(&mut self, report: &HookReport) {
        self.agent.clone_from(&report.agent);
        if report.session.is_some() {
            self.session.clone_from(&report.session);
        }
    }
}

/// Every pane's status at one moment, as the owner sends it to its readers.
///
/// Whole rather than a patch: there are a handful of panes, replacing them is
/// atomic, and a reader that reconnects cannot have missed an update.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatusSnapshot {
    /// Which run of the owner this came from. A new host is a new epoch.
    pub epoch: u64,
    /// Bumped on every change within an epoch.
    pub revision: u64,
    /// Every pane the owner knows about.
    pub panes: Vec<PaneAgentStatus>,
    /// The worktrees marked unread from a worktree menu — see
    /// [`StatusStore::mark_unread`].
    #[serde(default)]
    pub marked: Vec<String>,
}

impl AgentStatusSnapshot {
    /// Whether this should replace `current`: anything from another epoch
    /// does, and within one only a later revision.
    ///
    /// Another epoch is not compared by age: it is a host's start time, and
    /// a clock set back would lock a window out of the new host. A replaced
    /// connection's late snapshot is stopped before it gets here instead —
    /// see `host::client`.
    pub fn supersedes(&self, current: Option<&Self>) -> bool {
        current
            .is_none_or(|current| self.epoch != current.epoch || self.revision > current.revision)
    }
}

/// A worktree the owner can place a working directory in.
#[derive(Debug, Clone)]
struct Registered {
    id: String,
    path: PathBuf,
    canonical: PathBuf,
}

/// The canonical store — see the module docs.
#[derive(Debug, Default)]
pub struct StatusStore {
    epoch: u64,
    revision: u64,
    panes: BTreeMap<String, PaneAgentStatus>,
    /// Which pane each agent session was last seen in, for reports that
    /// arrive without a pane this owner has.
    sessions: HashMap<String, String>,
    /// Where each worktree is on disk — see [`Self::route`].
    worktrees: Vec<Registered>,
    /// The worktree each Codex thread works in, by session, as its own
    /// thread-level events place it — see [`Self::route`].
    threads: HashMap<String, String>,
    /// See [`Self::mark_unread`].
    marked: BTreeSet<String>,
    /// See [`Self::take_ended`].
    ended: Vec<TurnEnd>,
}

/// The most turn ends kept for [`StatusStore::take_ended`]. A store nobody
/// drains — a window's own, with the host doing the reading — forgets the
/// oldest rather than growing.
const ENDED_MAX: usize = 64;

/// A turn of a pane's agent that has just ended — see
/// [`StatusStore::take_ended`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TurnEnd {
    /// The pane it ended in.
    pub pane: String,
    /// That pane's worktree.
    pub worktree: String,
    /// The agent whose turn it was.
    pub agent: String,
    /// The agent's session, when it has said.
    pub session: Option<String>,
    /// When the report of it arrived. With the session, this names the turn:
    /// whatever is worked out about it afterwards applies only while the
    /// pane's status still carries both.
    pub at_ms: u64,
    /// How it ended: `Stop`, `StopFailure` or `Interrupt`.
    pub event: HookEvent,
    /// What a `StopFailure` said went wrong, when it said.
    pub failure: Option<crate::limits::Failure>,
}

impl TurnEnd {
    /// The end `report` brought to the turn `entry` was in.
    fn of(entry: &PaneAgentStatus, report: &HookReport) -> Self {
        Self {
            pane: entry.pane.clone(),
            worktree: entry.worktree.clone(),
            agent: entry.agent.clone(),
            session: entry.session.clone(),
            at_ms: report.at_ms,
            event: report.event,
            failure: report.failure.as_deref().cloned(),
        }
    }
}

impl StatusStore {
    /// An empty store for one run of its owner.
    pub fn new(epoch: u64) -> Self {
        Self {
            epoch,
            ..Self::default()
        }
    }

    /// Replaces the worktrees [`Self::route`] can place a directory in.
    pub fn set_worktrees(&mut self, worktrees: impl IntoIterator<Item = (String, PathBuf)>) {
        self.worktrees = worktrees
            .into_iter()
            .map(|(id, path)| Registered {
                canonical: path.canonicalize().unwrap_or_else(|_| path.clone()),
                id,
                path,
            })
            .collect();
    }

    /// Binds a resumed agent session to the pane ket is opening for it.
    ///
    /// Codex may report with the pane saved in the original session. The
    /// session id in its payload is stable across resumes, so this explicit
    /// launch-time fact wins before the first report is routed.
    pub fn bind_session(&mut self, session: &str, pane: &str) {
        if !session.is_empty() && !pane.is_empty() {
            self.sessions.insert(session.to_owned(), pane.to_owned());
        }
    }

    /// The session bound to `pane` — see [`Self::bind_session`] — for a pane
    /// nothing has reported from yet. OpenCode says nothing on resuming a
    /// session until a message is typed to it.
    pub fn bound_session(&self, pane: &str) -> Option<String> {
        self.sessions
            .iter()
            .find(|(_, bound)| bound.as_str() == pane)
            .map(|(session, _)| session.clone())
    }

    /// Corrects the inherited worktree on a Codex report.
    ///
    /// Codex may keep serving threads from a shared process. A thread opened
    /// in another checkout then inherits the process's original
    /// `KET_WORKTREE_ID`, even though Codex puts the thread's real `cwd` in
    /// its events. That fact wins whenever it names a known worktree. Only
    /// the worktree moves: the pane is the process that sent the report,
    /// which is where a keystroke cancelling it goes.
    ///
    /// Only a thread-level event's `cwd` is the thread's, though. On a tool
    /// call or a permission prompt it is the command's own `workdir` — a
    /// check run in the main checkout, say — and placing the report there
    /// moved the whole pane, prompt and all, to a worktree its tab is not
    /// in: the phone looks for a pane's prompt under the pane's worktree,
    /// and showed neither the prompt nor the wait. Those events take the
    /// worktree the thread's own events last placed it in, as
    /// [`Self::report`] learns it, and otherwise keep the one they came
    /// with. One that came with none — a thread this store has not seen
    /// since the host started, in a Codex started outside ket — still falls
    /// back to its `cwd`, rather than being dropped.
    pub fn route(&self, report: &mut HookReport) {
        if !report.agent.eq_ignore_ascii_case("codex") {
            return;
        }
        if command_scoped(report.event) {
            if let Some(thread) = report
                .session
                .as_deref()
                .and_then(|session| self.threads.get(session))
            {
                report.worktree = Some(thread.clone());
                return;
            }
            if report.worktree.is_some() {
                return;
            }
        }
        let Some(cwd) = report.cwd.as_deref() else {
            return;
        };
        let resolved = cwd.canonicalize().unwrap_or_else(|_| cwd.to_path_buf());
        if let Some(found) = self
            .worktrees
            .iter()
            .find(|w| w.path == *cwd || w.canonical == resolved)
        {
            report.worktree = Some(found.id.clone());
        }
    }

    /// Takes one report from an agent's hook. `known` says whether a pane key
    /// names a terminal this owner runs.
    ///
    /// A report with no worktree is dropped: ket's hooks are installed
    /// globally, so they also fire for sessions in directories ket knows
    /// nothing about. Returns whether anything changed.
    pub fn report(&mut self, report: &HookReport, known: impl Fn(&str) -> bool) -> bool {
        let mut report = report.clone();
        self.route(&mut report);
        // Where a Codex thread works, for its tool calls and prompts to be
        // placed by — see `route`. Only the thread's own events say so: a
        // subagent's may come from another checkout, and would carry the
        // lead's later prompts there with it.
        if report.agent.eq_ignore_ascii_case("codex")
            && !command_scoped(report.event)
            && report.subagent.is_none()
            && let (Some(session), Some(worktree)) = (
                report.session.as_deref().filter(|id| !id.is_empty()),
                report.worktree.as_deref(),
            )
        {
            if report.event == HookEvent::SessionEnd {
                self.threads.remove(session);
            } else {
                self.threads.insert(session.to_owned(), worktree.to_owned());
            }
        }
        let Some(worktree) = report.worktree.clone() else {
            dropped("", &report, "it names no worktree ket knows");
            return false;
        };
        let Some(pane) = self.resolve_pane(&report, &worktree, &known) else {
            return false;
        };
        let changed = self.apply(pane.clone(), worktree, &report);
        if changed {
            if let Some(session) = report.session.as_deref().filter(|id| !id.is_empty()) {
                self.sessions.insert(session.to_owned(), pane);
            }
            self.revision += 1;
        }
        changed
    }

    /// Which pane a report is about.
    ///
    /// The pane it names, when that is one of ours; else the pane its session
    /// was last seen in, while that is still ours. A report that names a pane
    /// neither way places — one whose terminal has already closed, say — is
    /// left unfiled rather than guessed at: filed anyway, a late tool call
    /// from a closed pane would light its worktree for the whole linger.
    /// One that names no pane at all is an agent ket did not launch, placed
    /// by its working directory, and has a pane of its worktree's.
    fn resolve_pane(
        &self,
        report: &HookReport,
        worktree: &str,
        known: &impl Fn(&str) -> bool,
    ) -> Option<String> {
        let named = report.pane.as_deref().filter(|pane| !pane.is_empty());
        let session = report.session.as_deref().filter(|id| !id.is_empty());

        if let Some(pane) = named.filter(|pane| known(pane)) {
            return Some(pane.to_owned());
        }
        if let Some(bound) = session
            .and_then(|id| self.sessions.get(id))
            .filter(|pane| known(pane))
        {
            return Some(bound.clone());
        }
        match named {
            Some(pane) => {
                dropped(pane, report, "it names a pane this owner does not run");
                None
            }
            None => Some(format!("{UNPLACED}{worktree}")),
        }
    }

    fn apply(&mut self, pane: String, worktree: String, report: &HookReport) -> bool {
        let at_ms = report.at_ms;

        if self
            .panes
            .get(&pane)
            .is_some_and(|entry| foreign(entry, report))
        {
            dropped(
                &pane,
                report,
                "it is from another agent run inside this tab",
            );
            return false;
        }

        // A subagent's report is about the subagent, never the lead: its tool
        // calls used to overwrite the lead's note, and one of several parallel
        // subagents stopping set the lead back to thinking.
        if let Some(child) = report.subagent.as_deref() {
            let entry = match self.panes.entry(pane) {
                Entry::Occupied(slot) => slot.into_mut(),
                Entry::Vacant(slot) => {
                    let pane = slot.key().clone();
                    let mut lead =
                        PaneAgentStatus::new(pane, worktree.clone(), report.agent.clone(), at_ms);
                    lead.state = AgentState::ExecutingTool;
                    slot.insert(lead)
                }
            };
            // A subagent only runs under a lead that is working. One ket has
            // not heard from — it was restarted mid-run — is taken to be.
            if !entry.stands_at(at_ms) {
                entry.state = AgentState::ExecutingTool;
                entry.note = None;
                entry.mutating_git = false;
                entry.at_ms = at_ms;
                entry.last_tool = None;
                entry.cancel = None;
            }
            entry.worktree = worktree;
            let was_blocked = entry.roster.blocked();
            entry.roster.child(child, report);
            crate::codex_subagent_prompt::child(entry, child, report);
            if !was_blocked && entry.roster.blocked() {
                entry.recency_at_ms = entry.recency_at_ms.max(at_ms);
            }
            return true;
        }

        // Codex asks its own questions through a tool call. Its PreToolUse
        // means the question menu is on screen, and PostToolUse means the
        // person answered it. Codex 0.160.0 registers this as a plain tool
        // named `request_user_input`, which is the name its hook sends.
        // Keep the event as PreTool for tool accounting, but show this one
        // call as a wait rather than active work.
        let state = if report.agent.eq_ignore_ascii_case("codex")
            && report.event == HookEvent::PreTool
            && report.tool_name.as_deref() == Some("request_user_input")
        {
            Some(AgentState::AwaitingPermission)
        } else {
            report.event.state()
        };
        let entry = match self.panes.entry(pane) {
            Entry::Occupied(slot) => slot.into_mut(),
            // Nothing to say about a pane ket has never heard from.
            Entry::Vacant(_) if state.is_none() => return false,
            Entry::Vacant(slot) => {
                let pane = slot.key().clone();
                slot.insert(PaneAgentStatus::new(
                    pane,
                    worktree.clone(),
                    report.agent.clone(),
                    at_ms,
                ))
            }
        };

        // The prompt a waiting subagent raised, announced again at the lead.
        // It is the subagent's, and its row already says so.
        if report.event == HookEvent::Notification && entry.roster.blocked() {
            dropped(
                &entry.pane,
                report,
                "it restates a subagent's prompt at the lead",
            );
            return false;
        }
        if !entry.holds(report) {
            dropped(
                &entry.pane,
                report,
                "it is from a session this pane has moved on from",
            );
            return false;
        }
        entry.worktree = worktree;
        entry.roster.lead(report);
        // Whatever the lead says next, the compaction is over.
        entry.compacting = report.event == HookEvent::PreCompact;

        let Some(state) = state else {
            // A teammate going idle moves the roster and nothing else.
            return true;
        };

        if report.event == HookEvent::Interrupt {
            tracing::debug!(pane = %entry.pane, agent = %entry.agent, "turn cancelled: provider");
            entry.cancel_now(CancelSource::Provider, at_ms);
            let ended = TurnEnd::of(entry, report);
            self.ended(ended);
            return true;
        }

        if entry.cancel.is_some() {
            if restates_turn(report.event) {
                dropped(&entry.pane, report, "it is held against a cancelled turn");
                return false;
            }
            entry.cancel = None;
        }

        // A dialog read off the screen stands in for the prompt only while
        // the agent says nothing. Its own word — a call starting or
        // finishing, a new prompt, a stop — is about the prompt underneath,
        // so that one comes back before the report is read against it. The
        // next tick reads the screen afresh.
        if entry
            .question
            .as_ref()
            .is_some_and(|question| question.tool == crate::screen::DIALOG_TOOL)
            && report.event != HookEvent::Notification
        {
            entry.question = entry.covered.take();
            // Nothing was waiting under it: the agent was idle, and its
            // report says what it is now.
            if std::mem::take(&mut entry.covered_idle) {
                entry.state = AgentState::Idle;
            }
        }

        if crate::codex_subagent_prompt::lead(entry, report) {
            if matches!(report.event, HookEvent::Stop | HookEvent::StopFailure) {
                let ended = TurnEnd::of(entry, report);
                self.ended(ended);
            }
            return true;
        }

        // Another call's news while the lead waits on a person. Claude runs
        // calls that need no permission beside the one that does, and one of
        // those starting or finishing says nothing about the prompt still on
        // screen. Taken as the answer, it dropped the question: the next
        // `Notification` put the pane back to waiting with nothing to ask,
        // and a phone had no prompt to answer.
        //
        // With one exception, for Codex: a call *starting* well after a
        // permission went up — see [`PROMPT_SIBLINGS_MS`]. That is the
        // model's next call, and it means the prompt was answered at the
        // desk, however the call that asked reported it. Codex reports a
        // command it ran after an approval only once the command has
        // finished, and never for one that was still running when its call
        // came back; held as another call's, every report after the approval
        // was dropped, and the pane read "waiting" until its turn ended. A
        // call finishing proves nothing: the one beside the prompt can finish
        // while the prompt waits. Nor does a question, a plan or a dialog
        // move on this way — they are answered through their own hook or the
        // screen. Codex alone, because its `PreToolUse` is a call being
        // dispatched: Claude reports the approved call's own result, and
        // OpenCode reports an answer *as* the call starting, so with two of
        // its prompts outstanding the older one's answer would take the
        // newer one down.
        if entry.state == AgentState::AwaitingPermission
            && matches!(
                report.event,
                HookEvent::PreTool | HookEvent::PostTool | HookEvent::PostToolFailure
            )
            && let (Some(asked), Some(call)) = (entry.question.as_ref(), report.call.as_ref())
            && !answers(asked, call)
        {
            let next_call = report.event == HookEvent::PreTool
                && crate::agents::harness(&entry.agent).eq_ignore_ascii_case("codex")
                && asked.prompt.is_none()
                && at_ms.saturating_sub(entry.at_ms) >= PROMPT_SIBLINGS_MS;
            if !next_call {
                tracing::debug!(
                    pane = %entry.pane,
                    event = ?report.event,
                    "another call's report while a prompt is up"
                );
                return true;
            }
            // At info, like every other way a prompt leaves the store: a
            // prompt still on screen that ket has let go of is a person
            // waiting on a phone that shows nothing.
            tracing::info!(
                pane = %entry.pane,
                agent = %entry.agent,
                tool = %asked.tool,
                "a call started after a permission prompt: answered at the desk"
            );
        }

        // Narrowed to exactly a tool call coming back — see
        // `PaneAgentStatus::shown`. Matched on the event, not the state it
        // leads to: a failure, a refusal or a new prompt also reads
        // "thinking", and a failure on the heels of a tool call is the one
        // thing a row exists to surface fast, so those replace it at once.
        entry.last_tool = match state {
            AgentState::ExecutingTool => Some(ToolCall {
                note: report.note.clone(),
                mutating_git: report.mutating_git,
                started_at_ms: at_ms,
                ended_at_ms: None,
            }),
            AgentState::Thinking
                if report.event == HookEvent::PostTool
                    && entry.state == AgentState::ExecutingTool =>
            {
                entry.last_tool.take().map(|mut tool| {
                    tool.ended_at_ms.get_or_insert(at_ms);
                    tool
                })
            }
            _ => None,
        };
        // A permission prompt leaving the screen: the call it held going
        // ahead is the person allowing it, a refusal is them saying no.
        // Anything else — a stop, an interrupt — answers nothing worth
        // remembering. Questions and plans are not permissions.
        if entry.state == AgentState::AwaitingPermission
            && state != AgentState::AwaitingPermission
            && let Some(asked) = entry.question.as_ref().filter(|q| q.prompt.is_none())
        {
            let allowed = match report.event {
                HookEvent::PreTool | HookEvent::PostTool | HookEvent::PostToolFailure => report
                    .call
                    .as_deref()
                    .is_some_and(|call| answers(asked, call))
                    .then_some(true),
                HookEvent::PermissionDenied => Some(false),
                _ => None,
            };
            if let Some(allowed) = allowed {
                entry.answered = Some(Answered {
                    question: asked.clone(),
                    allowed,
                    at_ms,
                });
            }
        }

        // A `Notification` restating the wait says no more than that it
        // waits, and must not wipe what the `PermissionRequest` before it
        // said it was waiting on.
        let asked_before = entry.question.clone();
        entry.question = match state {
            AgentState::AwaitingPermission => report
                .question
                .as_deref()
                .cloned()
                .map(|mut question| {
                    question.id = next_question_id();
                    question
                })
                .or_else(|| {
                    (entry.state == AgentState::AwaitingPermission)
                        .then(|| entry.question.take())
                        .flatten()
                }),
            _ => None,
        };
        // Every prompt going up and every one a report takes down, at info:
        // the host's log is the record of what a phone was shown.
        match (asked_before.as_ref(), entry.question.as_ref()) {
            (before, Some(now)) if before.is_none_or(|before| before.id != now.id) => {
                tracing::info!(
                    pane = %entry.pane,
                    agent = %entry.agent,
                    event = ?report.event,
                    tool = %now.tool,
                    id = now.id,
                    "prompt up"
                );
            }
            (Some(before), None) => tracing::info!(
                pane = %entry.pane,
                agent = %entry.agent,
                event = ?report.event,
                tool = %before.tool,
                id = before.id,
                "prompt cleared by a report"
            ),
            _ => {}
        }
        // A report that replaced the dialog's question, or took the wait
        // away, took what it covered with it: the screen is read afresh.
        if entry
            .question
            .as_ref()
            .is_none_or(|question| question.tool != crate::screen::DIALOG_TOOL)
        {
            entry.covered = None;
            entry.covered_idle = false;
        }
        if report.event == HookEvent::UserPrompt
            || (state == AgentState::AwaitingPermission
                && entry.state != AgentState::AwaitingPermission)
            || (state == AgentState::Idle && entry.state != AgentState::Idle)
        {
            entry.recency_at_ms = entry.recency_at_ms.max(at_ms);
        }
        // The turn is over: there is an answer to read.
        if matches!(report.event, HookEvent::Stop | HookEvent::StopFailure) {
            entry.unread = true;
        }
        entry.state = state;
        entry.note.clone_from(&report.note);
        entry.mutating_git = report.mutating_git;
        entry.at_ms = at_ms;
        if matches!(report.event, HookEvent::Stop | HookEvent::StopFailure) {
            let ended = TurnEnd::of(entry, report);
            self.ended(ended);
        }
        true
    }

    /// Keeps `ended` for [`Self::take_ended`].
    fn ended(&mut self, ended: TurnEnd) {
        if self.ended.len() >= ENDED_MAX {
            self.ended.remove(0);
        }
        self.ended.push(ended);
    }

    /// The turns that have ended since this was last asked, oldest first.
    ///
    /// Why a turn ended is sometimes only in the agent's own files, and
    /// reading those has no place under the lock a report is applied with.
    /// So the store only notes that a turn ended; whoever holds it takes the
    /// notes with the lock and does the reading without it. A subagent's stop
    /// is not one of these: the lead's turn goes on.
    pub fn take_ended(&mut self) -> Vec<TurnEnd> {
        std::mem::take(&mut self.ended)
    }

    /// Says what limit pane `pane`'s session is stopped at, or that it is
    /// stopped at none. Returns whether that changed anything; a pane that
    /// is not there changes nothing.
    pub fn set_limit(&mut self, pane: &str, limit: Option<crate::limits::Limit>) -> bool {
        match self.panes.get_mut(pane) {
            Some(entry) if entry.limit != limit => {
                entry.limit = limit;
                self.revision += 1;
                true
            }
            _ => false,
        }
    }

    /// Says what pane `pane`'s lead has running in the background. Returns
    /// whether that changed anything; a pane that is not there changes
    /// nothing.
    pub fn set_jobs(&mut self, pane: &str, jobs: Vec<crate::jobs::Job>) -> bool {
        match self.panes.get_mut(pane) {
            Some(entry) if entry.jobs != jobs => {
                entry.jobs = jobs;
                self.revision += 1;
                true
            }
            _ => false,
        }
    }

    /// Marks `worktree` unread, as its row's menu does, or takes the mark
    /// off as someone comes to it. Its row has a dot while it is marked,
    /// whatever its panes say; their own answers are left alone either way.
    /// Returns whether that changed anything.
    pub fn mark_unread(&mut self, worktree: &str, unread: bool) -> bool {
        let changed = if unread {
            self.marked.insert(worktree.to_owned())
        } else {
            self.marked.remove(worktree)
        };
        self.revision += u64::from(changed);
        changed
    }

    /// Whether `worktree` is marked unread — see [`Self::mark_unread`].
    pub fn marked(&self, worktree: &str) -> bool {
        self.marked.contains(worktree)
    }

    /// Someone has `pane` in front of them: what its lead last said is read.
    /// Returns whether that changed anything.
    pub fn seen(&mut self, pane: &str) -> bool {
        let Some(entry) = self.panes.get_mut(pane).filter(|e| e.unread) else {
            return false;
        };
        entry.unread = false;
        self.revision += 1;
        true
    }

    /// A startup dialog shown before the agent has sent its first hook.
    pub(crate) fn startup_dialog(
        &mut self,
        pane: &str,
        worktree: &str,
        agent: &str,
        dialog: crate::screen::Dialog,
        now_ms: u64,
    ) -> bool {
        self.panes.entry(pane.to_owned()).or_insert_with(|| {
            PaneAgentStatus::new(
                pane.to_owned(),
                worktree.to_owned(),
                agent.to_owned(),
                now_ms,
            )
        });
        self.screen_dialog(pane, Some(dialog), now_ms)
    }

    /// What `pane`'s screen shows drawn over its prompt, or `None` when the
    /// screen shows the prompt again — see [`crate::screen`].
    ///
    /// A dialog takes the question's place while it is up, under
    /// [`crate::screen::DIALOG_TOOL`] with the dialog's own options, and the
    /// covered prompt comes back when it goes. A pane waiting or idle is
    /// read, never one at work: an idle pane waits on the dialog while it
    /// is up, and is idle again when it goes. Returns whether anything
    /// changed.
    pub fn screen_dialog(
        &mut self,
        pane: &str,
        dialog: Option<crate::screen::Dialog>,
        now_ms: u64,
    ) -> bool {
        let Some(entry) = self.panes.get_mut(pane) else {
            return false;
        };
        let showing_dialog = entry
            .question
            .as_ref()
            .is_some_and(|question| question.tool == crate::screen::DIALOG_TOOL);
        match dialog {
            Some(dialog) => {
                let idle = entry.state == AgentState::Idle;
                if entry.state != AgentState::AwaitingPermission && !idle {
                    return false;
                }
                let prompt = crate::agent_hooks::Prompt::Dialog {
                    title: dialog.title,
                    options: dialog.options,
                };
                // Asked by its title alone, a dialog's question line can be
                // empty: the same one is the same words and the same choices.
                let same = showing_dialog
                    && entry.question.as_ref().is_some_and(|q| {
                        q.subject.as_deref() == Some(dialog.question.as_str())
                            && q.prompt.as_ref() == Some(&prompt)
                    });
                if same {
                    return false;
                }
                if !showing_dialog {
                    entry.covered = entry.question.take();
                    entry.covered_idle = idle;
                    entry.state = AgentState::AwaitingPermission;
                    entry.recency_at_ms = entry.recency_at_ms.max(now_ms);
                }
                tracing::debug!(pane, agent = %entry.agent, ?prompt, "dialog on screen");
                entry.question = Some(PermissionQuestion {
                    tool: crate::screen::DIALOG_TOOL.to_owned(),
                    subject: Some(dialog.question),
                    id: next_question_id(),
                    prompt: Some(prompt),
                });
                entry.at_ms = now_ms;
            }
            None => {
                if !showing_dialog {
                    return false;
                }
                tracing::debug!(pane, agent = %entry.agent, "dialog gone from screen");
                entry.question = entry.covered.take();
                if std::mem::take(&mut entry.covered_idle) {
                    entry.state = AgentState::Idle;
                }
                entry.at_ms = now_ms;
            }
        }
        self.revision += 1;
        true
    }

    /// What `pane`'s screen shows, for a Codex subagent's prompt — see
    /// [`crate::codex_subagent_prompt::screen`]. Returns whether anything
    /// changed.
    pub fn codex_subagent_screen(&mut self, pane: &str, rows: &[String], now_ms: u64) -> bool {
        let changed = self
            .panes
            .get_mut(pane)
            .is_some_and(|entry| crate::codex_subagent_prompt::screen(entry, rows, now_ms));
        self.revision += u64::from(changed);
        changed
    }

    /// A cancel verdict from outside the agent: `Ctrl-C` or a phone.
    ///
    /// Only for a lead that is working. An interrupt typed at an idle prompt
    /// clears a half-written line, which is not a status's business, and one
    /// aimed at a build in another pane never reaches this one. Returns
    /// whether it applied.
    pub fn cancel(&mut self, pane: &str, source: CancelSource, now_ms: u64) -> bool {
        let Some(entry) = self.panes.get_mut(pane).filter(|e| working(e.state)) else {
            return false;
        };
        tracing::debug!(pane, agent = %entry.agent, ?source, "turn cancelled: inferred");
        entry.cancel_now(source, now_ms);
        self.revision += 1;
        true
    }

    /// Escape pressed at a working lead: a guess that the turn was cancelled.
    ///
    /// Not a verdict and not latched. It is Claude Code's own interrupt key,
    /// and Claude sends no hook when a turn is cancelled, so without it a
    /// cancelled Claude turn reads "thinking" until its evidence expires. But
    /// Escape also dismisses menus and clears input, so any real report that
    /// follows replaces this outright: a wrong guess costs one delivery.
    pub fn escape(&mut self, pane: &str, now_ms: u64) -> bool {
        let Some(entry) = self.panes.get_mut(pane).filter(|e| working(e.state)) else {
            return false;
        };
        tracing::debug!(pane, agent = %entry.agent, "turn stopped: escape");
        entry.stop(now_ms, "Escape was pressed");
        self.revision += 1;
        true
    }

    /// The prompt `question` has left the screen without a word from the
    /// agent: its held hook's script died while this store still showed the
    /// pane waiting on it.
    ///
    /// Claude sends no event for a question dismissed unanswered — Stop
    /// hooks do not fire on an interrupt — and a waiting state is settled,
    /// so without this the row would say "waiting" until the next prompt
    /// was typed. The same guess `escape` makes: Idle, because a dismissal
    /// ends the turn, and a desk answer whose hook Claude also killed is put
    /// right by the tool result that follows it within a second. Returns
    /// whether it applied: only to a pane waiting on that very question.
    pub fn prompt_gone(&mut self, pane: &str, question: &PermissionQuestion, now_ms: u64) -> bool {
        let Some(entry) = self.panes.get_mut(pane).filter(|e| {
            e.state == AgentState::AwaitingPermission
                && e.question
                    .as_ref()
                    .is_some_and(|asked| answers(asked, question))
        }) else {
            return false;
        };
        entry.stop(now_ms, "its held hook ended");
        self.revision += 1;
        true
    }

    /// Prompt `question` on `pane` was answered from a phone: ket pressed
    /// the agent's own key for `allowed`, so the pane is no longer waiting.
    ///
    /// The agent says so itself only with its next report — for an allowed
    /// command, when the command finishes — and until then the prompt reads
    /// as still up: a second tap on the phone passed as an answer and typed
    /// the key again. So the answer is taken in here, as the call's own
    /// report would take it: allowed is the call running, with the prompt's
    /// subject for its note until the `PreToolUse` replaces it; denied is
    /// the same guess `escape` makes, Idle, which the agent's refusal or
    /// stop puts right within a moment. Returns whether it applied: only
    /// to a pane waiting on that very permission, never on a question or a
    /// plan, which are answered through their hook.
    pub fn answered(&mut self, pane: &str, question: u64, allowed: bool, now_ms: u64) -> bool {
        let Some(entry) = self.panes.get_mut(pane).filter(|e| {
            e.state == AgentState::AwaitingPermission
                && e.question
                    .as_ref()
                    .is_some_and(|asked| asked.id == question && asked.prompt.is_none())
        }) else {
            return false;
        };
        if crate::codex_subagent_prompt::answered(entry, allowed, now_ms) {
            self.revision += 1;
            return true;
        }
        let Some(asked) = entry.question.take() else {
            return false;
        };
        tracing::info!(pane, agent = %entry.agent, tool = %asked.tool, allowed, "prompt answered from a phone");
        if allowed {
            entry.state = AgentState::ExecutingTool;
            entry.note = asked.subject.clone();
            entry.mutating_git = false;
            entry.at_ms = now_ms;
            entry.covered = None;
            entry.last_tool = Some(ToolCall {
                note: asked.subject.clone(),
                mutating_git: false,
                started_at_ms: now_ms,
                ended_at_ms: None,
            });
        } else {
            entry.stop(now_ms, "denied from a phone");
        }
        entry.answered = Some(Answered {
            question: asked,
            allowed,
            at_ms: now_ms,
        });
        self.revision += 1;
        true
    }

    /// Forgets a pane whose terminal has closed or exited.
    pub fn clear(&mut self, pane: &str) -> bool {
        if self.panes.remove(pane).is_none() {
            return false;
        }
        self.sessions.retain(|_, bound| bound != pane);
        self.revision += 1;
        true
    }

    /// Every pane, in key order.
    pub fn entries(&self) -> impl Iterator<Item = &PaneAgentStatus> {
        self.panes.values()
    }

    /// One pane.
    pub fn get(&self, pane: &str) -> Option<&PaneAgentStatus> {
        self.panes.get(pane)
    }

    /// Everything, for a reader.
    pub fn snapshot(&self) -> AgentStatusSnapshot {
        AgentStatusSnapshot {
            epoch: self.epoch,
            revision: self.revision,
            panes: self.panes.values().cloned().collect(),
            marked: self.marked.iter().cloned().collect(),
        }
    }
}

/// Whether `call`'s report is about the call `asked` is waiting on.
///
/// A question or a plan is matched on its tool alone. Its input on the way
/// back is not the input it asked with — the answers are written into an
/// `AskUserQuestion`'s, and a plan can be edited before it is approved — so a
/// subject compared there missed the answer, held every call after it as
/// "another call's", and left a working pane reading "waiting" until its turn
/// ended. A pane shows one prompt at a time, so the tool is enough. A
/// permission keeps its subject: the calls running beside one are often the
/// same tool.
pub(crate) fn answers(asked: &PermissionQuestion, call: &PermissionQuestion) -> bool {
    asked.tool == call.tool
        && (PROMPT_TOOLS.contains(&asked.tool.as_str()) || asked.subject == call.subject)
}

/// Whether a lead is mid-turn, so that stopping it means something.
fn working(state: AgentState) -> bool {
    matches!(state, AgentState::Thinking | AgentState::ExecutingTool)
}

/// Whether a live process is enough to keep saying this about an agent — see
/// [`crate::activity::Tracker`]'s linger rule.
///
/// A settled state is one the agent will not leave without saying so. An
/// unsettled one is mid-turn, and a turn can end without a word.
pub(crate) fn settled(state: AgentState) -> bool {
    match state {
        AgentState::Idle | AgentState::AwaitingPermission | AgentState::Authenticating => true,
        AgentState::Starting | AgentState::Thinking | AgentState::ExecutingTool => false,
    }
}

/// Whether an event's `cwd` can be a command's directory rather than its
/// thread's: a tool call, and a permission asked for one — see
/// [`StatusStore::route`].
fn command_scoped(event: HookEvent) -> bool {
    matches!(
        event,
        HookEvent::PreTool
            | HookEvent::PostTool
            | HookEvent::PostToolFailure
            | HookEvent::PermissionRequest
            | HookEvent::PermissionDenied
    )
}

/// A prompt leaving the store some other way than a report about it, at
/// info for the same reason as "prompt up": a prompt cleared while still on
/// screen is a person waiting on a phone that shows nothing, and the log is
/// how to tell which rule did it.
fn prompt_left(pane: &str, agent: &str, asked: &PermissionQuestion, why: &'static str) {
    tracing::info!(pane, agent, tool = %asked.tool, id = asked.id, why, "prompt cleared");
}

/// A report the store will not file. At info when it carries a prompt, the
/// one report whose loss leaves a person waiting on a phone that shows
/// nothing, so the log names the rule that dropped it; at debug otherwise,
/// since hooks send the rest by the hundred.
fn dropped(pane: &str, report: &HookReport, why: &'static str) {
    if report.question.is_some() {
        tracing::info!(
            pane,
            agent = %report.agent,
            event = ?report.event,
            tool = report.tool_name.as_deref().unwrap_or_default(),
            why,
            "prompt report dropped"
        );
    } else {
        tracing::debug!(pane, agent = %report.agent, event = ?report.event, why, "report dropped");
    }
}

/// Whether a report is from an agent other than the one a tab was opened
/// for: Codex run through Claude's shell, say, which inherits the tab's
/// environment and so names its pane. Its `SessionStart` would move the tab
/// to that run, which the tab's own agent then never moves back.
///
/// Other means a harness neither the tab's agent nor the one reporting from
/// it so far has. A shell tab has no agent of its own: quitting one agent
/// there and starting another is the tab moving on.
fn foreign(entry: &PaneAgentStatus, report: &HookReport) -> bool {
    let tab = entry.pane.split('|').nth(1).unwrap_or_default();
    let other = |agent: &str| {
        !crate::agents::harness(agent).eq_ignore_ascii_case(crate::agents::harness(&report.agent))
    };
    !tab.is_empty() && tab != "shell" && other(tab) && other(&entry.agent)
}

/// Whether an event is the cancelled turn still talking — ignored while a
/// verdict is held.
///
/// Everything else with a state releases the verdict and applies: a new
/// prompt, a new session, or the agent's own word that the turn is over or
/// waiting on a person.
fn restates_turn(event: HookEvent) -> bool {
    matches!(
        event,
        HookEvent::PreTool
            | HookEvent::PostTool
            | HookEvent::PostToolFailure
            | HookEvent::PermissionDenied
            | HookEvent::Notification
            | HookEvent::SubagentStart
            | HookEvent::SubagentStop
    )
}

#[cfg(test)]
mod bound_session_tests {
    use super::*;

    #[test]
    fn a_resumed_session_is_found_by_its_pane_before_any_report() {
        let mut store = StatusStore::new(crate::now_ms());
        store.bind_session("ses_one", "wt|opencode|1");
        assert_eq!(
            store.bound_session("wt|opencode|1").as_deref(),
            Some("ses_one")
        );
        assert_eq!(store.bound_session("wt|opencode|2"), None);
        store.bind_session("", "wt|opencode|2");
        assert_eq!(store.bound_session("wt|opencode|2"), None);
    }
}
