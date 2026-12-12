//! The ket host: one process per data directory that owns the terminals, so
//! they outlive the windows that show them (Epic 5b.1).
//!
//! Without it, a terminal lives inside `ket.app` and dies with it — quitting,
//! crashing or rebuilding the app ends every agent session in every project.
//! With it, the app is a client. It asks the host to start a terminal, and
//! draws a copy of it that the host keeps current with checkpoints and output
//! (see `crate::terminal::checkpoint`). When the app goes, the terminal keeps
//! running, and the next window to restore that tab takes it over.
//!
//! One host per data directory, and its socket lives inside that directory.
//! That is what keeps a sandboxed `XDG_DATA_HOME` — AGENTS.md's first rule —
//! from ever reaching the owner's terminals: it gets a host of its own.
//!
//! Hosting is the default: terminal survival cannot depend on remembering an
//! environment switch before launching the app. `KET_HOST=0` is the explicit
//! escape hatch for development that needs an in-process terminal. A host
//! failure fails a terminal open instead of silently creating one that dies
//! with the window.
//!
//! The host is not a separate program. It is whichever ket binary started it
//! — the app or the CLI — run again with [`SERVE_ARG`]. Both binaries check
//! for it first thing in `main`; see [`serve_if_asked`].

use std::path::PathBuf;
use std::time::Duration;

use crate::{KetError, Result, paths};

pub mod blackout;
pub(crate) mod client;
pub mod identity;
mod phones;
mod server;
pub mod tailscale;
pub mod wire;

/// The argument that turns a ket binary into the host.
pub const SERVE_ARG: &str = "--ket-host-serve";

/// The environment variable that can opt windows out of the host with `0`.
pub const ENABLE_ENV: &str = "KET_HOST";

/// The environment variable naming the relay the host dials for phones, as a
/// `ws://` or `wss://` URL. Unset, the host serves no phones.
pub const RELAY_ENV: &str = "KET_RELAY_URL";

/// The relay the host should dial, if one is configured.
pub fn relay_url() -> Option<String> {
    std::env::var(RELAY_ENV).ok().filter(|url| !url.is_empty())
}

/// A code an already-paired device scans to learn every address this Mac
/// can be reached at, without pairing again:
/// `ket://reach?host=<id>&at=<address>%20<address>` — the local network,
/// the tailnet when Tailscale is on, and ket's relay when it is on (#88).
/// The addresses are apart by spaces, which no address has, so the list
/// reads the same however many times a link router has decoded it.
///
/// Nothing in it is secret, and a device still checks this Mac's key on
/// every connection, so a wrong or forged code can only fail to connect.
/// Fails when this data directory has no host identity yet.
pub fn reach_link() -> Result<String> {
    let Some(identity) = identity::load()? else {
        return Err(host_error("no device has been paired with this Mac yet"));
    };
    let phones = crate::config::Config::load().unwrap_or_default().phones;
    let mut addresses = vec![format!("ws://{}:{}", lan_name(), phones.port)];
    if let Some(ip) = tailnet_ip() {
        addresses.push(format!("ws://{ip}:{}", phones.port));
    }
    addresses.extend(phones.hosted_relay());
    Ok(reach_code(&identity.id, &addresses))
}

/// See [`reach_link`].
pub fn reach_code(host: &[u8; 16], addresses: &[String]) -> String {
    use base64::Engine;
    let host = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(host);
    let at: Vec<String> = addresses.iter().map(|address| escape(address)).collect();
    format!("ket://reach?host={host}&at={}", at.join("%20"))
}

