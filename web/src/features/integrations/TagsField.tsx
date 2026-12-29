import { useId, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';

/** A list of short values as tags. Enter adds one, Backspace in an empty field removes the last, and each tag has a button that removes it. */
export function TagsField({ label, addLabel, placeholder, values, hint, onChange }: { label: string; addLabel: string; placeholder: string; values: string[]; hint?: string; onChange: (values: string[]) => void }) {
	const [text, setText] = useState('');
	const title = useId();

	const add = () => {
		const value = text.trim();
		setText('');
		if (value && !values.some((current) => current.toLowerCase() === value.toLowerCase())) onChange([...values, value]);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			add();
		}
		if (event.key === 'Backspace' && !text && values.length) onChange(values.slice(0, -1));
	};

	return (
		<div className="ig-field">
			<span id={title}>{label}</span>
			<div className="ig-tags" role="group" aria-labelledby={title}>
				{values.map((value) => (
					<span className="ig-tag" key={value}>{value}<button type="button" aria-label={`Remove ${value}`} onClick={() => onChange(values.filter((current) => current !== value))}><X size={12} aria-hidden="true" /></button></span>
				))}
				<input aria-label={addLabel} placeholder={placeholder} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} onBlur={add} />
			</div>
			{hint && <small>{hint}</small>}
		</div>
	);
}
