import { RunView } from './RunView';
import { RunWorkbench } from './RunWorkbench';
import type { HarnessController } from './useHarness';

// HarnessRunWorkbench is one run's full view: its gate, stepper, totals and the Plan, Changes and Agents workbench
// with Info, Jira, Checker and Steps. The run page, Agent Space and an item's Agents tab all show it.
// readerOnly drops the workbench's own trees and Task panel, for an item page whose panels show them.
export function HarnessRunWorkbench({ harness, runId, readerOnly = false }: { harness: HarnessController; runId: string; readerOnly?: boolean }) {
	return <RunView
		state={harness.state}
		runId={runId}
		onSelectRun={() => undefined}
		onRefresh={() => void harness.refresh()}
		loadRun={harness.loadRun}
		onApprove={harness.approve}
		onReject={harness.reject}
		onCancel={harness.cancelRun}
		workbench={(detail, request) => <RunWorkbench client={harness.client} detail={detail} request={request} readerOnly={readerOnly} />}
	/>;
}
