//! A devcontainer in a subfolder of the shared folder that carries `customizations.agentbook`:
//!
//! - the subfolder config is offered, not chosen, and the `.claude/` question waits for the choice;
//! - choosing it asks nothing, derives the start folder from the config's `startFolder` and shows
//!   the variable's help;
//! - the image builds from the config's folder, the whole shared folder is mounted at
//!   `/work/<name>` and the Desktop link opens in `/work/<name>/<subfolder>/<startFolder>`;
//! - `hostClaudeConfig: false` leaves the host's skills and agents out of the laptop;
//! - switching to the standard Equipment asks the `.claude/` question once; left unanswered, Get a
//!   laptop still succeeds and opens at the folder root; the answer applies again after switching
//!   back and forth;
//! - a subfolder config without `startFolder` starts Claude in its own folder and asks nothing;
//! - Get a laptop on the standard Equipment opens the question that was deferred, without waiting;
//! - a folder that does not use the block asks at Add, as before.
//!
//! Skipped on a Docker engine inside WSL (project devcontainers are refused there).

use agentbook_core::paths::{claude_link, ssh_alias};
use agentbook_engine::Command;
use agentbook_platform::Platform;

use crate::ac6::{BUILD_TIMEOUT, ensure_dependencies};
use crate::ac17;
use crate::laptops::{T, add_folder, get_laptop, host_of};
use crate::stand::{Stand, StepResult, ensure};

const CONFIG: &str = "proj/.devcontainer/devcontainer.json";

const DEVCONTAINER: &str = r#"{
  // JSONC on purpose: the block is read from the file itself
  "name": "ws-proj",
  "build": { "dockerfile": "Dockerfile", "context": ".." },
  "remoteEnv": { "WS_TOKEN": "" },
  "customizations": {
    "agentbook": {
      "version": 1,
      "startFolder": "app",
      "hostClaudeConfig": false,
      "variables": {
        "WS_TOKEN": { "help": "Create it in the tracker profile", "url": "https://example.com/tokens" },
      },
    },
  },
}
"#;

const SUB_WITH_START: &str =
    "{\"name\": \"s\", \"customizations\": {\"agentbook\": {\"startFolder\": \"app\"}}}\n";

const DOCKERFILE: &str = "FROM debian:bookworm-slim\nCOPY marker.txt /opt/marker.txt\n";

