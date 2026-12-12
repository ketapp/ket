//! What a phone asks of a worktree's pull request: opening it, merging,
//! updating, readying and reopening it, its failed checks and its review
//! comments given to the agent — those of one no worktree has too — a
//! review of the diff sent, and its page on GitHub read.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};

use ket_remote::proto::{self, envelope::Payload};

use super::places::{Place, Places};
use super::requests::{FixAsk, Fixes, envelope, error};
use super::session::Phone;
use super::{Event, lock};
use crate::github::{MergeMethod, PullRequestStatus};
use crate::host::server::{Handed, Host};
use crate::id::{ProjectId, WorktreeId};

/// The most comments one review sends, and the most text in them all: a
/// message typed into an agent, not a file transfer.
const MAX_REVIEW_COMMENTS: usize = 50;
const MAX_REVIEW_BYTES: usize = 64 * 1024;

/// The most a phone's pull request title and description carry, in bytes:
/// a bound on one request, not GitHub's own limits, which `gh` reports.
const MAX_PULL_REQUEST_TITLE: usize = 1024;
const MAX_PULL_REQUEST_BODY: usize = 64 * 1024;

/// Every Fix checks with agent phones have asked for, by the device and the
/// idempotency key each was asked under: going, with who is waiting for its
/// answer, or that answer. Kept here rather than with a session, which a
/// phone that loses its connection while it waits does not come back to:
/// asking again under the same key, it is told how its fix went rather than
/// giving the agent the message twice.
static FIXES: Mutex<Fixes> = Mutex::new(Fixes {
    asks: BTreeMap::new(),
    going: BTreeSet::new(),
    finished: VecDeque::new(),
});

/// Every review phones have asked to send, kept the same way as [`FIXES`]:
/// a phone whose connection dropped while the window was sending it asks
/// again under the same key, and is told how it went rather than giving
/// the agent the review twice.
static REVIEWS: Mutex<Fixes> = Mutex::new(Fixes {
    asks: BTreeMap::new(),
    going: BTreeSet::new(),
    finished: VecDeque::new(),
});

/// Address comments with agent, kept the same way as [`FIXES`].
static COMMENTS: Mutex<Fixes> = Mutex::new(Fixes {
    asks: BTreeMap::new(),
    going: BTreeSet::new(),
    finished: VecDeque::new(),
});

/// Every pull request phones have asked to open, kept the same way as
/// [`FIXES`]: a phone whose connection dropped during the push asks again
/// under the same key, and is told how it went rather than pushing twice.
static PULLS: Mutex<Fixes> = Mutex::new(Fixes {
    asks: BTreeMap::new(),
    going: BTreeSet::new(),
    finished: VecDeque::new(),
});

/// Merge, update, ready and reopen, kept the same way as [`PULLS`].
static PR_ACTIONS: Mutex<Fixes> = Mutex::new(Fixes {
    asks: BTreeMap::new(),
    going: BTreeSet::new(),
    finished: VecDeque::new(),
});

pub(super) fn fix_checks_from_phone(
    host: &Arc<Host>,
    phone: &Phone<'_>,
    request: &proto::Envelope,
    feed: &mpsc::Sender<Event>,
    id: u64,
    fix: &proto::FixChecks,
) -> Option<proto::Envelope> {
    let ask: FixAsk = (phone.device.clone(), request.idempotency_key.clone());
    if lock(&FIXES).again(&ask, id, feed) {
        return None;
    }
    let places = phone.phones.places();
    let open = host.pull_request(&fix.worktree_id);
    let (place, open) = match (places.get(&fix.worktree_id), open) {
        (None, _) => {
            return Some(error(
                id,
                proto::ErrorCode::NotFound,
                "no such worktree on this desktop",
            ));
        }
        (Some(_), None) => {
            return Some(error(
                id,
                proto::ErrorCode::NotFound,
                "ket on your Mac has not found a pull request for this worktree",
            ));
        }
        (Some(place), Some(open)) => (place, open),
    };
    if open.failed().next().is_none() {
        return Some(error(
            id,
            proto::ErrorCode::Unspecified,
            "none of this pull request's checks have failed",
        ));
    }
    // Checked first, so as not to read logs nobody can be given.
    if !host.has_window() {
        return Some(no_window_to_fix(id));
    }
    {
        let mut fixes = lock(&FIXES);
        // Asked again while the above was looked at.
        if fixes.again(&ask, id, feed) {
            return None;
        }
        if !fixes.start(ask.clone(), &fix.worktree_id, id, feed) {
            return Some(error(
                id,
                proto::ErrorCode::Unspecified,
                "ket is already giving this pull request's failed checks to the agent",
            ));
        }
    }
    // Reading the logs takes `gh` a few seconds a job, and starting
    // an agent longer, which this session's terminals do not wait
    // for; the phone does. The answer goes to whoever is waiting for
    // it when it comes — see `FIXES`.
    let project = ProjectId::new(place.project.clone());
    let worktree = fix.worktree_id.clone();
    let host = Arc::clone(host);
    let fixing = ask.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-fix-checks".into())
        .spawn(move || {
            let answer = fix_checks(&host, &project, worktree.clone(), &open);
            lock(&FIXES).finish(fixing, &worktree, answer);
        });
    match spawned {
        Ok(_) => None,
        Err(why) => {
            lock(&FIXES).forget(&ask, &fix.worktree_id);
            Some(error(
                id,
                proto::ErrorCode::Unspecified,
                &format!("could not start reading the checks: {why}"),
            ))
        }
    }
}

