import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ItemView } from '../../app/router';
import type { HarnessRun, HarnessTask } from '../../lib/types';
import { prLabel } from '../harness/pipeline';
import { ticketLabels } from '../workstream/harnessJoin';
import './keyPage.css';

export type KeyTab = ItemView;

// The item page's two tabs: the plan, and every agent that works on it.
export function KeyTabs({ value, agents, onChange }: { value: KeyTab; agents?: number; onChange: (tab: KeyTab) => void }) {
	return (
		<div className="segmented-control segmented-control-compact key-tabs" role="tablist" aria-label="Item page">
			<button type="button" role="tab" className={value === 'plan' ? 'active' : ''} aria-selected={value === 'plan'} onClick={() => onChange('plan')}>Plan</button>
			<button type="button" role="tab" className={value === 'agents' ? 'active' : ''} aria-selected={value === 'agents'} onClick={() => onChange('agents')}>Agents{agents ? <span className="key-tab-count" aria-label={`${agents} running`}>{agents}</span> : null}</button>
		</div>
	);
}

// KeyPath is the header's location line on every item screen: the checkout branch picker, then the ticket and the
// pull request, and the plan's branch when it is not the checkout.
export function KeyPath({ branch, task, planBranch, run }: { branch: ReactNode; task?: HarnessTask; planBranch?: string; run?: HarnessRun }) {
	return (
		<div className="workspace-item-path" aria-label="Item location">
			{branch}
			{task && <KeyLinks task={task} run={run} />}
			{planBranch && <><span className="workspace-item-path-separator">/</span><span className="workspace-item-path-segment key-plan-branch" title="Read only: the plan is on this branch">Plan on {planBranch}</span></>}
		</div>
	);
}

// KeyHeader is the header of the item page's screens that have no header of their own.
export function KeyHeader({ title, path, tabs, actions, onBack }: { title: string; path: ReactNode; tabs?: ReactNode; actions?: ReactNode; onBack: () => void }) {
	return (
		<header className="workspace-header key-header">
			<div className="workspace-header-main">
				<button className="ghost" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to the board</button>
			</div>
			<div className="workspace-header-title">
				<h1>{title}</h1>
				{path}
			</div>
			<div className="workspace-header-actions">{tabs}{actions}</div>
		</header>
	);
}

// KeyLinks are the ticket and the pull request.
function KeyLinks({ task, run }: { task: HarnessTask; run?: HarnessRun }) {
	return <>
		<span className="workspace-item-path-separator">/</span>
		{task.source.url
			? <a className="workspace-item-path-segment hx-link" href={task.source.url} target="_blank" rel="noreferrer" title={task.source.key}>{ticketLabels[task.source.kind]} ↗</a>
			: <span className="workspace-item-path-segment">{ticketLabels[task.source.kind]}</span>}
		{run?.prUrl && <><span className="workspace-item-path-separator">/</span><a className="workspace-item-path-segment hx-link" href={run.prUrl} target="_blank" rel="noreferrer">Pull request {prLabel(run.prUrl)} ↗</a></>}
	</>;
}
