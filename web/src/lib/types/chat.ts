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
export interface Chat { id: string; title: string; engine: string; state: ChatState; failure?: ChatFailure; /** Unset for a chat in No Workspace. */ workspace?: ChatWorkspace; /** The tasks it created, oldest first. */ tasks?: ChatTask[]; turns: number; usage: ChatUsage; /** The CLI removed the text. A new message starts a new conversation. */ transcriptMissing: boolean; createdAt: string; updatedAt: string; }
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