/// `text` with everything but unreserved URL characters percent-encoded.
fn escape(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                char::from(byte).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// The name a device on the same network reaches this desktop by, such as
/// `Example-MacBook.local`. Asks the system, so it can take a moment.
pub fn lan_name() -> String {
    phones::lan_host()
}

/// This Mac's current Tailscale IPv4 address, if its interfaces have one.
pub fn tailnet_ip() -> Option<std::net::Ipv4Addr> {
    relay_url().is_none().then(phones::tailnet_ip).flatten()
}

/// A one-time pairing code from the running host, for a phone to scan. Fails
/// when no host is running, or it has no relay.
pub fn pairing_code() -> Result<String> {
    match client::peek()? {
        Some((stream, _, _)) => client::pairing_code(stream),
        None => Err(host_error("the ket host is not running")),
    }
}

/// When a code from [`pairing_code`] stops working, in Unix seconds. `None`
/// for text that is not a pairing code.
pub fn pairing_expires_at(code: &str) -> Option<u64> {
    ket_remote::Offer::from_code(code)
        .ok()
        .map(|offer| offer.expires_at)
}

/// Whether the running host serves phones — whether it was started with a
/// relay. `None` when no host is running.
pub fn serves_phones() -> Result<Option<bool>> {
    let Some((stream, _, _)) = client::peek()? else {
        return Ok(None);
    };
    client::ask(stream, &wire::Request::Devices, |reply| match reply {
        wire::Reply::Devices { devices, .. } => Some(devices.is_some()),
        _ => None,
    })
    .map(Some)
}

/// The relay elsewhere the running host links to beside its own, and how
/// that link is doing; `None` when there is none, or no host is running.
pub fn hosted_relay() -> Result<Option<HostedRelay>> {
    let Some((stream, _, _)) = client::peek()? else {
        return Ok(None);
    };
    client::ask(stream, &wire::Request::Devices, |reply| match reply {
        wire::Reply::Devices { hosted, .. } => Some(hosted),
        _ => None,
    })
}

/// How long the host lingers with no terminal running and no window
/// connected, before exiting.
///
/// Exiting when idle is what keeps an old build from running forever: the
/// next window starts a host from its own binary.
pub const IDLE_EXIT: Duration = Duration::from_secs(10 * 60);

/// How long a terminal whose program has exited is kept, final screen and
/// all, for a window to come back to.
pub const EXITED_KEPT: Duration = Duration::from_secs(15 * 60);

/// Whether windows should use the host. On unless explicitly disabled — see
/// the module docs.
pub fn enabled() -> bool {
    std::env::var(ENABLE_ENV).map_or(true, |value| value != "0")
}

/// The directory holding the host's socket, lock and log.
///
/// Its own directory, created owner-only before anything is put in it, so
/// there is never a moment when the socket exists with looser permissions.
pub fn dir() -> Result<PathBuf> {
    Ok(paths::data_dir()?.join("host"))
}

/// Longest socket path the platform takes, less a margin: `sun_path` is 104
/// bytes on macOS and 108 on Linux, terminator included.
const SOCKET_PATH_MAX: usize = 100;

/// Where the host listens.
///
/// Inside [`dir`] when the path fits. A deep data directory — a sandbox under
/// a long temporary path, say — makes it too long to bind, and then it goes in
/// the per-user temporary directory instead, under a name derived from the
/// data directory: still one socket per data directory, just not inside it.
pub fn socket_path() -> Result<PathBuf> {
    let dir = dir()?;
    let inside = dir.join("host.sock");
    if inside.as_os_str().len() < SOCKET_PATH_MAX {
        return Ok(inside);
    }
    use std::os::unix::ffi::OsStrExt;
    Ok(std::env::temp_dir()
        .join(format!("ket-host-{:016x}", fnv(dir.as_os_str().as_bytes())))
        .join("host.sock"))
}

/// FNV-1a: small, and the same in every build, which a hash that names a
/// socket two builds must agree on has to be. `DefaultHasher` promises
/// neither.
fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |hash, &byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    })
}

/// Which build of ket this is: the executable and when it was written.
///
/// Not a version number, because the case that matters is a developer
/// rebuilding the same version all day. A host whose build differs from a window's is still
/// spoken to while terminals are running in it, and asked to make way once it
/// is idle.
pub fn build_id() -> String {
    let exe = std::env::current_exe().unwrap_or_default();
    let written = std::fs::metadata(&exe)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |since| since.as_secs());
    format!("{}@{written}", exe.display())
}

/// Runs as the host and exits, if this process was started as one.
///
/// Call it first thing in `main`. Returns only when this process is not the
/// host.
pub fn serve_if_asked() {
    if std::env::args().nth(1).as_deref() != Some(SERVE_ARG) {
        return;
    }
    crate::logging::init("info");
    reset_process();
    let code = match server::run() {
        Ok(()) => 0,
        Err(error) => {
            tracing::error!(%error, "ket host failed");
            1
        }
    };
    std::process::exit(code);
}

