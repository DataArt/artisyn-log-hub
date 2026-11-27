//! The `customizations.agentbook` block of a folder's chosen devcontainer config, read from the file.

use std::path::Path;

use agentbook_core::customization::{self, Customization, Start};
use agentbook_core::state::{EquipmentKind, Folder};

pub(crate) fn read(shared: &Path, config: Option<&str>) -> Customization {
    config
        .and_then(|c| std::fs::read_to_string(shared.join(c)).ok())
        .map(|text| customization::parse(&text))
        .unwrap_or_default()
}

pub(crate) fn of_folder(folder: &Folder) -> Customization {
    match folder.equipment.kind {
        EquipmentKind::Project => read(Path::new(&folder.path), folder.equipment.config.as_deref()),
        _ => Customization::default(),
    }
}

pub(crate) fn start_of(folder: &Folder, custom: &Customization) -> Option<Start> {
    let config = (folder.equipment.kind == EquipmentKind::Project)
        .then_some(folder.equipment.config.as_deref())
        .flatten();
    customization::derive_start(config, custom, folder.claude_dir.as_deref())
}

/// Whether the config sets a start folder (its own, or its holder subfolder).
pub(crate) fn sets_start(shared: &Path, config: Option<&str>) -> bool {
    config.is_some_and(|c| customization::config_start(c, &read(shared, Some(c))).is_some())
}

pub(crate) fn folder_sets_start(folder: &Folder) -> bool {
    folder.equipment.kind == EquipmentKind::Project
        && sets_start(Path::new(&folder.path), folder.equipment.config.as_deref())
}

/// Whether any of the subfolder configs declares a `startFolder` itself.
pub(crate) fn any_declares_start(shared: &Path, configs: &[String]) -> bool {
    configs
        .iter()
        .any(|c| read(shared, Some(c)).start_folder.is_some())
}