/// Written into one message by a window, as the desktop's own Send to
/// agent does, with the same refusals. A window takes it within a
/// quarter of a second, but one that is busy is waited for longer,
/// off this thread — see `Host::send_review` — and the answer goes to
/// whoever is waiting for it then: see `REVIEWS`.
pub(super) fn review_from_phone(
    host: &Arc<Host>,
    phone: &Phone<'_>,
    request: &proto::Envelope,
    feed: &mpsc::Sender<Event>,
    id: u64,
    review: &proto::SendReview,
) -> Option<proto::Envelope> {
    let ask: FixAsk = (phone.device.clone(), request.idempotency_key.clone());
    if lock(&REVIEWS).again(&ask, id, feed) {
        return None;
    }
    let places = phone.phones.places();
    let Some(place) = places.get(&review.worktree_id) else {
        return Some(error(
            id,
            proto::ErrorCode::NotFound,
            "no such worktree on this desktop",
        ));
    };
    if let Err(why) = review_fits(&review.comments) {
        return Some(error(id, proto::ErrorCode::Unspecified, &why));
    }
    if !host.has_window() {
        return Some(error(
            id,
            proto::ErrorCode::NotFound,
            "open ket on your Mac to send a review from here",
        ));
    }
    {
        let mut reviews = lock(&REVIEWS);
        if reviews.again(&ask, id, feed) {
            return None;
        }
        if !reviews.start(ask.clone(), &review.worktree_id, id, feed) {
            return Some(error(
                id,
                proto::ErrorCode::Unspecified,
                "a review is already on its way to this worktree's agent",
            ));
        }
    }
    let worktree = review.worktree_id.clone();
    let base = place.base.clone();
    let comments = review
        .comments
        .iter()
        .map(|comment| crate::host::wire::PhoneReviewComment {
            rel: comment.path.clone(),
            lines: comment.lines.clone(),
            text: comment.text.clone(),
            comment: comment.comment.trim().to_owned(),
        })
        .collect();
    let host = Arc::clone(host);
    let sending = ask.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-send-review".into())
        .spawn(move || {
            let answer = match host.send_review(worktree.clone(), base, comments) {
                Ok(()) => Payload::Ack(proto::Ack {}),
                Err(message) => Payload::Error(proto::Error {
                    code: proto::ErrorCode::Unspecified as i32,
                    message,
                }),
            };
            lock(&REVIEWS).finish(sending, &worktree, answer);
        });
    match spawned {
        Ok(_) => None,
        Err(why) => {
            lock(&REVIEWS).forget(&ask, &review.worktree_id);
            Some(error(
                id,
                proto::ErrorCode::Unspecified,
                &format!("could not start sending the review: {why}"),
            ))
        }
    }
}

pub(super) fn address_comments_from_phone(
    host: &Arc<Host>,
    phone: &Phone<'_>,
    request: &proto::Envelope,
    feed: &mpsc::Sender<Event>,
    id: u64,
    worktree: &str,
) -> Option<proto::Envelope> {
    let ask: FixAsk = (phone.device.clone(), request.idempotency_key.clone());
    if lock(&COMMENTS).again(&ask, id, feed) {
        return None;
    }
    let places = phone.phones.places();
    let (place, status) = match pr_place(&places, host, worktree) {
        Ok(found) => found,
        Err((code, why)) => return Some(error(id, code, why)),
    };
    if !status.can_address_comments() {
        return Some(error(
            id,
            proto::ErrorCode::Unspecified,
            "this pull request has no review comments to address",
        ));
    }
    if !host.has_window() {
        return Some(error(
            id,
            proto::ErrorCode::NotFound,
            "open ket on your Mac to address comments from here",
        ));
    }
    {
        let mut comments = lock(&COMMENTS);
        if comments.again(&ask, id, feed) {
            return None;
        }
        if !comments.start(ask.clone(), worktree, id, feed) {
            return Some(error(
                id,
                proto::ErrorCode::Unspecified,
                "ket is already giving this pull request's comments to the agent",
            ));
        }
    }
    let project = ProjectId::new(place.project.clone());
    let owned = worktree.to_owned();
    let host = Arc::clone(host);
    let running = ask.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-address-comments".into())
        .spawn(move || {
            let answer = address_comments(&host, &project, owned.clone(), &status);
            lock(&COMMENTS).finish(running, &owned, answer);
        });
    match spawned {
        Ok(_) => None,
        Err(why) => {
            lock(&COMMENTS).forget(&ask, worktree);
            Some(error(
                id,
                proto::ErrorCode::Unspecified,
                &format!("could not start reading the comments: {why}"),
            ))
        }
    }
}

