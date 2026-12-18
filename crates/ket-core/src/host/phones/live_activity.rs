//! ket's Live Activity on a paired phone: one per Mac, on the Lock Screen, in
//! the Dynamic Island and in CarPlay, counting this Mac's agents that are
//! waiting, failed, running or unread, protocol 1.50. The phone's app starts
//! one while it is in front, and from then on this alone keeps it current,
//! with pushes Apple hands to the activity, whether the phone is connected
//! or not: a locked phone can keep its connection open while iOS has stopped
//! the app, so a connection says nothing about whether the app could update
//! the activity itself. When none is showing, this starts one with the
//! phone's push-to-start token.
//!
//! What the phone's widget opens is the view, counted by the same rules the
//! app counts by, so the activity reads the same whichever of them last set
//! it. Change one and change the other.
//!
//! ```json
//! { "v": 1, "waiting": 1, "failed": 0, "running": 2, "unread": 1,
//!   "needs": { "worktree": "billing-retry", "says": "wants to run",
//!              "code": "npm test" } }
//! ```
//!
//! It is sealed the way a notice is (see [`super::push`]), with info
//! [`INFO`], and posted to the push service with an `activity` object that
//! says whether it starts the activity, updates it or ends it.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use ket_remote::proto::{self, Activity};
use serde_json::json;

use super::blackout::Shut;
use super::notices::{activity_of, cut};
use super::pushes::{self, Registration};
use super::{Phones, lock, push};

/// Binds a sealed view to the Live Activity, so it can't be passed off as a
/// notification sealed to the same key, or the other way round.
const INFO: &[u8] = b"ket activity v1";

/// The least time between two pushes to one phone. An agent's state can
/// change every second, and Apple budgets how often an activity is updated.
const GAP: Duration = Duration::from_secs(5);

/// How long the view must have been live before this starts an activity with
/// the push-to-start token: time for the app, if it is in front, to start
/// one itself and give this its token, so the phone doesn't get two.
const START_AFTER: Duration = Duration::from_secs(20);

/// How long an ended activity stays on the Lock Screen, in seconds.
const DISMISS_AFTER: u64 = 10 * 60;

/// The most of a prompt's subject shown under it.
const MOST_CODE: usize = 60;

/// What the activity shows: how many worktrees are in each state, and the
/// one that most needs a person.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct View {
    waiting: u32,
    failed: u32,
    running: u32,
    unread: u32,
    needs: Option<Needs>,
}

/// The worktree a view names, in the words it is shown with.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Needs {
    worktree: String,
    says: String,
    /// The command or the subject the prompt is about, cut short.
    code: Option<String>,
}

impl View {
    /// `snapshot` counted: each worktree once, by the first of waiting,
    /// failed, running and unread that it is.
    fn of(snapshot: &proto::HostSnapshot) -> Self {
        let mut view = Self::default();
        let (mut waiting, mut failed) = (None, None);
        for worktree in snapshot
            .projects
            .iter()
            .flat_map(|project| &project.worktrees)
        {
            match activity_of(worktree) {
                Activity::Blocked => {
                    view.waiting += 1;
                    waiting.get_or_insert(worktree);
                }
                Activity::Failed => {
                    view.failed += 1;
                    failed.get_or_insert(worktree);
                }
                // RUNNING is a program such as a dev server, not an agent at
                // work, so it isn't counted as running.
                Activity::Working | Activity::Merging => view.running += 1,
                _ if worktree.unread
                    || worktree.terminals.iter().any(|terminal| terminal.unread) =>
                {
                    view.unread += 1;
                }
                _ => {}
            }
        }
        view.needs = waiting
            .map(|worktree| {
                let (says, code) = asking(worktree.question.as_ref());
                Needs {
                    worktree: worktree.name.clone(),
                    says,
                    code,
                }
            })
            .or_else(|| {
                failed.map(|worktree| Needs {
                    worktree: worktree.name.clone(),
                    says: "failed".to_owned(),
                    code: None,
                })
            });
        view
    }

    /// Whether there is anything to show: an agent at work, or one waiting.
    fn live(&self) -> bool {
        self.waiting + self.running > 0
    }

