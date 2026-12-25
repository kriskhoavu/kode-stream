---
slug: workspace-ai-session-launch
title: Launch AI Sessions
pageType: CONCEPT
topics: AI session, prompt composer, embedded terminal, external terminal, capabilities
summary: AI sessions combine an explicit workspace or item context with a provider, prompt, optional capabilities, and either an embedded or external terminal surface.
sourceRef: |
  PM-018 (plan retired) | External session launch
  PM-020 (plan retired) | Embedded terminal
  PM-027 (plan retired) | Launch composer and layouts
  KS-012 (plan retired) | The image holds the engines it names
lastVerified: 2026-12-17
---

# Launch AI Sessions

## Compose Before Launch
<!-- chunkId: workspace-ai-session-launch-compose -->
<!-- keywords: provider, prompt, preset, skill, agent -->

[live] The launch dialog resolves a provider, a context mode, a preset or edited prompt, and optional skills and agents the provider exposes. Then it starts the process. Evidence: `web/src/features/ai-session/AISessionLaunchDialog.tsx:26`, `internal/ai/ai_launch_capabilities.go:43`.

Kode Stream checks each capability against the provider's catalog. The prompt carries only the chosen workspace or item context.

[live] On a server whose image does not hold a provider's CLI, Settings → **AI tools** says "the image does not hold it", and the provider starts no session and no chat, whatever its command is. The rule covers Claude, Codex and OpenCode. A local server limits nothing. Evidence: `internal/ai/ai_service.go:136`, `internal/ai/ai_launch_profile.go:21`, `web/src/pages/SettingsPage.tsx:242`. See [[platform-application-reference]].

## Choose Embedded Or External
<!-- chunkId: workspace-ai-session-launch-surface -->
<!-- keywords: external terminal, PTY, terminal adapter, safe record -->

[live] A session runs in a configured external terminal or in a PTY that Kode Stream manages. Evidence: `internal/ai/ai_launch_service.go:242`, `internal/ai/ai_terminal_repository.go:108`.

An external launch hands the process to the terminal adapter. An embedded launch keeps terminal I/O in Kode Stream and records safe metadata for Canvas and the Sessions view.

## Run A Tool On A Provider Profile
<!-- chunkId: workspace-ai-session-launch-profile -->
<!-- keywords: provider profile, sign-in, API key, gateway, terminal environment -->

[live] An AI provider of Claude, Codex or OpenCode may name a provider profile of its engine. Its terminal then holds that profile's variables and no other profile's. Evidence: `internal/ai/ai_launch_profile.go:67`, `internal/ai/ai_launch_command.go:17`.

Settings, under **AI tools**, offers the available profiles of each provider's engine. Empty keeps the CLI's own sign-in, and the terminal inherits the server's environment. A profile that is not configured or stopped refuses the launch and names its fields, never a value. An external terminal's wrapper script exports the profile's variables and clears the catalog's others. The script deletes itself when it starts. An embedded terminal gets the same environment directly. A server with sign-in serves no terminal, and `KS_DISABLE=terminal` turns terminals off on any server. See [[platform-harness]] for the catalog and the providers file.

## Embedded Presentation
<!-- chunkId: workspace-ai-session-launch-layout -->
<!-- keywords: floating terminal, side panel, maximize, minimize -->

[live] An embedded session can float, dock right, maximize or minimize without restarting its process. Evidence: `web/src/features/ai-session/EmbeddedTerminalDock.tsx:9`.

Canvas and the Sessions view are further views of the same session, not other launch contracts. See [[workspace-terminal-canvas]] and [[workspace-session-focus]].

## Not supported
<!-- chunkId: workspace-ai-session-launch-not-supported -->
<!-- keywords: snapshot launch, arbitrary capability, hidden prompt -->

[live] A reviewed snapshot cannot launch a session. An unknown capability is rejected, never injected into a prompt. Evidence: `internal/ai/ai_launch_capabilities.go:43`.

## Known conflicts
<!-- chunkId: workspace-ai-session-launch-known-conflicts -->
<!-- keywords: terminal dock, sole presentation, layouts -->

- "The terminal dock is the only place an embedded session shows." Canvas, the Workbench and the Sessions view show it too.

## Related pages

See [[workspace-ai-launch-reference]] and [[workspace-agent-sessions]].
