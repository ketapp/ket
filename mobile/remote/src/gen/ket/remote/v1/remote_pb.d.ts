// The phone protocol's application contract (Epic 5b.2).
//
// Everything here travels inside a Noise session between a phone and a ket
// host, so the relay in between sees none of it. The Rust host and the
// TypeScript app both generate from this one file.
//
// Compatibility: `major` changes break, `minor` ones add. A peer tolerates a
// minor it does not know — proto3 ignores unknown fields — and refuses a
// major with `ErrorCode.UNSUPPORTED_VERSION` before anything else is sent.
//
// 1.6 adds a worktree's figures, pairing that a person approves on the
// desktop (PairingPending), and names every prompt: `Question.id` and
// `Question.terminal_id`, which an `Answer` must return as `question_id` and
// `terminal_id`. That one is not only additive — a 1.6 host refuses an
// answer without a `question_id`, saying to update the phone, rather than
// press keys into a prompt it cannot be sure the phone saw. Everything else
// a 1.5 phone does still works.
//
// 1.7 adds GetConversation, an agent's session as a conversation; StartWork,
// new work from a phone; GetChanges and GetDiff, reviewing a worktree;
// MergeWorktree; GetSnippets; a worktree's subagents; and the messages
// still queued for an agent.
//
// 1.8 adds the prompts that are not permissions — a question Claude asks
// with options (`Question.asks`) and a plan it wants approved
// (`Question.plan`) — and Respond, which answers them; and the agents the
// desktop can start (`HostSnapshot.agents`), for StartWork to choose from.
//
// 1.9 adds a project's backlog: how many notes are open
// (`ProjectSummary.backlog`), GetBacklog, EditBacklog and StartNote.
//
// 1.10 adds a note's priority: `BacklogNote.priority`, and
// `EditBacklog.priority` to change it with a SAVE.
//
// 1.11 adds the pull request a worktree's branch is open as on GitHub, with
// its checks (`WorktreeSummary.pull_request`), and FixChecks, which hands the
// failed ones to the worktree's agent and is answered with ChecksHandedOver.
//
// 1.12 adds photos and files sent with a message, SendFiles, and how many
// images a message read back carried, `Turn.images`.
//
// 1.13 adds every prompt a worktree's panes are waiting on
// (`WorktreeSummary.questions`), so a phone showing one of several agents in
// a worktree sees that agent's prompt and not only the newest.
//
// 1.14 adds SendReview: comments on a worktree's diff, sent to its agent as
// one message, as the desktop's Send to agent sends its review.
//
// 1.15 adds start options and fresh sessions in existing worktrees.
//
// 1.16 adds GetPullRequestDraft and OpenPullRequest: a worktree's branch
// pushed and opened as a pull request, as the desktop's Pull request… does.
//
// 1.17 adds the host's current reachable addresses to HostSnapshot. A phone
// keeps them for later connections; its pairing code still carries one URL.
//
// 1.18 is Sleep.
//
// 1.19 adds pull request actions: MergePullRequest, UpdatePullRequest,
// ReadyPullRequest, ReopenPullRequest, and AddressComments, which hands
// unresolved review comments to the worktree's agent the way FixChecks
// hands failed checks. PullRequestSummary gains state, base, behind,
// unresolved comments, and the merge methods the repository allows.
//
// 1.20 adds whether a worktree is pinned (`WorktreeSummary.pinned`),
// PinWorktree, and DeleteWorktree, answered with WorktreeDeleted — the
// worktree menu's Pin and Delete. Neither touches a repository's own
// checkout.
//
// 1.21 adds Claude Code's agent view: a terminal showing it lists the
// background sessions it holds (`TerminalSummary.agent_view`), a phone reads
// one of them (`GetConversation.session`), and OpenAgentSession opens one in
// the agent view and types a message to it.
//
// 1.22 adds `AgentView.listed`, so an agent view whose sessions the desktop
// is still reading is not shown as having none.
//
// 1.23 adds a worktree's asleep tabs (`WorktreeSummary.asleep`): agent tabs
// the desktop stopped while keeping their sessions. WakeTerminal starts one
// again, answered with TerminalWoken naming the terminal it now is.
//
// 1.24 adds an agent's modes (`TerminalSummary.modes`): Claude's permission
// mode, OpenCode's agent, Codex's collaboration mode, with the one it is in.
// SetMode asks the desktop to put the agent in one, answered with Ack once
// the agent reports it.

// 1.25 adds what an agent view session is doing and when it last did
// anything (`BackgroundSession.doing`, `active_at_ms`), and starting a new
// one: OpenAgentSession with no session.

// 1.26 adds the model and reasoning effort a terminal's agent runs with
// (`TerminalSummary.settings`), and changing them: SetModel.

// 1.27 adds a project's icon (`ProjectSummary.icon`), so the phone's badge
// shows the glyph the desktop's does.

// 1.28 adds a terminal whose agent session's prompt cache has gone cold
// (`TerminalSummary.cold`), and StartFresh, which opens a fresh session
// beside it the way the desktop's own question does, answered with
// FreshStarted naming the fresh session's terminal.

// 1.29 adds what each terminal is doing (`TerminalSummary.activity`), and
// the program a shell is running with when it started
// (`TerminalSummary.running`, `running_since_ms`), so a phone can list a
// worktree's tabs as its desktop's tab strip has them.
//
// 1.30 adds whether a terminal's agent is compacting its conversation
// (`TerminalSummary.compacting`).

// 1.31 adds the colour a terminal's session was given with Claude's `/color`
// (`TerminalSummary.color`, `WorktreeSummary.agent_color`).

// 1.32 adds a terminal whose agent has answered and nobody has looked since
// (`TerminalSummary.unread`), and MarkSeen, which a phone sends as it shows
// the terminal's chat, answered with Ack.

// 1.33 adds RenameWorktree, the worktree menu's Rename.

// 1.34 adds RegisterPush and UnregisterPush, where the host sends a phone
// a notification while it is not connected and for what, and `Device.push`.

// 1.35 adds MarkUnread, the worktree menu's Mark as Unread, and
// `WorktreeSummary.unread`, set while a worktree is marked.
//
// 1.36 adds GetAutomations and EditAutomation: the automations, work that
// starts itself on a schedule, and pausing, resuming, starting now or
// deleting one.
//
// 1.37 adds blackout hours (`HostSnapshot.blackout`): hours set on the
// desktop when ket is shut off on every paired device. During one a phone is
// sent a snapshot with nothing in it but the blackout, and whatever it asks
// for is refused with `ErrorCode.BLACKOUT`. Only the desktop lifts it.

// 1.38 adds a session stopped because its plan ran out
// (`TerminalSummary.limit`, `AsleepTerminal.limit`), and PUSH_KIND_LIMITS,
// for hearing of one and of its limit resetting.

// 1.39 adds PreviewSwitch and SwitchAgent: a terminal's task handed to
// another agent, with a brief of its conversation the phone shows before it
// is sent, answered with SwitchPreview and AgentSwitched.

// 1.40 adds what a terminal's agent left running in the background — a
// build, a test run, a dev server — and what of that ended a moment ago
// (`TerminalSummary.jobs`), and StopJob, which ends one.
//
// 1.43 adds GetPullRequest: a worktree's pull request as its page on GitHub
// has it — its title and description, its reviews, the comments under it,
// the threads on its lines and when each check ran — answered with a
// PullRequestPage.
// 1.44 adds ListPullRequests: the pull requests open in each project a phone
// names, read from GitHub when it asks, answered with a PullRequestList; lets
// GetPullRequest name a project's pull request by number, for one with no
// worktree; and adds GetPullRequestDiff, a pull request's diff as GitHub has
// it.
// 1.45 lets MergePullRequest, UpdatePullRequest, ReadyPullRequest and
// ReopenPullRequest name a project's pull request by number, as
// GetPullRequest does, so one with no worktree can be acted on; and a
// PullRequestPage read by number carries where it stands, as a worktree's
// summary would (`PullRequestPage.summary`).
// 1.46 adds who merged a pull request and when it was merged or closed
// (`PullRequestPage.merged_by`, `ended_ms`), for its page to end on; and
// folds into a project's PullRequestList the open pull requests of the other
// repositories its owner has that no project has (`PullRequestRow.repo`),
// which GetPullRequest, GetPullRequestDiff and the pull request actions name
// by `repo` beside `number`; and lets ListPullRequests ask for those merged
// or closed in the last 30 days (`closed`), each row saying when
// (`PullRequestRow.ended_ms`).
// 1.47 adds ReviewPullRequest: a review of a pull request posted on GitHub
// from the phone, a comment on the whole of it, approving it or asking for
// changes; and says who a PullRequestPage was read as
// (`PullRequestPage.viewer`), whom GitHub lets approve only another's.
// 1.48 adds AddressPullRequestComments: Address comments with agent for a
// pull request named by number, which no worktree may have. Its agent is
// the worktree's that has its branch, or one ket makes on that branch, and
// the answer names that worktree (PullRequestCommentsHandedOver).
// 1.49 lets a phone read a conversation back past where its first read
// began (`GetConversation.before`), each reply saying where its turns begin
// (`Conversation.first`), zero once they reach the session's start.
// 1.50 adds the Live Activity: a phone gives the host Apple's tokens for it
// with its push registration (`RegisterPush.activity_start_token`,
// `RegisterPush.activity_token`) and asks for it as PUSH_KIND_ACTIVITY, and
// the host keeps it current while the phone is away.

// @generated by protoc-gen-es v2.15.0 with parameter "target=js+dts,import_extension=js"
// @generated from file ket/remote/v1/remote.proto (package ket.remote.v1, syntax proto3)
/* eslint-disable */

import type { GenEnum, GenFile, GenMessage } from "@bufbuild/protobuf/codegenv2";
import type { Message } from "@bufbuild/protobuf";

/**
 * Describes the file ket/remote/v1/remote.proto.
 */
export declare const file_ket_remote_v1_remote: GenFile;

/**
 * One message in either direction.
 *
 * @generated from message ket.remote.v1.Envelope
 */
export declare type Envelope = Message<"ket.remote.v1.Envelope"> & {
  /**
   * Protocol version of the sender. See the file header.
   *
   * @generated from field: uint32 major = 1;
   */
  major: number;

  /**
   * @generated from field: uint32 minor = 2;
   */
  minor: number;

  /**
   * Set by the sender of a request; echoed by the reply. Zero for events.
   *
   * @generated from field: uint64 request_id = 3;
   */
  requestId: bigint;

  /**
   * Which stream an event belongs to — a terminal, usually. Zero for none.
   *
   * @generated from field: uint64 stream_id = 4;
   */
  streamId: bigint;

  /**
   * The host's epoch: bumped when the host restarts, so a phone knows every
   * cursor it holds is void and a fresh snapshot is coming.
   *
   * @generated from field: uint64 host_epoch = 5;
   */
  hostEpoch: bigint;

  /**
   * Per-sender sequence number, for resuming.
   *
   * @generated from field: uint64 seq = 6;
   */
  seq: bigint;

  /**
   * Set on every mutation, so a retry after a reconnect cannot deliver a
   * prompt, a keystroke, an interrupt or a permission answer twice.
   *
   * @generated from field: string idempotency_key = 7;
   */
  idempotencyKey: string;

  /**
   * @generated from oneof ket.remote.v1.Envelope.payload
   */
  payload: {
    /**
     * @generated from field: ket.remote.v1.Hello hello = 10;
     */
    value: Hello;
    case: "hello";
  } | {
    /**
     * @generated from field: ket.remote.v1.Welcome welcome = 11;
     */
    value: Welcome;
    case: "welcome";
  } | {
    /**
     * @generated from field: ket.remote.v1.Error error = 12;
     */
    value: Error;
    case: "error";
  } | {
    /**
     * @generated from field: ket.remote.v1.Ack ack = 13;
     */
    value: Ack;
    case: "ack";
  } | {
    /**
     * Since 1.6.
     *
     * @generated from field: ket.remote.v1.PairingPending pairing_pending = 14;
     */
    value: PairingPending;
    case: "pairingPending";
  } | {
    /**
     * @generated from field: ket.remote.v1.HostSnapshot snapshot = 20;
     */
    value: HostSnapshot;
    case: "snapshot";
  } | {
    /**
     * @generated from field: ket.remote.v1.Subscribe subscribe = 30;
     */
    value: Subscribe;
    case: "subscribe";
  } | {
    /**
     * @generated from field: ket.remote.v1.Unsubscribe unsubscribe = 31;
     */
    value: Unsubscribe;
    case: "unsubscribe";
  } | {
    /**
     * @generated from field: ket.remote.v1.TerminalCheckpoint checkpoint = 32;
     */
    value: TerminalCheckpoint;
    case: "checkpoint";
  } | {
    /**
     * @generated from field: ket.remote.v1.TerminalChunk chunk = 33;
     */
    value: TerminalChunk;
    case: "chunk";
  } | {
    /**
     * @generated from field: ket.remote.v1.TerminalReset reset = 34;
     */
    value: TerminalReset;
    case: "reset";
  } | {
    /**
     * @generated from field: ket.remote.v1.TerminalClosed closed = 35;
     */
    value: TerminalClosed;
    case: "closed";
  } | {
    /**
     * @generated from field: ket.remote.v1.Input input = 40;
     */
    value: Input;
    case: "input";
  } | {
    /**
     * @generated from field: ket.remote.v1.Resize resize = 41;
     */
    value: Resize;
    case: "resize";
  } | {
    /**
     * @generated from field: ket.remote.v1.Lease lease = 42;
     */
    value: Lease;
    case: "lease";
  } | {
    /**
     * @generated from field: ket.remote.v1.Signal signal = 43;
     */
    value: Signal;
    case: "signal";
  } | {
    /**
     * Since 1.1.
     *
     * @generated from field: ket.remote.v1.ListDevices list_devices = 50;
     */
    value: ListDevices;
    case: "listDevices";
  } | {
    /**
     * @generated from field: ket.remote.v1.DeviceList devices = 51;
     */
    value: DeviceList;
    case: "devices";
  } | {
    /**
     * @generated from field: ket.remote.v1.RevokeDevice revoke_device = 52;
     */
    value: RevokeDevice;
    case: "revokeDevice";
  } | {
    /**
     * Since 1.4.
     *
     * @generated from field: ket.remote.v1.Answer answer = 60;
     */
    value: Answer;
    case: "answer";
  } | {
    /**
     * Since 1.7.
     *
     * @generated from field: ket.remote.v1.GetConversation get_conversation = 70;
     */
    value: GetConversation;
    case: "getConversation";
  } | {
    /**
     * @generated from field: ket.remote.v1.Conversation conversation = 71;
     */
    value: Conversation;
    case: "conversation";
  } | {
    /**
     * @generated from field: ket.remote.v1.StartWork start_work = 72;
     */
    value: StartWork;
    case: "startWork";
  } | {
    /**
     * @generated from field: ket.remote.v1.GetChanges get_changes = 73;
     */
    value: GetChanges;
    case: "getChanges";
  } | {
    /**
     * @generated from field: ket.remote.v1.Changes changes = 74;
     */
    value: Changes;
    case: "changes";
  } | {
    /**
     * @generated from field: ket.remote.v1.GetDiff get_diff = 75;
     */
    value: GetDiff;
    case: "getDiff";
  } | {
    /**
     * @generated from field: ket.remote.v1.Diff diff = 76;
     */
    value: Diff;
    case: "diff";
  } | {
    /**
     * @generated from field: ket.remote.v1.MergeWorktree merge_worktree = 77;
     */
    value: MergeWorktree;
    case: "mergeWorktree";
  } | {
    /**
     * @generated from field: ket.remote.v1.GetSnippets get_snippets = 78;
     */
    value: GetSnippets;
    case: "getSnippets";
  } | {
    /**
     * @generated from field: ket.remote.v1.SnippetList snippets = 79;
     */
    value: SnippetList;
    case: "snippets";
  } | {
    /**
     * Since 1.8.
     *
     * @generated from field: ket.remote.v1.Respond respond = 80;
     */
    value: Respond;
    case: "respond";
  } | {
    /**
     * Since 1.9.
     *
     * @generated from field: ket.remote.v1.GetBacklog get_backlog = 90;
     */
    value: GetBacklog;
    case: "getBacklog";
  } | {
    /**
     * @generated from field: ket.remote.v1.Backlog backlog = 91;
     */
    value: Backlog;
    case: "backlog";
  } | {
    /**
     * @generated from field: ket.remote.v1.EditBacklog edit_backlog = 92;
     */
    value: EditBacklog;
    case: "editBacklog";
  } | {
    /**
     * @generated from field: ket.remote.v1.StartNote start_note = 93;
     */
    value: StartNote;
    case: "startNote";
  } | {
    /**
     * Since 1.11.
     *
     * @generated from field: ket.remote.v1.FixChecks fix_checks = 100;
     */
    value: FixChecks;
    case: "fixChecks";
  } | {
    /**
     * @generated from field: ket.remote.v1.ChecksHandedOver checks_handed_over = 101;
     */
    value: ChecksHandedOver;
    case: "checksHandedOver";
  } | {
    /**
     * Since 1.12.
     *
     * @generated from field: ket.remote.v1.SendFiles send_files = 102;
     */
    value: SendFiles;
    case: "sendFiles";
  } | {
    /**
     * Since 1.14.
     *
     * @generated from field: ket.remote.v1.SendReview send_review = 103;
     */
    value: SendReview;
    case: "sendReview";
  } | {
    /**
     * Since 1.15.
     *
     * @generated from field: ket.remote.v1.GetStartOptions get_start_options = 104;
     */
    value: GetStartOptions;
    case: "getStartOptions";
  } | {
    /**
     * @generated from field: ket.remote.v1.StartOptions start_options = 105;
     */
    value: StartOptions;
    case: "startOptions";
  } | {
    /**
     * @generated from field: ket.remote.v1.StartSession start_session = 106;
     */
    value: StartSession;
    case: "startSession";
  } | {
    /**
     * Since 1.16.
     *
     * @generated from field: ket.remote.v1.GetPullRequestDraft get_pull_request_draft = 107;
     */
    value: GetPullRequestDraft;
    case: "getPullRequestDraft";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestDraft pull_request_draft = 108;
     */
    value: PullRequestDraft;
    case: "pullRequestDraft";
  } | {
    /**
     * @generated from field: ket.remote.v1.OpenPullRequest open_pull_request = 109;
     */
    value: OpenPullRequest;
    case: "openPullRequest";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestOpened pull_request_opened = 110;
     */
    value: PullRequestOpened;
    case: "pullRequestOpened";
  } | {
    /**
     * Since 1.19.
     *
     * @generated from field: ket.remote.v1.MergePullRequest merge_pull_request = 111;
     */
    value: MergePullRequest;
    case: "mergePullRequest";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestMerged pull_request_merged = 112;
     */
    value: PullRequestMerged;
    case: "pullRequestMerged";
  } | {
    /**
     * @generated from field: ket.remote.v1.UpdatePullRequest update_pull_request = 113;
     */
    value: UpdatePullRequest;
    case: "updatePullRequest";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestUpdated pull_request_updated = 114;
     */
    value: PullRequestUpdated;
    case: "pullRequestUpdated";
  } | {
    /**
     * @generated from field: ket.remote.v1.ReadyPullRequest ready_pull_request = 115;
     */
    value: ReadyPullRequest;
    case: "readyPullRequest";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestReadied pull_request_readied = 116;
     */
    value: PullRequestReadied;
    case: "pullRequestReadied";
  } | {
    /**
     * @generated from field: ket.remote.v1.ReopenPullRequest reopen_pull_request = 117;
     */
    value: ReopenPullRequest;
    case: "reopenPullRequest";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestReopened pull_request_reopened = 118;
     */
    value: PullRequestReopened;
    case: "pullRequestReopened";
  } | {
    /**
     * @generated from field: ket.remote.v1.AddressComments address_comments = 119;
     */
    value: AddressComments;
    case: "addressComments";
  } | {
    /**
     * @generated from field: ket.remote.v1.CommentsHandedOver comments_handed_over = 120;
     */
    value: CommentsHandedOver;
    case: "commentsHandedOver";
  } | {
    /**
     * Since 1.20.
     *
     * @generated from field: ket.remote.v1.PinWorktree pin_worktree = 121;
     */
    value: PinWorktree;
    case: "pinWorktree";
  } | {
    /**
     * @generated from field: ket.remote.v1.DeleteWorktree delete_worktree = 122;
     */
    value: DeleteWorktree;
    case: "deleteWorktree";
  } | {
    /**
     * @generated from field: ket.remote.v1.WorktreeDeleted worktree_deleted = 123;
     */
    value: WorktreeDeleted;
    case: "worktreeDeleted";
  } | {
    /**
     * Since 1.21.
     *
     * @generated from field: ket.remote.v1.OpenAgentSession open_agent_session = 124;
     */
    value: OpenAgentSession;
    case: "openAgentSession";
  } | {
    /**
     * Since 1.23.
     *
     * @generated from field: ket.remote.v1.WakeTerminal wake_terminal = 125;
     */
    value: WakeTerminal;
    case: "wakeTerminal";
  } | {
    /**
     * @generated from field: ket.remote.v1.TerminalWoken terminal_woken = 126;
     */
    value: TerminalWoken;
    case: "terminalWoken";
  } | {
    /**
     * Since 1.24.
     *
     * @generated from field: ket.remote.v1.SetMode set_mode = 127;
     */
    value: SetMode;
    case: "setMode";
  } | {
    /**
     * Since 1.26.
     *
     * @generated from field: ket.remote.v1.SetModel set_model = 128;
     */
    value: SetModel;
    case: "setModel";
  } | {
    /**
     * Since 1.28.
     *
     * @generated from field: ket.remote.v1.StartFresh start_fresh = 129;
     */
    value: StartFresh;
    case: "startFresh";
  } | {
    /**
     * @generated from field: ket.remote.v1.FreshStarted fresh_started = 130;
     */
    value: FreshStarted;
    case: "freshStarted";
  } | {
    /**
     * Since 1.32.
     *
     * @generated from field: ket.remote.v1.MarkSeen mark_seen = 131;
     */
    value: MarkSeen;
    case: "markSeen";
  } | {
    /**
     * Since 1.33.
     *
     * @generated from field: ket.remote.v1.RenameWorktree rename_worktree = 132;
     */
    value: RenameWorktree;
    case: "renameWorktree";
  } | {
    /**
     * Since 1.34.
     *
     * @generated from field: ket.remote.v1.RegisterPush register_push = 133;
     */
    value: RegisterPush;
    case: "registerPush";
  } | {
    /**
     * @generated from field: ket.remote.v1.UnregisterPush unregister_push = 134;
     */
    value: UnregisterPush;
    case: "unregisterPush";
  } | {
    /**
     * Since 1.35.
     *
     * @generated from field: ket.remote.v1.MarkUnread mark_unread = 135;
     */
    value: MarkUnread;
    case: "markUnread";
  } | {
    /**
     * Since 1.36.
     *
     * @generated from field: ket.remote.v1.GetAutomations get_automations = 136;
     */
    value: GetAutomations;
    case: "getAutomations";
  } | {
    /**
     * @generated from field: ket.remote.v1.Automations automations = 137;
     */
    value: Automations;
    case: "automations";
  } | {
    /**
     * @generated from field: ket.remote.v1.EditAutomation edit_automation = 138;
     */
    value: EditAutomation;
    case: "editAutomation";
  } | {
    /**
     * Since 1.39.
     *
     * @generated from field: ket.remote.v1.PreviewSwitch preview_switch = 139;
     */
    value: PreviewSwitch;
    case: "previewSwitch";
  } | {
    /**
     * @generated from field: ket.remote.v1.SwitchPreview switch_preview = 140;
     */
    value: SwitchPreview;
    case: "switchPreview";
  } | {
    /**
     * @generated from field: ket.remote.v1.SwitchAgent switch_agent = 141;
     */
    value: SwitchAgent;
    case: "switchAgent";
  } | {
    /**
     * @generated from field: ket.remote.v1.AgentSwitched agent_switched = 142;
     */
    value: AgentSwitched;
    case: "agentSwitched";
  } | {
    /**
     * Since 1.40.
     *
     * @generated from field: ket.remote.v1.StopJob stop_job = 143;
     */
    value: StopJob;
    case: "stopJob";
  } | {
    /**
     * Since 1.43.
     *
     * @generated from field: ket.remote.v1.GetPullRequest get_pull_request = 144;
     */
    value: GetPullRequest;
    case: "getPullRequest";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestPage pull_request_page = 145;
     */
    value: PullRequestPage;
    case: "pullRequestPage";
  } | {
    /**
     * Since 1.44.
     *
     * @generated from field: ket.remote.v1.ListPullRequests list_pull_requests = 146;
     */
    value: ListPullRequests;
    case: "listPullRequests";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestList pull_request_list = 147;
     */
    value: PullRequestList;
    case: "pullRequestList";
  } | {
    /**
     * @generated from field: ket.remote.v1.GetPullRequestDiff get_pull_request_diff = 148;
     */
    value: GetPullRequestDiff;
    case: "getPullRequestDiff";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestDiff pull_request_diff = 149;
     */
    value: PullRequestDiff;
    case: "pullRequestDiff";
  } | {
    /**
     * Since 1.47.
     *
     * @generated from field: ket.remote.v1.ReviewPullRequest review_pull_request = 150;
     */
    value: ReviewPullRequest;
    case: "reviewPullRequest";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestReviewed pull_request_reviewed = 151;
     */
    value: PullRequestReviewed;
    case: "pullRequestReviewed";
  } | {
    /**
     * Since 1.48.
     *
     * @generated from field: ket.remote.v1.AddressPullRequestComments address_pull_request_comments = 152;
     */
    value: AddressPullRequestComments;
    case: "addressPullRequestComments";
  } | {
    /**
     * @generated from field: ket.remote.v1.PullRequestCommentsHandedOver pull_request_comments_handed_over = 153;
     */
    value: PullRequestCommentsHandedOver;
    case: "pullRequestCommentsHandedOver";
  } | { case: undefined; value?: undefined };
};

