---
slug: workspace-ai-session-launch
title: Launch AI Sessions
pageType: CONCEPT
topics: AI session, prompt composer, embedded terminal, external terminal, capabilities
summary: AI sessions combine an explicit workspace or item context with a provider, prompt, optional capabilities, and a surface, which is an embedded terminal, an external terminal or a chat.
sourceRef: |
  PM-018 (plan retired) | External session launch
  PM-020 (plan retired) | Embedded terminal
  PM-027 (plan retired) | Launch composer and layouts
  KS-012 (plan retired) | The image holds the engines it names
  KS-014 (plan retired) | A chat is the interactive session
  KS-015 (plan retired) | One conversation, one place
lastVerified: 2026-12-26
---

# Launch AI Sessions

## Compose Before Launch
<!-- chunkId: workspace-ai-session-launch-compose -->
<!-- keywords: provider, prompt, preset, skill, agent -->

[live] The launch dialog resolves a provider, a context mode, a preset or edited prompt, and optional skills and agents the provider exposes. Then it starts the process. Evidence: `web/src/features/ai-session/AISessionLaunchDialog.tsx:29`, `internal/ai/ai_launch_capabilities.go:43`.

Kode Stream checks each capability against the provider's catalog. The prompt carries only the chosen workspace or item context.

[live] On a server whose image does not hold a provider's CLI, Settings → **AI tools** says "the image does not hold it", and the provider starts no session and no chat, whatever its command is. The rule covers Claude, Codex and OpenCode. A local server limits nothing. Evidence: `internal/ai/ai_service.go:144`, `internal/ai/ai_launch_profile.go:21`, `web/src/pages/SettingsPage.tsx:242`. See [[platform-application-reference]].

## Choose Embedded Or External
<!-- chunkId: workspace-ai-session-launch-surface -->
<!-- keywords: external terminal, PTY, terminal adapter, safe record -->

[live] A session runs in a configured external terminal or in a PTY that Kode Stream manages. Evidence: `internal/ai/ai_launch_service.go:242`, `internal/ai/ai_terminal_repository.go:108`.

An external launch hands the process to the terminal adapter. An embedded launch keeps terminal I/O in Kode Stream and records safe metadata for Canvas and the Sessions view.

[live] A launch on a card or a plan also offers **Chat** for Claude Code. It starts no terminal: the server composes the prompt, and a chat takes it as its first message. A chat needs a message, so a launch without the card's context needs text in the prompt. The browser remembers **Chat** as it remembers a terminal. Another provider takes the embedded terminal. Evidence: `web/src/features/ai-session/AISessionLaunchDialog.tsx:55`, `web/src/features/ai-session/AISessionLaunchDialog.tsx:59`, `web/src/features/chat/chatSessions.ts:38`, `web/src/features/ai-session/AISessionLaunchControl.tsx:38`. See [[workspace-chat]].

## Run A Tool On A Provider Profile
<!-- chunkId: workspace-ai-session-launch-profile -->
<!-- keywords: provider profile, sign-in, API key, gateway, terminal environment -->

[live] An AI provider of Claude, Codex or OpenCode may name a provider profile of its engine. Its terminal then holds that profile's variables and no other profile's. Evidence: `internal/ai/ai_launch_profile.go:67`, `internal/ai/ai_launch_command.go:17`.

Settings, under **AI tools**, offers the available profiles of each provider's engine. Empty keeps the CLI's own sign-in, and the terminal inherits the server's environment. A profile that is not configured or stopped refuses the launch and names its fields, never a value. An external terminal's wrapper script exports the profile's variables and clears the catalog's others. The script deletes itself when it starts. An embedded terminal gets the same environment directly. A server with sign-in serves no terminal, and `KS_DISABLE=terminal` turns terminals off on any server. See [[platform-harness]] for the catalog and the providers file.

## The Session Window
<!-- chunkId: workspace-ai-session-launch-layout -->
<!-- keywords: session window, floating, docked, minimized, changes tab -->

