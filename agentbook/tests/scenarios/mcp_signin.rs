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
//! - the remote command quotes the server name and runs the newest CLI;
//! - a project server the laptop has not allowed is asked about first (server and host shown):
//!   nothing is written until the click, then the laptop's allowed list gets the request's server
//!   (never a name from the CLI output), the login runs again and ends Done; Cancel writes
//!   nothing; a second refusal ends with a plain message and no more launches; a failed write
//!   shows its own plain sentence;
//! - the real write of the allowed list (a fake home) creates or merges the laptop's settings and
//!   keeps every other key; a file that is not a JSON object, a directory, or a file changed since
//!   the read is left alone;
//! - the host in the question is read from the folder's `.mcp.json`.

use std::io::{Read, Write};
use std::net::TcpStream;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use agentbook_engine::mcp_signin::{
    CliProcess, LaptopShell, McpSignIn, SignInDeps, SignInRequest, SignInState, wire,
};
use agentbook_engine::test_hooks::{allow_in_laptop, server_host_in};

use crate::stand::{Stand, StepResult, ensure};

const SERVER: &str = "portal";

/// A laptop shell whose "CLI" is the given `sh` script; scripts the engine sends are recorded.
struct FakeShell {
    /// The script of each launch in turn; the last one repeats.
    cli: Vec<String>,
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
        let mut sent = self.sent.lock().map_err(|e| e.to_string())?;
        let cli = self.cli.get(sent.len()).or(self.cli.last());
        sent.push(script.to_string());
        let child = tokio::process::Command::new("sh")
            .arg("-c")
            .arg(cli.ok_or("no fake CLI")?)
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
    allowed: Arc<Mutex<Vec<String>>>,
}

type Allow = Result<(), String>;

fn start(
    runtime: &tokio::runtime::Runtime,
    cli: String,
    server: &str,
    fake_browser: Option<u16>,
) -> Flow {
    start_for(runtime, cli, server, fake_browser, Duration::from_secs(60))
}

fn start_clis(runtime: &tokio::runtime::Runtime, clis: Vec<String>, allow: Allow) -> Flow {
    start_with(runtime, clis, SERVER, None, Duration::from_secs(60), allow)
}

fn start_for(
    runtime: &tokio::runtime::Runtime,
    cli: String,
    server: &str,
    fake_browser: Option<u16>,
    timeout: Duration,
) -> Flow {
    start_with(runtime, vec![cli], server, fake_browser, timeout, Ok(()))
}

