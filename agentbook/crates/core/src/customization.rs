//! The `customizations.agentbook` block of a devcontainer config (JSONC), read from the file itself
//! (no Docker), and the start folder it implies.
//!
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-customization.md`.

use std::collections::BTreeMap;

use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct VarHelp {
    pub help: Option<String>,
    pub url: Option<String>,
}

/// `Default` is a config without the block.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Customization {
    pub start_folder: Option<String>,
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

/// `None` for an absolute path or one that leaves the holder folder.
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

/// The folder holding the config's `.devcontainer`, relative to the shared folder (`""` = itself).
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StartSource {
    Equipment,
    Claude,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Start {
    pub dir: String,
    pub source: StartSource,
}

/// The config's `startFolder` wins over the stored `.claude/` answer; `None` while neither exists.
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
