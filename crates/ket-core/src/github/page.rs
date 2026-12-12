//! A pull request as a person reads it on its page: what it is called and
//! says, who reviewed it and how, the comments under it, the threads on its
//! lines, and when each check ran.
//!
//! Two `gh` calls: `gh pr view` for the pull request itself, and one GraphQL
//! query for its review threads, which `gh pr view` does not carry. Read for
//! a phone to show; nothing here changes the pull request.

use serde::Deserialize;
use serde::de::IgnoredAny;

use super::{
    Check, Checkout, PullRequestState, PullRequestStatus, Review, check_run_state, failed,
    owner_and_name_from_pull_url, read_pull_request_statuses, run, status_context_state,
};
use crate::Result;

/// The most one description, comment or stretch of diff carries, and the
/// most they carry together: a bound on what a phone is sent, well under
/// GitHub's own limits for a pull request anyone reads on a phone.
const MAX_BODY: usize = 16 * 1024;
const MAX_TEXT: usize = 2 * 1024 * 1024;

/// How many lines of the diff a thread keeps: the lines it was written on
/// and a little above them.
const HUNK_LINES: usize = 4;

/// The fields `gh pr view` is asked for: the page's own, and those
/// [`read_pull_request_statuses`] reads where it stands from.
const VIEW_JSON: &str = "number,url,title,body,author,createdAt,headRefName,baseRefName,commits,reviews,comments,statusCheckRollup,isDraft,isCrossRepository,reviewDecision,state,mergeStateStatus,mergedBy,mergedAt,closedAt";

/// `gh api graphql -f` value: the review threads' query, named `query`.
/// Only a thread's first comment is asked for its diff, as `opening`:
/// only that one is shown, and each reply's would repeat it at greater
/// length.
const THREADS_QUERY: &str = "query=query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{isResolved isOutdated path line opening:comments(first:1){nodes{diffHunk}} comments(first:30){nodes{author{login} body createdAt pullRequestReview{id}}}}}}}}";

/// A pull request's page: its own words, then everything said about it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PullRequestPage {
    /// Its number in the repository.
    pub number: u64,
    /// What it is called.
    pub title: String,
    /// Its description, in GitHub's Markdown.
    pub body: String,
    /// Who opened it: a GitHub login.
    pub author: String,
    /// When it was opened, Unix milliseconds. Zero when GitHub did not say.
    pub opened_ms: u64,
    /// The branch it asks to merge into.
    pub base: String,
    /// The branch it brings in.
    pub head: String,
    /// Its page on GitHub.
    pub url: String,
    /// A draft.
    pub draft: bool,
    /// Where its review stands.
    pub review: Review,
    /// Open, closed or merged.
    pub state: PullRequestState,
    /// Who merged it: a GitHub login. Empty while it is not merged.
    pub merged_by: String,
    /// When it was merged or closed, Unix milliseconds. Zero while open.
    pub ended_ms: u64,
    /// How many commits it carries.
    pub commits: u32,
    /// Its checks, in GitHub's order, with when each ran.
    pub checks: Vec<TimedCheck>,
    /// Its reviews, oldest first. One left unsent is not among them.
    pub reviews: Vec<ReviewSaid>,
    /// The comments under it, on no line, oldest first.
    pub comments: Vec<Remark>,
    /// The threads on its lines, in GitHub's order.
    pub threads: Vec<Thread>,
    /// Some of its text was too long to carry and was cut short.
    pub cut: bool,
    /// Where it stands, read as the worktrees' pull requests are, its
    /// unresolved comments counted from its threads: `None` for a fork's,
    /// which is not read that way. Its merge methods are left as unknown.
    pub status: Option<PullRequestStatus>,
}

/// One check with when it ran, for saying how long it took.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimedCheck {
    /// The check: its name, how it stands and its page.
    pub check: Check,
    /// The workflow it is a job of — "CI" — or empty for a status another
    /// service posted.
    pub workflow: String,
    /// When it started, Unix milliseconds. Zero when GitHub did not say.
    pub started_ms: u64,
    /// When it finished. Zero while it runs.
    pub completed_ms: u64,
}