/// Undoes what the host's launcher may have left it with, before serving.
///
/// The launcher's terminal: the host starts a session of its own, with no
/// controlling terminal. In a process group of its own but still on the
/// terminal a window or the CLI was run from, it handed that terminal to
/// every `zsh -i` it ran as a probe, and zsh, on exiting, handed the terminal
/// back to the host's group rather than the window's. Ctrl-C there then
/// ended the host and every terminal in it, and left the window running.
///
/// Signals it inherited blocked are unblocked, so the handler the server
/// installs for `SIGTERM` can run — see `server::watch_signals`, which is
/// also what overrides an inherited *ignore*.
///
/// And the open-file limit: a host started under launchd's default of 256
/// runs out at a few dozen terminals, each holding the pty three times over
/// (the master, a reader and a writer), and then cannot open another.
fn reset_process() {
    // Fails only for a host that already leads a process group: one started
    // by hand from a shell, which keeps that shell's terminal.
    if let Err(error) = nix::unistd::setsid() {
        tracing::warn!(%error, "ket host: still on its launcher's terminal");
    }

    use nix::sys::signal::{SigSet, SigmaskHow, sigprocmask};
    let _ = sigprocmask(SigmaskHow::SIG_SETMASK, Some(&SigSet::empty()), None);

    use nix::sys::resource::{Resource, getrlimit, setrlimit};
    // macOS refuses a soft limit above `OPEN_MAX` even when the hard limit
    // is unlimited.
    const MOST: u64 = 10_240;
    if let Ok((soft, hard)) = getrlimit(Resource::RLIMIT_NOFILE) {
        let wanted = hard.min(MOST);
        if soft < wanted {
            match setrlimit(Resource::RLIMIT_NOFILE, wanted, hard) {
                Ok(()) => tracing::info!(from = soft, to = wanted, "raised the open-file limit"),
                Err(error) => {
                    tracing::warn!(%error, soft, wanted, "could not raise the open-file limit");
                }
            }
        }
    }
}

pub use wire::{
    AutomationStart, DeviceEntry, DeviceRole, HostedRelay, PhoneReviewComment, WorkSource,
};

/// The phones paired with this data directory's host.
///
/// Asked of the running host, which also knows which are connected; read
/// from the identity files when no host is running.
pub fn devices() -> Result<Vec<DeviceEntry>> {
    if let Some((stream, _, _)) = client::peek()?
        && let Some(devices) = client::ask(stream, &wire::Request::Devices, |reply| match reply {
            wire::Reply::Devices { devices, .. } => Some(devices),
            _ => None,
        })?
    {
        return Ok(devices);
    }
    use base64::Engine;
    let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let roles = identity::load_roles().unwrap_or_default();
    Ok(identity::load()?
        .map(|host| {
            host.grants()
                .iter()
                .map(|grant| DeviceEntry {
                    id: b64.encode(&grant.device),
                    name: grant.name.clone(),
                    paired_at: grant.paired_at,
                    connected: false,
                    role: roles.get(&grant.device).copied(),
                    push: phones::pushes::registered(&grant.device),
                })
                .collect()
        })
        .unwrap_or_default())
}

/// Turns phones on or off in this data directory's host, in place: no
/// restart, and no terminal ends. Turning them on starts a host if none is
/// running — it reads the saved switch as it starts, so the caller saves
/// [`crate::config::PhonesConfig::enabled`] first.
pub fn set_phones(enabled: bool) -> Result<()> {
    let stream = match client::peek()? {
        Some((stream, _, _)) => stream,
        None if enabled => {
            client::connection()?;
            match client::peek()? {
                Some((stream, _, _)) => stream,
                None => return Err(host_error("the host did not start")),
            }
        }
        // No host, and phones off: nothing is serving them.
        None => return Ok(()),
    };
    let error = client::ask(
        stream,
        &wire::Request::Phones { enabled },
        |reply| match reply {
            wire::Reply::Phones { error, .. } => Some(error),
            _ => None,
        },
    )?;
    error.map_or(Ok(()), |error| Err(host_error(error)))
}

pub use wire::PendingPairing;

/// Phones that have paired and are waiting for a person to approve them;
/// none when no host is running.
pub fn pairings() -> Result<(Vec<PendingPairing>, bool)> {
    let Some((stream, _, _)) = client::peek()? else {
        return Ok((Vec::new(), false));
    };
    client::ask(stream, &wire::Request::Pairings, |reply| match reply {
        wire::Reply::Pairings {
            pairings,
            scoped_roles,
        } => Some((pairings, scoped_roles)),
        _ => None,
    })
}

/// Approves or declines a waiting pairing. `false` if it is no longer
/// waiting.
pub fn decide_pairing(id: u64, role: Option<DeviceRole>, scoped_roles: bool) -> Result<bool> {
    let Some((stream, _, _)) = client::peek()? else {
        return Ok(false);
    };
    let request = if scoped_roles {
        wire::Request::DecidePairingRole { id, role }
    } else {
        wire::Request::DecidePairing {
            id,
            approve: role.is_some(),
        }
    };
    client::ask(stream, &request, |reply| match reply {
        wire::Reply::PairingDecided { found } => Some(found),
        _ => None,
    })
}