    fn json(&self) -> serde_json::Value {
        json!({
            "v": 1,
            "waiting": self.waiting,
            "failed": self.failed,
            "running": self.running,
            "unread": self.unread,
            "needs": self.needs.as_ref().map(|needs| json!({
                "worktree": needs.worktree,
                "says": needs.says,
                "code": needs.code,
            })),
        })
    }
}

/// What a waiting worktree says, and the code shown under it, for the prompt
/// its waiting notice names (see `notices::waiting`).
fn asking(question: Option<&proto::Question>) -> (String, Option<String>) {
    let Some(question) = question else {
        return ("is waiting on you".to_owned(), None);
    };
    let code = |subject: &str| Some(cut(subject, MOST_CODE)).filter(|code| !code.is_empty());
    if question.plan {
        ("has a plan for you".to_owned(), None)
    } else if !question.asks.is_empty() {
        ("has a question".to_owned(), None)
    } else if question.tool == "Bash" {
        let line = question.subject.lines().next().unwrap_or_default();
        ("wants to run".to_owned(), code(line))
    } else {
        (
            format!("wants to use {}", question.tool),
            code(&question.subject),
        )
    }
}

/// Which way a push moves the activity.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Event {
    Start,
    Update,
    End,
}

/// One phone's activity as this Mac has moved it.
#[derive(Default)]
struct Phone {
    /// The update token the rest is about. A new one is a new activity, which
    /// has been sent nothing yet.
    token: Vec<u8>,
    /// The view last sent to that activity; `None` until one is.
    sent: Option<View>,
    /// Whether this Mac has started an activity with the phone's
    /// push-to-start token. The phone learns the new activity's update token
    /// only when the app next runs, and registers it then; a second start
    /// before that would show a second activity.
    started: bool,
    /// Since when the view has been live, for [`START_AFTER`].
    live_since: Option<Instant>,
    /// When the last push went, to keep [`GAP`].
    at: Option<Instant>,
}

/// Each asking phone's activity, by device key.
#[derive(Default)]
pub(super) struct Activities {
    phones: HashMap<Vec<u8>, Phone>,
}

/// A push the lifecycle calls for.
struct Move {
    device: Vec<u8>,
    event: Event,
    /// The activity's update token, or the phone's push-to-start token for a
    /// start.
    token: Vec<u8>,
    priority: u8,
}

impl Activities {
    /// What `view` calls for on each phone in `asking`: registered for the
    /// activity. A phone no longer asking is forgotten.
    fn look(&mut self, view: &View, asking: &[(Vec<u8>, Registration)], now: Instant) -> Vec<Move> {
        self.phones
            .retain(|device, _| asking.iter().any(|(asking, _)| asking == device));
        let mut moves = Vec::new();
        for (device, registration) in asking {
            let phone = self.phones.entry(device.clone()).or_default();
            if phone.token != registration.activity_token {
                // A new activity, or none since the last ended: nothing has
                // been sent to it, and a start this made is done with.
                phone.token.clone_from(&registration.activity_token);
                phone.sent = None;
                phone.started = false;
            }
            if view.live() {
                phone.live_since.get_or_insert(now);
            } else {
                phone.live_since = None;
            }
            if phone
                .at
                .is_some_and(|at| now.saturating_duration_since(at) < GAP)
            {
                continue;
            }
            let (event, token, priority) = if !registration.activity_token.is_empty() {
                if phone.sent.as_ref() == Some(view) {
                    continue;
                }
                if view.live() {
                    // The screen lights only for more asking for a person,
                    // which Apple's budget for urgent pushes is kept for.
                    let rose = phone.sent.as_ref().is_some_and(|sent| {
                        view.waiting > sent.waiting || view.failed > sent.failed
                    });
                    (
                        Event::Update,
                        &registration.activity_token,
                        if rose { 10 } else { 5 },
                    )
                } else {
                    (Event::End, &registration.activity_token, 5)
                }
            } else if view.live()
                && !registration.activity_start_token.is_empty()
                && !phone.started
                && phone
                    .live_since
                    .is_some_and(|since| now.saturating_duration_since(since) >= START_AFTER)
            {
                phone.started = true;
                (Event::Start, &registration.activity_start_token, 10)
            } else {
                continue;
            };
            phone.sent = Some(view.clone());
            phone.at = Some(now);
            moves.push(Move {
                device: device.clone(),
                event,
                token: token.clone(),
                priority,
            });
        }
        moves
    }
}

