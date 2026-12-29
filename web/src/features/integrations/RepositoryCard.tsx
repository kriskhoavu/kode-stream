import { useId } from 'react';
import type { HarnessSourceSettings } from '../../lib/types';
import { sourceLabels } from '../harness/vocabulary';
import { cardState, disconnectRepository, patchSource, picksByLabels, type IntegrationsDraft, type RepositoryKind, type SystemCard as Card } from './integrationsDraft';
import { lastLook } from './lastLook';
import { Part, SystemCard } from './SystemCard';
import { Switch } from './Switch';
import { TagsField } from './TagsField';

const marks: Record<RepositoryKind, string> = { github: 'Gh', bitbucket: 'Bb' };
const repositoryShape: Record<RepositoryKind, string> = { github: 'owner/name', bitbucket: 'workspace/name' };

/** GitHub or Bitbucket: the repository and the setting that holds its token are its connection, and both are fields of its source. */
export function RepositoryCard({ card, open, now, onToggle, onChange }: {
	card: Extract<Card, { system: RepositoryKind }>;
	open: boolean;
	now: number;
	onToggle: () => void;
	onChange: (change: (draft: IntegrationsDraft) => IntegrationsDraft) => void;
}) {
	const hint = useId();
	const { system, source, connected } = card;
	const name = sourceLabels[system];
	const on = Boolean(source?.enabled);
	const patch = (change: Partial<HarnessSourceSettings>) => onChange((draft) => patchSource(draft, system, change));

	return (
		<SystemCard system={system} name={name} mark={marks[system]} state={cardState(card)} open={open} onToggle={onToggle}
			facts={source && connected ? source.query : 'Issues as tasks'}
			actions={source ? [{ label: `Disconnect ${name}`, danger: true, onSelect: () => onChange((draft) => disconnectRepository(draft, system)) }] : []}>
			<Part name="Connection" says={`How Kode Stream reaches ${name}.`}>
				<div className="ig-fields">
					<label className="repo-field">Repository ({repositoryShape[system]})<input value={source?.query ?? ''} placeholder={repositoryShape[system]} onChange={(event) => patch({ query: event.target.value })} /></label>
					<label className="repo-field">Name of the environment setting that holds the token<input className="ig-mono" value={source ? source.tokenEnvVar ?? '' : 'GITHUB_TOKEN'} onChange={(event) => patch({ tokenEnvVar: event.target.value.trim() || undefined })} /></label>
				</div>
			</Part>
			<Part name="Task intake" says="Where Headless finds tasks.">
				<div className="ig-line">
					<span className="ig-grow"><Switch label={`Find tasks in ${name}`} checked={on} disabled={!connected && !on} describedBy={hint} onChange={(enabled) => patch({ enabled })} /></span>
					<span id={hint} className="ig-muted">{!connected ? `Connect ${name} first.` : source && on ? lastLook(source, now) : ''}</span>
				</div>
				{source && on && <>
					{source.lastError && <p className="ig-alert" role="alert">{source.lastError}</p>}
					{picksByLabels(system) && <TagsField label="Labels to pick up" addLabel="Add a label" placeholder="Add a label, then Enter" values={source.labels ?? []} onChange={(labels) => patch({ labels: labels.length ? labels : undefined })} />}
				</>}
			</Part>
		</SystemCard>
	);
}
