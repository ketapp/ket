//! New work a phone asked for: a worktree made the way the Create Worktree
//! dialog makes one, landed in, and its agent started on the phone's prompt.
//! `ket start` and `ket backlog start` in a terminal ask the same way. A
//! backlog note started from its dialog goes the same way too — see
//! [`crate::backlog`].
//!
//! The host hands each request to one window — see
//! `ket_core::host::take_phone_work` — and this is that window doing it, so a
//! worktree started from a phone is the same as one started here: in the
//! store, in the sidebar, with its agent's session in a tab.
//!
//! A terminal's `ket browser` comes the same way, for a worktree's Chromium
//! tab: see `browser_agent`.

use std::path::PathBuf;
use std::time::Duration;

use gpui::{Context, WeakEntity};
use ket_core::attachments::{ATTACH_POLL, ATTACH_SETTLE, ATTACH_WAIT, with_files};
use ket_core::host::{PhoneWork, WorkSource};
use ket_core::id::ProjectId;
use ket_core::workspace::Workspace;

use crate::Shell;
use crate::terminal::SessionLaunch;
use crate::ui::toast::Tone;

#[cfg(feature = "chromium")]
mod browser_agent;

/// How long a new agent is given to start before its prompt is typed. Its
/// input is read from the terminal once its interface is up; typed sooner,
/// the prompt lands in the shell it is starting from. Claude's is typed as
/// soon as its input box is drawn, this at the most; Codex's waits for its
/// composer however long that takes.
pub(crate) const AGENT_START: Duration = Duration::from_secs(4);

/// How long a new worktree's tabs are given to open their terminals before
/// landing gives up on finding its agent.
pub(crate) const TERMINAL_OPEN: Duration = Duration::from_secs(15);

/// How often landing looks again while they open.
pub(crate) const LANDING_POLL: Duration = Duration::from_millis(100);

/// How long a new shell is given to draw its prompt before an automation's
/// command is typed into it regardless.
const SHELL_READY: Duration = Duration::from_secs(10);

/// How long Codex may take to show its input before the prompt is held back.
const CODEX_START_WAIT: Duration = Duration::from_secs(120);

impl Shell {
    /// Starts whatever work phones have asked for since the last look.
    pub(crate) fn take_phone_work(&mut self, cx: &mut Context<Self>) {
        for work in ket_core::host::take_phone_work() {
            self.start_phone_work(work, cx);
        }
        while let Some((req, worktree, prompt)) = ket_core::host::take_phone_fix_checks() {
            let id = ket_core::id::WorktreeId::from(worktree.as_str());
            self.fix_checks_from_phone(req, id, prompt, cx);
        }
        while let Some(asked) = ket_core::host::take_phone_pull_request() {
            self.address_pull_request_from_phone(asked, cx);
        }
        while let Some(delete) = ket_core::host::take_phone_delete() {
            self.delete_worktree_from_phone(delete, cx);
        }
        while let Some((req, key)) = ket_core::host::take_phone_wake() {
            self.wake_from_phone(req, key, cx);
        }
        let asks = ket_core::host::take_browser_asks();
        if !asks.is_empty() {
            self.answer_browser_asks(asks, cx);
        }
        self.take_phone_freshes(cx);
        self.take_phone_switches(cx);
        // A phone pinned a worktree: the store has it, the sidebar does not.
        if ket_core::host::take_worktrees_changed() {
            self.reload(cx);
        }
        // Operator authority is the approval to merge. Keep later requests
        // queued while one merge is running rather than acknowledging work
        // that only opened a desktop dialog.
        if self.merging.is_none()
            && let Some(worktree) = ket_core::host::take_phone_merge()
        {
            let id = ket_core::id::WorktreeId::from(worktree.as_str());
            let Some(at) = self.position_of(&id) else {
                self.toast(
                    Tone::Error,
                    "A phone asked to merge a worktree that isn't here",
                    cx,
                );
                return;
            };
            let Some(node) = self
                .projects
                .get(at.project)
                .and_then(|project| project.worktrees.get(at.worktree))
            else {
                return;
            };
            if node.primary || node.missing {
                self.toast(Tone::Error, "The phone's worktree cannot be merged", cx);
                return;
            }
            self.toast(Tone::Info, "Merging from your phone…", cx);
            self.merge_worktree_now(id, false, cx);
        }
    }

    /// `ket browser`, in a ket built without Chromium: there is no page to
    /// drive, and the terminal is told so at once rather than left to wait.
    #[cfg(not(feature = "chromium"))]
    fn answer_browser_asks(
        &mut self,
        asks: Vec<ket_core::host::BrowserAsk>,
        _cx: &mut Context<Self>,
    ) {
        for ask in asks {
            ket_core::host::finish_browser(
                ask.req,
                Err("this ket was built without Chromium".to_owned()),
            );
        }
    }

