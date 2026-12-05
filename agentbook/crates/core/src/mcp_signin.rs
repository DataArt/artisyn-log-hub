//! Browser sign-in for MCP servers that live in a laptop: which servers of a `.mcp.json` need it,
//! which Claude CLI to run, and the parts of its output and of the browser's callback.
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-mcp-signin.md`.

use serde_json::Value;

/// The host of `name`'s `url` in a `.mcp.json`, for display only: `None` unless it passes the same
/// host rules as [`check_auth_url`].
pub fn server_host(mcp_json: &str, name: &str) -> Option<String> {
    let Ok(Value::Object(root)) = serde_json::from_str::<Value>(mcp_json) else {
        return None;
    };
    let url = root.get("mcpServers")?.get(name)?.get("url")?.as_str()?;
    check_auth_url(url).ok()
}

/// `[A-Za-z0-9._-]+` not starting with `-`: the server names passed to the remote command.
pub fn valid_server_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// The servers of a `.mcp.json` that sign in through a browser: type `http` or `sse` (or a `url`
/// and no `command`) and no `Authorization` header. Unreadable text gives none.
pub fn mcp_candidates(text: &str) -> Vec<String> {
    let Ok(Value::Object(root)) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    let Some(Value::Object(servers)) = root.get("mcpServers") else {
        return Vec::new();
    };
    servers
        .iter()
        .filter(|(name, server)| valid_server_name(name) && needs_sign_in(server))
        .map(|(name, _)| name.clone())
        .collect()
}

fn needs_sign_in(server: &Value) -> bool {
    let kind = server.get("type").and_then(Value::as_str).unwrap_or("");
    let remote = kind.eq_ignore_ascii_case("http")
        || kind.eq_ignore_ascii_case("sse")
        || (kind.is_empty() && server.get("url").is_some() && server.get("command").is_none());
    let authorized = server
        .get("headers")
        .and_then(Value::as_object)
        .is_some_and(|h| h.keys().any(|k| k.eq_ignore_ascii_case("authorization")));
    remote && !authorized
}

/// The newest entry of a `ccd-cli` listing: the highest leading version (`2.1.330-b7102d`), a
/// longer version beating its prefix, ties by name. Entries not starting with a digit are skipped.
pub fn newest_cli(entries: &[String]) -> Option<String> {
    entries
        .iter()
        .map(|e| e.trim())
        .filter(|e| e.starts_with(|c: char| c.is_ascii_digit()) && valid_server_name(e))
        .max_by_key(|e| (version_of(e), e.to_string()))
        .map(str::to_string)
}

fn version_of(entry: &str) -> Vec<u64> {
    let head: String = entry
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    head.split('.').filter_map(|p| p.parse().ok()).collect()
}

/// The first `http(s)` URL in the CLI output, once it is complete (followed by whitespace, ESC or
/// BEL). Terminal escapes around it are not part of it.
pub fn extract_auth_url(output: &str) -> Option<String> {
    let start = ["https://", "http://"]
        .iter()
        .filter_map(|p| output.find(p))
        .min()?;
    let rest = &output[start..];
    let end = rest.find(|c: char| c.is_whitespace() || c == '\u{1b}' || c == '\u{7}')?;
    Some(rest[..end].to_string())
}

/// Where the browser will be sent back to, from the authorization URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Redirect {
    pub host: String,
    pub port: u16,
    pub path: String,
    pub state: String,
}

fn split_url(url: &str) -> Option<(&str, &str, &str)> {
    let (scheme, rest) = url.split_once("://")?;
    let rest = rest.split('#').next().unwrap_or(rest);
    let (before_query, query) = rest.split_once('?').unwrap_or((rest, ""));
    Some((scheme, before_query, query))
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = bytes
            .get(i + 1..i + 3)
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match (bytes[i], hex) {
            (b'%', Some(b)) => {
                out.push(b);
                i += 3;
            }
            (b, _) => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| percent_decode(v))
    })
}

fn is_loopback(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1")
}

const MAX_URL_BYTES: usize = 4096;
const MAX_HOST_BYTES: usize = 253;

/// A DNS name, not a numeric address in disguise (`127.1`, `2130706433`, `0x7f.0.0.1`): at most 253
/// bytes, no empty label, and a last label that starts with a letter.
fn is_domain_name(host: &str) -> bool {
    host.len() <= MAX_HOST_BYTES
        && host.split('.').all(|label| !label.is_empty())
        && host
            .rsplit('.')
            .next()
            .is_some_and(|last| last.starts_with(|c: char| c.is_ascii_alphabetic()))
}

/// Whether the host (letters, digits, dots, dashes; a DNS name for `https`) and the optional port
/// (up to five digits) of an authority are well formed.
fn authority_ok(scheme: &str, host: &str, port: Option<&str>) -> bool {
    let host_ok = !host.is_empty()
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    let port_ok =
        port.is_none_or(|p| !p.is_empty() && p.len() <= 5 && p.chars().all(|c| c.is_ascii_digit()));
    host_ok && port_ok && (scheme != "https" || is_domain_name(host))
}

/// `text` cut to about `max` characters by leaving out its middle (`head…tail`), keeping most of the
/// end, where a host's registrable name is.
pub fn elide_middle(text: &str, max: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max || max < 4 {
        return text.to_string();
    }
    let tail = (max - 1) * 2 / 3;
    let head = max - 1 - tail;
    let start: String = chars[..head].iter().collect();
    let end: String = chars[chars.len() - tail..].iter().collect();
    format!("{start}…{end}")
}

/// Accepts a sign-in address only when it is `https:` (or `http:` to `localhost` / `127.0.0.1`),
/// has a plain host and no user information, backslash, whitespace or control character, and is at
/// most 4096 bytes. Returns the host.
pub fn check_auth_url(url: &str) -> Result<String, String> {
    if url.len() > MAX_URL_BYTES {
        return Err("the sign-in address is too long".into());
    }
    if url
        .chars()
        .any(|c| c == '\\' || c.is_whitespace() || c.is_control())
    {
        return Err("the sign-in address has characters that cannot be used".into());
    }
    let (scheme, rest) = url
        .split_once("://")
        .ok_or("the sign-in address is not a URL")?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return Err("the sign-in address has user information".into());
    }
    let (host, port) = authority.split_once(':').unzip();
    let host = host.unwrap_or(authority);
    if !authority_ok(scheme, host, port) {
        return Err("the sign-in address has no valid host".into());
    }
    if scheme == "https" || (scheme == "http" && is_loopback(host)) {
        Ok(host.to_string())
    } else {
        Err("the sign-in address is not https".into())
    }
}

/// Reads the `redirect_uri` (`http://localhost|127.0.0.1:<port>/<path>`, port 1024..=65535) and
/// `state` of an authorization URL that passed [`check_auth_url`].
pub fn redirect_of(auth_url: &str) -> Result<Redirect, String> {
    check_auth_url(auth_url)?;
    let (_, _, query) = split_url(auth_url).ok_or("the sign-in address is not a URL")?;
    let redirect = query_param(query, "redirect_uri").ok_or("the address has no redirect_uri")?;
    let state = query_param(query, "state")
        .filter(|s| !s.is_empty())
        .ok_or("the address has no state")?;
    let (r_scheme, r_rest, _) = split_url(&redirect).ok_or("redirect_uri is not a URL")?;
    let (authority, path) = r_rest.split_at(r_rest.find('/').unwrap_or(r_rest.len()));
    let (r_host, port) = authority
        .split_once(':')
        .ok_or("redirect_uri has no port")?;
    let port: u16 = port.parse().map_err(|_| "redirect_uri has no valid port")?;
    if r_scheme != "http" || !is_loopback(r_host) || path.is_empty() {
        return Err("redirect_uri is not a local http address".into());
    }
    if port < 1024 {
        return Err("redirect_uri port is below 1024".into());
    }
    Ok(Redirect {
        host: r_host.to_string(),
        port,
        path: path.to_string(),
        state,
    })
}