/// A phone's Fix checks with agent, off the session's thread: reads what
/// `open`'s failed checks printed, as the desktop's own menu item does, and
/// hands the message to a window to type into `worktree`'s agent. The
/// answer says how that went, so a phone is not told its fix is on the way
/// when the logs could not be read or the agent would not start.
fn fix_checks(
    host: &Host,
    project: &ProjectId,
    worktree: String,
    open: &PullRequestStatus,
) -> Payload {
    let failed = |message: String| {
        Payload::Error(proto::Error {
            code: proto::ErrorCode::Unspecified as i32,
            message,
        })
    };
    let handed = crate::checks::checkout(project).and_then(|at| {
        let logs = crate::checks::logs_dir()?;
        crate::checks::hand_over(&at, &WorktreeId::new(worktree.as_str()), open, &logs)
    });
    let prompt = match handed {
        Ok(prompt) => prompt,
        Err(why) => {
            tracing::warn!(%why, "could not read failed checks for a phone");
            return failed(format!(
                "could not read #{}'s failed checks: {why}",
                open.number
            ));
        }
    };
    match host.fix_checks(worktree, prompt) {
        Handed::Given => Payload::ChecksHandedOver(proto::ChecksHandedOver { starting: false }),
        Handed::Starting => Payload::ChecksHandedOver(proto::ChecksHandedOver { starting: true }),
        Handed::Failed(why) => failed(why),
    }
}

