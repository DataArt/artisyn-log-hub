//! Browser sign-in for an MCP server in a laptop, without Docker, ssh or a browser: a fake laptop
//! shell runs a shell script that prints an authorization URL and waits for the redirect URL, and
//! a fake browser calls the one-shot loopback listener.
//!
//! - the browser opens only on the click, after the host is shown; the listener answers 404 to
//!   other paths and to a wrong `state`, then the callback with a page and the CLI gets the full
//!   redirect URL: the sign-in ends Done;
//! - an address with user information is not offered as a link;
//! - Cancel and the timeout, while waiting for the browser, free the port again;
//! - an env file reached through a symlink out of the folder, a FIFO env file and a FIFO `.mcp.json`
//!   give nothing and never block;
//! - a redirect to another host skips the listener: the paste fallback offers the link, the pasted
//!   address reaches the CLI;
//! - Cancel ends the process and the state;
//! - the remote command quotes the server name and runs the newest CLI.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use agentbook_engine::mcp_signin::{
    CliProcess, LaptopShell, McpSignIn, SignInDeps, SignInRequest, SignInState, wire,
};

use crate::stand::{Stand, StepResult, ensure};

const SERVER: &str = "portal";

/// A laptop shell whose "CLI" is the given `sh` script; scripts the engine sends are recorded.
struct FakeShell {
    cli: String,
    sent: Arc<Mutex<Vec<String>>>,
}

impl LaptopShell for FakeShell {
    fn capture(&self, _laptop: &str, script: &str) -> Result<String, String> {
        Ok(if script.contains("ccd-cli") {
            "2.1.9-old\n2.1.330-new\n".to_string()
        } else {
            String::new()
        })
    }

    fn spawn_pty(&self, _laptop: &str, script: &str) -> Result<CliProcess, String> {
        self.sent
            .lock()
            .map_err(|e| e.to_string())?
            .push(script.to_string());
        let child = tokio::process::Command::new("sh")
            .arg("-c")
            .arg(&self.cli)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(wire(child))
    }
}

fn free_port() -> Result<u16, String> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    listener
        .local_addr()
        .map(|a| a.port())
        .map_err(|e| e.to_string())
}

fn authorization_url(redirect: &str) -> String {
    format!(
        "https://portal.example.test/mcp/authorize?response_type=code&client_id=CID&redirect_uri={redirect}&state=SCEN1"
    )
}

/// A CLI that prints the URL, reads one line and succeeds only when it equals `expected`.
fn fake_cli(url: &str, expected: &str) -> String {
    format!(
        "printf 'Starting authentication\\r\\nVisit this URL to authorize:\\r\\n  %s\\r\\n\\r\\n' '{url}'; \
         printf 'Or paste the redirect URL here: '; read line; \
         if [ \"$line\" = '{expected}' ]; then exit 0; fi; echo \"unexpected input\"; exit 3"
    )
}

fn http_get(port: u16, path: &str) -> Result<String, String> {
    let mut socket = TcpStream::connect(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    socket
        .set_read_timeout(Some(Duration::from_secs(5)))
        .map_err(|e| e.to_string())?;
    write!(socket, "GET {path} HTTP/1.1\r\nHost: localhost\r\n\r\n").map_err(|e| e.to_string())?;
    let mut reply = String::new();
    let _ = socket.read_to_string(&mut reply);
    Ok(reply)
}

/// The fake browser: tries wrong requests first, then the real callback.
fn browser(port: u16) -> Result<(), String> {
    let favicon = http_get(port, "/favicon.ico")?;
    ensure(
        favicon.starts_with("HTTP/1.1 404"),
        "another path should be 404",
    )?;
    let wrong = http_get(port, "/callback?code=CODE1&state=WRONG")?;
    ensure(
        wrong.starts_with("HTTP/1.1 404"),
        "a wrong state should be 404",
    )?;
    let ok = http_get(port, "/callback?code=CODE1&state=SCEN1")?;
    ensure(
        ok.starts_with("HTTP/1.1 200") && ok.contains("Signed in."),
        format!("the callback should be answered with the page, got {ok:?}"),
    )
}

fn wait_for(
    handle: &McpSignIn,
    done: impl Fn(&SignInState) -> bool,
) -> Result<SignInState, String> {
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        let state = handle.state();
        if done(&state) {
            return Ok(state);
        }
        ensure(
            Instant::now() < deadline,
            format!("timed out in state {state:?}"),
        )?;
        std::thread::sleep(Duration::from_millis(50));
    }
}

struct Flow {
    handle: McpSignIn,
    sent: Arc<Mutex<Vec<String>>>,
    opened: Arc<Mutex<Vec<String>>>,
}

fn start(
    runtime: &tokio::runtime::Runtime,
    cli: String,
    server: &str,
    fake_browser: Option<u16>,
) -> Flow {
    start_for(runtime, cli, server, fake_browser, Duration::from_secs(60))
}

