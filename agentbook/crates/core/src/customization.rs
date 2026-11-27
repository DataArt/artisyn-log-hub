//! The `customizations.agentbook` block of a devcontainer config (JSONC) and its start folder.
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-customization.md`.

use std::collections::BTreeMap;

use crate::variables::is_valid_name;
use serde::Deserialize;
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
    /// The names of `variables` in the order the file declares them.
    pub variable_order: Vec<String>,
    /// The project's env file, relative to the folder holding `.devcontainer` (`/`-separated).
    pub env_file: Option<String>,
}

impl Default for Customization {
    fn default() -> Self {
        Self {
            start_folder: None,
            host_claude_config: true,
            variables: BTreeMap::new(),
            variable_order: Vec::new(),
            env_file: None,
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
    out.env_file = block
        .get("envFile")
        .and_then(Value::as_str)
        .and_then(normalize_start)
        .filter(|p| !p.is_empty());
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
        out.variable_order = declared_order(text)
            .into_iter()
            .filter(|n| out.variables.contains_key(n))
            .collect();
    }
    out
}

/// The keys of `customizations.agentbook.variables` in file order (`serde_json::Value` sorts them).
fn declared_order(text: &str) -> Vec<String> {
    struct Keys(Vec<String>);
    impl<'de> Deserialize<'de> for Keys {
        fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            struct V;
            impl<'de> serde::de::Visitor<'de> for V {
                type Value = Keys;
                fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                    f.write_str("a JSON object")
                }
                fn visit_map<A: serde::de::MapAccess<'de>>(
                    self,
                    mut m: A,
                ) -> Result<Keys, A::Error> {
                    let mut keys = Vec::new();
                    while let Some((k, _)) = m.next_entry::<String, serde::de::IgnoredAny>()? {
                        keys.push(k);
                    }
                    Ok(Keys(keys))
                }
            }
            d.deserialize_map(V)
        }
    }
    #[derive(Deserialize)]
    struct Block {
        variables: Keys,
    }
    #[derive(Deserialize)]
    struct Custom {
        agentbook: Block,
    }
    #[derive(Deserialize)]
    struct Doc {
        customizations: Custom,
    }
    serde_json::from_str::<Doc>(&strip_jsonc(text))
        .map_or_else(|_| Vec::new(), |d| d.customizations.agentbook.variables.0)
}

/// The host path of the env file: the config's holder folder plus `env_file`, inside `shared`.
pub fn env_file_path(shared: &str, config: &str, env_file: &str) -> String {
    let holder = config_holder(config);
    let relative = if holder.is_empty() {
        env_file.to_string()
    } else {
        format!("{holder}/{env_file}")
    };
    host_subfolder(shared, &relative)
}

/// The names the env file gives a non-empty value (dotenv syntax: `KEY=value`, `export KEY=value`,
/// quotes, `#` comments, quoted values over several lines). A later line of the same name wins.
/// Values are never returned.
pub fn env_file_names(text: &str) -> Vec<String> {
    let mut seen: Vec<(String, bool)> = Vec::new();
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    while let Some(raw) = lines.next() {
        let line = raw.trim();
        let line = match line.strip_prefix("export") {
            Some(rest) if rest.starts_with([' ', '\t']) => rest.trim_start(),
            _ => line,
        };
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        if line.starts_with('#') || !is_valid_name(key) {
            continue;
        }
        let filled = env_value_filled(value.trim_start(), &mut lines);
        match seen.iter_mut().find(|(n, _)| n == key) {
            Some(entry) => entry.1 = filled,
            None => seen.push((key.to_string(), filled)),
        }
    }
    seen.into_iter()
        .filter_map(|(n, filled)| filled.then_some(n))
        .collect()
}

/// Whether the value text after `=` is non-empty. A quote left open runs on over the next lines,
/// which are consumed up to the closing quote.
fn env_value_filled<'a>(value: &str, rest: &mut impl Iterator<Item = &'a str>) -> bool {
    let Some(quote @ ('"' | '\'')) = value.chars().next() else {
        let comment = value
            .char_indices()
            .find(|&(i, c)| c == '#' && (i == 0 || value[..i].ends_with(char::is_whitespace)));
        return !value[..comment.map_or(value.len(), |(i, _)| i)]
            .trim()
            .is_empty();
    };
    let body = &value[1..];
    let mut escaped = false;
    for (i, c) in body.char_indices() {
        match c {
            _ if escaped => escaped = false,
            '\\' if quote == '"' => escaped = true,
            c if c == quote => return i > 0,
            _ => {}
        }
    }
    for line in rest {
        if line.contains(quote) {
            break;
        }
    }
    true
}

/// One display line of a variable's `help` text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HelpLine {
    Text(String),
    /// A numbered step (`1. `) or bullet (`- `); the marker is `1.` or `•`.
    Step {
        marker: String,
        text: String,
    },
    /// A blank line in the help text.
    Gap,
}

/// Splits `help` at newlines; a line starting `N. ` or `- ` is a step, a blank one a gap
/// (consecutive and edge gaps are dropped).
pub fn help_lines(help: &str) -> Vec<HelpLine> {
    let mut out: Vec<HelpLine> = Vec::new();
    for raw in help.lines() {
        let line = raw.trim();
        if line.is_empty() {
            if !out.is_empty() && out.last() != Some(&HelpLine::Gap) {
                out.push(HelpLine::Gap);
            }
            continue;
        }
        out.push(step(line).unwrap_or_else(|| HelpLine::Text(line.to_string())));
    }
    if out.last() == Some(&HelpLine::Gap) {
        out.pop();
    }
    out
}

fn step(line: &str) -> Option<HelpLine> {
    let digits = line.chars().take_while(char::is_ascii_digit).count();
    let (marker, rest) = if digits > 0 {
        let rest = line[digits..].strip_prefix(". ")?;
        (format!("{}.", &line[..digits]), rest)
    } else {
        ("•".to_string(), line.strip_prefix("- ")?)
    };
    Some(HelpLine::Step {
        marker,
        text: rest.trim().to_string(),
    })
}

/// The host of an `https:` link, for "Open <host> ↗" (no userinfo, port, path, query or fragment).
pub fn link_host(link: &str) -> &str {
    let rest = link.trim().get(8..).unwrap_or_default();
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let host = authority.rsplit('@').next().unwrap_or_default();
    host.split(':').next().unwrap_or_default()
}

/// Indices of `names` with the declared ones first, in `declared` order, then the rest as given.
pub fn declared_first(names: &[&str], declared: &[String]) -> Vec<usize> {
    let mut out: Vec<usize> = Vec::new();
    for i in declared
        .iter()
        .filter_map(|d| names.iter().position(|n| n == d))
    {
        if !out.contains(&i) {
            out.push(i);
        }
    }
    let rest: Vec<usize> = (0..names.len()).filter(|i| !out.contains(i)).collect();
    out.extend(rest);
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

/// Whether the `.claude/` question is due at add and start: never when the Equipment in use sets a
/// start; not yet on the standard Equipment while an offered subfolder config declares a start.
pub fn question_due(in_use_sets_start: bool, standard: bool, offered_declares_start: bool) -> bool {
    !(in_use_sets_start || standard && offered_declares_start)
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
