//! Closing tabs: one at a time or in a sweep, and what is asked first.
//!
//! Two kinds of tab hold something a click would lose. A terminal running an
//! agent holds a live conversation, and ket's own dialog asks about that. An
//! editor with unsaved edits holds the edits, and the system's own sheet asks
//! about those — Save, Don't Save or Cancel, the question every other editor
//! on the machine asks in the same words.

use std::sync::atomic::{AtomicBool, Ordering};

use gpui::{AppContext, Context, PromptButton, PromptLevel, SharedString};

use crate::Shell;
use crate::editor::EditorState;
use crate::ui::agent::agent_label;

use super::{CloseSessionConfirm, Pane, PaneId, TabContextTarget, TabKind};

/// Whether the save sheet is up.
///
/// The sheet belongs to the system rather than to the shell, so nothing in
/// the shell's own state says it is open — and ⌘W still arrives while it is,
/// which without this would queue a second sheet behind the first.
static ASKING: AtomicBool = AtomicBool::new(false);

/// The sheet's buttons, in the order they are handed to the system, which is
/// the order their answers come back in.
const SAVE: usize = 0;
const DISCARD: usize = 1;

impl Pane {
    /// Every tab under this node showing the editor `key`.
    fn editor_tabs(&self, key: &str, found: &mut Vec<(PaneId, usize)>) {
        match self {
            Self::Leaf { id, tabs, .. } => {
                for (index, tab) in tabs.iter().enumerate() {
                    if matches!(&tab.kind, TabKind::Editor(open) if open.as_ref() == key) {
                        found.push((*id, index));
                    }
                }
            }
            Self::Split { children, .. } => {
                for child in children {
                    child.editor_tabs(key, found);
                }
            }
        }
    }
}

impl Shell {
    /// Closes one tab — asking first when closing it would lose something: a
    /// terminal running a CLI agent session closes over a live conversation
    /// rather than an empty pty, and an editor with unsaved edits closes over
    /// the edits. Every other tab kind, and a plain shell, close at once.
    pub(crate) fn request_close_tab(&mut self, pane: PaneId, index: usize, cx: &mut Context<Self>) {
        if let Some(key) = self.unsaved_editor_at(pane, index) {
            self.ask_to_save(key, cx);
            cx.notify();
            return;
        }

        let session = self
            .space()
            .and_then(|space| space.root.leaf(pane))
            .and_then(|(tabs, _)| tabs.get(index))
            .and_then(|tab| match tab.kind {
                TabKind::Terminal(terminal) => Some(terminal),
                _ => None,
            })
            .and_then(|terminal| {
                let agent = self.terminals.get(&terminal)?.agent.as_deref()?;
                Some((terminal, agent_label(agent).into()))
            });

        match session {
            Some((terminal, agent)) => {
                self.menu = None;
                self.confirm_close_session = Some(CloseSessionConfirm { terminal, agent });
            }
            None => self.close_tab_now(pane, index),
        }
        cx.notify();
    }

    /// The editor behind the tab at `(pane, index)`, when closing that tab
    /// would lose unsaved edits.
    ///
    /// `None` while another tab still shows the same buffer: the edits stay
    /// on screen there, so closing this one loses nothing.
    fn unsaved_editor_at(&self, pane: PaneId, index: usize) -> Option<SharedString> {
        let (tabs, _) = self.space()?.root.leaf(pane)?;
        let TabKind::Editor(key) = &tabs.get(index)?.kind else {
            return None;
        };
        let dirty = self
            .editors
            .get(key.as_ref())
            .is_some_and(EditorState::is_dirty);
        (dirty && self.editor_tab_count(key.as_ref()) == 1).then(|| key.clone())
    }

    /// How many tabs, in every worktree, show the editor `key`.
    fn editor_tab_count(&self, key: &str) -> usize {
        let mut found = Vec::new();
        for space in self.spaces.values() {
            space.root.editor_tabs(key, &mut found);
        }
        found.len()
    }