/// `plaintext`, the view, sealed for `registration` and wrapped in the push
/// service's request for `step`.
fn wrap(
    host: &[u8; 16],
    plaintext: &str,
    registration: &Registration,
    step: &Move,
) -> Result<push::Delivery, String> {
    let now = crate::now_ms() / 1000;
    let mut activity = json!({
        "event": match step.event {
            Event::Start => "start",
            Event::Update => "update",
            Event::End => "end",
        },
        "timestamp": now,
        "priority": step.priority,
    });
    match step.event {
        // The Mac the new activity follows, as the phone names it.
        Event::Start => activity["host"] = json!(B64.encode(host)),
        Event::End => activity["dismissal"] = json!(now + DISMISS_AFTER),
        Event::Update => {}
    }
    let body = json!({
        "token": push::hex(&step.token),
        "environment": registration.environment,
        "ciphertext": push::seal(&registration.key, INFO, plaintext.as_bytes())?,
        "activity": activity,
    });
    Ok(push::Delivery {
        device: step.device.clone(),
        token: step.token.clone(),
        body: body.to_string(),
    })
}

impl Phones {
    /// Keeps the Live Activity of each phone that asked for it to what
    /// `snapshot` says, connected or not (see the module's header). A
    /// blackout that holds notices holds this too.
    /// Posts on a thread of its own, so the tick never waits on the network.
    pub(super) fn keep_activities(
        self: &Arc<Self>,
        snapshot: &proto::HostSnapshot,
        settings: &push::Settings,
        shut: Option<&Shut>,
    ) {
        if shut.is_some_and(|shut| shut.hold) {
            return;
        }
        let asking: Vec<(Vec<u8>, Registration)> = lock(&self.pushes)
            .iter()
            .filter(|(_, registration)| registration.kinds.activity)
            .map(|(device, registration)| (device.clone(), registration.clone()))
            .collect();
        if asking.is_empty() {
            lock(&self.live_activities).phones.clear();
            return;
        }
        let view = View::of(snapshot);
        let moves = lock(&self.live_activities).look(&view, &asking, Instant::now());
        if moves.is_empty() {
            return;
        }
        let host = lock(&self.identity).id;
        let plaintext = view.json().to_string();
        let deliveries: Vec<(push::Delivery, Event)> = moves
            .iter()
            .filter_map(|step| {
                let (_, registration) = asking.iter().find(|(device, _)| *device == step.device)?;
                wrap(&host, &plaintext, registration, step)
                    .map_err(|error| tracing::warn!(%error, "activity: a view wasn't sealed"))
                    .ok()
                    .map(|delivery| (delivery, step.event))
            })
            .collect();
        let (phones, url) = (Arc::clone(self), settings.url.clone());
        let spawned = std::thread::Builder::new()
            .name("ket-host-activity".into())
            .spawn(move || {
                for (delivery, event) in deliveries {
                    let outcome = push::deliver(&url, &delivery);
                    // An ended activity is gone, and its token moves nothing
                    // now: the same as Apple retiring it.
                    if outcome == push::Outcome::Dead
                        || (outcome == push::Outcome::Sent && event == Event::End)
                    {
                        phones.forget_activity_token(&delivery.device, &delivery.token);
                    }
                }
            });
        if let Err(error) = spawned {
            tracing::warn!(%error, "activity: no thread to send on");
        }
    }

    /// Forgets `token`, `device`'s activity token or its push-to-start
    /// token, whichever it is: not a newer one the phone has registered
    /// since.
    fn forget_activity_token(&self, device: &[u8], token: &[u8]) {
        let mut pushes = lock(&self.pushes);
        let Some(registration) = pushes.get_mut(device) else {
            return;
        };
        if registration.activity_token == token {
            registration.activity_token.clear();
        } else if registration.activity_start_token == token {
            registration.activity_start_token.clear();
        } else {
            return;
        }
        if let Err(error) = pushes::save(&pushes) {
            tracing::warn!(%error, "activity: a spent token stayed on disk");
        }
    }
}
