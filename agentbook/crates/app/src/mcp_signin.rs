//! The "Sign in to MCP server…" dialog: picks the server, then shows where the browser sign-in is
//! and offers the paste fallback. Addresses are opened or masked, never printed.

use std::time::Duration;

use agentbook_core::mcp_signin::elide_middle;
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

/// The most characters of a host a button shows; the middle of a longer one is left out.
const HOST_SHOWN: usize = 36;

enum Action {
    None,
    Start(String),
    Cancel,
    Close,
}

impl SignInDialog {
    /// The dialog for `laptop` over its candidate `servers`: straight into the sign-in with one,
    /// else a choice. `None` when there is none.
    pub fn open(app: &App, laptop: &str, servers: &[String]) -> Option<Self> {
        let stage = match servers {
            [] => return None,
            [one] => start(app, laptop, one),
            _ => Stage::Pick {
                servers: servers.to_vec(),
                choice: 0,
            },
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
        SignInState::Confirm { host } => confirm_ui(ui, handle, &host),
        SignInState::NeedApproval { server, host } => approval_ui(ui, handle, &server, host),
        SignInState::WaitingBrowser { host } => {
            ui.label("Finish signing in in your browser:");
            ui.add(egui::Label::new(theme::strong(host, 16.0)).wrap());
            ui.label(theme::small("AgentBook takes it from there."));
            cancel_row(ui)
        }
        SignInState::NeedPaste { link, host, reason } => paste_ui(
            app,
            ui,
            handle,
            paste,
            link.as_deref().zip(host.as_deref()),
            &reason,
        ),
        SignInState::Done(message) => {
            ui.label(RichText::new(message).color(theme::GREEN_TEXT));
            close_row(ui, "Close")
        }
        SignInState::Failed(message) => failed_ui(ui, &message),
    }
}

/// The address comes from the laptop: its host is shown and the browser opens only on the click.
fn confirm_ui(ui: &mut Ui, handle: &McpSignIn, host: &str) -> Action {
    ui.label("This laptop asks you to sign in at");
    ui.add(egui::Label::new(theme::strong(host, 16.0)).wrap());
    ui.label(theme::small(
        "Open it only if you expect this address. AgentBook never sees your password or token.",
    ));
    ui.add_space(8.0);
    let mut action = Action::None;
    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
        if theme::primary(ui, format!("Open {} ↗", elide_middle(host, HOST_SHOWN))).clicked() {
            handle.open_browser();
        }
        if theme::secondary(ui, "Cancel").clicked() {
            action = Action::Cancel;
        }
    });
    action
}

/// The laptop has not allowed the project's server: ask here; the click allows it and goes on.
fn approval_ui(ui: &mut Ui, handle: &McpSignIn, server: &str, host: Option<String>) -> Action {
    ui.label("This project wants to use the MCP server");
    let named = match host {
        Some(host) => format!("{server} ({host})"),
        None => server.to_string(),
    };
    ui.add(egui::Label::new(theme::strong(named, 16.0)).wrap());
    ui.label("Allow it on this laptop?");
    ui.label(theme::small(
        "AgentBook adds it to this laptop's allowed servers. Your project files are not changed.",
    ));
    ui.add_space(8.0);
    let mut action = Action::None;
    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
        if theme::primary(ui, "Allow and continue").clicked() {
            handle.approve();
        }
        if theme::secondary(ui, "Cancel").clicked() {
            action = Action::Cancel;
        }
    });
    action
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
    link: Option<(&str, &str)>,
    reason: &str,
) -> Action {
    ui.label(RichText::new(reason).color(theme::AMBER_TEXT));
    ui.add_space(4.0);
    if let Some((_, host)) = link {
        ui.label("The sign-in page is at");
        ui.add(egui::Label::new(theme::strong(host, 16.0)).wrap());
    }
    if let Some((link, host)) = link
        && theme::link(ui, format!("Open {} ↗", elide_middle(host, HOST_SHOWN)))
            .on_hover_text(host)
            .clicked()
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
