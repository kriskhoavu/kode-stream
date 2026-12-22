import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { ClaudeTurn } from '../../lib/types';
import { AgentFace } from '../../components/AgentFace';
import { ThinkingIndicator } from '../../components/ThinkingIndicator';
import { ToolSteps, type ToolStep } from '../../components/ToolSteps';
import { renderMarkdown } from '../content-viewer/renderers/MarkdownPreview';
import { useOpenFile, workspacePath } from './openFile';
import './transcript.css';

function plural(count: number, one: string): string { return `${count} ${count === 1 ? one : `${one}s`}`; }

// Within this many pixels of the end, the list follows new turns.
const followSlack = 48;

export function TranscriptTurns({ turns, label, placeholder, names = { user: 'You', assistant: 'Claude' }, className, userFoldLabel, live = false, assistantTone = 'var(--accent-2)' }: {
	turns?: ClaudeTurn[];
	label: string;
	placeholder?: ReactNode;
	names?: { user: string; assistant: string };
	className?: string;
	userFoldLabel?: string;
	/** The agent is still working, so the last unanswered step is the one in progress. */
	live?: boolean;
	/** The colour of the agent's face, its role's or its provider's. */
	assistantTone?: string;
}) {
	const blocks = turns ? transcriptBlocks(turns) : undefined;
	const list = useRef<HTMLOListElement>(null);
	const following = useRef(true);
	const seen = useRef(0);
	const [unread, setUnread] = useState(0);
	const count = blocks?.length ?? 0;

	// Follow the conversation while the person reads its end. Once they scroll up, count what arrives instead.
	useLayoutEffect(() => {
		const element = list.current;
		if (!element) return;
		if (following.current) {
			element.scrollTop = element.scrollHeight;
			seen.current = count;
			setUnread(0);
		} else if (count > seen.current) setUnread(count - seen.current);
	}, [count, turns]);
	const onScroll = () => {
		const element = list.current;
		if (!element) return;
		following.current = element.scrollHeight - element.scrollTop - element.clientHeight <= followSlack;
		if (following.current) { seen.current = count; setUnread(0); }
	};
	const jump = () => {
		const element = list.current;
		if (!element) return;
		following.current = true;
		seen.current = count;
		setUnread(0);
		element.scrollTo({ top: element.scrollHeight });
	};

	return (
		<ol ref={list} className={className ? `agent-transcript ${className}` : 'agent-transcript'} aria-label={label} onScroll={onScroll}>
			{turns === undefined && placeholder !== undefined && <li className="agent-pane-placeholder" role="status">{placeholder}</li>}
			{blocks?.map((block, index) => {
				const role = block.turn?.role ?? 'assistant';
				const last = index === blocks.length - 1;
				const working = live && last;
				if (role === 'user') return (
					<li key={index} className="agent-turn role-user">
						<span className="agent-turn-role">{names.user}</span>
						{block.turn && (userFoldLabel
							? <details className="agent-brief"><summary>{`${userFoldLabel} · ${plural(block.turn.text.split('\n').length, 'line')}`}</summary><p>{block.turn.text}</p></details>
							: <p>{block.turn.text}</p>)}
					</li>
				);
				return (
					<li key={index} className="agent-turn role-assistant">
						<AgentFace status={working ? 'working' : 'done'} tone={assistantTone} size="sm" />
						<div className="agent-turn-body">
							<span className="agent-turn-role">{names.assistant}</span>
							{block.work.length > 0 && (
								<details className="agent-work" open={!block.turn}>
									<summary>{workSummary(block.work)}</summary>
									<div className="agent-work-steps">
										{workGroups(block.work).map((group, at, groups) => {
											const current = live && !block.turn && last && at === groups.length - 1;
											return group.kind === 'thinking'
												? <ThinkingIndicator key={at} thinking={current} label={`${names.assistant} is thinking`} doneLabel={() => `${names.assistant} thought`} defaultOpen>{group.text}</ThinkingIndicator>
												: <ToolSteps key={at} dense label={`${names.assistant} tool calls`} steps={toolSteps(group.turns, current)} />;
										})}
									</div>
								</details>
							)}
							{block.turn && <TurnText text={block.turn.text} />}
							<FileChips work={block.work} />
						</div>
					</li>
				);
			})}
			{unread > 0 && <li className="agent-transcript-jump"><button type="button" onClick={jump}>{unread === 1 ? '1 new message' : `${unread} new messages`}</button></li>}
		</ol>
	);
}

