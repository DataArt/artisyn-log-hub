//! The text of a variable's `help` in the devcontainer's `customizations.agentbook` block: lines
//! (plain, step, nested bullet, caution) and the inline styles in them.
//! Algorithm doc: `docs/knowledgebase/algorithms/agentbook-customization.md`.

/// A run of one line's text in one style.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Span {
    Plain(String),
    /// `**text**`: an action or a label to click.
    Strong(String),
    /// `` `text` ``: an exact value to select or type.
    Code(String),
}

/// One display line of a `help` text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HelpLine {
    Text(Vec<Span>),
    /// A numbered step (`1. `) or bullet (`- `); the marker is `1.` or `•`.
    Step {
        marker: String,
        spans: Vec<Span>,
    },
    /// A `- ` bullet directly after a numbered step or another nested bullet.
    Sub(Vec<Span>),
    /// A `! ` line: something not to do.
    Caution(Vec<Span>),
    /// A blank line in the help text.
    Gap,
}

/// Splits `help` at newlines (consecutive and edge blank lines collapse to one gap).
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
        let nested = match out.last() {
            Some(HelpLine::Step { marker, .. }) => marker != "•",
            Some(HelpLine::Sub(_)) => true,
            _ => false,
        };
        out.push(classify(line, nested));
    }
    if out.last() == Some(&HelpLine::Gap) {
        out.pop();
    }
    out
}

fn classify(line: &str, nested: bool) -> HelpLine {
    if let Some(rest) = line.strip_prefix("! ") {
        return HelpLine::Caution(inline_spans(rest.trim()));
    }
    match step(line) {
        Some((marker, text)) if marker == "•" && nested => HelpLine::Sub(inline_spans(text)),
        Some((marker, text)) => HelpLine::Step {
            marker,
            spans: inline_spans(text),
        },
        None => HelpLine::Text(inline_spans(line)),
    }
}

fn step(line: &str) -> Option<(String, &str)> {
    let digits = line.chars().take_while(char::is_ascii_digit).count();
    let (marker, rest) = if digits > 0 {
        let rest = line[digits..].strip_prefix(". ")?;
        (format!("{}.", &line[..digits]), rest)
    } else {
        ("•".to_string(), line.strip_prefix("- ")?)
    };
    Some((marker, rest.trim()))
}

/// Splits a line into styled runs. A marker pair with text between opens a span; an unmatched or
/// empty pair stays literal. Styles do not nest: inside a span the other marker is literal.
pub fn inline_spans(text: &str) -> Vec<Span> {
    let mut out: Vec<Span> = Vec::new();
    let mut plain = String::new();
    let mut rest = text;
    while let Some(c) = rest.chars().next() {
        match marked(rest) {
            Some((span, used)) => {
                if !plain.is_empty() {
                    out.push(Span::Plain(std::mem::take(&mut plain)));
                }
                out.push(span);
                rest = &rest[used..];
            }
            None => {
                plain.push(c);
                rest = &rest[c.len_utf8()..];
            }
        }
    }
    if !plain.is_empty() {
        out.push(Span::Plain(plain));
    }
    out
}

/// The span opening `rest` and the bytes it covers, markers included.
fn marked(rest: &str) -> Option<(Span, usize)> {
    let (marker, make): (&str, fn(String) -> Span) = if rest.starts_with("**") {
        ("**", Span::Strong)
    } else if rest.starts_with('`') {
        ("`", Span::Code)
    } else {
        return None;
    };
    let body = &rest[marker.len()..];
    let end = body.find(marker).filter(|&e| e > 0)?;
    Some((make(body[..end].to_string()), marker.len() * 2 + end))
}
