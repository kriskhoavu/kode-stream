import { Fragment } from 'react';
import { Code2, Eye, GitCompare, X } from 'lucide-react';
import type { HarnessRunDetail, HarnessRunFile, HarnessRunFileDiff, HarnessRunPlan } from '../../../lib/types';
import { parseGitDiff } from '../../../shared/domain/diff';
import { MarkdownPreview } from '../../content-viewer/renderers/MarkdownPreview';
import type { HarnessClient } from '../harnessClient';
import { planSourceLine } from '../RunPlanPanel';
import { type View, type WorkbenchKey, type Loaded } from './workbenchTypes';
import { useFileDiff } from './useRunWorkbenchData';
import { SlidingGroup } from '../../../components/SlidingMarker';

const modes: View[] = ['preview', 'source', 'diff'];

/** The name of a plan file on its tab. */
function keyTitle(key: WorkbenchKey): string {
	return key.slice(key.indexOf(':') + 1).split('/').pop() ?? key;
}

/** A run's plan files, each on a tab, as a preview, as source or as a diff. */
export function Reader({ client, detail, keyed, open, planFiles, plan, view, onView, onSelect, onClose }: {
	client: HarnessClient; detail: HarnessRunDetail; keyed?: WorkbenchKey; open: WorkbenchKey[];
	planFiles: HarnessRunFile[]; plan?: HarnessRunPlan;
	view?: View; onView: (view: View) => void; onSelect: (key: WorkbenchKey) => void; onClose: (key: WorkbenchKey) => void;
}) {
	const { run } = detail;
	const path = keyed?.slice(keyed.indexOf(':') + 1);
	const current = path ? view ?? modes[0] : undefined;
	const diff = useFileDiff(client, run.id, current === 'diff' ? path : undefined, `${run.revision}:${run.state}`);
	const planFile = planFiles.find((file) => file.path === path);
	const from = plan?.from;
	return (
		<>
			<div className="explorer-breadcrumbs">
				{path ? crumbs(path).map((part, index) => <Fragment key={index}>{index > 0 && <span className="hx-workbench-crumb-sep" aria-hidden="true">/</span>}<span title={part === '…' ? path : undefined}>{part}</span></Fragment>) : <span>{task(detail)}</span>}
			</div>
			<div className="editor-file-strip">
				<div className="tab-list file-tab-list" aria-label="Open items">
					{open.map((key) => (
						<div key={key} className={key === keyed ? 'file-tab active' : 'file-tab'}>
							<button type="button" className="file-tab-button" title={key.slice(key.indexOf(':') + 1)} onClick={() => onSelect(key)}>{keyTitle(key)}</button>
							<button type="button" className="file-tab-close" aria-label={`Close ${keyTitle(key)}`} onClick={() => onClose(key)}><X size={13} /></button>
						</div>
					))}
				</div>
			</div>
			{path && (
				<div className="tabs explorer-editor-tabs">
					<div className="editor-toolbar-actions">
						<SlidingGroup className="editor-view-switch" role="tablist" aria-label="File view mode">
							{modes.map((mode) => {
								const Icon = mode === 'preview' ? Eye : mode === 'source' ? Code2 : GitCompare;
								return <button key={mode} type="button" role="tab" aria-selected={current === mode} className={current === mode ? 'active' : ''} onClick={() => onView(mode)}><Icon size={14} aria-hidden="true" /> {mode[0].toUpperCase() + mode.slice(1)}</button>;
							})}
						</SlidingGroup>
						<span className="autosave-state idle">{from === 'branch' ? `from ${run.remoteBranch || run.branch}` : from === 'worktree' ? 'live, not committed yet' : ''}</span>
					</div>
				</div>
			)}
			<section className="content-viewer hx-workbench-reader" data-file-kind={current === 'preview' ? 'markdown' : 'text'}>
				{!keyed && <p className="hx-workbench-empty">Click a step above to open what it made.</p>}
				{planFile && current === 'preview' && (planFile.truncated ? <p className="hx-workbench-empty">This file is too large to show here.</p> : /\.md$/i.test(planFile.path) ?<MarkdownPreview content={planFile.content} /> : <pre className="hx-workbench-source">{planFile.content}</pre>)}
				{planFile && current === 'source' && <pre className="hx-workbench-source">{planFile.content}</pre>}
				{path && current === 'diff' && <DiffView diff={diff} />}
				{path && !planFile && plan && <p className="hx-workbench-empty">{planSourceLine(plan) || 'This plan file is no longer there.'}</p>}
			</section>
		</>
	);
}

function crumbs(path: string): string[] {
	const parts = path.split('/');
	return parts.length <= 5 ? parts : [parts[0], '…', ...parts.slice(-3)];
}

function task(detail: HarnessRunDetail): string {
	return `${detail.task.source.key} · ${detail.task.title}`;
}

function DiffView({ diff }: { diff: Loaded<HarnessRunFileDiff> }) {
	if (diff.error) return <p className="hx-banner" role="alert">{diff.error}</p>;
	if (!diff.value) return <p className="hx-workbench-empty" aria-busy="true">Reading the diff…</p>;
	const files = parseGitDiff(diff.value.diff);
	if (files.length === 0) return <p className="hx-workbench-empty">{diff.value.from === '' ? 'This run\'s copy and branch are gone.' : 'No difference to show.'}</p>;
	return (
		<div className="diff-review hx-workbench-diff">
			{files.map((file) => (
				<article className="diff-file" key={file.path}>
					<div className="diff-lines">
						{file.lines.filter((line) => line.type !== 'meta' || line.text.startsWith('@@')).map((line, index) => (
							<div className={`diff-line ${line.type}`} key={index}>
								<span className="line-number">{line.oldLine ?? ''}</span>
								<span className="line-number">{line.newLine ?? ''}</span>
								<code>{line.text || ' '}</code>
							</div>
						))}
					</div>
				</article>
			))}
			{diff.value.truncated && <p className="hx-workbench-empty">The diff is longer than this view shows.</p>}
		</div>
	);
}
