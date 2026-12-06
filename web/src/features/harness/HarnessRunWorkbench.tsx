import { RunView } from './RunView';
import { RunWorkbench } from './RunWorkbench';
import type { HarnessController } from './useHarness';

// HarnessRunWorkbench is one run's full view: its gate, stepper, totals and the Plan, Changes and Agents workbench
// with Info, Jira, Checker and Steps. The run page, Agent Space and an item's Agents tab all show it.
export function HarnessRunWorkbench({ harness, runId }: { harness: HarnessController; runId: string }) {
	return <RunView
		state={harness.state}
		runId={runId}
		onSelectRun={() => undefined}
		onRefresh={() => void harness.refresh()}
		loadRun={harness.loadRun}
		onApprove={harness.approve}
		onReject={harness.reject}
		onCancel={harness.cancelRun}
		workbench={(detail, request) => <RunWorkbench client={harness.client} detail={detail} request={request} />}
	/>;
}
