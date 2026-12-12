//! A window's connection to the host.
//!
//! One per process, shared by every terminal in it. A reader thread takes
//! frames off the socket and applies them to the terminal they are for;
//! requests go out under a lock. Starting the host when there is none is done
//! here too: see [`connection`].

use std::collections::HashMap;
use std::io;
use std::os::unix::net::UnixStream;
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use super::wire::{self, Frame, Reply, Request};
use super::{SERVE_ARG, host_error};
use crate::Result;
use crate::agent_status::AgentStatusSnapshot;
use crate::terminal::remote::Shared;
use crate::terminal::{StopOutcome, TerminalSpec};

/// How long a window waits for the host to answer an open.
const OPEN_TIMEOUT: Duration = Duration::from_secs(10);

/// How long a window waits for a host it has just started to listen.
const START_TIMEOUT: Duration = Duration::from_secs(5);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

type Opening = SyncSender<std::result::Result<Arc<Shared>, String>>;

/// This process's connection to the host.
pub(crate) struct Connection {
    writer: Mutex<UnixStream>,
    /// Which connection of this process's this is: later ones are higher.
    serial: u64,
    alive: AtomicBool,
    next_req: AtomicU64,
    /// Opens waiting for their reply, with the spec they asked for.
    opening: Mutex<HashMap<u64, (TerminalSpec, Opening)>>,
    stopping: Mutex<HashMap<u64, std::sync::mpsc::SyncSender<StopOutcome>>>,
    /// Terminals this process is showing, by the host's id.
    terminals: Mutex<HashMap<u64, Weak<Shared>>>,
    /// The host's process, from the kernel when the socket connected — see
    /// [`super::host_pid`].
    pid: Option<i32>,
}

static CONNECTION: Mutex<Option<Arc<Connection>>> = Mutex::new(None);

/// Hook reports and status lines the host has passed on, until the window
/// takes them — see [`super::take_hook_reports`].
pub(crate) static HOOK_REPORTS: Mutex<Vec<crate::agent_hooks::HookReport>> = Mutex::new(Vec::new());
/// See [`HOOK_REPORTS`].
pub(crate) static STATUS_LINES: Mutex<Vec<crate::agent_hooks::StatusLine>> = Mutex::new(Vec::new());
/// Requests the network inspector logged, by worktree, until the window
/// takes them — see [`super::take_network_requests`].
pub(crate) static NETWORK_REQUESTS: Mutex<Vec<(String, crate::network::store::RequestSummary)>> =
    Mutex::new(Vec::new());
/// The host's newest status snapshot, until the window takes it — see
/// [`super::take_agent_status`]. Each one replaces the last, unless it came
/// over a connection older than the one the held snapshot came over: that
/// is the serial beside it.
///
/// A connection whose send failed is replaced while its reader may still be
/// draining what the host sent it first, and a snapshot from there would
/// roll the window back past the new connection's.
pub(crate) static AGENT_STATUS: Mutex<(u64, Option<AgentStatusSnapshot>)> = Mutex::new((0, None));
/// Work phones asked this window to start — see [`super::take_phone_work`].
pub(crate) static PHONE_WORK: Mutex<Vec<super::PhoneWork>> = Mutex::new(Vec::new());
/// Worktrees phones asked this window to merge — see [`super::take_phone_merge`].
pub(crate) static PHONE_MERGES: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Worktrees whose failed checks phones asked this window to hand to their
/// agents — see [`super::take_phone_fix_checks`].
pub(crate) static PHONE_FIX_CHECKS: Mutex<Vec<(u64, String, String)>> = Mutex::new(Vec::new());
/// Pull requests no worktree has, whose comments phones asked this window to
/// hand to an agent in one made for them — see
/// [`super::take_phone_pull_request`].
pub(crate) static PHONE_PULL_REQUESTS: Mutex<Vec<super::PhonePullRequest>> = Mutex::new(Vec::new());
/// Reviews phones asked this window to send to their worktrees' agents — see
/// [`super::take_phone_review`].
pub(crate) static PHONE_REVIEWS: Mutex<Vec<super::PhoneReview>> = Mutex::new(Vec::new());
/// Worktrees phones asked this window to delete — see
/// [`super::take_phone_delete`].
pub(crate) static PHONE_DELETES: Mutex<Vec<super::PhoneDelete>> = Mutex::new(Vec::new());
/// Terminals phones asked this window to start fresh in place — see
/// [`super::take_phone_fresh`].
pub(crate) static PHONE_FRESHES: Mutex<Vec<super::PhoneFresh>> = Mutex::new(Vec::new());
/// The switches phones asked of this window, oldest first — see
/// [`super::take_phone_switch`].
pub(crate) static PHONE_SWITCHES: Mutex<Vec<super::PhoneSwitch>> = Mutex::new(Vec::new());
/// Asleep tabs phones asked this window to wake, each with the host's
/// request number — see [`super::take_phone_wake`].
pub(crate) static PHONE_WAKES: Mutex<Vec<(u64, String)>> = Mutex::new(Vec::new());
/// What `ket browser` asked of this window's browser tabs, each with the
/// host's request number — see [`super::take_browser_asks`].
pub(crate) static BROWSER_ASKS: Mutex<Vec<super::BrowserAsk>> = Mutex::new(Vec::new());
/// Worktrees phones opened since the window last looked — see
/// [`super::take_phone_looks`].
pub(crate) static PHONE_LOOKS: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Whether the host has said the store's worktrees changed since the window
/// last looked — see [`super::take_worktrees_changed`].
pub(crate) static WORKTREES_CHANGED: AtomicBool = AtomicBool::new(false);
/// Whether a phone has asked this window for anything since the window last
/// looked — work to start, a merge, a delete, a wake, or a terminal's `ket
/// browser` — see
/// [`super::take_phone_asked`]. The queues above hold what; this says to
/// look at them now rather than on the next tick.
pub(crate) static PHONE_ASKED: AtomicBool = AtomicBool::new(false);
/// Wakes a window waiting in [`super::phone_asked`] the moment
/// [`PHONE_ASKED`] is raised, rather than on its next tick.
pub(crate) static PHONE_WAKE: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// Raises [`PHONE_ASKED`] and wakes the window to look.
fn ask_window() {
    PHONE_ASKED.store(true, Ordering::Release);
    PHONE_WAKE.notify_one();
}
/// The serial the next [`Connection`] gets. See [`AGENT_STATUS`].
static NEXT_SERIAL: AtomicU64 = AtomicU64::new(1);
/// This window's worktrees, as last published — sent again on every new
/// connection, since a host keeps each window's list only while it is
/// connected.
pub(crate) static WORKTREES: Mutex<Vec<(String, PathBuf)>> = Mutex::new(Vec::new());
/// The agents' plan usage, as last published — like [`WORKTREES`], sent
/// again on every new connection.
pub(crate) static USAGE: Mutex<Vec<crate::rate_limits::ProviderSnapshot>> = Mutex::new(Vec::new());
/// The agents this window can start, as last published — like [`USAGE`].
pub(crate) static AGENTS: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// The theme this window is drawn in, as last published — like [`USAGE`].
pub(crate) static THEME: Mutex<Option<crate::theme::Theme>> = Mutex::new(None);
/// The worktrees' pull requests, as last published — like [`USAGE`], but
/// `None` until the first, so that finding none is still sent.
pub(crate) static PULL_REQUESTS: Mutex<Option<Vec<(String, crate::github::PullRequestStatus)>>> =
    Mutex::new(None);
