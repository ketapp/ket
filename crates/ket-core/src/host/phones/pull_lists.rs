//! What a phone reads of projects' pull requests that no worktree need
//! have: the ones open in each project it names (1.44) — since 1.46 with
//! those open in the other repositories its owner has that no project has —
//! and a pull request's diff as GitHub has it. Read when a phone asks, off
//! the session's thread, and never kept in the snapshot: a phone that is not
//! looking costs nothing.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::sync::{Arc, mpsc};
use std::time::{Duration, Instant};

use ket_remote::proto::{self, envelope::Payload};

use super::requests::{envelope, error};
use super::session::Phone;
use super::snapshot::pull_request_summary;
use super::{Event, lock};
use crate::github::{Checkout, ListedPullRequest, NOT_ON_GITHUB, PullRequestState};
use crate::host::server::Host;
use crate::id::ProjectId;

/// How long one project's list is taken as it stands, so phones switching
/// between their filters, or two phones, do not ask GitHub each time.
const LIST_TTL: Duration = Duration::from_secs(30);

/// Most projects one list reads, and how many at once.
const MAX_PROJECTS: usize = 24;
const AT_ONCE: usize = 4;

/// Most of an owner's other repositories one list reads beside a project's
/// own.
const MAX_OTHERS: usize = 8;

/// One repository's read, as GitHub gave it: its rows, who it was read as,
/// and whether more were open — or why it could not be read — and which
/// repository it is, `owner/name`. Who and which are read for a project's
/// own, and empty when they could not be.
#[derive(Clone)]
struct ProjectRead {
    rows: std::result::Result<(Vec<ListedPullRequest>, bool), String>,
    login: String,
    repo: String,
}

/// The open pull requests of one of the owner's other repositories, read
/// beside a project's own.
struct OtherRead {
    repo: String,
    rows: Vec<ListedPullRequest>,
    partial: bool,
}

/// Recent reads, by [`ListKey`], each with when it was read.
type Lists = HashMap<ListKey, (Instant, ProjectRead)>;

/// A list read: the project, whether only "mine" were asked for, the
/// account it was read as (`None`: `gh`'s active one), so one read as another
/// account is never handed out after the project's account changes, the
/// other repository it is of — empty for the project's own — and whether it
/// is of those closed lately rather than open.
type ListKey = (String, bool, Option<String>, String, bool);

/// See [`Lists`].
static LISTS: Mutex<Option<Lists>> = Mutex::new(None);

/// The worktrees whose own pull request a row is, by project and number,
/// each with how its own read has the pull request standing.
type Owned = HashMap<(String, u64), (String, PullRequestState)>;

/// Recent searches for the repositories an owner has pull requests open in,
/// or closed lately, by owner, whether only "mine", the account and whether
/// closed, each with when it was read.
type Searches = HashMap<(String, bool, Option<String>, bool), (Instant, Vec<String>)>;

/// See [`Searches`].
static SEARCHES: Mutex<Option<Searches>> = Mutex::new(None);

/// Pull requests seen merged or closed from here, merged from a phone or
/// read so on their page, by project, repository (empty for the project's
/// own) and number: how each ended, when, and when that was seen. GitHub's
/// search, which "mine" is listed by, goes on calling one open for a minute
/// or so after; a list shows it as it ended meanwhile.
type Ended = HashMap<(String, String, u64), (PullRequestState, u64, Instant)>;

/// See [`Ended`].
static ENDED: Mutex<Option<Ended>> = Mutex::new(None);

/// How long one seen ended outlasts GitHub's search catching up.
const ENDED_TTL: Duration = Duration::from_secs(5 * 60);

