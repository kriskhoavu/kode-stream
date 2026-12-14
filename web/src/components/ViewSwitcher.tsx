import type { LucideIcon } from 'lucide-react';
import { useSlidingMarker } from './SlidingMarker';
import './viewSwitcher.css';

export interface ViewSwitcherOption<T extends string> {
	id: T;
	label: string;
	icon: LucideIcon;
	suffix?: string;
	disabled?: boolean;
}

export function ViewSwitcher<T extends string>({ label, options, value, onChange, iconOnly = false }: {
	label: string;
	options: ViewSwitcherOption<T>[];
	value: T;
	onChange: (value: T) => void;
	iconOnly?: boolean;
}) {
	const { group, marker } = useSlidingMarker();
	return (
		<div {...group} className={iconOnly ? 'segmented-control view-switcher has-sliding-marker icon-only' : 'segmented-control view-switcher has-sliding-marker'} role="group" aria-label={label}>
			{marker}
			{options.map((option) => {
				const text = option.suffix ? `${option.label} ${option.suffix}` : option.label;
				return (
					<button key={option.id} type="button" className={value === option.id ? 'active' : ''} aria-pressed={value === option.id} disabled={option.disabled} aria-label={iconOnly ? text : undefined} title={iconOnly ? text : undefined} onClick={() => onChange(option.id)}>
						<option.icon size={iconOnly ? 16 : 15} aria-hidden="true" />
						{!iconOnly && text}
					</button>
				);
			})}
		</div>
	);
}
