import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { HarnessTask } from '../../lib/types';
import { NumberFlow } from '../../components/NumberFlow';
import { HxStatusBadge } from '../harness/HxStatusBadge';
import { SourceBadge } from '../harness/SourceBadge';
import { prLabel } from '../harness/pipeline';
import { RemoveTaskButton } from '../harness/RemoveTaskButton';
import { isFinishedTask } from './harnessJoin';
import { QueueList } from '../harness/QueueList';
import { compareTasks } from '../harness/harnessState';
import type { HarnessController } from '../harness/useHarness';
import { useNow } from '../harness/useNow';
import { formatAgo, taskStatus } from '../harness/vocabulary';
import { useTaskActions } from './useTaskActions';
import './workList.css';

export function QueueView({ tasks, finished = [], harness, onOpenTask }: {
	tasks: HarnessTask[];
	finished?: HarnessTask[];
	harness: HarnessController;
	onOpenTask: (task: HarnessTask) => void;
}) {
	const { state } = harness;
	const actions = useTaskActions(harness);
	const [shown, setShown] = useState<QueueShown>('active');
	const ordered = tasks.filter((task) => !isFinishedTask(task)).sort(compareTasks);
	return (
		<div className="queue-view hx">
			<div className="queue-toolbar hx-seg hx-seg-small" role="group" aria-label="Show">
				{queueShownOptions.map((option) => (
					<button key={option.id} type="button" className={shown === option.id ? 'on' : undefined} aria-pressed={shown === option.id} onClick={() => setShown(option.id)}>
						{option.label} <span className="hx-num"><NumberFlow value={option.id === 'active' ? ordered.length : option.id === 'finished' ? finished.length : ordered.length + finished.length} /></span>
					</button>
				))}
			</div>
			{shown === 'all' && <h3 className="queue-section-title">Active</h3>}
			{shown !== 'finished' && <QueueList
				tasks={ordered}
				allTasks={state.tasks}
				runs={state.runs}
				onStop={harness.cancelRun}
				onRemove={harness.removeTask}
				onPin={actions.pin}
				onOpen={onOpenTask}
				showScore
				onStart={actions.start}
				onRetry={actions.retry}
				canRetry={actions.canRetry}
				onMove={actions.move}
				pendingIds={actions.pendingIds}
			/>}
			{shown === 'all' && <h3 className="queue-section-title">Finished</h3>}
			{shown !== 'active' && <FinishedList tasks={finished} harness={harness} onOpenTask={onOpenTask} />}
		</div>
	);
}

type QueueShown = 'active' | 'finished' | 'all';
const queueShownOptions: { id: QueueShown; label: string }[] = [{ id: 'active', label: 'Active' }, { id: 'finished', label: 'Finished' }, { id: 'all', label: 'All' }];

function FinishedList({ tasks, harness, onOpenTask }: { tasks: HarnessTask[]; harness: HarnessController; onOpenTask: (task: HarnessTask) => void }) {
	const { state } = harness;
	const now = useNow(60_000);
	if (tasks.length === 0) return <div className="hx-card hx-empty"><span>Nothing has finished yet.</span></div>;
	return (
		<>
			<ol className="hx-queue-list queue-finished" aria-label="Finished tasks">
				{tasks.map((task) => {
					const run = task.runId ? state.runs[task.runId] : undefined;
					const at = run?.finishedAt ?? task.finishedOutside?.at ?? task.updatedAt;
					return (
						<li key={task.id} className="hx-row hx-queue-row" data-task-id={task.id}>
							<span className="hx-queue-rank work-lead" />
							<span className="hx-row-key work-key"><button type="button" className="hx-key-button" title={`Open ${task.source.key}`} onClick={() => onOpenTask(task)}>{task.source.key}</button><SourceBadge kind={task.source.kind} url={task.source.url} /></span>
							<span className="hx-row-title work-main">
								<span className="hx-row-name">{task.title}</span>
								<small className="hx-muted">{at ? `Finished ${formatAgo(at, now)}` : 'Finished'}{task.note ? ` · ${task.note}` : ''}</small>
							</span>
							<span className="work-meta" />
							<span className="work-state"><HxStatusBadge status={taskStatus(task)} /></span>
							<span className="hx-queue-actions work-actions">
								{run?.prUrl && <a className="hx-link" href={run.prUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} aria-hidden="true" /> Draft PR {prLabel(run.prUrl)}</a>}
								<RemoveTaskButton task={task} onRemove={harness.removeTask} />
							</span>
						</li>
					);
				})}
			</ol>
		</>
	);
}
