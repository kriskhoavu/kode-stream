import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import type { ClaudeTurn } from '../../lib/types';
import { AgentFace } from '../../components/AgentFace';
import { ThinkingIndicator } from '../../components/ThinkingIndicator';
import { ToolSteps, type ToolStep } from '../../components/ToolSteps';
import { copyCodeBlock, renderMarkdown } from '../content-viewer/renderers/MarkdownPreview';
import { isPlainClick, linkKeys, useKeyLinks } from './keyLinks';
import { useOpenFile, workspacePath } from './openFile';
import '../content-viewer/content-viewer.css';
import './transcript.css';

function plural(count: number, one: string): string { return `${count} ${count === 1 ? one : `${one}s`}`; }

// Within this many pixels of the end, the list follows new turns.
const followSlack = 48;
// Within this many pixels of the start, the list asks for older turns.
const olderSlack = 160;
// An answer that grows is drawn again at most this often. Each draw reads the whole answer.
const redrawMs = 100;

/** A line or a card between the turns. */
export interface TranscriptInsert {
	id: string;
	/** The position of the turn it stands before, counted as `first` counts. */
	at: number;
	node: ReactNode;
}

/** A row and where it stood in the list. */
interface Mark {
	row: HTMLElement;
	top: number;
}

/** The last rows of a list. Older turns can join the first row and draw it anew, and these stay the elements they are. */
function marks(list: HTMLElement): Mark[] {
	const last = list.lastElementChild;
	return [last, last?.previousElementSibling].filter((row): row is HTMLElement => row instanceof HTMLElement).map((row) => ({ row, top: row.offsetTop }));
}

/** How far the turns that came in before the marked rows push them down the list. */
function pushed(marked: Mark[]): number {
	const kept = marked.find(({ row }) => row.isConnected);
	return kept ? kept.row.offsetTop - kept.top : 0;
}