/// A phone asking for the pull requests open in the projects it names. Each
/// project is read as its own account; an answer for every project goes down
/// the session at once, when the last is read. Beside the first project of
/// each owner go the open pull requests of the owner's repositories that no
/// project named has.
pub(super) fn list_from_phone(
    host: &Arc<Host>,
    phone: &Phone<'_>,
    feed: &mpsc::Sender<Event>,
    id: u64,
    ask: &proto::ListPullRequests,
) -> Option<proto::Envelope> {
    let mut projects: Vec<String> = Vec::new();
    for project in &ask.project_ids {
        if !project.is_empty() && !projects.contains(project) && projects.len() < MAX_PROJECTS {
            projects.push(project.clone());
        }
    }
    // The worktrees whose own pull request a row is, by project and number:
    // that worktree's screen shows the same one, with its actions. By the
    // number the desktop matched to the worktree, not by branch alone, as
    // one branch can have two open, into different bases. With how the
    // worktree's own read has it, which search can lag a minute behind.
    let places = phone.phones.places();
    let mut owned: Owned = HashMap::new();
    for place in places.worktrees.iter().filter(|place| place.base.is_some()) {
        if let Some(status) = host.pull_request(&place.id) {
            owned.insert(
                (place.project.clone(), status.number),
                (place.id.clone(), status.state),
            );
        }
    }
    let (mine, closed, fresh) = (ask.mine, ask.closed, ask.fresh);
    let feed = feed.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-list-pull-requests".into())
        .spawn(move || {
            let mut read: Vec<Option<ProjectRead>> = vec![None; projects.len()];
            let early = std::thread::scope(|scope| {
                let early = scope.spawn(|| read_others_early(&projects, mine, closed, fresh));
                for (chunk, slots) in projects.chunks(AT_ONCE).zip(read.chunks_mut(AT_ONCE)) {
                    std::thread::scope(|scope| {
                        for (project, slot) in chunk.iter().zip(slots.iter_mut()) {
                            scope.spawn(move || {
                                *slot = Some(read_project(project, mine, closed, fresh));
                            });
                        }
                    });
                }
                early.join().unwrap_or_default()
            });
            let read: Vec<ProjectRead> = read
                .into_iter()
                .map(|read| read.expect("every project read"))
                .collect();
            let others = read_others(&projects, &read, early, mine, closed, fresh);
            let projects = projects
                .into_iter()
                .zip(read)
                .zip(others)
                .map(|((project, read), others)| {
                    project_list(&project, read, others, &owned, closed)
                })
                .collect();
            let answer = Payload::PullRequestList(proto::PullRequestList {
                projects,
                mine,
                closed,
            });
            // A phone that has gone meanwhile has nobody to tell.
            let _ = feed.send(Event::Send(Box::new(envelope(id, answer))));
        });
    match spawned {
        Ok(_) => None,
        Err(why) => Some(error(
            id,
            proto::ErrorCode::Unspecified,
            &format!("could not start reading pull requests: {why}"),
        )),
    }
}

/// `project`'s open pull requests, or those closed lately when `closed`,
/// from a read in the last [`LIST_TTL`] unless `fresh`.
fn read_project(project: &str, mine: bool, closed: bool, fresh: bool) -> ProjectRead {
    match crate::checks::checkout(&ProjectId::new(project)) {
        Ok(at) => read_list(project, &at, mine, closed, fresh),
        Err(why) => ProjectRead {
            rows: Err(why.to_string()),
            login: String::new(),
            repo: String::new(),
        },
    }
}

/// The open pull requests of the repository `at` is pointed at, or those
/// closed lately when `closed`, as `project`'s account, from a read in the
/// last [`LIST_TTL`] unless `fresh`.
fn read_list(project: &str, at: &Checkout, mine: bool, closed: bool, fresh: bool) -> ProjectRead {
    let other = at.repo.clone().unwrap_or_default();
    let key = (
        project.to_owned(),
        mine,
        at.account.clone(),
        other.clone(),
        closed,
    );
    if !fresh
        && let Some((read_at, read)) = lock(&LISTS).as_ref().and_then(|lists| lists.get(&key))
        && read_at.elapsed() < LIST_TTL
    {
        return read.clone();
    }
    let rows = crate::github::listed_pull_requests(at, mine, closed).map_err(|why| why.to_string());
    // Who "mine" means, and which repository is the project's own, are read
    // for its own list: one of another repository's is told by its name.
    let read = if at.repo.is_some() {
        ProjectRead {
            rows,
            login: String::new(),
            repo: other,
        }
    } else {
        ProjectRead {
            login: crate::github::viewer_login(at, fresh).unwrap_or_default(),
            repo: match rows {
                Ok(_) => crate::github::repository_kept(at).unwrap_or_default(),
                Err(_) => String::new(),
            },
            rows,
        }
    };
    // A failure is not kept: the next look asks again.
    if read.rows.is_ok() {
        lock(&LISTS)
            .get_or_insert_with(HashMap::new)
            .insert(key, (Instant::now(), read.clone()));
    }
    read
}