/**
 * Describes the message ket.remote.v1.Envelope.
 * Use `create(EnvelopeSchema)` to create a new message.
 */
export declare const EnvelopeSchema: GenMessage<Envelope>;

/**
 * Phone to host, first thing in a session.
 *
 * @generated from message ket.remote.v1.Hello
 */
export declare type Hello = Message<"ket.remote.v1.Hello"> & {
  /**
   * What the phone calls itself, for the device list. Plain text.
   *
   * @generated from field: string device_name = 1;
   */
  deviceName: string;

  /**
   * The app's own version, for a person reading the device list.
   *
   * @generated from field: string app_version = 2;
   */
  appVersion: string;

  /**
   * The last host epoch and envelope sequence this phone applied, to resume
   * from. Zero for none.
   *
   * @generated from field: uint64 resume_epoch = 3;
   */
  resumeEpoch: bigint;

  /**
   * @generated from field: uint64 resume_seq = 4;
   */
  resumeSeq: bigint;
};

/**
 * Describes the message ket.remote.v1.Hello.
 * Use `create(HelloSchema)` to create a new message.
 */
export declare const HelloSchema: GenMessage<Hello>;

/**
 * Since 1.6. Host to a phone that has just paired, in place of Welcome: the
 * pairing waits for a person to approve it on the desktop, which shows the
 * same code. Welcome follows if they do; Error (DECLINED) if they decline or
 * let it lapse. A scanned code alone no longer pairs a phone.
 *
 * @generated from message ket.remote.v1.PairingPending
 */
export declare type PairingPending = Message<"ket.remote.v1.PairingPending"> & {
  /**
   * Six digits both sides derive from the handshake hash — the phone works
   * them out itself; this copy is for a phone to check its own against.
   *
   * @generated from field: string code = 1;
   */
  code: string;

  /**
   * How long the desktop waits for a decision.
   *
   * @generated from field: uint32 timeout_seconds = 2;
   */
  timeoutSeconds: number;
};

/**
 * Describes the message ket.remote.v1.PairingPending.
 * Use `create(PairingPendingSchema)` to create a new message.
 */
export declare const PairingPendingSchema: GenMessage<PairingPending>;

/**
 * Host to phone, the answer to Hello.
 *
 * @generated from message ket.remote.v1.Welcome
 */
export declare type Welcome = Message<"ket.remote.v1.Welcome"> & {
  /**
   * @generated from field: string host_name = 1;
   */
  hostName: string;

  /**
   * @generated from field: uint64 host_epoch = 2;
   */
  hostEpoch: bigint;

  /**
   * Whether the host could resume from the phone's cursor. When false, a
   * snapshot follows and every earlier cursor is void.
   *
   * @generated from field: bool resumed = 3;
   */
  resumed: boolean;
};

/**
 * Describes the message ket.remote.v1.Welcome.
 * Use `create(WelcomeSchema)` to create a new message.
 */
export declare const WelcomeSchema: GenMessage<Welcome>;

/**
 * @generated from message ket.remote.v1.Error
 */
export declare type Error = Message<"ket.remote.v1.Error"> & {
  /**
   * @generated from field: ket.remote.v1.ErrorCode code = 1;
   */
  code: ErrorCode;

  /**
   * For a person; never parsed.
   *
   * @generated from field: string message = 2;
   */
  message: string;
};

/**
 * Describes the message ket.remote.v1.Error.
 * Use `create(ErrorSchema)` to create a new message.
 */
export declare const ErrorSchema: GenMessage<Error>;

/**
 * A mutation was applied — or had already been, under the same idempotency
 * key, which is the same answer.
 *
 * @generated from message ket.remote.v1.Ack
 */
export declare type Ack = Message<"ket.remote.v1.Ack"> & {
};

/**
 * Describes the message ket.remote.v1.Ack.
 * Use `create(AckSchema)` to create a new message.
 */
export declare const AckSchema: GenMessage<Ack>;

/**
 * Everything a phone draws its lists from. Sent whole: after Welcome, and
 * again whenever it changes — a terminal opens or ends, an agent's state
 * moves.
 *
 * @generated from message ket.remote.v1.HostSnapshot
 */
export declare type HostSnapshot = Message<"ket.remote.v1.HostSnapshot"> & {
  /**
   * In the order the desktop's sidebar has them. Since 1.9 every project,
   * with something running in it or not; before, only those with a terminal.
   *
   * @generated from field: repeated ket.remote.v1.ProjectSummary projects = 1;
   */
  projects: ProjectSummary[];

  /**
   * Since 1.5. How much of each agent's plan is used, as the desktop's usage
   * popover has it. Empty until a ket window has reported it.
   *
   * @generated from field: repeated ket.remote.v1.ProviderUsage usage = 2;
   */
  usage: ProviderUsage[];

  /**
   * Since 1.8. The agents the desktop can start, by name — "claude",
   * "opencode" — for StartWork to choose from. Empty until a ket window has
   * reported them.
   *
   * @generated from field: repeated string agents = 3;
   */
  agents: string[];

  /**
   * Since 1.8. The theme the desktop is drawn in, for the phone to draw in
   * too. Unset until a ket window has reported it; the phone keeps its own
   * then. The desktop's to choose: a phone has no theme setting of its own.
   *
   * @generated from field: ket.remote.v1.Palette palette = 4;
   */
  palette?: Palette | undefined;

  /**
   * Since 1.17. LAN first, then Tailscale when this host listens on it.
   *
   * @generated from field: repeated string addresses = 5;
   */
  addresses: string[];

  /**
   * Since 1.37. The desktop's blackout hours; unset when it has none. While
   * `blackout.until_ms` is set, every other field here but `addresses` is
   * empty: a phone in a blackout is told nothing else.
   *
   * @generated from field: ket.remote.v1.Blackout blackout = 6;
   */
  blackout?: Blackout | undefined;
};

/**
 * Describes the message ket.remote.v1.HostSnapshot.
 * Use `create(HostSnapshotSchema)` to create a new message.
 */
export declare const HostSnapshotSchema: GenMessage<HostSnapshot>;

/**
 * Since 1.37. Blackout hours, set in the desktop's Settings › Devices: when
 * ket is shut off on every paired device, and only the desktop lets one back
 * in. The host enforces it; a phone is told so it can cover its screens on
 * time, with a connection or without one.
 *
 * @generated from message ket.remote.v1.Blackout
 */
export declare type Blackout = Message<"ket.remote.v1.Blackout"> & {
  /**
   * Set while this phone is shut out: when the blackout ends, in Unix
   * milliseconds. Zero when it is not.
   *
   * @generated from field: uint64 until_ms = 1;
   */
  untilMs: bigint;

  /**
   * The blackouts that have not ended, soonest first — the one now, if any,
   * then those to come, about two weeks of them — as moments, so a phone
   * needs none of the desktop's clock or calendar. A phone keeps them, and
   * covers itself during one it cannot reach its desktop in.
   *
   * @generated from field: repeated ket.remote.v1.BlackoutWindow windows = 2;
   */
  windows: BlackoutWindow[];

  /**
   * The days a blackout starts on, in words: "Every day", "Every weekday",
   * "Mon, Wed and Fri".
   *
   * @generated from field: string repeat = 3;
   */
  repeat: string;

  /**
   * Set while the desktop has let devices in during a blackout: until when,
   * in Unix milliseconds. Zero when it has not.
   *
   * @generated from field: uint64 let_in_until_ms = 4;
   */
  letInUntilMs: bigint;
};

/**
 * Describes the message ket.remote.v1.Blackout.
 * Use `create(BlackoutSchema)` to create a new message.
 */
export declare const BlackoutSchema: GenMessage<Blackout>;

/**
 * One blackout: from `start_ms` up to, not including, `end_ms`, in Unix
 * milliseconds.
 *
 * @generated from message ket.remote.v1.BlackoutWindow
 */
export declare type BlackoutWindow = Message<"ket.remote.v1.BlackoutWindow"> & {
  /**
   * @generated from field: uint64 start_ms = 1;
   */
  startMs: bigint;

  /**
   * @generated from field: uint64 end_ms = 2;
   */
  endMs: bigint;
};

/**
 * Describes the message ket.remote.v1.BlackoutWindow.
 * Use `create(BlackoutWindowSchema)` to create a new message.
 */
export declare const BlackoutWindowSchema: GenMessage<BlackoutWindow>;

/**
 * The desktop's theme, as the colours a phone draws with. Each is
 * "#rrggbb". Names follow the desktop's theme tokens.
 *
 * @generated from message ket.remote.v1.Palette
 */
export declare type Palette = Message<"ket.remote.v1.Palette"> & {
  /**
   * Whether it is a light theme: dark ink on light grounds.
   *
   * @generated from field: bool light = 1;
   */
  light: boolean;

  /**
   * The grounds, from the desk up: the ground between cards, a card, a well
   * set into one, what floats over them, a row pointed at and one chosen.
   *
   * @generated from field: string backdrop = 2;
   */
  backdrop: string;

  /**
   * @generated from field: string surface = 3;
   */
  surface: string;

  /**
   * @generated from field: string sunken = 4;
   */
  sunken: string;

  /**
   * @generated from field: string elevated = 5;
   */
  elevated: string;

  /**
   * @generated from field: string hover = 6;
   */
  hover: string;

  /**
   * @generated from field: string selection = 7;
   */
  selection: string;

  /**
   * Hairlines: between panels, and within one.
   *
   * @generated from field: string border = 8;
   */
  border: string;

  /**
   * @generated from field: string rule = 9;
   */
  rule: string;

  /**
   * The primary action's fill, and what is drawn on it.
   *
   * @generated from field: string accent = 10;
   */
  accent: string;

  /**
   * @generated from field: string on_accent = 11;
   */
  onAccent: string;

  /**
   * Ink, and the dim line.
   *
   * @generated from field: string text = 12;
   */
  text: string;

  /**
   * @generated from field: string dim = 13;
   */
  dim: string;

  /**
   * The selected row's rail.
   *
   * @generated from field: string marker = 14;
   */
  marker: string;

  /**
   * A session's state.
   *
   * @generated from field: string running = 15;
   */
  running: string;

  /**
   * @generated from field: string attention = 16;
   */
  attention: string;

  /**
   * @generated from field: string failed = 17;
   */
  failed: string;

  /**
   * @generated from field: string merging = 18;
   */
  merging: string;

  /**
   * A diff's lines.
   *
   * @generated from field: string added = 19;
   */
  added: string;

  /**
   * @generated from field: string removed = 20;
   */
  removed: string;

  /**
   * @generated from field: string modified = 21;
   */
  modified: string;

  /**
   * A plan quota's ramp.
   *
   * @generated from field: string quota_warm = 22;
   */
  quotaWarm: string;

  /**
   * @generated from field: string quota_hot = 23;
   */
  quotaHot: string;

  /**
   * @generated from field: string quota_critical = 24;
   */
  quotaCritical: string;
};

/**
 * Describes the message ket.remote.v1.Palette.
 * Use `create(PaletteSchema)` to create a new message.
 */
export declare const PaletteSchema: GenMessage<Palette>;

/**
 * One agent's plan quota: provider quota, not tokens in a session.
 *
 * @generated from message ket.remote.v1.ProviderUsage
 */
export declare type ProviderUsage = Message<"ket.remote.v1.ProviderUsage"> & {
  /**
   * "Claude", "Codex", "OpenCode".
   *
   * @generated from field: string provider = 1;
   */
  provider: string;

  /**
   * @generated from field: ket.remote.v1.UsageStatus status = 2;
   */
  status: UsageStatus;

  /**
   * The plan's concurrent windows, empty unless FRESH or STALE.
   *
   * @generated from field: repeated ket.remote.v1.UsageWindow windows = 3;
   */
  windows: UsageWindow[];

  /**
   * The plan or tier as the provider names it, or empty.
   *
   * @generated from field: string plan = 4;
   */
  plan: string;

  /**
   * When it was read, Unix milliseconds; zero for never.
   *
   * @generated from field: uint64 fetched_at_ms = 5;
   */
  fetchedAtMs: bigint;

  /**
   * Why it is UNAVAILABLE, for a person.
   *
   * @generated from field: string reason = 6;
   */
  reason: string;
};

/**
 * Describes the message ket.remote.v1.ProviderUsage.
 * Use `create(ProviderUsageSchema)` to create a new message.
 */
export declare const ProviderUsageSchema: GenMessage<ProviderUsage>;

/**
 * @generated from message ket.remote.v1.UsageWindow
 */
export declare type UsageWindow = Message<"ket.remote.v1.UsageWindow"> & {
  /**
   * "Session", "Weekly", or the provider's own name for it.
   *
   * @generated from field: string name = 1;
   */
  name: string;

  /**
   * 0 to 100.
   *
   * @generated from field: float used_percent = 2;
   */
  usedPercent: number;

  /**
   * When it resets, Unix milliseconds; zero when the provider did not say.
   *
   * @generated from field: uint64 resets_at_ms = 3;
   */
  resetsAtMs: bigint;
};

/**
 * Describes the message ket.remote.v1.UsageWindow.
 * Use `create(UsageWindowSchema)` to create a new message.
 */
export declare const UsageWindowSchema: GenMessage<UsageWindow>;

/**
 * @generated from message ket.remote.v1.ProjectSummary
 */
export declare type ProjectSummary = Message<"ket.remote.v1.ProjectSummary"> & {
  /**
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * @generated from field: string name = 2;
   */
  name: string;

  /**
   * @generated from field: repeated ket.remote.v1.WorktreeSummary worktrees = 3;
   */
  worktrees: WorktreeSummary[];

  /**
   * Since 1.3. The colour chosen for the project in ket, `#rrggbb`, or empty
   * for ket's default.
   *
   * @generated from field: string color = 4;
   */
  color: string;

  /**
   * Since 1.9. Notes in the project's backlog not started or done yet.
   *
   * @generated from field: uint32 backlog = 5;
   */
  backlog: number;

  /**
   * Since 1.27. The project's icon as ket stores it: `glyph:<name>` for one
   * of the desktop's glyphs, else what was typed in its place; empty for
   * none, which shows the name's first letter.
   *
   * @generated from field: string icon = 6;
   */
  icon: string;
};

/**
 * Describes the message ket.remote.v1.ProjectSummary.
 * Use `create(ProjectSummarySchema)` to create a new message.
 */
export declare const ProjectSummarySchema: GenMessage<ProjectSummary>;

/**
 * @generated from message ket.remote.v1.WorktreeSummary
 */
export declare type WorktreeSummary = Message<"ket.remote.v1.WorktreeSummary"> & {
  /**
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * @generated from field: string name = 2;
   */
  name: string;

  /**
   * @generated from field: string branch = 3;
   */
  branch: string;

  /**
   * What the agent is doing, in the words ket's sidebar uses beside its mark:
   * "thinking", "waiting on you", the tool it is running, the last thing it
   * said. Empty when there is nothing to say.
   *
   * @generated from field: string agent_state = 4;
   */
  agentState: string;

  /**
   * @generated from field: repeated ket.remote.v1.TerminalSummary terminals = 5;
   */
  terminals: TerminalSummary[];

  /**
   * Since 1.2. What the row should be lit with — ket's activity signal,
   * subagents included.
   *
   * @generated from field: ket.remote.v1.Activity activity = 6;
   */
  activity: Activity;

  /**
   * Since 1.2. The agent whose state that is, or empty.
   *
   * @generated from field: string agent = 7;
   */
  agent: string;

  /**
   * Since 1.4. What the agent is waiting on a person to allow, while the
   * worktree is ACTIVITY_BLOCKED on a permission prompt and ket knows what it
   * asked. Unset otherwise.
   *
   * @generated from field: ket.remote.v1.Question question = 8;
   */
  question?: Question | undefined;

  /**
   * Since 1.6. Uncommitted work, as the desktop's sidebar counts it: paths
   * changed, and lines added and removed against HEAD. All zero when clean.
   *
   * @generated from field: uint32 files_changed = 9;
   */
  filesChanged: number;

  /**
   * @generated from field: uint32 lines_added = 10;
   */
  linesAdded: number;

  /**
   * @generated from field: uint32 lines_removed = 11;
   */
  linesRemoved: number;

  /**
   * Since 1.6. Commits on the worktree's branch that its base does not have —
   * what a merge would bring in. Zero for a repository's own checkout, and
   * when the base cannot be found.
   *
   * @generated from field: uint32 commits_ahead = 12;
   */
  commitsAhead: number;

  /**
   * Since 1.6. The branch those commits are counted against. Empty for a
   * repository's own checkout.
   *
   * @generated from field: string base = 13;
   */
  base: string;

  /**
   * Since 1.7. The subagents its agents have running, oldest first — the
   * rows ket's sidebar draws under it.
   *
   * @generated from field: repeated ket.remote.v1.SubagentSummary subagents = 14;
   */
  subagents: SubagentSummary[];

  /**
   * Since 1.11. The pull request its branch is open as on GitHub, as ket on
   * the desktop last read it — about once a minute, while a window is open.
   * Unset when there is none, or no window has read one.
   *
   * @generated from field: ket.remote.v1.PullRequestSummary pull_request = 15;
   */
  pullRequest?: PullRequestSummary | undefined;

  /**
   * Since 1.13. Every prompt the worktree's panes are waiting on, newest
   * first, each naming its terminal. Several agents can run in one worktree,
   * and `question` holds only the newest of them: a phone reading this picks
   * the one for the terminal it is showing. Empty while none waits.
   *
   * @generated from field: repeated ket.remote.v1.Question questions = 16;
   */
  questions: Question[];

  /**
   * Since 1.20. Pinned in the desktop's sidebar, which lists pinned
   * worktrees first; the snapshot's order already has them there.
   *
   * @generated from field: bool pinned = 17;
   */
  pinned: boolean;

  /**
   * Since 1.23. Agent tabs the desktop put to sleep: their processes are
   * stopped and their sessions kept, so each has no terminal until woken.
   *
   * @generated from field: repeated ket.remote.v1.AsleepTerminal asleep = 18;
   */
  asleep: AsleepTerminal[];

  /**
   * Since 1.31. The `/color` of the session `agent_state` is read from, by
   * name as TerminalSummary.color has it: what the worktree's row wears.
   *
   * @generated from field: string agent_color = 19;
   */
  agentColor: string;

  /**
   * Since 1.35. Marked unread from a worktree menu, on the desktop or a
   * phone, until someone next comes to it: on the desktop by going to it, on
   * a phone by opening one of its terminals, which sends MarkUnread to take
   * the mark off. Not set by an agent's answer, which is
   * `TerminalSummary.unread`.
   *
   * @generated from field: bool unread = 20;
   */
  unread: boolean;
};

