import { Search, X } from 'lucide-react';

/**
 * A field that finds conversations by title. Escape clears it. A field that can close takes the focus when it comes, and
 * closes on Escape or the cross, or when the person leaves it empty.
 */
export function FindField({ label, value, onChange, onClose }: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	/** Closes the field. `asked` says that the person closed it, so the focus goes back to what opened it. */
	onClose?: (asked: boolean) => void;
}) {
	const clear = () => { onChange(''); onClose?.(true); };
	return (
		<label className="conversation-find" onBlur={(event) => { if (onClose && !value && !event.currentTarget.contains(event.relatedTarget)) onClose(false); }}>
			<Search size={14} aria-hidden="true" />
			<input type="search" aria-label={label} placeholder={label} autoComplete="off" autoFocus={onClose !== undefined} value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape' && (value || onClose)) { event.stopPropagation(); if (value) onChange(''); else onClose?.(true); } }} />
			{(value || onClose) && <button type="button" aria-label={value ? 'Clear the field' : 'Close the field'} onClick={clear}><X size={14} /></button>}
		</label>
	);
}