/// For each of `projects`, as `read`: the open pull requests of the other
/// repositories its owner has, read beside the first project of that owner
/// and none after it, leaving out every project's own; and whether more
/// repositories had them than were read. Owners are read side by side, and
/// one `early` read already, for the same project, is taken as it is.
fn read_others(
    projects: &[String],
    read: &[ProjectRead],
    early: Early,
    mine: bool,
    closed: bool,
    fresh: bool,
) -> Vec<(Vec<OtherRead>, bool)> {
    let own: HashSet<String> = read
        .iter()
        .filter(|read| read.rows.is_ok() && !read.repo.is_empty())
        .map(|read| read.repo.to_ascii_lowercase())
        .collect();
    let mut owners: HashSet<String> = HashSet::new();
    let firsts: Vec<Option<&str>> = read
        .iter()
        .map(|read| {
            let owner = read.repo.split_once('/').map(|(owner, _)| owner)?;
            (read.rows.is_ok() && owners.insert(owner.to_ascii_lowercase())).then_some(owner)
        })
        .collect();
    // Read early as these would be: leaving out the same repositories.
    let mut early = if early.own == own {
        early.read
    } else {
        HashMap::new()
    };
    let mut others: Vec<(Vec<OtherRead>, bool)> =
        projects.iter().map(|_| (Vec::new(), false)).collect();
    std::thread::scope(|scope| {
        for ((project, owner), slot) in projects.iter().zip(firsts).zip(others.iter_mut()) {
            let Some(owner) = owner else { continue };
            if let Some(read) = early.remove(&(project.clone(), owner.to_ascii_lowercase())) {
                *slot = read;
                continue;
            }
            let own = &own;
            scope.spawn(move || *slot = read_owner(project, owner, own, mine, closed, fresh));
        }
    });
    others
}

/// [`read_others`] begun beside the projects' own lists rather than after
/// them: the repositories it leaves out, lowercase, and what was read of the
/// rest, by the project read for and its owner, lowercase.
#[derive(Default)]
struct Early {
    own: HashSet<String>,
    read: HashMap<(String, String), (Vec<OtherRead>, bool)>,
}

/// What [`read_others`] will most likely read, begun beside the projects'
/// own lists rather than after them, a second or so sooner: each owner's
/// search and the lists of the repositories it finds, by the first project
/// of each owner, as the projects' repositories were last read. Nothing for
/// a project whose repository has not been read yet, as on the first list
/// after the host starts.
fn read_others_early(projects: &[String], mine: bool, closed: bool, fresh: bool) -> Early {
    let repos: Vec<Option<String>> = projects
        .iter()
        .map(|project| {
            let at = crate::checks::checkout(&ProjectId::new(project.as_str())).ok()?;
            crate::github::repository_known(&at).filter(|repo| !repo.is_empty())
        })
        .collect();
    let own: HashSet<String> = repos
        .iter()
        .flatten()
        .map(|repo| repo.to_ascii_lowercase())
        .collect();
    let mut owners: HashSet<String> = HashSet::new();
    let firsts: Vec<(&str, &str)> = projects
        .iter()
        .zip(&repos)
        .filter_map(|(project, repo)| {
            let (owner, _) = repo.as_deref()?.split_once('/')?;
            owners
                .insert(owner.to_ascii_lowercase())
                .then_some((project.as_str(), owner))
        })
        .collect();
    let mut read: Vec<(Vec<OtherRead>, bool)> =
        firsts.iter().map(|_| (Vec::new(), false)).collect();
    std::thread::scope(|scope| {
        for (&(project, owner), slot) in firsts.iter().zip(read.iter_mut()) {
            let own = &own;
            scope.spawn(move || *slot = read_owner(project, owner, own, mine, closed, fresh));
        }
    });
    let read = firsts
        .into_iter()
        .zip(read)
        .map(|((project, owner), read)| ((project.to_owned(), owner.to_ascii_lowercase()), read))
        .collect();
    Early { own, read }
}

