import { HarnessSettings } from '../harness/HarnessSettings';
import { useBoardHarness } from './useBoardHarness';

export function HarnessSettingsSection({ workspaceId }: { workspaceId?: string }) {
	const harness = useBoardHarness();
	return (
		<div className="hx harness-settings-section">
			<HarnessSettings client={harness.client} status={harness.state.status} workspaceId={workspaceId} onPause={harness.pauseRole} onResume={harness.resumeRole} onSaved={() => void harness.refresh()} />
		</div>
	);
}