/// Hands new work to the open ket window, as a phone's is: it makes a
/// worktree in `project`, opens the agent there in a tab and gives it
/// `prompt`, or builds the work from backlog `note` when there is one.
///
/// Returns once a window has it, not once the worktree exists. Fails when
/// no host is running or no window is open to take it.
pub fn start_work(
    project: &str,
    prompt: &str,
    agent: Option<&str>,
    note: Option<&str>,
) -> Result<()> {
    let Some((stream, _, _)) = client::peek()? else {
        return Err(KetError::Conflict(
            "ket is not open; open it, then try again".to_owned(),
        ));
    };
    let request = wire::Request::StartWork {
        project: project.to_owned(),
        prompt: prompt.to_owned(),
        agent: agent.map(str::to_owned),
        note: note.map(str::to_owned),
    };
    let taken = client::ask(stream, &request, |reply| match reply {
        wire::Reply::WorkTaken { taken } => Some(taken),
        _ => None,
    })?;
    if taken {
        Ok(())
    } else {
        Err(KetError::Conflict(
            "no ket window is open to start it in".to_owned(),
        ))
    }
}

pub use wire::{BrowserAction, BrowserAnswer, BrowserTab, ConsoleLine};

/// How long [`browser`] waits for its answer in all: a little longer than
/// the host waits for the window, so the host's word on why is what it
/// hears.
const BROWSER_ASK_WAIT: Duration = Duration::from_secs(25);

/// Has the open ket window do `action` in `worktree`'s browser tab — the
/// Chromium tab there in front, else the latest — and says what the page did.
///
/// Fails, in words for the terminal, when ket is not open, no window is,
/// the window does not answer in time, or the page could not do it.
pub fn browser(worktree: &str, action: BrowserAction) -> Result<BrowserAnswer> {
    let Some((stream, _, _)) = client::peek()? else {
        return Err(KetError::Conflict(
            "ket is not open; open it, then try again".to_owned(),
        ));
    };
    // One request per connection, so any number tells its answer apart.
    const REQ: u64 = 1;
    let request = wire::Request::Browser {
        req: REQ,
        worktree: worktree.to_owned(),
        action,
    };
    let answer = client::ask_within(stream, &request, BROWSER_ASK_WAIT, |reply| match reply {
        wire::Reply::BrowserAnswer { req: REQ, result } => Some(result),
        _ => None,
    })?;
    match answer {
        Some(Ok(answer)) => Ok(answer),
        Some(Err(why)) => Err(KetError::Conflict(why)),
        None => Err(KetError::Conflict(
            "the ket window didn't answer in time".to_owned(),
        )),
    }
}

/// Stops accepting a phone, and ends its session if it has one. `false` if
/// no phone by that id is paired.
pub fn revoke(id: &str) -> Result<bool> {
    if let Some((stream, _, _)) = client::peek()? {
        let request = wire::Request::Revoke { id: id.to_owned() };
        let (found, error) = client::ask(stream, &request, |reply| match reply {
            wire::Reply::Revoked { found, error } => Some((found, error)),
            _ => None,
        })?;
        // A host with no phone side leaves the files to be edited directly.
        if error.is_none() {
            return Ok(found);
        }
    }
    use base64::Engine;
    let Ok(device) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(id.trim()) else {
        return Ok(false);
    };
    let Some(mut host) = identity::load()? else {
        return Ok(false);
    };
    let found = host.revoke(&device);
    if found {
        identity::save(&host)?;
    }
    Ok(found)
}

/// How long [`test_push`] waits: the push service's two tries, and then some.
const TEST_PUSH_WAIT: Duration = Duration::from_secs(30);

/// Pushes the phone `id` a test notification now, connected or not. `Ok`
/// once Apple has taken it; otherwise why not, in words for the person who
/// asked.
pub fn test_push(id: &str) -> Result<()> {
    let Some((stream, _, _)) = client::peek()? else {
        return Err(KetError::Conflict("ket's host isn't running".to_owned()));
    };
    let request = wire::Request::TestPush { id: id.to_owned() };
    let answer = client::ask_within(stream, &request, TEST_PUSH_WAIT, |reply| match reply {
        wire::Reply::PushTested { error } => Some(error),
        _ => None,
    })?;
    match answer {
        Some(None) => Ok(()),
        Some(Some(why)) => Err(KetError::Conflict(why)),
        None => Err(KetError::Conflict(
            "ket's host didn't answer. If ket was just updated, restart its host.".to_owned(),
        )),
    }
}

/// What a running host says about itself.
#[derive(Debug, Clone)]
pub struct Status {
    /// See [`build_id`].
    pub build: String,
    /// Terminals running in it.
    pub live: usize,
}

/// The running host's status, or `None` when no host is listening.
///
/// Never starts one.
pub fn status() -> Result<Option<Status>> {
    Ok(client::peek()?.map(|(_, build, live)| Status { build, live }))
}

