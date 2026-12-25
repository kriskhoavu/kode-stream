import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { HarnessRun } from '../../lib/types';
import { prLabel } from '../harness/pipeline';
import './keyPage.css';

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
export function KeyHeader({ title, path, actions, onBack }: { title: string; path: ReactNode; actions?: ReactNode; onBack: () => void }) {
	return (
		<header className="workspace-header key-header">
			<div className="workspace-header-main">
				<button className="ghost" type="button" aria-label="Back to the board" title="Back to the board" onClick={onBack}><ArrowLeft size={16} /> <span className="key-header-back-label">Back to the board</span></button>
			</div>
			<div className="workspace-header-title">
				<h1>{title}</h1>
				{path}
			</div>
			<div className="workspace-header-actions">{actions}</div>
		</header>
	);
}

// KeyLinks is the pull request. The ticket opens from the workbench's Jira tab.
function KeyLinks({ run }: { run?: HarnessRun }) {
	return run?.prUrl ? <><a className="workspace-item-path-segment hx-link" href={run.prUrl} target="_blank" rel="noreferrer">Pull request {prLabel(run.prUrl)} ↗</a></> : null;
}