/// The tabs this window has put to sleep, as last published — like
/// [`PULL_REQUESTS`], `None` until the first, so that none is still sent.
pub(crate) static ASLEEP: Mutex<Option<Vec<wire::AsleepTab>>> = Mutex::new(None);

/// The connection to the host, if there is one now. Never starts a host:
/// for telling it something that only matters if it is running.
pub(crate) fn current() -> Option<Arc<Connection>> {
    lock(&CONNECTION)
        .as_ref()
        .filter(|conn| conn.alive())
        .cloned()
}

/// The connected host's pid, without waiting.
///
/// `try_lock` rather than [`current`]'s lock: [`connection`] holds the slot
/// for the whole of [`establish`], which can be seconds while a host starts,
/// and this is asked from the window's thread. While the slot is held there is
/// no live connection to name anyway.
pub(crate) fn current_pid() -> Option<i32> {
    let slot = match CONNECTION.try_lock() {
        Ok(slot) => slot,
        Err(std::sync::TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
        Err(std::sync::TryLockError::WouldBlock) => return None,
    };
    slot.as_ref()
        .filter(|conn| conn.alive())
        .and_then(|conn| conn.pid)
}

/// The connection to the host, made — and the host started — if need be.
pub(crate) fn connection() -> Result<Arc<Connection>> {
    let mut slot = lock(&CONNECTION);
    if let Some(conn) = slot.as_ref()
        && conn.alive()
    {
        return Ok(conn.clone());
    }
    let conn = establish()?;
    *slot = Some(conn.clone());
    Ok(conn)
}

/// Connects, starting a host if none answers, and replacing one from another
/// build if it is idle.
fn establish() -> Result<Arc<Connection>> {
    let socket = super::socket_path()?;
    let mine = super::build_id();
    let mut replaced = false;

    for _ in 0..3 {
        let Ok(stream) = UnixStream::connect(&socket) else {
            let exited = start_host()?;
            if !wait_for(&socket, &exited, START_TIMEOUT) {
                return Err(host_error(
                    "the host exited on starting; see host.log beside its lock",
                ));
            }
            continue;
        };
        let (stream, build, live) = hello(stream, &mine).map_err(host_error)?;
        if build != mine && live == 0 && !replaced {
            // An idle host from another build: ask it to go, and start ours.
            let conn = Connection::start(stream)?;
            conn.request(&Request::Shutdown { force: false })?;
            conn.alive.store(false, Ordering::Release);
            wait_gone(&socket, START_TIMEOUT);
            replaced = true;
            continue;
        }
        let conn = Connection::start(stream)?;
        let worktrees = lock(&WORKTREES).clone();
        if !worktrees.is_empty() {
            // Only for placing Codex reports; a connection that cannot take
            // it will fail on its next request anyway.
            let _ = conn.request(&Request::Worktrees { worktrees });
        }
        let providers = lock(&USAGE).clone();
        if !providers.is_empty() {
            let _ = conn.request(&Request::Usage { providers });
        }
        let names = lock(&AGENTS).clone();
        if !names.is_empty() {
            let _ = conn.request(&Request::Agents { names });
        }
        if let Some(theme) = *lock(&THEME) {
            let _ = conn.request(&Request::Theme {
                theme: Box::new(theme),
            });
        }
        // Even none: a host that outlived an earlier window may still hold
        // pull requests since closed.
        if let Some(pull_requests) = lock(&PULL_REQUESTS).clone() {
            let _ = conn.request(&Request::PullRequests { pull_requests });
        }
        if let Some(tabs) = lock(&ASLEEP).clone() {
            let _ = conn.request(&Request::Asleep { tabs });
        }
        return Ok(conn);
    }
    Err(host_error("could not reach or start the host"))
}

/// Connects to a running host without starting one: the stream, its build
/// and how many terminals it is running.
pub(crate) fn peek() -> Result<Option<(UnixStream, String, usize)>> {
    let Ok(stream) = UnixStream::connect(super::socket_path()?) else {
        return Ok(None);
    };
    let (stream, build, live) = hello(stream, &super::build_id()).map_err(host_error)?;
    Ok(Some((stream, build, live)))
}

/// Asks the host on a stream from [`peek`] for a pairing code.
pub(crate) fn pairing_code(stream: UnixStream) -> Result<String> {
    let mut writer = stream.try_clone().map_err(host_error)?;
    wire::send(
        &mut writer,
        &wire::json(&Request::PairingCode).map_err(host_error)?,
    )
    .map_err(host_error)?;
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .map_err(host_error)?;
    let mut reader = &stream;
    // Whatever else the host has queued for a new window — hook traffic —
    // comes first, and is not this caller's.
    loop {
        if let Frame::Json(body) = wire::read(&mut reader).map_err(host_error)?
            && let Ok(Reply::PairingCode { code, error }) = serde_json::from_slice(&body)
        {
            return code.ok_or_else(|| host_error(error.unwrap_or_default()));
        }
    }
}

/// Sends `request` down a stream from [`peek`] and waits for the reply
/// `pick` accepts, skipping whatever else the host has queued for a new
/// connection.
pub(crate) fn ask<T>(
    stream: UnixStream,
    request: &Request,
    pick: impl Fn(Reply) -> Option<T>,
) -> Result<T> {
    let mut writer = stream.try_clone().map_err(host_error)?;
    wire::send(&mut writer, &wire::json(request).map_err(host_error)?).map_err(host_error)?;
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .map_err(host_error)?;
    let mut reader = &stream;
    loop {
        if let Frame::Json(body) = wire::read(&mut reader).map_err(host_error)?
            && let Ok(reply) = serde_json::from_slice(&body)
            && let Some(answer) = pick(reply)
        {
            return Ok(answer);
        }
    }
}

/// [`ask`], with `within` for the whole wait rather than for each read: the
/// host sends a connection its broadcasts as well as the answer, so a request
/// that is never answered — by a host from before it, which skips it — would
/// otherwise be waited on for as long as anything else keeps arriving.
/// `None` once `within` has passed with no answer — however far the request
/// got out, or the frame being read got in, by then.
pub(crate) fn ask_within<T>(
    stream: UnixStream,
    request: &Request,
    within: Duration,
    pick: impl Fn(Reply) -> Option<T>,
) -> Result<Option<T>> {
    let late = |error: &io::Error| {
        matches!(
            error.kind(),
            io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
        )
    };
    let mut bounded = Until {
        stream: &stream,
        deadline: Instant::now() + within,
    };
    match wire::send(&mut bounded, &wire::json(request).map_err(host_error)?) {
        Ok(()) => {}
        Err(error) if late(&error) => return Ok(None),
        Err(error) => return Err(host_error(error)),
    }
    loop {
        match wire::read(&mut bounded) {
            Ok(Frame::Json(body)) => {
                if let Ok(reply) = serde_json::from_slice(&body)
                    && let Some(answer) = pick(reply)
                {
                    return Ok(Some(answer));
                }
            }
            Ok(_) => {}
            Err(error) if late(&error) => return Ok(None),
            Err(error) => return Err(host_error(error)),
        }
    }
}

/// A stream whose every read and write is given only what is left before
/// `deadline`, and fails as timed out once nothing is. A frame is many reads,
/// so a socket timeout set once per frame bounds only the gap between bytes:
/// a peer trickling one under it could hold the reader for as long as it
/// liked, and one that never reads could hold a writer forever.
struct Until<'a> {
    stream: &'a UnixStream,
    deadline: Instant,
}

