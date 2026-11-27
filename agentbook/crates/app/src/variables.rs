//! The Variables dialog (FR-12): per shared folder, NAME / VALUE / FROM with the project default,
//! override and reset, added variables, Hidden values (credential store), "Only for one laptop"
//! sub-rows, and the warnings. Saving sends one `SetVariables` command.

use agentbook_core::customization::{
    HelpLine, VarHelp, declared_first, help_lines, https_link, link_host,
};
use agentbook_core::variables::{
    changes_note, is_valid_name, needed_summary, needs_value, starts_hidden,
};
use agentbook_engine::{Command, Secret, Snapshot, VarEdit, VarInput, VarShown};
use egui::{Align, Layout, RichText, Ui};

use crate::app::{App, folder_name};
use crate::theme;

#[derive(Debug, Clone)]
struct Val {
    /// The typed value (empty for a stored Hidden value nobody retyped).
    text: String,
    hidden: bool,
    /// A Hidden value is already in the credential store.
    stored: bool,
}

impl Val {
    fn from_shown(shown: &VarShown) -> Self {
        match shown {
            VarShown::Plain(t) => Self {
                text: t.clone(),
                hidden: false,
                stored: false,
            },
            VarShown::Hidden => Self {
                text: String::new(),
                hidden: true,
                stored: true,
            },
        }
    }

    fn input(&self) -> VarInput {
        match (self.hidden, self.text.is_empty(), self.stored) {
            (true, false, _) => VarInput::Hidden(Some(Secret(self.text.clone()))),
            (true, true, true) => VarInput::Hidden(None),
            _ => VarInput::Plain(self.text.clone()),
        }
    }
}

#[derive(Debug, Clone)]
struct LaptopVal {
    laptop: String,
    val: Val,
}

#[derive(Debug, Clone)]
struct Row {
    name: String,
    /// Added in this dialog (the name is editable).
    new: bool,
    project_default: Option<String>,
    /// A folder-wide setting exists (else the project default applies).
    set: bool,
    val: Val,
    laptops: Vec<LaptopVal>,
    removed: bool,
    /// The devcontainer's how-to line and link for this variable.
    help: Option<VarHelp>,
    /// The project's env file (its name) when it gives this variable a value.
    env_file: Option<String>,
}

fn declared_rows_first(rows: Vec<Row>, declared: &[String]) -> Vec<Row> {
    let names: Vec<&str> = rows.iter().map(|r| r.name.as_str()).collect();
    let order = declared_first(&names, declared);
    order.into_iter().map(|i| rows[i].clone()).collect()
}

/// The folder-wide edits and, per laptop, its "Only for one laptop" edits.
type Edits = (Vec<VarEdit>, Vec<(String, Vec<VarEdit>)>);

/// The dialog's editable copy.
pub struct VarDraft {
    folder: String,
    rows: Vec<Row>,
    error: Option<String>,
    /// Whether a save was sent (the dialog then closes).
    saving: Option<u64>,
}

