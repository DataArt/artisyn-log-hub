//! Pinned versions and sha256 checksums of what AgentBook downloads itself (FR-10). A file is used
//! only after its checksum matches the constant here. The standard Equipment's Ubuntu base is
//! pinned by digest in its Dockerfile (`agentbook/assets/standard/Dockerfile`), the single place
//! that names it.

/// Node.js release used on the host (devcontainer CLI runtime) and in the standard Equipment.
pub const NODE_VERSION: &str = "v24.24.0";

/// sha256 of `node-<NODE_VERSION>-win-x64.zip` (nodejs.org `SHASUMS256.txt`).
pub const NODE_WIN_X64_SHA256: &str =
    "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc";

/// sha256 of `node-<NODE_VERSION>-linux-x64.tar.xz`.
pub const NODE_LINUX_X64_SHA256: &str =
    "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17";

/// sha256 of `node-<NODE_VERSION>-linux-arm64.tar.xz`.
pub const NODE_LINUX_ARM64_SHA256: &str =
    "1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31";

/// The Linux Node archive for the Docker engine's architecture (`x64` or `arm64`), as
/// (file name, sha256). `None` for an architecture the standard Equipment does not support.
pub fn node_linux_archive(arch: &str) -> Option<(String, &'static str)> {
    let (suffix, sha) = match arch {
        "x64" | "amd64" | "x86_64" => ("x64", NODE_LINUX_X64_SHA256),
        "arm64" | "aarch64" => ("arm64", NODE_LINUX_ARM64_SHA256),
        _ => return None,
    };
    Some((format!("node-{NODE_VERSION}-linux-{suffix}.tar.xz"), sha))
}

/// Size in bytes of `node-<NODE_VERSION>-win-x64.zip` (shown before the download).
pub const NODE_WIN_X64_SIZE: u64 = 37_858_374;

/// Size in bytes of `node-<NODE_VERSION>-linux-x64.tar.xz`.
pub const NODE_LINUX_X64_SIZE: u64 = 32_331_820;

/// Size in bytes of `node-<NODE_VERSION>-linux-arm64.tar.xz`.
pub const NODE_LINUX_ARM64_SIZE: u64 = 31_173_808;

/// sha256 of `node-<NODE_VERSION>-darwin-arm64.tar.gz`.
pub const NODE_DARWIN_ARM64_SHA256: &str =
    "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14";

/// sha256 of `node-<NODE_VERSION>-darwin-x64.tar.gz`.
pub const NODE_DARWIN_X64_SHA256: &str =
    "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272";

/// Size in bytes of `node-<NODE_VERSION>-darwin-arm64.tar.gz`.
pub const NODE_DARWIN_ARM64_SIZE: u64 = 53_188_409;

/// Size in bytes of `node-<NODE_VERSION>-darwin-x64.tar.gz`.
pub const NODE_DARWIN_X64_SIZE: u64 = 54_598_457;

/// How a host Node archive is packed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveKind {
    Zip,
    TarGz,
}

/// The Node archive the host runs the devcontainer CLI with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NodeHostArchive {
    /// The file name under `<NODE_BASE>/<NODE_VERSION>/`.
    pub file: String,
    pub sha256: &'static str,
    pub size: u64,
    pub kind: ArchiveKind,
    /// The Node executable's path inside the archive.
    pub inner: String,
}

/// The host Node archive for `std::env::consts::{OS, ARCH}`: the win-x64 zip on Windows (arm64
/// Windows runs it emulated), the darwin tarball of the Mac's CPU on macOS; `None` elsewhere.
pub fn node_host_archive(os: &str, arch: &str) -> Option<NodeHostArchive> {
    let (platform, sha256, size, kind, exe) = match (os, arch) {
        ("windows", _) => (
            "win-x64",
            NODE_WIN_X64_SHA256,
            NODE_WIN_X64_SIZE,
            ArchiveKind::Zip,
            "node.exe",
        ),
        ("macos", "aarch64" | "arm64") => (
            "darwin-arm64",
            NODE_DARWIN_ARM64_SHA256,
            NODE_DARWIN_ARM64_SIZE,
            ArchiveKind::TarGz,
            "bin/node",
        ),
        ("macos", "x86_64" | "x64") => (
            "darwin-x64",
            NODE_DARWIN_X64_SHA256,
            NODE_DARWIN_X64_SIZE,
            ArchiveKind::TarGz,
            "bin/node",
        ),
        _ => return None,
    };
    let ext = match kind {
        ArchiveKind::Zip => "zip",
        ArchiveKind::TarGz => "tar.gz",
    };
    Some(NodeHostArchive {
        file: format!("node-{NODE_VERSION}-{platform}.{ext}"),
        sha256,
        size,
        kind,
        inner: format!("node-{NODE_VERSION}-{platform}/{exe}"),
    })
}

/// The `@devcontainers/cli` release run with the downloaded Node (it has no runtime dependencies).
pub const DEVCONTAINERS_CLI_VERSION: &str = "0.91.0";

/// sha256 of `cli-<DEVCONTAINERS_CLI_VERSION>.tgz` from registry.npmjs.org.
pub const DEVCONTAINERS_CLI_SHA256: &str =
    "d83e2291a799818ea8abfba634f0bb699f05a8df21376feefb07bb631844f41f";

/// Size in bytes of `cli-<DEVCONTAINERS_CLI_VERSION>.tgz`.
pub const DEVCONTAINERS_CLI_SIZE: u64 = 617_509;

/// The pinned size of a Linux Node archive (see [`node_linux_archive`]).
pub fn node_linux_size(arch: &str) -> Option<u64> {
    match arch {
        "x64" | "amd64" | "x86_64" => Some(NODE_LINUX_X64_SIZE),
        "arm64" | "aarch64" => Some(NODE_LINUX_ARM64_SIZE),
        _ => None,
    }
}