fn pr_place<'a>(
    places: &'a super::places::Places,
    host: &Host,
    worktree: &str,
) -> std::result::Result<
    (&'a super::places::Place, PullRequestStatus),
    (proto::ErrorCode, &'static str),
> {
    match places.get(worktree) {
        None => Err((
            proto::ErrorCode::NotFound,
            "no such worktree on this desktop",
        )),
        Some(place) if place.base.is_none() => Err((
            proto::ErrorCode::Unspecified,
            "the repository's own checkout has no pull request of its own",
        )),
        Some(_) => match host.pull_request(worktree) {
            None => Err((
                proto::ErrorCode::NotFound,
                "ket on your Mac has not found a pull request for this worktree",
            )),
            Some(status) => Ok((places.get(worktree).expect("still there"), status)),
        },
    }
}

fn address_comments(
    host: &Host,
    project: &ProjectId,
    worktree: String,
    status: &PullRequestStatus,
) -> Payload {
    let failed = |message: String| {
        Payload::Error(proto::Error {
            code: proto::ErrorCode::Unspecified as i32,
            message,
        })
    };
    let handed = crate::checks::checkout(project).and_then(|at| {
        crate::address_comments::hand_over(&at, &WorktreeId::new(worktree.as_str()), status)
    });
    let prompt = match handed {
        Ok(prompt) => prompt,
        Err(why) => {
            tracing::warn!(%why, "could not read review comments for a phone");
            return failed(format!(
                "could not read #{}'s review comments: {why}",
                status.number
            ));
        }
    };
    match host.fix_checks(worktree, prompt) {
        Handed::Given => Payload::CommentsHandedOver(proto::CommentsHandedOver { starting: false }),
        Handed::Starting => {
            Payload::CommentsHandedOver(proto::CommentsHandedOver { starting: true })
        }
        Handed::Failed(why) => failed(why),
    }
}

/// Since 1.48: Address comments with agent for pull request `number` of a
/// project, named by number with no worktree here to speak for it. Kept in
/// [`COMMENTS`] beside a worktree's, by the project and the number.
pub(super) fn address_pull_request_from_phone(
    host: &Arc<Host>,
    phone: &Phone<'_>,
    request: &proto::Envelope,
    feed: &mpsc::Sender<Event>,
    id: u64,
    named: &proto::AddressPullRequestComments,
) -> Option<proto::Envelope> {
    let ask: FixAsk = (phone.device.clone(), request.idempotency_key.clone());
    if lock(&COMMENTS).again(&ask, id, feed) {
        return None;
    }
    if named.project_id.is_empty() || named.number == 0 {
        return Some(error(
            id,
            proto::ErrorCode::Unspecified,
            "name a project and a pull request number",
        ));
    }
    let places = phone.phones.places();
    if !places
        .projects
        .iter()
        .any(|project| project.id == named.project_id)
    {
        return Some(error(
            id,
            proto::ErrorCode::NotFound,
            "no such project on this desktop",
        ));
    }
    if !host.has_window() {
        return Some(error(
            id,
            proto::ErrorCode::NotFound,
            "open ket on your Mac to address comments from here",
        ));
    }
    let going = format!("{}#{}", named.project_id, named.number);
    {
        let mut comments = lock(&COMMENTS);
        if comments.again(&ask, id, feed) {
            return None;
        }
        if !comments.start(ask.clone(), &going, id, feed) {
            return Some(error(
                id,
                proto::ErrorCode::Unspecified,
                "ket is already giving this pull request's comments to the agent",
            ));
        }
    }
    // The project's worktrees, by the branch each has checked out. Not the
    // repository's own checkout, which has no pull request to push with
    // `ket pr`: one on its branch is refused as checked out elsewhere.
    let worktrees: Vec<(String, String)> = places
        .worktrees
        .iter()
        .filter(|place| place.project == named.project_id && place.base.is_some())
        .map(|place| (place.branch.clone(), place.id.clone()))
        .collect();
    let project = ProjectId::new(named.project_id.as_str());
    let number = named.number;
    let host = Arc::clone(host);
    let running = ask.clone();
    let doing = going.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-address-pull-request".into())
        .spawn(move || {
            let answer = address_pull_request(&host, &project, number, &worktrees);
            lock(&COMMENTS).finish(running, &doing, answer);
        });
    match spawned {
        Ok(_) => None,
        Err(why) => {
            lock(&COMMENTS).forget(&ask, &going);
            Some(error(
                id,
                proto::ErrorCode::Unspecified,
                &format!("could not start reading the comments: {why}"),
            ))
        }
    }
}

/// A phone's Address comments with agent for a pull request by number, off
/// the session's thread: read from GitHub, then handed to the agent of the
/// project's worktree on its branch, found in `worktrees` by branch, or of
/// one a window makes on that branch once it is fetched. The answer names
/// the worktree.
fn address_pull_request(
    host: &Host,
    project: &ProjectId,
    number: u64,
    worktrees: &[(String, String)],
) -> Payload {
    let failed = |message: String| {
        Payload::Error(proto::Error {
            code: proto::ErrorCode::Unspecified as i32,
            message,
        })
    };
    let read = crate::checks::checkout(project)
        .and_then(|at| crate::github::pull_request_page(&at, number).map(|page| (at, page)));
    let (at, status) = match read {
        Ok((at, page)) => match page.status {
            Some(status) => (at, status),
            // Only a fork's is not read that way: see `PullRequestPage::status`.
            None => {
                return failed(
                    "this pull request is from a fork, so its branch isn't in origin".to_owned(),
                );
            }
        },
        Err(why) => return failed(why.to_string()),
    };
    if !status.can_address_comments() {
        return failed("this pull request has no review comments to address".to_owned());
    }
    let had = worktrees
        .iter()
        .find(|(branch, _)| *branch == status.branch)
        .map(|(_, worktree)| worktree.clone());
    if had.is_none()
        && let Err(why) = crate::address_comments::fetch_head(&at.root, &status.branch)
    {
        return failed(why.to_string());
    }
    let worktree = had.clone().unwrap_or_else(|| {
        crate::worktree::id_for(project, &status.branch)
            .as_str()
            .to_owned()
    });
    let handed = crate::address_comments::hand_over_pull_request(
        &at,
        &WorktreeId::new(worktree.as_str()),
        &status,
    );
    let prompt = match handed {
        Ok(prompt) => prompt,
        Err(why) => {
            tracing::warn!(%why, "could not read review comments for a phone");
            return failed(format!("could not read #{number}'s review comments: {why}"));
        }
    };
    let handed = match had {
        Some(_) => host.fix_checks(worktree.clone(), prompt),
        None => host.address_pull_request(project.as_str().to_owned(), status.branch, prompt),
    };
    let starting = match handed {
        Handed::Given => false,
        Handed::Starting => true,
        Handed::Failed(why) => return failed(why),
    };
    Payload::PullRequestCommentsHandedOver(proto::PullRequestCommentsHandedOver {
        worktree_id: worktree,
        starting,
    })
}

/// Whether a phone's review is one to send: some comments, each saying
/// something, and not more of them than [`MAX_REVIEW_COMMENTS`] or
/// [`MAX_REVIEW_BYTES`] allow. Why not, when it is not.
fn review_fits(comments: &[proto::ReviewComment]) -> std::result::Result<(), String> {
    if comments.is_empty() {
        return Err("write a comment on the diff first".to_owned());
    }
    if comments.len() > MAX_REVIEW_COMMENTS {
        return Err(format!(
            "a review sends at most {MAX_REVIEW_COMMENTS} comments at a time"
        ));
    }
    if comments
        .iter()
        .any(|comment| comment.comment.trim().is_empty())
    {
        return Err("write what should change in every comment first".to_owned());
    }
    let bytes: usize = comments
        .iter()
        .map(|comment| {
            comment.path.len() + comment.lines.len() + comment.text.len() + comment.comment.len()
        })
        .sum();
    if bytes > MAX_REVIEW_BYTES {
        return Err("the review is too long to send at once; send fewer comments".to_owned());
    }
    Ok(())
}

fn no_window_to_fix(id: u64) -> proto::Envelope {
    error(
        id,
        proto::ErrorCode::NotFound,
        "open ket on your Mac to fix checks from here",
    )
}

pub(super) fn draft_from_phone(
    phone: &Phone<'_>,
    id: u64,
    ask: &proto::GetPullRequestDraft,
) -> Option<proto::Envelope> {
    let places = phone.phones.places();
    let place = match pull_request_place(&places, &ask.worktree_id) {
        Ok(place) => place,
        Err((code, why)) => return Some(error(id, code, why)),
    };
    // The note the branch was started from names it best; a backlog
    // that will not load leaves the branch to name it.
    let notes = crate::backlog::Backlog::load(&ProjectId::new(place.project.clone()))
        .map(|backlog| backlog.notes)
        .unwrap_or_default();
    let drafted = crate::workspace::Workspace::open().and_then(|workspace| {
        workspace.pull_request_draft(&WorktreeId::new(ask.worktree_id.as_str()), &notes)
    });
    Some(match drafted {
        Ok(draft) => envelope(
            id,
            Payload::PullRequestDraft(proto::PullRequestDraft {
                worktree_id: ask.worktree_id.clone(),
                branch: draft.branch,
                base: draft.base,
                remote: draft.remote.unwrap_or_default(),
                title: draft.title,
                body: draft.body,
                changes: u32::try_from(draft.changes).unwrap_or(u32::MAX),
                existing_number: draft.existing.as_ref().map_or(0, |link| link.number),
                existing_url: draft.existing.map(|link| link.url).unwrap_or_default(),
            }),
        ),
        Err(why) => error(id, proto::ErrorCode::Unspecified, &why.to_string()),
    })
}

pub(super) fn open_pull_request_from_phone(
    host: &Arc<Host>,
    phone: &Phone<'_>,
    request: &proto::Envelope,
    feed: &mpsc::Sender<Event>,
    id: u64,
    open: &proto::OpenPullRequest,
) -> Option<proto::Envelope> {
    let ask: FixAsk = (phone.device.clone(), request.idempotency_key.clone());
    if lock(&PULLS).again(&ask, id, feed) {
        return None;
    }
    let places = phone.phones.places();
    if let Err((code, why)) = pull_request_place(&places, &open.worktree_id) {
        return Some(error(id, code, why));
    }
    let title = open.title.trim();
    if title.is_empty() {
        return Some(error(
            id,
            proto::ErrorCode::Unspecified,
            "a pull request needs a title",
        ));
    }
    if title.len() > MAX_PULL_REQUEST_TITLE || open.body.len() > MAX_PULL_REQUEST_BODY {
        return Some(error(
            id,
            proto::ErrorCode::Unspecified,
            "that title or description is too long to send",
        ));
    }
    {
        let mut pulls = lock(&PULLS);
        // Asked again while the above was looked at.
        if pulls.again(&ask, id, feed) {
            return None;
        }
        if !pulls.start(ask.clone(), &open.worktree_id, id, feed) {
            return Some(error(
                id,
                proto::ErrorCode::Unspecified,
                "this worktree's branch is already being pushed",
            ));
        }
    }
    // Committing runs the repository's hooks and pushing talks to
    // the remote, which this session's terminals do not wait for;
    // the phone does. The answer goes to whoever is waiting for it
    // when it comes — see `PULLS`.
    let worktree = open.worktree_id.clone();
    let options = crate::workspace::PullRequestOptions {
        title: title.to_owned(),
        body: open.body.clone(),
        draft: open.draft,
    };
    let host = Arc::clone(host);
    let opening = ask.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-open-pull-request".into())
        .spawn(move || {
            let answer = open_pull_request(&host, &worktree, &options);
            lock(&PULLS).finish(opening, &worktree, answer);
        });
    match spawned {
        Ok(_) => None,
        Err(why) => {
            lock(&PULLS).forget(&ask, &open.worktree_id);
            Some(error(
                id,
                proto::ErrorCode::Unspecified,
                &format!("could not start pushing: {why}"),
            ))
        }
    }
}

/// The worktree a phone's pull request is for, or why there is none to
/// open: no worktree by that id, or a repository's own checkout, which has
/// no branch of its own to open one from.
fn pull_request_place<'a>(
    places: &'a Places,
    worktree: &str,
) -> std::result::Result<&'a Place, (proto::ErrorCode, &'static str)> {
    match places.get(worktree) {
        None => Err((
            proto::ErrorCode::NotFound,
            "no such worktree on this desktop",
        )),
        Some(place) if place.base.is_none() => Err((
            proto::ErrorCode::Unspecified,
            "the repository's own checkout has no branch of its own to open a pull request from",
        )),
        Some(place) => Ok(place),
    }
}