pub fn run(stand: &Stand) -> StepResult {
    if stand.wsl {
        println!("  WSL: project devcontainers are refused there (see ac6); skipped");
        return Ok(());
    }
    let data = ac17::data_dir(stand);
    ensure_dependencies(stand, &data)?;
    stand.write_files(
        &stand.platform.home_dir().join(".claude"),
        &[
            (
                "skills/host-skill/SKILL.md",
                "---\nname: host-skill\ndescription: host\n---\n",
            ),
            (
                "agents/host-agent.md",
                "---\nname: host-agent\ndescription: host\n---\n",
            ),
        ],
    )?;
    let shared = stand.root.join("ws-root");
    stand.write_files(
        &shared,
        &[
            (CONFIG, DEVCONTAINER),
            ("proj/.devcontainer/Dockerfile", DOCKERFILE),
            ("proj/marker.txt", "built from the config's folder\n"),
            ("proj/app/hello.txt", "hello\n"),
            ("other-a/.claude/settings.json", "{}\n"),
            ("other-b/.claude/settings.json", "{}\n"),
            ("sibling/readme.txt", "next to the workspace\n"),
        ],
    )?;
    let engine = stand.engine(&data)?;

    println!("  workspace: the subfolder config is offered, nothing is asked yet");
    let folder = add_folder(stand, &engine, &shared)?;
    let snap = engine.snapshot();
    let f = snap.folder(&folder).ok_or("folder missing")?;
    ensure(
        f.config_choices == [CONFIG] && f.folder.equipment.config.is_none(),
        format!(
            "offered {:?}, using {:?}",
            f.config_choices, f.folder.equipment.config
        ),
    )?;
    ensure(
        f.claude_choices.is_empty() && f.folder.claude_dir.is_none(),
        format!("the .claude/ question was asked: {:?}", f.claude_choices),
    )?;

    println!("  workspace: Get a laptop on the standard Equipment opens the deferred question");
    let early = get_laptop(stand, &engine, &folder, "", Vec::new(), BUILD_TIMEOUT)?;
    let snap = engine.snapshot();
    let f = snap.folder(&folder).ok_or("folder missing")?;
    ensure(
        f.claude_choices == ["other-a", "other-b"],
        format!("question {:?}", f.claude_choices),
    )?;
    ensure(
        stand.launcher.links().last().map(String::as_str)
            == Some(claude_link(&host_of(&engine, &early)?, "/work/ws-root").as_str()),
        format!("Desktop link {:?}", stand.launcher.links().last()),
    )?;

    println!("  workspace: choosing it derives the start folder and shows the help");
    stand.act_ok(
        &engine,
        Command::ChooseEquipment {
            folder: folder.clone(),
            config: Some(CONFIG.to_string()),
        },
        T,
    )?;
    let snap = engine.snapshot();
    let f = snap.folder(&folder).ok_or("folder missing")?;
    ensure(
        f.claude_choices.is_empty(),
        "the .claude/ question was asked",
    )?;
    ensure(
        f.start.as_ref().map(|s| s.dir.as_str()) == Some("proj/app"),
        format!("start folder {:?}", f.start),
    )?;
    let help = f.customization.variables.get("WS_TOKEN");
    ensure(
        help.is_some_and(|h| {
            h.help.as_deref() == Some("Create it in the tracker profile")
                && h.url.as_deref() == Some("https://example.com/tokens")
        }),
        format!("variable help {help:?}"),
    )?;

    println!("  workspace: the laptop builds from the config's folder and mounts the whole folder");
    let laptop = get_laptop(stand, &engine, &folder, "", Vec::new(), BUILD_TIMEOUT)?;
    ensure(
        stand.launcher.links().last().map(String::as_str)
            == Some(claude_link(&host_of(&engine, &laptop)?, "/work/ws-root/proj/app").as_str()),
        format!("Desktop link {:?}", stand.launcher.links().last()),
    )?;
    let alias = ssh_alias(&laptop);
    let out = stand.ssh_ok(
        &alias,
        "cat /opt/marker.txt; ls /work/ws-root; ls ~/.claude/skills; ls ~/.claude/agents",
    )?;
    ensure(
        out.contains("built from the config's folder")
            && out.contains("sibling")
            && out.contains("other-a")
            && out.contains("agentbook-ws")
            && !out.contains("host-skill")
            && !out.contains("host-agent"),
        format!("laptop contents: {out}"),
    )?;

    println!("  workspace: standard Equipment asks once, the answer applies again later");
    stand.act_ok(
        &engine,
        Command::ChooseEquipment {
            folder: folder.clone(),
            config: None,
        },
        T,
    )?;
    let snap = engine.snapshot();
    let f = snap.folder(&folder).ok_or("folder missing")?;
    ensure(
        f.claude_choices == ["other-a", "other-b"],
        format!("question {:?}", f.claude_choices),
    )?;
    println!("  workspace: the question left unanswered does not stop Get a laptop");
    let plain = get_laptop(stand, &engine, &folder, "", Vec::new(), BUILD_TIMEOUT)?;
    ensure(
        stand.launcher.links().last().map(String::as_str)
            == Some(claude_link(&host_of(&engine, &plain)?, "/work/ws-root").as_str()),
        format!("Desktop link {:?}", stand.launcher.links().last()),
    )?;
    stand.act_ok(
        &engine,
        Command::ChooseClaudeDir {
            folder: folder.clone(),
            dir: "other-b".into(),
        },
        T,
    )?;
    for (config, want) in [(Some(CONFIG), "proj/app"), (None, "other-b")] {
        stand.act_ok(
            &engine,
            Command::ChooseEquipment {
                folder: folder.clone(),
                config: config.map(str::to_string),
            },
            T,
        )?;
        let snap = engine.snapshot();
        let f = snap.folder(&folder).ok_or("folder missing")?;
        ensure(
            f.claude_choices.is_empty() && f.start.as_ref().map(|s| s.dir.as_str()) == Some(want),
            format!(
                "after switching to {config:?}: {:?} {:?}",
                f.start, f.claude_choices
            ),
        )?;
    }

    println!("  workspace: a subfolder config without startFolder starts in its own folder");
    stand.write_files(
        &shared,
        &[(
            "plain/.devcontainer/devcontainer.json",
            "{\"name\": \"plain\", \"image\": \"debian:bookworm-slim\"}\n",
        )],
    )?;
    stand.act_ok(
        &engine,
        Command::ChooseEquipment {
            folder: folder.clone(),
            config: Some("plain/.devcontainer/devcontainer.json".into()),
        },
        T,
    )?;
    let snap = engine.snapshot();
    let f = snap.folder(&folder).ok_or("folder missing")?;
    ensure(
        f.claude_choices.is_empty() && f.start.as_ref().map(|s| s.dir.as_str()) == Some("plain"),
        format!("start {:?}, question {:?}", f.start, f.claude_choices),
    )?;

    stand.act_ok(&engine, Command::RemoveFolder { folder }, T)?;
    asked_at_add(stand, &engine)
}

fn asked_at_add(stand: &Stand, engine: &agentbook_engine::Engine) -> StepResult {
    println!("  workspace: a root config without startFolder and a subfolder config asks at Add");
    let with_root = stand.root.join("ws-root-config");
    stand.write_files(
        &with_root,
        &[
            (".devcontainer/devcontainer.json", "{\"name\": \"root\"}\n"),
            ("sub/.devcontainer/devcontainer.json", SUB_WITH_START),
            ("repo-a/.claude/settings.json", "{}\n"),
            ("repo-b/.claude/settings.json", "{}\n"),
        ],
    )?;
    let id = add_folder(stand, engine, &with_root)?;
    let snap = engine.snapshot();
    let f = snap.folder(&id).ok_or("folder missing")?;
    ensure(
        f.claude_choices == ["repo-a", "repo-b"],
        format!("question {:?}", f.claude_choices),
    )?;
    stand.act_ok(engine, Command::RemoveFolder { folder: id }, T)?;

    println!("  workspace: a folder that does not use the block asks at Add, as before");
    let plain = stand.root.join("ws-no-block");
    stand.write_files(
        &plain,
        &[
            ("repo-a/.claude/settings.json", "{}\n"),
            ("repo-b/.claude/settings.json", "{}\n"),
            (
                "repo-a/.devcontainer/devcontainer.json",
                "{\"name\": \"a\"}\n",
            ),
        ],
    )?;
    let id = add_folder(stand, engine, &plain)?;
    let snap = engine.snapshot();
    let f = snap.folder(&id).ok_or("folder missing")?;
    ensure(
        f.claude_choices == ["repo-a", "repo-b"],
        format!("question {:?}", f.claude_choices),
    )?;
    stand.act_ok(engine, Command::RemoveFolder { folder: id }, T)?;
    Ok(())
}