/**
 * Describes the message ket.remote.v1.WorktreeSummary.
 * Use `create(WorktreeSummarySchema)` to create a new message.
 */
export declare const WorktreeSummarySchema: GenMessage<WorktreeSummary>;

/**
 * Since 1.11. A pull request open from a worktree's branch.
 *
 * @generated from message ket.remote.v1.PullRequestSummary
 */
export declare type PullRequestSummary = Message<"ket.remote.v1.PullRequestSummary"> & {
  /**
   * @generated from field: uint64 number = 1;
   */
  number: bigint;

  /**
   * Its page on GitHub.
   *
   * @generated from field: string url = 2;
   */
  url: string;

  /**
   * @generated from field: bool draft = 3;
   */
  draft: boolean;

  /**
   * @generated from field: ket.remote.v1.PullRequestSummary.Review review = 4;
   */
  review: PullRequestSummary_Review;

  /**
   * In GitHub's order.
   *
   * @generated from field: repeated ket.remote.v1.CheckSummary checks = 5;
   */
  checks: CheckSummary[];

  /**
   * @generated from field: ket.remote.v1.PullRequestSummary.State state = 6;
   */
  state: PullRequestSummary_State;

  /**
   * The branch it asks to merge into.
   *
   * @generated from field: string base = 7;
   */
  base: string;

  /**
   * Its branch is behind that base.
   *
   * @generated from field: bool behind = 8;
   */
  behind: boolean;

  /**
   * Review comments still open, as last counted.
   *
   * @generated from field: uint32 unresolved_comments = 9;
   */
  unresolvedComments: number;

  /**
   * @generated from field: bool merge_commit_allowed = 10;
   */
  mergeCommitAllowed: boolean;

  /**
   * @generated from field: bool squash_merge_allowed = 11;
   */
  squashMergeAllowed: boolean;

  /**
   * @generated from field: bool rebase_merge_allowed = 12;
   */
  rebaseMergeAllowed: boolean;
};

/**
 * Describes the message ket.remote.v1.PullRequestSummary.
 * Use `create(PullRequestSummarySchema)` to create a new message.
 */
export declare const PullRequestSummarySchema: GenMessage<PullRequestSummary>;

/**
 * @generated from enum ket.remote.v1.PullRequestSummary.Review
 */
export enum PullRequestSummary_Review {
  /**
   * None is needed, or none has been given.
   *
   * @generated from enum value: REVIEW_UNSPECIFIED = 0;
   */
  REVIEW_UNSPECIFIED = 0,

  /**
   * @generated from enum value: APPROVED = 1;
   */
  APPROVED = 1,

  /**
   * @generated from enum value: CHANGES_REQUESTED = 2;
   */
  CHANGES_REQUESTED = 2,

  /**
   * The repository's rules want a review it does not have yet.
   *
   * @generated from enum value: REVIEW_REQUIRED = 3;
   */
  REVIEW_REQUIRED = 3,
}

/**
 * Describes the enum ket.remote.v1.PullRequestSummary.Review.
 */
export declare const PullRequestSummary_ReviewSchema: GenEnum<PullRequestSummary_Review>;

/**
 * Since 1.19. Missing on an older desktop, which only sent open ones.
 *
 * @generated from enum ket.remote.v1.PullRequestSummary.State
 */
export enum PullRequestSummary_State {
  /**
   * @generated from enum value: OPEN = 0;
   */
  OPEN = 0,

  /**
   * @generated from enum value: CLOSED = 1;
   */
  CLOSED = 1,

  /**
   * @generated from enum value: MERGED = 2;
   */
  MERGED = 2,
}

/**
 * Describes the enum ket.remote.v1.PullRequestSummary.State.
 */
export declare const PullRequestSummary_StateSchema: GenEnum<PullRequestSummary_State>;

/**
 * Since 1.11. One check on a pull request: a GitHub Actions job, or a status
 * another service posted.
 *
 * @generated from message ket.remote.v1.CheckSummary
 */
export declare type CheckSummary = Message<"ket.remote.v1.CheckSummary"> & {
  /**
   * @generated from field: string name = 1;
   */
  name: string;

  /**
   * @generated from field: ket.remote.v1.CheckSummary.State state = 2;
   */
  state: CheckSummary_State;

  /**
   * Its page, or empty.
   *
   * @generated from field: string url = 3;
   */
  url: string;
};

/**
 * Describes the message ket.remote.v1.CheckSummary.
 * Use `create(CheckSummarySchema)` to create a new message.
 */
export declare const CheckSummarySchema: GenMessage<CheckSummary>;

/**
 * @generated from enum ket.remote.v1.CheckSummary.State
 */
export enum CheckSummary_State {
  /**
   * @generated from enum value: STATE_UNSPECIFIED = 0;
   */
  STATE_UNSPECIFIED = 0,

  /**
   * @generated from enum value: PASSED = 1;
   */
  PASSED = 1,

  /**
   * Failed, errored or timed out.
   *
   * @generated from enum value: FAILED = 2;
   */
  FAILED = 2,

  /**
   * Queued or running.
   *
   * @generated from enum value: PENDING = 3;
   */
  PENDING = 3,

  /**
   * Skipped, cancelled or superseded: it says nothing either way.
   *
   * @generated from enum value: SKIPPED = 4;
   */
  SKIPPED = 4,
}

/**
 * Describes the enum ket.remote.v1.CheckSummary.State.
 */
export declare const CheckSummary_StateSchema: GenEnum<CheckSummary_State>;

/**
 * Since 1.7. A subagent a worktree's agent has running.
 *
 * @generated from message ket.remote.v1.SubagentSummary
 */
export declare type SubagentSummary = Message<"ket.remote.v1.SubagentSummary"> & {
  /**
   * The agent's own id for it.
   *
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * What it was sent to do, else its kind.
   *
   * @generated from field: string label = 2;
   */
  label: string;

  /**
   * Its model, where the agent says; else empty.
   *
   * @generated from field: string model = 3;
   */
  model: string;

  /**
   * @generated from field: ket.remote.v1.SubagentSummary.State state = 4;
   */
  state: SubagentSummary_State;

  /**
   * When ket first heard of it, in ms since the epoch.
   *
   * @generated from field: uint64 started_at_ms = 5;
   */
  startedAtMs: bigint;
};

/**
 * Describes the message ket.remote.v1.SubagentSummary.
 * Use `create(SubagentSummarySchema)` to create a new message.
 */
export declare const SubagentSummarySchema: GenMessage<SubagentSummary>;

/**
 * @generated from enum ket.remote.v1.SubagentSummary.State
 */
export enum SubagentSummary_State {
  /**
   * @generated from enum value: STATE_UNSPECIFIED = 0;
   */
  STATE_UNSPECIFIED = 0,

  /**
   * @generated from enum value: WORKING = 1;
   */
  WORKING = 1,

  /**
   * Stopped on a permission prompt, answered in its lead's session.
   *
   * @generated from enum value: BLOCKED = 2;
   */
  BLOCKED = 2,

  /**
   * A teammate between turns: alive, doing nothing.
   *
   * @generated from enum value: IDLE = 3;
   */
  IDLE = 3,
}

/**
 * Describes the enum ket.remote.v1.SubagentSummary.State.
 */
export declare const SubagentSummary_StateSchema: GenEnum<SubagentSummary_State>;

/**
 * A permission prompt, as the agent's hook described it.
 *
 * @generated from message ket.remote.v1.Question
 */
export declare type Question = Message<"ket.remote.v1.Question"> & {
  /**
   * The tool asking: "Bash", "Edit", "WebFetch".
   *
   * @generated from field: string tool = 1;
   */
  tool: string;

  /**
   * What it wants to do with it: the command, the file, the address. Empty
   * when the hook said no more than the tool.
   *
   * @generated from field: string subject = 2;
   */
  subject: string;

  /**
   * Whether the host can answer it with the agent's own keys — see Answer.
   * False for an agent or a prompt whose menu ket does not know; the phone
   * then sends a person to the terminal instead.
   *
   * @generated from field: bool answerable = 3;
   */
  answerable: boolean;

  /**
   * Whether the prompt offers to stop asking — ALLOW_ALWAYS is refused when
   * it does not, rather than pressing a key that means something else.
   *
   * @generated from field: bool always = 4;
   */
  always: boolean;

  /**
   * Since 1.6. Which prompt this is, and the terminal showing it. An Answer
   * names both, and the host refuses it unless that terminal is still showing
   * that very prompt — so an answer can only ever reach what the phone showed.
   *
   * @generated from field: uint64 id = 5;
   */
  id: bigint;

  /**
   * @generated from field: uint64 terminal_id = 6;
   */
  terminalId: bigint;

  /**
   * How risky allowing it reads, when the Mac has Jev's beta risk read on and
   * it has answered. Absent otherwise, and for a little while after the
   * prompt first shows. It informs a person; nothing acts on it.
   *
   * @generated from field: ket.remote.v1.Risk risk = 7;
   */
  risk?: Risk | undefined;

  /**
   * Since 1.8. What the agent asks, when the prompt is a question in its own
   * words (Claude's AskUserQuestion) rather than a permission: one to four,
   * in order. Answered with Respond, not Answer; `answerable` says whether
   * the host can take the answer.
   *
   * @generated from field: repeated ket.remote.v1.Asked asks = 8;
   */
  asks: Asked[];

  /**
   * Since 1.8. Whether the prompt is a plan waiting to be approved (Claude's
   * ExitPlanMode). The plan itself is in the conversation. Answered with
   * Respond, like `asks`.
   *
   * @generated from field: bool plan = 9;
   */
  plan: boolean;
};

/**
 * Describes the message ket.remote.v1.Question.
 * Use `create(QuestionSchema)` to create a new message.
 */
export declare const QuestionSchema: GenMessage<Question>;

/**
 * Since 1.8. One question in a prompt the agent asks in its own words.
 *
 * @generated from message ket.remote.v1.Asked
 */
export declare type Asked = Message<"ket.remote.v1.Asked"> & {
  /**
   * The question.
   *
   * @generated from field: string question = 1;
   */
  question: string;

  /**
   * A short tag for it: "Scope", "Colour". May be empty.
   *
   * @generated from field: string header = 2;
   */
  header: string;

  /**
   * @generated from field: repeated ket.remote.v1.Asked.Choice choices = 3;
   */
  choices: Asked_Choice[];

  /**
   * Whether any number of choices can be picked, rather than one.
   *
   * @generated from field: bool multi_select = 4;
   */
  multiSelect: boolean;
};

/**
 * Describes the message ket.remote.v1.Asked.
 * Use `create(AskedSchema)` to create a new message.
 */
export declare const AskedSchema: GenMessage<Asked>;

/**
 * @generated from message ket.remote.v1.Asked.Choice
 */
export declare type Asked_Choice = Message<"ket.remote.v1.Asked.Choice"> & {
  /**
   * What picking it answers.
   *
   * @generated from field: string label = 1;
   */
  label: string;

  /**
   * What it means. May be empty.
   *
   * @generated from field: string description = 2;
   */
  description: string;
};

/**
 * Describes the message ket.remote.v1.Asked.Choice.
 * Use `create(Asked_ChoiceSchema)` to create a new message.
 */
export declare const Asked_ChoiceSchema: GenMessage<Asked_Choice>;

/**
 * A risk read on a permission prompt, from TypeSafe's Jev (beta).
 *
 * @generated from message ket.remote.v1.Risk
 */
export declare type Risk = Message<"ket.remote.v1.Risk"> & {
  /**
   * "low", "medium" or "high".
   *
   * @generated from field: string level = 1;
   */
  level: string;

  /**
   * How sure the model is, 0 to 1.
   *
   * @generated from field: float confidence = 2;
   */
  confidence: number;
};

/**
 * Describes the message ket.remote.v1.Risk.
 * Use `create(RiskSchema)` to create a new message.
 */
export declare const RiskSchema: GenMessage<Risk>;

/**
 * An agent tab the desktop put to sleep — see `WorktreeSummary.asleep`.
 *
 * @generated from message ket.remote.v1.AsleepTerminal
 */
export declare type AsleepTerminal = Message<"ket.remote.v1.AsleepTerminal"> & {
  /**
   * The tab's key on the desktop: what WakeTerminal names.
   *
   * @generated from field: string key = 1;
   */
  key: string;

  /**
   * The tab's title.
   *
   * @generated from field: string title = 2;
   */
  title: string;

  /**
   * The agent it ran.
   *
   * @generated from field: string agent = 3;
   */
  agent: string;

  /**
   * When it was put to sleep, in milliseconds since the epoch; 0 for a tab
   * a restart of ket's host stopped, which the desktop restarts on its next
   * open and has no record of beyond that.
   *
   * @generated from field: uint64 since_ms = 4;
   */
  sinceMs: bigint;

  /**
   * How much memory stopping it freed, as the desktop measured it; 0 when
   * it did not.
   *
   * @generated from field: uint64 freed_bytes = 5;
   */
  freedBytes: bigint;

  /**
   * Since 1.38. Set when the session the tab holds is stopped at a limit.
   *
   * @generated from field: ket.remote.v1.SessionLimit limit = 6;
   */
  limit?: SessionLimit | undefined;
};

/**
 * Describes the message ket.remote.v1.AsleepTerminal.
 * Use `create(AsleepTerminalSchema)` to create a new message.
 */
export declare const AsleepTerminalSchema: GenMessage<AsleepTerminal>;

/**
 * Since 1.38. A session whose last turn was refused because its plan, or
 * one model's share of it, ran out. Set from then until the session gets
 * going again — not until the limit resets: whether it has is `resets_at_ms`
 * against the clock, so a chat can say "it's back" as well as "it's out".
 *
 * @generated from message ket.remote.v1.SessionLimit
 */
export declare type SessionLimit = Message<"ket.remote.v1.SessionLimit"> & {
  /**
   * @generated from field: ket.remote.v1.SessionLimit.Scope scope = 1;
   */
  scope: SessionLimit_Scope;

  /**
   * Which of the plan's windows, when the agent said.
   *
   * @generated from field: ket.remote.v1.SessionLimit.Window window = 2;
   */
  window: SessionLimit_Window;

  /**
   * When the session was first refused, in milliseconds since the epoch. A
   * retry refused again does not move it.
   *
   * @generated from field: uint64 since_ms = 3;
   */
  sinceMs: bigint;

  /**
   * When the window resets; 0 when nothing has said.
   *
   * @generated from field: uint64 resets_at_ms = 4;
   */
  resetsAtMs: bigint;

  /**
   * The agent's own words for it.
   *
   * @generated from field: string said = 5;
   */
  said: string;
};

/**
 * Describes the message ket.remote.v1.SessionLimit.
 * Use `create(SessionLimitSchema)` to create a new message.
 */
export declare const SessionLimitSchema: GenMessage<SessionLimit>;

/**
 * @generated from enum ket.remote.v1.SessionLimit.Scope
 */
export enum SessionLimit_Scope {
  /**
   * @generated from enum value: SCOPE_UNSPECIFIED = 0;
   */
  UNSPECIFIED = 0,

  /**
   * The plan: no model of this agent's answers until it resets.
   *
   * @generated from enum value: SCOPE_PLAN = 1;
   */
  PLAN = 1,

  /**
   * One model's allowance: the same agent goes on with another model.
   *
   * @generated from enum value: SCOPE_MODEL = 2;
   */
  MODEL = 2,
}

/**
 * Describes the enum ket.remote.v1.SessionLimit.Scope.
 */
export declare const SessionLimit_ScopeSchema: GenEnum<SessionLimit_Scope>;

/**
 * @generated from enum ket.remote.v1.SessionLimit.Window
 */
export enum SessionLimit_Window {
  /**
   * @generated from enum value: WINDOW_UNSPECIFIED = 0;
   */
  UNSPECIFIED = 0,

  /**
   * The short rolling window: Claude's five hours.
   *
   * @generated from enum value: WINDOW_SESSION = 1;
   */
  SESSION = 1,

  /**
   * @generated from enum value: WINDOW_WEEKLY = 2;
   */
  WEEKLY = 2,
}

/**
 * Describes the enum ket.remote.v1.SessionLimit.Window.
 */
export declare const SessionLimit_WindowSchema: GenEnum<SessionLimit_Window>;

/**
 * Since 1.23. Wakes an asleep tab: the desktop starts its agent again in
 * the same session. Answered with TerminalWoken once the terminal exists,
 * or an error saying why the desktop would not wake it.
 *
 * @generated from message ket.remote.v1.WakeTerminal
 */
export declare type WakeTerminal = Message<"ket.remote.v1.WakeTerminal"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * `AsleepTerminal.key`.
   *
   * @generated from field: string key = 2;
   */
  key: string;
};

/**
 * Describes the message ket.remote.v1.WakeTerminal.
 * Use `create(WakeTerminalSchema)` to create a new message.
 */
export declare const WakeTerminalSchema: GenMessage<WakeTerminal>;

/**
 * Since 1.23. The terminal an asleep tab is now, once woken.
 *
 * @generated from message ket.remote.v1.TerminalWoken
 */
export declare type TerminalWoken = Message<"ket.remote.v1.TerminalWoken"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;
};

/**
 * Describes the message ket.remote.v1.TerminalWoken.
 * Use `create(TerminalWokenSchema)` to create a new message.
 */
export declare const TerminalWokenSchema: GenMessage<TerminalWoken>;

/**
 * @generated from message ket.remote.v1.TerminalSummary
 */
export declare type TerminalSummary = Message<"ket.remote.v1.TerminalSummary"> & {
  /**
   * The host's id for the terminal, stable while the host runs.
   *
   * @generated from field: uint64 id = 1;
   */
  id: bigint;

  /**
   * @generated from field: string title = 2;
   */
  title: string;

  /**
   * The agent it runs, or empty for a shell.
   *
   * @generated from field: string agent = 3;
   */
  agent: string;

  /**
   * @generated from field: bool closed = 4;
   */
  closed: boolean;

  /**
   * Since 1.21. Set while the terminal shows Claude Code's agent view, with
   * the background sessions it lists for this checkout.
   *
   * @generated from field: ket.remote.v1.AgentView agent_view = 5;
   */
  agentView?: AgentView | undefined;

  /**
   * Since 1.24. The modes the terminal's agent offers, and the one it is
   * in; unset for an agent with none, or a shell.
   *
   * @generated from field: ket.remote.v1.AgentModes modes = 6;
   */
  modes?: AgentModes | undefined;

  /**
   * Since 1.26. The model and effort the agent runs with, and what it can
   * be switched to; unset for an agent the desktop can't switch, or a shell.
   *
   * @generated from field: ket.remote.v1.AgentSettings settings = 7;
   */
  settings?: AgentSettings | undefined;

  /**
   * Since 1.28. Set while the agent's session has a prompt cache that has
   * expired and would cost enough to re-cache that the desktop asks before
   * it is picked up again. Unset otherwise, including when the reader has
   * turned the question off.
   *
   * @generated from field: ket.remote.v1.ColdCache cold = 8;
   */
  cold?: ColdCache | undefined;

  /**
   * Since 1.29. What the terminal is doing, as its tab on the desktop says
   * it: its agent's own report while that stands, else RUNNING for a shell
   * with a program in front of it, else QUIET.
   *
   * @generated from field: ket.remote.v1.Activity activity = 9;
   */
  activity: Activity;

  /**
   * Since 1.29. The program in front of a shell — `npm start` — as `ps`
   * reads its command line, and when it started, in epoch milliseconds (0
   * when the desktop could not tell). Empty for a shell at its prompt and
   * for an agent's terminal.
   *
   * @generated from field: string running = 10;
   */
  running: string;

  /**
   * @generated from field: uint64 running_since_ms = 11;
   */
  runningSinceMs: bigint;

  /**
   * Since 1.30. Set while the terminal's agent is compacting its
   * conversation: from its hook saying it has started until its next report.
   * A message sent meanwhile waits in its queue.
   *
   * @generated from field: bool compacting = 12;
   */
  compacting: boolean;

  /**
   * Since 1.31. The colour the agent's session was given with Claude's
   * `/color`, by Claude's name for it — red, blue, green, yellow, purple,
   * orange, pink or cyan — and empty for none, or an agent without it.
   *
   * @generated from field: string color = 13;
   */
  color: string;

  /**
   * Since 1.32. Set once the terminal's agent has finished a turn, until
   * someone looks at it: on the desktop by showing its tab, on a phone with
   * MarkSeen. A prompt sent to it leaves it set.
   *
   * @generated from field: bool unread = 14;
   */
  unread: boolean;

  /**
   * Since 1.38. Set when the terminal's session is stopped at a limit.
   *
   * @generated from field: ket.remote.v1.SessionLimit limit = 15;
   */
  limit?: SessionLimit | undefined;

  /**
   * Since 1.40. What the terminal's agent left running in the background,
   * running first, then what ended in the last few minutes, each oldest
   * first. Only in a full snapshot.
   *
   * @generated from field: repeated ket.remote.v1.Job jobs = 16;
   */
  jobs: Job[];
};

/**
 * Describes the message ket.remote.v1.TerminalSummary.
 * Use `create(TerminalSummarySchema)` to create a new message.
 */
export declare const TerminalSummarySchema: GenMessage<TerminalSummary>;

/**
 * Since 1.40. A command a terminal's agent left running in the background,
 * or one that ended a moment ago. The desktop finds them in the agent's
 * process tree, so every agent has them; Claude also says what each is for.
 *
 * @generated from message ket.remote.v1.Job
 */
