//! A phone's message for an agent, handed to a window: the failed checks of
//! a worktree's pull request, or the review comments of a pull request no
//! worktree has, for which the window first makes a worktree on its branch.
//! Each is numbered, and the host waits for the window to say the agent has
//! it — [`Request::FixChecksResult`] — up to [`FIX_CHECKS_WAIT`].
//!
//! [`Request::FixChecksResult`]: super::Request::FixChecksResult

use std::sync::atomic::Ordering;
use std::sync::{Arc, mpsc};
use std::time::Instant;

use super::{FIX_CHECKS_LOOK, FIX_CHECKS_WAIT, Handed, Host, Out, Reply, lock, windows};

impl Host {
    /// Hands one window a phone's pull request whose comments no worktree's
    /// agent can take, `branch` its branch in `project`, and waits as
    /// [`Host::fix_checks`] does: the window makes a worktree on that branch,
    /// lands in it and gives its agent `prompt`.
    pub(in crate::host) fn address_pull_request(
        &self,
        project: String,
        branch: String,
        prompt: String,
    ) -> Handed {
        let Some(out) = windows(&self.outs).into_iter().next() else {
            return Handed::Failed("open ket on your Mac to address comments from here".into());
        };
        self.hand(&out, |req| Reply::AddressPullRequest {
            req,
            project,
            branch,
            prompt,
        })
    }

    /// Sends `out` the reply `ask` makes of a request number, and waits for
    /// the window to say the agent has the message, for starting it to fail,
    /// or for the window to go — up to [`FIX_CHECKS_WAIT`], after which the
    /// agent is still starting.
    pub(super) fn hand(&self, out: &Arc<Out>, ask: impl FnOnce(u64) -> Reply) -> Handed {
        let req = self.next_fix_checks.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = mpsc::channel();
        lock(&self.fix_checks_waiting).insert(req, (out.clone(), sender));
        if !out.reply(&ask(req)) {
            lock(&self.fix_checks_waiting).remove(&req);
            return Handed::Failed("the ket window closed before it could take the checks".into());
        }
        let deadline = Instant::now() + FIX_CHECKS_WAIT;
        let handed = loop {
            match receiver.recv_timeout(FIX_CHECKS_LOOK) {
                Ok(Ok(())) => break Handed::Given,
                Ok(Err(why)) => break Handed::Failed(why),
                // Gone, its agent most likely with it.
                Err(_) if !out.alive.load(Ordering::Acquire) => {
                    break Handed::Failed(
                        "the ket window closed before the agent took the checks".into(),
                    );
                }
                Err(_) if Instant::now() >= deadline => break Handed::Starting,
                Err(_) => {}
            }
        };
        lock(&self.fix_checks_waiting).remove(&req);
        handed
    }
}