impl Until<'_> {
    fn left(&self) -> io::Result<Duration> {
        Some(self.deadline.saturating_duration_since(Instant::now()))
            .filter(|left| !left.is_zero())
            .ok_or_else(|| io::ErrorKind::TimedOut.into())
    }
}

impl io::Read for Until<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.stream.set_read_timeout(Some(self.left()?))?;
        io::Read::read(&mut self.stream, buf)
    }
}

impl io::Write for Until<'_> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.stream.set_write_timeout(Some(self.left()?))?;
        io::Write::write(&mut self.stream, buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        io::Write::flush(&mut self.stream)
    }
}

/// Sends a shutdown request down a stream from [`peek`].
pub(crate) fn shutdown(mut stream: UnixStream, force: bool) -> Result<()> {
    wire::send(
        &mut stream,
        &wire::json(&Request::Shutdown { force }).map_err(host_error)?,
    )
    .map_err(host_error)
}

/// Whether the host at the other end of `stream` goes within `within`: its
/// end of the socket closes when it exits.
///
/// Reads, and drops, whatever the host sends meanwhile. A host greets a new
/// connection with its whole status and hook backlog, and a busy one keeps
/// broadcasting; one left writing to a connection nobody reads can block
/// there instead of reading the request that would end it.
pub(crate) fn exits(stream: &UnixStream, within: Duration) -> bool {
    use std::io::Read;
    let deadline = Instant::now() + within;
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() || stream.set_read_timeout(Some(left)).is_err() {
            return false;
        }
        match (&*stream).read(&mut buffer) {
            Ok(0) => return true,
            Ok(_) => {}
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::Interrupted
                ) => {}
            Err(_) => return true,
        }
    }
}

