import { useEffect, useMemo, useState } from 'react';
import { FileText, FolderOpen, Info, RefreshCw, Ticket } from 'lucide-react';
import type { HarnessRun, HarnessRunPlan, HarnessTask } from '../../lib/types';
import { MarkdownPreview } from '../content-viewer/renderers/MarkdownPreview';
import type { HarnessClient } from '../harness/harnessClient';
import { commonFolder, orderPlanFiles, planSourceLine } from '../harness/RunPlanPanel';
import { TicketTab } from '../harness/runTabs';
import { plainError } from '../harness/useHarness';
import { sourceLabels } from '../harness/vocabulary';

// RunPlan is the plan a key's harness run wrote: undefined while it loads or with no run, empty files before the
// Planner writes it.
export type RunPlan = { plan?: HarnessRunPlan; error: string; reload: () => void };

// useRunPlan reads the plan folder of a key's latest run, again whenever the run moves.
export function useRunPlan(client: HarnessClient, run?: HarnessRun): RunPlan {
	const [plan, setPlan] = useState<HarnessRunPlan | undefined>();
	const [error, setError] = useState('');
	const [reloads, setReloads] = useState(0);
	const version = run ? `${run.id}:${run.revision}:${run.state}:${reloads}` : '';
	useEffect(() => {
		setPlan(undefined);
		setError('');
		if (!run || !client.runPlan) return;
		const controller = new AbortController();
		client.runPlan(run.id, controller.signal)
			.then((result) => { if (!controller.signal.aborted) setPlan(result); })
			.catch((caught) => { if (!controller.signal.aborted) setError(plainError(caught, 'The plan could not be read.')); });
		return () => controller.abort();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [client, version]);
	return { plan, error, reload: () => setReloads((value) => value + 1) };
}

type SideTab = 'ticket' | 'info';

// TaskPlanView is the first tab of a key that has a ticket and no plan on the checkout. It has the plan page's three
// panels: the plan files the harness run wrote, the chosen file read only, and the Work Item panel with the ticket.
export function TaskPlanView({ task, run, runPlan, fixture }: { task: HarnessTask; run?: HarnessRun; runPlan: RunPlan; fixture: boolean }) {
	const { plan, error, reload } = runPlan;
	const files = useMemo(() => orderPlanFiles(plan?.files ?? []), [plan]);
	const folder = useMemo(() => commonFolder(files.map((file) => file.path)), [files]);
	const [chosen, setChosen] = useState<string>();
	const [side, setSide] = useState<SideTab>('ticket');
	const file = files.find((candidate) => candidate.path === chosen) ?? files[0];
	const inner = (path: string) => path.slice(folder.length);
	const ticketLabel = task.source.kind === 'jira' ? 'Jira' : sourceLabels[task.source.kind];

	const emptyFiles = !run
		? 'No plan yet. The harness writes it when the run starts.'
		: error || (!plan ? 'Reading the plan…' : plan.from === '' ? 'This run\'s copy and branch are gone. Once merged, the plan is on the board.' : 'The Planner has not written the plan yet.');

	return (
		<div className="workspace-grid task-plan" aria-label={`${task.source.key}, plan read only`}>
			<aside className="file-tree side-panel" aria-label="Plan files">
				<div className="panel-header">
					<h2><FolderOpen size={16} /> Files</h2>
					{run && <button className="icon-button" type="button" aria-label="Read the plan again" title="Read the plan again" onClick={reload}><RefreshCw size={16} /></button>}
				</div>
				{folder && <p className="task-plan-folder" title={folder}>{folder.replace(/^plans\//, '')}</p>}
				{files.length > 0
					? <ul className="task-plan-files">{files.map((candidate) => (
						<li key={candidate.path}>
							<button type="button" className={candidate.path === file?.path ? 'active' : ''} aria-current={candidate.path === file?.path ? 'true' : undefined} title={candidate.path} onClick={() => setChosen(candidate.path)}>
								<FileText size={14} aria-hidden="true" /><span>{inner(candidate.path)}</span>
							</button>
						</li>
					))}</ul>
					: <p className="task-plan-empty" role={error ? 'alert' : 'status'}>{emptyFiles}</p>}
			</aside>
			<div className="document-panel">
				<div className="editor-file-strip">
					{file
						? <div className="task-plan-file-heading"><strong title={file.path}>{inner(file.path)}</strong><span>Read only · {plan ? planSourceLine(plan) : ''}</span></div>
						: <span className="file-tab-placeholder">No plan file</span>}
				</div>
				<div className="task-plan-document">
					{file
						? file.truncated
							? <p className="task-plan-empty">This file is too large to show here.</p>
							: /\.md$/i.test(file.path) ? <MarkdownPreview content={file.content} /> : <pre>{file.content}</pre>
						: <p className="task-plan-empty">{run ? 'No plan file to show.' : 'Start an agent on the Agents tab. The ticket is in the Work Item panel.'}</p>}
				</div>
			</div>
			<aside className="metadata-panel side-panel" aria-label="Work Item">
				<div className="panel-header"><h2><Info size={16} /> Work Item</h2></div>
				<div className="side-panel-tabs" role="tablist" aria-label="Item side panel">
					<button type="button" role="tab" aria-selected={side === 'ticket'} className={side === 'ticket' ? 'active' : ''} onClick={() => setSide('ticket')}><Ticket size={14} /> {ticketLabel}</button>
					<button type="button" role="tab" aria-selected={side === 'info'} className={side === 'info' ? 'active' : ''} onClick={() => setSide('info')}><Info size={14} /> Info</button>
				</div>
				{side === 'ticket' && <TicketTab task={task} fixture={fixture} />}
				{side === 'info' && <dl className="task-plan-info">
					<dt>Key</dt><dd>{task.source.key}</dd>
					<dt>Harness</dt><dd>{task.state}</dd>
					{run && <><dt>Run branch</dt><dd><code>{run.prUrl && run.remoteBranch ? run.remoteBranch : run.branch}</code></dd></>}
					<dt>Plan</dt><dd>{plan && files.length > 0 ? `${files.length} ${files.length === 1 ? 'file' : 'files'}, not merged yet` : 'Not written yet'}</dd>
				</dl>}
			</aside>
		</div>
	);
}