fn start_with(
    runtime: &tokio::runtime::Runtime,
    clis: Vec<String>,
    server: &str,
    fake_browser: Option<u16>,
    timeout: Duration,
    allow: Allow,
) -> Flow {
    let sent = Arc::new(Mutex::new(Vec::new()));
    let opened = Arc::new(Mutex::new(Vec::new()));
    let allowed = Arc::new(Mutex::new(Vec::new()));
    let log = opened.clone();
    let asked = allowed.clone();
    let deps = SignInDeps {
        shell: Arc::new(FakeShell {
            cli: clis,
            sent: sent.clone(),
        }),
        allow_server: Arc::new(move |req| {
            if let Ok(mut a) = asked.lock() {
                a.push(req.server.clone());
            }
            allow.clone()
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
        server_host: Some("portal.example.test".into()),
    };
    Flow {
        handle: McpSignIn::start(runtime.handle(), deps, request),
        sent,
        opened,
        allowed,
    }
}

pub fn run(stand: &Stand) -> StepResult {
    let runtime = tokio::runtime::Runtime::new().map_err(|e| e.to_string())?;
    browser_round_trip(&runtime)?;
    paste_fallback(&runtime)?;
    rejected_address(&runtime)?;
    cancel(&runtime)?;
    approval_round_trip(&runtime)?;
    approval_cancel_and_timeout(&runtime)?;
    approval_refused_again(&runtime)?;
    approval_write_failed(&runtime)?;
    allow_in_fake_home(stand)?;
    allow_refused(stand)?;
    server_host_lookup(stand)?;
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

const REFUSAL: &str = "printf '\"other\" is from .mcp.json and awaiting approval. Run claude in this directory to review it first.\\r\\n'; exit 1";

fn wait_end(handle: &McpSignIn) -> Result<SignInState, String> {
    wait_for(handle, |s| {
        matches!(s, SignInState::Done(_) | SignInState::Failed(_))
    })
}

fn wait_approval(handle: &McpSignIn) -> Result<SignInState, String> {
    wait_for(handle, |s| {
        matches!(s, SignInState::NeedApproval { .. } | SignInState::Failed(_))
    })
}

fn launches(flow: &Flow) -> Result<usize, String> {
    Ok(flow.sent.lock().map_err(|e| e.to_string())?.len())
}

fn writes(flow: &Flow) -> Result<Vec<String>, String> {
    Ok(flow.allowed.lock().map_err(|e| e.to_string())?.clone())
}

/// A refusal naming another server, then the real sign-in: the question, the click, two launches.
fn approval_round_trip(runtime: &tokio::runtime::Runtime) -> StepResult {
    let port = free_port()?;
    let url = authorization_url(&format!("http%3A%2F%2Flocalhost%3A{port}%2Fcallback"));
    let expected = format!("http://localhost:{port}/callback?code=CODE1&state=SCEN1");
    let ok = fake_cli(&url, &expected);
    let flow = start_with(
        runtime,
        vec![REFUSAL.into(), ok],
        SERVER,
        Some(port),
        Duration::from_secs(60),
        Ok(()),
    );
    let asked = wait_approval(&flow.handle)?;
    ensure(
        matches!(&asked, SignInState::NeedApproval { server, host }
            if server == SERVER && host.as_deref() == Some("portal.example.test")),
        format!("the laptop's refusal should ask the operator, got {asked:?}"),
    )?;
    std::thread::sleep(Duration::from_millis(300));
    ensure(
        writes(&flow)?.is_empty() && launches(&flow)? == 1,
        "nothing is written or relaunched before the click",
    )?;
    ensure(
        flow.opened.lock().map_err(|e| e.to_string())?.is_empty(),
        "nothing opens in the browser while asking",
    )?;
    flow.handle.approve();
    let held = wait_for(&flow.handle, |s| {
        matches!(s, SignInState::Confirm { .. } | SignInState::Failed(_))
    })?;
    ensure(
        matches!(&held, SignInState::Confirm { host } if host == "portal.example.test"),
        format!("after allowing, the sign-in goes on to the host question, got {held:?}"),
    )?;
    ensure(
        writes(&flow)? == [SERVER],
        format!(
            "the request's server is allowed once, not the name in the CLI output: {:?}",
            writes(&flow)?
        ),
    )?;
    flow.handle.open_browser();
    let end = wait_end(&flow.handle)?;
    ensure(
        matches!(&end, SignInState::Done(m) if m.contains("Signed in to portal")),
        format!("the sign-in should end Done, got {end:?}"),
    )?;
    ensure(
        launches(&flow)? == 2 && writes(&flow)?.len() == 1,
        "exactly two launches and one write",
    )
}

/// Cancel, and the timeout, while asked: nothing is written and the process has ended.
fn approval_cancel_and_timeout(runtime: &tokio::runtime::Runtime) -> StepResult {
    let flow = start_clis(runtime, vec![REFUSAL.into()], Ok(()));
    wait_approval(&flow.handle)?;
    flow.handle.cancel();
    let end = wait_end(&flow.handle)?;
    ensure(
        matches!(&end, SignInState::Failed(m) if m == "Canceled."),
        format!("Cancel should end the sign-in, got {end:?}"),
    )?;
    ensure(
        writes(&flow)?.is_empty() && launches(&flow)? == 1,
        "Cancel writes nothing and does not relaunch",
    )?;
    let timed = start_with(
        runtime,
        vec![REFUSAL.into()],
        SERVER,
        None,
        Duration::from_millis(1500),
        Ok(()),
    );
    wait_approval(&timed.handle)?;
    let end = wait_end(&timed.handle)?;
    ensure(
        matches!(&end, SignInState::Failed(m) if m == "Timed out after 5 minutes."),
        format!("the timeout should end the question, got {end:?}"),
    )?;
    ensure(writes(&timed)?.is_empty(), "the timeout writes nothing")
}

/// A refusal after allowing ends with a plain message: one write, two launches, no raw line.
fn approval_refused_again(runtime: &tokio::runtime::Runtime) -> StepResult {
    let flow = start_clis(runtime, vec![REFUSAL.into()], Ok(()));
    wait_approval(&flow.handle)?;
    flow.handle.approve();
    let end = wait_end(&flow.handle)?;
    ensure(
        matches!(&end, SignInState::Failed(m)
            if m.contains(SERVER) && !m.contains("awaiting") && !m.contains(".mcp.json")),
        format!("a second refusal should end with a plain message, got {end:?}"),
    )?;
    std::thread::sleep(Duration::from_millis(300));
    ensure(
        launches(&flow)? == 2 && writes(&flow)?.len() == 1,
        "a second refusal is not asked about again",
    )
}

const NOT_AN_OBJECT: &str = "The laptop's settings file is not in a form AgentBook can change.";

fn approval_write_failed(runtime: &tokio::runtime::Runtime) -> StepResult {
    let flow = start_clis(runtime, vec![REFUSAL.into()], Err(NOT_AN_OBJECT.into()));
    wait_approval(&flow.handle)?;
    flow.handle.approve();
    let end = wait_end(&flow.handle)?;
    ensure(
        matches!(&end, SignInState::Failed(m) if m == NOT_AN_OBJECT),
        format!("the plain sentence of a failed write should be shown, got {end:?}"),
    )?;
    ensure(launches(&flow)? == 1, "a failed write does not relaunch")
}

/// Runs the scripts of the real write in `sh` with `HOME` set to a fake home.
struct HomeShell {
    home: std::path::PathBuf,
    /// Written over the settings file just before the second script runs (a change between the
    /// read and the write).
    tamper: Option<String>,
    calls: std::sync::atomic::AtomicUsize,
}

impl HomeShell {
    fn new(home: &std::path::Path) -> Self {
        Self {
            home: home.to_path_buf(),
            tamper: None,
            calls: std::sync::atomic::AtomicUsize::new(0),
        }
    }
}

impl LaptopShell for HomeShell {
    fn capture(&self, _laptop: &str, script: &str) -> Result<String, String> {
        let call = self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        if let (1, Some(text)) = (call, &self.tamper) {
            std::fs::write(self.home.join(".claude/settings.json"), text)
                .map_err(|e| e.to_string())?;
        }
        let out = std::process::Command::new("sh")
            .arg("-c")
            .arg(script)
            .env("HOME", &self.home)
            .output()
            .map_err(|e| e.to_string())?;
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    fn spawn_pty(&self, _laptop: &str, _script: &str) -> Result<CliProcess, String> {
        Err("not used".into())
    }
}

fn allow_request() -> SignInRequest {
    SignInRequest {
        laptop: "l1".into(),
        start: "/work".into(),
        server: SERVER.into(),
        server_host: None,
    }
}

/// The real write: a missing file is created, an existing one merged with its keys kept, and a
/// file that is not a JSON object is left untouched.
fn allow_in_fake_home(stand: &Stand) -> StepResult {
    let home = stand.root.join("allow-home");
    let dir = home.join(".claude");
    std::fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let shell = HomeShell::new(&home);
    let file = dir.join("settings.json");
    let read = || -> Result<serde_json::Value, String> {
        let text = std::fs::read_to_string(&file).map_err(|e| e.to_string())?;
        serde_json::from_str(&text).map_err(|e| e.to_string())
    };
    allow_in_laptop(&shell, &allow_request())?;
    ensure(
        read()? == serde_json::json!({"enabledMcpjsonServers": [SERVER]}),
        "a missing settings file should be created with the server",
    )?;
    std::fs::write(
        &file,
        r#"{"env": {"NOTE": "it's \"x\" $HOME `id`"}, "enabledMcpjsonServers": ["a"]}"#,
    )
    .map_err(|e| e.to_string())?;
    allow_in_laptop(&shell, &allow_request())?;
    allow_in_laptop(&shell, &allow_request())?;
    ensure(
        read()?
            == serde_json::json!({
                "env": {"NOTE": "it's \"x\" $HOME `id`"},
                "enabledMcpjsonServers": ["a", SERVER],
            }),
        format!(
            "the merge keeps every key and adds the server once, got {:?}",
            read()?
        ),
    )?;
    let leftovers = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .count();
    ensure(
        leftovers == 1,
        "the temporary file is renamed, not left behind",
    )?;
    let pushed = agentbook_engine::test_hooks::merge_settings(Some(
        &std::fs::read_to_string(&file).map_err(|e| e.to_string())?,
    ))
    .ok_or("the context push should merge the file")?;
    ensure(
        serde_json::from_str::<serde_json::Value>(&pushed).map_err(|e| e.to_string())?["enabledMcpjsonServers"]
            == serde_json::json!(["a", SERVER]),
        "the context push keeps the allowed list on every Open",
    )?;
    Ok(())
}

/// Files the write must leave alone: not a JSON object, a directory, a change between the read
/// and the write.
fn allow_refused(stand: &Stand) -> StepResult {
    let home = stand.root.join("allow-refused");
    let dir = home.join(".claude");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join("settings.json");
    let shell = HomeShell::new(&home);
    std::fs::write(&file, "[1]").map_err(|e| e.to_string())?;
    ensure(
        allow_in_laptop(&shell, &allow_request()) == Err(NOT_AN_OBJECT.to_string()),
        "a file that is not a JSON object gets the plain sentence",
    )?;
    ensure(
        std::fs::read_to_string(&file).map_err(|e| e.to_string())? == "[1]",
        "a file that is not a JSON object stays as it was",
    )?;
    std::fs::remove_file(&file).map_err(|e| e.to_string())?;
    std::fs::create_dir(&file).map_err(|e| e.to_string())?;
    ensure(
        allow_in_laptop(&shell, &allow_request())
            == Err("The laptop's settings could not be read.".to_string()),
        "a settings path that cannot be read is not written",
    )?;
    ensure(file.is_dir(), "an unreadable settings path stays as it was")?;
    std::fs::remove_dir(&file).map_err(|e| e.to_string())?;
    std::fs::write(&file, r#"{"a": 1}"#).map_err(|e| e.to_string())?;
    let mut racing = HomeShell::new(&home);
    racing.tamper = Some(r#"{"a": 2}"#.into());
    let end = allow_in_laptop(&racing, &allow_request());
    ensure(
        matches!(&end, Err(m) if m.contains("changed")),
        format!("a file changed since the read must not be overwritten, got {end:?}"),
    )?;
    ensure(
        std::fs::read_to_string(&file).map_err(|e| e.to_string())? == r#"{"a": 2}"#,
        "the newer content stays",
    )?;
    let leftovers = std::fs::read_dir(&dir).map_err(|e| e.to_string())?.count();
    ensure(leftovers == 1, "no temporary file is left behind")
}

/// The host shown in the question comes from the folder's `.mcp.json`.
fn server_host_lookup(stand: &Stand) -> StepResult {
    let dir = stand.root.join("host-lookup");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    ensure(
        server_host_in(&dir, SERVER).is_none(),
        "no .mcp.json gives no host",
    )?;
    std::fs::write(
        dir.join(".mcp.json"),
        r#"{"mcpServers": {"portal": {"type": "http", "url": "https://portal.example.test/mcp"}}}"#,
    )
    .map_err(|e| e.to_string())?;
    ensure(
        server_host_in(&dir, SERVER).as_deref() == Some("portal.example.test"),
        "the host of the server's url should be read",
    )?;
    ensure(
        server_host_in(&dir, "other").is_none(),
        "another server has no host",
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