fn start_for(
    runtime: &tokio::runtime::Runtime,
    cli: String,
    server: &str,
    fake_browser: Option<u16>,
    timeout: Duration,
) -> Flow {
    let sent = Arc::new(Mutex::new(Vec::new()));
    let opened = Arc::new(Mutex::new(Vec::new()));
    let log = opened.clone();
    let deps = SignInDeps {
        shell: Arc::new(FakeShell {
            cli,
            sent: sent.clone(),
        }),
        open_url: Arc::new(move |url| {
            if let Ok(mut o) = log.lock() {
                o.push(url.to_string());
            }
            if let Some(port) = fake_browser {
                std::thread::spawn(move || browser(port));
            }
            Ok(())
        }),
        signed_in: Arc::new(|_| {}),
        timeout,
    };
    let request = SignInRequest {
        laptop: "l1".into(),
        start: "/work/proj dir".into(),
        server: server.into(),
    };
    Flow {
        handle: McpSignIn::start(runtime.handle(), deps, request),
        sent,
        opened,
    }
}

pub fn run(stand: &Stand) -> StepResult {
    let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    browser_round_trip(&runtime)?;
    paste_fallback(&runtime)?;
    rejected_address(&runtime)?;
    cancel(&runtime)?;
    port_freed(&runtime, false)?;
    port_freed(&runtime, true)?;
    env_file_symlink(stand)?;
    quoting(&runtime)
}

fn browser_round_trip(runtime: &tokio::runtime::Runtime) -> StepResult {
    let port = free_port()?;
    let url = authorization_url(&format!("http%3A%2F%2Flocalhost%3A{port}%2Fcallback"));
    let expected = format!("http://localhost:{port}/callback?code=CODE1&state=SCEN1");
    let flow = start(runtime, fake_cli(&url, &expected), SERVER, Some(port));
    let held = wait_for(&flow.handle, |s| {
        matches!(s, SignInState::Confirm { .. } | SignInState::Failed(_))
    })?;
    ensure(
        matches!(&held, SignInState::Confirm { host } if host == "portal.example.test"),
        format!("the host should be shown before anything opens, got {held:?}"),
    )?;
    std::thread::sleep(Duration::from_millis(300));
    ensure(
        flow.opened.lock().map_err(|e| e.to_string())?.is_empty(),
        "the browser must not open before the click",
    )?;
    flow.handle.open_browser();
    let end = wait_for(&flow.handle, |s| {
        matches!(s, SignInState::Done(_) | SignInState::Failed(_))
    })?;
    ensure(
        matches!(&end, SignInState::Done(m) if m.contains("Signed in to portal")),
        format!("the sign-in should end Done, got {end:?}"),
    )?;
    let opened = flow.opened.lock().map_err(|e| e.to_string())?;
    ensure(
        opened.len() == 1 && opened[0] == url,
        "the browser should be opened once with the URL",
    )
}

fn paste_fallback(runtime: &tokio::runtime::Runtime) -> StepResult {
    let url = authorization_url("http%3A%2F%2Fevil.test%3A1%2Fcallback");
    let pasted = "http://localhost:1/callback?code=C&state=S";
    let flow = start(runtime, fake_cli(&url, pasted), SERVER, None);
    let state = wait_for(&flow.handle, |s| {
        matches!(s, SignInState::NeedPaste { .. } | SignInState::Failed(_))
    })?;
    ensure(
        matches!(&state, SignInState::NeedPaste { link: Some(l), .. } if *l == url),
        format!("a foreign redirect should ask for the pasted address, got {state:?}"),
    )?;
    ensure(
        flow.opened.lock().map_err(|e| e.to_string())?.is_empty(),
        "the browser must not be opened automatically on the fallback",
    )?;
    flow.handle.paste(pasted);
    let end = wait_for(&flow.handle, |s| {
        matches!(s, SignInState::Done(_) | SignInState::Failed(_))
    })?;
    ensure(
        matches!(end, SignInState::Done(_)),
        format!("the pasted address should finish it, got {end:?}"),
    )
}

fn cancel(runtime: &tokio::runtime::Runtime) -> StepResult {
    let flow = start(runtime, "printf 'waiting'; sleep 30".into(), SERVER, None);
    std::thread::sleep(Duration::from_millis(300));
    flow.handle.cancel();
    let end = wait_for(&flow.handle, |s| {
        matches!(s, SignInState::Done(_) | SignInState::Failed(_))
    })?;
    ensure(
        matches!(&end, SignInState::Failed(m) if m == "Canceled."),
        format!("Cancel should end the sign-in, got {end:?}"),
    )
}

fn quoting(runtime: &tokio::runtime::Runtime) -> StepResult {
    let flow = start(runtime, "exit 0".into(), SERVER, None);
    wait_for(&flow.handle, |s| {
        matches!(s, SignInState::Done(_) | SignInState::Failed(_))
    })?;
    let sent = flow.sent.lock().map_err(|e| e.to_string())?;
    let script = sent.first().ok_or("no remote command was run")?;
    ensure(
        script.contains("cd '/work/proj dir'")
            && script.contains("ccd-cli/\"'2.1.330-new'")
            && script.contains("mcp login 'portal' --no-browser"),
        format!("the remote command should quote its arguments and use the newest CLI: {script}"),
    )?;
    let bad = start(runtime, "exit 0".into(), "x; rm -rf ~", None);
    let end = wait_for(&bad.handle, |s| {
        matches!(s, SignInState::Done(_) | SignInState::Failed(_))
    })?;
    ensure(
        matches!(end, SignInState::Failed(_)),
        "an unsafe server name must be refused",
    )?;
    ensure(
        bad.sent.lock().map_err(|e| e.to_string())?.is_empty(),
        "an unsafe server name must not reach the laptop",
    )
}