export declare type Job = Message<"ket.remote.v1.Job"> & {
  /**
   * The process that runs it, and when it started in epoch milliseconds:
   * what StopJob names it by. A pid of 0 is a command the agent says it ran
   * and finished between two of the desktop's looks, never seen running.
   *
   * @generated from field: int32 pid = 1;
   */
  pid: number;

  /**
   * @generated from field: uint64 started_at_ms = 2;
   */
  startedAtMs: bigint;

  /**
   * What it runs, without the redirections at its end.
   *
   * @generated from field: string command = 3;
   */
  command: string;

  /**
   * What the agent said it was for; empty when it said nothing.
   *
   * @generated from field: string description = 4;
   */
  description: string;

  /**
   * The TCP ports it serves on, lowest first: a dev server's. On the
   * desktop's own localhost, so not one a phone can open.
   *
   * @generated from field: repeated uint32 ports = 5;
   */
  ports: number[];

  /**
   * Set once it has ended.
   *
   * @generated from field: ket.remote.v1.JobEnded ended = 6;
   */
  ended?: JobEnded | undefined;
};

/**
 * Describes the message ket.remote.v1.Job.
 * Use `create(JobSchema)` to create a new message.
 */
export declare const JobSchema: GenMessage<Job>;

/**
 * Since 1.40. How a Job ended.
 *
 * @generated from message ket.remote.v1.JobEnded
 */
export declare type JobEnded = Message<"ket.remote.v1.JobEnded"> & {
  /**
   * When it was seen to have ended, in epoch milliseconds.
   *
   * @generated from field: uint64 at_ms = 1;
   */
  atMs: bigint;

  /**
   * @generated from field: ket.remote.v1.JobEnded.Outcome outcome = 2;
   */
  outcome: JobEnded_Outcome;

  /**
   * Its exit code, where the agent said.
   *
   * @generated from field: optional sint32 exit = 3;
   */
  exit?: number | undefined;
};

/**
 * Describes the message ket.remote.v1.JobEnded.
 * Use `create(JobEndedSchema)` to create a new message.
 */
export declare const JobEndedSchema: GenMessage<JobEnded>;

/**
 * @generated from enum ket.remote.v1.JobEnded.Outcome
 */
export enum JobEnded_Outcome {
  /**
   * @generated from enum value: OUTCOME_UNSPECIFIED = 0;
   */
  OUTCOME_UNSPECIFIED = 0,

  /**
   * It ran to the end and exited 0.
   *
   * @generated from enum value: COMPLETED = 1;
   */
  COMPLETED = 1,

  /**
   * It exited with anything else.
   *
   * @generated from enum value: FAILED = 2;
   */
  FAILED = 2,

  /**
   * Something stopped it: a person, from the desktop or a phone, or its
   * agent.
   *
   * @generated from enum value: STOPPED = 3;
   */
  STOPPED = 3,

  /**
   * It is no longer running, and nothing said how it ended.
   *
   * @generated from enum value: GONE = 4;
   */
  GONE = 4,
}

/**
 * Describes the enum ket.remote.v1.JobEnded.Outcome.
 */
export declare const JobEnded_OutcomeSchema: GenEnum<JobEnded_Outcome>;

/**
 * Since 1.40. Ends a job the terminal's summary lists as running: it and
 * everything it started. Acknowledged once the job has been signalled; its
 * end shows in the terminal's summary. Needs a controller's role, and no
 * lease: it is the job's, not the terminal's.
 *
 * @generated from message ket.remote.v1.StopJob
 */
export declare type StopJob = Message<"ket.remote.v1.StopJob"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: int32 pid = 2;
   */
  pid: number;

  /**
   * @generated from field: uint64 started_at_ms = 3;
   */
  startedAtMs: bigint;
};

/**
 * Describes the message ket.remote.v1.StopJob.
 * Use `create(StopJobSchema)` to create a new message.
 */
export declare const StopJobSchema: GenMessage<StopJob>;

/**
 * Since 1.32. The phone is showing the terminal's conversation: what its
 * agent last said is read, on the desktop and on every phone. Needs no
 * lease, and no more than a viewer's role.
 *
 * @generated from message ket.remote.v1.MarkSeen
 */
export declare type MarkSeen = Message<"ket.remote.v1.MarkSeen"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;
};

/**
 * Describes the message ket.remote.v1.MarkSeen.
 * Use `create(MarkSeenSchema)` to create a new message.
 */
export declare const MarkSeenSchema: GenMessage<MarkSeen>;

/**
 * Since 1.35. Marks a worktree unread, as the worktree menu's Mark as Unread
 * does, or with `unread` false takes the mark off — what a phone sends as it
 * comes to one of the worktree's terminals. Its terminals' own unread is left
 * alone either way. Needs no lease, and no more than a viewer's role.
 * Answered with Ack.
 *
 * @generated from message ket.remote.v1.MarkUnread
 */
export declare type MarkUnread = Message<"ket.remote.v1.MarkUnread"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: bool unread = 2;
   */
  unread: boolean;
};

/**
 * Describes the message ket.remote.v1.MarkUnread.
 * Use `create(MarkUnreadSchema)` to create a new message.
 */
export declare const MarkUnreadSchema: GenMessage<MarkUnread>;

/**
 * Since 1.34. Where the host sends this phone a notification while it is
 * not connected, and for what. The host encrypts each one to `push_key`
 * and hands it to ket's push service, which forwards it to Apple; neither
 * sees what it says. Sent again whenever the token, the key or the kinds
 * change, and the newest replaces the last. Only ever about the phone
 * sending it. Needs no lease and no more than a viewer's role. Answered
 * with Ack.
 *
 * @generated from message ket.remote.v1.RegisterPush
 */
export declare type RegisterPush = Message<"ket.remote.v1.RegisterPush"> & {
  /**
   * The phone's APNs device token, as Apple gave it.
   *
   * @generated from field: bytes token = 1;
   */
  token: Uint8Array;

  /**
   * @generated from field: ket.remote.v1.PushEnvironment environment = 2;
   */
  environment: PushEnvironment;

  /**
   * An X25519 public key made only for push, not the phone's Noise key, so
   * what decrypts a notification can decrypt nothing else. Each one is
   * sealed to it with HPKE (RFC 9180) in base mode: DHKEM(X25519,
   * HKDF-SHA256), HKDF-SHA256 and ChaCha20-Poly1305.
   *
   * @generated from field: bytes push_key = 3;
   */
  pushKey: Uint8Array;

  /**
   * What to send. None sends nothing, as UnregisterPush does.
   *
   * @generated from field: repeated ket.remote.v1.PushKind kinds = 4;
   */
  kinds: PushKind[];

  /**
   * Since 1.50. Apple's push-to-start token for ket's Live Activity: the
   * host starts one with it when an agent gets to work while the phone is
   * away. Empty when the phone has none.
   *
   * @generated from field: bytes activity_start_token = 5;
   */
  activityStartToken: Uint8Array;

  /**
   * Since 1.50. The update token of the Live Activity on the phone that
   * follows this host: the host keeps it current with it, and ends it. Empty
   * when none is showing.
   *
   * @generated from field: bytes activity_token = 6;
   */
  activityToken: Uint8Array;
};

/**
 * Describes the message ket.remote.v1.RegisterPush.
 * Use `create(RegisterPushSchema)` to create a new message.
 */
export declare const RegisterPushSchema: GenMessage<RegisterPush>;

/**
 * Since 1.34. Stops notifications to this phone. Answered with Ack.
 *
 * @generated from message ket.remote.v1.UnregisterPush
 */
export declare type UnregisterPush = Message<"ket.remote.v1.UnregisterPush"> & {
};

/**
 * Describes the message ket.remote.v1.UnregisterPush.
 * Use `create(UnregisterPushSchema)` to create a new message.
 */
export declare const UnregisterPushSchema: GenMessage<UnregisterPush>;

/**
 * Since 1.28. A session whose prompt cache has gone cold: its next prompt
 * writes the whole conversation to the cache again.
 *
 * @generated from message ket.remote.v1.ColdCache
 */
export declare type ColdCache = Message<"ket.remote.v1.ColdCache"> & {
  /**
   * The session, by the agent's own id.
   *
   * @generated from field: string session = 1;
   */
  session: string;

  /**
   * When its last request was, in epoch milliseconds: what tells this cold
   * spell from the next one, so a phone asks about each once.
   *
   * @generated from field: uint64 since_ms = 2;
   */
  sinceMs: bigint;

  /**
   * Tokens the next prompt re-caches.
   *
   * @generated from field: uint64 tokens = 3;
   */
  tokens: bigint;

  /**
   * What that costs at list price, in millionths of a dollar; 0 when the
   * desktop doesn't know the model's rates.
   *
   * @generated from field: int64 cost_micros = 4;
   */
  costMicros: bigint;

  /**
   * The figures as the desktop says them: "re-caches 312k tokens, about
   * $6.24 at API prices".
   *
   * @generated from field: string summary = 5;
   */
  summary: string;
};

/**
 * Describes the message ket.remote.v1.ColdCache.
 * Use `create(ColdCacheSchema)` to create a new message.
 */
export declare const ColdCacheSchema: GenMessage<ColdCache>;

/**
 * Since 1.28. Starts a terminal whose session went cold on a new
 * conversation, as the desktop's Start fresh does: in the same terminal,
 * with the agent's own command for it (`/clear` for Claude), the old
 * conversation left in the agent's history. Hosts before ket 0.3 opened a
 * new terminal beside it instead; FreshStarted names which. `session` and `since_ms` are `ColdCache`'s, so a session used
 * again since the phone asked is left alone, and so is one whose agent is
 * busy. A mutation; answered with FreshStarted once the agent has reported
 * the new session, or an Error saying why not.
 *
 * @generated from message ket.remote.v1.StartFresh
 */
export declare type StartFresh = Message<"ket.remote.v1.StartFresh"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: string session = 2;
   */
  session: string;

  /**
   * @generated from field: uint64 since_ms = 3;
   */
  sinceMs: bigint;
};

/**
 * Describes the message ket.remote.v1.StartFresh.
 * Use `create(StartFreshSchema)` to create a new message.
 */
export declare const StartFreshSchema: GenMessage<StartFresh>;

/**
 * Since 1.28. The terminal the fresh session is in: the one StartFresh
 * named, or, from a host before ket 0.3, a new one beside it.
 *
 * @generated from message ket.remote.v1.FreshStarted
 */
export declare type FreshStarted = Message<"ket.remote.v1.FreshStarted"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;
};

/**
 * Describes the message ket.remote.v1.FreshStarted.
 * Use `create(FreshStartedSchema)` to create a new message.
 */
export declare const FreshStartedSchema: GenMessage<FreshStarted>;

/**
 * Since 1.39. What the terminal's agent would hand to `agent` if its task
 * moved there, for the phone to show before anything is sent: answered with
 * SwitchPreview. Needs no lease; it reads the conversation as
 * GetConversation does.
 *
 * @generated from message ket.remote.v1.PreviewSwitch
 */
export declare type PreviewSwitch = Message<"ket.remote.v1.PreviewSwitch"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * The agent to hand to, one of `HostSnapshot.agents`.
   *
   * @generated from field: string agent = 2;
   */
  agent: string;

  /**
   * @generated from field: ket.remote.v1.SwitchDepth depth = 3;
   */
  depth: SwitchDepth;
};

/**
 * Describes the message ket.remote.v1.PreviewSwitch.
 * Use `create(PreviewSwitchSchema)` to create a new message.
 */
export declare const PreviewSwitchSchema: GenMessage<PreviewSwitch>;

/**
 * Since 1.39. The brief, word for word as it would be typed.
 *
 * @generated from message ket.remote.v1.SwitchPreview
 */
export declare type SwitchPreview = Message<"ket.remote.v1.SwitchPreview"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: string text = 2;
   */
  text: string;

  /**
   * How many of the conversation's turns it quotes, the task included.
   *
   * @generated from field: uint32 turns = 3;
   */
  turns: number;

  /**
   * About how many tokens the new agent reads it as.
   *
   * @generated from field: uint32 approx_tokens = 4;
   */
  approxTokens: number;

  /**
   * The session it was read from, for SwitchAgent to name.
   *
   * @generated from field: string session = 5;
   */
  session: string;
};

/**
 * Describes the message ket.remote.v1.SwitchPreview.
 * Use `create(SwitchPreviewSchema)` to create a new message.
 */
export declare const SwitchPreviewSchema: GenMessage<SwitchPreview>;

/**
 * Since 1.39. Moves the terminal's task to another agent, `text` — the
 * brief the phone showed, as it showed it — its first message. In a new tab
 * beside the terminal, or in its place: the old agent's tab closes, and its
 * session stays in its own history to resume. Needs the lease, and an open
 * ket window. Answered with AgentSwitched once the new agent has the text,
 * or an error saying why not.
 *
 * @generated from message ket.remote.v1.SwitchAgent
 */
export declare type SwitchAgent = Message<"ket.remote.v1.SwitchAgent"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: string agent = 2;
   */
  agent: string;

  /**
   * Empty for the agent's own default.
   *
   * @generated from field: string model = 3;
   */
  model: string;

  /**
   * @generated from field: string effort = 4;
   */
  effort: string;

  /**
   * @generated from field: string text = 5;
   */
  text: string;

  /**
   * In a new tab beside the old one, rather than in its place.
   *
   * @generated from field: bool beside = 6;
   */
  beside: boolean;

  /**
   * The session `text` was read from, as SwitchPreview named it: a terminal
   * that has moved on to another session since is not switched.
   *
   * @generated from field: string session = 7;
   */
  session: string;
};

/**
 * Describes the message ket.remote.v1.SwitchAgent.
 * Use `create(SwitchAgentSchema)` to create a new message.
 */
export declare const SwitchAgentSchema: GenMessage<SwitchAgent>;

/**
 * Since 1.39. The terminal the new agent runs in.
 *
 * @generated from message ket.remote.v1.AgentSwitched
 */
export declare type AgentSwitched = Message<"ket.remote.v1.AgentSwitched"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;
};

/**
 * Describes the message ket.remote.v1.AgentSwitched.
 * Use `create(AgentSwitchedSchema)` to create a new message.
 */
export declare const AgentSwitchedSchema: GenMessage<AgentSwitched>;

/**
 * Since 1.24. An agent's modes — Claude's permission modes, OpenCode's
 * agents, Codex's collaboration modes — as the desktop can tell them.
 *
 * @generated from message ket.remote.v1.AgentModes
 */
export declare type AgentModes = Message<"ket.remote.v1.AgentModes"> & {
  /**
   * The id of the mode the agent is in; empty when the desktop can't tell.
   *
   * @generated from field: string current = 1;
   */
  current: string;

  /**
   * What can be picked, in the agent's own order.
   *
   * @generated from field: repeated ket.remote.v1.AgentMode choices = 2;
   */
  choices: AgentMode[];
};

/**
 * Describes the message ket.remote.v1.AgentModes.
 * Use `create(AgentModesSchema)` to create a new message.
 */
export declare const AgentModesSchema: GenMessage<AgentModes>;

/**
 * @generated from message ket.remote.v1.AgentMode
 */
export declare type AgentMode = Message<"ket.remote.v1.AgentMode"> & {
  /**
   * What SetMode names.
   *
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * @generated from field: string label = 2;
   */
  label: string;

  /**
   * A few words on what the mode does, or empty.
   *
   * @generated from field: string detail = 3;
   */
  detail: string;
};

/**
 * Describes the message ket.remote.v1.AgentMode.
 * Use `create(AgentModeSchema)` to create a new message.
 */
export declare const AgentModeSchema: GenMessage<AgentMode>;

/**
 * Since 1.24. Puts a terminal's agent in mode `mode`, one of its
 * `AgentModes.choices`: the desktop presses the agent's own shortcut until
 * the agent reports that mode. Answered with Ack, or an error saying why
 * not.
 *
 * @generated from message ket.remote.v1.SetMode
 */
export declare type SetMode = Message<"ket.remote.v1.SetMode"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: string mode = 2;
   */
  mode: string;
};

/**
 * Describes the message ket.remote.v1.SetMode.
 * Use `create(SetModeSchema)` to create a new message.
 */
export declare const SetModeSchema: GenMessage<SetMode>;

/**
 * Since 1.26. What a terminal's agent runs with: Claude's and Codex's model
 * and reasoning effort, read off their transcripts.
 *
 * @generated from message ket.remote.v1.AgentSettings
 */
export declare type AgentSettings = Message<"ket.remote.v1.AgentSettings"> & {
  /**
   * The model's id, one of `models`; empty while the agent hasn't said.
   *
   * @generated from field: string model = 1;
   */
  model: string;

  /**
   * The effort's id, one of `efforts`; empty while unknown.
   *
   * @generated from field: string effort = 2;
   */
  effort: string;

  /**
   * @generated from field: repeated ket.remote.v1.AgentChoice models = 3;
   */
  models: AgentChoice[];

  /**
   * @generated from field: repeated ket.remote.v1.AgentChoice efforts = 4;
   */
  efforts: AgentChoice[];

  /**
   * Whether a change also becomes the agent's default for new sessions, as
   * Claude's does. Codex's is for the session only.
   *
   * @generated from field: bool saves_default = 5;
   */
  savesDefault: boolean;
};

/**
 * Describes the message ket.remote.v1.AgentSettings.
 * Use `create(AgentSettingsSchema)` to create a new message.
 */
export declare const AgentSettingsSchema: GenMessage<AgentSettings>;

/**
 * @generated from message ket.remote.v1.AgentChoice
 */
export declare type AgentChoice = Message<"ket.remote.v1.AgentChoice"> & {
  /**
   * What SetModel names.
   *
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * @generated from field: string label = 2;
   */
  label: string;
};

/**
 * Describes the message ket.remote.v1.AgentChoice.
 * Use `create(AgentChoiceSchema)` to create a new message.
 */
export declare const AgentChoiceSchema: GenMessage<AgentChoice>;

/**
 * Since 1.26. Switches a terminal's agent to `model` and `effort`, either
 * empty to leave it: the desktop types the agent's own commands and waits
 * for it to confirm each. Only while the agent is idle. Answered with Ack,
 * or an error saying why not.
 *
 * @generated from message ket.remote.v1.SetModel
 */
export declare type SetModel = Message<"ket.remote.v1.SetModel"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: string model = 2;
   */
  model: string;

  /**
   * @generated from field: string effort = 3;
   */
  effort: string;
};

/**
 * Describes the message ket.remote.v1.SetModel.
 * Use `create(SetModelSchema)` to create a new message.
 */
export declare const SetModelSchema: GenMessage<SetModel>;

/**
 * Claude Code's agent view (`claude agents`): one terminal holding many
 * background sessions, each its own conversation.
 *
 * @generated from message ket.remote.v1.AgentView
 */
export declare type AgentView = Message<"ket.remote.v1.AgentView"> & {
  /**
   * Waiting on you first, then working, then done; newest first in each.
   *
   * @generated from field: repeated ket.remote.v1.BackgroundSession sessions = 1;
   */
  sessions: BackgroundSession[];

  /**
   * Since 1.22. Whether the desktop has read agent view's sessions yet:
   * until it has, `sessions` is empty for want of an answer, not of sessions.
   *
   * @generated from field: bool listed = 2;
   */
  listed: boolean;
};

/**
 * Describes the message ket.remote.v1.AgentView.
 * Use `create(AgentViewSchema)` to create a new message.
 */
export declare const AgentViewSchema: GenMessage<AgentView>;

/**
 * @generated from message ket.remote.v1.BackgroundSession
 */
export declare type BackgroundSession = Message<"ket.remote.v1.BackgroundSession"> & {
  /**
   * Claude's session id: what GetConversation and OpenAgentSession take.
   *
   * @generated from field: string session = 1;
   */
  session: string;

  /**
   * The name agent view shows for it.
   *
   * @generated from field: string name = 2;
   */
  name: string;

  /**
   * @generated from field: ket.remote.v1.BackgroundSession.State state = 3;
   */
  state: BackgroundSession_State;

  /**
   * @generated from field: int64 started_at_ms = 4;
   */
  startedAtMs: bigint;

  /**
   * Since 1.25. When it last did anything: its transcript's last write.
   *
   * @generated from field: int64 active_at_ms = 5;
   */
  activeAtMs: bigint;

  /**
   * Since 1.25. What it is doing or waiting for, in a few words — "Wants to
   * run npm test", "Edited TabBar.tsx" — and empty once it is done.
   *
   * @generated from field: string doing = 6;
   */
  doing: string;
};

/**
 * Describes the message ket.remote.v1.BackgroundSession.
 * Use `create(BackgroundSessionSchema)` to create a new message.
 */
export declare const BackgroundSessionSchema: GenMessage<BackgroundSession>;

/**
 * @generated from enum ket.remote.v1.BackgroundSession.State
 */
export enum BackgroundSession_State {
  /**
   * @generated from enum value: STATE_UNSPECIFIED = 0;
   */
  STATE_UNSPECIFIED = 0,

  /**
   * @generated from enum value: DONE = 1;
   */
  DONE = 1,

  /**
   * @generated from enum value: WORKING = 2;
   */
  WORKING = 2,

  /**
   * Waiting on a permission or a question.
   *
   * @generated from enum value: NEEDS_YOU = 3;
   */
  NEEDS_YOU = 3,
}

/**
 * Describes the enum ket.remote.v1.BackgroundSession.State.
 */
export declare const BackgroundSession_StateSchema: GenEnum<BackgroundSession_State>;

/**
 * Start sending a terminal: a checkpoint, then chunks.
 *
 * @generated from message ket.remote.v1.Subscribe
 */
export declare type Subscribe = Message<"ket.remote.v1.Subscribe"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;
};

/**
 * Describes the message ket.remote.v1.Subscribe.
 * Use `create(SubscribeSchema)` to create a new message.
 */
export declare const SubscribeSchema: GenMessage<Subscribe>;

/**
 * @generated from message ket.remote.v1.Unsubscribe
 */
export declare type Unsubscribe = Message<"ket.remote.v1.Unsubscribe"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;
};

/**
 * Describes the message ket.remote.v1.Unsubscribe.
 * Use `create(UnsubscribeSchema)` to create a new message.
 */
export declare const UnsubscribeSchema: GenMessage<Unsubscribe>;

/**
 * A terminal's screen as escape sequences that rebuild it on a fresh
 * terminal of this size. See ket-core's terminal::checkpoint. Large ones
 * arrive split across Noise messages and are reassembled before decoding.
 *
 * @generated from message ket.remote.v1.TerminalCheckpoint
 */
