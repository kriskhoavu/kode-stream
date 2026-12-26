import { Search, X } from 'lucide-react';

/** A field that finds conversations by title. Escape clears it. */
export function FindField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
	return (
		<label className="conversation-find">
			<Search size={14} aria-hidden="true" />
			<input type="search" aria-label={label} placeholder={label} autoComplete="off" value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape' && value) { event.stopPropagation(); onChange(''); } }} />
			{value && <button type="button" aria-label="Clear the field" onClick={() => onChange('')}><X size={14} /></button>}
		</label>
	);
}