/// A phone's pull request, off the session's thread: ket's own commit,
/// push and pull request, as the desktop's Pull request… runs them, with no
/// window needed. One opened is put among the pull requests phones are
/// shown at once, rather than when a window next reads GitHub.
fn open_pull_request(
    host: &Host,
    worktree: &str,
    options: &crate::workspace::PullRequestOptions,
) -> Payload {
    let opened = crate::workspace::Workspace::open()
        .and_then(|workspace| workspace.open_pull_request(&WorktreeId::new(worktree), options));
    let report = match opened {
        Ok(report) => report,
        Err(why) => {
            tracing::info!(worktree, %why, "a phone's pull request was refused");
            return Payload::Error(proto::Error {
                code: proto::ErrorCode::Unspecified as i32,
                message: why.to_string(),
            });
        }
    };
    host.remember_pull_request(
        worktree,
        PullRequestStatus {
            number: report.pull_request.number,
            url: report.pull_request.url.clone(),
            branch: report.branch.clone(),
            // One already open may be a draft or not; the window's next read
            // says which.
            draft: options.draft && !report.existed,
            review: crate::github::Review::None,
            checks: Vec::new(),
            state: crate::github::PullRequestState::Open,
            base: report.base.clone(),
            behind: false,
            unresolved_comments: 0,
            merge_methods: crate::github::MergeMethods::default(),
        },
    );
    Payload::PullRequestOpened(proto::PullRequestOpened {
        number: report.pull_request.number,
        url: report.pull_request.url,
        branch: report.branch,
        base: report.base,
        remote: report.remote,
        existed: report.existed,
        committed: report
            .committed
            .map_or(0, |commit| u32::try_from(commit.files).unwrap_or(u32::MAX)),
    })
}

#[derive(Clone)]
pub(super) enum PrAction {
    Merge(i32),
    Update,
    Ready,
    Reopen,
    /// Since 1.47: a review, by its verdict, saying what the text does.
    Review(crate::github::Verdict, String),
}

/// Which pull request a phone's action names: a worktree's own, or since
/// 1.45 a project's by `number`, with `worktree` empty — since 1.46 in
/// `repo`, another of its owner's, when that is not empty.
pub(super) struct PrNamed<'a> {
    pub(super) worktree: &'a str,
    pub(super) project: &'a str,
    pub(super) number: u64,
    pub(super) repo: &'a str,
}