/// The pid of the host this process is connected to, for measuring it — see
/// [`crate::overhead`].
///
/// Only a connection already made: never connects, never starts a host. So
/// `None` before this process has opened a terminal, after its host has gone,
/// and with `KET_HOST=0`.
pub fn host_pid() -> Option<i32> {
    client::current_pid()
}

/// Asks the running host to exit, which it does only if no terminal is
/// running in it — or, with `force`, after ending every terminal it runs.
/// Returns whether a host was there to ask; an error if it was asked and is
/// still running.
///
/// Through the socket first, not a signal: a sandboxed shell can drop
/// signals to processes outside it and still report them sent, and a host
/// started from one may have been left ignoring them. But the answer is the
/// host's exit, not the request having been written: a busy host has been
/// seen to take the request and keep running. With `force`, a host still up
/// after [`STOP_WAIT`] is sent `SIGTERM`, then `SIGKILL`.
pub fn stop(force: bool) -> Result<bool> {
    let Some((stream, _, _)) = client::peek()? else {
        return Ok(false);
    };
    let pid = client::peer_pid(&stream);
    client::shutdown(stream.try_clone().map_err(host_error)?, force)?;
    if client::exits(&stream, STOP_WAIT) {
        return Ok(true);
    }
    if force && let Some(pid) = pid {
        tracing::warn!(
            pid,
            "ket host: asked to stop and still running; signalling it"
        );
        // A killed host leaves its socket file. Not removed here: a window
        // may already have started the next host at that path, and a stale
        // file is only a connection refused.
        if client::end_process(pid, STOP_WAIT) {
            return Ok(true);
        }
    }
    Err(host_error(match pid {
        Some(pid) => format!("asked to stop, but still running (pid {pid})"),
        None => "asked to stop, but still running".to_owned(),
    }))
}

/// How long [`stop`] gives the host to exit before it does more, or gives up.
const STOP_WAIT: Duration = Duration::from_secs(5);

/// Hook reports the host has passed on since the last call.
///
/// From agents the host is running, which report to it rather than to the
/// window that launched them. A window drains these beside its own
/// listener's; see [`crate::agent_hooks::Listener::drain`].
pub fn take_hook_reports() -> Vec<crate::agent_hooks::HookReport> {
    std::mem::take(
        &mut *client::HOOK_REPORTS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
    )
}

/// Requests the network inspector has logged since the last call, each
/// with the worktree it was filed under — see [`crate::network`].
pub fn take_network_requests() -> Vec<(String, crate::network::store::RequestSummary)> {
    std::mem::take(
        &mut *client::NETWORK_REQUESTS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
    )
}

/// New work a phone asked for: a worktree in `project`, its agent started on
/// `prompt`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhoneWork {
    /// The project's id.
    pub project: String,
    /// What the agent is to do.
    pub prompt: String,
    /// Which agent, by name; `None` for the project's own.
    pub agent: Option<String>,
    /// The backlog note it is, when a phone started one — see
    /// `wire::Reply::StartWork`.
    pub note: Option<String>,
    /// Who asked for it: a phone, or `ket start` in a terminal.
    pub from: WorkSource,
    /// Selected base for a new worktree.
    pub base: Option<String>,
    /// Session-only model and effort.
    pub model: Option<String>,
    /// Session-only effort.
    pub effort: Option<String>,
    /// An existing worktree, when opening a fresh tab.
    pub worktree: Option<String>,
    /// Whether the fresh tab is a plain shell. With a prompt, the prompt is
    /// the command typed into it.
    pub shell: bool,
    /// The automation this start is, when it is one.
    pub automation: Option<AutomationStart>,
}

/// The work phones have asked this window to start since the last call. The
/// host sends each request to one window only.
pub fn take_phone_work() -> Vec<PhoneWork> {
    std::mem::take(
        &mut *client::PHONE_WORK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
    )
}

/// A terminal a phone asked this window to start fresh in place, its session
/// having gone cold — see [`take_phone_fresh`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhoneFresh {
    /// Answered with [`finish_phone_fresh`].
    pub req: u64,
    /// The terminal's pane key.
    pub key: String,
    /// The cold session the phone was shown.
    pub session: String,
    /// When that session's last request was, as the phone was shown it.
    pub since_ms: u64,
}

/// The oldest terminal a phone asked this window to start a fresh session
/// beside.
pub fn take_phone_fresh() -> Option<PhoneFresh> {
    let mut freshes = client::PHONE_FRESHES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (!freshes.is_empty()).then(|| freshes.remove(0))
}

