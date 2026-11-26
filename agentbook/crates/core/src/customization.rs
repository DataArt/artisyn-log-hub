//! The `customizations.agentbook` block of a devcontainer config (JSONC) and the start folder it
//! implies: read from the config file itself, so it is known without Docker or the devcontainer
//! CLI.
//!
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-customization.md`.

use std::collections::BTreeMap;

use serde_json::Value;

/// A variable's how-to line and link.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct VarHelp {
    pub help: Option<String>,
    /// As written; only [`https_link`] says whether it may be opened.
    pub url: Option<String>,
}

/// What a config asks of AgentBook. [`Customization::default`] is the config without the block.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Customization {
    /// Where Claude starts, relative to the folder holding `.devcontainer` (`""` = that folder).
    pub start_folder: Option<String>,
    /// `false`: the host's `~/.claude/{skills,agents,commands}` are not copied.
    pub host_claude_config: bool,
    pub variables: BTreeMap<String, VarHelp>,
}

impl Default for Customization {
    fn default() -> Self {
        Self {
            start_folder: None,
            host_claude_config: true,
            variables: BTreeMap::new(),
        }
    }
}

/// Removes `//` and `/* */` comments, a leading BOM and trailing commas, leaving strings intact.
pub fn strip_jsonc(text: &str) -> String {
    let chars: Vec<char> = text.trim_start_matches('\u{feff}').chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        match (c, next) {
            ('"', _) => {
                out.push(c);
                i += 1;
                while i < chars.len() {
                    out.push(chars[i]);
                    let escaped = chars[i] == '\\';
                    i += 1;
                    if escaped && i < chars.len() {
                        out.push(chars[i]);
                        i += 1;
                    } else if chars[i - 1] == '"' {
                        break;
                    }
                }
            }
            ('/', Some('/')) => {
                while i < chars.len() && chars[i] != '\n' {
                    i += 1;
                }
            }
            ('/', Some('*')) => {
                i += 2;
                while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                    i += 1;
                }
                i += 2;
            }
            (',', _) => {
                let closes = chars[i + 1..]
                    .iter()
                    .find(|ch| !ch.is_whitespace())
                    .is_some_and(|ch| matches!(ch, '}' | ']'));
                if !closes {
                    out.push(c);
                }
                i += 1;
            }
            _ => {
                out.push(c);
                i += 1;
            }
        }
    }
    out
}

/// A `startFolder` as a relative `/`-separated path; `None` for an absolute one or one that
/// leaves the holder folder.
fn normalize_start(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let b = raw.as_bytes();
    let absolute = raw.starts_with(['/', '\\']) || (b.len() >= 2 && b[1] == b':');
    let segments: Vec<&str> = raw
        .split(['/', '\\'])
        .filter(|s| !s.is_empty() && *s != ".")
        .collect();
    if absolute || segments.contains(&"..") {
        return None;
    }
    Some(segments.join("/"))
}

fn non_empty(v: Option<&Value>) -> Option<String> {
    v.and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Reads the block from a config file's text. Anything unreadable, missing or unknown gives the
/// defaults for that key.
pub fn parse(text: &str) -> Customization {
    let mut out = Customization::default();
    let Ok(root) = serde_json::from_str::<Value>(&strip_jsonc(text)) else {
        return out;
    };
    let Some(block) = root
        .pointer("/customizations/agentbook")
        .and_then(Value::as_object)
    else {
        return out;
    };
    out.start_folder = block
        .get("startFolder")
        .and_then(Value::as_str)
        .and_then(normalize_start);
    out.host_claude_config = block.get("hostClaudeConfig") != Some(&Value::Bool(false));
    if let Some(Value::Object(vars)) = block.get("variables") {
        for (name, v) in vars {
            let help = VarHelp {
                help: non_empty(v.get("help")),
                url: non_empty(v.get("url")),
            };
            if help != VarHelp::default() {
                out.variables.insert(name.clone(), help);
            }
        }
    }
    out
}

/// The URL when it may be opened as a link: `https:` with a host and no whitespace.
pub fn https_link(url: &str) -> Option<&str> {
    let url = url.trim();
    let scheme = url
        .get(..8)
        .filter(|p| p.eq_ignore_ascii_case("https://"))?;
    let host = &url[scheme.len()..];
    let ok = !host.is_empty()
        && !host.starts_with(['/', '?', '#'])
        && !url.chars().any(|c| c.is_whitespace() || c.is_control());
    ok.then_some(url)
}

/// The folder that holds the config's `.devcontainer` (relative to the shared folder,
/// `/`-separated, `""` = the shared folder itself). A config path without a `.devcontainer`
/// segment is held by its own folder.
pub fn config_holder(config: &str) -> String {
    let segments: Vec<&str> = config
        .split(['/', '\\'])
        .filter(|s| !s.is_empty() && *s != ".")
        .collect();
    let cut = segments
        .iter()
        .position(|s| *s == ".devcontainer" || *s == ".devcontainer.json")
        .unwrap_or(segments.len().saturating_sub(1));
    segments[..cut].join("/")
}

/// Where Claude's start folder came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartSource {
    /// The config's `startFolder`.
    Equipment,
    /// The `.claude/` answer stored for the folder.
    Claude,
}

/// The derived start folder, relative to the shared folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Start {
    pub dir: String,
    pub source: StartSource,
}

/// Claude's start folder for the chosen Equipment: the config's `startFolder` (below the folder
/// holding the config) wins; else the stored `.claude/` answer; `None` while neither exists.
pub fn derive_start(
    config: Option<&str>,
    custom: &Customization,
    stored_claude: Option<&str>,
) -> Option<Start> {
    if let (Some(config), Some(start)) = (config, &custom.start_folder) {
        let holder = config_holder(config);
        let dir = [holder.as_str(), start.as_str()]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("/");
        return Some(Start {
            dir,
            source: StartSource::Equipment,
        });
    }
    stored_claude.map(|d| Start {
        dir: d.trim_matches(['/', '\\']).replace('\\', "/"),
        source: StartSource::Claude,
    })
}
