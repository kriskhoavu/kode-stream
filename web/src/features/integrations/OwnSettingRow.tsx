import { useId, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

/** A setting of the workspace itself: its name, one line of facts, and its fields under a fold. */
export function OwnSettingRow({ name, facts, open, onToggle, children }: {
	name: string;
	facts: ReactNode;
	open: boolean;
	onToggle: () => void;
	children: ReactNode;
}) {
	const fields = useId();
	return (
		<section className="ig-own-row" aria-label={name}>
			<header className="ig-own-head">
				<h3>{name}</h3>
				<div className="ig-own-facts">{facts}</div>
				<button type="button" className="icon-button ig-fold" aria-expanded={open} aria-controls={open ? fields : undefined} aria-label={open ? `Fold ${name}` : `Unfold ${name}`} onClick={onToggle}>
					<ChevronDown size={16} aria-hidden="true" />
				</button>
			</header>
			{open && <div className="ig-own-fields" id={fields}>{children}</div>}
		</section>
	);
}