// An answer in Markdown. It shows as plain text until the Markdown is ready, so nothing flashes.
function TurnText({ text }: { text: string }) {
	const [html, setHtml] = useState<{ source: string; value: string }>();
	useEffect(() => {
		let active = true;
		void renderMarkdown(text).then((value) => { if (active) setHtml({ source: text, value }); }).catch(() => undefined);
		return () => { active = false; };
	}, [text]);
	if (html?.source !== text) return <p className="agent-turn-text">{text}</p>;
	return <div className="agent-turn-text content-viewer-markdown" dangerouslySetInnerHTML={{ __html: html.value }} />;
}

const fileTools = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** The workspace files an answer's tool calls read or changed, each once, in the order they were first touched. */
export function touchedFiles(work: ClaudeTurn[], root?: string): string[] {
	const files: string[] = [];
	for (const step of toolSteps(work.filter((turn) => turn.role === 'tool'), false)) {
		if (!step.tool || !fileTools.has(step.tool) || typeof step.title !== 'string') continue;
		const path = workspacePath(step.title, root);
		if (path && !files.includes(path)) files.push(path);
	}
	return files;
}

// The files an answer touched, as chips that open each one in the Explorer beside the conversation.
function FileChips({ work }: { work: ClaudeTurn[] }) {
	const target = useOpenFile();
	if (!target) return null;
	const files = touchedFiles(work, target.root);
	if (files.length === 0) return null;
	return <ul className="agent-files" aria-label="Files">
		{files.map((path) => <li key={path}><button type="button" className="agent-file-chip" title={`Open ${path} in the Explorer`} onClick={() => target.open(path)}>{path.split('/').pop()}</button></li>)}
	</ul>;
}

type TranscriptBlock = { work: ClaudeTurn[]; turn?: ClaudeTurn };

export function transcriptBlocks(turns: ClaudeTurn[]): TranscriptBlock[] {
	const blocks: TranscriptBlock[] = [];
	let work: ClaudeTurn[] = [];
	for (const turn of turns) {
		if (turn.role === 'tool' || turn.role === 'thinking') { work.push(turn); continue; }
		if (turn.role === 'assistant') { blocks.push({ work, turn }); work = []; continue; }
		if (work.length > 0) { blocks.push({ work }); work = []; }
		blocks.push({ work: [], turn });
	}
	if (work.length > 0) blocks.push({ work });
	return blocks;
}

type WorkGroup = { kind: 'thinking'; text: string } | { kind: 'tools'; turns: ClaudeTurn[] };

/** Each thought on its own, and each run of tool calls as one list of steps. */
export function workGroups(work: ClaudeTurn[]): WorkGroup[] {
	const groups: WorkGroup[] = [];
	for (const turn of work) {
		const last = groups[groups.length - 1];
		if (turn.role !== 'tool') groups.push({ kind: 'thinking', text: turn.text });
		else if (last?.kind === 'tools') last.turns.push(turn);
		else groups.push({ kind: 'tools', turns: [turn] });
	}
	return groups;
}

/** A tool turn reads "Grep · api/lineitem": the tool, then what it was given. The last call runs while the agent works. */
export function toolSteps(turns: ClaudeTurn[], running: boolean): ToolStep[] {
	return turns.map((turn, index) => {
		const split = turn.text.indexOf(' · ');
		const status = running && index === turns.length - 1 ? 'running' : 'done';
		return split > 0 && split <= 40
			? { id: index, tool: turn.text.slice(0, split), title: turn.text.slice(split + 3), status }
			: { id: index, title: turn.text, status };
	});
}

function workSummary(work: ClaudeTurn[]): string {
	const tools = work.filter((turn) => turn.role === 'tool').length;
	const thoughts = work.length - tools;
	const parts = [];
	if (thoughts > 0) parts.push(thoughts === 1 ? '1 thought' : `${thoughts} thoughts`);
	if (tools > 0) parts.push(tools === 1 ? '1 tool call' : `${tools} tool calls`);
	return parts.join(' · ');
}
