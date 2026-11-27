//! The `customizations.agentbook` block of a folder's chosen devcontainer config, read from the file.

use std::io::Read;
use std::path::{Path, PathBuf};

use agentbook_core::customization::{self, Customization, Start};
use agentbook_core::state::{EquipmentKind, Folder};

use crate::snapshot::EnvFileView;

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

/// The most the env file is read for: it is a small dotenv file.
const ENV_FILE_MAX_BYTES: u64 = 1 << 20;

/// The names the env file `file` gives a value, only when it really lies inside `shared` (a
/// symlink pointing out gives none). The text is dropped right after the parse.
pub fn env_names_within(shared: &Path, file: &Path) -> Vec<String> {
    let (Ok(root), Ok(path)) = (shared.canonicalize(), file.canonicalize()) else {
        return Vec::new();
    };
    let mut text = String::new();
    let read = path
        .starts_with(&root)
        .then(|| std::fs::File::open(&path).ok())
        .flatten()
        .map(|f| f.take(ENV_FILE_MAX_BYTES).read_to_string(&mut text));
    match read {
        Some(Ok(_)) => customization::env_file_names(&text),
        _ => Vec::new(),
    }
}

/// The env file the block declares, read for the names that have a value; a missing or unreadable
/// file gives no names.
pub(crate) fn env_file_of(folder: &Folder, custom: &Customization) -> Option<EnvFileView> {
    let config = folder.equipment.config.as_deref()?;
    let relative = custom.env_file.as_deref()?;
    let path = PathBuf::from(customization::env_file_path(&folder.path, config, relative));
    Some(EnvFileView {
        file: path
            .file_name()
            .map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
        names: env_names_within(Path::new(&folder.path), &path),
    })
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
