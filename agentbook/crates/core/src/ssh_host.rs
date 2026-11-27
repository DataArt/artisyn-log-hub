//! The SSH host name Claude Desktop shows for a laptop: `ab-<folder>-<laptop>`.
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-ssh-host.md`.

const PREFIX: &str = "ab-";
const MAX_PART: usize = 24;

/// Lowercase ASCII letters and digits; every other run becomes one `-`; trimmed of `-` and cut
/// to `max` characters.
pub fn slug(text: &str, max: usize) -> String {
    let mut out = String::new();
    for c in text.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let cut: String = out.trim_matches('-').chars().take(max).collect();
    cut.trim_end_matches('-').to_string()
}

/// The laptop part: its name's slug, with the default "Laptop 3" shortened to `3`.
fn laptop_part(name: &str) -> String {
    let s = slug(name, MAX_PART);
    match s.strip_prefix("laptop-") {
        Some(n) if !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) => n.to_string(),
        _ => s,
    }
}

fn is_taken(candidate: &str, taken: &[String]) -> bool {
    taken.iter().any(|t| t.eq_ignore_ascii_case(candidate))
}

/// The host name for a new laptop: `ab-<folder slug>-<laptop slug>`; when taken, with the start
/// of the laptop's id, then the whole id, then a number. `taken` holds every host name in use
/// (other laptops' and the operator's own).
pub fn friendly_alias(
    folder_name: &str,
    laptop_name: &str,
    laptop_id: &str,
    taken: &[String],
) -> String {
    let folder = Some(slug(folder_name, MAX_PART)).filter(|s| !s.is_empty());
    let laptop = Some(laptop_part(laptop_name)).filter(|s| !s.is_empty());
    let base = format!(
        "{PREFIX}{}-{}",
        folder.as_deref().unwrap_or("folder"),
        laptop.as_deref().unwrap_or("laptop")
    );
    let id = slug(laptop_id, 16);
    let short: String = id.chars().take(4).collect();
    let tries = [
        base.clone(),
        format!("{base}-{short}"),
        format!("{base}-{id}"),
    ];
    if let Some(free) = tries.iter().find(|c| !is_taken(c, taken)) {
        return free.clone();
    }
    (2..)
        .map(|n| format!("{base}-{id}-{n}"))
        .find(|c| !is_taken(c, taken))
        .unwrap_or(base)
}

/// The host names a user's ssh config declares (`Host a b`; patterns skipped), lowercased.
pub fn config_hosts(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            words.next().filter(|k| k.eq_ignore_ascii_case("host"))?;
            Some(words.map(str::to_lowercase).collect::<Vec<_>>())
        })
        .flatten()
        .filter(|h| !h.contains(['*', '?', '!']))
        .collect()
}
