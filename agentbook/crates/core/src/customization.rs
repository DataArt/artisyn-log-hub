//! The `customizations.agentbook` block of a devcontainer config (JSONC) and its start folder.
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-customization.md`.

use std::collections::BTreeMap;

use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct VarHelp {
    pub help: Option<String>,
    pub url: Option<String>,
}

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

fn strip_jsonc(text: &str) -> String {
    let chars: Vec<char> = text.trim_start_matches('\u{feff}').chars().collect();
    let no_comments = copy_outside(&chars, |chars, i, out| match (chars[i], chars.get(i + 1)) {
        ('/', Some('/')) => chars[i..]
            .iter()
            .position(|&c| c == '\n')
            .map_or(chars.len(), |n| i + n),
        ('/', Some('*')) => {
            let end = (i + 2..chars.len().saturating_sub(1))
                .find(|&j| chars[j] == '*' && chars[j + 1] == '/');
            end.map_or(chars.len(), |j| j + 2)
        }
        _ => {
            out.push(chars[i]);
            i + 1
        }
    });
    let chars: Vec<char> = no_comments.chars().collect();
    copy_outside(&chars, |chars, i, out| {
        let closes = chars[i + 1..]
            .iter()
            .find(|c| !c.is_whitespace())
            .is_some_and(|c| matches!(c, '}' | ']'));
        if chars[i] != ',' || !closes {
            out.push(chars[i]);
        }
        i + 1
    })
}

/// Copies `chars`, strings verbatim; `step` handles any other position and returns the next one.
fn copy_outside(chars: &[char], step: impl Fn(&[char], usize, &mut String) -> usize) -> String {
    let mut out = String::with_capacity(chars.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '"' {
            i = copy_string(chars, i, &mut out);
        } else {
            i = step(chars, i, &mut out);
        }
    }
    out
}

fn copy_string(chars: &[char], start: usize, out: &mut String) -> usize {
    out.push('"');
    let mut i = start + 1;
    while i < chars.len() {
        out.push(chars[i]);
        i += 1;
        match chars[i - 1] {
            '"' => break,
            '\\' if i < chars.len() => {
                out.push(chars[i]);
                i += 1;
            }
            _ => {}
        }
    }
    i
}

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

/// The folder holding the config's .devcontainer, relative to the shared folder.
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

/// The start folder a config sets: its `startFolder` below the holder, else the holder itself
/// when the config sits in a subfolder.
pub fn config_start(config: &str, custom: &Customization) -> Option<String> {
    let holder = config_holder(config);
    let start = custom.start_folder.as_deref().unwrap_or("");
    let dir = [holder.as_str(), start]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("/");
    (custom.start_folder.is_some() || !holder.is_empty()).then_some(dir)
}

/// The config's start folder wins over the stored .claude/ answer.
pub fn derive_start(
    config: Option<&str>,
    custom: &Customization,
    stored_claude: Option<&str>,
) -> Option<Start> {
    if let Some(dir) = config.and_then(|c| config_start(c, custom)) {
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

/// Whether the `.claude/` question is due: never when the Equipment in use sets a start folder;
/// at add and start it also waits while the Equipment is still to be chosen
/// from the offered subfolder configs.
pub fn question_due(in_use_sets_start: bool, awaits_choice: bool, needed_now: bool) -> bool {
    !in_use_sets_start && (needed_now || !awaits_choice)
}

pub fn host_subfolder(shared: &str, subfolder: &str) -> String {
    let sep = if shared.contains('\\') { '\\' } else { '/' };
    let mut out = shared.trim_end_matches(['/', '\\']).to_string();
    for part in subfolder.split(['/', '\\']).filter(|p| !p.is_empty()) {
        out.push(sep);
        out.push_str(part);
    }
    if out.is_empty() {
        shared.to_string()
    } else {
        out
    }
}
