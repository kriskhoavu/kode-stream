import { useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { HarnessSourceSettings } from '../../lib/types';
import { JiraConnectionInputs } from '../workspaces/JiraConnectionInputs';
import { emptyJiraConnection } from '../workspaces/workspaceDraft';
import { cardState, disconnectJira, patchSource, setJiraIntake, type IntegrationsDraft, type SystemCard as Card } from './integrationsDraft';
import { lastLook } from './lastLook';
import { Part, SystemCard } from './SystemCard';
import { Switch } from './Switch';
import { TagsField } from './TagsField';
import { useFocusAfter } from './useFocusAfter';

type Change = (change: (draft: IntegrationsDraft) => IntegrationsDraft) => void;

const deployment = { cloud: 'Cloud', server: 'Server / Data Center' };
const readyHelp = 'A ticket in one of these statuses starts without Start. With no status here, READY counts. The Planner first checks that the ticket says enough to plan from. If it does not, the task waits for the ticket\'s reporter, with a comment you can post to ask them, and a reply on the ticket sends the Planner on. Nothing is built before you approve the plan.';

/** Jira: how Kode Stream reaches it, what an item shows from it, and whether Headless finds tasks there. `intake` is false while the settings of Headless could not be read. */
export function JiraCard({ card, workspaceId, intake, open, now, onToggle, onChange }: {
	card: Extract<Card, { system: 'jira' }>;
	workspaceId: string;
	intake: boolean;
	open: boolean;
	now: number;
	onToggle: () => void;
	onChange: Change;
}) {
	const [editing, setEditing] = useState(false);
	const baseUrl = useRef<HTMLInputElement>(null);
	const edit = useRef<HTMLButtonElement>(null);
	const focusAfter = useFocusAfter();
	const { connection, connected } = card;
	// A disconnect also turns the task intake off. Without the settings of Headless the tab cannot, so it does not offer the action.
	const disconnect = { label: 'Disconnect Jira', danger: true, onSelect: () => { setEditing(false); onChange(disconnectJira); } };

	return (
		<SystemCard system="jira" name="Jira" mark="Ji" state={cardState(card)} open={open} onToggle={onToggle}
			facts={connection && connected ? `${connection.projectKey} · ${deployment[connection.deploymentType]}` : 'Tickets on items, and tickets as tasks'}
			actions={connection && intake ? [disconnect] : []}>
			<Part name="Connection" says="How Kode Stream reaches Jira.">
				{!connection && <div className="ig-line">
					<span className="ig-muted ig-grow">A site, a project key and the name of the setting that holds the token.</span>
					<button type="button" className="primary" onClick={() => { setEditing(true); onChange((draft) => ({ ...draft, jira: emptyJiraConnection() })); focusAfter(() => baseUrl.current); }}>Connect Jira</button>
				</div>}
				{connection && connected && !editing && <div className="ig-line">
					<dl className="ig-facts ig-grow">
						<div><dt>Site</dt><dd>{connection.baseUrl}</dd></div>
						<div><dt>Project</dt><dd>{connection.projectKey}</dd></div>
						<div><dt>Token setting</dt><dd>{connection.tokenEnvVar}</dd></div>
					</dl>
					<button ref={edit} type="button" className="secondary" aria-label="Edit the connection of Jira" onClick={() => { setEditing(true); focusAfter(() => baseUrl.current); }}>Edit</button>
				</div>}
				{connection && (editing || !connected) && <div className="ig-connection jira-connection-fields">
					<JiraConnectionInputs value={connection} workspaceId={workspaceId} baseUrlRef={baseUrl} onChange={(jira) => onChange((draft) => ({ ...draft, jira }))} />
					{connected && <div className="ig-line"><span className="ig-grow" /><button type="button" className="secondary" onClick={() => { setEditing(false); focusAfter(() => edit.current); }}>Done</button></div>}
				</div>}
				{connection && !intake && <p className="ig-muted ig-help">Jira cannot be disconnected now. A disconnect also turns the task intake off, and the settings of Headless could not be read.</p>}
			</Part>
			<Part name="Tickets" says="What an item shows.">
				{connected
					? <div className="ig-line"><Check size={15} className="ig-ok" aria-hidden="true" /><span>Each item shows its ticket in the Jira tab.</span></div>
					: <div className="ig-line ig-muted">After you connect Jira, each item shows its ticket in the Jira tab.</div>}
			</Part>
			<Part name="Task intake" says="Where Headless finds tasks.">
				{intake ? <JiraIntake source={card.source} connected={connected} now={now} onChange={onChange} /> : <div className="ig-line ig-muted">The settings of Headless could not be read.</div>}
			</Part>
		</SystemCard>
	);
}

function JiraIntake({ source, connected, now, onChange }: { source?: HarnessSourceSettings; connected: boolean; now: number; onChange: Change }) {
	const hint = useId();
	const on = Boolean(source?.enabled);
	const patch = (change: Partial<HarnessSourceSettings>) => onChange((draft) => patchSource(draft, 'jira', change));
	return <>
		<div className="ig-line">
			<span className="ig-grow"><Switch label="Find tasks in Jira" checked={on} disabled={!connected && !on} describedBy={hint} onChange={(next) => onChange((draft) => setJiraIntake(draft, next))} /></span>
			<span id={hint} className="ig-muted">{!connected ? 'Connect Jira first.' : source && on ? lastLook(source, now) : ''}</span>
		</div>
		{source && on && <>
			{source.lastError && <p className="ig-alert" role="alert">{source.lastError}</p>}
			<label className="repo-field">Which tickets (JQL)<input className="ig-mono" value={source.query} onChange={(event) => patch({ query: event.target.value })} /></label>
			<Switch label="Start ready tickets on their own" checked={source.checkReady === true} onChange={(checked) => patch({ checkReady: checked ? true : undefined })} />
			{source.checkReady === true && <div className="ig-nest">
				<TagsField label="Ready statuses" addLabel="Add a status" placeholder="Add a status, then Enter" values={source.readyStatuses ?? []} hint={readyHelp} onChange={(statuses) => patch({ readyStatuses: statuses.length ? statuses : undefined })} />
			</div>}
		</>}
	</>;
}