    fn start_phone_work(&mut self, mut work: PhoneWork, cx: &mut Context<Self>) {
        // An automation's command is run by `ket automation exec`, which runs
        // the line as saved with the person's own shell and records how it
        // ended — a command that fails reads Failed, not Done. Without the
        // ket command beside this build, the line itself is typed.
        if work.shell
            && let Some(automation) = &work.automation
            && !work.prompt.trim().is_empty()
            && let Some(line) = crate::terminal::cli::path()
                .and_then(|cli| command_line(&cli, &automation.id, automation.due_ms))
        {
            work.prompt = line;
        }
        // An automation's prompt always opens an agent: the one it names if
        // this Mac can run it, else the project's, as a start from the
        // dialog does — never a tab with no agent to type into.
        if work.automation.is_some() && !work.shell {
            let runnable: Vec<String> = self
                .runnable_agents()
                .iter()
                .map(|spec| spec.name.clone())
                .collect();
            if !work
                .agent
                .as_ref()
                .is_some_and(|agent| runnable.contains(agent))
            {
                let project = ProjectId::from(work.project.as_str());
                work.agent = Workspace::open()
                    .ok()
                    .and_then(|workspace| {
                        crate::worktree_dialog::preferred_agent(&workspace, &runnable, &project)
                    })
                    .or_else(|| runnable.first().cloned());
            }
        }
        if let Some(worktree) = work.worktree.as_deref() {
            if let Some(automation) = &work.automation {
                expect_run(&ket_core::id::WorktreeId::from(worktree), automation);
            }
            // A shell types its prompt as a command only for an automation:
            // a phone's plain terminal starts empty, as it always has.
            let prompt = if work.shell && work.automation.is_none() {
                String::new()
            } else {
                work.prompt
            };
            self.open_phone_session(
                ket_core::id::WorktreeId::from(worktree),
                work.agent,
                prompt,
                work.model,
                work.effort,
                work.shell,
                cx,
            );
            return;
        }
        let project = ProjectId::from(work.project.as_str());
        let Some(name) = self.project_name(&project) else {
            self.toast(
                Tone::Error,
                format!(
                    "{} asked for work in a project that isn't here",
                    asker(work.from)
                ),
                cx,
            );
            return;
        };
        let from = match (&work.automation, work.from) {
            (Some(automation), _) => format!("the automation \u{201c}{}\u{201d}", automation.name),
            (None, WorkSource::Phone) => "your phone".to_owned(),
            (None, WorkSource::Cli) => "the ket command".to_owned(),
        };
        self.toast(
            Tone::Info,
            format!("Starting work in {name} from {from}…"),
            cx,
        );
        // A backlog note: started as the backlog's own Start starts it, files
        // and all, and marked done once its worktree exists.
        if let Some(note) = work.note.as_deref() {
            self.start_phone_note(&project, note, work.agent, work.from, cx);
            return;
        }
        let (fallback, origin) = match (&work.automation, work.from) {
            (Some(automation), _) => (
                "automation",
                WorkOrigin::Automation {
                    id: automation.id.clone(),
                    due_ms: automation.due_ms,
                    name: automation.name.clone(),
                    command: work.shell,
                },
            ),
            (None, WorkSource::Phone) => ("phone-task", WorkOrigin::Phone),
            (None, WorkSource::Cli) => ("cli-task", WorkOrigin::Cli),
        };
        // An automation's branch is the one the host found free, so it can
        // find the worktree again by it.
        let branch = match &work.automation {
            Some(automation) => automation.branch.clone(),
            None => branch_for(&work.prompt, fallback),
        };
        self.start_work(
            NewWork {
                project,
                branch,
                prompt: work.prompt,
                attachments: Vec::new(),
                agent: work.agent,
                base: work.base,
                // An automation's own level; anyone else's is Jev's or the
                // default, as before. A command never goes to Jev: it is no
                // agent's prompt, and a command line can hold a secret.
                economy: match &work.automation {
                    Some(_) if work.shell => Some(ket_core::worktree::default_token_reduction()),
                    Some(automation) => automation.economy,
                    None => None,
                },
                model: work.model,
                effort: work.effort,
                origin,
            },
            cx,
        );
    }

    /// A phone's Address comments with agent for a pull request no worktree
    /// has: a worktree on the pull request's own branch, made off this thread
    /// as [`Self::start_work`] makes one, then landed in and its agent given
    /// the comments. The host hears once the agent has them, or why not.
    fn address_pull_request_from_phone(
        &mut self,
        asked: ket_core::host::PhonePullRequest,
        cx: &mut Context<Self>,
    ) {
        let project = ProjectId::from(asked.project.as_str());
        let name = self.project_name(&project).unwrap_or_default();
        self.toast(
            Tone::Info,
            format!("Checking out {} in {name} from your phone…", asked.branch),
            cx,
        );
        let branch = asked.branch.clone();
        let created = cx.background_executor().spawn(async move {
            let workspace = Workspace::open()?;
            ket_core::address_comments::check_out(&workspace, &project, &branch)
        });
        cx.spawn(async move |shell: WeakEntity<Shell>, cx| {
            let created = created.await;
            let _ = shell.update(cx, |shell, cx| match created {
                Ok(created) => {
                    expect_phone(&created.id, asked.req);
                    shell.land_work(created.id, None, asked.prompt, Vec::new(), cx);
                }
                Err(error) => {
                    ket_core::host::finish_phone_fix_checks(asked.req, Some(error.to_string()));
                    shell.toast(
                        Tone::Error,
                        format!("Couldn't check out {} in {name}: {error}", asked.branch),
                        cx,
                    );
                }
            });
        })
        .detach();
    }

    fn project_name(&self, project: &ProjectId) -> Option<String> {
        self.projects
            .iter()
            .find(|node| &node.id == project)
            .map(|node| node.name.to_string())
    }

