import { type ClaudeTurn } from './canvas';
import { type HarnessApprovalGate, type HarnessStageKind } from './harness';

export type ChatState = 'idle' | 'answering' | 'interrupted' | 'failed';
export type ChatFailure = 'engine_error' | 'no_result' | 'timeout';
export interface ChatUsage { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number; }
/** The workspace a chat belongs to, and who linked it. */
export interface ChatWorkspace { id: string; name: string; linkedBy: 'person' | 'agent'; }
/** What happened to a chat between its messages. No actor means that the workspace was removed from Kode Stream. */
export interface ChatTimelineEvent { id: number; kind: 'linked' | 'unlinked' | 'task_created'; actor?: 'person' | 'agent'; workspaceId?: string; /** Unset for a workspace that was removed. */ workspaceName?: string; /** The request that the agent created. */ taskId?: string; at: string; }
/** A task that a chat created, with what the harness says it does now. */
export interface ChatTask { id: string; /** Unset while the task has no run that is open. */ key?: string; /** The gate that waits on the person. */ gate?: HarnessApprovalGate; stage?: HarnessStageKind; working?: boolean; }
/** One conversation a person drives. It has no title before its first message. */
export interface Chat { id: string; title: string; engine: string; state: ChatState; failure?: ChatFailure; /** Unset for a chat in No Workspace. */ workspace?: ChatWorkspace; /** The Claude session that it continues. Its text stands for the chat's own until the chat has a turn. */ origin?: { session: string; source: ClaudeSession['source'] }; /** The tasks it created, oldest first. */ tasks?: ChatTask[]; turns: number; usage: ChatUsage; /** The CLI removed the text. A new message starts a new conversation. */ transcriptMissing: boolean; createdAt: string; updatedAt: string; }
export const chatNoteColors = ['yellow', 'blue', 'green', 'pink'] as const;
export type ChatNoteColor = typeof chatNoteColors[number];
/** Text that a person keeps beside a chat. Its place and size are in the board's own units. The chat's agent never reads it. */
export interface ChatNote { id: string; x: number; y: number; width: number; height: number; color: ChatNoteColor; text: string; }
/** Entries of a chat's transcript in order. `before` is the cursor of the older ones, 0 when none is older. The running turn is left out. */
export interface ChatPage { turns: ClaudeTurn[]; before: number; }
/** The first event of every connection is `chat`. */
export type ChatEvent =
  | { type: 'chat'; chat: Chat }
  | { type: 'started'; message: string; at?: string }
  | { type: 'text'; text: string; at?: string }
  | { type: 'tool'; tool: string; text: string; files?: string[]; at?: string }
  | { type: 'link'; link: ChatTimelineEvent; chat?: Chat; at?: string }
  | { type: 'task'; task: ChatTimelineEvent; chat?: Chat; at?: string }
  | { type: 'ended'; chat?: Chat; usage?: ChatUsage; stopped?: boolean; error?: string; at?: string };
/** A Claude Code conversation that Kode Stream did not start. It is read, never owned. */
export interface ClaudeSession { id: string; /** Empty when the CLI and the person gave none. */ title: string; source: 'desktop' | 'cli'; directory: string; /** The local workspace of its directory. Unset for any other folder. */ workspace?: { id: string; name: string }; /** The listed session that started this one, as Claude Desktop records it. */ parentId?: string; /** Unset when no process holds the session. */ state?: 'working' | 'open'; /** The text messages of both sides. */ messages: number; updatedAt: string; }