impl VarDraft {
    pub fn new(snap: &Snapshot, folder: &str) -> Self {
        let order: &[String] = snap
            .folder(folder)
            .map_or(&[], |fv| &fv.customization.variable_order);
        let rows: Vec<Row> = snap
            .folder(folder)
            .map(|fv| {
                fv.variables
                    .iter()
                    .map(|v| {
                        let (set, val) = match &v.folder {
                            Some(shown) => (true, Val::from_shown(shown)),
                            None => (
                                false,
                                Val {
                                    text: v.project_default.clone().unwrap_or_default(),
                                    hidden: starts_hidden(&v.name),
                                    stored: false,
                                },
                            ),
                        };
                        Row {
                            name: v.name.clone(),
                            new: false,
                            project_default: v.project_default.clone(),
                            set,
                            val,
                            laptops: v
                                .laptops
                                .iter()
                                .map(|(id, shown)| LaptopVal {
                                    laptop: id.clone(),
                                    val: Val::from_shown(shown),
                                })
                                .collect(),
                            removed: false,
                            help: fv.customization.variables.get(&v.name).cloned(),
                            env_file: fv
                                .env_file
                                .as_ref()
                                .filter(|e| e.has(&v.name))
                                .map(|e| e.file.clone()),
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        Self {
            folder: folder.to_string(),
            rows: declared_rows_first(rows, order),
            error: None,
            saving: None,
        }
    }

    /// The edits, or the first problem found.
    fn edits(&self, laptops: &[String]) -> Result<Edits, String> {
        let mut folder = Vec::new();
        let mut per: Vec<(String, Vec<VarEdit>)> =
            laptops.iter().map(|l| (l.clone(), Vec::new())).collect();
        let mut seen: Vec<&str> = Vec::new();
        for row in self.rows.iter().filter(|r| !r.removed) {
            let name = row.name.trim();
            if row.new && name.is_empty() {
                continue;
            }
            if !is_valid_name(name) {
                return Err(format!(
                    "\"{name}\" is not a valid name: use letters, digits and _, not starting with \
                     a digit."
                ));
            }
            if seen.contains(&name) {
                return Err(format!("The variable {name} is listed twice."));
            }
            seen.push(name);
            if row.set || row.new {
                folder.push(VarEdit {
                    name: name.to_string(),
                    value: row.val.input(),
                });
            }
            let mut used: Vec<&str> = Vec::new();
            for lv in &row.laptops {
                if used.contains(&lv.laptop.as_str()) {
                    return Err(format!(
                        "{name} has two \"Only for one laptop\" values for the same laptop."
                    ));
                }
                used.push(&lv.laptop);
                if let Some((_, edits)) = per.iter_mut().find(|(l, _)| l == &lv.laptop) {
                    edits.push(VarEdit {
                        name: name.to_string(),
                        value: lv.val.input(),
                    });
                }
            }
        }
        Ok((folder, per))
    }
}

/// Height kept for everything in the dialog except the list.
const LIST_RESERVED: f32 = 430.0;

/// What the row blocks need besides their own row.
struct Env<'a> {
    store: &'a str,
    /// Laptop id and name.
    laptops: Vec<(String, String)>,
}

impl Env<'_> {
    fn name_of(&self, id: &str) -> String {
        self.laptops
            .iter()
            .find(|(l, _)| l == id)
            .map_or_else(|| id.to_string(), |(_, n)| n.clone())
    }
}

fn needs_value_row(row: &Row) -> bool {
    needs_value(
        row.set,
        row.project_default.as_deref(),
        row.env_file.is_some(),
    )
}

/// The env file's name while it alone supplies the value (nothing entered, no project default).
fn from_env_file(row: &Row) -> Option<&str> {
    let bare = !row.set && row.project_default.as_deref().unwrap_or("").is_empty();
    row.env_file.as_deref().filter(|_| bare)
}

const NEEDS_HINT: &str = "needs a value";

/// A text field (masked when Hidden) and the Hidden toggle.
fn value_cell(
    ui: &mut Ui,
    val: &mut Val,
    hint: &str,
    width: f32,
    store: &str,
    id: impl std::hash::Hash + std::fmt::Debug,
) -> bool {
    let mut changed = false;
    let hint = if val.hidden && val.stored && val.text.is_empty() {
        "•••••••• (kept; type to replace)".to_string()
    } else {
        hint.to_string()
    };
    let hint_color = if val.text.is_empty() && hint == NEEDS_HINT {
        theme::AMBER_TEXT
    } else {
        theme::FAINT
    };
    let r = ui.add(
        egui::TextEdit::singleline(&mut val.text)
            .id_salt(("value", &id))
            .password(val.hidden)
            .hint_text(RichText::new(hint).color(hint_color))
            .desired_width(width),
    );
    changed |= r.changed();
    let mut hidden = val.hidden;
    if ui
        .checkbox(&mut hidden, "🔒 Hidden")
        .on_hover_text(format!("Masked here and kept in {store}, not in files."))
        .changed()
    {
        val.hidden = hidden;
        changed = true;
    }
    changed
}

/// The how-to text across the dialog width, then its link: opened only when it is `https:`,
/// else shown as text.
fn help_block(app: &App, ui: &mut Ui, help: &VarHelp) {
    if let Some(text) = &help.help {
        for line in help_lines(text) {
            match line {
                HelpLine::Text(t) => {
                    ui.label(RichText::new(t).color(theme::TEXT));
                }
                HelpLine::Step { marker, text } => {
                    ui.horizontal_top(|ui| {
                        ui.add_space(10.0);
                        ui.label(RichText::new(marker).color(theme::TEXT_2));
                        ui.add(egui::Label::new(RichText::new(text).color(theme::TEXT)).wrap());
                    });
                }
                HelpLine::Gap => ui.add_space(4.0),
            }
        }
    }
    let Some(url) = help.url.as_deref() else {
        return;
    };
    match https_link(url) {
        Some(link) => {
            if theme::link(ui, format!("Open {} ↗", link_host(link)))
                .on_hover_text(link)
                .clicked()
            {
                let _ = app.platform.open_url(link);
            }
        }
        None => {
            ui.label(theme::small(url));
        }
    }
}

/// Line 1: the name (editable for an added variable) and, on the right, its status.
fn name_line(ui: &mut Ui, row: &mut Row, i: usize) {
    let needs = needs_value_row(row);
    ui.horizontal(|ui| {
        if row.new {
            let r = ui.add(
                egui::TextEdit::singleline(&mut row.name)
                    .id_salt(("name", i))
                    .desired_width(260.0)
                    .hint_text("NAME"),
            );
            if r.changed() && !row.val.stored {
                row.val.hidden = starts_hidden(&row.name);
            }
        } else {
            ui.add(egui::Label::new(RichText::new(&row.name).monospace().strong()).extend());
        }
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if needs {
                ui.label(RichText::new(NEEDS_HINT).small().color(theme::AMBER_TEXT));
            } else if let Some(file) = from_env_file(row) {
                ui.label(
                    RichText::new(format!("using the value from {file}"))
                        .small()
                        .color(theme::GREEN_TEXT),
                );
            } else {
                ui.label(theme::small("set"));
            }
        });
    });
}

/// The value field with its source, reset, remove and per-laptop controls.
fn value_line(env: &Env, ui: &mut Ui, row: &mut Row, i: usize) {
    let hint = if needs_value_row(row) {
        NEEDS_HINT.to_string()
    } else {
        from_env_file(row).map_or_else(String::new, |f| {
            format!("from {f} — type here to replace it")
        })
    };
    ui.horizontal_wrapped(|ui| {
        if value_cell(ui, &mut row.val, &hint, 300.0, env.store, ("row", i)) {
            row.set = true;
        }
        let from = match (row.set || row.new, &row.project_default) {
            (true, Some(_)) => "you",
            (true, None) => "added by you",
            (false, Some(dv)) if dv.is_empty() => "project (empty)",
            _ => "project default",
        };
        let from = from_env_file(row).map_or_else(|| from.to_string(), |f| format!("from {f}"));
        ui.label(theme::small(from));
        if row.set
            && let Some(dv) = &row.project_default
            && theme::link(ui, "↺ project default")
                .on_hover_text("Use the project's value again")
                .clicked()
        {
            row.set = false;
            row.val = Val {
                text: dv.clone(),
                hidden: starts_hidden(&row.name),
                stored: false,
            };
        }
        if row.project_default.is_none()
            && ui
                .small_button("✕")
                .on_hover_text("Remove this variable")
                .clicked()
        {
            row.removed = true;
        }
        let free = env
            .laptops
            .iter()
            .find(|(id, _)| !row.laptops.iter().any(|x| &x.laptop == id));
        if let Some((free, _)) = free
            && theme::link(ui, "+ one laptop")
                .on_hover_text("Give one laptop its own value (an exception)")
                .clicked()
        {
            row.laptops.push(LaptopVal {
                laptop: free.clone(),
                val: Val {
                    text: String::new(),
                    hidden: row.val.hidden,
                    stored: false,
                },
            });
        }
    });
}

/// The "Only for one laptop" exceptions of a row.
fn laptop_lines(env: &Env, ui: &mut Ui, row: &mut Row, i: usize) {
    let mut drop = None;
    for (j, lv) in row.laptops.iter_mut().enumerate() {
        ui.horizontal_wrapped(|ui| {
            ui.label(theme::small("↳ Only for one laptop"));
            value_cell(ui, &mut lv.val, "", 240.0, env.store, ("laptop", i, j));
            egui::ComboBox::from_id_salt(("laptop-of", i, j))
                .selected_text(env.name_of(&lv.laptop))
                .show_ui(ui, |ui| {
                    for (id, name) in &env.laptops {
                        ui.selectable_value(&mut lv.laptop, id.clone(), name);
                    }
                });
            if ui
                .small_button("✕")
                .on_hover_text("Remove; the laptop uses the folder's value again")
                .clicked()
            {
                drop = Some(j);
            }
        });
    }
    if let Some(j) = drop {
        row.laptops.remove(j);
    }
}

/// One variable: name and status, help, link, value controls, a divider after it.
fn row_block(app: &App, env: &Env, ui: &mut Ui, row: &mut Row, i: usize) {
    name_line(ui, row, i);
    if let Some(help) = &row.help {
        help_block(app, ui, help);
    }
    ui.add_space(4.0);
    value_line(env, ui, row, i);
    laptop_lines(env, ui, row, i);
    ui.add_space(4.0);
    ui.separator();
}

pub fn show(app: &mut App, ctx: &egui::Context, snap: &Snapshot, d: &mut VarDraft) -> bool {
    let Some(fv) = snap.folder(&d.folder) else {
        return false;
    };
    if let Some(id) = d.saving {
        // Closed as soon as the engine has the change; a failure shows as a banner.
        let _ = id;
        return false;
    }
    let store = app.platform.host_words().credential_store;
    let laptops = App::laptops_of(snap, &d.folder);
    let laptop_ids: Vec<String> = laptops.iter().map(|l| l.laptop.id.clone()).collect();
    let env = Env {
        store,
        laptops: laptops
            .iter()
            .map(|l| (l.laptop.id.clone(), l.laptop.name.clone()))
            .collect(),
    };
    let sessions: u32 = laptops.iter().map(|l| l.sessions).sum();
    let mut save = false;
    let mut cancel = false;
    let mut closed = false;
    let response = egui::Modal::new(egui::Id::new("variables"))
        .frame(
            egui::Frame::new()
                .fill(egui::Color32::WHITE)
                .stroke(egui::Stroke::new(1.0, theme::BORDER_STRONG))
                .corner_radius(10)
                .inner_margin(egui::Margin::symmetric(24, 18)),
        )
        .show(ctx, |ui| {
            ui.set_width(720.0);
            ui.horizontal(|ui| {
                ui.label(theme::strong(
                    format!("🔑 Variables — {}", folder_name(&fv.folder)),
                    17.0,
                ));
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if ui.add(egui::Button::new("✕").frame(false)).clicked() {
                        closed = true;
                    }
                });
            });
            ui.label(theme::muted(
                "Programs on every laptop of this shared folder see these values.",
            ));
            ui.label(theme::muted(
                "Defaults come from the project (.devcontainer → containerEnv / remoteEnv).",
            ));
            ui.add_space(6.0);
            let needed = d
                .rows
                .iter()
                .filter(|r| !r.removed && needs_value_row(r))
                .count();
            let total = d.rows.iter().filter(|r| !r.removed).count();
            let from_file = d.rows.iter().filter(|r| !r.removed && from_env_file(r).is_some());
            let file = from_file.clone().find_map(from_env_file).unwrap_or_default();
            let summary = needed_summary(needed, total, from_file.count(), file);
            ui.label(if needed > 0 {
                RichText::new(summary).strong().color(theme::AMBER_TEXT)
            } else {
                theme::muted(summary)
            });
            ui.add_space(4.0);
            let list_height = (ctx.content_rect().height() - LIST_RESERVED).max(160.0);
            ui.spacing_mut().scroll = egui::style::ScrollStyle::solid();
            egui::ScrollArea::vertical()
                .max_height(list_height)
                .auto_shrink([false, true])
                .show(ui, |ui| {
                    for (i, row) in d.rows.iter_mut().enumerate() {
                        if !row.removed {
                            row_block(app, &env, ui, row, i);
                        }
                    }
                });
            ui.add_space(6.0);
            ui.horizontal(|ui| {
                if theme::secondary(ui, "+ Add a variable").clicked() {
                    d.rows.push(Row {
                        name: String::new(),
                        new: true,
                        project_default: None,
                        set: true,
                        val: Val {
                            text: String::new(),
                            hidden: false,
                            stored: false,
                        },
                        laptops: Vec::new(),
                        removed: false,
                        help: None,
                        env_file: None,
                    });
                }
                ui.label(theme::small(
                    "Names with TOKEN, PAT, SECRET, PASSWORD or KEY start as Hidden.",
                ));
            });
            ui.label(theme::small(
                "Values apply to all laptops. Exception: on a value, use \"+ one laptop\" to give \
                 one laptop its own.",
            ));
            ui.add_space(6.0);
            theme::warning_box().show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.label(
                    RichText::new(
                        "⚠ The agent and every program on these laptops can read all values, \
                         hidden ones too.",
                    )
                    .color(theme::AMBER_TEXT),
                );
                ui.label(theme::small(
                    "Give each token the fewest permissions and the shortest expiry that still work.",
                ));
                ui.label(theme::small(format!(
                    "Hidden values are kept in {} and are not shown again.",
                    app.platform.host_words().credential_store
                )));
            });
            ui.add_space(4.0);
            ui.label(theme::small(changes_note(sessions as usize)));
            if let Some(e) = &d.error {
                ui.label(RichText::new(e).color(theme::RED));
            }
            ui.add_space(8.0);
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if theme::primary(ui, "Save").clicked() {
                    save = true;
                }
                if theme::secondary(ui, "Cancel").clicked() {
                    cancel = true;
                }
            });
        });
    if response.should_close() {
        closed = true;
    }
    if save {
        match d.edits(&laptop_ids) {
            Ok((vars, laptop_vars)) => {
                d.saving = app.run(Command::SetVariables {
                    folder: d.folder.clone(),
                    vars,
                    laptop_vars,
                });
                return false;
            }
            Err(e) => d.error = Some(e),
        }
    }
    !(closed || cancel)
}