pub(super) fn start_pr_action(
    host: &Arc<Host>,
    phone: &Phone<'_>,
    request: &proto::Envelope,
    feed: &mpsc::Sender<Event>,
    id: u64,
    named: &PrNamed<'_>,
    action: PrAction,
) -> Option<proto::Envelope> {
    let ask: FixAsk = (phone.device.clone(), request.idempotency_key.clone());
    if lock(&PR_ACTIONS).again(&ask, id, feed) {
        return None;
    }
    let places = phone.phones.places();
    let repo = match super::pull_lists::named_repo(named.repo) {
        Ok(repo) => repo,
        Err(why) => return Some(error(id, proto::ErrorCode::Unspecified, why)),
    };
    // One named by number that a worktree has as its own is acted on as that
    // worktree's: by what the window knows of it, and the window told what
    // came of it. One in another repository is no worktree's.
    let owner = if named.worktree.is_empty() {
        if named.project.is_empty() || named.number == 0 {
            return Some(error(
                id,
                proto::ErrorCode::Unspecified,
                "name a worktree, or a project and a pull request number",
            ));
        }
        if repo.is_some() {
            None
        } else {
            places
                .worktrees
                .iter()
                .filter(|place| place.base.is_some() && place.project == named.project)
                .find(|place| {
                    host.pull_request(&place.id)
                        .is_some_and(|status| status.number == named.number)
                })
                .map(|place| place.id.clone())
        }
    } else {
        Some(named.worktree.to_owned())
    };
    // Which is changing, for refusing a second ask meanwhile: the worktree,
    // or the project's pull request by number.
    let (project, worktree, status, going) = match owner {
        Some(worktree) => {
            let (place, status) = match pr_place(&places, host, &worktree) {
                Ok(found) => found,
                Err((code, why)) => return Some(error(id, code, why)),
            };
            if let Err(why) = action.allowed_for(&status) {
                return Some(error(id, proto::ErrorCode::Unspecified, why));
            }
            let project = ProjectId::new(place.project.clone());
            (project, Some(worktree.clone()), Some(status), worktree)
        }
        // Where it stands is asked of GitHub first, off the session's thread.
        None => (
            ProjectId::new(named.project),
            None,
            None,
            format!(
                "{}#{}{}",
                named.project,
                named.number,
                repo.as_deref()
                    .map(|repo| format!(" {repo}"))
                    .unwrap_or_default()
            ),
        ),
    };
    {
        let mut actions = lock(&PR_ACTIONS);
        if actions.again(&ask, id, feed) {
            return None;
        }
        if !actions.start(ask.clone(), &going, id, feed) {
            return Some(error(
                id,
                proto::ErrorCode::Unspecified,
                "ket is already changing this pull request",
            ));
        }
    }
    let number = named.number;
    let host = Arc::clone(host);
    let running = ask.clone();
    let doing = going.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-pr-action".into())
        .spawn(move || {
            let answer = run_pr_action(
                &host,
                &project,
                worktree.as_deref(),
                (number, repo),
                status,
                action,
            );
            lock(&PR_ACTIONS).finish(running, &doing, answer);
        });
    match spawned {
        Ok(_) => None,
        Err(why) => {
            lock(&PR_ACTIONS).forget(&ask, &going);
            Some(error(
                id,
                proto::ErrorCode::Unspecified,
                &format!("could not start: {why}"),
            ))
        }
    }
}

impl PrAction {
    fn allowed_for(&self, status: &PullRequestStatus) -> std::result::Result<(), &'static str> {
        match self {
            Self::Merge(_) if !status.can_merge() => Err("this pull request cannot be merged yet"),
            Self::Update if !status.can_update() => {
                Err("this pull request's branch is not behind its base")
            }
            Self::Ready if !status.can_ready() => Err("this pull request is not a draft"),
            Self::Reopen if !status.can_reopen() => Err("this pull request is not closed"),
            _ => Ok(()),
        }
    }
}