fn rejected_address(runtime: &tokio::runtime::Runtime) -> StepResult {
    let url = "https://evil.example@portal.example.test/a?redirect_uri=http%3A%2F%2Flocalhost%3A64898%2Fcb&state=S";
    let flow = start(runtime, fake_cli(url, "x"), SERVER, None);
    let state = wait_for(&flow.handle, |s| {
        matches!(s, SignInState::NeedPaste { .. } | SignInState::Failed(_))
    })?;
    ensure(
        matches!(
            &state,
            SignInState::NeedPaste {
                link: None,
                host: None,
                ..
            }
        ),
        format!("an address with user information must not be offered, got {state:?}"),
    )?;
    flow.handle.cancel();
    Ok(())
}

fn port_is_free(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

/// Cancel (or the timeout) while waiting for the browser frees the listener's port.
fn port_freed(runtime: &tokio::runtime::Runtime, by_timeout: bool) -> StepResult {
    let port = free_port()?;
    let url = authorization_url(&format!("http%3A%2F%2Flocalhost%3A{port}%2Fcallback"));
    let timeout = Duration::from_millis(if by_timeout { 1500 } else { 60_000 });
    let flow = start_for(runtime, fake_cli(&url, "x"), SERVER, None, timeout);
    wait_for(&flow.handle, |s| {
        matches!(s, SignInState::Confirm { .. } | SignInState::Failed(_))
    })?;
    ensure(
        !port_is_free(port),
        "the listener should hold the port while waiting",
    )?;
    if !by_timeout {
        flow.handle.cancel();
    }
    let end = wait_for(&flow.handle, |s| {
        matches!(s, SignInState::Done(_) | SignInState::Failed(_))
    })?;
    ensure(
        matches!(end, SignInState::Failed(_)),
        "the sign-in should have ended",
    )?;
    let deadline = Instant::now() + Duration::from_secs(5);
    while !port_is_free(port) {
        ensure(
            Instant::now() < deadline,
            "the port should be free after the sign-in ended",
        )?;
        std::thread::sleep(Duration::from_millis(50));
    }
    Ok(())
}

/// An env file that is a symlink out of the shared folder gives no names; a real one does.
fn env_file_symlink(stand: &Stand) -> StepResult {
    let base = stand.root.join("env-symlink");
    let shared = base.join("shared");
    let outside = base.join("outside");
    for dir in [&shared, &outside] {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(outside.join("other.env"), "OUTSIDE=1\n").map_err(|e| e.to_string())?;
    std::fs::write(shared.join("project.env"), "INSIDE=1\n").map_err(|e| e.to_string())?;
    let names =
        agentbook_engine::test_hooks::env_names_within(&shared, &shared.join("project.env"));
    ensure(
        names == ["INSIDE"],
        format!("a file inside the folder should be read, got {names:?}"),
    )?;
    // Symlinks need no privilege here only where paths start with '/'.
    if std::path::Path::new("/").is_absolute() {
        let made = std::process::Command::new("ln")
            .arg("-s")
            .arg(outside.join("other.env"))
            .arg(shared.join("link.env"))
            .status()
            .map_err(|e| e.to_string())?;
        ensure(made.success(), "ln -s failed")?;
        let linked =
            agentbook_engine::test_hooks::env_names_within(&shared, &shared.join("link.env"));
        ensure(
            linked.is_empty(),
            format!("a symlink out of the folder must give no names, got {linked:?}"),
        )?;
    }
    if std::path::Path::new("/").is_absolute() {
        fifo_does_not_block(&base)?;
    }
    Ok(())
}

/// A FIFO named like the env file or `.mcp.json` (made by a laptop process) must not hang a read.
fn fifo_does_not_block(base: &std::path::Path) -> StepResult {
    let shared = base.join("shared");
    let project = base.join("fifo-project");
    std::fs::create_dir_all(&project).map_err(|e| e.to_string())?;
    for fifo in [shared.join("fifo.env"), project.join(".mcp.json")] {
        let made = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .map_err(|e| e.to_string())?;
        ensure(made.success(), "mkfifo failed")?;
    }
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let names =
            agentbook_engine::test_hooks::env_names_within(&shared, &shared.join("fifo.env"));
        let servers = agentbook_engine::test_hooks::mcp_candidates_in(&project);
        let _ = tx.send((names, servers));
    });
    let (names, servers) = rx
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "reading a FIFO blocked")?;
    ensure(
        names.is_empty() && servers.is_empty(),
        "a FIFO must give no names and no servers",
    )
}
