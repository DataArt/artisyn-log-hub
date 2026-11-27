//! The "Sign in to MCP server…" dialog: picks the server, then shows where the browser sign-in is
//! and offers the paste fallback. Addresses are opened or masked, never printed.

use std::time::Duration;

use agentbook_engine::mcp_signin::{McpSignIn, SignInState};
use egui::{Align, Layout, RichText, Ui};

use crate::app::App;
use crate::dialogs::modal;
use crate::theme;

pub struct SignInDialog {
    stage: Stage,
    paste: String,
}

enum Stage {
    Pick { servers: Vec<String>, choice: usize },
    Run(McpSignIn),
    Failed(String),
}

enum Action {
    None,
    Start(String),
    Cancel,
    Close,
}

impl SignInDialog {
    /// The dialog for `laptop`: straight into the sign-in with one candidate server, else a
    /// choice. `None` when there is no candidate.
    pub fn open(app: &App, laptop: &str) -> Option<Self> {
        let engine = app.engine()?;
        let servers = engine.mcp_servers(laptop);
        let stage = match servers.as_slice() {
            [] => return None,
            [one] => start(app, laptop, one),
            _ => Stage::Pick { servers, choice: 0 },
        };
        Some(Self {
            stage,
            paste: String::new(),
        })
    }
}

impl SignInDialog {
    /// The dialog already signing in to `server` (from the card's warning).
    pub fn open_server(app: &App, laptop: &str, server: &str) -> Self {
        Self {
            stage: start(app, laptop, server),
            paste: String::new(),
        }
    }
}

fn start(app: &App, laptop: &str, server: &str) -> Stage {
    match app.engine().map(|e| e.mcp_sign_in(laptop, server)) {
        Some(Ok(handle)) => Stage::Run(handle),
        Some(Err(e)) => Stage::Failed(e.to_string()),
        None => Stage::Failed("AgentBook is not ready yet.".into()),
    }
}

/// Shows the dialog; `false` closes it (a running sign-in is canceled).
pub fn show(app: &mut App, ctx: &egui::Context, laptop: &str, d: &mut SignInDialog) -> bool {
    ctx.request_repaint_after(Duration::from_millis(300));
    let title = theme::strong("Sign in to an MCP server", 17.0);
    let (action, closed) = modal(ctx, "mcp-signin", 520.0, title, |ui| match &mut d.stage {
        Stage::Pick { servers, choice } => pick_ui(ui, servers, choice),
        Stage::Run(handle) => run_ui(app, ui, handle, &mut d.paste),
        Stage::Failed(message) => failed_ui(ui, message),
    });
    if let Action::Start(server) = &action {
        d.stage = start(app, laptop, server);
    }
    let leave = closed || matches!(action, Action::Cancel | Action::Close);
    if leave && let Stage::Run(handle) = &d.stage {
        handle.cancel();
    }
    !leave
}

fn pick_ui(ui: &mut Ui, servers: &[String], choice: &mut usize) -> Action {
    ui.label("Which server do you want to sign in to?");
    for (i, name) in servers.iter().enumerate() {
        ui.radio_value(choice, i, RichText::new(name).monospace());
    }
    ui.add_space(8.0);
    let mut action = Action::None;
    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
        if theme::primary(ui, "Sign in").clicked() {
            action = Action::Start(servers[(*choice).min(servers.len() - 1)].clone());
        }
        if theme::secondary(ui, "Cancel").clicked() {
            action = Action::Close;
        }
    });
    action
}

fn failed_ui(ui: &mut Ui, message: &str) -> Action {
    ui.label(RichText::new(message).color(theme::RED));
    close_row(ui, "Close")
}

fn close_row(ui: &mut Ui, label: &str) -> Action {
    ui.add_space(8.0);
    let mut action = Action::None;
    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
        if theme::primary(ui, label).clicked() {
            action = Action::Close;
        }
    });
    action
}

fn run_ui(app: &App, ui: &mut Ui, handle: &McpSignIn, paste: &mut String) -> Action {
    match handle.state() {
        SignInState::Starting => {
            ui.label("Connecting to the laptop…");
            cancel_row(ui)
        }
        SignInState::WaitingBrowser => {
            ui.label("Finish signing in in your browser. AgentBook takes it from there.");
            cancel_row(ui)
        }
        SignInState::NeedPaste { link, reason } => paste_ui(app, ui, handle, paste, &link, &reason),
        SignInState::Done(message) => {
            ui.label(RichText::new(message).color(theme::GREEN_TEXT));
            close_row(ui, "Close")
        }
        SignInState::Failed(message) => failed_ui(ui, &message),
    }
}

fn cancel_row(ui: &mut Ui) -> Action {
    ui.add_space(8.0);
    let mut action = Action::None;
    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
        if theme::secondary(ui, "Cancel").clicked() {
            action = Action::Cancel;
        }
    });
    action
}

fn paste_ui(
    app: &App,
    ui: &mut Ui,
    handle: &McpSignIn,
    paste: &mut String,
    link: &Option<String>,
    reason: &str,
) -> Action {
    ui.label(RichText::new(reason).color(theme::AMBER_TEXT));
    ui.add_space(4.0);
    if let Some(link) = link
        && theme::link(ui, "Open the sign-in page ↗").clicked()
    {
        let _ = app.platform.open_url(link);
    }
    ui.label("Sign in there, then paste the address your browser ended on:");
    ui.add(
        egui::TextEdit::singleline(paste)
            .password(true)
            .desired_width(f32::INFINITY),
    );
    let mut action = Action::None;
    ui.add_space(8.0);
    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
        let ready = !paste.trim().is_empty();
        if ui
            .add_enabled(ready, egui::Button::new("Continue"))
            .clicked()
        {
            handle.paste(paste);
            paste.clear();
        }
        if theme::secondary(ui, "Cancel").clicked() {
            action = Action::Cancel;
        }
    });
    action
}