export declare type TerminalCheckpoint = Message<"ket.remote.v1.TerminalCheckpoint"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * The terminal's output epoch and the byte it is accurate through.
   *
   * @generated from field: uint64 epoch = 2;
   */
  epoch: bigint;

  /**
   * @generated from field: uint64 through_seq = 3;
   */
  throughSeq: bigint;

  /**
   * @generated from field: uint32 cols = 4;
   */
  cols: number;

  /**
   * @generated from field: uint32 rows = 5;
   */
  rows: number;

  /**
   * @generated from field: uint32 scrollback = 6;
   */
  scrollback: number;

  /**
   * @generated from field: bytes ansi = 7;
   */
  ansi: Uint8Array;
};

/**
 * Describes the message ket.remote.v1.TerminalCheckpoint.
 * Use `create(TerminalCheckpointSchema)` to create a new message.
 */
export declare const TerminalCheckpointSchema: GenMessage<TerminalCheckpoint>;

/**
 * Output after a checkpoint, in order.
 *
 * @generated from message ket.remote.v1.TerminalChunk
 */
export declare type TerminalChunk = Message<"ket.remote.v1.TerminalChunk"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: uint64 epoch = 2;
   */
  epoch: bigint;

  /**
   * The offset of the first byte.
   *
   * @generated from field: uint64 seq = 3;
   */
  seq: bigint;

  /**
   * @generated from field: bytes bytes = 4;
   */
  bytes: Uint8Array;
};

/**
 * Describes the message ket.remote.v1.TerminalChunk.
 * Use `create(TerminalChunkSchema)` to create a new message.
 */
export declare const TerminalChunkSchema: GenMessage<TerminalChunk>;

/**
 * The phone's copy no longer applies — a resize, a clear, or it fell behind.
 * A checkpoint follows.
 *
 * @generated from message ket.remote.v1.TerminalReset
 */
export declare type TerminalReset = Message<"ket.remote.v1.TerminalReset"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;
};

/**
 * Describes the message ket.remote.v1.TerminalReset.
 * Use `create(TerminalResetSchema)` to create a new message.
 */
export declare const TerminalResetSchema: GenMessage<TerminalReset>;

/**
 * @generated from message ket.remote.v1.TerminalClosed
 */
export declare type TerminalClosed = Message<"ket.remote.v1.TerminalClosed"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * Present once the program has been reaped.
   *
   * @generated from field: optional uint32 exit_code = 2;
   */
  exitCode?: number | undefined;

  /**
   * @generated from field: string signal = 3;
   */
  signal: string;
};

/**
 * Describes the message ket.remote.v1.TerminalClosed.
 * Use `create(TerminalClosedSchema)` to create a new message.
 */
export declare const TerminalClosedSchema: GenMessage<TerminalClosed>;

/**
 * Keystrokes. Only from the phone holding the terminal's lease.
 *
 * @generated from message ket.remote.v1.Input
 */
export declare type Input = Message<"ket.remote.v1.Input"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: bytes bytes = 2;
   */
  bytes: Uint8Array;
};

/**
 * Describes the message ket.remote.v1.Input.
 * Use `create(InputSchema)` to create a new message.
 */
export declare const InputSchema: GenMessage<Input>;

/**
 * Since 1.12. A message for the agent in a terminal, with photos and files:
 * only from the phone holding the terminal's lease, as Input is. A mutation;
 * answered with Ack once the message is typed and Enter pressed after it.
 *
 * The host keeps each file in a directory of its own, outside every
 * worktree. An image goes into the agent's input first, as a bracketed paste
 * of its path — what dropping one on the desktop's terminal does — and the
 * words follow once the agent shows it attached, or after a few seconds if it
 * never does. Any other file is named by its path under the words. Nothing is
 * typed when a file cannot be kept, so a refusal leaves the agent's input as
 * it was.
 *
 * @generated from message ket.remote.v1.SendFiles
 */
export declare type SendFiles = Message<"ket.remote.v1.SendFiles"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * What was written. Empty for photos alone.
   *
   * @generated from field: string text = 2;
   */
  text: string;

  /**
   * @generated from field: repeated ket.remote.v1.Attachment attachments = 3;
   */
  attachments: Attachment[];
};

/**
 * Describes the message ket.remote.v1.SendFiles.
 * Use `create(SendFilesSchema)` to create a new message.
 */
export declare const SendFilesSchema: GenMessage<SendFiles>;

/**
 * Since 1.12. One file of a SendFiles.
 *
 * @generated from message ket.remote.v1.Attachment
 */
export declare type Attachment = Message<"ket.remote.v1.Attachment"> & {
  /**
   * Its name on the phone, "IMG_2041.jpg". The host keeps it under this
   * name, made safe for a path; its extension says whether it is an image.
   *
   * @generated from field: string name = 1;
   */
  name: string;

  /**
   * @generated from field: bytes data = 2;
   */
  data: Uint8Array;
};

/**
 * Describes the message ket.remote.v1.Attachment.
 * Use `create(AttachmentSchema)` to create a new message.
 */
export declare const AttachmentSchema: GenMessage<Attachment>;

/**
 * Fit the terminal to the phone's screen, which a phone asks for only when
 * its person turned fitting on: by default it pans across the host's
 * columns. Since 1.5 it needs no lease — refused only while another phone
 * has control — and lasts until the phone unsubscribes or goes, when the
 * desktop's own size comes back.
 *
 * @generated from message ket.remote.v1.Resize
 */
export declare type Resize = Message<"ket.remote.v1.Resize"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: uint32 cols = 2;
   */
  cols: number;

  /**
   * @generated from field: uint32 rows = 3;
   */
  rows: number;
};

/**
 * Describes the message ket.remote.v1.Resize.
 * Use `create(ResizeSchema)` to create a new message.
 */
export declare const ResizeSchema: GenMessage<Resize>;

/**
 * Control of a terminal's input: taken, kept alive, or given back. A lease
 * lapses 30 seconds after its last renewal, and the desktop takes it back
 * with a keystroke whenever it likes.
 *
 * @generated from message ket.remote.v1.Lease
 */
export declare type Lease = Message<"ket.remote.v1.Lease"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: ket.remote.v1.Lease.Action action = 2;
   */
  action: Lease_Action;
};

/**
 * Describes the message ket.remote.v1.Lease.
 * Use `create(LeaseSchema)` to create a new message.
 */
export declare const LeaseSchema: GenMessage<Lease>;

/**
 * @generated from enum ket.remote.v1.Lease.Action
 */
export enum Lease_Action {
  /**
   * @generated from enum value: ACTION_UNSPECIFIED = 0;
   */
  ACTION_UNSPECIFIED = 0,

  /**
   * @generated from enum value: ACQUIRE = 1;
   */
  ACQUIRE = 1,

  /**
   * @generated from enum value: RENEW = 2;
   */
  RENEW = 2,

  /**
   * @generated from enum value: RELEASE = 3;
   */
  RELEASE = 3,
}

/**
 * Describes the enum ket.remote.v1.Lease.Action.
 */
export declare const Lease_ActionSchema: GenEnum<Lease_Action>;

/**
 * Interrupt or end what is running in a terminal.
 *
 * @generated from message ket.remote.v1.Signal
 */
export declare type Signal = Message<"ket.remote.v1.Signal"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: ket.remote.v1.Signal.Kind kind = 2;
   */
  kind: Signal_Kind;
};

/**
 * Describes the message ket.remote.v1.Signal.
 * Use `create(SignalSchema)` to create a new message.
 */
export declare const SignalSchema: GenMessage<Signal>;

/**
 * @generated from enum ket.remote.v1.Signal.Kind
 */
export enum Signal_Kind {
  /**
   * @generated from enum value: KIND_UNSPECIFIED = 0;
   */
  KIND_UNSPECIFIED = 0,

  /**
   * @generated from enum value: INTERRUPT = 1;
   */
  INTERRUPT = 1,

  /**
   * @generated from enum value: TERMINATE = 2;
   */
  TERMINATE = 2,
}

/**
 * Describes the enum ket.remote.v1.Signal.Kind.
 */
export declare const Signal_KindSchema: GenEnum<Signal_Kind>;

/**
 * Answer the permission prompt in a terminal. The host presses the agent's
 * own key for the choice, and only while the terminal's worktree is still
 * waiting on a person — a prompt answered at the desktop in the meantime
 * gets NOT_FOUND rather than a stray keystroke. Needs no lease: like an
 * interrupt, it is a paired phone's to do.
 *
 * @generated from message ket.remote.v1.Answer
 */
export declare type Answer = Message<"ket.remote.v1.Answer"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * @generated from field: ket.remote.v1.Answer.Choice choice = 2;
   */
  choice: Answer_Choice;

  /**
   * Since 1.6, and required: the Question.id this answers. An answer without
   * one, or for a prompt that has since been answered or replaced, is refused.
   *
   * @generated from field: uint64 question_id = 3;
   */
  questionId: bigint;
};

/**
 * Describes the message ket.remote.v1.Answer.
 * Use `create(AnswerSchema)` to create a new message.
 */
export declare const AnswerSchema: GenMessage<Answer>;

/**
 * @generated from enum ket.remote.v1.Answer.Choice
 */
export enum Answer_Choice {
  /**
   * @generated from enum value: CHOICE_UNSPECIFIED = 0;
   */
  CHOICE_UNSPECIFIED = 0,

  /**
   * @generated from enum value: ALLOW_ONCE = 1;
   */
  ALLOW_ONCE = 1,

  /**
   * @generated from enum value: ALLOW_ALWAYS = 2;
   */
  ALLOW_ALWAYS = 2,

  /**
   * @generated from enum value: DENY = 3;
   */
  DENY = 3,
}

/**
 * Describes the enum ket.remote.v1.Answer.Choice.
 */
export declare const Answer_ChoiceSchema: GenEnum<Answer_Choice>;

/**
 * Since 1.8. Answer a question the agent asked in its own words, or a plan it
 * wants approved: a Question with `asks` or `plan`. The host hands the answer
 * to the agent directly rather than pressing keys, and only while that
 * terminal is still showing that very prompt — refused with NOT_FOUND
 * otherwise, as Answer is. A mutation; answered with Ack.
 *
 * @generated from message ket.remote.v1.Respond
 */
export declare type Respond = Message<"ket.remote.v1.Respond"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * The Question.id this answers.
   *
   * @generated from field: uint64 question_id = 2;
   */
  questionId: bigint;

  /**
   * For `asks`: one per question, in the same order.
   *
   * @generated from field: repeated ket.remote.v1.Respond.Pick picks = 3;
   */
  picks: Respond_Pick[];

  /**
   * For a plan: go ahead, or — false — keep planning with `feedback`, which
   * a plan kept going needs.
   *
   * @generated from field: bool approve = 4;
   */
  approve: boolean;

  /**
   * @generated from field: string feedback = 5;
   */
  feedback: string;
};

/**
 * Describes the message ket.remote.v1.Respond.
 * Use `create(RespondSchema)` to create a new message.
 */
export declare const RespondSchema: GenMessage<Respond>;

/**
 * @generated from message ket.remote.v1.Respond.Pick
 */
export declare type Respond_Pick = Message<"ket.remote.v1.Respond.Pick"> & {
  /**
   * Indexes into that question's choices: one, or any number when it is
   * multi_select.
   *
   * @generated from field: repeated uint32 choices = 1;
   */
  choices: number[];

  /**
   * What the person wrote instead of choosing. When set, it is the answer
   * and `choices` is ignored.
   *
   * @generated from field: string other = 2;
   */
  other: string;
};

/**
 * Describes the message ket.remote.v1.Respond.Pick.
 * Use `create(Respond_PickSchema)` to create a new message.
 */
export declare const Respond_PickSchema: GenMessage<Respond_Pick>;

/**
 * Since 1.7. What an agent's session in a terminal has said, as a
 * conversation rather than a screen: answered with a Conversation. Asked
 * again with the last reply's `next` for what is new since.
 *
 * @generated from message ket.remote.v1.GetConversation
 */
export declare type GetConversation = Message<"ket.remote.v1.GetConversation"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * 0 for a first read, which returns the recent end of the session.
   *
   * @generated from field: uint64 after = 2;
   */
  after: bigint;

  /**
   * Since 1.21. One of the terminal's agent view sessions, by Claude's
   * session id, instead of the terminal's own.
   *
   * @generated from field: string session = 3;
   */
  session: string;

  /**
   * Since 1.49. Set to a reply's `first`: the turns before that point
   * instead, the recent end of what came before it, as a first read takes
   * the session's. `after` is not read, and the reply's `next` means
   * nothing.
   *
   * @generated from field: uint64 before = 4;
   */
  before: bigint;
};

/**
 * Describes the message ket.remote.v1.GetConversation.
 * Use `create(GetConversationSchema)` to create a new message.
 */
export declare const GetConversationSchema: GenMessage<GetConversation>;

/**
 * @generated from message ket.remote.v1.Conversation
 */
export declare type Conversation = Message<"ket.remote.v1.Conversation"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * False when there is no conversation to read — an agent ket cannot read
   * yet, or a terminal with no agent in it — and `reason` says which.
   *
   * @generated from field: bool supported = 2;
   */
  supported: boolean;

  /**
   * @generated from field: string reason = 3;
   */
  reason: string;

  /**
   * The agent's own session id. A different one than last time — the agent
   * started a new session in the same terminal — starts the conversation
   * over, as does `fresh`.
   *
   * @generated from field: string session = 4;
   */
  session: string;

  /**
   * Oldest first.
   *
   * @generated from field: repeated ket.remote.v1.Turn turns = 5;
   */
  turns: Turn[];

  /**
   * Where to ask from next.
   *
   * @generated from field: uint64 next = 6;
   */
  next: bigint;

  /**
   * Whether these turns replace everything before them rather than follow it.
   *
   * @generated from field: bool fresh = 7;
   */
  fresh: boolean;

  /**
   * Messages sent that the agent has not read yet, oldest first: typed while
   * it was working, waiting until it takes them in. The whole list each
   * time, not only what is new.
   *
   * @generated from field: repeated string queued = 8;
   */
  queued: string[];

  /**
   * Since 1.41. When the session began, Unix milliseconds: its transcript's
   * creation. Zero when the desktop can't tell, as for OpenCode's.
   *
   * @generated from field: uint64 started_at_ms = 9;
   */
  startedAtMs: bigint;

  /**
   * Since 1.49, on a first read, a fresh one and one `before`: where these
   * turns begin in the session, to ask for the ones before with `before`.
   * Zero when they reach its start, as OpenCode's always say.
   *
   * @generated from field: uint64 first = 10;
   */
  first: bigint;
};

/**
 * Describes the message ket.remote.v1.Conversation.
 * Use `create(ConversationSchema)` to create a new message.
 */
export declare const ConversationSchema: GenMessage<Conversation>;

/**
 * @generated from message ket.remote.v1.Turn
 */
export declare type Turn = Message<"ket.remote.v1.Turn"> & {
  /**
   * @generated from field: ket.remote.v1.Turn.Kind kind = 1;
   */
  kind: Turn_Kind;

  /**
   * @generated from field: string text = 2;
   */
  text: string;

  /**
   * For a tool, its name: "Bash", "Edit".
   *
   * @generated from field: string tool = 3;
   */
  tool: string;

  /**
   * Since 1.12. For the person, how many images the message carried. The
   * text leaves out the agent's own marks for them, "[Image #1]".
   *
   * @generated from field: uint32 images = 4;
   */
  images: number;

  /**
   * Since 1.42. When it was said, Unix milliseconds. Zero when the desktop
   * can't tell, as for Grok's.
   *
   * @generated from field: uint64 at_ms = 5;
   */
  atMs: bigint;
};

/**
 * Describes the message ket.remote.v1.Turn.
 * Use `create(TurnSchema)` to create a new message.
 */
export declare const TurnSchema: GenMessage<Turn>;

/**
 * @generated from enum ket.remote.v1.Turn.Kind
 */
export enum Turn_Kind {
  /**
   * @generated from enum value: KIND_UNSPECIFIED = 0;
   */
  KIND_UNSPECIFIED = 0,

  /**
   * The person.
   *
   * @generated from enum value: USER = 1;
   */
  USER = 1,

  /**
   * The agent's words.
   *
   * @generated from enum value: ASSISTANT = 2;
   */
  ASSISTANT = 2,

  /**
   * A tool it used, as one line: "$ cargo test", "Edited main.rs".
   *
   * @generated from enum value: TOOL = 3;
   */
  TOOL = 3,
}

/**
 * Describes the enum ket.remote.v1.Turn.Kind.
 */
export declare const Turn_KindSchema: GenEnum<Turn_Kind>;

/**
 * Since 1.7. New work from a phone: a worktree in the project, its agent
 * started on the prompt — made by ket on the desktop the way its own dialog
 * makes one. A mutation; answered with Ack once a ket window has it, or an
 * Error when none is open.
 *
 * @generated from message ket.remote.v1.StartWork
 */
export declare type StartWork = Message<"ket.remote.v1.StartWork"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * @generated from field: string prompt = 2;
   */
  prompt: string;

  /**
   * An agent by name — "claude", "codex" — or empty for the project's own.
   *
   * @generated from field: string agent = 3;
   */
  agent: string;

  /**
   * Since 1.15. Empty selects the project's default base.
   *
   * @generated from field: string base = 4;
   */
  base: string;

  /**
   * These affect the first session only.
   *
   * @generated from field: string model = 5;
   */
  model: string;

  /**
   * @generated from field: string effort = 6;
   */
  effort: string;
};

/**
 * Describes the message ket.remote.v1.StartWork.
 * Use `create(StartWorkSchema)` to create a new message.
 */
export declare const StartWorkSchema: GenMessage<StartWork>;

/**
 * @generated from message ket.remote.v1.GetStartOptions
 */
export declare type GetStartOptions = Message<"ket.remote.v1.GetStartOptions"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;
};

/**
 * Describes the message ket.remote.v1.GetStartOptions.
 * Use `create(GetStartOptionsSchema)` to create a new message.
 */
export declare const GetStartOptionsSchema: GenMessage<GetStartOptions>;

/**
 * @generated from message ket.remote.v1.AgentStartOptions
 */
export declare type AgentStartOptions = Message<"ket.remote.v1.AgentStartOptions"> & {
  /**
   * @generated from field: string agent = 1;
   */
  agent: string;

  /**
   * @generated from field: repeated string models = 2;
   */
  models: string[];

  /**
   * @generated from field: repeated string efforts = 3;
   */
  efforts: string[];
};

/**
 * Describes the message ket.remote.v1.AgentStartOptions.
 * Use `create(AgentStartOptionsSchema)` to create a new message.
 */
export declare const AgentStartOptionsSchema: GenMessage<AgentStartOptions>;

/**
 * @generated from message ket.remote.v1.StartOptions
 */
export declare type StartOptions = Message<"ket.remote.v1.StartOptions"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * @generated from field: string default_base = 2;
   */
  defaultBase: string;

  /**
   * @generated from field: repeated string local_branches = 3;
   */
  localBranches: string[];

  /**
   * @generated from field: repeated ket.remote.v1.AgentStartOptions agents = 4;
   */
  agents: AgentStartOptions[];
};

/**
 * Describes the message ket.remote.v1.StartOptions.
 * Use `create(StartOptionsSchema)` to create a new message.
 */
export declare const StartOptionsSchema: GenMessage<StartOptions>;

/**
 * @generated from message ket.remote.v1.StartSession
 */
export declare type StartSession = Message<"ket.remote.v1.StartSession"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * Empty opens a plain shell. An agent opens a fresh session.
   *
   * @generated from field: string agent = 2;
   */
  agent: string;

  /**
   * Optional for an agent; ignored for a shell.
   *
   * @generated from field: string prompt = 3;
   */
  prompt: string;

  /**
   * @generated from field: string model = 4;
   */
  model: string;

  /**
   * @generated from field: string effort = 5;
   */
  effort: string;
};

/**
 * Describes the message ket.remote.v1.StartSession.
 * Use `create(StartSessionSchema)` to create a new message.
 */
export declare const StartSessionSchema: GenMessage<StartSession>;

/**
 * Since 1.9. A project's backlog: notes on work not started yet, kept on the
 * desktop. Answered with Backlog.
 *
 * @generated from message ket.remote.v1.GetBacklog
 */
export declare type GetBacklog = Message<"ket.remote.v1.GetBacklog"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;
};

/**
 * Describes the message ket.remote.v1.GetBacklog.
 * Use `create(GetBacklogSchema)` to create a new message.
 */
export declare const GetBacklogSchema: GenMessage<GetBacklog>;

/**
 * @generated from message ket.remote.v1.Backlog
 */
export declare type Backlog = Message<"ket.remote.v1.Backlog"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * Open and done alike, newest first — the order the desktop keeps them in.
   *
   * @generated from field: repeated ket.remote.v1.BacklogNote notes = 2;
   */
  notes: BacklogNote[];
};

/**
 * Describes the message ket.remote.v1.Backlog.
 * Use `create(BacklogSchema)` to create a new message.
 */
export declare const BacklogSchema: GenMessage<Backlog>;

/**
 * @generated from message ket.remote.v1.BacklogNote
 */
export declare type BacklogNote = Message<"ket.remote.v1.BacklogNote"> & {
  /**
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * What the list shows, and the first line the agent is told.
   *
   * @generated from field: string title = 2;
   */
  title: string;

  /**
   * What the agent is told after the title.
   *
   * @generated from field: string body = 3;
   */
  body: string;

  /**
   * The names of the files kept with it. They stay on the desktop; starting
   * the note hands them to the agent there.
   *
   * @generated from field: repeated string files = 4;
   */
  files: string[];

  /**
   * Unix milliseconds.
   *
   * @generated from field: uint64 created_ms = 5;
   */
  createdMs: bigint;

  /**
   * @generated from field: uint64 updated_ms = 6;
   */
  updatedMs: bigint;

  /**
   * When it was started or marked done; zero while it is open.
   *
   * @generated from field: uint64 done_ms = 7;
   */
  doneMs: bigint;

  /**
   * The branch it was started on. Empty while open, and when it was marked
   * done by hand.
   *
   * @generated from field: string branch = 8;
   */
  branch: string;

  /**
   * Since 1.10. Unspecified from an older host, which keeps none: read it as
   * MEDIUM.
   *
   * @generated from field: ket.remote.v1.BacklogPriority priority = 9;
   */
  priority: BacklogPriority;
};