/// How a review left the pull request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// Comments, with no verdict.
    Commented,
    /// Approved.
    Approved,
    /// Changes asked for.
    ChangesRequested,
    /// A verdict since set aside.
    Dismissed,
}

/// One review: who left it, how, and what its own words were.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReviewSaid {
    /// GitHub's id for it, which a [`Thread`] names the review it began in
    /// by.
    pub id: String,
    /// Who left it: a GitHub login.
    pub author: String,
    /// How it left the pull request.
    pub verdict: Verdict,
    /// What it says over its line comments. Often empty.
    pub body: String,
    /// When it was sent, Unix milliseconds.
    pub at_ms: u64,
}

/// Something said: by whom, what, and when.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Remark {
    /// Who wrote it: a GitHub login. Empty when GitHub did not say.
    pub author: String,
    /// What they wrote, in GitHub's Markdown.
    pub body: String,
    /// When, Unix milliseconds.
    pub at_ms: u64,
}

/// A thread on the pull request's lines: the comment that began it and its
/// replies.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Thread {
    /// The review its first comment was left in — see [`ReviewSaid::id`].
    pub review: String,
    /// The file it is on.
    pub path: String,
    /// The line it is on, in the file as the pull request has it. `None`
    /// once those lines have changed under it.
    pub line: Option<u32>,
    /// Marked resolved.
    pub resolved: bool,
    /// The lines it was written on have changed since.
    pub outdated: bool,
    /// The last lines of the diff it was written on, under a hunk header
    /// that still numbers them: a unified diff.
    pub hunk: String,
    /// The comment that began it, then its replies.
    pub comments: Vec<Remark>,
}

/// Pull request `number`'s page, as GitHub has it now.
pub fn pull_request_page(at: &Checkout, number: u64) -> Result<PullRequestPage> {
    let asked = number.to_string();
    // The review threads are asked for beside the page rather than after
    // it, of the repository `gh` resolves the checkout to — half a second
    // sooner — and asked again only if the page's link names another.
    let (viewed, early) = std::thread::scope(|scope| {
        let early = scope.spawn(|| {
            let repo = super::repository_kept(at).ok()?;
            let (owner, name) = repo.split_once('/')?;
            let read = review_threads(at, owner, name, &asked);
            Some((owner.to_ascii_lowercase(), name.to_ascii_lowercase(), read))
        });
        let viewed = run(at, &["pr", "view", &asked, "--json", VIEW_JSON], None);
        (viewed, early.join().ok().flatten())
    });
    let viewed = viewed?;
    let (mut page, url, mut room) = read_view(&viewed)?;
    // Where it stands, read as the list of worktrees' pull requests reads
    // it. A fork's is not read there, and keeps the page's defaults.
    if let Some(status) = read_pull_request_statuses(&format!("[{}]", viewed.trim()))
        .ok()
        .and_then(|listed| listed.into_iter().next())
    {
        page.draft = status.draft;
        page.review = status.review;
        page.state = status.state;
        page.status = Some(status);
    }
    let Some((owner, name)) = owner_and_name_from_pull_url(&url) else {
        return Err(failed(format!(
            "gh did not say which repository pull request {number} is in"
        )));
    };
    let threads = match early {
        Some((early_owner, early_name, Ok(threads)))
            if early_owner == owner.to_ascii_lowercase()
                && early_name == name.to_ascii_lowercase() =>
        {
            threads
        }
        _ => review_threads(at, &owner, &name, &asked)?,
    };
    page.threads = read_threads(&threads, &mut room)?;
    page.cut = room.cut;
    // As the worktrees' count them: each comment of each thread still open.
    if let Some(status) = page.status.as_mut() {
        status.unresolved_comments = page
            .threads
            .iter()
            .filter(|thread| !thread.resolved)
            .map(|thread| u32::try_from(thread.comments.len().max(1)).unwrap_or(u32::MAX))
            .sum();
    }
    Ok(page)
}

