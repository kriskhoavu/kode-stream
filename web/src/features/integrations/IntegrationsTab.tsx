import { useEffect, useRef, useState } from 'react';
import type { WorkspaceConfig } from '../../lib/types';
import { useNow } from '../harness/useNow';
import { useBoardHarness } from '../workstream/useBoardHarness';
import { activeSources, opensUnfolded, systemCards, type IntegrationsDraft, type SystemId } from './integrationsDraft';
import { JiraCard } from './JiraCard';
import { LocalFolderCard } from './LocalFolderCard';
import { OwnSettings } from './OwnSettings';
import { RepositoryCard } from './RepositoryCard';
import { SaveBar } from './SaveBar';
import { cardId, foldId } from './SystemCard';
import { TaskSummary } from './TaskSummary';
import { useIntegrations } from './useIntegrations';
import './integrations.css';

/** The Integrations tab of a workspace: where its tasks come from, one card for each system, the workspace's own settings, and one bar that saves. */
export function IntegrationsTab({ workspace, onWorkspaceSaved, onDirtyChange, onSavingChange }: {
	workspace: WorkspaceConfig;
	onWorkspaceSaved: () => void | Promise<void>;
	onDirtyChange: (dirty: boolean) => void;
	/** The page keeps the tab in place while a save runs, so no call goes on behind a person who left. */
	onSavingChange: (saving: boolean) => void;
}) {
	const harness = useBoardHarness();
	const integrations = useIntegrations({ workspace, client: harness.client, onWorkspaceSaved, onHeadlessSaved: () => void harness.refresh() });
	const { draft, saved, dirty, saving } = integrations;
	const panel = useRef<HTMLElement>(null);

	useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
	useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
	useEffect(() => { onSavingChange(saving); }, [saving, onSavingChange]);
	useEffect(() => () => onSavingChange(false), [onSavingChange]);

	if (!draft || !saved) return <p className="ig-loading" role="status">Reading the settings of Headless…</p>;

	// The bar stands after the panel, not in it: the panel is a container, and a fixed bar inside it could not reach the window's foot.
	return <>
		<section ref={panel} className="ig-tab" aria-label={`Integrations of ${workspace.name}`}>
			<fieldset className="ig-body" disabled={saving}>
				{/* The cards choose how they stand from what is saved. The sources arrive with the settings of Headless, so the cards choose again then. */}
				<Systems key={String(integrations.headless)} workspace={workspace} draft={draft} saved={saved} harness={harness} headless={integrations.headless} headlessError={integrations.headlessError} onReadHeadless={integrations.readHeadless} onChange={integrations.update} />
				<GroupHeading name="This workspace" says="Settings of the workspace itself. They connect to nothing." />
				<OwnSettings draft={draft} onChange={integrations.update} />
			</fieldset>
		</section>
		<SaveBar panel={panel} dirty={dirty} saving={saving} failure={integrations.failure} notice={integrations.notice} onUndo={integrations.undo} onSave={() => void integrations.save()} />
	</>;
}

function GroupHeading({ name, says }: { name: string; says: string }) {
	return <header className="ig-group"><h2>{name}</h2><p>{says}</p></header>;
}

/** The first line and the cards. While the settings of Headless could not be read, the tab says so and shows the connection of Jira alone. */
function Systems({ workspace, draft, saved, harness, headless, headlessError, onReadHeadless, onChange }: {
	workspace: WorkspaceConfig;
	draft: IntegrationsDraft;
	saved: IntegrationsDraft;
	harness: ReturnType<typeof useBoardHarness>;
	headless: boolean;
	headlessError: string;
	onReadHeadless: () => void;
	onChange: (change: (draft: IntegrationsDraft) => IntegrationsDraft) => void;
}) {
	const now = useNow(60_000);
	// How a card stands when the tab opens follows what is saved. After that, only a person folds it.
	const [open, setOpen] = useState<Partial<Record<SystemId, boolean>>>(() => Object.fromEntries(systemCards(saved).map((card) => [card.system, opensUnfolded(card)])));
	const toggle = (system: SystemId) => setOpen((current) => ({ ...current, [system]: !current[system] }));
	const goTo = (system: SystemId) => {
		setOpen((current) => ({ ...current, [system]: true }));
		requestAnimationFrame(() => {
			document.getElementById(cardId(system))?.scrollIntoView?.({ block: 'nearest' });
			document.getElementById(foldId(system))?.focus();
		});
	};

	return <>
		{headless
			? <TaskSummary sources={activeSources(draft)} now={now} workspaceId={workspace.id} workspaceName={workspace.name} client={harness.client} onGoTo={goTo} onCleared={() => void harness.refresh()} />
			: <p className="ig-alert" role="alert">{headlessError} <button type="button" className="ig-link" onClick={onReadHeadless}>Try again</button></p>}
		<GroupHeading name="Systems" says="What Kode Stream connects to, and what it does with each one." />
		{systemCards(draft).filter((card) => headless || card.system === 'jira').map((card) => {
			const shared = { open: Boolean(open[card.system]), now, onToggle: () => toggle(card.system), onChange };
			if (card.system === 'jira') return <JiraCard key={card.system} card={card} workspaceId={workspace.id} intake={headless} {...shared} />;
			if (card.system === 'local') return <LocalFolderCard key={card.system} card={card} {...shared} />;
			return <RepositoryCard key={card.system} card={card} {...shared} />;
		})}
	</>;
}
