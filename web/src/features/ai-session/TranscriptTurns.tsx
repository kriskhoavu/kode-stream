import type { ReactNode } from 'react';
import type { ClaudeTurn } from '../../lib/types';
import { ThinkingIndicator } from '../../components/ThinkingIndicator';
import { ToolSteps, type ToolStep } from '../../components/ToolSteps';
import './transcript.css';

function plural(count: number, one: string): string { return `${count} ${count === 1 ? one : `${one}s`}`; }

export function TranscriptTurns({ turns, label, placeholder, names = { user: 'You', assistant: 'Claude' }, className, userFoldLabel, live = false }: {
	turns?: ClaudeTurn[];
	label: string;
	placeholder?: ReactNode;
	names?: { user: string; assistant: string };
	className?: string;
	userFoldLabel?: string;
	/** The agent is still working, so the last unanswered step is the one in progress. */
	live?: boolean;
}) {
	const blocks = turns ? transcriptBlocks(turns) : undefined;
	return (
		<ol className={className ? `agent-transcript ${className}` : 'agent-transcript'} aria-label={label}>
			{turns === undefined && placeholder !== undefined && <li className="agent-pane-placeholder" role="status">{placeholder}</li>}
			{blocks?.map((block, index) => {
				const role = block.turn?.role ?? 'assistant';
				return (
					<li key={index} className={`agent-turn role-${role}`}>
						<span className="agent-turn-role">{role === 'user' ? names.user : names.assistant}</span>
						{block.work.length > 0 && (
							<details className="agent-work" open={!block.turn}>
								<summary>{workSummary(block.work)}</summary>
								<div className="agent-work-steps">
									{workGroups(block.work).map((group, at, groups) => {
										const current = live && !block.turn && index === blocks.length - 1 && at === groups.length - 1;
										return group.kind === 'thinking'
											? <ThinkingIndicator key={at} thinking={current} label={`${names.assistant} is thinking`} doneLabel={() => `${names.assistant} thought`} defaultOpen>{group.text}</ThinkingIndicator>
											: <ToolSteps key={at} dense label={`${names.assistant} tool calls`} steps={toolSteps(group.turns, current)} />;
									})}
								</div>
							</details>
						)}
						{block.turn && (role === 'user' && userFoldLabel
							? <details className="agent-brief"><summary>{`${userFoldLabel} · ${plural(block.turn.text.split('\n').length, 'line')}`}</summary><p>{block.turn.text}</p></details>
							: <p>{block.turn.text}</p>)}
					</li>
				);
			})}
		</ol>
	);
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