/// Does `action` to the pull request: `worktree`'s, as `status` has it, or
/// with no worktree pull request `number` of `project` — of `repo`, another
/// of its owner's, when one is named — read from GitHub first.
fn run_pr_action(
    host: &Arc<Host>,
    project: &ProjectId,
    worktree: Option<&str>,
    (number, repo): (u64, Option<String>),
    status: Option<PullRequestStatus>,
    action: PrAction,
) -> Payload {
    let failed = |message: String| {
        Payload::Error(proto::Error {
            code: proto::ErrorCode::Unspecified as i32,
            message,
        })
    };
    let at = match crate::checks::checkout(project) {
        Ok(at) => at.in_repo(repo),
        Err(why) => return failed(why.to_string()),
    };
    let status = match status {
        Some(status) => status,
        None => {
            let mut status = match crate::github::pull_request(&at, number) {
                Ok(status) => status,
                Err(why) => return failed(why.to_string()),
            };
            if let Err(why) = action.allowed_for(&status) {
                return failed(why.to_owned());
            }
            status.merge_methods = crate::github::merge_methods_kept(&at, false);
            status
        }
    };
    let method = match &action {
        PrAction::Merge(raw) => match pick_merge_method(*raw, status.merge_methods) {
            Ok(method) => Some(method),
            Err(why) => return failed(why.to_owned()),
        },
        _ => None,
    };
    let ran = match &action {
        PrAction::Merge(_) => {
            crate::github::merge_pull_request(&at, status.number, method.expect("picked"))
        }
        PrAction::Update => crate::github::update_branch(&at, status.number),
        PrAction::Ready => crate::github::mark_ready(&at, status.number),
        PrAction::Reopen => crate::github::reopen_pull_request(&at, status.number),
        PrAction::Review(verdict, body) => {
            crate::github::review_pull_request(&at, status.number, *verdict, body)
        }
    };
    if let Err(why) = ran {
        tracing::info!(?worktree, number = status.number, %why, "a phone's pull request action was refused");
        return failed(why.to_string());
    }
    // Answered as the action leaves it, not after GitHub is read again: that
    // read takes half a second, and follows off this thread, replacing what
    // this guessed with where the pull request stands.
    let mut next = status.clone();
    match &action {
        PrAction::Merge(_) => next.state = crate::github::PullRequestState::Merged,
        PrAction::Ready => next.draft = false,
        PrAction::Reopen => next.state = crate::github::PullRequestState::Open,
        PrAction::Update => next.behind = false,
        PrAction::Review(..) => {}
    }
    super::pull_lists::forget_lists(project.as_str());
    super::pull_lists::saw_state(
        project.as_str(),
        at.repo.as_deref(),
        next.number,
        next.state,
        crate::now_ms(),
    );
    if let Some(worktree) = worktree {
        host.replace_pull_request(worktree, next.clone());
    }
    reread_after_action(host, project, worktree, &at, &status);
    match action {
        PrAction::Merge(_) => Payload::PullRequestMerged(proto::PullRequestMerged {
            number: next.number,
            url: next.url,
            method: match method.expect("picked") {
                MergeMethod::Merge => proto::PullRequestMergeMethod::MergeCommit as i32,
                MergeMethod::Squash => proto::PullRequestMergeMethod::Squash as i32,
                MergeMethod::Rebase => proto::PullRequestMergeMethod::Rebase as i32,
            },
        }),
        PrAction::Update => Payload::PullRequestUpdated(proto::PullRequestUpdated {
            number: next.number,
        }),
        PrAction::Ready => Payload::PullRequestReadied(proto::PullRequestReadied {
            number: next.number,
        }),
        PrAction::Reopen => Payload::PullRequestReopened(proto::PullRequestReopened {
            number: next.number,
        }),
        PrAction::Review(..) => Payload::PullRequestReviewed(proto::PullRequestReviewed {
            number: next.number,
        }),
    }
}

/// Reads the pull request `status` is, just acted on, again from GitHub,
/// off the caller's thread: where it stands now replaces what the action
/// was taken to leave, `worktree`'s and the lists' merged or closed mark.
/// One that cannot be read keeps what was taken.
fn reread_after_action(
    host: &Arc<Host>,
    project: &ProjectId,
    worktree: Option<&str>,
    at: &crate::github::Checkout,
    status: &PullRequestStatus,
) {
    let host = Arc::clone(host);
    let project = project.as_str().to_owned();
    let worktree = worktree.map(str::to_owned);
    let at = at.clone();
    let (number, methods) = (status.number, status.merge_methods);
    let spawned = std::thread::Builder::new()
        .name("ket-host-pr-reread".into())
        .spawn(move || {
            let Ok(mut now) = crate::github::pull_request(&at, number) else {
                return;
            };
            now.merge_methods = methods;
            super::pull_lists::saw_state(
                &project,
                at.repo.as_deref(),
                now.number,
                now.state,
                crate::now_ms(),
            );
            if let Some(worktree) = worktree {
                host.replace_pull_request(&worktree, now);
            }
        });
    if let Err(why) = spawned {
        tracing::info!(%why, "could not read a pull request again after a phone's action");
    }
}

fn pick_merge_method(
    raw: i32,
    allowed: crate::github::MergeMethods,
) -> std::result::Result<MergeMethod, &'static str> {
    let method = match proto::PullRequestMergeMethod::try_from(raw) {
        Ok(proto::PullRequestMergeMethod::Unspecified) | Err(_) => allowed
            .default_method()
            .ok_or("this repository allows no merge methods")?,
        Ok(proto::PullRequestMergeMethod::MergeCommit) => MergeMethod::Merge,
        Ok(proto::PullRequestMergeMethod::Squash) => MergeMethod::Squash,
        Ok(proto::PullRequestMergeMethod::Rebase) => MergeMethod::Rebase,
    };
    if allowed.allows(method) {
        Ok(method)
    } else {
        Err("that merge method is not allowed on this repository")
    }
}

/// A phone reading a pull request as its page on GitHub has it: its
/// worktree's, or since 1.44 a project's by number, which needs no
/// worktree. GitHub is asked off the session's thread, which this phone's
/// terminals do not wait for; the answer goes down the session when it
/// comes. A read: asked again, it is read again.
pub(super) fn page_from_phone(
    host: &Arc<Host>,
    phone: &Phone<'_>,
    feed: &mpsc::Sender<Event>,
    id: u64,
    ask: &proto::GetPullRequest,
) -> Option<proto::Envelope> {
    let repo = match super::pull_lists::named_repo(&ask.repo) {
        Ok(repo) => repo,
        Err(why) => return Some(error(id, proto::ErrorCode::Unspecified, why)),
    };
    let (project, number) = if ask.worktree_id.is_empty() {
        if ask.project_id.is_empty() || ask.number == 0 {
            return Some(error(
                id,
                proto::ErrorCode::Unspecified,
                "name a worktree, or a project and a pull request number",
            ));
        }
        (ProjectId::new(ask.project_id.as_str()), ask.number)
    } else {
        let places = phone.phones.places();
        match pr_place(&places, host, &ask.worktree_id) {
            Ok((place, status)) => (ProjectId::new(place.project.clone()), status.number),
            Err((code, why)) => return Some(error(id, code, why)),
        }
    };
    let worktree = ask.worktree_id.clone();
    let feed = feed.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-read-pull-request".into())
        .spawn(move || {
            let answer = read_page(&project, worktree, number, repo);
            // A phone that has gone meanwhile has nobody to tell.
            let _ = feed.send(Event::Send(Box::new(envelope(id, answer))));
        });
    match spawned {
        Ok(_) => None,
        Err(why) => Some(error(
            id,
            proto::ErrorCode::Unspecified,
            &format!("could not start reading the pull request: {why}"),
        )),
    }
}