/// The open pull requests of `owner`'s repositories that none of `own` is,
/// as `project`'s account: up to [`MAX_OTHERS`] repositories', and whether
/// there were more. One that cannot be read is left out, and the project's
/// own list stands without it.
fn read_owner(
    project: &str,
    owner: &str,
    own: &HashSet<String>,
    mine: bool,
    closed: bool,
    fresh: bool,
) -> (Vec<OtherRead>, bool) {
    let Ok(at) = crate::checks::checkout(&ProjectId::new(project)) else {
        return (Vec::new(), false);
    };
    let mut repos = match searched(&at, owner, mine, closed, fresh) {
        Ok(repos) => repos,
        Err(why) => {
            tracing::info!(project, owner, %why, "a phone's list could not search the owner's other repositories");
            return (Vec::new(), false);
        }
    };
    repos.retain(|repo| !own.contains(&repo.to_ascii_lowercase()));
    let more = repos.len() > MAX_OTHERS;
    repos.truncate(MAX_OTHERS);
    let mut read: Vec<Option<ProjectRead>> = vec![None; repos.len()];
    for (chunk, slots) in repos.chunks(AT_ONCE).zip(read.chunks_mut(AT_ONCE)) {
        std::thread::scope(|scope| {
            for (repo, slot) in chunk.iter().zip(slots.iter_mut()) {
                let at = at.clone().in_repo(Some(repo.clone()));
                scope.spawn(move || *slot = Some(read_list(project, &at, mine, closed, fresh)));
            }
        });
    }
    let others = read
        .into_iter()
        .flatten()
        .filter_map(|read| match read.rows {
            Ok((rows, partial)) => Some(OtherRead {
                repo: read.repo,
                rows,
                partial,
            }),
            Err(why) => {
                tracing::info!(project, repo = read.repo, %why, "a phone's list could not read another of the owner's repositories");
                None
            }
        })
        .collect();
    (others, more)
}

/// The repositories `owner` has pull requests open in, or closed lately when
/// `closed`, from a search in the last [`LIST_TTL`] unless `fresh`.
fn searched(
    at: &Checkout,
    owner: &str,
    mine: bool,
    closed: bool,
    fresh: bool,
) -> crate::Result<Vec<String>> {
    let key = (owner.to_ascii_lowercase(), mine, at.account.clone(), closed);
    if !fresh
        && let Some((read_at, repos)) = lock(&SEARCHES).as_ref().and_then(|kept| kept.get(&key))
        && read_at.elapsed() < LIST_TTL
    {
        return Ok(repos.clone());
    }
    let repos = crate::github::repositories_with_pull_requests(at, owner, mine, closed)?;
    lock(&SEARCHES)
        .get_or_insert_with(HashMap::new)
        .insert(key, (Instant::now(), repos.clone()));
    Ok(repos)
}

/// Forgets what was read of `project`'s lists, its owner's other
/// repositories' too, once one of its pull requests has changed from here:
/// the next look asks GitHub again rather than showing it as it was.
pub(super) fn forget_lists(project: &str) {
    if let Some(lists) = lock(&LISTS).as_mut() {
        lists.retain(|(listed, _, _, _, _), _| listed != project);
    }
    *lock(&SEARCHES) = None;
}

/// Notes how pull request `number` of `project` — of `repo`, another of its
/// owner's, when one is named — stands as just read from GitHub itself: one
/// merged or closed is listed so for a while, whatever search says. See
/// [`Ended`].
pub(super) fn saw_state(
    project: &str,
    repo: Option<&str>,
    number: u64,
    state: PullRequestState,
    ended_ms: u64,
) {
    let key = (
        project.to_owned(),
        repo.unwrap_or_default().to_owned(),
        number,
    );
    let mut ended = lock(&ENDED);
    let ended = ended.get_or_insert_with(HashMap::new);
    ended.retain(|_, (_, _, seen)| seen.elapsed() < ENDED_TTL);
    if state == PullRequestState::Open {
        ended.remove(&key);
    } else {
        ended.insert(key, (state, ended_ms, Instant::now()));
    }
}

/// `listed` as it was last seen ended, if search still calls it open: from
/// [`Ended`], or from the worktree it is the pull request of.
fn as_seen(
    ended: Option<&Ended>,
    (project, repo): (&str, &str),
    worktree: Option<&PullRequestState>,
    mut listed: ListedPullRequest,
) -> ListedPullRequest {
    if listed.status.state != PullRequestState::Open {
        return listed;
    }
    let seen = ended
        .and_then(|ended| ended.get(&(project.to_owned(), repo.to_owned(), listed.status.number)))
        .filter(|(_, _, seen)| seen.elapsed() < ENDED_TTL);
    if let Some(&(state, ended_ms, _)) = seen {
        listed.status.state = state;
        listed.ended_ms = ended_ms;
    } else if let Some(&state) = worktree {
        listed.status.state = state;
    }
    listed
}

/// `repo` as a phone named a pull request's repository: `None` for none —
/// the project's own — or `owner/name`, which is all it may be.
pub(super) fn named_repo(repo: &str) -> std::result::Result<Option<String>, &'static str> {
    if repo.is_empty() {
        return Ok(None);
    }
    let fits = |part: &str| {
        !part.is_empty()
            && !part.starts_with(['-', '.'])
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    match repo.split_once('/') {
        Some((owner, name)) if fits(owner) && fits(name) => Ok(Some(repo.to_owned())),
        _ => Err("name a repository as owner/name"),
    }
}

