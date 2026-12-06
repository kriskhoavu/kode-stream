import { useCallback, useState } from 'react';
import type { ReactNode } from 'react';
import { Bot } from 'lucide-react';
import type { HarnessClient } from '../harness/harnessClient';
import type { AgentSession, HarnessSessionRow } from '../sessions/agentSessions';
import type { HarnessDetailView } from '../sessions/HarnessSessionDetail';
import type { AgentRunSource, AgentsFrame } from './PlanWorkspace';

// useAgentsFrame puts an agent list and the chosen agent into the plan page's panels. The middle shows the agent
// until the person opens a file from the explorer, and again when they pick an agent. A headless agent's run hands
// the panels its own copy to read.
export function useAgentsFrame(client: HarnessClient) {
	const [agentShown, setAgentShown] = useState(true);
	const [shownRunId, setShownRunId] = useState<string>();
	// A headless agent opens on its workbench: the pipeline over what the chosen step made.
	const [harnessView, setHarnessView] = useState<HarnessDetailView>('workbench');
	const runSource = useCallback((row: HarnessSessionRow): AgentRunSource | undefined => {
		const detail = row.runs.find((candidate) => candidate.run.id === shownRunId) ?? row.runs[0];
		return detail && { client, runId: detail.run.id, branch: detail.run.branch, version: String(detail.run.revision) };
	}, [client, shownRunId]);
	const frameOf = ({ list, detail, selected }: { list: ReactNode; detail: ReactNode; selected?: AgentSession }): AgentsFrame => ({
		center: detail,
		centerActive: agentShown,
		side: list,
		sideTitle: <><Bot size={16} aria-hidden="true" /> Agents</>,
		onExplorerNavigate: () => setAgentShown(false),
		run: selected?.kind === 'harness' ? runSource(selected.harness) : undefined
	});
	return { frameOf, showAgent: () => setAgentShown(true), onRunShown: setShownRunId, harnessView, setHarnessView };
}