/// What the one-shot listener does with a request line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Callback {
    /// The expected callback; the raw query string to send back to the CLI.
    Match(String),
    NotFound,
}

/// `GET <redirect path>?…state=<expected>…` is the callback; anything else is not found.
pub fn match_callback(request_line: &str, redirect: &Redirect) -> Callback {
    let mut parts = request_line.split_whitespace();
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else {
        return Callback::NotFound;
    };
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let state_ok = query_param(query, "state").as_deref() == Some(redirect.state.as_str());
    if path == redirect.path && state_ok {
        Callback::Match(query.to_string())
    } else {
        Callback::NotFound
    }
}

/// The full redirect URL the CLI waits for.
pub fn redirect_url(redirect: &Redirect, query: &str) -> String {
    format!(
        "http://{}:{}{}?{query}",
        redirect.host, redirect.port, redirect.path
    )
}

/// The text with every `?query` and `#fragment` cut to `?…` / `#…` (through any escape inside it,
/// up to whitespace), and terminal escapes and CRs removed.
pub fn redact(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => skip_escape(&mut chars),
            '\r' => {}
            '?' | '#' => {
                out.push(c);
                out.push('…');
                while chars.next_if(|n| !n.is_whitespace()).is_some() {}
            }
            c => out.push(c),
        }
    }
    out
}

