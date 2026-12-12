//! Unresolved review comments, handed to the agent in its worktree.
//!
//! "Address comments with agent" — on the desktop's worktree menu, and on a
//! phone — reads the pull request's unresolved review comments, line
//! comments included, and types one message naming each into the worktree's
//! agent. The agent is told to address them and push with `ket pr`, the
//! way Fix checks with agent hands over failed checks.
//!
//! A phone can ask the same of a pull request no worktree has: ket checks
//! its branch out in a worktree of its own — [`check_out`] — and hands the
//! comments to that worktree's agent.

use std::fmt::Write as _;
use std::path::Path;

use crate::git::Git;
use crate::github::{self, Checkout, PullRequestStatus, ReviewComment};
use crate::id::{ProjectId, WorktreeId};
use crate::workspace::Workspace;
use crate::worktree::{self, Worktree};
use crate::{KetError, Result};

/// What the agent in `worktree` is told about `status`'s unresolved review
/// comments: the prompt to type, after reading them as `at`'s account.
///
/// Fails only when the comments cannot be read. An empty list still produces
/// a prompt asking the agent to read the conversation, so a "changes
/// requested" review with no line comments is not a dead end.
pub fn hand_over(
    at: &Checkout,
    worktree: &WorktreeId,
    status: &PullRequestStatus,
) -> Result<String> {
    let comments = github::unresolved_review_comments(at, status.number)?;
    Ok(prompt(status.number, worktree, &comments))
}

/// [`hand_over`], for a worktree on a pull request's own branch that ket
/// checked out to address them: others may push to it too.
pub fn hand_over_pull_request(
    at: &Checkout,
    worktree: &WorktreeId,
    status: &PullRequestStatus,
) -> Result<String> {
    let mut prompt = hand_over(at, worktree, status)?;
    let _ = write!(
        prompt,
        " The branch is pull request #{}'s, and someone else may push to it: pull before you push.",
        status.number
    );
    Ok(prompt)
}

/// Readies `branch`, a pull request's, in the repository at `root` to be
/// checked out in a worktree of its own: refused while git has it checked
/// out anywhere, as `git worktree add` would refuse it, saying where; else
/// fetched from origin.
pub fn fetch_head(root: &Path, branch: &str) -> Result<()> {
    let git = Git::new(root);
    if let Some(path) = git.checkout_of(branch)? {
        return Err(KetError::Conflict(format!(
            "the pull request's branch {branch} is checked out at {}",
            path.display()
        )));
    }
    git.fetch_branch("origin", branch)
}

/// A worktree of `project` on `branch`, a pull request's, made for its
/// review comments to be addressed in: the branch the pull request is open
/// from, rather than the new one [`Workspace::create_worktree`] cuts, which
/// refuses an existing branch. Its local branch tracks `origin/<branch>`,
/// so what the agent pushes updates the pull request: made from there when
/// there is none, and kept where it is, for the agent to pull, when there
/// is, along with any upstream it has. Recorded as ket records a checkout
/// it adopts. [`fetch_head`] first.
pub fn check_out(workspace: &Workspace, project: &ProjectId, branch: &str) -> Result<Worktree> {
    let project = workspace
        .projects()?
        .into_iter()
        .find(|known| &known.id == project)
        .ok_or_else(|| KetError::UnknownProject(project.as_str().to_owned()))?;
    let git = Git::new(&project.root);
    git.track(branch, &format!("origin/{branch}"))?;
    let id = worktree::id_for(&project.id, branch);
    let path = worktree::path_for(&workspace.config().worktrees_dir()?, &project.id, &id);
    if path.exists() {
        return Err(KetError::Conflict(format!(
            "{} already exists on disk",
            path.display()
        )));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| KetError::io(parent, e))?;
    }
    git.worktree_add_existing(&path, branch)?;
    workspace
        .adopt_worktree(&project.id, &path)
        .inspect_err(|_| {
            let _ = git.worktree_remove(&path, true);
        })
}

/// The words the agent is given — see [`hand_over`].
fn prompt(number: u64, worktree: &WorktreeId, comments: &[ReviewComment]) -> String {
    let mut prompt = if comments.is_empty() {
        format!(
            "Reviewers requested changes on pull request #{number}. Read the conversation \
             and the review comments on it."
        )
    } else {
        let mut prompt = format!("Pull request #{number} has unresolved review comments:\n");
        for comment in comments {
            prompt.push('\n');
            match (comment.path.as_str(), comment.line, comment.author.as_str()) {
                (path, Some(line), author) if !path.is_empty() && !author.is_empty() => {
                    let _ = write!(prompt, "{path}:{line} (@{author}):");
                }
                (path, Some(line), _) if !path.is_empty() => {
                    let _ = write!(prompt, "{path}:{line}:");
                }
                (path, None, author) if !path.is_empty() && !author.is_empty() => {
                    let _ = write!(prompt, "{path} (@{author}):");
                }
                (_, _, author) if !author.is_empty() => {
                    let _ = write!(prompt, "(@{author}):");
                }
                _ => prompt.push_str("Comment:"),
            }
            let _ = write!(prompt, "\n{}\n", comment.body.trim());
        }
        prompt
    };
    if comments.is_empty() {
        let _ = write!(
            prompt,
            " Address each one. Commit the fixes, then run `ket pr {worktree}` to push."
        );
    } else {
        let _ = write!(
            prompt,
            "\nAddress each one. Commit the fixes, then run `ket pr {worktree}` to push."
        );
    }
    prompt
}

#[cfg(test)]
mod tests {
    use super::*;

    fn comment(author: &str, path: &str, line: Option<u32>, body: &str) -> ReviewComment {
        ReviewComment {
            author: author.to_owned(),
            path: path.to_owned(),
            line,
            body: body.to_owned(),
        }
    }

    #[test]
    fn the_prompt_names_each_comment_and_how_to_push() {
        let prompt = prompt(
            17,
            &WorktreeId::new("wt-1"),
            &[
                comment("alice", "src/lib.rs", Some(42), "please rename this"),
                comment("bob", "README.md", None, "typo in the title"),
            ],
        );
        assert_eq!(
            prompt,
            "Pull request #17 has unresolved review comments:\n\
             \n\
             src/lib.rs:42 (@alice):\n\
             please rename this\n\
             \n\
             README.md (@bob):\n\
             typo in the title\n\
             \n\
             Address each one. Commit the fixes, then run `ket pr wt-1` to push."
        );
    }

    #[test]
    fn no_line_comments_still_asks_the_agent_to_read_the_conversation() {
        let prompt = prompt(9, &WorktreeId::new("wt"), &[]);
        assert_eq!(
            prompt,
            "Reviewers requested changes on pull request #9. Read the conversation \
             and the review comments on it. Address each one. Commit the fixes, then \
             run `ket pr wt` to push."
        );
    }
}