/**
 * Describes the message ket.remote.v1.BacklogNote.
 * Use `create(BacklogNoteSchema)` to create a new message.
 */
export declare const BacklogNoteSchema: GenMessage<BacklogNote>;

/**
 * Since 1.9. One change to one note. A mutation; answered with the Backlog as
 * it then is.
 *
 * @generated from message ket.remote.v1.EditBacklog
 */
export declare type EditBacklog = Message<"ket.remote.v1.EditBacklog"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * The note. Empty with SAVE, which then writes a new one at the top.
   *
   * @generated from field: string note_id = 2;
   */
  noteId: string;

  /**
   * @generated from field: ket.remote.v1.EditBacklog.Action action = 3;
   */
  action: EditBacklog_Action;

  /**
   * For SAVE.
   *
   * @generated from field: string title = 4;
   */
  title: string;

  /**
   * @generated from field: string body = 5;
   */
  body: string;

  /**
   * Since 1.10, for SAVE. Unspecified — what an older phone sends — leaves a
   * note's priority as it was, and makes a new one MEDIUM.
   *
   * @generated from field: ket.remote.v1.BacklogPriority priority = 6;
   */
  priority: BacklogPriority;
};

/**
 * Describes the message ket.remote.v1.EditBacklog.
 * Use `create(EditBacklogSchema)` to create a new message.
 */
export declare const EditBacklogSchema: GenMessage<EditBacklog>;

/**
 * @generated from enum ket.remote.v1.EditBacklog.Action
 */
export enum EditBacklog_Action {
  /**
   * @generated from enum value: ACTION_UNSPECIFIED = 0;
   */
  ACTION_UNSPECIFIED = 0,

  /**
   * Its title and body, from the fields below. Its files are left alone.
   *
   * @generated from enum value: SAVE = 1;
   */
  SAVE = 1,

  /**
   * Done by hand, for work that happened somewhere else.
   *
   * @generated from enum value: DONE = 2;
   */
  DONE = 2,

  /**
   * Back among the open notes.
   *
   * @generated from enum value: REOPEN = 3;
   */
  REOPEN = 3,

  /**
   * Deleted, with its files.
   *
   * @generated from enum value: REMOVE = 4;
   */
  REMOVE = 4,
}

/**
 * Describes the enum ket.remote.v1.EditBacklog.Action.
 */
export declare const EditBacklog_ActionSchema: GenEnum<EditBacklog_Action>;

/**
 * Since 1.9. Starts an open note as work, as the desktop's backlog does: a new
 * worktree named after it, its agent handed the title, the body and the
 * note's files. A mutation; answered with Ack once a ket window has it, or an
 * Error when none is open. The note is marked done once the worktree exists.
 *
 * @generated from message ket.remote.v1.StartNote
 */
export declare type StartNote = Message<"ket.remote.v1.StartNote"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * @generated from field: string note_id = 2;
   */
  noteId: string;
};

/**
 * Describes the message ket.remote.v1.StartNote.
 * Use `create(StartNoteSchema)` to create a new message.
 */
export declare const StartNoteSchema: GenMessage<StartNote>;

/**
 * Since 1.7. The files a worktree would bring to its base if it were merged
 * now — committed and uncommitted work since it last shared a commit with its
 * base, and new files. Answered with Changes.
 *
 * @generated from message ket.remote.v1.GetChanges
 */
export declare type GetChanges = Message<"ket.remote.v1.GetChanges"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;
};

/**
 * Describes the message ket.remote.v1.GetChanges.
 * Use `create(GetChangesSchema)` to create a new message.
 */
export declare const GetChangesSchema: GenMessage<GetChanges>;

/**
 * @generated from message ket.remote.v1.Changes
 */
export declare type Changes = Message<"ket.remote.v1.Changes"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: repeated ket.remote.v1.FileChange files = 2;
   */
  files: FileChange[];

  /**
   * What they are measured against: the base branch, or empty for the
   * repository's own checkout (against its last commit).
   *
   * @generated from field: string base = 3;
   */
  base: string;

  /**
   * Why there is no list, when there is none.
   *
   * @generated from field: string error = 4;
   */
  error: string;
};

/**
 * Describes the message ket.remote.v1.Changes.
 * Use `create(ChangesSchema)` to create a new message.
 */
export declare const ChangesSchema: GenMessage<Changes>;

/**
 * @generated from message ket.remote.v1.FileChange
 */
export declare type FileChange = Message<"ket.remote.v1.FileChange"> & {
  /**
   * @generated from field: string path = 1;
   */
  path: string;

  /**
   * @generated from field: uint32 added = 2;
   */
  added: number;

  /**
   * @generated from field: uint32 removed = 3;
   */
  removed: number;

  /**
   * @generated from field: ket.remote.v1.FileChange.Status status = 4;
   */
  status: FileChange_Status;

  /**
   * No line counts: a binary file.
   *
   * @generated from field: bool binary = 5;
   */
  binary: boolean;
};

/**
 * Describes the message ket.remote.v1.FileChange.
 * Use `create(FileChangeSchema)` to create a new message.
 */
export declare const FileChangeSchema: GenMessage<FileChange>;

/**
 * @generated from enum ket.remote.v1.FileChange.Status
 */
export enum FileChange_Status {
  /**
   * @generated from enum value: STATUS_UNSPECIFIED = 0;
   */
  STATUS_UNSPECIFIED = 0,

  /**
   * @generated from enum value: MODIFIED = 1;
   */
  MODIFIED = 1,

  /**
   * @generated from enum value: ADDED = 2;
   */
  ADDED = 2,

  /**
   * @generated from enum value: DELETED = 3;
   */
  DELETED = 3,
}

/**
 * Describes the enum ket.remote.v1.FileChange.Status.
 */
export declare const FileChange_StatusSchema: GenEnum<FileChange_Status>;

/**
 * Since 1.7. One changed file's diff, unified, as GetChanges measured it.
 * Only a path Changes lists is shown. Answered with Diff.
 *
 * @generated from message ket.remote.v1.GetDiff
 */
export declare type GetDiff = Message<"ket.remote.v1.GetDiff"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: string path = 2;
   */
  path: string;
};

/**
 * Describes the message ket.remote.v1.GetDiff.
 * Use `create(GetDiffSchema)` to create a new message.
 */
export declare const GetDiffSchema: GenMessage<GetDiff>;

/**
 * @generated from message ket.remote.v1.Diff
 */
export declare type Diff = Message<"ket.remote.v1.Diff"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: string path = 2;
   */
  path: string;

  /**
   * @generated from field: string text = 3;
   */
  text: string;

  /**
   * Cut short: the diff is longer than the phone is sent.
   *
   * @generated from field: bool truncated = 4;
   */
  truncated: boolean;

  /**
   * @generated from field: string error = 5;
   */
  error: string;
};

/**
 * Describes the message ket.remote.v1.Diff.
 * Use `create(DiffSchema)` to create a new message.
 */
export declare const DiffSchema: GenMessage<Diff>;

/**
 * Since 1.7. Merge a worktree into its base, as ket's Merge does — its
 * uncommitted work committed first. A mutation; answered with Ack once a
 * ket window has it, or an Error when none is open. What the merge did shows
 * in the snapshots that follow.
 *
 * @generated from message ket.remote.v1.MergeWorktree
 */
export declare type MergeWorktree = Message<"ket.remote.v1.MergeWorktree"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;
};

/**
 * Describes the message ket.remote.v1.MergeWorktree.
 * Use `create(MergeWorktreeSchema)` to create a new message.
 */
export declare const MergeWorktreeSchema: GenMessage<MergeWorktree>;

/**
 * Since 1.11. Hand the failed checks of a worktree's pull request to its
 * agent, as the desktop's Fix checks with agent does: ket reads what the
 * failed jobs printed, saves it on the desktop, and types a message naming
 * them into the worktree's agent — starting one if none is running. Needs a
 * ket window open, as StartWork does. A mutation; answered with
 * ChecksHandedOver once the agent has the message, or one is starting with
 * it, or an Error saying why not. Reading logs and starting an agent can take
 * a minute or two, so the answer does too.
 *
 * The desktop carries on if the phone's connection drops meanwhile. Asked
 * again under the same idempotency key, it answers with how that one went —
 * waiting for it first, if it is still going — rather than doing it again.
 *
 * @generated from message ket.remote.v1.FixChecks
 */
export declare type FixChecks = Message<"ket.remote.v1.FixChecks"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;
};

/**
 * Describes the message ket.remote.v1.FixChecks.
 * Use `create(FixChecksSchema)` to create a new message.
 */
export declare const FixChecksSchema: GenMessage<FixChecks>;

/**
 * Since 1.11. The answer to FixChecks: the message is with the agent.
 *
 * @generated from message ket.remote.v1.ChecksHandedOver
 */
export declare type ChecksHandedOver = Message<"ket.remote.v1.ChecksHandedOver"> & {
  /**
   * No agent was running, and the one ket on the desktop is starting —
   * setting up the worktree first, perhaps — has not taken the message yet.
   * It will once it is up; asking again would give it the message twice.
   *
   * @generated from field: bool starting = 1;
   */
  starting: boolean;
};

/**
 * Describes the message ket.remote.v1.ChecksHandedOver.
 * Use `create(ChecksHandedOverSchema)` to create a new message.
 */
export declare const ChecksHandedOverSchema: GenMessage<ChecksHandedOver>;

/**
 * Since 1.14. Comments on a worktree's diff, for its agent, as the desktop's
 * Send to agent sends its review: ket on the desktop writes them into one
 * message — whose branch, against what, each comment under its lines — and
 * types it into the worktree's agent. Needs a ket window open, and an agent
 * running there that is not waiting on a prompt — nor, for a local model,
 * busy with other work: a phone's review is not queued behind it. A
 * mutation; answered with Ack once the agent has the message, or an Error
 * saying why not.
 *
 * Asked again under the same idempotency key — after the connection dropped
 * while it waited — it answers with how that one went rather than sending
 * the review twice.
 *
 * @generated from message ket.remote.v1.SendReview
 */
export declare type SendReview = Message<"ket.remote.v1.SendReview"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: repeated ket.remote.v1.ReviewComment comments = 2;
   */
  comments: ReviewComment[];
};

/**
 * Describes the message ket.remote.v1.SendReview.
 * Use `create(SendReviewSchema)` to create a new message.
 */
export declare const SendReviewSchema: GenMessage<SendReview>;

/**
 * @generated from message ket.remote.v1.ReviewComment
 */
export declare type ReviewComment = Message<"ket.remote.v1.ReviewComment"> & {
  /**
   * The file, as Changes lists it.
   *
   * @generated from field: string path = 1;
   */
  path: string;

  /**
   * Which lines, as the desktop says them: `line 12`, `lines 12–18`.
   *
   * @generated from field: string lines = 2;
   */
  lines: string;

  /**
   * The lines themselves, as the diff showed them, each after its `+`, `-`
   * or space.
   *
   * @generated from field: string text = 3;
   */
  text: string;

  /**
   * What should change.
   *
   * @generated from field: string comment = 4;
   */
  comment: string;
};

/**
 * Describes the message ket.remote.v1.ReviewComment.
 * Use `create(ReviewCommentSchema)` to create a new message.
 */
export declare const ReviewCommentSchema: GenMessage<ReviewComment>;

/**
 * Since 1.16. What a pull request for a worktree would be, read before
 * anything is pushed: the words the desktop's Pull request… dialog opens
 * with, and the facts it states first. All of it is local — the remote is
 * named, not asked — so it answers at once. Answered with a
 * PullRequestDraft.
 *
 * @generated from message ket.remote.v1.GetPullRequestDraft
 */
export declare type GetPullRequestDraft = Message<"ket.remote.v1.GetPullRequestDraft"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;
};

/**
 * Describes the message ket.remote.v1.GetPullRequestDraft.
 * Use `create(GetPullRequestDraftSchema)` to create a new message.
 */
export declare const GetPullRequestDraftSchema: GenMessage<GetPullRequestDraft>;

/**
 * @generated from message ket.remote.v1.PullRequestDraft
 */
export declare type PullRequestDraft = Message<"ket.remote.v1.PullRequestDraft"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * The worktree's branch, which becomes the pull request's head.
   *
   * @generated from field: string branch = 2;
   */
  branch: string;

  /**
   * The branch it was cut from, which the pull request asks to merge into.
   *
   * @generated from field: string base = 3;
   */
  base: string;

  /**
   * The remote it would be pushed to. Empty when the repository has none,
   * and so cannot be pushed.
   *
   * @generated from field: string remote = 4;
   */
  remote: string;

  /**
   * A title to offer: the backlog note the branch was started from, or the
   * branch name made readable.
   *
   * @generated from field: string title = 5;
   */
  title: string;

  /**
   * A description to offer: `Closes #142` for a branch named for an issue,
   * else empty.
   *
   * @generated from field: string body = 6;
   */
  body: string;

  /**
   * How many paths are uncommitted: they are committed first.
   *
   * @generated from field: uint32 changes = 7;
   */
  changes: number;

  /**
   * The pull request ket remembers opening for the branch; zero for none.
   * It may have closed since: OpenPullRequest asks GitHub, pushes to one
   * still open, and opens another with the words given when none is.
   *
   * @generated from field: uint64 existing_number = 8;
   */
  existingNumber: bigint;

  /**
   * @generated from field: string existing_url = 9;
   */
  existingUrl: string;
};

/**
 * Describes the message ket.remote.v1.PullRequestDraft.
 * Use `create(PullRequestDraftSchema)` to create a new message.
 */
export declare const PullRequestDraftSchema: GenMessage<PullRequestDraft>;

/**
 * Since 1.16. Commit a worktree's uncommitted work, push its branch, and
 * open a pull request for it into its base — or, when the branch already
 * has one open, push to that one — as the desktop's Pull request… does.
 * Needs no ket window. A mutation; answered with PullRequestOpened, or an
 * Error saying why not: no remote, a conflict, a rebase half done, a push
 * the remote refused. A push takes a while, and so does the answer.
 *
 * The desktop carries on if the phone's connection drops meanwhile. Asked
 * again under the same idempotency key, it answers with how that one went —
 * waiting for it first, if it is still going — rather than pushing again.
 *
 * @generated from message ket.remote.v1.OpenPullRequest
 */
export declare type OpenPullRequest = Message<"ket.remote.v1.OpenPullRequest"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * Required.
   *
   * @generated from field: string title = 2;
   */
  title: string;

  /**
   * Markdown. May be empty.
   *
   * @generated from field: string body = 3;
   */
  body: string;

  /**
   * @generated from field: bool draft = 4;
   */
  draft: boolean;
};

/**
 * Describes the message ket.remote.v1.OpenPullRequest.
 * Use `create(OpenPullRequestSchema)` to create a new message.
 */
export declare const OpenPullRequestSchema: GenMessage<OpenPullRequest>;

/**
 * Since 1.16. The answer to OpenPullRequest.
 *
 * @generated from message ket.remote.v1.PullRequestOpened
 */
export declare type PullRequestOpened = Message<"ket.remote.v1.PullRequestOpened"> & {
  /**
   * @generated from field: uint64 number = 1;
   */
  number: bigint;

  /**
   * Its page on GitHub.
   *
   * @generated from field: string url = 2;
   */
  url: string;

  /**
   * @generated from field: string branch = 3;
   */
  branch: string;

  /**
   * @generated from field: string base = 4;
   */
  base: string;

  /**
   * Where the branch was pushed.
   *
   * @generated from field: string remote = 5;
   */
  remote: string;

  /**
   * It was open already, so none was made: the branch was pushed to it.
   *
   * @generated from field: bool existed = 6;
   */
  existed: boolean;

  /**
   * How many files the commit made first took; zero when nothing was
   * uncommitted.
   *
   * @generated from field: uint32 committed = 7;
   */
  committed: number;
};

/**
 * Describes the message ket.remote.v1.PullRequestOpened.
 * Use `create(PullRequestOpenedSchema)` to create a new message.
 */
export declare const PullRequestOpenedSchema: GenMessage<PullRequestOpened>;

/**
 * Since 1.19. Merge a worktree's pull request, as the desktop's Merge pull
 * request does. Needs no ket window. A mutation; answered with
 * PullRequestMerged, or an Error in GitHub's own words when it refuses.
 * Asked again under the same idempotency key, it answers with how that one
 * went rather than merging twice.
 *
 * @generated from message ket.remote.v1.MergePullRequest
 */
export declare type MergePullRequest = Message<"ket.remote.v1.MergePullRequest"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * Unspecified uses the repository's default of the methods it allows.
   *
   * @generated from field: ket.remote.v1.PullRequestMergeMethod method = 2;
   */
  method: PullRequestMergeMethod;

  /**
   * Since 1.45, in place of `worktree_id`: pull request `number` of the
   * project, whether or not a worktree has its branch. GitHub is asked where
   * it stands first.
   *
   * @generated from field: string project_id = 3;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 4;
   */
  number: bigint;

  /**
   * Since 1.46, with `number`: the repository it is in, `owner/name`, when
   * it is not the project's own but another of its owner's
   * (`PullRequestRow.repo`).
   *
   * @generated from field: string repo = 5;
   */
  repo: string;
};

/**
 * Describes the message ket.remote.v1.MergePullRequest.
 * Use `create(MergePullRequestSchema)` to create a new message.
 */
export declare const MergePullRequestSchema: GenMessage<MergePullRequest>;

/**
 * @generated from message ket.remote.v1.PullRequestMerged
 */
export declare type PullRequestMerged = Message<"ket.remote.v1.PullRequestMerged"> & {
  /**
   * @generated from field: uint64 number = 1;
   */
  number: bigint;

  /**
   * @generated from field: string url = 2;
   */
  url: string;

  /**
   * @generated from field: ket.remote.v1.PullRequestMergeMethod method = 3;
   */
  method: PullRequestMergeMethod;
};

/**
 * Describes the message ket.remote.v1.PullRequestMerged.
 * Use `create(PullRequestMergedSchema)` to create a new message.
 */
export declare const PullRequestMergedSchema: GenMessage<PullRequestMerged>;

/**
 * Since 1.19. Update a worktree's pull request branch from its base
 * (`gh pr update-branch`). Needs no ket window. A mutation.
 *
 * @generated from message ket.remote.v1.UpdatePullRequest
 */
export declare type UpdatePullRequest = Message<"ket.remote.v1.UpdatePullRequest"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * Since 1.45, in place of `worktree_id`: pull request `number` of the
   * project, whether or not a worktree has its branch. GitHub is asked where
   * it stands first.
   *
   * @generated from field: string project_id = 2;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 3;
   */
  number: bigint;

  /**
   * Since 1.46, with `number`: the repository it is in, `owner/name`, when
   * it is not the project's own but another of its owner's
   * (`PullRequestRow.repo`).
   *
   * @generated from field: string repo = 4;
   */
  repo: string;
};

/**
 * Describes the message ket.remote.v1.UpdatePullRequest.
 * Use `create(UpdatePullRequestSchema)` to create a new message.
 */
export declare const UpdatePullRequestSchema: GenMessage<UpdatePullRequest>;

/**
 * @generated from message ket.remote.v1.PullRequestUpdated
 */
export declare type PullRequestUpdated = Message<"ket.remote.v1.PullRequestUpdated"> & {
  /**
   * @generated from field: uint64 number = 1;
   */
  number: bigint;
};

/**
 * Describes the message ket.remote.v1.PullRequestUpdated.
 * Use `create(PullRequestUpdatedSchema)` to create a new message.
 */
export declare const PullRequestUpdatedSchema: GenMessage<PullRequestUpdated>;

/**
 * Since 1.19. Mark a draft pull request ready for review.
 *
 * @generated from message ket.remote.v1.ReadyPullRequest
 */
export declare type ReadyPullRequest = Message<"ket.remote.v1.ReadyPullRequest"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * Since 1.45, in place of `worktree_id`: pull request `number` of the
   * project, whether or not a worktree has its branch. GitHub is asked where
   * it stands first.
   *
   * @generated from field: string project_id = 2;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 3;
   */
  number: bigint;

  /**
   * Since 1.46, with `number`: the repository it is in, `owner/name`, when
   * it is not the project's own but another of its owner's
   * (`PullRequestRow.repo`).
   *
   * @generated from field: string repo = 4;
   */
  repo: string;
};

/**
 * Describes the message ket.remote.v1.ReadyPullRequest.
 * Use `create(ReadyPullRequestSchema)` to create a new message.
 */
export declare const ReadyPullRequestSchema: GenMessage<ReadyPullRequest>;

/**
 * @generated from message ket.remote.v1.PullRequestReadied
 */
export declare type PullRequestReadied = Message<"ket.remote.v1.PullRequestReadied"> & {
  /**
   * @generated from field: uint64 number = 1;
   */
  number: bigint;
};

/**
 * Describes the message ket.remote.v1.PullRequestReadied.
 * Use `create(PullRequestReadiedSchema)` to create a new message.
 */
export declare const PullRequestReadiedSchema: GenMessage<PullRequestReadied>;

/**
 * Since 1.19. Reopen a closed unmerged pull request.
 *
 * @generated from message ket.remote.v1.ReopenPullRequest
 */
export declare type ReopenPullRequest = Message<"ket.remote.v1.ReopenPullRequest"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * Since 1.45, in place of `worktree_id`: pull request `number` of the
   * project, whether or not a worktree has its branch. GitHub is asked where
   * it stands first.
   *
   * @generated from field: string project_id = 2;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 3;
   */
  number: bigint;

  /**
   * Since 1.46, with `number`: the repository it is in, `owner/name`, when
   * it is not the project's own but another of its owner's
   * (`PullRequestRow.repo`).
   *
   * @generated from field: string repo = 4;
   */
  repo: string;
};

/**
 * Describes the message ket.remote.v1.ReopenPullRequest.
 * Use `create(ReopenPullRequestSchema)` to create a new message.
 */
export declare const ReopenPullRequestSchema: GenMessage<ReopenPullRequest>;

/**
 * @generated from message ket.remote.v1.PullRequestReopened
 */
