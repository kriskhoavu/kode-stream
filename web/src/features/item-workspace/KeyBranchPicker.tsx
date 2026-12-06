import { useMemo } from 'react';
import type { WorkspaceConfig } from '../../lib/types';
import { BranchCheckoutPicker } from '../workstream/BranchCheckoutPicker';
import { useWorkspaceBranches } from '../workstream-explorer/useWorkspaceBranches';

// KeyBranchPicker is the checkout branch picker of an item page that has no plan to read the branch from.
export function KeyBranchPicker({ workspace, onSwitched }: { workspace?: WorkspaceConfig; onSwitched?: () => void | Promise<void> }) {
	const list = useMemo(() => (workspace ? [workspace] : []), [workspace]);
	const branches = useWorkspaceBranches(list);
	if (!workspace) return <span className="workspace-item-path-segment">Checkout: ...</span>;
	const state = branches.states[workspace.id];
	const current = state?.current || workspace.baselineBranch;
	return <>
		<span className="sr-only">Checkout: {current}</span>
		<BranchCheckoutPicker workspaceId={workspace.id} currentCheckoutBranch={current} branches={state?.branches ?? []} ariaLabel="Select checkout branch" listboxLabel="Checkout branches" onSwitched={async () => { await branches.load(workspace); await onSwitched?.(); }} />
	</>;
}