    /// Tells the host which agents this window can start, for a phone's New
    /// task to offer. In the background: finding an agent that is not on
    /// `PATH` asks a login shell. Sent at launch and when Settings closes,
    /// which is where agents are turned on and off.
    pub(crate) fn publish_agents(&self, cx: &mut Context<Self>) {
        cx.background_executor()
            .spawn(async {
                let names = crate::terminal::runnable_specs()
                    .into_iter()
                    .map(|spec| spec.name)
                    .collect();
                ket_core::host::publish_agents(names);
            })
            .detach();
    }

    /// Makes a worktree the way the Create Worktree dialog makes one, lands
    /// in it, and starts its agent on `work.prompt`.
    pub(crate) fn start_work(&mut self, work: NewWork, cx: &mut Context<Self>) {
        let name = self.project_name(&work.project).unwrap_or_default();
        // The agent asked for, if this desktop can run it; else the
        // project's own, which creating the worktree picks.
        let agent = work.agent.clone().filter(|agent| {
            self.runnable_agents()
                .iter()
                .any(|spec| &spec.name == agent)
        });

        let asked = agent.clone();
        // What the work will run on, asked or the project's own — so a task
        // bound for a local agent never has its prompt sent to Jev.
        let runnable: Vec<String> = self
            .runnable_agents()
            .iter()
            .map(|spec| spec.name.clone())
            .collect();
        let project = work.project.clone();
        let branch = work.branch.clone();
        let prompt = work.prompt.clone();
        let base = work.base.clone();
        let picked = work.economy;
        // Where the dialog's starting row reads the progress from, when it
        // put one up — see `crate::starting`.
        let step = self.start_step(&work.project, &work.branch);
        let created = cx.background_executor().spawn(async move {
            let workspace = Workspace::open()?;
            let local = asked
                .clone()
                .or_else(|| {
                    crate::worktree_dialog::preferred_agent(&workspace, &runnable, &project)
                })
                .is_some_and(|agent| ket_core::local_models::model_tag(&agent).is_some());
            // Jev's beta, when it is on and nobody picked a level: the level
            // chosen from the prompt, among the pack's own. Anything else —
            // off, slow, refused, a local agent — leaves the level to the
            // default, as before.
            let chosen = match picked {
                Some(_) => None,
                None if local => None,
                None => ket_core::config::Config::load()
                    .ok()
                    .and_then(|config| ket_core::jev::economy_for(&config.jev, &prompt)),
            };
            let level_id = picked
                .or(chosen.map(|(level, _)| level))
                .map(|level| ket_core::worktree::token_reduction(level).id.clone());
            let (created, _) = workspace.create_worktree_reporting(
                &project,
                &branch,
                base.as_deref(),
                asked.as_deref(),
                level_id.as_deref(),
                &mut |at| {
                    if let Some(step) = &step {
                        *step
                            .lock()
                            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(at);
                    }
                },
            )?;
            Ok::<_, ket_core::KetError>((created, chosen))
        });
        cx.spawn(async move |shell: WeakEntity<Shell>, cx| {
            let created = created.await;
            let _ = shell.update(cx, |shell, cx| match created {
                Ok((created, chosen)) => {
                    if let Some((level, confidence)) = chosen {
                        shell.toast(
                            Tone::Info,
                            format!(
                                "Economy: {} \u{b7} chosen by Jev ({:.0}%)",
                                ket_core::worktree::token_reduction(level).name(),
                                confidence * 100.0
                            ),
                            cx,
                        );
                    }
                    if let WorkOrigin::Backlog { note } = &work.origin {
                        shell.backlog_started(&work.project, note, &created, cx);
                    }
                    shell.start_made(&work.project, &work.branch, created.id.clone());
                    if let WorkOrigin::Automation { id, due_ms, .. } = &work.origin {
                        expect_run_of(&created.id, id, *due_ms);
                    }
                    if let WorkOrigin::Automation { command: true, .. } = &work.origin {
                        // A command: a terminal in the new worktree, with the
                        // command typed into it.
                        let id = created.id.clone();
                        shell.open_phone_session(
                            created.id, None, work.prompt, None, None, true, cx,
                        );
                        shell.remeasure_worktree(id, cx);
                    } else if matches!(
                        work.origin,
                        WorkOrigin::Phone | WorkOrigin::Dialog | WorkOrigin::Automation { .. }
                    ) && (agent.is_some() || work.model.is_some() || work.effort.is_some())
                    {
                        let id = created.id.clone();
                        shell.open_phone_session(
                            created.id,
                            agent,
                            work.prompt,
                            work.model,
                            work.effort,
                            false,
                            cx,
                        );
                        // As the landing does: without it the sidebar shows
                        // the new worktree with no size until the next sweep.
                        // After the session, which put the worktree among
                        // the rows measuring looks it up in.
                        shell.remeasure_worktree(id, cx);
                    } else {
                        shell.land_work(created.id, agent, work.prompt, work.attachments, cx);
                    }
                }
                Err(error) => match &work.origin {
                    WorkOrigin::Phone => shell.toast(
                        Tone::Error,
                        format!("Couldn't start the phone's work in {name}: {error}"),
                        cx,
                    ),
                    WorkOrigin::Cli => shell.toast(
                        Tone::Error,
                        format!("Couldn't start the ket command's work in {name}: {error}"),
                        cx,
                    ),
                    WorkOrigin::QuickPrompt | WorkOrigin::Dialog => {
                        // The dialog's starting row stays, reading "failed":
                        // a click on it brings the dialog back as it was.
                        if matches!(work.origin, WorkOrigin::Dialog) {
                            shell.start_failed(&work.project, &work.branch, error.to_string());
                        }
                        shell.toast(
                            Tone::Error,
                            format!("Couldn't start a worktree in {name}: {error}"),
                            cx,
                        );
                    }
                    WorkOrigin::Backlog { .. } => shell.backlog_start_failed(error.to_string(), cx),
                    WorkOrigin::Automation {
                        id,
                        due_ms,
                        name: automation,
                        ..
                    } => {
                        // The host recorded it started: its record says it
                        // failed, and why, rather than going quiet as done.
                        let why = error.to_string();
                        if let Ok(root) = ket_core::paths::automations_dir() {
                            let failed = ket_core::automation::Outcome::Failed { why: why.clone() };
                            let _ = ket_core::automation::Runs::update_in(&root, |runs| {
                                runs.end(id, *due_ms, failed, ket_core::now_ms());
                            });
                        }
                        shell.toast(
                            Tone::Error,
                            format!(
                                "Couldn't start the automation \u{201c}{automation}\u{201d} in {name}: {why}"
                            ),
                            cx,
                        );
                    }
                },
            });
        })
        .detach();
    }