export declare type PullRequestReopened = Message<"ket.remote.v1.PullRequestReopened"> & {
  /**
   * @generated from field: uint64 number = 1;
   */
  number: bigint;
};

/**
 * Describes the message ket.remote.v1.PullRequestReopened.
 * Use `create(PullRequestReopenedSchema)` to create a new message.
 */
export declare const PullRequestReopenedSchema: GenMessage<PullRequestReopened>;

/**
 * Since 1.47. Post a review of a pull request on GitHub as the account its
 * project is read as (`gh pr review`): a comment on the whole of it, or
 * approving it, or asking for changes, each with what `body` says. GitHub
 * refuses approving or asking changes of one's own pull request, and a
 * comment or changes asked for with nothing said. Needs no ket window. A
 * mutation; answered with PullRequestReviewed, or an Error saying why not.
 * Asked again under the same idempotency key, it answers with how that one
 * went rather than posting it twice.
 *
 * @generated from message ket.remote.v1.ReviewPullRequest
 */
export declare type ReviewPullRequest = Message<"ket.remote.v1.ReviewPullRequest"> & {
  /**
   * A worktree's own, or in its place pull request `number` of the project,
   * in `repo` when that is another of its owner's, as MergePullRequest names
   * one.
   *
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: string project_id = 2;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 3;
   */
  number: bigint;

  /**
   * @generated from field: string repo = 4;
   */
  repo: string;

  /**
   * COMMENTED, APPROVED or CHANGES_REQUESTED.
   *
   * @generated from field: ket.remote.v1.PullRequestReview.Verdict verdict = 5;
   */
  verdict: PullRequestReview_Verdict;

  /**
   * In GitHub's Markdown.
   *
   * @generated from field: string body = 6;
   */
  body: string;
};

/**
 * Describes the message ket.remote.v1.ReviewPullRequest.
 * Use `create(ReviewPullRequestSchema)` to create a new message.
 */
export declare const ReviewPullRequestSchema: GenMessage<ReviewPullRequest>;

/**
 * @generated from message ket.remote.v1.PullRequestReviewed
 */
export declare type PullRequestReviewed = Message<"ket.remote.v1.PullRequestReviewed"> & {
  /**
   * @generated from field: uint64 number = 1;
   */
  number: bigint;
};

/**
 * Describes the message ket.remote.v1.PullRequestReviewed.
 * Use `create(PullRequestReviewedSchema)` to create a new message.
 */
export declare const PullRequestReviewedSchema: GenMessage<PullRequestReviewed>;

/**
 * Since 1.19. Hand a worktree's unresolved review comments to its agent, as
 * the desktop's Address comments with agent does. Needs a ket window open.
 * A mutation; answered with CommentsHandedOver, or an Error saying why not.
 * Asked again under the same idempotency key, it answers with how that one
 * went rather than giving the agent the message twice.
 *
 * @generated from message ket.remote.v1.AddressComments
 */
export declare type AddressComments = Message<"ket.remote.v1.AddressComments"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;
};

/**
 * Describes the message ket.remote.v1.AddressComments.
 * Use `create(AddressCommentsSchema)` to create a new message.
 */
export declare const AddressCommentsSchema: GenMessage<AddressComments>;

/**
 * @generated from message ket.remote.v1.CommentsHandedOver
 */
export declare type CommentsHandedOver = Message<"ket.remote.v1.CommentsHandedOver"> & {
  /**
   * No agent was running, and the one ket on the desktop is starting has
   * not taken the message yet.
   *
   * @generated from field: bool starting = 1;
   */
  starting: boolean;
};

/**
 * Describes the message ket.remote.v1.CommentsHandedOver.
 * Use `create(CommentsHandedOverSchema)` to create a new message.
 */
export declare const CommentsHandedOverSchema: GenMessage<CommentsHandedOver>;

/**
 * Since 1.48. Hand the unresolved review comments of pull request `number`
 * of a project to an agent, as AddressComments does a worktree's, when no
 * worktree may have it: to the agent of the project's worktree that has its
 * branch checked out, or else of a worktree ket makes for it. That one is on
 * the pull request's own branch, fetched from origin and tracking it there,
 * so what the agent pushes updates the pull request; a local branch of that
 * name is kept as it is, for the agent to pull. Refused for a pull request
 * from a fork, whose branch is not in origin, and while git has the branch
 * checked out somewhere else, which it names. Only the project's own
 * repository's, and only while it is open with changes requested or review
 * comments unresolved. Needs a ket window open. A mutation; answered with
 * PullRequestCommentsHandedOver, or an Error saying why not. Asked again
 * under the same idempotency key, it answers with how that one went rather
 * than doing it twice.
 *
 * @generated from message ket.remote.v1.AddressPullRequestComments
 */
export declare type AddressPullRequestComments = Message<"ket.remote.v1.AddressPullRequestComments"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 2;
   */
  number: bigint;
};

/**
 * Describes the message ket.remote.v1.AddressPullRequestComments.
 * Use `create(AddressPullRequestCommentsSchema)` to create a new message.
 */
export declare const AddressPullRequestCommentsSchema: GenMessage<AddressPullRequestComments>;

/**
 * @generated from message ket.remote.v1.PullRequestCommentsHandedOver
 */
export declare type PullRequestCommentsHandedOver = Message<"ket.remote.v1.PullRequestCommentsHandedOver"> & {
  /**
   * The worktree whose agent has them, or is starting with them.
   *
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * As CommentsHandedOver's.
   *
   * @generated from field: bool starting = 2;
   */
  starting: boolean;
};

/**
 * Describes the message ket.remote.v1.PullRequestCommentsHandedOver.
 * Use `create(PullRequestCommentsHandedOverSchema)` to create a new message.
 */
export declare const PullRequestCommentsHandedOverSchema: GenMessage<PullRequestCommentsHandedOver>;

/**
 * Since 1.43. Read a worktree's pull request as its page on GitHub has it.
 * The desktop asks GitHub with `gh`, which takes a moment, and needs no ket
 * window. Nothing is changed by it. Answered with a PullRequestPage, or an
 * Error saying why not: no pull request found for the worktree, or what
 * `gh` said.
 *
 * @generated from message ket.remote.v1.GetPullRequest
 */
export declare type GetPullRequest = Message<"ket.remote.v1.GetPullRequest"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * Since 1.44, in place of `worktree_id`: pull request `number` of the
   * project, whether or not a worktree has its branch.
   *
   * @generated from field: string project_id = 2;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 3;
   */
  number: bigint;

  /**
   * Since 1.46, with `number`: the repository it is in, `owner/name`, when
   * it is not the project's own but another of its owner's
   * (`PullRequestRow.repo`).
   *
   * @generated from field: string repo = 4;
   */
  repo: string;
};

/**
 * Describes the message ket.remote.v1.GetPullRequest.
 * Use `create(GetPullRequestSchema)` to create a new message.
 */
export declare const GetPullRequestSchema: GenMessage<GetPullRequest>;

/**
 * @generated from message ket.remote.v1.PullRequestPage
 */
export declare type PullRequestPage = Message<"ket.remote.v1.PullRequestPage"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: uint64 number = 2;
   */
  number: bigint;

  /**
   * @generated from field: string title = 3;
   */
  title: string;

  /**
   * Its description, in GitHub's Markdown.
   *
   * @generated from field: string body = 4;
   */
  body: string;

  /**
   * Who opened it: a GitHub login.
   *
   * @generated from field: string author = 5;
   */
  author: string;

  /**
   * When it was opened, Unix milliseconds. Zero when GitHub did not say.
   *
   * @generated from field: uint64 opened_ms = 6;
   */
  openedMs: bigint;

  /**
   * The branch it asks to merge into.
   *
   * @generated from field: string base = 7;
   */
  base: string;

  /**
   * How many commits it carries.
   *
   * @generated from field: uint32 commits = 8;
   */
  commits: number;

  /**
   * In GitHub's order.
   *
   * @generated from field: repeated ket.remote.v1.PullRequestCheck checks = 9;
   */
  checks: PullRequestCheck[];

  /**
   * Oldest first. A review still being written is not among them.
   *
   * @generated from field: repeated ket.remote.v1.PullRequestReview reviews = 10;
   */
  reviews: PullRequestReview[];

  /**
   * The comments under it, on no line. Oldest first.
   *
   * @generated from field: repeated ket.remote.v1.PullRequestComment comments = 11;
   */
  comments: PullRequestComment[];

  /**
   * The threads on its lines, in GitHub's order.
   *
   * @generated from field: repeated ket.remote.v1.PullRequestThread threads = 12;
   */
  threads: PullRequestThread[];

  /**
   * Some of its text was too long to carry and was cut short.
   *
   * @generated from field: bool cut = 13;
   */
  cut: boolean;

  /**
   * Since 1.44. The project it is in, when it was asked for by number.
   *
   * @generated from field: string project_id = 14;
   */
  projectId: string;

  /**
   * The branch it brings in.
   *
   * @generated from field: string head = 15;
   */
  head: string;

  /**
   * Its page on GitHub.
   *
   * @generated from field: string url = 16;
   */
  url: string;

  /**
   * @generated from field: bool draft = 17;
   */
  draft: boolean;

  /**
   * @generated from field: ket.remote.v1.PullRequestSummary.Review review = 18;
   */
  review: PullRequestSummary_Review;

  /**
   * @generated from field: ket.remote.v1.PullRequestSummary.State state = 19;
   */
  state: PullRequestSummary_State;

  /**
   * Since 1.45, for one read by number: where it stands, as a worktree's
   * summary would say, the merge methods its repository allows among it, for
   * acting on it. Unset for a fork's, which is not read that way.
   *
   * @generated from field: ket.remote.v1.PullRequestSummary summary = 20;
   */
  summary?: PullRequestSummary | undefined;

  /**
   * Since 1.46. Who merged it: a GitHub login. Empty while it is not merged.
   *
   * @generated from field: string merged_by = 21;
   */
  mergedBy: string;

  /**
   * Since 1.46. When it was merged or closed, Unix milliseconds. Zero while
   * it is open, or when GitHub did not say.
   *
   * @generated from field: uint64 ended_ms = 22;
   */
  endedMs: bigint;

  /**
   * Since 1.47. The GitHub login it was read as: whom a review posted from
   * the phone is by. Empty when GitHub did not say.
   *
   * @generated from field: string viewer = 23;
   */
  viewer: string;
};

/**
 * Describes the message ket.remote.v1.PullRequestPage.
 * Use `create(PullRequestPageSchema)` to create a new message.
 */
export declare const PullRequestPageSchema: GenMessage<PullRequestPage>;

/**
 * Since 1.44. The pull requests open in each project named, read from GitHub
 * when a phone asks: not kept in the snapshot, so a phone not looking costs
 * nothing. Each project is read as its own GitHub account. Answered with a
 * PullRequestList.
 *
 * @generated from message ket.remote.v1.ListPullRequests
 */
export declare type ListPullRequests = Message<"ket.remote.v1.ListPullRequests"> & {
  /**
   * @generated from field: repeated string project_ids = 1;
   */
  projectIds: string[];

  /**
   * Only those opened by the account each project is read as.
   *
   * @generated from field: bool mine = 2;
   */
  mine: boolean;

  /**
   * Read again now, rather than take a read from the last half minute.
   *
   * @generated from field: bool fresh = 3;
   */
  fresh: boolean;

  /**
   * Since 1.46. Those merged or closed in the last 30 days, most recently
   * closed first, in place of the open ones.
   *
   * @generated from field: bool closed = 4;
   */
  closed: boolean;
};

/**
 * Describes the message ket.remote.v1.ListPullRequests.
 * Use `create(ListPullRequestsSchema)` to create a new message.
 */
export declare const ListPullRequestsSchema: GenMessage<ListPullRequests>;

/**
 * @generated from message ket.remote.v1.PullRequestList
 */
export declare type PullRequestList = Message<"ket.remote.v1.PullRequestList"> & {
  /**
   * In the order asked.
   *
   * @generated from field: repeated ket.remote.v1.ProjectPullRequests projects = 1;
   */
  projects: ProjectPullRequests[];

  /**
   * @generated from field: bool mine = 2;
   */
  mine: boolean;

  /**
   * Since 1.46: as asked.
   *
   * @generated from field: bool closed = 3;
   */
  closed: boolean;
};

/**
 * Describes the message ket.remote.v1.PullRequestList.
 * Use `create(PullRequestListSchema)` to create a new message.
 */
export declare const PullRequestListSchema: GenMessage<PullRequestList>;

/**
 * One project's open pull requests, most recently changed first.
 *
 * @generated from message ket.remote.v1.ProjectPullRequests
 */
export declare type ProjectPullRequests = Message<"ket.remote.v1.ProjectPullRequests"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * The GitHub account it was read as: who "mine" means. Empty when unknown.
   *
   * @generated from field: string login = 2;
   */
  login: string;

  /**
   * @generated from field: repeated ket.remote.v1.PullRequestRow rows = 3;
   */
  rows: PullRequestRow[];

  /**
   * Why it could not be read; empty when it was.
   *
   * @generated from field: string error = 4;
   */
  error: string;

  /**
   * More are open than were read.
   *
   * @generated from field: bool partial = 5;
   */
  partial: boolean;

  /**
   * Not on GitHub: nothing to show, and nothing wrong.
   *
   * @generated from field: bool not_on_github = 6;
   */
  notOnGithub: boolean;
};

/**
 * Describes the message ket.remote.v1.ProjectPullRequests.
 * Use `create(ProjectPullRequestsSchema)` to create a new message.
 */
export declare const ProjectPullRequestsSchema: GenMessage<ProjectPullRequests>;

/**
 * One open pull request, as a list row shows it.
 *
 * @generated from message ket.remote.v1.PullRequestRow
 */
export declare type PullRequestRow = Message<"ket.remote.v1.PullRequestRow"> & {
  /**
   * Where it stands. `unresolved_comments` and the merge methods are not
   * read for a list.
   *
   * @generated from field: ket.remote.v1.PullRequestSummary summary = 1;
   */
  summary?: PullRequestSummary | undefined;

  /**
   * @generated from field: string title = 2;
   */
  title: string;

  /**
   * The branch it brings in.
   *
   * @generated from field: string head = 3;
   */
  head: string;

  /**
   * Who opened it: a GitHub login.
   *
   * @generated from field: string author = 4;
   */
  author: string;

  /**
   * When it last changed, Unix milliseconds.
   *
   * @generated from field: uint64 updated_ms = 5;
   */
  updatedMs: bigint;

  /**
   * The worktree on this desktop whose own pull request it is, by number,
   * whose pull request screen has its actions; empty when none is.
   *
   * @generated from field: string worktree_id = 6;
   */
  worktreeId: string;

  /**
   * Since 1.46. The repository it is in, `owner/name`, when it is not the
   * project's own: one of the same owner's that no project has, its open
   * pull requests folded under this one. Empty for the project's own.
   *
   * @generated from field: string repo = 7;
   */
  repo: string;

  /**
   * Since 1.46. When it was merged or closed, Unix milliseconds: in a list
   * of closed ones. Zero while it is open.
   *
   * @generated from field: uint64 ended_ms = 8;
   */
  endedMs: bigint;
};

/**
 * Describes the message ket.remote.v1.PullRequestRow.
 * Use `create(PullRequestRowSchema)` to create a new message.
 */
export declare const PullRequestRowSchema: GenMessage<PullRequestRow>;

/**
 * Since 1.44. A project's pull request's diff as GitHub has it: everything it
 * would merge, as one unified diff. Answered with a PullRequestDiff.
 *
 * @generated from message ket.remote.v1.GetPullRequestDiff
 */
export declare type GetPullRequestDiff = Message<"ket.remote.v1.GetPullRequestDiff"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 2;
   */
  number: bigint;

  /**
   * Since 1.46, with `number`: the repository it is in, `owner/name`, when
   * it is not the project's own but another of its owner's
   * (`PullRequestRow.repo`).
   *
   * @generated from field: string repo = 3;
   */
  repo: string;
};

/**
 * Describes the message ket.remote.v1.GetPullRequestDiff.
 * Use `create(GetPullRequestDiffSchema)` to create a new message.
 */
export declare const GetPullRequestDiffSchema: GenMessage<GetPullRequestDiff>;

/**
 * @generated from message ket.remote.v1.PullRequestDiff
 */
export declare type PullRequestDiff = Message<"ket.remote.v1.PullRequestDiff"> & {
  /**
   * @generated from field: string project_id = 1;
   */
  projectId: string;

  /**
   * @generated from field: uint64 number = 2;
   */
  number: bigint;

  /**
   * A unified diff, as `git diff` writes one.
   *
   * @generated from field: string text = 3;
   */
  text: string;

  /**
   * Too long to carry whole: cut at the end of a file.
   *
   * @generated from field: bool cut = 4;
   */
  cut: boolean;
};

/**
 * Describes the message ket.remote.v1.PullRequestDiff.
 * Use `create(PullRequestDiffSchema)` to create a new message.
 */
export declare const PullRequestDiffSchema: GenMessage<PullRequestDiff>;

/**
 * One check with when it ran, for saying how long it took.
 *
 * @generated from message ket.remote.v1.PullRequestCheck
 */
export declare type PullRequestCheck = Message<"ket.remote.v1.PullRequestCheck"> & {
  /**
   * @generated from field: string name = 1;
   */
  name: string;

  /**
   * @generated from field: ket.remote.v1.CheckSummary.State state = 2;
   */
  state: CheckSummary_State;

  /**
   * Its page, or empty.
   *
   * @generated from field: string url = 3;
   */
  url: string;

  /**
   * The workflow it is a job of — "CI" — or empty for a status another
   * service posted.
   *
   * @generated from field: string workflow = 4;
   */
  workflow: string;

  /**
   * Unix milliseconds. Zero when GitHub did not say.
   *
   * @generated from field: uint64 started_ms = 5;
   */
  startedMs: bigint;

  /**
   * Zero while it runs.
   *
   * @generated from field: uint64 completed_ms = 6;
   */
  completedMs: bigint;
};

/**
 * Describes the message ket.remote.v1.PullRequestCheck.
 * Use `create(PullRequestCheckSchema)` to create a new message.
 */
export declare const PullRequestCheckSchema: GenMessage<PullRequestCheck>;

/**
 * @generated from message ket.remote.v1.PullRequestReview
 */
export declare type PullRequestReview = Message<"ket.remote.v1.PullRequestReview"> & {
  /**
   * GitHub's id for it, which a PullRequestThread names the review it
   * began in by.
   *
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * A GitHub login.
   *
   * @generated from field: string author = 2;
   */
  author: string;

  /**
   * @generated from field: ket.remote.v1.PullRequestReview.Verdict verdict = 3;
   */
  verdict: PullRequestReview_Verdict;

  /**
   * What it says over its line comments. Often empty.
   *
   * @generated from field: string body = 4;
   */
  body: string;

  /**
   * When it was sent, Unix milliseconds.
   *
   * @generated from field: uint64 at_ms = 5;
   */
  atMs: bigint;
};

/**
 * Describes the message ket.remote.v1.PullRequestReview.
 * Use `create(PullRequestReviewSchema)` to create a new message.
 */
export declare const PullRequestReviewSchema: GenMessage<PullRequestReview>;

/**
 * @generated from enum ket.remote.v1.PullRequestReview.Verdict
 */
export enum PullRequestReview_Verdict {
  /**
   * Comments, with no verdict.
   *
   * @generated from enum value: COMMENTED = 0;
   */
  COMMENTED = 0,

  /**
   * @generated from enum value: APPROVED = 1;
   */
  APPROVED = 1,

  /**
   * @generated from enum value: CHANGES_REQUESTED = 2;
   */
  CHANGES_REQUESTED = 2,

  /**
   * A verdict since set aside.
   *
   * @generated from enum value: DISMISSED = 3;
   */
  DISMISSED = 3,
}

/**
 * Describes the enum ket.remote.v1.PullRequestReview.Verdict.
 */
export declare const PullRequestReview_VerdictSchema: GenEnum<PullRequestReview_Verdict>;

/**
 * Something said on a pull request: under it, or in a thread on its lines.
 *
 * @generated from message ket.remote.v1.PullRequestComment
 */
export declare type PullRequestComment = Message<"ket.remote.v1.PullRequestComment"> & {
  /**
   * A GitHub login. Empty when GitHub did not say.
   *
   * @generated from field: string author = 1;
   */
  author: string;

  /**
   * In GitHub's Markdown.
   *
   * @generated from field: string body = 2;
   */
  body: string;

  /**
   * Unix milliseconds.
   *
   * @generated from field: uint64 at_ms = 3;
   */
  atMs: bigint;
};

/**
 * Describes the message ket.remote.v1.PullRequestComment.
 * Use `create(PullRequestCommentSchema)` to create a new message.
 */
export declare const PullRequestCommentSchema: GenMessage<PullRequestComment>;

/**
 * @generated from message ket.remote.v1.PullRequestThread
 */
export declare type PullRequestThread = Message<"ket.remote.v1.PullRequestThread"> & {
  /**
   * The review its first comment was left in: a PullRequestReview's id.
   *
   * @generated from field: string review_id = 1;
   */
  reviewId: string;

  /**
   * @generated from field: string path = 2;
   */
  path: string;

  /**
   * The line it is on, in the file as the pull request has it. Zero once
   * those lines have changed under it.
   *
   * @generated from field: uint32 line = 3;
   */
  line: number;

  /**
   * @generated from field: bool resolved = 4;
   */
  resolved: boolean;

  /**
   * The lines it was written on have changed since.
   *
   * @generated from field: bool outdated = 5;
   */
  outdated: boolean;

  /**
   * The last lines of the diff it was written on, under a hunk header that
   * numbers them: a unified diff, as Diff.text is. Empty when GitHub kept
   * none.
   *
   * @generated from field: string hunk = 6;
   */
  hunk: string;

  /**
   * The comment that began it, then its replies.
   *
   * @generated from field: repeated ket.remote.v1.PullRequestComment comments = 7;
   */
  comments: PullRequestComment[];
};

/**
 * Describes the message ket.remote.v1.PullRequestThread.
 * Use `create(PullRequestThreadSchema)` to create a new message.
 */
export declare const PullRequestThreadSchema: GenMessage<PullRequestThread>;

