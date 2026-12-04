//! Renders a variable's `help` lines: the summary line, numbered steps and bullets with a hanging
//! indent, cautions, and `**strong**` / `` `code` `` runs.

use agentbook_core::help_text::{HelpLine, Span, help_lines};
use egui::text::{LayoutJob, TextFormat};
use egui::{Color32, FontId, Label, RichText, Ui};

use crate::{fonts, theme};

#[derive(Clone, Copy)]
enum Tone {
    Lead,
    Body,
    Caution,
}

const STEP_INDENT: f32 = 10.0;
const SUB_INDENT: f32 = 32.0;

pub fn show(ui: &mut Ui, help: &str) {
    for (i, line) in help_lines(help).iter().enumerate() {
        match line {
            HelpLine::Text(spans) => {
                text(ui, spans, if i == 0 { Tone::Lead } else { Tone::Body });
            }
            HelpLine::Step { marker, spans } => {
                hanging(ui, STEP_INDENT, marker, theme::FAINT, spans, Tone::Body);
            }
            HelpLine::Sub(spans) => hanging(ui, SUB_INDENT, "•", theme::FAINT, spans, Tone::Body),
            HelpLine::Caution(spans) => {
                hanging(ui, 0.0, "⚠", theme::AMBER_TEXT, spans, Tone::Caution);
            }
            HelpLine::Gap => ui.add_space(4.0),
        }
    }
}

fn hanging(ui: &mut Ui, indent: f32, marker: &str, color: Color32, spans: &[Span], tone: Tone) {
    ui.horizontal_top(|ui| {
        ui.add_space(indent);
        ui.label(RichText::new(marker).color(color));
        text(ui, spans, tone);
    });
}

fn text(ui: &mut Ui, spans: &[Span], tone: Tone) {
    ui.add(Label::new(layout(spans, tone)).wrap());
}

fn layout(spans: &[Span], tone: Tone) -> LayoutJob {
    let (color, size) = match tone {
        Tone::Lead => (theme::TEXT, 15.0),
        Tone::Body => (theme::TEXT, 14.0),
        Tone::Caution => (theme::AMBER_TEXT, 14.0),
    };
    let mut job = LayoutJob::default();
    for span in spans {
        let (text, format) = match span {
            Span::Plain(t) => (t, TextFormat::simple(FontId::proportional(size), color)),
            Span::Strong(t) => (
                t,
                TextFormat::simple(FontId::new(size, fonts::bold()), color),
            ),
            Span::Code(t) => (
                t,
                TextFormat {
                    background: theme::BAR,
                    ..TextFormat::simple(FontId::monospace(size - 1.0), color)
                },
            ),
        };
        job.append(text, 0.0, format);
    }
    job
}
