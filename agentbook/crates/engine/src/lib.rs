//! AgentBook engine: Docker (bollard), the devcontainer CLI, first-launch downloads, the
//! Equipment pipeline, laptop lifecycle, SSH config, variables and context push. It depends only on
//! `agentbook-core` and the `Platform` trait; the UI talks to it through commands and snapshots.

mod action;
pub mod assets;
pub mod context;
mod customization;
pub mod deps;
mod devcontainer;
pub mod docker;
mod engine;
pub mod equipment;
mod files;
pub mod layout;
pub mod lifecycle;
pub mod lock;
pub mod mcp_signin;
mod poller;
pub mod repos;
pub mod snapshot;
pub mod ssh;
mod tunnels;
pub mod vars;

pub use engine::{
    Command, DesktopLauncher, Engine, EngineError, EngineStartError, EngineTestConfig,
    INSTANCE_LABEL, NEEDS_DOCKER_CLI_MESSAGE,
};
pub use lifecycle::{GivenInput, LaptopDraft};
pub use poller::POLL_INTERVAL;
pub use snapshot::*;
pub use vars::{Secret, VarEdit, VarInput};

/// Entry points for the scenario suite; not part of the engine's API.
#[doc(hidden)]
pub mod test_hooks {
    use std::path::Path;

    pub fn env_names_within(shared: &Path, file: &Path) -> Vec<String> {
        crate::customization::env_names_within(shared, file)
    }

    pub fn mcp_candidates_in(dir: &Path) -> Vec<String> {
        crate::mcp_signin::mcp_candidates_in(dir)
    }

    pub fn server_host_in(dir: &Path, server: &str) -> Option<String> {
        crate::mcp_signin::server_host_in(dir, server)
    }

    pub fn allow_in_laptop(
        shell: &dyn crate::mcp_signin::LaptopShell,
        req: &crate::mcp_signin::SignInRequest,
    ) -> Result<(), String> {
        crate::mcp_signin::allow_in_laptop(shell, req)
    }

    pub fn merge_settings(existing: Option<&str>) -> Option<String> {
        crate::context::merge_settings(existing)
    }
}