    /// Selects a worktree without resuming its default session, then opens a
    /// fresh tab. The optional prompt belongs to the new tab alone.
    #[allow(clippy::too_many_arguments)]
    fn open_phone_session(
        &mut self,
        id: ket_core::id::WorktreeId,
        agent: Option<String>,
        prompt: String,
        model: Option<String>,
        effort: Option<String>,
        shell: bool,
        cx: &mut Context<Self>,
    ) {
        // A full reload only when the row can't be added in place: its
        // project isn't in the sidebar yet.
        if !self.add_row(&id, cx) {
            self.reload(cx);
        }
        let Some(selection) = self.position_of(&id) else {
            self.toast(Tone::Error, "The phone's worktree is no longer here", cx);
            undelivered(&id, "its worktree is no longer in the window");
            self.start_done(&id);
            return;
        };
        self.suppress_auto_session = true;
        self.select(selection, cx);
        self.suppress_auto_session = false;
        let pane = self.spaces.entry(id.clone()).or_default().focused;
        let before = self.next_terminal;
        if shell {
            self.open_terminal_tab_in(pane, cx);
        } else if let Some(name) = agent {
            self.open_agent_tab_with(pane, &name, SessionLaunch { model, effort }, cx);
        }
        if self.next_terminal == before {
            self.toast(Tone::Error, "Could not open the phone's session", cx);
            undelivered(&id, "its tab couldn't be opened");
            self.start_done(&id);
            return;
        }
        if prompt.is_empty() {
            delivered(&id);
            self.start_done(&id);
        } else if shell {
            self.type_command_when_ready(id, crate::terminal::TerminalId(before), prompt, cx);
        } else {
            let terminal = crate::terminal::TerminalId(before);
            cx.spawn(async move |shell: WeakEntity<Shell>, cx| {
                // The tab's terminal opens in the background, and a prompt
                // submitted before it exists is dropped: wait for it, as
                // landing does, and only then give the agent its start.
                let mut waited = Duration::ZERO;
                while waited < TERMINAL_OPEN {
                    let open = shell
                        .update(cx, |shell, _| shell.terminals.contains_key(&terminal))
                        .unwrap_or(true);
                    if open {
                        break;
                    }
                    cx.background_executor().timer(LANDING_POLL).await;
                    waited += LANDING_POLL;
                }
                let ready = wait_for_agent_input(&shell, terminal, &prompt, cx).await;
                let _ = shell.update(cx, |shell, cx| {
                    if ready {
                        shell.submit_startup_prompt(terminal, &prompt, cx);
                        delivered(&id);
                    } else {
                        undelivered(&id, "the agent never showed where to type its prompt");
                    }
                    shell.start_done(&id);
                    cx.notify();
                });
            })
            .detach();
        }
    }

    /// [`Self::type_when_shell_ready`], told to the phone that asked.
    fn type_command_when_ready(
        &mut self,
        id: ket_core::id::WorktreeId,
        terminal: crate::terminal::TerminalId,
        command: String,
        cx: &mut Context<Self>,
    ) {
        self.type_when_shell_ready(
            terminal,
            command,
            move |shell, typed, cx| {
                if typed {
                    delivered(&id);
                } else {
                    undelivered(&id, "its terminal closed before the command was typed");
                }
                shell.start_done(&id);
                cx.notify();
            },
            cx,
        );
    }