/// What GitHub says of pull request `asked`'s review threads in `owner`'s
/// `name`, unread.
fn review_threads(at: &Checkout, owner: &str, name: &str, asked: &str) -> Result<String> {
    // `-f` for the two names: `-F` would read a repository called `123` or
    // `true` as a number or a flag.
    run(
        at,
        &[
            "api",
            "graphql",
            "-f",
            THREADS_QUERY,
            "-f",
            &format!("owner={owner}"),
            "-f",
            &format!("name={name}"),
            "-F",
            &format!("number={asked}"),
        ],
        None,
    )
}

/// What is left of [`MAX_TEXT`], and whether anything has been cut to fit.
struct Room {
    left: usize,
    cut: bool,
}

impl Room {
    /// `text`, cut to what one body may carry and to what is left.
    fn take(&mut self, mut text: String) -> String {
        let most = MAX_BODY.min(self.left);
        if text.len() > most {
            let mut end = most;
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
            self.cut = true;
        }
        self.left -= text.len();
        text
    }
}

#[derive(Deserialize)]
struct Author {
    #[serde(default)]
    login: String,
}

/// A login as a person writes it: `gh pr view` names a bot `app/dependabot`,
/// and GitHub's own pages and its GraphQL say `dependabot`.
fn login(author: Option<Author>) -> String {
    let login = author.map(|author| author.login).unwrap_or_default();
    match login.strip_prefix("app/") {
        Some(bot) => bot.to_owned(),
        None => login,
    }
}

/// A time as GitHub writes it, in Unix milliseconds; zero for none.
fn at_ms(written: &str) -> u64 {
    written
        .parse::<jiff::Timestamp>()
        .ok()
        .and_then(|at| u64::try_from(at.as_millisecond()).ok())
        .unwrap_or(0)
}

