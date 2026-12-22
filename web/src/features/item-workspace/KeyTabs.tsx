import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSlidingMarker } from '../../components/SlidingMarker';
import type { ItemView } from '../../app/router';
import type { HarnessRun } from '../../lib/types';
import { prLabel } from '../harness/pipeline';
import './keyPage.css';

export type KeyTab = ItemView;

// The item page's two tabs: the plan (the task, on a key without one), and every agent that works on it.
export function KeyTabs({ value, agents, planLabel = 'Plan', onChange }: { value: KeyTab; agents?: number; /** Task on a key that has no plan, where the tab shows the ticket. */ planLabel?: string; onChange: (tab: KeyTab) => void }) {
	const { group, marker } = useSlidingMarker('item-page-tabs');
	return (
		<div {...group} className="segmented-control segmented-control-compact key-tabs has-sliding-marker" role="tablist" aria-label="Item page">
			{marker}
			<button type="button" role="tab" className={value === 'plan' ? 'active' : ''} aria-selected={value === 'plan'} onClick={() => onChange('plan')}>{planLabel}</button>
			<button type="button" role="tab" className={value === 'agents' ? 'active' : ''} aria-selected={value === 'agents'} onClick={() => onChange('agents')}>Agents{agents ? <span className="key-tab-count" aria-label={`${agents} running`}>{agents}</span> : null}</button>
		</div>
	);
}

// KeyPath is the header's location line on every item screen: the checkout branch picker, then the pull request, and the plan's branch when it is not the checkout.
export function KeyPath({ branch, planBranch, run }: { branch: ReactNode; planBranch?: string; run?: HarnessRun }) {
	return (
		<div className="workspace-item-path" aria-label="Item location">
			{branch}
			<KeyLinks run={run} />
			{planBranch && <><span className="workspace-item-path-segment key-plan-branch" title="Read only: the plan is on this branch">Plan on {planBranch}</span></>}
		</div>
	);
}

// KeyHeader is the header of the item page's screens that have no header of their own.
export function KeyHeader({ title, path, tabs, actions, onBack }: { title: string; path: ReactNode; tabs?: ReactNode; actions?: ReactNode; onBack: () => void }) {
	return (
		<header className="workspace-header key-header">
			<div className="workspace-header-main">
				<button className="ghost" type="button" aria-label="Back to the board" title="Back to the board" onClick={onBack}><ArrowLeft size={16} /> <span className="key-header-back-label">Back to the board</span></button>
			</div>
			<div className="workspace-header-title">
				<h1>{title}</h1>
				{path}
			</div>
			<div className="workspace-header-actions">{tabs}{actions}</div>
		</header>
	);
}

// KeyLinks is the pull request. The ticket opens from the workbench's Jira tab.
function KeyLinks({ run }: { run?: HarnessRun }) {
	return run?.prUrl ? <><a className="workspace-item-path-segment hx-link" href={run.prUrl} target="_blank" rel="noreferrer">Pull request {prLabel(run.prUrl)} ↗</a></> : null;
}
