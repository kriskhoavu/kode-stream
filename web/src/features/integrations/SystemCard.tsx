import { useId, useRef, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { CardState, SystemId } from './integrationsDraft';
import { MoreMenu, type MenuAction } from './MoreMenu';

const stateLabels: Record<CardState, string> = { connected: 'Connected', not_connected: 'Not connected', on: 'On', off: 'Off', attention: 'Needs attention' };

export const cardId = (system: SystemId) => `integration-${system}`;
export const foldId = (system: SystemId) => `integration-${system}-fold`;

/** One system: its name, one line of facts, its state, the actions that remove something, and the parts under a fold. */
export function SystemCard({ system, name, mark, facts, state, open, onToggle, actions = [], children }: {
	system: SystemId;
	name: string;
	mark: ReactNode;
	facts: string;
	state: CardState;
	open: boolean;
	onToggle: () => void;
	actions?: MenuAction[];
	children: ReactNode;
}) {
	const parts = useId();
	const fold = useRef<HTMLButtonElement>(null);
	// An action of a card removes something, and its menu can go with it. Focus then moves to the fold button of the card, not to the page.
	const acted = actions.map((action) => ({ ...action, onSelect: () => { action.onSelect(); fold.current?.focus(); } }));
	return (
		<article className="ig-card" id={cardId(system)} data-state={state}>
			<header className="ig-card-head">
				<span className="ig-card-mark" aria-hidden="true">{mark}</span>
				<div className="ig-card-name"><h3>{name}</h3><span>{facts}</span></div>
				<span className="ig-pill">{stateLabels[state]}</span>
				{acted.length > 0 && <MoreMenu label={`More for ${name}`} actions={acted} />}
				<button ref={fold} id={foldId(system)} type="button" className="icon-button ig-fold" aria-expanded={open} aria-controls={open ? parts : undefined} aria-label={open ? `Fold ${name}` : `Unfold ${name}`} onClick={onToggle}>
					<ChevronDown size={16} aria-hidden="true" />
				</button>
			</header>
			{open && <div className="ig-parts" id={parts}>{children}</div>}
		</article>
	);
}

/** A part of a card: its name, one line that says what it is, and its content. */
export function Part({ name, says, children }: { name: string; says: string; children: ReactNode }) {
	const title = useId();
	return (
		<section className="ig-part" aria-labelledby={title}>
			<div className="ig-part-name"><h4 id={title}>{name}</h4><p>{says}</p></div>
			<div className="ig-part-body">{children}</div>
		</section>
	);
}
