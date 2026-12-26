import { useEffect, useMemo, useState } from 'react';
import type { HarnessRunDetail } from '../../lib/types';
import type { HarnessClient } from './harnessClient';
import { orderPlanFiles } from './RunPlanPanel';
import '../content-viewer/content-viewer.css';
import '../workstream-explorer/workstream-explorer.css';
import { type View, type WorkbenchKey } from './workbench/workbenchTypes';
import { useRunPlan } from './workbench/useRunWorkbenchData';
import { Reader } from './workbench/WorkbenchReader';

// RunWorkbench reads the plan that a run made, each file on a tab, and opens the first one. The page around it shows
// the steps and the task.
export function RunWorkbench({ client, detail }: { client: HarnessClient; detail: HarnessRunDetail }) {
	const { run } = detail;
	const version = `${run.id}:${run.revision}:${run.state}:${run.currentStageId ?? ''}`;
	const plan = useRunPlan(client, run.id, version);
	const planFiles = useMemo(() => orderPlanFiles(plan.value?.files ?? []), [plan.value]);

	const [open, setOpen] = useState<WorkbenchKey[]>([]);
	const [active, setActive] = useState<WorkbenchKey | undefined>();
	const [views, setViews] = useState<Record<string, View>>({});

	const show = (key: WorkbenchKey) => {
		setOpen((current) => current.includes(key) ? current : [...current, key]);
		setActive(key);
	};
	const close = (key: WorkbenchKey) => {
		const rest = open.filter((candidate) => candidate !== key);
		setOpen(rest);
		if (active === key) setActive(rest.at(-1));
	};

	useEffect(() => {
		if (!active && planFiles[0]) show(`plan:${planFiles[0].path}`);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [planFiles]);

	return (
		<div className="hx-workbench hx-workbench-reader">
			<main className="workspace-file-editor">
				<Reader client={client} detail={detail} keyed={active} open={open} planFiles={planFiles} plan={plan.value} view={active ? views[active] : undefined} onView={(view) => active && setViews((current) => ({ ...current, [active]: view }))} onSelect={show} onClose={close} />
			</main>
		</div>
	);
}
