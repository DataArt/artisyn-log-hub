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

/// The host path of the folder holding the config (`subfolder` relative, `/`-separated).
pub(crate) fn workspace_host(shared: &str, subfolder: &str) -> String {
    customization::host_subfolder(shared, subfolder)
}