/// `gh pr view`'s answer: the page less its threads, where it is on
/// GitHub, and the room its text has left.
fn read_view(out: &str) -> Result<(PullRequestPage, String, Room)> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Viewed {
        number: u64,
        #[serde(default)]
        url: String,
        #[serde(default)]
        title: String,
        #[serde(default)]
        body: String,
        author: Option<Author>,
        #[serde(default)]
        created_at: String,
        #[serde(default)]
        head_ref_name: String,
        #[serde(default)]
        base_ref_name: String,
        #[serde(default)]
        commits: Vec<IgnoredAny>,
        #[serde(default)]
        reviews: Vec<Reviewed>,
        #[serde(default)]
        comments: Vec<Commented>,
        #[serde(default)]
        status_check_rollup: Option<Vec<Rolled>>,
        merged_by: Option<Author>,
        #[serde(default)]
        merged_at: Option<String>,
        #[serde(default)]
        closed_at: Option<String>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Reviewed {
        #[serde(default)]
        id: String,
        author: Option<Author>,
        #[serde(default)]
        body: String,
        #[serde(default)]
        state: String,
        #[serde(default)]
        submitted_at: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Commented {
        author: Option<Author>,
        #[serde(default)]
        body: String,
        #[serde(default)]
        created_at: String,
    }

    /// One entry of `statusCheckRollup`: a check run, or a commit status.
    #[derive(Deserialize)]
    #[serde(tag = "__typename")]
    enum Rolled {
        CheckRun(CheckRun),
        StatusContext(StatusContext),
        #[serde(other)]
        Other,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct CheckRun {
        #[serde(default)]
        name: String,
        #[serde(default)]
        status: String,
        #[serde(default)]
        conclusion: String,
        #[serde(default)]
        details_url: String,
        #[serde(default)]
        workflow_name: String,
        #[serde(default)]
        started_at: String,
        #[serde(default)]
        completed_at: String,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct StatusContext {
        #[serde(default)]
        context: String,
        #[serde(default)]
        state: String,
        #[serde(default)]
        target_url: String,
        #[serde(default)]
        started_at: String,
    }

    let viewed: Viewed = serde_json::from_str(out)
        .map_err(|e| failed(format!("could not read gh's pull request: {e}")))?;
    let mut room = Room {
        left: MAX_TEXT,
        cut: false,
    };
    let page = PullRequestPage {
        number: viewed.number,
        title: viewed.title,
        body: room.take(viewed.body),
        author: login(viewed.author),
        opened_ms: at_ms(&viewed.created_at),
        base: viewed.base_ref_name,
        head: viewed.head_ref_name,
        url: viewed.url.clone(),
        draft: false,
        review: Review::None,
        state: PullRequestState::Open,
        merged_by: login(viewed.merged_by),
        // A merge closes it at the same moment; one closed unmerged has no
        // merge time.
        ended_ms: at_ms(viewed.merged_at.as_deref().unwrap_or_default())
            .max(at_ms(viewed.closed_at.as_deref().unwrap_or_default())),
        commits: u32::try_from(viewed.commits.len()).unwrap_or(u32::MAX),
        checks: viewed
            .status_check_rollup
            .unwrap_or_default()
            .into_iter()
            .filter_map(|rolled| match rolled {
                Rolled::CheckRun(run) => Some(TimedCheck {
                    check: Check {
                        state: check_run_state(&run.status, &run.conclusion),
                        name: run.name,
                        url: run.details_url,
                    },
                    workflow: run.workflow_name,
                    started_ms: at_ms(&run.started_at),
                    completed_ms: at_ms(&run.completed_at),
                }),
                Rolled::StatusContext(status) => Some(TimedCheck {
                    check: Check {
                        state: status_context_state(&status.state),
                        name: status.context,
                        url: status.target_url,
                    },
                    workflow: String::new(),
                    started_ms: at_ms(&status.started_at),
                    completed_ms: 0,
                }),
                Rolled::Other => None,
            })
            .collect(),
        reviews: viewed
            .reviews
            .into_iter()
            .filter_map(|review| {
                let verdict = match review.state.as_str() {
                    "APPROVED" => Verdict::Approved,
                    "CHANGES_REQUESTED" => Verdict::ChangesRequested,
                    "DISMISSED" => Verdict::Dismissed,
                    "COMMENTED" => Verdict::Commented,
                    // One being written, which only its writer sees.
                    _ => return None,
                };
                Some(ReviewSaid {
                    id: review.id,
                    author: login(review.author),
                    verdict,
                    body: room.take(review.body),
                    at_ms: at_ms(&review.submitted_at),
                })
            })
            .collect(),
        comments: viewed
            .comments
            .into_iter()
            .map(|comment| Remark {
                author: login(comment.author),
                body: room.take(comment.body),
                at_ms: at_ms(&comment.created_at),
            })
            .collect(),
        threads: Vec::new(),
        cut: false,
        status: None,
    };
    Ok((page, viewed.url, room))
}

/// The review threads in the GraphQL answer `out`.
fn read_threads(out: &str, room: &mut Room) -> Result<Vec<Thread>> {
    #[derive(Deserialize)]
    struct Envelope {
        #[serde(default)]
        data: Option<Data>,
        #[serde(default)]
        errors: Option<Vec<GraphErr>>,
    }
    #[derive(Deserialize)]
    struct GraphErr {
        #[serde(default)]
        message: String,
    }
    #[derive(Deserialize)]
    struct Data {
        repository: Option<Repo>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Repo {
        pull_request: Option<Pr>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Pr {
        review_threads: Option<Nodes<Threaded>>,
    }
    #[derive(Deserialize)]
    struct Nodes<T> {
        #[serde(default = "Vec::new")]
        nodes: Vec<T>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Threaded {
        #[serde(default)]
        is_resolved: bool,
        #[serde(default)]
        is_outdated: bool,
        #[serde(default)]
        path: String,
        line: Option<u32>,
        opening: Option<Nodes<Opening>>,
        comments: Option<Nodes<Said>>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Opening {
        #[serde(default)]
        diff_hunk: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Said {
        author: Option<Author>,
        #[serde(default)]
        body: String,
        #[serde(default)]
        created_at: String,
        pull_request_review: Option<Id>,
    }
    #[derive(Deserialize)]
    struct Id {
        #[serde(default)]
        id: String,
    }

    let parsed: Envelope = serde_json::from_str(out).map_err(|e| {
        failed(format!(
            "could not read the pull request's review threads: {e}"
        ))
    })?;
    let threads = parsed
        .data
        .and_then(|data| data.repository)
        .and_then(|repository| repository.pull_request)
        .and_then(|pr| pr.review_threads);
    let Some(threads) = threads else {
        let why = parsed
            .errors
            .unwrap_or_default()
            .iter()
            .map(|error| error.message.as_str())
            .filter(|message| !message.is_empty())
            .collect::<Vec<_>>()
            .join("; ");
        return Err(failed(if why.is_empty() {
            "GitHub did not send the pull request's review threads".to_owned()
        } else {
            why
        }));
    };
    Ok(threads
        .nodes
        .into_iter()
        .filter_map(|thread| {
            let said = thread.comments.map(|comments| comments.nodes)?;
            let first = said.first()?;
            let review = first
                .pull_request_review
                .as_ref()
                .map(|review| review.id.clone())
                .unwrap_or_default();
            let opening = thread
                .opening
                .and_then(|opening| opening.nodes.into_iter().next())
                .map(|opening| opening.diff_hunk)
                .unwrap_or_default();
            let hunk = room.take(hunk_tail(&opening, HUNK_LINES));
            Some(Thread {
                review,
                path: thread.path,
                line: thread.line,
                resolved: thread.is_resolved,
                outdated: thread.is_outdated,
                hunk,
                comments: said
                    .into_iter()
                    .map(|comment| Remark {
                        author: login(comment.author),
                        body: room.take(comment.body),
                        at_ms: at_ms(&comment.created_at),
                    })
                    .collect(),
            })
        })
        .collect())
}

/// The last `keep` lines of the diff hunk a comment was written on, under a
/// header that numbers them as the whole hunk did. GitHub keeps the hunk
/// from its top down to the comment's line, which can be a screen or two; a
/// thread shows the lines it is about. Empty when `hunk` is no hunk.
fn hunk_tail(hunk: &str, keep: usize) -> String {
    let mut lines = hunk.lines();
    let Some((mut old, mut new)) = lines.next().and_then(hunk_start) else {
        return String::new();
    };
    // "\ No newline at end of file" is about the line over it, not a line.
    let body: Vec<&str> = lines.filter(|line| !line.starts_with('\\')).collect();
    let (skipped, kept) = body.split_at(body.len().saturating_sub(keep));
    for line in skipped {
        match line.as_bytes().first() {
            Some(b'-') => old += 1,
            Some(b'+') => new += 1,
            _ => {
                old += 1;
                new += 1;
            }
        }
    }
    let olds = kept.iter().filter(|line| !line.starts_with('+')).count();
    let news = kept.iter().filter(|line| !line.starts_with('-')).count();
    let mut tail = format!("@@ -{old},{olds} +{new},{news} @@");
    for line in kept {
        tail.push('\n');
        tail.push_str(line);
    }
    tail
}

/// Where a hunk starts in the old file and in the new, from its header:
/// `@@ -141,8 +141,9 @@`.
fn hunk_start(header: &str) -> Option<(u32, u32)> {
    let rest = header.strip_prefix("@@ -")?;
    let (old, rest) = rest.split_once(' ')?;
    let new = rest.strip_prefix('+')?.split(' ').next()?;
    let first = |range: &str| range.split(',').next()?.parse::<u32>().ok();
    Some((first(old)?, first(new)?))
}
