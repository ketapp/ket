//! A project's open pull requests as a list shows them, read when someone
//! looks rather than on the window's timer: the account they are read as,
//! the merge methods their repository allows, and a pull request's diff as
//! GitHub has it. Read for a phone to show; nothing here changes the pull
//! request.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;

use super::{
    Checkout, MergeMethods, PullRequestStatus, STATUS_JSON, failed, merge_methods,
    read_pull_request_statuses, run,
};
use crate::Result;

/// Most pull requests one list reads; more are open when it is full.
const OPEN_LIST_LIMIT: usize = 100;

/// How far back a list of closed pull requests goes, in days.
pub const CLOSED_DAYS: i64 = 30;

/// The most of a diff one read carries, in bytes: a bound on what a phone is
/// sent, cut at the end of a file.
const MAX_DIFF: usize = 2 * 1024 * 1024;

/// How long an account's login is trusted: it changes only when the
/// project's account does, or `gh`'s active one.
const LOGIN_TTL: Duration = Duration::from_secs(10 * 60);

/// Logins read lately, by the account a project picked (`None`: `gh`'s
/// active one), each with when it was read.
type Logins = HashMap<Option<String>, (String, Instant)>;

/// See [`Logins`].
static LOGINS: Mutex<Option<Logins>> = Mutex::new(None);

/// How long a repository's merge methods are trusted, as the window's own
/// read of them is: they change only in its settings.
const METHODS_TTL: Duration = Duration::from_secs(60 * 60);

/// Merge methods read lately, by checkout, the repository it was pointed at
/// and the account it was read as, each with when it was read.
type Methods =
    HashMap<(std::path::PathBuf, Option<String>, Option<String>), (MergeMethods, Instant)>;

/// See [`Methods`].
static METHODS: Mutex<Option<Methods>> = Mutex::new(None);

/// Checkouts' repositories read lately, by checkout and the account it was
/// read as, each with when it was read: one changes only when its remote
/// does.
type Repositories = HashMap<(std::path::PathBuf, Option<String>), (String, Instant)>;

/// See [`Repositories`].
static REPOSITORIES: Mutex<Option<Repositories>> = Mutex::new(None);

/// One pull request as a list shows it: where it stands, and what the list
/// says beside it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListedPullRequest {
    /// Where it stands, as the worktrees' pull requests are read: its checks
    /// and review. Unresolved comments and merge methods are not read.
    pub status: PullRequestStatus,
    /// What it is called.
    pub title: String,
    /// Who opened it: a GitHub login.
    pub author: String,
    /// When it last changed, Unix milliseconds. Zero when GitHub did not say.
    pub updated_ms: u64,
    /// When it was merged or closed, Unix milliseconds. Zero while open.
    pub ended_ms: u64,
}

/// The pull requests open in the repository `at` is a checkout of, most
/// recently changed first — or when `closed`, those merged or closed in the
/// last [`CLOSED_DAYS`], most recently closed first — up to
/// [`OPEN_LIST_LIMIT`], only those opened by the account `at` reads as when
/// `mine`. One GitHub request. Pull requests from forks are left out, as the
/// worktrees' are. The second value says more were there than were read.
pub fn listed_pull_requests(
    at: &Checkout,
    mine: bool,
    closed: bool,
) -> Result<(Vec<ListedPullRequest>, bool)> {
    let limit = OPEN_LIST_LIMIT.to_string();
    let fields = format!("{STATUS_JSON},title,author,updatedAt,closedAt");
    let since = format!("closed:>={}", closed_since());
    let mut args = vec!["pr", "list", "--limit", &limit, "--json", &fields];
    if closed {
        args.extend(["--state", "closed", "--search", &since]);
    } else {
        args.extend(["--state", "open"]);
    }
    if mine {
        args.extend(["--author", "@me"]);
    }
    let out = run(at, &args, None)?;

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Said {
        number: u64,
        #[serde(default)]
        title: String,
        author: Option<Author>,
        #[serde(default)]
        updated_at: String,
        #[serde(default)]
        closed_at: Option<String>,
    }
    #[derive(Deserialize)]
    struct Author {
        #[serde(default)]
        login: String,
    }

    let said: Vec<Said> = serde_json::from_str(&out)
        .map_err(|e| failed(format!("could not read gh's list of pull requests: {e}")))?;
    let full = said.len() >= OPEN_LIST_LIMIT;
    let mut said: HashMap<u64, Said> = said.into_iter().map(|one| (one.number, one)).collect();
    let mut listed: Vec<ListedPullRequest> = read_pull_request_statuses(&out)?
        .into_iter()
        .map(|status| {
            let one = said.remove(&status.number);
            ListedPullRequest {
                title: one
                    .as_ref()
                    .map(|one| one.title.clone())
                    .unwrap_or_default(),
                author: one
                    .as_ref()
                    .and_then(|one| one.author.as_ref())
                    .map(|author| author.login.trim_start_matches("app/").to_owned())
                    .unwrap_or_default(),
                updated_ms: one.as_ref().map_or(0, |one| at_ms(&one.updated_at)),
                ended_ms: one
                    .as_ref()
                    .and_then(|one| one.closed_at.as_deref())
                    .map_or(0, at_ms),
                status,
            }
        })
        .collect();
    listed.sort_by_key(|pr| std::cmp::Reverse(if closed { pr.ended_ms } else { pr.updated_ms }));
    Ok((listed, full))
}