/// Skips the rest of an escape sequence after ESC: `[`…final byte, or `]`… up to BEL or ESC.
fn skip_escape(chars: &mut std::iter::Peekable<std::str::Chars<'_>>) {
    match chars.next() {
        Some('[') => {
            for c in chars.by_ref() {
                if ('@'..='~').contains(&c) {
                    break;
                }
            }
        }
        Some(']') => {
            while chars.next_if(|c| *c != '\u{7}' && *c != '\u{1b}').is_some() {}
            if chars.peek() == Some(&'\u{7}') {
                chars.next();
            }
        }
        _ => {}
    }
}

/// Whether the CLI refused because the laptop has not allowed a `.mcp.json` server
/// ("<name> is from .mcp.json and awaiting approval. …").
pub fn awaiting_approval(output: &str) -> bool {
    redact(output)
        .lines()
        .any(|l| l.contains("from .mcp.json") && l.contains("awaiting approval"))
}

/// The last `count` non-empty lines of the CLI output, redacted, without ssh's own
/// "Connection to … closed." line.
pub fn last_lines(output: &str, count: usize) -> String {
    let clean = redact(output);
    let lines: Vec<&str> = clean
        .lines()
        .map(str::trim)
        .filter(|l| !(l.is_empty() || l.starts_with("Connection to ") && l.ends_with(" closed.")))
        .collect();
    lines[lines.len().saturating_sub(count)..].join("\n")
}

/// The `candidates` that the laptop's auth cache names and AgentBook has not signed in since
/// (`signed`: server and epoch ms). The cache is only a hint: a bad file names nobody.
pub fn needing_sign_in(
    candidates: &[String],
    cache: Option<&str>,
    signed: &[(String, u64)],
) -> Vec<String> {
    let Some(Value::Object(entries)) = cache.and_then(|c| serde_json::from_str::<Value>(c).ok())
    else {
        return Vec::new();
    };
    candidates
        .iter()
        .filter(|name| {
            let Some(entry) = entries.get(name.as_str()) else {
                return false;
            };
            let stamp = entry
                .get("timestamp")
                .and_then(|t| t.as_u64().or_else(|| t.as_f64().map(|f| f.max(0.0) as u64)))
                .unwrap_or(0);
            !signed.iter().any(|(n, at)| n == *name && *at > stamp)
        })
        .cloned()
        .collect()
}

/// Printed around the auth cache file in the poller's probe.
pub const PROBE_BEGIN: &str = "AGENTBOOK-MCP-AUTH-BEGIN";
pub const PROBE_END: &str = "AGENTBOOK-MCP-AUTH-END";

/// Splits the probe output at the first begin marker: the text before it (the only part to trust)
/// and the file text between the markers, when there is one.
pub fn split_probe(output: &str) -> (&str, Option<String>) {
    let Some(at) = output.find(PROBE_BEGIN) else {
        return (output, None);
    };
    let body = &output[at + PROBE_BEGIN.len()..];
    let file = body.find(PROBE_END).map(|e| body[..e].trim().to_string());
    (&output[..at], file)
}