/// Tells the host which tab a phone's Start fresh opened, by its pane key,
/// or why none was.
pub fn finish_phone_fresh(req: u64, outcome: std::result::Result<String, String>) {
    if let Some(conn) = client::current() {
        let (key, error) = match outcome {
            Ok(key) => (Some(key), None),
            Err(why) => (None, Some(why)),
        };
        let _ = conn.request(&wire::Request::FreshResult { req, key, error });
    }
}

/// A phone's ask that a tab's task move to another agent, with the brief
/// the phone showed — see [`take_phone_switch`] and `crate::handoff`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhoneSwitch {
    /// Answered with [`finish_phone_switch`].
    pub req: u64,
    /// The old agent's pane key.
    pub key: String,
    /// The agent to open.
    pub agent: String,
    /// The model to open it on; `None` for its own default.
    pub model: Option<String>,
    /// The effort to open it on; `None` for its own default.
    pub effort: Option<String>,
    /// The brief, typed into the new agent as its first message.
    pub text: String,
    /// In a new tab beside the old one, rather than in its place.
    pub beside: bool,
    /// The session the old tab held as the phone asked, where the host knew.
    pub session: Option<String>,
}

/// The oldest switch a phone asked of this window.
pub fn take_phone_switch() -> Option<PhoneSwitch> {
    let mut switches = client::PHONE_SWITCHES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (!switches.is_empty()).then(|| switches.remove(0))
}

/// Tells the host which tab a phone's switch opened the new agent in, by
/// its pane key, or why none was.
pub fn finish_phone_switch(req: u64, outcome: std::result::Result<String, String>) {
    if let Some(conn) = client::current() {
        let (key, error) = match outcome {
            Ok(key) => (Some(key), None),
            Err(why) => (None, Some(why)),
        };
        let _ = conn.request(&wire::Request::SwitchResult { req, key, error });
    }
}

/// The oldest worktree a phone asked this window to merge. Later requests
/// remain queued until the current desktop confirmation is resolved.
pub fn take_phone_merge() -> Option<String> {
    let mut merges = client::PHONE_MERGES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (!merges.is_empty()).then(|| merges.remove(0))
}

/// The oldest of a phone's Fix checks with agent for this window: the
/// worktree, and the message the host made of its failed checks, to type
/// into its agent.
pub fn take_phone_fix_checks() -> Option<(u64, String, String)> {
    let mut asked = client::PHONE_FIX_CHECKS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (!asked.is_empty()).then(|| asked.remove(0))
}

/// A phone's Address comments with agent for a pull request no worktree has
/// — see [`take_phone_pull_request`].
#[derive(Debug, Clone)]
pub struct PhonePullRequest {
    /// Answered with [`finish_phone_fix_checks`].
    pub req: u64,
    /// The project's id.
    pub project: String,
    /// The pull request's branch, to make the worktree on.
    pub branch: String,
    /// What the worktree's agent is told.
    pub prompt: String,
}

/// The oldest pull request whose comments a phone asked this window to hand
/// to an agent in a worktree made on its branch.
pub fn take_phone_pull_request() -> Option<PhonePullRequest> {
    let mut asked = client::PHONE_PULL_REQUESTS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (!asked.is_empty()).then(|| asked.remove(0))
}

/// Answers the host's waiting phone once its failed checks reached an agent,
/// or says why the window could not start one.
pub fn finish_phone_fix_checks(req: u64, error: Option<String>) {
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::FixChecksResult { req, error });
    }
}

/// A phone's comments on a worktree's diff, for this window to send to the
/// worktree's agent as one review — see [`take_phone_review`].
#[derive(Debug, Clone)]
pub struct PhoneReview {
    /// Answered with [`finish_phone_review`].
    pub req: u64,
    /// The worktree's id.
    pub worktree: String,
    /// The branch the phone's diff was read against; `None` for a
    /// checkout's uncommitted changes.
    pub base: Option<String>,
    /// The comments, in the order they were written.
    pub comments: Vec<PhoneReviewComment>,
    /// Unix milliseconds after which the phone has been told it did not go,
    /// and it is dropped rather than sent.
    pub until_ms: u64,
}

/// The oldest of the reviews phones asked this window to send.
pub fn take_phone_review() -> Option<PhoneReview> {
    let mut asked = client::PHONE_REVIEWS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (!asked.is_empty()).then(|| asked.remove(0))
}

/// Answers the host's waiting phone once its review reached the agent, or
/// says why it could not.
pub fn finish_phone_review(req: u64, error: Option<String>) {
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::SendReviewResult { req, error });
    }
}