/// Pull request `number`'s page — of `repo`, another of the project's
/// owner's, when one is named — read as the project's account, on the
/// phone protocol, or why it could not be read, in `gh`'s words.
fn read_page(project: &ProjectId, worktree: String, number: u64, repo: Option<String>) -> Payload {
    use crate::github::{CheckState, PullRequestState, Remark, Review, Verdict};
    use proto::check_summary::State;
    use proto::pull_request_review::Verdict as Said;
    use proto::pull_request_summary::{Review as Reviewed, State as Shown};

    let read = crate::checks::checkout(project).and_then(|at| {
        let at = at.in_repo(repo);
        crate::github::pull_request_page(&at, number).map(|page| (at, page))
    });
    let (at, page) = match read {
        Ok(read) => read,
        Err(why) => {
            tracing::info!(worktree, %why, "a phone could not read a pull request");
            return Payload::Error(proto::Error {
                code: proto::ErrorCode::Unspecified as i32,
                message: why.to_string(),
            });
        }
    };
    super::pull_lists::saw_state(
        project.as_str(),
        at.repo.as_deref(),
        page.number,
        page.state,
        page.ended_ms,
    );
    let viewer = crate::github::viewer_login(&at, false).unwrap_or_default();
    let worktree_was_named = !worktree.is_empty();
    // One read by number has no worktree's summary beside it on the phone:
    // where it stands goes with it, its merge methods too, to act on it by.
    let summary = if worktree_was_named {
        None
    } else {
        page.status.clone().map(|mut status| {
            status.merge_methods = crate::github::merge_methods_kept(&at, false);
            super::snapshot::pull_request_summary(&status)
        })
    };
    let comment = |said: Remark| proto::PullRequestComment {
        author: said.author,
        body: said.body,
        at_ms: said.at_ms,
    };
    Payload::PullRequestPage(proto::PullRequestPage {
        worktree_id: worktree,
        number: page.number,
        title: page.title,
        body: page.body,
        author: page.author,
        opened_ms: page.opened_ms,
        merged_by: page.merged_by,
        ended_ms: page.ended_ms,
        viewer,
        base: page.base,
        commits: page.commits,
        checks: page
            .checks
            .into_iter()
            .map(|timed| proto::PullRequestCheck {
                name: timed.check.name,
                state: match timed.check.state {
                    CheckState::Passed => State::Passed,
                    CheckState::Failed => State::Failed,
                    CheckState::Pending => State::Pending,
                    CheckState::Skipped => State::Skipped,
                } as i32,
                url: timed.check.url,
                workflow: timed.workflow,
                started_ms: timed.started_ms,
                completed_ms: timed.completed_ms,
            })
            .collect(),
        reviews: page
            .reviews
            .into_iter()
            .map(|review| proto::PullRequestReview {
                id: review.id,
                author: review.author,
                verdict: match review.verdict {
                    Verdict::Commented => Said::Commented,
                    Verdict::Approved => Said::Approved,
                    Verdict::ChangesRequested => Said::ChangesRequested,
                    Verdict::Dismissed => Said::Dismissed,
                } as i32,
                body: review.body,
                at_ms: review.at_ms,
            })
            .collect(),
        comments: page.comments.into_iter().map(comment).collect(),
        threads: page
            .threads
            .into_iter()
            .map(|thread| proto::PullRequestThread {
                review_id: thread.review,
                path: thread.path,
                line: thread.line.unwrap_or(0),
                resolved: thread.resolved,
                outdated: thread.outdated,
                hunk: thread.hunk,
                comments: thread.comments.into_iter().map(comment).collect(),
            })
            .collect(),
        cut: page.cut,
        project_id: if worktree_was_named {
            String::new()
        } else {
            project.as_str().to_owned()
        },
        head: page.head,
        url: page.url,
        draft: page.draft,
        review: match page.review {
            Review::None => Reviewed::Unspecified,
            Review::Approved => Reviewed::Approved,
            Review::ChangesRequested => Reviewed::ChangesRequested,
            Review::Required => Reviewed::Required,
        } as i32,
        state: match page.state {
            PullRequestState::Open => Shown::Open,
            PullRequestState::Closed => Shown::Closed,
            PullRequestState::Merged => Shown::Merged,
        } as i32,
        summary,
    })
}

/// A changed file, on the phone protocol.
pub(super) fn file_change(file: crate::review::FileChange) -> proto::FileChange {
    let (added, removed) = file.lines.unwrap_or_default();
    proto::FileChange {
        path: file.path,
        added,
        removed,
        status: match file.status {
            crate::review::Status::Modified => proto::file_change::Status::Modified,
            crate::review::Status::Added => proto::file_change::Status::Added,
            crate::review::Status::Deleted => proto::file_change::Status::Deleted,
        } as i32,
        binary: file.lines.is_none(),
    }
}