/// One project's read, on the phone protocol, each row of its own repository
/// matched to the worktree whose own pull request it is, and its owner's
/// other repositories' rows among them, most recently changed first — most
/// recently closed, when `closed`.
fn project_list(
    project: &str,
    read: ProjectRead,
    (others, more): (Vec<OtherRead>, bool),
    owned: &Owned,
    closed: bool,
) -> proto::ProjectPullRequests {
    let (rows, partial) = match read.rows {
        Ok(rows) => rows,
        Err(why) => {
            let not_on_github = why.contains(NOT_ON_GITHUB);
            if !not_on_github {
                tracing::info!(project, %why, "a phone could not list pull requests");
            }
            return proto::ProjectPullRequests {
                project_id: project.to_owned(),
                login: read.login,
                error: if not_on_github { String::new() } else { why },
                not_on_github,
                ..Default::default()
            };
        }
    };
    let partial = partial || more || others.iter().any(|other| other.partial);
    let ended = lock(&ENDED);
    let mut rows: Vec<proto::PullRequestRow> = rows
        .into_iter()
        .map(|listed| {
            let worktree = owned.get(&(project.to_owned(), listed.status.number));
            let state = worktree.map(|(_, state)| state);
            let listed = as_seen(ended.as_ref(), (project, ""), state, listed);
            let worktree = worktree.map(|(id, _)| id.clone()).unwrap_or_default();
            row(listed, worktree, String::new())
        })
        .collect();
    for other in others {
        for listed in other.rows {
            let listed = as_seen(ended.as_ref(), (project, &other.repo), None, listed);
            rows.push(row(listed, String::new(), other.repo.clone()));
        }
    }
    drop(ended);
    rows.sort_by_key(|row| std::cmp::Reverse(if closed { row.ended_ms } else { row.updated_ms }));
    proto::ProjectPullRequests {
        project_id: project.to_owned(),
        login: read.login,
        rows,
        partial,
        ..Default::default()
    }
}

/// One open pull request as a list row: `worktree`'s own, or `repo`'s,
/// another of the owner's — each empty when it is not.
fn row(listed: ListedPullRequest, worktree: String, repo: String) -> proto::PullRequestRow {
    proto::PullRequestRow {
        worktree_id: worktree,
        summary: Some(pull_request_summary(&listed.status)),
        title: listed.title,
        head: listed.status.branch,
        author: listed.author,
        updated_ms: listed.updated_ms,
        repo,
        ended_ms: listed.ended_ms,
    }
}

/// A phone asking for a project's pull request's diff as GitHub has it, read
/// off the session's thread.
pub(super) fn diff_from_phone(
    feed: &mpsc::Sender<Event>,
    id: u64,
    ask: &proto::GetPullRequestDiff,
) -> Option<proto::Envelope> {
    if ask.project_id.is_empty() || ask.number == 0 {
        return Some(error(
            id,
            proto::ErrorCode::Unspecified,
            "name a project and a pull request number",
        ));
    }
    let repo = match named_repo(&ask.repo) {
        Ok(repo) => repo,
        Err(why) => return Some(error(id, proto::ErrorCode::Unspecified, why)),
    };
    let project = ProjectId::new(ask.project_id.as_str());
    let number = ask.number;
    let feed = feed.clone();
    let spawned = std::thread::Builder::new()
        .name("ket-host-read-pull-request-diff".into())
        .spawn(move || {
            let read = crate::checks::checkout(&project)
                .and_then(|at| crate::github::pull_request_diff(&at.in_repo(repo), number));
            let answer = match read {
                Ok((text, cut)) => Payload::PullRequestDiff(proto::PullRequestDiff {
                    project_id: project.as_str().to_owned(),
                    number,
                    text,
                    cut,
                }),
                Err(why) => {
                    tracing::info!(project = project.as_str(), number, %why, "a phone could not read a pull request's diff");
                    Payload::Error(proto::Error {
                        code: proto::ErrorCode::Unspecified as i32,
                        message: why.to_string(),
                    })
                }
            };
            let _ = feed.send(Event::Send(Box::new(envelope(id, answer))));
        });
    match spawned {
        Ok(_) => None,
        Err(why) => Some(error(
            id,
            proto::ErrorCode::Unspecified,
            &format!("could not start reading the diff: {why}"),
        )),
    }
}