/// A worktree a phone asked this window to delete — see
/// [`take_phone_delete`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhoneDelete {
    /// Answered with [`finish_phone_delete`].
    pub req: u64,
    /// The worktree's id.
    pub worktree: String,
    /// Delete it even though work would be lost, as Delete anyway does.
    pub force: bool,
}

/// The oldest of the deletes phones asked this window for.
pub fn take_phone_delete() -> Option<PhoneDelete> {
    let mut asked = client::PHONE_DELETES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (!asked.is_empty()).then(|| asked.remove(0))
}

/// Answers the host's waiting phone: the worktree is gone, keeping the
/// branch named when it has unmerged commits, or why it is not.
pub fn finish_phone_delete(req: u64, outcome: std::result::Result<Option<String>, String>) {
    if let Some(conn) = client::current() {
        let (error, kept_branch) = match outcome {
            Ok(kept) => (None, kept),
            Err(why) => (Some(why), None),
        };
        let _ = conn.request(&wire::Request::DeleteWorkResult {
            req,
            error,
            kept_branch,
        });
    }
}

/// The oldest of the asleep tabs phones asked this window to wake: the
/// host's request number, and the tab's key.
pub fn take_phone_wake() -> Option<(u64, String)> {
    let mut asked = client::PHONE_WAKES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    (!asked.is_empty()).then(|| asked.remove(0))
}

/// The worktrees phones opened, or opened the pull request of, since the
/// window last looked, by id: their projects' pull requests are read every
/// minute for a while.
pub fn take_phone_looks() -> Vec<String> {
    std::mem::take(
        &mut *client::PHONE_LOOKS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
    )
}

/// Tells the host's waiting phone why an asleep tab stays asleep. A wake
/// that works needs no answer: the host sees the terminal opened under the
/// tab's key.
pub fn finish_phone_wake(req: u64, error: String) {
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::WakeResult {
            req,
            error: Some(error),
        });
    }
}

/// Something `ket browser` asked of a browser tab in this window — see
/// [`take_browser_asks`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BrowserAsk {
    /// Answered with [`finish_browser`].
    pub req: u64,
    /// The worktree whose tab it is for.
    pub worktree: String,
    /// What to do.
    pub action: BrowserAction,
}

/// What `ket browser` has asked of this window's browser tabs since the last
/// call, oldest first. The host sends each to one window only.
pub fn take_browser_asks() -> Vec<BrowserAsk> {
    std::mem::take(
        &mut *client::BROWSER_ASKS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
    )
}

/// Answers the host's waiting `ket browser`: what the page did, or why it
/// could not, as the terminal is to print it.
pub fn finish_browser(req: u64, result: std::result::Result<BrowserAnswer, String>) {
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::BrowserResult { req, result });
    }
}

/// Whether the host has said ket's store changed under this window's
/// sidebar since the last call — a phone pinned a worktree — so the sidebar
/// is to be read again.
pub fn take_worktrees_changed() -> bool {
    client::WORKTREES_CHANGED.swap(false, std::sync::atomic::Ordering::AcqRel)
}

/// Whether a phone has asked this window for anything since the last call —
/// work to start, a merge, a delete, a wake, or the store's worktrees
/// changing — or a terminal has asked something of a browser tab. The window looks at the queues on its tick; this is for looking
/// sooner, so a task started from a phone is not left waiting out the tick.
pub fn take_phone_asked() -> bool {
    client::PHONE_ASKED.swap(false, std::sync::atomic::Ordering::AcqRel)
}

/// Resolves as soon as something is asked of this window, for a window that
/// waits on its tick and this together and looks at whichever comes first: a
/// terminal's `ket browser` is then answered at once, not up to a tick later.
/// It can resolve with nothing asked; [`take_phone_asked`] says.
pub async fn phone_asked() {
    client::PHONE_WAKE.notified().await;
}

/// The host's newest agent status snapshot, if one has arrived since the last
/// call. See [`crate::agent_status`]: for the terminals the host runs, this
/// is the status, and a window reapplying the raw hooks itself would be a
/// second authority drifting from the first.
pub fn take_agent_status() -> Option<crate::agent_status::AgentStatusSnapshot> {
    client::AGENT_STATUS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .1
        .take()
}

/// Tells the host where this window's worktrees are, so it can place a Codex
/// report by its working directory. Kept and sent again on every new
/// connection; sent now only if the list changed and a host is connected.
pub fn publish_worktrees(worktrees: Vec<(String, PathBuf)>) {
    {
        let mut published = client::WORKTREES
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if *published == worktrees {
            return;
        }
        published.clone_from(&worktrees);
    }
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::Worktrees { worktrees });
    }
}