export function TranscriptTurns({ turns, label, placeholder, names = { user: 'You', assistant: 'Claude' }, className, userFoldLabel, live = false, assistantTone = 'var(--accent-2)', first = 0, inserts, onReachStart, endButton = false }: {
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
	/** The position of the first turn. It goes down when older turns come in, so what the person reads stays in place. */
	first?: number;
	inserts?: TranscriptInsert[];
	/** The person is near the first turn, so older ones can come in. */
	onReachStart?: () => void;
	/** Offers a way to the end whenever the person has scrolled up, not only when something new arrived. */
	endButton?: boolean;
}) {
	const rows = turns ? transcriptRows(turns, first, inserts) : undefined;
	const list = useRef<HTMLOListElement>(null);
	const following = useRef(true);
	const seen = useRef(0);
	const shown = useRef(first);
	const [unread, setUnread] = useState(0);
	const [away, setAway] = useState(false);
	const count = rows?.length ?? 0;
	const lastBlock = rows?.map((row) => 'work' in row).lastIndexOf(true);

	// The list's box as the observer last saw it. Unset until it has seen one. A minimized window has none: its height is 0.
	const box = useRef<{ width: number; height: number }>(undefined);
	const hidden = () => box.current?.height === 0;
	// Where the person left the list. A list without a box reads 0 for its place, and not every browser gives it back.
	const place = useRef(0);
	const reachStart = useRef(onReachStart);
	reachStart.current = onReachStart;

	// Older turns push the text down. Measure before they are in the page, to scroll by exactly as much after.
	const measured = useRef<{ top: number; height: number }>(undefined);
	// A list without a box cannot be measured. The rows marked at the person's last scroll say how far older turns pushed the text.
	const marked = useRef<Mark[]>([]);
	if (first < shown.current && list.current) measured.current = { top: list.current.scrollTop, height: list.current.scrollHeight };

	// Follow the conversation while the person reads its end. Once they scroll up, count what arrives instead.
	useLayoutEffect(() => {
		const element = list.current;
		if (!element) return;
		if (following.current) {
			element.scrollTop = element.scrollHeight;
			seen.current = count;
			setUnread(0);
		} else if (measured.current) {
			element.scrollTop = measured.current.top + element.scrollHeight - measured.current.height;
			seen.current = count;
		} else if (count > seen.current) setUnread(count - seen.current);
		measured.current = undefined;
		shown.current = first;
		// Without a box every place reads as the start, so older turns wait until the person sees the list.
		if (count > 0 && !hidden() && element.scrollTop <= olderSlack) onReachStart?.();
	}, [count, turns, inserts]);
	// An answer grows once more when its Markdown is ready.
	const drawn = useCallback(() => {
		if (list.current && following.current) list.current.scrollTop = list.current.scrollHeight;
	}, []);
	// The list shrinks when something below it grows, and it has no box while its window is minimized.
	const keepEnd = useCallback(() => {
		const element = list.current;
		if (!element) return;
		const back = hidden();
		box.current = { width: element.clientWidth, height: element.clientHeight };
		if (hidden()) return;
		if (following.current) element.scrollTop = element.scrollHeight;
		else if (back) element.scrollTop = place.current + pushed(marked.current);
		if (back && element.scrollTop <= olderSlack) reachStart.current?.();
	}, []);
	useEffect(() => {
		if (!list.current || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(keepEnd);
		observer.observe(list.current);
		return () => observer.disconnect();
	}, [keepEnd]);
	const onScroll = () => {
		const element = list.current;
		if (!element) return;
		// A scroll event can come while the window or a pane beside changes the list's box, before the observer says so.
		// The person did not scroll then, so a conversation at its end stays there, and a list that comes or goes keeps its place.
		const changed = box.current && (element.clientWidth !== box.current.width || element.clientHeight !== box.current.height);
		if (changed && (following.current || hidden() || element.clientHeight === 0)) { keepEnd(); return; }
		place.current = element.scrollTop;
		marked.current = marks(element);
		following.current = element.scrollHeight - element.scrollTop - element.clientHeight <= followSlack;
		setAway(!following.current);
		if (following.current) { seen.current = count; setUnread(0); }
		if (element.scrollTop <= olderSlack) onReachStart?.();
	};
	const jump = () => {
		const element = list.current;
		if (!element) return;
		following.current = true;
		seen.current = count;
		setUnread(0);
		setAway(false);
		element.scrollTo({ top: element.scrollHeight });
	};

	return (
		<ol ref={list} className={className ? `agent-transcript ${className}` : 'agent-transcript'} aria-label={label} onScroll={onScroll}>
			{turns === undefined && placeholder !== undefined && <li className="agent-pane-placeholder" role="status">{placeholder}</li>}
			{rows?.map((block, index) => {
				if ('node' in block) return <Fragment key={block.id}>{block.node}</Fragment>;
				const role = block.turn?.role ?? 'assistant';
				const last = index === lastBlock;
				const working = live && last;
				if (role === 'user') return (
					<li key={block.at} className="agent-turn role-user">
						<span className="agent-turn-role">{names.user}</span>
						{block.turn && (userFoldLabel
							? <details className="agent-brief"><summary>{`${userFoldLabel} · ${plural(block.turn.text.split('\n').length, 'line')}`}</summary><p>{block.turn.text}</p></details>
							: <UserText text={block.turn.text} />)}
					</li>
				);
				return (
					<li key={block.at} className="agent-turn role-assistant">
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
							{block.turn && <TurnText text={block.turn.text} onDrawn={drawn} />}
							<FileChips work={block.work} />
						</div>
					</li>
				);
			})}
			{(unread > 0 || (endButton && away)) && <li className="agent-transcript-jump"><button type="button" onClick={jump}>{unread === 0 ? 'Go to the end' : unread === 1 ? '1 new message' : `${unread} new messages`}</button></li>}
		</ol>
	);
}

// An answer in Markdown. It shows as plain text until the Markdown is ready, so nothing flashes. An answer that still
// grows keeps the Markdown it has until the next is ready.
const TurnText = memo(function TurnText({ text, onDrawn }: { text: string; onDrawn: () => void }) {
	const [html, setHtml] = useState<{ source: string; value: string }>();
	const latest = useRef(text);
	latest.current = text;
	const drawnAt = useRef(-Infinity);
	useEffect(() => {
		const draw = () => {
			drawnAt.current = performance.now();
			void renderMarkdown(text).then((value) => {
				if (latest.current.startsWith(text)) setHtml((drawn) => (drawn && drawn.source.length > text.length && latest.current.startsWith(drawn.source) ? drawn : { source: text, value }));
			}).catch(() => undefined);
		};
		const wait = drawnAt.current + redrawMs - performance.now();
		if (wait <= 0) { draw(); return; }
		const timer = window.setTimeout(draw, wait);
		return () => window.clearTimeout(timer);
	}, [text]);
	useLayoutEffect(onDrawn, [html, onDrawn]);
	const links = useKeyLinks();
	const linked = useMemo(() => (html && links ? linkKeys(html.value, links) : html?.value ?? ''), [html, links]);
	// React writes the HTML again for each new object, which would clear a selection in the answer.
	const inner = useMemo(() => ({ __html: linked }), [linked]);
	const click = (event: MouseEvent<HTMLElement>) => {
		copyCodeBlock(event);
		const link = (event.target as HTMLElement).closest<HTMLElement>('a[data-item-id]');
		if (!link || !links || !isPlainClick(event)) return;
		event.preventDefault();
		links.open(link.dataset.itemId ?? '');
	};
	if (!html || !text.startsWith(html.source)) return <p className="agent-turn-text">{text}</p>;
	return <div className="agent-turn-text content-viewer-markdown" onClick={click} dangerouslySetInnerHTML={inner} />;
});

// A message past these sizes, such as pasted text, takes screens of a phone.
const longLines = 12;
const longChars = 900;

/** What a person wrote. A long message can fold where the stylesheet shows the button: in a chat on a phone. */
function UserText({ text }: { text: string }) {
	const [open, setOpen] = useState(false);
	if (text.length <= longChars && text.split('\n').length <= longLines) return <p>{text}</p>;
	return <>
		<p className={open ? 'agent-turn-long' : 'agent-turn-long is-folded'}>{text}</p>
		<button type="button" className="agent-turn-fold" aria-expanded={open} onClick={() => setOpen((shown) => !shown)}>{open ? 'Show less' : 'Show all'}</button>
	</>;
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
		{files.map((path) => <li key={path}><button type="button" className="agent-file-chip" title={`Open ${path} ${target.place ?? 'in the Explorer'}`} onClick={() => target.open(path)}>{path.split('/').pop()}</button></li>)}
	</ul>;
}

type TranscriptBlock = { /** The position of its first turn. */ at: number; work: ClaudeTurn[]; turn?: ClaudeTurn };

export function transcriptBlocks(turns: ClaudeTurn[], first = 0): TranscriptBlock[] {
	const blocks: TranscriptBlock[] = [];
	let work: ClaudeTurn[] = [];
	turns.forEach((turn, index) => {
		const at = first + index;
		if (turn.role === 'tool' || turn.role === 'thinking') { work.push(turn); return; }
		if (turn.role === 'assistant') { blocks.push({ at: at - work.length, work, turn }); work = []; return; }
		if (work.length > 0) { blocks.push({ at: at - work.length, work }); work = []; }
		blocks.push({ at, work: [], turn });
	});
	if (work.length > 0) blocks.push({ at: first + turns.length - work.length, work });
	return blocks;
}

/** The blocks with the inserts between them. An insert parts the work around it. */
function transcriptRows(turns: ClaudeTurn[], first: number, inserts: TranscriptInsert[] = []): (TranscriptBlock | TranscriptInsert)[] {
	const rows: (TranscriptBlock | TranscriptInsert)[] = [];
	let from = 0;
	for (const insert of inserts) {
		const to = Math.min(Math.max(insert.at - first, from), turns.length);
		rows.push(...transcriptBlocks(turns.slice(from, to), first + from), insert);
		from = to;
	}
	return [...rows, ...transcriptBlocks(turns.slice(from), first + from)];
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
