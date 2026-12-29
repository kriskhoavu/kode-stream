import { HarnessSettings, type HarnessSettingsView } from '../harness/HarnessSettings';
import { useBoardHarness } from './useBoardHarness';

export function HarnessSettingsSection({ workspaceId, view }: { workspaceId?: string; view?: HarnessSettingsView }) {
	const harness = useBoardHarness();
	return (
		<div className="hx harness-settings-section">
			<HarnessSettings client={harness.client} status={harness.state.status} workspaceId={workspaceId} view={view} onPause={harness.pauseRole} onResume={harness.resumeRole} onSaved={() => void harness.refresh()} />
		</div>
	);
}
