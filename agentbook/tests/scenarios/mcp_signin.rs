//! Browser sign-in for an MCP server in a laptop, without Docker, ssh or a browser: a fake laptop
//! shell runs a shell script that prints an authorization URL and waits for the redirect URL, and
//! a fake browser calls the one-shot loopback listener.
//!
//! - the listener answers 404 to other paths and to a wrong `state`, then the callback with a page
//!   and the CLI gets the full redirect URL: the sign-in ends Done;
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
        timeout: Duration::from_secs(60),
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

pub fn run(_stand: &Stand) -> StepResult {
    let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    browser_round_trip(&runtime)?;
    paste_fallback(&runtime)?;
    cancel(&runtime)?;
    quoting(&runtime)
}

fn browser_round_trip(runtime: &tokio::runtime::Runtime) -> StepResult {
    let port = free_port()?;
    let url = authorization_url(&format!("http%3A%2F%2Flocalhost%3A{port}%2Fcallback"));
    let expected = format!("http://localhost:{port}/callback?code=CODE1&state=SCEN1");
    let flow = start(runtime, fake_cli(&url, &expected), SERVER, Some(port));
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
