import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { GripVertical, KanbanSquare, Plus, StickyNote, Ticket, X } from 'lucide-react';
import type { HarnessTask } from '../../lib/types';
import { isPlainClick } from '../ai-session/keyLinks';
import { AgentStream } from '../harness/AgentStream';
import { HxStatusBadge } from '../harness/HxStatusBadge';
import { pipelineModel } from '../harness/pipeline';
import type { HarnessController } from '../harness/useHarness';
import { useNow } from '../harness/useNow';
import { formatCost, formatMinutes, taskStatus } from '../harness/vocabulary';
import { startingText, taskCardLabels } from '../workstream/harnessJoin';
import { ChatNotesLayer } from './ChatNotes';
import type { TaskPlaces } from './TaskCard';
import { maxNotes, type ChatNotes, type NotesStatus } from './useChatNotes';
import type { ChatStreamResize } from './useChatStreamWidth';

const noteStatus: Record<NotesStatus, string> = { loading: '', saved: 'Notes saved', saving: 'Saving the notes…', unsaved: 'The notes are not saved. The next change tries again.', unavailable: 'Notes are not available.' };
// Where the first note of a board goes: beside the steps of a run, or at the board's corner.
const besideStream = 334;
const noteStep = 22;

/**
 * The board beside the conversation. The run of one of the chat's requests, or of its card, stands on it, every step and who does it,
 * and the chat's notes go around it. Only a note moves or changes size.
 */
export function ChatStreamPanel({ task, tasks, harness, places, notes, resize, onPick, onClose }: {
	/** The request whose run shows. Without one, the board holds the notes alone. */
	task?: HarnessTask;
	/** The chat's requests that have a run, and its card's task. With more than one, the person picks which run shows. */
	tasks: HarnessTask[];
	harness: HarnessController;
	places: TaskPlaces;
	notes: ChatNotes;
	/** The handle on the board's edge changes its width. Without it, the board keeps its usual width. */
	resize?: ChatStreamResize;
	onPick: (taskId: string) => void;
	onClose: () => void;
}) {
	const { state } = harness;
	const now = useNow(30_000);
	const run = task?.runId ? state.runs[task.runId] : undefined;
	const detail = task?.runId ? state.details[task.runId] : undefined;
	const model = detail && pipelineModel(detail, now);
	const key = task?.source.key;
	const body = useRef<HTMLDivElement>(null);
	const [notesHidden, setNotesHidden] = useState(false);
	const [newNote, setNewNote] = useState<string>();
	const currentId = model?.current?.id;
	// The panel follows the run: the step in play comes into view. Only the panel scrolls, never the page.
	useEffect(() => {
		const box = body.current;
		const step = box?.querySelector<HTMLElement>('[aria-current="step"]');
		if (!box || !step) return;
		const top = step.getBoundingClientRect().top - box.getBoundingClientRect().top;
		if (top < 0 || top > box.clientHeight - step.offsetHeight) box.scrollTop += top - box.clientHeight / 3;
	}, [currentId, task?.id]);
	const openPage = (event: MouseEvent) => {
		if (!task || !isPlainClick(event)) return;
		event.preventDefault();
		places.open(task);
	};
	const count = notes.notes.length;
	// A new note goes where the person looks, a step down and right of the one before it.
	const addNote = () => {
		const shift = (count % 6) * noteStep;
		const id = notes.add({ x: (task ? besideStream : 20) + shift, y: (body.current?.scrollTop ?? 0) + 16 + shift });
		if (!id) return;
		setNotesHidden(false);
		setNewNote(id);
	};
	// The board is as large as the panel shows, and as the run's steps need. It also reaches its lowest and its rightmost
	// note, so a note placed in a wider window can still be scrolled to. The 4 is the edge a note keeps from the board's.
	const reach = { '--board-w': `${Math.max(0, ...notes.notes.map((note) => note.x + note.width)) + 4}px`, '--board-h': `${Math.max(0, ...notes.notes.map((note) => note.y + note.height)) + 4}px` } as CSSProperties;
	const name = task ? 'Agent Stream' : 'Notes';
	return (
		<aside className="chat-stream hx" aria-label={name}>
			{resize && <button type="button" className="panel-resize-handle panel-resize-handle-right chat-stream-resize-handle" aria-label={task ? 'Resize the Agent Stream' : 'Resize the notes'} title="Drag to resize, or all the way in to close. Double-click for the usual width." onPointerDown={resize.start} onDoubleClick={resize.reset} onKeyDown={resize.onKeyDown}><GripVertical size={16} aria-hidden="true" /></button>}
			<header>
				<div className="chat-stream-head">
					<h2>{name}</h2>
					{task && <HxStatusBadge size="sm" status={taskStatus(task)} />}
					<span className="chat-stream-tools">
						<button type="button" className="secondary hx-small-button" disabled={notes.status === 'loading' || notes.status === 'unavailable' || count >= maxNotes} title={count >= maxNotes ? `A chat holds at most ${maxNotes} notes` : undefined} onClick={addNote}><Plus size={14} aria-hidden="true" />Note</button>
						{task && count > 0 && <button type="button" className="icon-button topbar-icon chat-stream-notes" aria-pressed={!notesHidden} aria-label={`Show the notes, ${count}`} title={notesHidden ? 'Show the notes' : 'Hide the notes'} onClick={() => setNotesHidden((hidden) => !hidden)}><StickyNote size={16} aria-hidden="true" /></button>}
						<button type="button" className="icon-button topbar-icon" aria-label={task ? 'Close the Agent Stream' : 'Close the notes'} onClick={onClose}><X size={17} /></button>
					</span>
				</div>
				{task && (tasks.length > 1
					? <select aria-label="Request" value={task.id} onChange={(event) => onPick(event.target.value)}>
						{tasks.map((other) => <option key={other.id} value={other.id}>{`${other.source.key} · ${other.title}`}</option>)}
					</select>
					: <p className="chat-stream-task"><span className="chat-task-kind"><Ticket size={13} aria-hidden="true" />{taskCardLabels[task.source.kind]}<span aria-hidden="true">·</span><a className="chat-task-key" href={places.href(task)} title={`Open ${key}`} onClick={openPage}>{key}</a></span><span title={task.title}>{task.title}</span></p>)}
			</header>
			<div className="chat-stream-body" ref={body}>
				<div className="chat-board" style={reach}>
					{task && <div className="chat-board-stream">
						{model
							? <AgentStream model={model} label={`Progress for ${key}`} orientation="vertical" />
							: task.runId ? <p className="hx-muted" aria-busy="true">Loading progress for this run…</p> : <p className="hx-muted" role="status">{startingText(task, state)}</p>}
					</div>}
					{!task && count === 0 && notes.status !== 'loading' && <p className="chat-board-empty hx-muted">{notes.status === 'unavailable' ? 'Notes are not available.' : 'This chat has no notes yet. Add one, then drag it where you want it. The agent does not read your notes.'}</p>}
					{!notesHidden && <ChatNotesLayer notes={notes} focusId={newNote} />}
				</div>
			</div>
			<footer>
				{run && <span className="hx-muted hx-num" title="This run's time and cost so far">{formatMinutes(run.totals.durationMs)} · {formatCost(run.totals.costUsd)}</span>}
				<span className="hx-muted chat-stream-saved" role="status">{count > 0 || notes.status === 'unsaved' || notes.status === 'unavailable' ? noteStatus[notes.status] : ''}</span>
				{task && <button type="button" className="hx-link chat-task-board" onClick={() => places.open(task)}><KanbanSquare size={14} aria-hidden="true" />Open in Workstream</button>}
			</footer>
		</aside>
	);
}