    /// Types `command` and Enter into the shell `terminal` once it has drawn
    /// something — its prompt — so the line isn't typed ahead of a shell
    /// still reading its startup files. Typed anyway after [`SHELL_READY`].
    /// `done` hears whether the terminal took it: not when it had closed.
    pub(crate) fn type_when_shell_ready(
        &mut self,
        terminal: crate::terminal::TerminalId,
        command: String,
        done: impl FnOnce(&mut Shell, bool, &mut Context<Shell>) + 'static,
        cx: &mut Context<Self>,
    ) {
        cx.spawn(async move |shell: WeakEntity<Shell>, cx| {
            let mut waited = Duration::ZERO;
            while waited < TERMINAL_OPEN + SHELL_READY {
                let drawn = shell
                    .update(cx, |shell, _| {
                        shell.terminals.get(&terminal).map(|handle| {
                            handle.term.with_term(|term| {
                                ket_core::screen::bottom_rows(term, usize::MAX)
                                    .iter()
                                    .any(|row| !row.trim().is_empty())
                            })
                        })
                    })
                    .ok()
                    .flatten();
                if drawn == Some(true) || (drawn.is_some() && waited >= SHELL_READY) {
                    break;
                }
                cx.background_executor().timer(LANDING_POLL).await;
                waited += LANDING_POLL;
            }
            let _ = shell.update(cx, |shell, cx| {
                let typed =
                    shell.type_into_terminal(terminal, format!("{command}\r").into_bytes(), cx);
                done(shell, typed, cx);
            });
        })
        .detach();
    }