/// The process at the other end of `stream`, from the kernel.
#[cfg(target_os = "macos")]
pub(crate) fn peer_pid(stream: &UnixStream) -> Option<i32> {
    use nix::sys::socket::{getsockopt, sockopt::LocalPeerPid};
    getsockopt(stream, LocalPeerPid).ok().filter(|pid| *pid > 0)
}

/// Not asked for off macOS yet; a host that ignores its socket stays up.
#[cfg(not(target_os = "macos"))]
pub(crate) fn peer_pid(_stream: &UnixStream) -> Option<i32> {
    None
}

/// Ends process `pid` with `SIGTERM`, then `SIGKILL` if it is still there
/// after `grace`. Whether it is gone afterwards.
#[cfg(target_os = "macos")]
pub(crate) fn end_process(pid: i32, grace: Duration) -> bool {
    use nix::sys::signal::{Signal, kill};
    use nix::unistd::Pid;
    let pid = Pid::from_raw(pid);
    let gone = |within: Duration| {
        let deadline = Instant::now() + within;
        loop {
            // Signal 0 checks without sending; `ESRCH` is the process gone.
            if kill(pid, None) == Err(nix::errno::Errno::ESRCH) {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    };
    let _ = kill(pid, Signal::SIGTERM);
    if gone(grace) {
        return true;
    }
    let _ = kill(pid, Signal::SIGKILL);
    gone(Duration::from_secs(2))
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn end_process(_pid: i32, _grace: Duration) -> bool {
    false
}

/// Says hello and reads the welcome.
fn hello(stream: UnixStream, build: &str) -> io::Result<(UnixStream, String, usize)> {
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    let mut writer = stream.try_clone()?;
    wire::send(
        &mut writer,
        &wire::json(&Request::Hello {
            protocol: wire::PROTOCOL,
            build: build.to_owned(),
        })?,
    )?;
    let mut reader = &stream;
    match wire::read(&mut reader)? {
        Frame::Json(body) => match serde_json::from_slice(&body) {
            Ok(Reply::Welcome { build, live, .. }) => {
                // Fails with EINVAL on macOS if the host has already hung up.
                // The caller needs the welcome, not this error.
                let _ = stream.set_read_timeout(None);
                Ok((stream, build, live))
            }
            _ => Err(io::Error::other("expected a welcome")),
        },
        _ => Err(io::Error::other("expected a welcome")),
    }
}

/// Starts this binary as the host, detached from this process.
///
/// Its own process name, `ket-host`, and its output goes to a log beside the
/// socket. It leaves this process's terminal session itself, on starting —
/// see `reset_process` in `host.rs` — which is why it is not spawned into a
/// process group of its own: a group leader cannot start a session.
///
/// Returns a flag that is set when the process exits, so a window waiting for
/// a host that failed on starting stops waiting straight away.
fn start_host() -> Result<Arc<AtomicBool>> {
    let dir = super::dir()?;
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&dir)
            .map_err(host_error)?;
    }
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("host.log"))
        .map_err(host_error)?;
    let exe = std::env::current_exe().map_err(host_error)?;
    let mut child = Command::new(exe)
        // Its own name, so it is not caught by anything aimed at the app:
        // `pkill ket-ui`, or Force Quit on ket in Activity Monitor, would
        // otherwise end every terminal in every project along with the window.
        .arg0("ket-host")
        .arg(SERVE_ARG)
        .current_dir(&dir)
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(host_error)?)
        .stderr(log)
        .spawn()
        .map_err(host_error)?;
    // Reaped whenever it exits, so it is never left a zombie of this process.
    let exited = Arc::new(AtomicBool::new(false));
    let flag = exited.clone();
    let _ = std::thread::Builder::new()
        .name("ket-host-reap".into())
        .spawn(move || {
            let _ = child.wait();
            flag.store(true, Ordering::Release);
        });
    Ok(exited)
}