/// Tells the host the agents' plan usage, for phones — see
/// [`wire::Request::Usage`]. Kept and sent again on every new connection;
/// sent now only if it changed and a host is connected.
pub fn publish_usage(providers: Vec<crate::rate_limits::ProviderSnapshot>) {
    {
        let mut published = client::USAGE
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if *published == providers {
            return;
        }
        published.clone_from(&providers);
    }
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::Usage { providers });
    }
}

/// Tells the host which agents this window can start, for phones — see
/// [`wire::Request::Agents`]. Kept and sent again on every new connection;
/// sent now only if it changed and a host is connected.
pub fn publish_agents(names: Vec<String>) {
    {
        let mut published = client::AGENTS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if *published == names {
            return;
        }
        published.clone_from(&names);
    }
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::Agents { names });
    }
}

/// The agents this window last told the host it can start — see
/// [`publish_agents`]. Empty until the first is published.
pub fn published_agents() -> Vec<String> {
    client::AGENTS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone()
}

/// Tells the host the pull requests this window's worktrees are open as,
/// for phones — see [`wire::Request::PullRequests`]. Kept and sent again on
/// every new connection; sent now only if they changed and a host is
/// connected. The first is always sent, even when there are none: the host
/// may still hold what a window before this one told it.
pub fn publish_pull_requests(pull_requests: Vec<(String, crate::github::PullRequestStatus)>) {
    {
        let mut published = client::PULL_REQUESTS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if published.as_ref() == Some(&pull_requests) {
            return;
        }
        *published = Some(pull_requests.clone());
    }
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::PullRequests { pull_requests });
    }
}

/// Tells the host which tabs this window has put to sleep, for phones — see
/// [`wire::Request::Asleep`]. Kept and sent again on every new connection;
/// sent now only if the set changed and a host is connected. The first is
/// always sent, even when there are none, as pull requests are.
pub fn publish_asleep(tabs: Vec<wire::AsleepTab>) {
    {
        let mut published = client::ASLEEP
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if published.as_ref() == Some(&tabs) {
            return;
        }
        *published = Some(tabs.clone());
    }
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::Asleep { tabs });
    }
}

/// Tells the host the theme this window is drawn in, for phones — see
/// [`wire::Request::Theme`]. Kept and sent again on every new connection;
/// sent now only if it changed and a host is connected.
pub fn publish_theme(theme: crate::theme::Theme) {
    {
        let mut published = client::THEME
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if *published == Some(theme) {
            return;
        }
        *published = Some(theme);
    }
    if let Some(conn) = client::current() {
        let _ = conn.request(&wire::Request::Theme {
            theme: Box::new(theme),
        });
    }
}

/// Tells the host an interrupt was typed into one of its terminals: `cancel`
/// for `Ctrl-C`, a latched verdict; otherwise Escape's guess. Returns whether
/// a host was connected to hear it.
pub fn interrupt(pane: &str, cancel: bool) -> bool {
    client::current().is_some_and(|conn| {
        conn.request(&wire::Request::Interrupt {
            pane: pane.to_owned(),
            cancel,
        })
        .is_ok()
    })
}

/// Tells the host one of its terminals is in front of a person in this
/// window, so what its agent last said is read everywhere. Returns whether a
/// host was connected to hear it.
pub fn seen(pane: &str) -> bool {
    client::current().is_some_and(|conn| {
        conn.request(&wire::Request::Seen {
            pane: pane.to_owned(),
        })
        .is_ok()
    })
}

/// Ends a command an agent left running in the background, which pane
/// `pane`'s status lists with this pid and start. Returns whether a host was
/// connected to hear it.
pub fn stop_job(pane: &str, pid: i32, started_at_ms: u64) -> bool {
    client::current().is_some_and(|conn| {
        conn.request(&wire::Request::StopJob {
            pane: pane.to_owned(),
            pid,
            started_at_ms,
        })
        .is_ok()
    })
}

/// Marks a worktree unread at the host, for every window and phone, or
/// takes the mark off. Returns whether a host was connected to hear it.
pub fn mark_unread(worktree: &str, unread: bool) -> bool {
    client::current().is_some_and(|conn| {
        conn.request(&wire::Request::MarkUnread {
            worktree: worktree.to_owned(),
            unread,
        })
        .is_ok()
    })
}

/// Status lines the host has passed on since the last call. See
/// [`take_hook_reports`].
pub fn take_status_lines() -> Vec<crate::agent_hooks::StatusLine> {
    std::mem::take(
        &mut *client::STATUS_LINES
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner),
    )
}

/// Builds an error about the host, for a person to read.
fn host_error(why: impl std::fmt::Display) -> KetError {
    KetError::io(
        dir().unwrap_or_default(),
        std::io::Error::other(format!("ket host: {why}")),
    )
}
