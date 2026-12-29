import type { Ref } from 'react';

/** A switch with its name beside it. `describedBy` names the line that says what the switch needs or last found. */
export function Switch({ label, checked, disabled, describedBy, inputRef, onChange }: { label: string; checked: boolean; disabled?: boolean; describedBy?: string; inputRef?: Ref<HTMLInputElement>; onChange: (checked: boolean) => void }) {
	return (
		<label className="ig-switch">
			<input ref={inputRef} type="checkbox" role="switch" checked={checked} disabled={disabled} aria-describedby={describedBy} onChange={(event) => onChange(event.target.checked)} />
			<span className="ig-switch-track" aria-hidden="true" />
			<span>{label}</span>
		</label>
	);
}