/**
 * Since 1.21. Open background session `session` in the agent view terminal
 * `terminal_id` shows — the keys a person presses there — then type `text`
 * and Enter to it, if there is any. Needs the terminal's control, as typing
 * does. Answered with Ack once it is typed, or an Error saying why not: the
 * terminal isn't showing agent view, a message is half typed there, or the
 * session can't be told apart from another by its name.
 *
 * @generated from message ket.remote.v1.OpenAgentSession
 */
export declare type OpenAgentSession = Message<"ket.remote.v1.OpenAgentSession"> & {
  /**
   * @generated from field: uint64 terminal_id = 1;
   */
  terminalId: bigint;

  /**
   * Since 1.25, empty starts a new session with `text`, as typing it into
   * agent view's list does.
   *
   * @generated from field: string session = 2;
   */
  session: string;

  /**
   * @generated from field: string text = 3;
   */
  text: string;
};

/**
 * Describes the message ket.remote.v1.OpenAgentSession.
 * Use `create(OpenAgentSessionSchema)` to create a new message.
 */
export declare const OpenAgentSessionSchema: GenMessage<OpenAgentSession>;

/**
 * Since 1.20. Pin or unpin a worktree, as the desktop's worktree menu does:
 * a pinned worktree is listed first in its project. Not a repository's own
 * checkout, which has no record to carry the pin. Needs no ket window. A
 * mutation; answered with Ack, or an Error saying why not.
 *
 * @generated from message ket.remote.v1.PinWorktree
 */
export declare type PinWorktree = Message<"ket.remote.v1.PinWorktree"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: bool pinned = 2;
   */
  pinned: boolean;
};

/**
 * Describes the message ket.remote.v1.PinWorktree.
 * Use `create(PinWorktreeSchema)` to create a new message.
 */
export declare const PinWorktreeSchema: GenMessage<PinWorktree>;

/**
 * Since 1.33. Rename a worktree, as the desktop's worktree menu does: the
 * name ket shows for it, not its branch or its folder. Trimmed and cut to
 * 120 characters; an empty name goes back to the branch's. Not a
 * repository's own checkout. Needs no ket window. A mutation; answered with
 * Ack, or an Error saying why not.
 *
 * @generated from message ket.remote.v1.RenameWorktree
 */
export declare type RenameWorktree = Message<"ket.remote.v1.RenameWorktree"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: string name = 2;
   */
  name: string;
};

/**
 * Describes the message ket.remote.v1.RenameWorktree.
 * Use `create(RenameWorktreeSchema)` to create a new message.
 */
export declare const RenameWorktreeSchema: GenMessage<RenameWorktree>;

/**
 * Since 1.20. Delete a worktree — its checkout and its branch — as the
 * desktop's worktree menu does once its dialog is confirmed. Not a
 * repository's own checkout. A branch with commits its base does not have
 * is kept, and the answer names it. Needs a ket window open, which closes
 * the worktree's terminals and tabs. A mutation; answered with
 * WorktreeDeleted, or an Error saying why not.
 *
 * Unforced, a delete that would lose work — uncommitted changes, say — is
 * refused with an Error of code WOULD_LOSE_WORK saying what; asking again
 * with `force` deletes it anyway, as the desktop's Delete anyway does. Any
 * other Error is not that, and forcing would not help. Asked again under the same
 * idempotency key, it answers with how that one went.
 *
 * @generated from message ket.remote.v1.DeleteWorktree
 */
export declare type DeleteWorktree = Message<"ket.remote.v1.DeleteWorktree"> & {
  /**
   * @generated from field: string worktree_id = 1;
   */
  worktreeId: string;

  /**
   * @generated from field: bool force = 2;
   */
  force: boolean;
};

/**
 * Describes the message ket.remote.v1.DeleteWorktree.
 * Use `create(DeleteWorktreeSchema)` to create a new message.
 */
export declare const DeleteWorktreeSchema: GenMessage<DeleteWorktree>;

/**
 * @generated from message ket.remote.v1.WorktreeDeleted
 */
export declare type WorktreeDeleted = Message<"ket.remote.v1.WorktreeDeleted"> & {
  /**
   * The branch kept because it has unmerged commits; empty when it went too.
   *
   * @generated from field: string kept_branch = 1;
   */
  keptBranch: string;
};

/**
 * Describes the message ket.remote.v1.WorktreeDeleted.
 * Use `create(WorktreeDeletedSchema)` to create a new message.
 */
export declare const WorktreeDeletedSchema: GenMessage<WorktreeDeleted>;

/**
 * Since 1.7. The snippets saved in ket on the desktop, for one-tap replies.
 * Answered with a SnippetList.
 *
 * @generated from message ket.remote.v1.GetSnippets
 */
export declare type GetSnippets = Message<"ket.remote.v1.GetSnippets"> & {
};

/**
 * Describes the message ket.remote.v1.GetSnippets.
 * Use `create(GetSnippetsSchema)` to create a new message.
 */
export declare const GetSnippetsSchema: GenMessage<GetSnippets>;

/**
 * @generated from message ket.remote.v1.SnippetList
 */
export declare type SnippetList = Message<"ket.remote.v1.SnippetList"> & {
  /**
   * @generated from field: repeated ket.remote.v1.Snippet snippets = 1;
   */
  snippets: Snippet[];
};

/**
 * Describes the message ket.remote.v1.SnippetList.
 * Use `create(SnippetListSchema)` to create a new message.
 */
export declare const SnippetListSchema: GenMessage<SnippetList>;

/**
 * @generated from message ket.remote.v1.Snippet
 */
export declare type Snippet = Message<"ket.remote.v1.Snippet"> & {
  /**
   * @generated from field: string name = 1;
   */
  name: string;

  /**
   * @generated from field: string body = 2;
   */
  body: string;
};

/**
 * Describes the message ket.remote.v1.Snippet.
 * Use `create(SnippetSchema)` to create a new message.
 */
export declare const SnippetSchema: GenMessage<Snippet>;

/**
 * The phones paired with this host. Answered with a DeviceList.
 *
 * @generated from message ket.remote.v1.ListDevices
 */
export declare type ListDevices = Message<"ket.remote.v1.ListDevices"> & {
};

/**
 * Describes the message ket.remote.v1.ListDevices.
 * Use `create(ListDevicesSchema)` to create a new message.
 */
export declare const ListDevicesSchema: GenMessage<ListDevices>;

/**
 * @generated from message ket.remote.v1.DeviceList
 */
export declare type DeviceList = Message<"ket.remote.v1.DeviceList"> & {
  /**
   * @generated from field: repeated ket.remote.v1.Device devices = 1;
   */
  devices: Device[];
};

/**
 * Describes the message ket.remote.v1.DeviceList.
 * Use `create(DeviceListSchema)` to create a new message.
 */
export declare const DeviceListSchema: GenMessage<DeviceList>;

/**
 * @generated from message ket.remote.v1.Device
 */
export declare type Device = Message<"ket.remote.v1.Device"> & {
  /**
   * Stable for the phone: its public key, base64url.
   *
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * What it called itself when it paired. Never trusted for anything.
   *
   * @generated from field: string name = 2;
   */
  name: string;

  /**
   * Unix seconds.
   *
   * @generated from field: uint64 paired_at = 3;
   */
  pairedAt: bigint;

  /**
   * Whether this is the phone asking.
   *
   * @generated from field: bool this_device = 4;
   */
  thisDevice: boolean;

  /**
   * Whether it is connected now.
   *
   * @generated from field: bool connected = 5;
   */
  connected: boolean;

  /**
   * Since 1.34. Whether it has asked for notifications while it is not
   * connected — see RegisterPush.
   *
   * @generated from field: bool push = 6;
   */
  push: boolean;
};

/**
 * Describes the message ket.remote.v1.Device.
 * Use `create(DeviceSchema)` to create a new message.
 */
export declare const DeviceSchema: GenMessage<Device>;

/**
 * Stops the host accepting a phone, and ends its session if it has one. A
 * phone may revoke itself — that is "forget this Mac". Answered with an Ack.
 *
 * @generated from message ket.remote.v1.RevokeDevice
 */
export declare type RevokeDevice = Message<"ket.remote.v1.RevokeDevice"> & {
  /**
   * @generated from field: string id = 1;
   */
  id: string;
};

/**
 * Describes the message ket.remote.v1.RevokeDevice.
 * Use `create(RevokeDeviceSchema)` to create a new message.
 */
export declare const RevokeDeviceSchema: GenMessage<RevokeDevice>;

/**
 * Since 1.36. Every automation in the projects this phone can see: those
 * that will start, soonest first, then the paused, then one-offs that have
 * had their start. Answered with Automations.
 *
 * @generated from message ket.remote.v1.GetAutomations
 */
export declare type GetAutomations = Message<"ket.remote.v1.GetAutomations"> & {
};

/**
 * Describes the message ket.remote.v1.GetAutomations.
 * Use `create(GetAutomationsSchema)` to create a new message.
 */
export declare const GetAutomationsSchema: GenMessage<GetAutomations>;

/**
 * Since 1.36.
 *
 * @generated from message ket.remote.v1.Automations
 */
export declare type Automations = Message<"ket.remote.v1.Automations"> & {
  /**
   * @generated from field: repeated ket.remote.v1.AutomationSummary automations = 1;
   */
  automations: AutomationSummary[];
};

/**
 * Describes the message ket.remote.v1.Automations.
 * Use `create(AutomationsSchema)` to create a new message.
 */
export declare const AutomationsSchema: GenMessage<Automations>;

/**
 * @generated from message ket.remote.v1.AutomationSummary
 */
export declare type AutomationSummary = Message<"ket.remote.v1.AutomationSummary"> & {
  /**
   * @generated from field: string id = 1;
   */
  id: string;

  /**
   * @generated from field: string name = 2;
   */
  name: string;

  /**
   * @generated from field: string project_id = 3;
   */
  projectId: string;

  /**
   * How it repeats, in words: "Weekdays at 9:00 AM".
   *
   * @generated from field: string schedule = 4;
   */
  schedule: string;

  /**
   * Off when paused.
   *
   * @generated from field: bool enabled = 5;
   */
  enabled: boolean;

  /**
   * A one-off that has had its start.
   *
   * @generated from field: bool finished = 6;
   */
  finished: boolean;

  /**
   * When it starts next, milliseconds since the epoch; 0 when it won't.
   *
   * @generated from field: uint64 next_start_ms = 7;
   */
  nextStartMs: bigint;

  /**
   * The last run's result in words — "Done", "Skipped" — or empty.
   *
   * @generated from field: string last_result = 8;
   */
  lastResult: string;

  /**
   * When the last run started, or was skipped or missed.
   *
   * @generated from field: uint64 last_run_ms = 9;
   */
  lastRunMs: bigint;

  /**
   * The agent it starts; empty for a command.
   *
   * @generated from field: string agent = 10;
   */
  agent: string;
};

/**
 * Describes the message ket.remote.v1.AutomationSummary.
 * Use `create(AutomationSummarySchema)` to create a new message.
 */
export declare const AutomationSummarySchema: GenMessage<AutomationSummary>;

/**
 * Since 1.36. A change to an automation, as the desktop's Automations dialog
 * makes one. A mutation; answered with Automations, or an Error.
 *
 * @generated from message ket.remote.v1.EditAutomation
 */
export declare type EditAutomation = Message<"ket.remote.v1.EditAutomation"> & {
  /**
   * @generated from field: string automation_id = 1;
   */
  automationId: string;

  /**
   * @generated from field: ket.remote.v1.AutomationEdit edit = 2;
   */
  edit: AutomationEdit;
};

/**
 * Describes the message ket.remote.v1.EditAutomation.
 * Use `create(EditAutomationSchema)` to create a new message.
 */
export declare const EditAutomationSchema: GenMessage<EditAutomation>;

/**
 * @generated from enum ket.remote.v1.ErrorCode
 */
export enum ErrorCode {
  /**
   * @generated from enum value: ERROR_CODE_UNSPECIFIED = 0;
   */
  ERROR_CODE_UNSPECIFIED = 0,

  /**
   * @generated from enum value: UNAUTHORIZED = 1;
   */
  UNAUTHORIZED = 1,

  /**
   * @generated from enum value: STALE_REQUEST = 2;
   */
  STALE_REQUEST = 2,

  /**
   * @generated from enum value: NOT_FOUND = 3;
   */
  NOT_FOUND = 3,

  /**
   * @generated from enum value: NOT_CONTROLLER = 4;
   */
  NOT_CONTROLLER = 4,

  /**
   * @generated from enum value: BACKPRESSURE = 5;
   */
  BACKPRESSURE = 5,

  /**
   * @generated from enum value: UNSUPPORTED_VERSION = 6;
   */
  UNSUPPORTED_VERSION = 6,

  /**
   * Since 1.6. The pairing was declined on the desktop, or not approved in
   * time.
   *
   * @generated from enum value: DECLINED = 7;
   */
  DECLINED = 7,

  /**
   * Since 1.20. An unforced DeleteWorktree that would lose work — git
   * refused it, saying what. Asking again with `force` deletes it anyway.
   *
   * @generated from enum value: WOULD_LOSE_WORK = 8;
   */
  WOULD_LOSE_WORK = 8,

  /**
   * Since 1.37. The desktop is in its blackout hours, and serves a phone
   * nothing until they end or the desktop lets it in: `HostSnapshot.blackout`
   * says when.
   *
   * @generated from enum value: BLACKOUT = 9;
   */
  BLACKOUT = 9,
}

/**
 * Describes the enum ket.remote.v1.ErrorCode.
 */
export declare const ErrorCodeSchema: GenEnum<ErrorCode>;

/**
 * Whether the numbers can be believed. A failed read is never a percentage:
 * "unavailable" and "0% used" must not look alike.
 *
 * @generated from enum ket.remote.v1.UsageStatus
 */
export enum UsageStatus {
  /**
   * @generated from enum value: USAGE_STATUS_UNSPECIFIED = 0;
   */
  UNSPECIFIED = 0,

  /**
   * Read recently.
   *
   * @generated from enum value: USAGE_STATUS_FRESH = 1;
   */
  FRESH = 1,

  /**
   * Real numbers, older than ket would like.
   *
   * @generated from enum value: USAGE_STATUS_STALE = 2;
   */
  STALE = 2,

  /**
   * No reading: never read, or the last one failed.
   *
   * @generated from enum value: USAGE_STATUS_UNAVAILABLE = 3;
   */
  UNAVAILABLE = 3,

  /**
   * The agent has no plan quota to report.
   *
   * @generated from enum value: USAGE_STATUS_UNSUPPORTED = 4;
   */
  UNSUPPORTED = 4,
}

/**
 * Describes the enum ket.remote.v1.UsageStatus.
 */
export declare const UsageStatusSchema: GenEnum<UsageStatus>;

/**
 * What a worktree's row is lit with: the same few states ket's sidebar
 * draws, so the phone and the desktop never disagree about what needs
 * somebody.
 *
 * @generated from enum ket.remote.v1.Activity
 */
export enum Activity {
  /**
   * Nothing worth lighting: no agent, one at its prompt, or one that ended
   * uneventfully.
   *
   * @generated from enum value: ACTIVITY_QUIET = 0;
   */
  QUIET = 0,

  /**
   * Something runs that is not known to be making progress: a build, an
   * agent starting up.
   *
   * @generated from enum value: ACTIVITY_RUNNING = 1;
   */
  RUNNING = 1,

  /**
   * An agent is working: waiting on the model, or running a tool.
   *
   * @generated from enum value: ACTIVITY_WORKING = 2;
   */
  WORKING = 2,

  /**
   * Git is part-way through rewriting the worktree.
   *
   * @generated from enum value: ACTIVITY_MERGING = 3;
   */
  MERGING = 3,

  /**
   * Stopped on a permission prompt: waiting on a person.
   *
   * @generated from enum value: ACTIVITY_BLOCKED = 4;
   */
  BLOCKED = 4,

  /**
   * Ended badly, recently.
   *
   * @generated from enum value: ACTIVITY_FAILED = 5;
   */
  FAILED = 5,
}

/**
 * Describes the enum ket.remote.v1.Activity.
 */
export declare const ActivitySchema: GenEnum<Activity>;

/**
 * Which of Apple's push services a token belongs to: a development build's
 * tokens work only with the sandbox.
 *
 * @generated from enum ket.remote.v1.PushEnvironment
 */
export enum PushEnvironment {
  /**
   * @generated from enum value: PUSH_ENVIRONMENT_UNSPECIFIED = 0;
   */
  UNSPECIFIED = 0,

  /**
   * @generated from enum value: PUSH_ENVIRONMENT_SANDBOX = 1;
   */
  SANDBOX = 1,

  /**
   * @generated from enum value: PUSH_ENVIRONMENT_PRODUCTION = 2;
   */
  PRODUCTION = 2,
}

/**
 * Describes the enum ket.remote.v1.PushEnvironment.
 */
export declare const PushEnvironmentSchema: GenEnum<PushEnvironment>;

/**
 * What a phone asks to be told about, as its Settings › Notifications
 * lists them.
 *
 * @generated from enum ket.remote.v1.PushKind
 */
export enum PushKind {
  /**
   * @generated from enum value: PUSH_KIND_UNSPECIFIED = 0;
   */
  UNSPECIFIED = 0,

  /**
   * An agent stopped on a permission prompt, a question or a plan.
   *
   * @generated from enum value: PUSH_KIND_WAITING = 1;
   */
  WAITING = 1,

  /**
   * An agent finished its task, or failed.
   *
   * @generated from enum value: PUSH_KIND_FINISHED = 2;
   */
  FINISHED = 2,

  /**
   * A check on a worktree's pull request failed.
   *
   * @generated from enum value: PUSH_KIND_CHECKS = 3;
   */
  CHECKS = 3,

  /**
   * Since 1.38. An agent's plan ran out mid-task, or its limit has reset.
   *
   * @generated from enum value: PUSH_KIND_LIMITS = 4;
   */
  LIMITS = 4,

  /**
   * Since 1.50. The Live Activity: how many agents on the host are waiting,
   * failed, running or unread, on the Lock Screen and in CarPlay.
   *
   * @generated from enum value: PUSH_KIND_ACTIVITY = 5;
   */
  ACTIVITY = 5,
}

/**
 * Describes the enum ket.remote.v1.PushKind.
 */
export declare const PushKindSchema: GenEnum<PushKind>;

/**
 * Since 1.39. How much of a terminal's conversation a switch hands over.
 *
 * @generated from enum ket.remote.v1.SwitchDepth
 */
export enum SwitchDepth {
  /**
   * @generated from enum value: SWITCH_DEPTH_UNSPECIFIED = 0;
   */
  UNSPECIFIED = 0,

  /**
   * The task as it was first asked.
   *
   * @generated from enum value: SWITCH_DEPTH_TASK = 1;
   */
  TASK = 1,

  /**
   * The task and the last few things said either way. The default.
   *
   * @generated from enum value: SWITCH_DEPTH_RECENT = 2;
   */
  RECENT = 2,

  /**
   * Everything the desktop can read of the conversation, to about 24 KB.
   *
   * @generated from enum value: SWITCH_DEPTH_FULL = 3;
   */
  FULL = 3,
}

/**
 * Describes the enum ket.remote.v1.SwitchDepth.
 */
export declare const SwitchDepthSchema: GenEnum<SwitchDepth>;

/**
 * Since 1.10. How pressing a note is. The list puts the most pressing first.
 *
 * @generated from enum ket.remote.v1.BacklogPriority
 */
export enum BacklogPriority {
  /**
   * @generated from enum value: BACKLOG_PRIORITY_UNSPECIFIED = 0;
   */
  UNSPECIFIED = 0,

  /**
   * @generated from enum value: BACKLOG_PRIORITY_LOW = 1;
   */
  LOW = 1,

  /**
   * @generated from enum value: BACKLOG_PRIORITY_MEDIUM = 2;
   */
  MEDIUM = 2,

  /**
   * @generated from enum value: BACKLOG_PRIORITY_HIGH = 3;
   */
  HIGH = 3,

  /**
   * @generated from enum value: BACKLOG_PRIORITY_URGENT = 4;
   */
  URGENT = 4,
}

/**
 * Describes the enum ket.remote.v1.BacklogPriority.
 */
export declare const BacklogPrioritySchema: GenEnum<BacklogPriority>;

/**
 * Since 1.19. How GitHub lands a pull request.
 *
 * @generated from enum ket.remote.v1.PullRequestMergeMethod
 */
export enum PullRequestMergeMethod {
  /**
   * @generated from enum value: PULL_REQUEST_MERGE_METHOD_UNSPECIFIED = 0;
   */
  PULL_REQUEST_MERGE_METHOD_UNSPECIFIED = 0,

  /**
   * @generated from enum value: MERGE_COMMIT = 1;
   */
  MERGE_COMMIT = 1,

  /**
   * @generated from enum value: SQUASH = 2;
   */
  SQUASH = 2,

  /**
   * @generated from enum value: REBASE = 3;
   */
  REBASE = 3,
}

/**
 * Describes the enum ket.remote.v1.PullRequestMergeMethod.
 */
export declare const PullRequestMergeMethodSchema: GenEnum<PullRequestMergeMethod>;

/**
 * @generated from enum ket.remote.v1.AutomationEdit
 */
export enum AutomationEdit {
  /**
   * @generated from enum value: AUTOMATION_EDIT_UNSPECIFIED = 0;
   */
  UNSPECIFIED = 0,

  /**
   * @generated from enum value: AUTOMATION_EDIT_PAUSE = 1;
   */
  PAUSE = 1,

  /**
   * @generated from enum value: AUTOMATION_EDIT_RESUME = 2;
   */
  RESUME = 2,

  /**
   * Start it now, whatever its schedule. Needs the desktop's ket host,
   * which opens a ket window to take it.
   *
   * @generated from enum value: AUTOMATION_EDIT_RUN_NOW = 3;
   */
  RUN_NOW = 3,

  /**
   * Delete it and its history; the worktrees its runs made are kept.
   *
   * @generated from enum value: AUTOMATION_EDIT_DELETE = 4;
   */
  DELETE = 4,
}

/**
 * Describes the enum ket.remote.v1.AutomationEdit.
 */
export declare const AutomationEditSchema: GenEnum<AutomationEdit>;

