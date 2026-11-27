//! Browser sign-in for an MCP server that lives in a laptop. The laptop's Claude CLI prints an
//! authorization URL and waits for the redirect URL; this module opens the URL in the host
//! browser, catches the redirect on a one-shot loopback listener and types it into the CLI's
//! terminal. No token passes through AgentBook, and no query string is shown or kept.
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-mcp-signin.md`.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use agentbook_core::customization::host_subfolder;
use agentbook_core::mcp_signin::{
    Callback, Redirect, extract_auth_url, last_lines, match_callback, mcp_candidates,
    needing_sign_in, newest_cli, redirect_of, redirect_url, valid_server_name,
};
use agentbook_core::paths::ssh_alias;
use agentbook_platform::Platform;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot};

use crate::engine::{Ctx, EngineError, EngineResult};
use crate::equipment::find_laptop;
use crate::{customization, lifecycle};
use agentbook_core::state::Folder;

const PAGE: &str = "<!doctype html><meta charset=utf-8><title>AgentBook</title>\
    <body style=\"font:16px sans-serif;margin:3em\">Signed in. You can close this tab and return \
    to AgentBook.</body>";
const OUTPUT_CAP: usize = 64 * 1024;
/// How long a sign-in waits for the browser.
pub const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);
const NO_CLI: &str = "Open this laptop in Claude Desktop once, then try again.";

/// Where a sign-in is. The link of `NeedPaste` carries a query string: it is only ever opened,
/// never printed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SignInState {
    Starting,
    WaitingBrowser,
    NeedPaste {
        link: Option<String>,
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

/// What a sign-in needs besides the request.
#[derive(Clone)]
pub struct SignInDeps {
    pub shell: Arc<dyn LaptopShell>,
    pub open_url: Arc<dyn Fn(&str) -> Result<(), String> + Send + Sync>,
    /// Called once a sign-in finished successfully.
    pub signed_in: Arc<dyn Fn(&SignInRequest) + Send + Sync>,
    pub timeout: Duration,
}

enum Control {
    Paste(String),
    Cancel,
}

/// A sign-in in progress: the UI reads its state and sends the pasted address or a cancel.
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

    /// The address the browser ended on, typed in by the operator.
    pub fn paste(&self, address: &str) {
        let _ = self
            .control
            .send(Control::Paste(address.trim().to_string()));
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

async fn run(
    deps: &SignInDeps,
    req: &SignInRequest,
    mut control: mpsc::UnboundedReceiver<Control>,
    state: &Arc<Mutex<SignInState>>,
) -> SignInState {
    if !valid_server_name(&req.server) {
        return SignInState::Failed("The server name has characters that cannot be used.".into());
    }
    let cli = match locate_cli(&deps.shell, &req.laptop).await {
        Ok(c) => c,
        Err(e) => return SignInState::Failed(e),
    };
    let script = login_script(&req.start, &cli, &req.server);
    let mut proc = match deps.shell.spawn_pty(&req.laptop, &script) {
        Ok(p) => p,
        Err(e) => return SignInState::Failed(format!("Could not reach the laptop: {e}")),
    };
    let (callback_tx, mut callback_rx) = mpsc::unbounded_channel::<String>();
    let mut servers: Vec<tokio::task::JoinHandle<()>> = Vec::new();
    let mut redirect: Option<Redirect> = None;
    let mut seen_link = false;
    let mut buf = String::new();
    let mut output_open = true;
    let deadline = tokio::time::sleep(deps.timeout);
    tokio::pin!(deadline);
    let outcome = loop {
        tokio::select! {
            chunk = proc.output.recv(), if output_open => match chunk {
                Some(bytes) => {
                    push_output(&mut buf, &bytes);
                    if !seen_link && let Some(url) = extract_auth_url(&buf) {
                        seen_link = true;
                        redirect = open_browser(deps, &url, &callback_tx, &mut servers, state).await;
                    }
                }
                None => output_open = false,
            },
            Some(query) = callback_rx.recv() => {
                if let Some(r) = &redirect {
                    let line = format!("{}\n", redirect_url(r, &query));
                    let _ = proc.input.send(line.into_bytes());
                }
                stop(&mut servers);
            },
            msg = control.recv() => match msg {
                Some(Control::Paste(text)) if !text.is_empty() => {
                    let _ = proc.input.send(format!("{text}\n").into_bytes());
                }
                Some(Control::Cancel) | None => break SignInState::Failed("Canceled.".into()),
                Some(Control::Paste(_)) => {}
            },
            ok = &mut proc.exit => {
                drain(&mut proc.output, &mut buf).await;
                break finished(ok.unwrap_or(false), &req.server, &buf);
            },
            () = &mut deadline => break SignInState::Failed("Timed out after 5 minutes.".into()),
        }
    };
    stop(&mut servers);
    (proc.kill)();
    outcome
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

fn stop(servers: &mut Vec<tokio::task::JoinHandle<()>>) {
    for s in servers.drain(..) {
        s.abort();
    }
}

/// Starts the browser round trip for `url`; falls back to pasting when it cannot.
async fn open_browser(
    deps: &SignInDeps,
    url: &str,
    callbacks: &mpsc::UnboundedSender<String>,
    servers: &mut Vec<tokio::task::JoinHandle<()>>,
    state: &Mutex<SignInState>,
) -> Option<Redirect> {
    let fallback = |reason: &str| SignInState::NeedPaste {
        link: Some(url.to_string()),
        reason: reason.to_string(),
    };
    let redirect = match redirect_of(url) {
        Ok(r) => r,
        Err(e) => {
            set(state, fallback(&e));
            return None;
        }
    };
    match listen(&redirect, callbacks, servers).await {
        Ok(()) => {}
        Err(e) => {
            set(state, fallback(&e));
            return None;
        }
    }
    if let Err(e) = (deps.open_url)(url) {
        stop(servers);
        set(
            state,
            fallback(&format!("The browser could not be opened: {e}")),
        );
        return None;
    }
    set(state, SignInState::WaitingBrowser);
    Some(redirect)
}

/// Binds the loopback listeners of the redirect (IPv6 too when it says `localhost`).
async fn listen(
    redirect: &Redirect,
    callbacks: &mpsc::UnboundedSender<String>,
    servers: &mut Vec<tokio::task::JoinHandle<()>>,
) -> Result<(), String> {
    let v4 = TcpListener::bind(("127.0.0.1", redirect.port))
        .await
        .map_err(|_| format!("Port {} on this computer is in use.", redirect.port))?;
    servers.push(tokio::spawn(serve(v4, redirect.clone(), callbacks.clone())));
    if redirect.host == "localhost"
        && let Ok(v6) = TcpListener::bind(("::1", redirect.port)).await
    {
        servers.push(tokio::spawn(serve(v6, redirect.clone(), callbacks.clone())));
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
        cmd.args(["-o", "BatchMode=yes", "-o", "ConnectTimeout=15"]);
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

/// The servers of the laptop's folder that Claude Code reported as needing a sign-in.
pub(crate) fn needing(ctx: &Ctx, folder: &Folder, laptop_id: &str) -> Vec<String> {
    let Some(cache) = ctx.mcp_auth.cache_of(laptop_id) else {
        return Vec::new();
    };
    needing_sign_in(
        &servers_of(folder),
        Some(&cache),
        &ctx.mcp_auth.signed_of(laptop_id),
    )
}

/// The servers of the laptop's start folder (read on this computer) that need a browser sign-in.
pub(crate) fn servers(ctx: &Ctx, laptop_id: &str) -> Vec<String> {
    match find_laptop(ctx, laptop_id) {
        Ok((folder, _)) => servers_of(&folder),
        Err(_) => Vec::new(),
    }
}

fn servers_of(folder: &Folder) -> Vec<String> {
    let custom = customization::of_folder(folder);
    let dir = customization::start_of(folder, &custom)
        .map(|s| s.dir)
        .unwrap_or_default();
    let host = host_subfolder(&folder.path, &dir);
    std::fs::read_to_string(std::path::Path::new(&host).join(".mcp.json"))
        .map(|text| mcp_candidates(&text))
        .unwrap_or_default()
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
    };
    let platform = ctx.platform.clone();
    let opener = platform.clone();
    let deps = SignInDeps {
        shell: Arc::new(SshShell { platform }),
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