    /// Raises the system's save sheet over the window for the editor `key`,
    /// and does what it is told once it is answered.
    ///
    /// The tab is found again by its editor when the answer arrives rather
    /// than remembered by position: an agent can open a tab while the sheet
    /// is up, and a position remembered from before that names another tab.
    fn ask_to_save(&mut self, key: SharedString, cx: &mut Context<Self>) {
        let Some(state) = self.editors.get(key.as_ref()) else {
            return;
        };
        let Some(window) = cx.active_window().or_else(|| cx.windows().first().copied()) else {
            return;
        };
        if ASKING.swap(true, Ordering::Relaxed) {
            return;
        }

        // A file that has never been saved has no name to ask about, and
        // saving it means choosing one — a different question.
        let name = state
            .saved_path()
            .and_then(|path| path.file_name())
            .map(|name| name.to_string_lossy().into_owned());
        let (message, detail) = match name {
            Some(name) => (
                format!("Do you want to save the changes you made to {name}?"),
                "Your changes will be lost if you don’t save them.",
            ),
            None => (
                "Do you want to save this new file?".to_owned(),
                "It will be lost if you don’t save it.",
            ),
        };

        self.menu = None;
        self.close_tab_menus();
        cx.spawn(async move |this, cx| {
            let asked = cx.update_window(window, |_, window, cx| {
                window.prompt(
                    PromptLevel::Warning,
                    &message,
                    Some(detail),
                    // Cancel is handed over as a plain button on purpose.
                    // gpui's macOS sheet puts keyboard focus, and so Space,
                    // on the last button that is not a cancel one, which
                    // would be Don't Save: a stray Space would drop the
                    // edits. As a plain button Cancel is that last one, and
                    // AppKit still gives Escape to any button titled Cancel.
                    &[
                        PromptButton::ok("Save"),
                        PromptButton::new("Don’t Save"),
                        PromptButton::new("Cancel"),
                    ],
                    cx,
                )
            });
            let answer = match asked {
                Ok(answer) => answer.await.ok(),
                Err(_) => None,
            };
            ASKING.store(false, Ordering::Relaxed);
            let _ = this.update(cx, |this, cx| {
                match answer {
                    // An Untitled buffer goes on to the Save panel, and its
                    // tab stays if that is cancelled.
                    Some(SAVE) => this.save_editor_then(key.as_ref(), true, cx),
                    Some(DISCARD) => this.close_editor_tab(key.as_ref(), cx),
                    _ => {}
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Closes the tab showing the editor `key` in the worktree on screen,
    /// without asking — its edits were either just saved or just given up.
    ///
    /// Edits given up go with the tab. A state otherwise outlives its tab,
    /// and one left holding them would bring them back the next time the
    /// file was opened, after the reader had said to drop them.
    pub(crate) fn close_editor_tab(&mut self, key: &str, cx: &mut Context<Self>) {
        let mut found = Vec::new();
        if let Some(space) = self.space() {
            space.root.editor_tabs(key, &mut found);
        }
        let Some((pane, index)) = found.first().copied() else {
            return;
        };
        self.close_tab_now(pane, index);
        if self.editor_tab_count(key) == 0
            && self.editors.get(key).is_some_and(EditorState::is_dirty)
        {
            self.editors.remove(key);
        }
        cx.notify();
    }

    /// Closes the tabs of the menu's strip whose index `sweep` picks — the
    /// bulk closes: Close Others, and Close Tabs To The Right or Left.
    ///
    /// Pinned tabs are passed over without a word: staying put through a
    /// sweep is what pinning one asked for. Tabs running an agent session are
    /// left open too, and so are files with unsaved edits. Closing one of
    /// either asks first, because it loses something, and a menu row that
    /// raised a question per tab — or lost them all on a single click — would
    /// be the wrong side of that. Those are said, so a strip that is not as
    /// short as expected is explained rather than mysterious.
    ///
    /// Closed from the rightmost down, so the indices still to be closed do
    /// not move under the ones already gone.
    pub(super) fn close_tabs_around(
        &mut self,
        target: TabContextTarget,
        sweep: impl Fn(usize) -> bool,
        cx: &mut Context<Self>,
    ) {
        let Some((tabs, _)) = self.space().and_then(|space| space.root.leaf(target.pane)) else {
            return;
        };

        let mut closing = Vec::new();
        let mut sessions = 0usize;
        let mut unsaved = 0usize;
        for (index, tab) in tabs.iter().enumerate() {
            if !sweep(index) || tab.pinned {
                continue;
            }
            let is_session = match tab.kind {
                TabKind::Terminal(terminal) => self
                    .terminals
                    .get(&terminal)
                    .is_some_and(|terminal| terminal.agent.is_some()),
                _ => false,
            };
            if is_session {
                sessions += 1;
            } else if self.unsaved_editor_at(target.pane, index).is_some() {
                unsaved += 1;
            } else {
                closing.push(index);
            }
        }

        for index in closing.into_iter().rev() {
            self.close_tab_now(target.pane, index);
        }

        if sessions > 0 {
            let noun = if sessions == 1 { "session" } else { "sessions" };
            self.toast(
                crate::ui::toast::Tone::Info,
                format!("Kept {sessions} agent {noun} open"),
                cx,
            );
        }
        if unsaved > 0 {
            let noun = if unsaved == 1 { "file" } else { "files" };
            self.toast(
                crate::ui::toast::Tone::Info,
                format!("Kept {unsaved} unsaved {noun} open"),
                cx,
            );
        }
        cx.notify();
    }
}
