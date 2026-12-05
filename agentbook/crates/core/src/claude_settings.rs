//! The laptop user's `~/.claude/settings.json`: parse and write back as the engine does for the
//! prompt hook, and the list of project servers the laptop allows.
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-mcp-signin.md` (rule 12).

use serde_json::{Map, Value};

/// The settings object of `existing`; an absent or blank file is an empty object. `None` when the
/// text is not a JSON object (the file is then left alone).
pub fn parse_object(existing: Option<&str>) -> Option<Map<String, Value>> {
    match existing.map(str::trim).filter(|t| !t.is_empty()) {
        None => Some(Map::new()),
        Some(text) => match serde_json::from_str::<Value>(text) {
            Ok(Value::Object(m)) => Some(m),
            _ => None,
        },
    }
}

/// The file text of `root`: pretty JSON and a final newline.
pub fn render(root: Map<String, Value>) -> Option<String> {
    let mut text = serde_json::to_string_pretty(&Value::Object(root)).ok()?;
    text.push('\n');
    Some(text)
}

/// `existing` with `server` added once to `enabledMcpjsonServers`; every other key stays. `None`
/// when the text is not a JSON object or that key is not an array of strings.
pub fn allow_project_server(existing: Option<&str>, server: &str) -> Option<String> {
    let mut root = parse_object(existing)?;
    let list = root
        .entry("enabledMcpjsonServers")
        .or_insert_with(|| Value::Array(Vec::new()))
        .as_array_mut()?;
    if !list.iter().all(Value::is_string) {
        return None;
    }
    if !list.iter().any(|v| v.as_str() == Some(server)) {
        list.push(Value::String(server.to_string()));
    }
    render(root)
}