[live] One window draws the embedded sessions and the chats, on every page, with a tab for each open one. A session or a chat started from a card or a plan opens there, and so does a conversation resumed from a card, a session list or a chat. Evidence: `web/src/features/ai-session/SessionWindow.tsx:38`, `web/src/features/ai-session/terminalSessions.ts:161`.

[live] The window floats, docks on the right, maximizes or minimizes to a corner chip without restarting a process. The page, the drawer of a card and the drawer of a task without a plan stand beside the docked window, so the window covers none of them. The browser keeps the window's mode, place and size. Evidence: `web/src/features/ai-session/sessionWindowShape.ts:7`, `web/src/components/useResizableDrawer.ts:12`, `web/src/App.tsx:155`.

[live] The card's drawer, an item's Agents tab and Agent Space's Sessions view show a live session as a row that points to its window. A click brings the window to the front with the session's tab, restores it when it is minimized, and pulses it once. The pulse stands still under reduced motion. Evidence: `web/src/features/ai-session/SessionRow.tsx:16`, `web/src/features/ai-session/terminalSessions.ts:135`, `web/src/features/ai-session/sessionWindow.css:114`.

[live] The window shows a session's **Terminal** or its **Changes**, which are what changed on the checkout since the session launched. The terminal stays connected under Changes. A chat has neither view: its tab is its conversation, and **Open as the Chat page** takes the place of maximize. See [[workspace-chat]]. Evidence: `web/src/features/ai-session/SessionWindow.tsx:120`, `web/src/features/ai-session/EmbeddedTerminal.tsx:139`.

[live] A Canvas node, and a person's own session in a harness run's worktree, draw their terminal themselves. A terminal is drawn in one place. The window lets a session's tab go once a Canvas node has connected its terminal, and the process goes on. A collapsed node shows no terminal, so the window can hold its session. A Canvas node that leaves the page gives its running session to the window. See [[workspace-terminal-canvas]] and [[platform-harness]]. Evidence: `web/src/features/canvas/canvasNodes.tsx:101`, `web/src/features/sessions/HarnessReviewPanel.tsx:107`, `web/src/features/harness/LiveTab.tsx:65`, `web/src/features/ai-session/SessionTerminal.tsx:32`, `web/src/features/ai-session/SessionTerminal.tsx:35`, `web/src/features/ai-session/terminalSessions.ts:144`.

[live] A chat is drawn in one place too: in a pane of the Chat page or in the window. The window leaves out every chat that has a pane, also a pane that only has a tab. A click on such a chat's row gives its pane the focus, and the window does not open. When the person goes to another page or closes the pane, the window shows a chat that it holds again. A docked window leaves the Chat page less width, so fewer panes can fit. Evidence: `web/src/features/ai-session/terminalSessions.ts:88`, `web/src/features/ai-session/terminalSessions.ts:108`, `web/src/App.tsx:314`, `web/src/App.tsx:155`, `web/src/features/chat/chatPanes.ts:129`. See [[workspace-chat]].

[live] Closing a terminal's tab cancels its process, after a confirmation. Closing a chat's tab closes the view only, and the chat goes on. Minimizing stops neither. Evidence: `web/src/features/ai-session/EmbeddedTerminal.tsx:116`, `web/src/features/ai-session/terminalSessions.ts:114`.

## Not supported
<!-- chunkId: workspace-ai-session-launch-not-supported -->
<!-- keywords: snapshot launch, arbitrary capability, hidden prompt -->

[live] A reviewed snapshot cannot launch a session. An unknown capability is rejected, never injected into a prompt. Evidence: `internal/ai/ai_launch_capabilities.go:43`.

## Known conflicts
<!-- chunkId: workspace-ai-session-launch-known-conflicts -->
<!-- keywords: session window, canvas node, harness review -->

- "The session window is the only place that draws a terminal." A Canvas node and a session in a harness run's worktree draw their own. The window holds no session that a Canvas node shows.

## Related pages

See [[workspace-ai-launch-reference]] and [[workspace-agent-sessions]].
