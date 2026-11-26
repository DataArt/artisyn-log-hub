//! The `customizations.agentbook` block of a folder's chosen devcontainer config, read from the
//! file itself (no Docker, no devcontainer CLI), and the paths a config in a subfolder implies.

use std::path::{Path, PathBuf};

use agentbook_core::customization::{self, Customization, Start};
use agentbook_core::state::{EquipmentKind, Folder};

/// The block of `config` (relative to `shared`); the defaults when there is none or it cannot be
/// read.
pub fn read(shared: &Path, config: Option<&str>) -> Customization {
    config
        .and_then(|c| std::fs::read_to_string(shared.join(c)).ok())
        .map(|text| customization::parse(&text))
        .unwrap_or_default()
}

/// The block of the folder's Equipment; the defaults for the standard Equipment.
pub fn of_folder(folder: &Folder) -> Customization {
    match folder.equipment.kind {
        EquipmentKind::Project => read(Path::new(&folder.path), folder.equipment.config.as_deref()),
        _ => Customization::default(),
    }
}

/// Claude's start folder for the folder's Equipment, relative to the shared folder.
pub fn start_of(folder: &Folder, custom: &Customization) -> Option<Start> {
    let config = (folder.equipment.kind == EquipmentKind::Project)
        .then_some(folder.equipment.config.as_deref())
        .flatten();
    customization::derive_start(config, custom, folder.claude_dir.as_deref())
}

/// The host path of the folder holding the config (`subfolder` relative, `/`-separated).
pub fn workspace_host(shared: &str, subfolder: &str) -> String {
    let path: PathBuf = subfolder
        .split('/')
        .filter(|s| !s.is_empty())
        .fold(PathBuf::from(shared), |p, s| p.join(s));
    path.to_string_lossy().into_owned()
}