/// Waits for the socket to answer. `false` if the host exited instead.
fn wait_for(socket: &std::path::Path, exited: &AtomicBool, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if UnixStream::connect(socket).is_ok() {
            return true;
        }
        if exited.load(Ordering::Acquire) {
            // One more look: a host that lost the race to another exits at
            // once, and the winner may be listening by now.
            return UnixStream::connect(socket).is_ok();
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    true
}

fn wait_gone(socket: &std::path::Path, timeout: Duration) {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline && UnixStream::connect(socket).is_ok() {
        std::thread::sleep(Duration::from_millis(25));
    }
}

impl Connection {
    fn start(stream: UnixStream) -> Result<Arc<Self>> {
        let reader = stream.try_clone().map_err(host_error)?;
        let pid = peer_pid(&stream);
        let conn = Arc::new(Self {
            pid,
            writer: Mutex::new(stream),
            serial: NEXT_SERIAL.fetch_add(1, Ordering::Relaxed),
            alive: AtomicBool::new(true),
            next_req: AtomicU64::new(1),
            opening: Mutex::new(HashMap::new()),
            stopping: Mutex::new(HashMap::new()),
            terminals: Mutex::new(HashMap::new()),
        });
        let weak = Arc::downgrade(&conn);
        std::thread::Builder::new()
            .name("ket-host-client".into())
            .spawn(move || read_loop(&weak, reader))
            .map_err(host_error)?;
        Ok(conn)
    }

    pub(crate) fn alive(&self) -> bool {
        self.alive.load(Ordering::Acquire)
    }

    fn send(&self, frame: &[u8]) -> Result<()> {
        if !self.alive() {
            return Err(host_error("the connection to the host is closed"));
        }
        wire::send(&mut *lock(&self.writer), frame).map_err(|error| {
            self.alive.store(false, Ordering::Release);
            host_error(error)
        })
    }

    pub(crate) fn request(&self, request: &Request) -> Result<()> {
        self.send(&wire::json(request).map_err(host_error)?)
    }

    pub(crate) fn input(&self, id: u64, bytes: &[u8]) -> Result<()> {
        self.send(&wire::input(id, bytes))
    }

    /// Requests a graceful stop and waits for the host's lease check.
    pub(crate) fn stop(&self, id: u64, grace: Duration) -> Result<StopOutcome> {
        let req = self.next_req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = sync_channel(1);
        lock(&self.stopping).insert(req, tx);
        if let Err(error) = self.request(&Request::Stop {
            req,
            id,
            grace_ms: grace.as_millis().try_into().unwrap_or(u64::MAX),
        }) {
            lock(&self.stopping).remove(&req);
            return Err(error);
        }
        match rx.recv_timeout(OPEN_TIMEOUT) {
            Ok(outcome) => Ok(outcome),
            Err(_) => {
                lock(&self.stopping).remove(&req);
                Err(host_error("no answer to a stop"))
            }
        }
    }

    /// Starts or adopts a terminal, and waits for it to exist.
    pub(crate) fn open(self: &Arc<Self>, spec: &TerminalSpec) -> Result<Arc<Shared>> {
        let req = self.next_req.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = sync_channel(1);
        lock(&self.opening).insert(req, (spec.clone(), tx));
        if let Err(error) = self.request(&Request::Open {
            req,
            spec: Box::new(spec.clone()),
        }) {
            lock(&self.opening).remove(&req);
            return Err(error);
        }
        match rx.recv_timeout(OPEN_TIMEOUT) {
            Ok(Ok(shared)) => Ok(shared),
            Ok(Err(why)) => Err(host_error(why)),
            Err(_) => {
                lock(&self.opening).remove(&req);
                Err(host_error("no answer to an open"))
            }
        }
    }

    /// Stops routing frames for a terminal this process has let go of.
    pub(crate) fn forget(&self, id: u64) {
        lock(&self.terminals).remove(&id);
    }

    fn shared(&self, id: u64) -> Option<Arc<Shared>> {
        lock(&self.terminals).get(&id).and_then(Weak::upgrade)
    }
}

/// Takes frames off the socket until it closes.
fn read_loop(conn: &Weak<Connection>, stream: UnixStream) {
    let mut reader = io::BufReader::new(stream);
    loop {
        let frame = wire::read(&mut reader);
        let Some(conn) = conn.upgrade() else {
            return;
        };
        match frame {
            Ok(Frame::Checkpoint {
                id,
                size,
                scrollback,
                ansi,
            }) => {
                if let Some(shared) = conn.shared(id) {
                    shared.checkpoint(size, scrollback, &ansi);
                }
            }
            Ok(Frame::Output { id, bytes }) => {
                if let Some(shared) = conn.shared(id) {
                    shared.output(&bytes);
                }
            }
            Ok(Frame::Json(body)) => match serde_json::from_slice::<Reply>(&body) {
                Ok(reply) => route(&conn, reply),
                Err(error) => tracing::warn!(%error, "unreadable reply from the ket host"),
            },
            Ok(Frame::Input { .. }) => {}
            Err(error) => {
                // The host is gone. Every terminal it was running for this
                // window is too, as far as the window can tell.
                tracing::warn!(%error, "lost the ket host");
                conn.alive.store(false, Ordering::Release);
                let terminals: Vec<_> = lock(&conn.terminals).drain().collect();
                for (_, shared) in terminals {
                    if let Some(shared) = shared.upgrade() {
                        shared.lost();
                    }
                }
                for (_, (_, tx)) in lock(&conn.opening).drain() {
                    let _ = tx.send(Err("the host went away".into()));
                }
                return;
            }
        }
    }
}

fn route(conn: &Arc<Connection>, reply: Reply) {
    match reply {
        Reply::Opened {
            req,
            id,
            adopted,
            pid,
        } => {
            let Some((spec, tx)) = lock(&conn.opening).remove(&req) else {
                return;
            };
            // Created and registered here, on the reader thread, before the
            // next frame is read: that frame is this terminal's checkpoint.
            let shared = Shared::new(id, &spec, adopted, pid);
            lock(&conn.terminals).insert(id, Arc::downgrade(&shared));
            let _ = tx.send(Ok(shared));
        }
        Reply::Stopped { req, outcome } => {
            if let Some(tx) = lock(&conn.stopping).remove(&req) {
                let _ = tx.send(outcome);
            }
        }
        Reply::Failed { req, error } => {
            if let Some((_, tx)) = lock(&conn.opening).remove(&req) {
                let _ = tx.send(Err(error));
            }
        }
        Reply::Closed { id, status } => {
            if let Some(shared) = conn.shared(id) {
                shared.closed(status.map(Into::into));
            }
        }
        Reply::Foreground { id, foreground } => {
            if let Some(shared) = conn.shared(id) {
                shared.foreground(foreground.map(Into::into));
            }
        }
        Reply::AgentStatus { snapshot } => {
            let mut slot = lock(&AGENT_STATUS);
            if conn.serial >= slot.0 {
                *slot = (conn.serial, Some(*snapshot));
            }
        }
        Reply::Hook { report } => lock(&HOOK_REPORTS).push(*report),
        Reply::StatusLine { line } => lock(&STATUS_LINES).push(*line),
        Reply::NetworkRequest { worktree, summary } => {
            lock(&NETWORK_REQUESTS).push((worktree, *summary));
        }
        Reply::StartWork {
            project,
            prompt,
            agent,
            note,
            from,
            base,
            model,
            effort,
            worktree,
            shell,
            automation,
        } => {
            lock(&PHONE_WORK).push(super::PhoneWork {
                project,
                prompt,
                agent,
                note,
                from,
                base,
                model,
                effort,
                worktree,
                shell,
                automation,
            });
            ask_window();
        }
        Reply::MergeWork { worktree } => {
            lock(&PHONE_MERGES).push(worktree);
            ask_window();
        }
        Reply::StartFresh {
            req,
            key,
            session,
            since_ms,
        } => {
            lock(&PHONE_FRESHES).push(super::PhoneFresh {
                req,
                key,
                session,
                since_ms,
            });
            ask_window();
        }
        Reply::SwitchAgent {
            req,
            key,
            agent,
            model,
            effort,
            text,
            beside,
            session,
        } => {
            lock(&PHONE_SWITCHES).push(super::PhoneSwitch {
                req,
                key,
                agent,
                model,
                effort,
                text,
                beside,
                session,
            });
            ask_window();
        }
        Reply::FixChecks {
            req,
            worktree,
            prompt,
        } => {
            lock(&PHONE_FIX_CHECKS).push((req, worktree, prompt));
            ask_window();
        }
        Reply::AddressPullRequest {
            req,
            project,
            branch,
            prompt,
        } => {
            lock(&PHONE_PULL_REQUESTS).push(super::PhonePullRequest {
                req,
                project,
                branch,
                prompt,
            });
            ask_window();
        }
        Reply::SendReview {
            req,
            worktree,
            base,
            comments,
            until_ms,
        } => lock(&PHONE_REVIEWS).push(super::PhoneReview {
            req,
            worktree,
            base,
            comments,
            until_ms,
        }),
        Reply::DeleteWork {
            req,
            worktree,
            force,
        } => {
            lock(&PHONE_DELETES).push(super::PhoneDelete {
                req,
                worktree,
                force,
            });
            ask_window();
        }
        Reply::Wake { req, key } => {
            lock(&PHONE_WAKES).push((req, key));
            ask_window();
        }
        Reply::WorktreesChanged => {
            WORKTREES_CHANGED.store(true, Ordering::Release);
            ask_window();
        }
        // No hurry: the window's next tick reads the pull requests.
        Reply::PhoneLooked { worktree } => lock(&PHONE_LOOKS).push(worktree),
        Reply::BrowserAction {
            req,
            worktree,
            action,
        } => {
            lock(&BROWSER_ASKS).push(super::BrowserAsk {
                req,
                worktree,
                action,
            });
            ask_window();
        }
        Reply::Welcome { .. }
        | Reply::PairingCode { .. }
        | Reply::Devices { .. }
        | Reply::Revoked { .. }
        | Reply::PushTested { .. }
        | Reply::Phones { .. }
        | Reply::Pairings { .. }
        | Reply::PairingDecided { .. }
        | Reply::WorkTaken { .. }
        | Reply::BrowserAnswer { .. } => {}
    }
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;

    fn next_frame(reader: &mut impl io::Read) -> Frame {
        wire::read(reader).expect("a frame")
    }

    /// Reads and answers one `Hello`, replying with `Welcome`.
    fn answer_hello(mut stream: UnixStream, build: &str, live: usize) {
        match next_frame(&mut stream) {
            Frame::Json(body) => match serde_json::from_slice::<Request>(&body) {
                Ok(Request::Hello { .. }) => {}
                other => panic!("expected a hello, got {other:?}"),
            },
            other => panic!("expected json, got {other:?}"),
        }
        let frame = wire::json(&Reply::Welcome {
            protocol: wire::PROTOCOL,
            build: build.to_owned(),
            live,
        })
        .expect("an encoded welcome");
        wire::send(&mut stream, &frame).expect("sent");
    }

    #[test]
    fn hello_reads_the_welcome_and_returns_its_fields() {
        let (a, b) = UnixStream::pair().expect("a socket pair");
        let server = std::thread::spawn(move || answer_hello(b, "host-build", 3));

        let (_stream, build, live) = hello(a, "window-build").expect("a hello");
        assert_eq!(build, "host-build");
        assert_eq!(live, 3);

        server.join().expect("the server thread");
    }

    #[test]
    fn hello_errors_when_the_reply_is_not_a_welcome() {
        let (a, mut b) = UnixStream::pair().expect("a socket pair");
        let server = std::thread::spawn(move || {
            let _ = next_frame(&mut b);
            let frame = wire::json(&Reply::Devices {
                devices: None,
                hosted: None,
            })
            .expect("encoded");
            wire::send(&mut b, &frame).expect("sent");
        });

        let error = hello(a, "window-build").expect_err("not a welcome");
        assert_eq!(error.kind(), io::ErrorKind::Other);

        server.join().expect("the server thread");
    }

    #[test]
    fn ask_skips_whatever_else_is_queued_and_picks_the_matching_reply() {
        let (a, mut b) = UnixStream::pair().expect("a socket pair");
        let server = std::thread::spawn(move || {
            match next_frame(&mut b) {
                Frame::Json(body) => {
                    let request: Request = serde_json::from_slice(&body).expect("a request");
                    assert!(matches!(request, Request::Devices));
                }
                other => panic!("expected json, got {other:?}"),
            }
            // Queued ahead of the answer, as hook traffic would be.
            let hook = wire::json(&Reply::StatusLine {
                line: Box::new(crate::agent_hooks::StatusLine {
                    worktree: None,
                    pane: Some("p1".to_owned()),
                    agent: None,
                    payload: serde_json::json!({}),
                }),
            })
            .expect("encoded");
            wire::send(&mut b, &hook).expect("sent");
            let answer = wire::json(&Reply::Devices {
                devices: Some(Vec::new()),
                hosted: None,
            })
            .expect("encoded");
            wire::send(&mut b, &answer).expect("sent");
        });

        let devices = ask(a, &Request::Devices, |reply| match reply {
            Reply::Devices { devices, .. } => Some(devices),
            _ => None,
        })
        .expect("an answer");
        assert!(devices.is_some_and(|devices| devices.is_empty()));

        server.join().expect("the server thread");
    }

    #[test]
    fn ask_within_gives_up_on_time_however_much_else_arrives() {
        let (a, mut b) = UnixStream::pair().expect("a socket pair");
        let server = std::thread::spawn(move || {
            let _ = next_frame(&mut b);
            // Broadcasts, never the answer: an older host skipping the request.
            let other = wire::json(&Reply::WorktreesChanged).expect("encoded");
            let until = Instant::now() + Duration::from_secs(2);
            while Instant::now() < until && wire::send(&mut b, &other).is_ok() {
                std::thread::sleep(Duration::from_millis(20));
            }
        });

        let started = Instant::now();
        let answer =
            ask_within(
                a,
                &Request::Devices,
                Duration::from_millis(300),
                |reply| match reply {
                    Reply::Devices { devices, .. } => Some(devices),
                    _ => None,
                },
            )
            .expect("no error, only no answer");
        assert!(answer.is_none());
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "it gave up on time"
        );

        server.join().expect("the server thread");
    }

    /// The deadline once bounded only the gap between reads, so a host
    /// trickling its answer a byte at a time — well inside that gap — held
    /// the CLI until the last byte, however long that took.
    #[test]
    fn ask_within_gives_up_on_time_on_a_frame_trickled_in() {
        let (a, mut b) = UnixStream::pair().expect("a socket pair");
        let server = std::thread::spawn(move || {
            let _ = next_frame(&mut b);
            // The answer itself, a header and then a byte every 100 ms: three
            // seconds and more in all.
            let answer = wire::json(&Reply::Devices {
                devices: Some(Vec::new()),
                hosted: None,
            })
            .expect("encoded");
            let (header, body) = answer.split_at(4);
            wire::send(&mut b, header).expect("the header");
            for byte in body.chunks(1) {
                std::thread::sleep(Duration::from_millis(100));
                // Stops once the CLI has given up and gone.
                if wire::send(&mut b, byte).is_err() {
                    return;
                }
            }
        });

        let started = Instant::now();

        let answer =
            ask_within(
                a,
                &Request::Devices,
                Duration::from_millis(300),
                |reply| match reply {
                    Reply::Devices { devices, .. } => Some(devices),
                    _ => None,
                },
            )
            .expect("no error, only no answer");
        assert!(answer.is_none(), "given up on, not waited out");
        assert!(
            started.elapsed() < Duration::from_millis(1500),
            "it gave up on time, not after {:?}",
            started.elapsed()
        );

        server.join().expect("the server thread");
    }

    /// Nor did anything bound the request going out, to a host that never
    /// reads it.
    #[test]
    fn ask_within_gives_up_on_time_on_a_request_never_read() {
        let (a, b) = UnixStream::pair().expect("a socket pair");
        // Held open a while, never read: closing it at once would fail the
        // write rather than stall it.
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(3));
            drop(b);
        });
        // Far more than the socket's buffers hold.
        let request = Request::Browser {
            req: 1,
            worktree: "w".repeat(4 * 1024 * 1024),
            action: wire::BrowserAction::Tabs,
        };

        let started = Instant::now();
        let answer = ask_within(a, &request, Duration::from_millis(300), |_| Some(()))
            .expect("no error, only no answer");
        assert!(answer.is_none());
        assert!(
            started.elapsed() < Duration::from_millis(1500),
            "it gave up on time, not after {:?}",
            started.elapsed()
        );
    }

    #[test]
    fn shutdown_sends_the_force_flag_as_given() {
        let (a, mut b) = UnixStream::pair().expect("a socket pair");
        shutdown(a, true).expect("sent");
        match next_frame(&mut b) {
            Frame::Json(body) => {
                let request: Request = serde_json::from_slice(&body).expect("a request");
                assert!(matches!(request, Request::Shutdown { force: true }));
            }
            other => panic!("expected json, got {other:?}"),
        }
    }

    #[test]
    fn pairing_code_skips_other_frames_and_reports_the_hosts_error() {
        let (a, mut b) = UnixStream::pair().expect("a socket pair");
        let server = std::thread::spawn(move || {
            let _ = next_frame(&mut b);
            let hook = wire::json(&Reply::Devices {
                devices: None,
                hosted: None,
            })
            .expect("encoded");
            wire::send(&mut b, &hook).expect("sent");
            let answer = wire::json(&Reply::PairingCode {
                code: None,
                error: Some("phones are off".to_owned()),
            })
            .expect("encoded");
            wire::send(&mut b, &answer).expect("sent");
        });

        let error = pairing_code(a).expect_err("phones are off");
        assert!(error.to_string().contains("phones are off"));

        server.join().expect("the server thread");
    }

    #[test]
    fn connection_request_writes_the_encoded_frame() {
        let (a, mut b) = UnixStream::pair().expect("a socket pair");
        let conn = Connection::start(a).expect("a connection");

        conn.request(&Request::Devices).expect("sent");
        match next_frame(&mut b) {
            Frame::Json(body) => {
                let request: Request = serde_json::from_slice(&body).expect("a request");
                assert!(matches!(request, Request::Devices));
            }
            other => panic!("expected json, got {other:?}"),
        }
        assert!(conn.alive());
    }

    #[test]
    fn a_phones_work_is_queued_and_flagged_for_the_window_to_look_now() {
        let (a, _b) = UnixStream::pair().expect("a socket pair");
        let conn = Connection::start(a).expect("a connection");
        PHONE_ASKED.store(false, Ordering::Release);
        assert!(!super::super::take_phone_asked());

        route(
            &conn,
            Reply::StartWork {
                project: "proj".to_owned(),
                prompt: "Fix the login".to_owned(),
                agent: None,
                note: None,
                from: wire::WorkSource::Phone,
                base: None,
                model: None,
                effort: None,
                worktree: None,
                shell: false,
                automation: None,
            },
        );
        assert!(super::super::take_phone_asked());
        // Taken: the next look finds nothing new until a phone asks again.
        assert!(!super::super::take_phone_asked());
        let work = super::super::take_phone_work();
        assert_eq!(work.len(), 1);
        assert_eq!(work[0].prompt, "Fix the login");

        route(&conn, Reply::WorktreesChanged);
        assert!(super::super::take_phone_asked());
        assert!(super::super::take_worktrees_changed());

        // Consume the earlier notification. With no foreground frames or
        // activity tick, Start fresh must wake the window on its own.
        use std::future::Future;
        let mut context = std::task::Context::from_waker(std::task::Waker::noop());
        let mut previous = Box::pin(super::super::phone_asked());
        assert!(previous.as_mut().poll(&mut context).is_ready());
        let mut fresh_wake = Box::pin(super::super::phone_asked());
        assert!(fresh_wake.as_mut().poll(&mut context).is_pending());
        route(
            &conn,
            Reply::StartFresh {
                req: 42,
                key: "wt|claude|cold".to_owned(),
                session: "cold-session".to_owned(),
                since_ms: 123,
            },
        );
        assert!(fresh_wake.as_mut().poll(&mut context).is_ready());
        assert!(super::super::take_phone_asked());
        let fresh = super::super::take_phone_fresh().expect("the cold session to clear");
        assert_eq!(fresh.req, 42);
        assert_eq!(fresh.key, "wt|claude|cold");
        assert_eq!(fresh.session, "cold-session");
        assert_eq!(fresh.since_ms, 123);
        assert!(super::super::take_phone_fresh().is_none());
    }

    #[test]
    fn connection_goes_dead_once_its_peer_closes() {
        let (a, b) = UnixStream::pair().expect("a socket pair");
        let conn = Connection::start(a).expect("a connection");
        drop(b);

        let deadline = Instant::now() + Duration::from_secs(5);
        while conn.alive() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!conn.alive());
    }

    #[test]
    fn peek_reports_none_then_a_listening_hosts_build_and_live_count() {
        if rerun_sandboxed("peek_reports_none_then_a_listening_hosts_build_and_live_count") {
            return;
        }
        assert!(peek().expect("no host yet").is_none());

        let socket = super::super::socket_path().expect("a socket path");
        if let Some(parent) = socket.parent() {
            std::fs::create_dir_all(parent).expect("the socket's directory");
        }
        let listener = std::os::unix::net::UnixListener::bind(&socket).expect("a listener");
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().expect("a connection");
            answer_hello(stream, "sandboxed-build", 2);
        });

        let (_, build, live) = peek().expect("a host now").expect("it is listening");
        assert_eq!(build, "sandboxed-build");
        assert_eq!(live, 2);

        server.join().expect("the server thread");
    }

    /// Set in the child a test runs in.
    const SANDBOXED: &str = "KET_CLIENT_TEST_SANDBOX";

    /// In the parent: runs test `name` again in a child whose data directory
    /// is a temporary one, checks it passed, and returns `true`. In that
    /// child: `false`, and the test goes on.
    fn rerun_sandboxed(name: &str) -> bool {
        if std::env::var_os(SANDBOXED).is_some() {
            assert!(std::env::var_os("XDG_DATA_HOME").is_some_and(|dir| !dir.is_empty()));
            return false;
        }
        let data = std::env::temp_dir().join(format!("ket-client-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        std::fs::create_dir_all(&data).expect("a data directory");
        let out = Command::new(std::env::current_exe().expect("this test binary"))
            .arg(format!("host::client::tests::{name}"))
            .args(["--exact", "--test-threads=1", "--nocapture"])
            .env(SANDBOXED, "1")
            .env("XDG_DATA_HOME", &data)
            .output()
            .expect("the test runs again");
        let _ = std::fs::remove_dir_all(&data);
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(
            out.status.success() && stdout.contains("1 passed"),
            "{stdout}\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
        true
    }
}