/// The first day a list of closed pull requests reaches back to, as GitHub's
/// search writes a date: [`CLOSED_DAYS`] ago, in UTC.
fn closed_since() -> String {
    let since = jiff::Timestamp::now()
        .checked_sub(jiff::SignedDuration::from_hours(CLOSED_DAYS * 24))
        .unwrap_or_else(|_| jiff::Timestamp::now());
    since.to_string().chars().take(10).collect()
}

/// The repositories `owner` has with pull requests open in them — or when
/// `closed`, merged or closed in the last [`CLOSED_DAYS`] — as GitHub's
/// search finds them, only those the account `at` reads as opened when
/// `mine`. One GitHub request, of up to [`OPEN_LIST_LIMIT`] pull requests.
pub fn repositories_with_pull_requests(
    at: &Checkout,
    owner: &str,
    mine: bool,
    closed: bool,
) -> Result<Vec<String>> {
    let limit = OPEN_LIST_LIMIT.to_string();
    let since = format!(">={}", closed_since());
    let mut args = vec![
        "search",
        "prs",
        "--owner",
        owner,
        "--limit",
        &limit,
        "--json",
        "repository",
    ];
    if closed {
        args.extend(["--state", "closed", "--closed", &since]);
    } else {
        args.extend(["--state", "open"]);
    }
    if mine {
        args.extend(["--author", "@me"]);
    }
    let out = run(at, &args, None)?;

    #[derive(Deserialize)]
    struct Found {
        repository: Repository,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Repository {
        #[serde(default)]
        name_with_owner: String,
    }

    let found: Vec<Found> = serde_json::from_str(&out)
        .map_err(|e| failed(format!("could not read gh's search for pull requests: {e}")))?;
    let mut repositories: Vec<String> = Vec::new();
    for one in found {
        let name = one.repository.name_with_owner;
        if !name.is_empty() && !repositories.contains(&name) {
            repositories.push(name);
        }
    }
    Ok(repositories)
}

/// The `owner/name` of the repository `at` is a checkout of, from a read in
/// the last hour: see [`super::repository`].
pub fn repository_kept(at: &Checkout) -> Result<String> {
    if let Some(name) = repository_known(at) {
        return Ok(name);
    }
    let name = super::repository(at)?;
    if at.repo.is_none() {
        REPOSITORIES
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get_or_insert_with(HashMap::new)
            .insert(
                (at.root.clone(), at.account.clone()),
                (name.clone(), Instant::now()),
            );
    }
    Ok(name)
}

/// What [`repository_kept`] has of `at` without asking GitHub: its other
/// repository when it is pointed at one, else its own from a read in the
/// last hour, if there was one.
pub fn repository_known(at: &Checkout) -> Option<String> {
    if let Some(repo) = &at.repo {
        return Some(repo.clone());
    }
    let kept = REPOSITORIES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let (name, read) = kept.as_ref()?.get(&(at.root.clone(), at.account.clone()))?;
    (read.elapsed() < METHODS_TTL).then(|| name.clone())
}

/// The login of the account `at` reads GitHub as: who "mine" means. Read
/// once in a while, not every list, unless `fresh`: a list someone asked to
/// read again may follow a switch of `gh`'s active account.
pub fn viewer_login(at: &Checkout, fresh: bool) -> Result<String> {
    let now = Instant::now();
    if !fresh {
        let logins = LOGINS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some((login, read)) = logins.as_ref().and_then(|known| known.get(&at.account))
            && now.duration_since(*read) < LOGIN_TTL
        {
            return Ok(login.clone());
        }
    }
    let login = run(at, &["api", "user", "--jq", ".login"], None)?
        .trim()
        .to_owned();
    LOGINS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get_or_insert_with(HashMap::new)
        .insert(at.account.clone(), (login.clone(), now));
    Ok(login)
}

/// The merge methods the repository `at` is a checkout of allows, from a
/// read in the last hour unless `fresh`; every method when they cannot be
/// read, as GitHub then has the last word.
pub fn merge_methods_kept(at: &Checkout, fresh: bool) -> MergeMethods {
    let key = (at.root.clone(), at.repo.clone(), at.account.clone());
    let now = Instant::now();
    if !fresh {
        let kept = METHODS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some((methods, read)) = kept.as_ref().and_then(|kept| kept.get(&key))
            && now.duration_since(*read) < METHODS_TTL
        {
            return *methods;
        }
    }
    let Ok(methods) = merge_methods(at) else {
        return MergeMethods::default();
    };
    METHODS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get_or_insert_with(HashMap::new)
        .insert(key, (methods, now));
    methods
}

/// Pull request `number`'s diff as GitHub has it: everything it would merge,
/// as one unified diff. The second value says it was too long to carry
/// whole, and was cut at the end of the last file that fit.
pub fn pull_request_diff(at: &Checkout, number: u64) -> Result<(String, bool)> {
    let asked = number.to_string();
    let mut diff = run(at, &["pr", "diff", &asked, "--color", "never"], None)?;
    if diff.len() <= MAX_DIFF {
        return Ok((diff, false));
    }
    let mut end = MAX_DIFF;
    while !diff.is_char_boundary(end) {
        end -= 1;
    }
    // The last file that ends inside the bound, or none.
    let end = diff[..end].rfind("\ndiff --git ").map_or(0, |at| at + 1);
    diff.truncate(end);
    Ok((diff, true))
}

/// A time as GitHub writes it, in Unix milliseconds; zero for none.
fn at_ms(written: &str) -> u64 {
    written
        .parse::<jiff::Timestamp>()
        .ok()
        .and_then(|at| u64::try_from(at.as_millisecond()).ok())
        .unwrap_or(0)
}
