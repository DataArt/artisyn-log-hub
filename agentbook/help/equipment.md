# Equipment

Equipment is the set of programs on a laptop.

- **From the project**: when the shared folder has a `.devcontainer` setup
  (`.devcontainer/devcontainer.json` or `.devcontainer.json`), AgentBook builds the laptop from it,
  exactly as the project describes. If there are several, the folder view lets you pick one.
- **From a subfolder**: a `.devcontainer` in a folder inside the shared folder (up to two levels
  down) is offered in the same list, named with its folder, for example
  `workspace/.devcontainer/devcontainer.json`. AgentBook never picks it for you. Choosing it builds
  the laptop from that folder, but the laptop still gets the **whole** shared folder, so the agent
  sees the sibling folders too. Claude starts in the subfolder.
  A subfolder added after you added the shared folder is offered after AgentBook restarts.
- **Standard**: otherwise, a recent Ubuntu LTS with git, curl and Node.js.

AgentBook adds a small layer on top of either, so Claude Desktop can connect.

Equipment from the project needs the `docker` command, which Docker Desktop and Rancher Desktop
install. The standard Equipment does not.

## What the project's setup can ask of AgentBook

A project's `devcontainer.json` may carry a `customizations.agentbook` block. AgentBook reads it
from the file itself, so it applies as soon as the Equipment is chosen:

- `startFolder`: where Claude starts, relative to the folder that holds `.devcontainer`. When
  set, AgentBook does not look for `.claude/` folders and does not ask.
- `hostClaudeConfig`: `false` keeps the skills, agents and commands of your computer's
  `~/.claude` out of the laptop. The laptop's own instructions, prompt hook and `ws` skill are
  still there.
- `envFile`: the project's env file, relative to the folder that holds `.devcontainer`. Variables
  it gives a value need nothing in **Variables…**; a variable with an empty value is then not
  passed to the laptops, so the project's tools fall back to the file. AgentBook never copies its
  values.
- `variables`: help text and a link for each variable, shown in **Variables…**. The variables
  are listed in the order the file declares them, before the others. `help` stays one string:
  each `\n` is a new line, a line starting `1. `, `2. ` or `- ` is shown as a step or bullet, and a
  link is shown as "Open <host> ↗" (only `https:` links open). `url` is unchanged.

  Inside a line, `**text**` is bold (an action or a label to click) and `` `text` `` is shown as
  code (an exact value to type or select). A line starting `! ` is a caution, and a `- ` bullet
  right after a numbered step is nested under it. An unmatched marker is shown as typed. Nothing
  else is formatted.

  ```json
  "variables": {
    "GITLAB_TOKEN": {
      "help": "Create a personal access token.\n1. Open **Preferences**, then **Access tokens**\n2. Click **Add new token** and name it `agentbook`\n3. Tick the scopes:\n- `read_api`\n- `read_repository`\n! Never give it write scopes.\n4. Paste the token here",
      "url": "https://gitlab.example.com/-/user_settings/personal_access_tokens"
    }
  }
  ```

Keys AgentBook does not know are ignored. A setup without the block works as before.

## The first build

The first time a laptop starts with new Equipment, AgentBook builds it. The card shows the steps
and the last lines of the build log; **Show full log** opens the whole log. Later starts reuse the
build and are quick.

## When a build fails

The laptop is not started, and the card keeps the last lines of the log. **Copy log** copies them,
for example to ask someone for help. Fix the `.devcontainer` in the shared folder, then press
**Retry**.

If the base image cannot take AgentBook's layer (an image with no package manager, such as a
"distroless" or "scratch" image), the card says so in plain words.

## Changing Equipment keeps the laptop's home

A laptop's home folder is kept when its Equipment changes, although the user id of the laptop's
user can differ between Equipment. At every start the laptop hands a home that another user id
owns back to its user (the links in it are not followed, other folders are never touched), so
sessions can attach. If a laptop made before this shows "The laptop's home folder belongs to another
user id", use **Update laptop…**: the new Equipment carries the repair.

## Equipment changed — Update laptop

When the project's `.devcontainer` changes (or a new AgentBook ships new standard Equipment), the
existing laptops keep their own Equipment and show **Equipment changed — Update laptop**. New
laptops get the new Equipment.

**Update laptop…** builds the new Equipment first. Only when that works does it restart the laptop
on it, keeping the laptop's home folder. AgentBook lists the consequences (the restart, attached
sessions, running programs) before it starts. If the build fails, nothing changes: the laptop keeps
its current Equipment and keeps working.

## Equipment that opens your computer

Some project setups give the laptop access to your computer, for example to Docker itself
(`/var/run/docker.sock`), to a folder of your computer the project chose, to your network or to
your devices. AgentBook shows a warning naming it. It does not block it: that is your project's
choice.
