<div align="center">

<img src="docs/assets/logo.svg" width="88" height="88" alt="Kode Stream logo">

# Kode Stream

**Your plans, tickets, agents and docs in one workspace, stored as files in Git.**

[![License: MIT](https://img.shields.io/badge/license-MIT-c65f2a.svg)](LICENSE) [![Release](https://img.shields.io/github/v/release/kriskhoavu/kode-stream?color=c65f2a)](https://github.com/kriskhoavu/kode-stream/releases) ![Go](https://img.shields.io/badge/Go-1.27%2B-00ADD8?logo=go&logoColor=white) ![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-555)

[Install](#install) · [Quick start](#quick-start) · [Features](#features) · [Documentation](#documentation)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/tour-dark.webp">
  <img src="docs/assets/tour-light.webp" alt="A tour of Kode Stream: the board with plans and tasks, Agent Space, a run's pipeline, and an agent at work">
</picture>

Kode Stream runs on your machine and opens in the browser. It reads the Markdown plans and wiki pages that already
live in your Git repositories and turns them into a board, an editor and a knowledge base. Every change is a file
change in Git, so your work stays reviewable, portable and yours.

- **No new database for your work.** Plans and docs stay in your repository. Kode Stream keeps only its own settings.
- **Agents next to the work.** Start Claude Code or Codex on a plan, in an embedded terminal or your own.
- **Git built in.** See diffs, commit selected files, switch branches and pull, with guards against lost work.

## Features

| Area             | What you get                                                                                                                        |
|------------------|-------------------------------------------------------------------------------------------------------------------------------------|
| **Workstream**   | A board with one card per plan or ticket, filters, saved views and quick search.                                                    |
| **Item page**    | The plan's files, a Markdown editor with preview and diff, metadata, Jira context and Git tools.                                    |
| **Agent Space**  | Every agent session of a workspace: terminals a person drives and headless runs of the engineering harness.                         |
| **Chat**         | A conversation with Claude Code that starts without a workspace, reads the one you link, and turns a wish into a request you start. |
| **Canvas**       | Workspace, plan and session nodes arranged on a board per branch.                                                                   |
| **Knowledge**    | A browsable wiki with a relationship graph built from front matter and `[[links]]`.                                                 |
| **Verification** | Test and browser checks per workspace, with status and artifacts.                                                                   |
| **Jira**         | Read-only ticket context that seeds a plan. Kode Stream never writes to Jira.                                                       |
| **Themes**       | Five themes, each in a light and a dark mode, that colour every screen. Chosen in Settings → Appearance.                            |


## Install

The latest release is on the [releases page](https://github.com/kriskhoavu/kode-stream/releases). The `main` branch
is newer than the latest release. To get every feature shown here, use Docker or build from source.

### Homebrew (macOS, Linux)

```bash
brew tap kriskhoavu/homebrew-tap
brew install kode-stream
```

### Download a binary

Download the archive for your platform, unpack it, and put `kode-stream` on your `PATH`.

| Platform              | Archive                                     |
|-----------------------|---------------------------------------------|
| macOS (Apple silicon) | `kode-stream_<version>_darwin_arm64.tar.gz` |
| macOS (Intel)         | `kode-stream_<version>_darwin_amd64.tar.gz` |
| Linux (x86-64)        | `kode-stream_<version>_linux_amd64.tar.gz`  |
| Windows (x86-64)      | `kode-stream_<version>_windows_amd64.zip`   |

```bash
VERSION=2.0.0
curl -LO "https://github.com/kriskhoavu/kode-stream/releases/download/v${VERSION}/kode-stream_${VERSION}_darwin_arm64.tar.gz"
tar -xzf "kode-stream_${VERSION}_darwin_arm64.tar.gz"
sudo mv kode-stream /usr/local/bin/
```

`SHA256SUMS` on the release page checks the download. If macOS blocks an unsigned binary, run
`xattr -d com.apple.quarantine /usr/local/bin/kode-stream`. On Windows, unpack the zip and run `kode-stream.exe`.

### Docker

```bash
git clone https://github.com/kriskhoavu/kode-stream.git
cd kode-stream
KS_LOCAL_WORKSPACE=/absolute/path/to/your/repository make up
```

The container mounts your repository at `/workspace`. `make logs` shows the output and `make down` stops it. See the
[Docker stack without sign-in](deploy/docker/local/none/README.md).

### From source

Needs Go 1.27+, Node.js 24.15+, npm and Git.

```bash
git clone https://github.com/kriskhoavu/kode-stream.git
cd kode-stream
npm install && npm run build
go build -o ./bin/kode-stream ./cmd/kode-stream
```

## Quick start

1. Start the server:

   ```bash
   kode-stream serve
   ```

2. Open <http://localhost:4317>. Use `-port <n>` or `KS_PORT` for another port.
3. Click **Manage Workspaces** and register a local Git repository, or clone one by URL.
4. Choose the folders Kode Stream reads, such as `plans` for the board and `wiki` for Knowledge.

Your plans appear on the Workstream board. Click a card to open its item page.

If something does not work, run `kode-stream doctor`. It checks Git, your repository's remote and your access to it.

## Organize your repository

Kode Stream works with plain folders. A plan is a folder with a `README.md` and an optional `plan.yaml`:

```text
plans/
  platform/
    LN-102/
      README.md     # the plan, and its title from the first heading
      plan.yaml     # status, owner, tags
wiki/
  sync/
    model.md        # a wiki page with front matter and [[links]]
```

```yaml
# plans/platform/LN-102/plan.yaml
plan:
  status: in_progress   # draft, in_progress, review or done
  owner: Mai
  tags: [sync, offline]
```

A repository with another layout maps its folders with `.kode-stream/workspace-settings.yaml`. A team shares
workspace settings through `.kode-stream/settings.yaml`. See
[workspace settings](wiki/domains/workspace/concepts/workspace-settings.md).

## AI sessions

Kode Stream starts the AI command-line tools you already have: **Claude Code** (`claude`) and **Codex** (`codex`).
Install and sign in to at least one of them. Kode Stream passes the plan as context and opens the session in an
embedded terminal or your system terminal. It never bypasses a provider's sign-in, approval prompts or sandbox.

A **chat** runs on Claude Code too, and it needs no plan and no workspace to start. It reads the plans, the wiki and the
code of the workspace it is linked to. You choose what it may do there: **Read only**, **Ask before edits**, **Edit** or
**Plan**. It can also write a request, and the harness works on it after you press **Start**. See
[Chat](wiki/domains/workspace/concepts/chat.md).

**Conversations** in the left nav lists your chats and your **Claude sessions** together. A Claude session is a Claude
Code conversation you had in a terminal or in Claude Desktop. The list holds the ones whose file changed in the last 14
days, 50 at most. Open one to read it, also while it runs. **Continue here** starts a chat with its whole history, and
your original conversation stays as it was. The Chat page shows up to three conversations side by side.

## Where your data lives

Kode Stream keeps its own state outside your repositories:

| OS      | Data directory                               |
|---------|----------------------------------------------|
| macOS   | `~/Library/Application Support/kode-stream/` |
| Linux   | `~/.config/kode-stream/`                     |
| Windows | `%AppData%\kode-stream\`                     |

`KS_DATA_DIR` moves it. The [storage reference](wiki/platform/storage-reference.md) describes the store in it.

## Safety

- The server listens on loopback by default.
- Without sign-in, the server refuses a request whose Host or origin is not its own.
- Writes stay inside the folders you configure.
- A Markdown save needs the file's expected content hash, so it never overwrites a newer version.
- File access refuses path traversal and symlink escapes.
- A commit stages only the files you select.
- Pull and branch switch refuse to run on uncommitted changes.
- Kode Stream stores no credentials.

## Remote access

Your own devices can reach Kode Stream on your machine through Tailscale. The server opens no public port.

1. Set the Tailscale logins that may connect: `export KS_TAILSCALE_USERS=you@example.com`. A login in this list
   turns remote access on.
2. Start the server with `kode-stream serve`. It prints the remote address.
3. On the machine, open Settings, then Remote access, and select **Create pairing**.
4. Scan the QR code with your phone, or open the link in its browser.

A browser must be paired before the server answers it, and a pairing link works once, for five minutes. A paired
browser can do what you do at the machine, so pair only your own devices. The machine lists every unknown device
that tries to connect. See
[remote access](deploy/remote-access.md) for the prerequisites and the tailnet policy.

## Command line

```text
kode-stream serve [-port 4317]
kode-stream doctor [--provider github|bitbucket] [--repo <path-or-url>] [--format text|json] [--strict] [--port <n>]
kode-stream workspaces check <workspaces.yaml> [--providers <providers.yaml>]
```

## Server with sign-in

Kode Stream also runs as a server that people sign in to. It runs the engineering harness for a team. See
[cluster deployment](deploy/cluster-deployment.md) and the [harness server](deploy/headless-harness.md).

## Documentation

| Topic                      | Where                                                          |
|----------------------------|----------------------------------------------------------------|
| Architecture and settings  | [docs/architecture/overview.md](docs/architecture/overview.md) |
| Development and tests      | [docs/development.md](docs/development.md)                     |
| Product behavior           | [wiki/index.md](wiki/index.md)                                 |
| Operator procedures        | [deploy/README.md](deploy/README.md)                           |
| Guide for AI coding agents | [AGENTS.md](AGENTS.md)                                         |

## Contributing

Run `make verify` before you open a pull request. It runs the type check, the frontend tests, the Go tests with the
race detector and the build. [docs/development.md](docs/development.md) explains the setup.

## License

Kode Stream is released under the [MIT License](LICENSE). Third-party code it adapts is listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