    /// Shows the new worktree, makes sure its agent is running, and types the
    /// prompt once the agent has had time to start — the images first, as
    /// pastes the agent attaches, and the other files as paths in the prompt.
    pub(crate) fn land_work(
        &mut self,
        id: ket_core::id::WorktreeId,
        agent: Option<String>,
        prompt: String,
        attachments: Vec<PathBuf>,
        cx: &mut Context<Self>,
    ) {
        if !self.add_row(&id, cx) {
            self.reload(cx);
        }
        self.remeasure_worktree(id.clone(), cx);
        // Landing in it opens its agent's session on this first visit, as a
        // click would.
        if let Some(selection) = self.position_of(&id) {
            self.select(selection, cx);
        }
        cx.spawn(async move |shell: WeakEntity<Shell>, cx| {
            // A tab's terminal opens in the background, so the one landing
            // just opened is not an agent yet. Wait for this worktree's tabs
            // to finish starting, then look; open an agent only when none of
            // them turned out to be one, so a session the landing started is
            // not doubled.
            let mut asked = false;
            let mut waited = Duration::ZERO;
            let terminal = loop {
                let step = shell
                    .update(cx, |shell, cx| {
                        if shell.terminals_starting(&id) {
                            return Landing::Wait;
                        }
                        if let Some(terminal) = shell.agent_terminal(&id) {
                            return Landing::Ready(terminal);
                        }
                        if asked {
                            return Landing::Missing;
                        }
                        asked = true;
                        let pane = shell.spaces.entry(id.clone()).or_default().focused;
                        let agent = agent.clone().or_else(|| {
                            shell
                                .runnable_agents()
                                .first()
                                .map(|spec| spec.name.clone())
                        });
                        let before = shell.next_terminal;
                        if let Some(agent) = agent {
                            shell.open_agent_tab_in(pane, &agent, cx);
                        }
                        if shell.next_terminal == before {
                            Landing::Missing
                        } else {
                            Landing::Wait
                        }
                    })
                    .unwrap_or(Landing::Missing);
                match step {
                    Landing::Ready(terminal) => break Some(terminal),
                    Landing::Missing => break None,
                    Landing::Wait if waited >= TERMINAL_OPEN => break None,
                    Landing::Wait => {
                        cx.background_executor().timer(LANDING_POLL).await;
                        waited += LANDING_POLL;
                    }
                }
            };
            let Some(terminal) = terminal else {
                undelivered(&id, "the new worktree had no agent to give the prompt to");
                let _ = shell.update(cx, |shell, cx| {
                    shell.start_done(&id);
                    shell.toast(
                        Tone::Error,
                        "The new worktree has no agent to give the prompt to",
                        cx,
                    );
                });
                return;
            };
            if !wait_for_agent_input(&shell, terminal, &prompt, cx).await {
                undelivered(&id, "the agent never showed where to type its prompt");
                let _ = shell.update(cx, |shell, _| shell.start_done(&id));
                return;
            }
            let (before, left) = shell
                .update(cx, |shell, cx| {
                    let before = shell.images_shown(terminal);
                    (before, shell.attach_to_terminal(terminal, &attachments, cx))
                })
                .unwrap_or((0, attachments.clone()));
            let attached = attachments.len() - left.len();
            wait_for_images(&shell, terminal, before + attached, cx).await;
            let prompt = with_files(prompt, &left);
            let _ = shell.update(cx, |shell, cx| {
                shell.submit_startup_prompt(terminal, &prompt, cx);
                delivered(&id);
                shell.start_done(&id);
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }
}

impl Shell {
    /// Hands `prompt` to `id`'s agent with `attachments`: images pasted first
    /// as the agent's own attachments, waited for until it shows them, then
    /// the prompt. With no agent open there, one is opened as landing new
    /// work does. Without attachments this is [`Shell::send_prompt_to_worktree`].
    pub(crate) fn send_with_attachments(
        &mut self,
        id: ket_core::id::WorktreeId,
        prompt: String,
        attachments: Vec<PathBuf>,
        cx: &mut Context<Self>,
    ) {
        if attachments.is_empty() {
            self.send_prompt_to_worktree(id, prompt, cx);
            return;
        }
        let Some(terminal) = self.agent_terminal(&id) else {
            self.land_work(id, None, prompt, attachments, cx);
            return;
        };
        let before = self.images_shown(terminal);
        let left = self.attach_to_terminal(terminal, &attachments, cx);
        let attached = attachments.len() - left.len();
        cx.spawn(async move |shell: WeakEntity<Shell>, cx| {
            wait_for_images(&shell, terminal, before + attached, cx).await;
            let prompt = with_files(prompt, &left);
            let _ = shell.update(cx, |shell, cx| {
                shell.submit_or_queue(terminal, &prompt, cx);
                cx.notify();
            });
        })
        .detach();
    }
}

/// Codex can take longer than a fixed delay to start, and can stop on a
/// trust or welcome screen. Wait for its actual empty composer; a prompt
/// never goes into its launch arguments or the shell's history.
pub(crate) async fn wait_for_agent_input(
    shell: &WeakEntity<Shell>,
    terminal: crate::terminal::TerminalId,
    prompt: &str,
    cx: &mut gpui::AsyncApp,
) -> bool {
    let harness = shell
        .update(cx, |shell, _| {
            shell.terminals.get(&terminal).map(|handle| {
                handle.agent.as_deref().map_or(String::new(), |name| {
                    ket_core::agents::harness(name).to_ascii_lowercase()
                })
            })
        })
        .ok()
        .flatten();
    let Some(harness) = harness else {
        let _ = shell.update(cx, |shell, cx| {
            shell.toast_detail(
                Tone::Error,
                "Could not open the terminal. Your prompt has not been sent.",
                prompt.to_owned(),
                cx,
            );
        });
        return false;
    };
    if harness == "claude" {
        wait_for_claude_input(shell, terminal, cx).await;
        return true;
    }
    if harness != "codex" {
        cx.background_executor().timer(AGENT_START).await;
        return true;
    }
    let mut waited = Duration::ZERO;
    loop {
        let ready = shell
            .update(cx, |shell, _| {
                shell.terminals.get(&terminal).and_then(|handle| {
                    (!handle.term.is_closed()).then(|| {
                        handle.term.with_term(|term| {
                            let rows = ket_core::screen::bottom_rows(term, usize::MAX);
                            (
                                ket_core::screen::codex_prompt_ready(term),
                                ket_core::screen::codex_startup_question(&rows).is_some(),
                            )
                        })
                    })
                })
            })
            .ok()
            .flatten();
        match ready {
            Some((true, _)) => return true,
            None => {
                let _ = shell.update(cx, |shell, cx| {
                    shell.toast_detail(
                        Tone::Error,
                        "Codex closed before receiving your prompt. Check its terminal.",
                        prompt.to_owned(),
                        cx,
                    );
                });
                return false;
            }
            Some((false, trust)) if trust || waited < CODEX_START_WAIT => {
                // Folder access and hook review wait for the person's
                // answer, from the phone or here, however long that takes.
                // Give startup its full allowance afterwards.
                if trust {
                    waited = Duration::ZERO;
                }
                cx.background_executor().timer(LANDING_POLL).await;
                waited += LANDING_POLL;
            }
            Some((false, _)) => {
                let _ = shell.update(cx, |shell, cx| {
                    shell.toast_detail(
                        Tone::Error,
                        "Codex hasn't opened its input. Your prompt has not been sent; check its terminal.",
                        prompt.to_owned(),
                        cx,
                    );
                });
                return false;
            }
        }
    }
}

/// Waits for Claude's input box: seen on two looks in a row, so a box drawn
/// mid-start has settled, or [`AGENT_START`] at the most — the whole wait
/// every start used to take. A box never seen, the folder-trust screen
/// still up or a closed terminal, leaves the prompt to go at the cap, as
/// before.
async fn wait_for_claude_input(
    shell: &WeakEntity<Shell>,
    terminal: crate::terminal::TerminalId,
    cx: &mut gpui::AsyncApp,
) {
    let mut waited = Duration::ZERO;
    let mut seen = false;
    while waited < AGENT_START {
        let ready = shell
            .update(cx, |shell, _| {
                shell.terminals.get(&terminal).is_some_and(|handle| {
                    !handle.term.is_closed()
                        && handle
                            .term
                            .with_term(|term| ket_core::screen::claude_prompt_ready(term))
                })
            })
            .unwrap_or(false);
        if ready && seen {
            return;
        }
        seen = ready;
        cx.background_executor().timer(LANDING_POLL).await;
        waited += LANDING_POLL;
    }
}

/// Waits until `terminal` shows `want` image chips — the agent has read what
/// was pasted — or [`ATTACH_WAIT`] has gone by, then a beat more. Returns at
/// once when nothing was attached.
async fn wait_for_images(
    shell: &WeakEntity<Shell>,
    terminal: crate::terminal::TerminalId,
    want: usize,
    cx: &mut gpui::AsyncApp,
) {
    let mut waited = Duration::ZERO;
    loop {
        let shown = shell
            .update(cx, |shell, _| shell.images_shown(terminal))
            .unwrap_or(want);
        if shown >= want || waited >= ATTACH_WAIT {
            break;
        }
        cx.background_executor().timer(ATTACH_POLL).await;
        waited += ATTACH_POLL;
    }
    cx.background_executor().timer(ATTACH_SETTLE).await;
}

/// Where landing in a new worktree has got to in finding its agent.
enum Landing {
    /// A tab is still opening its terminal.
    Wait,
    Ready(crate::terminal::TerminalId),
    /// No agent is running there, and none could be opened.
    Missing,
}

/// Work to start in a new worktree.
pub(crate) struct NewWork {
    pub(crate) project: ProjectId,
    pub(crate) branch: String,
    pub(crate) prompt: String,
    /// Files handed to the agent with the prompt.
    pub(crate) attachments: Vec<PathBuf>,
    /// The agent asked for; the project's own when `None`.
    pub(crate) agent: Option<String>,
    /// The branch to cut it from; the project's default base when `None`.
    pub(crate) base: Option<String>,
    /// The Economy level picked for it. `None` leaves the choice to Jev,
    /// when its beta is on, and to the default level otherwise.
    pub(crate) economy: Option<u8>,
    /// Explicit choices for the first agent session only.
    pub(crate) model: Option<String>,
    pub(crate) effort: Option<String>,
    pub(crate) origin: WorkOrigin,
}

/// Who asked for the work, which is who hears how it went.
pub(crate) enum WorkOrigin {
    Phone,
    /// `ket start`, run in a terminal.
    Cli,
    /// The quick prompt, sent to a new worktree.
    QuickPrompt,
    /// The New worktree dialog, with a prompt typed into it.
    Dialog,
    /// A backlog note, marked done once its worktree exists.
    Backlog {
        note: String,
    },
    /// An automation's start: an agent, or a command typed into a terminal.
    Automation {
        /// The automation's id and its run's due time: which run's record
        /// to end if the worktree can't be made.
        id: String,
        due_ms: u64,
        name: String,
        command: bool,
    },
}

/// What is typed to run automation `id`'s command for run `due_ms`: the ket
/// command at `cli`, quoted for any shell, which runs the saved line itself.
/// `None` for a path no quoting carries whole.
pub(crate) fn command_line(cli: &std::path::Path, id: &str, due_ms: u64) -> Option<String> {
    let cli = cli.to_str().filter(|path| !path.contains(['\'', '\n']))?;
    Some(format!("'{cli}' automation exec {id} {due_ms}"))
}

/// Automation runs this window is starting, by the worktree each starts
/// in: the run to end as failed if its prompt never reaches its agent.
static EXPECTED_RUNS: std::sync::Mutex<Vec<(ket_core::id::WorktreeId, String, u64)>> =
    std::sync::Mutex::new(Vec::new());

fn expect_run(worktree: &ket_core::id::WorktreeId, start: &ket_core::host::AutomationStart) {
    expect_run_of(worktree, &start.id, start.due_ms);
}

fn expect_run_of(worktree: &ket_core::id::WorktreeId, id: &str, due_ms: u64) {
    if let Ok(mut runs) = EXPECTED_RUNS.lock() {
        runs.retain(|(held, _, _)| held != worktree);
        runs.push((worktree.clone(), id.to_owned(), due_ms));
    }
}

/// The run starting in `worktree`, no longer waited on.
fn take_run(worktree: &ket_core::id::WorktreeId) -> Option<(String, u64)> {
    let mut runs = EXPECTED_RUNS.lock().ok()?;
    let at = runs.iter().position(|(held, _, _)| held == worktree)?;
    let (_, id, due_ms) = runs.remove(at);
    Some((id, due_ms))
}

/// Phones waiting to hear that the agent of a worktree made for their pull
/// request has its comments, by that worktree: the host's request to answer.
static PHONE_ASKS: std::sync::Mutex<Vec<(ket_core::id::WorktreeId, u64)>> =
    std::sync::Mutex::new(Vec::new());

fn expect_phone(worktree: &ket_core::id::WorktreeId, req: u64) {
    if let Ok(mut asks) = PHONE_ASKS.lock() {
        asks.retain(|(held, _)| held != worktree);
        asks.push((worktree.clone(), req));
    }
}

/// Answers the phone waiting on `worktree`'s agent, when one is: why it did
/// not get its prompt, or `None` once it has.
fn answer_phone(worktree: &ket_core::id::WorktreeId, why: Option<&str>) {
    let req = PHONE_ASKS.lock().ok().and_then(|mut asks| {
        let at = asks.iter().position(|(held, _)| held == worktree)?;
        Some(asks.remove(at).1)
    });
    if let Some(req) = req {
        ket_core::host::finish_phone_fix_checks(req, why.map(str::to_owned));
    }
}

/// Its prompt or command reached it: the run goes on, and the host follows
/// it. A phone waiting on it hears so.
fn delivered(worktree: &ket_core::id::WorktreeId) {
    let _ = take_run(worktree);
    answer_phone(worktree, None);
}

/// It never did: the run ends as failed, `why`, rather than going quiet and
/// reading as done, and a phone waiting on it is told why.
fn undelivered(worktree: &ket_core::id::WorktreeId, why: &str) {
    answer_phone(worktree, Some(why));
    if let Ok(root) = ket_core::paths::automations_dir() {
        undelivered_in(&root, worktree, why);
    }
}

/// [`undelivered`], under an explicit automations directory.
fn undelivered_in(root: &std::path::Path, worktree: &ket_core::id::WorktreeId, why: &str) {
    let Some((id, due_ms)) = take_run(worktree) else {
        return;
    };
    let failed = ket_core::automation::Outcome::Failed {
        why: why.to_owned(),
    };
    let _ = ket_core::automation::Runs::update_in(root, |runs| {
        runs.end(&id, due_ms, failed, ket_core::now_ms());
    });
}

/// Who a message about work that `from` asked for says asked for it.
pub(crate) fn asker(from: WorkSource) -> &'static str {
    match from {
        WorkSource::Phone => "A phone",
        WorkSource::Cli => "The ket command",
    }
}

/// A branch name from a prompt: its first few words, and a few characters
/// that keep two alike from colliding — `fix-the-login-redirect-k3f9`.
///
/// The phone mirrors the stem (`branchStem` in the app's lib/starting.ts) to
/// tell the worktree it asked for from any other that appears: change the
/// rule here and there together.
pub(crate) fn branch_for(prompt: &str, fallback: &str) -> String {
    branch_seeded(prompt, fallback, ket_core::now_ms())
}

/// The readable part of [`branch_for`]. Kept in `ket-core`, where an
/// automation names its runs' branches by the same rule.
pub(crate) use ket_core::git::branch_stem;

/// [`branch_for`] with the trailing characters taken from `seed` rather than
/// the clock, for a caller that shows the name before it makes it and has to
/// get the same one both times.
pub(crate) fn branch_seeded(prompt: &str, fallback: &str, seed: u64) -> String {
    let stem = branch_stem(prompt);
    let stem = if stem.is_empty() { fallback } else { &stem };
    let tag: String = (0..4)
        .map(|at| {
            let digit = (seed / 36_u64.pow(at)) % 36;
            char::from_digit(u32::try_from(digit).unwrap_or(0), 36).unwrap_or('0')
        })
        .collect();
    format!("{stem}-{tag}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_automations_command_reports_its_exit_status() {
        let cli = std::path::Path::new("/Applications/ket.app/Contents/Resources/bin/ket");
        assert_eq!(
            command_line(cli, "abc", 1_795_000_000_000).as_deref(),
            Some(
                "'/Applications/ket.app/Contents/Resources/bin/ket' automation exec abc 1795000000000"
            )
        );
        assert_eq!(
            command_line(std::path::Path::new("/odd'path/ket"), "abc", 1),
            None
        );
    }

    #[test]
    fn a_start_whose_prompt_never_lands_ends_its_run_as_failed() {
        use ket_core::automation::{Outcome, Run, Runs};
        let root = std::env::temp_dir().join(format!("ket-undelivered-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let started = |due_ms| Run {
            automation: "a".to_owned(),
            due_ms,
            at_ms: ket_core::now_ms(),
            outcome: Outcome::Started,
            worktree: None,
            branch: None,
            ended_ms: None,
            tokens: None,
            command: None,
        };
        Runs::update_in(&root, |runs| {
            runs.record(started(1));
            runs.record(started(2));
        })
        .unwrap();
        let lost = ket_core::id::WorktreeId::new("wt-lost");
        let landed = ket_core::id::WorktreeId::new("wt-landed");
        expect_run_of(&lost, "a", 1);
        expect_run_of(&landed, "a", 2);
        undelivered_in(
            &root,
            &lost,
            "the agent never showed where to type its prompt",
        );
        delivered(&landed);
        undelivered_in(&root, &landed, "too late: it was delivered");
        let runs = Runs::load_in(&root).unwrap();
        let outcome = |due| {
            runs.of("a")
                .find(|run| run.due_ms == due)
                .map(|run| run.outcome.label())
        };
        assert_eq!(outcome(1), Some("Failed"));
        assert_eq!(
            outcome(2),
            Some("Running"),
            "a delivered start is left to the host"
        );
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_branch_is_the_prompts_first_words_and_a_tag() {
        let branch = branch_seeded("Fix the login redirect, please now", "work", 0);
        assert_eq!(branch, "fix-the-login-redirect-please-0000");
    }

    #[test]
    fn the_tag_is_four_base_36_digits_from_the_seed() {
        // 36^0 digit first: 1 → "1000", 36 → "0100", 35 → "z000".
        assert_eq!(branch_seeded("x", "work", 1), "x-1000");
        assert_eq!(branch_seeded("x", "work", 36), "x-0100");
        assert_eq!(branch_seeded("x", "work", 35), "x-z000");
        // The same seed gives the same name: shown first, made later.
        assert_eq!(
            branch_seeded("Add a retry", "work", 123_456),
            branch_seeded("Add a retry", "work", 123_456)
        );
    }

    #[test]
    fn punctuation_and_case_do_not_reach_the_branch() {
        assert_eq!(
            branch_seeded("Don't break `main`!", "work", 0),
            "don-t-break-main-0000"
        );
    }

    #[test]
    fn a_long_prompt_is_cut_without_a_trailing_hyphen() {
        let branch = branch_seeded(
            "supercalifragilisticexpialidocious antidisestablishmentarianism words",
            "work",
            0,
        );
        let stem = branch.strip_suffix("-0000").unwrap();
        assert!(stem.len() <= 40, "{stem}");
        assert!(!stem.ends_with('-'), "{stem}");
    }

    #[test]
    fn a_prompt_with_no_words_falls_back() {
        assert_eq!(branch_seeded("!!! ???", "phone", 0), "phone-0000");
        assert_eq!(branch_seeded("", "phone", 0), "phone-0000");
    }
}
