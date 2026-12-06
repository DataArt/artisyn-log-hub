//! Browser sign-in for an MCP server in a laptop: the CLI's authorization address is opened only on
//! the operator's click, and the redirect is caught on a one-shot loopback listener.
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-mcp-signin.md`.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use agentbook_core::claude_settings::allow_project_server;
use agentbook_core::customization::host_subfolder;
use agentbook_core::mcp_signin::{
    Callback, Redirect, awaiting_approval, check_auth_url, extract_auth_url, last_lines,
    match_callback, mcp_candidates, needing_sign_in, newest_cli, redirect_of, redirect_url,
    server_host, valid_server_name,
};
use agentbook_core::paths::ssh_alias;
use agentbook_platform::Platform;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};

use crate::engine::{Ctx, EngineError, EngineResult};
use crate::equipment::find_laptop;
use crate::files::read_regular_text;
use crate::{customization, lifecycle};
use agentbook_core::state::Folder;

const PAGE: &str = "<!doctype html><meta charset=utf-8><title>AgentBook</title>\
    <body style=\"font:16px sans-serif;margin:3em\">Signed in. You can close this tab and return \
    to AgentBook.</body>";
const OUTPUT_CAP: usize = 64 * 1024;
const MCP_JSON_MAX_BYTES: u64 = 1 << 20;
/// How long a sign-in waits for the browser.
pub const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);
const NO_CLI: &str = "Open this laptop in Claude Desktop once, then try again.";

/// Where a sign-in is. The link of `NeedPaste` carries a query string: it is only ever opened
/// (after a click, with its host shown), never printed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignInState {
    Starting,
    /// The listener is bound; the browser opens when the operator clicks "Open <host>".
    Confirm {
        host: String,
    },
    /// The laptop has not allowed this project server yet; waits for the operator's answer.
    NeedApproval {
        server: String,
        host: Option<String>,
    },
    WaitingBrowser {
        host: String,
    },
    /// The browser round trip cannot run: sign in elsewhere and paste the address. `link` is set
    /// only for an address that passed the allow-list.
    NeedPaste {
        link: Option<String>,
        /// The host of `link`, for the button.
        host: Option<String>,
        reason: String,
    },
    Done(String),
    Failed(String),
}

/// What a sign-in runs against.
#[derive(Debug, Clone)]
pub struct SignInRequest {
    pub laptop: String,
    /// The start folder inside the laptop.
    pub start: String,
    pub server: String,
    /// The host of the server's `url`, for the question only.
    pub server_host: Option<String>,
}

/// A running remote command with a terminal.
pub struct CliProcess {
    pub output: mpsc::UnboundedReceiver<Vec<u8>>,
    pub input: mpsc::UnboundedSender<Vec<u8>>,
    /// Fires with whether the command succeeded.
    pub exit: oneshot::Receiver<bool>,
    pub kill: Box<dyn FnOnce() + Send>,
}

/// Runs shell scripts in a laptop (the SSH session of the laptop's alias; a scenario fakes it).
pub trait LaptopShell: Send + Sync {
    /// The output of a script without a terminal.
    fn capture(&self, laptop: &str, script: &str) -> Result<String, String>;
    /// Starts a script with a terminal. Called inside the tokio runtime.
    fn spawn_pty(&self, laptop: &str, script: &str) -> Result<CliProcess, String>;
}

type OpenUrl = Arc<dyn Fn(&str) -> Result<(), String> + Send + Sync>;
type AllowServer = Arc<dyn Fn(&SignInRequest) -> Result<(), String> + Send + Sync>;

/// What a sign-in needs besides the request.
#[derive(Clone)]
pub struct SignInDeps {
    pub shell: Arc<dyn LaptopShell>,
    pub open_url: OpenUrl,
    /// Called once a sign-in finished successfully.
    pub signed_in: Arc<dyn Fn(&SignInRequest) + Send + Sync>,
    /// Adds `request.server` to the laptop user's allowed project servers.
    pub allow_server: AllowServer,
    pub timeout: Duration,
}

enum Control {
    Paste(String),
    OpenBrowser,
    Approve,
    Cancel,
}

/// A sign-in in progress: the UI reads its state and sends the click, the pasted address or a cancel.
#[derive(Clone)]
pub struct McpSignIn {
    state: Arc<Mutex<SignInState>>,
    control: mpsc::UnboundedSender<Control>,
}

impl McpSignIn {
    /// Starts the flow on `runtime`.
    pub fn start(
        runtime: &tokio::runtime::Handle,
        deps: SignInDeps,
        request: SignInRequest,
    ) -> Self {
        let state = Arc::new(Mutex::new(SignInState::Starting));
        let (control, rx) = mpsc::unbounded_channel();
        let shared = state.clone();
        runtime.spawn(async move {
            let last = run(&deps, &request, rx, &shared).await;
            if matches!(last, SignInState::Done(_)) {
                (deps.signed_in)(&request);
            }
            set(&shared, last);
        });
        Self { state, control }
    }

    pub fn state(&self) -> SignInState {
        match self.state.lock() {
            Ok(s) => s.clone(),
            Err(p) => p.into_inner().clone(),
        }
    }

    /// The operator's click on "Open <host>": the browser opens the held address.
    pub fn open_browser(&self) {
        let _ = self.control.send(Control::OpenBrowser);
    }

    /// The address the browser ended on, typed in by the operator.
    pub fn paste(&self, address: &str) {
        let _ = self
            .control
            .send(Control::Paste(address.trim().to_string()));
    }

    /// The operator's click on "Allow and continue".
    pub fn approve(&self) {
        let _ = self.control.send(Control::Approve);
    }

    pub fn cancel(&self) {
        let _ = self.control.send(Control::Cancel);
    }
}

fn set(state: &Mutex<SignInState>, next: SignInState) {
    match state.lock() {
        Ok(mut s) => *s = next,
        Err(p) => *p.into_inner() = next,
    }
}

fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

/// The CLI to run: the newest of the laptop's `ccd-cli` folder, else `claude` on PATH.
async fn locate_cli(shell: &Arc<dyn LaptopShell>, laptop: &str) -> Result<String, String> {
    let (s, l) = (shell.clone(), laptop.to_string());
    let listing = tokio::task::spawn_blocking(move || {
        s.capture(
            &l,
            "ls -1 \"$HOME/.claude/remote/ccd-cli\" 2>/dev/null; true",
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    let entries: Vec<String> = listing.lines().map(str::to_string).collect();
    if let Some(entry) = newest_cli(&entries) {
        return Ok(format!(
            "\"$HOME/.claude/remote/ccd-cli/\"{}",
            quote(&entry)
        ));
    }
    let (s, l) = (shell.clone(), laptop.to_string());
    let found = tokio::task::spawn_blocking(move || s.capture(&l, "command -v claude; true"))
        .await
        .map_err(|e| e.to_string())??;
    match found
        .lines()
        .next()
        .map(str::trim)
        .filter(|p| !p.is_empty())
    {
        Some(path) => Ok(quote(path)),
        None => Err(NO_CLI.to_string()),
    }
}

fn login_script(start: &str, cli: &str, server: &str) -> String {
    format!(
        "cd {} || exit 1; stty cols 2000 2>/dev/null; exec {cli} mcp login {} --no-browser",
        quote(start),
        quote(server)
    )
}

/// Checks the server name, finds the CLI and starts it with a terminal.
async fn launch(deps: &SignInDeps, req: &SignInRequest) -> Result<CliProcess, SignInState> {
    if !valid_server_name(&req.server) {
        return Err(SignInState::Failed(
            "The server name has characters that cannot be used.".into(),
        ));
    }
    let cli = locate_cli(&deps.shell, &req.laptop)
        .await
        .map_err(SignInState::Failed)?;
    deps.shell
        .spawn_pty(&req.laptop, &login_script(&req.start, &cli, &req.server))
        .map_err(|e| SignInState::Failed(format!("Could not reach the laptop: {e}")))
}

fn canceled() -> SignInState {
    SignInState::Failed("Canceled.".into())
}

fn timed_out() -> SignInState {
    SignInState::Failed("Timed out after 5 minutes.".into())
}

type Deadline<'a> = std::pin::Pin<&'a mut tokio::time::Sleep>;

/// Resolves when the operator cancels (or the handle is gone).
async fn cancel_requested(control: &mut mpsc::UnboundedReceiver<Control>) {
    while !matches!(control.recv().await, Some(Control::Cancel) | None) {}
}

async fn within<T>(
    work: impl Future<Output = T>,
    control: &mut mpsc::UnboundedReceiver<Control>,
    deadline: &mut Deadline<'_>,
) -> Result<T, SignInState> {
    tokio::select! {
        done = work => Ok(done),
        () = &mut *deadline => Err(timed_out()),
        () = cancel_requested(control) => Err(canceled()),
    }
}

enum Attempt {
    Ended(SignInState),
    Refused,
}

async fn run(
    deps: &SignInDeps,
    req: &SignInRequest,
    mut control: mpsc::UnboundedReceiver<Control>,
    state: &Mutex<SignInState>,
) -> SignInState {
    let mut deadline = std::pin::pin!(tokio::time::sleep(deps.timeout));
    let mut allowed = false;
    loop {
        let proc = match within(launch(deps, req), &mut control, &mut deadline).await {
            Ok(Ok(proc)) => proc,
            Ok(Err(failed)) | Err(failed) => return failed,
        };
        match attempt(deps, req, proc, &mut control, state, &mut deadline).await {
            Attempt::Ended(last) => return last,
            Attempt::Refused if allowed => return still_refused(&req.server),
            Attempt::Refused => {}
        }
        if let Err(end) = allow(deps, req, &mut control, state, &mut deadline).await {
            return end;
        }
        allowed = true;
    }
}

async fn attempt(
    deps: &SignInDeps,
    req: &SignInRequest,
    proc: CliProcess,
    control: &mut mpsc::UnboundedReceiver<Control>,
    state: &Mutex<SignInState>,
    deadline: &mut Deadline<'_>,
) -> Attempt {
    let (callbacks, mut callback_rx) = mpsc::unbounded_channel::<String>();
    let mut flow = Flow {
        deps,
        server: &req.server,
        state,
        proc,
        buf: String::new(),
        held: None,
        redirect: None,
        listeners: Listeners::default(),
        callbacks,
        output_open: true,
        url_seen: false,
    };
    let outcome = flow.drive(control, &mut callback_rx, deadline).await;
    flow.finish();
    outcome
}

/// Asks the operator; on the click adds the request's server (never a name from the CLI's output)
/// to the laptop's allowed list.
async fn allow(
    deps: &SignInDeps,
    req: &SignInRequest,
    control: &mut mpsc::UnboundedReceiver<Control>,
    state: &Mutex<SignInState>,
    deadline: &mut Deadline<'_>,
) -> Result<(), SignInState> {
    let next = SignInState::NeedApproval {
        server: req.server.clone(),
        host: req.server_host.clone(),
    };
    set(state, next);
    wait_for_approval(control, deadline).await?;
    set(state, SignInState::Starting);
    let (write, request) = (deps.allow_server.clone(), req.clone());
    let wrote = within(
        tokio::task::spawn_blocking(move || write(&request)),
        control,
        deadline,
    )
    .await?;
    match wrote {
        Ok(Ok(())) => Ok(()),
        Ok(Err(plain)) => Err(SignInState::Failed(plain)),
        Err(_) => Err(SignInState::Failed(format!(
            "AgentBook could not allow {} on this laptop. Try again.",
            req.server
        ))),
    }
}

async fn wait_for_approval(
    control: &mut mpsc::UnboundedReceiver<Control>,
    deadline: &mut Deadline<'_>,
) -> Result<(), SignInState> {
    loop {
        tokio::select! {
            msg = control.recv() => match msg {
                Some(Control::Approve) => return Ok(()),
                Some(Control::Cancel) | None => return Err(canceled()),
                Some(_) => {}
            },
            () = &mut *deadline => return Err(timed_out()),
        }
    }
}

fn still_refused(server: &str) -> SignInState {
    SignInState::Failed(format!(
        "AgentBook allowed {server}, but this laptop still does not accept it."
    ))
}

/// The authorization address held until the operator clicks, and its host.
struct Held {
    url: String,
    host: String,
}

/// The running part of a sign-in: the CLI's terminal, what it printed, the listeners.
struct Flow<'a> {
    deps: &'a SignInDeps,
    server: &'a str,
    state: &'a Mutex<SignInState>,
    proc: CliProcess,
    buf: String,
    held: Option<Held>,
    redirect: Option<Redirect>,
    listeners: Listeners,
    callbacks: mpsc::UnboundedSender<String>,
    output_open: bool,
    url_seen: bool,
}

impl Flow<'_> {
    async fn drive(
        &mut self,
        control: &mut mpsc::UnboundedReceiver<Control>,
        callbacks: &mut mpsc::UnboundedReceiver<String>,
        deadline: &mut Deadline<'_>,
    ) -> Attempt {
        loop {
            tokio::select! {
                chunk = self.proc.output.recv(), if self.output_open => match chunk {
                    Some(bytes) => self.on_output(&bytes).await,
                    None => self.output_open = false,
                },
                Some(query) = callbacks.recv() => self.on_callback(&query),
                msg = control.recv() => if let Some(done) = self.on_control(msg) {
                    return Attempt::Ended(done);
                },
                ok = &mut self.proc.exit => {
                    drain(&mut self.proc.output, &mut self.buf).await;
                    let ok = ok.unwrap_or(false);
                    return if !ok && awaiting_approval(&self.buf) {
                        Attempt::Refused
                    } else {
                        Attempt::Ended(finished(ok, self.server, &self.buf))
                    };
                },
                () = &mut *deadline => return Attempt::Ended(timed_out()),
            }
        }
    }

    async fn on_output(&mut self, bytes: &[u8]) {
        push_output(&mut self.buf, bytes);
        if !self.url_seen
            && let Some(url) = extract_auth_url(&self.buf)
        {
            self.url_seen = true;
            self.offer(url).await;
        }
    }

    /// Checks the address the CLI printed and binds the listener; the browser opens only when the
    /// operator clicks, with the host shown.
    async fn offer(&mut self, url: String) {
        let host = match check_auth_url(&url) {
            Ok(host) => host,
            Err(e) => {
                let reason = format!(
                    "This laptop asked for a sign-in address AgentBook does not accept ({e}), so it is not opened."
                );
                let next = SignInState::NeedPaste {
                    link: None,
                    host: None,
                    reason,
                };
                return set(self.state, next);
            }
        };
        let redirect = match redirect_of(&url) {
            Ok(r) => r,
            Err(e) => return self.fall_back(url, host, &e),
        };
        if let Err(e) = listen(&redirect, &self.callbacks, &mut self.listeners).await {
            return self.fall_back(url, host, &e);
        }
        self.redirect = Some(redirect);
        set(self.state, SignInState::Confirm { host: host.clone() });
        self.held = Some(Held { url, host });
    }

    /// The address passed the allow-list but the round trip cannot run: paste instead.
    fn fall_back(&self, url: String, host: String, reason: &str) {
        let next = SignInState::NeedPaste {
            link: Some(url),
            host: Some(host),
            reason: reason.to_string(),
        };
        set(self.state, next);
    }

    fn on_control(&mut self, msg: Option<Control>) -> Option<SignInState> {
        match msg {
            Some(Control::Paste(text)) if !text.is_empty() => {
                let _ = self.proc.input.send(format!("{text}\n").into_bytes());
            }
            Some(Control::OpenBrowser) => self.open_held(),
            Some(Control::Cancel) | None => return Some(canceled()),
            Some(Control::Paste(_) | Control::Approve) => {}
        }
        None
    }

    fn open_held(&mut self) {
        let Some(Held { url, host }) = self.held.take() else {
            return;
        };
        let next = match (self.deps.open_url)(&url) {
            Ok(()) => SignInState::WaitingBrowser { host },
            Err(_) => SignInState::NeedPaste {
                link: Some(url),
                host: Some(host),
                reason: "The browser could not be opened.".into(),
            },
        };
        set(self.state, next);
    }

    fn on_callback(&mut self, query: &str) {
        if let Some(r) = &self.redirect {
            let line = format!("{}\n", redirect_url(r, query));
            let _ = self.proc.input.send(line.into_bytes());
        }
        self.listeners.stop();
    }

    /// Closes the listeners and ends the remote process.
    fn finish(mut self) {
        self.listeners.stop();
        (self.proc.kill)();
    }
}

fn push_output(buf: &mut String, bytes: &[u8]) {
    buf.push_str(&String::from_utf8_lossy(bytes));
    if buf.len() > OUTPUT_CAP {
        let mut cut = buf.len() - OUTPUT_CAP;
        while !buf.is_char_boundary(cut) {
            cut += 1;
        }
        buf.drain(..cut);
    }
}

async fn drain(output: &mut mpsc::UnboundedReceiver<Vec<u8>>, buf: &mut String) {
    while let Ok(Some(bytes)) =
        tokio::time::timeout(Duration::from_millis(300), output.recv()).await
    {
        push_output(buf, &bytes);
    }
}

fn finished(ok: bool, server: &str, output: &str) -> SignInState {
    if ok {
        return SignInState::Done(format!(
            "Signed in to {server}. Start a new Desktop session on this laptop to use it."
        ));
    }
    let tail = last_lines(output, 4);
    SignInState::Failed(if tail.is_empty() {
        "The sign-in did not finish.".into()
    } else {
        tail
    })
}

/// The listener tasks of a sign-in; they end when it does, whichever way it ends.
#[derive(Default)]
struct Listeners(Vec<tokio::task::JoinHandle<()>>);

impl Listeners {
    fn stop(&mut self) {
        for task in self.0.drain(..) {
            task.abort();
        }
    }
}

impl Drop for Listeners {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Binds the loopback listeners of the redirect (IPv6 too when it says `localhost`).
async fn listen(
    redirect: &Redirect,
    callbacks: &mpsc::UnboundedSender<String>,
    listeners: &mut Listeners,
) -> Result<(), String> {
    let v4 = TcpListener::bind(("127.0.0.1", redirect.port))
        .await
        .map_err(|_| format!("Port {} on this computer is in use.", redirect.port))?;
    listeners
        .0
        .push(tokio::spawn(serve(v4, redirect.clone(), callbacks.clone())));
    if redirect.host == "localhost"
        && let Ok(v6) = TcpListener::bind(("::1", redirect.port)).await
    {
        listeners
            .0
            .push(tokio::spawn(serve(v6, redirect.clone(), callbacks.clone())));
    }
    Ok(())
}

async fn serve(
    listener: TcpListener,
    redirect: Redirect,
    callbacks: mpsc::UnboundedSender<String>,
) {
    while let Ok((socket, _)) = listener.accept().await {
        tokio::spawn(answer(socket, redirect.clone(), callbacks.clone()));
    }
}

/// Reads the request line, answers the callback with a small page and anything else with 404.
async fn answer(
    mut socket: TcpStream,
    redirect: Redirect,
    callbacks: mpsc::UnboundedSender<String>,
) {
    let mut head = Vec::new();
    let mut chunk = [0u8; 1024];
    let read = tokio::time::timeout(Duration::from_secs(5), async {
        while head.len() < 8192 && !head.windows(2).any(|w| w == b"\r\n") {
            match socket.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => head.extend_from_slice(&chunk[..n]),
            }
        }
    })
    .await;
    let line = String::from_utf8_lossy(&head);
    let line = line.lines().next().unwrap_or("");
    let found = read.is_ok().then(|| match_callback(line, &redirect));
    let reply = match found {
        Some(Callback::Match(query)) => {
            let _ = callbacks.send(query);
            format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{PAGE}",
                PAGE.len()
            )
        }
        _ => "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string(),
    };
    let _ = socket.write_all(reply.as_bytes()).await;
    let _ = socket.shutdown().await;
}

/// The real shell: `ssh -F <tool config> <alias> <script>`, with a terminal when asked.
pub struct SshShell {
    pub platform: Arc<dyn Platform>,
}

impl SshShell {
    fn command(
        &self,
        laptop: &str,
        script: &str,
        tty: bool,
    ) -> Result<std::process::Command, String> {
        let ssh: PathBuf = self
            .platform
            .find_program("ssh")
            .ok_or("no ssh command was found")?;
        let mut cmd = std::process::Command::new(ssh);
        cmd.arg("-F")
            .arg(crate::ssh::config_file(&self.platform.ssh_dir()));
        cmd.args([
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=15",
            "-o",
            "ServerAliveInterval=5",
            "-o",
            "ServerAliveCountMax=3",
        ]);
        if tty {
            cmd.arg("-tt");
        }
        cmd.arg(ssh_alias(laptop)).arg(script);
        cmd.env("TERM", "xterm-256color").stdin(Stdio::null());
        self.platform.prepare_command(&mut cmd);
        Ok(cmd)
    }
}

impl LaptopShell for SshShell {
    fn capture(&self, laptop: &str, script: &str) -> Result<String, String> {
        let output = self
            .command(laptop, script, false)?
            .output()
            .map_err(|e| format!("cannot start ssh: {e}"))?;
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    fn spawn_pty(&self, laptop: &str, script: &str) -> Result<CliProcess, String> {
        let mut cmd = tokio::process::Command::from(self.command(laptop, script, true)?);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let child = cmd.spawn().map_err(|e| format!("cannot start ssh: {e}"))?;
        Ok(wire(child))
    }
}

/// Connects a child's pipes to the channels of a [`CliProcess`]; `kill` ends the child.
pub fn wire(mut child: tokio::process::Child) -> CliProcess {
    let (out_tx, output) = mpsc::unbounded_channel::<Vec<u8>>();
    let (input, mut in_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let (exit_tx, exit) = oneshot::channel();
    let (kill_tx, kill_rx) = oneshot::channel::<()>();
    if let Some(stdout) = child.stdout.take() {
        tokio::spawn(pump(stdout, out_tx.clone()));
    }
    if let Some(stderr) = child.stderr.take() {
        tokio::spawn(pump(stderr, out_tx));
    }
    if let Some(mut stdin) = child.stdin.take() {
        tokio::spawn(async move {
            while let Some(bytes) = in_rx.recv().await {
                if stdin.write_all(&bytes).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });
    }
    tokio::spawn(async move {
        let ok = tokio::select! {
            status = child.wait() => status.is_ok_and(|s| s.success()),
            _ = kill_rx => {
                let _ = child.start_kill();
                let _ = child.wait().await;
                false
            }
        };
        let _ = exit_tx.send(ok);
    });
    CliProcess {
        output,
        input,
        exit,
        kill: Box::new(move || {
            let _ = kill_tx.send(());
        }),
    }
}

async fn pump<R: tokio::io::AsyncRead + Unpin>(mut reader: R, tx: mpsc::UnboundedSender<Vec<u8>>) {
    let mut buf = [0u8; 4096];
    while let Ok(n) = reader.read(&mut buf).await {
        if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
            break;
        }
    }
}

/// What is known about MCP sign-ins per laptop: the last `mcp-needs-auth-cache.json` the poller
/// read, and when AgentBook last signed a server in. Names, times and that file only; in memory.
#[derive(Default)]
pub(crate) struct McpAuth {
    cache: Mutex<std::collections::HashMap<String, String>>,
    signed: Mutex<Vec<(String, String, u64)>>,
}

impl McpAuth {
    /// Sets or clears (laptop stopped, file missing) the laptop's cache file text.
    pub fn set_cache(&self, laptop: &str, text: Option<String>) {
        let Ok(mut cache) = self.cache.lock() else {
            return;
        };
        match text {
            Some(t) => cache.insert(laptop.to_string(), t),
            None => cache.remove(laptop),
        };
    }

    fn cache_of(&self, laptop: &str) -> Option<String> {
        self.cache.lock().ok()?.get(laptop).cloned()
    }

    fn record_signed(&self, laptop: &str, server: &str) {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_millis() as u64);
        if let Ok(mut signed) = self.signed.lock() {
            signed.retain(|(l, s, _)| !(l == laptop && s == server));
            signed.push((laptop.to_string(), server.to_string(), now));
        }
    }

    fn signed_of(&self, laptop: &str) -> Vec<(String, u64)> {
        let Ok(signed) = self.signed.lock() else {
            return Vec::new();
        };
        signed
            .iter()
            .filter(|(l, _, _)| l == laptop)
            .map(|(_, s, at)| (s.clone(), *at))
            .collect()
    }
}

/// The `servers` Claude Code reported as needing a sign-in on the laptop (and not signed in since).
pub(crate) fn needing(ctx: &Ctx, servers: &[String], laptop_id: &str) -> Vec<String> {
    let Some(cache) = ctx.mcp_auth.cache_of(laptop_id) else {
        return Vec::new();
    };
    needing_sign_in(servers, Some(&cache), &ctx.mcp_auth.signed_of(laptop_id))
}

fn mcp_dir(folder: &Folder) -> PathBuf {
    let custom = customization::of_folder(folder);
    let dir = customization::start_of(folder, &custom)
        .map(|s| s.dir)
        .unwrap_or_default();
    PathBuf::from(host_subfolder(&folder.path, &dir))
}

/// The servers of the folder's start folder (read on this computer) that need a browser sign-in.
pub(crate) fn servers_of(folder: &Folder) -> Vec<String> {
    mcp_candidates_in(&mcp_dir(folder))
}

fn read_mcp_json(dir: &Path) -> Option<String> {
    read_regular_text(&dir.join(".mcp.json"), MCP_JSON_MAX_BYTES)
}

/// The host of `server`'s `url` in the `.mcp.json` of `dir`, for display only.
pub(crate) fn server_host_in(dir: &Path, server: &str) -> Option<String> {
    read_mcp_json(dir).and_then(|text| server_host(&text, server))
}

/// The sign-in candidates of the `.mcp.json` in `dir` (none when it is not a readable regular file).
pub(crate) fn mcp_candidates_in(dir: &Path) -> Vec<String> {
    read_mcp_json(dir).map_or_else(Vec::new, |text| mcp_candidates(&text))
}

const SETTINGS_PATH: &str = "\"$HOME/.claude/settings.json\"";
const READ_END: &str = "AGENTBOOK-SETTINGS-END";
const READ_MISSING: &str = "AGENTBOOK-SETTINGS-MISSING";
const CHANGED: &str = "AGENTBOOK-SETTINGS-CHANGED";
const UNREACHABLE: &str = "AgentBook could not reach the laptop.";

/// Adds `request.server` to the allowed servers in the laptop user's `~/.claude/settings.json`,
/// over the user's own SSH session. Every error is a plain sentence.
pub(crate) fn allow_in_laptop(shell: &dyn LaptopShell, req: &SignInRequest) -> Result<(), String> {
    let read = format!(
        "f={SETTINGS_PATH}; if [ -e \"$f\" ]; then cat \"$f\" || exit 1; echo {READ_END}; \
         else echo {READ_MISSING}; fi"
    );
    let output = shell
        .capture(&req.laptop, &read)
        .map_err(|_| UNREACHABLE.to_string())?;
    let output = output.trim_end();
    let existing = match output.strip_suffix(READ_END) {
        Some(text) => Some(text),
        None if output.ends_with(READ_MISSING) => None,
        None => return Err("The laptop's settings could not be read.".into()),
    };
    let merged = allow_project_server(existing, &req.server)
        .ok_or("The laptop's settings file is not in a form AgentBook can change.")?;
    let done = shell
        .capture(&req.laptop, &write_script(existing, &merged))
        .map_err(|_| UNREACHABLE.to_string())?;
    if done.contains(CHANGED) {
        return Err("The laptop's settings changed meanwhile. Try again.".into());
    }
    done.contains(READ_END)
        .then_some(())
        .ok_or_else(|| "The laptop's settings could not be written.".to_string())
}

/// Writes `merged` to a temporary file and renames it over the file, only when the file is still
/// byte-identical to `read` (`None`: still missing).
fn write_script(read: Option<&str>, merged: &str) -> String {
    let unchanged = match read {
        Some(text) => format!("printf %s {} > \"$o\"; cmp -s \"$o\" \"$f\"", quote(text)),
        None => "[ ! -e \"$f\" ]".to_string(),
    };
    format!(
        "set -e; f={SETTINGS_PATH}; d=$(dirname \"$f\"); mkdir -p \"$d\"; \
         t=$(mktemp \"$d/.settings.XXXXXX\"); o=$(mktemp \"$d/.settings.XXXXXX\"); \
         trap 'rm -f \"$t\" \"$o\"' EXIT; printf %s {} > \"$t\"; chmod 644 \"$t\"; \
         {unchanged} || {{ echo {CHANGED}; exit 0; }}; mv \"$t\" \"$f\"; echo {READ_END}",
        quote(merged)
    )
}

/// Starts a sign-in with the real SSH shell and the platform's browser.
pub(crate) fn begin(
    ctx: &Arc<Ctx>,
    runtime: &tokio::runtime::Handle,
    laptop_id: &str,
    server: &str,
) -> EngineResult<McpSignIn> {
    let (folder, laptop) = find_laptop(ctx, laptop_id)?;
    let request = SignInRequest {
        laptop: laptop.id.clone(),
        start: lifecycle::start_in_container(ctx, &folder, &laptop),
        server: server.to_string(),
        server_host: server_host_in(&mcp_dir(&folder), server),
    };
    let platform = ctx.platform.clone();
    let opener = platform.clone();
    let shell: Arc<dyn LaptopShell> = Arc::new(SshShell { platform });
    let allower = shell.clone();
    let deps = SignInDeps {
        shell,
        allow_server: Arc::new(move |req| allow_in_laptop(allower.as_ref(), req)),
        open_url: Arc::new(move |url| opener.open_url(url).map_err(|e| e.to_string())),
        signed_in: {
            let ctx = ctx.clone();
            Arc::new(move |req| {
                ctx.mcp_auth.record_signed(&req.laptop, &req.server);
                ctx.refresh_views();
            })
        },
        timeout: SIGN_IN_TIMEOUT,
    };
    if !valid_server_name(server) {
        return Err(EngineError("That server name cannot be used.".into()));
    }
    Ok(McpSignIn::start(runtime, deps, request))
}
